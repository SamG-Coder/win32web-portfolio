import { keyboardState } from "./keyboard-layout.mjs";
import { defaultActivationMessage } from "./window-activation.mjs";
import { getNonClientInsets } from "./window-rect.mjs";
import { defaultControlMessage } from "./control-colors.mjs";
import { defaultUiStateMessage } from "./ui-state.mjs";

const disabledStyle = 0x08000000; // WS_DISABLED
const childStyle = 0x40000000; // WS_CHILD
const visibleStyle = 0x10000000; // WS_VISIBLE
const setFocusMessage = 0x0007; // WM_SETFOCUS
const killFocusMessage = 0x0008; // WM_KILLFOCUS
const enableMessage = 0x000a; // WM_ENABLE
const cancelModeMessage = 0x001f; // WM_CANCELMODE
const userMessage = 0x0400; // WM_USER
// Stage 441 (decision 0131): the activation sequence.
const activateMessage = 0x0006, activateAppMessage = 0x001c, ncActivateMessage = 0x0086, getIconMessage = 0x007f;
const windowPosChangingMessage = 0x0046, windowPosChangedMessage = 0x0047;
const imeSetContextMessage = 0x0281, imeShowAll = 0xc000000f | 0; // ISC_SHOWUIALL
const activationPositionFlags = 0x0003; // SWP_NOSIZE | SWP_NOMOVE
const activatedPositionFlags = 0x180b; // SWP_NOSIZE | SWP_NOMOVE | SWP_NOREDRAW | SWP_NOCLIENTSIZE | SWP_NOCLIENTMOVE
const noActivateFlag = 0x0010; // SWP_NOACTIVATE, for the owned windows an activation restacks
// WM_NCACTIVATE's lParam on Windows is an internal handle when another window takes part in the
// change and 0 otherwise. DefWindowProc only tests it for -1 (no repaint), so the host passes this
// non-zero token.
const ncActivateToken = 0x00010001;
const systemMenuStyle = 0x00080000; // captionStyle is declared with the creation constants below

const invalidWindow = 1400, invalidIndex = 1413, invalidParameter = 87;
const procedureIndex = -4; // GWL_WNDPROC
let nextOwnerId = 1;
export const windowImportNames = [
    "isWindow", "isWindowVisible", "isWindowEnabled", "enableWindow", "getWindowLongW", "getWindowLongPtrW", "setWindowLongW", "setWindowLongPtrW",
    "getActiveWindow", "setActiveWindow", "getFocus", "setFocus"
];

