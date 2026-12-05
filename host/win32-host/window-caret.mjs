import { systemMetric } from "./system-metrics.mjs";
import { sharedWindowSurfaces } from "./window-surfaces.mjs";

// Stage 447 (#329 lane C3, decision 0147): the thread's caret. A launch has one GUI thread, so it
// has at most one caret, as each Windows thread does.
//
// State (recorded by the Stage 447 oracle with hidden windows):
// - CreateCaret replaces the thread's caret. The new caret is hidden (hide count 1) and keeps the
//   thread's caret position: neither CreateCaret nor DestroyCaret resets it.
// - ShowCaret and HideCaret check the HWND first (ERROR_INVALID_WINDOW_HANDLE), then that a caret
//   exists (ERROR_ACCESS_DENIED), then that a non-null HWND owns it (FALSE with no error). HideCaret
//   adds to the hide count; ShowCaret takes one off and never goes below zero, returning TRUE.
// - SetCaretPos and DestroyCaret fail with ERROR_ACCESS_DENIED without a caret. GetCaretPos always
//   succeeds and reports the last position.
// - Destroying the owner window destroys the caret.
//
// Drawing (documented, checked in Edge; a hidden window shows no pixels to record): the caret
// inverts its rectangle in the owner's client area while the hide count is zero, and blinks at
// GetCaretBlinkTime. The inversion flips the colour and keeps each pixel's alpha (measured on Windows
// x86 for Stage 631: 0x00FFFFFF becomes 0x00000000 and 0xFFFFFFFF becomes 0xFF000000), which a
// DSTINVERT would not, since raster ops on a window DC change the alpha byte too. It is a PATINVERT
// PatBlt with a white (0x00FFFFFF) brush through lane D's GDI host, on a window DC
// over the owner's shared surface (decision 0116), so a hidden window gets no pixels and lane D's
// presenter shows each blink when the DC is released (decision 0128). BeginPaint on the owner hides
// the caret and EndPaint shows it again, as Windows does. Drawing outside WM_PAINT without
// HideCaret disturbs the inversion on Windows too.
//
// Blinks run on browser timers, which fire only while the guest is suspended or idle (decision
// 0026), so a blink never lands in the middle of guest drawing.

const invalidWindow = 1400, accessDenied = 5;
const patInvert = 0x005a0049;
const borderWidth = 5, borderHeight = 6; // SM_CXBORDER, SM_CYBORDER
// GetCaretBlinkTime on the recording machine: Windows' default, 530 ms.
export const caretBlinkTime = 530;

const states = new WeakMap();

export function caretState(windows) {
    let state = states.get(windows);
    if (!state) states.set(windows, state = createCaretState(windows));
    return state;
}

