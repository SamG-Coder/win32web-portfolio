// GDI+ geometry and rasterization for the browser host (lane D2 of #329, decision 0135).
//
// gdiplus-host.mjs owns the flat API: handles, graphics state, transforms, regions and status
// codes. This module turns device-space geometry into coverage masks and composites them onto a
// lane D surface (decision 0116), so the pixel rules live in one place. The rules below were
// measured on Windows 11 x86 GDI+ (10.0.26300), drawing into 32-bpp memory DCs. The Stage
// 450/451 oracles check them.
//
// - **Sample points.** With PixelOffsetMode None/Default/HighSpeed, pixel (x, y) is sampled at
//   the integer point (x, y). Half/HighQuality samples at (x + 0.5, y + 0.5). The host applies
//   the latter by shifting the geometry by -0.5.
// - **Precision.** Aliased fills round device coordinates to 28.4 fixed point (an edge at
//   17.007 is 17). Antialiased fills keep 28.4 precision in the oversampled grid, so 1/128 pixel
//   across and 1/64 down: an edge at 22.9 still covers the sample at 22.875.
// - **Curves.** Beziers flatten to chords in device space: within 1/4 pixel for aliased drawing,
//   where a finer flattening would put chord vertices on a curve's extreme rows and admit pixels
//   GDI+ leaves out, and within 1/2 pixel for antialiased drawing, the flatness that came closest
//   to GDI+'s coverage. GDI+'s own flattener isn't reproduced, so curves have a measured
//   tolerance (decision 0135).
// - **Aliased fills.** A sample is inside when left <= x < right on its scanline, the edges being
//   the polygon's crossings of that scanline. A crossing counts on [ymin, ymax) of its edge.
//   Fill modes are alternate (even-odd) and winding (nonzero).
// - **Antialiased fills.** Each pixel has an 8 x 4 sample grid at x - 1/2 + i/8 and
//   y - 1/2 + j/4, with the same inclusion rule. Coverage is 8 x the sample count, from 0
//   to 256.
// - **Thin lines.** Pens no wider than one device pixel, aliased, cover every major coordinate
//   in [ceil(a0), floor(a1)], so both integer endpoints are included and a zero-length line draws
//   nothing. Endpoint order never matters. A half-way minor coordinate depends on the pen:
//     opaque solid color: rounds toward the endpoint with the smaller major coordinate
//                         (the left end of an x-major line, the top of a y-major one);
//     anything else:      an x-major line rounds toward its right end, a y-major line rounds
//                         half down.
//   A constant minor coordinate rounds half down in both cases.
// - **Compositing.** Premultiplied source-over with exact /255 rounding:
//   out = div255(src * a) + div255(dst * (255 - a)), the destination's high byte included.
//   Coverage c scales the brush alpha as (a * c + 128) >> 8.
// - **The GDI fast path.** An opaque solid brush filling an axis-aligned rectangle without
//   antialiasing, or an opaque Clear, writes 0x00RRGGBB. GDI+ hands those to GDI, which leaves the
//   high byte 0. Every other fill writes the composited alpha, 0xff for opaque colors.

// ------------------------------------------------------------------ numbers and colors

import { gammaBlend } from "./gdiplus-gamma.mjs";

export const div255 = value => { const x = value + 128; return (x + (x >> 8)) >> 8; };
export const fixed = value => Math.floor(value * 16 + 0.5) / 16;

// A straight ARGB color as premultiplied [a, r, g, b].
export function premultiply(argb) {
    const a = argb >>> 24;
    return [a, div255((argb >>> 16 & 0xff) * a), div255((argb >>> 8 & 0xff) * a), div255((argb & 0xff) * a)];
}

// ------------------------------------------------------------------ matrices
// GDI+ matrices are [m11, m12, m21, m22, dx, dy] over row vectors: p' = p * M.

export const identity = () => [1, 0, 0, 1, 0, 0];
export function multiply(a, b) {
    return [a[0] * b[0] + a[1] * b[2], a[0] * b[1] + a[1] * b[3], a[2] * b[0] + a[3] * b[2], a[2] * b[1] + a[3] * b[3],
        a[4] * b[0] + a[5] * b[2] + b[4], a[4] * b[1] + a[5] * b[3] + b[5]];
}
export function invert(m) {
    const det = m[0] * m[3] - m[1] * m[2];
    if (det === 0 || !Number.isFinite(det)) return null;
    return [m[3] / det, -m[1] / det, -m[2] / det, m[0] / det, (m[2] * m[5] - m[3] * m[4]) / det, (m[1] * m[4] - m[0] * m[5]) / det];
}
export const apply = (m, x, y) => [x * m[0] + y * m[2] + m[4], x * m[1] + y * m[3] + m[5]];
export const isAxisAligned = m => m[1] === 0 && m[2] === 0;