export function createWindowState() {
    const windows = new Map();
    // HWND 0 is NULL and HWND_TOP and 1 is HWND_BOTTOM in SetWindowPos (Stage 494), so the launch's
    // handles start at 2, as Windows never issues either value.
    let nextHandle = 2;
    let activeWindow = 0;
    let reorderedWindows = false;
    let focusedWindow = 0;
    let focusChange = 0;
    let messageRoot = 0;
    let desktopRoot = 0; // the desktop window (GetDesktopWindow), registered when first asked for
    let destroyedWindows = 0;
    // Top-level windows, top first. A new window starts on top (decision 0128's presenter adapter,
    // window-adapter.mjs); activation and ShowWindow reorder and notify through the same list.
    const zOrder = [];
    // Win32Web: the topmost band (WS_EX_TOPMOST, documented): topmost windows stay above every other top-level window.
    // Each z-order change ends with this stable partition, so activation and creation raise a window to the top of
    // its own band; SetWindowPos's HWND_TOPMOST / HWND_NOTOPMOST move a window between bands (restackTopLevel).
    const topmost = handle => ((windows.get(handle)?.attributes.extendedStyle ?? 0) & 0x8) !== 0;
    function keepBands() {
        const ordered = [...zOrder.filter(topmost), ...zOrder.filter(handle => !topmost(handle))];
        zOrder.splice(0, zOrder.length, ...ordered);
    }
    const topLevelListeners = new Set();
    const isTopLevel = (handle, window) => handle !== messageRoot && handle !== desktopRoot && !window.attributes.messageOnly && (window.style & childStyle) === 0;
    // Listeners run synchronously after the change. One that throws does not stop the others; its
    // error is rethrown once every listener has run.
    function notifyTopLevel(handle, kind) {
        let failure;
        for (const listener of [...topLevelListeners]) {
            try {
                listener(handle, kind);
            } catch (error) {
                failure ??= error;
            }
        }
        if (failure) throw failure;
    }
    // Guest memory 0 for the WINDOWPOS of activation (useMemory); a page per nested activation.
    let memory = null;
    let styleScratch = 0, styleDepth = 0; // SetWindowLongW(GWL_STYLE)'s STYLESTRUCT page
    let shownWindowInvalidator, visibilityPainter, createdChildShower, windowUpdater, childMover;
    const messageObservers = new Map(); // hwnd -> Set of observers (observeWindowMessages)
    // Win32Web: listeners for every message sent to a window procedure (not DispatchMessage of a posted one), before
    // the procedure runs: WH_CALLWNDPROC hooks (window-hooks.mjs).
    const sentListeners = new Set(), retrieveListeners = new Set();
    let keyboardCapture = 0; // a host menu's window while it holds the keyboard (setKeyboardCapture)
    let systemMenuOpener = null;
    function notifyObservers(handle, message, wparam, lparam) {
        const observers = messageObservers.get(handle >>> 0);
        if (observers) for (const observe of [...observers]) observe(message >>> 0, wparam, lparam);
    }
    let gdi, classState, paintImports;
    let displayCapabilities;
    const frames = [];
    let frameDepth = 0;
    if (nextOwnerId > 0xfffffffe) throw new RangeError("Win32 window owner ID space is exhausted.");
    // A launch currently owns one process and one GUI thread. These IDs
    // belong to the guest, independent of the renderer's OS identities.
    const owner = Object.freeze({ processId: nextOwnerId++, threadId: nextOwnerId++ });

    const send = (handle, message, wparam, lparam) => windows.get(handle)?.dispatch?.(message, wparam, lparam);
    // The other application's thread in WM_ACTIVATEAPP: never a launch thread, never 0.
    const foreignThreadId = () => owner.threadId + 0x10000;

    // The Stage 441 oracle: WM_KILLFOCUS, WM_IME_SETCONTEXT(FALSE) to the old focus, then
    // WM_IME_SETCONTEXT(TRUE) and WM_SETFOCUS to the new one (DefWindowProc's WM_IME_SETCONTEXT
    // sends the IME status notifications, window-activation.mjs).
    function changeFocus(handle, notifySame = false) {
        const previous = focusedWindow;
        if (previous === handle && !notifySame) return previous;
        const change = ++focusChange;
        focusedWindow = handle;
        // Both callbacks observe the new focus. A nested focus change or a
        // destruction in the first callback supersedes this notification.
        send(previous, killFocusMessage, handle, 0);
        if (focusChange === change && windows.has(previous)) send(previous, imeSetContextMessage, 0, imeShowAll);
        if (focusChange === change && windows.has(handle)) send(handle, imeSetContextMessage, 1, imeShowAll);
        if (focusChange === change) send(handle, setFocusMessage, previous, 0);
        return previous;
    }

    function within(handle, top) {
        for (let remaining = windows.size; remaining > 0 && handle !== 0; remaining--) {
            if (handle === top) return true;
            const window = windows.get(handle);
            if (!window || (window.style & childStyle) === 0) return false;
            handle = window.attributes.parent >>> 0;
        }
        return false;
    }

    // WM_WINDOWPOSCHANGING/CHANGED for raising handle to the top of the z-order, in guest memory.
    // inPositionChange: the activation runs inside a SetWindowPos that shows the window (Stage
    // 442), which reports the move itself, so only WM_WINDOWPOSCHANGING is sent here.
    // Stage 449: owned top-level windows. ownerOf is 0 for a child or an unowned window.
    const ownerOf = handle => {
        const window = windows.get(handle);
        return window && (window.style & childStyle) === 0 ? window.attributes.owner >>> 0 : 0;
    };
    const ownedBy = handle => zOrder.filter(window => windows.has(window) && ownerOf(window) === handle);
    function ownershipRoot(handle) {
        for (let remaining = windows.size; remaining > 0; remaining--) {
            const owner = ownerOf(handle);
            if (owner === 0 || !windows.has(owner)) return handle;
            handle = owner;
        }
        return handle;
    }
    // A window's ownership tree top-down: its owned windows (each with its own tree) in z-order,
    // then the window. The Stage 449 oracle shows activation restacking exactly this way.
    function ownershipOrder(handle, excluded) {
        const order = [];
        for (const owned of ownedBy(handle)) if (owned !== excluded) order.push(...ownershipOrder(owned, excluded));
        order.push(handle);
        return order;
    }

    // Stage 449: raising a window of an ownership tree restacks the whole tree at the top: the
    // window with its owned windows first, then the rest of the tree from its root. Every window
    // of the tree gets WM_WINDOWPOSCHANGING in that order (others with SWP_NOACTIVATE); the ones
    // that must move get WM_WINDOWPOSCHANGED. A window moves when a window outside the tree is
    // above it, or when it falls outside the longest run of the tree that keeps its order.
    // hwndInsertAfter (also in WM_WINDOWPOSCHANGED) is the window's predecessor in the list, or the
    // top (0 here; on Windows the last topmost window, another application's) for: the first
    // window; the activated window when it is the tree's root; and the first window after the
    // activated window's subtree when the rest of the tree does not move. This rule reproduces all
    // five activations the Stage 449 oracle records; other tree shapes are not recorded.
    function raiseGroup(handle, inPositionChange, frame, write) {
        const root = ownershipRoot(handle);
        const list = ownershipOrder(handle, 0);
        const subtreeLength = list.length;
        if (root !== handle) list.push(...ownershipOrder(root, handle));
        const inList = new Set(list);
        const old = zOrder.filter(window => windows.has(window));
        const firstOutsider = old.findIndex(window => !inList.has(window));
        const moved = new Set(old.filter((window, index) => inList.has(window) && firstOutsider >= 0 && index > firstOutsider));
        // The longest subsequence of the new order that keeps the old order stays put.
        const kept = list.filter(window => !moved.has(window));
        const position = new Map(old.map((window, index) => [window, index]));
        const lengths = kept.map(() => 1), previous = kept.map(() => -1);
        for (let i = 0; i < kept.length; i++)
            for (let j = 0; j < i; j++)
                if (position.get(kept[j]) < position.get(kept[i]) && lengths[j] + 1 > lengths[i]) { lengths[i] = lengths[j] + 1; previous[i] = j; }
        const still = new Set();
        for (let i = lengths.length ? lengths.indexOf(Math.max(...lengths)) : -1; i >= 0; i = previous[i]) still.add(kept[i]);
        for (const window of kept) if (!still.has(window)) moved.add(window);
        const restMoves = list.slice(subtreeLength).some(window => moved.has(window));
        const insertAfter = list.map((window, index) =>
            index === 0 || (window === handle && handle === root) || (index === subtreeLength && !restMoves) ? 0 : list[index - 1]);
        list.forEach((window, index) => {
            const request = [window, insertAfter[index], 0, 0, 0, 0,
                window === handle ? activationPositionFlags : activationPositionFlags | noActivateFlag];
            write(request);
            send(window, windowPosChangingMessage, 0, frame);
            const view = new DataView(memory.buffer);
            if (request.some((value, i) => view.getInt32(frame + 4 * i, true) !== value))
                throw Error("StandardWasm: WM_WINDOWPOSCHANGING that changes an activation's z-order move is not implemented by this host");
        });
        zOrder.splice(0, zOrder.length, ...list, ...zOrder.filter(window => !inList.has(window)));
        keepBands();
        reorderedWindows = true;
        for (const window of list) if (moved.has(window)) notifyTopLevel(window, "zorder");
        for (const [index, window] of list.entries()) {
            if (!moved.has(window) || !windows.has(window) || (inPositionChange && window === handle)) continue;
            const outer = windows.get(window).geometry?.outer ?? [0, 0, 0, 0];
            write([window, insertAfter[index], outer[0], outer[1], outer[2] - outer[0], outer[3] - outer[1],
                window === handle ? activatedPositionFlags : activatedPositionFlags | noActivateFlag]);
            send(window, windowPosChangedMessage, 0, frame);
        }
    }

    function raise(handle, inPositionChange = false) {
        // A module without linear memory cannot dereference lParam, so the host's own page keeps
        // the sequence complete for it (resource-host.mjs lends memory 0 whenever there is one).
        if (!(memory instanceof WebAssembly.Memory)) memory = new WebAssembly.Memory({ initial: 0 });
        const frame = frames[frameDepth] ??= memory.grow(1) * 65536;
        frameDepth++;
        try {
            const write = values => {
                const view = new DataView(memory.buffer);
                values.forEach((value, index) => view.setInt32(frame + 4 * index, value, true));
            };
            if (ownershipRoot(handle) !== handle || ownedBy(handle).length !== 0)
                return raiseGroup(handle, inPositionChange, frame, write);
            const request = [handle, 0, 0, 0, 0, 0, activationPositionFlags];
            write(request);
            send(handle, windowPosChangingMessage, 0, frame);
            const view = new DataView(memory.buffer);
            if (request.some((value, index) => view.getInt32(frame + 4 * index, true) !== value))
                throw Error("StandardWasm: WM_WINDOWPOSCHANGING that changes an activation's z-order move is not implemented by this host");
            // The oracle: a window already on top gets WM_WINDOWPOSCHANGING only.
            if (zOrder[0] === handle || !windows.has(handle)) return;
            zOrder.splice(zOrder.indexOf(handle), 1);
            zOrder.unshift(handle);
            keepBands();
            reorderedWindows = true;
            notifyTopLevel(handle, "zorder");
            if (inPositionChange) return;
            // A window registered without geometry has the empty rectangle CreateWindowExW starts with.
            const outer = windows.get(handle).geometry?.outer ?? [0, 0, 0, 0];
            write([handle, 0, outer[0], outer[1], outer[2] - outer[0], outer[3] - outer[1], activatedPositionFlags]);
            send(handle, windowPosChangedMessage, 0, frame);
        } finally {
            frameDepth--;
        }
    }

    // SetActiveWindow's sequence, from the Stage 441 Windows x86 oracle:
    //   old: WM_NCACTIVATE(FALSE), WM_ACTIVATE(WA_INACTIVE, new)
    //   new: WM_WINDOWPOSCHANGING (+ WM_WINDOWPOSCHANGED when it rises in the z-order)
    //        WM_ACTIVATEAPP(TRUE) to every top-level window in z-order, when nothing was active
    //        WM_GETICON x3 on the first activation of a captioned window with a system menu
    //        WM_NCACTIVATE(TRUE), WM_ACTIVATE(how, old)
    //   focus: DefWindowProc(WM_ACTIVATE) focuses the window; if the procedure handled
    //          WM_ACTIVATE itself and focus is still outside the window, Windows focuses it anyway.
    function activate(handle, how = 1, { positionChanged = false } = {}) {
        if (activeWindow === handle) return false;
        const previous = activeWindow;
        activeWindow = handle;
        reorderedWindows = reorderedWindows || windows.size > 1;
        if (previous !== 0 && windows.has(previous)) {
            send(previous, ncActivateMessage, 0, ncActivateToken);
            send(previous, activateMessage, 0, handle);
        }
        if (activeWindow !== handle || !windows.has(handle)) return true;
        raise(handle, positionChanged);
        if (previous === 0)
            for (const window of zOrder.slice()) if (windows.has(window)) send(window, activateAppMessage, 1, foreignThreadId());
        const window = windows.get(handle);
        if (window && (window.style & captionStyle) === captionStyle && (window.style & systemMenuStyle) !== 0 &&
            !window.attributes.iconsQueried) {
            window.attributes.iconsQueried = true;
            for (const kind of [2, 0, 1]) send(handle, getIconMessage, kind, 0);
        }
        send(handle, ncActivateMessage, 1, previous !== 0 ? ncActivateToken : 0);
        send(handle, activateMessage, how, previous);
        if (activeWindow === handle && windows.has(handle) && !within(focusedWindow, handle)) changeFocus(handle);
        // Win32Web: listeners (WH_SHELL hooks, window-hooks.mjs) learn of the activation once it is done.
        if (activeWindow === handle && windows.has(handle)) notifyTopLevel(handle, "activate");
        return true;
    }

    // Win32Web (documented, TO RECORD): the window that takes activation when the active window's tree
    // (handle) goes away: its owner when that is visible and enabled, else the topmost other visible,
    // enabled top-level window; 0 when there is none.
    function successor(handle) {
        const eligible = window => window && windows.has(window) && !within(window, handle) && !windows.get(window).attributes.messageOnly &&
            (windows.get(window).style & visibleStyle) !== 0 && (windows.get(window).style & disabledStyle) === 0;
        const owner = ownerOf(activeWindow);
        if (eligible(owner)) return owner;
        return zOrder.find(window => window !== activeWindow && eligible(window)) ?? 0;
    }

    function releaseActivation(handle) {
        if (activeWindow === 0 || !within(activeWindow, handle)) return;
        const next = successor(handle);
        if (next) { activate(next, 1); return; }
        deactivateThread();
    }

    // Stage 633: destroying the active window while it is shown. Windows hides it first (window-geometry.mjs),
    // then, with nothing else to activate, clears the activation and the focus without WM_NCACTIVATE,
    // WM_ACTIVATE, WM_ACTIVATEAPP or WM_KILLFOCUS: the focus window only gets WM_IME_SETCONTEXT(FALSE), whose
    // DefWindowProc closes the IME status window (WM_IME_NOTIFY). Recorded with ReferenceForm on a private desktop.
    function releaseShownActivation(handle) {
        if (activeWindow === 0 || !within(activeWindow, handle)) return;
        const next = successor(handle);
        if (next) { activate(next, 1); return; }
        activeWindow = 0;
        const previous = focusedWindow;
        focusChange++;
        focusedWindow = 0;
        if (windows.has(previous)) send(previous, imeSetContextMessage, 0, imeShowAll);
    }

    // The active window is going away and nothing else can be activated: the thread deactivates
    // (the Stage 441 oracle's DestroyWindow of the active window).
    function deactivateThread() {
        const handle = activeWindow;
        send(handle, ncActivateMessage, 0, 0);
        send(handle, activateMessage, 0, 0);
        for (const window of zOrder.slice()) if (windows.has(window)) send(window, activateAppMessage, 0, foreignThreadId());
        if (activeWindow === handle) activeWindow = 0;
        changeFocus(0);
    }

    function topLevel(handle) {
        // Valid HWNDs form an ancestor chain ending at a non-child window.
        let enabled = true, visible = true;
        for (let remaining = windows.size; remaining > 0; remaining--) {
            const window = windows.get(handle);
            if (!window) return null;
            enabled = enabled && (window.style & disabledStyle) === 0;
            visible = visible && (window.style & visibleStyle) !== 0;
            if ((window.style & childStyle) === 0) return { handle, enabled, visible };
            handle = window.attributes.parent >>> 0;
        }
        return null;
    }

    let nextOrder = 0;
    function register(style, dispatch, attributes = {}) {
        if (nextHandle > 0xffffffff) throw new Error("Win32 window handle space is exhausted.");
        const handle = nextHandle++;
        // order: the window's place among its siblings (Stage 494). A new child goes below the
        // children its parent already has, as the oracle records.
        const window = { style: style | 0, dispatch, title: "", attributes: { ...attributes },
            extra: new DataView(new ArrayBuffer(attributes.extraBytes ?? 0)), order: nextOrder++ };
        windows.set(handle, window);
        // Win32Web: the desktop and message-only roots are not top-level windows: they stay out of the z-order and
        // send no top-level notifications (shell hooks, the taskbar).
        if (!attributes.desktop && !attributes.messageRoot && isTopLevel(handle, window)) {
            zOrder.unshift(handle);
            keepBands();
            notifyTopLevel(handle, "create");
        }
        return handle;
    }

    return {
        register,
        // Stage 441: guest memory 0, where activation writes its WINDOWPOS.
        useMemory(guestMemory) {
            memory = guestMemory;
        },
        // Stage 445: the move/size loop writes its RECT and MINMAXINFO there too.
        guestMemory() {
            return memory;
        },
        // The launch stops being the foreground application (window-activation.mjs).
        deactivateThread() {
            if (activeWindow !== 0) deactivateThread();
        },
        // Activates hwnd's top-level window; how is WA_ACTIVE (1) or WA_CLICKACTIVE (2).
        activateTopLevel(handle, how = 1, options) {
            const top = topLevel(handle >>> 0);
            return top ? activate(top.handle, how, options) : false;
        },
        // Stage 443: lane D's GDI host, which draws the browser frame (resource-host.mjs lends it).
        useGdi(gdiHost) {
            gdi = gdiHost;
        },
        // Lane D2, decision 0170: the launch's window-class state (win32-host's), for the class
        // queries (GetClassNameW, GetClassLongW).
        useClassState(state) {
            classState = state;
        },
        classState() {
            return classState;
        },
        // Win32Web: the launch's window paint host (window-paint.mjs imports), for DefWindowProc's WM_PAINT.
        usePaint(imports) {
            paintImports = imports;
        },
        paint() {
            return paintImports;
        },
        gdi() {
            return gdi;
        },
        // Stage 448: the display capabilities the launch's GDI host reports (LOGPIXELSX and so on),
        // or undefined when the page supplied none.
        useDisplayCapabilities(capabilities) {
            displayCapabilities = capabilities;
        },
        displayCapabilities() {
            return displayCapabilities;
        },
        // Stage 442: ShowWindow flips WS_VISIBLE through this.
        setWindowStyle(handle, style) {
            const window = windows.get(handle >>> 0);
            if (window) window.style = style | 0;
        },
        // Stage 442: window-paint.mjs invalidates a window that becomes visible on the screen.
        setShownWindowInvalidator(invalidate) {
            shownWindowInvalidator = invalidate;
        },
        invalidateShownWindow(handle) {
            shownWindowInvalidator?.(handle >>> 0);
        },
        // Stage 520: window-paint.mjs repaints what a window that appears or disappears changes
        // ({ shown(hwnd), hiding(hwnd) -> covered, hidden(hwnd, covered) }); window-show.mjs calls it.
        setVisibilityPainter(painter) {
            visibilityPainter = painter;
        },
        visibilityPainter() {
            return visibilityPainter;
        },
        // Stage 522: window-paint.mjs's UpdateWindow.
        // ScrollWindowEx's SW_SCROLLCHILDREN (window-paint.mjs) moves a child by (dx, dy) through the launch's SetWindowPos
        // (user32-host.mjs).
        setChildMover(move) {
            childMover = move;
        },
        moveChildBy(child, dx, dy) {
            if (!childMover) throw Error("StandardWasm: ScrollWindowEx(SW_SCROLLCHILDREN) needs the launch's SetWindowPos");
            childMover(child >>> 0, dx | 0, dy | 0);
        },
        setWindowUpdater(update) {
            windowUpdater = update;
        },
        updateWindow(handle) {
            if (!windowUpdater) throw Error("StandardWasm: user32!UpdateWindow needs the launch's window paint host");
            windowUpdater(handle >>> 0);
        },
        // Stage 520: CreateWindowExW shows a WS_VISIBLE child of a shown window as ShowWindow does
        // (window-show.mjs registers it).
        setCreatedChildShower(show) {
            createdChildShower = show;
        },
        showCreatedChild(handle, memory) {
            if (!createdChildShower) throw Error("StandardWasm: showing a WS_VISIBLE child inside a shown window needs the user32 show host");
            createdChildShower(handle >>> 0, memory);
        },
        // DestroyWindow calls this after WM_UAHDESTROYWINDOW, before WM_DESTROY. When the active
        // window is in the destroyed tree, the thread deactivates. Activating another window
        // would need Windows' choice of the next window, which only matters for a visible one.
        releaseShownActivation(handle) {
            releaseShownActivation(handle >>> 0);
        },
        releaseActivation(handle) {
            releaseActivation(handle >>> 0);
        },
        unregister(handle) {
            handle >>>= 0;
            if (handle === messageRoot) return false;
            const window = windows.get(handle);
            if (!window) return false;
            // Win32Web: listeners learn of a top-level window's destruction while it still exists ("destroying"),
            // as WH_SHELL's HSHELL_WINDOWDESTROYED is called, and again once it is gone ("destroy").
            if (isTopLevel(handle, window)) notifyTopLevel(handle, "destroying");
            // A window removed without DestroyWindow (host tests) still deactivates the thread first.
            releaseActivation(handle);
            if (!windows.has(handle)) return true;
            if (activeWindow === handle) {
                activeWindow = 0;
                focusedWindow = 0;
                focusChange++;
            } else if (focusedWindow === handle) {
                // Win32Web (documented behaviour, TO RECORD): the focus of a destroyed window becomes NULL without
                // messages; the window already had WM_NCDESTROY, and its parent is not given the focus (the
                // well-known lost keyboard focus after destroying the focused control).
                focusedWindow = 0;
                focusChange++;
            }
            const topLevel = isTopLevel(handle, window);
            // DestroyWindow destroys owned windows first; a window removed directly leaves them unowned.
            for (const other of windows.values()) if ((other.attributes.owner >>> 0) === handle) other.attributes.owner = 0;
            if (zOrder.includes(handle)) zOrder.splice(zOrder.indexOf(handle), 1);
            if (windows.delete(handle)) destroyedWindows++;
            if (topLevel) notifyTopLevel(handle, "destroy");
            return true;
        },
        // Top-level windows, top of the z-order first.
        zOrder() {
            return zOrder.filter(handle => windows.has(handle));
        },
        // listener(hwnd, kind) after a top-level window's create, destroy, move, size, show, hide
        // or zorder change. Returns the unsubscribe function.
        onTopLevelChange(listener) {
            if (typeof listener !== "function") throw TypeError("onTopLevelChange needs a function");
            topLevelListeners.add(listener);
            return () => topLevelListeners.delete(listener);
        },
        // For the modules that change visibility or order (ShowWindow, activation).
        notifyTopLevelChange(handle, kind) {
            const window = windows.get(handle >>> 0);
            if (window && isTopLevel(handle >>> 0, window)) notifyTopLevel(handle >>> 0, kind);
        },
        getActiveWindow() {
            return activeWindow;
        },
        setActiveWindow(handle, setError) {
            handle >>>= 0;
            if (handle === 0) return 0;
            const window = windows.get(handle);
            if (!window) { setError(invalidWindow); return 0; }
            const previous = activeWindow;
            // The launch models one guest input queue. Only a top-level HWND
            // becomes active, independently of the browser's DOM focus.
            if ((window.style & childStyle) === 0) activate(handle);
            return previous;
        },
        getFocus() {
            return focusedWindow;
        },
        setFocus(handle, setError) {
            handle >>>= 0;
            if (handle === 0) return changeFocus(0);
            const top = topLevel(handle);
            if (!top) { setError(invalidWindow); return 0; }
            if (!top.enabled) { setError(invalidParameter); return 0; }
            const activated = activate(top.handle);
            if (!windows.has(handle) || activeWindow !== top.handle) return 0;
            // Windows establishes the new top-level focus during activation,
            // then sends the caller's explicit focus change using that focus.
            return changeFocus(handle, activated && handle === top.handle);
        },
        hasWindow(handle) {
            return windows.has(handle >>> 0);
        },
        // Stage 440: top-level windows in creation order, without message-only windows and the
        // HWND_MESSAGE root. They carry no z-order; mouse hit testing diagnoses overlaps.
        topLevelWindows() {
            const handles = [];
            for (const [handle, window] of windows)
                if (handle !== messageRoot && handle !== desktopRoot && !window.attributes.messageOnly && (window.style & childStyle) === 0) handles.push(handle);
            return handles;
        },
        isWindowVisible(handle) {
            // The query follows WS_CHILD ancestry and reads only WS_VISIBLE.
            return topLevel(handle >>> 0)?.visible === true;
        },
        getDestroyedWindowCount() {
            return destroyedWindows;
        },
        isWindowChild(parent, handle) {
            for (let remaining = windows.size; remaining > 0; remaining--) {
                const child = windows.get(handle);
                if (!child || (child.style & childStyle) === 0) return false;
                handle = child.attributes.parent >>> 0;
                if (handle === parent) return true;
            }
            return false;
        },
        // WS_CHILD windows of parent, top of the sibling z-order first. That is creation order until
        // SetWindowPos restacks them (Stage 494); DestroyWindow visits siblings in it (Stage 371).
        childWindows(parent) {
            parent >>>= 0;
            const children = [];
            for (const [handle, window] of windows)
                if ((window.style & childStyle) !== 0 && (window.attributes.parent >>> 0) === parent) children.push(handle);
            return children.sort((a, b) => windows.get(a).order - windows.get(b).order);
        },
        // Stage 494: SetWindowPos z-order for a child among its siblings. insertAfter is HWND_TOP (0),
        // HWND_BOTTOM (1) or a sibling. Returns false when the window is already there.
        restackChild(handle, insertAfter) {
            const window = windows.get(handle >>> 0);
            const siblings = this.childWindows(window.attributes.parent);
            const rest = siblings.filter(sibling => sibling !== (handle >>> 0));
            const at = insertAfter === 0 ? 0 : insertAfter === 1 ? rest.length : rest.indexOf(insertAfter >>> 0) + 1;
            rest.splice(at, 0, handle >>> 0);
            if (rest.every((sibling, index) => sibling === siblings[index])) return false;
            rest.forEach((sibling, index) => { windows.get(sibling).order = index; });
            return true;
        },
        // Win32Web: SetWindowPos z-order for a top-level window: HWND_TOP (0), HWND_BOTTOM (1) or after another
        // top-level window, in the tracked z-order (topmost first). True when the order changed.
        // insertAfter: HWND_TOP (0), HWND_BOTTOM (1), HWND_TOPMOST (-1: joins the topmost band, at its top),
        // HWND_NOTOPMOST (-2: leaves it, to the top of the others) or a top-level window. HWND_TOP and an insert-after
        // stay within the window's band; HWND_BOTTOM leaves the topmost band (documented).
        restackTopLevel(handle, insertAfter) {
            handle >>>= 0;
            const window = windows.get(handle);
            const target = insertAfter >>> 0;
            if (target === 0xffffffff) window.attributes.extendedStyle = (window.attributes.extendedStyle | 0x8) | 0;
            else if (target === 0xfffffffe || target === 1) window.attributes.extendedStyle = (window.attributes.extendedStyle & ~0x8) | 0;
            const rest = zOrder.filter(other => other !== handle);
            const bandStart = topmost(handle) ? 0 : rest.filter(topmost).length;
            let at = target === 0 || target === 0xffffffff || target === 0xfffffffe ? bandStart : target === 1 ? rest.length : rest.indexOf(target) + 1;
            // Win32Web: an owned window that is not layered stays above its owner. Measured against native DevExpress (its
            // drop-down, placed with hWndInsertAfter = its form, shows above the form, while its layered shadow windows,
            // placed the same way, stay below the form). TO RECORD on an interactive desktop: a probe of plain owned
            // windows on a private desktop kept them where SetWindowPos put them.
            const owner = ownerOf(handle);
            const ownerAt = owner && (window.attributes.extendedStyle & 0x80000) === 0 ? rest.indexOf(owner) : -1;
            if (ownerAt >= 0 && at > ownerAt) at = ownerAt;
            rest.splice(at, 0, handle);
            const before = zOrder.slice();
            zOrder.splice(0, zOrder.length, ...rest);
            keepBands();
            if (zOrder.every((other, index) => other === before[index])) return false;
            reorderedWindows = true;
            notifyTopLevel(handle, "zorder");
            return true;
        },
        getWindowAttributes(handle) {
            return windows.get(handle >>> 0)?.attributes;
        },
        hasChildWindows(parent) {
            parent >>>= 0;
            for (const window of windows.values())
                if ((window.style & childStyle) !== 0 && (window.attributes.parent >>> 0) === parent) return true;
            return false;
        },
        // Win32Web: the desktop window (documented: WS_POPUP | WS_VISIBLE | WS_CLIPSIBLINGS | WS_CLIPCHILDREN over the
        // screen), the parent GetAncestor(GA_PARENT) reports for a top-level window. It is not among the top-level
        // windows, takes no input and paints nothing; messages to it go nowhere (TO RECORD: what Windows' desktop
        // window procedure answers).
        getDesktopWindow() {
            if (desktopRoot === 0) {
                // Not a top-level window (register): GetTopWindow(NULL) once returned it, and an app walking the
                // z-order from there (DevExpress's drop-downs) never ended.
                desktopRoot = register(0x96000000 | 0, () => 0, { desktop: true });
                const size = [displayCapabilities?.[8] ?? 0, displayCapabilities?.[10] ?? 0];
                const rect = [0, 0, ...size];
                windows.get(desktopRoot).geometry = { outer: rect, client: [...rect] };
            }
            return desktopRoot;
        },
        getMessageRoot() {
            // Windows resolves HWND_MESSAGE to a real hidden parent before
            // dispatching CREATESTRUCT. Give each launch its own parent.
            if (messageRoot === 0) messageRoot = register(0, undefined, { messageRoot: true });
            return messageRoot;
        },
        // Win32Web: the message-only windows (children of HWND_MESSAGE's root), without creating the root.
        messageOnlyWindows() {
            return messageRoot === 0 ? [] : this.childWindows(messageRoot);
        },
        isMessageOnlyWindow(handle) {
            return windows.get(handle >>> 0)?.attributes.messageOnly === true;
        },
        // A window that loses its frame also loses WS_EX_WINDOWEDGE, which Windows keeps only with WS_DLGFRAME or
        // WS_THICKFRAME (documented; Wine's fix_exstyle).
        setFramedWindow(handle, framed) {
            const window = windows.get(handle >>> 0);
            if (!window) return;
            window.attributes.framed = framed;
            if (!framed && (window.style & 0x00440000) === 0) window.attributes.extendedStyle = (window.attributes.extendedStyle & ~0x100) | 0;
        },
        hasFramedWindow(handle) {
            return windows.get(handle >>> 0)?.attributes.framed === true;
        },
        // Win32Web: SetParent's re-link of a child (window-geometry.mjs moves it and restacks it).
        setWindowParent(handle, parent) {
            const window = windows.get(handle >>> 0);
            if (window) window.attributes.parent = parent >>> 0;
        },
        setWindowGeometry(handle, outer, client) {
            const window = windows.get(handle >>> 0);
            if (!window) return;
            const previous = window.geometry?.outer, previousClient = window.geometry?.client;
            window.geometry = { outer, client };
            if (!isTopLevel(handle >>> 0, window) || !previous) return;
            const moved = outer[0] !== previous[0] || outer[1] !== previous[1];
            const sized = outer[2] - outer[0] !== previous[2] - previous[0] || outer[3] - outer[1] !== previous[3] - previous[1];
            if (moved) notifyTopLevel(handle >>> 0, "move");
            if (sized) notifyTopLevel(handle >>> 0, "size");
            // A client-only change (CreateWindowExW's rectangle after WM_NCCALCSIZE, a frame change)
            // is reported as "size": the presenter re-reads windowInfo either way.
            if (!moved && !sized && previousClient && client.some((value, index) => value !== previousClient[index]))
                notifyTopLevel(handle >>> 0, "size");
        },
        getWindowGeometry(handle) {
            const geometry = windows.get(handle >>> 0)?.geometry;
            return geometry && { outer: geometry.outer.slice(), client: geometry.client.slice() };
        },
        openThreadWindows(thread) {
            // The thread's top-level windows top to bottom, as Windows enumerates them: the tracked
            // z-order (creation puts a window on top, activation reorders), hidden windows included.
            // Popped from the end, so the list is kept bottom first.
            const candidates = [];
            if ((thread >>> 0) === owner.threadId) {
                for (const handle of zOrder) {
                    const window = windows.get(handle);
                    if (!window || handle === messageRoot || window.attributes.messageOnly || (window.style & childStyle) !== 0) continue;
                    candidates.unshift(handle);
                }
            }
            return () => {
                while (candidates.length !== 0) {
                    const handle = candidates.pop();
                    if (windows.has(handle)) return handle | 0;
                }
                return 0;
            };
        },
        getCurrentThreadId() {
            return owner.threadId;
        },
        getCurrentProcessId() {
            return owner.processId;
        },
        getWindowOwner(handle) {
            return windows.has(handle >>> 0) ? owner : undefined;
        },
        getWindowClass(handle) {
            return windows.get(handle >>> 0)?.attributes.classRecord;
        },
        getWindowTitle(handle) {
            return windows.get(handle >>> 0)?.title;
        },
        setWindowTitle(handle, title) {
            const window = windows.get(handle >>> 0);
            if (window) window.title = title;
        },
        dispatchWindowMessage(handle, message, wparam, lparam, posted = false) {
            if (!posted) for (const listener of [...sentListeners]) listener(handle >>> 0, message >>> 0, wparam, lparam);
            // Win32Web: observers see a window's messages before its procedure, as a comctl32 window subclass
            // (SetWindowSubclass) does, without replacing the procedure the application sees (a tooltip's
            // TTF_SUBCLASS tools; tooltip-class.mjs).
            notifyObservers(handle, message, wparam, lparam);
            return windows.get(handle >>> 0)?.dispatch?.(message, wparam, lparam);
        },
        // Win32Web: a message about to be sent to hwnd's procedure by a direct call (the probe's SendMessageW into the
        // app's own procedures), for the sent-message listeners; returns the function that removes a listener.
        notifySentMessage(handle, message, wparam, lparam) {
            for (const listener of [...sentListeners]) listener(handle >>> 0, message >>> 0, wparam, lparam);
        },
        onSentMessage(listener) { sentListeners.add(listener); return () => sentListeners.delete(listener); },
        // Win32Web: listeners for a mouse message GetMessage or PeekMessage is about to return (WH_MOUSE); a listener
        // returning true discards it. retrieveMouseMessage(entry, removing) asks them.
        onRetrieveMouseMessage(listener) { retrieveListeners.add(listener); return () => retrieveListeners.delete(listener); },
        retrieveMouseMessage(entry, removing) {
            let discard = false;
            for (const listener of [...retrieveListeners]) discard = listener(entry, removing) || discard;
            return discard;
        },
        // Runs hwnd's observers for a message; a host that calls a window procedure without
        // dispatchWindowMessage (the probe's direct calls into the app's own procedures) calls this first.
        notifyMessageObservers(handle, message, wparam, lparam) {
            notifyObservers(handle, message, wparam, lparam);
        },
        // Win32Web: while a host menu is open (menu-host.mjs) the keyboard goes to its window, as Windows' menu
        // loop takes every key without moving the focus. 0 when no menu holds the keyboard.
        setKeyboardCapture(handle) { keyboardCapture = handle >>> 0; },
        // Win32Web: opens a window's system menu at a screen point (system-classes.mjs supplies it; menu-host.mjs).
        setSystemMenuOpener(open) { systemMenuOpener = open; },
        openSystemMenu(handle, x, y, keyboard) {
            if (!systemMenuOpener) throw new Error("StandardWasm: the system menu needs the launch's system classes");
            systemMenuOpener(handle >>> 0, x, y, keyboard);
        },
        keyboardCapture() { return keyboardCapture && windows.has(keyboardCapture) ? keyboardCapture : 0; },
        // Adds an observer of hwnd's messages; returns the function that removes it.
        observeWindowMessages(handle, observer) {
            const key = handle >>> 0;
            let observers = messageObservers.get(key);
            if (!observers) messageObservers.set(key, observers = new Set());
            observers.add(observer);
            return () => { observers.delete(observer); if (observers.size === 0) messageObservers.delete(key); };
        },
        isWindowEnabled(handle) {
            const window = windows.get(handle >>> 0);
            return window && (window.style & disabledStyle) === 0 ? 1 : 0;
        },
        // Stage 449: the owner of a top-level window (0 for a child or an unowned window), and the
        // windows a window owns, top of the z-order first.
        getOwner(handle) {
            return ownerOf(handle >>> 0);
        },
        ownedWindows(handle) {
            return ownedBy(handle >>> 0);
        },
        // SetWindowLongPtrW(GWLP_HWNDPARENT) on a top-level window, as recorded: any live window
        // other than itself becomes the owner as given (a child is not resolved to its top-level
        // window) and the previous owner is returned; an invalid HWND or the window itself fails
        // with ERROR_INVALID_PARAMETER and changes nothing; NULL clears the owner but reports
        // ERROR_INVALID_WINDOW_HANDLE. Re-parenting a child this way is a host diagnostic.
        setOwner(handle, owner, setError) {
            const window = windows.get(handle >>> 0);
            if (!window) { setError(invalidWindow); return 0; }
            if ((window.style & childStyle) !== 0)
                throw Error("StandardWasm: SetWindowLongW(GWLP_HWNDPARENT) on a child window (re-parenting) is not implemented by this host");
            owner >>>= 0;
            const previous = ownerOf(handle >>> 0);
            if (owner !== 0 && (owner === (handle >>> 0) || !windows.has(owner))) { setError(invalidParameter); return 0; }
            window.attributes.owner = owner;
            if (owner === 0) setError(invalidWindow);
            return previous;
        },
        getWindowLong(handle, index, setError) {
            const window = windows.get(handle >>> 0);
            if (!window) { setError(invalidWindow); return 0; }
            index |= 0;
            switch (index) {
                case procedureIndex: return window.attributes.procedure | 0;
                case -6: return window.attributes.instance | 0;
                case -8:
                    // GWLP_HWNDPARENT: a child's parent, else the owner (0 for an unowned window, with
                    // no error, as the Stage 449 oracle records).
                    if (window.attributes.parent) return window.attributes.parent | 0;
                    return ownerOf(handle >>> 0) | 0;
                case -12: return window.attributes.id | 0;
                case -16: return window.style;
                case -20: return window.attributes.extendedStyle | 0;
                case -21: return window.attributes.userData | 0;
                default:
                    if (index >= 0 && index <= window.extra.byteLength - 4) return window.extra.getInt32(index, true);
            }
            setError(invalidIndex);
            return 0;
        },
        // Win32Web: SetWindowLong(Ptr)W for the plain fields: GWL_ID (-12), GWLP_USERDATA (-21), the window's
        // extra bytes (0 and up), GWL_STYLE (-16) and GWL_EXSTYLE (-20). Each returns the previous value
        // (0 with ERROR_INVALID_INDEX for any other index or extra bytes out of range). A style change
        // sends WM_STYLECHANGING then WM_STYLECHANGED (wParam the index, lParam a STYLESTRUCT { old, new }),
        // as Windows documents; the frame is not recalculated until SetWindowPos(SWP_FRAMECHANGED), as on
        // Windows. Changing WS_CHILD (re-parenting through the style) is not implemented.
        setWindowLongValue(handle, index, value, setError) {
            const window = windows.get(handle >>> 0);
            if (!window) { setError(invalidWindow); return 0; }
            index |= 0; value |= 0;
            switch (index) {
                case -12: { const previous = window.attributes.id | 0; window.attributes.id = value; return previous; }
                case -21: { const previous = window.attributes.userData | 0; window.attributes.userData = value; return previous; }
                case -16: case -20: {
                    const isStyle = index === -16;
                    const previous = isStyle ? window.style | 0 : window.attributes.extendedStyle | 0;
                    // Win32Web: adding WS_CHILD to a hidden top-level window that SetParent gave a parent makes it
                    // that parent's child (window-geometry.mjs SetParent). Every other WS_CHILD change is not implemented.
                    const adopted = isStyle && (value & childStyle) !== 0 && (previous & childStyle) === 0 && (previous & 0x10000000) === 0 &&
                        windows.has(window.attributes.parent >>> 0) && (window.attributes.parent >>> 0) !== messageRoot;
                    if (isStyle && ((previous ^ value) & childStyle) !== 0 && !adopted)
                        throw new Error("StandardWasm: SetWindowLongW(GWL_STYLE) changing WS_CHILD is not implemented by this host");
                    if (!memory) throw new Error("StandardWasm: SetWindowLongW(GWL_STYLE) needs the guest memory");
                    // One scratch page for the STYLESTRUCT, kept; a nested style change inside the messages
                    // gets its own slot further into the page.
                    styleScratch ||= memory.grow(1) * pageBytes;
                    const at = styleScratch + 8 * (styleDepth++);
                    try {
                    const view = new DataView(memory.buffer);
                    view.setInt32(at, previous, true);
                    view.setInt32(at + 4, value, true);
                    window.dispatch?.(0x007c, index >>> 0, at); // WM_STYLECHANGING; the procedure may adjust styleNew
                    if (!windows.has(handle >>> 0)) return previous;
                    const final = new DataView(memory.buffer).getInt32(at + 4, true);
                    if (isStyle) window.style = final; else window.attributes.extendedStyle = final;
                    if (adopted && (final & childStyle) !== 0 && zOrder.includes(handle >>> 0)) {
                        // It leaves the top-level z-order and goes to the top of its parent's children.
                        zOrder.splice(zOrder.indexOf(handle >>> 0), 1);
                        window.attributes.owner = 0;
                        let top = 0;
                        for (const other of windows.values())
                            if (other !== window && (other.style & childStyle) !== 0 && other.attributes.parent === window.attributes.parent) top = Math.min(top, other.order);
                        window.order = top - 1;
                        notifyTopLevel(handle >>> 0, "destroy");
                    }
                    new DataView(memory.buffer).setInt32(at + 4, final, true);
                    window.dispatch?.(0x007d, index >>> 0, at); // WM_STYLECHANGED
                    return previous;
                    } finally { styleDepth--; }
                }
            }
            if (index >= 0 && index <= window.extra.byteLength - 4) {
                const previous = window.extra.getInt32(index, true);
                window.extra.setInt32(index, value, true);
                return previous;
            }
            setError(invalidIndex);
            return 0;
        },
        setWindowProcedure(handle, index, procedure, bind, setError) {
            const window = windows.get(handle >>> 0);
            if (!window) { setError(invalidWindow); return 0; }
            if ((index | 0) !== procedureIndex) { setError(invalidIndex); return 0; }
            const dispatch = bind(procedure);
            if (!dispatch) { setError(invalidParameter); return 0; }
            const previous = window.attributes.procedure | 0;
            window.attributes.procedure = procedure;
            window.dispatch = dispatch;
            return previous;
        },
        enableWindow(handle, enable) {
            const key = handle >>> 0;
            const window = windows.get(key);
            if (!window) return 0;
            const previouslyDisabled = (window.style & disabledStyle) !== 0 ? 1 : 0;
            const enabled = enable !== 0;
            // Windows cancels the current mode before every disable request.
            if (!enabled) window.dispatch?.(cancelModeMessage, 0, 0);
            if (windows.get(key) !== window) return previouslyDisabled;
            const style = enabled ? window.style & ~disabledStyle : window.style | disabledStyle;
            if (style !== window.style) {
                window.style = style;
                if (!enabled && focusedWindow === key) changeFocus(0);
                if (windows.get(key) === window && window.style === style)
                    window.dispatch?.(enableMessage, enabled ? 1 : 0, 0);
            }
            return previouslyDisabled;
        }
    };
}

