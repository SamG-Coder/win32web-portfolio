// Win32Web: the launch's global atom table (kernel32 GlobalAddAtomW/A, GlobalFindAtomW/A, GlobalDeleteAtom,
// GlobalGetAtomNameW/A). Recorded on Windows 11 (tools: a console program with fresh names):
//   - A string adds case-insensitively: the same atom (0xC000 and up) for any case, each add counting a reference;
//     GlobalDeleteAtom drops one and the atom goes with the last; it answers 0. The name keeps its first spelling.
//   - "#n" with 0 < n < 0xC000, and an integer atom (a "pointer" below 0x10000) under 0xC000, are that integer and
//     have no table entry; their name reads "#n". "#0", "#49152" and up, and integer atoms 0xC000 and up fail with
//     ERROR_INVALID_PARAMETER (87); integer atom 0 answers 0 without an error. "#12a" is an ordinary string.
//   - "" fails with ERROR_INVALID_NAME (123); a name over 255 characters with ERROR_INVALID_PARAMETER.
//   - A find that misses answers 0 with ERROR_FILE_NOT_FOUND (2).
//   - GlobalGetAtomName copies at most nSize characters and answers the count (4 for a longer name and nSize 4).
// The A entries read the launch's ANSI code page, UTF-8 (kernel32-host.mjs, decision 0142).

const invalidParameter = 87, invalidName = 123, fileNotFound = 2;
const firstStringAtom = 0xc000;

function memoryOf(state, entry, at, length) {
    const buffer = state.memory?.buffer;
    if (!buffer || at === 0 || at + length > buffer.byteLength)
        throw Error("StandardWasm: access violation at native address " + at + " in kernel32!" + entry);
    return buffer;
}
function readWide(state, entry, at) {
    let text = "";
    for (let offset = at; ; offset += 2) {
        const unit = new DataView(memoryOf(state, entry, offset, 2)).getUint16(offset, true);
        if (unit === 0) return text;
        text += String.fromCharCode(unit);
    }
}
function readAnsi(state, entry, at) {
    const bytes = new Uint8Array(memoryOf(state, entry, at, 1));
    let end = at;
    while (end < bytes.length && bytes[end] !== 0) end++;
    return new TextDecoder("utf-8").decode(bytes.subarray(at, end));
}

// One table per launch (keyed by its window state), shared by kernel32's atom entries and user32's window properties.
const tables = new WeakMap();
function tableOf(windows) {
    let table = windows ? tables.get(windows) : undefined;
    if (!table) {
        table = { byKey: new Map(), entries: new Map(), next: firstStringAtom };
        if (windows) tables.set(windows, table);
    }
    return table;
}
// Win32Web: the atom of a name for user32's window properties (SetProp adds a reference to a string's atom,
// RemoveProp drops it; documented). add: whether to add the name. Answers 0 for no atom.
export function propertyAtom(windows, name, add) {
    const table = tableOf(windows);
    const key = name.toLowerCase();
    let atom = table.byKey.get(key);
    if (atom === undefined && add) {
        if (table.next > 0xffff) throw Error("StandardWasm: the global atom table is full");
        atom = table.next++;
        table.byKey.set(key, atom);
        table.entries.set(atom, { name, references: 0 });
    }
    if (atom !== undefined && add) table.entries.get(atom).references++;
    return atom ?? 0;
}
export function releaseAtom(windows, atom) {
    const table = tableOf(windows);
    const found = table.entries.get(atom & 0xffff);
    if (found && --found.references === 0) {
        table.entries.delete(atom & 0xffff);
        table.byKey.delete(found.name.toLowerCase());
    }
}

export function createGlobalAtoms(windows) {
    const { byKey, entries } = tableOf(windows);
    const table = tableOf(windows);

    // The atom a name or integer atom stands for: { integer } or { name }, or { error }.
    function parse(state, entry, pointer, read) {
        pointer >>>= 0;
        if (pointer < 0x10000) {
            if (pointer === 0) return { error: 0 };
            return pointer < firstStringAtom ? { integer: pointer } : { error: invalidParameter };
        }
        const name = read(state, entry, pointer);
        if (name.length === 0) return { error: invalidName };
        if (/^#[0-9]+$/.test(name)) {
            const value = Number(name.slice(1));
            return value > 0 && value < firstStringAtom ? { integer: value } : { error: invalidParameter };
        }
        if (name.length > 255) return { error: invalidParameter };
        return { name };
    }
    function add(state, entry, pointer, read) {
        const parsed = parse(state, entry, pointer, read);
        if (parsed.error !== undefined) { if (parsed.error) state.system = parsed.error; return 0; }
        if (parsed.integer !== undefined) return parsed.integer;
        const key = parsed.name.toLowerCase();
        let atom = byKey.get(key);
        if (atom === undefined) {
            if (table.next > 0xffff) throw Error("StandardWasm kernel32!" + entry + ": the global atom table is full");
            atom = table.next++;
            byKey.set(key, atom);
            entries.set(atom, { name: parsed.name, references: 0 });
        }
        entries.get(atom).references++;
        return atom;
    }
    function find(state, entry, pointer, read) {
        const parsed = parse(state, entry, pointer, read);
        if (parsed.error !== undefined) { if (parsed.error) state.system = parsed.error; return 0; }
        if (parsed.integer !== undefined) return parsed.integer;
        const atom = byKey.get(parsed.name.toLowerCase());
        if (atom === undefined) { state.system = fileNotFound; return 0; }
        return atom;
    }
    function getName(state, entry, atom, buffer, size, wide) {
        atom &= 0xffff;
        const name = atom < firstStringAtom ? (atom === 0 ? undefined : "#" + atom) : entries.get(atom)?.name;
        if (name === undefined) { state.system = invalidParameter; return 0; }
        size |= 0;
        if (size <= 0) { state.system = invalidParameter; return 0; }
        if (wide) {
            const count = Math.min(name.length, size);
            const view = new DataView(memoryOf(state, entry, buffer >>> 0, 2 * count));
            for (let i = 0; i < count; i++) view.setUint16((buffer >>> 0) + 2 * i, name.charCodeAt(i), true);
            if (count < size) new DataView(memoryOf(state, entry, (buffer >>> 0) + 2 * count, 2)).setUint16((buffer >>> 0) + 2 * count, 0, true);
            return count;
        }
        const encoded = new TextEncoder().encode(name);
        const count = Math.min(encoded.length, size);
        const bytes = new Uint8Array(memoryOf(state, entry, buffer >>> 0, count + (count < size ? 1 : 0)));
        bytes.set(encoded.subarray(0, count), buffer >>> 0);
        if (count < size) bytes[(buffer >>> 0) + count] = 0;
        return count;
    }
    return {
        "kernel32!GlobalAddAtomW": (state, name) => add(state, "GlobalAddAtomW", name, readWide),
        "kernel32!GlobalAddAtomA": (state, name) => add(state, "GlobalAddAtomA", name, readAnsi),
        "kernel32!GlobalFindAtomW": (state, name) => find(state, "GlobalFindAtomW", name, readWide),
        "kernel32!GlobalFindAtomA": (state, name) => find(state, "GlobalFindAtomA", name, readAnsi),
        "kernel32!GlobalDeleteAtom": (_state, atom) => {
            releaseAtom(windows, atom);
            return 0;
        },
        "kernel32!GlobalGetAtomNameW": (state, atom, buffer, size) => getName(state, "GlobalGetAtomNameW", atom, buffer, size, true),
        "kernel32!GlobalGetAtomNameA": (state, atom, buffer, size) => getName(state, "GlobalGetAtomNameA", atom, buffer, size, false)
    };
}
