import { caretState } from "./window-caret.mjs";
import { boundingBox, complexity, intersectRegions, offsetRegion, regionsEqual, subtractRegions, unionRegions } from "./gdi-region.mjs";
import { createWindowClipping } from "./window-clipping.mjs";

// Win32 update regions and paint delivery for the launch's guest windows.
//
// Windows keeps one update region per window. It is the union of invalidated
// client rectangles, minus validated ones. WM_PAINT is not a posted message:
// PeekMessageW synthesizes it after no posted message is eligible, and it
// stays retrievable until BeginPaint or ValidateRect empties the region.
// The region is stored exactly, as disjoint rectangles. GetUpdateRect and
// rcPaint report its bounding box, as on Windows, but partial validation
// needs the real shape.
//
// Measured on Windows x86 (Stage 340): InvalidateRect and ValidateRect both
// normalize inverted rectangles. An erase request is kept only when the
// clipped invalid area is non-empty, and emptying the region cancels it.
// PAINTSTRUCT.fErase stays set after a WM_ERASEBKGND that returned zero. It
// is cleared only by a later WM_ERASEBKGND that returns nonzero.
//
// Child windows (Stage 520, recorded with shown windows on a private desktop):
//   - Invalidating a window invalidates its visible children under the area too, unless it has
//     WS_CLIPCHILDREN. A WS_CLIPCHILDREN window's own update region leaves its visible children out.
//     A child invalidated through its parent always erases and repaints its frame (WM_NCPAINT, with
//     1 when the whole window rectangle is invalid and a region handle otherwise), whatever the
//     caller's erase flag.
//   - The update region itself is not clipped by siblings, but BeginPaint's rcPaint and paint DC
//     are (window-clipping.mjs). A window whose invalid part is entirely covered still gets
//     WM_PAINT, with an empty rcPaint and no WM_ERASEBKGND.
//   - WM_PAINT goes to a window before its children, and to children top of the z-order first.
//   - Showing a window, or hiding a child, paints synchronously before WM_WINDOWPOSCHANGED: a shown
//     top-level window gets WM_NCPAINT and WM_ERASEBKGND; a child that appears or disappears
//     invalidates the area it covers (its window rectangle less the higher siblings it clips) in
//     its parent and the parent's other children, and the parent erases it at once. Children are
//     erased in the same pass only below a WS_CLIPCHILDREN parent; otherwise they erase in their
//     own BeginPaint, after the parent painted under them (RDW_ERASENOW's rule).

export const paintImportNames = ["beginPaint", "endPaint", "getUpdateRect", "getUpdateRgn", "validateRect", "scrollWindowEx", "scrollWindow"];

const paintMessage = 0x000f; // WM_PAINT
const eraseBackgroundMessage = 0x0014; // WM_ERASEBKGND
const ncPaintMessage = 0x0085; // WM_NCPAINT
const visibleStyle = 0x10000000; // WS_VISIBLE
const clipChildrenStyle = 0x02000000; // WS_CLIPCHILDREN
const queuePaint = 0x20; // QS_PAINT in the high word of PeekMessage flags
const invalidWindow = 1400, noAccess = 998, notSupported = 50;
const rectBytes = 16, paintStructBytes = 64; // x86 RECT and PAINTSTRUCT

const isEmpty = ([left, top, right, bottom]) => right <= left || bottom <= top;
const copy = region => region.map(rect => [...rect]);

