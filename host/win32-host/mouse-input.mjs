import { layeredPassesMouse } from "./window-layered.mjs";
import { isCloaked } from "./dwm-host.mjs";
import { outsideWindowRegion } from "./window-region.mjs";
import { attachCursor, cursorState, defaultSetCursor, systemCursorHandle } from "./window-cursor.mjs";
import { closeEnabled } from "./system-menu.mjs";
import { createWindowFrame } from "./window-frame.mjs";
import { doubleClickTime, systemMetric, systemParameter } from "./system-metrics.mjs";
import { threadMessageQueue } from "./window-messages.mjs";
import { keyboardState } from "./keyboard-layout.mjs";

// Stage 440 (#329 lane C3, decision 0126): mouse input. Browser pointer events become the guest's
// mouse messages, and the user32 entries that read or steer mouse input are typed registry entries
// (decision 0083/0107).
//
// Recorded (the Stage 440 Windows x86 oracle, hidden off-screen windows): SetCapture,
// ReleaseCapture, GetCapture and WM_CAPTURECHANGED; TrackMouseEvent's results, errors, TME_QUERY
// and its immediate WM_MOUSELEAVE/WM_NCMOUSELEAVE when the pointer is not over the window;
// ClientToScreen, ScreenToClient and MapWindowPoints; and DefWindowProcW for WM_NCHITTEST (client
// and outside points), WM_SETCURSOR, WM_MOUSEACTIVATE, WM_MOUSEWHEEL/WM_MOUSEHWHEEL, WM_RBUTTONUP,
// WM_CONTEXTMENU and the plain mouse messages.
//
// Documented, not recorded (recording needs real input on a shown window, which the owner's
// direction rules out): how input reaches a window. Per Microsoft's documentation:
//   - Without capture, the target is the window under the pointer: hidden and disabled children
//     are skipped (WindowFromPoint), and the deepest window gets WM_NCHITTEST. HTTRANSPARENT passes
//     the point to the window below it in the same thread: a lower sibling, the parent, or the next
//     top-level window down the z-order.
//   - With capture, every mouse message goes to the capture window in its client coordinates,
//     without WM_NCHITTEST or WM_SETCURSOR.
//   - HTCLIENT gives the client messages with client coordinates. Any other hit code gives the
//     WM_NC* messages with screen coordinates and the hit code in wParam.
//   - A second press of the same button within GetDoubleClickTime and SM_CXDOUBLECLK x
//     SM_CYDOUBLECLK of the first becomes a double click: always in the non-client area, and in
//     the client area only for a class with CS_DBLCLKS.
//   - A press in a window whose top-level window is not active first sends WM_MOUSEACTIVATE;
//     MA_ACTIVATE and MA_ACTIVATEANDEAT activate the top-level window, and the *ANDEAT results
//     discard the press. Then every uncaptured message sends WM_SETCURSOR with the hit code and the
//     client form of the message. Spy++ traces fix this order; Microsoft documents each message.
//   - WM_MOUSEWHEEL and WM_MOUSEHWHEEL carry screen coordinates and go to the window under the
//     pointer, because the recorded SPI_GETMOUSEWHEELROUTING is MOUSEWHEEL_ROUTING_MOUSE_POS.
//   - A WM_MOUSEHOVER is posted once the pointer rests within the SPI hover rectangle for the
//     hover time; leaving the tracked area posts WM_MOUSELEAVE. Either ends that tracking.
// Hit testing, activation and WM_SETCURSOR run while the guest retrieves the input (inside
// PeekMessageW or GetMessageW), as Windows does them in the retrieving thread; the host never calls
// the module from a browser event (decision 0026).

const ncHitTest = 0x0084, setCursor = 0x0020, mouseActivate = 0x0021, contextMenu = 0x007b, getIcon = 0x007f;
const mouseMove = 0x0200, rightButtonUp = 0x0205, mouseWheel = 0x020a, mouseHorizontalWheel = 0x020e;
const captureChanged = 0x0215, mouseHover = 0x02a1, mouseLeave = 0x02a3, ncMouseHover = 0x02a0, ncMouseLeave = 0x02a2;
const nowhere = 0, client = 1, caption = 2, transparent = -1, errorHit = -2;
const childStyle = 0x40000000, captionStyle = 0x00c00000, systemMenuStyle = 0x00080000;
const nonClientStyles = 0x00cf0000 | 0x00800000; // caption, system menu, sizing frame, min/max boxes, border
const rtlLayout = 0x00400000; // WS_EX_LAYOUTRTL
const doubleClicks = 0x0008; // CS_DBLCLKS
const trackHover = 0x1, trackLeave = 0x2, trackNonClient = 0x10, trackQuery = 0x40000000, trackCancel = 0x80000000;
const hoverDefault = 0xffffffff;
const invalidWindow = 1400, invalidParameter = 87;
// Browser button numbers (0 primary, 1 auxiliary, 2 secondary, 3 back, 4 forward) to
// [MK_* bit, client down message, X button number].
const buttons = [[0x01, 0x0201, 0], [0x10, 0x0207, 0], [0x02, 0x0204, 0], [0x20, 0x020b, 1], [0x40, 0x020b, 2]];
const browserButtonBits = [1, 4, 2, 8, 16];

const pack = (low, high) => ((low & 0xffff) | (high << 16)) | 0;
const low = word => (word << 16) >> 16;
const high = word => word >> 16;

function access(state, pointer, bytes) {
    const at = pointer >>> 0;
    if (!(state.memory instanceof WebAssembly.Memory) || at === 0 || at + bytes > state.memory.buffer.byteLength)
        throw Error("StandardWasm: access violation at native address " + at);
    return at;
}

const states = new WeakMap();

// The launch's mouse state: capture, the TrackMouseEvent request and what the pointer is over.
export function mouseState(windows) {
    let state = states.get(windows);
    if (!state) states.set(windows, state = createMouseState(windows));
    return state;
}

