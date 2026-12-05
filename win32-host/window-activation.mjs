// Stage 441 (#329 lane C3, decision 0131): DefWindowProcW's activation and focus defaults, the
// IME status notifications that follow focus, and the foreground state of the launch. The
// activation sequence itself lives in window-state.mjs (activate, changeFocus), which every path
// to activation goes through.
//
// Recorded (the Stage 441 Windows x86 oracle, hidden windows, en-US without an active IME):
//   - DefWindowProc(WM_ACTIVATE) with WA_ACTIVE or WA_CLICKACTIVE focuses the window itself, even
//     when one of its children has focus; WA_INACTIVE does nothing. The result is 0.
//   - DefWindowProc(WM_NCACTIVATE) returns TRUE. WM_ACTIVATEAPP, WM_SETFOCUS, WM_KILLFOCUS,
//     WM_ENABLE, WM_CANCELMODE and WM_IME_NOTIFY return 0.
//   - DefWindowProc(WM_IME_SETCONTEXT) hands the context to the thread's default IME window, which
//     keeps its status window with the focus. Gaining the context in another top-level window
//     sends IMN_CLOSESTATUSWINDOW (WM_IME_NOTIFY 1) to the window that had it, then
//     IMN_OPENSTATUSWINDOW (2) to the new one; within the same top-level window nothing is sent.
//     Losing the context while no window has focus sends IMN_CLOSESTATUSWINDOW. The result is 0.
//
// Documented, not recorded (the recording thread is never the foreground thread, because making
// it one would take the foreground from the owner's desktop): the launch is the foreground
// application while its page has focus. GetForegroundWindow returns the active window then and
// NULL otherwise. SetForegroundWindow activates a window of the launch. When the page loses focus,
// the thread deactivates as when another application is activated (WM_NCACTIVATE(FALSE),
// WM_ACTIVATE(WA_INACTIVE), WM_ACTIVATEAPP(FALSE), focus to NULL); when it regains focus, the last
// active window is activated again, which starts with WM_ACTIVATEAPP(TRUE).

const activate = 0x0006, setFocus = 0x0007, killFocus = 0x0008, enable = 0x000a, activateApp = 0x001c;
const cancelMode = 0x001f, ncActivate = 0x0086, imeSetContext = 0x0281, imeNotify = 0x0282;
const closeStatusWindow = 1, openStatusWindow = 2;
const childStyle = 0x40000000;

import { threadMessageQueue } from "./window-messages.mjs";

const states = new WeakMap();

function imeState(windows) {
    let state = states.get(windows);
    if (!state) states.set(windows, state = { statusOwner: 0, foreground: true, lastActive: 0 });
    return state;
}

function topLevel(windows, hwnd) {
    for (let remaining = 4096; remaining > 0; remaining--) {
        if ((windows.getWindowLong(hwnd, -16, () => {}) & childStyle) === 0) return hwnd;
        hwnd = windows.getWindowAttributes(hwnd).parent >>> 0;
    }
    throw Error("StandardWasm: a window's parent chain does not end");
}

// DefWindowProcW for the activation and focus messages, or undefined for any other message.
export function defaultActivationMessage(windows, hwnd, message, wParam, lParam) {
    const send = (target, msg, w, l) => windows.dispatchWindowMessage(target, msg, w, l);
    switch (message) {
        case activate:
            if ((wParam & 0xffff) !== 0) {
                if ((wParam >>> 16) !== 0)
                    throw Error("StandardWasm: DefWindowProcW(WM_ACTIVATE) for a minimized window is not implemented by this host");
                windows.setFocus(hwnd, () => {});
            }
            return 0;
        case ncActivate:
            return 1;
        case activateApp: case setFocus: case killFocus: case enable: case cancelMode: case imeNotify:
            return 0;
        case imeSetContext: {
            const state = imeState(windows);
            const owner = state.statusOwner;
            const live = owner !== 0 && windows.hasWindow(owner);
            if (wParam !== 0) {
                if (!live || topLevel(windows, owner) !== topLevel(windows, hwnd)) {
                    if (live) send(owner, imeNotify, closeStatusWindow, 0);
                    send(hwnd, imeNotify, openStatusWindow, 0);
                }
                state.statusOwner = hwnd;
            } else if (owner === hwnd && windows.getFocus() === 0) {
                send(hwnd, imeNotify, closeStatusWindow, 0);
                state.statusOwner = 0;
            }
            return 0;
        }
        default:
            return undefined;
    }
}

export function createActivationRegistry(windows) {
    const state = imeState(windows);
    return {
        "user32!GetForegroundWindow": () => state.foreground ? windows.getActiveWindow() : 0,
        "user32!SetForegroundWindow"(_registry, hwnd) {
            hwnd >>>= 0;
            if (!windows.hasWindow(hwnd)) return 0;
            if (!state.foreground)
                throw Error("StandardWasm: user32!SetForegroundWindow while the page does not have focus is not implemented by this host");
            windows.activateTopLevel(hwnd);
            return 1;
        }
    };
}

// The page's focus is the launch's foreground state (see above). target is the browser window.
export function attachActivation(target, windows) {
    const state = imeState(windows);
    const queue = threadMessageQueue(windows);
    // The change calls window procedures, so it waits in the input queue and runs when the guest
    // next retrieves input (decision 0026); it produces no message of its own.
    const change = run => queue.postMouseInput({ kind: "activation", pt: queue.cursorPosition(), status: 0xffff,
        resolve() { run(); return false; } });
    const blur = () => {
        if (!state.foreground) return;
        state.foreground = false;
        change(() => {
            state.lastActive = windows.getActiveWindow();
            windows.deactivateThread();
        });
    };
    const focus = () => {
        if (state.foreground) return;
        state.foreground = true;
        change(() => {
            if (state.lastActive !== 0 && windows.hasWindow(state.lastActive)) windows.activateTopLevel(state.lastActive);
        });
    };
    target.addEventListener("blur", blur);
    target.addEventListener("focus", focus);
    return () => {
        target.removeEventListener("blur", blur);
        target.removeEventListener("focus", focus);
    };
}