// ------------------------------------------------------------------ paths

// A path is a list of figures: { points: [[x, y], ...], types: [...], closed }. A point type is
// 0 for a start, 1 for a line and 3 for a cubic Bezier control or end point (PathPointType).
// Flattening turns each figure into a polyline in the space of its points.
export function flattenFigure(figure, tolerance = 1 / 4) {
    const out = [figure.points[0]];
    for (let i = 1; i < figure.points.length;) {
        if (figure.types[i] === 3) {
            const [p0, p1, p2, p3] = [out.at(-1), figure.points[i], figure.points[i + 1], figure.points[i + 2]];
            bezier(out, p0, p1, p2, p3, tolerance, 0);
            i += 3;
        } else out.push(figure.points[i++]);
    }
    return out;
}

function bezier(out, p0, p1, p2, p3, tolerance, depth) {
    // Flat enough when both control points lie within the tolerance of the chord.
    const dx = p3[0] - p0[0], dy = p3[1] - p0[1];
    const length = Math.hypot(dx, dy) || 1;
    const d1 = Math.abs((p1[0] - p0[0]) * dy - (p1[1] - p0[1]) * dx) / length;
    const d2 = Math.abs((p2[0] - p0[0]) * dy - (p2[1] - p0[1]) * dx) / length;
    if (depth >= 16 || d1 + d2 <= tolerance) { out.push(p3); return; }
    const mid = (a, b) => [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2];
    const a = mid(p0, p1), b = mid(p1, p2), c = mid(p2, p3), ab = mid(a, b), bc = mid(b, c), m = mid(ab, bc);
    bezier(out, p0, a, ab, m, tolerance, depth + 1);
    bezier(out, m, bc, c, p3, tolerance, depth + 1);
}

// GDI+ arcs take angles on the ellipse as drawn (not the parametric angle), clockwise from +x in
// degrees, and approximate each quarter or less with one cubic Bezier.
export function arcBeziers(x, y, width, height, startAngle, sweepAngle) {
    const rx = width / 2, ry = height / 2, cx = x + rx, cy = y + ry;
    const parametric = degrees => {
        // The ellipse point at geometric angle t has parametric angle atan2(rx sin t, ry cos t). The angle within
        // its turn is taken before the sine: sin(2 pi) is a tiny negative number, which would add a whole turn
        // (an arc ending at 360 degrees, such as a rounded rectangle's top-right corner, became a full circle).
        const turns = Math.floor(degrees / 360);
        const radians = (degrees - turns * 360) * Math.PI / 180;
        let angle = Math.atan2(rx * Math.sin(radians), ry * Math.cos(radians));
        if (angle < 0) angle += 2 * Math.PI;
        return angle + turns * 2 * Math.PI;
    };
    const sweep = Math.max(-360, Math.min(360, sweepAngle));
    const start = parametric(startAngle);
    let end = parametric(startAngle + sweep);
    if (Math.abs(sweep) >= 360) end = start + Math.sign(sweep) * 2 * Math.PI;
    else if (sweep > 0 && end < start) end += 2 * Math.PI;
    else if (sweep < 0 && end > start) end -= 2 * Math.PI;
    const point = t => [cx + rx * Math.cos(t), cy + ry * Math.sin(t)];
    const pieces = Math.max(1, Math.ceil(Math.abs(end - start) / (Math.PI / 2) - 1e-9));
    const step = (end - start) / pieces;
    const k = 4 / 3 * Math.tan(step / 4);
    const points = [point(start)];
    for (let i = 0; i < pieces; i++) {
        const a = start + i * step, b = a + step;
        const [ax, ay] = point(a), [bx, by] = point(b);
        points.push([ax - k * rx * Math.sin(a), ay + k * ry * Math.cos(a)], [bx + k * rx * Math.sin(b), by - k * ry * Math.cos(b)], [bx, by]);
    }
    return points;
}

// ------------------------------------------------------------------ coverage masks