function createMouseState(windows) {
    const queue = threadMessageQueue(windows);
    const send = (hwnd, message, wParam, lParam) => windows.dispatchWindowMessage(hwnd, message, wParam >>> 0, lParam | 0) | 0;
    const style = hwnd => windows.getWindowLong(hwnd, -16, () => {});
    const parentOf = hwnd => (style(hwnd) & childStyle) !== 0 ? windows.getWindowAttributes(hwnd).parent >>> 0 : 0;
    function topLevel(hwnd) {
        while (parentOf(hwnd) !== 0) hwnd = parentOf(hwnd);
        return hwnd;
    }
    const contains = ([left, top, right, bottom], x, y) => x >= left && x < right && y >= top && y < bottom;
    function geometry(hwnd) {
        const value = windows.getWindowGeometry(hwnd);
        if (!value) throw Error("StandardWasm: mouse input reached a window without geometry");
        return value;
    }

    let capture = 0;
    // The pointer's last resolved window and hit code.
    let over = { hwnd: 0, hit: nowhere };
    // The thread's one TrackMouseEvent request: { hwnd, leave, hover, nonClient, hoverTime }.
    let tracking = null;
    let hoverTimer, hoverOrigin;
    let lastClick = null;
    let keys = 0;
    // Stage 445: the move/size loop or caption-button tracking in progress (see beginLoop).
    let loop = null;
    let loopWarned = false;
    let strictLoops = false;
    let setPosition = null;
    let loopScratch = 0;

    const live = hwnd => hwnd !== 0 && windows.hasWindow(hwnd);
    const getCapture = () => live(capture) ? capture : 0;
    const isOver = (hwnd, nonClient) => over.hwnd === hwnd && (nonClient ? over.hit !== client : over.hit === client);

    function stopHover() {
        clearTimeout(hoverTimer);
        hoverTimer = undefined;
    }

    // Posts the hover message after the hover time unless the pointer leaves the hover rectangle.
    function startHover(position) {
        stopHover();
        hoverOrigin = position;
        const delay = tracking.hoverTime === hoverDefault ? systemParameter(0x66) : tracking.hoverTime;
        hoverTimer = setTimeout(() => {
            hoverTimer = undefined;
            if (!tracking?.hover || !live(tracking.hwnd)) return;
            const [x, y] = queue.cursorPosition();
            const { hwnd, nonClient } = tracking;
            if (nonClient) queue.post(hwnd, ncMouseHover, over.hit, pack(x, y));
            else {
                const [left, top] = geometry(hwnd).client;
                queue.post(hwnd, mouseHover, keys, pack(x - left, y - top));
            }
            tracking.hover = false;
            if (!tracking.leave) tracking = null;
        }, delay);
    }

    function postLeave() {
        queue.post(tracking.hwnd, tracking.nonClient ? ncMouseLeave : mouseLeave, 0, 0);
    }

    // The pointer is now over hwnd with hit (hwnd 0: over nothing of this launch).
    const pointerObservers = [];
    function moveOver(hwnd, hit, position) {
        over = { hwnd, hit };
        for (const observe of pointerObservers) observe(hwnd, hit, position);
        if (!tracking) return;
        if (!live(tracking.hwnd) || !isOver(tracking.hwnd, tracking.nonClient)) {
            if (tracking.leave && live(tracking.hwnd)) postLeave();
            stopHover();
            tracking = null;
            return;
        }
        const width = systemParameter(0x62), height = systemParameter(0x64);
        if (tracking.hover && (Math.abs(position[0] - hoverOrigin[0]) > width / 2 ||
            Math.abs(position[1] - hoverOrigin[1]) > height / 2)) startHover(position);
    }

    // The window under a screen point and its hit code, or null. Sends WM_NCHITTEST.
    function hitTest(x, y) {
        // Win32Web: the topmost visible top-level window under the point, from the tracked z-order.
        const order = windows.zOrder();
        // Win32Web: a layered window passes the mouse through where it is transparent (window-layered.mjs).
        const tops = windows.topLevelWindows().filter(hwnd => windows.isWindowVisible(hwnd) && contains(geometry(hwnd).outer, x, y) &&
            !layeredPassesMouse(windows, hwnd, geometry(hwnd).outer, x, y) && !isCloaked(windows, hwnd) &&
            !outsideWindowRegion(windows, hwnd, geometry(hwnd).outer, x, y))
            .sort((a, b) => order.indexOf(a) - order.indexOf(b));
        // The deepest window under the point answers WM_NCHITTEST. HTTRANSPARENT (documented) hands the point
        // to the window beneath it in the launch's one thread: a lower sibling, else the parent, and among
        // top-level windows the next one down the z-order (a TTF_TRANSPARENT tooltip over its tool).
        function probe(hwnd) {
            if (contains(geometry(hwnd).client, x, y)) {
                // Siblings come topmost first (window-state's order).
                for (const child of windows.childWindows(hwnd))
                    if (windows.isWindowVisible(child) && windows.isWindowEnabled(child) && contains(geometry(child).outer, x, y) &&
                        !outsideWindowRegion(windows, child, geometry(child).outer, x, y)) {
                        const found = probe(child);
                        if (found) return found;
                    }
            }
            const hit = send(hwnd, ncHitTest, 0, pack(x, y));
            if (hit === transparent) return null;
            if (hit === errorHit) throw Error("StandardWasm: mouse input on an HTERROR area is not implemented by this host");
            return { target: hwnd, hit };
        }
        for (const top of tops) {
            // A disabled top-level window (an owner while its modal dialog is up) gets no mouse input.
            if (!windows.isWindowEnabled(top)) return { disabled: top };
            const found = probe(top);
            if (found) return found;
        }
        return null;
    }

    function hasDoubleClicks(hwnd) {
        return ((windows.getWindowAttributes(hwnd)?.classStyle ?? 0) & doubleClicks) !== 0;
    }

    // Resolves one raw input into its message (see window-messages.mjs postMouseInput).
    function resolve(entry) {
        const [x, y] = entry.pt;
        keys = entry.keys;
        if (entry.kind === "leave") {
            moveOver(0, nowhere, entry.pt);
            return false;
        }
        // Inside Windows' modal loop the loop itself reads the mouse; the window gets no mouse
        // messages until it ends.
        if (loop) return loopStep(entry);
        const captured = getCapture();
        let found = captured ? { target: captured, hit: client } : hitTest(x, y);
        if (found?.disabled) {
            // Win32Web (documented, TO RECORD): over a disabled window the pointer is the arrow and a click
            // goes nowhere; a button press on it activates the window's enabled, visible owned popup (the
            // modal dialog), as Windows brings the dialog forward (it also flashes it and beeps; not modelled).
            const owner = found.disabled;
            found = null;
            if (entry.kind === "move") cursorState(windows).set(systemCursorHandle(32512));
            if (entry.kind === "down") {
                const popup = windows.ownedWindows(owner).find(hwnd => windows.isWindowVisible(hwnd) && windows.isWindowEnabled(hwnd));
                if (popup && windows.getActiveWindow() !== popup) windows.activateTopLevel(popup, 1);
            }
            moveOver(0, nowhere, entry.pt);
            return false;
        }
        if (entry.kind !== "wheel") moveOver(found?.target ?? 0, found?.hit ?? nowhere, entry.pt);
        if (!found) {
            // Over no window the pointer is over the desktop window, whose class cursor is the arrow
            // (IDC_ARROW, 32512): Windows shows it there whatever the last window set.
            if (entry.kind === "move") cursorState(windows).set(systemCursorHandle(32512));
            return false;
        }
        const { target, hit } = found;
        entry.hwnd = target;
        entry.hit = hit;
        entry.captured = captured !== 0;
        if (entry.kind === "wheel") {
            entry.message = entry.horizontal ? mouseHorizontalWheel : mouseWheel;
            entry.wParam = ((entry.delta << 16) | keys) >>> 0;
            entry.lParam = pack(x, y);
            return true;
        }
        let message = mouseMove, xButton = 0;
        if (entry.kind !== "move") {
            const [, down, number] = buttons[entry.button];
            xButton = number;
            message = entry.kind === "down" ? down : down + 1;
            if (entry.kind === "down") {
                const size = [systemMetric(36), systemMetric(37)];
                const repeat = lastClick && lastClick.hwnd === target && lastClick.button === entry.button &&
                    lastClick.client === (hit === client) && entry.time - lastClick.time <= doubleClickTime &&
                    Math.abs(x - lastClick.x) <= size[0] / 2 && Math.abs(y - lastClick.y) <= size[1] / 2;
                if (repeat && (hit !== client || hasDoubleClicks(target))) {
                    message = down + 2;
                    lastClick = null;
                } else lastClick = { hwnd: target, button: entry.button, client: hit === client, time: entry.time, x, y };
            }
        }
        // The client form names the message in WM_SETCURSOR and WM_MOUSEACTIVATE.
        entry.clientMessage = message;
        if (hit === client) {
            const [left, top] = geometry(target).client;
            entry.message = message;
            entry.wParam = ((xButton << 16) | keys) >>> 0;
            entry.lParam = pack(x - left, y - top);
        } else {
            // WM_NCMOUSEMOVE is 0x00a0; the non-client button messages are their client forms - 0x160.
            entry.message = message === mouseMove ? 0x00a0 : message - 0x0160;
            entry.wParam = xButton ? (xButton << 16 | hit) >>> 0 : hit >>> 0;
            entry.lParam = pack(x, y);
        }
        return true;
    }

    // Runs as the message is removed: WM_MOUSEACTIVATE for a press, then WM_SETCURSOR.
    function deliver(entry) {
        // The thread key state follows the button messages as they are retrieved (documented: GetKeyState reports
        // VK_LBUTTON, VK_RBUTTON, VK_MBUTTON, VK_XBUTTON1/2 as of the input messages the thread has read), so a window
        // handling WM_LBUTTONDOWN sees the button down (WinForms' Control.MouseButtons; DevExpress's grid starts a
        // header click only then). The down bit only, as for keys other than the lock keys (keyboard-input.mjs).
        if ((entry.kind === "down" || entry.kind === "up") && entry.button >= 0 && entry.button <= 4) {
            const key = [0x01, 0x04, 0x02, 0x05, 0x06][entry.button];
            const keys = keyboardState(windows);
            if (entry.kind === "down") keys[key] |= 0x80; else keys[key] &= ~0x80;
        }
        if (entry.kind === "wheel" || entry.captured || !live(entry.hwnd)) return true;
        const isPress = entry.kind === "down";
        if (isPress) {
            const top = topLevel(entry.hwnd);
            if (top !== windows.getActiveWindow()) {
                const answer = send(entry.hwnd, mouseActivate, top, pack(entry.hit, entry.clientMessage));
                if (answer < 1 || answer > 4)
                    throw Error(`StandardWasm: WM_MOUSEACTIVATE returned ${answer}, which is not an MA_* value`);
                if (answer === 1 || answer === 2) windows.activateTopLevel(top, 2); // WA_CLICKACTIVE
                if (answer === 2 || answer === 4) return false;
                if (!live(entry.hwnd)) return false;
            }
        }
        send(entry.hwnd, setCursor, entry.hwnd, pack(entry.hit, entry.clientMessage));
        return true;
    }

    // ---- Stage 445 (decision 0134): the move/size loop and caption-button tracking ----
    //
    // Windows runs these as modal loops inside DefWindowProcW, which returns only when the button
    // is released. The host cannot block there (#420), so DefWindowProcW starts a tracking mode and
    // returns at once; input retrieval then produces the loop's messages, in the order Microsoft
    // documents, from the pointer events (documented, not recorded: the live loop reads only
    // hardware input and would take over the owner's real cursor). The deviation (code after
    // DefWindowProcW runs before the interaction ends) is reported once per launch, or throws in
    // strict mode (configureModalLoops).
    //   start   WM_ENTERSIZEMOVE; for SC_SIZE, WM_GETMINMAXINFO (the track limits); capture
    //   moves   SC_MOVE: WM_MOVING(RECT), then SetWindowPos (WM_WINDOWPOSCHANGING/CHANGED, WM_MOVE)
    //           SC_SIZE: WM_SIZING(edge, RECT) clamped to the track size, then SetWindowPos
    //           (WM_WINDOWPOSCHANGING, WM_NCCALCSIZE, WM_NCPAINT, WM_WINDOWPOSCHANGED, WM_SIZE/MOVE)
    //   release WM_CAPTURECHANGED (capture released), WM_EXITSIZEMOVE
    // Caption buttons: the box is tracked with capture; a release over the same box releases capture
    // and sends WM_SYSCOMMAND (SC_CLOSE, SC_MINIMIZE or SC_MAXIMIZE).
    const enterSizeMove = 0x0231, exitSizeMove = 0x0232, moving = 0x0216, sizing = 0x0214, getMinMaxInfo = 0x0024;
    const sysCommandMessage = 0x0112, thickFrameStyle = 0x00040000;
    function warnLoop(what) {
        if (strictLoops)
            throw Error(`StandardWasm: ${what} is a modal loop on Windows; DefWindowProcW would return before it ends (#420, strict mode)`);
        if (!loopWarned) {
            loopWarned = true;
            console.warn(`StandardWasm: ${what} runs as a tracking mode: DefWindowProcW returns before the interaction ends, ` +
                "unlike Windows' modal loop (decision 0134, #420). Reported once per launch.");
        }
    }
    function scratch() {
        const memory = windows.guestMemory();
        if (!(memory instanceof WebAssembly.Memory)) throw Error("StandardWasm: the move/size loop needs the guest memory");
        if (!loopScratch) loopScratch = memory.grow(1) * 65536;
        return { memory, at: loopScratch };
    }
    const readRect = ({ memory, at }) => [0, 4, 8, 12].map(offset => new DataView(memory.buffer).getInt32(at + offset, true));
    function writeWords({ memory, at }, values) {
        const view = new DataView(memory.buffer);
        values.forEach((value, index) => view.setInt32(at + 4 * index, value, true));
    }

    // WM_SYSCOMMAND SC_MOVE / SC_SIZE from DefWindowProcW.
    function beginSizeMove(hwnd, command) {
        const size = (command & 0xfff0) === 0xf000;
        // A child without a sizing frame that answers a sizing hit test (WinForms' StatusStrip grip answers
        // HTBOTTOMRIGHT only when it sits at its top-level window's client corner, and relies on Windows sizing that
        // window; comctl32 size grips likewise) sizes its top-level window. A child with WS_THICKFRAME (an MDI child)
        // sizes itself. Win32Web, TO RECORD against Windows: Wine sizes the child instead; the redirection is inferred
        // from the controls that depend on it. A maximized or unsizable top-level window is not sized.
        if (size && (style(hwnd) & childStyle) !== 0 && (style(hwnd) & thickFrameStyle) === 0) {
            const root = topLevel(hwnd);
            if ((style(root) & thickFrameStyle) === 0 || (style(root) & 0x01000000) !== 0) return;
            hwnd = root;
        }
        warnLoop(size ? "WM_SYSCOMMAND(SC_SIZE)" : "WM_SYSCOMMAND(SC_MOVE)");
        if ((keys & 0x01) === 0)
            throw Error("StandardWasm: SC_MOVE/SC_SIZE without the left button down (the keyboard move/size loop) is not implemented by this host");
        if (!setPosition) throw Error("StandardWasm: the move/size loop needs the window geometry host");
        send(hwnd, enterSizeMove, 0, 0);
        if (!live(hwnd)) return;
        let minTrack = [1, 1], maxTrack = [0x7fff, 0x7fff];
        if (size) {
            // The track limits as Windows proposes them (SM_CXMINTRACK, the virtual screen), then
            // whatever the window procedure sets.
            // Win32Web: the screen is the launch's display (GetDeviceCaps HORZRES/VERTRES), not the browser's;
            // the maximum track size is that screen plus 20 (recorded SM_CXMAXTRACK at 96 DPI).
            const caps = windows.displayCapabilities?.();
            const width = caps?.[8] ?? (globalThis.screen?.width || 1024), height = caps?.[10] ?? (globalThis.screen?.height || 768);
            const buffer = scratch();
            writeWords(buffer, [0, 0, width, height, 0, 0, systemMetric(34), systemMetric(35), width + 20, height + 20]);
            send(hwnd, getMinMaxInfo, 0, buffer.at);
            if (!live(hwnd)) return;
            const view = new DataView(buffer.memory.buffer);
            minTrack = [view.getInt32(buffer.at + 24, true), view.getInt32(buffer.at + 28, true)];
            maxTrack = [view.getInt32(buffer.at + 32, true), view.getInt32(buffer.at + 36, true)];
        }
        setCapture({ system: 0 }, hwnd);
        loop = { mode: size ? "size" : "move", hwnd, edge: command & 0xf, start: queue.cursorPosition(),
            startOuter: geometry(hwnd).outer, minTrack, maxTrack,
            // A maximized window restores when the drag passes SM_CXDRAG/SM_CYDRAG, then keeps moving.
            restoreOnDrag: !size && (style(hwnd) & 0x01000000) !== 0 };
    }

    // WM_NCLBUTTONDOWN on a caption box.
    function beginButton(hwnd, hit) {
        warnLoop("caption button tracking");
        setCapture({ system: 0 }, hwnd);
        loop = { mode: "button", hwnd, hit };
    }

    function loopStep(entry) {
        if (!live(loop.hwnd)) {
            loop = null;
            return false;
        }
        if (loop.mode === "custom") {
            // Win32Web: a loop owned by another host module (window scroll bars): it gets the moves and the
            // release; capture ends with the release.
            const current = loop;
            if (entry.kind === "move") current.handlers.move?.(entry.pt);
            else if (entry.kind === "up" && entry.button === 0) {
                loop = null;
                releaseCapture();
                current.handlers.up?.(entry.pt);
            }
            return false;
        }
        if (entry.kind === "move" && loop.mode !== "button") stepLoop(entry.pt);
        else if (entry.kind === "up" && entry.button === 0) finishLoop(entry.pt);
        // Other buttons and the wheel are swallowed by the loop.
        return false;
    }

    function stepLoop([x, y]) {
        const { hwnd, start, startOuter, edge } = loop;
        const dx = x - start[0], dy = y - start[1];
        const buffer = scratch();
        if (loop.mode === "move" && loop.restoreOnDrag) {
            if (Math.abs(dx) <= systemMetric(68) && Math.abs(dy) <= systemMetric(69)) return;
            // Restore (WM_SYSCOMMAND SC_RESTORE, as Windows' move loop does), then place the restored
            // window so the cursor keeps its place across the caption proportionally, and its height
            // above the caption, and carry on moving from here.
            loop.restoreOnDrag = false;
            const [left, top, right] = startOuter;
            send(hwnd, sysCommandMessage, 0xf120, pack(x, y));
            if (!live(hwnd) || (style(hwnd) & 0x01000000) !== 0) return;
            const [l, t, r, b] = geometry(hwnd).outer;
            const width = r - l, height = b - t;
            const newLeft = Math.round(x - (start[0] - left) * width / Math.max(1, right - left));
            const newTop = y - (start[1] - top);
            setPosition(hwnd, newLeft, newTop, 0, 0, 0x1 | 0x4 | 0x10);
            loop.start = [x, y];
            loop.startOuter = [newLeft, newTop, newLeft + width, newTop + height];
            return;
        }
        if (loop.mode === "move") {
            writeWords(buffer, [startOuter[0] + dx, startOuter[1] + dy, startOuter[2] + dx, startOuter[3] + dy]);
            send(hwnd, moving, 0, buffer.at);
            if (!live(hwnd)) return;
            const [left, top] = readRect(buffer);
            const outer = geometry(hwnd).outer;
            if (left !== outer[0] || top !== outer[1]) setPosition(hwnd, left, top, 0, 0, 0x1 | 0x4 | 0x10);
            return;
        }
        let [left, top, right, bottom] = startOuter;
        const leftEdge = edge === 1 || edge === 4 || edge === 7, rightEdge = edge === 2 || edge === 5 || edge === 8;
        const topEdge = edge >= 3 && edge <= 5, bottomEdge = edge >= 6 && edge <= 8;
        if (leftEdge) left += dx;
        if (rightEdge) right += dx;
        if (topEdge) top += dy;
        if (bottomEdge) bottom += dy;
        const clamp = (low, high, minimum, maximum, anchorLow) => {
            const extent = Math.min(Math.max(high - low, minimum), maximum);
            return anchorLow ? [low, low + extent] : [high - extent, high];
        };
        [left, right] = clamp(left, right, loop.minTrack[0], loop.maxTrack[0], !leftEdge);
        [top, bottom] = clamp(top, bottom, loop.minTrack[1], loop.maxTrack[1], !topEdge);
        writeWords(buffer, [left, top, right, bottom]);
        send(hwnd, sizing, edge, buffer.at);
        if (!live(hwnd)) return;
        [left, top, right, bottom] = readRect(buffer);
        const outer = geometry(hwnd).outer;
        if (left !== outer[0] || top !== outer[1] || right !== outer[2] || bottom !== outer[3])
            setPosition(hwnd, left, top, right - left, bottom - top, 0x4 | 0x10);
    }

    function finishLoop([x, y]) {
        const current = loop;
        if (current.mode !== "button") stepLoop([x, y]);
        loop = null;
        if (current.mode === "button") {
            const hit = live(current.hwnd) ? frame.hitTest(current.hwnd, x, y) : nowhere;
            releaseCapture();
            const command = { 20: 0xf060, 8: 0xf020, 9: (style(current.hwnd) & 0x01000000) !== 0 ? 0xf120 : 0xf030 }[current.hit];
            if (hit === current.hit && live(current.hwnd)) send(current.hwnd, sysCommandMessage, command, pack(x, y));
            return;
        }
        releaseCapture();
        if (live(current.hwnd)) send(current.hwnd, exitSizeMove, 0, 0);
    }

    function releaseCapture() {
        const previous = getCapture();
        capture = 0;
        if (previous !== 0) send(previous, captureChanged, 0, 0);
    }

    // DefWindowProcW's non-client button defaults (Stage 445). Recorded: WM_NCMOUSEMOVE,
    // WM_NCLBUTTONUP and WM_NCRBUTTONUP answer 0 and do nothing (for a hidden window not even
    // WM_CONTEXTMENU). Documented, not recorded (DefWindowProcW waits on real input before acting):
    // a press on the caption or a sizing edge sends WM_SYSCOMMAND SC_MOVE | HTCAPTION or
    // SC_SIZE | WMSZ_*, a press on a caption box tracks it, and a double click on the caption sends
    // SC_MAXIMIZE/SC_RESTORE (on the system menu box, SC_CLOSE).
    function defaultNonClient(hwnd, message, hit, lParam) {
        switch (message) {
            case 0x00a0: case 0x00a2: case 0x00a4: case 0x00a5:
                return 0;
            case 0x00a1:
                // A caption or frame press activates its window here: WM_MOUSEACTIVATE answered
                // MA_NOACTIVATE for it (recorded, Stage 440), as Microsoft documents.
                if ((hit === caption || (hit >= 10 && hit <= 17) || hit === 20 || hit === 8 || hit === 9) &&
                    windows.getActiveWindow() !== topLevel(hwnd)) {
                    windows.activateTopLevel(hwnd, 2);
                    if (!live(hwnd)) return 0;
                }
                if (hit === caption) return send(hwnd, sysCommandMessage, 0xf012, lParam), 0;
                if (hit >= 10 && hit <= 17) return send(hwnd, sysCommandMessage, 0xf000 + hit - 9, lParam), 0;
                if (hit === 20 || hit === 8 || hit === 9) {
                    // Stage 448: a close box whose SC_CLOSE is grayed or disabled ignores the press.
                    const present = hit === 20 ? closeEnabled(windows, hwnd) : (style(hwnd) & (hit === 8 ? 0x00020000 : 0x00010000)) !== 0;
                    if (present) beginButton(hwnd, hit);
                    return 0;
                }
                // The system menu box opens the system menu below the window's top-left corner (documented; TO RECORD).
                if (hit === 3) {
                    const geometry = windows.getWindowGeometry(hwnd);
                    windows.openSystemMenu(hwnd, geometry.outer[0] + (geometry.client[0] - geometry.outer[0]), geometry.client[1], false);
                }
                return 0;
            case 0x00a3:
                if (hit === 3) return closeEnabled(windows, hwnd) ? (send(hwnd, sysCommandMessage, 0xf060, lParam), 0) : 0;
                if (hit === caption && (style(hwnd) & 0x00010000) !== 0)
                    return send(hwnd, sysCommandMessage, (style(hwnd) & 0x01000000) !== 0 ? 0xf120 : 0xf030, lParam), 0;
                return 0;
            default:
                return undefined;
        }
    }

    function requireTrackable(hwnd, nonClient) {
        if (tracking && tracking.hwnd !== hwnd && live(tracking.hwnd) && (tracking.leave || tracking.hover))
            throw Error("StandardWasm: user32!TrackMouseEvent for a second window while another is tracked is not implemented by this host");
        if (tracking && tracking.nonClient !== nonClient && (tracking.leave || tracking.hover))
            throw Error("StandardWasm: user32!TrackMouseEvent switching between client and non-client tracking is not implemented by this host");
    }

    function trackMouseEvent(state, pointer) {
        const at = access(state, pointer, 16);
        const view = new DataView(state.memory.buffer);
        const size = view.getUint32(at, true), flags = view.getUint32(at + 4, true);
        const hwnd = view.getUint32(at + 8, true), hoverTime = view.getUint32(at + 12, true);
        if (size !== 16) {
            state.system = invalidParameter;
            return 0;
        }
        if ((flags & ~(trackHover | trackLeave | trackNonClient | trackQuery | trackCancel)) !== 0)
            throw Error(`StandardWasm: user32!TrackMouseEvent flags 0x${flags.toString(16)} are not implemented by this host`);
        if ((flags & trackQuery) !== 0) {
            const current = tracking && live(tracking.hwnd) && (tracking.leave || tracking.hover) ? tracking : null;
            view.setUint32(at, 16, true);
            view.setUint32(at + 4, current ? (current.hover ? trackHover : 0) | (current.leave ? trackLeave : 0) |
                (current.nonClient ? trackNonClient : 0) : 0, true);
            view.setUint32(at + 8, current ? current.hwnd : 0, true);
            view.setUint32(at + 12, current?.hover ? current.hoverTime : 0, true);
            state.system = 0;
            return 1;
        }
        if (!live(hwnd)) {
            state.system = invalidWindow;
            return 0;
        }
        state.system = 0;
        const nonClient = (flags & trackNonClient) !== 0;
        if ((flags & trackCancel) !== 0) {
            if (tracking?.hwnd === hwnd) {
                if (flags & trackLeave) tracking.leave = false;
                if (flags & trackHover) {
                    tracking.hover = false;
                    stopHover();
                }
                if (!tracking.leave && !tracking.hover) tracking = null;
            }
            return 1;
        }
        if ((flags & (trackLeave | trackHover)) === 0) return 1;
        requireTrackable(hwnd, nonClient);
        if (!isOver(hwnd, nonClient)) {
            // The pointer is elsewhere: a leave request is answered at once, a hover request is dropped.
            if (flags & trackLeave) queue.post(hwnd, nonClient ? ncMouseLeave : mouseLeave, 0, 0);
            return 1;
        }
        tracking ??= { hwnd, leave: false, hover: false, nonClient, hoverTime: 0 };
        if (flags & trackLeave) tracking.leave = true;
        if (flags & trackHover) {
            tracking.hover = true;
            tracking.hoverTime = hoverTime;
            startHover(queue.cursorPosition());
        }
        return 1;
    }

    function setCapture(state, hwnd) {
        hwnd >>>= 0;
        const previous = getCapture();
        if (hwnd !== 0 && !live(hwnd)) {
            state.system = invalidWindow;
            return 0;
        }
        capture = hwnd;
        state.system = 0;
        // The recording: the losing window is told even when it captures again.
        if (previous !== 0) send(previous, captureChanged, 0, hwnd);
        return previous;
    }

    // The screen position of a window's client origin, or null for NULL (the screen) or an error.
    function origin(state, hwnd, allowScreen) {
        hwnd >>>= 0;
        if (hwnd === 0 && allowScreen) return [0, 0];
        if (!live(hwnd)) {
            state.system = invalidWindow;
            return null;
        }
        if ((windows.getWindowLong(hwnd, -20, () => {}) & rtlLayout) !== 0)
            throw Error("StandardWasm: coordinate mapping for a right-to-left mirrored window is not implemented by this host");
        const [left, top] = geometry(hwnd).client;
        return [left, top];
    }

    function translate(state, hwnd, pointer, sign) {
        const at = access(state, pointer, 8);
        const offset = origin(state, hwnd, false);
        if (!offset) return 0;
        const view = new DataView(state.memory.buffer);
        view.setInt32(at, view.getInt32(at, true) + sign * offset[0], true);
        view.setInt32(at + 4, view.getInt32(at + 4, true) + sign * offset[1], true);
        state.system = 0;
        return 1;
    }

    // DefWindowProcW for the mouse messages, or undefined for any other message.
    function defaultMessage(hwnd, message, wParam, lParam) {
        switch (message) {
            case ncHitTest: return defaultHitTest(hwnd, low(lParam), high(lParam));
            case setCursor: return defaultSetCursor(windows, hwnd, wParam, lParam, send);
            case mouseActivate: {
                const parent = parentOf(hwnd);
                if (parent !== 0) {
                    const answer = send(parent, mouseActivate, wParam, lParam);
                    if (answer !== 0) return answer;
                }
                // Win32Web (documented): a WS_EX_NOACTIVATE top-level window is not activated by a click.
                if ((windows.getWindowLong(wParam >>> 0, -20, () => {}) & 0x08000000) !== 0) return 3; // MA_NOACTIVATE
                if (low(lParam) !== caption) return 1; // MA_ACTIVATE
                if (high(lParam) === 0x0201) return 3; // MA_NOACTIVATE: a caption press activates through WM_NCLBUTTONDOWN
                throw Error("StandardWasm: DefWindowProcW(WM_MOUSEACTIVATE) on the caption for this button is not implemented by this host");
            }
            case mouseWheel:
            case mouseHorizontalWheel: {
                const parent = parentOf(hwnd);
                return parent !== 0 ? send(parent, message, wParam, lParam) : 0;
            }
            // WM_NCRBUTTONUP asks for a context menu at the point, which a caption turns into the system menu.
            case 0x00a5: send(hwnd, contextMenu, hwnd, lParam); return 0;
            case rightButtonUp: {
                const [left, top] = geometry(hwnd).client;
                send(hwnd, contextMenu, hwnd, pack(low(lParam) + left, high(lParam) + top));
                return 0;
            }
            case contextMenu: {
                const parent = parentOf(hwnd);
                if (parent !== 0) return send(parent, contextMenu, wParam, lParam);
                // A top-level window opens its system menu only for a point on the caption or the system menu box
                // (documented; Wine's DefWindowProc hit-tests the point, so the keyboard's (-1, -1) does nothing).
                if ((style(hwnd) & systemMenuStyle) !== 0 && (lParam | 0) !== -1) {
                    const hit = send(hwnd, ncHitTest, 0, lParam);
                    if (hit === 2 || hit === 3) windows.openSystemMenu(hwnd, low(lParam), high(lParam), false);
                }
                return 0;
            }
            case getIcon:
                // No WM_SETICON is accepted by this host, so a window has no icon.
                return 0;
            case 0x0200: case 0x0201: case 0x0202: case 0x0203: case 0x0204: case 0x0206:
            case 0x0207: case 0x0208: case 0x0209: case mouseHover: case mouseLeave: case captureChanged:
                return 0;
            // Recorded (Windows 11, hidden and visible captioned windows, HTCAPTION, HTCLOSE and HTCLIENT): WM_NCMOUSEHOVER
            // and WM_NCMOUSELEAVE answer 0 and send or post nothing.
            case ncMouseHover: case ncMouseLeave:
                return 0;
            // The loop's own messages (recorded: 0, and WM_MOVING/WM_SIZING leave the RECT as is).
            case enterSizeMove: case exitSizeMove: case moving: case sizing:
                return 0;
            case sysCommandMessage:
                if ((wParam & 0xfff0) === 0xf010 || (wParam & 0xfff0) === 0xf000) {
                    beginSizeMove(hwnd, wParam);
                    return 0;
                }
                return undefined;
            default: {
                const nonClient = defaultNonClient(hwnd, message, wParam | 0, lParam);
                if (nonClient !== undefined) return nonClient;
            }
                if ((message >= 0x00a0 && message <= 0x00ad) || (message >= 0x020b && message <= 0x020d))
                    throw Error(`StandardWasm: DefWindowProcW for mouse message 0x${message.toString(16)} is not implemented by this host`);
                return undefined;
        }
    }

    const frame = createWindowFrame(windows);
    function defaultHitTest(hwnd, x, y) {
        // Stage 443: a captioned top-level window's frame has the recorded zones.
        const framed = frame.hitTest(hwnd, x, y);
        if (framed !== undefined) return framed;
        const { outer, client: clientRect } = geometry(hwnd);
        const windowStyle = style(hwnd);
        const attributes = windows.getWindowAttributes(hwnd);
        // The recording: the first hit test of a captioned window with a system menu asks for its
        // icons (WM_GETICON ICON_SMALL2, ICON_SMALL, ICON_BIG), and later ones do not.
        if ((windowStyle & captionStyle) === captionStyle && (windowStyle & systemMenuStyle) !== 0 &&
            !attributes.iconsQueried && contains(outer, x, y)) {
            attributes.iconsQueried = true;
            for (const kind of [2, 0, 1]) send(hwnd, getIcon, kind, 0);
        }
        if (!contains(outer, x, y)) return nowhere;
        if (contains(clientRect, x, y)) return client;
        // Win32Web (documented, TO RECORD): a child window whose non-client area is only edges (WS_BORDER,
        // WS_EX_CLIENTEDGE, WS_EX_STATICEDGE) answers HTBORDER (18) there; scroll bars are answered before
        // this by window-scrollbars.mjs.
        // On a child, 0x00030000 is WS_GROUP / WS_TABSTOP, not the minimize and maximize boxes.
        if (((windowStyle & 0x40000000) !== 0 && (windowStyle & nonClientStyles & ~(0x00800000 | 0x00030000)) === 0 ||
            (windowStyle & 0x80000000) !== 0 && (windowStyle & nonClientStyles & ~0x00800000) === 0) &&
            (windows.getWindowLong(hwnd, -20, () => {}) & 0x00000001) === 0) return 18;
        if ((windowStyle & nonClientStyles) !== 0 || (windows.getWindowLong(hwnd, -20, () => {}) & 0x00020201) !== 0)
            throw Error("StandardWasm: DefWindowProcW(WM_NCHITTEST) in this non-client frame style (style 0x" + (windowStyle >>> 0).toString(16) +
                ", extended 0x" + (windows.getWindowLong(hwnd, -20, () => {}) >>> 0).toString(16) + ") is not implemented by this host");
        return client;
    }

    return {
        queue, resolve, deliver, defaultMessage, getCapture, trackMouseEvent, setCapture, translate, origin,
        // Stage 522: WindowFromPoint is this hit test (recorded: the deepest visible, enabled window under
        // the point gets WM_NCHITTEST; HTTRANSPARENT passes it to the parent; nothing gives NULL).
        windowFromPoint: (x, y) => hitTest(x, y)?.target ?? 0,
        // Win32Web: system-drawn parts (non-client scroll bars) follow the pointer as Windows' own hover
        // tracking does, without the application's TrackMouseEvent: fn(hwnd, hit, [x, y]) after each move
        // (hwnd 0 when the pointer left the launch's windows).
        observePointer(fn) { pointerObservers.push(fn); },
        // Stage 445: the geometry host's SetWindowPos (user32-host.mjs), and strict mode.
        useSetWindowPosition(fn) { setPosition = fn; },
        setStrictModalLoops(strict) { strictLoops = strict === true; },
        inModalLoop: () => loop !== null,
        // Win32Web: a modal mouse loop driven by handlers { move([x, y]), up([x, y]) } in screen coordinates,
        // with the mouse captured to hwnd until the left button comes up (window scroll bars).
        beginCustomLoop(hwnd, handlers) {
            setCapture({ system: 0 }, hwnd >>> 0);
            loop = { mode: "custom", hwnd: hwnd >>> 0, handlers };
        },
        releaseCapture(state) {
            const previous = getCapture();
            capture = 0;
            state.system = 0;
            if (previous !== 0) send(previous, captureChanged, 0, 0);
            return 1;
        }
    };
}