const classBytes = 40; // WNDCLASSW, x86
const nameOffset = 36, menuOffset = 32, moduleOffset = 16, procedureOffset = 4;
const classProcedureIndex = -24; // GCL_WNDPROC
const classAlreadyExists = 1410, classNotFound = 1411, noAccess = 998;
const notSupported = 50, notEnoughMemory = 8, cannotFindWindowClass = 1407;
const globalClass = 0x4000; // CS_GLOBALCLASS
const atomLimit = 0xffff;
const maximumNameUnits = 256;

// The Win32 x86 oracle folds ASCII class names and preserves other UTF-16 code units.
const classKey = name => name.replace(/[A-Z]/g, letter => letter.toLowerCase());

function readClassName(view, address, fail) {
    if (address <= atomLimit) return fail(invalidParameter);
    let name = "";
    for (let count = 0; count <= maximumNameUnits; count++) {
        const at = address + 2 * count;
        if (at > view.byteLength - 2) return fail(noAccess);
        const unit = view.getUint16(at, true);
        if (unit === 0) return name || fail(invalidParameter);
        if (count < maximumNameUnits) name += String.fromCharCode(unit);
    }
    return fail(invalidParameter);
}

export function createWindowClassState(memory, isProcedure, setError) {
    const atomsByName = new Map();
    const atomsByValue = new Map();
    const classFields = new WeakMap();
    let nextAtom = 0xc000; // string atoms use the upper quarter of the 16-bit atom space
    const fail = error => { setError(error); return 0; };
    function findClass(view, instance, identifier, missingError) {
        let entry;
        let name;
        if (identifier <= atomLimit) {
            entry = atomsByValue.get(identifier);
        } else {
            name = readClassName(view, identifier, fail);
            if (!name) return null;
            entry = atomsByName.get(classKey(name));
        }
        // Windows' lookup order: the instance's own (application local) class, then an application
        // global class (CS_GLOBALCLASS, any hInstance), then a system class (decision 0170).
        const record = entry?.modules.get(instance >>> 0) ?? entry?.global ?? entry?.system;
        const fields = classFields.get(record);
        if (!fields) { fail(missingError); return null; }
        return { atom: entry.atom, name, fields, record };
    }

    const systemRecords = new WeakSet();
    const recordNames = new WeakMap();
    return {
        // A class record's name as registered, and one of its GetClassLongW fields: GCL_STYLE (-26),
        // GCL_WNDPROC (-24), GCL_CBCLSEXTRA (-20), GCL_CBWNDEXTRA (-18), GCL_HMODULE (-16), GCL_HICON
        // (-14), GCL_HCURSOR (-12), GCL_HBRBACKGROUND (-10), GCL_MENUNAME (-8); undefined otherwise.
        className: record => recordNames.get(record),
        classLong(record, index) {
            const fields = classFields.get(record);
            const slot = { [-26]: 0, [-24]: 1, [-20]: 2, [-18]: 3, [-16]: 4, [-14]: 5, [-12]: 6, [-10]: 7, [-8]: 8 }[index | 0];
            return fields && slot !== undefined ? fields[slot] : undefined;
        },
        style(record) {
            return classFields.get(record)?.[0] ?? 0;
        },
        // A system class (BUTTON, STATIC, ...; lane D2, decision 0170): a global class every
        // hInstance finds after its own classes, case-insensitively by name or by its atom. Its
        // procedure is a host WNDPROC token (dynamicLibraries), so CreateWindowExW, GetClassInfoW,
        // GetWindowLong(GWL_WNDPROC), subclassing and CallWindowProcW treat it like any other.
        registerSystemClass(name, { procedure, style = 0, extraBytes = 0, cursor = 0, background = 0 }) {
            if (!isProcedure(procedure)) throw TypeError("StandardWasm: a system class needs a registered window procedure");
            const key = classKey(name);
            let entry = atomsByName.get(key);
            if (entry?.system) throw TypeError("StandardWasm: system class " + name + " is already registered");
            if (!entry) {
                if (nextAtom > atomLimit) throw RangeError("StandardWasm: no class atom is left for system class " + name);
                entry = { atom: nextAtom++, modules: new Map() };
                atomsByName.set(key, entry);
                atomsByValue.set(entry.atom, entry);
            }
            // WNDCLASSW's fixed fields: style, lpfnWndProc, cbClsExtra, cbWndExtra, hInstance, hIcon,
            // hCursor, hbrBackground, lpszMenuName.
            const fields = Int32Array.of(style, procedure, 0, extraBytes, 0, 0, cursor, background, 0);
            const record = {};
            classFields.set(record, fields);
            recordNames.set(record, name);
            systemRecords.add(record);
            entry.system = record;
            return entry.atom;
        },
        findClass(instance, identifier) {
            const found = findClass(new DataView(memory.buffer), instance, identifier >>> 0, cannotFindWindowClass);
            if (!found) return null;
            // style and cursor (WNDCLASSW style and hCursor) feed Stage 440's double clicks and
            // WM_SETCURSOR. A window keeps the values its class had at creation; SetClassLong changes
            // the style (Stage 522) for later windows, and the cursor is not settable in this host.
            return { name: found.name, procedure: found.fields[procedureOffset / 4],
                extraBytes: found.fields[3], record: found.record, style: found.fields[0], cursor: found.fields[6] };
        },
        setClassProcedure(record, index, procedure) {
            const fields = classFields.get(record);
            if (!fields) return fail(invalidWindow);
            if (systemRecords.has(record))
                throw Error("StandardWasm user32!SetClassLongW: replacing a system class's window procedure (superclassing BUTTON, STATIC, ...) is not implemented");
            // Stage 522 (recorded): GCL_STYLE, GCL_CBWNDEXTRA and GCL_HBRBACKGROUND are stored as given and
            // answer the previous value; they apply to windows created afterwards. An unknown index fails
            // with ERROR_INVALID_INDEX. Other class fields are not recorded yet.
            const plainSlots = { [-26]: 0, [-18]: 3, [-10]: 7 };
            const plain = plainSlots[index | 0];
            if (plain !== undefined) {
                const previous = fields[plain];
                fields[plain] = procedure | 0;
                return previous;
            }
            if ((index | 0) === -20 || (index | 0) === -16 || (index | 0) === -14 || (index | 0) === -12 || (index | 0) === -8 || (index | 0) === -34)
                throw Error("StandardWasm user32!SetClassLongW: class index " + (index | 0) + " is not implemented by this host");
            if ((index | 0) !== classProcedureIndex) return fail(invalidIndex);
            if (!isProcedure(procedure)) return fail(invalidParameter);
            // Windows snapshots its starting WNDPROC at creation. Update the
            // class record for future HWNDs and GetClassInfo, leaving live
            // dispatch functions attached to their individual windows.
            const slot = procedureOffset / 4;
            const previous = fields[slot];
            fields[slot] = procedure;
            return previous;
        },
        registerClassW(pointer) {
            const view = new DataView(memory.buffer);
            const address = pointer >>> 0;
            if (address === 0 || address > view.byteLength - classBytes) return fail(noAccess);
            const name = readClassName(view, view.getUint32(address + nameOffset, true), fail);
            if (!name) return 0;
            const module = view.getUint32(address + moduleOffset, true);
            const key = classKey(name);
            let entry = atomsByName.get(key);
            const style = view.getUint32(address, true);
            const isGlobal = (style & globalClass) !== 0;
            // An application global class (CS_GLOBALCLASS) is one per process, whichever module
            // registers it; a local class is one per module. A local class may share a global class's
            // name (it is found first for its own module). WinForms registers its control classes
            // global: superclasses of BUTTON, STATIC... keep the system class's CS_GLOBALCLASS.
            if (isGlobal ? entry?.global : entry?.modules.has(module)) return fail(classAlreadyExists);
            const menu = view.getUint32(address + menuOffset, true);
            if (menu > atomLimit) return fail(notSupported);
            if (!isProcedure(view.getInt32(address + procedureOffset, true)) ||
                view.getInt32(address + 8, true) < 0 || view.getInt32(address + 12, true) < 0)
                return fail(invalidParameter);
            if (!entry) {
                if (nextAtom > atomLimit) return fail(notEnoughMemory);
                entry = { atom: nextAtom++, modules: new Map() };
                atomsByName.set(key, entry);
                atomsByValue.set(entry.atom, entry);
            }
            // Copy the fixed fields so no registration retains caller memory.
            const fields = new Int32Array(nameOffset / 4);
            for (let index = 0; index < fields.length; index++)
                fields[index] = view.getInt32(address + 4 * index, true);
            const record = {};
            classFields.set(record, fields);
            recordNames.set(record, name);
            if (isGlobal) entry.global = record;
            else entry.modules.set(module, record);
            return entry.atom;
        },
        getClassInfoW(instance, className, output) {
            const view = new DataView(memory.buffer);
            const address = output >>> 0;
            if (address === 0 || address > view.byteLength - classBytes) return fail(noAccess);
            const identifier = className >>> 0;
            const found = findClass(view, instance, identifier, classNotFound);
            if (!found) return 0;
            const { fields } = found;
            for (let index = 0; index < fields.length; index++)
                view.setInt32(address + 4 * index, fields[index], true);
            // Windows returns the caller's LPCTSTR, which may be an atom.
            view.setUint32(address + nameOffset, identifier, true);
            return found.atom;
        }
    };
}