export function createWindowPaint(memory, windows, contexts, setError, gdi) {
    const clipping = createWindowClipping(windows);
    // Paint state lives beside the window table. HWND values are never reused
    // within a launch, so state for a destroyed handle is never consulted again.
    // It is dropped when the queue observes the destruction.
    //   region   the update region in client coordinates
    //   frame    a pending WM_NCPAINT: true for the whole window, or the invalid part of the
    //            window rectangle in screen coordinates; null for none
    const states = new Map();
    let seenDestructions = windows.getDestroyedWindowCount();

    function fail(error) {
        setError(error);
        return 0;
    }

    function stateOf(hwnd) {
        const count = windows.getDestroyedWindowCount();
        if (count !== seenDestructions) {
            seenDestructions = count;
            for (const handle of states.keys()) if (!windows.hasWindow(handle)) states.delete(handle);
        }
        let state = states.get(hwnd);
        if (!state) states.set(hwnd, state = { region: [], frame: null, sendErase: false, eraseUnhandled: false });
        return state;
    }

    function style(hwnd) {
        return windows.getWindowLong(hwnd, -16, () => {});
    }

    function clientBounds(hwnd) {
        const geometry = windows.getWindowGeometry(hwnd);
        if (!geometry) return null;
        const [left, top, right, bottom] = geometry.client;
        return [0, 0, Math.max(0, right - left), Math.max(0, bottom - top)];
    }

    // Client coordinates to screen coordinates and back.
    const toScreen = (hwnd, region) => offsetRegion(region, clipping.client(hwnd)[0], clipping.client(hwnd)[1]);
    const toClient = (hwnd, region) => offsetRegion(region, -clipping.client(hwnd)[0], -clipping.client(hwnd)[1]);

    // The part of an update region (client coordinates) that a paint DC of hwnd reaches.
    const visiblePart = (hwnd, region) => intersectRegions(region, toClient(hwnd, clipping.clientRegion(hwnd)));
    // Whether an erase is sent depends on what ancestors and siblings leave of the update region, not on
    // the window's own clipped children: a shown form wholly covered by its WS_CLIPCHILDREN child still gets
    // WM_ERASEBKGND (Stage 631), while a window clipped away gets none (Stage 520).
    const erasablePart = (hwnd, region) => intersectRegions(region,
        toClient(hwnd, intersectRegions(clipping.windowRegion(hwnd), [clipping.client(hwnd)])));

    function inBounds(pointer, size) {
        const address = pointer >>> 0;
        return address !== 0 && address <= memory.buffer.byteLength - size;
    }

    // Reads a caller RECT and orders its edges as Windows does.
    function readRect(pointer) {
        const view = new DataView(memory.buffer);
        const at = pointer >>> 0;
        const [left, top, right, bottom] = [0, 4, 8, 12].map(offset => view.getInt32(at + offset, true));
        return [Math.min(left, right), Math.min(top, bottom), Math.max(left, right), Math.max(top, bottom)];
    }

    function writeWords(address, values) {
        const view = new DataView(memory.buffer);
        values.forEach((value, index) => view.setInt32(address + index * 4, value, true));
    }

    // Sends WM_ERASEBKGND when an erase is pending. A zero result leaves the
    // background for the application, which BeginPaint reports through fErase.
    function erase(hwnd, state, context) {
        if (!state.sendErase) return;
        state.sendErase = false;
        const result = windows.dispatchWindowMessage(hwnd, eraseBackgroundMessage, context, 0);
        state.eraseUnhandled = (result | 0) === 0;
    }

    // Sends the pending WM_NCPAINT. Windows owns the region it passes and deletes it afterwards.
    function paintFrame(hwnd, state) {
        const frame = state.frame;
        state.frame = null;
        if (frame === true) {
            windows.dispatchWindowMessage(hwnd, ncPaintMessage, 1, 0);
            return;
        }
        const region = contexts.createRegion(frame);
        try {
            windows.dispatchWindowMessage(hwnd, ncPaintMessage, region, 0);
        } finally {
            contexts.deleteRegion(region);
        }
    }

    // Adds a screen-coordinate region to hwnd's update region and, unless hwnd clips its children
    // (or allChildren says otherwise), to its visible children's. frame marks hwnd's window
    // rectangle for WM_NCPAINT; children reached through a parent always erase and repaint their
    // frame.
    // keepClipped (a window being shown, Stage 631) keeps the area of WS_CLIPCHILDREN children in the
    // window's own update region, as Windows' show does; InvalidateRect leaves it out (Stage 520).
    function invalidateTree(hwnd, region, { erase: eraseRequest, frame, allChildren, keepClipped = false, noChildren = false }) {
        if (!windows.isWindowVisible(hwnd)) return;
        const inClient = intersectRegions(region, [clipping.client(hwnd)]);
        const own = keepClipped ? inClient : clipping.excludeClippedChildren(hwnd, inClient);
        const state = stateOf(hwnd);
        if (own.length !== 0) {
            state.region = unionRegions(state.region, toClient(hwnd, own));
            if (eraseRequest) state.sendErase = true;
        }
        if (frame && state.frame !== true) {
            const outer = clipping.outer(hwnd);
            const touched = intersectRegions(region, [outer]);
            if (touched.length !== 0) {
                const pending = unionRegions(state.frame ?? [], touched);
                state.frame = regionsEqual(pending, [outer]) ? true : pending;
            }
        }
        if (noChildren || (!allChildren && (style(hwnd) & clipChildrenStyle) !== 0)) return;
        for (const child of clipping.visibleChildren(hwnd)) {
            const part = intersectRegions(region, [clipping.outer(child)]);
            if (part.length !== 0) invalidateTree(child, part, { erase: true, frame: true, allChildren });
        }
    }

    // Removes a screen-coordinate region from hwnd's update region and from its children's, unless
    // it clips them.
    function validateTree(hwnd, region) {
        const state = stateOf(hwnd);
        state.region = subtractRegions(state.region, toClient(hwnd, region));
        if (state.region.length === 0) state.sendErase = false;
        if ((style(hwnd) & clipChildrenStyle) !== 0) return;
        for (const child of clipping.visibleChildren(hwnd))
            if (states.has(child) && intersectRegions(region, [clipping.outer(child)]).length !== 0) validateTree(child, region);
    }

    // RDW_ERASENOW: the pending WM_NCPAINT and WM_ERASEBKGND of hwnd, then of its children when it
    // clips them (an unclipped parent paints under its children later, so they erase in BeginPaint).
    function paintSynchronously(hwnd) {
        if (!windows.hasWindow(hwnd) || !windows.isWindowVisible(hwnd)) return;
        const state = stateOf(hwnd);
        if (state.frame) paintFrame(hwnd, state);
        if (!windows.hasWindow(hwnd)) return;
        if (state.sendErase && state.region.length !== 0) {
            if (erasablePart(hwnd, state.region).length === 0) state.sendErase = false;
            else {
                const context = contexts.getDC(hwnd, copy(state.region));
                try {
                    erase(hwnd, state, context);
                } finally {
                    contexts.releaseDC(hwnd, context);
                }
            }
        }
        if (windows.hasWindow(hwnd) && (style(hwnd) & clipChildrenStyle) !== 0)
            for (const child of clipping.visibleChildren(hwnd)) paintSynchronously(child);
    }

    // Stage 442/445: a resized shown window is invalidated, with an erase request, and so are its
    // children (Win32Web): a child the old size cut off is uncovered when the window grows, and Windows
    // repaints what it uncovers. Without this the uncovered part of a child kept the new surface's
    // black pixels. The whole window and every child is a superset of what Windows exposes (0134).
    windows.setShownWindowInvalidator?.(hwnd => {
        invalidateRect(hwnd, 0, 1);
        invalidateTree(hwnd, [clipping.outer(hwnd)], { erase: true, frame: false, allChildren: true });
    });

    // Stage 520: window-show.mjs reports windows that appear or disappear on the screen, between
    // WM_WINDOWPOSCHANGING and WM_WINDOWPOSCHANGED.
    windows.setVisibilityPainter?.({
        // Stage 631: an activating show invalidates the window before the activation and paints it
        // after, so the window and its children have update regions when WM_ACTIVATE arrives.
        invalidateShown(hwnd) {
            invalidateTree(hwnd, [clipping.outer(hwnd)], { erase: true, frame: true, allChildren: true, keepClipped: true });
        },
        shown(hwnd, invalidated = false) {
            const whole = [clipping.outer(hwnd)];
            if (!invalidated) invalidateTree(hwnd, whole, { erase: true, frame: true, allChildren: true, keepClipped: true });
            if (!clipping.isChild(hwnd)) {
                paintSynchronously(hwnd);
                return;
            }
            const parent = clipping.parentOf(hwnd);
            invalidateTree(parent, clipping.windowRegion(hwnd), { erase: true, frame: false, allChildren: true });
            paintSynchronously(parent);
        },
        // The area a child about to be hidden covers, or null for a top-level window.
        hiding(hwnd) {
            return clipping.isChild(hwnd) && windows.isWindowVisible(hwnd) ? clipping.windowRegion(hwnd) : null;
        },
        hidden(hwnd, covered) {
            if (!covered) return;
            const parent = clipping.parentOf(hwnd);
            invalidateTree(parent, covered, { erase: true, frame: false, allChildren: true });
            paintSynchronously(parent);
        },
        // A parent repaints the area (screen region) a child left: hidden, or re-parented away (SetParent).
        uncovered(parent, covered) {
            if (!covered || !windows.hasWindow(parent)) return;
            invalidateTree(parent, covered, { erase: true, frame: false, allChildren: true });
            paintSynchronously(parent);
        }
    });

    // Stage 522: UpdateWindow sends WM_PAINT at once, without the queue, to the window and to each of its
    // visible descendants that needs painting, a window before its children and children top of the
    // z-order first (recorded: invalidating only a child, UpdateWindow on its parent paints the child and
    // its own children; on the child, only that subtree).
    function updateWindow(hwnd) {
        const visit = window => {
            const state = states.get(window);
            if (state && needsPaint(window, state)) windows.dispatchWindowMessage(window, paintMessage, 0, 0);
            if (!windows.hasWindow(window)) return;
            for (const child of windows.childWindows(window)) if (windows.isWindowVisible(child)) visit(child);
        };
        visit(hwnd);
    }
    windows.setWindowUpdater?.(updateWindow);

    function invalidateRect(hwnd, rectangle, eraseRequest) {
        hwnd >>>= 0;
        // A null HWND invalidates every desktop window on Windows.
        if (hwnd === 0) return fail(notSupported);
        if (!windows.hasWindow(hwnd)) {
            // Windows x86 reports ERROR_INVALID_WINDOW_HANDLE but returns
            // TRUE for a stale or otherwise invalid non-null HWND.
            setError(invalidWindow);
            return 1;
        }
        const windowStyle = style(hwnd);
        // A window that is not visible through its ancestors has no visible region, so it stays
        // clean and nothing propagates (Stage 420 oracle: a hidden popup and its child).
        if (!windows.isWindowVisible(hwnd)) {
            if (rectangle !== 0 && !inBounds(rectangle, rectBytes)) return fail(noAccess);
            return 1;
        }
        if (rectangle !== 0 && !inBounds(rectangle, rectBytes)) return fail(noAccess);
        // A hidden top-level client stays clean for either erase value.
        // The RECT is borrowed read-only.
        if ((windowStyle & visibleStyle) === 0) return 1;
        const client = clientBounds(hwnd);
        if (!client) return fail(notSupported);
        const added = intersectRegions(rectangle === 0 ? [client] : [readRect(rectangle)], [client]);
        if (added.length === 0) return 1;
        invalidateTree(hwnd, toScreen(hwnd, added), { erase: eraseRequest !== 0, frame: false, allChildren: false });
        return 1;
    }

    // Win32Web: ScrollWindowEx (hwnd, dx, dy, prcScroll, prcClip, hrgnUpdate, prcUpdate, flags). Recorded on Windows 11
    // (a shown window without children, private desktop):
    //   - S, the client area within prcScroll and prcClip (each NULL for the whole client area), is what moves: its
    //     pixels shift by (dx, dy) and only S's own area changes. The exposed part is S less its shifted copy.
    //   - The part of the existing update region within S is copied, shifted by (dx, dy), and added to the region
    //     (the original stays). With SW_INVALIDATE the exposed part is added too, erased when SW_ERASE is given;
    //     nothing is sent synchronously. Without it the update region is left as it was.
    //   - The result is the region type of what was added (NULLREGION for a zero move); prcUpdate gets its
    //     bounding box.
    // Win32Web (documented, not recorded): SW_SCROLLCHILDREN moves every child window that intersects S (all children when
    // prcScroll is NULL) by (dx, dy), after the pixels, through SetWindowPos (WM_WINDOWPOSCHANGING/CHANGED, WM_MOVE), which
    // repaints each moved child and what it uncovers (a superset of what Windows repaints, decision 0134); WinForms'
    // AutoScroll scrolls this way. SW_SMOOTHSCROLL, hrgnUpdate and, without SW_SCROLLCHILDREN, a scroll over visible
    // children are named errors (not recorded).
    function scrollWindowEx(hwnd, dx, dy, scrollPointer, clipPointer, updateRegion, updatePointer, flags) {
        hwnd >>>= 0; dx |= 0; dy |= 0; flags >>>= 0;
        if (!windows.hasWindow(hwnd)) return fail(invalidWindow);
        const scrollChildren = 0x1, invalidate = 0x2, eraseFlag = 0x4;
        if ((flags & ~(scrollChildren | invalidate | eraseFlag)) !== 0)
            throw Error("StandardWasm user32!ScrollWindowEx: flags 0x" + flags.toString(16) + " (SW_SMOOTHSCROLL) are not implemented");
        if ((updateRegion >>> 0) !== 0) throw Error("StandardWasm user32!ScrollWindowEx: an update region handle (hrgnUpdate) is not implemented");
        if (scrollPointer !== 0 && !inBounds(scrollPointer, rectBytes)) return fail(noAccess);
        if (clipPointer !== 0 && !inBounds(clipPointer, rectBytes)) return fail(noAccess);
        const client = clientBounds(hwnd);
        if (!client) return fail(notSupported);
        const area = intersectRegions(intersectRegions([scrollPointer === 0 ? client : readRect(scrollPointer)], [client]),
            [clipPointer === 0 ? client : readRect(clipPointer)]);
        const moved = intersectRegions(offsetRegion(area, dx, dy), area);
        // The children that move with SW_SCROLLCHILDREN: every child with prcScroll NULL, else those intersecting S.
        const carried = [];
        if (flags & scrollChildren) {
            for (const child of [...windows.childWindows(hwnd)]) {
                const g = windows.getWindowGeometry(child)?.outer;
                if (g && (scrollPointer === 0 || intersectRegions(toClient(hwnd, [g]), area).length !== 0)) carried.push(child);
            }
        } else {
            for (const child of clipping.visibleChildren(hwnd)) {
                const g = windows.getWindowGeometry(child)?.outer;
                if (g && intersectRegions(toClient(hwnd, [g]), area).length !== 0)
                    throw Error("StandardWasm user32!ScrollWindowEx: scrolling over a visible child window is not implemented");
            }
        }
        // The pixels: each moved rectangle comes from (dx, dy) back. BitBlt copies within one DC as Windows' ScrollDC does.
        if ((dx !== 0 || dy !== 0) && moved.length !== 0 && windows.isWindowVisible(hwnd)) {
            const context = contexts.getDC(hwnd);
            const gdiState = { memory, system: 0 };
            try {
                // Rectangles in the order that never reads an already overwritten source.
                const ordered = [...moved].sort((a, b) => (dy > 0 ? b[1] - a[1] : a[1] - b[1]) || (dx > 0 ? b[0] - a[0] : a[0] - b[0]));
                for (const [left, top, right, bottom] of ordered)
                    gdi.registry["gdi32!BitBlt"](gdiState, context, left, top, right - left, bottom - top, context, left - dx, top - dy, 0x00cc0020);
            } finally {
                contexts.releaseDC(hwnd, context);
            }
        }
        if (dx !== 0 || dy !== 0) for (const child of carried) if (windows.hasWindow(child)) windows.moveChildBy(child, dx, dy);
        if (!windows.hasWindow(hwnd)) return 0;
        const exposed = dx === 0 && dy === 0 ? [] : subtractRegions(area, moved);
        const state = stateOf(hwnd);
        const shiftedUpdate = dx === 0 && dy === 0 ? [] : offsetRegion(intersectRegions(state.region, area), dx, dy);
        const added = unionRegions(exposed, shiftedUpdate);
        if ((flags & invalidate) !== 0 && added.length !== 0 && windows.isWindowVisible(hwnd) && (style(hwnd) & visibleStyle) !== 0)
            invalidateTree(hwnd, toScreen(hwnd, added), { erase: (flags & eraseFlag) !== 0, frame: false, allChildren: false });
        if (updatePointer !== 0) {
            if (!inBounds(updatePointer, rectBytes)) return fail(noAccess);
            writeWords(updatePointer >>> 0, added.length === 0 ? [0, 0, 0, 0] : boundingBox(added));
        }
        return complexity(added);
    }

    // ScrollWindow(hwnd, dx, dy, lpRect, lpClipRect): ScrollWindowEx with SW_INVALIDATE | SW_ERASE, and SW_SCROLLCHILDREN
    // when lpRect is NULL (documented: with a rectangle, children do not move; Wine's user32). The result is BOOL.
    function scrollWindow(hwnd, dx, dy, scrollPointer, clipPointer) {
        const result = scrollWindowEx(hwnd, dx, dy, scrollPointer, clipPointer, 0, 0, 0x2 | 0x4 | (scrollPointer === 0 ? 0x1 : 0));
        return result ? 1 : 0;
    }

    // Win32Web: RedrawWindow over the same update regions as InvalidateRect and ValidateRect. WinForms'
    // Control.Invalidate(true) and Refresh() use it (RDW_INVALIDATE | RDW_ERASE | RDW_ALLCHILDREN, then
    // UpdateWindow), so a refused call left owner-drawn controls showing their previous state.
    // The rectangle is in client coordinates; with RDW_FRAME and no rectangle the whole window
    // rectangle, frame included, is affected. Children follow InvalidateRect's rule (included unless
    // the window clips them) unless RDW_ALLCHILDREN or RDW_NOCHILDREN says otherwise. RDW_ERASENOW
    // sends the pending WM_NCPAINT and WM_ERASEBKGND at once, RDW_UPDATENOW also WM_PAINT.
    // An update region (hrgnUpdate, client coordinates, documented) takes the rectangle's place; the rectangle is then
    // ignored. TO RECORD: Windows' exact frame and erase bookkeeping for each flag combination; the internal-paint
    // flags are named errors.
    const rdw = { invalidate: 0x1, internalPaint: 0x2, erase: 0x4, validate: 0x8, noInternalPaint: 0x10, noErase: 0x20,
        noChildren: 0x40, allChildren: 0x80, updateNow: 0x100, eraseNow: 0x200, frame: 0x400, noFrame: 0x800 };
    function redrawWindow(hwnd, rectangle, region, flags) {
        hwnd >>>= 0;
        flags >>>= 0;
        // A null HWND redraws the desktop on Windows.
        if (hwnd === 0) return fail(notSupported);
        if (!windows.hasWindow(hwnd)) return fail(invalidWindow);
        if (rectangle !== 0 && !inBounds(rectangle, rectBytes)) return fail(noAccess);
        const regionRects = region !== 0 ? gdi?.regionRects(region) : null;
        if (region !== 0 && !gdi)
            throw Error("StandardWasm: RedrawWindow with an update region handle needs the GDI host.");
        if (regionRects === undefined)
            throw Error("StandardWasm: RedrawWindow with a handle that is not a region (0x" + (region >>> 0).toString(16) + ") is not implemented by this host.");
        if (flags & (rdw.internalPaint | rdw.noInternalPaint))
            throw Error(`StandardWasm: RedrawWindow's internal-paint flags (0x${flags.toString(16)}) are not implemented by this host.`);
        // A window that is not visible through its ancestors stays clean (as InvalidateRect).
        if (!windows.isWindowVisible(hwnd)) return 1;
        const client = clientBounds(hwnd);
        if (!client) return fail(notSupported);
        const whole = rectangle === 0 && regionRects === null;
        const frame = (flags & rdw.frame) !== 0;
        const area = whole && frame ? [clipping.outer(hwnd)]
            : toScreen(hwnd, whole ? [client] : regionRects !== null ? regionRects : [readRect(rectangle)]);
        const noChildren = (flags & rdw.noChildren) !== 0, allChildren = !noChildren && (flags & rdw.allChildren) !== 0;
        if (flags & rdw.invalidate) {
            invalidateTree(hwnd, area, { erase: (flags & rdw.erase) !== 0, frame, allChildren, noChildren });
        } else if (flags & rdw.validate) {
            validateTree(hwnd, area);
            const state = stateOf(hwnd);
            if (flags & rdw.noFrame) state.frame = null;
            if (flags & rdw.noErase) state.sendErase = false;
        }
        if (flags & (rdw.eraseNow | rdw.updateNow)) paintSynchronously(hwnd);
        if (flags & rdw.updateNow) {
            if (noChildren) {
                const state = states.get(hwnd);
                if (state && needsPaint(hwnd, state)) windows.dispatchWindowMessage(hwnd, paintMessage, 0, 0);
            } else updateWindow(hwnd);
        }
        return 1;
    }

    function validateRect(hwnd, rectangle) {
        hwnd >>>= 0;
        // A null HWND makes Windows repaint every window.
        if (hwnd === 0) return fail(notSupported);
        if (!windows.hasWindow(hwnd)) return fail(invalidWindow);
        if (rectangle !== 0 && !inBounds(rectangle, rectBytes)) return fail(noAccess);
        const client = clientBounds(hwnd);
        const cut = rectangle === 0 ? null : readRect(rectangle);
        if (!client) {
            // A window without geometry has nothing but its own region to validate.
            const state = stateOf(hwnd);
            if (cut === null) state.region = [];
            else if (!isEmpty(cut)) state.region = subtractRegions(state.region, [cut]);
            if (state.region.length === 0) state.sendErase = false;
            return 1;
        }
        // The whole client area for NULL; the caller's rectangle otherwise.
        validateTree(hwnd, toScreen(hwnd, cut === null ? [client] : isEmpty(cut) ? [] : [cut]));
        return 1;
    }

    // Win32Web (documented): GetUpdateRgn copies the update region, in client coordinates, into an existing region
    // and answers its complexity (NULLREGION 1, SIMPLEREGION 2, COMPLEXREGION 3; ERROR 0 for a bad handle),
    // erasing first, as GetUpdateRect does, when asked.
    function getUpdateRgn(hwnd, regionHandle, eraseRequest) {
        hwnd >>>= 0;
        if (!windows.hasWindow(hwnd)) return fail(invalidWindow);
        if (!gdi || !gdi.regionRects(regionHandle)) return 0;
        const state = stateOf(hwnd);
        if (state.region.length !== 0 && eraseRequest !== 0 && state.sendErase) {
            const context = contexts.getDC(hwnd);
            try { erase(hwnd, state, context); } finally { contexts.releaseDC(hwnd, context); }
        }
        const rects = stateOf(hwnd).region;
        gdi.setRegionRects(regionHandle, rects);
        return rects.length === 0 ? 1 : rects.length === 1 ? 2 : 3;
    }

    function getUpdateRect(hwnd, rectangle, eraseRequest) {
        hwnd >>>= 0;
        if (!windows.hasWindow(hwnd)) return fail(invalidWindow);
        if (rectangle !== 0 && !inBounds(rectangle, rectBytes)) return fail(noAccess);
        const state = stateOf(hwnd);
        const dirty = state.region.length !== 0;
        if (dirty && eraseRequest !== 0 && state.sendErase) {
            // Windows erases through its own temporary DC, not a paint DC.
            const context = contexts.getDC(hwnd);
            try {
                erase(hwnd, state, context);
            } finally {
                contexts.releaseDC(hwnd, context);
            }
        }
        // A callback may have changed the region or grown memory.
        if (rectangle !== 0) writeWords(rectangle >>> 0, boundingBox(stateOf(hwnd).region));
        return stateOf(hwnd).region.length !== 0 ? 1 : 0;
    }

    function beginPaint(hwnd, paint) {
        hwnd >>>= 0;
        if (!windows.hasWindow(hwnd)) return fail(invalidWindow);
        if (!inBounds(paint, paintStructBytes)) return fail(noAccess);
        let state = stateOf(hwnd);
        // Stage 447: BeginPaint hides the window's caret until EndPaint.
        caretState(windows).paintBegins(hwnd);
        // Stage 520: a pending frame repaint comes first, then the erase.
        if (state.frame) {
            paintFrame(hwnd, state);
            if (!windows.hasWindow(hwnd)) return fail(invalidWindow);
            state = stateOf(hwnd);
        }
        // The paint DC is clipped to the update region (decision 0116 handoff) and to the window's
        // visible region; rcPaint is the bounding box of both.
        const region = copy(state.region);
        const visible = visiblePart(hwnd, region);
        const context = contexts.getDC(hwnd, copy(state.region));
        // BeginPaint takes the update region before it erases, so it validates
        // the window even when the erase callback queries the region.
        const area = boundingBox(visible);
        state.region = [];
        // Nothing of the window shows: Windows sends no WM_ERASEBKGND (Stage 520), unless only its own
        // clipped children cover it (Stage 631).
        if (erasablePart(hwnd, region).length === 0) state.sendErase = false;
        erase(hwnd, state, context);
        const at = paint >>> 0;
        writeWords(at, [context, state.eraseUnhandled ? 1 : 0, ...area, 0, 0]);
        new Uint8Array(memory.buffer, at + 32, 32).fill(0); // rgbReserved
        return context;
    }

    function endPaint(hwnd, paint) {
        hwnd >>>= 0;
        if (!windows.hasWindow(hwnd)) return fail(invalidWindow);
        if (!inBounds(paint, paintStructBytes)) return fail(noAccess);
        const context = new DataView(memory.buffer).getUint32(paint >>> 0, true);
        // A context that does not belong to this window is ignored, as with ReleaseDC.
        contexts.releaseDC(hwnd, context);
        caretState(windows).paintEnds(hwnd);
        return 1;
    }

    // Whether a live, visible window needs WM_PAINT.
    function needsPaint(handle, state) {
        return (state.region.length !== 0 || state.frame !== null) && windows.hasWindow(handle) && windows.isWindowVisible(handle);
    }

    function topLevelOf(hwnd) {
        while (clipping.isChild(hwnd)) hwnd = clipping.parentOf(hwnd);
        return hwnd;
    }

    // Returns the HWND for a synthesized WM_PAINT, or 0. PeekMessageW calls
    // this only after its posted-message search finds nothing.
    function nextPaint(filter, first, last, queueStatus) {
        if (queueStatus !== 0 && (queueStatus & queuePaint) === 0) return 0;
        const allMessages = first === 0 && last === 0;
        if (!allMessages && (paintMessage < first || paintMessage > last)) return 0;
        if (filter === 0xffffffff) return 0; // thread messages only
        const dirty = new Set();
        for (const [handle, state] of states)
            if (needsPaint(handle, state) && (filter === 0 || handle === filter || windows.isWindowChild(filter, handle))) dirty.add(handle);
        if (dirty.size === 0) return 0;
        // Windows delivers paint in z-order: the topmost top-level window with something to paint
        // first, from the tracked z-order (creation puts a window on top, activation reorders).
        const tops = new Set([...dirty].map(topLevelOf));
        const top = windows.zOrder().find(handle => tops.has(handle)) ?? Math.max(...tops);
        // Within a window tree, a window comes before its children, and children top of the
        // z-order first (Stage 520).
        const visit = hwnd => {
            if (dirty.has(hwnd)) return hwnd;
            for (const child of windows.childWindows(hwnd)) {
                const found = visit(child);
                if (found) return found;
            }
            return 0;
        };
        return visit(top);
    }

    // Stage 446: whether any live window has an update region, the queue's QS_PAINT wake bit.
    function paintPending() {
        for (const [handle, state] of states) if (needsPaint(handle, state)) return true;
        return false;
    }

    return {
        imports: { invalidateRect, redrawWindow, validateRect, getUpdateRect, getUpdateRgn, beginPaint, endPaint, scrollWindowEx, scrollWindow },
        nextPaint,
        paintPending
    };
}
