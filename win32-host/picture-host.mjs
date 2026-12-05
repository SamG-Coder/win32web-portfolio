// Win32Web: oleaut32's OLE picture object (OleCreatePictureIndirect), the IPicture that WinForms' Cursor(Stream)
// and Icon/AxHost conversions use. WinForms creates an empty picture (no PICTDESC), loads a .cur or .ico file
// into it through IPersistStream::Load, and reads back the type and handle.
//
// Documented behaviour (Microsoft's IPicture and OleCreatePictureIndirect references; Wine's olepicture.c for
// the stream format), not recorded against Windows (TO RECORD):
//   - OleCreatePictureIndirect(NULL, riid, fOwn, ppv) makes an uninitialized picture (PICTYPE_UNINITIALIZED,
//     -1); with a PICTDESC it wraps the given bitmap (PICTYPE_BITMAP) or icon (PICTYPE_ICON) handle. With fOwn
//     the picture destroys its handle on its last Release.
//   - IPersistStream::Load reads the whole stream. A leading "lt\0\0" header (OleSavePictureFile) gives the
//     size of the data after it. Icon and cursor files (ICONDIR type 1 or 2) become PICTYPE_ICON: the
//     image is the 32x32 entry if there is one, else the first (Wine's choice); a cursor keeps its hotspot.
//     Other formats (BMP, GIF, JPEG, metafiles) are named errors.
//   - get_Width / get_Height report HIMETRIC units: pixels * 2540 / 96 (the 96 DPI the host's screen
//     reports to an unaware process; TO RECORD at other DPIs).
// Not implemented, so diagnosed: Render, SelectPicture, SaveAsFile, IPersistStream::Save, palettes,
// metafiles and the picture's IDispatch (IPictureDisp is answered E_NOINTERFACE, as an object without it).

const S_OK = 0, S_FALSE = 1, E_NOINTERFACE = 0x80004002 | 0, E_POINTER = 0x80004003 | 0, E_INVALIDARG = 0x80070057 | 0;
const PICTYPE_UNINITIALIZED = -1, PICTYPE_NONE = 0, PICTYPE_BITMAP = 1, PICTYPE_ICON = 3;
const IID = {
    IUnknown: "00000000-0000-0000-c000-000000000046",
    IPicture: "7bf80980-bf32-101a-8bbb-00aa00300cab",
    IPersist: "0000010c-0000-0000-c000-000000000046",
    IPersistStream: "00000109-0000-0000-c000-000000000046",
};
const CLSID_StdPicture = [0x0be35204, 0x8f91, 0x11ce, [0x9d, 0xe3, 0x00, 0xaa, 0x00, 0x4b, 0xb8, 0x51]];

// A GUID at a guest address in its text form.
function readGuid(view, at) {
    const hex = (value, digits) => (value >>> 0).toString(16).padStart(digits, "0");
    const tail = Array.from({ length: 8 }, (_, i) => hex(view.getUint8(at + 8 + i), 2)).join("");
    return `${hex(view.getUint32(at, true), 8)}-${hex(view.getUint16(at + 4, true), 4)}-${hex(view.getUint16(at + 6, true), 4)}-${tail.slice(0, 4)}-${tail.slice(4)}`;
}

