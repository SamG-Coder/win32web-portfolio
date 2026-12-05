import { keyboardState, mapVirtualKey } from "./keyboard-layout.mjs";
import { threadMessageQueue } from "./window-messages.mjs";
import { caretState } from "./window-caret.mjs";
import { offerBrowserClipboardText } from "./clipboard-host.mjs";

// Stage 374 (#329 lane C): browser keyboard events become the guest's keyboard input. Each
// keydown or keyup updates the thread key state and posts WM_KEYDOWN/WM_KEYUP (or the WM_SYS*
// forms while Alt is down, or for F10) to the focused window, or the active window when nothing
// has focus, through the queue's input list. TranslateMessage later turns them into characters from that state. The host never
// calls into the module here (decision 0026). A GetMessageW waiting on the queue simply resumes.
//
// lParam follows the Windows layout: repeat count 1 (bits 0-15), the scan code (16-23), the
// extended-key flag (24), the context code for Alt (29), the previous key state (30) and the
// transition state (31).

const keyDown = 0x0100, keyUp = 0x0101, character = 0x0102, systemKeyDown = 0x0104, systemKeyUp = 0x0105;
const processKey = 0xe5; // VK_PROCESSKEY
const shift = 0x10, control = 0x11, alt = 0x12, caps = 0x14, numLock = 0x90, f10 = 0x79;

// KeyboardEvent.code to [virtual key, extended]. The generic modifier is posted, and the left and
// right keys are tracked in the key state as on Windows.
const codes = new Map([
    ...Array.from({ length: 26 }, (_, i) => ["Key" + String.fromCharCode(65 + i), [65 + i]]),
    ...Array.from({ length: 10 }, (_, i) => ["Digit" + i, [0x30 + i]]),
    ...Array.from({ length: 12 }, (_, i) => ["F" + (i + 1), [0x70 + i]]),
    ["Enter", [0x0d]], ["NumpadEnter", [0x0d, true]], ["Escape", [0x1b]], ["Backspace", [0x08]], ["Tab", [0x09]],
    ["Space", [0x20]], ["CapsLock", [caps]], ["NumLock", [numLock, true]], ["ScrollLock", [0x91]],
    ["ShiftLeft", [shift, false, 0xa0]], ["ShiftRight", [shift, false, 0xa1]],
    ["ControlLeft", [control, false, 0xa2]], ["ControlRight", [control, true, 0xa3]],
    ["AltLeft", [alt, false, 0xa4]], ["AltRight", [alt, true, 0xa5]],
    ["ArrowLeft", [0x25, true]], ["ArrowUp", [0x26, true]], ["ArrowRight", [0x27, true]], ["ArrowDown", [0x28, true]],
    ["Insert", [0x2d, true]], ["Delete", [0x2e, true]], ["Home", [0x24, true]], ["End", [0x23, true]],
    ["PageUp", [0x21, true]], ["PageDown", [0x22, true]],
    ["PrintScreen", [0x2c, true]], ["Pause", [0x13]], ["ContextMenu", [0x5d, true]], ["MetaLeft", [0x5b, true]], ["MetaRight", [0x5c, true]],
    ["Semicolon", [0xba]], ["Equal", [0xbb]], ["Comma", [0xbc]], ["Minus", [0xbd]], ["Period", [0xbe]], ["Slash", [0xbf]],
    ["Backquote", [0xc0]], ["BracketLeft", [0xdb]], ["Backslash", [0xdc]], ["BracketRight", [0xdd]], ["Quote", [0xde]],
    ["IntlBackslash", [0xe2]],
    ["NumpadMultiply", [0x6a]], ["NumpadAdd", [0x6b]], ["NumpadSubtract", [0x6d]], ["NumpadDecimal", [0x6e]],
    ["NumpadDivide", [0x6f, true]],
    ...Array.from({ length: 10 }, (_, i) => ["Numpad" + i, [0x60 + i]])
]);
// With Num Lock off, the keypad keys produce the navigation keys with the same scan codes,
// not extended.
const keypadNavigation = new Map([[0x60, 0x2d], [0x61, 0x23], [0x62, 0x28], [0x63, 0x22], [0x64, 0x25],
    [0x65, 0x0c], [0x66, 0x27], [0x67, 0x24], [0x68, 0x26], [0x69, 0x21], [0x6e, 0x2e]]);

