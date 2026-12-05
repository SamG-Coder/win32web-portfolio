// #206 / lane E of #329 (decision 0123): the decision 0083 registry for CoreCLR's
// System.Globalization.Native entries, answered by real ICU in Wasm. The ICU sidecar (lane B,
// icu-sidecar.mjs: createIcuSidecar(module, icuData)) links Microsoft's own globalization PAL and the
// stock browser-wasm ICU archives, so each entry here only moves arguments between the guest's memory
// 0 and the sidecar's memory and calls the PAL function of the same name. No globalization logic lives
// in this file.
//
// Without a sidecar the registry is empty: the library is absent, and every call is the CLR's located
// DllNotFoundException (decision 0083), never a stub. With one, LoadICU reports what the sidecar's own
// LoadICU returned when the launch installed it.
//
// Arguments are described per entry (see signatures):
//   "w"            a word passed unchanged (int, uint, enum, flags)
//   "h"            a sort handle the sidecar issued through GetSortHandle; anything else is diagnosed
//   "s"            a NUL-terminated UTF-16 string, or NULL
//   "z"            a NUL-terminated UTF-8 string, or NULL
//   ["in", n]      UTF-16 input of argument n units
//   ["out", n]     UTF-16 output with a capacity of argument n units (NULL allowed), copied back whole
//   ["outBytes", n] byte output with a capacity of argument n bytes, copied back whole
//   ["outU16", n]  n 16-bit output values (CalendarId arrays)
//   ["fixedOut", k] UTF-16 output of exactly k units
//   "i4"           an int* output (NULL allowed)
//   "handleOut"    an IntPtr* that receives a new sort handle
import { nativeBytes } from "./native-imports.mjs";

const dll = "system.globalization.native!";

export const signatures = Object.freeze({
    GetLocaleName: ["s", ["out", 2], "w"],
    IsPredefinedLocale: ["s"],
    GetLocaleInfoString: ["s", "w", ["out", 3], "w", "s"],
    GetLocaleInfoInt: ["s", "w", "i4"],
    GetLocaleInfoGroupingSizes: ["s", "w", "i4", "i4"],
    GetLocaleTimeFormat: ["s", "w", ["out", 3], "w"],
    GetSortHandle: ["z", "handleOut"],
    CloseSortHandle: ["h"],
    GetSortVersion: ["h"],
    CompareString: ["h", ["in", 2], "w", ["in", 4], "w", "w"],
    StartsWith: ["h", ["in", 2], "w", ["in", 4], "w", "w", "i4"],
    EndsWith: ["h", ["in", 2], "w", ["in", 4], "w", "w", "i4"],
    IndexOf: ["h", ["in", 2], "w", ["in", 4], "w", "w", "i4"],
    LastIndexOf: ["h", ["in", 2], "w", ["in", 4], "w", "w", "i4"],
    GetSortKey: ["h", ["in", 2], "w", ["outBytes", 4], "w", "w"],
    InitOrdinalCasingPage: ["w", ["fixedOut", 256]],
    ChangeCase: [["in", 1], "w", ["out", 3], "w", "w"],
    ChangeCaseInvariant: [["in", 1], "w", ["out", 3], "w", "w"],
    ChangeCaseTurkish: [["in", 1], "w", ["out", 3], "w", "w"],
    NormalizeString: ["w", ["in", 2], "w", ["out", 4], "w"],
    IsNormalized: ["w", ["in", 2], "w"],
    ToAscii: ["w", ["in", 2], "w", ["out", 4], "w"],
    ToUnicode: ["w", ["in", 2], "w", ["out", 4], "w"],
    GetCalendars: ["s", ["outU16", 2], "w"],
    GetCalendarInfo: ["s", "w", "w", ["out", 4], "w"],
    GetJapaneseEraStartDate: ["w", "i4", "i4", "i4"],
    GetLatestJapaneseEra: [],
    IanaIdToWindowsId: ["s", ["out", 2], "w"],
    WindowsIdToIanaId: ["s", "s", ["out", 3], "w"],
    GetLocales: [["out", 1], "w"],
});

// Entries the WinForms launch reaches but this registry cannot serve: they call back into managed
// code or load ICU from the application directory, which the browser sidecar replaces.
const unmodelled = Object.freeze({
    EnumCalendarInfo: "calls a managed callback for every calendar entry",
    InitICUFunctions: "binds an application-local ICU, which the launch's sidecar replaces",
});

