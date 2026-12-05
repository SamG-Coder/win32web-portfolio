// Win32Web: the Windows clipboard of one launch, its global memory, and the OLE clipboard over it.
//
// Three cohesive parts, each a section below:
//  1. KERNEL32 global memory (GlobalAlloc, GlobalLock, GlobalUnlock, GlobalSize, GlobalReAlloc, GlobalFree): the
//     clipboard's data handles. A small first-fit heap carves the blocks out of pages the launch's memory grows.
//  2. USER32's clipboard (OpenClipboard ... AddClipboardFormatListener), kept inside the launch.
//  3. OLE32's clipboard (OleSetClipboard, OleGetClipboard, OleFlushClipboard, OleIsCurrentClipboard, ReleaseStgMedium),
//     which WinForms' Clipboard class uses: it renders a guest IDataObject into the USER32 clipboard, and answers
//     OleGetClipboard with a host IDataObject that reads the USER32 clipboard.
//
// Documented behaviour (Microsoft's clipboard and OLE references), Wine (dlls/user32, server/clipboard.c, ole32/clipboard.c)
// where Microsoft is silent. Win32Web, TO RECORD against Windows: the initial sequence number (0 here); the exact points
// the sequence number moves (here: each EmptyClipboard and each SetClipboardData, as Wine's server does); the order
// EnumClipboardFormats reports synthesized formats in (here the formats as set, then CF_LOCALE, CF_TEXT, CF_OEMTEXT,
// CF_UNICODETEXT as Windows commonly lists them); GlobalUnlock's answer for a GMEM_FIXED block (TRUE, as Wine).
//
// Invariants:
//  - The clipboard holds one entry per format: { handle } (the system owns the handle and frees it when the clipboard is
//    emptied), { delayed: true } (the owner renders it on demand, WM_RENDERFORMAT), or { ole: true } (OLE's clipboard
//    renders it from the guest IDataObject on demand).
//  - Text synthesis: CF_UNICODETEXT, CF_TEXT and CF_OEMTEXT each stand for the others when absent; a synthesized format is
//    rendered on first request from the best present source (Unicode first) and then kept until the clipboard empties.
//    CF_LOCALE (the input language when the text was placed: the launch's US layout, 0x0409) is synthesized with them.
//    CF_TEXT uses the launch's ANSI code page and CF_OEMTEXT its OEM code page (code-page-host.mjs: both UTF-8).
//  - One thread: "another window has the clipboard open" is the only way OpenClipboard can fail besides a bad HWND.
//
// Not modelled, so diagnosed by name: GDI clipboard formats (CF_BITMAP, CF_PALETTE, CF_ENHMETAFILE, CF_METAFILEPICT,
// CF_DSP*, CF_GDIOBJFIRST..LAST) and OLE media other than TYMED_HGLOBAL (Clipboard.SetImage, file drops as streams);
// SetClipboardData while the clipboard is open with no window and was emptied (Microsoft documents a failure, Wine and
// common practice succeed); rendering a delayed format after its owner was destroyed (WM_RENDERALLFORMATS); the OLE
// clipboard window's handle (GetClipboardOwner while OLE owns the clipboard). Differences that are documented here and
// not diagnosed: registered clipboard formats are numbered on their own from 0xC000 (Windows shares the user atom table
// with RegisterWindowMessageW, so a name gets the same number from both); OLE's private formats ("DataObject", "Ole
// Private Data") are not placed on the clipboard; OleSetClipboard does not report CO_E_NOTINITIALIZED (OleInitialize's
// count lives in ole-host.mjs).
//
// The browser's system clipboard. Written: when CloseClipboard ends a change and CF_UNICODETEXT is present as data (not
// delayed), its text is passed to navigator.clipboard.writeText, without waiting and ignoring a refusal (the page may lack
// focus or permission). Read only when the user pastes: the browser's paste event carries its text without a permission
// prompt, and keyboard-input.mjs offers it (offerBrowserClipboardText) just before the app retrieves the paste key. Text
// that differs from the launch's clipboard text replaces the clipboard as another process's copy would (the owner gets
// WM_DESTROYCLIPBOARD, the new owner is no window, listeners get WM_CLIPBOARDUPDATE); the same text leaves the launch's
// clipboard and its other formats alone. Line breaks compare and arrive as CR LF.
import { threadMessageQueue } from "./window-messages.mjs";
import { usKeyboardLayout } from "./keyboard-layout.mjs";
import { createCodePageRegistry } from "./code-page-host.mjs";

const pageBytes = 65536;

// ------------------------------------------------------------------ 1. global memory
const GMEM_MOVEABLE = 0x2, GMEM_ZEROINIT = 0x40, GMEM_MODIFY = 0x80, GMEM_VALID_FLAGS = 0x7f72;
const ERROR_INVALID_HANDLE = 6, ERROR_NOT_ENOUGH_MEMORY = 8, ERROR_INVALID_PARAMETER = 87, ERROR_NOT_LOCKED = 158;

// First-fit heap over whole pages from memory.grow; blocks are 8-byte aligned. Freed blocks coalesce with neighbours.
function createGuestHeap() {
    const free = [];          // [address, bytes], sorted by address
    const blocks = new Map(); // address -> bytes
    function insertFree(address, bytes) {
        let i = 0;
        while (i < free.length && free[i][0] < address) i++;
        free.splice(i, 0, [address, bytes]);
        if (i + 1 < free.length && free[i][0] + free[i][1] === free[i + 1][0]) { free[i][1] += free[i + 1][1]; free.splice(i + 1, 1); }
        if (i > 0 && free[i - 1][0] + free[i - 1][1] === free[i][0]) { free[i - 1][1] += free[i][1]; free.splice(i, 1); }
    }
    return {
        allocate(memory, requested) {
            const bytes = Math.max(8, (requested + 7) & ~7);
            for (let pass = 0; pass < 2; pass++) {
                const i = free.findIndex(([, size]) => size >= bytes);
                if (i >= 0) {
                    const [address, size] = free[i];
                    if (size === bytes) free.splice(i, 1); else free[i] = [address + bytes, size - bytes];
                    blocks.set(address, bytes);
                    return address;
                }
                const pages = Math.ceil(bytes / pageBytes);
                insertFree(memory.grow(pages) * pageBytes, pages * pageBytes);
            }
            throw Error("StandardWasm kernel32: the global heap could not grow");
        },
        release(address) {
            const bytes = blocks.get(address);
            if (bytes === undefined) throw Error("StandardWasm kernel32: freeing 0x" + address.toString(16) + ", not a heap block");
            blocks.delete(address);
            insertFree(address, bytes);
        },
        capacity: address => blocks.get(address) ?? 0,
    };
}

