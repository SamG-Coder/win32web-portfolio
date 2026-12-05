// GDI+ bitmaps and image drawing for the browser host (lane D2 of #329, decision 0135, Stage 452).
//
// gdiplus-host.mjs loads this module as a built-in extension. Through the host context it shares
// handles, graphics state and the pixel pipeline.
//
// **Storage.** A bitmap's pixels live in guest memory, as GDI+'s do. They sit at the caller's
// scan0, or in pages this module appends with memory.grow and owns (the com-host and
// resource-host pattern). LockBits can therefore return a real guest pointer. Pixels are kept in
// the bitmap's own format, rows top-down at its stride:
//   32bppARGB  (0x0026200A) B, G, R, A unpremultiplied
//   32bppPARGB (0x000E200B) B, G, R, A premultiplied
//   32bppRGB   (0x00022009) B, G, R and a stored, unused byte
//   24bppRGB   (0x00021808) B, G, R
// Any other format is a named error. Scan0 strides must be multiples of 4, and Windows rejects
// the rest with InvalidParameter.
//
// **Conversions** (measured on Windows 11 x86, Stage 452):
// - Premultiplying rounds exactly: div255(c * a).
// - Unpremultiplying uses GDI+'s reciprocal table: floor(p * floor(0xff0000 / a) / 65536),
//   clamped to 255. Alpha 0 is all zero.
// - Reads (GetPixel, LockBits as ARGB):
//   - 32bppRGB and 24bppRGB read back with alpha 0xff.
//   - 32bppRGB's stored fourth byte is kept as given by SetPixel and raw LockBits writes. It is
//     reported only through a raw 32bppRGB lock.
// - Compositing onto a bitmap:
//   - PARGB and 32bppRGB composite on their raw bytes, as an HDC does.
//   - ARGB is premultiplied, composited, then unpremultiplied.
//   - 24bppRGB composites as opaque.
//   - No GDI fast path: an opaque fill writes alpha 0xff.
//
// **DrawImage** maps each destination pixel center x inside the destination rectangle (the fill
// rule) to source coordinate u = sx + (x - dx) * sw / dw:
// - NearestNeighbor takes pixel floor(u + 1/2).
// - Bilinear, the Default and LowQuality modes, mixes floor(u) and floor(u) + 1. Pixels outside
//   the image are transparent.
// - At unit scale on integer positions, every mode copies.
// - Scaled or fractional drawing in Bicubic and the HighQuality modes prefilters the source. Those
//   are a named error, as are rotation and abort callbacks.
//
// **ImageAttributes** recolor each source pixel before sampling: remap table, then color keys
// (RGB inclusive, alpha ignored), then the color matrix in float32. Their wrap mode replaces the
// transparent outside of the image with tiles, mirrors or a clamp color. **Texture brushes** tile
// a snapshot of the image's pixels.

import { halftonePaletteEntries } from "./gdiplus-halftone.mjs";

const PixelFormat32bppARGB = 0x0026200a, PixelFormat32bppPARGB = 0x000e200b, PixelFormat32bppRGB = 0x00022009,
    PixelFormat24bppRGB = 0x00021808;
const formats = new Map([
    [PixelFormat32bppARGB, { bytes: 4, alpha: true }],
    [PixelFormat32bppPARGB, { bytes: 4, alpha: true }],
    [PixelFormat32bppRGB, { bytes: 4, alpha: false }],
    [PixelFormat24bppRGB, { bytes: 3, alpha: false }]
]);
const ImageLockModeRead = 1, ImageLockModeWrite = 2, ImageLockModeUserInputBuf = 4;
const ImageFlagsHasAlpha = 2;
// ImageFormatMemoryBMP {b96b3caa-0728-11d3-9d7b-0000f81ef32e} and FrameDimensionPage
// {7462dc86-6180-4c7e-8e3f-ee7333a7a483}, as GUID bytes.
const guidBytes = text => {
    const hex = text.replace(/-/g, "");
    const bytes = new Uint8Array(16);
    const view = new DataView(bytes.buffer);
    view.setUint32(0, parseInt(hex.slice(0, 8), 16), true);
    view.setUint16(4, parseInt(hex.slice(8, 12), 16), true);
    view.setUint16(6, parseInt(hex.slice(12, 16), 16), true);
    for (let i = 0; i < 8; i++) bytes[8 + i] = parseInt(hex.slice(16 + 2 * i, 18 + 2 * i), 16);
    return bytes;
};
const ImageFormatMemoryBMP = guidBytes("b96b3caa-0728-11d3-9d7b-0000f81ef32e");
// Raw formats of decoded images (decision 0146): ImageFormatBMP and ImageFormatPNG.
const decodedRawFormats = { bmp: guidBytes("b96b3cab-0728-11d3-9d7b-0000f81ef32e"), png: guidBytes("b96b3caf-0728-11d3-9d7b-0000f81ef32e") };
const isIndexed = format => (format & 0x00010000) !== 0;
const FrameDimensionPage = guidBytes("7462dc86-6180-4c7e-8e3f-ee7333a7a483");
const pageSize = 65536;

const div255 = value => { const x = value + 128; return (x + (x >> 8)) >> 8; };
const unpremultiplyChannel = (p, a) => a === 0 ? 0 : Math.min(255, Math.floor(p * Math.floor(0xff0000 / a) / 65536));
const pack = (a, r, g, b) => ((a << 24) | (r << 16) | (g << 8) | b) >>> 0;

// ARGB (straight) <-> PARGB, as GDI+ converts them.
export function premultiplyArgb(argb) {
    const a = argb >>> 24;
    if (a === 255) return argb >>> 0;
    if (a === 0) return 0;
    return pack(a, div255((argb >>> 16 & 0xff) * a), div255((argb >>> 8 & 0xff) * a), div255((argb & 0xff) * a));
}
export function unpremultiplyArgb(pargb) {
    const a = pargb >>> 24;
    // Alpha 255 is unchanged, and so is alpha 0: GDI+ keeps the raw color bytes.
    if (a === 255 || a === 0) return pargb >>> 0;
    return pack(a, unpremultiplyChannel(pargb >>> 16 & 0xff, a), unpremultiplyChannel(pargb >>> 8 & 0xff, a), unpremultiplyChannel(pargb & 0xff, a));
}

// ---------------------------------------------------------------- HighQualityBilinear and HighQualityBicubic
//
// DrawImage with InterpolationMode HighQualityBilinear (6) and HighQualityBicubic (7), as 64-bit
// gdiplus.dll 10.0.26100 draws them, measured with tools/GdiPlusRecorder (35430 recorded draws, every one
// replayed bit for bit by tools/GdiPlusRecorder/verify-highquality.mjs). GdipGetInterpolationMode reads
// Default and LowQuality back as Bilinear (3) and HighQuality as HighQualityBicubic (7); the managed
// HighQualityBilinear and HighQualityBicubic values read back unchanged as 6 and 7. 32-bit gdiplus.dll
// rounds some channels differently (1264 of the 35430 draws differ); 64-bit is the reference.
//
// Measured scope: whole-pixel device destinations (any whole-pixel position), whole source sizes, any
// source offsets, no ImageAttributes; 32bppARGB, 32bppPARGB, 32bppRGB and 24bppRGB sources. drawImage
// throws a named error outside it (PixelOffsetMode Half and HighQuality shift the destination by half a
// pixel).
//
// The measured algorithm:
// - Filtering runs on premultiplied pixels (ARGB sources are premultiplied as premultiplyArgb does).
//   Pixels outside the source image read as transparent black, so edges fade; pixels outside the source
//   rectangle but inside the image are read.
// - It is separable: a horizontal pass over every source row into an intermediate of destination width,
//   then a vertical pass. Each pass rounds half up to an integer and clamps alpha to 0..255 and each
//   color to 0..alpha, so the intermediate is 8-bit premultiplied too.
// - Coordinates are 16.16 fixed point. With scale s = source size / destination size, destination pixel
//   x samples at u = round(offset * 65536) + x * round(s * 65536) (a stepped sum, so the rounding of the
//   step accumulates), where source pixel j's center is j * 65536: centers map to centers with no
//   half-pixel shift (PixelOffsetMode None).
// - The kernel is K (a tent of radius 1 for HighQualityBilinear, the cubic convolution kernel with
//   a = -1 and radius 2 for HighQualityBicubic) stretched by max(1, s) and integrated over each source
//   pixel's one-pixel box: the weight of source pixel j is C(hi) - C(lo), where C is K's integral and lo,
//   hi are the box edges in kernel units of 1/128, floor((j * 65536 - u -/+ 32768) * r / 2^25). r is the
//   destination-per-source ratio in 16.16: 65536 when enlarging (s <= 1); when shrinking,
//   round(2^32 / round(s * 65536)) for HighQualityBilinear and 2 * round(32768 * dst / src) for
//   HighQualityBicubic. These roundings decide which 1/128 step an edge lands in when it falls on one
//   exactly (offset sweeps over 17 downscale ratios pin them; nothing else fits all of them).
// - Weights are 16.16 integers. The tent's integral is exact at 1/128 steps: C(n) = 2 (n + 128)^2 for
//   -128 <= n <= 0 and 65536 - 2 (128 - n)^2 for 0 <= n <= 128. The cubic's is a running sum of kernel
//   samples taken at the right end of each 1/128 step, round(65536 * sum(K(i / 128) / 128, i <= n)),
//   which is not symmetric, and the drawings are not either.
// - An unscaled draw whose source offsets are both within 1/64 of whole pixels is a plain copy at the
//   rounded offsets (exactly 1/64 above a negative whole pixel is filtered, measured for offsets -2..2).
//   Any other unscaled draw is filtered like the rest, so it blurs.
const hqStep = 65536, hqHalf = 32768;
function highQualityCubicKernel(t) {
    const a = -1;
    t = Math.abs(t);
    return t < 1 ? (a + 2) * t ** 3 - (a + 3) * t * t + 1 : t < 2 ? a * t ** 3 - 5 * a * t * t + 8 * a * t - 4 * a : 0;
}
// The cubic's 16.16 running integral at n / 128 kernel units, n = -256..256 (index n + 256).
const highQualityCubicIntegral = (() => {
    const table = new Int32Array(513);
    let sum = 0;
    for (let i = -256; i < 256; i++) {
        sum += highQualityCubicKernel((i + 1) / 128) / 128;
        table[i + 257] = Math.round(sum * 65536);
    }
    return table;
})();
function highQualityIntegral(mode, n) {
    if (mode === 6) {
        if (n <= -128) return 0;
        if (n >= 128) return 65536;
        return n <= 0 ? 2 * (n + 128) * (n + 128) : 65536 - 2 * (128 - n) * (128 - n);
    }
    return highQualityCubicIntegral[Math.max(-256, Math.min(256, n)) + 256];
}