// icu: a sidecar from createIcuSidecar, or undefined. loaded: what its GlobalizationNative_LoadICU
// returned, after installIcuData (lane B's startup order).
export function createGlobalizationRegistry({ icu } = {}) {
    if (!icu) return {};
    const loaded = icu.call("GlobalizationNative_LoadICU");
    const sortHandles = new Set();
    const registry = {
        [dll + "GlobalizationNative_LoadICU"]: () => loaded,
        [dll + "GlobalizationNative_GetICUVersion"]: () => icu.version,
    };
    for (const [name, reason] of Object.entries(unmodelled))
        registry[dll + "GlobalizationNative_" + name] = () => {
            throw new Error("StandardWasm: System.Globalization.Native " + name + " " + reason + "; it is not modelled.");
        };
    // Only the entries the sidecar exports: the browser-wasm PAL lacks some Windows-only ones
    // (IanaIdToWindowsId, WindowsIdToIanaId), and an absent entry is the CLR's located
    // EntryPointNotFoundException, as for a DLL that lacks it.
    for (const [name, shape] of Object.entries(signatures)) {
        if (icu.exports && typeof icu.exports["GlobalizationNative_" + name] !== "function") continue;
        registry[dll + "GlobalizationNative_" + name] = (state, ...args) => invoke(state, name, shape, args);
    }
    return registry;

    function invoke(state, name, shape, args) {
        const loans = [];
        const words = [];
        // A sidecar allocation; the sidecar's buffer is reread after each one (memory may grow).
        const alloc = bytes => {
            const pointer = icu.alloc(Math.max(bytes, 2));
            if (!pointer) throw new Error("StandardWasm: the ICU sidecar is out of memory.");
            loans.push(pointer);
            return pointer;
        };
        const sidecarBytes = () => new Uint8Array(icu.memory.buffer);
        const guestUnitsUntilNul = (address, unit) => {
            const bytes = nativeBytes(state, address, unit);
            let end = address >>> 0;
            while (true) {
                if (end + unit > bytes.length) throw Error("StandardWasm: access violation at native address " + bytes.length);
                if (unit === 1 ? bytes[end] === 0 : bytes[end] === 0 && bytes[end + 1] === 0) break;
                end += unit;
            }
            return end + unit - (address >>> 0);
        };
        const copyIn = (address, length) => {
            const pointer = alloc(length);
            if (length) sidecarBytes().set(nativeBytes(state, address, length).subarray(address >>> 0, (address >>> 0) + length), pointer);
            return pointer;
        };
        const outputs = [];
        try {
            shape.forEach((kind, index) => {
                const value = args[index];
                if (kind === "w") return words.push(value);
                if (kind === "h") {
                    if (!sortHandles.has(value >>> 0))
                        throw new Error("StandardWasm: System.Globalization.Native " + name + " was given a sort handle the host did not issue.");
                    return words.push(value);
                }
                if (kind === "s" || kind === "z") {
                    if ((value >>> 0) === 0) return words.push(0);
                    return words.push(copyIn(value, guestUnitsUntilNul(value, kind === "s" ? 2 : 1)));
                }
                if (kind === "i4" || kind === "handleOut") {
                    if ((value >>> 0) === 0) return words.push(0);
                    nativeBytes(state, value, 4);
                    const pointer = alloc(4);
                    outputs.push({ kind, guest: value, pointer, bytes: 4 });
                    return words.push(pointer);
                }
                const [form, size] = kind;
                const units = form === "fixedOut" ? size : args[size] >>> 0;
                const width = form === "outBytes" ? 1 : 2;
                if (form === "in") return words.push((value >>> 0) === 0 ? 0 : copyIn(value, units * 2));
                if ((value >>> 0) === 0) return words.push(0);
                nativeBytes(state, value, units * width);
                const pointer = alloc(units * width);
                outputs.push({ kind: form, guest: value, pointer, bytes: units * width });
                return words.push(pointer);
            });
            const result = icu.call("GlobalizationNative_" + name, ...words);
            const sidecar = sidecarBytes();
            for (const output of outputs) {
                const source = sidecar.subarray(output.pointer, output.pointer + output.bytes);
                if (output.kind === "handleOut") {
                    const handle = new DataView(source.buffer, source.byteOffset, 4).getUint32(0, true);
                    if (handle) sortHandles.add(handle);
                }
                nativeBytes(state, output.guest, output.bytes).set(source, output.guest >>> 0);
            }
            if (name === "CloseSortHandle") sortHandles.delete(args[0] >>> 0);
            return result;
        } finally {
            for (const pointer of loans) icu.free(pointer);
        }
    }
}