// GlobalAlloc's handles: a GMEM_FIXED block's handle is its pointer (8-aligned); a GMEM_MOVEABLE block's handle is the
// address of a heap slot holding the block's pointer (4 mod 8, so the two never collide), as Windows' handle table does
// (dereferencing a moveable HGLOBAL gives its data pointer). A moveable block of 0 bytes is discarded: pointer 0.
export function createGlobalMemory() {
    const heap = createGuestHeap();
    const records = new Map(); // handle -> { pointer, size, moveable, locks, slot }
    const memoryOf = state => {
        if (!(state.memory instanceof WebAssembly.Memory)) throw Error("StandardWasm kernel32: global memory needs the launch's state.memory");
        return state.memory;
    };
    const fail = (state, error, value = 0) => { state.system = error; return value; };
    function allocate(state, flags, bytes) {
        const memory = memoryOf(state);
        const size = bytes >>> 0;
        const pointer = size || !(flags & GMEM_MOVEABLE) ? heap.allocate(memory, size) : 0;
        if (pointer && (flags & GMEM_ZEROINIT)) new Uint8Array(memory.buffer).fill(0, pointer, pointer + Math.max(size, 8));
        if (!(flags & GMEM_MOVEABLE)) {
            records.set(pointer, { pointer, size, moveable: false, locks: 0, slot: 0 });
            return pointer;
        }
        const slot = heap.allocate(memory, 8), handle = slot + 4;
        new DataView(memory.buffer).setUint32(handle, pointer, true);
        records.set(handle, { pointer, size, moveable: true, locks: 0, slot });
        return handle;
    }
    const api = {
        allocate,
        // The record of a handle, or undefined.
        record: handle => records.get(handle >>> 0),
        bytes: (state, handle) => {
            const record = records.get(handle >>> 0);
            return record?.pointer ? new Uint8Array(memoryOf(state).buffer, record.pointer, record.size) : new Uint8Array(0);
        },
        free(state, handle) {
            const record = records.get(handle >>> 0);
            if (!record) return false;
            records.delete(handle >>> 0);
            if (record.pointer) heap.release(record.pointer);
            if (record.slot) heap.release(record.slot);
            return true;
        },
    };
    api.registry = {
        "kernel32!GlobalAlloc": (state, flags, bytes) => {
            if ((flags >>> 0) & ~GMEM_VALID_FLAGS) return fail(state, ERROR_INVALID_PARAMETER);
            return allocate(state, flags >>> 0, bytes);
        },
        "kernel32!GlobalLock": (state, handle) => {
            const record = records.get(handle >>> 0);
            if (!record) return fail(state, ERROR_INVALID_HANDLE);
            if (record.moveable && record.pointer && record.locks < 0xff) record.locks++;
            return record.pointer;
        },
        // Nonzero while still locked; 0 with NO_ERROR once unlocked; 0 with ERROR_NOT_LOCKED when it was not locked.
        "kernel32!GlobalUnlock": (state, handle) => {
            const record = records.get(handle >>> 0);
            if (!record) return fail(state, ERROR_INVALID_HANDLE);
            if (!record.moveable) return 1;
            if (record.locks === 0) return fail(state, ERROR_NOT_LOCKED);
            if (--record.locks > 0) return 1;
            return fail(state, 0);
        },
        "kernel32!GlobalSize": (state, handle) => {
            const record = records.get(handle >>> 0);
            if (!record) return fail(state, ERROR_INVALID_HANDLE);
            return record.size;
        },
        // NULL on success (and for NULL); the handle itself on failure.
        "kernel32!GlobalFree": (state, handle) => {
            if ((handle >>> 0) === 0) return 0;
            return api.free(state, handle) ? 0 : fail(state, ERROR_INVALID_HANDLE, handle);
        },
        "kernel32!GlobalReAlloc": (state, handle, bytes, flags) => {
            const record = records.get(handle >>> 0), memory = memoryOf(state);
            if (!record) return fail(state, ERROR_INVALID_HANDLE);
            if (flags & GMEM_MODIFY) throw Error("StandardWasm kernel32!GlobalReAlloc: GMEM_MODIFY (changing a block's flags) is not implemented");
            const size = bytes >>> 0;
            if (record.moveable && record.locks) throw Error("StandardWasm kernel32!GlobalReAlloc: resizing a locked moveable block is not implemented");
            if (record.pointer && size <= heap.capacity(record.pointer) && size !== 0) {
                if ((flags & GMEM_ZEROINIT) && size > record.size) new Uint8Array(memory.buffer).fill(0, record.pointer + record.size, record.pointer + size);
                record.size = size;
                return handle;
            }
            if (!record.moveable && !(flags & GMEM_MOVEABLE)) return fail(state, ERROR_NOT_ENOUGH_MEMORY);
            const pointer = size || !record.moveable ? heap.allocate(memory, size) : 0;
            const heapBytes = new Uint8Array(memory.buffer);
            if (pointer && record.pointer) heapBytes.copyWithin(pointer, record.pointer, record.pointer + Math.min(record.size, size));
            if (pointer && (flags & GMEM_ZEROINIT) && size > record.size) heapBytes.fill(0, pointer + record.size, pointer + size);
            if (record.pointer) heap.release(record.pointer);
            record.pointer = pointer;
            record.size = size;
            if (record.moveable) { new DataView(memory.buffer).setUint32(handle >>> 0, pointer, true); return handle; }
            records.delete(handle >>> 0);
            records.set(pointer, record);
            return pointer;
        },
    };
    return api;
}

// ------------------------------------------------------------------ 2. the USER32 clipboard
const CF_TEXT = 1, CF_BITMAP = 2, CF_METAFILEPICT = 3, CF_OEMTEXT = 7, CF_PALETTE = 9, CF_UNICODETEXT = 13, CF_ENHMETAFILE = 14,
    CF_LOCALE = 16, CF_OWNERDISPLAY = 0x80, CF_DSPTEXT = 0x81, CF_DSPENHMETAFILE = 0x8e, CF_GDIOBJFIRST = 0x300, CF_GDIOBJLAST = 0x3ff;
const WM_RENDERFORMAT = 0x0305, WM_DESTROYCLIPBOARD = 0x0307, WM_CLIPBOARDUPDATE = 0x031d;
const ERROR_ACCESS_DENIED = 5, ERROR_INVALID_WINDOW_HANDLE = 1400, ERROR_CLIPBOARD_NOT_OPEN = 1418, ERROR_INSUFFICIENT_BUFFER = 122;
const textFormats = [CF_UNICODETEXT, CF_TEXT, CF_OEMTEXT];
const firstRegisteredFormat = 0xc000, lastRegisteredFormat = 0xffff;
const gdiFormat = format => format === CF_BITMAP || format === CF_METAFILEPICT || format === CF_PALETTE || format === CF_ENHMETAFILE ||
    (format >= CF_DSPTEXT && format <= CF_DSPENHMETAFILE) || format === CF_OWNERDISPLAY || (format >= CF_GDIOBJFIRST && format <= CF_GDIOBJLAST);
