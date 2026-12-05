// Win32Web: version.dll's version resources, and kernel32's VerLanguageNameW, for FileVersionInfo (its Windows
// implementation, which the browser runtime pack carries): GetFileVersionInfoSizeExW, GetFileVersionInfoExW,
// VerQueryValueW.
//
// The resources are recorded from the real files (version-resources.json, tools/ComctlRecorder) for the System32
// modules the hosts load by name (msftedit.dll, which RichTextBox reads its product version from); a request names
// one by its path in the launch's System32 (/Windows/System32/<name>, win32-adapter.mjs) or by its Windows path. Another file has
// no version resource here: GetFileVersionInfoSizeExW fails with ERROR_FILE_NOT_FOUND, and FileVersionInfo then
// reports empty fields (TO RECORD: files in the launch's own file system with a resource).
// VerQueryValueW walks the VS_VERSIONINFO tree in the caller's copy of the block (documented layout: wLength,
// wValueLength, wType, the key, padding to 4 bytes, the value, padding, the children), comparing keys without
// regard to case; a text value's length is in characters, its terminating NUL included.
import versionResources from "./version-resources.json" with { type: "json" };

const ERROR_FILE_NOT_FOUND = 2, ERROR_INSUFFICIENT_BUFFER = 122;

export function createVersionHost({ memory }) {
    // By the file name of each recorded System32 module.
    const fileName = path => path.slice(Math.max(path.lastIndexOf("/"), path.lastIndexOf(String.fromCharCode(92))) + 1).toLowerCase();
    const directoryOf = path => path.slice(0, Math.max(path.lastIndexOf("/"), path.lastIndexOf(String.fromCharCode(92)))).toLowerCase().replaceAll(String.fromCharCode(92), "/");
    const blocks = new Map(Object.entries(versionResources.files).map(([file, base64]) => [fileName(file), Uint8Array.from(atob(base64), c => c.charCodeAt(0))]));
    const systemDirectories = new Set(["/windows/system32", "c:/windows/system32"]);
    const view = () => new DataView(memory().buffer);
    const readString = at => { let text = ""; for (let p = at >>> 0; ; p += 2) { const unit = view().getUint16(p, true); if (!unit) break; text += String.fromCharCode(unit); } return text; };
    const blockOf = (state, name) => {
        const path = readString(name);
        const block = systemDirectories.has(directoryOf(path)) ? blocks.get(fileName(path)) : undefined;
        if (!block) state.system = ERROR_FILE_NOT_FOUND;
        return block;
    };
    // The node at `at`: its key, value offset and size, children range.
    function node(at) {
        const data = view(), length = data.getUint16(at, true), valueLength = data.getUint16(at + 2, true), type = data.getUint16(at + 4, true);
        let p = at + 6, key = "";
        for (; ; p += 2) { const unit = data.getUint16(p, true); if (!unit) { p += 2; break; } key += String.fromCharCode(unit); }
        p = (p + 3) & ~3;
        const valueBytes = type === 1 ? valueLength * 2 : valueLength;
        const value = p;
        const children = (p + valueBytes + 3) & ~3;
        return { length, valueLength, type, key, value, children, end: at + length };
    }
    return {
        "version!GetFileVersionInfoSizeExW": (state, flags, name, handle) => {
            const block = blockOf(state, name);
            if ((handle >>> 0) !== 0) view().setUint32(handle >>> 0, 0, true);
            return block ? block.length : 0;
        },
        "version!GetFileVersionInfoExW": (state, flags, name, handle, length, data) => {
            const block = blockOf(state, name);
            if (!block) return 0;
            if ((length >>> 0) < block.length) { state.system = ERROR_INSUFFICIENT_BUFFER; return 0; }
            new Uint8Array(memory().buffer).set(block, data >>> 0);
            return 1;
        },
        "version!VerQueryValueW": (state, block, subBlock, bufferOut, lengthOut) => {
            const path = readString(subBlock).split("\\").filter(Boolean);
            let current = node(block >>> 0);
            for (const part of path) {
                let found = null;
                for (let child = current.children; child < current.end;) {
                    const candidate = node(child);
                    if (candidate.length === 0) break;
                    if (candidate.key.toLowerCase() === part.toLowerCase()) { found = candidate; break; }
                    child = (child + candidate.length + 3) & ~3;
                }
                if (!found) return 0;
                current = found;
            }
            if (current.valueLength === 0 && path.length) return 0;
            view().setUint32(bufferOut >>> 0, current.value, true);
            view().setUint32(lengthOut >>> 0, current.valueLength, true);
            return 1;
        },
        "kernel32!VerLanguageNameW": (state, language, buffer, capacity) => {
            const name = versionResources.languages["0x" + (language & 0xffff).toString(16).padStart(4, "0")];
            if (name === undefined) throw Error("StandardWasm kernel32!VerLanguageNameW: the name of language 0x" + (language & 0xffff).toString(16) + " is not recorded");
            const count = Math.min(name.length, Math.max(0, (capacity >>> 0) - 1));
            if ((capacity >>> 0) > 0) {
                for (let i = 0; i < count; i++) view().setUint16((buffer >>> 0) + 2 * i, name.charCodeAt(i), true);
                view().setUint16((buffer >>> 0) + 2 * count, 0, true);
            }
            return count;
        },
    };
}
