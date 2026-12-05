// Win32Web: dwmapi, the Desktop Window Manager entries UI suites call (Krypton cloaks its form while it builds
// it; themed forms ask whether composition is on).
//
// Documented Windows behaviour (not recorded here):
//   - DwmIsCompositionEnabled: composition is always on since Windows 8 (TRUE, S_OK).
//   - DwmSetWindowAttribute / DwmGetWindowAttribute: E_HANDLE (0x80070006) for an invalid window, E_INVALIDARG
//     (0x80070057) for a size that does not match the attribute.
//   - DWMWA_CLOAK (13): a cloaked window keeps its state (it stays "visible" to IsWindowVisible) but DWM does not
//     compose it; DWMWA_CLOAKED (14) reads DWM_CLOAKED_APP (1) for an app-cloaked window, else 0.
//   - DWMWA_NCRENDERING_POLICY (2) and DWMWA_TRANSITIONS_FORCEDISABLED (3) change no pixel this host draws (it
//     draws the frame itself and has no minimize/restore animations), so they are kept and accepted.
//   - Attributes whose default is what this host shows are accepted at that default: DWMWA_USE_IMMERSIVE_DARK_MODE
//     (19, 20) FALSE; DWMWA_WINDOW_CORNER_PREFERENCE (33) DWMWCP_DEFAULT or DWMWCP_DONOTROUND (the host's frame is square); DWMWA_BORDER_COLOR, CAPTION_COLOR and
//     TEXT_COLOR (34-36) DWMWA_COLOR_DEFAULT (0xFFFFFFFF); DWMWA_SYSTEMBACKDROP_TYPE (38) DWMSBT_AUTO (0) or
//     DWMSBT_NONE (1). Any other value would change the window's look and is a named error, as is any other
//     attribute.
//   - DWMWA_EXTENDED_FRAME_BOUNDS (9): the window rectangle without the invisible resize margin
//     (window-frame.mjs's undrawnFrameMargin; none for a window with a window region), in screen coordinates.

import { undrawnFrameMargin } from "./window-frame.mjs";
import { windowRegion } from "./window-region.mjs";

const S_OK = 0, E_HANDLE = 0x80070006 | 0, E_INVALIDARG = 0x80070057 | 0;
const named = (entry, what) => Error("Win32Web: dwmapi!" + entry + " " + what + " is not implemented");

// Whether DWM composes the window (DWMWA_CLOAK).
export function isCloaked(windows, hwnd) {
    return windows.getWindowAttributes(hwnd)?.dwm?.cloaked === true;
}