// OLE's clipboard window owns the clipboard while it holds a guest IDataObject (it is not a modelled window).
const oleOwner = Symbol("OLE clipboard window");

// Line breaks as Windows text has them: CR LF.
const toCrLf = text => text.replace(/\r?\n/g, "\r\n");
// The browser clipboard importer of each launch (keyed by its window manager), for keyboard-input.mjs.
const browserImporters = new WeakMap();
// Offers the browser clipboard's text to a launch's clipboard. Answers whether the clipboard changed. Runs inside input
// retrieval (a guest import), since replacing the clipboard may send WM_DESTROYCLIPBOARD or render a delayed format.
export function offerBrowserClipboardText(windows, text) {
    return browserImporters.get(windows)?.(text) ?? false;
}

export function createClipboard({ windows, global = createGlobalMemory(), mirror = globalThis.navigator?.clipboard } = {}) {
    const codePages = createCodePageRegistry();
    const failNamed = problem => Error("StandardWasm user32 clipboard: " + problem);
    const fail = (state, error, value = 0) => { state.system = error; return value; };
    const clipboard = {
        open: false, openWindow: 0, owner: 0, ownerEmptied: false,
        formats: new Map(),     // format -> { handle } | { delayed } | { ole }, in the order set
        synthesized: new Map(), // text format -> handle, rendered on demand
        sequence: 0, changedSinceOpen: false,
        listeners: new Set(),
        registered: new Map(),  // lower-cased name -> format
        names: new Map(),       // format -> name as first registered
        nextFormat: firstRegisteredFormat,
        ole: null,              // { renderer(state, format) -> handle|0, release() } while OLE owns the formats
    };
    const hasWindow = hwnd => (hwnd >>> 0) !== 0 && windows?.hasWindow(hwnd >>> 0);
    const send = (hwnd, message, wparam, lparam) => windows.dispatchWindowMessage(hwnd >>> 0, message, wparam, lparam);

    // Every format a reader can ask for: the formats set, then text synthesis.
    function availableFormats() {
        const list = [...clipboard.formats.keys()];
        const text = textFormats.find(format => clipboard.formats.has(format));
        if (text !== undefined) {
            if (!clipboard.formats.has(CF_LOCALE)) list.push(CF_LOCALE);
            for (const format of [CF_TEXT, CF_OEMTEXT, CF_UNICODETEXT]) if (!clipboard.formats.has(format)) list.push(format);
        }
        return list;
    }
    // The system frees the data it owns; a private format's handle (CF_PRIVATEFIRST..LAST) is the owner's to free on
    // WM_DESTROYCLIPBOARD (documented).
    function releaseData(state, format, entry) {
        if (entry?.handle && !(format >= 0x200 && format <= 0x2ff)) global.free(state, entry.handle);
    }
    function emptyFormats(state) {
        for (const [format, entry] of clipboard.formats) releaseData(state, format, entry);
        for (const handle of clipboard.synthesized.values()) global.free(state, handle);
        clipboard.formats.clear();
        clipboard.synthesized.clear();
        if (clipboard.ole) { const ole = clipboard.ole; clipboard.ole = null; ole.release(); }
    }
    function changed() {
        clipboard.sequence = (clipboard.sequence + 1) >>> 0;
        clipboard.changedSinceOpen = true;
    }

    // The data of a format as a handle, rendering a delayed format through its owner (WM_RENDERFORMAT, which answers
    // with SetClipboardData while the clipboard stays open) or OLE, and synthesizing text. 0 when unavailable.
    function dataOf(state, format) {
        const entry = clipboard.formats.get(format);
        if (entry?.handle) return entry.handle;
        if (entry?.delayed) {
            if (!hasWindow(clipboard.owner))
                throw failNamed("rendering format " + format + " after its owner was destroyed (WM_RENDERALLFORMATS) is not implemented");
            entry.rendering = true;
            try { send(clipboard.owner, WM_RENDERFORMAT, format, 0); } finally { entry.rendering = false; }
            return clipboard.formats.get(format)?.handle ?? 0;
        }
        if (entry?.ole) {
            const handle = clipboard.ole.render(state, format);
            if (handle) clipboard.formats.set(format, { handle });
            return handle;
        }
        if (clipboard.synthesized.has(format)) return clipboard.synthesized.get(format);
        if (format !== CF_LOCALE && !textFormats.includes(format)) return 0;
        const source = textFormats.find(candidate => clipboard.formats.has(candidate));
        if (source === undefined) return 0;
        let handle;
        if (format === CF_LOCALE) {
            handle = global.allocate(state, GMEM_MOVEABLE, 4);
            new DataView(state.memory.buffer).setUint32(global.record(handle).pointer, usKeyboardLayout & 0xffff, true);
        } else {
            const text = textOf(state, dataOf(state, source), source);
            if (text === null) return 0;
            handle = textHandle(state, text, format);
        }
        clipboard.synthesized.set(format, handle);
        return handle;
    }
    // The text in a text format's handle, up to its terminator (or the block's end).
    function textOf(state, handle, format) {
        if (!handle) return null;
        const bytes = global.bytes(state, handle);
        if (format === CF_UNICODETEXT) {
            let text = "";
            for (let i = 0; i + 1 < bytes.length; i += 2) {
                const unit = bytes[i] | bytes[i + 1] << 8;
                if (!unit) break;
                text += String.fromCharCode(unit);
            }
            return text;
        }
        let end = bytes.indexOf(0);
        if (end < 0) end = bytes.length;
        if (end === 0) return "";
        // MultiByteToWideChar with CP_ACP (CF_TEXT) or CP_OEMCP (CF_OEMTEXT), through scratch at the block itself.
        return withScratch(state, 2 * end + 2, scratch => {
            const pointer = global.record(handle).pointer;
            const count = codePages["kernel32!MultiByteToWideChar"](state, format === CF_TEXT ? 0 : 1, 0, pointer, end, scratch, end + 1);
            const view = new DataView(state.memory.buffer);
            let text = "";
            for (let i = 0; i < count; i++) text += String.fromCharCode(view.getUint16(scratch + 2 * i, true));
            return text;
        });
    }
    function textHandle(state, text, format) {
        if (format === CF_UNICODETEXT) {
            const handle = global.allocate(state, GMEM_MOVEABLE, 2 * text.length + 2);
            const view = new DataView(state.memory.buffer), at = global.record(handle).pointer;
            for (let i = 0; i < text.length; i++) view.setUint16(at + 2 * i, text.charCodeAt(i), true);
            view.setUint16(at + 2 * text.length, 0, true);
            return handle;
        }
        return withScratch(state, 2 * text.length + 2, scratch => {
            const view = new DataView(state.memory.buffer);
            for (let i = 0; i < text.length; i++) view.setUint16(scratch + 2 * i, text.charCodeAt(i), true);
            const page = format === CF_TEXT ? 0 : 1;
            const count = text.length ? codePages["kernel32!WideCharToMultiByte"](state, page, 0, scratch, text.length, 0, 0, 0, 0) : 0;
            const handle = global.allocate(state, GMEM_MOVEABLE, count + 1);
            const at = global.record(handle).pointer;
            if (count) codePages["kernel32!WideCharToMultiByte"](state, page, 0, scratch, text.length, at, count, 0, 0);
            new Uint8Array(state.memory.buffer)[at + count] = 0;
            return handle;
        });
    }
    function withScratch(state, bytes, body) {
        const handle = global.allocate(state, 0, bytes);
        try { return body(handle); } finally { global.free(state, handle); }
    }
    const readName = (state, pointer) => {
        const view = new DataView(state.memory.buffer);
        let name = "";
        for (let at = pointer >>> 0; ; at += 2) {
            const unit = view.getUint16(at, true);
            if (!unit) break;
            name += String.fromCharCode(unit);
            if (name.length > 255) break;
        }
        return name;
    };

    function mirrorText(state) {
        const entry = clipboard.formats.get(CF_UNICODETEXT);
        if (!entry?.handle || typeof mirror?.writeText !== "function") return;
        const text = textOf(state, entry.handle, CF_UNICODETEXT);
        try { mirror.writeText(text).catch(() => {}); } catch { /* no browser clipboard: the launch's clipboard is unaffected */ }
    }

    function importBrowserText(text) {
        // The app has the clipboard open: another process would wait for it, so this paste uses what the launch has.
        if (clipboard.open || typeof text !== "string") return false;
        const memory = windows?.guestMemory?.();
        if (!memory) return false;
        const state = { memory };
        const windowsText = toCrLf(text);
        const source = textFormats.find(format => clipboard.formats.has(format));
        if (source !== undefined) {
            const current = textOf(state, dataOf(state, source), source);
            if (current !== null && toCrLf(current) === windowsText) return false;
        }
        const previous = clipboard.owner;
        if (previous && previous !== oleOwner && hasWindow(previous)) send(previous, WM_DESTROYCLIPBOARD, 0, 0);
        emptyFormats(state);
        clipboard.owner = 0;
        clipboard.ownerEmptied = false;
        clipboard.formats.set(CF_UNICODETEXT, { handle: textHandle(state, windowsText, CF_UNICODETEXT) });
        changed();
        clipboard.changedSinceOpen = false;
        const queue = threadMessageQueue(windows);
        for (const hwnd of [...clipboard.listeners]) {
            if (hasWindow(hwnd)) queue.post(hwnd, WM_CLIPBOARDUPDATE, 0, 0);
            else clipboard.listeners.delete(hwnd);
        }
        return true;
    }
    if (windows) browserImporters.set(windows, importBrowserText);

    const registry = {
        "user32!OpenClipboard": (state, hwnd) => {
            hwnd >>>= 0;
            if (hwnd && !hasWindow(hwnd)) return fail(state, ERROR_INVALID_WINDOW_HANDLE);
            if (clipboard.open && clipboard.openWindow !== hwnd) return fail(state, ERROR_ACCESS_DENIED);
            if (!clipboard.open) clipboard.changedSinceOpen = false;
            clipboard.open = true;
            clipboard.openWindow = hwnd;
            clipboard.ownerEmptied = false;
            return 1;
        },
        // Ends a change: listeners get WM_CLIPBOARDUPDATE (posted), and the browser's clipboard gets the text.
        "user32!CloseClipboard": state => {
            if (!clipboard.open) return fail(state, ERROR_CLIPBOARD_NOT_OPEN);
            clipboard.open = false;
            clipboard.openWindow = 0;
            if (clipboard.changedSinceOpen) {
                clipboard.changedSinceOpen = false;
                const queue = threadMessageQueue(windows);
                for (const hwnd of [...clipboard.listeners]) {
                    if (hasWindow(hwnd)) queue.post(hwnd, WM_CLIPBOARDUPDATE, 0, 0);
                    else clipboard.listeners.delete(hwnd);
                }
                mirrorText(state);
            }
            return 1;
        },
        // The previous owner gets WM_DESTROYCLIPBOARD; the window that opened the clipboard becomes the owner.
        "user32!EmptyClipboard": state => {
            if (!clipboard.open) return fail(state, ERROR_CLIPBOARD_NOT_OPEN);
            const previous = clipboard.owner;
            if (previous && previous !== oleOwner && hasWindow(previous)) send(previous, WM_DESTROYCLIPBOARD, 0, 0);
            emptyFormats(state);
            clipboard.owner = clipboard.openWindow;
            clipboard.ownerEmptied = clipboard.openWindow === 0;
            changed();
            return 1;
        },
        // hMem NULL is delayed rendering. While a format renders (WM_RENDERFORMAT) the owner may set it without opening.
        "user32!SetClipboardData": (state, format, handle) => {
            format >>>= 0;
            handle >>>= 0;
            const rendering = clipboard.formats.get(format)?.rendering;
            if (!clipboard.open && !rendering) return fail(state, ERROR_CLIPBOARD_NOT_OPEN);
            if (format === 0) return fail(state, ERROR_INVALID_PARAMETER);
            if (gdiFormat(format)) throw failNamed("clipboard format " + format + " (a GDI object or display format) is not implemented");
            if (clipboard.ownerEmptied && !rendering)
                throw failNamed("SetClipboardData after OpenClipboard(NULL) and EmptyClipboard (documented to fail, TO RECORD) is not implemented");
            if (handle && !global.record(handle) && (format < 0x200 || format > 0x2ff))
                throw failNamed("SetClipboardData with a handle that is not a global memory block (0x" + handle.toString(16) + ") is not implemented");
            const previous = clipboard.formats.get(format);
            if (previous?.handle && previous.handle !== handle) releaseData(state, format, previous);
            // Text that changes invalidates what was synthesized from it.
            if (textFormats.includes(format)) {
                for (const synthesized of clipboard.synthesized.values()) global.free(state, synthesized);
                clipboard.synthesized.clear();
            }
            clipboard.formats.set(format, handle ? { handle } : { delayed: true });
            if (!rendering) changed();
            return handle;
        },
        "user32!GetClipboardData": (state, format) => {
            if (!clipboard.open) return fail(state, ERROR_CLIPBOARD_NOT_OPEN);
            return dataOf(state, format >>> 0);
        },
        "user32!IsClipboardFormatAvailable": (state, format) => availableFormats().includes(format >>> 0) ? 1 : 0,
        "user32!CountClipboardFormats": () => availableFormats().length,
        // The format after `format` (0 starts); 0 at the end with NO_ERROR.
        "user32!EnumClipboardFormats": (state, format) => {
            if (!clipboard.open) return fail(state, ERROR_CLIPBOARD_NOT_OPEN);
            const list = availableFormats();
            const next = (format >>> 0) === 0 ? 0 : list.indexOf(format >>> 0) + 1;
            if (next <= 0 && (format >>> 0) !== 0) return fail(state, 0);
            return next < list.length ? list[next] : fail(state, 0);
        },
        "user32!GetClipboardOwner": () => {
            if (clipboard.owner === oleOwner) throw failNamed("the OLE clipboard window's handle (GetClipboardOwner while OLE owns the clipboard) is not modelled");
            return hasWindow(clipboard.owner) ? clipboard.owner : 0;
        },
        "user32!GetOpenClipboardWindow": () => clipboard.open && hasWindow(clipboard.openWindow) ? clipboard.openWindow : 0,
        "user32!GetClipboardSequenceNumber": () => clipboard.sequence,
        // Names fold ASCII case; "#n" names a format by number, as RegisterWindowMessageW's do.
        "user32!RegisterClipboardFormatW": (state, pointer) => {
            if ((pointer >>> 0) === 0) return fail(state, ERROR_INVALID_PARAMETER);
            const name = readName(state, pointer);
            if (!name) return fail(state, ERROR_INVALID_PARAMETER);
            if (/^#\d+$/.test(name)) {
                const number = +name.slice(1);
                return number > 0 && number < firstRegisteredFormat ? number : fail(state, ERROR_INVALID_PARAMETER);
            }
            const key = name.replace(/[A-Z]/g, c => c.toLowerCase());
            const existing = clipboard.registered.get(key);
            if (existing) return existing;
            if (clipboard.nextFormat > lastRegisteredFormat) return fail(state, ERROR_NOT_ENOUGH_MEMORY);
            const format = clipboard.nextFormat++;
            clipboard.registered.set(key, format);
            clipboard.names.set(format, name);
            return format;
        },
        // Only registered formats have names; the predefined ones fail.
        "user32!GetClipboardFormatNameW": (state, format, buffer, size) => {
            const name = clipboard.names.get(format >>> 0);
            if (name === undefined) return fail(state, ERROR_INVALID_PARAMETER);
            if ((size | 0) <= 0) return fail(state, ERROR_INSUFFICIENT_BUFFER);
            const count = Math.min(name.length, (size | 0) - 1), view = new DataView(state.memory.buffer);
            for (let i = 0; i < count; i++) view.setUint16((buffer >>> 0) + 2 * i, name.charCodeAt(i), true);
            view.setUint16((buffer >>> 0) + 2 * count, 0, true);
            return count;
        },
        // The first format of the list that is available; 0 for an empty clipboard, -1 when none is.
        "user32!GetPriorityClipboardFormat": (state, list, count) => {
            const available = availableFormats();
            if (!available.length) return 0;
            const view = new DataView(state.memory.buffer);
            for (let i = 0; i < (count | 0); i++) {
                const format = view.getUint32((list >>> 0) + 4 * i, true);
                if (available.includes(format)) return format;
            }
            return -1;
        },
        "user32!AddClipboardFormatListener": (state, hwnd) => {
            if (!hasWindow(hwnd)) return fail(state, ERROR_INVALID_WINDOW_HANDLE);
            if (clipboard.listeners.has(hwnd >>> 0)) return fail(state, ERROR_INVALID_PARAMETER);
            clipboard.listeners.add(hwnd >>> 0);
            return 1;
        },
        "user32!RemoveClipboardFormatListener": (state, hwnd) => {
            if (!hasWindow(hwnd)) return fail(state, ERROR_INVALID_WINDOW_HANDLE);
            return clipboard.listeners.delete(hwnd >>> 0) ? 1 : fail(state, ERROR_INVALID_PARAMETER);
        },
    };

    // OLE's side (section 3): take the clipboard for a guest data object whose formats render on demand.
    const ole = {
        isOpenByOther: () => clipboard.open,
        // Empties the clipboard as OLE's window and lists `formats` for `source` ({ render, release }); null empties only.
        take(state, source, formats) {
            if (clipboard.open) return false;
            registry["user32!OpenClipboard"](state, 0);
            clipboard.openWindow = 0;
            const previous = clipboard.owner;
            if (previous && previous !== oleOwner && hasWindow(previous)) send(previous, WM_DESTROYCLIPBOARD, 0, 0);
            emptyFormats(state);
            clipboard.owner = source ? oleOwner : 0;
            changed();
            if (source) {
                clipboard.ole = source;
                for (const format of formats) {
                    if (gdiFormat(format)) throw failNamed("clipboard format " + format + " (a GDI object or display format) is not implemented");
                    if (!clipboard.formats.has(format)) clipboard.formats.set(format, { ole: true });
                }
            }
            registry["user32!CloseClipboard"](state);
            return true;
        },
        // Renders every OLE format (a failed one is dropped, TO RECORD) and lets the data object go; OLE's window stays owner.
        flush(state) {
            if (!clipboard.ole || clipboard.open) return !clipboard.open;
            registry["user32!OpenClipboard"](state, 0);
            for (const [format, entry] of [...clipboard.formats]) if (entry.ole && !dataOf(state, format)) clipboard.formats.delete(format);
            const source = clipboard.ole;
            clipboard.ole = null;
            source.release();
            // Rendering is not a change (no sequence number, no WM_CLIPBOARDUPDATE), but the text now exists as data.
            registry["user32!CloseClipboard"](state);
            mirrorText(state);
            return true;
        },
        current: () => clipboard.ole,
        available: availableFormats,
        // A copy of a format's data in a new moveable block, for a reader that owns it; 0 when unavailable.
        copyOf(state, format) {
            const opened = !clipboard.open;
            if (opened) { clipboard.open = true; clipboard.openWindow = 0; }
            try {
                const handle = dataOf(state, format);
                if (!handle) return 0;
                const source = global.record(handle), copy = global.allocate(state, GMEM_MOVEABLE, source.size);
                const target = global.record(copy);
                if (source.size) new Uint8Array(state.memory.buffer).copyWithin(target.pointer, source.pointer, source.pointer + source.size);
                return copy;
            } finally {
                if (opened) { clipboard.open = false; clipboard.openWindow = 0; }
            }
        },
    };
    return { registry, ole, global };
}