// A mask covers device rows [top, top + height) and columns [left, left + width) with coverage
// 0..256 per pixel.
function createMask(bounds, allocate = true) {
    const [left, top, right, bottom] = bounds;
    const width = Math.max(0, right - left), height = Math.max(0, bottom - top);
    return { left, top, width, height, coverage: allocate ? new Uint16Array(width * height) : null };
}

function polygonBounds(polygons) {
    let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
    for (const polygon of polygons) for (const [x, y] of polygon) {
        minX = Math.min(minX, x); maxX = Math.max(maxX, x); minY = Math.min(minY, y); maxY = Math.max(maxY, y);
    }
    return [minX, minY, maxX, maxY];
}

const intersectBounds = (a, b) => [Math.max(a[0], b[0]), Math.max(a[1], b[1]), Math.min(a[2], b[2]), Math.min(a[3], b[3])];

// Edges of closed polygons whose coordinates are already in 28.4 fixed point.
function edgesOf(polygons) {
    const edges = [];
    for (const polygon of polygons) {
        for (let i = 0; i < polygon.length; i++) {
            const [x0, y0] = polygon[i], [x1, y1] = polygon[(i + 1) % polygon.length];
            if (y0 === y1) continue;
            edges.push(y0 < y1 ? { top: y0, bottom: y1, x0, y0, slope: (x1 - x0) / (y1 - y0), winding: 1 }
                : { top: y1, bottom: y0, x0: x1, y0: y1, slope: (x0 - x1) / (y0 - y1), winding: -1 });
        }
    }
    return edges;
}

// The inside spans of one scanline as [[xLeft, xRight], ...].
function scanSpans(edges, y, winding) {
    const crossings = [];
    for (const edge of edges)
        if (edge.top <= y && y < edge.bottom) crossings.push([edge.x0 + (y - edge.y0) * edge.slope, edge.winding]);
    crossings.sort((a, b) => a[0] - b[0]);
    const spans = [];
    let count = 0;
    for (let i = 0; i < crossings.length; i++) {
        const before = count;
        count = winding ? count + crossings[i][1] : count ^ 1;
        if (before === 0 && count !== 0) spans.push([crossings[i][0], undefined]);
        else if (before !== 0 && count === 0) spans.at(-1)[1] = crossings[i][0];
    }
    return spans.filter(span => span[1] !== undefined);
}

// Fills polygons (device coordinates) into a mask limited to `clipBounds` (integer device
// rectangle). antialias selects the 8 x 4 sample grid.
export function fillMask(polygons, { winding = false, antialias = false, clipBounds }) {
    // Fixed-point rounding (see Precision above) also absorbs float noise such as a miter corner
    // at 0.9999999.
    const [sx, sy] = antialias ? [128, 64] : [16, 16];
    const fixedPolygons = polygons.filter(p => p.length >= 3)
        .map(p => p.map(([x, y]) => [Math.floor(x * sx + 0.5) / sx, Math.floor(y * sy + 0.5) / sy]));
    const [minX, minY, maxX, maxY] = polygonBounds(fixedPolygons);
    if (!Number.isFinite(minX)) return createMask([0, 0, 0, 0]);
    const bounds = intersectBounds([Math.floor(minX) - 1, Math.floor(minY) - 1, Math.ceil(maxX) + 2, Math.ceil(maxY) + 2], clipBounds);
    const mask = createMask(bounds, antialias);
    if (mask.width === 0 || mask.height === 0) { mask.coverage ??= new Uint16Array(0); return mask; }
    const edges = edgesOf(fixedPolygons);
    if (!antialias) {
        // Win32Web (performance): the fully covered spans of each row; compositeMask's direct opaque fill uses only
        // these, and the coverage (256 on the spans, 0 elsewhere) is built from them when another path reads it.
        mask.rowSpans = [];
        for (let row = 0; row < mask.height; row++) {
            const y = mask.top + row, rowSpans = [];
            for (const [xl, xr] of scanSpans(edges, y, winding)) {
                const from = Math.max(Math.ceil(xl), mask.left), to = Math.min(Math.ceil(xr), mask.left + mask.width);
                if (to > from) rowSpans.push([from, to]);
            }
            mask.rowSpans.push(rowSpans);
        }
        let coverage = null;
        Object.defineProperty(mask, "coverage", { configurable: true, enumerable: true, get() {
            if (!coverage) {
                coverage = new Uint16Array(mask.width * mask.height);
                mask.rowSpans.forEach((spans, row) => { for (const [from, to] of spans) coverage.fill(256, row * mask.width + from - mask.left, row * mask.width + to - mask.left); });
            }
            return coverage;
        }, set(value) { coverage = value; } });
        return mask;
    }
    const sampleLeft = mask.left * 8 - 4, sampleRight = (mask.left + mask.width) * 8 - 4;
    for (let row = 0; row < mask.height; row++) {
        for (let j = 0; j < 4; j++) {
            const y = mask.top + row - 0.5 + j / 4;
            for (const [xl, xr] of scanSpans(edges, y, winding)) {
                // Sample s sits at s / 8 and belongs to pixel floor((s + 4) / 8).
                const from = Math.max(Math.ceil(xl * 8), sampleLeft), to = Math.min(Math.ceil(xr * 8), sampleRight);
                for (let s = from; s < to; s++) mask.coverage[row * mask.width + Math.floor((s + 4) / 8) - mask.left] += 8;
            }
        }
    }
    return mask;
}

