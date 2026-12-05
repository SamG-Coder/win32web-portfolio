import { sharedWindowSurfaces } from "./window-surfaces.mjs";

export const displayContextImportNames = ["getDC", "getDCEx", "getWindowDC", "releaseDC", "getDeviceCaps"];

const bitsPixel = 12, planes = 14, logPixelsX = 88, logPixelsY = 90;
let nextContext = 0x40000000;

export function browserDisplayCapabilities() {
    const ratio = globalThis.devicePixelRatio;
    const colorDepth = globalThis.screen?.colorDepth;
    // The guest sees a single logical display. CSS pixels have a 96-DPI
    // reference, and the browser exposes the scale and color depth separately.
    if (!Number.isFinite(ratio) || ratio <= 0 || !Number.isInteger(colorDepth) || colorDepth <= 0)
        return undefined;
    const dpi = Math.max(1, Math.round(96 * ratio));
    return { [bitsPixel]: colorDepth, [planes]: 1, [logPixelsX]: dpi, [logPixelsY]: dpi };
}

// gdi is lane D's gdi-host (decision 0116). With it, every window DC is a real GDI DC that lane D
// mints, over the surface and visible region window-surfaces.mjs resolves. Without it (a launch
// that imports no GDI entry), handles are opaque tokens for GetDeviceCaps only.
export function createDisplayContexts(windows, windowClassStyle, capabilities, gdi) {
    const contexts = new Map();
    const privateContexts = new Map(); // hwnd -> its CS_OWNDC DC
    const surfaces = gdi && sharedWindowSurfaces(windows);
    return {
        // clip is the update region in client coordinates (BeginPaint), or undefined.
        getDC(hwnd, clip, clipping) {
            hwnd >>>= 0;
            if (hwnd !== 0 && !windows.hasWindow(hwnd)) return 0;
            const classStyle = windowClassStyle(hwnd);
            // CS_CLASSDC: one DC shared by every window of the class. Not implemented.
            if ((classStyle & 0x40) !== 0)
                throw Error("StandardWasm GetDC does not support class device contexts (CS_CLASSDC).");
            // Win32Web: CS_OWNDC, a private DC. Every GetDC and BeginPaint returns the window's one DC, whose
            // GDI state (selected objects, modes, origin) persists; ReleaseDC does not free it. It is
            // pointed at the window's surface and visible region (with BeginPaint's update region) each time.
            if ((classStyle & 0x20) !== 0 && hwnd !== 0 && gdi) {
                const target = surfaces.clientDC(hwnd, clip);
                let handle = privateContexts.get(hwnd);
                if (handle !== undefined && gdi.retargetWindowDC) gdi.retargetWindowDC(handle, target);
                else { handle = gdi.acquireWindowDC(target) >>> 0; privateContexts.set(hwnd, handle); }
                contexts.set(handle, hwnd);
                return handle;
            }
            let handle;
            if (gdi) handle = gdi.acquireWindowDC(surfaces.clientDC(hwnd, clip, clipping)) >>> 0;
            else {
                if (nextContext > 0x7fffffff) throw new RangeError("Win32 display context handles are exhausted.");
                handle = nextContext++;
            }
            contexts.set(handle, hwnd);
            return handle;
        },
        // Win32Web: GetDCEx (documented). Every DC the host makes is a cache DC, and the launch has no
        // LockWindowUpdate, so DCX_CACHE, DCX_LOCKWINDOWUPDATE and DCX_NORESETATTRS change nothing. DCX_USESTYLE
        // clips as the window's WS_CLIPCHILDREN / WS_CLIPSIBLINGS say (GetDC's DC); without it only DCX_CLIPCHILDREN
        // and DCX_CLIPSIBLINGS clip the window's children and siblings, so a DC can draw over them (WinForms draws
        // its splitter feedback that way). DCX_WINDOW on a child gives GetWindowDC's DC. Clip regions
        // (DCX_INTERSECTRGN, DCX_EXCLUDERGN) and DCX_PARENTCLIP are named errors; DCX_WINDOW on a top-level
        // window is GetWindowDC's whole-window DC.
        getDCEx(hwnd, region, flags) {
            hwnd >>>= 0;
            flags >>>= 0;
            const DCX_WINDOW = 0x1, DCX_CLIPCHILDREN = 0x8, DCX_CLIPSIBLINGS = 0x10, DCX_PARENTCLIP = 0x20, DCX_USESTYLE = 0x10000;
            const known = 0x1 | 0x2 | 0x4 | 0x8 | 0x10 | 0x20 | 0x40 | 0x80 | 0x400 | 0x10000 | 0x100000 | 0x200000;
            if (flags & ~known) throw Error(`StandardWasm user32!GetDCEx flags 0x${flags.toString(16)} are not implemented`);
            if (flags & (0x40 | 0x80)) throw Error("StandardWasm user32!GetDCEx with a clip region (DCX_INTERSECTRGN, DCX_EXCLUDERGN) is not implemented");
            if (flags & DCX_PARENTCLIP) throw Error("StandardWasm user32!GetDCEx with DCX_PARENTCLIP is not implemented");
            if (hwnd !== 0 && !windows.hasWindow(hwnd)) return 0;
            if (hwnd !== 0 && (flags & DCX_WINDOW)) {
                // A top-level window's whole-window DC is GetWindowDC's (documented).
                if (!(windows.getWindowLong(hwnd, -16, () => {}) & 0x40000000)) return this.getWholeWindowDC(hwnd);
                return this.getWindowDC(hwnd);
            }
            if (hwnd === 0 || (flags & DCX_USESTYLE)) return this.getDC(hwnd);
            return this.getDC(hwnd, undefined, { children: (flags & DCX_CLIPCHILDREN) !== 0, siblings: (flags & DCX_CLIPSIBLINGS) !== 0 });
        },
        // Stage 521: a DC over a child window's non-client area (window coordinates), released with
        // releaseDC. 0 without the GDI host.
        getWindowDC(hwnd) {
            hwnd >>>= 0;
            if (!gdi || !windows.hasWindow(hwnd)) return 0;
            const handle = gdi.acquireWindowDC(surfaces.childFrameDC(hwnd)) >>> 0;
            contexts.set(handle, hwnd);
            return handle;
        },
        // Win32Web: user32!GetWindowDC, a DC over the whole window (window-surfaces.mjs wholeWindowDC), released
        // with ReleaseDC. 0 for a window that does not exist (Windows: NULL).
        getWholeWindowDC(hwnd) {
            hwnd >>>= 0;
            if (!windows.hasWindow(hwnd)) return 0;
            if (!gdi) throw Error("StandardWasm: GetWindowDC needs the GDI host, which this launch did not create");
            const handle = gdi.acquireWindowDC(surfaces.wholeWindowDC(hwnd)) >>> 0;
            contexts.set(handle, hwnd);
            return handle;
        },
        releaseDC(hwnd, handle) {
            if (contexts.get(handle >>> 0) !== (hwnd >>> 0)) return 0;
            // A private DC stays the window's (ReleaseDC succeeds and does nothing, as on Windows); its
            // drawing is presented as a released DC's is. A destroyed window's private DC is freed.
            if (privateContexts.get(hwnd >>> 0) === (handle >>> 0)) {
                if (windows.hasWindow(hwnd >>> 0)) { gdi.windowDCDone(handle >>> 0); return 1; }
                privateContexts.delete(hwnd >>> 0);
            }
            contexts.delete(handle >>> 0);
            // A released common DC loses its state and its handle stops working, as on Windows.
            if (gdi) gdi.releaseWindowDC(handle >>> 0);
            return 1;
        },
        windowSurface: hwnd => surfaces?.windowSurface(hwnd),
        // Stage 520: a GDI region handle over screen-coordinate rectangles, for the region
        // WM_NCPAINT carries, and its release once the message returns.
        createRegion(rects) {
            if (!gdi) throw Error("StandardWasm: WM_NCPAINT with a partial frame region needs the GDI host");
            const entry = name => gdi.registry["gdi32!" + name];
            const region = entry("CreateRectRgn")({}, 0, 0, 0, 0);
            for (const rect of rects) {
                const part = entry("CreateRectRgn")({}, ...rect);
                entry("CombineRgn")({}, region, region, part, 2); // RGN_OR
                entry("DeleteObject")({}, part);
            }
            return region;
        },
        deleteRegion(region) {
            gdi.registry["gdi32!DeleteObject"]({}, region);
        },
        getDeviceCaps(handle, selector) {
            if (!contexts.has(handle >>> 0)) return 0;
            const profile = capabilities ?? browserDisplayCapabilities();
            const value = profile?.[selector | 0];
            if (!Number.isInteger(value) || value < -0x80000000 || value > 0x7fffffff)
                throw Error(`StandardWasm GetDeviceCaps has no display capability for selector ${selector | 0}.`);
            return value;
        }
    };
}
