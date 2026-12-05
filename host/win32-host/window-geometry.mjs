// Stage 371 (#329 lane C): SetWindowPos, MoveWindow, GetParent, DestroyWindow and the
// geometry messages of DefWindowProcW, as typed user32 registry entries (decision 0107).
//
// Geometry is stored in screen coordinates (window-state.mjs). SetWindowPos positions are in the
// parent's client coordinates for a child, and in screen coordinates for a top-level window. The
// message order and the flags Windows adds come from the Stage 371 Windows x86 oracle:
//   WM_WINDOWPOSCHANGING (always)
//   WM_NCCALCSIZE(TRUE)   only when the size changes; rectangles in parent-client coordinates
//   WM_WINDOWPOSCHANGED   only when the position or size changes
//   DefWindowProc(WM_WINDOWPOSCHANGED) -> WM_MOVE unless SWP_NOCLIENTMOVE, then WM_SIZE unless
//                                         SWP_NOCLIENTSIZE
// The supported window set is hidden borderless popups and children, without z-order or
// activation changes. Anything else is a host diagnostic, not an approximation.

import { subtractRegions } from "./gdi-region.mjs";
const windowPosChanging = 0x0046, windowPosChanged = 0x0047, ncCalcSize = 0x0083;
const moveMessage = 0x0003, sizeMessage = 0x0005;
const destroyMessage = 0x0002, ncDestroyMessage = 0x0082, uahDestroyMessage = 0x0090, parentNotify = 0x0210;
const noSize = 0x1, noMove = 0x2, noZOrder = 0x4, noRedraw = 0x8, noActivate = 0x10, frameChanged = 0x20;
const noClientSize = 0x0800, noClientMove = 0x1000;
// NOCOPYBITS, NOOWNERZORDER and DEFERERASE change nothing for hidden windows.
const supportedFlags = noSize | noMove | noZOrder | noRedraw | noActivate | frameChanged | 0x0100 | 0x0200 | 0x2000;
const childStyle = 0x40000000, visibleStyle = 0x10000000;
const borderStyles = 0x00cf0000; // WS_CAPTION | WS_SYSMENU | WS_THICKFRAME | WS_MINIMIZEBOX | WS_MAXIMIZEBOX
const childFrameStyles = 0x00cc0000; // WS_CAPTION | WS_SYSMENU | WS_THICKFRAME (on a child the other two bits are WS_GROUP, WS_TABSTOP)
const borderExtendedStyles = 0x00020201; // WS_EX_DLGMODALFRAME | WS_EX_CLIENTEDGE | WS_EX_STATICEDGE
const dialogModalFrame = 0x1;
// Stage 494 oracle: a child's non-client edge on each side.
export const edgeInset = (windowStyle, extended) => ((windowStyle & 0x00800000) !== 0 ? 1 : 0) +
    ((extended & 0x200) !== 0 ? 2 : 0) + ((extended & 0x20000) !== 0 ? 1 : 0);
const noParentNotify = 0x4; // WS_EX_NOPARENTNOTIFY
const invalidWindow = 1400;
const pageBytes = 65536;
const windowPosBytes = 28;

const packPair = (low, high) => (low & 0xffff) | ((high & 0xffff) << 16);

function diagnostic(entry, detail) {
    return Error(`StandardWasm: user32!${entry} ${detail} is not implemented by this host`);
}