// Pixels of an aliased one-pixel line between device points, following the rules above.
export function thinLinePixels(x0, y0, x1, y1, out, opaque) {
    [x0, y0, x1, y1] = [fixed(x0), fixed(y0), fixed(x1), fixed(y1)];
    const dx = x1 - x0, dy = y1 - y0;
    if (dx === 0 && dy === 0) return;
    const xMajor = Math.abs(dx) >= Math.abs(dy);
    let [a0, b0, a1, b1] = xMajor ? [x0, y0, x1, y1] : [y0, x0, y1, x1];
    if (a0 > a1) [a0, b0, a1, b1] = [a1, b1, a0, b0];
    const halfDown = b => Math.ceil(b - 0.5), halfUp = b => Math.floor(b + 0.5);
    // Rounding toward the start (a0) means down when the minor coordinate grows from it.
    const round = opaque ? (b1 >= b0 ? halfDown : halfUp)
        : xMajor ? (b1 > b0 ? halfUp : halfDown) : halfDown;
    for (let a = Math.ceil(a0); a <= Math.floor(a1); a++) {
        const minor = round(b0 + (a - a0) * (b1 - b0) / (a1 - a0));
        out.add(xMajor ? key(a, minor) : key(minor, a));
    }
}

const key = (x, y) => (y + 0x8000) * 0x10000 + (x + 0x8000);

export function pixelSetMask(pixels, clipBounds) {
    let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
    const points = [];
    for (const k of pixels) {
        const x = k % 0x10000 - 0x8000, y = Math.floor(k / 0x10000) - 0x8000;
        points.push(x, y);
        minX = Math.min(minX, x); maxX = Math.max(maxX, x); minY = Math.min(minY, y); maxY = Math.max(maxY, y);
    }
    if (!points.length) return createMask([0, 0, 0, 0]);
    const mask = createMask(intersectBounds([minX, minY, maxX + 1, maxY + 1], clipBounds));
    for (let i = 0; i < points.length; i += 2) {
        const x = points[i] - mask.left, y = points[i + 1] - mask.top;
        if (x >= 0 && y >= 0 && x < mask.width && y < mask.height) mask.coverage[y * mask.width + x] = 256;
    }
    return mask;
}

// ------------------------------------------------------------------ wide pens