const popupStyle = 0x80000000, clipSiblingsStyle = 0x04000000, captionStyle = 0x00c00000;
const clipStyles = clipSiblingsStyle | 0x02000000; // WS_CLIPSIBLINGS | WS_CLIPCHILDREN
const windowEdgeStyle = 0x00000100;
// Win32Web: also WS_VSCROLL / WS_HSCROLL (0x00300000; window-scrollbars.mjs gives any window its bars, an AutoScroll
// form's included).
const classStyleBits = 0xffff; // a window's low style word belongs to its class
const supportedFramedStyles = 0x00cf0000 | clipSiblingsStyle | 0x02000000 | disabledStyle | 0x00300000;
// Win32Web: also WS_EX_DLGMODALFRAME (1) and WS_EX_TOOLWINDOW (0x80), which window-frame.mjs's frames model
// (FormBorderStyle.FixedDialog and the tool-window styles); WS_EX_LAYERED (window-layered.mjs, Form.Opacity);
// WS_EX_TRANSPARENT (0x20: a layered window the mouse passes through) and WS_EX_NOACTIVATE (0x08000000: a click does
// not activate it), as drop-shadow windows use them. And WS_EX_CONTROLPARENT, WS_EX_APPWINDOW.
const supportedFramedExtendedStyles = windowEdgeStyle | 0x00010000 | 0x00040000 | 0x00000001 | 0x00000080 | 0x00080000 | 0x00000020 | 0x08000000;
// Win32Web: a top-level popup without a caption beyond a bare one (a borderless popup form, a shadow window): WS_POPUP,
// the clip styles, WS_DISABLED, the system menu, minimize, maximize and sizing styles, and WS_BORDER. (Windows gives an
// overlapped window WS_CAPTION at creation, recorded, so a captionless top-level window is a popup.) Its non-client area
// is what getNonClientInsets gives for those styles (none for a plain one); window-frame.mjs paints no caption for it
// and leaves hit testing to the client.
const supportedBorderlessStyles = (popupStyle | clipStyles | disabledStyle | 0x000f0000 | 0x00800000) >>> 0;
// The framed extended styles, and WS_EX_NOPARENTNOTIFY (4: there is no parent to notify).
const supportedBorderlessExtendedStyles = supportedFramedExtendedStyles | 0x00000004;
// Stage 494: what a child of a guest-registered class may carry. The low word is the class's own.
// Win32Web: WS_VSCROLL and WS_HSCROLL (0x00300000) are accepted at creation; a class that does not need its
// scroll bar clears the style in WM_NCCREATE (ListBox), and any child non-client calculation with one still
// set is diagnosed (window-geometry.mjs), since scroll bars are not implemented.
const supportedChildStyles = (childStyle | 0x10000000 | 0x08000000 | 0x04000000 | 0x02000000 | 0x00800000 | 0x00300000 | 0x00020000 | 0x00010000 | 0xffff) >>> 0;
// WS_EX_NOPARENTNOTIFY, WS_EX_CLIENTEDGE, WS_EX_STATICEDGE, WS_EX_CONTROLPARENT.
const supportedChildExtendedStyles = 0x4 | 0x200 | 0x20000 | 0x10000;
const noParentNotifyStyle = 0x4, topLevelWithChildStyle = 1406, parentNotifyMessage = 0x0210, showWindowMessage = 0x0018;
const useDefault = -0x80000000;
const messageParent = -3; // HWND_MESSAGE
const createMessage = 0x0001, destroyMessage = 0x0002, moveMessage = 0x0003, sizeMessage = 0x0005;
const getMinMaxInfoMessage = 0x0024, ncCreateMessage = 0x0081, ncDestroyMessage = 0x0082, ncCalcSizeMessage = 0x0083;
const uahDestroyMessage = 0x0090; // Observed in the Windows x86 themed-window abort path.
const pageBytes = 65536;
const createStructBytes = 48, minMaxInfoBytes = 40, rectBytes = 16;
const maximumCaptionUnits = 32767;
const emptyWindowEdges = Object.freeze([0, 0, 0, 0]);

