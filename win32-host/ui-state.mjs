// DefWindowProc's keyboard-cue state and notify format for the browser host (lane D2 of #329,
// decision 0170). comctl32 v6 controls ask their parent for both while they are created (Stage 497):
// a button sends WM_NOTIFYFORMAT(NF_QUERY) and WM_QUERYUISTATE to its parent, then
// WM_CHANGEUISTATE(UIS_INITIALIZE) to itself. The defaults, as Windows 11 x86 answers them:
// - WM_NOTIFYFORMAT with NF_QUERY: NFR_UNICODE (every window this host creates is Unicode).
// - WM_QUERYUISTATE: the window's UISF_* flags.
// - WM_CHANGEUISTATE(action, flags): UIS_INITIALIZE becomes UIS_SET with UISF_HIDEFOCUS |
//   UISF_HIDEACCEL (keyboard cues start hidden). Nothing happens if the window's state already
//   has (UIS_SET) or lacks (UIS_CLEAR) the flags. Otherwise a child passes the change to its
//   parent and a top-level window sends itself WM_UPDATEUISTATE.
// - WM_UPDATEUISTATE: the window's state changes, then each child is sent WM_UPDATEUISTATE.
// A window takes its parent's state until its own changes (Windows copies it at creation, and
// every later change reaches children through WM_UPDATEUISTATE, so the two agree). Other actions,
// flags and NF_REQUERY are named errors.

const WM_NOTIFYFORMAT = 0x0055, WM_CHANGEUISTATE = 0x0127, WM_UPDATEUISTATE = 0x0128, WM_QUERYUISTATE = 0x0129;
const NF_QUERY = 3, NFR_UNICODE = 2;
const UIS_SET = 1, UIS_CLEAR = 2, UIS_INITIALIZE = 3;
const UISF_HIDEFOCUS = 0x1, UISF_HIDEACCEL = 0x2, UISF_ACTIVE = 0x4;
const childStyle = 0x40000000;

const states = new WeakMap(); // windows -> Map<hwnd, flags>

// The default for one of these messages, or undefined for any other. send(hwnd, message, wparam,
// lparam) sends a message through the window's current procedure.
export function defaultUiStateMessage(windows, hwnd, message, wparam, lparam, send) {
    if (message !== WM_NOTIFYFORMAT && message !== WM_QUERYUISTATE && message !== WM_CHANGEUISTATE && message !== WM_UPDATEUISTATE)
        return undefined;
    let map = states.get(windows);
    if (!map) states.set(windows, map = new Map());
    const isChild = handle => (windows.getWindowLong(handle, -16, () => {}) & childStyle) !== 0;
    const parentOf = handle => windows.getWindowAttributes(handle)?.parent >>> 0;
    const stateOf = handle => {
        if (map.has(handle)) return map.get(handle);
        return isChild(handle) && windows.hasWindow(parentOf(handle)) ? stateOf(parentOf(handle)) : 0;
    };
    hwnd >>>= 0;
    switch (message) {
        case WM_NOTIFYFORMAT:
            if ((lparam | 0) !== NF_QUERY) throw Error("StandardWasm user32!DefWindowProcW: WM_NOTIFYFORMAT command " + lparam + " is not implemented");
            return NFR_UNICODE;
        case WM_QUERYUISTATE: return stateOf(hwnd);
        case WM_CHANGEUISTATE: {
            let action = wparam & 0xffff, flags = wparam >>> 16;
            if (action === UIS_INITIALIZE) { action = UIS_SET; flags = UISF_HIDEFOCUS | UISF_HIDEACCEL; }
            if ((action !== UIS_SET && action !== UIS_CLEAR) || (flags & ~(UISF_HIDEFOCUS | UISF_HIDEACCEL | UISF_ACTIVE)))
                throw Error("StandardWasm user32!DefWindowProcW: WM_CHANGEUISTATE action " + action + " flags " + flags + " is not implemented");
            const state = stateOf(hwnd);
            if (action === UIS_SET ? (state & flags) === flags : (state & flags) === 0) return 0;
            const change = (flags << 16) | action;
            if (isChild(hwnd) && windows.hasWindow(parentOf(hwnd))) send(parentOf(hwnd), WM_CHANGEUISTATE, change, 0);
            else send(hwnd, WM_UPDATEUISTATE, change, 0);
            return 0;
        }
        case WM_UPDATEUISTATE: {
            const action = wparam & 0xffff, flags = wparam >>> 16;
            if (action !== UIS_SET && action !== UIS_CLEAR)
                throw Error("StandardWasm user32!DefWindowProcW: WM_UPDATEUISTATE action " + action + " is not implemented");
            const state = stateOf(hwnd);
            map.set(hwnd, action === UIS_SET ? state | flags : state & ~flags);
            for (const child of windows.childWindows(hwnd) ?? []) send(child, WM_UPDATEUISTATE, wparam, 0);
            return 0;
        }
    }
}
