// Stage 448 (#329 lane C3): window text. The recorded Windows x86 behavior for a window of the
// calling thread:
// - SetWindowTextW sends WM_SETTEXT(0, text) and returns the procedure's result. An invalid HWND
//   sets ERROR_INVALID_WINDOW_HANDLE, yet the oracle's call returns 1.
// - GetWindowTextLengthW sends WM_GETTEXTLENGTH. An invalid HWND returns 0 with error 1400.
// - GetWindowTextW sends WM_GETTEXT(maximum, buffer), even for a negative maximum, which the
//   default procedure reads as unsigned. A zero maximum sends nothing and returns 0. An invalid
//   HWND stores a terminating zero in the buffer and fails with 1400.
// - DefWindowProcW: WM_SETTEXT stores the text (NULL is empty) and returns TRUE; WM_GETTEXTLENGTH
//   returns its length in UTF-16 units; WM_GETTEXT copies at most maximum - 1 units plus a zero and
//   returns the units copied.
// A shown framed window repaints its caption after WM_SETTEXT (documented; hidden in the oracle).

const setText = 0x000c, getText = 0x000d, getTextLength = 0x000e;
const invalidWindow = 1400;

function guestView(state, at, bytes) {
    if (!(state.memory instanceof WebAssembly.Memory) || at === 0 || at + bytes > state.memory.buffer.byteLength)
        throw Error("StandardWasm: access violation at native address " + at);
    return new DataView(state.memory.buffer);
}

function readString(state, pointer) {
    const at = pointer >>> 0;
    if (at === 0) return "";
    let text = "";
    for (let offset = at; ; offset += 2) {
        const unit = guestView(state, offset, 2).getUint16(offset, true);
        if (unit === 0) return text;
        text += String.fromCharCode(unit);
    }
}

export function createWindowText(windows, repaintFrame) {
    function defaultMessage(state, hwnd, message, wParam, lParam) {
        switch (message) {
            case setText:
                windows.setWindowTitle(hwnd, readString(state, lParam));
                if (windows.isWindowVisible(hwnd)) repaintFrame(state, hwnd);
                return 1;
            case getTextLength:
                return (windows.getWindowTitle(hwnd) ?? "").length;
            case getText: {
                const maximum = wParam >>> 0;
                if (maximum === 0) return 0;
                const title = windows.getWindowTitle(hwnd) ?? "";
                const count = Math.min(title.length, maximum - 1);
                const at = lParam >>> 0;
                const view = guestView(state, at, 2 * (count + 1));
                for (let i = 0; i < count; i++) view.setUint16(at + 2 * i, title.charCodeAt(i), true);
                view.setUint16(at + 2 * count, 0, true);
                return count;
            }
        }
        return undefined;
    }

    const entries = {
        "user32!SetWindowTextW"(state, hwnd, text) {
            if (!windows.hasWindow(hwnd >>> 0)) {
                state.system = invalidWindow;
                return 1;
            }
            return windows.dispatchWindowMessage(hwnd >>> 0, setText, 0, text | 0) | 0;
        },
        "user32!GetWindowTextLengthW"(state, hwnd) {
            if (!windows.hasWindow(hwnd >>> 0)) {
                state.system = invalidWindow;
                return 0;
            }
            return windows.dispatchWindowMessage(hwnd >>> 0, getTextLength, 0, 0) | 0;
        },
        "user32!GetWindowTextW"(state, hwnd, buffer, maximum) {
            if (!windows.hasWindow(hwnd >>> 0)) {
                if ((maximum | 0) > 0) guestView(state, buffer >>> 0, 2).setUint16(buffer >>> 0, 0, true);
                state.system = invalidWindow;
                return 0;
            }
            if ((maximum | 0) === 0) return 0;
            return windows.dispatchWindowMessage(hwnd >>> 0, getText, maximum >>> 0, buffer | 0) | 0;
        }
    };
    return { entries, defaultMessage };
}
