import { threadMessageQueue } from "./window-messages.mjs";

// Stage 442 (#329 lane C3, decision 0132): ShowWindow, SetWindowPos with SWP_SHOWWINDOW or
// SWP_HIDEWINDOW, IsIconic and IsZoomed.
//
// Recorded (the Stage 442 Windows x86 oracle: tool windows at (-32000, -32000) with
// WS_EX_NOACTIVATE, non-activating commands only):
//   - ShowWindow returns 24 when the window had WS_VISIBLE and 0 otherwise, and clears the last
//     error; a NULL or invalid HWND fails with 1400.
//   - A change sends WM_SHOWWINDOW(shown, 0). When the parent chain is not visible that is all:
//     only the style changes. Otherwise WM_WINDOWPOSCHANGING follows with
//       SW_HIDE                   SWP_HIDEWINDOW | NOACTIVATE | NOZORDER | NOSIZE | NOMOVE (0x97)
//       SW_SHOWNA (top-level)     SWP_SHOWWINDOW | NOACTIVATE | NOSIZE | NOMOVE (0x53)
//       SW_SHOWNOACTIVATE, and SW_SHOW/SW_SHOWNORMAL on a child   ... | NOZORDER (0x57)
//     then WM_WINDOWPOSCHANGED with SWP_NOCLIENTSIZE | SWP_NOCLIENTMOVE added, and SWP_NOZORDER
//     too when the window was already where SWP_NOZORDER would have left it.
//   - SW_SHOWNA on a visible top-level window sends WM_SHOWWINDOW and WM_WINDOWPOSCHANGING only;
//     the other commands do nothing on a visible window. SW_HIDE on a hidden one does nothing.
//   - The first show of a window that has not had WM_SIZE and WM_MOVE (an overlapped window; a
//     popup or child gets them at creation) sends them after WM_WINDOWPOSCHANGED.
//   - SetWindowPos with SWP_SHOWWINDOW or SWP_HIDEWINDOW always sends WM_WINDOWPOSCHANGING, and
//     WM_WINDOWPOSCHANGED when the visibility changes, with SWP_NOREDRAW added when the parent chain
//     is not visible.
//   - DefWindowProc(WM_SHOWWINDOW) returns 0.
//
// Documented, not recorded (a background process activates as a background thread, which a focused
// browser page never is): SW_SHOW, SW_SHOWNORMAL, SW_RESTORE and SW_SHOWDEFAULT on a hidden
// top-level window activate it. The recorded order nests the activation (decision 0131, with only
// WM_WINDOWPOSCHANGING for its z-order move) between WM_WINDOWPOSCHANGING (SWP_SHOWWINDOW |
// NOSIZE | NOMOVE, 0x43) and WM_WINDOWPOSCHANGED (0x1847).
//
// A window that becomes visible on the screen (its rectangle meets the virtual screen) is
// invalidated with an erase request; Windows erases it during the SetWindowPos, the host when it is
// painted, as with SWP_DEFERERASE. A window at (-32000, -32000) has no visible area on either.

const showWindowMessage = 0x0018, windowPosChanging = 0x0046, windowPosChanged = 0x0047;
const sizeMessage = 0x0005, moveMessage = 0x0003;
const visibleStyle = 0x10000000, childStyle = 0x40000000, minimizeStyle = 0x20000000, maximizeStyle = 0x01000000;
const noSize = 0x1, noMove = 0x2, noZOrder = 0x4, noRedraw = 0x8, noActivate = 0x10, showFlag = 0x40, hideFlag = 0x80;
const clientUnchanged = 0x1800; // SWP_NOCLIENTSIZE | SWP_NOCLIENTMOVE
const hideFlags = hideFlag | noActivate | noZOrder | noSize | noMove;
const showNoActivateFlags = showFlag | noActivate | noZOrder | noSize | noMove;
const showNaFlags = showFlag | noActivate | noSize | noMove;
const showActivateFlags = showFlag | noSize | noMove;
const invalidWindow = 1400;
const pageBytes = 65536;

const nonClientRenderingChanged = 0x031f; // WM_DWMNCRENDERINGCHANGED
const pack = (low, high) => ((low & 0xffff) | (high << 16)) | 0;

function diagnostic(detail) {
    return Error(`StandardWasm: ${detail} is not implemented by this host`);
}