function createCaretState(windows) {
    // caret: { owner, width, height, hidden, on, drawn: { hwnd, rects } | null, painting } | null
    let caret = null;
    let position = [0, 0];
    let blink = 0;

    // The caret is gone once its owner is destroyed. Its pixels went with the window.
    function current() {
        if (caret && !windows.hasWindow(caret.owner)) {
            stopBlinking();
            caret = null;
        }
        return caret;
    }

    function gdiHost() {
        const gdi = windows.gdi();
        if (!gdi) throw Error("StandardWasm: drawing a caret in a visible window needs the GDI host, which this launch did not create");
        return gdi;
    }

    // Inverts rects (surface coordinates) of hwnd's top-level surface through a window DC.
    function invert(hwnd, rects) {
        if (rects.length === 0) return;
        const gdi = gdiHost();
        const surface = sharedWindowSurfaces(windows).windowSurface(hwnd);
        if (!surface) return;
        const hdc = gdi.acquireWindowDC({ surface, origin: [0, 0], visible: rects });
        const state = { memory: windows.guestMemory() };
        const brush = gdi.registry["gdi32!CreateSolidBrush"](state, 0xffffff);
        const previous = gdi.registry["gdi32!SelectObject"](state, hdc, brush);
        try {
            for (const [left, top, right, bottom] of rects)
                gdi.registry["gdi32!PatBlt"](state, hdc, left, top, right - left, bottom - top, patInvert);
        } finally {
            gdi.registry["gdi32!SelectObject"](state, hdc, previous);
            gdi.registry["gdi32!DeleteObject"](state, brush);
            gdi.releaseWindowDC(hdc);
        }
    }

    // Draws the caret: its rectangle clipped to what the owner's client DC may draw, which is empty
    // for a hidden window. The clipped rectangles are kept so the same pixels can be restored.
    function draw() {
        const { owner, width, height } = caret;
        const target = sharedWindowSurfaces(windows).clientDC(owner);
        const [ox, oy] = target.origin;
        const [x, y] = position;
        const rects = [];
        // Win32Web: the caret stays inside its owner's client area. A CS_PARENTDC class (EDIT) has a client DC
        // clipped to its parent, which would let a caret scrolled out of the edit show over the parent
        // (documented: the caret belongs to the window's client area; TO RECORD against Windows).
        const geometry = windows.getWindowGeometry(owner);
        const clientWidth = geometry ? geometry.client[2] - geometry.client[0] : 0, clientHeight = geometry ? geometry.client[3] - geometry.client[1] : 0;
        for (const [visibleLeft, visibleTop, visibleRight, visibleBottom] of target.visible) {
            const left = Math.max(visibleLeft, 0), top = Math.max(visibleTop, 0), right = Math.min(visibleRight, clientWidth), bottom = Math.min(visibleBottom, clientHeight);
            const l = Math.max(left, x), t = Math.max(top, y), r = Math.min(right, x + width), b = Math.min(bottom, y + height);
            if (l < r && t < b) rects.push([l + ox, t + oy, r + ox, b + oy]);
        }
        invert(owner, rects);
        caret.drawn = { hwnd: owner, rects };
    }

    function erase() {
        if (!caret?.drawn) return;
        invert(caret.drawn.hwnd, caret.drawn.rects);
        caret.drawn = null;
    }

    const showing = () => caret !== null && caret.hidden === 0 && !caret.painting;

    function stopBlinking() {
        clearInterval(blink);
        blink = 0;
    }

    // Shows the caret now and restarts its blink, as Windows does after ShowCaret and SetCaretPos.
    function restart() {
        stopBlinking();
        erase();
        if (!showing()) return;
        draw();
        blink = setInterval(() => {
            if (!current() || !showing()) return stopBlinking();
            if (caret.drawn) erase();
            else draw();
        }, caretBlinkTime);
    }

    function hide() {
        stopBlinking();
        erase();
    }

    // The ShowCaret/HideCaret checks, in the recorded order. Returns null to proceed.
    function checkOwner(state, hwnd) {
        if (hwnd !== 0 && !windows.hasWindow(hwnd)) {
            state.system = invalidWindow;
            return 0;
        }
        if (!current()) {
            state.system = accessDenied;
            return 0;
        }
        return hwnd !== 0 && hwnd !== caret.owner ? 0 : null;
    }

    return {
        create(state, hwnd, bitmap, width, height) {
            hwnd >>>= 0;
            if (hwnd === 0 || !windows.hasWindow(hwnd)) {
                state.system = invalidWindow;
                return 0;
            }
            if ((bitmap >>> 0) !== 0)
                throw Error("StandardWasm: user32!CreateCaret with a " + ((bitmap >>> 0) === 1 ? "gray" : "bitmap") +
                    " caret is not implemented by this host; only the solid caret (hBitmap NULL) is");
            if (current()) hide();
            caret = { owner: hwnd, width: (width | 0) === 0 ? systemMetric(borderWidth) : width | 0,
                height: (height | 0) === 0 ? systemMetric(borderHeight) : height | 0, hidden: 1, drawn: null, painting: false };
            return 1;
        },
        destroy(state) {
            if (!current()) {
                state.system = accessDenied;
                return 0;
            }
            hide();
            caret = null;
            return 1;
        },
        show(state, hwnd) {
            const failed = checkOwner(state, hwnd >>> 0);
            if (failed !== null) return failed;
            if (caret.hidden > 0 && --caret.hidden === 0) restart();
            return 1;
        },
        hide(state, hwnd) {
            const failed = checkOwner(state, hwnd >>> 0);
            if (failed !== null) return failed;
            if (caret.hidden++ === 0) hide();
            return 1;
        },
        move(state, x, y) {
            if (!current()) {
                state.system = accessDenied;
                return 0;
            }
            erase();
            position = [x | 0, y | 0];
            if (showing()) restart();
            return 1;
        },
        position() {
            return position.slice();
        },
        // The caret's top-left corner and height in screen coordinates (its owner's client origin plus
        // SetCaretPos's point), or null without a caret. The input method's window opens there.
        screenPosition() {
            if (!current()) return null;
            const client = windows.getWindowGeometry(caret.owner)?.client;
            return client ? [client[0] + position[0], client[1] + position[1], caret.height] : null;
        },
        // BeginPaint and EndPaint on hwnd (window-paint.mjs).
        paintBegins(hwnd) {
            if (!current() || caret.owner !== (hwnd >>> 0) || caret.painting) return;
            hide();
            caret.painting = true;
        },
        paintEnds(hwnd) {
            if (!current() || caret.owner !== (hwnd >>> 0) || !caret.painting) return;
            caret.painting = false;
            restart();
        },
        // For tests: the inverted surface rectangles, or null while the caret shows no pixels.
        drawnRects() {
            return current()?.drawn?.rects.map(rect => [...rect]) ?? null;
        }
    };
}

export function createCaretRegistry(windows) {
    const carets = caretState(windows);
    return {
        "user32!CreateCaret": (state, hwnd, bitmap, width, height) => carets.create(state, hwnd, bitmap, width, height),
        "user32!DestroyCaret": state => carets.destroy(state),
        "user32!ShowCaret": (state, hwnd) => carets.show(state, hwnd),
        "user32!HideCaret": (state, hwnd) => carets.hide(state, hwnd),
        "user32!SetCaretPos": (state, x, y) => carets.move(state, x, y),
        "user32!GetCaretPos"(state, pointer) {
            const at = pointer >>> 0;
            if (!(state.memory instanceof WebAssembly.Memory) || at === 0 || at + 8 > state.memory.buffer.byteLength)
                throw Error("StandardWasm: access violation at native address " + at);
            const [x, y] = carets.position();
            const view = new DataView(state.memory.buffer);
            view.setInt32(at, x, true);
            view.setInt32(at + 4, y, true);
            return 1;
        },
        "user32!GetCaretBlinkTime": () => caretBlinkTime
    };
}
