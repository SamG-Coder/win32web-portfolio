// The first GDI drawing backend: CPU pixel surfaces, with Canvas 2D for text and presentation
// (lane D, issue #330, decision 0116).
//
// gdi-host.mjs owns GDI semantics: handles, DC state, coordinate mapping, clipping and the exact
// pixel coverage of each primitive. A backend owns pixels. It receives device-space rectangles
// and pixel lists that are already clipped, plus a raster operation, and must apply them
// bit-exactly. GDI primitives are integer and non-antialiased, so the results are deterministic
// and compared with Windows at tolerance 0.
//
// Pixels use the Windows 32-bpp DIB layout: one little-endian uint32 per pixel, 0x00RRGGBB,
// rows top-down. GetDIBits and CreateBitmap copy them without conversion.
//
// The interface (decision 0116) is what a WebGPU backend (#313) must provide:
//   backend.createSurface(width, height)             -> surface
//   backend.measureAdvances(font, codeUnits)         -> fractional advance widths (text-host.mjs)
//   surface.width, surface.height
//   surface.fillRects(rects, pixel, rop2)            -- pen and brush fills subject to SetROP2
//   surface.patternBlt(rects, pixel, rop3)           -- PatBlt-style ROP3 with no source
//   surface.copyRects(rects, source, dx, dy, pixel, rop3)
//        -- destination (x, y) reads source (x - dx, y - dy); the source may be this surface,
//           and the result must be as if the source were read before any write
//   surface.plot(points, pixel, rop2)                -- flat [x0, y0, x1, y1, ...] device points
//   surface.read(x, y, width, height)                -> Uint32Array copy
//   surface.write(x, y, width, height, pixels)
// Rectangles are [left, top, right, bottom], exclusive, inside the surface. Raster operation
// codes are the Win32 values: rop2 is 1..16 (R2_*), rop3 is the dword's index byte (bits 16..23).
// Win32Web: a pixel argument is either one pixel or a pattern brush's { at(x, y) } giving the pixel at a
// surface position (gdi-host aligns it to the brush origin).

// Applies a binary raster operation: rop2 - 1 is a truth table indexed by (pen << 1) | dest.
export function rop2Function(rop2) {
    const table = (rop2 - 1) & 15;
    switch (table) {
        case 12: return pen => pen;                 // R2_COPYPEN
        case 10: return (pen, dest) => dest;        // R2_NOP
        case 6: return (pen, dest) => pen ^ dest;   // R2_XORPEN
        case 0: return () => 0;                     // R2_BLACK
        case 15: return () => 0xffffffff;           // R2_WHITE
    }
    return (pen, dest) => minterms(table, [pen, dest]);
}

// Applies a ternary raster operation: the index byte is a truth table indexed by
// (pattern << 2) | (source << 1) | dest.
export function rop3Function(index) {
    switch (index) {
        case 0xcc: return (pattern, source) => source;        // SRCCOPY
        case 0xf0: return pattern => pattern;                 // PATCOPY
        case 0xaa: return (pattern, source, dest) => dest;    // no-op
        case 0x00: return () => 0;                            // BLACKNESS
        case 0xff: return () => 0xffffffff;                   // WHITENESS
    }
    return (pattern, source, dest) => minterms(index, [pattern, source, dest]);
}

// Bitwise sum of the minterms whose truth-table bit is set, over 32-bit operands.
function minterms(table, operands) {
    const count = operands.length;
    let result = 0;
    for (let index = 0; index < 1 << count; index++) {
        if (((table >> index) & 1) === 0) continue;
        let term = 0xffffffff;
        for (let k = 0; k < count; k++) {
            const bit = (index >> (count - 1 - k)) & 1;
            term &= bit ? operands[k] : ~operands[k];
        }
        result |= term;
    }
    return result >>> 0;
}

export function createCpuSurface(width, height) {
    if (!Number.isInteger(width) || !Number.isInteger(height) || width < 0 || height < 0)
        throw new RangeError("A GDI surface needs integer, non-negative dimensions.");
    const pixels = new Uint32Array(width * height);
    return Object.assign(mappedSurface(width, height, () => pixels, y => y), { pixels });
}

// A surface whose pixels live in guest linear memory, as a DIB section's do (decision 0116,
// CreateDIBSection): width * height 0x00RRGGBB words at address, rows top-down or, for a
// bottom-up DIB, bottom-up. The view is made afresh for every operation because memory.grow
// detaches the old buffer, and the guest may write the pixels directly between GDI calls.
export function createGuestSurface(memory, address, width, height, bottomUp) {
    if (!Number.isInteger(width) || !Number.isInteger(height) || width <= 0 || height <= 0 || address % 4 !== 0)
        throw new RangeError("A guest GDI surface needs positive integer dimensions and a 4-byte-aligned address.");
    return mappedSurface(width, height, () => new Uint32Array(memory.buffer, address, width * height),
        bottomUp ? y => height - 1 - y : y => y);
}