export function createDwmHost(windows, memory) {
    const view = () => new DataView(memory.buffer);
    const dwmOf = hwnd => (windows.getWindowAttributes(hwnd).dwm ??= {});
    const fits = (at, size) => (at >>> 0) !== 0 && (at >>> 0) <= memory.buffer.byteLength - size;
    return {
        "dwmapi!DwmIsCompositionEnabled"(_state, out) {
            if (!fits(out, 4)) return E_INVALIDARG;
            view().setInt32(out >>> 0, 1, true);
            return S_OK;
        },
        "dwmapi!DwmSetWindowAttribute"(_state, hwnd, attribute, value, size) {
            hwnd >>>= 0;
            if (!windows.hasWindow(hwnd)) return E_HANDLE;
            if (size !== 4 || !fits(value, 4)) return E_INVALIDARG;
            const v = view().getUint32(value >>> 0, true);
            const dwm = dwmOf(hwnd);
            switch (attribute) {
                case 2: dwm.ncRenderingPolicy = v; return S_OK;
                case 3: dwm.transitionsDisabled = v !== 0; return S_OK;
                case 13:
                    dwm.cloaked = v !== 0;
                    windows.notifyTopLevelChange(hwnd, "cloak");
                    return S_OK;
                case 19: case 20:
                    if (v === 0) return S_OK;
                    throw named("DwmSetWindowAttribute", "DWMWA_USE_IMMERSIVE_DARK_MODE TRUE (a dark frame)");
                case 33:
                    // DWMWCP_DEFAULT, or DWMWCP_DONOTROUND, which is the square frame this host draws.
                    if (v === 0 || v === 1) return S_OK;
                    throw named("DwmSetWindowAttribute", "DWMWA_WINDOW_CORNER_PREFERENCE " + v);
                case 34: case 35: case 36:
                    if (v === 0xffffffff) return S_OK;
                    throw named("DwmSetWindowAttribute", "attribute " + attribute + " (a frame colour) 0x" + v.toString(16));
                case 38:
                    if (v === 0 || v === 1) return S_OK;
                    throw named("DwmSetWindowAttribute", "DWMWA_SYSTEMBACKDROP_TYPE " + v);
                default:
                    throw named("DwmSetWindowAttribute", "attribute " + attribute);
            }
        },
        // DwmExtendFrameIntoClientArea(hwnd, MARGINS*): zero margins leave the frame where it is (S_OK); any other
        // margins draw DWM's frame into the client area, which this host does not, and are a named error.
        "dwmapi!DwmExtendFrameIntoClientArea"(_state, hwnd, margins) {
            hwnd >>>= 0;
            if (!windows.hasWindow(hwnd)) return E_HANDLE;
            if (!fits(margins, 16)) return E_INVALIDARG;
            const values = [0, 4, 8, 12].map(offset => view().getInt32((margins >>> 0) + offset, true));
            if (values.every(value => value === 0)) return S_OK;
            throw named("DwmExtendFrameIntoClientArea", "with margins " + values.join(", "));
        },
        // user32!SetWindowCompositionAttribute (undocumented; WINDOWCOMPOSITIONATTRIBDATA { Attribute, pvData,
        // cbData }), here because it is DWM's: WCA_ACCENT_POLICY (19) with ACCENT_DISABLED (AccentState 0) is the
        // look this host shows (TRUE). Any other attribute or accent (blur, acrylic) is a named error.
        "user32!SetWindowCompositionAttribute"(state, hwnd, data) {
            hwnd >>>= 0;
            if (!windows.hasWindow(hwnd)) { state.system = 1400; return 0; }
            if (!fits(data, 12)) { state.system = 87; return 0; }
            const v = view(), attribute = v.getUint32(data >>> 0, true), pointer = v.getUint32((data >>> 0) + 4, true), size = v.getUint32((data >>> 0) + 8, true);
            if (attribute === 19 && size >= 4 && fits(pointer, 4)) {
                const accent = v.getUint32(pointer, true);
                if (accent === 0) return 1;
                throw named("SetWindowCompositionAttribute", "(user32) with accent state " + accent);
            }
            throw named("SetWindowCompositionAttribute", "(user32) attribute " + attribute);
        },
        "dwmapi!DwmGetWindowAttribute"(_state, hwnd, attribute, out, size) {
            hwnd >>>= 0;
            if (!windows.hasWindow(hwnd)) return E_HANDLE;
            if (attribute === 14) {
                if (size !== 4 || !fits(out, 4)) return E_INVALIDARG;
                view().setUint32(out >>> 0, isCloaked(windows, hwnd) ? 1 : 0, true);
                return S_OK;
            }
            if (attribute === 9) {
                if (size !== 16 || !fits(out, 16)) return E_INVALIDARG;
                const outer = windows.getWindowGeometry(hwnd)?.outer ?? [0, 0, 0, 0];
                // A window with a window region has no invisible margin (measured: the whole window rectangle).
                let margin = windowRegion(windows, hwnd) ? 0 : undrawnFrameMargin(windows.getWindowLong(hwnd, -16, () => {}), windows.getWindowLong(hwnd, -20, () => {}));
                // None either where the client area reaches into it (window-adapter.mjs: the app draws those pixels).
                const client = windows.getWindowGeometry(hwnd)?.client;
                if (margin && client && (client[0] - outer[0] < margin || outer[2] - client[2] < margin || outer[3] - client[3] < margin)) margin = 0;
                const v = view();
                [outer[0] + margin, outer[1], outer[2] - margin, outer[3] - margin].forEach((value, i) => v.setInt32((out >>> 0) + 4 * i, value, true));
                return S_OK;
            }
            throw named("DwmGetWindowAttribute", "attribute " + attribute);
        },
    };
}
