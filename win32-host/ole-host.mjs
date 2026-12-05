// Issue #274, lane E of #329: the decision 0083 registry for OLE32 apartment initialization.
//
// One launch has one thread. Its COM apartment starts as the CLR leaves it before Main runs:
// "sta" for an [STAThread] Main (WinForms), "mta" otherwise. That initialization belongs to the
// runtime and is never undone. OleInitialize then follows Windows:
// - In an MTA it fails with RPC_E_CHANGED_MODE and initializes nothing.
// - Otherwise the first OLE initialization on the thread reports S_OK, even though the runtime
//   already initialized the STA, and a nested one S_FALSE. Stage 390 records both on Windows.
// - A reserved pointer other than NULL is E_INVALIDARG.
// OleUninitialize undoes one successful OleInitialize. One without a matching OleInitialize is
// diagnosed, because Windows would uninitialize the runtime's own apartment.
import { nativeBytes } from "./native-imports.mjs";

const sOk = 0, sFalse = 1, eInvalidArg = 0x80070057 | 0, rpcChangedMode = 0x80010106 | 0;
const stgInvalidParameter = 0x80030057 | 0;
// Decision 0150 (Stage 418): the class and type-library registries a launch can answer without modelling
// COM servers. GUID_NULL is never registered on Windows; any other CLSID or library is diagnosed, naming it.
const classNotRegistered = 0x80040154 | 0, typeLibraryNotRegistered = 0x8002801d | 0;
const isNullGuid = (state, address) => nativeBytes(state, address, 16).subarray(address >>> 0, (address >>> 0) + 16).every(b => b === 0);
function guidText(state, address) {
    const b = nativeBytes(state, address, 16).subarray(address >>> 0, (address >>> 0) + 16);
    const hex = i => b[i].toString(16).padStart(2, "0");
    return "{" + [3, 2, 1, 0].map(hex).join("") + "-" + [5, 4].map(hex).join("") + "-" + [7, 6].map(hex).join("") + "-" +
        [8, 9].map(hex).join("") + "-" + [10, 11, 12, 13, 14, 15].map(hex).join("") + "}";
}
function clearOutput(state, address) {
    new DataView(nativeBytes(state, address, 4).buffer).setUint32(address >>> 0, 0, true);
}
// Decision 0142 (Stage 416): PROPVARIANT types PropVariantClear frees nothing for. Clearing one zeroes the
// whole 16-byte PROPVARIANT. VT_EMPTY, VT_NULL, I2, I4, R4, R8, CY, DATE, ERROR, BOOL, DECIMAL, I1, UI1,
// UI2, UI4, I8, UI8, INT, UINT, FILETIME.
const valueVariantTypes = new Set([0, 1, 2, 3, 4, 5, 6, 7, 10, 11, 14, 16, 17, 18, 19, 20, 21, 22, 23, 64]);
// Types that own memory or an interface (BSTR, DISPATCH, UNKNOWN, LPSTR, LPWSTR, BLOB, STREAM, STORAGE,
// STREAMED_OBJECT, STORED_OBJECT, BLOB_OBJECT, CF, CLSID, VERSIONED_STREAM) and the VECTOR, ARRAY and
// BYREF forms. Clearing them needs the owning allocator or a Release; it is diagnosed until modelled.
const ownedVariantTypes = new Set([8, 9, 13, 30, 31, 65, 66, 67, 68, 69, 70, 71, 72, 73]);
const vectorArrayByref = 0x1000 | 0x2000 | 0x4000;
// Every base VARTYPE Windows defines (wtypes.h): 0-14, 16-31, 36-38, 64-73. A base type outside this set
// is unknown to Windows (zeroed, STG_E_INVALIDPARAMETER; Stage 416 records 0x7fff); a defined type that is
// neither a value type nor modelled above (VARIANT, VOID, HRESULT, PTR, SAFEARRAY, ...) is diagnosed.
const isDefinedVariantType = vt => vt <= 14 || vt >= 16 && vt <= 31 || vt >= 36 && vt <= 38 || vt >= 64 && vt <= 73;

