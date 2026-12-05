// user32's icons and created cursors for the browser host (lane D2 of #329, decision 0139).
//
// createIconHost returns a decision 0083 registry for the icon entries the Stage 117 census reaches
// (CreateIconFromResourceEx, GetIconInfo, DrawIconEx, CopyImage, DestroyIcon, DestroyCursor) and
// iconImage(handle) for GDI+ (GdipCreateBitmapFromHICON). System cursors (LoadCursorW(NULL, IDC_*))
// belong to window-cursor.mjs (lane C3, decision 0126); they are shared, so destroying one
// succeeds and changes nothing, as on Windows.
//
// Measured on Windows 11 x86 (Stage 480/481, into memory DCs only):
// - CreateIconFromResourceEx takes an icon image: a BITMAPINFOHEADER whose height covers the XOR
//   and AND bitmaps, the color table for 1/4/8 bpp, the XOR rows, then the 1-bpp AND rows, all
//   bottom-up with 4-byte row alignment. A cursor image starts with its hotspot (two WORDs).
//   Icons get their hotspot at (width / 2, height / 2).
// - A 32-bpp image with any nonzero alpha is an alpha icon. DrawIconEx(DI_NORMAL) premultiplies
//   each pixel as floor(c * a / 255) and AlphaBlends it (gdi-host's composite), ignoring the mask.
// - Every other icon draws its mask with SRCAND, then its colors with SRCINVERT. DI_MASK and
//   DI_IMAGE alone copy (SRCCOPY) the mask (0 black, 1 white) or the color bits, alpha byte
//   included. Stretching in DrawIconEx is nearest-neighbor.
// - GetIconInfo reports a 1-bpp mask of the icon's size and a 32-bpp color bitmap holding the
//   XOR pixels as stored (alpha byte included; 0 for images under 32 bpp).
// - Destroying an icon twice fails with ERROR_INVALID_CURSOR_HANDLE (1402).
// - A 1-bpp image with a black-and-white color table is a monochrome icon: no color bitmap, and a
//   mask twice as tall (AND rows, then XOR rows).
// LoadIconW/LoadImageW with an hInstance read the module's PE image through moduleImage (#417
// part B, loadFromModule).
// Not implemented, each a host error naming the entry: PNG-compressed images, resampling at
// creation (CreateIconFromResourceEx with a size other than the image's, or LoadImageW choosing
// an image of another size, which Windows smooths), and LR_* load flags.

import { readPeResourceLanguages } from "./pe.mjs";
import { systemCursorHandle } from "./window-cursor.mjs";
import systemIconSnapshot from "./system-icons.json" with { type: "json" };

const invalidCursorHandle = 1402, invalidParameter = 87, resourceTypeNotFound = 1813;
const LR_MONOCHROME = 0x0001, LR_LOADFROMFILE = 0x0010, LR_DEFAULTSIZE = 0x0040, LR_SHARED = 0x8000;
const RT_CURSOR = 1, RT_ICON = 3, RT_GROUP_CURSOR = 12, RT_GROUP_ICON = 14;

// The shared system icons (IDI_APPLICATION..IDI_SHIELD, 32512..32518) as Windows 11 returns them
// from LoadIconW(NULL, id): 32x32, 32-bpp, plus the resource frames DrawIconEx uses at 16, 24 and
// 48 pixels, captured by tools/SystemIconSnapshot (Stage 483).
const decodeBase64 = text => Uint8Array.from(atob(text), c => c.charCodeAt(0));
function systemIconImage(id) {
    const entry = systemIconSnapshot.icons[String(id)];
    if (!entry) return undefined;
    const icon = decodeSnapshotImage(entry.image);
    icon.shared = true;
    icon.frames = new Map(Object.entries(entry.frames).map(([size, frame]) => [Number(size), decodeSnapshotImage(frame)]));
    return icon;
}
function decodeSnapshotImage(entry) {
    const bytes = decodeBase64(entry.pixels), rows = decodeBase64(entry.mask);
    const view = new DataView(bytes.buffer);
    const pixels = Uint32Array.from({ length: entry.width * entry.height }, (_, i) => view.getUint32(4 * i, true));
    const mask = Uint8Array.from({ length: entry.width * entry.height }, (_, i) => {
        const x = i % entry.width, y = Math.floor(i / entry.width);
        return (rows[y * entry.maskWidthBytes + (x >> 3)] >> (7 - (x & 7))) & 1;
    });
    return { width: entry.width, height: entry.height, pixels, mask, alpha: pixels.some(p => p >>> 24 !== 0), isIcon: true,
        hotspot: entry.hotspot };
}
const DI_MASK = 1, DI_IMAGE = 2, DI_DEFAULTSIZE = 8;
const SRCCOPY = 0x00cc0020, SRCAND = 0x008800c6, SRCINVERT = 0x00660046;
const IMAGE_BITMAP = 0, IMAGE_ICON = 1, IMAGE_CURSOR = 2;
const LR_COPYDELETEORG = 0x0008;
// SM_CXICON / SM_CXCURSOR at 96 DPI, for DI_DEFAULTSIZE.
const defaultIconSize = 32;