// Stage 445: strict mode makes the move/size loop and caption-button tracking throw instead of
// running as a tracking mode (decision 0134).
export function configureModalLoops(windows, { strict = false } = {}) {
    mouseState(windows).setStrictModalLoops(strict);
}

export function createMouseRegistry(windows) {
    const mouse = mouseState(windows);
    return {
        "user32!SetCapture": (state, hwnd) => mouse.setCapture(state, hwnd),
        "user32!ReleaseCapture": state => mouse.releaseCapture(state),
        "user32!GetCapture": () => mouse.getCapture(),
        // Stage 522: WindowFromPoint(POINT) takes the POINT by value as two words.
        "user32!WindowFromPoint": (_state, x, y) => mouse.windowFromPoint(x | 0, y | 0),
        "user32!TrackMouseEvent": (state, pointer) => mouse.trackMouseEvent(state, pointer),
        // comctl32's _TrackMouseEvent calls user32's TrackMouseEvent (documented: "_TrackMouseEvent calls TrackMouseEvent").
        "comctl32!_TrackMouseEvent": (state, pointer) => mouse.trackMouseEvent(state, pointer),
        "user32!ClientToScreen": (state, hwnd, pointer) => mouse.translate(state, hwnd, pointer, 1),
        "user32!ScreenToClient": (state, hwnd, pointer) => mouse.translate(state, hwnd, pointer, -1),
        "user32!MapWindowPoints"(state, from, to, pointer, count) {
            count >>>= 0;
            const at = count === 0 ? 0 : access(state, pointer, 8 * count);
            const source = mouse.origin(state, from, true), target = source && mouse.origin(state, to, true);
            if (!target) return 0;
            const dx = source[0] - target[0], dy = source[1] - target[1];
            const view = new DataView(state.memory.buffer);
            for (let index = 0; index < count; index++) {
                view.setInt32(at + 8 * index, view.getInt32(at + 8 * index, true) + dx, true);
                view.setInt32(at + 8 * index + 4, view.getInt32(at + 8 * index + 4, true) + dy, true);
            }
            // The offsets, truncated to 16 bits each; the last error is cleared so 0 is unambiguous.
            state.system = 0;
            return pack(dx, dy);
        },
        "user32!GetCursorPos"(state, pointer) {
            const at = access(state, pointer, 8);
            const [x, y] = mouse.queue.cursorPosition();
            const view = new DataView(state.memory.buffer);
            view.setInt32(at, x, true);
            view.setInt32(at + 4, y, true);
            return 1;
        },
        // Win32Web: ClipCursor confines the cursor to a screen rectangle; NULL releases it. The browser's own
        // pointer cannot be confined, so the host clamps the positions it reports (GetCursorPos and each mouse
        // message's point) to the rectangle, as Windows keeps the cursor inside it. The rectangle is first
        // limited to the screen, and an empty one confines the cursor to its top-left point (documented).
        // TO RECORD: Windows' exact rule for empty and off-screen rectangles. GetClipCursor reports the
        // rectangle, or the whole screen when none is set.
        "user32!ClipCursor"(state, pointer) {
            if ((pointer >>> 0) === 0) { cursorClips.delete(windows); return 1; }
            const at = access(state, pointer, 16);
            const view = new DataView(state.memory.buffer);
            const [left, top, right, bottom] = [0, 4, 8, 12].map(offset => view.getInt32(at + offset, true));
            const [width, height] = screenSize(windows);
            const clip = [Math.max(0, left), Math.max(0, top), Math.min(width, right), Math.min(height, bottom)];
            if (clip[2] <= clip[0]) clip[2] = clip[0] + 1;
            if (clip[3] <= clip[1]) clip[3] = clip[1] + 1;
            cursorClips.set(windows, clip);
            const [x, y] = mouse.queue.cursorPosition();
            mouse.queue.setCursorPosition(...clipPoint(windows, x, y));
            return 1;
        },
        "user32!GetClipCursor"(state, pointer) {
            const at = access(state, pointer, 16);
            const [width, height] = screenSize(windows);
            const clip = cursorClips.get(windows) ?? [0, 0, width, height];
            const view = new DataView(state.memory.buffer);
            clip.forEach((value, index) => view.setInt32(at + 4 * index, value, true));
            return 1;
        },
        "user32!GetMessagePos"() {
            const [x, y] = mouse.queue.lastMessagePosition();
            return pack(x, y);
        }
    };
}

