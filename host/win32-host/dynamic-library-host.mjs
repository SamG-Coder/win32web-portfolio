export const nativeIndirectSignature = "platform:u32(i32,p32)";

export const scopedUtf16Signature = nativeIndirectSignature + ":scoped-utf16";
const indirectDispatchTypes = new Map();

// Re-export the callback as a Wasm function so the guest's import must match
// (i32 token, i32 scalar, i32 pointer) -> i32 at link time.
export function createNativeIndirectDispatch(invoke, scoped = false) {
    let type = indirectDispatchTypes.get(scoped);
    if (!type) {
        const arity = scoped ? 4 : 3;
        const parameters = Array(arity).fill(0x7f);
        type = new WebAssembly.Module(Uint8Array.of(
            0, 97, 115, 109, 1, 0, 0, 0,
            1, 5 + arity, 1, 0x60, arity, ...parameters, 1, 0x7f,
            2, 5, 1, 0, 0, 0, 0,
            7, 8, 1, 4, 0x63, 0x61, 0x6c, 0x6c, 0, 0 // export "call"
        ));
        indirectDispatchTypes.set(scoped, type);
    }
    const dispatch = scoped ? invoke : (token, input, pointer) => invoke(token, nativeIndirectSignature, input, pointer);
    return new WebAssembly.Instance(type, { "": { "": dispatch } }).exports.call;
}

const moduleNotFound = 126, entryPointNotFound = 127, invalidHandle = 6, invalidParameter = 87;
const searchSystem32 = 0x800;
const invalidValue = Symbol();
let nextId = 0x40000000;

function id() {
    if (nextId > 0x7fffffff) throw new RangeError("StandardWasm: exhausted dynamic library handles");
    return nextId++;
}