// moduleImage(hinstance) -> PE file bytes | undefined: win32-host's export (#417), for
// LoadIconW/LoadImageW with an hInstance. uiLanguage: the LANGID tried after LANG_NEUTRAL when a
// resource has several languages (the Stage 483 oracle machine's UI language, en-US).
export function createIconHost({ gdi, systemMetric = () => defaultIconSize, moduleImage, uiLanguage = 0x409 } = {}) {
    const icons = new Map();
    let next = 1;
    // User handles: an index in the low word and a uniqueness word, clear of lane C3's
    // 0x10000 + IDC_* system cursor handles.
    const mint = icon => {
        const handle = (0x00a10000 + 4 * next++) >>> 0;
        icons.set(handle, icon);
        return handle;
    };
    const isSystemCursor = handle => {
        const id = (handle >>> 0) - 0x10000;
        return id > 0 && systemCursorHandle(id) === (handle >>> 0);
    };

    function view(state, entry, address, length) {
        if (!(state.memory instanceof WebAssembly.Memory))
            throw Error("StandardWasm user32!" + entry + " dereferences a pointer, but the host set no state.memory");
        const start = address >>> 0;
        if (start === 0 || start + length > state.memory.buffer.byteLength)
            throw Error("StandardWasm: access violation at native address " + start + " in user32!" + entry);
        return new DataView(state.memory.buffer, start, length);
    }

    // Decodes an icon or cursor image into { width, height, pixels (0xAARRGGBB as stored), mask
    // (one byte per pixel, 1 = AND bit set), alpha, hotspot }.
    function decodeImage(entry, data, isIcon) {
        let at = 0;
        let hotspot = null;
        if (!isIcon) { hotspot = [data.getUint16(0, true), data.getUint16(2, true)]; at = 4; }
        if (data.byteLength >= at + 8 && data.getUint32(at, true) === 0x474e5089)
            throw Error("StandardWasm user32!" + entry + ": PNG-compressed icon images are not implemented");
        const headerSize = data.getUint32(at, true);
        if (headerSize < 40) throw Error("StandardWasm user32!" + entry + ": icon images with a " + headerSize + "-byte BITMAPCOREHEADER are not implemented");
        const width = data.getInt32(at + 4, true), doubled = data.getInt32(at + 8, true);
        const bpp = data.getUint16(at + 14, true), compression = data.getUint32(at + 16, true);
        if (compression !== 0) throw Error("StandardWasm user32!" + entry + ": compressed icon bitmaps (" + compression + ") are not implemented");
        if (![1, 4, 8, 24, 32].includes(bpp)) throw Error("StandardWasm user32!" + entry + ": " + bpp + "-bpp icon images are not implemented");
        const height = Math.abs(doubled) / 2;
        if (!(width > 0 && height > 0)) return null;
        const used = data.getUint32(at + 32, true);
        const colors = bpp <= 8 ? (used || 1 << bpp) : 0;
        const table = Array.from({ length: colors }, (_, i) => data.getUint32(at + headerSize + 4 * i, true) & 0xffffff);
        const xorStride = Math.ceil(width * bpp / 32) * 4, andStride = Math.ceil(width / 32) * 4;
        const xorAt = at + headerSize + 4 * colors, andAt = xorAt + xorStride * height;
        // Win32Web (documented, Wine's loader agrees; TO RECORD): a 32-bpp image may end after its color bits,
        // without the AND mask; its alpha channel decides transparency and the mask reads as all clear.
        const noMask = bpp === 32 && andAt + andStride * height > data.byteLength && andAt <= data.byteLength;
        if (!noMask && andAt + andStride * height > data.byteLength) throw Error("StandardWasm user32!" + entry + ": the icon image is shorter than its header describes");
        const pixels = new Uint32Array(width * height), mask = new Uint8Array(width * height);
        for (let y = 0; y < height; y++) {
            const row = xorAt + (height - 1 - y) * xorStride, andRow = andAt + (height - 1 - y) * andStride;
            for (let x = 0; x < width; x++) {
                let value;
                if (bpp === 32) value = data.getUint32(row + 4 * x, true);
                else if (bpp === 24) value = (data.getUint8(row + 3 * x) | data.getUint8(row + 3 * x + 1) << 8 | data.getUint8(row + 3 * x + 2) << 16) >>> 0;
                else {
                    const bit = x * bpp, byte = data.getUint8(row + (bit >> 3));
                    value = table[(byte >> (8 - bpp - (bit & 7))) & ((1 << bpp) - 1)] ?? 0;
                }
                pixels[y * width + x] = value >>> 0;
                mask[y * width + x] = noMask ? 0 : (data.getUint8(andRow + (x >> 3)) >> (7 - (x & 7))) & 1;
            }
        }
        const alpha = bpp === 32 && pixels.some(p => p >>> 24 !== 0);
        // A 1-bpp image whose color table holds only black and white (either order, Stage 483) is a
        // monochrome icon: GetIconInfo reports no color bitmap. A colored 1-bpp table stays color.
        const monochrome = bpp === 1 && table.every(color => color === 0 || color === 0xffffff);
        return { width, height, pixels, mask, alpha, monochrome, isIcon, hotspot: hotspot ?? [width >> 1, height >> 1] };
    }

    // Temporary 32-bpp GDI bitmaps for an icon's mask and colors, selected into memory DCs.
    function withSourceDCs(state, icon, body) {
        const reg = gdi.registry;
        const maskPixels = Uint32Array.from(icon.mask, bit => bit ? 0x00ffffff : 0);
        const made = [gdi.createBitmapFromPixels(icon.width, icon.height, maskPixels),
            gdi.createBitmapFromPixels(icon.width, icon.height, icon.pixels)];
        const dcs = made.map(bitmap => {
            const dc = reg["gdi32!CreateCompatibleDC"](state, 0);
            return { dc, previous: reg["gdi32!SelectObject"](state, dc, bitmap) };
        });
        try { return body(dcs[0].dc, dcs[1].dc); }
        finally {
            dcs.forEach(({ dc, previous }, i) => {
                reg["gdi32!SelectObject"](state, dc, previous);
                reg["gdi32!DeleteDC"](state, dc);
                reg["gdi32!DeleteObject"](state, made[i]);
            });
        }
    }

    function drawIcon(state, hdc, x, y, icon, width, height, flags) {
        const reg = gdi.registry;
        const blit = (source, rop) => width === icon.width && height === icon.height
            ? reg["gdi32!BitBlt"](state, hdc, x, y, width, height, source, 0, 0, rop)
            : reg["gdi32!StretchBlt"](state, hdc, x, y, width, height, source, 0, 0, icon.width, icon.height, rop);
        const mode = flags & (DI_MASK | DI_IMAGE);
        if (mode === (DI_MASK | DI_IMAGE) && icon.alpha) {
            // Nearest-neighbor stretch, then floor(c * a / 255) premultiplication and AlphaBlend.
            const ok = gdi.composite(hdc, "user32!DrawIconEx", [x, y, x + width, y + height], null, (dx, dy) => {
                const p = icon.pixels[Math.floor(dy * icon.height / height) * icon.width + Math.floor(dx * icon.width / width)];
                const a = p >>> 24;
                if (a === 0) return null;
                const pre = shift => Math.floor((p >>> shift & 0xff) * a / 255);
                return ((a << 24) | (pre(16) << 16) | (pre(8) << 8) | pre(0)) >>> 0;
            });
            return ok ? 1 : 0;
        }
        return withSourceDCs(state, icon, (maskDC, colorDC) => {
            if (mode === DI_MASK) return blit(maskDC, SRCCOPY);
            if (mode === DI_IMAGE) return blit(colorDC, SRCCOPY);
            return blit(maskDC, SRCAND) && blit(colorDC, SRCINVERT) ? 1 : 0;
        });
    }

    const user = {
        CreateIconFromResourceEx(state, bits, size, isIcon, version, cx, cy, flags) {
            if ((bits >>> 0) === 0 || size <= 0) { state.system = invalidParameter; return 0; }
            if (version !== 0x00030000) throw Error("StandardWasm user32!CreateIconFromResourceEx: format version 0x" + (version >>> 0).toString(16) + " is not implemented");
            if (flags & ~0x40) throw Error("StandardWasm user32!CreateIconFromResourceEx: load flags 0x" + (flags >>> 0).toString(16) + " are not implemented");
            const icon = decodeImage("CreateIconFromResourceEx", view(state, "CreateIconFromResourceEx", bits, size), isIcon !== 0);
            if (!icon) { state.system = invalidParameter; return 0; }
            const wantedWidth = cx || (flags & 0x40 ? systemMetric(isIcon ? 11 : 13) : icon.width);
            const wantedHeight = cy || (flags & 0x40 ? systemMetric(isIcon ? 12 : 14) : icon.height);
            if (wantedWidth !== icon.width || wantedHeight !== icon.height)
                throw Error("StandardWasm user32!CreateIconFromResourceEx: resampling a " + icon.width + "x" + icon.height +
                    " image to " + wantedWidth + "x" + wantedHeight + " is not implemented");
            return mint(icon);
        },
        // Win32Web: CreateIcon(hInstance, width, height, planes, bitsPixel, andBits, xorBits). hInstance is not used.
        // Both bitmaps are top-down device bitmaps: the AND mask has word-aligned rows of 1 bit per pixel, the colors
        // (32 bpp, one plane) 0xAARRGGBB per pixel. Measured on Windows 11 (DrawIconEx DI_NORMAL over white): when
        // any pixel has alpha the icon blends straight alpha and ignores the mask, otherwise AND then XOR, as for a
        // 32-bpp icon resource (decodeImage). Other color formats are a named error.
        CreateIcon(state, instance, width, height, planes, bitsPixel, andBits, xorBits) {
            planes &= 0xff; bitsPixel &= 0xff;
            if (planes !== 1 || bitsPixel !== 32)
                throw Error("StandardWasm user32!CreateIcon: " + planes + " plane(s) of " + bitsPixel + " bpp are not implemented");
            if (width <= 0 || height <= 0 || (andBits >>> 0) === 0 || (xorBits >>> 0) === 0)
                throw Error("StandardWasm user32!CreateIcon: an empty size or a NULL bitmap is not implemented");
            const andStride = ((width + 15) >> 4) * 2;
            const andView = view(state, "CreateIcon", andBits, andStride * height), xorView = view(state, "CreateIcon", xorBits, 4 * width * height);
            const pixels = new Uint32Array(width * height), mask = new Uint8Array(width * height);
            for (let y = 0; y < height; y++)
                for (let x = 0; x < width; x++) {
                    pixels[y * width + x] = xorView.getUint32(4 * (y * width + x), true);
                    mask[y * width + x] = (andView.getUint8(y * andStride + (x >> 3)) >> (7 - (x & 7))) & 1;
                }
            return mint({ width, height, pixels, mask, alpha: pixels.some(p => p >>> 24 !== 0), monochrome: false,
                isIcon: true, hotspot: [width >> 1, height >> 1] });
        },
        GetIconInfo(state, handle, info) {
            const icon = icons.get(handle >>> 0);
            if (!icon) { state.system = invalidCursorHandle; return 0; }
            if (typeof gdi.createMonochromeBitmap !== "function")
                throw Error("StandardWasm user32!GetIconInfo: the 1-bpp mask bitmap needs lane D's gdi.createMonochromeBitmap");
            // A monochrome icon's mask is twice as tall: the AND rows, then the XOR rows (1 = white),
            // and it has no color bitmap (measured, Stage 483).
            const rows = Math.ceil(icon.width / 16) * 2, area = icon.width * icon.height;
            const bits = new Uint8Array(rows * icon.height * (icon.monochrome ? 2 : 1));
            const set = i => { bits[Math.floor(i / icon.width) * rows + ((i % icon.width) >> 3)] |= 0x80 >> (i % icon.width & 7); };
            icon.mask.forEach((bit, i) => { if (bit) set(i); });
            if (icon.monochrome) icon.pixels.forEach((pixel, i) => { if ((pixel & 0xffffff) === 0xffffff) set(area + i); });
            const mask = gdi.createMonochromeBitmap(icon.width, icon.height * (icon.monochrome ? 2 : 1), bits);
            const color = icon.monochrome ? 0 : gdi.createBitmapFromPixels(icon.width, icon.height, icon.pixels);
            const out = view(state, "GetIconInfo", info, 20);
            out.setInt32(0, icon.isIcon ? 1 : 0, true);
            out.setUint32(4, icon.hotspot[0], true);
            out.setUint32(8, icon.hotspot[1], true);
            out.setUint32(12, mask, true);
            out.setUint32(16, color, true);
            return 1;
        },
        DrawIconEx(state, hdc, x, y, handle, cx, cy, step, flickerBrush, flags) {
            const icon = icons.get(handle >>> 0);
            if (!icon) {
                if (isSystemCursor(handle)) throw Error("StandardWasm user32!DrawIconEx: drawing system cursors is not implemented");
                state.system = invalidCursorHandle;
                return 0;
            }
            if ((flickerBrush >>> 0) !== 0) throw Error("StandardWasm user32!DrawIconEx: flicker-free drawing through a brush is not implemented");
            if (step !== 0) throw Error("StandardWasm user32!DrawIconEx: animated cursor steps are not implemented");
            if ((flags & (DI_MASK | DI_IMAGE)) === 0) return 1;
            const width = cx || (flags & DI_DEFAULTSIZE ? systemMetric(11) : icon.width);
            const height = cy || (flags & DI_DEFAULTSIZE ? systemMetric(12) : icon.height);
            // A system icon keeps its resource: at another size DrawIconEx draws that size's own
            // frame (measured at 16 pixels, Stage 483) rather than stretching the 32-pixel image.
            if (icon.frames && (width !== icon.width || height !== icon.height)) {
                const frame = width === height ? icon.frames.get(width) : undefined;
                if (!frame) throw Error("StandardWasm user32!DrawIconEx: drawing a system icon at " + width + "x" + height +
                    " (Windows resamples its resource frames) is not implemented");
                return drawIcon(state, hdc, x, y, frame, width, height, flags);
            }
            return drawIcon(state, hdc, x, y, icon, width, height, flags);
        },
        CopyImage(state, handle, type, cx, cy, flags) {
            if (type === IMAGE_BITMAP) throw Error("StandardWasm user32!CopyImage: IMAGE_BITMAP is not implemented");
            if (type !== IMAGE_ICON && type !== IMAGE_CURSOR) { state.system = invalidParameter; return 0; }
            const icon = icons.get(handle >>> 0);
            if (!icon) {
                if (isSystemCursor(handle)) throw Error("StandardWasm user32!CopyImage: copying system cursors is not implemented");
                state.system = invalidCursorHandle;
                return 0;
            }
            if ((cx && cx !== icon.width) || (cy && cy !== icon.height))
                throw Error("StandardWasm user32!CopyImage: resampling icons is not implemented");
            if (flags & ~LR_COPYDELETEORG) throw Error("StandardWasm user32!CopyImage: flags 0x" + (flags >>> 0).toString(16) + " are not implemented");
            const copy = mint({ ...icon, shared: false, frames: undefined, pixels: icon.pixels.slice(), mask: icon.mask.slice() });
            if ((flags & LR_COPYDELETEORG) && !icon.shared) icons.delete(handle >>> 0);
            return copy;
        },
        // System icons (decision 0139 addendum, Stage 483). LoadIconW(NULL, IDI_*) returns one
        // shared 32x32 icon per id; an unknown id or a string name fails with
        // ERROR_RESOURCE_TYPE_NOT_FOUND. LoadImageW(NULL, ...) returns the same shared icon,
        // whatever size is asked, but only with LR_SHARED.
        // With an hInstance, both load from the module's resources (#417 part B, loadFromModule).
        // LoadIconW is LoadImageW(IMAGE_ICON, 0, 0, LR_SHARED | LR_DEFAULTSIZE): measured to
        // return the same handle.
        LoadIconW(state, instance, name) {
            if ((instance >>> 0) !== 0) return loadFromModule(state, "LoadIconW", instance, name, IMAGE_ICON, 0, 0, LR_SHARED | LR_DEFAULTSIZE);
            return sharedSystemIcon(state, name);
        },
        LoadImageW(state, instance, name, type, cx, cy, flags) {
            if (flags & LR_LOADFROMFILE) throw Error("StandardWasm user32!LoadImageW: LR_LOADFROMFILE is not implemented");
            if ((instance >>> 0) !== 0 && (type === IMAGE_ICON || type === IMAGE_CURSOR))
                return loadFromModule(state, "LoadImageW", instance, name, type, cx, cy, flags);
            if (type !== IMAGE_ICON) throw Error("StandardWasm user32!LoadImageW: image type " + type + " is not implemented" +
                ((instance >>> 0) === 0 ? " for system images" : ""));
            if (!(flags & LR_SHARED)) { state.system = resourceTypeNotFound; return 0; }
            return sharedSystemIcon(state, name);
        },
        // Picks an image id from an RT_GROUP_ICON or RT_GROUP_CURSOR directory as Windows does,
        // fitted to every Stage 483 probe (pickEntry).
        LookupIconIdFromDirectoryEx(state, directory, isIcon, cx, cy, flags) {
            return lookupIconId(state, "LookupIconIdFromDirectoryEx", directory, isIcon, cx, cy, flags);
        },
        LookupIconIdFromDirectory(state, directory, isIcon) {
            return lookupIconId(state, "LookupIconIdFromDirectory", directory, isIcon, 0, 0, 0);
        },
        DestroyIcon(state, handle) { return destroy(state, handle); },
        DestroyCursor(state, handle) { return destroy(state, handle); }
    };

    function lookupIconId(state, entry, directory, isIcon, cx, cy, flags) {
        const header = view(state, entry, directory, 6);
        const count = header.getUint16(4, true);
        if (header.getUint16(2, true) !== (isIcon ? 1 : 2) || count === 0) { state.system = invalidParameter; return 0; }
        return pickEntry(entry, view(state, entry, directory, 6 + 14 * count), isIcon, cx, cy, flags).id;
    }

    // Windows' choice among a group directory's entries (GRPICONDIR / CURSORDIR: a 6-byte header,
    // then 14 bytes per entry), fitted to the Stage 483 probes:
    //   - The target is cx x cy. Zero means SM_CXICON/SM_CYICON (SM_CXCURSOR/SM_CYCURSOR for
    //     cursors) with LR_DEFAULTSIZE, and the first entry's size without it.
    //   - Each entry scores its size cost plus a depth cost; the lowest score wins. Size cost per
    //     axis: a larger entry costs its excess, a smaller one twice its shortfall. Depth cost is
    //     2 x (32 - bits), or 2 x (bits - 1) with LR_MONOCHROME. A tie goes to the higher bit
    //     depth, then to the earlier entry.
    //   - bits is wBitCount, or log2(bColorCount) when that is zero, or 8 with neither.
    //   - Cursor entries are read with the icon layout, as Windows does: the low byte of the WORD
    //     width is the width and the high byte the height (0, so 256). Every cursor entry under 256
    //     pixels therefore has the same height, and only width and depth choose.
    function pickEntry(entry, data, isIcon, cx, cy, flags) {
        const count = data.getUint16(4, true);
        const entries = Array.from({ length: count }, (_, i) => {
            const at = 6 + 14 * i;
            const width = data.getUint8(at) || 256, height = data.getUint8(at + 1) || 256, colors = data.getUint8(at + 2);
            const bits = data.getUint16(at + 6, true) || (colors ? Math.ceil(Math.log2(colors)) : 8);
            if (bits > 32) throw Error("StandardWasm user32!" + entry + ": choosing a " + bits + "-bit directory entry is not implemented");
            return { width, height, bits, id: data.getUint16(at + 12, true) };
        });
        const targetWidth = cx || (flags & LR_DEFAULTSIZE ? systemMetric(isIcon ? 11 : 13) : entries[0].width);
        const targetHeight = cy || (flags & LR_DEFAULTSIZE ? systemMetric(isIcon ? 12 : 14) : entries[0].height);
        const cost = (size, target) => size < target ? 2 * (target - size) : size - target;
        const score = e => cost(e.width, targetWidth) + cost(e.height, targetHeight) + 2 * (flags & LR_MONOCHROME ? e.bits - 1 : 32 - e.bits);
        let pick = entries[0];
        for (const e of entries.slice(1)) {
            if (score(e) < score(pick) || (score(e) === score(pick) && e.bits > pick.bits)) pick = e;
        }
        return pick;
    }

    // LoadIconW / LoadImageW(IMAGE_ICON or IMAGE_CURSOR) from a module's resources, measured on
    // Windows 11 x86 (Stage 483):
    //   - The name is an integer id or a string; strings match case-insensitively and "#123"
    //     names id 123. The RT_GROUP_ICON / RT_GROUP_CURSOR resource picks an image (pickEntry),
    //     then RT_ICON / RT_CURSOR holds its bytes. A missing group fails with
    //     ERROR_RESOURCE_TYPE_NOT_FOUND (1813), also when only the other kind has that name.
    //   - Language: LANG_NEUTRAL first, then uiLanguage, then the first language listed.
    //   - Size: cx/cy, else SM_CXICON/SM_CXCURSOR with LR_DEFAULTSIZE, else the chosen image's
    //     own size. Windows resamples a chosen image of another size; that is a named error here.
    //   - LR_SHARED returns one handle per module, kind, name and size; destroying it succeeds and
    //     changes nothing. Without LR_SHARED every call creates a new icon.
    //   - Drawing at another size stretches the loaded image (it does not go back to the
    //     resource, unlike the system icons).
    // Other load flags are named errors.
    const moduleIcons = new Map();
    function loadFromModule(state, entry, instance, name, type, cx, cy, flags) {
        const fail = problem => Error("StandardWasm user32!" + entry + ": " + problem);
        if (flags & ~(LR_SHARED | LR_DEFAULTSIZE)) throw fail("load flags 0x" + (flags >>> 0).toString(16) + " are not implemented for module resources");
        const handle = instance >>> 0;
        const image = moduleImage?.(handle);
        if (!image) throw fail("hInstance 0x" + handle.toString(16) + " is not a module whose PE image this host has" +
            (moduleImage ? "" : " (no moduleImage lookup is connected)"));
        const key = resourceName(state, entry, name);
        const isIcon = type === IMAGE_ICON;
        const group = pickLanguage(entry, handle, readPeResourceLanguages(image, isIcon ? RT_GROUP_ICON : RT_GROUP_CURSOR, key));
        if (!group) { state.system = resourceTypeNotFound; return 0; }
        const directory = new DataView(group.buffer, group.byteOffset, group.byteLength);
        if (group.length < 6 || directory.getUint16(2, true) !== (isIcon ? 1 : 2) || group.length < 6 + 14 * directory.getUint16(4, true) ||
            directory.getUint16(4, true) === 0)
            throw fail("the module's " + (isIcon ? "RT_GROUP_ICON" : "RT_GROUP_CURSOR") + " " + JSON.stringify(key) + " is not a valid group directory");
        const width = cx || (flags & LR_DEFAULTSIZE ? systemMetric(isIcon ? 11 : 13) : 0);
        const height = cy || (flags & LR_DEFAULTSIZE ? systemMetric(isIcon ? 12 : 14) : 0);
        const sharedKey = [handle, type, typeof key === "string" ? key.toUpperCase() : key, width, height].join("|");
        if (flags & LR_SHARED && moduleIcons.has(sharedKey)) return moduleIcons.get(sharedKey);
        const id = pickEntry(entry, directory, isIcon, width, height, 0).id;
        const bits = pickLanguage(entry, handle, readPeResourceLanguages(image, isIcon ? RT_ICON : RT_CURSOR, id));
        if (!bits) throw fail("the module's group " + JSON.stringify(key) + " names " + (isIcon ? "RT_ICON " : "RT_CURSOR ") + id + ", which the module lacks");
        const icon = decodeImage(entry, new DataView(bits.buffer, bits.byteOffset, bits.byteLength), isIcon);
        if (!icon) throw fail("the module's " + (isIcon ? "RT_ICON " : "RT_CURSOR ") + id + " has an empty bitmap");
        if ((width && width !== icon.width) || (height && height !== icon.height))
            throw fail("resampling the module's " + icon.width + "x" + icon.height + " image to " + (width || icon.width) + "x" +
                (height || icon.height) + " is not implemented");
        icon.shared = (flags & LR_SHARED) !== 0;
        const result = mint(icon);
        if (icon.shared) moduleIcons.set(sharedKey, result);
        return result;
    }

    // A resource name argument: an integer id (MAKEINTRESOURCE, below 0x10000) or a pointer to a
    // NUL-terminated UTF-16 string.
    // "#123" names the integer id 123, as in FindResource.
    function resourceName(state, entry, name) {
        const address = name >>> 0;
        if (address <= 0xffff) return address;
        let text = "";
        for (let at = address; ; at += 2) {
            const unit = view(state, entry, at, 2).getUint16(0, true);
            if (unit === 0) break;
            text += String.fromCharCode(unit);
        }
        return /^#\d+$/.test(text) && Number(text.slice(1)) <= 0xffff ? Number(text.slice(1)) : text;
    }

    // LANG_NEUTRAL, then uiLanguage, then the first language (ascending ids), as measured with
    // en-US as the Windows UI language. Windows also tries other user and system defaults first;
    // no Stage 483 case can tell those apart from en-US.
    function pickLanguage(entry, handle, languages) {
        if (languages === null) throw Error("StandardWasm user32!" + entry + ": the module image for hInstance 0x" + handle.toString(16) +
            " is not a PE file with a resource directory");
        const found = languages.find(l => l.language === 0) ?? languages.find(l => l.language === uiLanguage) ?? languages[0];
        return found?.bytes;
    }

    const systemIcons = new Map();
    function sharedSystemIcon(state, name) {
        const id = name >>> 0;
        let handle = systemIcons.get(id);
        if (!handle) {
            const image = id <= 0xffff ? systemIconImage(id) : undefined;
            if (!image) { state.system = resourceTypeNotFound; return 0; }
            handle = mint(image);
            systemIcons.set(id, handle);
        }
        return handle;
    }

    function destroy(state, handle) {
        // Shared icons are never destroyed; the call still succeeds.
        if (icons.get(handle >>> 0)?.shared) return 1;
        if (icons.delete(handle >>> 0)) return 1;
        // Shared system cursors are never destroyed; the call still succeeds.
        if (isSystemCursor(handle)) return 1;
        state.system = invalidCursorHandle;
        return 0;
    }

    const registry = Object.create(null);
    for (const [name, entry] of Object.entries(user)) registry["user32!" + name] = entry;
    return {
        registry,
        // { width, height, pixels (0xAARRGGBB as stored), mask (1 = AND bit), alpha, isIcon, hotspot }
        // for a created icon or cursor, or undefined.
        iconImage: handle => icons.get(handle >>> 0),
        // Win32Web: a new icon from 32-bpp pixels (0xAARRGGBB as stored) and an AND mask (1 per masked pixel), for GDI+'s
        // GdipCreateHICONFromBitmap; its hotspot is the centre, as for any icon.
        createIcon: (width, height, pixels, mask) => mint({ width, height, pixels, mask, alpha: pixels.some(p => p >>> 24 !== 0),
            isIcon: true, hotspot: [width >> 1, height >> 1] })
    };
}