// Win32Web: ClipCursor's rectangle per launch (the windows table), in screen coordinates; absent when free.
const cursorClips = new WeakMap();
function screenSize(windows) {
    const capabilities = windows.displayCapabilities?.();
    const width = capabilities?.[8], height = capabilities?.[10];
    if (!Number.isInteger(width) || !Number.isInteger(height)) throw Error("StandardWasm: user32!ClipCursor needs the launch's screen size");
    return [width, height];
}
const clipPoint = (windows, x, y) => {
    const clip = cursorClips.get(windows);
    return clip ? [Math.min(Math.max(x, clip[0]), clip[2] - 1), Math.min(Math.max(y, clip[1]), clip[3] - 1)] : [x, y];
};

// Translates browser pointer and wheel events, already in screen coordinates, into raw mouse
// input. event: { type, x, y, button, buttons, shiftKey, ctrlKey, timeStamp, deltaX, deltaY, deltaMode }.
export function createMouseInput(windows) {
    const mouse = mouseState(windows);
    const queue = mouse.queue;
    let wheel = [0, 0];
    function keysOf(event) {
        let value = event.shiftKey ? 0x04 : 0;
        if (event.ctrlKey) value |= 0x08;
        browserButtonBits.forEach((bit, index) => { if ((event.buttons & bit) !== 0) value |= buttons[index][0]; });
        return value;
    }
    // The cursor stays on the screen, as on Windows: each axis is clamped to [0, size - 1] on its own
    // (recorded: SetCursorPos(-500, -500) reads back (0, 0), (w + 500, h + 500) reads back (w - 1, h - 1),
    // (-200, h + 300) reads back (0, h - 1); Win32Web tools/Win32Recorder/recorded-cursor.json). So a drag
    // past the edge of the page, while the guest holds capture, reports the edge pixel. The screen is
    // GetDeviceCaps HORZRES/VERTRES of the display the launch supplies; without one (no screen size),
    // coordinates pass unchanged.
    function onScreen(value, axis) {
        const size = windows.displayCapabilities?.()?.[axis === 0 ? 8 : 10];
        return Number.isInteger(size) && size > 0 ? Math.min(Math.max(value, 0), size - 1) : value;
    }
    function post(kind, event, extra = {}) {
        const [x, y] = clipPoint(windows, onScreen(Math.floor(event.x), 0), onScreen(Math.floor(event.y), 1));
        queue.setCursorPosition(x, y);
        const time = Math.floor(event.timeStamp ?? performance.now());
        queue.postMouseInput({ kind, pt: [x, y], time: time >>> 0, keys: keysOf(event),
            status: kind === "move" || kind === "leave" ? 0x02 : 0x04, coalesce: kind === "move",
            resolve: mouse.resolve, deliver: mouse.deliver, ...extra });
    }
    return function deliver(event) {
        switch (event.type) {
            case "pointermove":
                // A button pressed or released while another is down arrives as a pointermove.
                if (event.button >= 0) return deliver({ ...event, type: (event.buttons & browserButtonBits[event.button]) ? "pointerdown" : "pointerup" });
                return post("move", event);
            case "pointerdown":
            case "pointerup":
                if (!(event.button >= 0 && event.button <= 4))
                    throw Error(`StandardWasm: mouse input has no message for browser button ${event.button}`);
                return post(event.type === "pointerdown" ? "down" : "up", event, { button: event.button });
            case "pointerleave":
                return post("leave", event);
            case "wheel": {
                // One wheel notch is WHEEL_DELTA (120). Chromium reports a notch as 100 CSS pixels and
                // a line as one of SPI_GETWHEELSCROLLLINES; browser down and right are positive,
                // Windows forward (up) is positive and right is positive.
                const scale = event.deltaMode === 0 ? 1.2 : event.deltaMode === 1 ? 120 / systemParameter(0x68) : 120;
                wheel = [wheel[0] + event.deltaX * scale, wheel[1] - event.deltaY * scale];
                for (const horizontal of [false, true]) {
                    const delta = Math.trunc(wheel[horizontal ? 0 : 1]);
                    if (delta === 0) continue;
                    wheel[horizontal ? 0 : 1] -= delta;
                    post("wheel", event, { delta, horizontal });
                }
                return;
            }
            default:
                throw Error(`StandardWasm: mouse input does not handle the browser event "${event.type}"`);
        }
    };
}

