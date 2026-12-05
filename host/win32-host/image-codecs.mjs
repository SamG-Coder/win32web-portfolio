// PNG and BMP decoding into GDI+'s decoded images, for the browser host (lane D2 of #329,
// decision 0146). Pure functions over bytes: gdiplus-codecs.mjs turns the result into a GDI+
// bitmap.
//
// decodeImage(bytes, entry) returns { width, height, format, stride, pixels (Uint8Array rows,
// top-down, in `format`), palette (Uint32Array ARGB, indexed formats only), flags, rawFormat
// ("png" | "bmp"), dpi: [x, y] }, or throws a named error for a file it cannot decode. The pixel
// format and the conversions are GDI+'s on Windows 11 (measured, Stage 484); each rule is noted
// where it is applied.

export const PixelFormat1bppIndexed = 0x00030101, PixelFormat4bppIndexed = 0x00030402, PixelFormat8bppIndexed = 0x00030803,
    PixelFormat24bppRGB = 0x00021808, PixelFormat32bppRGB = 0x00022009, PixelFormat32bppARGB = 0x0026200a;
// ImageFlags.
const HasAlpha = 0x2, ColorSpaceRGB = 0x10, ColorSpaceGray = 0x40, HasRealDpi = 0x1000, HasRealPixelSize = 0x2000, ReadOnly = 0x10000;

const fail = (entry, problem) => Error("StandardWasm gdiplus!" + entry + ": " + problem);

export function decodeImage(bytes, entry) {
    if (bytes.length >= 8 && bytes[0] === 0x89 && bytes[1] === 0x50 && bytes[2] === 0x4e && bytes[3] === 0x47) return decodePng(bytes, entry);
    if (bytes.length >= 2 && bytes[0] === 0x42 && bytes[1] === 0x4d) return decodeBmp(bytes, entry);
    const kind = bytes[0] === 0x47 && bytes[1] === 0x49 ? "GIF" : bytes[0] === 0xff && bytes[1] === 0xd8 ? "JPEG" :
        (bytes[0] === 0x49 && bytes[1] === 0x49) || (bytes[0] === 0x4d && bytes[1] === 0x4d) ? "TIFF" :
        bytes[0] === 0 && bytes[1] === 0 && (bytes[2] === 1 || bytes[2] === 2) ? "ICO/CUR" : null;
    throw fail(entry, kind ? "decoding " + kind + " images is not implemented" : "the stream holds no PNG or BMP image");
}

// Rows of `stride` bytes for an image in a GDI+ format.
const strideOf = (width, bits) => Math.ceil(width * bits / 32) * 4;
const bitsOf = format => (format >>> 8) & 0xff;

