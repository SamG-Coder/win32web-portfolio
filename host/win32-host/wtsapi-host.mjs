// Issue #274, lane E of #329 (decision 0129): the decision 0083 registry for WTSAPI32's session-change
// notification registration. WinForms (SystemEvents) unregisters its windows; a browser launch has one
// session that never changes, so a registered window simply never receives WM_WTSSESSION_CHANGE. The
// registration bookkeeping follows Windows (Stage 415): window 0 or a window that no longer exists is
// ERROR_INVALID_PARAMETER; unregistering a window that is not registered is ERROR_FILE_NOT_FOUND.
const errorFileNotFound = 2, errorInvalidParameter = 87;
const notifyForThisSession = 0, notifyForAllSessions = 1;

// windows: the launch's window state (lane C), read through hasWindow only.
export function createSessionNotificationRegistry({ windows }) {
    const registered = new Set();
    const live = hwnd => hwnd !== 0 && windows.hasWindow(hwnd);
    return {
        "wtsapi32!WTSRegisterSessionNotification": (state, hwnd, flags) => {
            if (flags !== notifyForThisSession && flags !== notifyForAllSessions)
                throw new Error("StandardWasm: wtsapi32 WTSRegisterSessionNotification flags " + flags + " are not modelled.");
            if (!live(hwnd)) { state.system = errorInvalidParameter; return 0; }
            registered.add(hwnd >>> 0);
            return 1;
        },
        "wtsapi32!WTSUnRegisterSessionNotification": (state, hwnd) => {
            if (!live(hwnd)) { state.system = errorInvalidParameter; return 0; }
            if (!registered.delete(hwnd >>> 0)) { state.system = errorFileNotFound; return 0; }
            return 1;
        },
    };
}