// The taps of one axis: for each destination pixel, the first source index and the 16.16 weights.
function highQualityTaps(mode, offset, srcSize, dstSize) {
    const step = Math.round(srcSize / dstSize * hqStep);
    const shrinking = srcSize > dstSize;
    const ratio = !shrinking ? hqStep : mode === 6 ? Math.round(2 ** 32 / step) : 2 * Math.round(32768 * dstSize / srcSize);
    // The kernel's reach in source pixels, plus the half-pixel box and a margin.
    const reach = Math.ceil((mode === 6 ? 1 : 2) * Math.max(1, srcSize / dstSize)) + 2;
    const taps = [];
    let u = Math.round(offset * hqStep);
    for (let x = 0; x < dstSize; x++, u += step) {
        const first = Math.floor(u / hqStep) - reach, weights = [];
        for (let j = first; j <= first + 2 * reach; j++) {
            const d = j * hqStep - u;
            // Exact in doubles: |d * ratio| stays far below 2^53.
            const lo = Math.floor((d - hqHalf) * ratio / 2 ** 25), hi = Math.floor((d + hqHalf) * ratio / 2 ** 25);
            weights.push(highQualityIntegral(mode, hi) - highQualityIntegral(mode, lo));
        }
        taps.push({ first, weights });
    }
    return taps;
}

// Rounds a 16.16 premultiplied sum to a pixel: half up, alpha clamped to 0..255, colors to 0..alpha.
function highQualityPixel(acc) {
    const a = Math.min(255, Math.max(0, Math.floor((acc[0] + hqHalf) / hqStep)));
    const channel = v => Math.min(a, Math.max(0, Math.floor((v + hqHalf) / hqStep)));
    return pack(a, channel(acc[1]), channel(acc[2]), channel(acc[3]));
}

// Whether an unscaled HighQuality draw is a plain copy, and at which whole-pixel source offsets.
export function highQualityCopyOffsets([sx, sy, sw, sh], dstWidth, dstHeight) {
    if (sw !== dstWidth || sh !== dstHeight) return null;
    const snap = offset => {
        const n = Math.round(offset), d = offset - n;
        return Math.abs(d) < 1 / 64 || d === -1 / 64 || (d === 1 / 64 && n >= 0) ? n : null;
    };
    const x = snap(sx), y = snap(sy);
    return x === null || y === null ? null : [x, y];
}

// Resamples premultiplied 0xAARRGGBB pixels (width x height, row-major) from the source rectangle to
// dstWidth x dstHeight with HighQualityBilinear (6) or HighQualityBicubic (7), as described above.
export function highQualityResample(mode, pixels, width, height, [sx, sy, sw, sh], dstWidth, dstHeight) {
    if (mode !== 6 && mode !== 7) throw Error("highQualityResample: InterpolationMode " + mode + " is not a HighQuality mode");
    const across = highQualityTaps(mode, sx, sw, dstWidth), down = highQualityTaps(mode, sy, sh, dstHeight);
    // Horizontal pass, only over the source rows the vertical taps reach (rows outside the image are
    // transparent and need no pass).
    const rows = new Map();
    const rowOf = i => {
        let row = rows.get(i);
        if (row) return row;
        row = new Uint32Array(dstWidth);
        for (let x = 0; x < dstWidth; x++) {
            const { first, weights } = across[x], acc = [0, 0, 0, 0];
            for (let k = 0; k < weights.length; k++) {
                const j = first + k, w = weights[k];
                if (w === 0 || j < 0 || j >= width) continue;
                const p = pixels[i * width + j];
                acc[0] += w * (p >>> 24); acc[1] += w * (p >>> 16 & 0xff); acc[2] += w * (p >>> 8 & 0xff); acc[3] += w * (p & 0xff);
            }
            row[x] = highQualityPixel(acc);
        }
        rows.set(i, row);
        return row;
    };
    const out = new Uint32Array(dstWidth * dstHeight);
    for (let y = 0; y < dstHeight; y++) {
        const { first, weights } = down[y];
        for (let x = 0; x < dstWidth; x++) {
            const acc = [0, 0, 0, 0];
            for (let k = 0; k < weights.length; k++) {
                const i = first + k, w = weights[k];
                if (w === 0 || i < 0 || i >= height) continue;
                const p = rowOf(i)[x];
                acc[0] += w * (p >>> 24); acc[1] += w * (p >>> 16 & 0xff); acc[2] += w * (p >>> 8 & 0xff); acc[3] += w * (p & 0xff);
            }
            out[y * dstWidth + x] = highQualityPixel(acc);
        }
    }
    return out;
}