const visibleOrChildStyle = 0x50000000; // WS_VISIBLE | WS_CHILD
const hiddenRedrawFlags = 0x0001 | 0x0004 | 0x0008 | 0x0080 | 0x0100 | 0x0200 | 0x0400;

export function createWindowRectQueries(memory, windows, setError) {
    function query(hwnd, pointer, client) {
        if (!windows.hasWindow(hwnd)) { setError(invalidWindow); return 0; }
        const geometry = windows.getWindowGeometry(hwnd);
        if (!geometry) { setError(notSupported); return 0; }
        const address = pointer >>> 0;
        if (address === 0 || address > memory.buffer.byteLength - rectBytes) { setError(noAccess); return 0; }
        if (client) {
            const [left, top, right, bottom] = geometry.client;
            writeInts(memory, address, [0, 0, Math.max(0, right - left), Math.max(0, bottom - top)]);
        } else writeInts(memory, address, geometry.outer);
        return 1;
    }

    return {
        getWindowRect: (hwnd, pointer) => query(hwnd, pointer, false),
        getClientRect: (hwnd, pointer) => query(hwnd, pointer, true)
    };
}

export function createRedrawWindow(memory, windows, setError) {
    return function redrawWindow(hwnd, rectangle, region, flags) {
        // A null HWND requests desktop-wide invalidation on Windows.
        let error;
        if (hwnd === 0) error = notSupported;
        else if (!windows.hasWindow(hwnd)) error = invalidWindow;
        else if (region !== 0 || (flags & ~hiddenRedrawFlags) !== 0 ||
            (windows.getWindowLong(hwnd, -16, setError) & visibleOrChildStyle) !== 0)
            error = notSupported;
        else if (rectangle !== 0 && (rectangle >>> 0) > memory.buffer.byteLength - rectBytes)
            error = noAccess;
        else
            // Windows leaves a hidden top-level window clean even for the
            // synchronous timing flags. A successful raw call preserves last error.
            return 1;
        setError(error);
        return 0;
    };
}