// memory(): the guest memory; allocate(bytes): a guest block (never freed by the guest);
// makeFunction(signature, fn): a guest function pointer calling fn; callFunction(pointer, signature, ...args);
// registry: the launch's registry, for the icon and GDI entries.
export function createPictureHost({ memory, allocate: allocateBlock, makeFunction, callFunction, registry }) {
    // A block the guest never frees. Address 0 would be the start of the guest's memory, never a block: refuse it.
    const allocate = bytes => {
        const address = allocateBlock(bytes) >>> 0;
        if (!address) throw Error("StandardWasm oleaut32 IPicture: the launch could not allocate " + bytes + " bytes");
        return address;
    };
    const view = () => new DataView(memory().buffer);
    const pictures = new Map(); // object address -> picture state
    const fail = what => Error("StandardWasm oleaut32 IPicture: " + what + " is not implemented by this host");
    const state = () => ({ memory: memory(), system: 0 });

    // A small allocator over guest blocks: freed object blocks are reused for the next picture.
    const freeBlocks = [];
    const objectBytes = 8; // two interface pointers: IPicture at +0, IPersistStream at +4

    // The vtables, made once. Every method receives `this` (an interface pointer) first.
    let vtables = null;
    function makeVtables() {
        const pictureOf = self => pictures.get(self >>> 0) ?? pictures.get((self - 4) >>> 0);
        const common = (offset) => [
            ["stdcall:i32(p32,p32,p32)", (self, riid, out) => queryInterface(pictureOf(self), riid, out)],
            ["stdcall:u32(p32)", self => ++pictureOf(self).references],
            ["stdcall:u32(p32)", self => release(pictureOf(self))],
        ];
        const write32 = (out, value) => { if (!out) return E_POINTER; view().setInt32(out >>> 0, value, true); return S_OK; };
        const picture = [
            ...common(0),
            ["stdcall:i32(p32,p32)", (self, out) => write32(out, pictureOf(self).handle)],                       // get_Handle
            ["stdcall:i32(p32,p32)", (self, out) => write32(out, 0)],                                            // get_hPal
            ["stdcall:i32(p32,p32)", (self, out) => { if (!out) return E_POINTER; view().setInt16(out >>> 0, pictureOf(self).type, true); return S_OK; }], // get_Type
            ["stdcall:i32(p32,p32)", (self, out) => write32(out, himetric(pictureOf(self).size[0]))],           // get_Width
            ["stdcall:i32(p32,p32)", (self, out) => write32(out, himetric(pictureOf(self).size[1]))],           // get_Height
            ["stdcall:i32(p32,p32,i32,i32,i32,i32,i32,i32,i32,i32,p32)", () => { throw fail("Render"); }],
            ["stdcall:i32(p32,u32)", () => { throw fail("set_hPal (palettes)"); }],
            ["stdcall:i32(p32,p32)", (self, out) => write32(out, 0)],                                            // get_CurDC
            ["stdcall:i32(p32,p32,p32,p32)", () => { throw fail("SelectPicture"); }],
            ["stdcall:i32(p32,p32)", (self, out) => write32(out, pictureOf(self).keepOriginal ? 1 : 0)],         // get_KeepOriginalFormat
            ["stdcall:i32(p32,i32)", (self, keep) => { pictureOf(self).keepOriginal = keep !== 0; return S_OK; }],
            ["stdcall:i32(p32)", () => S_OK],                                                                      // PictureChanged
            ["stdcall:i32(p32,p32,i32,p32)", () => { throw fail("SaveAsFile"); }],
            ["stdcall:i32(p32,p32)", (self, out) => write32(out, 0)],                                            // get_Attributes
        ];
        const persist = [
            ...common(4),
            ["stdcall:i32(p32,p32)", (self, out) => {                                                            // GetClassID
                if (!out) return E_POINTER;
                const data = view(), at = out >>> 0;
                data.setUint32(at, CLSID_StdPicture[0], true); data.setUint16(at + 4, CLSID_StdPicture[1], true);
                data.setUint16(at + 6, CLSID_StdPicture[2], true); CLSID_StdPicture[3].forEach((b, i) => data.setUint8(at + 8 + i, b));
                return S_OK;
            }],
            ["stdcall:i32(p32)", () => S_FALSE],                                                                   // IsDirty
            ["stdcall:i32(p32,p32)", (self, stream) => load(pictureOf(self), stream)],                          // Load
            ["stdcall:i32(p32,p32,i32)", () => { throw fail("IPersistStream::Save"); }],
            ["stdcall:i32(p32,p32)", () => { throw fail("IPersistStream::GetSizeMax"); }],
        ];
        const build = methods => {
            const table = allocate(4 * methods.length);
            methods.forEach(([signature, fn], i) => view().setUint32(table + 4 * i, makeFunction(signature, fn), true));
            return table;
        };
        return { picture: build(picture), persist: build(persist) };
    }

    const himetric = pixels => Math.round(pixels * 2540 / 96);

    function queryInterface(picture, riid, out) {
        if (!out) return E_POINTER;
        if (!picture || !riid) return E_INVALIDARG;
        const iid = readGuid(view(), riid >>> 0);
        let pointer = 0;
        if (iid === IID.IUnknown || iid === IID.IPicture) pointer = picture.address;
        else if (iid === IID.IPersist || iid === IID.IPersistStream) pointer = picture.address + 4;
        view().setUint32(out >>> 0, pointer, true);
        if (!pointer) return E_NOINTERFACE;
        picture.references++;
        return S_OK;
    }

    function release(picture) {
        if (!picture) return 0;
        const left = --picture.references;
        if (left > 0) return left;
        if (picture.own && picture.handle) {
            if (picture.type === PICTYPE_ICON) registry["user32!DestroyIcon"](state(), picture.handle);
            else if (picture.type === PICTYPE_BITMAP) registry["gdi32!DeleteObject"](state(), picture.handle);
        }
        pictures.delete(picture.address);
        freeBlocks.push(picture.address);
        return 0;
    }

    // The whole stream from its current position, through IStream::Read (vtable slot 3) into a scratch block.
    // How much each Read delivered is measured with IStream::Seek(0, STREAM_SEEK_CUR) (slot 5) before and after,
    // not taken from pcbRead (both are what the stream reports; the position also covers a stream that leaves
    // pcbRead unwritten, as Windows allows only for a NULL pcbRead).
    function readStream(stream) {
        const chunk = 0x10000, scratch = readScratch ||= allocate(chunk + 16);
        const method = slot => view().getUint32(view().getUint32(stream >>> 0, true) + 4 * slot, true);
        const position = () => {
            const result = callFunction(method(5), "stdcall:i32(p32,i64,u32,p32)", stream >>> 0, 0n, 1, scratch + 8) | 0;
            if (result < 0) throw Error("StandardWasm oleaut32 IPicture: IStream::Seek failed with HRESULT 0x" + (result >>> 0).toString(16));
            return Number(view().getBigUint64(scratch + 8, true));
        };
        const parts = [];
        for (;;) {
            const before = position();
            view().setUint32(scratch, 0, true);
            const result = callFunction(method(3), "stdcall:i32(p32,p32,u32,p32)", stream >>> 0, scratch + 16, chunk, scratch) | 0;
            if (result < 0) throw Error("StandardWasm oleaut32 IPicture: IStream::Read failed with HRESULT 0x" + (result >>> 0).toString(16));
            const count = Math.max(0, Math.min(chunk, position() - before));
            if (count) parts.push(new Uint8Array(memory().buffer, scratch + 16, count).slice());
            if (count < chunk || result === S_FALSE) break;
        }
        const bytes = new Uint8Array(parts.reduce((sum, part) => sum + part.length, 0));
        let at = 0;
        for (const part of parts) { bytes.set(part, at); at += part.length; }
        return bytes;
    }
    let readScratch = 0, infoScratch = 0;

    // IPersistStream::Load: an icon or cursor file becomes the picture's icon.
    function load(picture, stream) {
        if (!stream) return E_POINTER;
        let bytes = readStream(stream);
        let data = new DataView(bytes.buffer);
        if (bytes.length >= 8 && data.getUint32(0, true) === 0x0000746c) { // "lt\0\0" and the data's size
            const size = data.getUint32(4, true);
            bytes = bytes.slice(8, 8 + size);
            data = new DataView(bytes.buffer);
        }
        if (bytes.length < 6) throw fail("loading a picture stream of " + bytes.length + " bytes");
        const kind = data.getUint16(2, true);
        if (data.getUint16(0, true) !== 0 || (kind !== 1 && kind !== 2)) {
            const signature = Array.from(bytes.slice(0, 4), b => b.toString(16).padStart(2, "0")).join(" ");
            throw fail("loading pictures other than icons and cursors (stream starts " + signature + ")");
        }
        const count = data.getUint16(4, true);
        if (!count || bytes.length < 6 + 16 * count) throw fail("loading an icon file without entries");
        const entries = Array.from({ length: count }, (_, i) => {
            const at = 6 + 16 * i;
            return { width: data.getUint8(at) || 256, height: data.getUint8(at + 1) || 256, hotspot: [data.getUint16(at + 4, true), data.getUint16(at + 6, true)],
                size: data.getUint32(at + 8, true), offset: data.getUint32(at + 12, true) };
        });
        const entry = entries.find(e => e.width === 32 && e.height === 32) ?? entries[0];
        if (entry.offset + entry.size > bytes.length) throw fail("loading a truncated icon file");
        const image = bytes.slice(entry.offset, entry.offset + entry.size);
        if (image.length >= 8 && image[0] === 0x89 && image[1] === 0x50) throw fail("loading PNG-compressed icon images");
        // CreateIconFromResourceEx wants a cursor image after its hotspot (two WORDs).
        const resource = kind === 2 ? new Uint8Array(4 + image.length) : image;
        if (kind === 2) { new DataView(resource.buffer).setUint16(0, entry.hotspot[0], true); new DataView(resource.buffer).setUint16(2, entry.hotspot[1], true); resource.set(image, 4); }
        const block = allocate(resource.length);
        new Uint8Array(memory().buffer, block, resource.length).set(resource);
        const handle = registry["user32!CreateIconFromResourceEx"](state(), block, resource.length, kind === 1 ? 1 : 0, 0x00030000, 0, 0, 0);
        if (!handle) throw Error("StandardWasm oleaut32 IPicture: CreateIconFromResourceEx refused the stream's image");
        if (picture.own && picture.type === PICTYPE_ICON && picture.handle) registry["user32!DestroyIcon"](state(), picture.handle); // the previous icon
        picture.type = PICTYPE_ICON;
        picture.handle = handle;
        picture.size = [entry.width, entry.height];
        return S_OK;
    }

    function createPicture(type, handle, size, own) {
        vtables ??= makeVtables();
        const address = freeBlocks.pop() ?? allocate(objectBytes);
        view().setUint32(address, vtables.picture, true);
        view().setUint32(address + 4, vtables.persist, true);
        const picture = { address, type, handle, size, own, references: 0, keepOriginal: true };
        pictures.set(address, picture);
        return picture;
    }

    return {
        // OleCreatePictureIndirect(PICTDESC*, REFIID, BOOL fOwn, void** ppv).
        "oleaut32!OleCreatePictureIndirect"(_state, description, riid, own, out) {
            if (!out) return E_POINTER;
            let picture;
            if (!description) picture = createPicture(PICTYPE_UNINITIALIZED, 0, [0, 0], own !== 0);
            else {
                const data = view(), at = description >>> 0;
                const type = data.getUint32(at + 4, true), handle = data.getUint32(at + 8, true);
                if (type === PICTYPE_NONE) picture = createPicture(PICTYPE_NONE, 0, [0, 0], own !== 0);
                else if (type === PICTYPE_ICON) {
                    const sizes = iconSize(handle);
                    picture = createPicture(PICTYPE_ICON, handle, sizes, own !== 0);
                } else if (type === PICTYPE_BITMAP) {
                    const sizes = bitmapSize(handle);
                    picture = createPicture(PICTYPE_BITMAP, handle, sizes, own !== 0);
                } else throw fail("OleCreatePictureIndirect for picture type " + type + " (metafiles)");
            }
            const result = queryInterface(picture, riid, out);
            if (result !== S_OK) { picture.references = 1; release(picture); }
            return result;
        }
    };

    // An icon's pixel size, from GetIconInfo's mask bitmap.
    function iconSize(handle) {
        const info = infoScratch ||= allocate(48);
        if (!registry["user32!GetIconInfo"](state(), handle, info)) throw Error("StandardWasm oleaut32 IPicture: the PICTDESC icon is not an icon");
        const mask = view().getUint32(info + 12, true), color = view().getUint32(info + 16, true);
        const size = bitmapSize(mask);
        if (!color) size[1] /= 2; // a monochrome icon's mask holds both halves
        registry["gdi32!DeleteObject"](state(), mask);
        if (color) registry["gdi32!DeleteObject"](state(), color);
        return size;
    }
    function bitmapSize(handle) {
        const info = (infoScratch ||= allocate(48)) + 24; // BITMAP { bmType, bmWidth, bmHeight, ... }
        if (!registry["gdi32!GetObjectW"](state(), handle, 24, info)) throw Error("StandardWasm oleaut32 IPicture: the PICTDESC bitmap is not a bitmap");
        return [view().getInt32(info + 4, true), view().getInt32(info + 8, true)];
    }
}