// ---------------------------------------------------------------------------------- inflate
// RFC 1951, synchronous (the browser's DecompressionStream is asynchronous). Stored, fixed and
// dynamic Huffman blocks; any malformed stream is a named error.
export function inflate(data, entry) {
    let position = 0, bitBuffer = 0, bitCount = 0;
    let out = new Uint8Array(Math.max(1024, data.length * 4)), length = 0;
    const ensure = n => {
        if (length + n <= out.length) return;
        const bigger = new Uint8Array(Math.max(out.length * 2, length + n));
        bigger.set(out.subarray(0, length));
        out = bigger;
    };
    const bits = n => {
        while (bitCount < n) {
            if (position >= data.length) throw fail(entry, "the compressed image data ends early");
            bitBuffer |= data[position++] << bitCount;
            bitCount += 8;
        }
        const value = bitBuffer & ((1 << n) - 1);
        bitBuffer >>>= n;
        bitCount -= n;
        return value;
    };
    // Canonical Huffman: counts per length, symbols in order.
    function table(lengths) {
        const counts = new Uint16Array(16), symbols = new Uint16Array(lengths.length), offsets = new Uint16Array(16);
        for (const l of lengths) counts[l]++;
        counts[0] = 0;
        for (let i = 1; i < 16; i++) offsets[i] = offsets[i - 1] + counts[i - 1];
        lengths.forEach((l, s) => { if (l) symbols[offsets[l]++] = s; });
        return { counts, symbols };
    }
    function decode({ counts, symbols }) {
        let code = 0, first = 0, index = 0;
        for (let len = 1; len < 16; len++) {
            code |= bits(1);
            const count = counts[len];
            if (code - first < count) return symbols[index + code - first];
            index += count;
            first = (first + count) << 1;
            code <<= 1;
        }
        throw fail(entry, "the compressed image data holds an invalid Huffman code");
    }
    const lengthBase = [3, 4, 5, 6, 7, 8, 9, 10, 11, 13, 15, 17, 19, 23, 27, 31, 35, 43, 51, 59, 67, 83, 99, 115, 131, 163, 195, 227, 258];
    const lengthExtra = [0, 0, 0, 0, 0, 0, 0, 0, 1, 1, 1, 1, 2, 2, 2, 2, 3, 3, 3, 3, 4, 4, 4, 4, 5, 5, 5, 5, 0];
    const distanceBase = [1, 2, 3, 4, 5, 7, 9, 13, 17, 25, 33, 49, 65, 97, 129, 193, 257, 385, 513, 769, 1025, 1537, 2049, 3073, 4097, 6145, 8193, 12289, 16385, 24577];
    const distanceExtra = [0, 0, 0, 0, 1, 1, 2, 2, 3, 3, 4, 4, 5, 5, 6, 6, 7, 7, 8, 8, 9, 9, 10, 10, 11, 11, 12, 12, 13, 13];
    const fixedLiteral = table(Array.from({ length: 288 }, (_, i) => i < 144 ? 8 : i < 256 ? 9 : i < 280 ? 7 : 8));
    const fixedDistance = table(new Array(30).fill(5));
    let last = 0;
    while (!last) {
        last = bits(1);
        const type = bits(2);
        if (type === 0) {
            bitBuffer = 0; bitCount = 0;
            if (position + 4 > data.length) throw fail(entry, "the compressed image data ends early");
            const len = data[position] | data[position + 1] << 8, nlen = data[position + 2] | data[position + 3] << 8;
            position += 4;
            if ((len ^ 0xffff) !== nlen || position + len > data.length) throw fail(entry, "the compressed image data has a bad stored block");
            ensure(len);
            out.set(data.subarray(position, position + len), length);
            length += len;
            position += len;
            continue;
        }
        if (type === 3) throw fail(entry, "the compressed image data has an invalid block type");
        let literal = fixedLiteral, distance = fixedDistance;
        if (type === 2) {
            const hlit = bits(5) + 257, hdist = bits(5) + 1, hclen = bits(4) + 4;
            const order = [16, 17, 18, 0, 8, 7, 9, 6, 10, 5, 11, 4, 12, 3, 13, 2, 14, 1, 15];
            const codeLengths = new Array(19).fill(0);
            for (let i = 0; i < hclen; i++) codeLengths[order[i]] = bits(3);
            const lengthCode = table(codeLengths);
            const lengths = [];
            while (lengths.length < hlit + hdist) {
                const symbol = decode(lengthCode);
                if (symbol < 16) lengths.push(symbol);
                else if (symbol === 16) {
                    if (!lengths.length) throw fail(entry, "the compressed image data repeats a missing code length");
                    const previous = lengths[lengths.length - 1];
                    for (let n = 3 + bits(2); n > 0; n--) lengths.push(previous);
                } else for (let n = symbol === 17 ? 3 + bits(3) : 11 + bits(7); n > 0; n--) lengths.push(0);
            }
            if (lengths.length > hlit + hdist) throw fail(entry, "the compressed image data has too many code lengths");
            literal = table(lengths.slice(0, hlit));
            distance = table(lengths.slice(hlit));
        }
        for (;;) {
            const symbol = decode(literal);
            if (symbol < 256) { ensure(1); out[length++] = symbol; continue; }
            if (symbol === 256) break;
            const l = symbol - 257;
            if (l >= 29) throw fail(entry, "the compressed image data has an invalid length code");
            const count = lengthBase[l] + bits(lengthExtra[l]);
            const d = decode(distance);
            if (d >= 30) throw fail(entry, "the compressed image data has an invalid distance code");
            const back = distanceBase[d] + bits(distanceExtra[d]);
            if (back > length) throw fail(entry, "the compressed image data refers before its start");
            ensure(count);
            for (let i = 0; i < count; i++, length++) out[length] = out[length - back];
        }
    }
    return out.subarray(0, length);
}