export function createDefaultWindowProcedure(memory, windows) {
    const paintFrames = [];
    let paintDepth = 0;
    // The thread's pending Alt and F10 taps (Wine's menu_sys_key and f10_key): set by the key's press, cleared by any
    // other key, character or mouse button, acted on by its release.
    const menuKeys = { alt: false, f10: false };
    const rootOf = hwnd => {
        let top = hwnd >>> 0;
        while (windows.getWindowLong(top, -16, () => {}) & childStyle) top = windows.getWindowAttributes(top).parent >>> 0;
        return top;
    };
    return function defWindowProcW(hwnd, message, wparam, lparam) {
        if (message === 0) return 0; // WM_NULL
        if (!windows.hasWindow(hwnd)) {
            if (message === sizeMessage || message === moveMessage) return 0;
            throw new Error("StandardWasm: default window procedure requires a live HWND.");
        }
        // WM_USER and above are class-private, WM_APP and registered-string messages. DefWindowProc
        // processes none of them and returns 0 for any window (Stage 421 oracle).
        if (message >= userMessage) return 0;
        // Stage 520: WM_DWMNCRENDERINGCHANGED, posted on a framed window's first show, is only a
        // notification; DefWindowProc answers 0.
        if (message === 0x031f) return 0;
        // Win32Web: WM_PAINT validates the update region as BeginPaint and EndPaint do (documented: DefWindowProc
        // validates it, sending WM_NCPAINT and WM_ERASEBKGND when the frame or background need it), with a scratch
        // PAINTSTRUCT; 0.
        if (message === 0x000f) {
            const paint = windows.paint?.();
            if (!paint) throw new Error("StandardWasm: DefWindowProc's WM_PAINT needs the launch's window paint host.");
            const frame = paintFrames[paintDepth] ??= memory.grow(1) * 65536;
            paintDepth++;
            try {
                paint.beginPaint(hwnd, frame);
                paint.endPaint(hwnd, frame);
            } finally { paintDepth--; }
            return 0;
        }
        // Stage 441: activation and focus defaults apply to every window.
        const activation = defaultActivationMessage(windows, hwnd, message, wparam, lparam);
        if (activation !== undefined) return activation;
        // Lane D2, decision 0170: the system classes' parent messages (control-colors.mjs) and UI state
        // (ui-state.mjs), after the activation defaults as in user32-host's DefWindowProcW.
        const color = defaultControlMessage(windows.gdi?.(), { memory, system: 0 }, message, wparam >>> 0, hwnd >>> 0,
            handle => windows.classState?.()?.classLong(windows.getWindowClass(handle), -10));
        if (color !== undefined) return color;
        const uiState = defaultUiStateMessage(windows, hwnd, message, wparam >>> 0, lparam | 0,
            (target, m, w, l) => windows.dispatchWindowMessage(target, m, w, l));
        if (uiState !== undefined) return uiState;
        // Win32Web: WM_KEYDOWN, WM_KEYUP and WM_CHAR do nothing by default (the EDIT recording answers WM_KEYUP 0),
        // except that releasing the Menu key (VK_APPS) asks for a context menu: WM_CONTEXTMENU(hwnd, -1) (documented;
        // Wine's DefWindowProc).
        if (message === 0x0101 && (wparam & 0xffff) === 0x5d) { windows.dispatchWindowMessage(hwnd, 0x007b, hwnd, -1); menuKeys.alt = menuKeys.f10 = false; return 0; }
        // Releasing Alt or F10 pressed on its own asks the top-level window for keyboard menu mode:
        // WM_SYSCOMMAND(SC_KEYMENU, 0) (documented; Wine's DefWindowProc keeps the same two flags). WinForms' MenuStrip
        // activates on it (ToolStripManager.ProcessMenuKey).
        if (message === 0x0101 || message === 0x0105) { // WM_KEYUP, WM_SYSKEYUP
            const key = wparam & 0xffff;
            const menuKey = ((key === 0x12 || key === 0xa4 || key === 0xa5) && menuKeys.alt) || (key === 0x79 && menuKeys.f10);
            menuKeys.alt = menuKeys.f10 = false;
            if (menuKey) windows.dispatchWindowMessage(rootOf(hwnd), 0x0112, 0xf100, 0);
            return 0;
        }
        if (message === 0x0100) { if ((wparam & 0xffff) === 0x79) menuKeys.f10 = true; return 0; } // WM_KEYDOWN
        if (message === 0x0102) return 0; // WM_CHAR
        // A mouse button cancels a pending Alt or F10 tap.
        if (message === 0x0201 || message === 0x0204 || message === 0x0207) menuKeys.alt = menuKeys.f10 = false;
        // Win32Web (documented; Wine's DefWindowProc, TO RECORD): the system keys. Alt+F4 sends the top-level window
        // WM_SYSCOMMAND(SC_CLOSE). Alt+Space (WM_SYSCHAR ' ') sends WM_SYSCOMMAND(SC_KEYMENU, ' '), which opens the
        // system menu. Releasing Alt or F10 alone, and Alt with another letter, would activate a menu bar's mnemonic
        // (SC_KEYMENU); the host's windows have no menu bar (SetMenu with a menu is a named error), so nothing happens.
        if (message === 0x0104) { // WM_SYSKEYDOWN
            const key = wparam & 0xffff;
            if (lparam & (1 << 29)) { // Alt is down: a first Alt press starts a tap, anything else ends it
                menuKeys.alt = (key === 0x12 || key === 0xa4 || key === 0xa5) && !menuKeys.alt;
                menuKeys.f10 = false;
            } else if (key === 0x79) menuKeys.f10 = true;
            // Shift+F10 asks for a context menu, Shift+Escape opens the system menu (documented; Wine's DefWindowProc).
            const shift = keyboardState(windows)[0x10] & 0x80;
            if ((wparam & 0xffff) === 0x79 && shift) { windows.dispatchWindowMessage(hwnd, 0x007b, hwnd, -1); return 0; }
            if ((wparam & 0xffff) === 0x73 && (lparam & (1 << 29))) {
                let top = hwnd >>> 0;
                while (windows.getWindowLong(top, -16, () => {}) & childStyle) top = windows.getWindowAttributes(top).parent >>> 0;
                windows.dispatchWindowMessage(top, 0x0112, 0xf060, 0);
            }
            return 0;
        }
        if (message === 0x0106) { // WM_SYSCHAR
            menuKeys.alt = false;
            if ((wparam & 0xffff) === 0x20) {
                let top = hwnd >>> 0;
                while (windows.getWindowLong(top, -16, () => {}) & childStyle) top = windows.getWindowAttributes(top).parent >>> 0;
                windows.dispatchWindowMessage(top, 0x0112, 0xf100, 0x20);
            }
            return 0;
        }
        // Win32Web: WM_HSCROLL and WM_VSCROLL are notifications to the window that owns the bar; DefWindowProc
        // does nothing with them and answers 0 (documented).
        if (message === 0x0114 || message === 0x0115) return 0;
        // WM_GETDLGCODE (no special keys wanted) and the owner-draw messages a parent did not handle (WM_DRAWITEM,
        // WM_MEASUREITEM, WM_DELETEITEM, WM_COMPAREITEM) answer 0 (documented).
        if (message === 0x0087 || message === 0x002b || message === 0x002c || message === 0x002d || message === 0x0039) return 0;
        // The clipboard's notifications to its owner and listeners: WM_RENDERFORMAT, WM_RENDERALLFORMATS,
        // WM_DESTROYCLIPBOARD and WM_CLIPBOARDUPDATE do nothing by default and answer 0 (documented).
        if (message === 0x0305 || message === 0x0306 || message === 0x0307 || message === 0x031d) return 0;
        // The menu loop's notifications (WM_INITMENU, WM_INITMENUPOPUP, WM_MENUSELECT, WM_MENUCHAR (MNC_IGNORE),
        // WM_ENTERIDLE, WM_UNINITMENUPOPUP, WM_ENTERMENULOOP, WM_EXITMENULOOP) answer 0 (documented).
        if (message === 0x0116 || message === 0x0117 || message === 0x011f || message === 0x0120 || message === 0x0121 ||
            message === 0x0125 || message === 0x0211 || message === 0x0212) return 0;
        // Win32Web: WM_SETREDRAW (documented; Wine's DefWindowProc): FALSE clears WS_VISIBLE without hiding
        // the window, so nothing repaints it, and TRUE sets it again without a repaint (the caller
        // invalidates). TO RECORD: Windows also validates the window and its children on FALSE.
        if (message === 0x000b) {
            const current = windows.getWindowLong(hwnd, -16, () => {});
            windows.setWindowStyle(hwnd, wparam ? current | 0x10000000 : current & ~0x10000000);
            return 0;
        }
        // The activation's z-order move: DefWindowProc(WM_WINDOWPOSCHANGED) sends WM_MOVE/WM_SIZE
        // only without SWP_NOCLIENTMOVE/SWP_NOCLIENTSIZE, which activation always sets.
        if (message === windowPosChangingMessage) return 0;
        if (message === windowPosChangedMessage) {
            const at = lparam >>> 0;
            if (at === 0 || at > memory.buffer.byteLength - 28)
                throw new Error("StandardWasm: invalid guest WINDOWPOS for the default window procedure.");
            if ((new DataView(memory.buffer).getUint32(at + 24, true) & 0x1800) === 0x1800) return 0;
            throw new Error("StandardWasm: DefWindowProcW(WM_WINDOWPOSCHANGED) with a client move or size is not implemented on this path.");
        }
        const style = windows.getWindowLong(hwnd, -16, () => {});
        const extendedStyle = windows.getWindowLong(hwnd, -20, () => {});
        const framed = windows.isMessageOnlyWindow(hwnd) || windows.hasFramedWindow(hwnd);
        // Stage 494: child windows. Their non-client area is WS_BORDER (1), WS_EX_CLIENTEDGE (2) and
        // WS_EX_STATICEDGE (1) on each side, as the oracle records.
        const childWindow = (style & childStyle) !== 0 && (style & ~supportedChildStyles) === 0 &&
            (extendedStyle & ~supportedChildExtendedStyles) === 0;
        if (childWindow) {
            if (message === ncCreateMessage || message === createMessage) {
                if (message === ncCreateMessage) windows.setWindowTitle(hwnd, creationTitle(memory, lparam));
                return message === ncCreateMessage ? 1 : 0;
            }
            if (message === ncCalcSizeMessage && wparam === 0) {
                const inset = ((style & 0x00800000) !== 0 ? 1 : 0) + ((extendedStyle & 0x200) !== 0 ? 2 : 0) +
                    ((extendedStyle & 0x20000) !== 0 ? 1 : 0);
                const address = lparam >>> 0;
                if (address === 0 || address > memory.buffer.byteLength - rectBytes)
                    throw new Error("StandardWasm: invalid guest RECT for the default window procedure.");
                const view = new DataView(memory.buffer);
                const [left, top, right, bottom] = [0, 4, 8, 12].map(offset => view.getInt32(address + offset, true));
                writeInts(memory, address, [left + inset, top + inset, Math.max(left + inset, right - inset), Math.max(top + inset, bottom - inset)]);
                return 0;
            }
            if (message === showWindowMessage) return 0;
        }
        // Win32Web (documented): messages DefWindowProc does nothing with and answers 0 for any window:
        // WM_FONTCHANGE (0x1D) and WM_TIMECHANGE (0x1E), which an app broadcasts after changing fonts or the time.
        if (message === 0x001d || message === 0x001e) return 0;
        // (WS_EX_CONTROLPARENT, which a popup may carry since window creation accepts it, changes no default.)
        // Win32Web: a popup may also have edges only (WS_BORDER, WS_EX_CLIENTEDGE, WS_EX_STATICEDGE; a classic tooltip),
        // with the child insets (Stage 494) for its client.
        if (!framed && !childWindow && (((style & ~clipStyles & ~classStyleBits & ~0x00800000) >>> 0) !== popupStyle ||
            (extendedStyle & ~(0x10080 | 0x8 | 0x200 | 0x20000)) !== 0))
            throw new Error("StandardWasm: default window procedure currently supports popups with at most a border, and child windows.");
        // WM_GETMINMAXINFO: DefWindowProc leaves the proposed MINMAXINFO as it is and answers 0 for any window (documented;
        // recorded for framed windows in Stage 445). A child gets it when SC_SIZE sizes the child itself.
        if (message === getMinMaxInfoMessage) return 0;
        if (childWindow) throw new Error("StandardWasm: unsupported default window message 0x" + message.toString(16) + " for a child window.");

        // The hidden-popup defaults leave their incoming structures unchanged.
        // WM_NCCREATE copies the text before the creation lease is released.
        if (message === sizeMessage || message === moveMessage) return 0;
        if (framed && (message === getMinMaxInfoMessage || message === destroyMessage || message === ncDestroyMessage ||
            message === setFocusMessage || message === killFocusMessage || message === enableMessage)) return 0;
        let size;
        if (message === ncCreateMessage || message === createMessage) size = createStructBytes;
        else if (message === ncCalcSizeMessage && wparam === 0) size = rectBytes;
        else throw new Error("StandardWasm: unsupported default window message 0x" + message.toString(16) + ".");
        const address = lparam >>> 0;
        if (address === 0 || address > memory.buffer.byteLength - size)
            throw new Error("StandardWasm: invalid guest buffer for the default window procedure.");
        const view = new DataView(memory.buffer);
        if (!framed && message === ncCalcSizeMessage) {
            const inset = ((style & 0x00800000) !== 0 ? 1 : 0) + ((extendedStyle & 0x200) !== 0 ? 2 : 0) + ((extendedStyle & 0x20000) !== 0 ? 1 : 0);
            if (inset) {
                const [left, top, right, bottom] = [0, 4, 8, 12].map(offset => view.getInt32(address + offset, true));
                writeInts(memory, address, [left + inset, top + inset, Math.max(left + inset, right - inset), Math.max(top + inset, bottom - inset)]);
            }
        }
        if (framed && message === ncCalcSizeMessage) {
            const { outer, top } = getNonClientInsets(style, extendedStyle, false, 96);
            const left = view.getInt32(address, true) + outer;
            const topEdge = view.getInt32(address + 4, true) + top;
            writeInts(memory, address, [left, topEdge, Math.max(left, view.getInt32(address + 8, true) - outer),
                Math.max(topEdge, view.getInt32(address + 12, true) - outer)]);
        }
        if (message !== ncCreateMessage) return 0;
        const caption = view.getUint32(address + 36, true);
        if (captionError(view, caption) !== 0)
            throw new Error("StandardWasm: invalid creation caption for the default window procedure.");
        let title = "";
        if (caption) {
            for (let offset = caption, unit; (unit = view.getUint16(offset, true)) !== 0; offset += 2)
                title += String.fromCharCode(unit);
        }
        windows.setWindowTitle(hwnd, title);
        return 1;
    };
}