export function createWindowGeometry(windows) {
    // Each active SetWindowPos owns a page of memory 0 for WINDOWPOS and NCCALCSIZE_PARAMS. A
    // procedure can call SetWindowPos again before the outer call returns.
    const frames = [];
    let depth = 0;

    const style = hwnd => windows.getWindowLong(hwnd, -16, () => {});
    const extendedStyle = hwnd => windows.getWindowLong(hwnd, -20, () => {});
    const isChild = hwnd => (style(hwnd) & childStyle) !== 0;
    const popupStyle = 0x80000000 | 0;
    const parentOf = hwnd => isChild(hwnd) ? windows.getWindowAttributes(hwnd).parent >>> 0 : 0;
    // The screen position of the coordinate space a window's SetWindowPos arguments use.
    function origin(hwnd) {
        const parent = parentOf(hwnd);
        if (parent === 0) return [0, 0];
        const client = windows.getWindowGeometry(parent)?.client;
        if (!client) throw diagnostic("SetWindowPos", "on a child of a window without geometry");
        return [client[0], client[1]];
    }
    const relative = (rect, [x, y]) => [rect[0] - x, rect[1] - y, rect[2] - x, rect[3] - y];
    const absolute = (rect, [x, y]) => [rect[0] + x, rect[1] + y, rect[2] + x, rect[3] + y];

    // A parent's client move carries its descendants with it in screen coordinates.
    function shiftDescendants(hwnd, dx, dy) {
        for (const child of windows.childWindows(hwnd)) {
            const { outer, client } = windows.getWindowGeometry(child);
            windows.setWindowGeometry(child, absolute(outer, [dx, dy]), absolute(client, [dx, dy]));
            shiftDescendants(child, dx, dy);
        }
    }

    // Stage 445: visible and framed top-level windows move and size (the frame's WM_NCCALCSIZE is
    // window-frame.mjs's). A visible child may be sized in place (Stage 632): its whole client is
    // invalidated, as for a top-level window (decision 0134), and what a shrinking child uncovers is
    // repainted by its parent. Win32Web: moving or restacking a visible child repaints a superset (its old
    // rectangle in the parent, then the child); framed children stay a diagnostic.
    // Stage 494: hidden children with WS_BORDER, WS_EX_CLIENTEDGE or WS_EX_STATICEDGE (edgeInset).
    // Stage 632: SetWindowPos may size a visible child in place (visibleChild), as WinForms' AutoSize labels do.
    function requireSupported(entry, hwnd, visibleChild = false) {
        // Win32Web: for a child only WS_CAPTION, WS_SYSMENU and WS_THICKFRAME make a frame; 0x00020000 and 0x00010000
        // are WS_GROUP and WS_TABSTOP on a child, not the minimize and maximize boxes.
        if (isChild(hwnd) && ((!visibleChild && windows.isWindowVisible(hwnd)) || (style(hwnd) & childFrameStyles & ~0x00800000) !== 0 ||
            (extendedStyle(hwnd) & dialogModalFrame) !== 0))
            throw diagnostic(entry, "on a visible or framed child window");
        if (!windows.getWindowGeometry(hwnd)) throw diagnostic(entry, "on a window without geometry");
    }

    function writeInts(memory, address, values) {
        const view = new DataView(memory.buffer);
        values.forEach((value, index) => view.setInt32(address + 4 * index, value, true));
    }
    const readInts = (memory, address, count) =>
        Array.from({ length: count }, (_, index) => new DataView(memory.buffer).getInt32(address + 4 * index, true));

    function setWindowPos(state, hwnd, after, x, y, width, height, flags) {
        hwnd >>>= 0;
        flags >>>= 0;
        if (!windows.hasWindow(hwnd)) {
            state.system = invalidWindow;
            return 0;
        }
        requireSupported("SetWindowPos", hwnd, true);
        if ((flags & ~supportedFlags) !== 0) throw diagnostic("SetWindowPos", "with flags 0x" + flags.toString(16));
        // Stage 494: a child restacks among its siblings: HWND_TOP, HWND_BOTTOM or after a sibling.
        // Win32Web: a top-level window restacks in the tracked z-order: HWND_TOP, HWND_BOTTOM, HWND_TOPMOST and
        // HWND_NOTOPMOST (the topmost band, window-state.mjs's restackTopLevel) or after another top-level window.
        if ((flags & noZOrder) === 0 && !isChild(hwnd)) {
            const target = after >>> 0;
            if (target !== 0 && target !== 1 && target !== 0xffffffff && target !== 0xfffffffe &&
                (!windows.hasWindow(target) || isChild(target) || target === hwnd))
                throw diagnostic("SetWindowPos", "insert-after 0x" + target.toString(16) + " for a top-level window");
        }
        if ((flags & noZOrder) === 0 && isChild(hwnd)) {
            // A child cannot be topmost: HWND_TOPMOST and HWND_NOTOPMOST place it as HWND_TOP does, and its WINDOWPOS says
            // HWND_TOP (Wine's fixup_flags; TO RECORD against Windows).
            if ((after >>> 0) === 0xffffffff || (after >>> 0) === 0xfffffffe) after = 0;
            const target = after >>> 0;
            if (target !== 0 && target !== 1 &&
                (!windows.hasWindow(target) || !isChild(target) || parentOf(target) !== parentOf(hwnd) || target === hwnd))
                throw diagnostic("SetWindowPos", "insert-after 0x" + target.toString(16) + " for a child");
        }
        if ((flags & noActivate) === 0 && !isChild(hwnd)) throw diagnostic("SetWindowPos", "activation");
        const memory = state.memory;
        const frame = frames[depth] ??= memory.grow(1) * pageBytes;
        depth++;
        try {
            // Windows reports a negative extent as zero from the first message on.
            writeInts(memory, frame, [hwnd, after, x, y, Math.max(0, width), Math.max(0, height), flags]);
            windows.dispatchWindowMessage(hwnd, windowPosChanging, 0, frame);
            if (!windows.hasWindow(hwnd)) return 1;
            // WM_WINDOWPOSCHANGING may rewrite the request.
            const [, , requestX, requestY, requestWidth, requestHeight, requestFlags] = readInts(memory, frame, 7);
            const space = origin(hwnd);
            const { outer: screenOuter, client: screenClient } = windows.getWindowGeometry(hwnd);
            const outer = relative(screenOuter, space), client = relative(screenClient, space);
            const left = requestFlags & noMove ? outer[0] : requestX, top = requestFlags & noMove ? outer[1] : requestY;
            const newWidth = requestFlags & noSize ? outer[2] - outer[0] : Math.max(0, requestWidth);
            const newHeight = requestFlags & noSize ? outer[3] - outer[1] : Math.max(0, requestHeight);
            const moved = left !== outer[0] || top !== outer[1];
            const sized = newWidth !== outer[2] - outer[0] || newHeight !== outer[3] - outer[1];
            // Win32Web: a visible child may move and restack (WinForms' Anchor and Dock layout moves children on
            // every resize). It does not carry its pixels: the parent repaints the area it left and the child,
            // with the siblings under its new place, repaints at the new one, before WM_WINDOWPOSCHANGED. That is
            // a superset of what Windows exposes after SWP_NOCOPYBITS (decision 0134). TO RECORD: the exact
            // order of the parent's and the child's WM_PAINT against Windows.
            const visibleChild = isChild(hwnd) && windows.isWindowVisible(hwnd);
            const restacked = (requestFlags & noZOrder) === 0 &&
                (isChild(hwnd) ? windows.restackChild(hwnd, after >>> 0) : windows.restackTopLevel(hwnd, after >>> 0));
            // A restacked shown top-level window and those it overlaps repaint what changed; the host
            // invalidates every shown top-level window, a superset (decision 0134).
            if (restacked && !isChild(hwnd))
                for (const top of windows.zOrder()) if (windows.isWindowVisible(top)) windows.invalidateShownWindow(top);
            // SWP_FRAMECHANGED: the window recomputes its non-client area (WM_NCCALCSIZE with
            // NCCALCSIZE_PARAMS) even when it neither moves nor changes size, as after a style change.
            const reframed = (requestFlags & frameChanged) !== 0;
            if (!moved && !sized && !restacked && !reframed) return 1;
            const newOuter = [left, top, left + newWidth, top + newHeight];
            let newClient = [client[0] + left - outer[0], client[1] + top - outer[1],
                client[2] + left - outer[0], client[3] + top - outer[1]];
            if (sized || reframed) {
                // NCCALCSIZE_PARAMS: the proposed window rectangle, the old window and client
                // rectangles, then the WINDOWPOS. The procedure returns the client in rgrc[0].
                const parameters = frame + 32;
                writeInts(memory, frame, [hwnd, after, left, top, newWidth, newHeight, requestFlags]);
                writeInts(memory, parameters, [...newOuter, ...outer, ...client, frame]);
                windows.dispatchWindowMessage(hwnd, ncCalcSize, 1, parameters);
                if (!windows.hasWindow(hwnd)) return 1;
                newClient = readInts(memory, parameters, 4);
            }
            windows.setWindowGeometry(hwnd, absolute(newOuter, space), absolute(newClient, space));
            shiftDescendants(hwnd, newClient[0] - client[0], newClient[1] - client[1]);
            const clientMoved = newClient[0] !== client[0] || newClient[1] !== client[1];
            const clientSized = newClient[2] - newClient[0] !== client[2] - client[0] ||
                newClient[3] - newClient[1] !== client[3] - client[1];
            // A hidden window is never redrawn, and unchanged parts are reported as such.
            const shown = windows.isWindowVisible(hwnd);
            const changed = requestFlags | (shown ? 0 : noRedraw) | (moved ? 0 : noMove) | (sized ? 0 : noSize) |
                (clientMoved ? 0 : noClientMove) | (clientSized ? 0 : noClientSize);
            // Stage 445: a shown window that changes size repaints its frame before
            // WM_WINDOWPOSCHANGED and has its client invalidated. The host invalidates the whole
            // client, a superset of the area Windows exposes (decision 0134).
            // SWP_FRAMECHANGED redraws a shown window's frame the same way (SWP_DRAWFRAME).
            if (shown && (sized || reframed) && (requestFlags & noRedraw) === 0) {
                windows.dispatchWindowMessage(hwnd, 0x0085, 1, 0); // WM_NCPAINT
                if (!windows.hasWindow(hwnd)) return 1;
                windows.invalidateShownWindow(hwnd);
                // Stage 632: a visible child that shrinks uncovers part of its parent, which repaints it.
                if (visibleChild) {
                    const uncovered = subtractRegions([screenOuter], [absolute(newOuter, space)]);
                    if (uncovered.length !== 0) windows.visibilityPainter?.()?.hidden(hwnd, uncovered);
                    if (!windows.hasWindow(hwnd)) return 1;
                }
            }
            if (visibleChild && (moved || restacked) && (requestFlags & noRedraw) === 0) {
                const painter = windows.visibilityPainter?.();
                if (!painter) throw diagnostic("SetWindowPos", "moving a visible child without the window paint host");
                painter.hidden(hwnd, [screenOuter]);
                if (!windows.hasWindow(hwnd)) return 1;
                painter.shown(hwnd);
                if (!windows.hasWindow(hwnd)) return 1;
            }
            writeInts(memory, frame, [hwnd, after, left, top, newWidth, newHeight, changed]);
            windows.dispatchWindowMessage(hwnd, windowPosChanged, 0, frame);
            return 1;
        } finally {
            depth--;
        }
    }

    // DestroyWindow: WM_UAHDESTROYWINDOW to the target, WM_PARENTNOTIFY to its immediate parent
    // (unless WS_EX_NOPARENTNOTIFY), WM_DESTROY down the tree, then WM_NCDESTROY children first.
    // Siblings go in creation order.
    let hideForDestroy;
    // Win32Web: windows that have reached WM_NCDESTROY. Recorded (Windows 11, private desktop): when an owned window's
    // WM_NCDESTROY handler destroys its owner (which is destroying it), the nested DestroyWindow runs in full but no
    // longer reaches the owned window: it has left its owner's owned windows. From its WM_DESTROY handler the owned
    // window is still reached, and gets WM_UAHDESTROYWINDOW and WM_DESTROY again. Both calls return TRUE.
    const releasing = new Set();
    function destroyWindow(state, hwnd) {
        hwnd >>>= 0;
        if (!windows.hasWindow(hwnd)) {
            state.system = invalidWindow;
            return 0;
        }
        windows.dispatchWindowMessage(hwnd, uahDestroyMessage, 0, 0);
        // Stage 449: the owned windows go first, each completely, top of the z-order first.
        for (const owned of windows.ownedWindows(hwnd))
            if (windows.hasWindow(owned) && !releasing.has(owned)) destroyWindow(state, owned);
        if (!windows.hasWindow(hwnd)) return 1;
        // Stage 441: destroying the active window deactivates the thread before WM_DESTROY. A shown one is
        // hidden first and its activation then released without deactivation messages (Stage 633).
        const shownTopLevel = !isChild(hwnd) && windows.isWindowVisible(hwnd);
        if (windows.hasWindow(hwnd) && !shownTopLevel) windows.releaseActivation(hwnd);
        const parent = parentOf(hwnd);
        if (parent !== 0 && (extendedStyle(hwnd) & noParentNotify) === 0 && windows.hasWindow(parent)) {
            const id = windows.getWindowLong(hwnd, -12, () => {});
            windows.dispatchWindowMessage(parent, parentNotify, packPair(destroyMessage, id), hwnd);
        }
        // Stage 520: a visible window is hidden before WM_DESTROY, and its parent repaints the area.
        if (windows.hasWindow(hwnd)) hideForDestroy?.(state, hwnd);
        if (windows.hasWindow(hwnd) && shownTopLevel) windows.releaseShownActivation(hwnd);
        if (!windows.hasWindow(hwnd)) return 1;
        const tree = [];
        (function collect(window) {
            tree.push(window);
            for (const child of windows.childWindows(window)) collect(child);
        })(hwnd);
        for (const window of tree)
            if (windows.hasWindow(window)) windows.dispatchWindowMessage(window, destroyMessage, 0, 0);
        (function release(window) {
            for (const child of windows.childWindows(window)) release(child);
            if (windows.hasWindow(window)) {
                releasing.add(window);
                windows.dispatchWindowMessage(window, ncDestroyMessage, 0, 0);
            }
        })(hwnd);
        for (const window of tree.reverse()) { windows.unregister(window); releasing.delete(window); }
        return 1;
    }

    function windowPositionChanged(state, hwnd, pointer) {
        const flags = readInts(state.memory, pointer >>> 0, 7)[6] >>> 0;
        const geometry = windows.getWindowGeometry(hwnd);
        if (!geometry) throw diagnostic("DefWindowProcW", "WM_WINDOWPOSCHANGED on a window without geometry");
        const client = relative(geometry.client, origin(hwnd));
        if ((flags & noClientMove) === 0) windows.dispatchWindowMessage(hwnd, moveMessage, 0, packPair(client[0], client[1]));
        if ((flags & noClientSize) === 0 && windows.hasWindow(hwnd))
            // WM_SIZE's type is the window's state: SIZE_MINIMIZED (1), SIZE_MAXIMIZED (2) or SIZE_RESTORED (0).
            windows.dispatchWindowMessage(hwnd, sizeMessage, (style(hwnd) & 0x20000000) !== 0 ? 1 : (style(hwnd) & 0x01000000) !== 0 ? 2 : 0,
                packPair(client[2] - client[0], client[3] - client[1]));
    }

    // Win32Web: SetParent for a child window (documented, and Wine's order): the child keeps its position in client
    // coordinates, now its new parent's, and goes to the top of its new siblings; a shown child is repainted where it
    // was (its old parent) and where it now is (TO RECORD: Windows hides and re-shows it). Re-parenting a top-level or
    // popup window, or to the desktop (NULL), is not implemented.
    function setParent(state, hwnd, parent) {
        hwnd >>>= 0; parent >>>= 0;
        if (!windows.hasWindow(hwnd) || (parent !== 0 && !windows.hasWindow(parent))) { state.system = invalidWindow; return 0; }
        if (parent === 0) throw diagnostic("SetParent", "to the desktop (a child becoming top-level)");
        if (!isChild(hwnd)) {
            // Win32Web: a hidden top-level window adopted by a window, as a library does before giving it WS_CHILD
            // (OpenTK's GLControl reparents its GLFW window, then sets WS_CHILD | WS_DISABLED). The parent is
            // recorded; the window stays in the top-level z-order until SetWindowLong(GWL_STYLE) adds WS_CHILD
            // (window-state.mjs), and keeps its screen position meanwhile. A visible one is not implemented: how
            // Windows shows a parented window without WS_CHILD is TO RECORD. The previous parent of a top-level
            // window is the desktop window, which this host does not model, so the result is 0.
            if (windows.isWindowVisible(hwnd)) throw diagnostic("SetParent", "of a visible top-level or popup window");
            for (let at = parent; at; at = isChild(at) ? windows.getWindowAttributes(at).parent >>> 0 : 0)
                if (at === hwnd) { state.system = 87; return 0; }
            windows.setWindowParent(hwnd, parent);
            return 0;
        }
        for (let at = parent; at; at = isChild(at) ? windows.getWindowAttributes(at).parent >>> 0 : 0)
            if (at === hwnd) { state.system = 87; return 0; } // ERROR_INVALID_PARAMETER: a window cannot become its own descendant
        const previous = parentOf(hwnd);
        if (previous === parent) return previous;
        // The area the child covers now: its old parent repaints it once the child has left (with the child still
        // there, the parent's WS_CLIPCHILDREN would keep that area out of the repaint and the child's pixels would stay).
        const painter = windows.visibilityPainter?.();
        const covered = previous ? painter?.hiding(hwnd) : null;
        const { outer, client } = windows.getWindowGeometry(hwnd);
        const before = origin(hwnd);
        windows.setWindowParent(hwnd, parent);
        const after = origin(hwnd), dx = after[0] - before[0], dy = after[1] - before[1];
        windows.setWindowGeometry(hwnd, absolute(outer, [dx, dy]), absolute(client, [dx, dy]));
        shiftDescendants(hwnd, dx, dy);
        windows.restackChild(hwnd, 0);
        if (covered) painter.uncovered(previous, covered);
        if (windows.hasWindow(hwnd) && windows.isWindowVisible(hwnd)) windows.invalidateShownWindow(hwnd);
        return previous;
    }

    const entries = {
        "user32!SetParent": setParent,
        "user32!SetWindowPos": setWindowPos,
        "user32!MoveWindow": (state, hwnd, x, y, width, height, repaint) =>
            setWindowPos(state, hwnd, 0, x, y, width, height, noZOrder | noActivate | (repaint ? 0 : noRedraw)),
        "user32!DestroyWindow": destroyWindow,
        "user32!GetParent"(state, hwnd) {
            hwnd >>>= 0;
            if (!windows.hasWindow(hwnd)) {
                state.system = invalidWindow;
                return 0;
            }
            // Stage 449: a WS_POPUP window's owner; an owned overlapped window reports none.
            if (!isChild(hwnd) && (style(hwnd) & popupStyle) !== 0) return windows.getOwner(hwnd);
            return parentOf(hwnd);
        }
    };
    return {
        entries,
        // Stage 520: window-show.mjs's hide of a visible window that DestroyWindow destroys.
        useHideForDestroy(hide) { hideForDestroy = hide; },
        // The default procedure for the geometry and destruction messages. Returns undefined for
        // other messages, which the caller passes on.
        defaultGeometryMessage(state, hwnd, message, wParam, lParam) {
            switch (message) {
                case windowPosChanging: case moveMessage: case sizeMessage: case uahDestroyMessage:
                case parentNotify: case destroyMessage: case ncDestroyMessage:
                    return 0;
                case windowPosChanged:
                    windowPositionChanged(state, hwnd, lParam);
                    return 0;
                case ncCalcSize: {
                    // A borderless window's client is its whole window rectangle; a child's edges
                    // (Stage 494) come off each side of rgrc[0].
                    if (wParam === 0) return undefined;
                    requireSupported("DefWindowProcW(WM_NCCALCSIZE)", hwnd, true); // a visible child sized in place (Stage 632)
                    // Scroll bars (WS_VSCROLL, WS_HSCROLL) come off the client after this (window-scrollbars.mjs).
                    // Win32Web: an edge-only popup (no caption or sizing frame) has the same insets.
                    const edgeOnly = isChild(hwnd) || ((style(hwnd) & 0x80000000) !== 0 && (style(hwnd) & 0x00f40000 & ~0x00800000 & ~0x00300000) === 0);
                    const inset = edgeOnly ? edgeInset(style(hwnd), extendedStyle(hwnd)) : 0;
                    if (inset !== 0) {
                        const [l, t, r, b] = readInts(state.memory, lParam >>> 0, 4);
                        writeInts(state.memory, lParam >>> 0, [l + inset, t + inset, Math.max(l + inset, r - inset), Math.max(t + inset, b - inset)]);
                    }
                    return 0;
                }
            }
            return undefined;
        }
    };
}