// The surface operations over pixels() with surface row y stored at row rowOf(y).
function mappedSurface(width, height, pixelsOf, rowOf) {
    const sourceOf = pixel => typeof pixel === "object" && pixel !== null ? (x, y) => pixel.at(x, y) : () => pixel;
    // Win32Web (performance): the bounding box of what the operations below changed since takeDirty(), so the
    // presenter sends only that part of a window (presenter.mjs). The guest's own writes to a DIB section's memory
    // are not seen here; window surfaces are host memory.
    let dirtyLeft = Infinity, dirtyTop = Infinity, dirtyRight = -Infinity, dirtyBottom = -Infinity;
    const mark = (left, top, right, bottom) => {
        if (left < dirtyLeft) dirtyLeft = left; if (top < dirtyTop) dirtyTop = top;
        if (right > dirtyRight) dirtyRight = right; if (bottom > dirtyBottom) dirtyBottom = bottom;
    };
    const markRects = rects => { for (const [left, top, right, bottom] of rects) mark(left, top, right, bottom); };
    return {
        width, height,
        // The changed box [left, top, right, bottom] clamped to the surface, or null; resets it.
        takeDirty() {
            const box = dirtyRight > dirtyLeft && dirtyBottom > dirtyTop
                ? [Math.max(0, dirtyLeft), Math.max(0, dirtyTop), Math.min(width, dirtyRight), Math.min(height, dirtyBottom)] : null;
            dirtyLeft = dirtyTop = Infinity; dirtyRight = dirtyBottom = -Infinity;
            return box && box[2] > box[0] && box[3] > box[1] ? box : null;
        },
        fillRects(rects, pixel, rop2) {
            markRects(rects);
            // Win32Web (performance): R2_COPYPEN with a solid color is a fill of each row.
            if (((rop2 - 1) & 15) === 12 && (typeof pixel !== "object" || pixel === null)) {
                const pixels = pixelsOf();
                for (const [left, top, right, bottom] of rects)
                    for (let y = top; y < bottom; y++) { const at = rowOf(y) * width; pixels.fill(pixel, at + left, at + right); }
                return;
            }
            const apply = rop2Function(rop2), pixels = pixelsOf(), pen = sourceOf(pixel);
            for (const [left, top, right, bottom] of rects)
                for (let y = top; y < bottom; y++)
                    for (let x = left, at = rowOf(y) * width + left; x < right; x++, at++) pixels[at] = apply(pen(x, y), pixels[at]);
        },
        patternBlt(rects, pixel, rop3) {
            markRects(rects);
            // Win32Web (performance): PATCOPY with a solid brush is a fill of each row.
            if (rop3 === 0xf0 && (typeof pixel !== "object" || pixel === null)) {
                const pixels = pixelsOf();
                for (const [left, top, right, bottom] of rects)
                    for (let y = top; y < bottom; y++) { const at = rowOf(y) * width; pixels.fill(pixel, at + left, at + right); }
                return;
            }
            const apply = rop3Function(rop3), pixels = pixelsOf(), pattern = sourceOf(pixel);
            for (const [left, top, right, bottom] of rects)
                for (let y = top; y < bottom; y++)
                    for (let x = left, at = rowOf(y) * width + left; x < right; x++, at++) pixels[at] = apply(pattern(x, y), 0, pixels[at]);
        },
        copyRects(rects, source, dx, dy, pixel, rop3) {
            markRects(rects);
            const apply = rop3Function(rop3);
            for (const [left, top, right, bottom] of rects) {
                // Reading the whole source rectangle first gives memmove semantics within one surface.
                const block = source.read(left - dx, top - dy, right - left, bottom - top);
                const pixels = pixelsOf();
                // Win32Web (performance): SRCCOPY copies each row of the block.
                if (rop3 === 0xcc) {
                    const w = right - left;
                    for (let y = top, k = 0; y < bottom; y++, k += w) pixels.set(block.subarray(k, k + w), rowOf(y) * width + left);
                    continue;
                }
                const pattern = sourceOf(pixel);
                for (let y = top, k = 0; y < bottom; y++)
                    for (let x = left, at = rowOf(y) * width + left; x < right; x++, at++, k++)
                        pixels[at] = apply(pattern(x, y), block[k], pixels[at]);
            }
        },
        plot(points, pixel, rop2) {
            const apply = rop2Function(rop2), pixels = pixelsOf();
            for (let i = 0; i < points.length; i += 2) {
                mark(points[i], points[i + 1], points[i] + 1, points[i + 1] + 1);
                const at = rowOf(points[i + 1]) * width + points[i];
                pixels[at] = apply(pixel, pixels[at]);
            }
        },
        read(x, y, w, h) {
            const out = new Uint32Array(w * h), pixels = pixelsOf();
            for (let row = 0; row < h; row++) {
                const at = rowOf(y + row) * width + x;
                out.set(pixels.subarray(at, at + w), row * w);
            }
            return out;
        },
        write(x, y, w, h, data) {
            mark(x, y, x + w, y + h);
            const pixels = pixelsOf();
            for (let row = 0; row < h; row++) pixels.set(data.subarray(row * w, row * w + w), rowOf(y + row) * width + x);
        }
    };
}

// Canvas 2D text measurement, used only where the Windows metrics snapshot has no entry.
function canvasMeasurer() {
    let context;
    return (font, codeUnits) => {
        if (!context) {
            if (typeof OffscreenCanvas !== "function")
                throw Error("StandardWasm GDI text measurement outside the metrics snapshot needs OffscreenCanvas.");
            context = new OffscreenCanvas(1, 1).getContext("2d");
        }
        const style = (font.italic ? "italic " : "") + font.weight + " ";
        context.font = style + Math.abs(font.emHeight) + "px \"" + font.face.replace(/["\\]/g, "") + "\"";
        return codeUnits.map(unit => context.measureText(String.fromCharCode(unit)).width);
    };
}

export function createCanvasBackend() {
    return { name: "canvas2d", createSurface: createCpuSurface, measureAdvances: canvasMeasurer() };
}