// The window text a CREATESTRUCT names (lpszName at +36), or "" for none.
function creationTitle(memory, pointer) {
    const view = new DataView(memory.buffer);
    const caption = view.getUint32((pointer >>> 0) + 36, true);
    if (captionError(view, caption) !== 0)
        throw new Error("StandardWasm: invalid creation caption for the default window procedure.");
    let title = "";
    if (caption) for (let offset = caption, unit; (unit = view.getUint16(offset, true)) !== 0; offset += 2) title += String.fromCharCode(unit);
    return title;
}

function captionError(view, address) {
    if (address === 0) return 0;
    if (address <= atomLimit) return noAccess;
    for (let index = 0; index <= maximumCaptionUnits; index++) {
        const at = address + 2 * index;
        if (at > view.byteLength - 2) return noAccess;
        if (view.getUint16(at, true) === 0) return 0;
    }
    return invalidParameter;
}

function writeInts(memory, address, values) {
    const view = new DataView(memory.buffer);
    for (let index = 0; index < values.length; index++)
        view.setInt32(address + 4 * index, values[index], true);
}

const packPair = (low, high) => (low & 0xffff) | (high << 16);
const clampTrackSize = (requested, min, max) => Math.max(min, Math.min(requested, max));

function virtualWindowMetrics() {
    const width = Math.max(136, globalThis.screen?.availWidth || 1024);
    const height = Math.max(39, globalThis.screen?.availHeight || 768);
    const { outer, top } = getNonClientInsets(captionStyle, windowEdgeStyle, false, 96);
    return [0, 0, width + 2 * outer, height + outer + top, -outer, -outer,
        136, outer + top, width + 2 * outer, height + 2 * outer];
}

