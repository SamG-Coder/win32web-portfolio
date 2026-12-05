// GDI+ image decoding from streams (lane D2 of #329, decision 0146): a gdiplus-host.mjs extension
// (createGdiplusHost({ extensions: [createGdiplusCodecs] })).
//
// GdipCreateBitmapFromStream(ICM) and GdipLoadImageFromStream(ICM) decode a PNG or BMP file from a
// host memory stream (memory-streams.mjs, shlwapi!SHCreateMemStream) with image-codecs.mjs. The
// result is a GDI+ bitmap with the file's pixel format, flags, raw format, resolution and palette,
// as Windows 11 reports them (Stage 484). The ICM variants decode identically: the decoder applies
// no color profile, and files carrying color-management chunks are a named error.
//
// Decision 0207: a stream the guest implements, such as .NET's managed IStream wrapper behind
// Image.FromStream, is read through its own vtable (guest-callbacks.mjs, decision 0148), in the order Windows' GDI+
// uses (recorded in Stage 518): Seek(0, STREAM_SEEK_CUR) remembers where the format is sniffed, and the PNG and BMP
// decoders then Seek(0, STREAM_SEEK_SET) and read from offset 0. The host reads the whole stream from 0 with
// ISequentialStream::Read, picks the codec from the bytes at the remembered position and decodes from 0, so a
// stream positioned past a prefix fails with InvalidParameter as on Windows. GDI+'s Stat call and the position it
// leaves the stream at are not reproduced. GIF, JPEG, TIFF, ICO and metafiles are named errors.
//
// Win32Web: Seek's LARGE_INTEGER is one i64 argument on wasm32 (CoreCLR's [UnmanagedCallersOnly] IStream::Seek
// takes (this, i64, i32, i32)); a callbacks object with int64Arguments passes it that way.

import { decodeImage } from "./image-codecs.mjs";
import { memoryStream } from "./memory-streams.mjs";

const pageSize = 65536, readSlot = 3, seekSlot = 5; // IUnknown 0-2, ISequentialStream Read 3, Write 4, IStream Seek 5
const seekSet = 0, seekCurrent = 1;
const scratch = new WeakMap(); // guest memory -> a host page: [0] the position, [8] the read count, [16..] the chunk

// The guest IStream's whole content from offset 0, and the position it was at (where GDI+ sniffs the format).
// Seek's LARGE_INTEGER move crosses as two x86 stack words (zero here).
function readGuestStream(callbacks, memory, stream, name) {
    let page = scratch.get(memory);
    if (page === undefined) {
        page = memory.grow(1) * pageSize;
        scratch.set(memory, page);
    }
    const position = page, count = page + 8, buffer = page + 16, chunk = pageSize - 16;
    const check = (hr, what) => {
        if (hr < 0) throw Error("StandardWasm gdiplus!" + name + ": the guest IStream's " + what + " failed with HRESULT 0x" + (hr >>> 0).toString(16));
    };
    const zeroMove = callbacks.int64Arguments ? [0n] : [0, 0];
    new DataView(memory.buffer).setBigUint64(position, 0n, true);
    check(callbacks.callVtable(memory, stream, seekSlot, [...zeroMove, seekCurrent, position]), "Seek");
    const start = Number(new DataView(memory.buffer).getBigUint64(position, true));
    check(callbacks.callVtable(memory, stream, seekSlot, [...zeroMove, seekSet, 0]), "Seek");
    const parts = [];
    let total = 0;
    for (;;) {
        new DataView(memory.buffer).setUint32(count, 0, true);
        check(callbacks.callVtable(memory, stream, readSlot, [buffer, chunk, count]), "Read");
        const read = new DataView(memory.buffer).getUint32(count, true);
        if (read > chunk) throw Error("StandardWasm gdiplus!" + name + ": the guest IStream's Read reported " + read + " bytes for " + chunk);
        parts.push(new Uint8Array(memory.buffer, buffer, read).slice());
        total += read;
        if (read < chunk) break;
    }
    const bytes = new Uint8Array(total);
    let at = 0;
    for (const part of parts) { bytes.set(part, at); at += part.length; }
    return { bytes, start };
}

// The format whose signature starts at `at`: the codec GDI+ picks there.
function formatAt(bytes, at) {
    const png = [137, 80, 78, 71, 13, 10, 26, 10];
    if (bytes.length - at >= 8 && png.every((value, i) => bytes[at + i] === value)) return "png";
    if (bytes.length - at >= 2 && bytes[at] === 0x42 && bytes[at + 1] === 0x4d) return "bmp";
    return undefined;
}

export function createGdiplusCodecs(context) {
    const { entry, writeUint, approximate, callbacks, status: { Ok, InvalidParameter } } = context;
    const load = name => entry(name, (state, stream, out) => {
        if ((stream >>> 0) === 0 || (out >>> 0) === 0) return InvalidParameter;
        let bytes = memoryStream(state.memory, stream);
        if (!bytes) {
            if (!callbacks)
                throw Error("StandardWasm gdiplus!" + name + ": the IStream at 0x" + (stream >>> 0).toString(16) +
                    " is a guest object, and this GDI+ host has no guest callbacks to read it (decision 0207)");
            const guest = readGuestStream(callbacks, state.memory, stream, name);
            bytes = guest.bytes;
            // The codec chosen at the remembered position decodes from offset 0 (Stage 518's Windows trace).
            const sniffed = formatAt(bytes, guest.start);
            if (guest.start !== 0 && sniffed !== undefined && sniffed !== formatAt(bytes, 0)) return InvalidParameter;
            if (guest.start !== 0 && sniffed === undefined) bytes = bytes.subarray(guest.start);
        }
        const decoded = decodeImage(bytes, name);
        if (decoded.approximation) approximate(decoded.approximation);
        writeUint(state, name, out, context.createDecodedBitmap(state, name, decoded));
        return Ok;
    });
    return {
        GdipCreateBitmapFromStream: load("GdipCreateBitmapFromStream"),
        GdipCreateBitmapFromStreamICM: load("GdipCreateBitmapFromStreamICM"),
        GdipLoadImageFromStream: load("GdipLoadImageFromStream"),
        GdipLoadImageFromStreamICM: load("GdipLoadImageFromStreamICM")
    };
}
