// Worker side of the window-surface presenter (lane D, issue #329, decision 0128).
//
// The guest draws through GDI into one backing surface per top-level window (lane C's
// window-surfaces.mjs, decision 0116). The presenter turns that into messages for the page:
//   { presenter: { scene: [{ hwnd, visible, outer, client }, ...] } }
//       every top-level window, topmost first; rectangles are screen device pixels [l, t, r, b]
//   { presenter: { frame: { hwnd, width, height, pixels } } }
//       a window surface's 32-bpp 0x00RRGGBB pixels, rows top-down; pixels is a transferred
//       ArrayBuffer
// The page side (presenter-page.mjs) shows them. Device pixels stay device pixels end to end:
// the page sizes each canvas in device pixels and scales only its CSS box, so no resampling
// happens anywhere between GDI and the screen.
//
// adapter is the read-only window-manager view lane C3 provides (proposed on #329):
//   topLevelWindows() -> HWNDs, topmost first
//   windowInfo(hwnd) -> { visible, outer, client } | undefined
//   windowSurface(hwnd) -> the window's backing surface | undefined
//   onTopLevelChange(listener) -> calls listener(hwnd, kind) after any top-level change
// post(message, transfer) sends one message to the page (Worker postMessage).
//
// When a frame is sent: a window DC release (EndPaint, ReleaseDC) marks its surface dirty
// (surfaceReleased, wired from gdi-host), and flush() sends the dirty, visible windows. A window that
// becomes visible or changes size is sent in full with the scene that shows it, so the page never
// shows a window without its pixels.

export function createPresenterSource({ adapter, post }) {
    const dirty = new Set();          // surfaces released since the last flush
    let lastScene = "";

    function scene() {
        const windows = [];
        for (const hwnd of adapter.topLevelWindows()) {
            const info = adapter.windowInfo(hwnd);
            if (!info) continue;
            windows.push({ hwnd: hwnd >>> 0, visible: !!info.visible, outer: [...info.outer], client: [...info.client], frameMargin: info.frameMargin ?? 0,
                alpha: info.alpha ?? null, colorKey: info.colorKey ?? null, region: info.region ?? null });
        }
        return windows;
    }

    // partial: the page already shows this surface at its size, so only the part changed since the last frame is sent
    // (surface.takeDirty, gdi-backend-canvas.mjs) as { x, y, w, h }; nothing when nothing changed. A surface without
    // dirty tracking (a layered window's content) is always sent whole.
    function sendFrame(hwnd, partial = false) {
        const surface = adapter.windowSurface(hwnd);
        if (!surface) return;
        const box = surface.takeDirty?.();
        if (partial && surface.takeDirty) {
            if (!box) return;
            const [x, y, right, bottom] = box, w = right - x, h = bottom - y;
            const pixels = surface.read(x, y, w, h);
            post({ presenter: { frame: { hwnd: hwnd >>> 0, width: surface.width, height: surface.height, x, y, w, h, pixels: pixels.buffer,
                alpha: !!surface.alpha } } }, [pixels.buffer]);
            return;
        }
        const pixels = surface.read(0, 0, surface.width, surface.height);
        post({ presenter: { frame: { hwnd: hwnd >>> 0, width: surface.width, height: surface.height, pixels: pixels.buffer, alpha: !!surface.alpha } } },
            [pixels.buffer]);
    }

    // Sends the scene if it changed, preceded by full frames of windows that just became visible or
    // changed size (their surface was replaced or is new to the page).
    let shown = new Map(); // hwnd -> "width x height" of what the page has
    function sync() {
        const windows = scene();
        const key = JSON.stringify(windows);
        for (const window of windows) {
            if (!window.visible) continue;
            const surface = adapter.windowSurface(window.hwnd);
            const size = surface ? surface.width + "x" + surface.height : "";
            if (shown.get(window.hwnd) !== size) { sendFrame(window.hwnd); shown.set(window.hwnd, size); dirty.delete(surface); }
        }
        const alive = new Set(windows.map(window => window.hwnd));
        for (const hwnd of [...shown.keys()]) if (!alive.has(hwnd)) shown.delete(hwnd);
        if (key !== lastScene) { lastScene = key; post({ presenter: { scene: windows } }, []); }
    }

    adapter.onTopLevelChange(() => sync());

    return {
        // gdi-host calls this when a window DC over surface is released.
        surfaceReleased(surface) { dirty.add(surface); },
        // Sends every dirty visible window's pixels, then any scene change.
        flush() {
            if (dirty.size) {
                for (const window of scene()) {
                    if (!window.visible) continue;
                    const surface = adapter.windowSurface(window.hwnd);
                    if (surface && dirty.has(surface)) {
                        sendFrame(window.hwnd, shown.get(window.hwnd) === surface.width + "x" + surface.height);
                        dirty.delete(surface);
                        // The page now has this size; the scene sync below must not resend it.
                        shown.set(window.hwnd, surface.width + "x" + surface.height);
                    }
                }
                dirty.clear();
            }
            sync();
        },
        sync
    };
}
