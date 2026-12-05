import { readPeResource } from "./pe.mjs";
import { createActivationContexts } from "./activation-context.mjs";
import { createDpiAwareness, dpiImportNames } from "./dpi-awareness.mjs";
import { createDisplayContexts, displayContextImportNames } from "./display-context.mjs";
import { createFullPathHost } from "./full-path-host.mjs";
import { createFilePathHost } from "./long-path-host.mjs";
import { createAdjustWindowRectExForDpi } from "./window-rect.mjs";
import { createThreadMessageQueue, createWindowMessageRegistration } from "./window-messages.mjs";
import { createWindowEventPublisher } from "./window-events.mjs";
import { createWindowSender } from "./window-send.mjs";
import { createWindowPaint, paintImportNames } from "./window-paint.mjs";
import { createThreadHandleHost } from "./thread-handle-host.mjs";
import { createWindowStationHost } from "./window-station-host.mjs";
import { createSystemClasses } from "./system-classes.mjs";
import { mouseState } from "./mouse-input.mjs";
import { createDefaultWindowProcedure, createWindowClassState, createWindowCreation,
    createWindowRectQueries, createWindowState, windowImportNames } from "./window-state.mjs";

export const win32ImportModule = "standardwasm:win32";
export const win32MemoryImports = new Set([
    "getModuleHandleW", "loadLibraryExW", "getProcAddress", "createActCtxW", "getCurrentActCtx", "activateActCtx", "bCryptGenRandom",
    "registerClassW", "getClassInfoW", "createWindowExW", "getFullPathNameW", "getLongPathNameW", "redrawWindow", "invalidateRect", "registerWindowMessageW",
    "adjustWindowRectExForDpi", "getWindowThreadProcessId", "duplicateHandle", "getExitCodeThread", "getUserObjectInformationW",
    "peekMessageW", "getWindowRect", "getClientRect", "deleteFileW", "sendMessageTimeoutW", ...paintImportNames
]);
export const win32ImportNames = new Set([
    ...win32MemoryImports, ...dpiImportNames, ...windowImportNames, ...displayContextImportNames,
    "callWindowProcW", "setClassLongW", "deactivateActCtx", "releaseActCtx",
    "getCurrentProcess", "getCurrentThread", "getCurrentThreadId", "closeHandle", "getProcessWindowStation",
    "getLastSystemError", "setLastSystemError", "getLastPInvokeError", "setLastPInvokeError", "postThreadMessageW", "postMessageW",
    "notifyWinEvent", "enumThreadWindows"
]);

const moduleNotFound = 126;
const noAccess = 998;
const invalidWindowHandle = 1400;
const invalidWin32Parameter = 87;
const invalidParameter = 0xc000000d | 0, invalidHandle = 0xc0000008 | 0, unsuccessful = 0xc0000001 | 0;
const executableHandle = 1;
const windowProcedureSignature = "stdcall:i32(p32,u32,u32,i32)";
const decoder = new TextDecoder("utf-16le", { ignoreBOM: true });
const normalize = name => name.replaceAll("\\", "/").toLowerCase();

// Reader for the native UTF-16 buffer, shared by both library APIs.
function readWideString(memory, address) {
    const bytes = memory.buffer;
    const view = new DataView(bytes);
    let end = address;
    while (end + 1 < view.byteLength && view.getUint16(end, true) !== 0) end += 2;
    if (end + 1 >= view.byteLength) return null;
    return decoder.decode(new Uint8Array(bytes, address, end - address));
}

export function createNativeSymbolLookup(memory, libraries, errors) {
    return function getNativeSymbol(_state, handle, pointer) {
        const address = pointer >>> 0;
        const name = address === 0 ? null : readWideString(memory, address);
        if (name === null) {
            errors.system = noAccess;
            return 0;
        }
        // The generated thunk applies the original QCall's throwOnError flag.
        return libraries.getProcAddress(handle, name);
    };
}

let nextSystemClassLibrary = 1;