// ---------------------------------------------------------------------------------- PNG
function decodePng(bytes, entry) {
    const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
    let at = 8, header = null, palette = null, transparency = null, ppm = null;
    const idat = [];
    while (at + 12 <= bytes.length) {
        const size = view.getUint32(at), type = String.fromCharCode(...bytes.subarray(at + 4, at + 8));
        if (at + 12 + size > bytes.length) throw fail(entry, "the PNG chunk " + type + " runs past the end of the stream");
        const data = bytes.subarray(at + 8, at + 8 + size);
        if (type === "IHDR") header = { width: view.getUint32(at + 8), height: view.getUint32(at + 12), depth: data[8], color: data[9],
            compression: data[10], filter: data[11], interlace: data[12] };
        else if (type === "PLTE") palette = data;
        else if (type === "tRNS") transparency = data;
        else if (type === "IDAT") idat.push(data);
        else if (type === "pHYs" && data[8] === 1) ppm = [new DataView(data.buffer, data.byteOffset).getUint32(0), new DataView(data.buffer, data.byteOffset).getUint32(4)];
        else if (type === "IEND") break;
        else if (!(bytes[at + 4] & 0x20)) {
            // An unknown critical chunk.
            throw fail(entry, "the PNG chunk " + type + " is not implemented");
        }
        // gAMA, cHRM and sRGB are not applied: the GDI+ decoder ignores gAMA (measured, Stage 484 PngGamma),
        // and Win32Web's PngChunkRecorder (tools/, Windows 11 10.0.26300) measured that it ignores sRGB and cHRM
        // too, with or without ICM, even for primaries far from sRGB's. With ICM (the *ICM entry points) GDI+
        // does apply a gAMA other than 1/2.2 (45455): that conversion is unmeasured and a named error.
        // iCCP: without ICM GDI+ ignores an embedded profile (measured with the sRGB and a
        // CMYK profile); with ICM only an sRGB profile was measured (also unchanged), so it stays a named error there.
        if (type === "iCCP" && /ICM$/.test(entry))
            throw fail(entry, "the PNG chunk " + type + " (color management) under ICM is not implemented");
        if (type === "gAMA" && /ICM$/.test(entry) && size === 4 && view.getUint32(at + 8) !== 45455)
            throw fail(entry, "a PNG gAMA of " + view.getUint32(at + 8) + " under ICM (GDI+ applies it) is not implemented");
        at += 12 + size;
    }
    if (!header) throw fail(entry, "the PNG stream has no IHDR chunk");
    const { width, height, depth, color, interlace } = header;
    const channels = { 0: 1, 2: 3, 3: 1, 4: 2, 6: 4 }[color];
    if (!channels || header.compression !== 0 || header.filter !== 0 || interlace > 1 || width === 0 || height === 0 ||
        ![1, 2, 4, 8, 16].includes(depth) || (color === 3 && depth === 16) || (color !== 0 && color !== 3 && depth < 8))
        throw fail(entry, "the PNG header (" + width + "x" + height + ", depth " + depth + ", color type " + color + ") is not valid");
    if (color === 3 && !palette) throw fail(entry, "the palette PNG has no PLTE chunk");
    const compressed = new Uint8Array(idat.reduce((n, d) => n + d.length, 0));
    idat.reduce((offset, d) => (compressed.set(d, offset), offset + d.length), 0);
    if (compressed.length < 2 || (compressed[0] & 0x0f) !== 8 || ((compressed[0] << 8) | compressed[1]) % 31 !== 0)
        throw fail(entry, "the PNG image data is not a zlib stream");
    if (compressed[1] & 0x20) throw fail(entry, "the PNG image data uses a preset zlib dictionary");
    const raw = inflate(compressed.subarray(2), entry);

    // Unfilter into samples: samples[y][x * channels + c] at the file's depth.
    const sampleAt = new Array(width * height * channels);
    const bpp = Math.max(1, Math.ceil(channels * depth / 8));
    let offset = 0;
    const passes = interlace ? [[0, 0, 8, 8], [4, 0, 8, 8], [0, 4, 4, 8], [2, 0, 4, 4], [0, 2, 2, 4], [1, 0, 2, 2], [0, 1, 1, 2]] : [[0, 0, 1, 1]];
    for (const [x0, y0, dx, dy] of passes) {
        const pw = Math.ceil((width - x0) / dx), ph = Math.ceil((height - y0) / dy);
        if (pw <= 0 || ph <= 0) continue;
        const rowBytes = Math.ceil(pw * channels * depth / 8);
        let previous = new Uint8Array(rowBytes);
        for (let py = 0; py < ph; py++) {
            if (offset + 1 + rowBytes > raw.length) throw fail(entry, "the PNG image data is shorter than the image");
            const filter = raw[offset];
            const row = raw.slice(offset + 1, offset + 1 + rowBytes);
            offset += 1 + rowBytes;
            for (let i = 0; i < rowBytes; i++) {
                const a = i >= bpp ? row[i - bpp] : 0, b = previous[i], c = i >= bpp ? previous[i - bpp] : 0;
                let p;
                switch (filter) {
                    case 0: p = 0; break;
                    case 1: p = a; break;
                    case 2: p = b; break;
                    case 3: p = (a + b) >> 1; break;
                    case 4: { const e = a + b - c, pa = Math.abs(e - a), pb = Math.abs(e - b), pc = Math.abs(e - c); p = pa <= pb && pa <= pc ? a : pb <= pc ? b : c; break; }
                    default: throw fail(entry, "the PNG image data uses filter type " + filter);
                }
                row[i] = (row[i] + p) & 0xff;
            }
            for (let px = 0; px < pw; px++)
                for (let c = 0; c < channels; c++) {
                    const index = px * channels + c;
                    let v;
                    if (depth === 16) v = row[2 * index] << 8 | row[2 * index + 1];
                    else if (depth === 8) v = row[index];
                    else v = (row[(index * depth) >> 3] >> (8 - depth - ((index * depth) & 7))) & ((1 << depth) - 1);
                    sampleAt[((y0 + py * dy) * width + x0 + px * dx) * channels + c] = v;
                }
            previous = row;
        }
    }

    const dpi = ppm ? [ppm[0] * 0.0254, ppm[1] * 0.0254] : [96, 96];
    const base = { width, height, rawFormat: "png", dpi: dpi.map(Math.fround),
        flags: ReadOnly | HasRealPixelSize | (ppm ? HasRealDpi : 0) };
    const sample = (x, y, c) => sampleAt[(y * width + x) * channels + c];
    // 16-bit samples keep their high byte (measured for RGB, RGBA and gray with alpha). Opaque
    // 16-bit gray goes through a WIC converter whose rounding thresholds wander up to about 0.2
    // of a step from v / 257 (Stage 484 PngGray16Wide: monotonic, per value, not positional);
    // the host rounds v / 257, within 1 of Windows, and reports the approximation.
    const roundedGray = depth === 16 && color === 0;
    const to8 = v => depth === 16 ? (roundedGray ? Math.round(v / 257) : v >> 8) : depth === 8 ? v : Math.round(v * 255 / ((1 << depth) - 1));

    // Palette images with 1, 4 or 8 bits and no tRNS stay indexed; GDI+ keeps the PLTE as given
    // (opaque, no padding). A 2-bit palette or one with tRNS becomes 32bppARGB (measured).
    if (color === 3 && depth !== 2 && !transparency) {
        const format = depth === 1 ? PixelFormat1bppIndexed : depth === 4 ? PixelFormat4bppIndexed : PixelFormat8bppIndexed;
        const entries = palette.length / 3;
        const stride = strideOf(width, depth);
        const pixels = new Uint8Array(stride * height);
        for (let y = 0; y < height; y++)
            for (let x = 0; x < width; x++) {
                const v = sample(x, y, 0);
                pixels[y * stride + ((x * depth) >> 3)] |= v << (8 - depth - ((x * depth) & 7));
            }
        const table = Uint32Array.from({ length: entries }, (_, i) => (0xff000000 | palette[3 * i] << 16 | palette[3 * i + 1] << 8 | palette[3 * i + 2]) >>> 0);
        return { ...base, format, stride, pixels, palette: table, flags: base.flags | ColorSpaceRGB };
    }
    // 1-bit gray is indexed with a black/white palette (measured).
    if (color === 0 && depth === 1 && !transparency) {
        const stride = strideOf(width, 1);
        const pixels = new Uint8Array(stride * height);
        for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) pixels[y * stride + (x >> 3)] |= sample(x, y, 0) << (7 - (x & 7));
        return { ...base, format: PixelFormat1bppIndexed, stride, pixels, palette: Uint32Array.of(0xff000000, 0xffffffff),
            flags: base.flags | ColorSpaceRGB };
    }
    // RGB without tRNS is 24bppRGB; everything else is 32bppARGB.
    const keyed = transparency && (color === 0 || color === 2);
    const key = keyed ? Array.from({ length: color === 0 ? 1 : 3 }, (_, i) => transparency[2 * i] << 8 | transparency[2 * i + 1]) : null;
    const argbAt = (x, y) => {
        let r, g, b, a = 255;
        if (color === 3) {
            const i = sample(x, y, 0);
            // An index past the palette reads as opaque black (measured).
            if (3 * i + 2 >= palette.length) return 0xff000000;
            [r, g, b] = [palette[3 * i], palette[3 * i + 1], palette[3 * i + 2]];
            if (transparency && i < transparency.length) a = transparency[i];
        } else if (color === 0 || color === 4) {
            r = g = b = to8(sample(x, y, 0));
            if (color === 4) a = to8(sample(x, y, 1));
            else if (key && sample(x, y, 0) === key[0]) return 0;
        } else {
            [r, g, b] = [to8(sample(x, y, 0)), to8(sample(x, y, 1)), to8(sample(x, y, 2))];
            if (color === 6) a = to8(sample(x, y, 3));
            // A pixel matching the tRNS color key becomes transparent black (measured).
            else if (key && sample(x, y, 0) === key[0] && sample(x, y, 1) === key[1] && sample(x, y, 2) === key[2]) return 0;
        }
        return (a << 24 | r << 16 | g << 8 | b) >>> 0;
    };
    const gray = color === 0 || color === 4;
    const alpha = color === 4 || color === 6 || color === 3 || keyed;
    const format = !gray && !alpha && depth === 8 ? PixelFormat24bppRGB : PixelFormat32bppARGB;
    const bytesPer = format === PixelFormat24bppRGB ? 3 : 4;
    const stride = strideOf(width, 8 * bytesPer);
    const pixels = new Uint8Array(stride * height);
    for (let y = 0; y < height; y++)
        for (let x = 0; x < width; x++) {
            const v = argbAt(x, y), o = y * stride + x * bytesPer;
            pixels[o] = v & 0xff; pixels[o + 1] = v >>> 8 & 0xff; pixels[o + 2] = v >>> 16 & 0xff;
            if (bytesPer === 4) pixels[o + 3] = v >>> 24;
        }
    // Flags: HasAlpha whenever the result is 32bppARGB, even for opaque gray or 16-bit RGB; the
    // gray color space for gray images without alpha or a color key (measured).
    const flags = base.flags | (gray && !alpha ? ColorSpaceGray : ColorSpaceRGB) | (format === PixelFormat32bppARGB ? HasAlpha : 0);
    return { ...base, format, stride, pixels, flags, approximation: roundedGray && !keyed ? "16-bit gray PNG rounding (within 1 per channel)" : undefined };
}