// ------------------------------------------------------------------ 3. the OLE clipboard
const S_OK = 0, S_FALSE = 1, E_NOTIMPL = 0x80004001 | 0, E_NOINTERFACE = 0x80004002 | 0, E_INVALIDARG = 0x80070057 | 0,
    CLIPBRD_E_CANT_OPEN = 0x800401d0 | 0, DV_E_FORMATETC = 0x80040064 | 0, DV_E_LINDEX = 0x80040068 | 0, DV_E_TYMED = 0x80040069 | 0,
    DV_E_DVASPECT = 0x8004006b | 0, OLE_E_ADVISENOTSUPPORTED = 0x80040003 | 0, DATA_S_SAMEFORMATETC = 0x00040130,
    STG_E_MEDIUMFULL = 0x80030070 | 0;
const TYMED_NULL = 0, TYMED_HGLOBAL = 1, TYMED_ISTREAM = 4, TYMED_ISTORAGE = 8, DVASPECT_CONTENT = 1, DATADIR_GET = 1;
const iidUnknown = "00000000-0000-0000-c000-000000000046", iidDataObject = "0000010e-0000-0000-c000-000000000046",
    iidEnumFormatEtc = "00000103-0000-0000-c000-000000000046", iidGlobalInterfaceTable = "00000146-0000-0000-c000-000000000046";