function libraryKey(name) {
    if (typeof name !== "string" || !/^[^\\/:*?"<>|\u0000-\u001f]+$/u.test(name) ||
        name.endsWith(".") || name.endsWith(" "))
        return undefined;
    const lower = name.toLowerCase();
    return lower.includes(".") ? lower : lower + ".dll";
}

function validEntryName(name) {
    return typeof name === "string" && name.length !== 0 && !name.includes("\0");
}

const types = new Map([
    ["i32", value => Number.isInteger(value) && (value | 0) === value ? value : invalidValue],
    ["u32", unsigned32],
    ["p32", unsigned32],
    ["i64", value => typeof value === "bigint" && BigInt.asIntN(64, value) === value ? value : invalidValue],
    ["u64", value => typeof value === "bigint" && value >= -(1n << 63n) && value < (1n << 64n)
        ? BigInt.asUintN(64, value) : invalidValue],
    ["f32", value => typeof value === "number" ? Math.fround(value) : invalidValue],
    ["f64", value => typeof value === "number" ? value : invalidValue],
    ["void", value => value === undefined ? value : invalidValue]
]);

// The 32-bit word types a retained managed callback accepts (decision 0107 words).
const wordTypes = new Set(["i32", "u32", "p32"].map(name => types.get(name)));

function unsigned32(value) {
    return Number.isInteger(value) && value >= -0x80000000 && value <= 0xffffffff ? value >>> 0 : invalidValue;
}

function parseSignature(signature) {
    const match = typeof signature === "string" &&
        /^(?:platform|stdcall|cdecl):([a-z0-9]+)\(([a-z0-9,]*)\)$/u.exec(signature);
    if (!match) return undefined;
    const result = types.get(match[1]);
    const parameters = match[2] ? match[2].split(",").map(name => name === "void" ? undefined : types.get(name)) : [];
    return result && parameters.every(Boolean) ? { parameters, result } : undefined;
}

// An instance owns explicit browser capabilities and their opaque handles.
// Loading a name never accesses the operating system or browser filesystem.
export function createDynamicLibraryHost(errors) {
    const libraries = new Map();
    const handles = new Map();
    const targets = new Map();

    function failure(code) {
        errors.system = code;
        return 0;
    }

    // An empty export map registers a module that loads but exports nothing the browser implements:
    // GetProcAddress on it fails with ERROR_PROC_NOT_FOUND, as Windows does for a missing export (#232, Stage 891).
    function registerLibrary(name, entries, resident = false) {
        const key = libraryKey(name);
        if (key === undefined || libraries.has(key) || !(entries instanceof Map))
            throw new TypeError("StandardWasm: invalid dynamic library registration");

        const exports = new Map();
        for (const [entry, method] of entries) {
            const signature = method?.signature;
            const invoke = method?.invoke;
            const scopedUtf16 = method?.scopedUtf16;
            const shape = parseSignature(signature);
            if (!validEntryName(entry) || typeof invoke !== "function" || !shape ||
                (scopedUtf16 !== undefined && (signature !== nativeIndirectSignature || typeof scopedUtf16 !== "function")))
                throw new TypeError("StandardWasm: invalid dynamic export registration");
            exports.set(entry, { signature, invoke, scopedUtf16, shape, library: key, entry });
        }
        const handle = resident ? id() : 0;
        const library = { name: key, exports, handle, resident, references: 0, tokens: new Map() };
        libraries.set(key, library);
        if (resident) handles.set(handle, library);
    }

    function loadLibrary(name, reserved = 0, flags = 0) {
        if (reserved !== 0 || (flags !== 0 && flags !== searchSystem32))
            return failure(invalidParameter);
        const library = libraries.get(libraryKey(name));
        if (!library) return failure(moduleNotFound);

        if (!library.handle) {
            library.handle = id();
            handles.set(library.handle, library);
        }
        library.references++;
        return library.handle;
    }

    function getModuleHandle(name) {
        return libraries.get(libraryKey(name))?.handle || failure(moduleNotFound);
    }

    function getProcAddress(handle, name) {
        const library = handles.get(handle);
        if (!library) return failure(invalidHandle);
        const target = library.exports.get(name);
        if (!target) return failure(entryPointNotFound);
        const previous = library.tokens.get(name);
        if (previous !== undefined) return previous;

        const token = id();
        targets.set(token, target);
        library.tokens.set(name, token);
        return token;
    }

    // An unknown handle, 0 included, is ERROR_MOD_NOT_FOUND, as Windows x86 reports it (Stage 419).
    function freeLibrary(handle) {
        const library = handles.get(handle);
        if (!library || library.references === 0) return failure(moduleNotFound);
        if (--library.references === 0 && !library.resident) {
            for (const token of library.tokens.values()) targets.delete(token);
            library.tokens.clear();
            handles.delete(handle);
            library.handle = 0;
        }
        return 1;
    }

    // Decision 0130: a managed delegate retained for the launch. It answers to any stdcall (or
    // platform, which is stdcall on Windows x86) signature of the same word count and result kind:
    // every word is 32 bits wide, and the guest entry reinterprets the bits as its own types.
    function retainCallback(words, returns, call) {
        if (!Number.isInteger(words) || words < 0 || typeof returns !== "boolean" || typeof call !== "function")
            throw new TypeError("StandardWasm: invalid managed callback registration");
        const token = id();
        targets.set(token, { retained: { words, returns, call }, library: "managed", entry: "delegate" });
        return token;
    }

    function retainedShape(retained, signature) {
        if (typeof signature !== "string" || !/^(?:platform|stdcall):/u.test(signature)) return undefined;
        const shape = parseSignature(signature);
        if (!shape || shape.parameters.length !== retained.words ||
            !shape.parameters.every(parameter => wordTypes.has(parameter)) ||
            (retained.returns ? !wordTypes.has(shape.result) : shape.result !== types.get("void"))) return undefined;
        return shape;
    }

    function dispatch(token, signature, args, units) {
        const target = targets.get(token);
        if (!target) throw new Error("StandardWasm: unregistered dynamic export token");
        if (target.retained) {
            const shape = retainedShape(target.retained, signature);
            if (!shape || units !== undefined || args.length !== shape.parameters.length)
                throw new TypeError("StandardWasm: managed callback signature mismatch for " + signature);
            const values = args.map((argument, index) => shape.parameters[index](argument));
            if (values.includes(invalidValue)) throw new TypeError("StandardWasm: invalid managed callback argument");
            const value = target.retained.call(...values);
            return target.retained.returns ? shape.result(value) : undefined;
        }
        const label = target.library + "!" + target.entry;
        const { parameters, result } = target.shape;
        if (target.signature !== signature || args.length !== parameters.length)
            throw new TypeError("StandardWasm: dynamic export signature mismatch for " + label);
        const values = args.map((argument, index) => parameters[index](argument));
        if (values.includes(invalidValue))
            throw new TypeError("StandardWasm: invalid dynamic export argument for " + label);
        if (units !== undefined && typeof target.scopedUtf16 !== "function")
            throw new TypeError("StandardWasm: dynamic export does not accept scoped UTF-16 for " + label);
        const value = result(units === undefined ? target.invoke(...values) : target.scopedUtf16(...values, units));
        if (value === invalidValue)
            throw new TypeError("StandardWasm: invalid dynamic export result for " + label);
        return value;
    }

    function invoke(token, signature, ...args) {
        return dispatch(token, signature, args, undefined);
    }

    // A scoped provider must finish synchronously, respect the available
    // units, and neither retain the pointer nor re-enter managed code.
    function invokeScoped(token, input, pointer, availableUnits) {
        if (!Number.isInteger(availableUnits) || availableUnits < -1)
            throw new TypeError("StandardWasm: invalid scoped UTF-16 extent");
        return dispatch(token, nativeIndirectSignature, [input, pointer], availableUnits);
    }

    // Decision 0148: a guest calli over ABI words. Returns undefined for a token this host did not issue.
    function invokeWords(token, words, returns) {
        const target = targets.get(token >>> 0);
        if (!target) return undefined;
        if (target.retained) {
            if (words.length !== target.retained.words || returns !== target.retained.returns)
                throw new TypeError("StandardWasm: managed callback called with a different word signature");
            const value = target.retained.call(...words);
            return returns ? value | 0 : 0;
        }
        const label = target.library + "!" + target.entry;
        const { parameters, result } = target.shape;
        if (words.length !== parameters.length || target.scopedUtf16 !== undefined)
            throw new TypeError("StandardWasm: native call word signature mismatch for " + label);
        const values = words.map((word, index) => parameters[index](word));
        if (values.includes(invalidValue)) throw new TypeError("StandardWasm: invalid native call argument for " + label);
        const value = result(target.invoke(...values));
        if (value === invalidValue) throw new TypeError("StandardWasm: invalid native call result for " + label);
        return returns ? Number(value) | 0 : 0;
    }

    const hasTarget = (token, signature) => {
        const target = targets.get(token);
        return target?.retained ? retainedShape(target.retained, signature) !== undefined : target?.signature === signature;
    };
    const hasLibrary = name => libraries.has(libraryKey(name));
    // The registered (lower-case) name of a loaded module's handle, or undefined (GetModuleFileNameW).
    const moduleName = handle => handles.get(handle >>> 0)?.name;

    return { registerLibrary, loadLibrary, getModuleHandle, getProcAddress, freeLibrary, invoke, invokeScoped, hasTarget, hasLibrary,
        retainCallback, invokeWords, moduleName };
}