// ---------------------------------------------------------------------------------- BMP
function decodeBmp(bytes, entry) {
    const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
    if (bytes.length < 26) throw fail(entry, "the BMP stream is shorter than its headers");
    const offset = view.getUint32(10, true), headerSize = view.getUint32(14, true);
    let width, height, bpp, compression = 0, used = 0, ppm = null, masks = null, topDown = false;
    if (headerSize === 12) {
        width = view.getUint16(18, true); height = view.getUint16(20, true); bpp = view.getUint16(24, true);
    } else if (headerSize >= 40) {
        width = view.getInt32(18, true); height = view.getInt32(22, true); bpp = view.getUint16(28, true);
        compression = view.getUint32(30, true); used = view.getUint32(46, true);
        ppm = [view.getInt32(38, true), view.getInt32(42, true)];
        if (height < 0) { topDown = true; height = -height; }
        // BI_BITFIELDS masks follow a 40-byte header, or sit inside a V2-V5 header at the same
        // offset (54); V3 and later headers add the alpha mask.
        if (compression === 3)
            masks = [view.getUint32(54, true), view.getUint32(58, true), view.getUint32(62, true), headerSize >= 56 ? view.getUint32(66, true) : 0];
    } else throw fail(entry, "BMP info headers of " + headerSize + " bytes are not implemented");
    if (width <= 0 || height <= 0 || ![1, 4, 8, 16, 24, 32].includes(bpp))
        throw fail(entry, "the BMP header (" + width + "x" + height + ", " + bpp + " bpp) is not implemented");
    if (![0, 1, 2, 3].includes(compression) || (compression === 1 && bpp !== 8) || (compression === 2 && bpp !== 4) ||
        (compression === 3 && bpp !== 16 && bpp !== 32))
        throw fail(entry, "BMP compression " + compression + " at " + bpp + " bpp is not implemented");
    const tableAt = 14 + headerSize + (compression === 3 && headerSize === 40 ? 12 : 0);
    const entrySize = headerSize === 12 ? 3 : 4;
    const colors = bpp <= 8 ? (used || 1 << bpp) : 0;
    const table = Uint32Array.from({ length: colors }, (_, i) => {
        const at = tableAt + entrySize * i;
        return (0xff000000 | bytes[at + 2] << 16 | bytes[at + 1] << 8 | bytes[at]) >>> 0;
    });
    // A BITMAPCOREHEADER file has no resolution; the others report theirs (measured: 3780 ppm
    // reads as 96.012 dpi).
    const dpi = ppm ? [ppm[0] * 0.0254, ppm[1] * 0.0254] : [96, 96];
    const base = { width, height, rawFormat: "bmp", dpi: dpi.map(Math.fround), flags: ReadOnly | HasRealPixelSize | (ppm ? HasRealDpi : 0) | ColorSpaceRGB };
    const fileRow = y => offset + (topDown ? y : height - 1 - y) * strideOf(width, bpp);

    if (bpp <= 8 && compression === 0) {
        // Indexed BMPs stay indexed, with their color table as an opaque palette.
        const format = bpp === 1 ? PixelFormat1bppIndexed : bpp === 4 ? PixelFormat4bppIndexed : PixelFormat8bppIndexed;
        if (bpp !== bitsOf(format)) throw fail(entry, bpp + "-bpp BMPs are not implemented");
        const stride = strideOf(width, bpp);
        const pixels = new Uint8Array(stride * height);
        for (let y = 0; y < height; y++) {
            const from = fileRow(y);
            if (from + stride > bytes.length) throw fail(entry, "the BMP pixels run past the end of the stream");
            pixels.set(bytes.subarray(from, from + stride), y * stride);
        }
        return { ...base, format, stride, pixels, palette: table };
    }
    if (compression === 1 || compression === 2) return { ...base, ...decodeRle(bytes, offset, width, height, bpp, table, entry) };
    if (bpp === 24) {
        const stride = strideOf(width, 24);
        const pixels = new Uint8Array(stride * height);
        for (let y = 0; y < height; y++) pixels.set(bytes.subarray(fileRow(y), fileRow(y) + stride), y * stride);
        return { ...base, format: PixelFormat24bppRGB, stride, pixels };
    }
    // 16 and 32 bpp: 32bppRGB, or 32bppARGB with an alpha mask (V4/V5 headers).
    const [rMask, gMask, bMask, aMask] = masks ?? (bpp === 16 ? [0x7c00, 0x03e0, 0x001f, 0] : [0xff0000, 0xff00, 0xff, 0]);
    // A mask's field widened to 8 bits by repeating its high bits (measured for 5- and 6-bit
    // fields; 8-bit fields are taken as they are). Other widths are a named error.
    const fields = [rMask, gMask, bMask, aMask].map(mask => {
        if (!mask) return null;
        const low = 31 - Math.clz32(mask & -mask), width = 32 - Math.clz32(mask >>> low);
        if (![5, 6, 8].includes(width) || ((mask >>> low) & ((mask >>> low) + 1)) !== 0)
            throw fail(entry, "BMP bit-field masks of " + width + " bits (0x" + (mask >>> 0).toString(16) + ") are not implemented");
        return { low, width };
    });
    const channel = (value, index) => {
        const field = fields[index];
        if (!field) return 0;
        const v = (value >>> field.low) & ((1 << field.width) - 1);
        return field.width === 8 ? v : (v << (8 - field.width)) | (v >>> (2 * field.width - 8));
    };
    const alpha = aMask !== 0;
    const stride = strideOf(width, 32);
    const pixels = new Uint8Array(stride * height);
    const fileStride = strideOf(width, bpp);
    for (let y = 0; y < height; y++) {
        const from = offset + (topDown ? y : height - 1 - y) * fileStride;
        for (let x = 0; x < width; x++) {
            const value = bpp === 16 ? view.getUint16(from + 2 * x, true) : view.getUint32(from + 4 * x, true);
            const o = y * stride + 4 * x;
            if (bpp === 32 && !masks) {
                // BI_RGB 32-bpp keeps all four bytes as stored.
                pixels.set(bytes.subarray(from + 4 * x, from + 4 * x + 4), o);
                continue;
            }
            pixels[o] = channel(value, 2); pixels[o + 1] = channel(value, 1); pixels[o + 2] = channel(value, 0);
            // 16-bpp files get an 0xFF fourth byte (measured); 32-bpp bitfields keep the stored one.
            pixels[o + 3] = alpha ? channel(value, 3) : bpp === 16 ? 0xff : value >>> 24;
        }
    }
    return { ...base, format: alpha ? PixelFormat32bppARGB : PixelFormat32bppRGB, stride, pixels, flags: base.flags | (alpha ? HasAlpha : 0) };
}

