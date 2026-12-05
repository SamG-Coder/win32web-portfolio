// gdi32 (and the drawing entries of user32) for the browser host: device contexts, GDI objects,
// clipping, coordinate origins and the core raster primitives (lane D, issue #330,
// decision 0116), and text drawing from the Windows glyph snapshot (decision 0117).
//
// createGdiHost returns a decision 0083 registry ("gdi32!Entry" -> function(state, ...args)),
// plus the window-DC interface lane C's BeginPaint/GetDC use (decision 0116, C<->D handoff).
// An entry that is reached but not implemented is absent from the registry, so the module
// raises EntryPointNotFoundException naming it. An implemented entry that meets a parameter
// combination this milestone does not model throws a host Error naming the entry and the
// combination. Neither is ever a silent approximation.
//
// Win32 semantics reproduced here were measured on Windows 11 x86 (10.0.26300) by the Stage
// 380/381 oracles and the probes recorded in decision 0116:
// - Handles follow the Windows layout: index in the low 16 bits, object type in bits 16..22,
//   0x00800000 for stock objects, and a reuse counter in the top byte. Stock objects keep the
//   handle values Windows 11 reports.
// - DeleteObject on a selected pen, brush, font or bitmap returns TRUE but leaves the object
//   alive and selected. A second DeleteObject then returns FALSE. Stock objects and system
//   color brushes ignore deletion and return TRUE.
// - A deleted DC handle still reports OBJ_DC from GetObjectType (Windows caches DC handles),
//   but every other call on it fails.
// - All drawing happens in MM_TEXT: device = logical - window origin + viewport origin.
//   Clip regions are kept in device coordinates, as in GDI.

import systemFontWidths from "./system-font-widths.json" with { type: "json" };
import { createCanvasBackend, createGuestSurface } from "./gdi-backend-canvas.mjs";
import * as Region from "./gdi-region.mjs";
import { createClassicDrawing } from "./user32-classic-draw.mjs";
import { actualFace, createTextHost, describeLogFont, logFontBytes, stockLogFonts, textMetricBytes } from "./text-host.mjs";
import { blendChannel, blendWindowChannel, channelsOf, decorationOf, glyphSet, maxLevel } from "./gdi-glyphs.mjs";
import { DT, layoutDrawText } from "./gdi-drawtext.mjs";

// GetObjectType results.
const objPen = 1, objBrush = 2, objDc = 3, objPal = 5, objFont = 6, objBitmap = 7, objRegion = 8, objMemDc = 10;
// Handle type tags (bits 16..22) as Windows assigns them.
const tagDc = 0x01, tagRegion = 0x04, tagBitmap = 0x05, tagPalette = 0x08, tagFont = 0x0a, tagBrush = 0x10, tagPen = 0x30;
const clrInvalid = 0xffffffff;
const errorInvalidHandle = 6, errorInvalidParameter = 87;

// Windows 11 default system colors (GetSysColor 0..30), as the Stage 380 oracle reads them.
export const windowsSystemColors = Object.freeze([
    0xc8c8c8, 0x000000, 0xd1b499, 0xdbcdbf, 0xf0f0f0, 0xffffff, 0x646464, 0x000000, 0x000000, 0x000000,
    0xb4b4b4, 0xfcf7f4, 0xababab, 0xd47800, 0xffffff, 0xf0f0f0, 0xa0a0a0, 0x6d6d6d, 0x000000, 0x000000,
    0xffffff, 0x696969, 0xe3e3e3, 0x000000, 0xe1ffff, 0x000000, 0xcc6600, 0xead1b9, 0xf2e4d7, 0xd47800,
    0xf0f0f0
]);

// The System font's TEXTMETRICW on Windows 11 (the default font of every new DC).
// The stock System font's recorded character widths (tools/SystemFontWidths), and a code unit's index in them.
const systemFontIndex = unit => {
    let base = 0;
    for (const [first, last] of systemFontWidths.ranges) {
        if (unit >= first && unit <= last) return base + unit - first;
        base += last - first + 1;
    }
    return -1;
};
const systemTextMetric = (() => {
    const bytes = new Uint8Array(textMetricBytes);
    const view = new DataView(bytes.buffer);
    [16, 13, 3, 3, 0, 7, 14, 700, 0, 96, 96].forEach((value, i) => view.setInt32(4 * i, value, true));
    [0x20, 0x2122, 0x20ac, 0x20].forEach((value, i) => view.setUint16(44 + 2 * i, value, true));
    bytes[55] = 0x21; // TMPF_FIXED_PITCH bit clear means variable pitch; FF_SWISS
    return bytes;
})();

// COLORREF 0x00BBGGRR <-> DIB pixel 0x00RRGGBB. PALETTERGB (0x02 high byte) means the nearest
// color, which on a 32-bpp surface is the RGB value itself.
function pixelOf(entry, color) {
    const flags = color >>> 24;
    if (flags !== 0 && flags !== 2)
        throw Error("StandardWasm " + entry + ": COLORREF 0x" + (color >>> 0).toString(16) +
            " (palette indices or invalid colors) is not implemented");
    return ((color & 0xff) << 16 | (color & 0xff00) | (color >>> 16 & 0xff)) >>> 0;
}
const colorOf = pixel => ((pixel & 0xff) << 16 | (pixel & 0xff00) | (pixel >>> 16 & 0xff)) >>> 0;

// DEFAULT_PALETTE's 20 PALETTEENTRY values (red | green << 8 | blue << 16 | flags << 24), as Windows
// 11 reports them (Stage 482, decision 0141).
const defaultPaletteEntries = [0x000000, 0x000080, 0x008000, 0x008080, 0x800000, 0x800080, 0x808000, 0xc0c0c0, 0xc0dcc0,
    0xf0caa6, 0xf0fbff, 0xa4a0a0, 0x808080, 0x0000ff, 0x00ff00, 0x00ffff, 0xff0000, 0xff00ff, 0xffff00, 0xffffff];
// Palette objects hold PALETTEENTRY values as a Uint32Array (red | green << 8 | blue << 16 |
// flags << 24, lane D's shape on #329).
const paletteValues = values => Uint32Array.from(values, value => value >>> 0);