export function createWindowCreation(memory, windows, classes, bindProcedure, setError, minMaxInfo) {
    const trackDefaults = minMaxInfo === undefined ? null : Array.from(minMaxInfo);
    if (trackDefaults && (trackDefaults.length !== 10 || !trackDefaults.every(value => (value | 0) === value) ||
        trackDefaults[6] < 0 || trackDefaults[7] < 0 ||
        trackDefaults[6] > trackDefaults[8] || trackDefaults[7] > trackDefaults[9]))
        throw new TypeError("Invalid Win32 MINMAXINFO defaults.");

    // Each active creation owns a page, reused only after that call returns.
    // Appending pages keeps this native scratch disjoint from the guest allocator.
    const frames = [];
    let depth = 0;
    let nextCascadeOffset = 0;
    const fail = error => { setError(error); return 0; };

    function defaultWindowOffset(width, height, metrics) {
        // The host owns placement on its virtual display. Explicit positioning
        // and message-only windows do not advance the overlapped cascade.
        const step = Math.max(1, metrics[7] + metrics[4] + metrics[5]);
        const limit = Math.max(0, Math.min(metrics[8] - width, metrics[9] - height));
        if (nextCascadeOffset > limit) nextCascadeOffset = 0;
        const offset = nextCascadeOffset;
        nextCascadeOffset += step;
        return offset;
    }

    return function createWindowExW(exStyle, className, caption, style, x, y, width, height, parent, menu, instance, param) {
        const windowClass = classes.findClass(instance, className);
        if (!windowClass) return 0;
        const messageOnly = parent === messageParent;
        // Win32Web (documented; Wine's CreateWindowEx): an overlapped window, neither WS_CHILD nor WS_POPUP, is given
        // WS_CAPTION and WS_CLIPSIBLINGS, so it is framed (WinForms' hidden WS_EX_TOOLWINDOW owner of its drop-downs).
        // Launches with recorded style-0 track sizes keep the recorded path below.
        if (!messageOnly && (style & (childStyle | popupStyle)) === 0 && trackDefaults === null) style = (style | captionStyle | clipSiblingsStyle) | 0;
        // Stage 520: a borderless popup may clip its siblings and children (window-clipping.mjs).
        // Win32Web: the low word is the window class's own style bits (TTS_*, for example) on any window.
        // Win32Web: with at most WS_BORDER as its frame (edgeOnlyPopup), as the default procedure supports.
        let popup = ((style & ~clipStyles & ~classStyleBits & ~0x00800000) >>> 0) === popupStyle;
        // Stage 494: a WS_CHILD window needs a live parent: none fails with ERROR_TLW_WITH_WSCHILD,
        // an invalid one with ERROR_INVALID_WINDOW_HANDLE. Its hMenu is its control ID.
        const child = !messageOnly && (style & childStyle) !== 0;
        if (child && parent === 0) return fail(topLevelWithChildStyle);
        if (child && !windows.hasWindow(parent)) return fail(invalidWindow);
        // Stage 449: a non-child window created with a parent is owned. The owner is the parent's
        // top-level window (a child parent resolves to it), while CREATESTRUCT keeps the parent as
        // given. An invalid parent fails with ERROR_INVALID_WINDOW_HANDLE.
        const owned = parent !== 0 && !messageOnly && (style & childStyle) === 0;
        if (owned && !windows.hasWindow(parent)) return fail(invalidWindow);
        let owner = 0;
        if (owned) {
            owner = parent >>> 0;
            while ((windows.getWindowLong(owner, -16, () => {}) & childStyle) !== 0) owner = windows.getWindowAttributes(owner).parent >>> 0;
        }
        // Windows gives an overlapped top-level window (neither WS_POPUP nor WS_CHILD) WS_CAPTION and WS_CLIPSIBLINGS
        // at creation (recorded on Windows 11, style 0x02030000 included), so it is captioned whatever it asked for.
        // (A style-0 window keeps its own recorded path below.)
        const overlapped = !messageOnly && !child && (style & popupStyle) === 0 && style !== 0;
        const effectiveStyle = overlapped ? (style | captionStyle | clipSiblingsStyle) >>> 0 : style;
        const captioned = (parent === 0 || owned) && (effectiveStyle & captionStyle) === captionStyle && (effectiveStyle & ~supportedFramedStyles & ~classStyleBits) === 0;
        // A borderless top-level popup; a bare popup with at most WS_EX_CONTROLPARENT keeps the popup path.
        const borderless = !messageOnly && !child && (parent === 0 || owned) && (style & popupStyle) !== 0 &&
            (style & captionStyle) !== captionStyle && (style & ~supportedBorderlessStyles & ~classStyleBits) === 0 && !(popup && (exStyle & ~0x10000) === 0);
        const framed = captioned || borderless;
        const supportedStyle = messageOnly
            ? (style & (visibleOrChildStyle | popupStyle)) === 0
            : child ? (style & ~supportedChildStyles) === 0
            : (parent === 0 || owned) && (framed || popup || style === 0 && trackDefaults !== null);
        // Win32Web: a message-only window is never shown, so the extended styles a child may carry are accepted
        // (WinForms' parking window for a container control has WS_EX_CONTROLPARENT). A bare popup may carry
        // WS_EX_CONTROLPARENT (WinForms' ToolStripDropDown: context menus and menu drop-downs).
        const extendedStyleMask = captioned ? supportedFramedExtendedStyles : borderless ? supportedBorderlessExtendedStyles
            : child || messageOnly ? supportedChildExtendedStyles : popup ? 0x10000
            // And a style-0 window may be WS_EX_TOOLWINDOW (0x80): WinForms' hidden owner of its drop-downs.
            : style === 0 ? 0x80 : 0;
        // A child's CW_USEDEFAULT position or size is zero (Stage 494 oracle).
        if (child && x === useDefault) x = y = 0;
        if (child && width === useDefault) width = height = 0;
        const defaultPosition = x === useDefault;
        if ((exStyle & ~extendedStyleMask) !== 0 || (menu !== 0 && !child) || !supportedStyle ||
            (defaultPosition && !framed) || (!defaultPosition && y === useDefault) ||
            width === useDefault || height === useDefault)
            return fail(notSupported);
        // Stage 520: Windows creates a WS_VISIBLE child of a shown window without WS_VISIBLE and
        // shows it after WM_CREATE: WM_SHOWWINDOW, then WM_WINDOWPOSCHANGING, the paint and
        // WM_WINDOWPOSCHANGED as ShowWindow does (oracle).
        const showAfterCreate = child && (style & visibleStyle) !== 0 && windows.isWindowVisible(parent);
        // Win32Web (recorded on Windows 11, EDIT and STATIC children and popups): a negative width or height is created
        // as 0, without an error.
        if (width < 0 && width !== useDefault) width = 0;
        if (height < 0 && height !== useDefault) height = 0;
        const captionStatus = captionError(new DataView(memory.buffer), caption >>> 0);
        if (captionStatus !== 0) return fail(captionStatus);
        const dispatch = bindProcedure(windowClass.procedure);
        if (!dispatch) return fail(invalidParameter);

        let frame, handle = 0, committed = false;
        try {
            frame = frames[depth] ??= memory.grow(1) * pageBytes;
        } catch (error) {
            if (!(error instanceof RangeError)) throw error;
            return fail(notEnoughMemory);
        }
        depth++;
        try {
            // Windows gives an overlapped top-level window (neither WS_POPUP nor WS_CHILD) WS_CAPTION, and any popup keeps
            // its styles (recorded on Windows 11: WS_POPUP | WS_DISABLED is stored as is, plus WS_CLIPSIBLINGS).
            const liveStyle = child ? (showAfterCreate ? style & ~visibleStyle : style) : style | clipSiblingsStyle | ((style & popupStyle) !== 0 ? 0 : captionStyle);
            // Windows adds WS_EX_WINDOWEDGE to an overlapped top-level window and not to a popup (recorded, Windows 11).
            const liveExStyle = (style & popupStyle) !== 0 || child ? exStyle : exStyle | windowEdgeStyle;
            let actualParent;
            try {
                actualParent = messageOnly ? windows.getMessageRoot() : child ? parent >>> 0 : 0;
                handle = windows.register(liveStyle, (message, wparam, lparam) => dispatch(handle, message, wparam, lparam), {
                    procedure: windowClass.procedure, instance, extendedStyle: liveExStyle, parent: actualParent, owner, messageOnly, framed,
                    ...(child ? { id: menu | 0 } : {}),
                    extraBytes: windowClass.extraBytes, classRecord: windowClass.record,
                    classStyle: windowClass.style, classCursor: windowClass.cursor,
                    // Stage 442: an overlapped window gets WM_SIZE and WM_MOVE on its first show.
                    sizeMoveSent: popup || messageOnly || child
                });
            } catch (error) {
                if (!(error instanceof RangeError)) throw error;
                return fail(notEnoughMemory);
            }
            const send = (message, lparam = 0) => windows.dispatchWindowMessage(handle, message, 0, lparam | 0);
            const track = frame + createStructBytes;
            const rect = track + minMaxInfoBytes;
            const classCopy = rect + rectBytes;
            const classPointer = windowClass.name === undefined ? className : classCopy;
            if (windowClass.name !== undefined) {
                const view = new DataView(memory.buffer);
                for (let index = 0; index < windowClass.name.length; index++)
                    view.setUint16(classCopy + 2 * index, windowClass.name.charCodeAt(index), true);
                view.setUint16(classCopy + 2 * windowClass.name.length, 0, true);
            }
            let outerWidth = width, outerHeight = height;
            // Win32 publishes each side of the geometry before its next callback.
            // Both are empty in WM_GETMINMAXINFO. The client is empty until WM_NCCALCSIZE returns.
            windows.setWindowGeometry(handle, emptyWindowEdges, emptyWindowEdges);
            // A child's rectangle is relative to its parent's client area; it gets no WM_GETMINMAXINFO.
            const origin = child ? (windows.getWindowGeometry(parent)?.client ?? emptyWindowEdges) : [0, 0];
            if (child) { x += origin[0]; y += origin[1]; }
            if (!popup && !child) {
                const metrics = trackDefaults ?? virtualWindowMetrics();
                if (defaultPosition) x = y = defaultWindowOffset(width, height, metrics);
                writeInts(memory, track, metrics);
                send(getMinMaxInfoMessage, track);
                if (!windows.hasWindow(handle)) return 0;
                // A callback can grow memory or re-enter CreateWindowExW.
                const view = new DataView(memory.buffer);
                outerWidth = clampTrackSize(width, view.getInt32(track + 24, true), view.getInt32(track + 32, true));
                outerHeight = clampTrackSize(height, view.getInt32(track + 28, true), view.getInt32(track + 36, true));
            }
            const outer = [x, y, x + outerWidth, y + outerHeight];
            windows.setWindowGeometry(handle, outer, emptyWindowEdges);
            const parameters = [param, instance, menu, owned ? parent : actualParent, height, width, y - origin[1], x - origin[0], style, caption, classPointer,
                framed ? liveExStyle : exStyle];
            writeInts(memory, frame, parameters);
            if (!send(ncCreateMessage, frame)) {
                send(ncDestroyMessage);
                return 0;
            }
            if (!windows.hasWindow(handle)) return 0;
            // Win32Web (documented; Wine's tooltips.c): a WM_NCCREATE handler may restyle its window, as the
            // tooltip turns the overlapped window it was created as into a borderless popup. The window then has
            // the frame its new styles give: such a window is no longer framed. Other restylings keep the frame
            // the creation chose (TO RECORD: Windows recomputes the non-client area from the styles at
            // WM_NCCALCSIZE in every case).
            if (framed && !popup) {
                const restyled = windows.getWindowLong(handle, -16, () => {});
                if (((restyled & ~clipStyles & ~classStyleBits & ~0x00800000) >>> 0) === popupStyle) {
                    windows.setFramedWindow(handle, false);
                    popup = true;
                }
            }
            writeInts(memory, rect, outer);
            send(ncCalcSizeMessage, rect);
            if (!windows.hasWindow(handle)) return 0;
            const view = new DataView(memory.buffer);
            const client = Array.from({ length: 4 }, (_, index) => view.getInt32(rect + index * 4, true));
            windows.setWindowGeometry(handle, outer, client);
            // Win32 rematerializes the original request at the same CREATESTRUCT address.
            writeInts(memory, frame, parameters);
            if (send(createMessage, frame) === -1) {
                send(uahDestroyMessage);
                send(destroyMessage);
                send(ncDestroyMessage);
                return 0;
            }
            if ((popup || child) && windows.hasWindow(handle)) {
                const [left, top, right, bottom] = client;
                send(sizeMessage, packPair(Math.max(0, right - left), Math.max(0, bottom - top)));
                send(moveMessage, packPair(left - origin[0], top - origin[1]));
            }
            // Stage 494: the parent learns of the child unless WS_EX_NOPARENTNOTIFY, then a WS_VISIBLE
            // child gets WM_SHOWWINDOW. Only the immediate parent is notified (oracle).
            if (child && windows.hasWindow(handle) && (exStyle & noParentNotifyStyle) === 0 && windows.hasWindow(parent))
                windows.dispatchWindowMessage(parent >>> 0, parentNotifyMessage, packPair(createMessage, menu), handle);
            if (child && windows.hasWindow(handle) && (style & visibleStyle) !== 0) windows.dispatchWindowMessage(handle, showWindowMessage, 1, 0);
            if (showAfterCreate && windows.hasWindow(handle)) windows.showCreatedChild(handle, memory);
            committed = windows.hasWindow(handle);
            return committed ? handle : 0;
        } finally {
            depth--;
            if (handle !== 0 && !committed) windows.unregister(handle);
        }
    };
}