export function createWin32Host(memory, executablePath, assets = [], windows = createWindowState(),
    errors = { system: 0, pinvoke: 0 }, dynamicLibraries, windowCreationMetrics, win32FileSystem, desktop = false,
    displayCapabilities, onWinEvent, gdi) {
    let runtimeFiles; // Win32Web: set by useRuntimeFiles
    if (desktop && dynamicLibraries && !dynamicLibraries.hasLibrary("user32.dll")) {
        dynamicLibraries.registerLibrary("user32.dll", new Map([["DefWindowProcW", {
            signature: windowProcedureSignature,
            invoke: createDefaultWindowProcedure(memory, windows)
        }]]), true);
    }
    const byPath = new Map();
    const byBaseName = new Map();
    const moduleImages = new Map();
    const baseName = name => name.slice(name.lastIndexOf("/") + 1);
    function register(path, handle) {
        const name = normalize(path);
        if (!name || byPath.has(name)) return false;
        byPath.set(name, handle);
        const leaf = baseName(name);
        if (!byBaseName.has(leaf)) byBaseName.set(leaf, handle);
        return true;
    }
    if (executablePath) register(executablePath, executableHandle);
    let nextHandle = executableHandle + 1;
    // File-backed manifested DLLs can provide Win32 activation-context
    // resources. Images unpacked from a bundle keep the managed fallback.
    for (const asset of assets) {
        if (!asset.loadedFromBytes && readPeResource(asset.bytes, 24, 2, 0) &&
            register(asset.path, nextHandle)) moduleImages.set(nextHandle++, asset.bytes);
    }
    // The running executable's own image (handle 1, GetModuleHandleW(NULL)) when its file is among
    // the assets, for moduleImage. It does not change GetModuleHandleW.
    const executableImage = executablePath === undefined ? undefined : assets.find(asset =>
        !asset.loadedFromBytes && typeof asset.path === "string" && normalize(asset.path) === normalize(executablePath))?.bytes;

    const setError = value => { errors.system = value; };
    function getWindowThreadProcessId(handle, processPointer) {
        const owner = windows.getWindowOwner(handle);
        if (!owner) {
            setError(invalidWindowHandle);
            return 0;
        }
        const address = processPointer >>> 0;
        if (address !== 0) {
            const view = new DataView(memory.buffer);
            if (address > view.byteLength - 4) {
                setError(noAccess);
                return 0;
            }
            view.setUint32(address, owner.processId, true);
        }
        return owner.threadId;
    }
    const isProcedure = token => dynamicLibraries?.hasTarget(token, windowProcedureSignature);
    const classes = createWindowClassState(memory, isProcedure, setError);
    windows.useClassState?.(classes);
    // Lane D2, decision 0170: the BUTTON and STATIC system classes. Their window procedures are host
    // functions registered as ordinary WNDPROC tokens, so creation, subclassing and CallWindowProcW
    // treat them like any other procedure.
    let systemClasses;
    if (dynamicLibraries) {
        // Each win32 host binds its own procedures (its windows and memory) under its own name.
        const libraryName = "standardwasm-system-classes-" + nextSystemClassLibrary++ + ".dll";
        systemClasses = createSystemClasses({ memory, windows, mouse: mouseState(windows),
            defWindowProc: createDefaultWindowProcedure(memory, windows), windowPaint: () => paint.imports,
            windowDC: () => displayContexts,
            // Win32Web: composite controls (ComboBox) create their parts with the host's own CreateWindowExW.
            createWindow: (...args) => createWindowExW(...args),
            // Win32Web: guest function pointers (a rich edit's EDITSTREAM callback), through the launch's calls.
            callFunction: (pointer, signature, ...args) => dynamicLibraries.invoke(pointer >>> 0, signature, ...args) });
        dynamicLibraries.registerLibrary(libraryName, new Map(systemClasses.map(({ name, procedure }) =>
            [name + "WindowProcedure", { signature: windowProcedureSignature, invoke: procedure }])), true);
        const library = dynamicLibraries.getModuleHandle(libraryName);
        for (const { name, procedure, ...fields } of systemClasses)
            classes.registerSystemClass(name, { ...fields, procedure: dynamicLibraries.getProcAddress(library, name + "WindowProcedure") });
    }
    // (Declared before use by the system classes' createWindow, which runs only after the host exists.)
    let createWindowExW;
    const bindProcedure = token => isProcedure(token)
        ? (handle, message, wparam, lparam) => dynamicLibraries.invoke(token, windowProcedureSignature, handle, message, wparam, lparam)
        : undefined;
    // gdi: lane D's gdi-host, which owns window DCs (decision 0116).
    const displayContexts = createDisplayContexts(windows, hwnd => classes.style(windows.getWindowClass(hwnd)),
        displayCapabilities, gdi);
    const paint = createWindowPaint(memory, windows, displayContexts, setError, gdi);
    windows.usePaint?.(paint.imports);
    createWindowExW = createWindowCreation(memory, windows, classes, bindProcedure, setError, windowCreationMetrics);
    const getWindowLong = (handle, index) => windows.getWindowLong(handle, index, setError);
    function setWindowLong(handle, index, token) {
        // Stage 449: GWLP_HWNDPARENT sets a top-level window's owner (Form.Owner).
        if ((index | 0) === -8) return windows.setOwner(handle, token, setError);
        // Win32Web: every index but the window procedure is a plain field (window-state setWindowLongValue).
        if ((index | 0) !== -4) return windows.setWindowLongValue(handle, index, token, setError);
        return windows.setWindowProcedure(handle, index, token, procedure => {
            const dispatch = bindProcedure(procedure);
            return dispatch && ((message, wparam, lparam) => dispatch(handle, message, wparam, lparam));
        }, setError);
    }

    function loadLibraryExW(pointer, reserved, flags) {
        const address = pointer >>> 0;
        if (!address) {
            errors.system = invalidWin32Parameter;
            return 0;
        }
        const name = readWideString(memory, address);
        if (name === null) {
            errors.system = noAccess;
            return 0;
        }
        return dynamicLibraries.loadLibrary(name, reserved, flags);
    }

    function getProcAddress(handle, pointer) {
        const address = pointer >>> 0;
        // The Win32 API treats values below 64 KiB as ordinals. The
        // registered browser providers currently advertise named exports.
        if (address <= 0xffff) return dynamicLibraries.getProcAddress(handle, address);
        const bytes = new Uint8Array(memory.buffer);
        const end = bytes.indexOf(0, address);
        if (end < 0) {
            errors.system = noAccess;
            return 0;
        }
        // Preserve the raw PCSTR bytes. In particular, export lookup is
        // case-sensitive and does not normalize or decode a UTF-8 name.
        let name = "";
        for (let at = address; at < end; at++) name += String.fromCharCode(bytes[at]);
        return dynamicLibraries.getProcAddress(handle, name);
    }

    function getModuleHandleW(pointer) {
        const address = pointer >>> 0;
        if (!address) return executableHandle;
        const text = readWideString(memory, address);
        if (text === null) {
            errors.system = noAccess;
            return 0;
        }
        const requested = normalize(text);
        let name = requested;
        if (name) {
            const leaf = baseName(name);
            if (!leaf.includes(".")) name += ".dll";
            else if (leaf.endsWith(".")) name = name.slice(0, -1);
            const handle = (name.includes("/") ? byPath : byBaseName).get(name);
            if (handle !== undefined) return handle;
        }
        if (dynamicLibraries) return dynamicLibraries.getModuleHandle(requested);
        errors.system = moduleNotFound;
        return 0;
    }

    function findManifest(handle, id) {
        const image = moduleImages.get(handle);
        return image && readPeResource(image, 24, id, 0);
    }

    function bCryptGenRandom(algorithm, pointer, length, flags) {
        // CoreLib requests the system-preferred generator with no provider handle.
        if ((flags & 2) === 0) return invalidHandle;
        if (algorithm !== 0 || (flags & ~3) !== 0) return invalidParameter;
        const start = pointer >>> 0, count = length >>> 0;
        const buffer = memory.buffer;
        if (start === 0 || start > buffer.byteLength || count > buffer.byteLength - start) return invalidParameter;
        try {
            for (let offset = 0; offset < count; offset += 65536)
                globalThis.crypto.getRandomValues(new Uint8Array(buffer, start + offset, Math.min(65536, count - offset)));
        } catch {
            return unsuccessful;
        }
        return 0;
    }

    return {
        // Lane D2 (decision 0170): connects the launch's native registry (gdi32, user32 DrawTextW,
        // uxtheme) for the system classes' painting. Not a Wasm import.
        // Win32Web: the app runtime's own files ({ read(path) }, see activation-context.mjs), for a host
        // with no launch filesystem.
        useRuntimeFiles(files) { runtimeFiles = files; },
        useNativeRegistry(registry) {
            systemClasses?.useNativeRegistry(registry);
        },
        // Lane D2 (#417, decision 0139): the PE file image behind a module handle this host
        // returned, for resource lookups such as LoadIconW(hInstance, ...). Covers the executable
        // (when its file is an asset) and the manifested DLLs GetModuleHandleW resolves. Any other
        // handle, including browser native-library handles, returns undefined; the caller reports
        // a located error rather than guessing. Not a Wasm import (it is not in win32ImportNames).
        moduleImage(handle) {
            const key = handle >>> 0;
            return key === executableHandle ? executableImage : moduleImages.get(key);
        },
        getModuleHandleW,
        loadLibraryExW,
        getProcAddress,
        getFullPathNameW: createFullPathHost(memory, win32FileSystem, errors),
        ...createFilePathHost(memory, win32FileSystem, errors),
        // Only this registry's explicitly bound WNDPROC tokens are callable.
        callWindowProcW(token, hwnd, message, wparam, lparam) {
            return dynamicLibraries.invoke(token, windowProcedureSignature, hwnd, message, wparam, lparam);
        },
        ...createActivationContexts(memory, findManifest, value => { errors.system = value; }, win32FileSystem, () => runtimeFiles),
        ...createDpiAwareness(value => { errors.system = value; }, windows),
        getDC: hwnd => displayContexts.getDC(hwnd),
        getWindowDC: hwnd => displayContexts.getWholeWindowDC(hwnd),
        getDCEx: (hwnd, region, flags) => displayContexts.getDCEx(hwnd, region, flags),
        releaseDC: displayContexts.releaseDC,
        getDeviceCaps: displayContexts.getDeviceCaps,
        isWindow: handle => windows.hasWindow(handle) ? 1 : 0,
        isWindowVisible: handle => windows.isWindowVisible(handle) ? 1 : 0,
        getActiveWindow: () => windows.getActiveWindow(),
        setActiveWindow: handle => windows.setActiveWindow(handle, setError),
        getFocus: () => windows.getFocus(),
        setFocus: handle => windows.setFocus(handle, setError),
        isWindowEnabled: handle => windows.isWindowEnabled(handle),
        enableWindow: (handle, enable) => windows.enableWindow(handle, enable),
        getWindowLongW: getWindowLong,
        getWindowLongPtrW: getWindowLong,
        getWindowThreadProcessId,
        setWindowLongW: setWindowLong,
        setWindowLongPtrW: setWindowLong,
        setClassLongW: (hwnd, index, procedure) => classes.setClassProcedure(windows.getWindowClass(hwnd), index, procedure),
        registerClassW: classes.registerClassW,
        getClassInfoW: classes.getClassInfoW,
        createWindowExW,
        ...createWindowRectQueries(memory, windows, setError),
        ...paint.imports,
        adjustWindowRectExForDpi: createAdjustWindowRectExForDpi(memory, setError),
        ...createThreadHandleHost(memory, () => windows.getCurrentThreadId(), setError),
        ...createThreadMessageQueue(memory, windows, setError, paint.nextPaint, paint.paintPending),
        notifyWinEvent: createWindowEventPublisher(windows, onWinEvent),
        enumThreadWindows: createThreadWindowEnumerator(windows),
        sendMessageTimeoutW: createWindowSender(memory, windows, setError),
        ...createWindowStationHost(memory, desktop, setError),
        registerWindowMessageW: createWindowMessageRegistration(memory, setError),
        bCryptGenRandom,
        getLastSystemError: () => errors.system,
        setLastSystemError: value => { errors.system = value | 0; },
        getLastPInvokeError: () => errors.pinvoke,
        setLastPInvokeError: value => { errors.pinvoke = value | 0; }
    };
}

// Stage 361: EnumThreadWindows. The callback arrives as a decision 0098 token: the
// guest's table-2 target slot and the compiled entry for its signature. The entry is
// called synchronously, before this import returns, so the token is never retained.
function createThreadWindowEnumerator(windows) {
    return (thread, target, entry, payload) => {
        const next = windows.openThreadWindows(thread);
        // WNDENUMPROC returns BOOL: zero stops the enumeration, and the API then
        // reports FALSE. The tested Windows build reports TRUE for an empty thread.
        for (let window = next(); window !== 0; window = next())
            if (entry(target, window, payload) === 0) return 0;
        return 1;
    };
}