// The outline polygons of a wide pen along a polyline (device coordinates), with flat caps and
// miter joins limited by miterLimit (beyond it, a bevel). Each polygon is oriented
// counterclockwise, so filling them all with the winding rule gives their union.
export function widenPolyline(points, width, closed, miterLimit = 10) {
    const pts = points.filter((p, i) => i === 0 || p[0] !== points[i - 1][0] || p[1] !== points[i - 1][1]);
    if (closed && pts.length > 1 && pts[0][0] === pts.at(-1)[0] && pts[0][1] === pts.at(-1)[1]) pts.pop();
    const half = width / 2, polygons = [];
    const segmentCount = closed ? pts.length : pts.length - 1;
    if (pts.length < 2) return polygons;
    const normals = [];
    for (let i = 0; i < segmentCount; i++) {
        const [ax, ay] = pts[i], [bx, by] = pts[(i + 1) % pts.length];
        const length = Math.hypot(bx - ax, by - ay);
        const nx = -(by - ay) / length * half, ny = (bx - ax) / length * half;
        normals.push([nx, ny]);
        polygons.push(orient([[ax + nx, ay + ny], [bx + nx, by + ny], [bx - nx, by - ny], [ax - nx, ay - ny]]));
    }
    const joins = closed ? segmentCount : segmentCount - 1;
    for (let i = 0; i < joins; i++) {
        const vertex = pts[(i + 1) % pts.length];
        const [n0x, n0y] = normals[i], [n1x, n1y] = normals[(i + 1) % segmentCount];
        // Turn direction picks the outer side of the join.
        const cross = n0x * n1y - n0y * n1x;
        if (Math.abs(cross) < 1e-12 && n0x * n1x + n0y * n1y > 0) continue;
        const side = cross > 0 ? -1 : 1;
        const p0 = [vertex[0] + side * n0x, vertex[1] + side * n0y], p1 = [vertex[0] + side * n1x, vertex[1] + side * n1y];
        const bisector = [n0x + n1x, n0y + n1y];
        const cosine = (n0x * n1x + n0y * n1y) / (half * half);
        const miterLength = half / Math.sqrt(Math.max(1e-12, (1 + cosine) / 2));
        const bisectorLength = Math.hypot(...bisector);
        if (bisectorLength > 1e-12 && miterLength / half <= miterLimit) {
            const tip = [vertex[0] + side * bisector[0] / bisectorLength * miterLength, vertex[1] + side * bisector[1] / bisectorLength * miterLength];
            polygons.push(orient([vertex, p0, tip, p1]));
        } else polygons.push(orient([vertex, p0, p1]));
    }
    return polygons;
}

function orient(polygon) {
    let area = 0;
    for (let i = 0; i < polygon.length; i++) {
        const [x0, y0] = polygon[i], [x1, y1] = polygon[(i + 1) % polygon.length];
        area += x0 * y1 - x1 * y0;
    }
    return area < 0 ? polygon.reverse() : polygon;
}

// ------------------------------------------------------------------ compositing

