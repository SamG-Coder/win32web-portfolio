// Win32Web: window hooks (SetWindowsHookExW). Krypton installs a thread WH_SHELL hook to follow its windows'
// activation for its shadows.
//
// Documented Windows behaviour (not recorded here):
//   - SetWindowsHookExW(idHook, lpfn, hmod, dwThreadId) returns an HHOOK; a NULL lpfn fails with
//     ERROR_INVALID_FILTER_PROC (1427). Hooks of one type run newest first; CallNextHookEx calls the next one
//     and returns its result, or 0 after the last. UnhookWindowsHookEx removes a hook (ERROR_INVALID_HOOK_HANDLE,
//     1404, for an unknown one).
//   - WH_SHELL (10), for this thread: ShellProc(nCode, wParam, lParam) is called with HSHELL_WINDOWCREATED (1)
//     when a top-level, unowned window is created and exists (this host: when it is first shown, as the shell
//     sees it), HSHELL_WINDOWDESTROYED (2) while such a window still exists before it is destroyed, and
//     HSHELL_WINDOWACTIVATED (4) when activation moves to a top-level, unowned window; wParam is the window,
//     lParam 0 (HSHELL_WINDOWACTIVATED: TRUE if the window is full-screen, never here).
//   - WH_CALLWNDPROC (4), for this thread: CallWndProc(HC_ACTION, wParam, lParam) runs before every message sent to a
//     window procedure (SendMessage and the system's own sends, not DispatchMessage of a posted message); wParam is
//     nonzero when the current thread sent it (always here), lParam a CWPSTRUCT { lParam, wParam, message, hwnd }.
//     The hook observes; its result is ignored.
//   - WH_MOUSE (7), for this thread: MouseProc(nCode, wParam, lParam) runs when GetMessage or PeekMessage is about to
//     return a mouse message: nCode HC_ACTION (0), or HC_NOREMOVE (3) for PeekMessage without PM_REMOVE; wParam the
//     message; lParam a MOUSEHOOKSTRUCT { POINT pt (screen), HWND hwnd, UINT wHitTestCode, ULONG_PTR dwExtraInfo }.
//     A nonzero result discards the message (when it is being removed). The hit-test code is a non-client message's
//     wParam, else HTCLIENT.
// Other hook types, and hooks for another thread, are named errors.

const callWndProcHook = 4, mouseHook = 7, shellHook = 10, created = 1, destroyed = 2, activated = 4;
const invalidFilterProc = 1427, invalidHookHandle = 1404;

// invoke(proc, code, wParam, lParam): calls a guest HOOKPROC (a function-table index) and returns its LRESULT.
// memory and scratch() (a page of guest memory) hold WH_CALLWNDPROC's CWPSTRUCTs, one per nesting level.
export function createWindowHooks(windows, { invoke, memory, scratch, currentThreadId = 2 }) {
    const hooks = new Map();   // HHOOK -> { id, proc }
    let next = 1;
    const chain = id => [...hooks.entries()].filter(([, hook]) => hook.id === id).map(([handle]) => handle).reverse();
    const unowned = hwnd => (windows.getWindowAttributes(hwnd)?.owner >>> 0) === 0;
    const announced = new Set();

    function callChain(id, code, wParam, lParam) {
        const first = chain(id)[0];
        return first === undefined ? 0 : invoke(hooks.get(first).proc, code, wParam, lParam);
    }

    let depth = 0;
    windows.onSentMessage?.((hwnd, message, wParam, lParam) => {
        if (chain(callWndProcHook).length === 0) return;
        if (!memory || !scratch) throw Error("Win32Web: WH_CALLWNDPROC needs guest memory for its CWPSTRUCT");
        if (depth >= 256) throw Error("Win32Web: WH_CALLWNDPROC nested more than 256 sends deep is not implemented");
        const at = scratch() + 16 * depth;
        const view = new DataView(memory.buffer);
        [lParam | 0, wParam | 0, message | 0, hwnd | 0].forEach((value, i) => view.setInt32(at + 4 * i, value, true));
        depth++;
        try { callChain(callWndProcHook, 0, 1, at); } finally { depth--; }
    });

    windows.onRetrieveMouseMessage?.((entry, removing) => {
        if (chain(mouseHook).length === 0) return false;
        if (!memory || !scratch) throw Error("Win32Web: WH_MOUSE needs guest memory for its MOUSEHOOKSTRUCT");
        if (depth >= 256) throw Error("Win32Web: WH_MOUSE nested more than 256 deep is not implemented");
        const at = scratch() + 16 * 256 + 20 * depth;
        const view = new DataView(memory.buffer);
        const nonClient = entry.message >= 0x00a0 && entry.message <= 0x00ad;
        [entry.pt[0] | 0, entry.pt[1] | 0, entry.hwnd | 0, nonClient ? entry.wParam | 0 : 1, 0].forEach((value, i) => view.setInt32(at + 4 * i, value, true));
        depth++;
        try { return callChain(mouseHook, removing ? 0 : 3, entry.message, at) !== 0; } finally { depth--; }
    });

    windows.onTopLevelChange((hwnd, kind) => {
        if (chain(shellHook).length === 0) return;
        if (kind === "show" && windows.isWindowVisible(hwnd) && unowned(hwnd) && !announced.has(hwnd)) {
            announced.add(hwnd);
            callChain(shellHook, created, hwnd, 0);
        } else if (kind === "destroying" && announced.has(hwnd)) {
            announced.delete(hwnd);
            callChain(shellHook, destroyed, hwnd, 0);
        } else if (kind === "activate" && unowned(hwnd)) {
            callChain(shellHook, activated, hwnd, 0);
        }
    });

    return {
        "user32!SetWindowsHookExW"(state, id, proc, _module, threadId) {
            if ((proc >>> 0) === 0) { state.system = invalidFilterProc; return 0; }
            if (id !== shellHook && id !== callWndProcHook && id !== mouseHook)
                throw Error("Win32Web: user32!SetWindowsHookExW for hook type " + id + " is not implemented");
            if ((threadId >>> 0) !== currentThreadId)
                throw Error("Win32Web: user32!SetWindowsHookExW for thread " + (threadId >>> 0) + " (not this one) is not implemented");
            const handle = (0x00a00000 + next++) >>> 0;
            hooks.set(handle, { id, proc: proc >>> 0 });
            return handle;
        },
        "user32!UnhookWindowsHookEx"(state, handle) {
            if (!hooks.delete(handle >>> 0)) { state.system = invalidHookHandle; return 0; }
            return 1;
        },
        "user32!CallNextHookEx"(_state, handle, code, wParam, lParam) {
            const hook = hooks.get(handle >>> 0);
            if (!hook) return 0;
            const order = chain(hook.id), at = order.indexOf(handle >>> 0);
            const following = order[at + 1];
            return following === undefined ? 0 : invoke(hooks.get(following).proc, code, wParam, lParam);
        },
    };
}
