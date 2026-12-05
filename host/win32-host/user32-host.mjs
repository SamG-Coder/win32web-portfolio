import { keyboardState, mapVirtualKey, translateKey } from "./keyboard-layout.mjs";
import { createDpiMetricsRegistry } from "./dpi-metrics.mjs";
import { usKeyboardLayout } from "./keyboard-layout.mjs";
import { createMessageWaitRegistry } from "./message-waits.mjs";
import { createCaretRegistry } from "./window-caret.mjs";
import { createMouseRegistry, mouseState } from "./mouse-input.mjs";
import { createSystemMenuRegistry, systemMenuState } from "./system-menu.mjs";
import { menuHostFor } from "./menu-host.mjs";
import { createWindowRelations } from "./window-relations.mjs";
import { createWindowText } from "./window-text.mjs";
import { createActivationRegistry, defaultActivationMessage } from "./window-activation.mjs";
import { nativeBytes } from "./native-imports.mjs";
import { createSystemMetricsRegistry } from "./system-metrics.mjs";
import { createCursorRegistry } from "./window-cursor.mjs";
import { createWindowGeometry } from "./window-geometry.mjs";
import { createWindowShow } from "./window-show.mjs";
import { createWindowFrame } from "./window-frame.mjs";
import { threadMessageQueue, writeMessage } from "./window-messages.mjs";
import { createDefaultWindowProcedure } from "./window-state.mjs";
import { defaultControlMessage } from "./control-colors.mjs";
import { defaultUiStateMessage } from "./ui-state.mjs";

// Stage 370 (#329 lane C, decision 0107): user32 entries reached through the typed native import
// table (decision 0083). The keys are "user32!<entry>". Each function receives the shared
// last-error state, whose memory is the module's memory 0, then the Wasm words. A user32 entry that
// is not listed here raises the CLR's EntryPointNotFoundException at the call, naming the DLL and
// the entry. It is never stubbed.

const keyDown = 0x0100, keyUp = 0x0101, character = 0x0102;
const systemKeyDown = 0x0104, systemKeyUp = 0x0105, systemCharacter = 0x0106;
const quitMessage = 0x0012, timerMessage = 0x0113;
const invalidWindow = 1400;
const broadcastWindow = 0xffff;
const messageBytes = 28;

// An address the registry dereferences. On Windows a bad MSG* is an access violation that ends
// the process, so it is a host Error here, which managed code cannot catch either.
function messageAddress(state, pointer) {
    const at = pointer >>> 0;
    if (!(state.memory instanceof WebAssembly.Memory))
        throw Error("StandardWasm: a user32 entry dereferences a MSG*, but the host lent no memory");
    if (at === 0 || at + messageBytes > state.memory.buffer.byteLength)
        throw Error("StandardWasm: access violation at native address " + at);
    return at;
}

// A 256-byte keyboard state buffer in memory 0. A bad address ends the launch, as the access
// violation does on Windows.
function keyboardAddress(state, pointer) {
    const at = pointer >>> 0;
    if (!(state.memory instanceof WebAssembly.Memory) || at === 0 || at + 256 > state.memory.buffer.byteLength)
        throw Error("StandardWasm: access violation at native address " + at);
    return at;
}

function stringAddress(state, pointer, bytes) {
    const at = pointer >>> 0;
    if (!(state.memory instanceof WebAssembly.Memory) || at === 0 || at + bytes > state.memory.buffer.byteLength)
        throw Error("StandardWasm: access violation at native address " + at);
    return at;
}

// CharUpperBuffW/A: converts length units in place and returns length.
function upperBuffer(state, pointer, length, width, entry) {
    const at = stringAddress(state, pointer, Math.max(1, length * width));
    const view = new DataView(state.memory.buffer);
    for (let i = 0; i < length; i++) {
        const unit = width === 2 ? view.getUint16(at + 2 * i, true) : view.getUint8(at + i);
        if (unit >= 0x80) throw Error(`StandardWasm: user32!${entry} is only implemented for ASCII text`);
        if (unit >= 0x61 && unit <= 0x7a) {
            if (width === 2) view.setUint16(at + 2 * i, unit - 0x20, true);
            else view.setUint8(at + i, unit - 0x20);
        }
    }
    return length;
}