// Composites a mask onto a drawing target. shade(x, y) returns the brush at device pixel (x, y) as
// [a, r, g, b, straight]: a straight (unpremultiplied) color when straight is true, else
// premultiplied. inClip(x, y) tells whether the pixel survives the Graphics
// clip and the DC's visible region. fast selects the GDI fast path (opaque, 0x00RRGGBB).
export function compositeMask(target, mask, shade, inClip, fast) {
    if (mask.width === 0 || mask.height === 0) return;
    const { surface, origin: [ox, oy], offset: [dx, dy] } = target;
    // Device pixel (x, y) is DC device pixel (x + dx, y + dy) and surface pixel (x + dx + ox, y + dy + oy).
    const left = Math.max(mask.left, -dx - ox), top = Math.max(mask.top, -dy - oy);
    const right = Math.min(mask.left + mask.width, surface.width - dx - ox), bottom = Math.min(mask.top + mask.height, surface.height - dy - oy);
    if (right <= left || bottom <= top) return;
    const width = right - left, height = bottom - top;
    // Win32Web (performance): an opaque solid color over an aliased mask with row spans, under a clip with row spans,
    // replaces the covered pixels with the value the paths below store (0xffRRGGBB, or 0x00RRGGBB on the GDI fast
    // path): the surface fills those spans directly instead of reading, blending and writing back the rectangle.
    const solid = shade.constant;
    if (solid && solid[4] && solid[0] === 255 && mask.rowSpans && inClip.spans && typeof surface.fillRects === "function") {
        const value = fast ? (solid[1] << 16 | solid[2] << 8 | solid[3]) >>> 0 : (0xff000000 | solid[1] << 16 | solid[2] << 8 | solid[3]) >>> 0;
        const rects = [];
        for (let y = top; y < bottom; y++) {
            const covered = mask.rowSpans[y - mask.top];
            if (!covered || covered.length === 0) continue;
            for (const [clipFrom, clipTo] of inClip.spans(y))
                for (const [from, to] of covered) {
                    const l = Math.max(from, clipFrom, left), r = Math.min(to, clipTo, right);
                    if (r > l) rects.push([l + dx + ox, y + dy + oy, r + dx + ox, y + 1 + dy + oy]);
                }
        }
        if (rects.length) surface.fillRects(rects, value, 13); // R2_COPYPEN
        return;
    }
    const pixels = surface.read(left + dx + ox, top + dy + oy, width, height);
    let touched = false;
    // Win32Web (performance): with the clip's row spans (gdiplus-host.mjs clipTest), only pixels inside the clip are
    // visited and none is tested; otherwise each pixel is tested.
    const spans = inClip.spans;
    // Win32Web (performance): a solid color (shade.constant) is premultiplied once; a fully covered pixel of an opaque
    // color is a plain store and a translucent one source-over with the same arithmetic as below, without the
    // per-pixel shader call. Gamma compositing and SourceCopy take the general path.
    const constant = shade.constant;
    if (constant && constant[4] && !target.gammaCompositing && !target.sourceCopy) {
        const [a, r, g, b] = constant;
        const opaque = (0xff000000 | r << 16 | g << 8 | b) >>> 0, fastValue = (r << 16 | g << 8 | b) >>> 0;
        const full = [a, div255(r * a), div255(g * a), div255(b * a)];
        for (let y = top; y < bottom; y++) {
            const ranges = spans ? spans(y) : [[left, right]];
            const maskRow = (y - mask.top) * mask.width - mask.left, row = (y - top) * width - left;
            for (const [from, to] of ranges)
            for (let x = Math.max(from, left), end = Math.min(to, right); x < end; x++) {
                const coverage = mask.coverage[maskRow + x];
                if (coverage === 0 || (!spans && !inClip(x, y))) continue;
                const at = row + x;
                touched = true;
                if (fast) { pixels[at] = fastValue; continue; }
                let pa, pr, pg, pb;
                if (coverage < 256) { pa = (a * coverage + 128) >> 8; pr = div255(r * pa); pg = div255(g * pa); pb = div255(b * pa); }
                else { if (a === 255) { pixels[at] = opaque; continue; } [pa, pr, pg, pb] = full; }
                const d = pixels[at], inverse = 255 - pa;
                pixels[at] = (Math.min(255, pa + div255((d >>> 24) * inverse)) << 24 | Math.min(255, pr + div255((d >>> 16 & 0xff) * inverse)) << 16
                    | Math.min(255, pg + div255((d >>> 8 & 0xff) * inverse)) << 8 | Math.min(255, pb + div255((d & 0xff) * inverse))) >>> 0;
            }
        }
        if (touched) surface.write(left + dx + ox, top + dy + oy, width, height, pixels);
        return;
    }
    // Win32Web (performance): a packed shader (shade.packed) answers one premultiplied 0xAARRGGBB pixel; without gamma
    // compositing it takes the general path's premultiplied (not straight) arithmetic below, without per-pixel arrays.
    if (shade.packed && !target.gammaCompositing) {
        for (let y = top; y < bottom; y++) {
            const ranges = spans ? spans(y) : [[left, right]];
            const maskRow = (y - mask.top) * mask.width - mask.left, row = (y - top) * width - left;
            for (const [from, to] of ranges)
            for (let x = Math.max(from, left), end = Math.min(to, right); x < end; x++) {
                const coverage = mask.coverage[maskRow + x];
                if (coverage === 0 || (!spans && !inClip(x, y))) continue;
                const at = row + x, p = shade(x, y);
                let pa = p >>> 24, pr = p >>> 16 & 0xff, pg = p >>> 8 & 0xff, pb = p & 0xff;
                if (fast) { pixels[at] = (pr << 16 | pg << 8 | pb) >>> 0; touched = true; continue; }
                if (coverage < 256) {
                    pa = (pa * coverage + 128) >> 8; pr = (pr * coverage + 128) >> 8; pg = (pg * coverage + 128) >> 8; pb = (pb * coverage + 128) >> 8;
                }
                touched = true;
                if (target.sourceCopy) { pixels[at] = (pa << 24 | pr << 16 | pg << 8 | pb) >>> 0; continue; }
                const d = pixels[at], inverse = 255 - pa;
                pixels[at] = (Math.min(255, pa + div255((d >>> 24) * inverse)) << 24 | Math.min(255, pr + div255((d >>> 16 & 0xff) * inverse)) << 16
                    | Math.min(255, pg + div255((d >>> 8 & 0xff) * inverse)) << 8 | Math.min(255, pb + div255((d & 0xff) * inverse))) >>> 0;
            }
        }
        if (touched) surface.write(left + dx + ox, top + dy + oy, width, height, pixels);
        return;
    }
    for (let y = top; y < bottom; y++) {
        const ranges = spans ? spans(y) : [[left, right]];
        for (const [from, to] of ranges)
        for (let x = Math.max(from, left), end = Math.min(to, right); x < end; x++) {
            const coverage = mask.coverage[(y - mask.top) * mask.width + x - mask.left];
            if (coverage === 0 || (!spans && !inClip(x, y))) continue;
            const at = (y - top) * width + x - left;
            const shaded = shade(x, y);
            const [a, r, g, b, straight] = shade.packed
                ? [shaded >>> 24, shaded >>> 16 & 0xff, shaded >>> 8 & 0xff, shaded & 0xff, false] : shaded;
            if (fast) { pixels[at] = (r << 16 | g << 8 | b) >>> 0; touched = true; continue; }
            let pa = a, pr = r, pg = g, pb = b;
            if (straight) {
                // A solid color: coverage scales its alpha, then the color is premultiplied.
                pa = coverage < 256 ? (a * coverage + 128) >> 8 : a;
                pr = div255(r * pa); pg = div255(g * pa); pb = div255(b * pa);
            } else if (coverage < 256) {
                pa = (a * coverage + 128) >> 8; pr = (r * coverage + 128) >> 8; pg = (g * coverage + 128) >> 8; pb = (b * coverage + 128) >> 8;
            }
            if (target.sourceCopy) {
                // SourceCopy (gdiplus-host.mjs): the source replaces the pixel, scaled by its coverage.
                pixels[at] = (pa << 24 | pr << 16 | pg << 8 | pb) >>> 0;
                touched = true;
                continue;
            }
            if (target.gammaCompositing && pa !== 0 && pa !== 255) {
                // Gamma-corrected source-over (gdiplus-gamma.mjs), as recorded: a solid brush over an opaque destination.
                // A partly covered (antialiased) pixel uses the table at alpha x coverage, a declared approximation
                // (measured: 97.8% of edge pixels exact, the rest within 4 levels). Gradient, texture and image pixels
                // and translucent destinations were not measured.
                const d = pixels[at];
                if (!straight)
                    throw Error("StandardWasm GDI+: gamma-corrected compositing (CompositingQuality HighQuality or GammaCorrected) of a gradient, texture or image pixel is not implemented");
                if (coverage < 256) target.gammaCompositing.approximate?.("gamma-corrected antialiased edges");
                const da = d >>> 24;
                if (target.gdi || da === 255) {
                    pixels[at] = (0xff000000 | gammaBlend(pa, r, d >>> 16 & 0xff) << 16 | gammaBlend(pa, g, d >>> 8 & 0xff) << 8 | gammaBlend(pa, b, d & 0xff)) >>> 0;
                } else {
                    // Over a translucent pixel GDI+ blends in its 13-bit linear format, which is not recorded: a declared
                    // approximation. The result alpha is source-over's; each channel is the table at the source's share of
                    // that alpha over the unpremultiplied destination, premultiplied again (measured over PARGB: 61% of
                    // channels exact, 98% within one level).
                    target.gammaCompositing.approximate?.("gamma-corrected compositing over translucent pixels");
                    const outAlpha = pa + div255(da * (255 - pa)), share = Math.round(255 * pa / outAlpha);
                    const channel = (s, shift) => {
                        const straight = da === 0 ? s : gammaBlend(share, s, Math.min(255, Math.round((d >>> shift & 0xff) * 255 / da)));
                        return div255(straight * outAlpha) << shift;
                    };
                    pixels[at] = ((outAlpha << 24) | channel(r, 16) | channel(g, 8) | channel(b, 0)) >>> 0;
                }
                touched = true;
                continue;
            }
            const d = pixels[at], inverse = 255 - pa;
            // Each channel saturates at 255: a premultiplied color above its alpha (an
            // ImageAttributes clamp color is taken raw) must not carry into its neighbor.
            const blend = (s, shift) => Math.min(255, s + div255((d >>> shift & 0xff) * inverse));
            pixels[at] = (blend(pa, 24) << 24 | blend(pr, 16) << 16 | blend(pg, 8) << 8 | blend(pb, 0)) >>> 0;
            touched = true;
        }
    }
    if (touched) surface.write(left + dx + ox, top + dy + oy, width, height, pixels);
}