export function createWindowShow(windows) {
    const frames = [];
    let depth = 0;
    const style = hwnd => windows.getWindowLong(hwnd, -16, () => {});
    const isChild = hwnd => (style(hwnd) & childStyle) !== 0;
    const parentOf = hwnd => isChild(hwnd) ? windows.getWindowAttributes(hwnd).parent >>> 0 : 0;
    // Whether every ancestor has WS_VISIBLE (the window's own style aside).
    const parentChainVisible = hwnd => parentOf(hwnd) === 0 || windows.isWindowVisible(parentOf(hwnd));

    function writeWindowPos(memory, frame, values) {
        const view = new DataView(memory.buffer);
        values.forEach((value, index) => view.setInt32(frame + 4 * index, value, true));
    }

    // WINDOWPOS geometry: the window rectangle in its parent's client coordinates.
    function relativeOuter(hwnd) {
        const outer = windows.getWindowGeometry(hwnd)?.outer ?? [0, 0, 0, 0];
        const parent = parentOf(hwnd);
        const [x, y] = parent === 0 ? [0, 0] : (windows.getWindowGeometry(parent)?.client ?? [0, 0]);
        return [outer[0] - x, outer[1] - y, outer[2] - outer[0], outer[3] - outer[1]];
    }

    // Whether a visible window's rectangle meets the virtual screen.
    function onScreen(hwnd) {
        const outer = windows.getWindowGeometry(hwnd)?.outer;
        const width = globalThis.screen?.width || 1024, height = globalThis.screen?.height || 768;
        return !!outer && outer[2] > 0 && outer[3] > 0 && outer[0] < width && outer[1] < height && windows.isWindowVisible(hwnd);
    }

    // Whether a window's top-level ancestor is on the virtual screen. A top-level window parked off
    // every monitor (Stage 442's recordings at -32000) has nothing to paint.
    function treeOnScreen(hwnd) {
        let top = hwnd;
        while (isChild(top)) top = parentOf(top);
        return onScreen(top) && windows.isWindowVisible(hwnd);
    }

    // Flips WS_VISIBLE and tells the presenter (window-adapter.mjs) about a top-level window.
    function setVisible(hwnd, visible) {
        windows.setWindowStyle(hwnd, visible ? style(hwnd) | visibleStyle : style(hwnd) & ~visibleStyle);
        windows.notifyTopLevelChange(hwnd, visible ? "show" : "hide");
    }

    // WM_SIZE and WM_MOVE on the first show, when creation did not send them.
    function firstShow(hwnd) {
        const attributes = windows.getWindowAttributes(hwnd);
        if (attributes.sizeMoveSent !== false) return;
        attributes.sizeMoveSent = true;
        const geometry = windows.getWindowGeometry(hwnd);
        if (!geometry) throw diagnostic("the first show of a window without geometry");
        const [left, top, right, bottom] = geometry.client;
        const parent = parentOf(hwnd);
        const [x, y] = parent === 0 ? [0, 0] : windows.getWindowGeometry(parent).client;
        windows.dispatchWindowMessage(hwnd, sizeMessage, 0, pack(right - left, bottom - top));
        if (windows.hasWindow(hwnd)) windows.dispatchWindowMessage(hwnd, moveMessage, 0, pack(left - x, top - y));
    }

    // One visibility change through WM_WINDOWPOSCHANGING/CHANGED. change is true when the style
    // flips; activate runs between the two messages for an activating show.
    function positionChange(state, hwnd, flags, { change, extra = 0, activate, alreadyPlaced = false }) {
        const memory = state.memory;
        const frame = frames[depth] ??= memory.grow(1) * pageBytes;
        depth++;
        try {
            const request = [hwnd, 0, 0, 0, 0, 0, flags];
            writeWindowPos(memory, frame, request);
            windows.dispatchWindowMessage(hwnd, windowPosChanging, 0, frame);
            if (!windows.hasWindow(hwnd)) return;
            const view = new DataView(memory.buffer);
            if (request.some((value, index) => view.getInt32(frame + 4 * index, true) !== value))
                throw diagnostic("a WM_WINDOWPOSCHANGING handler that changes a show or hide");
            if (!change) return;
            const showing = (flags & showFlag) !== 0;
            const painter = windows.visibilityPainter?.();
            // Stage 520: what a child about to disappear covers, for its parent to repaint.
            const covered = !showing && painter && treeOnScreen(hwnd) ? painter.hiding(hwnd) : null;
            setVisible(hwnd, showing);
            // Stage 631: an activating show's window already has its update region when WM_ACTIVATE
            // arrives; the erase follows the activation.
            const invalidated = showing && activate !== undefined && !!painter && treeOnScreen(hwnd);
            if (invalidated) painter.invalidateShown(hwnd);
            activate?.();
            if (!windows.hasWindow(hwnd)) return;
            // Stage 520 (Stage 443 documented the frame): the paint happens before
            // WM_WINDOWPOSCHANGED. A shown top-level window gets WM_NCPAINT and WM_ERASEBKGND; a
            // child that appears or disappears has its parent repaint the area (window-paint.mjs).
            // Without a painter (a launch without window-paint) the frame alone is painted.
            if (showing && treeOnScreen(hwnd)) {
                // Stage 520: Windows' compositor starts drawing a framed window's non-client area on
                // its first show on the screen and posts it WM_DWMNCRENDERINGCHANGED(TRUE).
                const attributes = windows.getWindowAttributes(hwnd);
                if (windows.hasFramedWindow(hwnd) && !attributes.nonClientRenderingPosted) {
                    attributes.nonClientRenderingPosted = true;
                    threadMessageQueue(windows).post(hwnd, nonClientRenderingChanged, 1, 0);
                }
                if (painter) painter.shown(hwnd, invalidated);
                else if (!isChild(hwnd)) windows.dispatchWindowMessage(hwnd, 0x0085, 1, 0); // WM_NCPAINT, whole window
                if (!windows.hasWindow(hwnd)) return;
            } else if (covered) {
                painter.hidden(hwnd, covered);
                if (!windows.hasWindow(hwnd)) return;
            }
            // SWP_NOZORDER is reported when the z-order was already as requested.
            const zOrderKept = (flags & noZOrder) !== 0 || alreadyPlaced;
            writeWindowPos(memory, frame, [hwnd, 0, ...relativeOuter(hwnd), flags | clientUnchanged | extra | (zOrderKept ? noZOrder : 0)]);
            windows.dispatchWindowMessage(hwnd, windowPosChanged, 0, frame);
            if (!windows.hasWindow(hwnd)) return;
            if ((flags & showFlag) !== 0) firstShow(hwnd);
        } finally {
            depth--;
        }
    }

    // Win32Web (documented; Wine's ShowWindow): hiding a child that holds the focus, or contains the window
    // that does, gives the focus to the child's parent after the hide. A hidden window that holds the
    // activation (a top-level window) would have to activate another window, which stays a diagnostic.
    const childHoldsFocus = hwnd => {
        if (!isChild(hwnd) || windows.getActiveWindow() === hwnd) return false;
        for (let current = windows.getFocus(); current !== 0; current = parentOf(current)) if (current === hwnd) return true;
        return false;
    };
    function revertFocusToParent(hwnd) {
        if (windows.hasWindow(hwnd)) windows.setFocus(parentOf(hwnd), () => {});
    }

    function hideContainsFocusOrActivation(hwnd) {
        const contains = target => {
            for (let current = target; current !== 0; current = parentOf(current)) if (current === hwnd) return true;
            return false;
        };
        return (windows.getFocus() !== 0 && contains(windows.getFocus())) ||
            (windows.getActiveWindow() !== 0 && contains(windows.getActiveWindow()));
    }

    function showWindow(state, hwnd, command) {
        hwnd >>>= 0;
        command |= 0;
        if (!windows.hasWindow(hwnd)) {
            state.system = invalidWindow;
            return 0;
        }
        if ((style(hwnd) & (minimizeStyle | maximizeStyle)) !== 0)
            throw diagnostic("user32!ShowWindow on a minimized or maximized window");
        const wasVisible = (style(hwnd) & visibleStyle) !== 0;
        const result = wasVisible ? 24 : 0;
        state.system = 0;
        const child = isChild(hwnd);
        if (command === 0) {
            if (!wasVisible) return result;
            const focused = childHoldsFocus(hwnd);
            if (!focused && hideContainsFocusOrActivation(hwnd))
                throw diagnostic("user32!ShowWindow(SW_HIDE) on a window that holds the activation");
            windows.dispatchWindowMessage(hwnd, showWindowMessage, 0, 0);
            if (!windows.hasWindow(hwnd)) return result;
            if (!parentChainVisible(hwnd)) setVisible(hwnd, false);
            else positionChange(state, hwnd, hideFlags, { change: true });
            if (focused) revertFocusToParent(hwnd);
            return result;
        }
        if (![1, 4, 5, 8, 9, 10].includes(command))
            throw diagnostic(`user32!ShowWindow command ${command} (minimize and maximize)`);
        const activating = !child && command !== 4 && command !== 8;
        if (wasVisible) {
            if (!child && command === 8) {
                // The recording: WM_SHOWWINDOW and WM_WINDOWPOSCHANGING, nothing changes.
                windows.dispatchWindowMessage(hwnd, showWindowMessage, 1, 0);
                if (windows.hasWindow(hwnd) && parentChainVisible(hwnd)) positionChange(state, hwnd, showNaFlags, { change: false });
            } else if (activating && windows.getActiveWindow() !== hwnd)
                throw diagnostic(`user32!ShowWindow command ${command} on a visible inactive window`);
            else if (!child && command === 4)
                throw diagnostic("user32!ShowWindow(SW_SHOWNOACTIVATE) on a visible top-level window");
            return result;
        }
        windows.dispatchWindowMessage(hwnd, showWindowMessage, 1, 0);
        if (!windows.hasWindow(hwnd)) return result;
        if (!parentChainVisible(hwnd)) {
            setVisible(hwnd, true);
            return result;
        }
        if (child) positionChange(state, hwnd, showNoActivateFlags, { change: true });
        else if (command === 4) positionChange(state, hwnd, showNoActivateFlags, { change: true });
        else if (command === 8) positionChange(state, hwnd, showNaFlags, { change: true, alreadyPlaced: windows.zOrder()[0] === hwnd });
        else positionChange(state, hwnd, showActivateFlags, { change: true, alreadyPlaced: true,
            activate: () => windows.activateTopLevel(hwnd, 1, { positionChanged: true }) });
        return result;
    }

    // SetWindowPos with SWP_SHOWWINDOW or SWP_HIDEWINDOW and no move, size or z-order change.
    // destroying: DestroyWindow's own hide, which releases the activation afterwards (Stage 633).
    function setWindowPosVisibility(state, hwnd, flags, destroying = false) {
        if (!windows.hasWindow(hwnd)) {
            state.system = invalidWindow;
            return 0;
        }
        if ((flags & (noSize | noMove | noZOrder | noActivate)) !== (noSize | noMove | noZOrder | noActivate) ||
            (flags & ~(noSize | noMove | noZOrder | noActivate | showFlag | hideFlag)) !== 0 ||
            (flags & (showFlag | hideFlag)) === (showFlag | hideFlag))
            throw diagnostic(`user32!SetWindowPos showing or hiding with flags 0x${flags.toString(16)}`);
        const show = (flags & showFlag) !== 0;
        const wasVisible = (style(hwnd) & visibleStyle) !== 0;
        const focused = !show && wasVisible && !destroying && childHoldsFocus(hwnd);
        if (!show && wasVisible && !destroying && !focused && hideContainsFocusOrActivation(hwnd))
            throw diagnostic("user32!SetWindowPos(SWP_HIDEWINDOW) on a window that holds the activation");
        positionChange(state, hwnd, flags, { change: show !== wasVisible, extra: parentChainVisible(hwnd) ? 0 : noRedraw });
        if (focused) revertFocusToParent(hwnd);
        return 1;
    }

    // Stage 520: CreateWindowExW has sent WM_SHOWWINDOW to a WS_VISIBLE child of a shown window;
    // the rest is ShowWindow's.
    windows.setCreatedChildShower?.((hwnd, memory) =>
        positionChange({ memory, system: 0 }, hwnd, showNoActivateFlags, { change: true }));

    // Stage 520: DestroyWindow hides a visible window first: ShowWindow(SW_HIDE) for a child,
    // SetWindowPos(SWP_HIDEWINDOW) for a top-level window (no WM_SHOWWINDOW).
    function hideForDestroy(state, hwnd) {
        if (!windows.isWindowVisible(hwnd)) return;
        if (isChild(hwnd)) showWindow(state, hwnd, 0);
        else setWindowPosVisibility(state, hwnd, hideFlags, true);
    }

    return {
        hideForDestroy,
        entries: {
            "user32!ShowWindow": showWindow,
            "user32!IsIconic": (_state, hwnd) => (style(hwnd >>> 0) & minimizeStyle) !== 0 && windows.hasWindow(hwnd >>> 0) ? 1 : 0,
            "user32!IsZoomed": (_state, hwnd) => (style(hwnd >>> 0) & maximizeStyle) !== 0 && windows.hasWindow(hwnd >>> 0) ? 1 : 0
        },
        // SetWindowPos calls with SWP_SHOWWINDOW or SWP_HIDEWINDOW come here; others go to
        // window-geometry.mjs.
        handlesSetWindowPos: flags => ((flags >>> 0) & (showFlag | hideFlag)) !== 0,
        setWindowPosVisibility: (state, hwnd, flags) => setWindowPosVisibility(state, hwnd >>> 0, flags >>> 0),
        defaultMessage: message => message === showWindowMessage ? 0 : undefined
    };
}