// Translates one browser keyboard event. Returns the posted message, or null when no window can
// take keyboard input. An unmapped code throws a host diagnostic.
export function createKeyboardInput(windows) {
    const queue = threadMessageQueue(windows);
    // The thread state (GetKeyState, TranslateMessage) changes as each key message is retrieved.
    // The physical state changes as the browser reports keys and decides the message form.
    const thread = keyboardState(windows);
    const state = new Uint8Array(256);
    function apply(target, down, key, side, toggles) {
        if (down) {
            if (toggles) target[key] ^= 1;
            target[key] |= 0x80;
            if (side) target[side] |= 0x80;
        } else {
            target[key] &= ~0x80;
            if (side) target[side] &= ~0x80;
        }
    }
    const target = () => windows.keyboardCapture?.() || windows.getFocus() || windows.getActiveWindow();
    // before (optional) runs as the key is retrieved, ahead of the thread key state change (a paste's clipboard import).
    function deliver({ type, code, repeat = false, numLock: numLockOn, composing = false, before }) {
        const entry = codes.get(code);
        if (!entry) throw Error(`StandardWasm: keyboard input has no virtual key for the browser key code "${code}"`);
        let [key, extended = false, side] = entry;
        // The scan code comes from the key's own virtual key (a keypad key keeps its scan code).
        const scan = mapVirtualKey(key, 0);
        // A key pressed while an input method composes reaches the window as VK_PROCESSKEY with the key's own
        // scan code, as on Windows with an IME open; the composed text arrives later as characters (text()).
        // Its release is the real key. The physical state still tracks the real key.
        const composed = composing && type === "keydown";
        if (key >= 0x60 && key <= 0x6e && keypadNavigation.has(key) &&
            !(numLockOn ?? (state[numLock] & 1) !== 0)) key = keypadNavigation.get(key);
        const down = type === "keydown";
        const wasDown = (state[key] & 0x80) !== 0;
        // A toggle key flips on its press, not on auto-repeat.
        const toggles = down && !wasDown && (key === caps || key === numLock || key === 0x91);
        apply(state, down, key, side, toggles);
        const altDown = (state[alt] & 0x80) !== 0, controlDown = (state[control] & 0x80) !== 0;
        // Alt without Ctrl, and F10, use the system key messages. Releasing Alt itself is a
        // WM_SYSKEYUP too.
        const system = (altDown && !controlDown) || key === f10 || (!down && key === alt && !controlDown);
        const message = down ? (system ? systemKeyDown : keyDown) : (system ? systemKeyUp : keyUp);
        const lParam = 1 | (scan << 16) | (extended ? 1 << 24 : 0) | (altDown && !controlDown ? 1 << 29 : 0) |
            (down ? (repeat || wasDown ? 1 << 30 : 0) : (1 << 30) | (1 << 31));
        const hwnd = target();
        if (!hwnd) return null;
        const wParam = composed ? processKey : key;
        queue.postInput(hwnd, message, wParam, lParam | 0, () => { before?.(); apply(thread, down, key, side, toggles); });
        return { hwnd, message, wParam, lParam: lParam | 0 };
    }
    // Text that arrives without key strokes of its own: an input method's result, dictation, an on-screen
    // keyboard. Each UTF-16 unit is posted as WM_CHAR (a surrogate pair as two, as Windows posts them) with
    // repeat count 1 and no scan code. Win32Web divergence, TO RECORD: an IME-aware window on Windows sees
    // WM_IME_STARTCOMPOSITION / WM_IME_COMPOSITION / WM_IME_CHAR first, and DefWindowProc turns WM_IME_CHAR
    // into WM_CHAR; this host posts the WM_CHAR result only, which is what an IME-unaware window receives.
    function text(value) {
        const hwnd = target();
        if (!hwnd || !value) return null;
        for (let i = 0; i < value.length; i++) queue.postInput(hwnd, character, value.charCodeAt(i), 1, () => {});
        return { hwnd, length: value.length };
    }
    deliver.text = text;
    return deliver;
}

