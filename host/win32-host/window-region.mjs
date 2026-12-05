// Win32Web: window regions (SetWindowRgn / GetWindowRgn), as custom-chrome forms use them for rounded or shaped
// top-level windows (Krypton's KryptonForm).
//
// Documented Windows behaviour (not recorded here):
//   - SetWindowRgn(hwnd, hrgn, bRedraw): the window's region becomes hrgn, in window coordinates (relative to the
//     window rectangle's top-left); the system owns hrgn afterwards and deletes it, so the app must not use it
//     again. A NULL hrgn removes the region. Returns nonzero; an invalid window fails (ERROR_INVALID_WINDOW_HANDLE).
//   - Outside its region a window is neither drawn nor hit (the mouse reaches what is behind it).
//   - GetWindowRgn(hwnd, hrgn) copies the region into hrgn and returns its type (SIMPLEREGION 2, COMPLEXREGION 3,
//     NULLREGION 1), or ERROR (0) when the window has no region.
// The presenter clips a composed top-level window to the region; hit testing skips a window outside it. A child's
// region clips it among its siblings and its parent (window-clipping.mjs); setting one on a shown child repaints a
// superset, its parent under its rectangle and then the child (decision 0134).

const invalidWindow = 1400, invalidParameter = 87, childStyle = 0x40000000;

// The window's region rectangles in window coordinates, or null when it has none.
export function windowRegion(windows, hwnd) {
    return windows.getWindowAttributes(hwnd >>> 0)?.windowRegion ?? null;
}

// Whether a screen point is outside a top-level window's region (so the mouse passes through there).
export function outsideWindowRegion(windows, hwnd, outer, x, y) {
    const rects = windowRegion(windows, hwnd);
    if (!rects) return false;
    const px = x - outer[0], py = y - outer[1];
    return !rects.some(([l, t, r, b]) => px >= l && px < r && py >= t && py < b);
}

export function createWindowRegions(windows, { gdi, registry }) {
    return {
        "user32!SetWindowRgn"(state, hwnd, hrgn, _redraw) {
            hwnd >>>= 0;
            if (!windows.hasWindow(hwnd)) { state.system = invalidWindow; return 0; }
            let rects = null;
            if ((hrgn >>> 0) !== 0) {
                rects = gdi.regionRects(hrgn);
                if (!rects) { state.system = invalidParameter; return 0; }
                // The system owns the region now and deletes it.
                registry["gdi32!DeleteObject"](state, hrgn);
            }
            windows.getWindowAttributes(hwnd).windowRegion = rects;
            windows.notifyTopLevelChange(hwnd, "region");
            if ((windows.getWindowLong(hwnd, -16, () => {}) & childStyle) !== 0 && windows.isWindowVisible(hwnd) && _redraw) {
                const outer = windows.getWindowGeometry(hwnd)?.outer;
                if (outer) windows.visibilityPainter?.()?.hidden(hwnd, [outer]);
                if (windows.hasWindow(hwnd)) windows.invalidateShownWindow(hwnd);
            }
            return 1;
        },
        "user32!GetWindowRgn"(state, hwnd, hrgn) {
            hwnd >>>= 0;
            if (!windows.hasWindow(hwnd)) { state.system = invalidWindow; return 0; }
            const rects = windowRegion(windows, hwnd);
            if (!rects || !gdi.regionRects(hrgn)) return 0;
            const make = registry["gdi32!CreateRectRgn"], combine = registry["gdi32!CombineRgn"], remove = registry["gdi32!DeleteObject"];
            const empty = make(state, 0, 0, 0, 0);
            combine(state, hrgn, empty, empty, 5); // RGN_COPY: hrgn becomes empty
            remove(state, empty);
            for (const [l, t, r, b] of rects) {
                const piece = make(state, l, t, r, b);
                combine(state, hrgn, hrgn, piece, 2); // RGN_OR
                remove(state, piece);
            }
            return rects.length === 0 ? 1 : rects.length === 1 ? 2 : 3;
        },
    };
}
