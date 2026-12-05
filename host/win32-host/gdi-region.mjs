// GDI regions as canonical y-x banded rectangle lists (lane D, issue #330).
//
// A region is an array of [left, top, right, bottom] rectangles in device coordinates, with
// exclusive right and bottom edges as in Win32. The canonical form is the one GDI itself keeps:
// rectangles sorted by band (top), then by left; every rectangle in a band shares its top and
// bottom; touching rectangles in a band are merged; and vertically adjacent bands with identical
// x spans are merged. Two regions cover the same pixels exactly when their canonical lists are
// equal, which is what EqualRgn and the complexity results (NULLREGION, SIMPLEREGION,
// COMPLEXREGION) rely on.

export const nullRegion = 1, simpleRegion = 2, complexRegion = 3;

export const isEmptyRect = ([left, top, right, bottom]) => right <= left || bottom <= top;

// Orders a rectangle's edges as SetRectRgn and CreateRectRgn do. An empty result is no region.
export function rectRegion(left, top, right, bottom) {
    const rect = [Math.min(left, right), Math.min(top, bottom), Math.max(left, right), Math.max(top, bottom)];
    return isEmptyRect(rect) ? [] : [rect];
}

export function complexity(region) {
    return region.length === 0 ? nullRegion : region.length === 1 ? simpleRegion : complexRegion;
}

export function boundingBox(region) {
    if (region.length === 0) return [0, 0, 0, 0];
    let [left, top, right, bottom] = region[0];
    for (const rect of region) {
        left = Math.min(left, rect[0]); top = Math.min(top, rect[1]);
        right = Math.max(right, rect[2]); bottom = Math.max(bottom, rect[3]);
    }
    return [left, top, right, bottom];
}

// The x spans a canonical region covers within the band [top, bottom).
function spansIn(region, top, bottom) {
    const spans = [];
    for (const [left, rectTop, right, rectBottom] of region)
        if (rectTop <= top && rectBottom >= bottom) spans.push([left, right]);
    return spans;
}

const covers = (spans, x) => spans.some(([left, right]) => left <= x && x < right);

// Combines two regions with a per-pixel predicate on (inFirst, inSecond). Works band by band:
// within a band each input covers fixed x spans, so the predicate only changes at span edges.
export function combine(first, second, keep) {
    const edges = [...new Set([...first, ...second].flatMap(rect => [rect[1], rect[3]]))].sort((a, b) => a - b);
    const bands = [];
    for (let i = 0; i + 1 < edges.length; i++) {
        const top = edges[i], bottom = edges[i + 1];
        const a = spansIn(first, top, bottom), b = spansIn(second, top, bottom);
        const xs = [...new Set([...a, ...b].flat())].sort((p, q) => p - q);
        const spans = [];
        for (let j = 0; j + 1 < xs.length; j++) {
            if (!keep(covers(a, xs[j]), covers(b, xs[j]))) continue;
            const last = spans.at(-1);
            if (last && last[1] === xs[j]) last[1] = xs[j + 1];
            else spans.push([xs[j], xs[j + 1]]);
        }
        if (spans.length === 0) continue;
        const previous = bands.at(-1);
        // Merge with the band above when it touches and has the same spans.
        if (previous && previous.bottom === top && previous.spans.length === spans.length &&
            previous.spans.every((span, k) => span[0] === spans[k][0] && span[1] === spans[k][1])) previous.bottom = bottom;
        else bands.push({ top, bottom, spans });
    }
    return bands.flatMap(({ top, bottom, spans }) => spans.map(([left, right]) => [left, top, right, bottom]));
}

export const intersectRegions = (a, b) => combine(a, b, (x, y) => x && y);
export const unionRegions = (a, b) => combine(a, b, (x, y) => x || y);
export const xorRegions = (a, b) => combine(a, b, (x, y) => x !== y);
export const subtractRegions = (a, b) => combine(a, b, (x, y) => x && !y);

export const offsetRegion = (region, dx, dy) => region.map(([l, t, r, b]) => [l + dx, t + dy, r + dx, b + dy]);

export const regionContains = (region, x, y) => region.some(([l, t, r, b]) => l <= x && x < r && t <= y && y < b);

export function regionsEqual(a, b) {
    return a.length === b.length && a.every((rect, i) => rect.every((edge, k) => edge === b[i][k]));
}

// The parts of a rectangle the region covers, as disjoint rectangles in band order.
export function clipRect(rect, region) {
    return isEmptyRect(rect) ? [] : intersectRegions([rect], region);
}