// Feeds a DOM element's keyboard events to the guest. Browser defaults such as Tab focus moves and
// shortcuts are suppressed for mapped keys, because the guest window owns the keyboard.
//
// Text without key strokes (an IME, dictation, an on-screen keyboard) only reaches an editable element, so the
// element's keyboard focus is handed to an invisible text area inside it: its key events bubble to the element
// as before, and the text it receives is posted as characters and cleared. A key pressed while an input method
// composes is not suppressed, or the composition would never start; it is posted as VK_PROCESSKEY. The text
// area moves to the guest's caret when a composition starts, so the browser opens the input method's candidate
// window there; scale() is screen pixels per element CSS pixel (as the mouse input's scale, inverted).
//
// Pasting: the browser's clipboard is only readable from a paste event, so the paste keys (Ctrl+V, Ctrl+Shift+V,
// Shift+Insert) are not suppressed. Their key-down waits for the paste event the browser fires as the key's default action;
// its text is offered to the launch's clipboard (clipboard-host.mjs) as the app retrieves that key-down, and the browser's
// own paste is cancelled. Without a paste event (no text area focus) the key-down goes on at once.
export function attachKeyboardInput(element, windows, onUnsupported = error => { throw error; }, { scale = () => 1 } = {}) {
    const deliver = createKeyboardInput(windows);
    let pendingPaste = null; // the held paste key-down: { fields, timer }
    const releasePaste = text => {
        const pending = pendingPaste;
        if (!pending) return;
        pendingPaste = null;
        clearTimeout(pending.timer);
        const before = typeof text === "string" ? () => offerBrowserClipboardText(windows, text) : undefined;
        try { deliver({ ...pending.fields, before }); } catch (error) { onUnsupported(error); }
    };
    const isPasteKey = event => event.type === "keydown" && !event.altKey &&
        ((event.code === "KeyV" && event.ctrlKey) || (event.code === "Insert" && event.shiftKey && !event.ctrlKey));
    const listener = event => {
        // A key event after a held paste key-down follows it.
        if (pendingPaste) releasePaste();
        if (area && isPasteKey(event) && doc.activeElement === area && !(event.isComposing || event.keyCode === 229)) {
            pendingPaste = { fields: { type: event.type, code: event.code, repeat: event.repeat, numLock: event.getModifierState?.("NumLock") },
                timer: setTimeout(() => releasePaste(), 0) };
            return;
        }
        try {
            // keyCode 229 marks a key an input method took (Chrome and Edge send it for the key that starts a
            // composition, before isComposing is set).
            const composing = event.isComposing || event.keyCode === 229;
            if (composing && area) followCaret();
            if (deliver({ type: event.type, code: event.code, repeat: event.repeat,
                numLock: event.getModifierState?.("NumLock"), composing }) !== null && !composing) event.preventDefault();
        } catch (error) {
            onUnsupported(error);
        }
    };
    const doc = element.ownerDocument;
    const area = doc?.createElement?.("textarea");
    let composing = false;
    const flush = () => {
        const value = area.value;
        area.value = "";
        try { deliver.text(value); } catch (error) { onUnsupported(error); }
    };
    const onInput = event => { if (!composing && !event.isComposing) flush(); };
    const followCaret = () => {
        const point = caretState(windows).screenPosition();
        if (!point) return;
        const factor = scale() || 1;
        Object.assign(area.style, { left: point[0] / factor + "px", top: point[1] / factor + "px", height: Math.max(1, point[2] / factor) + "px" });
    };
    const onCompositionStart = () => { composing = true; followCaret(); };
    const onCompositionEnd = () => { composing = false; flush(); };
    const onPaste = event => {
        event.preventDefault();
        releasePaste(event.clipboardData?.getData("text/plain") ?? "");
    };
    const onFocus = event => { if (event.target === element) { followCaret(); area.focus({ preventScroll: true }); } };
    if (area) {
        area.setAttribute("aria-hidden", "true");
        area.setAttribute("autocomplete", "off");
        area.setAttribute("autocorrect", "off");
        area.setAttribute("autocapitalize", "off");
        area.spellcheck = false;
        area.tabIndex = -1;
        // Win32Web: no browser writing aids on the hidden field. Edge shows a pen button (its Copilot writing assistant,
        // and with a pen its handwriting button) over a focused text field, as browser UI above the page, so it took the
        // mouse there: the guest saw no moves and no WM_MOUSELEAVE under it. writingsuggestions="false" (HTML; Edge's
        // documented opt-out for its writing assistant) and a touch-action without "handwriting" (stylus handwriting in
        // Chromium and Edge) turn them off.
        area.setAttribute("writingsuggestions", "false");
        // The attribute is inherited (HTML): also on the screen element and the document, so no element of the page offers
        // Edge's writing assistant (its Copilot pen button sits over the focused field the same way).
        element.setAttribute("writingsuggestions", "false");
        element.ownerDocument?.documentElement?.setAttribute("writingsuggestions", "false");
        Object.assign(area.style, { position: "absolute", left: "0", top: "0", width: "1px", height: "1px", padding: "0",
            border: "0", opacity: "0", resize: "none", overflow: "hidden", pointerEvents: "none", zIndex: "-1", touchAction: "none" });
        element.appendChild(area);
        area.addEventListener("input", onInput);
        area.addEventListener("paste", onPaste);
        area.addEventListener("compositionstart", onCompositionStart);
        area.addEventListener("compositionend", onCompositionEnd);
        element.addEventListener("focus", onFocus);
    }
    element.addEventListener("keydown", listener);
    element.addEventListener("keyup", listener);
    return () => {
        element.removeEventListener("keydown", listener);
        element.removeEventListener("keyup", listener);
        if (area) {
            element.removeEventListener("focus", onFocus);
            area.remove();
        }
    };
}
