import { intersectRegions, offsetRegion, subtractRegions } from "./gdi-region.mjs";

// Stage 520 (#329 lane C3): which parts of the screen a window may draw on, in screen coordinates.
// Window rectangles are stored in screen coordinates for children too (window-geometry.mjs), so every
// region here is a gdi-region.mjs rectangle list on one coordinate system.
//
// Measured on Windows x86 with shown windows on a private desktop (Stage 520 oracle):
//   - A child is clipped to its parent's client area, and that to the grandparent's, up the chain.
//   - WS_CLIPSIBLINGS on a window (or an ancestor) removes the visible siblings above it in the
//     z-order. Without it, a window draws over its siblings, which is why a lower sibling that
//     paints later covers a higher one there.
//   - WS_CLIPCHILDREN removes the window's visible children from its own client DC and from its own
//     update region; without it, the parent paints under them and they paint again afterwards.
//   - CS_PARENTDC (BUTTON and STATIC have it) gives a child's DC its parent's client area, without
//     the child's own sibling clipping, as GetDCEx's DCX_PARENTCLIP describes.
// Top-level windows each have their own surface (window-surfaces.mjs), so overlap between top-level
// windows is the presenter's concern, not a clip here.

const childStyle = 0x40000000, visibleStyle = 0x10000000;
const clipSiblingsStyle = 0x04000000, clipChildrenStyle = 0x02000000;
const parentDCClassStyle = 0x0080;

export function createWindowClipping(windows) {
    const style = hwnd => windows.getWindowLong(hwnd, -16, () => {});
    const isChild = hwnd => (style(hwnd) & childStyle) !== 0;
    const parentOf = hwnd => windows.getWindowAttributes(hwnd).parent >>> 0;
    const hasVisibleStyle = hwnd => (style(hwnd) & visibleStyle) !== 0;
    const outer = hwnd => windows.getWindowGeometry(hwnd)?.outer ?? [0, 0, 0, 0];
    const client = hwnd => windows.getWindowGeometry(hwnd)?.client ?? [0, 0, 0, 0];

    // Win32Web: a window's shape on the screen: its window rectangle, or its window region there (SetWindowRgn,
    // window-region.mjs) within it. A window region clips the window and, as a parent's, its children (documented).
    function shape(hwnd) {
        const rect = outer(hwnd);
        const region = windows.getWindowAttributes(hwnd)?.windowRegion;
        return region ? intersectRegions(offsetRegion(region, rect[0], rect[1]), [rect]) : [rect];
    }

    // The visible children of hwnd, top of the sibling z-order first.
    const visibleChildren = hwnd => windows.childWindows(hwnd).filter(hasVisibleStyle);

    // The part of hwnd's window rectangle that its ancestors and (WS_CLIPSIBLINGS) higher siblings
    // leave visible, at every level of the chain.
    // siblings (GetDCEx's DCX_CLIPSIBLINGS) replaces hwnd's own WS_CLIPSIBLINGS when given; ancestors keep theirs.
    function windowRegion(hwnd, siblings) {
        let region = shape(hwnd);
        for (let current = hwnd; isChild(current);) {
            const parent = parentOf(current);
            const clipsSiblings = current === hwnd && siblings !== undefined ? siblings : (style(current) & clipSiblingsStyle) !== 0;
            if (clipsSiblings)
                for (const sibling of windows.childWindows(parent)) {
                    if (sibling === current) break;
                    if (hasVisibleStyle(sibling)) region = subtractRegions(region, shape(sibling));
                }
            region = intersectRegions(region, [client(parent)]);
            if (windows.getWindowAttributes(parent)?.windowRegion) region = intersectRegions(region, shape(parent));
            current = parent;
        }
        return region;
    }

    // The part of the screen a client DC of hwnd reaches: its client area, clipped as above, or its
    // parent's for a CS_PARENTDC class.
    // Win32Web: { children, siblings } (GetDCEx without DCX_USESTYLE) say whether hwnd's own children and
    // siblings are clipped, instead of its WS_CLIPCHILDREN and WS_CLIPSIBLINGS styles (documented).
    function clientRegion(hwnd, { children, siblings } = {}) {
        const parentDC = isChild(hwnd) && ((windows.getWindowAttributes(hwnd)?.classStyle ?? 0) & parentDCClassStyle) !== 0;
        if (parentDC && children === undefined) {
            const parent = parentOf(hwnd);
            return intersectRegions(windowRegion(parent), [client(parent)]);
        }
        return excludeClippedChildren(hwnd, intersectRegions(windowRegion(hwnd, siblings), [client(hwnd)]), children);
    }

    // Removes hwnd's visible children from a region when hwnd has WS_CLIPCHILDREN (or when `clip` says so).
    function excludeClippedChildren(hwnd, region, clip) {
        if (!(clip ?? (style(hwnd) & clipChildrenStyle) !== 0)) return region;
        for (const child of visibleChildren(hwnd)) region = subtractRegions(region, shape(child));
        return region;
    }

    return { windowRegion, clientRegion, excludeClippedChildren, visibleChildren, outer, client, isChild, parentOf, shape };
}
