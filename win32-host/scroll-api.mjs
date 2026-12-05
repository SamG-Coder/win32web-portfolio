// Win32Web: the user32 scroll bar functions. For SB_CTL (2) the window is a ScrollBar control and each call
// is its SBM_* message, as Windows routes them; SB_HORZ (0), SB_VERT (1) and SB_BOTH (3) are the window's
// own scroll bars (window-scrollbars.mjs).

const SB_CTL = 2;
const SBM_SETPOS = 0xe0, SBM_GETPOS = 0xe1, SBM_SETRANGE = 0xe2, SBM_SETRANGEREDRAW = 0xe6, SBM_GETRANGE = 0xe3,
    SBM_ENABLE_ARROWS = 0xe4, SBM_SETSCROLLINFO = 0xe9, SBM_GETSCROLLINFO = 0xea;
const invalidWindow = 1400;

export function createScrollApi(windows, windowBars) {
    const send = (hwnd, message, wparam, lparam) => windows.dispatchWindowMessage(hwnd, message, wparam | 0, lparam | 0) | 0;
    const valid = (state, hwnd) => { if (windows.hasWindow(hwnd >>> 0)) return true; state.system = invalidWindow; return false; };
    const isControl = bar => (bar | 0) === SB_CTL;
    return {
        "user32!SetScrollInfo": (state, hwnd, bar, info, redraw) => !valid(state, hwnd) ? 0
            : isControl(bar) ? send(hwnd, SBM_SETSCROLLINFO, redraw, info) : windowBars.setScrollInfo(state, hwnd >>> 0, bar | 0, info, redraw),
        "user32!GetScrollInfo": (state, hwnd, bar, info) => !valid(state, hwnd) ? 0
            : isControl(bar) ? send(hwnd, SBM_GETSCROLLINFO, 0, info) : windowBars.getScrollInfo(hwnd >>> 0, bar | 0, info),
        "user32!SetScrollPos": (state, hwnd, bar, position, redraw) => !valid(state, hwnd) ? 0
            : isControl(bar) ? send(hwnd, SBM_SETPOS, position, redraw) : windowBars.setScrollPos(state, hwnd >>> 0, bar | 0, position, redraw),
        "user32!GetScrollPos": (state, hwnd, bar) => !valid(state, hwnd) ? 0
            : isControl(bar) ? send(hwnd, SBM_GETPOS, 0, 0) : windowBars.getScrollPos(hwnd >>> 0, bar | 0),
        "user32!SetScrollRange": (state, hwnd, bar, min, max, redraw) => {
            if (!valid(state, hwnd)) return 0;
            if (!isControl(bar)) return windowBars.setScrollRange(state, hwnd >>> 0, bar | 0, min, max, redraw);
            send(hwnd, redraw ? SBM_SETRANGEREDRAW : SBM_SETRANGE, min, max);
            return 1;
        },
        "user32!GetScrollRange": (state, hwnd, bar, min, max) => !valid(state, hwnd) ? 0
            : isControl(bar) ? (send(hwnd, SBM_GETRANGE, min, max), 1) : windowBars.getScrollRange(hwnd >>> 0, bar | 0, min, max),
        "user32!EnableScrollBar": (state, hwnd, bar, arrows) => !valid(state, hwnd) ? 0
            : isControl(bar) ? send(hwnd, SBM_ENABLE_ARROWS, arrows, 0) : windowBars.enableScrollBar(state, hwnd >>> 0, bar | 0, arrows),
        "user32!ShowScrollBar": (state, hwnd, bar, show) => {
            if (!valid(state, hwnd)) return 0;
            if (isControl(bar)) throw Error("Win32Web: user32!ShowScrollBar(SB_CTL) is not implemented");
            return windowBars.showScrollBar(state, hwnd >>> 0, bar | 0, show);
        },
    };
}