// RLE8 and RLE4 decode to 32bppRGB (measured). Pixels the runs skip stay 0.
function decodeRle(bytes, offset, width, height, bpp, table, entry) {
    const stride = strideOf(width, 32);
    const pixels = new Uint8Array(stride * height);
    let x = 0, y = 0, at = offset;
    const put = index => {
        if (x < width && y < height) {
            const color = table[index] ?? 0xff000000, o = (height - 1 - y) * stride + 4 * x;
            // The fourth byte stays 0 (measured).
            pixels[o] = color & 0xff; pixels[o + 1] = color >>> 8 & 0xff; pixels[o + 2] = color >>> 16 & 0xff;
        }
        x++;
    };
    for (;;) {
        if (at + 2 > bytes.length) throw fail(entry, "the RLE BMP data ends early");
        const count = bytes[at], value = bytes[at + 1];
        at += 2;
        if (count > 0) {
            for (let i = 0; i < count; i++) put(bpp === 8 ? value : i % 2 === 0 ? value >> 4 : value & 15);
            continue;
        }
        if (value === 0) { x = 0; y++; continue; }
        if (value === 1) break;
        if (value === 2) { x += bytes[at]; y += bytes[at + 1]; at += 2; continue; }
        // A literal run of `value` pixels, padded to a word.
        const literalBytes = bpp === 8 ? value : Math.ceil(value / 2);
        for (let i = 0; i < value; i++) put(bpp === 8 ? bytes[at + i] : i % 2 === 0 ? bytes[at + (i >> 1)] >> 4 : bytes[at + (i >> 1)] & 15);
        at += literalBytes + (literalBytes & 1);
    }
    return { format: PixelFormat32bppRGB, stride, pixels };
}