const clsidStdGlobalInterfaceTable = "00000323-0000-0000-c000-000000000046";
const CLSCTX_INPROC_SERVER = 0x1, REGDB_E_CLASSNOTREG = 0x80040154 | 0;

// clipboard: createClipboard's result. callFunction(pointer, signature, ...args) calls guest code; functionPointer(signature,
// fn) makes a host function callable from guest code (a table slot), for the host's own COM objects.
export function createOleClipboard({ clipboard, callFunction, functionPointer, otherClasses }) {
    const { global, ole } = clipboard;
    const failNamed = problem => Error("StandardWasm ole32 clipboard: " + problem);
    const view = state => new DataView(state.memory.buffer);
    const slotOf = (state, object, slot) => view(state).getUint32(view(state).getUint32(object >>> 0, true) + 4 * slot, true);
    const guest = (state, object, slot, signature, ...args) => {
        if (!callFunction) throw failNamed("calling a guest COM object needs the launch's function-pointer calls");
        return callFunction(slotOf(state, object, slot), signature, object >>> 0, ...args) | 0;
    };
    const addRef = (state, object) => guest(state, object, 1, "stdcall:u32(p32)");
    const release = (state, object) => guest(state, object, 2, "stdcall:u32(p32)");
    const guidText = (state, at) => {
        const b = new Uint8Array(state.memory.buffer, at >>> 0, 16), hex = i => b[i].toString(16).padStart(2, "0");
        return [3, 2, 1, 0].map(hex).join("") + "-" + [5, 4].map(hex).join("") + "-" + [7, 6].map(hex).join("") + "-" +
            [8, 9].map(hex).join("") + "-" + [10, 11, 12, 13, 14, 15].map(hex).join("");
    };
    // FORMATETC (wasm32): cfFormat u16, ptd @4, dwAspect @8, lindex @12, tymed @16; 20 bytes.
    const readFormat = (state, at) => { const v = view(state); return { format: v.getUint16(at, true), ptd: v.getUint32(at + 4, true),
        aspect: v.getUint32(at + 8, true), lindex: v.getInt32(at + 12, true), tymed: v.getUint32(at + 16, true) }; };
    const writeFormat = (state, at, format) => { const v = view(state); v.setUint32(at, format, true); v.setUint32(at + 4, 0, true);
        v.setUint32(at + 8, DVASPECT_CONTENT, true); v.setInt32(at + 12, -1, true); v.setUint32(at + 16, TYMED_HGLOBAL, true); };

    // The guest data object's formats, from IDataObject::EnumFormatEtc(DATADIR_GET) and IEnumFORMATETC::Next.
    function guestFormats(state, dataObject) {
        const frame = global.allocate(state, 0, 32);
        try {
            const hr = guest(state, dataObject, 8, "stdcall:i32(p32,u32,p32)", DATADIR_GET, frame);
            if (hr < 0) return { hr };
            const enumerator = view(state).getUint32(frame, true), formats = [];
            try {
                for (; ;) {
                    view(state).setUint32(frame + 24, 0, true);
                    const next = guest(state, enumerator, 3, "stdcall:i32(p32,u32,p32,p32)", 1, frame, frame + 24);
                    if (next !== S_OK || view(state).getUint32(frame + 24, true) !== 1) break;
                    const entry = readFormat(state, frame);
                    if (entry.ptd) throw failNamed("a FORMATETC with a target device is not implemented");
                    if (!(entry.tymed & TYMED_HGLOBAL))
                        throw failNamed("clipboard format " + entry.format + " offered only on medium 0x" + entry.tymed.toString(16) +
                            " (not TYMED_HGLOBAL) is not implemented");
                    if (!formats.includes(entry.format)) formats.push(entry.format);
                }
            } finally {
                release(state, enumerator);
            }
            return { hr: S_OK, formats };
        } finally {
            global.free(state, frame);
        }
    }
    // A guest data object as the clipboard's OLE source: IDataObject::GetData(TYMED_HGLOBAL) renders a format. A medium
    // with pUnkForRelease is copied and released (the clipboard must own its handle); a failed GetData renders nothing.
    function guestSource(state, dataObject) {
        addRef(state, dataObject);
        return {
            dataObject,
            render(renderState, format) {
                const frame = global.allocate(renderState, 0, 32);
                try {
                    writeFormat(renderState, frame, format);
                    [0, 0, 0].forEach((_, i) => view(renderState).setUint32(frame + 20 + 4 * i, 0, true));
                    const hr = guest(renderState, dataObject, 3, "stdcall:i32(p32,p32,p32)", frame, frame + 20);
                    if (hr < 0) return 0;
                    const v = view(renderState), tymed = v.getUint32(frame + 20, true), handle = v.getUint32(frame + 24, true), unknown = v.getUint32(frame + 28, true);
                    if (tymed !== TYMED_HGLOBAL) throw failNamed("IDataObject::GetData answered medium 0x" + tymed.toString(16) + " for TYMED_HGLOBAL");
                    if (!global.record(handle)) throw failNamed("IDataObject::GetData answered 0x" + handle.toString(16) + ", not a global memory block");
                    if (!unknown) return handle;
                    const record = global.record(handle), copy = global.allocate(renderState, GMEM_MOVEABLE, record.size);
                    new Uint8Array(renderState.memory.buffer).copyWithin(global.record(copy).pointer, record.pointer, record.pointer + record.size);
                    release(renderState, unknown);
                    return copy;
                } finally {
                    global.free(renderState, frame);
                }
            },
            release: () => release(state, dataObject),
        };
    }

    // ---- the host's own COM objects: the clipboard data object (OleGetClipboard) and its format enumerator.
    let vtables = null;
    const objects = new Map(); // object address -> { kind, references, formats?, position? }
    function hostObject(state, kind, fields) {
        vtables ??= buildVtables(state);
        const object = global.allocate(state, 0, 8);
        view(state).setUint32(object, vtables[kind], true);
        objects.set(object, { kind, references: 1, ...fields });
        return object;
    }
    function buildVtables(state) {
        if (!functionPointer) throw failNamed("OleGetClipboard's data object needs the launch's host function pointers");
        const method = (signature, body) => functionPointer(signature, (...args) => body(state, ...args));
        const unknown = iids => [
            method("stdcall:i32(p32,p32,p32)", (s, object, iid, result) => {
                if ((result >>> 0) === 0) return E_INVALIDARG;
                const asked = guidText(s, iid);
                if (!iids.includes(asked)) { view(s).setUint32(result >>> 0, 0, true); return E_NOINTERFACE; }
                objects.get(object >>> 0).references++;
                view(s).setUint32(result >>> 0, object >>> 0, true);
                return S_OK;
            }),
            method("stdcall:u32(p32)", (s, object) => ++objects.get(object >>> 0).references),
            method("stdcall:u32(p32)", (s, object) => {
                const record = objects.get(object >>> 0), left = --record.references;
                if (left === 0) {
                    objects.delete(object >>> 0);
                    global.free(s, object >>> 0);
                    if (dataObject === object >>> 0) dataObject = 0;
                    if (globalTable === object >>> 0) globalTable = 0;
                }
                return left;
            }),
        ];
        // Checks a FORMATETC a reader asks with: an HRESULT, or S_OK.
        const check = (s, at, available) => {
            const asked = readFormat(s, at);
            if (asked.ptd) throw failNamed("a FORMATETC with a target device is not implemented");
            if (asked.aspect !== DVASPECT_CONTENT) return DV_E_DVASPECT;
            if (asked.lindex !== -1) return DV_E_LINDEX;
            if (!available.includes(asked.format)) return DV_E_FORMATETC;
            if (!(asked.tymed & TYMED_HGLOBAL)) return DV_E_TYMED;
            return S_OK;
        };
        const dataMethods = [
            ...unknown([iidUnknown, iidDataObject]),
            // GetData(pformatetcIn, pmedium): a copy the reader owns (pUnkForRelease NULL).
            method("stdcall:i32(p32,p32,p32)", (s, object, at, medium) => {
                if (ole.isOpenByOther()) return CLIPBRD_E_CANT_OPEN;
                const hr = check(s, at >>> 0, ole.available());
                if (hr !== S_OK) return hr;
                const handle = ole.copyOf(s, readFormat(s, at >>> 0).format);
                if (!handle) return DV_E_FORMATETC;
                const v = view(s);
                v.setUint32(medium >>> 0, TYMED_HGLOBAL, true); v.setUint32((medium >>> 0) + 4, handle, true); v.setUint32((medium >>> 0) + 8, 0, true);
                return S_OK;
            }),
            // GetDataHere(pformatetc, pmedium): into the reader's own global block, if it is large enough.
            method("stdcall:i32(p32,p32,p32)", (s, object, at, medium) => {
                if (ole.isOpenByOther()) return CLIPBRD_E_CANT_OPEN;
                const hr = check(s, at >>> 0, ole.available());
                if (hr !== S_OK) return hr;
                const v = view(s);
                if (v.getUint32(medium >>> 0, true) !== TYMED_HGLOBAL) return DV_E_TYMED;
                const target = global.record(v.getUint32((medium >>> 0) + 4, true));
                const handle = ole.copyOf(s, readFormat(s, at >>> 0).format);
                if (!handle) return DV_E_FORMATETC;
                try {
                    const source = global.record(handle);
                    if (!target || target.size < source.size) return STG_E_MEDIUMFULL;
                    new Uint8Array(s.memory.buffer).copyWithin(target.pointer, source.pointer, source.pointer + source.size);
                    return S_OK;
                } finally {
                    global.free(s, handle);
                }
            }),
            method("stdcall:i32(p32,p32)", (s, object, at) => check(s, at >>> 0, ole.available())), // QueryGetData
            // GetCanonicalFormatEtc: the same FORMATETC without a target device.
            method("stdcall:i32(p32,p32,p32)", (s, object, at, out) => {
                if ((out >>> 0) === 0) return E_INVALIDARG;
                new Uint8Array(s.memory.buffer).copyWithin(out >>> 0, at >>> 0, (at >>> 0) + 20);
                view(s).setUint32((out >>> 0) + 4, 0, true);
                return DATA_S_SAMEFORMATETC;
            }),
            method("stdcall:i32(p32,p32,p32,i32)", () => E_NOTIMPL), // SetData (Wine; TO RECORD)
            // EnumFormatEtc(dwDirection, ppenum): the formats available now.
            method("stdcall:i32(p32,u32,p32)", (s, object, direction, result) => {
                if ((result >>> 0) === 0) return E_INVALIDARG;
                if (direction !== DATADIR_GET) return E_NOTIMPL;
                view(s).setUint32(result >>> 0, hostObject(s, "enumerator", { formats: ole.available(), position: 0 }), true);
                return S_OK;
            }),
            method("stdcall:i32(p32,p32,u32,p32,p32)", () => OLE_E_ADVISENOTSUPPORTED), // DAdvise
            method("stdcall:i32(p32,u32)", () => OLE_E_ADVISENOTSUPPORTED),                // DUnadvise
            method("stdcall:i32(p32,p32)", () => OLE_E_ADVISENOTSUPPORTED),                // EnumDAdvise
        ];
        const enumMethods = [
            ...unknown([iidUnknown, iidEnumFormatEtc]),
            // Next(celt, rgelt, pceltFetched)
            method("stdcall:i32(p32,u32,p32,p32)", (s, object, count, out, fetched) => {
                const record = objects.get(object >>> 0);
                let n = 0;
                while (n < count && record.position < record.formats.length) writeFormat(s, (out >>> 0) + 20 * n++, record.formats[record.position++]);
                if ((fetched >>> 0) !== 0) view(s).setUint32(fetched >>> 0, n, true);
                return n === count ? S_OK : S_FALSE;
            }),
            method("stdcall:i32(p32,u32)", (s, object, count) => { // Skip
                const record = objects.get(object >>> 0), position = record.position + count;
                record.position = Math.min(position, record.formats.length);
                return position <= record.formats.length ? S_OK : S_FALSE;
            }),
            method("stdcall:i32(p32)", (s, object) => { objects.get(object >>> 0).position = 0; return S_OK; }), // Reset
            method("stdcall:i32(p32,p32)", (s, object, result) => { // Clone
                const record = objects.get(object >>> 0);
                view(s).setUint32(result >>> 0, hostObject(s, "enumerator", { formats: record.formats, position: record.position }), true);
                return S_OK;
            }),
        ];
        const table = methods => {
            const at = global.allocate(state, 0, 4 * methods.length);
            methods.forEach((pointer, i) => view(state).setUint32(at + 4 * i, pointer, true));
            return at;
        };
        // The global interface table (CLSID_StdGlobalInterfaceTable): WinForms' Clipboard keeps the clipboard's data
        // object in it. One thread and apartment, so an entry is the registered pointer itself (AddRef'd), and
        // GetInterfaceFromGlobal is its QueryInterface for the asked interface (Windows marshals across apartments).
        const gitMethods = [
            ...unknown([iidUnknown, iidGlobalInterfaceTable]),
            // RegisterInterfaceInGlobal(pUnk, riid, pdwCookie)
            method("stdcall:i32(p32,p32,p32,p32)", (s, object, unknownObject, iid, cookie) => {
                if ((unknownObject >>> 0) === 0 || (cookie >>> 0) === 0) return E_INVALIDARG;
                addRef(s, unknownObject);
                const id = nextCookie++;
                globalEntries.set(id, unknownObject >>> 0);
                view(s).setUint32(cookie >>> 0, id, true);
                return S_OK;
            }),
            // RevokeInterfaceFromGlobal(dwCookie)
            method("stdcall:i32(p32,u32)", (s, object, cookie) => {
                const entry = globalEntries.get(cookie >>> 0);
                if (entry === undefined) return E_INVALIDARG;
                globalEntries.delete(cookie >>> 0);
                release(s, entry);
                return S_OK;
            }),
            // GetInterfaceFromGlobal(dwCookie, riid, ppv)
            method("stdcall:i32(p32,u32,p32,p32)", (s, object, cookie, iid, result) => {
                if ((result >>> 0) === 0) return E_INVALIDARG;
                const entry = globalEntries.get(cookie >>> 0);
                if (entry === undefined) { view(s).setUint32(result >>> 0, 0, true); return E_INVALIDARG; }
                return queryInterface(s, entry, iid, result);
            }),
        ];
        return { data: table(dataMethods), enumerator: table(enumMethods), git: table(gitMethods) };
    }
    let dataObject = 0; // the clipboard data object OleGetClipboard hands out, while referenced
    const globalEntries = new Map(); // the global interface table: cookie -> registered IUnknown
    let nextCookie = 0x100, globalTable = 0;
    // IUnknown::QueryInterface on any object: a host object answers itself, a guest one through its vtable.
    const queryInterface = (state, object, iid, result) => guest(state, object, 0, "stdcall:i32(p32,p32,p32)", iid, result);

    return {
        // OleSetClipboard(pDataObj): empties the clipboard (releasing an earlier OLE source) and lists the object's formats
        // for rendering on demand; NULL only empties it.
        "ole32!OleSetClipboard": (state, data) => {
            if (ole.isOpenByOther()) return CLIPBRD_E_CANT_OPEN;
            if ((data >>> 0) === 0) { ole.take(state, null, []); return S_OK; }
            const { hr, formats } = guestFormats(state, data >>> 0);
            if (hr < 0) return hr;
            ole.take(state, guestSource(state, data >>> 0), formats);
            return S_OK;
        },
        "ole32!OleFlushClipboard": state => ole.flush(state) ? S_OK : CLIPBRD_E_CANT_OPEN,
        "ole32!OleIsCurrentClipboard": (state, data) => (data >>> 0) !== 0 && ole.current()?.dataObject === (data >>> 0) ? S_OK : S_FALSE,
        // OleGetClipboard(ppDataObj): the clipboard's data object (one per launch while referenced), AddRef'd.
        // CoCreateInstance for the classes the clipboard needs (the global interface table); every other class goes to
        // the launch's own CoCreateInstance (ole-host.mjs), which diagnoses it.
        "ole32!CoCreateInstance": (state, clsid, outer, contextFlags, iid, result) => {
            if ((clsid >>> 0) === 0 || guidText(state, clsid) !== clsidStdGlobalInterfaceTable)
                return otherClasses(state, clsid, outer, contextFlags, iid, result);
            if ((result >>> 0) === 0) return E_INVALIDARG;
            view(state).setUint32(result >>> 0, 0, true);
            if (!(contextFlags & CLSCTX_INPROC_SERVER)) return REGDB_E_CLASSNOTREG;
            if ((outer >>> 0) !== 0) throw failNamed("aggregating the global interface table is not implemented");
            // One table per process, as Windows keeps it.
            if (!globalTable) globalTable = hostObject(state, "git", {});
            else objects.get(globalTable).references++;
            const hr = queryInterface(state, globalTable, iid, result);
            objects.get(globalTable).references--;
            return hr;
        },
        "ole32!OleGetClipboard": (state, result) => {
            if ((result >>> 0) === 0) return E_INVALIDARG;
            if (dataObject) objects.get(dataObject).references++;
            else dataObject = hostObject(state, "data", {});
            view(state).setUint32(result >>> 0, dataObject, true);
            return S_OK;
        },
        // ReleaseStgMedium(pmedium): STGMEDIUM { tymed, handle or interface, pUnkForRelease }. A pUnkForRelease is released
        // instead of freeing the data. Afterwards the medium is TYMED_NULL (Wine).
        "ole32!ReleaseStgMedium": (state, medium) => {
            if ((medium >>> 0) === 0) return 0;
            const v = view(state), at = medium >>> 0, tymed = v.getUint32(at, true), data = v.getUint32(at + 4, true), unknown = v.getUint32(at + 8, true);
            switch (tymed) {
                case TYMED_NULL: break;
                case TYMED_HGLOBAL: if (!unknown && data) global.registry["kernel32!GlobalFree"](state, data); break;
                case TYMED_ISTREAM: case TYMED_ISTORAGE: if (data) release(state, data); break;
                default: throw failNamed("ReleaseStgMedium of medium 0x" + tymed.toString(16) + " is not implemented");
            }
            if (unknown) release(state, unknown);
            v.setUint32(at, TYMED_NULL, true);
            return 0;
        },
    };
}

// The registry entries of one launch: global memory, the USER32 clipboard and OLE's.
// coCreateInstance: the launch's other CoCreateInstance (ole-host.mjs), for the classes the clipboard does not provide.
export function createClipboardRegistry({ windows, callFunction, functionPointer, coCreateInstance } = {}) {
    const clipboard = createClipboard({ windows });
    const otherClasses = coCreateInstance ?? (() => { throw Error("StandardWasm ole32: CoCreateInstance has no class registry"); });
    return { ...clipboard.global.registry, ...clipboard.registry, ...createOleClipboard({ clipboard, callFunction, functionPointer, otherClasses }) };
}
