import { createCanvasBackend } from "./gdi-backend-canvas.mjs";
import { intersectRegions, offsetRegion, subtractRegions } from "./gdi-region.mjs";
import { createWindowClipping } from "./window-clipping.mjs";

// Lane C's half of the decision 0116 window-DC handoff (#329). Lane D's gdi-host owns every HDC;
// lane C resolves an HWND (and, for BeginPaint, its update region) into the three values
// gdi.acquireWindowDC takes:
//   surface  the backing surface of the window's top-level ancestor, sized to its window
//            rectangle. Child windows draw into it through their origin, as on Windows without
//            per-child redirection.
//   origin   the window's client top-left within that surface
//   visible  the drawable region in DC (client) coordinates: empty for a window that is not
//            visible, as Windows reports NULLREGION for a hidden window's DC (Stage 420 oracle);
//            otherwise the client area as window-clipping.mjs clips it (ancestors, WS_CLIPSIBLINGS,
//            WS_CLIPCHILDREN, CS_PARENTDC; Stage 520), intersected with the update region for
//            BeginPaint.

const childStyle = 0x40000000;

const shared = new WeakMap();

// The launch's one set of window surfaces, so the client DCs (display-context.mjs), lane D's presenter
// (decision 0128, window-adapter.mjs) and the browser-drawn frame (window-frame.mjs, Stage 443) use
// the same pixels.
export function sharedWindowSurfaces(windows) {
    let surfaces = shared.get(windows);
    if (!surfaces) shared.set(windows, surfaces = createWindowSurfaces(windows));
    return surfaces;
}