// Feeds a DOM element's pointer and wheel events to the guest and shows the guest's cursor on it.
// The element's top-left corner is the screen point origin (default 0, 0); one CSS pixel is
// scale() guest pixels (default 1; Win32Web: dpi / 96 for a DPI-aware app on a high-DPI display). Browser defaults (the context menu, page scrolling) are suppressed. While the guest
// holds capture, the element holds the browser's pointer capture, so a drag that leaves the page
// keeps reporting to the capture window, as on Windows.
export function attachMouseInput(element, windows, { origin = [0, 0], scale = () => 1, onUnsupported = error => { throw error; } } = {}) {
    const deliver = createMouseInput(windows);
    const mouse = mouseState(windows);
    const listener = event => {
        try {
            const box = element.getBoundingClientRect();
            const factor = scale();
            deliver({ type: event.type, x: (event.clientX - box.left) * factor + origin[0], y: (event.clientY - box.top) * factor + origin[1],
                button: event.button, buttons: event.buttons, shiftKey: event.shiftKey, ctrlKey: event.ctrlKey,
                timeStamp: event.timeStamp, deltaX: event.deltaX, deltaY: event.deltaY, deltaMode: event.deltaMode });
            if (event.type === "wheel") event.preventDefault();
            // The element holds the browser's pointer capture while the guest holds capture, and from a
            // button press to its release (Win32Web): Windows' move and size loops track the mouse until the
            // button comes up, even off the window, and so must the page (the coordinates are clamped to
            // the screen). Without it a release outside the page was lost and the loop's cursor stayed.
            if (event.pointerId !== undefined && event.type !== "pointerleave") {
                const held = mouse.getCapture() !== 0 || (event.type !== "pointerup" && event.buttons !== 0);
                if (held) element.setPointerCapture(event.pointerId);
                else if (element.hasPointerCapture(event.pointerId)) element.releasePointerCapture(event.pointerId);
            }
            // The browser's own gestures (text selection, image drag) never start on the desktop.
            if (event.type === "pointerdown") event.preventDefault();
        } catch (error) {
            onUnsupported(error);
        }
    };
    const suppress = event => event.preventDefault();
    const types = ["pointermove", "pointerdown", "pointerup", "pointerleave"];
    for (const type of types) element.addEventListener(type, listener);
    element.addEventListener("wheel", listener, { passive: false });
    element.addEventListener("contextmenu", suppress);
    element.addEventListener("selectstart", suppress);
    element.addEventListener("dragstart", suppress);
    element.style.userSelect = "none";
    element.style.touchAction = "none";
    const detachCursor = attachCursor(element, windows, onUnsupported);
    return () => {
        for (const type of types) element.removeEventListener(type, listener);
        element.removeEventListener("wheel", listener);
        element.removeEventListener("contextmenu", suppress);
        detachCursor();
    };
}