// Win32Web: drag-and-drop targets per window (RegisterDragDrop). HRESULTs from winerror.h.
const dragDropNotRegistered = 0x80040100 | 0, dragDropAlreadyRegistered = 0x80040101 | 0, dragDropInvalidHwnd = 0x80040102 | 0,
    eOutOfMemory = 0x8007000e | 0;

export function createOleRegistry({ apartment = "sta", windows, callFunction } = {}) {
    if (apartment !== "sta" && apartment !== "mta") throw new TypeError("The launch apartment must be \"sta\" or \"mta\".");
    let oleInitializations = 0;
    const dropTargets = new Map(); // hwnd -> IDropTarget*
    // IUnknown::AddRef (slot 1) and Release (slot 2) through the object's vtable.
    function unknownCall(state, object, slot) {
        if (!callFunction) throw new Error("StandardWasm: ole32 drag and drop needs the launch's function-pointer calls");
        const view = new DataView(state.memory.buffer);
        const vtable = view.getUint32(object >>> 0, true);
        return callFunction(view.getUint32(vtable + 4 * slot, true), "stdcall:u32(p32)", object >>> 0);
    }
    return {
        // Win32Web: RegisterDragDrop and RevokeDragDrop keep each window's IDropTarget, holding a reference as
        // Windows does, with Windows' results: E_OUTOFMEMORY before OleInitialize (documented), E_INVALIDARG
        // for a null target, DRAGDROP_E_INVALIDHWND, _ALREADYREGISTERED and _NOTREGISTERED. Destroying a
        // window does not revoke it (the application must, as on Windows). Nothing in a launch starts an
        // OLE drag yet, so a registered target is not called (browser drops are not wired; TO DO, not faked).
        "ole32!RegisterDragDrop": (state, hwnd, target) => {
            if (oleInitializations === 0) return eOutOfMemory;
            if ((target >>> 0) === 0) return eInvalidArg;
            if (!windows?.hasWindow(hwnd >>> 0)) return dragDropInvalidHwnd;
            if (dropTargets.has(hwnd >>> 0)) return dragDropAlreadyRegistered;
            unknownCall(state, target, 1);
            dropTargets.set(hwnd >>> 0, target >>> 0);
            return sOk;
        },
        "ole32!RevokeDragDrop": (state, hwnd) => {
            if (!windows?.hasWindow(hwnd >>> 0)) return dragDropInvalidHwnd;
            const target = dropTargets.get(hwnd >>> 0);
            if (target === undefined) return dragDropNotRegistered;
            dropTargets.delete(hwnd >>> 0);
            unknownCall(state, target, 2);
            return sOk;
        },
        "ole32!OleInitialize": (state, reserved) => {
            if ((reserved >>> 0) !== 0) return eInvalidArg;
            if (apartment === "mta") return rpcChangedMode;
            return oleInitializations++ === 0 ? sOk : sFalse;
        },
        "ole32!OleUninitialize": () => {
            if (oleInitializations === 0)
                throw new Error("StandardWasm: ole32 OleUninitialize without a matching OleInitialize on the launch's thread.");
            oleInitializations--;
        },
        // Decision 0129 (Stage 415): CoCreateGuid, behind Guid.NewGuid on Windows. Windows makes a
        // random version 4 GUID (RFC 4122 variant); so does the launch, from crypto.getRandomValues.
        // A null output is E_INVALIDARG.
        "ole32!CoCreateGuid": (state, guid) => {
            if ((guid >>> 0) === 0) return eInvalidArg;
            const bytes = crypto.getRandomValues(new Uint8Array(16));
            bytes[7] = bytes[7] & 0x0f | 0x40; // Data3's top nibble: version 4 (little-endian high byte)
            bytes[8] = bytes[8] & 0x3f | 0x80; // Data4[0]'s top bits: variant 10
            nativeBytes(state, guid, 16).set(bytes, guid >>> 0);
            return sOk;
        },
        // Decision 0150 (Stage 418): CoCreateInstance(rclsid, pUnkOuter, dwClsContext, riid, ppv). A null
        // ppv is E_INVALIDARG; CLSID_NULL is REGDB_E_CLASSNOTREG with *ppv cleared. Other classes would need
        // their COM server and are diagnosed.
        "ole32!CoCreateInstance": (state, clsid, outer, context, iid, result) => {
            if ((result >>> 0) === 0) return eInvalidArg;
            if (isNullGuid(state, clsid)) { clearOutput(state, result); return classNotRegistered; }
            throw new Error("StandardWasm: ole32 CoCreateInstance of CLSID " + guidText(state, clsid) + " is not modelled.");
        },
        // LoadRegTypeLib(rguid, wVerMajor, wVerMinor, lcid, pptlib): the same rules for type libraries.
        "oleaut32!LoadRegTypeLib": (state, library, major, minor, lcid, result) => {
            if ((result >>> 0) === 0) return eInvalidArg;
            if (isNullGuid(state, library)) { clearOutput(state, result); return typeLibraryNotRegistered; }
            throw new Error("StandardWasm: oleaut32 LoadRegTypeLib of library " + guidText(state, library) + " " + major + "." + minor +
                " is not modelled.");
        },
        // Decision 0164 (Stage 515): CY arrives by value as two words, low then high (x86 stack order).
        // VarR8FromCy(CY cyIn, double* pdblOut) divides the scaled 64-bit integer by 10,000.
        "oleaut32!VarR8FromCy": (state, low, high, result) => {
            const value = Number(BigInt.asIntN(64, BigInt(high >>> 0) << 32n | BigInt(low >>> 0))) / 10000;
            new DataView(nativeBytes(state, result, 8).buffer).setFloat64(result >>> 0, value, true);
            return sOk;
        },
        // VarCyCmp(CY cyLeft, CY cyRight): VARCMP_LT 0, VARCMP_EQ 1 or VARCMP_GT 2, comparing signed values.
        "oleaut32!VarCyCmp": (state, leftLow, leftHigh, rightLow, rightHigh) => {
            const left = BigInt.asIntN(64, BigInt(leftHigh >>> 0) << 32n | BigInt(leftLow >>> 0));
            const right = BigInt.asIntN(64, BigInt(rightHigh >>> 0) << 32n | BigInt(rightLow >>> 0));
            return left < right ? 0 : left === right ? 1 : 2;
        },
        // Decision 0142 (Stage 416): PropVariantClear(PROPVARIANT*). A null pointer is S_OK. A value type
        // zeroes all 16 bytes; a type Windows doesn't know is STG_E_INVALIDPARAMETER, also zeroed.
        "ole32!PropVariantClear": (state, variant) => {
            if ((variant >>> 0) === 0) return sOk;
            const bytes = nativeBytes(state, variant, 16);
            const at = variant >>> 0;
            const vt = bytes[at] | bytes[at + 1] << 8;
            // Unknown to Windows first: a base type it doesn't define, or a flag outside VECTOR/ARRAY/BYREF.
            // Windows zeroes the PROPVARIANT even then (Stage 416, VARTYPE 0x7fff).
            if (!isDefinedVariantType(vt & 0xfff) || (vt & 0x8000) !== 0) {
                bytes.fill(0, at, at + 16);
                return stgInvalidParameter;
            }
            if ((vt & vectorArrayByref) !== 0 || ownedVariantTypes.has(vt))
                throw new Error("StandardWasm: ole32 PropVariantClear of VARTYPE 0x" + vt.toString(16) +
                    " is not modelled: it owns memory or an interface.");
            if (!valueVariantTypes.has(vt))
                throw new Error("StandardWasm: ole32 PropVariantClear of VARTYPE 0x" + vt.toString(16) + " is not modelled.");
            bytes.fill(0, at, at + 16);
            return sOk;
        },
    };
}