function readMessage(state, pointer) {
    const view = new DataView(state.memory.buffer);
    const at = messageAddress(state, pointer);
    return { hwnd: view.getUint32(at, true), message: view.getUint32(at + 4, true),
        wParam: view.getUint32(at + 8, true), lParam: view.getInt32(at + 12, true) };
}

// onIdle (#232, lane C3b): called when the guest's message loop is about to suspend in GetMessageW or WaitMessage
// with nothing to retrieve, the state WinForms calls idle (winforms:traps' "ran" check).
export function createUser32Registry(windows, { onIdle } = {}) {
    const queue = threadMessageQueue(windows);
    const keyState = keyboardState(windows);
    const validFilter = filter => filter === 0 || filter === 0xffffffff || windows.hasWindow(filter);

    function deliver(state, pointer, entry) {
        writeMessage(state.memory, messageAddress(state, pointer), entry);
        return entry.message === quitMessage && entry.hwnd === 0 ? 0 : 1;
    }

    function rejectFilter(state, pointer) {
        // The Windows oracle zeroes the MSG when the HWND filter is invalid.
        new Uint8Array(state.memory.buffer, messageAddress(state, pointer), messageBytes).fill(0);
        state.system = invalidWindow;
        return -1;
    }

    // GetMessageW is a JSPI suspending import (decision 0026). It returns synchronously when a
    // message is available. Otherwise it returns a Promise, which suspends the promising guest
    // entry until a post, a quit request or host input arrives, and the browser event loop keeps
    // running meanwhile. While suspended the host never calls into the module.
    // Win32Web: queue.take, with WH_MOUSE's say over each mouse message it returns (window-hooks.mjs): a message a hook
    // discards is dropped when retrieving removes it, and the next one is taken.
    const isMouseMessage = message => (message >= 0x0200 && message <= 0x020e) || (message >= 0x00a0 && message <= 0x00ad);
    function take(filter, minimum, maximum, queueStatus, remove) {
        for (let discarded = 0; ; discarded++) {
            const entry = queue.take(filter, minimum, maximum, queueStatus, remove);
            if (!entry || !isMouseMessage(entry.message) || !windows.retrieveMouseMessage?.(entry, remove) || !remove) return entry;
            if (discarded > 10000) throw Error("StandardWasm: a WH_MOUSE hook discarded message 0x" + entry.message.toString(16) + " for window 0x" + (entry.hwnd >>> 0).toString(16) + " more than 10000 times in one retrieval");
        }
    }
    function getMessageW(state, pointer, hwnd, minimum, maximum) {
        const filter = hwnd >>> 0, first = minimum >>> 0, last = maximum >>> 0;
        if (!validFilter(filter)) return rejectFilter(state, pointer);
        queue.checked(filter, first, last, 0);
        const entry = take(filter, first, last, 0, true);
        if (entry) return deliver(state, pointer, entry);
        onIdle?.();
        return (async () => {
            for (;;) {
                // Wake on a post, a quit request or host input, or when the next timer is due.
                const delay = queue.nextTimerDelay();
                let timeout;
                await Promise.race([queue.nextArrival(),
                    ...(delay === Infinity ? [] : [new Promise(resolve => { timeout = setTimeout(resolve, Math.ceil(delay)); })])]);
                clearTimeout(timeout);
                // A window can be destroyed while the guest waits for it.
                if (!validFilter(filter)) return rejectFilter(state, pointer);
                queue.checked(filter, first, last, 0);
                const next = take(filter, first, last, 0, true);
                if (next) return deliver(state, pointer, next);
            }
        })();
    }
    getMessageW.suspending = true;

    const geometry = createWindowGeometry(windows);
    let creationDefaults;
    const setError = state => error => { state.system = error; };
    const mouse = mouseState(windows);
    const show = createWindowShow(windows);
    geometry.useHideForDestroy(show.hideForDestroy);
    const frame = createWindowFrame(windows);
    // Stage 445: the move/size loop positions windows through the geometry host's SetWindowPos.
    mouse.useSetWindowPosition((hwnd, x, y, width, height, flags) =>
        geometry.entries["user32!SetWindowPos"]({ memory: windows.guestMemory(), system: 0 }, hwnd, 0, x, y, width, height, flags));
    // Stage 448: a shown framed window repaints its caption after WM_SETTEXT and its close box after
    // SC_CLOSE changes state.
    const repaintFrame = (state, hwnd) => {
        if (windows.hasWindow(hwnd) && windows.isWindowVisible(hwnd))
            frame.paint(state.memory ?? windows.guestMemory(), hwnd, windows.getActiveWindow() === hwnd);
    };
    systemMenuState(windows).repaint = repaintFrame;
    const text = createWindowText(windows, repaintFrame);
    const entries = {
        ...geometry.entries,
        // Stage 522: GetDlgItem looks among the window's direct children, hidden ones included, for the
        // control ID; none is ERROR_CONTROL_ID_NOT_FOUND (1421) and an invalid window 1400 (recorded).
        "user32!GetDlgItem": (state, hwnd, id) => {
            if (!windows.hasWindow(hwnd >>> 0)) { state.system = 1400; return 0; }
            const found = windows.childWindows(hwnd >>> 0).find(child => (windows.getWindowLong(child, -12, () => {}) | 0) === (id | 0));
            if (!found) { state.system = 1421; return 0; }
            return found;
        },
        // Stage 522: UpdateWindow paints at once (window-paint.mjs); an invalid window fails with 1400.
        "user32!UpdateWindow": (state, hwnd) => {
            if (!windows.hasWindow(hwnd >>> 0)) { state.system = 1400; return 0; }
            windows.updateWindow(hwnd >>> 0);
            return 1;
        },
        // Stage 448: the Stage 401 startup entries.
        ...createDpiMetricsRegistry(windows),
        ...text.entries,
        ...createWindowRelations(windows),
        ...createSystemMenuRegistry(windows),
        // Win32Web: native menus (menu-host.mjs); its EnableMenuItem also serves the system menu.
        ...menuHostFor(windows).registry(() => windows.guestMemory()),
        // The launch's keyboard layout is US English (Stage 374), the HKL the oracle records for the
        // current thread; another thread ID returns NULL without an error.
        "user32!GetKeyboardLayout": (_state, thread) =>
            (thread >>> 0) === 0 || (thread >>> 0) === (windows.getCurrentThreadId() >>> 0) ? usKeyboardLayout : 0,
        // Decision 0164 (Stage 515): PtInRect(const RECT* lprc, POINT pt). The POINT arrives by value as two
        // words. Windows includes the left and top edges and excludes the right and bottom ones.
        "user32!PtInRect": (state, rect, x, y) => {
            const view = new DataView(nativeBytes(state, rect, 16).buffer, rect >>> 0, 16);
            const [left, top, right, bottom] = [0, 4, 8, 12].map(at => view.getInt32(at, true));
            return x >= left && x < right && y >= top && y < bottom ? 1 : 0;
        },
        // Stage 446: WaitMessage, MsgWaitForMultipleObjectsEx and GetQueueStatus.
        ...createMessageWaitRegistry(windows, onIdle),
        // Stage 447: the thread's caret.
        ...createCaretRegistry(windows),
        // Stage 440: mouse capture and tracking, coordinates, cursors and the mouse metrics.
        ...createMouseRegistry(windows),
        ...createCursorRegistry(windows),
        ...createSystemMetricsRegistry(),
        // Stage 441: the foreground state.
        ...createActivationRegistry(windows),
        // Stage 442: ShowWindow, and SetWindowPos with SWP_SHOWWINDOW/SWP_HIDEWINDOW.
        ...show.entries,
        // Stage 443: AdjustWindowRectEx at 96 DPI.
        ...frame.entries,
        "user32!SetWindowPos"(state, hwnd, after, x, y, width, height, flags) {
            if (show.handlesSetWindowPos(flags)) {
                // Win32Web: SWP_SHOWWINDOW / SWP_HIDEWINDOW together with a move, size or restack: the geometry part
                // first (window-geometry.mjs), then the visibility part, then activation when showing without
                // SWP_NOACTIVATE. Windows does it in one call (one WM_WINDOWPOSCHANGING); the separate messages
                // here are TO RECORD.
                const showHide = flags & 0xc0, place = 0x1 | 0x2 | 0x4; // SWP_NOSIZE | SWP_NOMOVE | SWP_NOZORDER
                if ((flags & place) !== place) {
                    if (!geometry.entries["user32!SetWindowPos"](state, hwnd, after, x, y, width, height, (flags & ~0xc0) | 0x10)) return 0;
                }
                if (!show.setWindowPosVisibility(state, hwnd, showHide | place | 0x10 | (flags & 0x8))) return 0;
                if ((showHide & 0x40) !== 0 && (flags & 0x10) === 0 && windows.hasWindow(hwnd >>> 0) &&
                    (windows.getWindowLong(hwnd >>> 0, -16, () => {}) & 0x40000000) === 0)
                    windows.activateTopLevel(hwnd >>> 0);
                return 1;
            }
            return geometry.entries["user32!SetWindowPos"](state, hwnd, after, x, y, width, height, flags);
        },

        // The window-queue handle entries also have dedicated Stage 74 bindings. WinForms' own
        // CsWin32 declarations (for example SetActiveWindow without SetLastError capture) reach
        // them through the typed table instead, with the same window-state semantics.
        "user32!GetActiveWindow": () => windows.getActiveWindow(),
        "user32!SetActiveWindow"(state, hwnd) {
            const previous = windows.setActiveWindow(hwnd, setError(state));
            // The Stage 370 oracle: an activation change leaves the last error at 0.
            if (windows.hasWindow(hwnd) && previous !== windows.getActiveWindow()) state.system = 0;
            return previous;
        },
        "user32!GetFocus": () => windows.getFocus(),
        "user32!SetFocus": (state, hwnd) => windows.setFocus(hwnd, setError(state)),
        "user32!IsWindow": (_state, hwnd) => windows.hasWindow(hwnd) ? 1 : 0,
        "user32!IsWindowVisible": (_state, hwnd) => windows.isWindowVisible(hwnd) ? 1 : 0,
        "user32!IsWindowEnabled": (_state, hwnd) => windows.isWindowEnabled(hwnd),
        "user32!EnableWindow": (_state, hwnd, enable) => windows.enableWindow(hwnd, enable),
        // Geometry and destruction messages first, then the Stage 201 creation defaults, which
        // diagnose any other message.
        "user32!DefWindowProcW"(state, hwnd, message, wParam, lParam) {
            // Stage 443: the frame's WM_NCCALCSIZE, WM_SYSCOMMAND and WM_CLOSE come first.
            if (windows.hasWindow(hwnd)) {
                const framed = frame.defaultMessage(state, hwnd >>> 0, message >>> 0, wParam >>> 0, lParam | 0,
                    target => geometry.entries["user32!DestroyWindow"](state, target));
                if (framed !== undefined) return framed;
            }
            const handled = geometry.defaultGeometryMessage(state, hwnd >>> 0, message >>> 0, wParam >>> 0, lParam | 0);
            if (handled !== undefined) return handled;
            if (windows.hasWindow(hwnd)) {
                const mouseResult = mouse.defaultMessage(hwnd >>> 0, message >>> 0, wParam >>> 0, lParam | 0);
                if (mouseResult !== undefined) return mouseResult;
                const activation = defaultActivationMessage(windows, hwnd >>> 0, message >>> 0, wParam >>> 0, lParam | 0);
                if (activation !== undefined) return activation;
                const shown = show.defaultMessage(message >>> 0);
                if (shown !== undefined) return shown;
                const texts = text.defaultMessage(state, hwnd >>> 0, message >>> 0, wParam >>> 0, lParam | 0);
                if (texts !== undefined) return texts;
                // Lane D2, decision 0170: the system classes' parent messages (control-colors.mjs) and UI
                // state (ui-state.mjs).
                const color = defaultControlMessage(windows.gdi?.(), state, message >>> 0, wParam >>> 0, hwnd >>> 0,
                    handle => windows.classState?.()?.classLong(windows.getWindowClass(handle), -10));
                if (color !== undefined) return color;
                const uiState = defaultUiStateMessage(windows, hwnd, message >>> 0, wParam >>> 0, lParam | 0,
                    (target, m, w, l) => windows.dispatchWindowMessage(target, m, w, l));
                if (uiState !== undefined) return uiState;
            }
            creationDefaults ??= createDefaultWindowProcedure(state.memory, windows);
            return creationDefaults(hwnd >>> 0, message >>> 0, wParam >>> 0, lParam | 0);
        },
        "user32!GetMessageW": getMessageW,
        // Stage 441: PeekMessageW with WinForms' CsWin32 shape (BOOL, HWND) over the same queue as
        // the Stage 315 win32 binding: an invalid HWND filter fails with 1400, PM_REMOVE (bit 0)
        // removes, and the high word is the QS_* filter.
        "user32!PeekMessageW"(state, pointer, hwnd, minimum, maximum, flags) {
            const filter = hwnd >>> 0;
            if (!validFilter(filter)) {
                state.system = invalidWindow;
                return 0;
            }
            const at = messageAddress(state, pointer);
            queue.checked(filter, minimum >>> 0, maximum >>> 0, flags >>> 16);
            const entry = take(filter, minimum >>> 0, maximum >>> 0, flags >>> 16, (flags & 1) !== 0);
            if (!entry) return 0;
            writeMessage(state.memory, at, entry);
            return 1;
        },
        "user32!TranslateMessage"(state, pointer) {
            const { hwnd, message, lParam, wParam } = readMessage(state, pointer);
            // The oracle returns 0 for a thread (null HWND) key message and posts nothing.
            if (hwnd === 0) return 0;
            if (message === keyUp || message === systemKeyUp) return 1;
            if (message !== keyDown && message !== systemKeyDown) return 0;
            // Stage 374: the thread key state picks the character, as on the US layout.
            const unit = translateKey(keyState, wParam & 0xff, message === systemKeyDown);
            // The character joins the tail of the posted queue, behind messages already there.
            if (unit !== null) queue.post(hwnd, message === keyDown ? character : systemCharacter, unit, lParam);
            return 1;
        },
        // Stage 374: the thread keyboard state. GetKeyState's SHORT has the high bit for down and
        // the low bit for toggled, so a down key reads as negative.
        "user32!GetKeyState": (_state, key) => ((keyState[key & 0xff] & 0x80) !== 0 ? -128 : 0) | (keyState[key & 0xff] & 1),
        "user32!GetKeyboardState"(state, pointer) {
            new Uint8Array(state.memory.buffer).set(keyState, keyboardAddress(state, pointer));
            return 1;
        },
        "user32!SetKeyboardState"(state, pointer) {
            const at = keyboardAddress(state, pointer);
            keyState.set(new Uint8Array(state.memory.buffer, at, 256));
            return 1;
        },
        "user32!MapVirtualKeyW": (_state, code, type) => mapVirtualKey(code, type >>> 0),
        // String helpers over PCWSTR/PWSTR/PSTR words (decision 0107): plain addresses in memory 0.
        // Only ASCII is converted; Windows' full case tables are not modeled, so any other unit is
        // a diagnostic rather than a guess.
        "user32!CharNextW"(state, pointer) {
            const at = stringAddress(state, pointer, 2);
            const unit = new DataView(state.memory.buffer).getUint16(at, true);
            if (unit === 0) return at;
            if (unit >= 0x80) throw Error("StandardWasm: user32!CharNextW is only implemented for ASCII text");
            return at + 2;
        },
        "user32!CharUpperBuffW": (state, pointer, length) => upperBuffer(state, pointer, length >>> 0, 2, "CharUpperBuffW"),
        "user32!CharUpperBuffA": (state, pointer, length) => upperBuffer(state, pointer, length >>> 0, 1, "CharUpperBuffA"),
        // Win32Web (documented): IsDialogMessageW. A message for a window outside hDlg's tree is not the dialog's
        // (FALSE). A key message goes to its window's WM_GETDLGCODE first: a window that wants the key
        // (DLGC_WANTALLKEYS, or DLGC_WANTCHARS / DLGC_WANTARROWS / DLGC_WANTTAB for those keys) gets it translated and
        // dispatched; the dialog's own keyboard navigation (Tab, arrows, Enter, Escape, mnemonics) for a window that
        // does not want the key is a named error. Every other message is dispatched. Both answer TRUE.
        "user32!IsDialogMessageW"(state, dialog, pointer) {
            const message = readMessage(state, pointer);
            const inside = handle => { for (let current = handle >>> 0; current; current = windows.getWindowAttributes(current)?.parent >>> 0) { if (current === (dialog >>> 0)) return true; if (!(windows.getWindowLong(current, -16, () => {}) & 0x40000000)) break; } return false; };
            if (!message.hwnd || !windows.hasWindow(message.hwnd) || !inside(message.hwnd)) return 0;
            const isKey = message.message === keyDown || message.message === systemKeyDown || message.message === character || message.message === systemCharacter;
            if (isKey) {
                const code = windows.dispatchWindowMessage(message.hwnd, 0x0087, message.wParam, pointer) >>> 0; // WM_GETDLGCODE
                const key = message.wParam & 0xffff;
                const wanted = (code & 0x4) || // DLGC_WANTALLKEYS
                    ((message.message === character || message.message === systemCharacter) && (code & 0x80)) || // DLGC_WANTCHARS
                    ((key >= 0x25 && key <= 0x28) && (code & 0x1)) || (key === 0x09 && (code & 0x2)); // DLGC_WANTARROWS, DLGC_WANTTAB
                const navigation = key === 0x09 || (key >= 0x25 && key <= 0x28) || key === 0x0d || key === 0x1b ||
                    message.message === character || message.message === systemCharacter;
                if (!wanted && navigation)
                    throw Error("StandardWasm: user32!IsDialogMessageW's dialog keyboard navigation (key 0x" + key.toString(16) + ") is not implemented by this host");
                this["user32!TranslateMessage"](state, pointer);
            }
            this["user32!DispatchMessageW"](state, pointer);
            return 1;
        },
        "user32!DispatchMessageW"(state, pointer) {
            const { hwnd, message, wParam, lParam } = readMessage(state, pointer);
            if (message === timerMessage && lParam !== 0)
                throw Error("StandardWasm: user32!DispatchMessageW does not yet call TIMERPROC callbacks");
            if (hwnd === 0) return 0;
            if (!windows.hasWindow(hwnd)) {
                state.system = invalidWindow;
                return 0;
            }
            return windows.dispatchWindowMessage(hwnd, message, wParam, lParam, true) | 0;
        },
        // A same-thread send calls the window procedure directly, so a procedure can send again
        // before it returns. The launch has one GUI thread and no other desktop windows.
        "user32!SendMessageW"(state, hwnd, message, wParam, lParam) {
            hwnd >>>= 0;
            if (hwnd === broadcastWindow)
                throw Error("StandardWasm: user32!SendMessageW to HWND_BROADCAST is not implemented by this host");
            if (!windows.hasWindow(hwnd)) {
                state.system = invalidWindow;
                return 0;
            }
            return windows.dispatchWindowMessage(hwnd, message >>> 0, wParam >>> 0, lParam | 0) | 0;
        },
        "user32!PostQuitMessage"(_state, code) {
            queue.quit(code);
        },
        // Stage 372. WinForms passes a null TIMERPROC and handles WM_TIMER in its window procedure.
        // A callback would need a retained decision 0098 token, so a non-null one is diagnosed.
        "user32!SetTimer"(state, hwnd, id, elapse, procedure) {
            if (procedure !== 0) throw Error("StandardWasm: user32!SetTimer with a TIMERPROC is not implemented by this host");
            hwnd >>>= 0;
            if (hwnd !== 0 && !windows.hasWindow(hwnd)) {
                state.system = invalidWindow;
                return 0;
            }
            const timer = queue.setTimer(hwnd, id, elapse);
            // The oracle returns 1 for a window timer with ID 0, otherwise the ID.
            return hwnd !== 0 && timer === 0 ? 1 : timer;
        },
        "user32!KillTimer"(state, hwnd, id) {
            hwnd >>>= 0;
            if (hwnd !== 0 && !windows.hasWindow(hwnd)) {
                state.system = invalidWindow;
                return 0;
            }
            // An unknown timer fails without changing the last error.
            return queue.killTimer(hwnd, id) ? 1 : 0;
        }
    };
    // ScrollWindowEx's SW_SCROLLCHILDREN (window-paint.mjs) moves a child with this registry's SetWindowPos: by (dx, dy)
    // in its parent's client coordinates, not resized, restacked or activated.
    windows.setChildMover?.((child, dx, dy) => {
        const outer = windows.getWindowGeometry(child)?.outer, parent = windows.getWindowAttributes(child)?.parent >>> 0;
        const origin = parent ? windows.getWindowGeometry(parent)?.client : null;
        if (!outer || !origin) return;
        entries["user32!SetWindowPos"]({ memory: windows.guestMemory(), system: 0 }, child, 0,
            outer[0] - origin[0] + dx, outer[1] - origin[1] + dy, 0, 0, 0x1 | 0x4 | 0x10); // SWP_NOSIZE | SWP_NOZORDER | SWP_NOACTIVATE
    });
    // DrawMenuBar(hwnd) (documented; Wine's user32): redraws the window's frame, where a menu bar lives
    // (SWP_FRAMECHANGED); a window that cannot have a menu (a child) answers TRUE at once; an invalid window fails.
    entries["user32!DrawMenuBar"] = (state, hwnd) => {
        hwnd >>>= 0;
        if (!hwnd || !windows.hasWindow(hwnd)) { state.system = 1400; return 0; }
        if (windows.getWindowLong(hwnd, -16, () => {}) & 0x40000000) return 1;
        return entries["user32!SetWindowPos"](state, hwnd, 0, 0, 0, 0, 0, 0x1 | 0x2 | 0x4 | 0x10 | 0x20) ? 1 : 0;
    };
    // MessageBeep(uType): Windows plays the sound for the type (MB_OK, MB_ICONHAND, ... or 0xFFFFFFFF, the speaker
    // beep) asynchronously and answers TRUE. Win32Web: the page has no Windows sounds, so it plays a short tone through
    // Web Audio instead (reported once), and answers TRUE; a page without audio (or before any user gesture) is silent.
    let beepReported = false, audio = null;
    entries["user32!MessageBeep"] = (_state, type) => {
        if (!beepReported) {
            beepReported = true;
            console.warn("Win32Web: MessageBeep plays a short tone, not the Windows sound for type 0x" + (type >>> 0).toString(16) + " (reported once)");
        }
        try {
            const Context = globalThis.AudioContext ?? globalThis.webkitAudioContext;
            if (Context) {
                audio ??= new Context();
                const oscillator = audio.createOscillator(), gain = audio.createGain();
                oscillator.frequency.value = 800;
                gain.gain.value = 0.05;
                oscillator.connect(gain).connect(audio.destination);
                oscillator.start();
                oscillator.stop(audio.currentTime + 0.12);
            }
        } catch { /* no audio: the beep is skipped, as on a machine without sound */ }
        return 1;
    };
    return entries;
}
