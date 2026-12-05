import { layeredAttributes } from "./window-layered.mjs";
import { isCloaked } from "./dwm-host.mjs";
import { windowRegion } from "./window-region.mjs";
import { sharedWindowSurfaces } from "./window-surfaces.mjs";
import { undrawnFrameMargin } from "./window-frame.mjs";

// The read-only window-manager adapter lane D's presenter consumes (#329, decision 0128). Everything
// comes from the launch's window state; nothing here changes it.
//   topLevelWindows()   top-level HWNDs (WS_CHILD clear, not message-only), topmost first,
//                       shown or hidden
//   windowInfo(hwnd)    { visible, outer, client } with [l, t, r, b] rectangles in the guest's screen
//                       coordinates (device pixels of the launch's virtual display); visible is
//                       IsWindowVisible; frameMargin is the undrawn resize margin of a browser-drawn
//                       frame (window-frame.mjs), which the page shows as transparent. undefined for
//                       a destroyed window.
//   windowSurface(hwnd) the top-level window's backing surface, shared with the client DCs, or
//                       undefined before anything drew to it
//   onTopLevelChange(listener(hwnd, kind)) called synchronously after a top-level create,
//                       destroy, move, size, show, hide or zorder change; returns the unsubscribe
//                       function
export function createWindowManagerAdapter(windows) {
    const surfaces = sharedWindowSurfaces(windows);
    return Object.freeze({
        topLevelWindows: () => windows.zOrder(),
        windowInfo(hwnd) {
            hwnd >>>= 0;
            if (!windows.hasWindow(hwnd)) return undefined;
            const geometry = windows.getWindowGeometry(hwnd);
            const empty = [0, 0, 0, 0];
            // Win32Web: a layered window shows once its attributes are set, with its alpha and colour key, and a
            // cloaked one (DWMWA_CLOAK, dwm-host.mjs) is not composed.
            const layered = layeredAttributes(windows, hwnd);
            const visible = windows.isWindowVisible(hwnd) && (!layered || layered.applied) && !isCloaked(windows, hwnd);
            // The frame's undrawn margin, for a shown window only (a hidden window's frame is never drawn), and
            // none for an UpdateLayeredWindow window, which shows only its content, or for a window with a window
            // region, which shows what its region covers (measured: a KryptonForm with WS_THICKFRAME and a region
            // shows its whole window, and DWMWA_EXTENDED_FRAME_BOUNDS is the whole window rectangle).
            const region = windowRegion(windows, hwnd);
            // Nor where the client area reaches into the margin (an app that makes its whole window client area with
            // WM_NCCALCSIZE and draws its own frame, as DevExpress's RibbonForm does): those pixels are the app's, and
            // Windows shows them (measured against the native RibbonForm).
            const margin = !visible || layered?.content || region ? 0
                : undrawnFrameMargin(windows.getWindowLong(hwnd, -16, () => {}), windows.getWindowLong(hwnd, -20, () => {}));
            const outer = geometry?.outer, inner = geometry?.client;
            const clientReaches = margin && outer && inner &&
                (inner[0] - outer[0] < margin || outer[2] - inner[2] < margin || outer[3] - inner[3] < margin);
            const frameMargin = clientReaches ? 0 : margin;
            return { visible, outer: geometry?.outer ?? empty, client: geometry?.client ?? empty, frameMargin,
                alpha: layered?.alpha ?? null, colorKey: layered?.key ?? null, region };
        },
        // Win32Web: an UpdateLayeredWindow window shows its layered content (window-layered.mjs), not its surface.
        windowSurface: hwnd => !windows.hasWindow(hwnd >>> 0) ? undefined
            : layeredAttributes(windows, hwnd >>> 0)?.content ?? surfaces.windowSurface(hwnd >>> 0),
        onTopLevelChange: listener => windows.onTopLevelChange(listener)
    });
}
