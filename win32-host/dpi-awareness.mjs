export const dpiImportNames = [
    "isValidDpiAwarenessContext", "setProcessDpiAwarenessContext", "setProcessDPIAware",
    "setProcessDpiAwareness", "getThreadDpiAwarenessContext", "areDpiAwarenessContextsEqual",
    "getAwarenessFromDpiAwarenessContext", "isProcessDPIAware", "getProcessDpiAwareness", "getWindowDpiAwarenessContext"
];

const unaware = -1;
const systemAware = -2;
const unawareGdiScaled = -5;
const invalidParameter = 87;
const accessDenied = 5;
const hresultInvalidParameter = 0x80070057 | 0;
const hresultAccessDenied = 0x80070005 | 0;
const isValid = value => value >= unawareGdiScaled && value <= unaware;

// Stage 448: the process awareness is shared per launch (keyed by its window state), so the typed
// user32 registry's GetDpiForSystem sees what SetProcessDpiAwarenessContext set.
const launches = new WeakMap();
export function processDpiAwareness(windows) {
    let state = launches.get(windows);
    if (!state) launches.set(windows, state = { context: 0 });
    return state;
}

// True once the process is system or per-monitor aware; an unaware process sees 96 DPI.
export function isProcessDpiAware(windows) {
    const context = processDpiAwareness(windows).context || unaware;
    return context !== unaware && context !== unawareGdiScaled;
}

export function createDpiAwareness(setSystemError, windows) {
    // One process and one managed thread per launcher instance. Opaque Win32
    // thread-context handles are represented by their equivalent constants.
    const shared = windows ? processDpiAwareness(windows) : { context: 0 };
    const current = () => shared.context || unaware;

    function trySet(value) {
        if (!isValid(value)) return invalidParameter;
        if (shared.context) return accessDenied;
        shared.context = value;
        return 0;
    }

    function awareness(value) {
        if (!isValid(value)) return -1;
        if (value === unaware || value === unawareGdiScaled) return 0;
        return value === systemAware ? 1 : 2;
    }

    return {
        isValidDpiAwarenessContext: value => Number(isValid(value)),
        setProcessDpiAwarenessContext(value) {
            const error = trySet(value);
            if (error) setSystemError(error);
            return Number(!error);
        },
        setProcessDPIAware() {
            if (!shared.context) shared.context = systemAware;
            return 1;
        },
        setProcessDpiAwareness(value) {
            const error = trySet(value >= 0 && value <= 2 ? -1 - value : 0);
            if (!error) return 0;
            setSystemError(error);
            return error === accessDenied ? hresultAccessDenied : hresultInvalidParameter;
        },
        getThreadDpiAwarenessContext: current,
        // A window's context is the thread's when the window was created (documented). One thread and no
        // SetThreadDpiAwarenessContext, so that is the process context; a stale or null HWND answers NULL with
        // ERROR_INVALID_WINDOW_HANDLE (TO RECORD: Windows' last error here).
        getWindowDpiAwarenessContext(hwnd) {
            if (!windows?.hasWindow?.(hwnd >>> 0)) { setSystemError(1400); return 0; }
            return current();
        },
        areDpiAwarenessContextsEqual: (first, second) => Number(first === second && isValid(first)),
        getAwarenessFromDpiAwarenessContext: awareness,
        getProcessDpiAwareness(handle) {
            const valid = handle === 0 || handle === -1;
            if (!valid) setSystemError(invalidParameter);
            return valid ? [0, awareness(current())] : [hresultInvalidParameter, -1];
        },
        isProcessDPIAware: () => Number(current() !== unaware && current() !== unawareGdiScaled)
    };
}