export function createWindowSurfaces(windows, backend = createCanvasBackend()) {
    const surfaces = new Map();
    const clipping = createWindowClipping(windows);
    let screen;

    const style = hwnd => windows.getWindowLong(hwnd, -16, () => {});
    function topLevel(hwnd) {
        while ((style(hwnd) & childStyle) !== 0) hwnd = windows.getWindowAttributes(hwnd).parent >>> 0;
        return hwnd;
    }

    // One surface per top-level window, replaced (keeping the overlapping pixels) when its size
    // changes.
    function surfaceOf(top, width, height) {
        let surface = surfaces.get(top);
        if (surface && surface.width === width && surface.height === height) return surface;
        const next = backend.createSurface(Math.max(1, width), Math.max(1, height));
        if (surface) {
            const w = Math.min(surface.width, next.width), h = Math.min(surface.height, next.height);
            next.write(0, 0, w, h, surface.read(0, 0, w, h));
        }
        surfaces.set(top, next);
        return next;
    }

    function screenDC() {
        // GetDC(NULL): the virtual screen, as SIMPLEREGION of its size.
        const width = Math.max(1, globalThis.screen?.width || 1024), height = Math.max(1, globalThis.screen?.height || 768);
        if (!screen || screen.width !== width || screen.height !== height) screen = backend.createSurface(width, height);
        return { surface: screen, origin: [0, 0], visible: [[0, 0, width, height]], screen: [0, 0] };
    }

    return {
        // The acquireWindowDC arguments for a client-area DC of hwnd. clip, when given, is the
        // update region in client coordinates.
        clientDC(hwnd, clip, clipping_ = undefined) {
            hwnd >>>= 0;
            if (hwnd === 0) return screenDC();
            const top = topLevel(hwnd);
            const topGeometry = windows.getWindowGeometry(top), geometry = windows.getWindowGeometry(hwnd);
            const shown = windows.isWindowVisible(hwnd);
            if (!topGeometry || !geometry) {
                if (shown) throw Error("StandardWasm: a visible window without geometry has no device context surface");
                return { surface: surfaceOf(top, 1, 1), origin: [0, 0], visible: [], screen: [0, 0] };
            }
            const [outerLeft, outerTop, outerRight, outerBottom] = topGeometry.outer;
            const [left, topEdge] = geometry.client;
            const surface = surfaceOf(top, outerRight - outerLeft, outerBottom - outerTop);
            const origin = [left - outerLeft, topEdge - outerTop];
            // Win32Web: screen is the DC's device origin on the screen (GetRandomRgn's SYSRGN is in screen coordinates).
            const screen = [left, topEdge];
            if (!shown) return { surface, origin, visible: [], screen };
            let visible = offsetRegion(clipping.clientRegion(hwnd, clipping_), -left, -topEdge);
            if (clip) visible = intersectRegions(visible, clip);
            // What a blit reads from this DC (Stage 631): Windows reads the screen, unclipped by the DC's
            // visible region, so pixels under clipped children are the children's. Children paint into
            // their top-level's surface, so that is the whole client rectangle on this surface.
            const [, , right, bottom] = geometry.client;
            const readable = [[0, 0, right - left, bottom - topEdge]];
            return { surface, origin, visible, readable, screen };
        },
        // Stage 443: a DC over a top-level window's non-client area (the window rectangle minus the
        // client) in window coordinates, or null for a window that is not visible.
        frameDC(hwnd) {
            hwnd >>>= 0;
            if ((style(hwnd) & childStyle) !== 0) throw Error("StandardWasm: a frame DC for a child window is not implemented by this host");
            const geometry = windows.getWindowGeometry(hwnd);
            if (!geometry || !windows.isWindowVisible(hwnd)) return null;
            const [left, top, right, bottom] = geometry.outer;
            const width = right - left, height = bottom - top;
            const surface = surfaceOf(hwnd, width, height);
            const [cl, ct, cr, cb] = geometry.client.map((value, index) => value - (index % 2 === 0 ? left : top));
            const visible = [[0, 0, width, ct], [0, ct, cl, cb], [cr, ct, width, cb], [0, cb, width, height]]
                .filter(([x0, y0, x1, y1]) => x0 < x1 && y0 < y1);
            return { surface, origin: [0, 0], visible, screen: [left, top] };
        },
        // Win32Web: GetWindowDC, a DC over a whole window (non-client and client area) in window coordinates
        // (documented); the client part is clipped as a client DC is (window-clipping.mjs: siblings, and children
        // under WS_CLIPCHILDREN). Empty for a window that is not visible.
        wholeWindowDC(hwnd) {
            hwnd >>>= 0;
            const top = topLevel(hwnd);
            const topGeometry = windows.getWindowGeometry(top), geometry = windows.getWindowGeometry(hwnd);
            if (!topGeometry || !geometry) throw Error("StandardWasm: a window DC for a window without geometry is not implemented");
            const [outerLeft, outerTop, outerRight, outerBottom] = topGeometry.outer;
            const surface = surfaceOf(top, outerRight - outerLeft, outerBottom - outerTop);
            const [left, topEdge] = geometry.outer;
            const origin = [left - outerLeft, topEdge - outerTop];
            if (!windows.isWindowVisible(hwnd)) return { surface, origin, visible: [], screen: [left, topEdge] };
            const frame = subtractRegions(clipping.windowRegion(hwnd), [geometry.client]);
            const whole = [...frame, ...clipping.clientRegion(hwnd)];
            return { surface, origin, visible: offsetRegion(whole, -left, -topEdge), screen: [left, topEdge] };
        },
        // Stage 521: a DC over a child window's non-client area (its window rectangle less its client
        // area, clipped as window-clipping.mjs clips the window) in window coordinates, for WM_NCPAINT
        // (EDIT's themed border). Empty for a window that is not visible.
        childFrameDC(hwnd) {
            hwnd >>>= 0;
            // Win32Web: also an edge-only popup's frame (its own surface, origin 0).
            if ((style(hwnd) & childStyle) === 0 && (style(hwnd) & 0x80000000) === 0) throw Error("StandardWasm: childFrameDC is for child windows and popups");
            const top = topLevel(hwnd);
            const topGeometry = windows.getWindowGeometry(top), geometry = windows.getWindowGeometry(hwnd);
            if (!topGeometry || !geometry) throw Error("StandardWasm: a window DC for a window without geometry is not implemented");
            const [outerLeft, outerTop, outerRight, outerBottom] = topGeometry.outer;
            const surface = surfaceOf(top, outerRight - outerLeft, outerBottom - outerTop);
            const [left, topEdge] = geometry.outer;
            const origin = [left - outerLeft, topEdge - outerTop];
            if (!windows.isWindowVisible(hwnd)) return { surface, origin, visible: [], screen: [left, topEdge] };
            const frame = subtractRegions(clipping.windowRegion(hwnd), [geometry.client]);
            return { surface, origin, visible: offsetRegion(frame, -left, -topEdge), screen: [left, topEdge] };
        },
        // The backing surface of a top-level window, for lane D's presenter.
        windowSurface(hwnd) {
            return surfaces.get(topLevel(hwnd >>> 0));
        }
    };
}
