export const currentProcess = -1, currentThread = -2;
const duplicateSameAccess = 2, stillActive = 259;
const invalidHandle = 6, notEnoughMemory = 8, notSupported = 50, invalidParameter = 87, noAccess = 998;

// Owned handle tokens are distinct across launches in the same JS realm.
let nextHandle = 0x20000000;
const lastHandle = 0x3fffffff;

// One kernel handle table per launch. The named USER32-era bindings (DuplicateHandle,
// CloseHandle, GetExitCodeThread) and the decision 0083 kernel32 registry (kernel32-host.mjs:
// events and the CoreLib CloseHandle) must see the same handles, as one Win32 process does.
// A launch is identified by the memory 0 it lends. A launch without memory gets a private
// table: none of its handle imports can write an output handle anyway.
const launchTables = new WeakMap();
export function kernelHandleTable(memory) {
    if (!(memory instanceof WebAssembly.Memory)) return createHandleTable();
    let table = launchTables.get(memory);
    if (!table) launchTables.set(memory, table = createHandleTable());
    return table;
}

function createHandleTable() {
    const handles = new Map();
    return {
        // The object a handle names: each pseudo handle stands for itself, an owned handle for
        // what it was created or duplicated from, anything else undefined.
        get: handle => handle === currentProcess ? currentProcess : handle === currentThread ? currentThread : handles.get(handle),
        // A fresh owned handle, or 0 when the realm-wide token space is exhausted. An object may be
        // named by several handles (DuplicateHandle); it counts them.
        add(object) {
            if (nextHandle > lastHandle) return 0;
            const handle = nextHandle++;
            handles.set(handle, object);
            if (typeof object === "object") object.handles = (object.handles ?? 0) + 1;
            return handle;
        },
        // Closes one handle. When the last handle of an object with a close() goes (an open
        // file, Stage 393), the object closes too.
        remove(handle) {
            const object = handles.get(handle);
            if (!handles.delete(handle)) return false;
            if (typeof object === "object" && --object.handles === 0) object.close?.();
            return true;
        },
    };
}

export function createThreadHandleHost(memory, currentThreadId, setError) {
    const handles = kernelHandleTable(memory);
    const kindOf = handles.get;

    function fail(error) {
        setError(error);
        return 0;
    }

    function duplicateHandle(sourceProcess, source, targetProcess, targetPointer, _access, inherit, options) {
        const address = targetPointer >>> 0;
        const view = address === 0 ? undefined : new DataView(memory.buffer);
        if (view && address > view.byteLength - 4) return fail(noAccess);

        // Windows clears the output handle even when duplication fails.
        view?.setUint32(address, 0, true);
        if (targetProcess === 0) return fail(invalidParameter);
        const kind = kindOf(source);
        if (kindOf(sourceProcess) !== currentProcess || kindOf(targetProcess) !== currentProcess || kind === undefined)
            return fail(invalidHandle);
        if (inherit !== 0 || options !== duplicateSameAccess) return fail(notSupported);
        const duplicate = handles.add(kind);
        if (duplicate === 0) return fail(notEnoughMemory);
        view?.setUint32(address, duplicate, true);
        return 1;
    }

    function getExitCodeThread(handle, resultPointer) {
        if (kindOf(handle) !== currentThread) return fail(invalidHandle);
        const address = resultPointer >>> 0;
        const view = new DataView(memory.buffer);
        if (address === 0 || address > view.byteLength - 4) return fail(noAccess);
        // The host invokes this import synchronously on the launch's live GUI thread.
        view.setUint32(address, stillActive, true);
        return 1;
    }

    function closeHandle(handle) {
        if (handle === currentProcess || handle === currentThread || handles.remove(handle)) return 1;
        return fail(invalidHandle);
    }

    return {
        getCurrentProcess: () => currentProcess,
        getCurrentThread: () => currentThread,
        getCurrentThreadId: currentThreadId,
        duplicateHandle,
        getExitCodeThread,
        closeHandle
    };
}
