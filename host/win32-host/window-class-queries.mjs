// GetClassNameW and GetClassLongW for the browser host (lane D2 of #329, decision 0170), over the
// window-class state win32-host publishes on the window state (windows.classState()). Measured on
// Windows 11 x86 (Stage 497): the BUTTON and STATIC classes' names are "Button" and "Static",
// and their class fields are those registerSystemClass records.
// - GetClassNameW copies the name, truncated to capacity - 1 units, with a terminator, and returns
//   the units copied; an unknown window fails with ERROR_INVALID_WINDOW_HANDLE (1400).
// - GetClassLongW answers the fields createWindowClassState.classLong knows; any other index is a
//   named error.

import { propertyAtom, releaseAtom } from "./global-atoms.mjs";

const invalidWindow = 1400;

export function createWindowClassQueries(windows) {
    const classOf = (state, hwnd) => {
        const record = windows.hasWindow(hwnd) ? windows.getWindowClass(hwnd) : undefined;
        if (!record) state.system = invalidWindow;
        return record;
    };
    const classes = () => {
        const state = windows.classState?.();
        if (!state) throw Error("StandardWasm user32: class queries need the launch's window-class state (win32-host)");
        return state;
    };
    function readWide(state, entry, pointer) {
        const view = new DataView(state.memory.buffer);
        let text = "";
        for (let at = pointer >>> 0; ; at += 2) {
            if (at + 2 > view.byteLength) throw Error("StandardWasm: access violation at native address " + at + " in user32!" + entry);
            const unit = view.getUint16(at, true);
            if (unit === 0) return text;
            text += String.fromCharCode(unit);
        }
    }
    function readAnsi(state, entry, pointer) {
        const bytes = new Uint8Array(state.memory.buffer);
        let text = "";
        for (let at = pointer >>> 0; ; at++) {
            if (at >= bytes.length) throw Error("StandardWasm: access violation at native address " + at + " in user32!" + entry);
            if (bytes[at] === 0) return text;
            if (bytes[at] > 0x7f) throw Error("StandardWasm user32!" + entry + ": non-ASCII code-page text is not implemented");
            text += String.fromCharCode(bytes[at]);
        }
    }
    function findWindow(state, entry, className, title, read) {
        className >>>= 0; title >>>= 0;
        if (className !== 0 && className < 0x10000) throw Error("StandardWasm user32!" + entry + " by class atom is not implemented");
        const wantedClass = className === 0 ? undefined : read(state, entry, className).toLowerCase();
        const wantedTitle = title === 0 ? undefined : read(state, entry, title).toLowerCase();
        for (const hwnd of [...windows.zOrder(), ...(windows.messageOnlyWindows?.() ?? [])]) {
            if (!windows.hasWindow(hwnd)) continue;
            if (wantedClass !== undefined) {
                const record = windows.getWindowClass(hwnd);
                if (!record || (classes().className(record) ?? "").toLowerCase() !== wantedClass) continue;
            }
            if (wantedTitle !== undefined && (windows.getWindowTitle(hwnd) ?? "").toLowerCase() !== wantedTitle) continue;
            return hwnd;
        }
        return 0;
    }
    // Win32Web: window properties (SetProp, GetProp, RemoveProp; documented). A window keeps data by atom: a string
    // name stands for its global atom (global-atoms.mjs; SetProp adds a reference when it creates the property,
    // RemoveProp drops it), an integer atom (below 0x10000) for itself. An unknown window fails with
    // ERROR_INVALID_WINDOW_HANDLE. The properties go with the window.
    const properties = new Map(); // hwnd -> Map(atom -> data)
    function propertyKey(state, entry, name, read, add) {
        name >>>= 0;
        if (name === 0) return 0;
        if (name < 0x10000) return name;
        return propertyAtom(windows, read(state, entry, name), add);
    }
    function propertiesOf(hwnd) {
        for (const handle of properties.keys()) if (!windows.hasWindow(handle)) properties.delete(handle);
        let map = properties.get(hwnd);
        if (!map) properties.set(hwnd, map = new Map());
        return map;
    }
    function setProp(state, entry, hwnd, name, data, read) {
        hwnd >>>= 0;
        if (!windows.hasWindow(hwnd)) { state.system = invalidWindow; return 0; }
        const map = propertiesOf(hwnd);
        const existing = (name >>> 0) >= 0x10000 ? propertyKey(state, entry, name, read, false) : name >>> 0;
        if (existing !== 0 && map.has(existing)) { map.set(existing, data >>> 0); return 1; }
        const atom = propertyKey(state, entry, name, read, true);
        if (atom === 0) { state.system = 87; return 0; }
        map.set(atom, data >>> 0);
        return 1;
    }
    function getProp(state, entry, hwnd, name, read) {
        hwnd >>>= 0;
        if (!windows.hasWindow(hwnd)) { state.system = invalidWindow; return 0; }
        const atom = propertyKey(state, entry, name, read, false);
        return atom === 0 ? 0 : propertiesOf(hwnd).get(atom) ?? 0;
    }
    function removeProp(state, entry, hwnd, name, read) {
        hwnd >>>= 0;
        if (!windows.hasWindow(hwnd)) { state.system = invalidWindow; return 0; }
        const atom = propertyKey(state, entry, name, read, false);
        const map = propertiesOf(hwnd);
        if (atom === 0 || !map.has(atom)) return 0;
        const data = map.get(atom);
        map.delete(atom);
        if ((name >>> 0) >= 0x10000) releaseAtom(windows, atom);
        return data;
    }
    const utf8 = (state, entry, pointer) => {
        const bytes = new Uint8Array(state.memory.buffer);
        let end = pointer >>> 0;
        while (end < bytes.length && bytes[end] !== 0) end++;
        return new TextDecoder("utf-8").decode(bytes.subarray(pointer >>> 0, end));
    };
    return {
        "user32!SetPropW": (state, hwnd, name, data) => setProp(state, "SetPropW", hwnd, name, data, readWide),
        "user32!SetPropA": (state, hwnd, name, data) => setProp(state, "SetPropA", hwnd, name, data, utf8),
        "user32!GetPropW": (state, hwnd, name) => getProp(state, "GetPropW", hwnd, name, readWide),
        "user32!GetPropA": (state, hwnd, name) => getProp(state, "GetPropA", hwnd, name, utf8),
        "user32!RemovePropW": (state, hwnd, name) => removeProp(state, "RemovePropW", hwnd, name, readWide),
        "user32!RemovePropA": (state, hwnd, name) => removeProp(state, "RemovePropA", hwnd, name, utf8),
        "user32!GetClassNameW"(state, hwnd, buffer, capacity) {
            const record = classOf(state, hwnd);
            if (!record) return 0;
            const name = classes().className(record) ?? "";
            if ((capacity | 0) <= 0) return 0;
            const count = Math.min(name.length, (capacity | 0) - 1);
            const view = new DataView(state.memory.buffer);
            const at = buffer >>> 0;
            if (at === 0 || at + 2 * (count + 1) > view.byteLength)
                throw Error("StandardWasm: access violation at native address " + at + " in user32!GetClassNameW");
            for (let i = 0; i < count; i++) view.setUint16(at + 2 * i, name.charCodeAt(i), true);
            view.setUint16(at + 2 * count, 0, true);
            return count;
        },
        // Win32Web: FindWindowW and FindWindowA. Recorded on Windows 11 (private desktop): the class name and the title
        // each match case-insensitively and in full (NULL matches any; "" only an empty title); hidden top-level and
        // message-only windows are found, child windows are not; the search runs from the top of the z-order; a miss
        // returns NULL and sets no error. A class atom and non-ASCII ANSI text are named errors.
        "user32!FindWindowW"(state, className, title) {
            return findWindow(state, "FindWindowW", className, title, readWide);
        },
        "user32!FindWindowA"(state, className, title) {
            return findWindow(state, "FindWindowA", className, title, readAnsi);
        },
        "user32!GetClassLongW"(state, hwnd, index) {
            const record = classOf(state, hwnd);
            if (!record) return 0;
            const value = classes().classLong(record, index);
            if (value === undefined) throw Error("StandardWasm user32!GetClassLongW: index " + index + " is not implemented");
            return value;
        }
    };
}