export function createGdiHost({ backend = createCanvasBackend(), displayCapabilities, systemColors = windowsSystemColors,
    onApproximateFont, extensions = [] } = {}) {
    const text = createTextHost(backend, onApproximateFont);
    let windowDCReleased;
    const objects = new Map();
    const freeIndices = [];
    const reuse = new Map(); // index -> last uniqueness byte
    let nextIndex = 0x100;   // below 0x100: stock objects and system color brushes
    // Windows' per-process GDI quota; creation fails with a null handle beyond it.
    const quota = 10000;
    let live = 0;
    const windowDCCache = []; // released window DC handles, reused by acquireWindowDC (Windows' DC cache)
    const deadDcs = [], deadDcLimit = 256; // deleted DC handles still reserved, oldest first
    let lastDIBits = null;

    function mint(tag, object) {
        if (live >= quota) return 0;
        const index = freeIndices.length ? freeIndices.pop() : nextIndex++;
        if (index > 0xffff) throw new RangeError("StandardWasm GDI handle indices are exhausted.");
        const unique = ((reuse.get(index) ?? 0) + 1) & 0xff || 1;
        reuse.set(index, unique);
        const handle = ((unique << 24) | (tag << 16) | index) >>> 0;
        objects.set(handle, object);
        live++;
        return handle;
    }

    function release(handle) {
        // A DIB section's pixels go back to the guest-page arena.
        const dib = objects.get(handle)?.dib;
        if (dib) dibArena(dib.memory).free.push([dib.address, dib.bytes]);
        objects.delete(handle);
        freeIndices.push(handle & 0xffff);
        live--;
    }

    // Stock objects, with the handles Windows 11 reports.
    const stock = new Map();
    function addStock(index, handle, object) {
        object.stock = true;
        objects.set(handle >>> 0, object);
        stock.set(index, handle >>> 0);
    }
    addStock(0, 0x00900010, { kind: "brush", style: 0, color: 0xffffff });
    addStock(1, 0x00900014, { kind: "brush", style: 0, color: 0xc0c0c0 });
    addStock(2, 0x00900012, { kind: "brush", style: 0, color: 0x808080 });
    addStock(3, 0x00900013, { kind: "brush", style: 0, color: 0x404040 });
    addStock(4, 0x00900011, { kind: "brush", style: 0, color: 0x000000 });
    addStock(5, 0x00900015, { kind: "brush", style: 1, color: 0x000000 });
    addStock(6, 0x00b00018, { kind: "pen", style: 0, width: 0, color: 0xffffff });
    addStock(7, 0x00b00017, { kind: "pen", style: 0, width: 0, color: 0x000000 });
    addStock(8, 0x00b00016, { kind: "pen", style: 5, width: 1, color: 0x000000 });
    addStock(10, 0x018a06ee, { kind: "font", logFont: stockLogFonts[10]() });
    addStock(11, 0x008a0024, { kind: "font", logFont: stockLogFonts[11]() });
    addStock(12, 0x008a0023, { kind: "font", logFont: stockLogFonts[12]() });
    addStock(13, 0x028a06ef, { kind: "font", logFont: stockLogFonts[13](), textMetric: systemTextMetric });
    addStock(16, 0x028a06b2, { kind: "font", logFont: stockLogFonts[16]() });
    addStock(17, 0x018a06b4, { kind: "font", logFont: stockLogFonts[17]() });
    addStock(15, 0x0088000b, { kind: "palette", entries: paletteValues(defaultPaletteEntries) });
    addStock(18, 0x0190001c, { kind: "brush", style: 0, color: 0xffffff, dcColor: true });
    addStock(19, 0x00b00019, { kind: "pen", style: 0, width: 0, color: 0x000000, dcColor: true });
    // The 1x1 monochrome bitmap every memory DC starts with.
    const defaultBitmap = 0x0085000f;
    addStock(21, defaultBitmap, { kind: "bitmap", width: 1, height: 1, bitsPerPixel: 1, rows: new Uint8Array(2), surface: null });

    // System color brushes: stable handles that ignore deletion, like stock objects.
    const systemBrushes = new Map();
    function systemBrush(index) {
        if (!Number.isInteger(index) || index < 0 || index >= systemColors.length) return 0;
        let handle = systemBrushes.get(index);
        if (!handle) {
            handle = (0x00100040 + index) >>> 0;
            objects.set(handle, { kind: "brush", style: 0, color: systemColors[index], stock: true });
            systemBrushes.set(index, handle);
        }
        return handle;
    }

    function fail(state, error) {
        state.system = error;
        return 0;
    }

    // Guest memory. Every call makes a fresh view, because memory.grow detaches buffers.
    function guest(state, entry, address, length) {
        if (!(state.memory instanceof WebAssembly.Memory))
            throw Error("StandardWasm " + entry + " dereferences a pointer, but the host set no state.memory");
        const start = address >>> 0;
        if (start === 0 || start + length > state.memory.buffer.byteLength)
            throw Error("StandardWasm: access violation at native address " + start + " in " + entry);
        return new DataView(state.memory.buffer, start, length);
    }
    const readInts = (view, count) => Array.from({ length: count }, (_, i) => view.getInt32(4 * i, true));
    const writeInts = (view, values) => values.forEach((value, i) => view.setInt32(4 * i, value, true));
    function writePoint(state, entry, address, x, y) {
        if ((address >>> 0) !== 0) writeInts(guest(state, entry, address, 8), [x, y]);
    }

    const objectOf = handle => objects.get(handle >>> 0);
    const dcOf = handle => {
        const dc = objectOf(handle);
        return dc && dc.kind === "dc" ? dc : undefined;
    };

    function charWidths(state, entry, hdc, first, last, buffer) {
        const dc = dcOf(hdc);
        first >>>= 0; last >>>= 0;
        if (!dc || last < first || (buffer >>> 0) === 0) return 0;
        if (last > 0xffff) throw Error("StandardWasm " + entry + ": characters above U+FFFF are not implemented");
        const { font, description } = fontDescription(dc.state.font);
        if (font.textMetric) throw Error("StandardWasm " + entry + ": the widths of the stock " + description.face + " font are not implemented");
        const codes = Array.from({ length: last - first + 1 }, (_, i) => first + i);
        writeInts(guest(state, entry, buffer, 4 * codes.length), text.advances(description, codes));
        return 1;
    }

    function mapPoints(state, entry, hdc, points, count, map) {
        const dc = dcOf(hdc);
        if (!dc || count < 0) return 0;
        if (count === 0) return 1;
        const view = guest(state, entry, points, 8 * count);
        const values = readInts(view, 2 * count);
        for (let i = 0; i < count; i++) writeInts(new DataView(view.buffer, view.byteOffset + 8 * i, 8), map(dc, values[2 * i], values[2 * i + 1]));
        return 1;
    }

    // Win32Web: a LOGFONTW from CreateFont's arguments (five LONGs, eight BYTEs, the face).
    function createFontFrom(state, entry, longs, bytes, face) {
        const logFont = new Uint8Array(logFontBytes), view = new DataView(logFont.buffer);
        longs.forEach((value, i) => view.setInt32(4 * i, value | 0, true));
        bytes.forEach((value, i) => view.setUint8(20 + i, value & 0xff));
        [...face].slice(0, 31).forEach((ch, i) => view.setUint16(28 + 2 * i, ch.charCodeAt(0), true));
        return mint(tagFont, { kind: "font", logFont });
    }
    // A NUL-terminated face name (UTF-16 or ANSI), or "" for NULL.
    function readFace(state, entry, pointer, unit) {
        if ((pointer >>> 0) === 0) return "";
        const buffer = state.memory.buffer, at = pointer >>> 0;
        let face = "";
        for (let i = 0; i < 64; i++) {
            const code = unit === 2 ? new DataView(buffer).getUint16(at + 2 * i, true) : new Uint8Array(buffer)[at + i];
            if (code === 0) return face;
            if (unit === 1 && code >= 0x80) throw Error("StandardWasm " + entry + ": a non-ASCII ANSI face name is not implemented");
            face += String.fromCharCode(code);
        }
        return face;
    }

    // ---------------------------------------------------------------- device contexts

    function defaultDcState() {
        return {
            pen: stock.get(7), brush: stock.get(0), font: stock.get(13), bitmap: defaultBitmap, palette: stock.get(15),
            textColor: 0, bkColor: 0xffffff, bkMode: 2, rop2: 13, textAlign: 0, stretchMode: 1,
            mapMode: 1, graphicsMode: 1, viewportOrg: [0, 0], windowOrg: [0, 0], brushOrg: [0, 0], position: [0, 0],
            dcBrushColor: 0xffffff, dcPenColor: 0, clip: null
        };
    }

    const selectedKinds = ["pen", "brush", "font", "bitmap"];
    function retain(handle, delta) {
        const object = objectOf(handle);
        if (object && !object.stock) object.selections = (object.selections ?? 0) + delta;
    }

    // Ends a DC: releases what it selected. The handle stays reserved and keeps reporting OBJ_DC, as on Windows.
    function endDc(hdc) {
        const dc = dcOf(hdc);
        if (!dc) return false;
        for (const kind of selectedKinds) retain(dc.state[kind], -1);
        for (const saved of dc.saved) for (const kind of selectedKinds) retain(saved[kind], -1);
        objects.set(hdc >>> 0, { kind: "dead-dc" });
        return true;
    }

    function createDc(memory, extra) {
        const dc = { kind: "dc", memory, state: defaultDcState(), saved: [], ...extra };
        return mint(tagDc, dc);
    }

    // The device rectangle a DC can draw into: its bitmap for a memory DC, its window area for a
    // window DC. Device coordinates are relative to the DC's own origin.
    function deviceBounds(dc) {
        if (!dc.memory) return Region.boundingBox(dc.visible);
        const bitmap = objectOf(dc.state.bitmap);
        return [0, 0, bitmap.width, bitmap.height];
    }

    function visibleRegion(dc) {
        // Win32Web: while a window prints itself (WM_PRINT, withDeviceOrigin) the DC reaches only that window's part.
        if (dc.printBounds) return dc.printBounds;
        return dc.memory ? Region.rectRegion(...deviceBounds(dc)) : dc.visible;
    }

    // The region drawing reaches, in DC device coordinates.
    function effectiveClip(dc) {
        const visible = visibleRegion(dc);
        return dc.state.clip ? Region.intersectRegions(dc.state.clip, visible) : visible;
    }

    function surfaceOf(dc, entry) {
        if (!dc.memory) return dc.surface;
        const bitmap = objectOf(dc.state.bitmap);
        if (bitmap.bitsPerPixel !== 32)
            throw Error("StandardWasm " + entry + ": drawing on a " + bitmap.bitsPerPixel + "-bpp bitmap is not implemented");
        return bitmap.surface;
    }

    const toDevice = (dc, x, y) => [x - dc.state.windowOrg[0] + dc.state.viewportOrg[0], y - dc.state.windowOrg[1] + dc.state.viewportOrg[1]];
    const toLogical = (dc, x, y) => [x + dc.state.windowOrg[0] - dc.state.viewportOrg[0], y + dc.state.windowOrg[1] - dc.state.viewportOrg[1]];

    function deviceRect(dc, left, top, right, bottom) {
        const [l, t] = toDevice(dc, left, top), [r, b] = toDevice(dc, right, bottom);
        return [l, t, r, b];
    }

    // Translates clipped DC device rectangles into surface coordinates.
    function onSurface(dc, rects) {
        const [x, y] = dc.origin ?? [0, 0];
        return x === 0 && y === 0 ? rects : rects.map(([l, t, r, b]) => [l + x, t + y, r + x, b + y]);
    }

    function brushPixel(dc, entry, brushHandle) {
        const brush = objectOf(brushHandle);
        if (!brush || brush.kind !== "brush") return undefined;
        if (brush.style === 1) return null; // BS_NULL
        if (brush.style === 3) {
            // A pattern brush: the pixel at a surface position, tiled from the brush origin (device coordinates).
            const { width, height, monochrome, bits, pixels } = brush.pattern;
            const [ox, oy] = dc.origin ?? [0, 0], [bx, by] = dc.state.brushOrg;
            const foreground = pixelOf(entry, dc.state.textColor), background = pixelOf(entry, dc.state.bkColor);
            const index = (x, y) => (((y - oy - by) % height + height) % height) * width + (((x - ox - bx) % width + width) % width);
            return monochrome ? { at: (x, y) => bits[index(x, y)] ? background : foreground } : { at: (x, y) => pixels[index(x, y)] };
        }
        if (brush.style !== 0) throw Error("StandardWasm " + entry + ": brush style " + brush.style + " is not implemented");
        return pixelOf(entry, brush.dcColor ? dc.state.dcBrushColor : brush.color);
    }

    // The pen as a cosmetic one-pixel pen, or null for PS_NULL.
    function penPixel(dc, entry) {
        const pen = objectOf(dc.state.pen);
        if (pen.style === 5) return null;
        if (pen.style !== 0 && pen.style !== 6)
            throw Error("StandardWasm " + entry + ": pen style " + pen.style + " is not implemented");
        if (pen.width > 1) throw Error("StandardWasm " + entry + ": geometric pens wider than one pixel are not implemented");
        return pixelOf(entry, pen.dcColor ? dc.state.dcPenColor : pen.color);
    }

    // Fills logical rectangle edges (already ordered) with a raster operation.
    function fillDevice(dc, entry, rect, pixel, rop, kind) {
        if (Region.isEmptyRect(rect)) return;
        const rects = Region.clipRect(rect, effectiveClip(dc));
        if (rects.length === 0) return;
        const surface = surfaceOf(dc, entry);
        if (kind === "rop2") surface.fillRects(onSurface(dc, rects), pixel, rop);
        else surface.patternBlt(onSurface(dc, rects), pixel, rop);
    }

    // Win32Web: Rectangle with a geometric pen wider than one pixel (documented; TO RECORD the exact
    // pixels): PS_INSIDEFRAME keeps the whole frame inside the rectangle; PS_SOLID centres a band of the
    // pen's width on the one-pixel outline (x = left and x = right - 1, likewise y), floor(width / 2) of it
    // outside. The four bands do not overlap, so the raster operation applies once per pixel; the brush
    // fills what the frame leaves inside. Other pen styles are named errors.
    function wideRectangle(dc, entry, [l, t, r, b], pen) {
        if (pen.style !== 0 && pen.style !== 6)
            throw Error("StandardWasm " + entry + ": geometric pen style " + pen.style + " is not implemented");
        const width = pen.width;
        const pixel = pixelOf(entry, pen.dcColor ? dc.state.dcPenColor : pen.color);
        const brush = brushPixel(dc, entry, dc.state.brush);
        let outer;
        if (pen.style === 6) outer = [l, t, r, b];
        else { const out = Math.floor(width / 2); outer = [l - out, t - out, r - 1 - out + width, b - 1 - out + width]; }
        const [ol, ot, or, ob] = outer;
        const inner = [Math.min(ol + width, or), Math.min(ot + width, ob), Math.max(or - width, ol), Math.max(ob - width, ot)];
        if (brush !== null && inner[2] > inner[0] && inner[3] > inner[1]) fillDevice(dc, entry, inner, brush, dc.state.rop2, "rop2");
        const bands = [[ol, ot, or, inner[1]], [ol, inner[3], or, ob], [ol, inner[1], inner[0], inner[3]], [inner[2], inner[1], or, inner[3]]];
        for (const band of bands) if (band[2] > band[0] && band[3] > band[1]) fillDevice(dc, entry, band, pixel, dc.state.rop2, "rop2");
        return 1;
    }

    function plotDevice(dc, entry, points, pixel) {
        const clip = effectiveClip(dc);
        const kept = [];
        const [x, y] = dc.origin ?? [0, 0];
        for (let i = 0; i < points.length; i += 2)
            if (Region.regionContains(clip, points[i], points[i + 1])) kept.push(points[i] + x, points[i + 1] + y);
        if (kept.length) surfaceOf(dc, entry).plot(kept, pixel, dc.state.rop2);
    }

    // Cosmetic line pixels from (x0, y0) toward (x1, y1), excluding the end point. Axis lines are
    // spans. Diagonal lines use Bresenham with GDI's tie bias: octants 3, 5, 6 and 8 (counting
    // counterclockwise from +x, y down) round their minor axis down on an exact half, the others
    // up, which is how GDI keeps a line and its reverse on the same pixels.
    function linePoints(x0, y0, x1, y1) {
        const points = [];
        const dx = x1 - x0, dy = y1 - y0;
        const adx = Math.abs(dx), ady = Math.abs(dy);
        const sx = Math.sign(dx), sy = Math.sign(dy);
        const octant = dy > 0 ? (dx > 0 ? (dx > dy ? 1 : 2) : (-dx > dy ? 4 : 3))
            : (dx < 0 ? (-dx > -dy ? 5 : 6) : (dx > -dy ? 8 : 7));
        const bias = (1 << (octant - 1)) & 0xb4 ? 1 : 0;
        let x = x0, y = y0;
        if (adx >= ady) {
            let error = 2 * ady - adx;
            for (let i = 0; i < adx; i++) {
                points.push(x, y);
                if (error + bias > 0) { y += sy; error += 2 * ady - 2 * adx; } else error += 2 * ady;
                x += sx;
            }
        } else {
            let error = 2 * adx - ady;
            for (let i = 0; i < ady; i++) {
                points.push(x, y);
                if (error + bias > 0) { x += sx; error += 2 * adx - 2 * ady; } else error += 2 * adx;
                y += sy;
            }
        }
        return points;
    }

    function drawLine(dc, entry, x0, y0, x1, y1, pixel) {
        const [a, b] = toDevice(dc, x0, y0), [c, d] = toDevice(dc, x1, y1);
        plotDevice(dc, entry, linePoints(a, b, c, d), pixel);
    }

    function select(dcHandle, handle) {
        const dc = dcOf(dcHandle), object = objectOf(handle);
        if (!dc || !object) return 0;
        const state = dc.state;
        if (object.kind === "region") return setClip(dc, Region.offsetRegion(object.region, 0, 0), 5);
        if (object.kind === "bitmap") {
            if (!dc.memory) return 0;
            if (handle >>> 0 !== defaultBitmap && (object.selections ?? 0) > 0 && state.bitmap !== handle >>> 0) return 0;
        }
        if (!selectedKinds.includes(object.kind)) return 0;
        const previous = state[object.kind];
        if (previous === handle >>> 0) return previous;
        retain(previous, -1);
        retain(handle, 1);
        state[object.kind] = handle >>> 0;
        return previous;
    }

    // Replaces the clip region (device coordinates) through ExtSelectClipRgn's modes.
    function setClip(dc, region, mode) {
        const current = dc.state.clip ?? visibleRegion(dc);
        let next;
        switch (mode) {
            case 5: next = region; break;                                      // RGN_COPY
            case 1: next = Region.intersectRegions(current, region); break;    // RGN_AND
            case 2: next = Region.unionRegions(current, region); break;        // RGN_OR
            case 3: next = Region.xorRegions(current, region); break;          // RGN_XOR
            case 4: next = Region.subtractRegions(current, region); break;     // RGN_DIFF
            default: return 0;
        }
        dc.state.clip = next;
        return Region.complexity(effectiveClip(dc));
    }

    function cloneState(state) {
        return { ...state, viewportOrg: [...state.viewportOrg], windowOrg: [...state.windowOrg], brushOrg: [...state.brushOrg],
            position: [...state.position], clip: state.clip && state.clip.map(rect => [...rect]) };
    }

    // ---------------------------------------------------------------- objects

    // A 1-bpp bitmap's WORD-aligned row stride, as CreateBitmap(w, h, 1, 1, bits) reads it.
    const monochromeStride = width => ((width + 15) >> 4) * 2;

    // 32-bpp bitmaps hold a backend surface. 1-bpp bitmaps (lane D2, decision 0139) hold
    // top-down WORD-aligned rows; they can be selected, read (GetObject, GetDIBits) and used as a
    // BitBlt/StretchBlt source, while drawing into them stays a named error (surfaceOf).
    function createBitmapObject(entry, width, height, bitsPerPixel) {
        if (width === 0 || height === 0) return defaultBitmap;
        if (width < 0 || height < 0) return 0;
        if (bitsPerPixel === 1)
            return mint(tagBitmap, { kind: "bitmap", width, height, bitsPerPixel, rows: new Uint8Array(monochromeStride(width) * height), surface: null });
        if (bitsPerPixel !== 32) throw Error("StandardWasm " + entry + ": " + bitsPerPixel + "-bpp bitmaps are not implemented");
        return mint(tagBitmap, { kind: "bitmap", width, height, bitsPerPixel, surface: backend.createSurface(width, height) });
    }

    // Whether any live DC, or a state it saved, selects the palette.
    const paletteSelected = handle => [...objects.values()].some(object => object.kind === "dc" &&
        (object.state.palette === handle || object.saved.some(saved => saved.palette === handle)));
    // A 1-bpp bitmap's bit at (x, y).
    const monochromeBit = (bitmap, x, y) => (bitmap.rows[y * monochromeStride(bitmap.width) + (x >> 3)] >> (7 - (x & 7))) & 1;

    // DIB section pixels live in guest memory, in pages this host appends with memory.grow and
    // owns (the resource-host and GDI+ pattern), reused first-fit once their bitmap is deleted.
    const arenas = new WeakMap();
    const dibArena = memory => { let arena = arenas.get(memory); if (!arena) arenas.set(memory, arena = { free: [] }); return arena; };
    function allocateDib(memory, bytes) {
        const arena = dibArena(memory), size = Math.ceil(bytes / 8) * 8;
        const index = arena.free.findIndex(([, length]) => length >= size);
        let address;
        if (index >= 0) {
            const [start, length] = arena.free[index];
            address = start;
            if (length === size) arena.free.splice(index, 1);
            else arena.free[index] = [start + size, length - size];
        } else {
            const pageSize = 65536, pages = Math.ceil(size / pageSize);
            address = memory.grow(pages) * pageSize;
            if (pages * pageSize > size) arena.free.push([address + size, pages * pageSize - size]);
        }
        new Uint8Array(memory.buffer, address, size).fill(0);
        return { address, bytes: size };
    }

    function deleteObject(handle) {
        const object = objectOf(handle);
        if (!object || object.kind === "dc" || object.kind === "dead-dc") return 0;
        if (object.stock) return 1;
        // Unlike pens, brushes, fonts and bitmaps, a selected palette is not deleted: DeleteObject
        // fails (measured, Stage 482).
        if (object.kind === "palette" && paletteSelected(handle >>> 0)) return 0;
        if (object.deleteRequested) return 0;
        if ((object.selections ?? 0) > 0) {
            object.deleteRequested = true;
            return 1;
        }
        release(handle >>> 0);
        return 1;
    }

    function fontDescription(fontHandle) {
        const font = objectOf(fontHandle);
        return { font, description: describeLogFont(font.logFont) };
    }

    // ---------------------------------------------------------------- registry

    const gdi = {
        CreateCompatibleDC(state, hdc) {
            if (hdc !== 0 && !dcOf(hdc)) return fail(state, errorInvalidHandle);
            return createDc(true);
        },
        DeleteDC(state, hdc) {
            if (!endDc(hdc)) return 0;
            // Win32Web: no longer counted against the quota; its slot is freed once deadDcLimit DCs were deleted after
            // it, as Windows eventually reuses a deleted handle's slot.
            deadDcs.push(hdc >>> 0);
            live--;
            if (deadDcs.length > deadDcLimit) {
                const oldest = deadDcs.shift();
                if (objects.get(oldest)?.kind === "dead-dc") { objects.delete(oldest); freeIndices.push(oldest & 0xffff); }
            }
            return 1;
        },
        SaveDC(state, hdc) {
            const dc = dcOf(hdc);
            if (!dc) return 0;
            for (const kind of selectedKinds) retain(dc.state[kind], 1);
            dc.saved.push(cloneState(dc.state));
            return dc.saved.length;
        },
        RestoreDC(state, hdc, level) {
            const dc = dcOf(hdc);
            if (!dc || level === 0) return 0;
            const target = level < 0 ? dc.saved.length + level : level - 1;
            if (target < 0 || target >= dc.saved.length) return 0;
            const restored = dc.saved[target];
            for (const discarded of dc.saved.slice(target + 1)) for (const kind of selectedKinds) retain(discarded[kind], -1);
            for (const kind of selectedKinds) retain(dc.state[kind], -1);
            dc.saved.length = target;
            dc.state = restored;
            return 1;
        },
        SelectObject(state, hdc, handle) { return select(hdc, handle); },
        // Win32Web: DC layout. This host has no right-to-left layout, so a DC's layout is 0 (left to right):
        // GetLayout answers 0 (GDI_ERROR for a handle that is not a DC) and SetLayout(0) returns the previous 0;
        // LAYOUT_RTL or LAYOUT_BITMAPORIENTATIONPRESERVED is a named error.
        GetLayout(state, hdc) { return dcOf(hdc) ? 0 : 0xffffffff; },
        SetLayout(state, hdc, layout) {
            if (!dcOf(hdc)) return 0xffffffff;
            if ((layout >>> 0) !== 0) throw Error("StandardWasm gdi32!SetLayout: layout 0x" + (layout >>> 0).toString(16) + " (right to left) is not implemented");
            return 0;
        },
        GetCurrentObject(state, hdc, type) {
            const dc = dcOf(hdc);
            if (!dc) return 0;
            return { [objPen]: dc.state.pen, [objBrush]: dc.state.brush, [objFont]: dc.state.font,
                [objBitmap]: dc.state.bitmap, [objPal]: dc.state.palette }[type] ?? 0;
        },
        GetObjectType(state, handle) {
            const object = objectOf(handle);
            if (!object) return fail(state, errorInvalidHandle);
            switch (object.kind) {
                case "dc": return object.memory ? objMemDc : objDc;
                case "dead-dc": return objDc;
                case "pen": return objPen;
                case "brush": return objBrush;
                case "font": return objFont;
                case "bitmap": return objBitmap;
                case "region": return objRegion;
                case "palette": return objPal;
            }
            return 0;
        },
        DeleteObject(state, handle) { return deleteObject(handle); },
        GetStockObject(state, index) {
            if (index === 9) return 0;
            const handle = stock.get(index);
            if (handle === undefined) throw Error("StandardWasm gdi32!GetStockObject: stock object " + index + " is not implemented");
            return handle;
        },
        GetObjectW(state, handle, size, buffer) {
            const object = objectOf(handle);
            if (!object) return 0;
            let bytes;
            switch (object.kind) {
                case "pen": bytes = [object.style, object.width, 0, object.color]; break;
                case "brush": bytes = [object.style, object.dcColor ? 0xffffff : object.color, 0]; break;
                case "bitmap": {
                    const widthBytes = object.bitsPerPixel === 1 ? ((object.width + 15) >> 4) * 2 : object.width * 4;
                    bytes = [0, object.width, object.height, widthBytes, 1 | (object.bitsPerPixel << 16), object.dib ? object.dib.address : 0];
                    // A DIB section answers a buffer of DIBSECTION size (84 bytes on x86) with the
                    // BITMAP, its BITMAPINFOHEADER (height reported positive even when top-down),
                    // the BI_BITFIELDS masks (zero for BI_RGB), hSection 0 and offset 0 (measured).
                    if (object.dib && (buffer === 0 ? false : size >= 84)) {
                        const dib = object.dib;
                        bytes = bytes.concat([40, object.width, object.height, 1 | (32 << 16), dib.compression, object.width * object.height * 4, 0, 0, 0, 0],
                            dib.compression === 3 ? [0xff0000, 0xff00, 0xff] : [0, 0, 0], [0, 0]);
                    }
                    break;
                }
                case "font": {
                    // Windows fills up to an ENUMLOGFONTEXDVW (420 bytes); the LOGFONTW comes first.
                    const length = Math.min(size, 420);
                    if (buffer === 0) return logFontBytes;
                    if (length < logFontBytes) return 0;
                    const view = guest(state, "gdi32!GetObjectW", buffer, length);
                    new Uint8Array(view.buffer, view.byteOffset, length).fill(0).set(object.logFont);
                    return length;
                }
                case "palette": {
                    if (buffer === 0) return 2;
                    guest(state, "gdi32!GetObjectW", buffer, 2).setUint16(0, object.entries.length, true);
                    return 2;
                }
                default: return 0;
            }
            const length = bytes.length * 4;
            if (buffer === 0) return length;
            if (size < length) return 0;
            writeInts(guest(state, "gdi32!GetObjectW", buffer, length), bytes);
            return length;
        },
        CreatePen(state, style, width, color) {
            if ((style & 0xff) > 8 || (style & ~0xff) !== 0) return fail(state, errorInvalidParameter);
            return mint(tagPen, { kind: "pen", style, width: Math.max(0, width), color: color >>> 0 });
        },
        CreatePenIndirect(state, pointer) {
            const [style, width, , color] = readInts(guest(state, "gdi32!CreatePenIndirect", pointer, 16), 4);
            return gdi.CreatePen(state, style, width, color);
        },
        CreateSolidBrush(state, color) { return mint(tagBrush, { kind: "brush", style: 0, color: color >>> 0 }); },
        CreateBrushIndirect(state, pointer) {
            const [style, color, hatch] = readInts(guest(state, "gdi32!CreateBrushIndirect", pointer, 12), 3);
            if (style === 1) return stock.get(5); // BS_NULL is the stock null brush
            if (style === 3) return gdi.CreatePatternBrush(state, hatch); // BS_PATTERN: lbHatch is the bitmap
            if (style !== 0) throw Error("StandardWasm gdi32!CreateBrushIndirect: brush style " + style + " is not implemented");
            return mint(tagBrush, { kind: "brush", style: 0, color: color >>> 0, hatch });
        },
        // Win32Web (documented): a pattern brush copies its bitmap when created, so later changes to the bitmap
        // do not reach it. A monochrome pattern paints its 0 bits in the DC's text colour and its 1 bits in the
        // background colour when used; a 32-bpp one paints its pixels. The pattern tiles from the DC's brush
        // origin in device coordinates. Other bitmap depths are named errors (createBitmapObject has no others).
        CreatePatternBrush(state, bitmapHandle) {
            const bitmap = objectOf(bitmapHandle);
            if (!bitmap || bitmap.kind !== "bitmap" || !bitmap.width || !bitmap.height) return fail(state, errorInvalidParameter);
            const pattern = { width: bitmap.width, height: bitmap.height, monochrome: bitmap.bitsPerPixel === 1 };
            if (pattern.monochrome) pattern.bits = Uint8Array.from({ length: bitmap.width * bitmap.height }, (_, i) => monochromeBit(bitmap, i % bitmap.width, Math.floor(i / bitmap.width)));
            else pattern.pixels = bitmap.surface.read(0, 0, bitmap.width, bitmap.height);
            return mint(tagBrush, { kind: "brush", style: 3, pattern });
        },
        CreateBitmap(state, width, height, planes, bitsPerPixel, bits) {
            if (planes !== 1) throw Error("StandardWasm gdi32!CreateBitmap: " + planes + " planes are not implemented");
            const handle = createBitmapObject("gdi32!CreateBitmap", width, height, bitsPerPixel);
            if (handle && handle !== defaultBitmap && bits !== 0 && bitsPerPixel === 1) {
                const rows = objectOf(handle).rows;
                const view = guest(state, "gdi32!CreateBitmap", bits, rows.length);
                rows.set(new Uint8Array(view.buffer, view.byteOffset, rows.length));
            } else if (handle && handle !== defaultBitmap && bits !== 0) {
                const view = guest(state, "gdi32!CreateBitmap", bits, width * height * 4);
                const pixels = new Uint32Array(width * height);
                for (let i = 0; i < pixels.length; i++) pixels[i] = view.getUint32(4 * i, true);
                objectOf(handle).surface.write(0, 0, width, height, pixels);
            }
            return handle;
        },
        // A 32-bpp DIB section: pixels in guest memory at *ppvBits, 0x00RRGGBB, top-down for a
        // negative biHeight and bottom-up otherwise; direct writes to them are what GDI reads.
        CreateDIBSection(state, hdc, info, usage, ppvBits, section, offset) {
            const entry = "gdi32!CreateDIBSection";
            if (hdc !== 0 && !dcOf(hdc)) return 0;
            const header = guest(state, entry, info, 40);
            const [size, width, height] = readInts(header, 3);
            const planes = header.getUint16(12, true), bitCount = header.getUint16(14, true), compression = header.getInt32(16, true);
            if (size < 40 || width <= 0 || height === 0 || planes !== 1) return fail(state, errorInvalidParameter);
            if (usage !== 0) throw Error("StandardWasm " + entry + ": DIB_PAL_COLORS is not implemented");
            if ((section >>> 0) !== 0) throw Error("StandardWasm " + entry + ": file-mapping sections are not implemented");
            if (bitCount !== 32 || (compression !== 0 && compression !== 3))
                throw Error("StandardWasm " + entry + ": " + bitCount + "-bpp compression " + compression + " DIB sections are not implemented");
            if (compression === 3) {
                const masks = readInts(guest(state, entry, info + 40, 12), 3).map(mask => mask >>> 0);
                if (masks[0] !== 0xff0000 || masks[1] !== 0xff00 || masks[2] !== 0xff)
                    throw Error("StandardWasm " + entry + ": BI_BITFIELDS masks other than 0x00FF0000/0x0000FF00/0x000000FF are not implemented");
            }
            if (!(state.memory instanceof WebAssembly.Memory)) throw Error("StandardWasm " + entry + " places pixels in guest memory, but the host set no state.memory");
            const rows = Math.abs(height);
            const { address, bytes } = allocateDib(state.memory, width * rows * 4);
            const handle = mint(tagBitmap, { kind: "bitmap", width, height: rows, bitsPerPixel: 32,
                surface: createGuestSurface(state.memory, address, width, rows, height > 0),
                dib: { memory: state.memory, address, bytes, compression } });
            if (!handle) { dibArena(state.memory).free.push([address, bytes]); return 0; }
            if ((ppvBits >>> 0) !== 0) guest(state, entry, ppvBits, 4).setUint32(0, address, true);
            return handle;
        },
        // GDI batches nothing in this host, so there is never anything to flush.
        GdiFlush() { return 1; },
        // The color a DC would draw for color. On a 32-bpp target that is the RGB value itself
        // (PALETTERGB flags dropped) and PALETTEINDEX(i) is the DC palette's entry i (measured).
        GetNearestColor(state, hdc, color) {
            const dc = dcOf(hdc);
            if (!dc) return clrInvalid;
            const target = dc.memory ? objectOf(dc.state.bitmap) : null;
            // Win32Web: a monochrome (1-bpp) target has two colors, black and white; the nearest of them by RGB
            // distance (WinForms asks this of a DC over a 1-bpp bitmap). TO RECORD: Windows' choice for a color
            // equally far from both, and its handling of PALETTEINDEX here (this answers the indexed entry's nearest).
            if (target && target.bitsPerPixel === 1) {
                let rgb = color & 0xffffff;
                if (color >>> 24 === 1) {
                    const entries = objectOf(dc.state.palette)?.entries, index = color & 0xffff;
                    if (!entries || index >= entries.length) throw Error("StandardWasm gdi32!GetNearestColor: palette index " + index + " is outside the DC palette");
                    rgb = entries[index] & 0xffffff;
                } else if (color >>> 24 !== 0 && color >>> 24 !== 2)
                    throw Error("StandardWasm gdi32!GetNearestColor: COLORREF 0x" + (color >>> 0).toString(16) + " is not implemented");
                const r = rgb & 0xff, g = rgb >>> 8 & 0xff, b = rgb >>> 16 & 0xff;
                const toBlack = r * r + g * g + b * b, toWhite = (255 - r) ** 2 + (255 - g) ** 2 + (255 - b) ** 2;
                return toWhite < toBlack ? 0xffffff : 0;
            }
            if (target && target.bitsPerPixel !== 32)
                throw Error("StandardWasm gdi32!GetNearestColor: a " + target.bitsPerPixel + "-bpp target is not implemented");
            const flags = color >>> 24;
            if (flags === 0 || flags === 2) return color & 0xffffff;
            if (flags === 1) {
                const entries = objectOf(dc.state.palette)?.entries;
                const index = color & 0xffff;
                if (!entries || index >= entries.length) throw Error("StandardWasm gdi32!GetNearestColor: palette index " + index + " is outside the DC palette");
                return entries[index] & 0xffffff;
            }
            throw Error("StandardWasm gdi32!GetNearestColor: COLORREF 0x" + (color >>> 0).toString(16) + " is not implemented");
        },
        CreateCompatibleBitmap(state, hdc, width, height) {
            const dc = dcOf(hdc);
            if (!dc) return 0;
            // A memory DC is compatible with its selected bitmap; a new one has the monochrome default.
            const bitsPerPixel = dc.memory ? objectOf(dc.state.bitmap).bitsPerPixel : 32;
            return createBitmapObject("gdi32!CreateCompatibleBitmap", width, height, bitsPerPixel);
        },
        GetDIBits(state, hdc, bitmapHandle, start, lines, bits, info, usage) {
            const bitmap = objectOf(bitmapHandle);
            if (!dcOf(hdc) || !bitmap || bitmap.kind !== "bitmap") return 0;
            const header = guest(state, "gdi32!GetDIBits", info, 40);
            const [size, width, height] = readInts(header, 3);
            const bitCount = header.getUint16(14, true), compression = header.getInt32(16, true);
            // With no bits buffer GetDIBits describes the bitmap (measured, Stage 386): with
            // biBitCount 0 it fills the header only; with biBitCount already set it also writes the
            // color table, the BI_BITFIELDS masks for 32 bpp or the black/white palette for 1 bpp.
            if (bits === 0) {
                if (size < 40) return 0;
                const monochromeQuery = bitmap.bitsPerPixel === 1;
                if (bitmap.bitsPerPixel !== 32 && !monochromeQuery)
                    throw Error("StandardWasm gdi32!GetDIBits: describing a " + bitmap.bitsPerPixel + "-bpp bitmap is not implemented");
                const stride = monochromeQuery ? ((bitmap.width + 31) >> 5) * 4 : bitmap.width * 4;
                if (bitCount === 0) {
                    writeInts(header, [40, bitmap.width, bitmap.height, 1 | (bitmap.bitsPerPixel << 16), monochromeQuery ? 0 : 3,
                        stride * bitmap.height, 0, 0, monochromeQuery ? 2 : 0, monochromeQuery ? 2 : 0]);
                } else if (monochromeQuery) {
                    header.setInt32(32, 0, true); header.setInt32(36, 0, true);
                    writeInts(guest(state, "gdi32!GetDIBits", info + 40, 8), [0, 0xffffff]);
                } else if (bitCount === 32 && compression === 3) {
                    writeInts(guest(state, "gdi32!GetDIBits", info + 40, 12), [0xff0000, 0xff00, 0xff]);
                } else if (bitCount !== 32 || compression !== 0)
                    throw Error("StandardWasm gdi32!GetDIBits: describing as " + bitCount + "-bpp compression " + compression + " is not implemented");
                return 1;
            }
            const monochrome = bitmap.bitsPerPixel === 1 && bitmap.rows;
            if (size < 40 || bits === 0 || usage !== 0 || bitCount !== 32 || compression !== 0 || (bitmap.bitsPerPixel !== 32 && !monochrome))
                throw Error("StandardWasm gdi32!GetDIBits: only 32-bpp BI_RGB scanlines of 32-bpp and 1-bpp bitmaps are implemented");
            if (width !== bitmap.width) throw Error("StandardWasm gdi32!GetDIBits: a different scanline width is not implemented");
            const rows = Math.abs(height), topDown = height < 0;
            const first = Math.max(0, start), count = Math.max(0, Math.min(lines, Math.min(rows, bitmap.height) - first));
            if (count === 0) return 0;
            const out = guest(state, "gdi32!GetDIBits", bits, count * width * 4);
            // A 1-bpp bitmap reads through the default monochrome palette: 1 is white
            // (0x00FFFFFF), 0 black (measured, Stage 480).
            const pixels = monochrome
                ? Uint32Array.from({ length: bitmap.width * bitmap.height }, (_, i) => monochromeBit(bitmap, i % bitmap.width, Math.floor(i / bitmap.width)) ? 0x00ffffff : 0)
                : bitmap.surface.read(0, 0, bitmap.width, bitmap.height);
            for (let line = 0; line < count; line++) {
                // Scanline n of a bottom-up DIB is the bitmap's row (height - 1 - n).
                const scan = first + line;
                const row = topDown ? scan : bitmap.height - 1 - scan;
                for (let x = 0; x < width; x++) out.setUint32(4 * (line * width + x), pixels[row * width + x], true);
            }
            lastDIBits = { width, height: count, pixels: new Uint32Array(out.buffer.slice(out.byteOffset, out.byteOffset + count * width * 4)) };
            return count;
        },
        SetDCBrushColor(state, hdc, color) {
            const dc = dcOf(hdc);
            if (!dc) return clrInvalid;
            const previous = dc.state.dcBrushColor;
            dc.state.dcBrushColor = color >>> 0;
            return previous;
        },
        SetDCPenColor(state, hdc, color) {
            const dc = dcOf(hdc);
            if (!dc) return clrInvalid;
            const previous = dc.state.dcPenColor;
            dc.state.dcPenColor = color >>> 0;
            return previous;
        },
        GetDCBrushColor(state, hdc) { const dc = dcOf(hdc); return dc ? dc.state.dcBrushColor : clrInvalid; },
        GetDCPenColor(state, hdc) { const dc = dcOf(hdc); return dc ? dc.state.dcPenColor : clrInvalid; },
        GetDeviceCaps(state, hdc, index) {
            if (!dcOf(hdc)) return 0;
            const profile = displayCapabilities ?? {};
            const known = { 2: 1, 12: profile[12] ?? 32, 14: profile[14] ?? 1, 88: profile[88] ?? 96, 90: profile[90] ?? 96,
                24: -1, 38: 32409, 104: 0, 108: 24 };
            if (index === 8 || index === 10) {
                if (!Number.isInteger(profile[index]))
                    throw Error("StandardWasm gdi32!GetDeviceCaps: index " + index + " needs the display size from the window host");
                return profile[index];
            }
            if (!Object.hasOwn(known, index)) throw Error("StandardWasm gdi32!GetDeviceCaps: index " + index + " is not implemented");
            return known[index];
        },

        // ------------------------------------------------------------ regions
        CreateRectRgn(state, left, top, right, bottom) {
            return mint(tagRegion, { kind: "region", region: Region.rectRegion(left, top, right, bottom) });
        },
        // Win32Web: CreateRoundRectRgn. Recorded on Windows 11 (GetRegionData): with a zero corner width or height the
        // region is the rectangle with ordered edges and its right and bottom edges one pixel in ((0,0,301,301) is
        // [0,0,300,300], (10,20,0,0) is [0,0,9,19], (0,0,1,1) is empty). Rounded corners follow GDI's own ellipse
        // rasterization (recorded samples do not pin it down yet): a named error.
        CreateRoundRectRgn(state, left, top, right, bottom, ellipseWidth, ellipseHeight) {
            if ((ellipseWidth | 0) !== 0 && (ellipseHeight | 0) !== 0)
                throw Error("StandardWasm gdi32!CreateRoundRectRgn with rounded corners (" + ellipseWidth + " x " + ellipseHeight + ") is not implemented");
            const [l, r] = [Math.min(left, right), Math.max(left, right)], [t, b] = [Math.min(top, bottom), Math.max(top, bottom)];
            return gdi.CreateRectRgn(state, l, t, r - 1, b - 1);
        },
        CreateRectRgnIndirect(state, pointer) {
            return gdi.CreateRectRgn(state, ...readInts(guest(state, "gdi32!CreateRectRgnIndirect", pointer, 16), 4));
        },
        // Win32Web: GetRandomRgn(hdc, hrgn, SYSRGN): the DC's system (visible) region in screen coordinates, as Windows NT
        // reports it; 1 (the region was set). Other selectors (CLIPRGN 1, METARGN 2, APIRGN 3) and memory DCs are
        // named errors.
        GetRandomRgn(state, hdc, handle, which) {
            const dc = dcOf(hdc), region = objectOf(handle);
            if (!dc || !region || region.kind !== "region") return -1;
            if ((which | 0) !== 4) throw Error("StandardWasm gdi32!GetRandomRgn: selector " + (which | 0) + " (only SYSRGN, 4) is not implemented");
            if (dc.memory || !dc.screen) throw Error("StandardWasm gdi32!GetRandomRgn: the system region of a memory DC is not implemented");
            region.region = Region.offsetRegion(dc.visible, dc.screen[0], dc.screen[1]);
            return 1;
        },
        SetRectRgn(state, handle, left, top, right, bottom) {
            const region = objectOf(handle);
            if (!region || region.kind !== "region") return 0;
            region.region = Region.rectRegion(left, top, right, bottom);
            return 1;
        },
        CombineRgn(state, destination, first, second, mode) {
            const target = objectOf(destination), a = objectOf(first), b = objectOf(second);
            if (!target || target.kind !== "region" || !a || a.kind !== "region") return 0;
            if (mode === 5) target.region = a.region.map(rect => [...rect]);
            else {
                if (!b || b.kind !== "region") return 0;
                const combine = { 1: Region.intersectRegions, 2: Region.unionRegions, 3: Region.xorRegions, 4: Region.subtractRegions }[mode];
                if (!combine) return 0;
                target.region = combine(a.region, b.region);
            }
            return Region.complexity(target.region);
        },
        OffsetRgn(state, handle, dx, dy) {
            const region = objectOf(handle);
            if (!region || region.kind !== "region") return 0;
            region.region = Region.offsetRegion(region.region, dx, dy);
            return Region.complexity(region.region);
        },
        GetRgnBox(state, handle, pointer) {
            const region = objectOf(handle);
            if (!region || region.kind !== "region") return 0;
            writeInts(guest(state, "gdi32!GetRgnBox", pointer, 16), Region.boundingBox(region.region));
            return Region.complexity(region.region);
        },
        // RGNDATA: an RGNDATAHEADER { dwSize 32, iType RDH_RECTANGLES, nCount, nRgnSize, rcBound } and the
        // region's rectangles (top to bottom, left to right, as the host keeps them). A null or too small buffer
        // gets the size needed; otherwise the size written (documented).
        GetRegionData(state, handle, size, pointer) {
            const region = objectOf(handle);
            if (!region || region.kind !== "region") return 0;
            const rects = region.region;
            const needed = 32 + 16 * rects.length;
            if ((pointer >>> 0) === 0 || (size >>> 0) < needed) return needed;
            const view = guest(state, "gdi32!GetRegionData", pointer, needed);
            writeInts(view, [32, 1, rects.length, 16 * rects.length, ...(rects.length ? Region.boundingBox(rects) : [0, 0, 0, 0])]);
            rects.forEach((rect, i) => rect.forEach((value, j) => view.setInt32(32 + 16 * i + 4 * j, value, true)));
            return needed;
        },
        PtInRegion(state, handle, x, y) {
            const region = objectOf(handle);
            return region && region.kind === "region" && Region.regionContains(region.region, x, y) ? 1 : 0;
        },
        RectInRegion(state, handle, pointer) {
            const region = objectOf(handle);
            if (!region || region.kind !== "region") return 0;
            const [l, t, r, b] = readInts(guest(state, "gdi32!RectInRegion", pointer, 16), 4);
            const rect = [Math.min(l, r), Math.min(t, b), Math.max(l, r), Math.max(t, b)];
            return Region.clipRect(rect, region.region).length ? 1 : 0;
        },
        EqualRgn(state, first, second) {
            const a = objectOf(first), b = objectOf(second);
            if (!a || !b || a.kind !== "region" || b.kind !== "region") return -1;
            return Region.regionsEqual(a.region, b.region) ? 1 : 0;
        },

        // ------------------------------------------------------------ clipping
        SelectClipRgn(state, hdc, handle) { return gdi.ExtSelectClipRgn(state, hdc, handle, 5); },
        ExtSelectClipRgn(state, hdc, handle, mode) {
            const dc = dcOf(hdc);
            if (!dc) return 0;
            if (handle === 0) {
                if (mode !== 5) return 0;
                dc.state.clip = null;
                return Region.complexity(effectiveClip(dc));
            }
            const region = objectOf(handle);
            if (!region || region.kind !== "region") return 0;
            return setClip(dc, region.region.map(rect => [...rect]), mode);
        },
        GetClipBox(state, hdc, pointer) {
            const dc = dcOf(hdc);
            if (!dc) return 0;
            const clip = effectiveClip(dc);
            const [l, t, r, b] = Region.boundingBox(clip);
            const [left, top] = toLogical(dc, l, t), [right, bottom] = toLogical(dc, r, b);
            writeInts(guest(state, "gdi32!GetClipBox", pointer, 16), clip.length ? [left, top, right, bottom] : [0, 0, 0, 0]);
            return Region.complexity(clip);
        },
        GetClipRgn(state, hdc, handle) {
            const dc = dcOf(hdc), region = objectOf(handle);
            if (!dc || !region || region.kind !== "region") return -1;
            if (!dc.state.clip) return 0;
            region.region = dc.state.clip.map(rect => [...rect]);
            return 1;
        },
        IntersectClipRect(state, hdc, left, top, right, bottom) {
            const dc = dcOf(hdc);
            if (!dc) return 0;
            const [l, t, r, b] = deviceRect(dc, left, top, right, bottom);
            return setClip(dc, Region.rectRegion(l, t, r, b), 1);
        },
        ExcludeClipRect(state, hdc, left, top, right, bottom) {
            const dc = dcOf(hdc);
            if (!dc) return 0;
            const [l, t, r, b] = deviceRect(dc, left, top, right, bottom);
            return setClip(dc, Region.rectRegion(l, t, r, b), 4);
        },
        OffsetClipRgn(state, hdc, dx, dy) {
            const dc = dcOf(hdc);
            if (!dc) return 0;
            if (dc.state.clip) dc.state.clip = Region.offsetRegion(dc.state.clip, dx, dy);
            return Region.complexity(effectiveClip(dc));
        },
        PtVisible(state, hdc, x, y) {
            const dc = dcOf(hdc);
            if (!dc) return -1;
            const [dx, dy] = toDevice(dc, x, y);
            return Region.regionContains(effectiveClip(dc), dx, dy) ? 1 : 0;
        },

        // ------------------------------------------------------------ coordinates and modes
        SetViewportOrgEx(state, hdc, x, y, previous) { return setOrigin(state, hdc, "viewportOrg", x, y, previous, false, "gdi32!SetViewportOrgEx"); },
        OffsetViewportOrgEx(state, hdc, x, y, previous) { return setOrigin(state, hdc, "viewportOrg", x, y, previous, true, "gdi32!OffsetViewportOrgEx"); },
        SetWindowOrgEx(state, hdc, x, y, previous) { return setOrigin(state, hdc, "windowOrg", x, y, previous, false, "gdi32!SetWindowOrgEx"); },
        OffsetWindowOrgEx(state, hdc, x, y, previous) { return setOrigin(state, hdc, "windowOrg", x, y, previous, true, "gdi32!OffsetWindowOrgEx"); },
        SetBrushOrgEx(state, hdc, x, y, previous) { return setOrigin(state, hdc, "brushOrg", x, y, previous, false, "gdi32!SetBrushOrgEx"); },
        GetViewportOrgEx(state, hdc, pointer) { return getPoint(state, hdc, "viewportOrg", pointer, "gdi32!GetViewportOrgEx"); },
        GetWindowOrgEx(state, hdc, pointer) { return getPoint(state, hdc, "windowOrg", pointer, "gdi32!GetWindowOrgEx"); },
        GetBrushOrgEx(state, hdc, pointer) { return getPoint(state, hdc, "brushOrg", pointer, "gdi32!GetBrushOrgEx"); },
        GetCurrentPositionEx(state, hdc, pointer) { return getPoint(state, hdc, "position", pointer, "gdi32!GetCurrentPositionEx"); },
        MoveToEx(state, hdc, x, y, previous) { return setOrigin(state, hdc, "position", x, y, previous, false, "gdi32!MoveToEx"); },
        SetMapMode(state, hdc, mode) {
            const dc = dcOf(hdc);
            if (!dc) return 0;
            if (mode !== 1) throw Error("StandardWasm gdi32!SetMapMode: mapping mode " + mode + " is not implemented (MM_TEXT only)");
            return dc.state.mapMode;
        },
        GetMapMode(state, hdc) { const dc = dcOf(hdc); return dc ? dc.state.mapMode : 0; },
        SetGraphicsMode(state, hdc, mode) {
            const dc = dcOf(hdc);
            if (!dc) return 0;
            if (mode !== 1) throw Error("StandardWasm gdi32!SetGraphicsMode: GM_ADVANCED (world transforms) is not implemented");
            return dc.state.graphicsMode;
        },
        GetGraphicsMode(state, hdc) { const dc = dcOf(hdc); return dc ? dc.state.graphicsMode : 0; },
        SetROP2(state, hdc, mode) { return setMode(hdc, "rop2", mode, mode >= 1 && mode <= 16); },
        GetROP2(state, hdc) { const dc = dcOf(hdc); return dc ? dc.state.rop2 : 0; },
        // Windows stores any background mode without validating it (Stage 382).
        SetBkMode(state, hdc, mode) { return setMode(hdc, "bkMode", mode, true); },
        GetBkMode(state, hdc) { const dc = dcOf(hdc); return dc ? dc.state.bkMode : 0; },
        SetStretchBltMode(state, hdc, mode) { return setMode(hdc, "stretchMode", mode, mode >= 1 && mode <= 4); },
        GetStretchBltMode(state, hdc) { const dc = dcOf(hdc); return dc ? dc.state.stretchMode : 0; },
        SetTextAlign(state, hdc, align) {
            const dc = dcOf(hdc);
            if (!dc) return 0xffffffff;
            const previous = dc.state.textAlign;
            dc.state.textAlign = align;
            return previous;
        },
        GetTextAlign(state, hdc) { const dc = dcOf(hdc); return dc ? dc.state.textAlign : 0xffffffff; },
        SetTextColor(state, hdc, color) { return setColor(hdc, "textColor", color); },
        GetTextColor(state, hdc) { const dc = dcOf(hdc); return dc ? dc.state.textColor : clrInvalid; },
        SetBkColor(state, hdc, color) { return setColor(hdc, "bkColor", color); },
        GetBkColor(state, hdc) { const dc = dcOf(hdc); return dc ? dc.state.bkColor : clrInvalid; },

        // ------------------------------------------------------------ drawing
        LineTo(state, hdc, x, y) {
            const dc = dcOf(hdc);
            if (!dc) return 0;
            const pixel = penPixel(dc, "gdi32!LineTo");
            const [x0, y0] = dc.state.position;
            if (pixel !== null) drawLine(dc, "gdi32!LineTo", x0, y0, x, y, pixel);
            dc.state.position = [x, y];
            return 1;
        },
        Polyline(state, hdc, pointer, count) {
            const dc = dcOf(hdc);
            if (!dc || count < 2) return 0;
            const points = readInts(guest(state, "gdi32!Polyline", pointer, count * 8), count * 2);
            const pixel = penPixel(dc, "gdi32!Polyline");
            if (pixel === null) return 1;
            // One path: each segment omits its end point, which the next segment starts on.
            const device = [];
            for (let i = 0; i + 1 < count; i++) {
                const [a, b] = toDevice(dc, points[2 * i], points[2 * i + 1]);
                const [c, d] = toDevice(dc, points[2 * i + 2], points[2 * i + 3]);
                device.push(...linePoints(a, b, c, d));
            }
            plotDevice(dc, "gdi32!Polyline", device, pixel);
            return 1;
        },
        Rectangle(state, hdc, left, top, right, bottom) {
            const dc = dcOf(hdc);
            if (!dc) return 0;
            const entry = "gdi32!Rectangle";
            const [l, t, r, b] = deviceRect(dc, Math.min(left, right), Math.min(top, bottom), Math.max(left, right), Math.max(top, bottom));
            const penObject = objectOf(dc.state.pen);
            if (penObject.width > 1 && penObject.style !== 5) return wideRectangle(dc, entry, [l, t, r, b], penObject);
            const pen = penPixel(dc, entry);
            const brush = brushPixel(dc, entry, dc.state.brush);
            if (pen === null) {
                // Without a pen the interior covers one pixel less on the right and bottom.
                if (brush !== null) fillDevice(dc, entry, [l, t, r - 1, b - 1], brush, dc.state.rop2, "rop2");
                return 1;
            }
            if (brush !== null) fillDevice(dc, entry, [l + 1, t + 1, r - 1, b - 1], brush, dc.state.rop2, "rop2");
            // Windows draws no outline for a rectangle less than two pixels wide or high.
            if (r - l < 2 || b - t < 2) return 1;
            const frame = [];
            for (let x = l; x < r; x++) frame.push(x, t);
            for (let y = t + 1; y < b; y++) frame.push(r - 1, y);
            if (b - 1 > t) for (let x = r - 2; x >= l; x--) frame.push(x, b - 1);
            if (r - 1 > l) for (let y = b - 2; y > t; y--) frame.push(l, y);
            const [ox, oy] = dc.origin ?? [0, 0];
            const clip = effectiveClip(dc);
            const kept = [];
            for (let i = 0; i < frame.length; i += 2)
                if (Region.regionContains(clip, frame[i], frame[i + 1])) kept.push(frame[i] + ox, frame[i + 1] + oy);
            if (kept.length) surfaceOf(dc, entry).plot(kept, pen, dc.state.rop2);
            return 1;
        },
        PatBlt(state, hdc, x, y, width, height, rop) {
            const dc = dcOf(hdc);
            if (!dc) return 0;
            const index = (rop >>> 16) & 0xff;
            // A raster operation that reads a source is invalid without one.
            if (((index >> 2) & 0x33) !== (index & 0x33)) return 0;
            const usesPattern = ((index >> 4) & 0x0f) !== (index & 0x0f);
            const pixel = usesPattern ? brushPixel(dc, "gdi32!PatBlt", dc.state.brush) : 0;
            if (pixel === null) return 1;
            const [l, t] = toDevice(dc, Math.min(x, x + width), Math.min(y, y + height));
            fillDevice(dc, "gdi32!PatBlt", [l, t, l + Math.abs(width), t + Math.abs(height)], pixel, index, "rop3");
            return 1;
        },
        // Win32Web: GdiAlphaBlend (msimg32's AlphaBlend), same-size blits. Recorded on Windows 11 (32-bpp DIB sections,
        // every source channel value over two destinations, constant alphas 128, 238 and 255; 12288 channel values
        // exact): with AlphaFormat 0 each channel, alpha included, becomes round((s * K + d * (255 - K)) / 255) for the
        // constant alpha K; with AC_SRC_ALPHA a source pixel whose alpha is 255 takes that same formula, and any other
        // becomes round(s * K / 255) + round(d * (255 - round(a * K / 255)) / 255), clamped to 255 (a: the pixel's
        // alpha). Stretching, mirrored sizes, a BlendOp or BlendFlags other than 0 and another AlphaFormat are named
        // errors; a source rectangle outside the source bitmap fails with ERROR_INVALID_PARAMETER (documented).
        GdiAlphaBlend(state, hdc, x, y, width, height, sourceHandle, sx, sy, sourceWidth, sourceHeight, blendFunction) {
            const entry = "gdi32!GdiAlphaBlend";
            const dc = dcOf(hdc), source = dcOf(sourceHandle);
            if (!dc || !source) return 0;
            const op = blendFunction & 0xff, flags = (blendFunction >>> 8) & 0xff, K = (blendFunction >>> 16) & 0xff, format = (blendFunction >>> 24) & 0xff;
            if (op !== 0 || flags !== 0 || (format !== 0 && format !== 1))
                throw Error("StandardWasm " + entry + ": BLENDFUNCTION 0x" + (blendFunction >>> 0).toString(16) + " is not implemented");
            if (width < 0 || height < 0 || sourceWidth < 0 || sourceHeight < 0)
                throw Error("StandardWasm " + entry + ": mirrored (negative-extent) blends are not implemented");
            if (width !== sourceWidth || height !== sourceHeight)
                throw Error("StandardWasm " + entry + ": stretching blends are not implemented");
            if (width === 0 || height === 0) return 1;
            const [dl, dt] = toDevice(dc, x, y), [sl, st] = toDevice(source, sx, sy);
            const [bl, bt, br, bb] = deviceBounds(source);
            if (sl < bl || st < bt || sl + width > br || st + height > bb) { state.system = 87; return 0; }
            const rects = Region.intersectRegions(Region.rectRegion(dl, dt, dl + width, dt + height), effectiveClip(dc));
            if (rects.length === 0) return 1;
            const target = surfaceOf(dc, entry), from = surfaceOf(source, entry);
            const [ox, oy] = dc.origin ?? [0, 0], [sox, soy] = source.origin ?? [0, 0];
            const r255 = v => Math.floor((v + 127) / 255);
            for (const [l, t, r, b] of rects) {
                const w = r - l, h = b - t;
                const block = target.read(l + ox, t + oy, w, h), src = from.read(sl + (l - dl) + sox, st + (t - dt) + soy, w, h);
                for (let i = 0; i < block.length; i++) {
                    const sp = src[i], dp = block[i], sa = sp >>> 24;
                    let out = 0;
                    for (let shift = 0; shift < 32; shift += 8) {
                        const sc = sp >>> shift & 0xff, dc8 = dp >>> shift & 0xff;
                        const value = format === 0 || sa === 255 ? r255(sc * K + dc8 * (255 - K))
                            : Math.min(255, r255(sc * K) + r255(dc8 * (255 - r255(sa * K))));
                        out |= value << shift;
                    }
                    block[i] = out >>> 0;
                }
                target.write(l + ox, t + oy, w, h, block);
            }
            return 1;
        },
        BitBlt(state, hdc, x, y, width, height, source, sx, sy, rop) {
            return blit("gdi32!BitBlt", hdc, x, y, width, height, source, sx, sy, width, height, rop);
        },
        StretchBlt(state, hdc, x, y, width, height, source, sx, sy, sourceWidth, sourceHeight, rop) {
            return blit("gdi32!StretchBlt", hdc, x, y, width, height, source, sx, sy, sourceWidth, sourceHeight, rop);
        },
        GetPixel(state, hdc, x, y) {
            const dc = dcOf(hdc);
            if (!dc) return clrInvalid;
            const [dx, dy] = toDevice(dc, x, y);
            if (!Region.regionContains(effectiveClip(dc), dx, dy)) return clrInvalid;
            const [ox, oy] = dc.origin ?? [0, 0];
            return colorOf(surfaceOf(dc, "gdi32!GetPixel").read(dx + ox, dy + oy, 1, 1)[0]);
        },
        // Win32Web: LPtoDP and DPtoLP over the DC's window and viewport origins (this host's DCs are MM_TEXT without a
        // world transform, as every other drawing entry here assumes).
        LPtoDP(state, hdc, points, count) { return mapPoints(state, "gdi32!LPtoDP", hdc, points, count, toDevice); },
        DPtoLP(state, hdc, points, count) { return mapPoints(state, "gdi32!DPtoLP", hdc, points, count, toLogical); },
        SetPixel(state, hdc, x, y, color) {
            const dc = dcOf(hdc);
            if (!dc) return -1;
            const [dx, dy] = toDevice(dc, x, y);
            if (!Region.regionContains(effectiveClip(dc), dx, dy)) return -1;
            const pixel = pixelOf("gdi32!SetPixel", color);
            const [ox, oy] = dc.origin ?? [0, 0];
            surfaceOf(dc, "gdi32!SetPixel").fillRects([[dx + ox, dy + oy, dx + ox + 1, dy + oy + 1]], pixel, 13);
            return colorOf(pixel);
        },

        // ------------------------------------------------------------ fonts and text measurement
        CreateFontIndirectW(state, pointer) {
            const view = guest(state, "gdi32!CreateFontIndirectW", pointer, logFontBytes);
            return mint(tagFont, { kind: "font", logFont: new Uint8Array(view.buffer.slice(view.byteOffset, view.byteOffset + logFontBytes)) });
        },
        // Win32Web: CreateFontW and CreateFontA (documented): the LOGFONT their arguments spell, as CreateFontIndirectW
        // takes it; the face name is truncated to LF_FACESIZE - 1 characters. CreateFontA's face is ANSI; outside
        // ASCII it is a named error (the code page is not modelled).
        CreateFontW(state, height, width, escapement, orientation, weight, italic, underline, strikeOut, charSet,
            outPrecision, clipPrecision, quality, pitchAndFamily, face) {
            return createFontFrom(state, "gdi32!CreateFontW", [height, width, escapement, orientation, weight],
                [italic, underline, strikeOut, charSet, outPrecision, clipPrecision, quality, pitchAndFamily], readFace(state, "gdi32!CreateFontW", face, 2));
        },
        CreateFontA(state, height, width, escapement, orientation, weight, italic, underline, strikeOut, charSet,
            outPrecision, clipPrecision, quality, pitchAndFamily, face) {
            return createFontFrom(state, "gdi32!CreateFontA", [height, width, escapement, orientation, weight],
                [italic, underline, strikeOut, charSet, outPrecision, clipPrecision, quality, pitchAndFamily], readFace(state, "gdi32!CreateFontA", face, 1));
        },
        GetTextMetricsW(state, hdc, pointer) {
            const dc = dcOf(hdc);
            if (!dc) return 0;
            const { font, description } = fontDescription(dc.state.font);
            const metric = font.textMetric ?? text.textMetric(description);
            const view = guest(state, "gdi32!GetTextMetricsW", pointer, textMetricBytes);
            new Uint8Array(view.buffer, view.byteOffset, textMetricBytes).set(metric);
            return 1;
        },
        GetTextExtentPoint32W(state, hdc, pointer, count, size) {
            const dc = dcOf(hdc);
            if (!dc || count < 0) return 0;
            const { font, description } = fontDescription(dc.state.font);
            const view = count ? guest(state, "gdi32!GetTextExtentPoint32W", pointer, count * 2) : null;
            const units = Array.from({ length: count }, (_, i) => view.getUint16(2 * i, true));
            if (font.textMetric) {
                // Win32Web: the stock System font (SYSTEM_FONT, DEVICE_DEFAULT_FONT), a bitmap font: a string's extent is
                // the sum of its recorded character widths by tmHeight (system-font-widths.json, tools/SystemFontWidths,
                // which checks that model on Windows). Characters outside the recorded ranges are a named error.
                if (description.face !== "System")
                    throw Error("StandardWasm gdi32!GetTextExtentPoint32W: measuring the stock " + description.face + " font is not implemented");
                let width = 0;
                for (const unit of units) {
                    const index = systemFontIndex(unit);
                    if (index < 0) throw Error("StandardWasm gdi32!GetTextExtentPoint32W: U+" + unit.toString(16).toUpperCase().padStart(4, "0") +
                        " in the stock System font is outside system-font-widths.json");
                    width += systemFontWidths.widths[index];
                }
                writeInts(guest(state, "gdi32!GetTextExtentPoint32W", size, 8), count === 0 ? [0, 0] : [width, systemFontWidths.textMetric[0]]);
                return 1;
            }
            // An empty string measures 0 x 0, not 0 x tmHeight.
            writeInts(guest(state, "gdi32!GetTextExtentPoint32W", size, 8), count === 0 ? [0, 0] : text.extent(description, units));
            return 1;
        },
        // Win32Web: GetCharWidth32W (and GetCharWidthW, the same for TrueType fonts): each character's advance in the
        // DC's font, as GetTextExtentPoint32W sums them (the recorded GDI widths; outside the snapshot the text host's
        // reported approximation).
        // Win32Web: GetCharABCWidthsW: an ABC { A, B (UINT), C } per character (text-host.mjs abcWidths).
        GetCharABCWidthsW(state, hdc, first, last, buffer) {
            const entry = "gdi32!GetCharABCWidthsW";
            const dc = dcOf(hdc);
            first >>>= 0; last >>>= 0;
            if (!dc || last < first || (buffer >>> 0) === 0) return 0;
            if (last > 0xffff) throw Error("StandardWasm " + entry + ": characters above U+FFFF are not implemented");
            const { font, description } = fontDescription(dc.state.font);
            if (font.textMetric) throw Error("StandardWasm " + entry + ": the stock " + description.face + " font (a bitmap font, which has no ABC widths) is not implemented");
            const codes = Array.from({ length: last - first + 1 }, (_, i) => first + i);
            writeInts(guest(state, entry, buffer, 12 * codes.length), text.abcWidths(description, codes).flat());
            return 1;
        },
        GetCharWidth32W(state, hdc, first, last, buffer) { return charWidths(state, "gdi32!GetCharWidth32W", hdc, first, last, buffer); },
        GetCharWidthW(state, hdc, first, last, buffer) { return charWidths(state, "gdi32!GetCharWidthW", hdc, first, last, buffer); },
        TextOutW(state, hdc, x, y, pointer, count) {
            if (count < 0) return 0;
            return extTextOut(state, "gdi32!TextOutW", hdc, x, y, 0, null, readUnits(state, "gdi32!TextOutW", pointer, count), null);
        },
        ExtTextOutW(state, hdc, x, y, options, rectPointer, pointer, count, dxPointer) {
            const entry = "gdi32!ExtTextOutW";
            if (count < 0) return 0;
            const rect = (rectPointer >>> 0) !== 0 ? readInts(guest(state, entry, rectPointer, 16), 4) : null;
            const dx = (dxPointer >>> 0) !== 0 && count > 0 ? readInts(guest(state, entry, dxPointer, count * 4), count) : null;
            return extTextOut(state, entry, hdc, x, y, options, rect, readUnits(state, entry, pointer, count), dx);
        },
        GetTextFaceW(state, hdc, count, pointer) {
            const dc = dcOf(hdc);
            if (!dc) return 0;
            const face = text.faceName(fontDescription(dc.state.font).description);
            if (pointer === 0) return face.length + 1;
            if (count <= 0) return 0;
            const length = Math.min(face.length, count - 1);
            const view = guest(state, "gdi32!GetTextFaceW", pointer, (length + 1) * 2);
            for (let i = 0; i < length; i++) view.setUint16(2 * i, face.charCodeAt(i), true);
            view.setUint16(2 * length, 0, true);
            return length + 1;
        }
    };

    // ---------------------------------------------------------------- text drawing (decision 0117)

    // lfQuality -> GDI rasterizer. DEFAULT, DRAFT and PROOF follow the system font smoothing,
    // which is ClearType on a default Windows 11 install (Stage 383 checks all three).
    function glyphMode(entry, description) {
        switch (description.quality) {
            case 3: return "mono";
            case 4: return "gray";
            case 0: case 1: case 2: case 5: return "clearType";
        }
        throw Error("StandardWasm " + entry + ": lfQuality " + description.quality + " is not implemented");
    }

    // The selected font, measurable and drawable, or a located error for what this milestone
    // does not draw (the System bitmap font, rotated or width-scaled fonts).
    function drawableFont(dc, entry) {
        const { font, description } = fontDescription(dc.state.font);
        if (font.textMetric) throw Error("StandardWasm " + entry + ": drawing with the stock " + description.face + " font is not implemented");
        if (description.escapement !== 0 || description.orientation !== 0 || description.width !== 0)
            throw Error("StandardWasm " + entry + ": rotated or width-scaled fonts are not implemented");
        const metric = new DataView(text.textMetric(description).buffer);
        return {
            description, mode: glyphMode(entry, description),
            height: metric.getInt32(0, true), ascent: metric.getInt32(4, true),
            externalLeading: metric.getInt32(16, true), aveCharWidth: metric.getInt32(20, true)
        };
    }

    // Draws one run of glyphs whose cell's top-left is the logical point (left, top), with the
    // given integer advances. clip: an extra device rectangle (ETO_CLIPPED) or null. Fills the cell
    // with the background colour in OPAQUE mode, blends the glyph coverage with the text colour,
    // then draws underline and strike-out bars. Text ignores the ROP2 mix mode.
    // TRANSPARENT text on a window surface (decision 0209, tools/GdiGlyphs re-checks every rule; Stage 630
    // records them, and that OPAQUE text blends as on a memory DC). ClearType and gray
    // touch the whole text cell (the run's advance width by tmHeight, widened by one pixel on each side)
    // as well as every covered pixel; each touched pixel goes through the window table, level 0 included,
    // except that a ClearType pixel at level 6 in all channels takes the exact text colour; and the
    // destination's alpha byte stays. Mono writes the text colour with an opaque alpha into the pixels it
    // covers. coverage is the run's levels over coverageBox, channels per pixel.
    function windowGlyphRun(surface, ox, oy, region, mode, coverage, channels, coverageBox, textPixel, text, cell) {
        const [minX, minY, maxX, maxY] = coverageBox, boxWidth = maxX - minX;
        const covered = Region.rectRegion(...coverageBox);
        const touched = mode === "mono" ? covered : Region.unionRegions(covered, Region.rectRegion(...cell));
        for (const [l, t, r, b] of Region.intersectRegions(touched, region)) {
            const block = surface.read(l + ox, t + oy, r - l, b - t);
            for (let y = t, k = 0; y < b; y++)
                for (let x = l; x < r; x++, k++) {
                    const inside = x >= minX && x < maxX && y >= minY && y < maxY;
                    const at = ((y - minY) * boxWidth + (x - minX)) * channels;
                    const levels = !inside ? [0, 0, 0] : channels === 3 ? [coverage[at], coverage[at + 1], coverage[at + 2]] : [coverage[at], coverage[at], coverage[at]];
                    const destination = block[k];
                    if (mode === "mono") {
                        if (levels[0]) block[k] = (0xff000000 | textPixel) >>> 0;
                        continue;
                    }
                    if (mode === "clearType" && levels[0] === 6 && levels[1] === 6 && levels[2] === 6) {
                        block[k] = ((destination & 0xff000000) | textPixel) >>> 0;
                        continue;
                    }
                    let pixel = destination & 0xff000000;
                    for (let c = 0; c < 3; c++) {
                        const shift = 16 - 8 * c;
                        pixel |= blendWindowChannel(mode, levels[c], text[c], destination >>> shift & 0xff) << shift;
                    }
                    block[k] = pixel >>> 0;
                }
            surface.write(l + ox, t + oy, r - l, b - t, block);
        }
    }

    function drawGlyphRun(dc, entry, font, left, top, units, advances, clip) {
        const width = advances.reduce((sum, value) => sum + value, 0);
        const [deviceLeft, deviceTop] = toDevice(dc, left, top);
        let region = effectiveClip(dc);
        if (clip) region = Region.intersectRegions(region, Region.rectRegion(...clip));
        const textPixel = pixelOf(entry, dc.state.textColor);
        const { description, mode } = font;
        const face = actualFace(description.face);
        const glyphs = glyphSet(face, description.weight, description.italic, description.height, mode);
        if (!glyphs) throw Error("StandardWasm " + entry + ": drawing " + face + " " + description.height + " (weight " +
            description.weight + (description.italic ? ", italic" : "") + ") is outside the Windows glyph snapshot (decision 0117)");
        const baseline = deviceTop + font.ascent;
        // Coverage box of the whole run.
        const placed = [];
        let pen = deviceLeft, minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
        units.forEach((unit, i) => {
            const glyph = glyphs.get(unit);
            if (!glyph) throw Error("StandardWasm " + entry + ": U+" + unit.toString(16).padStart(4, "0") +
                " in " + face + " is outside the Windows glyph snapshot (decision 0117)");
            if (glyph.width) {
                const x = pen + glyph.left, y = baseline + glyph.top;
                placed.push([glyph, x, y]);
                minX = Math.min(minX, x); minY = Math.min(minY, y);
                maxX = Math.max(maxX, x + glyph.width); maxY = Math.max(maxY, y + glyph.height);
            }
            pen += advances[i];
        });
        // OPAQUE mode fills the text cell joined with the glyphs' coverage box, widened by one
        // pixel on each side for ClearType (Stage 383).
        if (dc.state.bkMode === 2) {
            const box = [deviceLeft, deviceTop, deviceLeft + width, deviceTop + font.height];
            if (placed.length) box.splice(0, 4, Math.min(box[0], minX), Math.min(box[1], minY), Math.max(box[2], maxX), Math.max(box[3], maxY));
            if (mode === "clearType") { box[0]--; box[2]++; }
            const rects = Region.clipRect(box, region);
            if (rects.length) surfaceOf(dc, entry).patternBlt(onSurface(dc, rects), pixelOf(entry, dc.state.bkColor), 0xf0);
        }
        // A window surface touches a ClearType or gray run's cell even where no glyph covers it.
        if (!placed.length && !dc.memory && dc.state.bkMode !== 2 && mode !== "mono" && width > 0) {
            const text = [textPixel >>> 16 & 0xff, textPixel >>> 8 & 0xff, textPixel & 0xff];
            windowGlyphRun(surfaceOf(dc, entry), ...(dc.origin ?? [0, 0]), region, mode, new Uint8Array(0), channelsOf(mode),
                [deviceLeft, deviceTop, deviceLeft, deviceTop], textPixel, text, [deviceLeft - 1, deviceTop, deviceLeft + width + 1, deviceTop + font.height]);
        }
        if (placed.length) {
            const channels = channelsOf(mode), cap = maxLevel[mode];
            const boxWidth = maxX - minX, boxHeight = maxY - minY;
            const coverage = new Uint8Array(boxWidth * boxHeight * channels);
            // Overlapping glyphs add their levels, clamped to the mode's maximum.
            for (const [glyph, x, y] of placed)
                for (let row = 0; row < glyph.height; row++)
                    for (let column = 0; column < glyph.width * channels; column++) {
                        const at = ((y - minY + row) * boxWidth + (x - minX)) * channels + column;
                        coverage[at] = Math.min(cap, coverage[at] + glyph.levels[row * glyph.width * channels + column]);
                    }
            const surface = surfaceOf(dc, entry);
            const [ox, oy] = dc.origin ?? [0, 0];
            const text = [textPixel >>> 16 & 0xff, textPixel >>> 8 & 0xff, textPixel & 0xff];
            // OPAQUE background mode composes the cell off the window (recorded: its glyphs blend as on a
            // memory DC), so only TRANSPARENT text takes the window path.
            if (!dc.memory && dc.state.bkMode !== 2) {
                windowGlyphRun(surface, ox, oy, region, mode, coverage, channels, [minX, minY, maxX, maxY], textPixel, text,
                    [deviceLeft - 1, deviceTop, deviceLeft + width + 1, deviceTop + font.height]);
            } else for (const [l, t, r, b] of Region.clipRect([minX, minY, maxX, maxY], region)) {
                const block = surface.read(l + ox, t + oy, r - l, b - t);
                for (let y = t, k = 0; y < b; y++)
                    for (let x = l; x < r; x++, k++) {
                        const at = ((y - minY) * boxWidth + (x - minX)) * channels;
                        const destination = block[k];
                        const levels = channels === 3 ? [coverage[at], coverage[at + 1], coverage[at + 2]] : [coverage[at], coverage[at], coverage[at]];
                        // Untouched pixels keep everything, including the high byte. Any other is
                        // rewritten with a zero high byte, as GDI does; a fully covered ClearType
                        // pixel gets the exact text colour.
                        if (levels[0] === 0 && levels[1] === 0 && levels[2] === 0) continue;
                        if (mode === "clearType" && levels[0] === 6 && levels[1] === 6 && levels[2] === 6) { block[k] = textPixel; continue; }
                        let pixel = 0;
                        for (let c = 0; c < 3; c++) {
                            const shift = 16 - 8 * c;
                            pixel |= blendChannel(mode, levels[c], text[c], destination >>> shift & 0xff) << shift;
                        }
                        block[k] = pixel >>> 0;
                    }
                surface.write(l + ox, t + oy, r - l, b - t, block);
            }
        }
        if (description.underline || description.strikeOut) {
            const decoration = decorationOf(face, description.weight, description.italic, description.height);
            const bars = [];
            if (description.underline) bars.push([baseline - decoration.underscorePosition, decoration.underscoreSize]);
            if (description.strikeOut) bars.push([baseline - decoration.strikeoutPosition, decoration.strikeoutSize]);
            for (const [y, size] of bars) {
                const rects = Region.clipRect([deviceLeft, y, deviceLeft + width, y + size], region);
                if (rects.length) surfaceOf(dc, entry).patternBlt(onSurface(dc, rects), textPixel, 0xf0);
            }
        }
        return width;
    }

    // ExtTextOutW's work, shared by TextOutW and DrawTextW: alignment, TA_UPDATECP, ETO_OPAQUE
    // and ETO_CLIPPED around drawGlyphRun. rect is a logical [l, t, r, b] or null.
    function extTextOut(state, entry, hdc, x, y, options, rect, units, dx) {
        const dc = dcOf(hdc);
        if (!dc) return 0;
        const known = 2 | 4; // ETO_OPAQUE | ETO_CLIPPED
        if (options & ~known) throw Error("StandardWasm " + entry + ": options 0x" + (options & ~known).toString(16) + " are not implemented");
        const deviceClip = rect ? deviceRect(dc, ...rect) : null;
        if ((options & 2) && deviceClip && !Region.isEmptyRect(deviceClip)) {
            const rects = Region.clipRect(deviceClip, effectiveClip(dc));
            if (rects.length) surfaceOf(dc, entry).patternBlt(onSurface(dc, rects), pixelOf(entry, dc.state.bkColor), 0xf0);
        }
        if (units.length === 0) return 1;
        const font = drawableFont(dc, entry);
        const advances = dx ?? text.advances(font.description, units);
        const width = advances.reduce((sum, value) => sum + value, 0);
        const align = dc.state.textAlign;
        if (align & ~(1 | 6 | 24)) throw Error("StandardWasm " + entry + ": text alignment 0x" + align.toString(16) + " is not implemented");
        if (align & 1) [x, y] = dc.state.position;
        const horizontal = align & 6, vertical = align & 24;
        const left = horizontal === 2 ? x - width : horizontal === 6 ? x - Math.ceil(width / 2) : x;
        const top = vertical === 8 ? y - font.height : vertical === 24 ? y - font.ascent : y;
        drawGlyphRun(dc, entry, font, left, top, units, advances, (options & 4) && deviceClip ? deviceClip : null);
        if (align & 1) dc.state.position = [horizontal === 2 ? x - width : horizontal === 6 ? x : x + width, y];
        return 1;
    }

    function readUnits(state, entry, pointer, count) {
        if (count === 0) return [];
        if (count === -1) {
            const units = [];
            for (let at = pointer >>> 0; ; at += 2) {
                const unit = guest(state, entry, at, 2).getUint16(0, true);
                if (unit === 0) return units;
                units.push(unit);
            }
        }
        const view = guest(state, entry, pointer, count * 2);
        return Array.from({ length: count }, (_, i) => view.getUint16(2 * i, true));
    }

    // DrawTextW / DrawTextExW: layout (gdi-drawtext.mjs), then one ExtTextOut per tab segment,
    // clipped to the rectangle unless DT_NOCLIP, and the mnemonic underline.
    function drawText(state, entry, hdc, pointer, count, rectPointer, format, paramsPointer) {
        const dc = dcOf(hdc);
        if (!dc) return 0;
        const units = readUnits(state, entry, pointer, count);
        const rectView = guest(state, entry, rectPointer, 16);
        const rect = readInts(rectView, 4);
        let params = null, paramsView = null;
        if ((paramsPointer >>> 0) !== 0) {
            paramsView = guest(state, entry, paramsPointer, 20);
            const [size, tabLength, leftMargin, rightMargin] = readInts(paramsView, 4);
            if (size !== 20) return 0;
            params = { tabLength, leftMargin, rightMargin };
        }
        const font = drawableFont(dc, entry);
        // DrawText kerns (Stage 383: "Tr" is a pixel tighter than TextOutW draws it).
        // CR and LF reach a run only in the line the word-broken end ellipsis keeps them in (gdi-drawtext.mjs): their
        // recorded advances as characters (text-host.mjs's lineBreakAdvance) between the kerned pieces around them.
        const kerned = run => run.length ? text.kernedAdvances(font.description, run).reduce((sum, value) => sum + value, 0) : 0;
        const measure = run => {
            if (!run.includes(10) && !run.includes(13)) return kerned(run);
            let sum = 0, piece = [];
            for (const unit of run) {
                if (unit === 10 || unit === 13) { sum += kerned(piece) + text.lineBreakAdvance(font.description, unit); piece = []; }
                else piece.push(unit);
            }
            return sum + kerned(piece);
        };
        // GetTextExtentPoint32W's measure (no kerning), with the same line breaks: where the word-broken end ellipsis cuts.
        const plain = run => run.length ? text.plainAdvances(font.description, run).reduce((sum, value) => sum + value, 0) : 0;
        const extent = run => {
            let sum = 0, piece = [];
            for (const unit of run) {
                if (unit === 10 || unit === 13) { sum += plain(piece) + text.lineBreakAdvance(font.description, unit); piece = []; }
                else piece.push(unit);
            }
            return sum + plain(piece);
        };
        const layout = layoutDrawText({ entry, units, format, rect, params, metric: font, measure, extent });
        const flags = format & DT.TABSTOP ? format & ~0xff00 : format;
        if (!(flags & DT.CALCRECT)) {
            if (dc.state.textAlign !== 0) throw Error("StandardWasm " + entry + ": drawing with a text alignment other than TA_TOP | TA_LEFT is not implemented");
            const clip = flags & DT.NOCLIP ? null : deviceRect(dc, ...rect);
            const hide = (flags & DT.HIDEPREFIX) !== 0, only = (flags & DT.PREFIXONLY) !== 0;
            for (const line of layout.lines)
                line.segments.forEach((segment, index) => {
                    const advances = text.kernedAdvances(font.description, segment.units);
                    if (!only && segment.units.length) drawGlyphRun(dc, entry, font, line.x + segment.offset, line.y, segment.units, advances, clip);
                    if (!hide && line.prefix && line.prefix.segment === index) {
                        // A one-pixel bar in the text colour under the mnemonic character, one pixel
                        // below the baseline, spanning that character's advance.
                        const start = advances.slice(0, line.prefix.index).reduce((sum, value) => sum + value, 0);
                        const x = line.x + segment.offset + start;
                        const [l, t] = toDevice(dc, x, line.y + font.ascent + 1);
                        let region = effectiveClip(dc);
                        if (clip) region = Region.intersectRegions(region, Region.rectRegion(...clip));
                        const rects = Region.clipRect([l, t, l + advances[line.prefix.index], t + 1], region);
                        if (rects.length) surfaceOf(dc, entry).patternBlt(onSurface(dc, rects), pixelOf(entry, dc.state.textColor), 0xf0);
                    }
                });
        }
        if (layout.calcRect) writeInts(rectView, layout.calcRect);
        if (layout.modified && (flags & DT.MODIFYSTRING)) {
            const view = guest(state, entry, pointer, (layout.modified.length + 1) * 2);
            layout.modified.forEach((unit, i) => view.setUint16(2 * i, unit, true));
            view.setUint16(2 * layout.modified.length, 0, true);
        }
        if (paramsView) paramsView.setInt32(16, layout.lengthDrawn, true);
        return layout.value;
    }

    function setOrigin(state, hdc, field, x, y, previous, relative, entry) {
        const dc = dcOf(hdc);
        if (!dc) return 0;
        const [px, py] = dc.state[field];
        writePoint(state, entry, previous, px, py);
        dc.state[field] = relative ? [px + x, py + y] : [x, y];
        return 1;
    }

    function getPoint(state, hdc, field, pointer, entry) {
        const dc = dcOf(hdc);
        if (!dc) return 0;
        writeInts(guest(state, entry, pointer, 8), dc.state[field]);
        return 1;
    }

    function setMode(hdc, field, value, valid) {
        const dc = dcOf(hdc);
        if (!dc || !valid) return 0;
        const previous = dc.state[field];
        dc.state[field] = value;
        return previous;
    }

    function setColor(hdc, field, color) {
        const dc = dcOf(hdc);
        if (!dc) return clrInvalid;
        const previous = dc.state[field];
        dc.state[field] = color >>> 0;
        return previous;
    }

    // A memory DC's 1-bpp bitmap as a 32-bpp source for a color destination: 0 bits take the
    // destination DC's text color, 1 bits its background color, before the raster operation
    // (measured, Stage 480).
    function monochromeSource(source, destination, entry) {
        const bitmap = source.memory ? objectOf(source.state.bitmap) : null;
        if (!bitmap || bitmap.bitsPerPixel !== 1 || !bitmap.rows) return null;
        const zero = pixelOf(entry, destination.state.textColor), one = pixelOf(entry, destination.state.bkColor);
        const surface = backend.createSurface(bitmap.width, bitmap.height);
        surface.write(0, 0, bitmap.width, bitmap.height, Uint32Array.from({ length: bitmap.width * bitmap.height },
            (_, i) => monochromeBit(bitmap, i % bitmap.width, Math.floor(i / bitmap.width)) ? one : zero));
        return surface;
    }

    function blit(entry, hdc, x, y, width, height, sourceHandle, sx, sy, sourceWidth, sourceHeight, rop) {
        const dc = dcOf(hdc);
        if (!dc) return 0;
        const index = (rop >>> 16) & 0xff;
        const usesSource = ((index >> 2) & 0x33) !== (index & 0x33);
        if (!usesSource) return gdi.PatBlt({}, hdc, x, y, width, height, rop);
        const source = dcOf(sourceHandle);
        if (!source) return 0;
        if (width < 0 || height < 0 || sourceWidth < 0 || sourceHeight < 0)
            throw Error("StandardWasm " + entry + ": mirrored (negative-extent) blits are not implemented");
        if (sourceWidth !== width || sourceHeight !== height) {
            if (sourceWidth === 0 || sourceHeight === 0 || width % sourceWidth !== 0 || height % sourceHeight !== 0)
                throw Error("StandardWasm " + entry + ": stretching by a non-integer factor or shrinking is not implemented");
        }
        const usesPattern = ((index >> 4) & 0x0f) !== (index & 0x0f);
        const pattern = usesPattern ? brushPixel(dc, entry, dc.state.brush) : 0;
        if (pattern === null) return 1;
        const [dl, dt] = toDevice(dc, x, y);
        const [sl, st] = toDevice(source, sx, sy);
        // A blit reads a memory DC's whole bitmap, and a window DC's readable area when the window host
        // gave one (else its visible region's bounds), never clipped by the source's clip region.
        const readable = source.memory || !source.readable ? Region.rectRegion(...deviceBounds(source)) : source.readable;
        const sourceBounds = Region.intersectRegions(Region.rectRegion(sl, st, sl + sourceWidth, st + sourceHeight), readable);
        const sourceSurface = monochromeSource(source, dc, entry) ?? surfaceOf(source, entry);
        const [sox, soy] = source.origin ?? [0, 0];
        const scaleX = width / (sourceWidth || 1), scaleY = height / (sourceHeight || 1);
        // Destination pixels whose source pixel lies outside the source bitmap stay unchanged.
        const reachable = Region.offsetRegion(sourceBounds.map(([l, t, r, b]) =>
            [dl + (l - sl) * scaleX, dt + (t - st) * scaleY, dl + (r - sl) * scaleX, dt + (b - st) * scaleY]), 0, 0);
        const rects = Region.intersectRegions(Region.intersectRegions(Region.rectRegion(dl, dt, dl + width, dt + height), reachable),
            effectiveClip(dc));
        if (rects.length === 0) return 1;
        const target = surfaceOf(dc, entry);
        const [ox, oy] = dc.origin ?? [0, 0];
        if (scaleX === 1 && scaleY === 1) {
            target.copyRects(onSurface(dc, rects), sourceSurface, dl + ox - (sl + sox), dt + oy - (st + soy), pattern, index);
            return 1;
        }
        // Integer enlargement: every destination pixel replicates exactly one source pixel.
        const block = sourceSurface.read(sl + sox, st + soy, sourceWidth, sourceHeight);
        const scaled = backend.createSurface(width, height);
        const expanded = new Uint32Array(width * height);
        for (let row = 0; row < height; row++)
            for (let column = 0; column < width; column++)
                expanded[row * width + column] = block[Math.floor(row / scaleY) * sourceWidth + Math.floor(column / scaleX)];
        scaled.write(0, 0, width, height, expanded);
        target.copyRects(onSurface(dc, rects), scaled, dl + ox, dt + oy, pattern, index);
        return 1;
    }

    // Win32Web: DrawEdge and DrawFrameControl (user32-classic-draw.mjs) fill logical rectangles with system colors.
    const classic = createClassicDrawing({
        fill(hdc, [left, top, right, bottom], colorIndex) {
            const dc = dcOf(hdc);
            if (right <= left || bottom <= top) return;
            fillDevice(dc, "user32 classic drawing", deviceRect(dc, left, top, right, bottom),
                pixelOf("user32 classic drawing", systemColors[colorIndex]), 0xf0, "rop3");
        }
    });

    const user = {
        // Both answer FALSE for an unknown DC; BF_ADJUST and DFCS_ADJUSTRECT write the inner rectangle back.
        DrawEdge(state, hdc, pointer, edge, flags) {
            if (!dcOf(hdc)) return 0;
            const view = guest(state, "user32!DrawEdge", pointer, 16);
            const inner = classic.drawEdge(hdc, readInts(view, 4), edge >>> 0, flags >>> 0);
            if (flags & 0x2000) writeInts(view, inner);
            return 1;
        },
        DrawFrameControl(state, hdc, pointer, type, flags) {
            if (!dcOf(hdc)) return 0;
            const view = guest(state, "user32!DrawFrameControl", pointer, 16);
            const inner = classic.drawFrameControl(hdc, readInts(view, 4), type >>> 0, flags >>> 0);
            if (flags & 0x2000) writeInts(view, inner);
            return 1;
        },
        FillRect(state, hdc, pointer, brush) {
            const dc = dcOf(hdc);
            if (!dc) return 0;
            const [left, top, right, bottom] = readInts(guest(state, "user32!FillRect", pointer, 16), 4);
            return fillRectWithBrush(hdc, [left, top, right, bottom], brush);
        },
        FrameRect(state, hdc, pointer, brushHandle) {
            const dc = dcOf(hdc);
            if (!dc) return 0;
            const [left, top, right, bottom] = readInts(guest(state, "user32!FrameRect", pointer, 16), 4);
            // Unlike FillRect, FrameRect takes only brush handles, not COLOR_* + 1 values.
            const pixel = brushPixel(dc, "user32!FrameRect", brushHandle >>> 0);
            if (pixel === undefined) return 0;
            // An empty or inverted rectangle draws nothing and fails, as on Windows.
            if (right <= left || bottom <= top) return 0;
            if (pixel === null) return 1;
            const [l, t, r, b] = deviceRect(dc, left, top, right, bottom);
            for (const edge of [[l, t, r, t + 1], [l, b - 1, r, b], [l, t + 1, l + 1, b - 1], [r - 1, t + 1, r, b - 1]])
                fillDevice(dc, "user32!FrameRect", edge, pixel, 0xf0, "rop3");
            return 1;
        },
        // Win32Web (documented; TO RECORD the dot phase): the rectangle's one-pixel edges XOR-inverted on every
        // other pixel, a 50% grey pattern aligned to the device origin, so a second call erases it.
        DrawFocusRect(state, hdc, pointer) {
            const dc = dcOf(hdc);
            if (!dc) return 0;
            const [left, top, right, bottom] = readInts(guest(state, "user32!DrawFocusRect", pointer, 16), 4);
            if (right <= left || bottom <= top) return 1;
            const [l, t, r, b] = deviceRect(dc, left, top, right, bottom);
            const points = [];
            const dot = (x, y) => { if (((x + y) & 1) === 0) points.push(x, y); };
            for (let x = l; x < r; x++) { dot(x, t); if (b - 1 > t) dot(x, b - 1); }
            for (let y = t + 1; y < b - 1; y++) { dot(l, y); if (r - 1 > l) dot(r - 1, y); }
            const clip = effectiveClip(dc), [ox, oy] = dc.origin ?? [0, 0], kept = [];
            for (let i = 0; i < points.length; i += 2)
                if (Region.regionContains(clip, points[i], points[i + 1])) kept.push(points[i] + ox, points[i + 1] + oy);
            if (kept.length) surfaceOf(dc, "user32!DrawFocusRect").plot(kept, 0x00ffffff, 7); // R2_XORPEN
            return 1;
        },
        // Win32Web (documented; Wine's TEXT_TabbedTextOut; TO RECORD against Windows): the text in segments split
        // at tabs, each drawn as TextOutW does, a tab moving to the next stop: the positions given (pixels from
        // nTabOrigin), every stops[0] pixels for one position, every 8 average character widths for none, and
        // past the last given stop on by the same default. In OPAQUE mode the gap a tab leaves is filled with
        // the background. Returns MAKELONG(width, tmHeight). Negative (right-aligned) stops are a named error.
        TabbedTextOutW(state, hdc, x, y, pointer, count, stopCount, stopsPointer, origin) {
            const entry = "user32!TabbedTextOutW";
            const dc = dcOf(hdc);
            if (!dc || count < 0) return 0;
            const units = readUnits(state, entry, pointer, count);
            const { font, description } = fontDescription(dc.state.font);
            const metric = new DataView((font.textMetric ?? text.textMetric(description)).buffer);
            const height = metric.getInt32(0, true), average = metric.getInt32(20, true);
            const stops = stopCount > 0 && (stopsPointer >>> 0) !== 0 ? readInts(guest(state, entry, stopsPointer, 4 * stopCount), stopCount) : [];
            if (stops.some(stop => stop < 0)) throw Error("StandardWasm " + entry + ": right-aligned (negative) tab stops are not implemented");
            const defaultWidth = stops.length === 1 ? stops[0] : 8 * average;
            const positions = stops.length === 1 ? [] : stops;
            const measureUnits = segment => segment.length === 0 ? 0 : text.extent(description, segment)[0];
            let cursor = x, used = 0, start = 0;
            for (let i = 0; i <= units.length; i++) {
                if (i < units.length && units[i] !== 9) continue;
                const segment = units.slice(start, i);
                if (segment.length) extTextOut(state, entry, hdc, cursor, y, 0, null, segment, null);
                cursor += measureUnits(segment);
                if (i < units.length) {
                    // The next stop past the cursor.
                    const relative = cursor - origin;
                    let next = positions.find(stop => stop > relative);
                    if (next === undefined) {
                        const last = positions.length ? positions[positions.length - 1] : 0;
                        next = defaultWidth > 0 ? last + (Math.floor((relative - last) / defaultWidth) + 1) * defaultWidth : relative;
                    }
                    const target = origin + next;
                    if (dc.state.bkMode === 2 && target > cursor) extTextOut(state, entry, hdc, cursor, y, 2, [cursor, y, target, y + height], [], null);
                    cursor = target;
                }
                start = i + 1;
            }
            used = cursor - x;
            return ((used & 0xffff) | ((height & 0xffff) << 16)) | 0;
        },
        DrawTextW(state, hdc, pointer, count, rect, format) {
            return drawText(state, "user32!DrawTextW", hdc, pointer, count, rect, format, 0);
        },
        DrawTextExW(state, hdc, pointer, count, rect, format, params) {
            return drawText(state, "user32!DrawTextExW", hdc, pointer, count, rect, format, params);
        },
        GetSysColor(state, index) { return index >= 0 && index < systemColors.length ? systemColors[index] : 0; },
        GetSysColorBrush(state, index) { return systemBrush(index); }
    };

    // A brush handle, or COLOR_* + 1 as window classes and FillRect accept.
    function resolveBrush(handle) {
        const value = handle >>> 0;
        if (value > 0 && value <= systemColors.length) return systemBrush(value - 1);
        return value;
    }

    // FillRect semantics: PATCOPY with the brush over [left, right) x [top, bottom), with the
    // edges ordered first and unaffected by SetROP2. Lane C's DefWindowProc uses this for
    // WM_ERASEBKGND with the class brush.
    function fillRectWithBrush(hdc, [x0, y0, x1, y1], brushHandle) {
        const [left, top, right, bottom] = [Math.min(x0, x1), Math.min(y0, y1), Math.max(x0, x1), Math.max(y0, y1)];
        const dc = dcOf(hdc);
        if (!dc) return 0;
        const pixel = brushPixel(dc, "user32!FillRect", resolveBrush(brushHandle));
        if (pixel === undefined) return 0;
        if (pixel !== null) fillDevice(dc, "user32!FillRect", deviceRect(dc, left, top, right, bottom), pixel, 0xf0, "rop3");
        return 1;
    }

    // Extensions (lane D2's gdi-palettes.mjs, decision 0141) add gdi32 entries over this host's
    // handle table and DC state: each is context => ({ Entry: (state, ...args) => result }),
    // registered as "gdi32!Entry". An extension may not redefine an entry.
    const context = {
        mint, release, objectOf, dcOf, retain, guest, readInts, writeInts,
        stock: index => stock.get(index), clrInvalid,
        tags: { dc: tagDc, region: tagRegion, bitmap: tagBitmap, palette: tagPalette, font: tagFont, brush: tagBrush, pen: tagPen }
    };
    for (const extend of extensions) {
        for (const [name, entry] of Object.entries(extend(context))) {
            if (Object.hasOwn(gdi, name) || Object.hasOwn(user, name))
                throw Error("StandardWasm GDI extension redefines gdi32!" + name);
            gdi[name] = entry;
        }
    }
    const registry = Object.create(null);
    for (const [name, entry] of Object.entries(gdi)) registry["gdi32!" + name] = entry;
    // msimg32's AlphaBlend is gdi32's GdiAlphaBlend.
    registry["msimg32!AlphaBlend"] = registry["gdi32!GdiAlphaBlend"];
    for (const [name, entry] of Object.entries(user)) registry["user32!" + name] = entry;

    return {
        registry,
        fillRectWithBrush,
        // Win32Web: the classic 50% BTNHIGHLIGHT/BTNFACE checkerboard (a classic scroll bar's track).
        classicDither: (hdc, rect) => classic.ditherFill(hdc, rect),
        // Win32Web: a region handle's rectangles (a copy), or null for anything else; and replacing them.
        setRegionRects(handle, rects) { const object = objectOf(handle >>> 0); if (object?.kind !== "region") return false; object.region = Region.unionRegions(rects.map(r => [...r]), []); return true; },
        // Decision 0116 handoff. Lane C supplies the window's surface, the DC origin within it and
        // the visible region in DC device coordinates (client area minus clipped children).
        // readable (optional) is what a blit may read from the DC, when that is more than the visible
        // region: Windows reads a window DC's source pixels from the screen, unclipped.
        acquireWindowDC({ surface, origin = [0, 0], visible, readable, screen }) {
            const extra = { surface, origin: [...origin], visible: visible.map(rect => [...rect]),
                readable: readable?.map(rect => [...rect]), screen: screen && [...screen] };
            // Win32Web: Windows' common DCs come from a small cache: ReleaseDC returns the DC to it and a later
            // GetDC / BeginPaint hands the same handle out again. Released window DCs are reused here the same
            // way, freshly initialised; minting a new handle for each would keep every released one reserved
            // (a released DC still reports OBJ_DC) until the GDI quota ran out and GetDC answered NULL.
            const cached = windowDCCache.pop();
            if (cached === undefined) return createDc(false, extra);
            objects.set(cached, { kind: "dc", memory: false, state: defaultDcState(), saved: [], ...extra });
            return cached;
        },
        // Win32Web: runs body with hdc's device origin moved by [dx, dy] and its reach narrowed to bounds (in the moved
        // device coordinates), then restores both; nests. The viewport and window origins the app reads are unchanged,
        // as DefWindowProc's WM_PRINT leaves them (recorded: GetViewportOrgEx (0, 0), GetClipBox the client area).
        withDeviceOrigin(hdc, [dx, dy], bounds, body) {
            const dc = dcOf(hdc);
            if (!dc) return body();
            const saved = { origin: dc.origin, printBounds: dc.printBounds };
            const [ox, oy] = dc.origin ?? [0, 0];
            const reach = Region.offsetRegion(visibleRegion(dc), -dx, -dy);
            dc.origin = [ox + dx, oy + dy];
            dc.printBounds = Region.intersectRegions(reach, [bounds]);
            try { return body(); } finally { dc.origin = saved.origin; dc.printBounds = saved.printBounds; }
        },
        releaseWindowDC(hdc) {
            const dc = dcOf(hdc);
            if (!dc || dc.memory) return 0;
            const surface = dc.surface;
            // Back to the DC cache (acquireWindowDC), still reserved and counted, as Windows' cache DCs are.
            const result = endDc(hdc) ? 1 : 0;
            if (result) windowDCCache.push(hdc >>> 0);
            // Paint completion for the presenter (decision 0128): EndPaint and ReleaseDC end here.
            windowDCReleased?.(surface);
            return result;
        },
        // Win32Web: a private window DC (CS_OWNDC, display-context.mjs) keeps its GDI state across
        // GetDC/BeginPaint; each acquisition points it at the window's current surface, origin and
        // visible region (as acquireWindowDC takes them).
        retargetWindowDC(hdc, { surface, origin = [0, 0], visible, readable }) {
            const dc = dcOf(hdc);
            if (!dc || dc.memory) throw Error("StandardWasm GDI: retargetWindowDC on a handle that is not a window DC");
            dc.surface = surface; dc.origin = [...origin]; dc.visible = visible.map(rect => [...rect]);
            dc.readable = readable?.map(rect => [...rect]);
            return hdc;
        },
        // Paint completion for a window DC that stays alive (a private DC's ReleaseDC or EndPaint).
        windowDCDone(hdc) {
            const dc = dcOf(hdc);
            if (dc && !dc.memory) windowDCReleased?.(dc.surface);
        },
        // Win32Web: an HRGN's rectangles ([l, t, r, b], canonical bands), or undefined for a handle that is not a
        // region (SetWindowRgn takes a region's shape this way).
        regionRects(hrgn) {
            const region = objectOf(hrgn);
            return region && region.kind === "region" ? region.region.map(rect => [...rect]) : undefined;
        },
        // Registers the presenter's listener for released window DCs (one listener).
        onWindowDCReleased(listener) { windowDCReleased = listener; },
        // HBITMAP pixel access for lane D2's GDI+ images (decision 0135): a bitmap handle's
        // surface (32-bpp 0x00RRGGBB, live, also while selected into a DC), or undefined for a
        // handle that is not a bitmap. Other depths, including the 1x1 monochrome default bitmap,
        // are a named error.
        bitmapPixels(hbitmap) {
            const bitmap = objectOf(hbitmap);
            if (!bitmap || bitmap.kind !== "bitmap") return undefined;
            // 1-bpp bitmaps (decision 0139) answer with their rows, not a surface.
            if (bitmap.bitsPerPixel === 1 && bitmap.rows)
                return { width: bitmap.width, height: bitmap.height, bitsPerPixel: 1, rows: bitmap.rows };
            if (bitmap.bitsPerPixel !== 32)
                throw Error("StandardWasm GDI: pixels of a " + bitmap.bitsPerPixel + "-bpp bitmap are not implemented");
            return { width: bitmap.width, height: bitmap.height, surface: bitmap.surface };
        },
        // A new HPALETTE holding PALETTEENTRY values (red | green << 8 | blue << 16 | flags << 24),
        // and a palette's entries as bytes (decision 0141); GDI+'s halftone palette uses these.
        createPalette(values) {
            if (!values.length) throw RangeError("StandardWasm GDI: createPalette needs at least one entry");
            return mint(tagPalette, { kind: "palette", entries: paletteValues(values) });
        },
        paletteEntries(handle) {
            const palette = objectOf(handle);
            return palette && palette.kind === "palette" ? palette.entries.slice() : undefined;
        },
        // A new 1-bpp HBITMAP holding a copy of rows (top-down, WORD-aligned, as
        // CreateBitmap(width, height, 1, 1, rows) takes them), for GetIconInfo's masks (decision 0139).
        createMonochromeBitmap(width, height, rows) {
            if (!Number.isInteger(width) || !Number.isInteger(height) || width <= 0 || height <= 0 || rows.length < monochromeStride(width) * height)
                throw RangeError("StandardWasm GDI: createMonochromeBitmap needs positive integer sizes and WORD-aligned rows");
            const handle = createBitmapObject("createMonochromeBitmap", width, height, 1);
            if (handle) objectOf(handle).rows.set(rows.subarray(0, monochromeStride(width) * height));
            return handle;
        },
        // A new 32-bpp HBITMAP holding a copy of pixels (width * height 0x00RRGGBB words, rows
        // top-down), as CreateBitmap(width, height, 1, 32, bits) makes. 0 at the GDI handle quota.
        createBitmapFromPixels(width, height, pixels) {
            if (!Number.isInteger(width) || !Number.isInteger(height) || width <= 0 || height <= 0 || pixels.length !== width * height)
                throw RangeError("StandardWasm GDI: createBitmapFromPixels needs positive integer sizes and width * height pixels");
            const handle = createBitmapObject("createBitmapFromPixels", width, height, 32);
            if (handle) objectOf(handle).surface.write(0, 0, width, height, Uint32Array.from(pixels));
            return handle;
        },
        // Lane D2's GDI+ host (decision 0135) draws onto a DC's pixels itself. Returns the surface,
        // the DC origin on it, the visible clip in DC device coordinates and the logical-to-device
        // offset, or undefined for an invalid HDC. GDI+ snapshots these at GdipCreateFromHDC.
        drawingTarget(hdc) {
            const dc = dcOf(hdc);
            if (!dc) return undefined;
            return { surface: surfaceOf(dc, "gdiplus!GdipCreateFromHDC"), origin: [...(dc.origin ?? [0, 0])],
                clip: effectiveClip(dc).map(rect => [...rect]),
                offset: [dc.state.viewportOrg[0] - dc.state.windowOrg[0], dc.state.viewportOrg[1] - dc.state.windowOrg[1]] };
        },
        // Premultiplied-alpha compositing for other drawing hosts (uxtheme, decision 0125).
        // rect and clip are logical [l, t, r, b] (clip may be null); sample(x, y) gets the offset
        // inside rect and returns a premultiplied 0xAARRGGBB pixel or null. Each channel, alpha
        // included, becomes src + (dst * (255 - a) + 127) / 255, as AlphaBlend with AC_SRC_ALPHA
        // does. Returns false for a handle that is not a live DC.
        composite(hdc, entry, rect, clip, sample) {
            const dc = dcOf(hdc);
            if (!dc) return false;
            const [left, top] = toDevice(dc, rect[0], rect[1]);
            let region = Region.intersectRegions(Region.rectRegion(...deviceRect(dc, ...rect)), effectiveClip(dc));
            if (clip) region = Region.intersectRegions(region, Region.rectRegion(...deviceRect(dc, ...clip)));
            const surface = surfaceOf(dc, entry);
            const [ox, oy] = dc.origin ?? [0, 0];
            for (const [l, t, r, b] of region) {
                const block = surface.read(l + ox, t + oy, r - l, b - t);
                for (let y = t, k = 0; y < b; y++)
                    for (let x = l; x < r; x++, k++) {
                        const source = sample(x - left, y - top);
                        if (source === null) continue;
                        const alpha = source >>> 24, destination = block[k];
                        let pixel = 0;
                        for (let shift = 0; shift < 32; shift += 8) {
                            const value = (source >>> shift & 0xff) + Math.floor(((destination >>> shift & 0xff) * (255 - alpha) + 127) / 255);
                            pixel |= Math.min(255, value) << shift;
                        }
                        block[k] = pixel >>> 0;
                    }
                surface.write(l + ox, t + oy, r - l, b - t, block);
            }
            return true;
        },
        debug: { get lastDIBits() { return lastDIBits; }, objectCount: () => live }
    };
}
