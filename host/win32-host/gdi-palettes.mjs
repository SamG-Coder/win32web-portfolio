// gdi32's palette entries for the browser host (lane D2 of #329, decision 0141): an extension of
// gdi-host.mjs (createGdiHost({ extensions: [createGdiPalettes] })).
//
// Every surface the host draws on is 32-bpp, so palettes never map pixels. They exist so the
// unchanged code's handles, selection, realization and lifetime behave as on a Windows true-color
// device. Palette objects are gdi-host's { kind: "palette", entries: Uint32Array } (PALETTEENTRY
// red | green << 8 | blue << 16 | flags << 24); gdi-host keeps GetObject and the deletion rule.
//
// Measured on Windows 11 x86 memory DCs (Stage 482):
// - CreatePalette accepts only LOGPALETTE version 0x300 with at least one entry.
// - GetPaletteEntries and SetPaletteEntries clamp the range, return 0 past the end, and a null
//   buffer asks for the entry count. The stock DEFAULT_PALETTE cannot be changed.
// - GetNearestPaletteIndex picks the first entry at the smallest squared RGB distance.
// - SelectPalette returns the previous palette; a handle that is not a palette, NULL included,
//   returns NULL and changes nothing. It does not go through gdi-host's select(), and stock
//   palettes keep no selection count.
// - RealizePalette maps no entries (0) and GetSystemPaletteEntries reports none (0) on a
//   true-color DC.

export function createGdiPalettes({ mint, objectOf, dcOf, guest, clrInvalid, tags }) {
    const paletteOf = handle => {
        const palette = objectOf(handle);
        return palette && palette.kind === "palette" ? palette : undefined;
    };
    return {
        CreatePalette(state, logPalette) {
            const header = guest(state, "gdi32!CreatePalette", logPalette, 4);
            const version = header.getUint16(0, true), count = header.getUint16(2, true);
            if (version !== 0x300 || count === 0) return 0;
            const data = guest(state, "gdi32!CreatePalette", logPalette + 4, 4 * count);
            return mint(tags.palette, { kind: "palette", entries: Uint32Array.from({ length: count }, (_, i) => data.getUint32(4 * i, true)) });
        },
        GetPaletteEntries(state, handle, start, count, out) {
            const palette = paletteOf(handle);
            if (!palette) return 0;
            const total = palette.entries.length;
            if ((out >>> 0) === 0) return total;
            const first = start >>> 0, n = Math.max(0, Math.min(count, total - first));
            if (first >= total || n === 0) return 0;
            const view = guest(state, "gdi32!GetPaletteEntries", out, 4 * n);
            for (let i = 0; i < n; i++) view.setUint32(4 * i, palette.entries[first + i], true);
            return n;
        },
        SetPaletteEntries(state, handle, start, count, entries) {
            const palette = paletteOf(handle);
            if (!palette || palette.stock) return 0;
            const total = palette.entries.length, first = start >>> 0, n = Math.max(0, Math.min(count, total - first));
            if (first >= total || n === 0) return 0;
            const view = guest(state, "gdi32!SetPaletteEntries", entries, 4 * n);
            for (let i = 0; i < n; i++) palette.entries[first + i] = view.getUint32(4 * i, true);
            return n;
        },
        GetNearestPaletteIndex(state, handle, color) {
            const palette = paletteOf(handle);
            if (!palette) return clrInvalid;
            const r = color & 0xff, g = color >>> 8 & 0xff, b = color >>> 16 & 0xff;
            let best = 0, bestDistance = Infinity;
            palette.entries.forEach((entry, i) => {
                const distance = ((entry & 0xff) - r) ** 2 + ((entry >>> 8 & 0xff) - g) ** 2 + ((entry >>> 16 & 0xff) - b) ** 2;
                if (distance < bestDistance) { best = i; bestDistance = distance; }
            });
            return best;
        },
        SelectPalette(state, hdc, handle, forceBackground) {
            const dc = dcOf(hdc);
            if (!dc || !paletteOf(handle)) return 0;
            const previous = dc.state.palette;
            dc.state.palette = handle >>> 0;
            return previous;
        },
        RealizePalette(state, hdc) { return dcOf(hdc) ? 0 : clrInvalid; },
        GetSystemPaletteEntries(state, hdc, start, count, out) { return 0; }
    };
}