export function createGdiplusImages(context) {
    const { entry, withGraphics, objectOf, mint, release, view, writeInt, writeUint, writeFloat, readInts, deviceMatrix,
        pixelShift, targetBounds, clipTest, gdi, Raster, status: { Ok, InvalidParameter, OutOfMemory, WrongState } } = context;
    const Win32Error = 7, PropertyNotFound = 19;
    const imageKinds = ["image"];

    // ---------------------------------------------------------------- guest pages

    // Host-owned pixel buffers, appended with memory.grow, with freed blocks reused first-fit.
    const arenas = new WeakMap(); // memory -> { free: [[address, size]] }
    function allocate(memory, bytes) {
        const arena = arenas.get(memory) ?? { free: [] };
        arenas.set(memory, arena);
        const size = Math.max(8, Math.ceil(bytes / 8) * 8);
        const index = arena.free.findIndex(([, length]) => length >= size);
        if (index >= 0) {
            const [address, length] = arena.free[index];
            if (length === size) arena.free.splice(index, 1);
            else arena.free[index] = [address + size, length - size];
            new Uint8Array(memory.buffer, address, size).fill(0);
            return address;
        }
        const pages = Math.ceil(size / pageSize);
        const address = memory.grow(pages) * pageSize;
        if (pages * pageSize > size) arena.free.push([address + size, pages * pageSize - size]);
        return address;
    }
    function free(memory, address, bytes) {
        arenas.get(memory)?.free.push([address, Math.max(8, Math.ceil(bytes / 8) * 8)]);
    }
    const memoryOf = (state, entryName) => {
        if (!(state.memory instanceof WebAssembly.Memory))
            throw Error("StandardWasm gdiplus!" + entryName + " stores bitmap pixels in guest memory, but the host set no state.memory");
        return state.memory;
    };

    // ---------------------------------------------------------------- pixel access

    // Reads and writes stored pixels as 32-bit values in the bitmap's own format; for 24bppRGB the
    // top byte reads as 0 and is dropped on write.
    function storeOf(bitmap) {
        const { memory, scan0, stride, format } = bitmap;
        const bytes = formats.get(format).bytes;
        // Win32Web (performance): an aligned 32-bit bitmap reads through one Uint32Array (made again only when the
        // memory grows); the others through bytes.
        const aligned = bytes === 4 && scan0 % 4 === 0 && stride % 4 === 0;
        let words = null, wordsBuffer = null;
        return {
            get(x, y) {
                if (aligned) {
                    if (wordsBuffer !== memory.buffer) { wordsBuffer = memory.buffer; words = new Uint32Array(wordsBuffer); }
                    return words[(scan0 + y * stride) / 4 + x];
                }
                const view = new DataView(memory.buffer);
                const at = scan0 + y * stride + x * bytes;
                return bytes === 4 ? view.getUint32(at, true) : (view.getUint8(at) | view.getUint8(at + 1) << 8 | view.getUint8(at + 2) << 16) >>> 0;
            },
            set(x, y, value) {
                if (aligned) {
                    if (wordsBuffer !== memory.buffer) { wordsBuffer = memory.buffer; words = new Uint32Array(wordsBuffer); }
                    words[(scan0 + y * stride) / 4 + x] = value >>> 0;
                    return;
                }
                const view = new DataView(memory.buffer);
                const at = scan0 + y * stride + x * bytes;
                if (bytes === 4) view.setUint32(at, value >>> 0, true);
                else { view.setUint8(at, value & 0xff); view.setUint8(at + 1, value >>> 8 & 0xff); view.setUint8(at + 2, value >>> 16 & 0xff); }
            }
        };
    }

    // Stored value <-> straight ARGB (GetPixel/SetPixel semantics).
    function storedToArgb(format, value) {
        switch (format) {
            case PixelFormat32bppARGB: return value >>> 0;
            case PixelFormat32bppPARGB: return unpremultiplyArgb(value);
            default: return (0xff000000 | value) >>> 0;
        }
    }
    function argbToStored(format, argb) {
        switch (format) {
            case PixelFormat32bppPARGB: return premultiplyArgb(argb);
            case PixelFormat24bppRGB: return argb & 0xffffff;
            default: return argb >>> 0;    // ARGB, and 32bppRGB keeps the given fourth byte
        }
    }
    // Stored value <-> the premultiplied 0xAARRGGBB the compositor blends.
    function storedToComposite(format, value) {
        switch (format) {
            case PixelFormat32bppARGB: return premultiplyArgb(value);
            case PixelFormat24bppRGB: return (0xff000000 | value) >>> 0;
            default: return value >>> 0;   // PARGB and 32bppRGB blend their raw bytes
        }
    }
    // A stored pixel as a premultiplied drawing source.
    const sourceColor = (format, value) => format === PixelFormat32bppRGB ? (0xff000000 | value) >>> 0 : storedToComposite(format, value);
    function compositeToStored(format, value) {
        switch (format) {
            case PixelFormat32bppARGB: return unpremultiplyArgb(value);
            case PixelFormat24bppRGB: return value & 0xffffff;
            default: return value >>> 0;
        }
    }
    // A stored value converted between formats, as LockBits reads and writes convert (Stage 452):
    //   ARGB  -> PARGB premultiply, -> 32bppRGB raw bytes, -> 24bppRGB color bytes
    //   PARGB -> ARGB unpremultiply, -> 32bppRGB raw bytes, -> 24bppRGB raw color bytes
    //   32bppRGB and 24bppRGB -> the alpha formats as opaque (0xff alpha); 32bppRGB -> 24bppRGB color bytes
    //   24bppRGB -> 32bppRGB with a 0xff fourth byte
    function convertStored(from, to, value) {
        value >>>= 0;
        if (from === to) return value;
        if (to === PixelFormat24bppRGB) return value & 0xffffff;
        const opaque = (0xff000000 | value) >>> 0;
        if (from === PixelFormat24bppRGB) return opaque;
        if (to === PixelFormat32bppRGB) return value;
        if (from === PixelFormat32bppRGB) return opaque;
        return to === PixelFormat32bppPARGB ? premultiplyArgb(value) : unpremultiplyArgb(value);
    }

    // A compositing surface (decision 0116's read/write) over a bitmap, for its Graphics.
    function surfaceOf(bitmap) {
        const store = storeOf(bitmap);
        // Win32Web (performance): an aligned 32-bit bitmap is read and written a row at a time through one Uint32Array
        // over the guest memory; PARGB and 32bppRGB store the compositor's words as they are (storedToComposite and
        // compositeToStored are the identity for them), ARGB converts each pixel.
        const { memory, scan0, stride, format } = bitmap;
        const rows = formats.get(format).bytes === 4 && scan0 % 4 === 0 && stride % 4 === 0;
        const identity = format === PixelFormat32bppPARGB || format === PixelFormat32bppRGB;
        return {
            width: bitmap.width, height: bitmap.height,
            read(x, y, width, height) {
                if (rows) {
                    const out = new Uint32Array(width * height), words = new Uint32Array(memory.buffer);
                    for (let row = 0; row < height; row++) {
                        const at = (scan0 + (y + row) * stride) / 4 + x;
                        if (identity) out.set(words.subarray(at, at + width), row * width);
                        else for (let column = 0; column < width; column++) out[row * width + column] = storedToComposite(format, words[at + column]);
                    }
                    return out;
                }
                const out = new Uint32Array(width * height);
                for (let row = 0; row < height; row++)
                    for (let column = 0; column < width; column++)
                        out[row * width + column] = storedToComposite(bitmap.format, store.get(x + column, y + row));
                return out;
            },
            write(x, y, width, height, pixels) {
                if (rows) {
                    const words = new Uint32Array(memory.buffer);
                    for (let row = 0; row < height; row++) {
                        const at = (scan0 + (y + row) * stride) / 4 + x;
                        if (identity) words.set(pixels.subarray(row * width, row * width + width), at);
                        else for (let column = 0; column < width; column++) words[at + column] = compositeToStored(format, pixels[row * width + column]);
                    }
                    return;
                }
                for (let row = 0; row < height; row++)
                    for (let column = 0; column < width; column++)
                        store.set(x + column, y + row, compositeToStored(bitmap.format, pixels[row * width + column]));
            }
        };
    }

    // ---------------------------------------------------------------- bitmaps

    function newBitmap(state, entryName, width, height, format, stride = 0, scan0 = 0) {
        const info = formats.get(format);
        if (!info) throw Error("StandardWasm gdiplus!" + entryName + ": pixel format 0x" + (format >>> 0).toString(16) + " is not implemented");
        const memory = memoryOf(state, entryName);
        const owned = scan0 === 0;
        const rowBytes = owned ? Math.ceil(width * info.bytes / 4) * 4 : stride;
        const address = owned ? allocate(memory, rowBytes * height) : scan0;
        const bitmap = { kind: "image", width, height, format, stride: rowBytes, scan0: address, memory, owned, locked: null };
        if (owned && !info.alpha) {
            // GDI+ initializes opaque formats to opaque black (0xff000000 in 32bppRGB).
            const store = storeOf(bitmap);
            if (format === PixelFormat32bppRGB) for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) store.set(x, y, 0xff000000);
        }
        return bitmap;
    }

    // Win32Web: the point overloads of DrawImage draw at the image's physical size (measured with tools/GdiPlusHicon's dpi
    // modes: a 72-dpi image of 10 pixels draws 13 wide, and 95.8 dpi resamples): pixels x 96 / the image's resolution,
    // at this host's 96-dpi Graphics. The scaled draw is drawImage's, exact or declared as it is.
    const physical = (image, width, height) => {
        const [dpiX, dpiY] = image.resolution ?? [96, 96];
        return [width * 96 / dpiX, height * 96 / dpiY];
    };

    function composeTexture(handle, other, order) {
        const brush = objectOf(handle, "texture");
        if (!brush || (order !== 0 && order !== 1)) return InvalidParameter;
        const next = order === 1 ? Raster.multiply(brush.transform, other) : Raster.multiply(other, brush.transform);
        if (!Raster.invert(next)) return InvalidParameter;
        brush.transform = next.map(Math.fround);
        return Ok;
    }
    function createTexturePart(state, entryName, handle, wrap, [x, y, width, height], out) {
        const image = imageOf(handle);
        if (!image || (out >>> 0) === 0) return InvalidParameter;
        if (wrap < 0 || wrap > 4) return OutOfMemory;
        if (image.locked) return WrongState;
        if (![x, y, width, height].every(Number.isInteger) || x < 0 || y < 0 || width <= 0 || height <= 0 || x + width > image.width || y + height > image.height)
            throw Error("StandardWasm gdiplus!" + entryName + ": a texture rectangle (" + [x, y, width, height].join(", ") + ") that is not whole pixels inside the " +
                image.width + "x" + image.height + " image is not implemented");
        const store = storeOf(image);
        const pixels = new Uint32Array(width * height);
        for (let row = 0; row < height; row++)
            for (let column = 0; column < width; column++) pixels[row * width + column] = sourceColor(image.format, store.get(x + column, y + row));
        writeUint(state, entryName, out, mint({ kind: "texture", width, height, pixels, wrap, transform: [1, 0, 0, 1, 0, 0] }));
        return Ok;
    }

    function disposeBitmap(bitmap) {
        if (bitmap.owned) free(bitmap.memory, bitmap.scan0, bitmap.stride * bitmap.height);
        if (bitmap.lockBuffer) free(bitmap.memory, bitmap.lockBuffer.address, bitmap.lockBuffer.bytes);
    }

    const imageOf = handle => objectOf(handle, ...imageKinds);
    function withImage(name, body) {
        return entry(name, (state, handle, ...args) => {
            const image = imageOf(handle);
            return image ? body(state, image, ...args) : InvalidParameter;
        });
    }

    // ---------------------------------------------------------------- decoded images

    // A decoded image (image-codecs.mjs, decision 0146) as a GDI+ bitmap. 24bppRGB, 32bppRGB and
    // 32bppARGB keep their pixels in that format. An indexed image keeps a 32bppARGB working copy
    // for every read, write and drawing, as Windows lets SetPixel store any color in one and read
    // it back. The file's index bytes stay alongside for LockBits in the indexed format, until
    // the image is modified.
    function createDecodedBitmap(state, entryName, d) {
        const indexed = isIndexed(d.format);
        const bitmap = newBitmap(state, entryName, d.width, d.height, indexed ? PixelFormat32bppARGB : d.format);
        const bits = (d.format >>> 8) & 0xff;
        if (indexed) {
            const store = storeOf(bitmap);
            for (let y = 0; y < d.height; y++)
                for (let x = 0; x < d.width; x++) {
                    const index = (d.pixels[y * d.stride + ((x * bits) >> 3)] >> (8 - bits - ((x * bits) & 7))) & ((1 << bits) - 1);
                    // An index past the palette reads as opaque black (measured).
                    store.set(x, y, index < d.palette.length ? d.palette[index] : 0xff000000);
                }
        } else {
            const rowBytes = Math.ceil(d.width * bits / 8);
            const target = new Uint8Array(bitmap.memory.buffer);
            for (let y = 0; y < d.height; y++) target.set(d.pixels.subarray(y * d.stride, y * d.stride + rowBytes), bitmap.scan0 + y * bitmap.stride);
        }
        bitmap.decoded = { format: d.format, flags: d.flags, rawFormat: decodedRawFormats[d.rawFormat], dpi: d.dpi,
            palette: indexed ? Uint32Array.from(d.palette) : undefined, native: indexed ? { stride: d.stride, pixels: d.pixels.slice() } : null,
            modified: false };
        return mint(bitmap);
    }
    context.createDecodedBitmap = createDecodedBitmap;

    // LockBits in a decoded indexed image's own format: a read-only copy of the file's index rows.
    function lockNative(state, image, x, y, width, height, flags, dataAddress) {
        const entryName = "GdipBitmapLockBits";
        const { format, native, modified } = image.decoded;
        if (modified) throw Error("StandardWasm gdiplus!" + entryName + ": locking a modified decoded image in its indexed format is not implemented");
        if (flags & (ImageLockModeWrite | ImageLockModeUserInputBuf))
            throw Error("StandardWasm gdiplus!" + entryName + ": writing or user-buffer locks in an indexed format are not implemented");
        const bits = (format >>> 8) & 0xff;
        if ((x * bits) % 8 !== 0) throw Error("StandardWasm gdiplus!" + entryName + ": an indexed lock that starts inside a byte is not implemented");
        const stride = Math.ceil(width * bits / 32) * 4, bytes = stride * height;
        if (!image.lockBuffer || image.lockBuffer.bytes < bytes) {
            if (image.lockBuffer) free(image.memory, image.lockBuffer.address, image.lockBuffer.bytes);
            image.lockBuffer = { address: allocate(image.memory, bytes), bytes };
        }
        const scan0 = image.lockBuffer.address, target = new Uint8Array(image.memory.buffer);
        const rowBytes = Math.ceil(width * bits / 8);
        for (let row = 0; row < height; row++) {
            const from = (y + row) * native.stride + (x * bits >> 3);
            target.set(native.pixels.subarray(from, from + rowBytes), scan0 + row * stride);
        }
        const data = view(state, entryName, dataAddress, 24);
        data.setUint32(0, width, true);
        data.setUint32(4, height, true);
        data.setInt32(8, stride, true);
        data.setInt32(12, format, true);
        data.setUint32(16, scan0, true);
        data.setUint32(20, 0, true);
        image.locked = { native: true };
        return Ok;
    }

    // ---------------------------------------------------------------- DrawImage

    function drawImage(state, graphics, image, entryName, [dx, dy, dw, dh], [sx, sy, sw, sh], attributes = null) {
        if (image.locked) return WrongState;
        // Recorded (Windows 11 gdiplus.dll, GdipDrawImageRectRect): a zero destination or source width or height
        // draws nothing and answers Ok; a negative one mirrors the image (a named error below, as for the destination).
        if ([dw, dh, sw, sh].some(v => !Number.isFinite(v))) return InvalidParameter;
        if (dw === 0 || dh === 0 || sw === 0 || sh === 0) return Ok;
        const m = deviceMatrix(graphics);
        if (!Raster.isAxisAligned(m))
            throw Error("StandardWasm gdiplus!" + entryName + ": drawing images under rotation or shear is not implemented");
        // Destination rectangle in device space.
        const [x0, y0] = Raster.apply(m, dx, dy), [x1, y1] = Raster.apply(m, dx + dw, dy + dh);
        const shift = pixelShift(graphics);
        let left = Math.min(x0, x1) + shift, right = Math.max(x0, x1) + shift, top = Math.min(y0, y1) + shift, bottom = Math.max(y0, y1) + shift;
        // A negative destination or source size mirrors the image. Recorded on Windows 11 (GdipDrawImageRectRect, Bilinear
        // and NearestNeighbor): the draw is the one with both rectangles normalized (positive sizes), flipped within the
        // destination's pixels: pixel x (of the covered columns first..last) shows what pixel first + last - x would
        // (source x 3 width -3 into 3 pixels draws source columns 2, 1, 0; a source wholly outside the image draws
        // nothing). Both flips cancel. Win32Web: the normalized draw takes this host's paths below.
        const mirrorX = (x1 < x0) !== (sw < 0), mirrorY = (y1 < y0) !== (sh < 0);
        if (sw < 0) { sx += sw; sw = -sw; }
        if (sh < 0) { sy += sh; sh = -sh; }
        const fixedEdge = v => Math.ceil(Math.floor(v * 16 + 0.5) / 16);   // fillMask's covered-pixel edges
        const flipX = fixedEdge(left) + fixedEdge(right) - 1, flipY = fixedEdge(top) + fixedEdge(bottom) - 1;
        const mirrored = shade => {
            if (!mirrorX && !mirrorY) return shade;
            const flipped = (x, y) => shade(mirrorX ? flipX - x : x, mirrorY ? flipY - y : y);
            if (shade.packed) flipped.packed = true;
            return flipped;
        };
        const scaleX = sw / (right - left), scaleY = sh / (bottom - top);
        let identity = scaleX === 1 && scaleY === 1 && Number.isInteger(left) && Number.isInteger(top) && Number.isInteger(sx) && Number.isInteger(sy);
        // Win32Web (measured on Windows 11 x64 gdiplus.dll by tools/GdiPlusHalfOffset): with PixelOffsetMode Half, an
        // unscaled draw whose device rectangle before the half-pixel shift is whole-pixel draws the source pixels
        // unfiltered at that rectangle (source-over), for every interpolation mode and destination format.
        if (!identity && shift !== 0 && scaleX === 1 && scaleY === 1 && Number.isInteger(left - shift) && Number.isInteger(top - shift) &&
            Number.isInteger(sx) && Number.isInteger(sy)) {
            left -= shift; right -= shift; top -= shift; bottom -= shift;
            identity = true;
        }
        const mode = graphics.interpolation;
        const nearest = mode === 5;
        const bilinear = mode === 3;   // Default, LowQuality and Bilinear read back as 3
        const highQuality = mode === 6 || mode === 7;
        if (highQuality && !identity && Number.isInteger(left) && Number.isInteger(top)) {
            // An unscaled HighQuality draw within 1/64 pixel of whole source offsets is a plain copy (measured).
            const copy = highQualityCopyOffsets([sx, sy, sw, sh], right - left, bottom - top);
            if (copy) { [sx, sy] = copy; identity = true; }
        }
        // Win32Web (measured with tools/GdiPlusHicon's hqhalf modes, every pixel of 8 scaled draws): with PixelOffsetMode
        // Half or HighQuality, a scaled HighQuality draw whose device rectangle before the half-pixel shift is whole pixels
        // maps pixel areas to pixel areas: the same filter at that rectangle, each source offset moved by half a
        // destination pixel less half a source pixel, in 16.16: round(offset * 65536) + ceil((step - 65536) / 2), where
        // step = round(source / destination * 65536).
        if (highQuality && !identity && shift !== 0 && [left - shift, top - shift, right - shift, bottom - shift].every(Number.isInteger)) {
            left -= shift; right -= shift; top -= shift; bottom -= shift;
            const halfStep = (source, destination, offset) =>
                (Math.round(offset * 65536) + Math.ceil((Math.round(source / destination * 65536) - 65536) / 2)) / 65536;
            sx = halfStep(sw, right - left, sx);
            sy = halfStep(sh, bottom - top, sy);
        }
        const describe = () => " (source " + [sx, sy, sw, sh].join(",") + " to device " + [left, top, right - left, bottom - top].join(",") + ")";
        if (highQuality && !identity) {
            // The measured HighQuality filters (see highQualityResample) cover whole-pixel device
            // destinations, whole source sizes and no ImageAttributes; anything else is unmeasured.
            if (!Number.isInteger(left) || !Number.isInteger(top) || !Number.isInteger(right) || !Number.isInteger(bottom))
                throw Error("StandardWasm gdiplus!" + entryName + ": InterpolationMode " + mode +
                    " (HighQuality) drawing to a fractional device rectangle (PixelOffsetMode Half or a fractional transform) is not implemented" + describe());
            if (!Number.isInteger(sw) || !Number.isInteger(sh))
                throw Error("StandardWasm gdiplus!" + entryName + ": InterpolationMode " + mode + " (HighQuality) drawing from a fractional source size is not implemented" + describe());
            if (attributes)
                throw Error("StandardWasm gdiplus!" + entryName + ": InterpolationMode " + mode + " (HighQuality) drawing with ImageAttributes is not implemented" + describe());
        } else if (!identity && !nearest && !bilinear)
            throw Error("StandardWasm gdiplus!" + entryName + ": scaled or fractional drawing with InterpolationMode " + mode +
                " (Bicubic) is not implemented" + describe());
        const bounds = targetBounds(graphics, entryName);
        const mask = Raster.fillMask([[[left, top], [right, top], [right, bottom], [left, bottom]]], { clipBounds: bounds });
        const store = storeOf(image);
        if (highQuality && !identity) {
            const width = right - left, height = bottom - top;
            const pixels = new Uint32Array(image.width * image.height);
            for (let j = 0; j < image.height; j++)
                for (let i = 0; i < image.width; i++) pixels[j * image.width + i] = sourceColor(image.format, store.get(i, j));
            const drawn = highQualityResample(mode, pixels, image.width, image.height, [sx, sy, sw, sh], width, height);
            // Win32Web: under gamma-corrected compositing the filtered pixel goes to the table straight (unpremultiplied as
            // GDI+ converts PARGB to ARGB; measured: every pixel of HighQualityBilinear draws, all but 1 of 20480 of
            // HighQualityBicubic's, which is declared).
            const gamma = !!graphics.target?.gammaCompositing;
            if (gamma && mode === 7) context.approximate("gamma-corrected HighQualityBicubic images");
            Raster.compositeMask(graphics.target, mask, mirrored((x, y) => {
                const p = drawn[(y - top) * width + (x - left)];
                if (gamma) { const q = unpremultiplyArgb(p); return [q >>> 24, q >>> 16 & 0xff, q >>> 8 & 0xff, q & 0xff, true]; }
                return [p >>> 24, p >>> 16 & 0xff, p >>> 8 & 0xff, p & 0xff, false];
            }), clipTest(graphics), false);
            return Ok;
        }
        // As a source, 32bppRGB is opaque whatever its fourth byte holds.
        const recolor = attributes ? recolorOf(attributes) : null;
        const wrap = attributes?.wrap ?? null;
        if (wrap && (wrap.mode < 0 || wrap.mode > 4))
            throw Error("StandardWasm gdiplus!" + entryName + ": ImageAttributes wrap mode " + wrap.mode + " is not implemented");
        const sample = (i, j) => {
            if (i < 0 || j < 0 || i >= image.width || j >= image.height) {
                // Without ImageAttributes (or with their default clamp to transparent) samples
                // outside the image are transparent; a wrap mode tiles or mirrors them instead.
                if (!wrap || wrap.mode === 4) return wrap ? wrap.color : 0;
                [i, j] = [wrapIndex(i, image.width, wrap.mode === 1 || wrap.mode === 3), wrapIndex(j, image.height, wrap.mode === 2 || wrap.mode === 3)];
            }
            const stored = store.get(i, j);
            return recolor ? recolor(image.format === PixelFormat32bppRGB || image.format === PixelFormat24bppRGB ?
                (0xff000000 | stored) >>> 0 : storedToArgb(image.format, stored)) : sourceColor(image.format, stored);
        };
        const unpack = p => [p >>> 24, p >>> 16 & 0xff, p >>> 8 & 0xff, p & 0xff];
        // GDI+ steps source coordinates in 16.16 fixed point from device x = 0:
        // u(x) = sx * 65536 + x * du - round(left * 65536 * scale), with du = round(65536 * scale)
        // (Stage 452). The truncated step makes a destination starting at x = 9 with scale 1/3
        // begin 3/65536 left of the source edge. The bilinear weight is bits 8..15.
        const straightForGamma = !!graphics.target?.gammaCompositing && !recolor;
        const du = Math.round(65536 * scaleX), dv = Math.round(65536 * scaleY);
        const u0 = Math.round(sx * 65536) - Math.round(left * 65536 * scaleX), v0 = Math.round(sy * 65536) - Math.round(top * 65536 * scaleY);
        // Win32Web (performance): without gamma-corrected compositing the shader answers one packed premultiplied pixel
        // (compositeMask's packed path, the same arithmetic), and each source pixel near the source rectangle is
        // sampled (read, converted, recolored) once per draw.
        if (!straightForGamma) {
            const cacheLeft = Math.max(0, Math.floor(sx) - 2), cacheTop = Math.max(0, Math.floor(sy) - 2);
            const cacheRight = Math.min(image.width, Math.ceil(sx + sw) + 2), cacheBottom = Math.min(image.height, Math.ceil(sy + sh) + 2);
            const cacheWidth = Math.max(0, cacheRight - cacheLeft), cacheHeight = Math.max(0, cacheBottom - cacheTop);
            const cache = new Uint32Array(cacheWidth * cacheHeight), filled = new Uint8Array(cacheWidth * cacheHeight);
            const cached = (i, j) => {
                if (i < cacheLeft || j < cacheTop || i >= cacheRight || j >= cacheBottom) return sample(i, j) >>> 0;
                const k = (j - cacheTop) * cacheWidth + (i - cacheLeft);
                if (!filled[k]) { cache[k] = sample(i, j) >>> 0; filled[k] = 1; }
                return cache[k];
            };
            const packed = (x, y) => {
                const u = u0 + x * du, v = v0 + y * dv;
                if (identity || nearest) {
                    const i = (u + 32768) >> 16, j = (v + 32768) >> 16;
                    if (nearest && (j < sy || j >= sy + sh)) return 0;
                    return cached(i, j);
                }
                const i = u >> 16, j = v >> 16, fx = (u >> 8) & 255, fy = (v >> 8) & 255;
                const p00 = cached(i, j), p10 = cached(i + 1, j), p01 = cached(i, j + 1), p11 = cached(i + 1, j + 1);
                let out = 0;
                for (let shift = 24; shift >= 0; shift -= 8) {
                    // Rows first, each rounded to 8 bits, then the column (measured, Stage 452).
                    const upper = ((p00 >>> shift & 255) * (256 - fx) + (p10 >>> shift & 255) * fx + 128) >> 8;
                    const lower = ((p01 >>> shift & 255) * (256 - fx) + (p11 >>> shift & 255) * fx + 128) >> 8;
                    out = out * 256 + ((upper * (256 - fy) + lower * fy + 128) >> 8);
                }
                return out >>> 0;
            };
            packed.packed = true;
            Raster.compositeMask(graphics.target, mask, mirrored(packed), clipTest(graphics), false);
            return Ok;
        }
        const shade = (x, y) => {
            const u = u0 + x * du, v = v0 + y * dv;
            if (identity || nearest) {
                const i = (u + 32768) >> 16, j = (v + 32768) >> 16;
                // NearestNeighbor reads columns past the source rectangle but not rows (measured).
                if (nearest && (j < sy || j >= sy + sh)) return [0, 0, 0, 0, false];
                // Win32Web: gamma-corrected compositing takes each image pixel's straight color and alpha through
                // gdiplus-gamma.mjs's table (measured: every pixel of unscaled ARGB and PARGB draws), so the pixel goes to
                // the compositor straight. Filtered (scaled) and recolored pixels stay premultiplied, a named error there.
                if (straightForGamma && i >= 0 && j >= 0 && i < image.width && j < image.height && !wrap) {
                    const stored = store.get(i, j);
                    const argb = image.format === PixelFormat32bppRGB || image.format === PixelFormat24bppRGB ? (0xff000000 | stored) >>> 0 : storedToArgb(image.format, stored);
                    return [...unpack(argb), true];
                }
                return [...unpack(sample(i, j)), false];
            }
            const i = u >> 16, j = v >> 16, fx = (u >> 8) & 255, fy = (v >> 8) & 255;
            const p00 = unpack(sample(i, j)), p10 = unpack(sample(i + 1, j)), p01 = unpack(sample(i, j + 1)), p11 = unpack(sample(i + 1, j + 1));
            const filtered = [0, 1, 2, 3].map(k => {
                // Rows first, each rounded to 8 bits, then the column (measured, Stage 452).
                const upper = (p00[k] * (256 - fx) + p10[k] * fx + 128) >> 8, lower = (p01[k] * (256 - fx) + p11[k] * fx + 128) >> 8;
                return (upper * (256 - fy) + lower * fy + 128) >> 8;
            });
            // Win32Web: gamma-corrected compositing takes the filtered pixel straight (measured: every pixel of Bilinear draws).
            if (straightForGamma) {
                const q = unpremultiplyArgb(((filtered[0] << 24) | (filtered[1] << 16) | (filtered[2] << 8) | filtered[3]) >>> 0);
                return [q >>> 24, q >>> 16 & 0xff, q >>> 8 & 0xff, q & 0xff, true];
            }
            return filtered.concat(false);
        };
        Raster.compositeMask(graphics.target, mask, mirrored(shade), clipTest(graphics), false);
        return Ok;
    }

    // ---------------------------------------------------------------- ImageAttributes and textures

    // A tile index for wrap modes: Tile repeats, a flip mirrors every other copy.
    function wrapIndex(i, size, flip) {
        const period = flip ? 2 * size : size;
        const k = ((i % period) + period) % period;
        return k < size ? k : period - 1 - k;
    }

    // The recoloring GDI+ applies to each source pixel (straight ARGB in, premultiplied out), in
    // its measured order: the remap table, then color keys, then the color matrix (Stage 452).
    // Settings for ColorAdjustTypeBitmap replace the Default ones when any are set.
    function recolorOf(attributes) {
        const settings = attributes.types.get(1) ?? attributes.types.get(0);
        if (!settings) return null;
        const { remap, keys, matrix, skipGrays } = settings;
        return argb => {
            argb >>>= 0;
            if (remap && remap.has(argb)) argb = remap.get(argb);
            if (keys) {
                const [low, high] = keys;
                const inRange = shift => (argb >>> shift & 0xff) >= (low >>> shift & 0xff) && (argb >>> shift & 0xff) <= (high >>> shift & 0xff);
                // The color key tests red, green and blue inclusively and ignores alpha.
                if (inRange(16) && inRange(8) && inRange(0)) argb = 0;
            }
            if (matrix && !(skipGrays && (argb >>> 16 & 0xff) === (argb >>> 8 & 0xff) && (argb >>> 8 & 0xff) === (argb & 0xff))) {
                // float32 sums over 0..255 channels, starting from the translation row times 255,
                // rounded half up and clamped (fits every Stage 452 probe exactly).
                const channels = [argb >>> 16 & 0xff, argb >>> 8 & 0xff, argb & 0xff, argb >>> 24];
                const out = [0, 1, 2, 3].map(j => {
                    let sum = Math.fround(matrix[20 + j] * 255);
                    for (let i = 0; i < 4; i++) sum = Math.fround(sum + Math.fround(channels[i] * matrix[i * 5 + j]));
                    return Math.min(255, Math.max(0, Math.floor(sum + 0.5)));
                });
                argb = pack(out[3], out[0], out[1], out[2]);
            }
            return premultiplyArgb(argb);
        };
    }

    function attributeSettings(attributes, type) {
        if (!attributes.types.has(type)) attributes.types.set(type, {});
        return attributes.types.get(type);
    }

    // Texture brushes shade from a snapshot of the image's premultiplied pixels (GDI+ copies the
    // image into the brush). Identity or integer-translation transforms index pixels directly.
    // Axis-aligned scaling samples bilinearly in DrawImage's 16.16 arithmetic, bit-exact. Rotation
    // and shear are reported as an approximation.
    context.addBrushKind("texture", (graphics, brush) => {
        const inverse = Raster.invert(Raster.multiply(brush.transform, deviceMatrix(graphics)));
        if (!inverse) return () => [0, 0, 0, 0, false];
        const { width, height, pixels, wrap } = brush;
        const unpack = p => [p >>> 24, p >>> 16 & 0xff, p >>> 8 & 0xff, p & 0xff];
        const at = (i, j) => {
            if (wrap === 4) return i < 0 || j < 0 || i >= width || j >= height ? null : pixels[j * width + i];
            return pixels[wrapIndex(j, height, wrap === 2 || wrap === 3) * width + wrapIndex(i, width, wrap === 1 || wrap === 3)];
        };
        const direct = inverse[0] === 1 && inverse[1] === 0 && inverse[2] === 0 && inverse[3] === 1 &&
            Number.isInteger(inverse[4]) && Number.isInteger(inverse[5]);
        const clear = [0, 0, 0, 0, false];
        const axisAligned = inverse[1] === 0 && inverse[2] === 0;
        if (!direct && !axisAligned) context.approximate("texture brush interpolation under a transform");
        // Axis-aligned scaling steps in 16.16 like DrawImage: u(x) = round(65536 * c) + x * du with
        // du = round(65536 * a) for u = a * x + c (measured, Stage 452).
        const du = Math.round(65536 * inverse[0]), dv = Math.round(65536 * inverse[3]);
        const u0 = Math.round(65536 * inverse[4]), v0 = Math.round(65536 * inverse[5]);
        // Texture brushes interpolate bilinearly whatever the graphics' interpolation mode (measured).
        // Win32Web (performance): a packed shader (premultiplied 0xAARRGGBB; compositeMask's packed path), the same
        // arithmetic per channel.
        const shade = (x, y) => {
            const [u, v] = Raster.apply(inverse, x, y);
            if (direct) {
                const p = at(u, v);
                return p === null ? 0 : p >>> 0;
            }
            const fu = axisAligned ? u0 + x * du : Math.round(u * 65536), fv = axisAligned ? v0 + y * dv : Math.round(v * 65536);
            const i = Math.floor(fu / 65536), j = Math.floor(fv / 65536), fx = (fu >> 8) & 255, fy = (fv >> 8) & 255;
            const p00 = at(i, j) ?? 0, p10 = at(i + 1, j) ?? 0, p01 = at(i, j + 1) ?? 0, p11 = at(i + 1, j + 1) ?? 0;
            let out = 0;
            for (let shift = 24; shift >= 0; shift -= 8) {
                const upper = ((p00 >>> shift & 255) * (256 - fx) + (p10 >>> shift & 255) * fx + 128) >> 8;
                const lower = ((p01 >>> shift & 255) * (256 - fx) + (p11 >>> shift & 255) * fx + 128) >> 8;
                out = out * 256 + ((upper * (256 - fy) + lower * fy + 128) >> 8);
            }
            return out >>> 0;
        };
        shade.packed = true;
        return shade;
    });

    // ---------------------------------------------------------------- entries

    return {
        GdipCreateBitmapFromScan0: entry("GdipCreateBitmapFromScan0", (state, width, height, stride, format, scan0, out) => {
            if ((out >>> 0) === 0 || width <= 0 || height <= 0) return InvalidParameter;
            if (!formats.has(format >>> 0)) {
                if ((format >>> 0) === 0) return InvalidParameter;
                throw Error("StandardWasm gdiplus!GdipCreateBitmapFromScan0: pixel format 0x" + (format >>> 0).toString(16) + " is not implemented");
            }
            if ((scan0 >>> 0) !== 0 && (stride === 0 || stride % 4 !== 0))
                return InvalidParameter;
            if ((scan0 >>> 0) !== 0 && stride < 0)
                throw Error("StandardWasm gdiplus!GdipCreateBitmapFromScan0: bottom-up (negative stride) bitmaps are not implemented");
            writeUint(state, "GdipCreateBitmapFromScan0", out, mint(newBitmap(state, "GdipCreateBitmapFromScan0", width, height, format >>> 0, stride, scan0 >>> 0)));
            return Ok;
        }),
        // Win32Web: a bitmap for a Graphics (Bitmap(int, int, Graphics)): always 32bppPARGB, zero (transparent) pixels and
        // the Graphics' resolution (measured over a DC and over 24bppRGB, ARGB and RGB565 images). This host's Graphics
        // are all 96 dpi, as memory bitmaps report.
        GdipCreateBitmapFromGraphics: entry("GdipCreateBitmapFromGraphics", (state, width, height, graphicsHandle, out) => {
            if ((out >>> 0) === 0 || width <= 0 || height <= 0 || !objectOf(graphicsHandle, "graphics")) return InvalidParameter;
            writeUint(state, "GdipCreateBitmapFromGraphics", out, mint(newBitmap(state, "GdipCreateBitmapFromGraphics", width, height, PixelFormat32bppPARGB)));
            return Ok;
        }),
        GdipDisposeImage: entry("GdipDisposeImage", (state, handle) => {
            const image = imageOf(handle);
            if (!image) return InvalidParameter;
            disposeBitmap(image);
            release(handle);
            return Ok;
        }),
        GdipCloneImage: withImage("GdipCloneImage", (state, image, out) => {
            if ((out >>> 0) === 0) return InvalidParameter;
            if (image.locked) return WrongState;
            const copy = newBitmap(state, "GdipCloneImage", image.width, image.height, image.format);
            const from = storeOf(image), to = storeOf(copy);
            for (let y = 0; y < image.height; y++) for (let x = 0; x < image.width; x++) to.set(x, y, from.get(x, y));
            // A clone keeps a decoded image's format, flags, raw format, resolution and palette
            // (measured, Stage 484).
            if (image.decoded) copy.decoded = { ...image.decoded, native: image.decoded.native && { ...image.decoded.native, pixels: image.decoded.native.pixels.slice() } };
            writeUint(state, "GdipCloneImage", out, mint(copy));
            return Ok;
        }),
        GdipImageForceValidation: withImage("GdipImageForceValidation", () => Ok),
        // Win32Web: Bitmap.SetResolution: the resolution the image then reports (documented; positive values only).
        GdipBitmapSetResolution: withImage("GdipBitmapSetResolution", (state, image, x, y) => {
            if (!(x > 0) || !(y > 0)) return InvalidParameter;
            image.resolution = [Math.fround(x), Math.fround(y)];
            return Ok;
        }),
        GdipGetImageWidth: withImage("GdipGetImageWidth", (state, image, out) => out >>> 0 ? (writeUint(state, "GdipGetImageWidth", out, image.width), Ok) : InvalidParameter),
        GdipGetImageHeight: withImage("GdipGetImageHeight", (state, image, out) => out >>> 0 ? (writeUint(state, "GdipGetImageHeight", out, image.height), Ok) : InvalidParameter),
        // A decoded indexed image reports its file's format (decision 0146); the rest their own.
        GdipGetImagePixelFormat: withImage("GdipGetImagePixelFormat", (state, image, out) =>
            out >>> 0 ? (writeInt(state, "GdipGetImagePixelFormat", out, image.decoded?.format ?? image.format), Ok) : InvalidParameter),
        GdipGetImageType: withImage("GdipGetImageType", (state, image, out) => out >>> 0 ? (writeInt(state, "GdipGetImageType", out, 1), Ok) : InvalidParameter),
        GdipGetImageFlags: withImage("GdipGetImageFlags", (state, image, out) =>
            out >>> 0 ? (writeInt(state, "GdipGetImageFlags", out, image.decoded?.flags ?? (formats.get(image.format).alpha ? ImageFlagsHasAlpha : 0)), Ok) : InvalidParameter),
        GdipGetImageRawFormat: withImage("GdipGetImageRawFormat", (state, image, out) => {
            if ((out >>> 0) === 0) return InvalidParameter;
            new Uint8Array(view(state, "GdipGetImageRawFormat", out, 16).buffer, out >>> 0, 16).set(image.decoded?.rawFormat ?? ImageFormatMemoryBMP);
            return Ok;
        }),
        // Memory bitmaps report 96 dpi; decoded images their file's resolution (Stage 484).
        GdipGetImageHorizontalResolution: withImage("GdipGetImageHorizontalResolution", (state, image, out) =>
            out >>> 0 ? (writeFloat(state, "GdipGetImageHorizontalResolution", out, image.resolution?.[0] ?? image.decoded?.dpi[0] ?? 96), Ok) : InvalidParameter),
        GdipGetImageVerticalResolution: withImage("GdipGetImageVerticalResolution", (state, image, out) =>
            out >>> 0 ? (writeFloat(state, "GdipGetImageVerticalResolution", out, image.resolution?.[1] ?? image.decoded?.dpi[1] ?? 96), Ok) : InvalidParameter),
        // ColorPalette { Flags, Count, Entries[] }: indexed images their palette, every other
        // image an empty one that still reports 12 bytes (measured, Stage 484).
        GdipGetImagePaletteSize: withImage("GdipGetImagePaletteSize", (state, image, out) =>
            out >>> 0 ? (writeInt(state, "GdipGetImagePaletteSize", out, 8 + 4 * Math.max(1, image.decoded?.palette?.length ?? 0)), Ok) : InvalidParameter),
        GdipGetImagePalette: withImage("GdipGetImagePalette", (state, image, out, size) => {
            const palette = image.decoded?.palette ?? new Uint32Array(0);
            const needed = 8 + 4 * Math.max(1, palette.length);
            if ((out >>> 0) === 0 || size < needed) return InvalidParameter;
            const data = view(state, "GdipGetImagePalette", out, needed);
            data.setUint32(0, 0, true);
            data.setUint32(4, palette.length, true);
            data.setUint32(8, 0, true);
            palette.forEach((color, i) => data.setUint32(8 + 4 * i, color, true));
            return Ok;
        }),
        GdipImageGetFrameDimensionsCount: withImage("GdipImageGetFrameDimensionsCount", (state, image, out) =>
            out >>> 0 ? (writeUint(state, "GdipImageGetFrameDimensionsCount", out, 1), Ok) : InvalidParameter),
        GdipImageGetFrameDimensionsList: withImage("GdipImageGetFrameDimensionsList", (state, image, out, count) => {
            if ((out >>> 0) === 0 || count !== 1) return InvalidParameter;
            new Uint8Array(view(state, "GdipImageGetFrameDimensionsList", out, 16).buffer, out >>> 0, 16).set(FrameDimensionPage);
            return Ok;
        }),
        GdipImageGetFrameCount: withImage("GdipImageGetFrameCount", (state, image, dimension, out) => {
            if ((dimension >>> 0) === 0 || (out >>> 0) === 0) return InvalidParameter;
            const guid = new Uint8Array(view(state, "GdipImageGetFrameCount", dimension, 16).buffer, dimension >>> 0, 16);
            writeUint(state, "GdipImageGetFrameCount", out, guid.every((b, i) => b === FrameDimensionPage[i]) ? 1 : 0);
            return Ok;
        }),
        GdipImageSelectActiveFrame: withImage("GdipImageSelectActiveFrame", (state, image, dimension, index) => index === 0 ? Ok : InvalidParameter),

        GdipBitmapGetPixel: withImage("GdipBitmapGetPixel", (state, image, x, y, out) => {
            if ((out >>> 0) === 0 || x < 0 || y < 0 || x >= image.width || y >= image.height) return InvalidParameter;
            if (image.locked) return WrongState;
            writeUint(state, "GdipBitmapGetPixel", out, storedToArgb(image.format, storeOf(image).get(x, y)));
            return Ok;
        }),
        GdipBitmapSetPixel: withImage("GdipBitmapSetPixel", (state, image, x, y, argb) => {
            if (x < 0 || y < 0 || x >= image.width || y >= image.height) return InvalidParameter;
            if (image.locked) return WrongState;
            storeOf(image).set(x, y, argbToStored(image.format, argb >>> 0));
            if (image.decoded) image.decoded.modified = true;
            return Ok;
        }),
        GdipBitmapLockBits: withImage("GdipBitmapLockBits", (state, image, rectAddress, flags, format, dataAddress) => {
            if ((dataAddress >>> 0) === 0) return InvalidParameter;
            if (image.locked) return WrongState;
            const [x, y, width, height] = (rectAddress >>> 0) === 0 ? [0, 0, image.width, image.height] : readInts(state, "GdipBitmapLockBits", rectAddress, 4);
            if (x < 0 || y < 0 || width <= 0 || height <= 0 || x + width > image.width || y + height > image.height) return InvalidParameter;
            if ((flags & 3) === 0) return InvalidParameter;
            if (image.decoded?.native && (format >>> 0) === image.decoded.format)
                return lockNative(state, image, x, y, width, height, flags, dataAddress);
            if (!formats.has(format >>> 0)) throw Error("StandardWasm gdiplus!GdipBitmapLockBits: pixel format 0x" + (format >>> 0).toString(16) + " is not implemented");
            const info = formats.get(format >>> 0);
            const data = view(state, "GdipBitmapLockBits", dataAddress, 24);
            let stride, scan0, temporary = null;
            if (flags & ImageLockModeUserInputBuf) {
                stride = data.getInt32(8, true);
                scan0 = data.getUint32(16, true);
                if (scan0 === 0) return InvalidParameter;
            } else if ((format >>> 0) === image.format) {
                // Same format: the lock exposes the bitmap's own rows.
                stride = image.stride;
                scan0 = image.scan0 + y * image.stride + x * info.bytes;
            } else {
                stride = Math.ceil(width * info.bytes / 4) * 4;
                const bytes = stride * height;
                if (!image.lockBuffer || image.lockBuffer.bytes < bytes) {
                    if (image.lockBuffer) free(image.memory, image.lockBuffer.address, image.lockBuffer.bytes);
                    image.lockBuffer = { address: allocate(image.memory, bytes), bytes };
                }
                scan0 = image.lockBuffer.address;
                temporary = true;
            }
            const lock = { x, y, width, height, flags, format: format >>> 0, stride, scan0, copied: temporary || !!(flags & ImageLockModeUserInputBuf) };
            if (lock.copied && (flags & ImageLockModeRead)) {
                const from = storeOf(image), to = storeOf({ memory: image.memory, scan0, stride, format: lock.format });
                for (let row = 0; row < height; row++)
                    for (let column = 0; column < width; column++)
                        to.set(column, row, convertStored(image.format, lock.format, from.get(x + column, y + row)));
            }
            data.setUint32(0, width, true);
            data.setUint32(4, height, true);
            data.setInt32(8, stride, true);
            data.setInt32(12, lock.format, true);
            data.setUint32(16, scan0, true);
            data.setUint32(20, 0, true);
            image.locked = lock;
            if ((flags & ImageLockModeWrite) && image.decoded) image.decoded.modified = true;
            return Ok;
        }),
        GdipBitmapUnlockBits: withImage("GdipBitmapUnlockBits", (state, image, dataAddress) => {
            if ((dataAddress >>> 0) === 0) return InvalidParameter;
            const lock = image.locked;
            // Unlocking a bitmap that is not locked reports Win32Error (7) on Windows.
            if (!lock) return Win32Error;
            if (lock.native) { image.locked = null; return Ok; }
            if (lock.copied && (lock.flags & ImageLockModeWrite)) {
                const from = storeOf({ memory: image.memory, scan0: lock.scan0, stride: lock.stride, format: lock.format }), to = storeOf(image);
                for (let row = 0; row < lock.height; row++)
                    for (let column = 0; column < lock.width; column++)
                        to.set(lock.x + column, lock.y + row, convertStored(lock.format, image.format, from.get(column, row)));
            }
            image.locked = null;
            return Ok;
        }),
        GdipImageRotateFlip: withImage("GdipImageRotateFlip", (state, image, type) => {
            if (type < 0 || type > 7) return InvalidParameter;
            if (image.locked) return WrongState;
            if (image.decoded?.native)
                throw Error("StandardWasm gdiplus!GdipImageRotateFlip: rotating decoded indexed images is not implemented");
            // RotateFlipType: rotation (0, 90, 180, 270 clockwise) in the low two bits, then a flip in X.
            const turns = type & 3, flipX = type >= 4;
            const { width, height } = image;
            const store = storeOf(image);
            const old = Array.from({ length: height }, (_, y) => Array.from({ length: width }, (_, x) => store.get(x, y)));
            const swap = turns % 2 === 1;
            const newWidth = swap ? height : width, newHeight = swap ? width : height;
            const at = (x, y) => {
                // Source pixel for destination (x, y) after rotating clockwise, then flipping in X.
                if (flipX) x = newWidth - 1 - x;
                switch (turns) {
                    case 0: return old[y][x];
                    case 1: return old[height - 1 - x][y];
                    case 2: return old[height - 1 - y][width - 1 - x];
                    default: return old[x][width - 1 - y];
                }
            };
            const values = Array.from({ length: newHeight }, (_, y) => Array.from({ length: newWidth }, (_, x) => at(x, y)));
            if (swap) {
                const bytes = formats.get(image.format).bytes;
                const stride = Math.ceil(newWidth * bytes / 4) * 4;
                if (image.owned) free(image.memory, image.scan0, image.stride * image.height);
                image.scan0 = allocate(image.memory, stride * newHeight);
                image.owned = true;
                image.stride = stride;
            }
            image.width = newWidth;
            image.height = newHeight;
            const target = storeOf(image);
            for (let y = 0; y < newHeight; y++) for (let x = 0; x < newWidth; x++) target.set(x, y, values[y][x]);
            return Ok;
        }),

        // ------------------------------------------------------------ graphics and DCs
        GdipGetImageGraphicsContext: withImage("GdipGetImageGraphicsContext", (state, image, out) => {
            if ((out >>> 0) === 0) return InvalidParameter;
            if (image.locked) return WrongState;
            const target = { surface: surfaceOf(image), origin: [0, 0], clip: [[0, 0, image.width, image.height]], offset: [0, 0], gdi: false };
            // Windows accepts a Graphics even on a decoded indexed image (Stage 484); its working
            // copy is 32bppARGB here, and drawing marks it modified.
            if (image.decoded) image.decoded.modified = true;
            // GdipGetDC lends a GDI DC over a 32-bpp DIB that GDI+ fills with a sentinel color
            // (RGB 0x0D0B0C; GetPixel reads 0x000C0B0D) instead of the bitmap's pixels, for every
            // format (measured, Stage 452). GdipReleaseDC writes back, as opaque colors, only the
            // pixels GDI changed.
            const lendDC = state => {
                const pixels = new Uint32Array(image.width * image.height);
                pixels.fill(0x000d0b0c);
                const bitmap = gdi.createBitmapFromPixels(image.width, image.height, pixels);
                const hdc = gdi.registry["gdi32!CreateCompatibleDC"](state, 0);
                const previous = gdi.registry["gdi32!SelectObject"](state, hdc, bitmap);
                image.lent = { hdc, bitmap, previous, before: pixels };
                return hdc;
            };
            const returnDC = (state, hdc) => {
                const lent = image.lent;
                const { surface } = gdi.bitmapPixels(lent.bitmap);
                const after = surface.read(0, 0, image.width, image.height);
                const store = storeOf(image);
                // Only pixels GDI changed are written back, as opaque colors.
                for (let i = 0; i < after.length; i++)
                    if (after[i] !== lent.before[i]) store.set(i % image.width, Math.floor(i / image.width), compositeToStored(image.format, (0xff000000 | after[i]) >>> 0));
                gdi.registry["gdi32!SelectObject"](state, hdc, lent.previous);
                gdi.registry["gdi32!DeleteDC"](state, hdc);
                gdi.registry["gdi32!DeleteObject"](state, lent.bitmap);
                image.lent = null;
            };
            writeUint(state, "GdipGetImageGraphicsContext", out, context.newGraphics(target, { lendDC, returnDC, image }));
            return Ok;
        }),
        GdipCreateBitmapFromHBITMAP: entry("GdipCreateBitmapFromHBITMAP", (state, hbitmap, hpalette, out) => {
            if ((out >>> 0) === 0) return InvalidParameter;
            if ((hpalette >>> 0) !== 0) throw Error("StandardWasm gdiplus!GdipCreateBitmapFromHBITMAP: palettes are not implemented");
            const source = gdi.bitmapPixels(hbitmap);
            if (!source) return InvalidParameter;
            if (!source.surface)
                throw Error("StandardWasm gdiplus!GdipCreateBitmapFromHBITMAP: " + source.bitsPerPixel + "-bpp source bitmaps are not implemented");
            const bitmap = newBitmap(state, "GdipCreateBitmapFromHBITMAP", source.width, source.height, PixelFormat32bppRGB);
            const pixels = source.surface.read(0, 0, source.width, source.height);
            const store = storeOf(bitmap);
            for (let y = 0; y < source.height; y++)
                for (let x = 0; x < source.width; x++) store.set(x, y, pixels[y * source.width + x]);
            writeUint(state, "GdipCreateBitmapFromHBITMAP", out, mint(bitmap));
            return Ok;
        }),
        GdipCreateBitmapFromHICON: entry("GdipCreateBitmapFromHICON", (state, hicon, out) => {
            if ((out >>> 0) === 0) return InvalidParameter;
            if (typeof context.iconImage !== "function")
                throw Error("StandardWasm gdiplus!GdipCreateBitmapFromHICON: no icon host is connected (icon-host.mjs, decision 0139)");
            const icon = context.iconImage(hicon);
            if (!icon) return InvalidParameter;
            // GDI+ keeps only the mask: AND-masked pixels become transparent, the rest opaque, and
            // the icon's own alpha is dropped (measured, Stage 480).
            const bitmap = newBitmap(state, "GdipCreateBitmapFromHICON", icon.width, icon.height, PixelFormat32bppARGB);
            const store = storeOf(bitmap);
            for (let y = 0; y < icon.height; y++)
                for (let x = 0; x < icon.width; x++) {
                    const i = y * icon.width + x;
                    store.set(x, y, icon.mask[i] ? 0 : (0xff000000 | icon.pixels[i]) >>> 0);
                }
            writeUint(state, "GdipCreateBitmapFromHICON", out, mint(bitmap));
            return Ok;
        }),
        // Win32Web: Bitmap.GetHicon (measured on Windows with tools/GdiPlusHicon): a 32-bpp icon of the bitmap's size whose
        // color bits are its pixels premultiplied, alpha kept, with the AND mask set wherever alpha is not 255; a
        // bitmap without alpha (32bppRGB, 24bppRGB) gives opaque pixels and an empty mask.
        GdipCreateHICONFromBitmap: withImage("GdipCreateHICONFromBitmap", (state, image, out) => {
            if ((out >>> 0) === 0) return InvalidParameter;
            if (typeof context.createIcon !== "function")
                throw Error("StandardWasm gdiplus!GdipCreateHICONFromBitmap: no icon host is connected (icon-host.mjs)");
            const store = storeOf(image), count = image.width * image.height;
            const pixels = new Uint32Array(count), mask = new Uint8Array(count);
            for (let i = 0; i < count; i++) {
                const argb = storedToArgb(image.format, store.get(i % image.width, Math.floor(i / image.width)));
                const opaqueFormat = image.format === PixelFormat32bppRGB || image.format === PixelFormat24bppRGB;
                pixels[i] = opaqueFormat ? (0xff000000 | argb) >>> 0 : premultiplyArgb(argb);
                mask[i] = !opaqueFormat && argb >>> 24 !== 255 ? 1 : 0;
            }
            writeUint(state, "GdipCreateHICONFromBitmap", out, context.createIcon(image.width, image.height, Array.from(pixels), Array.from(mask)));
            return Ok;
        }),
        GdipCreateHBITMAPFromBitmap: withImage("GdipCreateHBITMAPFromBitmap", (state, image, out, background) => {
            if ((out >>> 0) === 0) return InvalidParameter;
            if (image.locked) return WrongState;
            // The colors composited over the background color; the alpha byte stays the source's
            // (Stage 452).
            const back = premultiplyArgb(background >>> 0);
            const store = storeOf(image);
            const pixels = new Uint32Array(image.width * image.height);
            for (let y = 0; y < image.height; y++)
                for (let x = 0; x < image.width; x++) {
                    const s = sourceColor(image.format, store.get(x, y)), a = s >>> 24;
                    let value = a << 24;
                    for (const shift of [16, 8, 0]) value |= ((s >>> shift & 0xff) + div255((back >>> shift & 0xff) * (255 - a))) << shift;
                    pixels[y * image.width + x] = value >>> 0;
                }
            const hbitmap = gdi.createBitmapFromPixels(image.width, image.height, pixels);
            if (!hbitmap) return OutOfMemory;
            writeUint(state, "GdipCreateHBITMAPFromBitmap", out, hbitmap);
            return Ok;
        }),

        // ------------------------------------------------------------ ImageAttributes
        GdipCreateImageAttributes: entry("GdipCreateImageAttributes", (state, out) => {
            if ((out >>> 0) === 0) return InvalidParameter;
            writeUint(state, "GdipCreateImageAttributes", out, mint({ kind: "imageattributes", types: new Map(), wrap: null }));
            return Ok;
        }),
        GdipDisposeImageAttributes: entry("GdipDisposeImageAttributes", (state, handle) => {
            if (!objectOf(handle, "imageattributes")) return InvalidParameter;
            release(handle);
            return Ok;
        }),
        GdipSetImageAttributesColorMatrix: entry("GdipSetImageAttributesColorMatrix", (state, handle, type, enable, matrix, grayMatrix, flags) => {
            const attributes = objectOf(handle, "imageattributes");
            if (!attributes || type < 0 || type > 4) return InvalidParameter;
            const settings = attributeSettings(attributes, type);
            if (!enable) { delete settings.matrix; return Ok; }
            if ((matrix >>> 0) === 0) return InvalidParameter;
            if (flags === 2) throw Error("StandardWasm gdiplus!GdipSetImageAttributesColorMatrix: ColorMatrixFlagsAltGray is not implemented");
            if (flags !== 0 && flags !== 1) return InvalidParameter;
            const data = view(state, "GdipSetImageAttributesColorMatrix", matrix, 100);
            settings.matrix = Array.from({ length: 25 }, (_, i) => data.getFloat32(4 * i, true));
            settings.skipGrays = flags === 1;
            return Ok;
        }),
        GdipSetImageAttributesColorKeys: entry("GdipSetImageAttributesColorKeys", (state, handle, type, enable, low, high) => {
            const attributes = objectOf(handle, "imageattributes");
            if (!attributes || type < 0 || type > 4) return InvalidParameter;
            const settings = attributeSettings(attributes, type);
            if (enable) settings.keys = [low >>> 0, high >>> 0];
            else delete settings.keys;
            return Ok;
        }),
        GdipSetImageAttributesRemapTable: entry("GdipSetImageAttributesRemapTable", (state, handle, type, enable, count, map) => {
            const attributes = objectOf(handle, "imageattributes");
            if (!attributes || type < 0 || type > 4) return InvalidParameter;
            const settings = attributeSettings(attributes, type);
            if (!enable) { delete settings.remap; return Ok; }
            if (count <= 0 || (map >>> 0) === 0) return InvalidParameter;
            const data = view(state, "GdipSetImageAttributesRemapTable", map, 8 * count);
            // ColorMap entries { oldColor, newColor }, matched on the whole ARGB value.
            settings.remap = new Map(Array.from({ length: count }, (_, i) => [data.getUint32(8 * i, true), data.getUint32(8 * i + 4, true)]));
            return Ok;
        }),
        GdipSetImageAttributesWrapMode: entry("GdipSetImageAttributesWrapMode", (state, handle, wrap, argb, clamp) => {
            const attributes = objectOf(handle, "imageattributes");
            // Windows accepts any wrap value here; drawing with one outside 0..4 is a named error.
            if (!attributes) return InvalidParameter;
            // The clamp color is used as given, its bytes taken as premultiplied (measured).
            attributes.wrap = { mode: wrap, color: argb >>> 0 };
            return Ok;
        }),

        // ------------------------------------------------------------ texture brushes
        GdipCreateTexture: entry("GdipCreateTexture", (state, handle, wrap, out) => {
            const image = imageOf(handle);
            if (!image || (out >>> 0) === 0) return InvalidParameter;
            // An unknown wrap mode fails creation with OutOfMemory, as on Windows.
            if (wrap < 0 || wrap > 4) return OutOfMemory;
            if (image.locked) return WrongState;
            const store = storeOf(image);
            const pixels = new Uint32Array(image.width * image.height);
            for (let y = 0; y < image.height; y++)
                for (let x = 0; x < image.width; x++) pixels[y * image.width + x] = sourceColor(image.format, store.get(x, y));
            writeUint(state, "GdipCreateTexture", out, mint({ kind: "texture", width: image.width, height: image.height, pixels, wrap,
                transform: [1, 0, 0, 1, 0, 0] }));
            return Ok;
        }),
        // Win32Web: a texture from a part of an image (TextureBrush(Image, WrapMode, RectangleF), documented): the
        // rectangle's pixels, as GdipCreateTexture takes the whole image's. A rectangle that is not whole pixels inside
        // the image is a named error (not measured).
        GdipCreateTexture2: entry("GdipCreateTexture2", (state, handle, wrap, x, y, width, height, out) =>
            createTexturePart(state, "GdipCreateTexture2", handle, wrap, [x, y, width, height], out)),
        GdipCreateTexture2I: entry("GdipCreateTexture2I", (state, handle, wrap, x, y, width, height, out) =>
            createTexturePart(state, "GdipCreateTexture2I", handle, wrap, [x, y, width, height], out)),
        GdipSetTextureTransform: entry("GdipSetTextureTransform", (state, handle, matrixHandle) => {
            const brush = objectOf(handle, "texture"), matrix = objectOf(matrixHandle, "matrix");
            if (!brush || !matrix || !Raster.invert(matrix.elements)) return InvalidParameter;
            brush.transform = [...matrix.elements];
            return Ok;
        }),
        // Win32Web: the texture transform's other operations, composed as the world transform's are (MatrixOrderPrepend 0
        // applies the new transform first, MatrixOrderAppend 1 last; documented). Rotation is by degrees, clockwise in
        // device space: [cos, sin, -sin, cos].
        GdipTranslateTextureTransform: entry("GdipTranslateTextureTransform", (state, handle, dx, dy, order) =>
            composeTexture(handle, [1, 0, 0, 1, dx, dy], order)),
        GdipScaleTextureTransform: entry("GdipScaleTextureTransform", (state, handle, sx, sy, order) =>
            composeTexture(handle, [sx, 0, 0, sy, 0, 0], order)),
        GdipRotateTextureTransform: entry("GdipRotateTextureTransform", (state, handle, angle, order) => {
            const radians = angle * Math.PI / 180, cos = Math.fround(Math.cos(radians)), sin = Math.fround(Math.sin(radians));
            return composeTexture(handle, [cos, sin, -sin, cos, 0, 0], order);
        }),
        GdipMultiplyTextureTransform: entry("GdipMultiplyTextureTransform", (state, handle, matrixHandle, order) => {
            const matrix = objectOf(matrixHandle, "matrix");
            if (!matrix) return InvalidParameter;
            return composeTexture(handle, matrix.elements, order);
        }),
        GdipResetTextureTransform: entry("GdipResetTextureTransform", (state, handle) => {
            const brush = objectOf(handle, "texture");
            if (!brush) return InvalidParameter;
            brush.transform = [1, 0, 0, 1, 0, 0];
            return Ok;
        }),
        GdipGetTextureTransform: entry("GdipGetTextureTransform", (state, handle, matrixHandle) => {
            const brush = objectOf(handle, "texture"), matrix = objectOf(matrixHandle, "matrix");
            if (!brush || !matrix) return InvalidParameter;
            matrix.elements = [...brush.transform];
            return Ok;
        }),

        // ------------------------------------------------------------ palettes
        // A new GDI HPALETTE with GDI+'s 256 halftone entries on every call (decision 0141). It
        // returns a handle, not a status, so no GdiplusNotInitialized wrapper applies.
        GdipCreateHalftonePalette: () => gdi.createPalette(halftonePaletteEntries),

        // ------------------------------------------------------------ property items
        // Memory bitmaps carry no metadata: Windows answers PropertyNotFound (19).
        GdipGetPropertyItemSize: withImage("GdipGetPropertyItemSize", (state, image, id, out) => (out >>> 0) === 0 ? InvalidParameter : PropertyNotFound),
        GdipGetPropertyItem: withImage("GdipGetPropertyItem", (state, image, id, size, out) => (out >>> 0) === 0 ? InvalidParameter : PropertyNotFound),

        // ------------------------------------------------------------ drawing
        GdipDrawImage: withGraphics("GdipDrawImage", (state, graphics, handle, x, y) => {
            const image = imageOf(handle);
            if (!image) return InvalidParameter;
            return drawImage(state, graphics, image, "GdipDrawImage", [x, y, ...physical(image, image.width, image.height)], [0, 0, image.width, image.height]);
        }),
        GdipDrawImageRect: withGraphics("GdipDrawImageRect", (state, graphics, handle, x, y, width, height) => {
            const image = imageOf(handle);
            if (!image) return InvalidParameter;
            return drawImage(state, graphics, image, "GdipDrawImageRect", [x, y, width, height], [0, 0, image.width, image.height]);
        }),
        // Win32Web: a part of an image at a point, at its own size (documented; source in pixels).
        GdipDrawImagePointRect: withGraphics("GdipDrawImagePointRect", (state, graphics, handle, x, y, sx, sy, sw, sh, unit) => {
            const image = imageOf(handle);
            if (!image) return InvalidParameter;
            if (unit !== 2) throw Error("StandardWasm gdiplus!GdipDrawImagePointRect: source unit " + unit + " (only UnitPixel) is not implemented");
            return drawImage(state, graphics, image, "GdipDrawImagePointRect", [x, y, ...physical(image, sw, sh)], [sx, sy, sw, sh]);
        }),
        GdipDrawImagePointRectI: withGraphics("GdipDrawImagePointRectI", (state, graphics, handle, x, y, sx, sy, sw, sh, unit) => {
            const image = imageOf(handle);
            if (!image) return InvalidParameter;
            if (unit !== 2) throw Error("StandardWasm gdiplus!GdipDrawImagePointRectI: source unit " + unit + " (only UnitPixel) is not implemented");
            return drawImage(state, graphics, image, "GdipDrawImagePointRectI", [x, y, ...physical(image, sw, sh)], [sx, sy, sw, sh]);
        }),
        GdipDrawImageRectRect: withGraphics("GdipDrawImageRectRect", (state, graphics, handle, dx, dy, dw, dh, sx, sy, sw, sh, unit,
            attributes, callback, callbackData) => {
            const image = imageOf(handle);
            if (!image) return InvalidParameter;
            if (unit !== 2) throw Error("StandardWasm gdiplus!GdipDrawImageRectRect: source unit " + unit + " (only UnitPixel) is not implemented");
            const imageAttributes = (attributes >>> 0) !== 0 ? objectOf(attributes, "imageattributes") : null;
            if ((attributes >>> 0) !== 0 && !imageAttributes) return InvalidParameter;
            if ((callback >>> 0) !== 0) throw Error("StandardWasm gdiplus!GdipDrawImageRectRect: abort callbacks are not implemented");
            return drawImage(state, graphics, image, "GdipDrawImageRectRect", [dx, dy, dw, dh], [sx, sy, sw, sh], imageAttributes);
        }),
        // Win32Web: GdipDrawImagePointsRect(I): the destination parallelogram's upper-left, upper-right and lower-left
        // points. GDI+'s rectangle draws go through it (documented), so an axis-aligned rectangle (equal y for the first
        // two points, equal x for the first and third) is GdipDrawImageRectRect at that rectangle; any other
        // parallelogram (rotation, shear) is the named error drawImage gives for those.
        ...drawImagePointsRect("GdipDrawImagePointsRect", 4, (view, at) => view.getFloat32(at, true)),
        ...drawImagePointsRect("GdipDrawImagePointsRectI", 4, (view, at) => view.getInt32(at, true))
    };
    function drawImagePointsRect(name, size, read) {
        return { [name]: withGraphics(name, (state, graphics, handle, points, count, sx, sy, sw, sh, unit, attributes, callback) => {
            const image = imageOf(handle);
            if (!image || (points >>> 0) === 0 || count !== 3) return InvalidParameter;
            if (unit !== 2) throw Error("StandardWasm gdiplus!" + name + ": source unit " + unit + " (only UnitPixel) is not implemented");
            const imageAttributes = (attributes >>> 0) !== 0 ? objectOf(attributes, "imageattributes") : null;
            if ((attributes >>> 0) !== 0 && !imageAttributes) return InvalidParameter;
            if ((callback >>> 0) !== 0) throw Error("StandardWasm gdiplus!" + name + ": abort callbacks are not implemented");
            const at = points >>> 0;
            if (at + 6 * size > state.memory.buffer.byteLength) throw Error("StandardWasm: access violation at native address " + at + " in gdiplus!" + name);
            const view = new DataView(state.memory.buffer);
            const [x0, y0, x1, y1, x2, y2] = [0, 1, 2, 3, 4, 5].map(i => read(view, at + i * size));
            if (y1 !== y0 || x2 !== x0)
                throw Error("StandardWasm gdiplus!" + name + ": drawing an image to a rotated or sheared parallelogram is not implemented");
            return drawImage(state, graphics, image, name, [x0, y0, x1 - x0, y2 - y0], [sx, sy, sw, sh], imageAttributes);
        }) };
    }
}
