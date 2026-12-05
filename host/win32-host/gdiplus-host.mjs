// gdiplus.dll's flat API (Gdip*) for the browser host (lane D2 of #329, decision 0135).
//
// createGdiplusHost returns a decision 0083 registry ("gdiplus!Entry" -> function(state, ...)).
// GDI+ draws through lane D's GDI host (decision 0116). A Graphics made from an HDC snapshots
// the DC's drawing target when it is created: its surface, origin, visible clip and
// logical-to-device offset. GDI+ does the same: DC origin or clip changes made after
// GdipCreateFromHDC don't affect it (measured, Stage 450). Pixels then go through
// gdiplus-raster.mjs, which records GDI+'s measured rules.
//
// Errors:
// - An entry this host lacks is absent from the registry, so the module raises
//   EntryPointNotFoundException naming it.
// - An implemented entry that meets a parameter combination it doesn't model throws a host
//   Error naming the entry and the case, for example diagonal dashed lines or 8x8 antialiasing.
// - Status codes are what Windows GDI+ returns, as measured by the Stage 450/451 oracles.
// Neither case is ever a silent approximation.

import * as Region from "./gdi-region.mjs";
import * as Raster from "./gdiplus-raster.mjs";
import { createGdiplusImages } from "./gdiplus-images.mjs";

// GpStatus.
const Ok = 0, GenericError = 1, InvalidParameter = 2, OutOfMemory = 3, ObjectBusy = 4, NotImplemented = 6,
    WrongState = 8, UnsupportedGdiplusVersion = 17, GdiplusNotInitialized = 18;
// Units.
const UnitWorld = 0, UnitDisplay = 1, UnitPixel = 2, UnitPoint = 3, UnitInch = 4, UnitDocument = 5, UnitMillimeter = 6;
// GDI+'s infinite region spans these world coordinates (GdipGetRegionBounds reports them).
const infiniteRect = [-4194304, -4194304, 4194304, 4194304];
const dpi = 96;
// Curve flatness in device pixels (gdiplus-raster.mjs explains the two values).
const aliasedFlatness = 1 / 4, antialiasedFlatness = 1 / 2;

// onApproximation(kind) is called once per kind the first time a drawing uses one of decision
// 0135's documented approximations ("antialiased strokes", "Bezier flattening",
// "linear gradient interpolation"), so a launch reports that its pixels are not Windows-exact.
// By default it is a console warning, as text-host.mjs warns about fonts outside its snapshot.
// strictApproximations: true makes every such drawing throw a host Error naming the
// approximation instead, for launches that must be Windows-exact.
//
// extensions: functions that receive the host context below and return more entries
// ({ GdipName: (state, ...args) => status }). Lane D's GDI+ text module plugs in this way, so it
// shares the handles, graphics state and pixel pipeline without editing this file. An extension
// may not replace an entry this host defines.
// callbacks: guest-callbacks.mjs (decision 0148), so an extension can call a guest COM object's vtable,
// such as the managed IStream behind Image.FromStream (decision 0207). Without it that is a named error.
export function createGdiplusHost({ gdi, windowDC, iconImage, createIcon, callbacks, extensions = [], strictApproximations = false, onApproximation = kind =>
    console.warn("StandardWasm GDI+: " + kind + " is approximate, not Windows-exact (decision 0135 tolerances).") } = {}) {
    if (!gdi || typeof gdi.drawingTarget !== "function")
        throw Error("StandardWasm GDI+ needs lane D's GDI host with drawingTarget (decision 0116).");
    const objects = new Map();
    let nextHandle = 1;
    let startups = 0;
    let nextState = 1;

    const reported = new Set();
    // Brush kinds: the host's own, plus those extensions add with addBrushKind (texture brushes).
    const brushKinds = ["solid", "linear"];
    const brushShaders = new Map();
    const approximate = kind => {
        if (strictApproximations)
            throw Error("StandardWasm GDI+: " + kind + " is approximate, not Windows-exact, and strictApproximations is set");
        if (reported.has(kind)) return;
        reported.add(kind);
        onApproximation?.(kind);
    };

    const mint = object => {
        const handle = (0x7e000000 + 16 * nextHandle++) >>> 0;
        objects.set(handle, object);
        return handle;
    };

    // ------------------------------------------------------------ guest memory

    function view(state, entry, address, length) {
        if (!(state.memory instanceof WebAssembly.Memory))
            throw Error("StandardWasm gdiplus!" + entry + " dereferences a pointer, but the host set no state.memory");
        const start = address >>> 0;
        if (start === 0 || start + length > state.memory.buffer.byteLength)
            throw Error("StandardWasm: access violation at native address " + start + " in gdiplus!" + entry);
        return new DataView(state.memory.buffer, start, length);
    }
    const writeInt = (state, entry, address, value) => view(state, entry, address, 4).setInt32(0, value, true);
    const writeUint = (state, entry, address, value) => view(state, entry, address, 4).setUint32(0, value >>> 0, true);
    const writeFloat = (state, entry, address, value) => view(state, entry, address, 4).setFloat32(0, value, true);
    const readFloats = (state, entry, address, count) => {
        const data = view(state, entry, address, 4 * count);
        return Array.from({ length: count }, (_, i) => data.getFloat32(4 * i, true));
    };
    const readInts = (state, entry, address, count) => {
        const data = view(state, entry, address, 4 * count);
        return Array.from({ length: count }, (_, i) => data.getInt32(4 * i, true));
    };
    const f32 = Math.fround;

    // ------------------------------------------------------------ objects

    // The object behind a handle when it has the expected kind, else undefined.
    const objectOf = (handle, ...kinds) => {
        const object = objects.get(handle >>> 0);
        return object && kinds.includes(object.kind) ? object : undefined;
    };

    // Wraps an entry: GDI+ must be started, and a Graphics whose DC is out is busy.
    function entry(name, body) {
        return (state, ...args) => {
            if (startups === 0) return GdiplusNotInitialized;
            return body(state, ...args);
        };
    }
    function graphicsOf(handle) {
        const graphics = objectOf(handle, "graphics");
        if (!graphics) return { status: InvalidParameter };
        if (graphics.dcOut) return { status: ObjectBusy };
        return { graphics };
    }

    // ------------------------------------------------------------ transforms

    function unitScale(unit, entryName) {
        switch (unit) {
            case UnitWorld: case UnitDisplay: case UnitPixel: return 1;
            case UnitPoint: return dpi / 72;
            case UnitInch: return dpi;
            case UnitDocument: return dpi / 300;
            case UnitMillimeter: return dpi / 25.4;
        }
        throw Error("StandardWasm gdiplus!" + entryName + ": unit " + unit + " is not a GDI+ unit");
    }

    // World -> device: the world transform, then the page transform.
    function deviceMatrix(graphics) {
        const scale = graphics.pageUnit === UnitDisplay || graphics.pageUnit === UnitPixel ? graphics.pageScale
            : unitScale(graphics.pageUnit, "page unit") * graphics.pageScale;
        return Raster.multiply(graphics.world, [scale, 0, 0, scale, 0, 0]);
    }

    const rotation = angle => { const r = angle * Math.PI / 180, c = Math.fround(Math.cos(r)), n = Math.fround(Math.sin(r)); return [c, n, -n, c, 0, 0]; };
    function composeMatrix(handle, other, mode) {
        const matrix = objectOf(handle, "matrix");
        if (!matrix || (mode !== 0 && mode !== 1)) return InvalidParameter;
        matrix.elements = order(matrix.elements, other, mode).map(f32);
        return Ok;
    }
    // Points through a matrix, in place (vectors ignore the translation); Point (int) arrays round.
    function mapMatrixPoints(state, entryName, handle, points, count, ints, vector) {
        const matrix = objectOf(handle, "matrix");
        if (!matrix || (points >>> 0) === 0 || count <= 0) return InvalidParameter;
        const values = (ints ? readInts : readFloats)(state, entryName, points, 2 * count);
        const m = vector ? [...matrix.elements.slice(0, 4), 0, 0] : matrix.elements;
        for (let i = 0; i < count; i++) {
            const [x, y] = Raster.apply(m, values[2 * i], values[2 * i + 1]);
            if (ints) { writeInt(state, entryName, (points >>> 0) + 8 * i, Math.round(x)); writeInt(state, entryName, (points >>> 0) + 8 * i + 4, Math.round(y)); }
            else { writeFloat(state, entryName, (points >>> 0) + 8 * i, x); writeFloat(state, entryName, (points >>> 0) + 8 * i + 4, y); }
        }
        return Ok;
    }
    function order(matrix, other, append) {
        return append === 1 ? Raster.multiply(matrix, other) : Raster.multiply(other, matrix);
    }

    // ------------------------------------------------------------ regions
    // A region shape is one of:
    //   { infinite: true }
    //   { rect: [x, y, width, height] }: one rectangle exactly as given, negative extents included
    //   { rects: [[l, t, r, b], ...] }: the result of combining shapes, in canonical banded form
    //   { polygons }: shapes a rotation or shear produced
    // GDI+ reports a single rectangle's bounds exactly, as floats. It reports a combined region's
    // bounds from its pixels, sampled at pixel centers, so they are integers (measured, Stage 450).
    // A region created from a rectangle with a negative extent is empty. GdipCombineRegionRect and
    // GdipSetClipRect normalize their rectangle first.

    const infiniteRegion = () => ({ infinite: true });
    const isInfinite = shape => shape.infinite === true;
    // A rectangle with its extents made non-negative, as [x, y, width, height].
    const normalized = (x, y, width, height) => [Math.min(x, x + width), Math.min(y, y + height), Math.abs(width), Math.abs(height)];

    function rectsOf(shape, entryName) {
        if (shape.infinite) return [[...infiniteRect]];
        if (shape.rect) { const [x, y, w, h] = shape.rect; return w > 0 && h > 0 ? [[x, y, x + w, y + h]] : []; }
        if (shape.rects) return shape.rects;
        // Win32Web: a polygon region (a path's, or a rotated one) combines through its pixel runs, the membership its
        // own bounds and HRGN use (polygonPixelRuns), so the result is a rectangle region.
        if (shape.polygons) return polygonPixelRuns(shape, entryName);
        throw Error("StandardWasm gdiplus!" + entryName + ": combining this region is not implemented");
    }

    function combineRegions(first, second, mode, entryName) {
        if (mode < 0 || mode > 5) return undefined;
        if (mode === 0) return structuredClone(second);                                     // Replace
        if (mode === 1 && first.infinite) return structuredClone(second);                   // Intersect
        if (mode === 1 && second.infinite) return structuredClone(first);
        if (mode === 2 && (first.infinite || second.infinite)) return infiniteRegion();     // Union
        const a = rectsOf(first, entryName), b = rectsOf(second, entryName);
        const combine = [null, Region.intersectRegions, Region.unionRegions, Region.xorRegions, Region.subtractRegions,
            (x, y) => Region.subtractRegions(y, x)][mode];                                  // Xor, Exclude, Complement
        return { rects: combine(a, b) };
    }

    function transformRegion(shape, matrix) {
        if (shape.infinite) return infiniteRegion();
        if (shape.polygons) return { polygons: shape.polygons.map(p => p.map(([x, y]) => Raster.apply(matrix, x, y))) };
        if (Raster.isAxisAligned(matrix)) {
            if (shape.rect) {
                const [x, y, w, h] = shape.rect;
                const [x0, y0] = Raster.apply(matrix, x, y), [x1, y1] = Raster.apply(matrix, x + w, y + h);
                return { rect: [x0, y0, x1 - x0, y1 - y0] };
            }
            const rects = shape.rects.map(([l, t, r, b]) => {
                const [x0, y0] = Raster.apply(matrix, l, t), [x1, y1] = Raster.apply(matrix, r, b);
                return [Math.min(x0, x1), Math.min(y0, y1), Math.max(x0, x1), Math.max(y0, y1)];
            });
            return { rects: rects.length ? Region.unionRegions(rects, []) : [] };
        }
        return { polygons: rectsOf(shape, "transform").map(([l, t, r, b]) =>
            [[l, t], [r, t], [r, b], [l, b]].map(([x, y]) => Raster.apply(matrix, x, y))) };
    }

    function isVisibleRegion(state, name, handle, graphicsHandle, out, test) {
        const region = objectOf(handle, "region");
        if (!region || ((graphicsHandle >>> 0) !== 0 && !objectOf(graphicsHandle, "graphics")) || (out >>> 0) === 0) return InvalidParameter;
        writeInt(state, name, out, test(region.shape) ? 1 : 0);
        return Ok;
    }

    function regionContains(shape, x, y) {
        if (shape.infinite) return true;
        if (!shape.polygons) return Region.regionContains(rectsOf(shape, "clip"), x, y);
        let inside = false;
        for (const polygon of shape.polygons) {
            for (let i = 0, j = polygon.length - 1; i < polygon.length; j = i++) {
                const [xi, yi] = polygon[i], [xj, yj] = polygon[j];
                if ((yi <= y) !== (yj <= y) && x >= xi + (y - yi) * (xj - xi) / (yj - yi)) inside = !inside;
            }
        }
        return inside;
    }

    // The pixel rectangles a combined region covers: pixel i is inside when l <= i < r.
    const pixelRects = rects => rects.map(([l, t, r, b]) => [Math.ceil(l), Math.ceil(t), Math.ceil(r), Math.ceil(b)]).filter(r => !Region.isEmptyRect(r));

    // Bounds as [x, y, width, height].
    function regionBounds(shape, entryName) {
        if (shape.infinite) return [infiniteRect[0], infiniteRect[1], infiniteRect[2] - infiniteRect[0], infiniteRect[3] - infiniteRect[1]];
        if (shape.rect) return [...shape.rect];
        if (shape.polygons) {
            // Win32Web: a polygon region's bounds from its pixels, sampled as combined regions are (pixel i is inside
            // when its integer sample point is, regionContains), so integers.
            const points = shape.polygons.flat();
            if (!points.length) return [0, 0, 0, 0];
            const x0 = Math.floor(Math.min(...points.map(p => p[0]))), x1 = Math.ceil(Math.max(...points.map(p => p[0])));
            const y0 = Math.floor(Math.min(...points.map(p => p[1]))), y1 = Math.ceil(Math.max(...points.map(p => p[1])));
            if ((x1 - x0) * (y1 - y0) > 4194304)
                throw Error("StandardWasm gdiplus!" + entryName + ": bounds of a polygon region over 4 megapixels are not implemented");
            let l = Infinity, t = Infinity, r = -Infinity, b = -Infinity;
            for (let y = y0; y <= y1; y++)
                for (let x = x0; x <= x1; x++)
                    if (regionContains(shape, x, y)) { l = Math.min(l, x); t = Math.min(t, y); r = Math.max(r, x + 1); b = Math.max(b, y + 1); }
            return l === Infinity ? [0, 0, 0, 0] : [l, t, r - l, b - t];
        }
        const pixels = pixelRects(shape.rects);
        if (!pixels.length) return [0, 0, 0, 0];
        const l = Math.min(...pixels.map(r => r[0])), t = Math.min(...pixels.map(r => r[1]));
        return [l, t, Math.max(...pixels.map(r => r[2])) - l, Math.max(...pixels.map(r => r[3])) - t];
    }

    // A polygon region's pixels as one-row runs [l, t, r, b], from the membership regionBounds samples.
    function polygonPixelRuns(shape, entryName) {
        const [x, y, width, height] = regionBounds(shape, entryName);
        const runs = [];
        for (let row = y; row < y + height; row++) {
            let start = null;
            for (let column = x; column <= x + width; column++) {
                const inside = column < x + width && regionContains(shape, column, row);
                if (inside && start === null) start = column;
                if (!inside && start !== null) { runs.push([start, row, column, row + 1]); start = null; }
            }
        }
        return runs;
    }

    function regionEmpty(shape, entryName) {
        if (shape.infinite) return false;
        if (shape.rect) return !(shape.rect[2] > 0 && shape.rect[3] > 0);
        const [, , width, height] = regionBounds(shape, entryName);
        return !(width > 0 && height > 0);
    }

    // ------------------------------------------------------------ drawing

    // The device-pixel bounds the target can reach, as an integer rectangle in GDI+ device space.
    function targetBounds(graphics, entryName) {
        const target = graphics.target;
        if (graphics.targetError) throw Error("StandardWasm gdiplus!" + entryName + ": " + graphics.targetError);
        if (!target) throw Error("StandardWasm gdiplus!" + entryName + ": drawing on the desktop (GdipCreateFromHWND(NULL)) is not supported");
        const [l, t, r, b] = target.clip.length ? Region.boundingBox(target.clip) : [0, 0, 0, 0];
        return [l - target.offset[0], t - target.offset[1], r - target.offset[0], b - target.offset[1]];
    }

    function clipTest(graphics) {
        const { clip, offset: [dx, dy] } = graphics.target;
        const own = graphics.clip;
        const half = graphics.pixelOffset === 2 || graphics.pixelOffset === 4 ? 0.5 : 0;
        const test = (x, y) => Region.regionContains(clip, x + dx, y + dy) && (!own || regionContains(own, x + half, y + half));
        // Win32Web (performance): spans(y), the sorted [from, to) device x-intervals of row y where test passes, for
        // compositing without a per-pixel test; the same membership (the DC's visible rectangles, and the Graphics' own
        // clip sampled at x + half, y + half). Not given for a polygon clip, which keeps the per-pixel test.
        if (!own || own.infinite || !own.polygons) {
            const ownRects = !own || own.infinite ? null : rectsOf(own, "clip");
            const rows = new Map();
            test.spans = y => {
                let spans = rows.get(y);
                if (spans) return spans;
                spans = mergeSpans(clip.filter(([, t, , b]) => t <= y + dy && y + dy < b).map(([l, , r]) => [l - dx, r - dx]));
                if (ownRects) spans = intersectSpans(spans, mergeSpans(ownRects.filter(([, t, , b]) => t <= y + half && y + half < b)
                    .map(([l, , r]) => [Math.ceil(l - half), Math.ceil(r - half)])));
                rows.set(y, spans);
                return spans;
            };
        }
        return test;
    }
    // Sorted, non-overlapping [from, to) intervals.
    function mergeSpans(spans) {
        const sorted = spans.filter(([a, b]) => b > a).sort((p, q) => p[0] - q[0]), out = [];
        for (const [a, b] of sorted) {
            const last = out[out.length - 1];
            if (last && a <= last[1]) last[1] = Math.max(last[1], b);
            else out.push([a, b]);
        }
        return out;
    }
    function intersectSpans(first, second) {
        const out = [];
        for (let i = 0, j = 0; i < first.length && j < second.length;) {
            const a = Math.max(first[i][0], second[j][0]), b = Math.min(first[i][1], second[j][1]);
            if (b > a) out.push([a, b]);
            if (first[i][1] < second[j][1]) i++; else j++;
        }
        return out;
    }

    const antialiased = graphics => graphics.smoothing === 4;
    const pixelShift = graphics => graphics.pixelOffset === 2 || graphics.pixelOffset === 4 ? -0.5 : 0;

    // A brush's color at device pixel (x, y) as [a, r, g, b, straight].
    // The factor of a blend ({ factors, positions }, positions from 0 to 1) at position t, linear between points.
    function blendFactor({ factors, positions }, t) {
        for (let i = 1; i < positions.length; i++) {
            if (t <= positions[i]) {
                const span = positions[i] - positions[i - 1];
                return span > 0 ? factors[i - 1] + (factors[i] - factors[i - 1]) * (t - positions[i - 1]) / span : factors[i];
            }
        }
        return factors[factors.length - 1];
    }

    // Win32Web: a preset blend's color (GdipSetLinePresetBlend, WinForms' InterpolationColors) at table entry k of 256:
    // premultiplied, piecewise between its colors at its positions, inside the declared line-gradient approximation.
    function presetColor({ colors, positions }, k) {
        const t = k / 256;
        let i = 1;
        while (i < positions.length - 1 && t > positions[i]) i++;
        const span = positions[i] - positions[i - 1];
        const local = span > 0 ? Math.min(1, Math.max(0, (t - positions[i - 1]) / span)) : 1;
        const a = colors[i - 1], b = colors[i], step = Math.round(local * 256);
        return [0, 1, 2, 3].map(c => a[c] + (((b[c] - a[c]) * step + 128) >> 8));
    }

    function shaderOf(graphics, brush, entryName) {
        if (brush.kind === "solid") {
            const c = brush.color;
            const color = [c >>> 24, c >>> 16 & 0xff, c >>> 8 & 0xff, c & 0xff, true];
            const shade = () => color;
            shade.constant = color;
            return shade;
        }
        if (brush.kind === "linear") {
            approximate("linear gradient interpolation");
            const inverse = Raster.invert(Raster.multiply(brush.transform, deviceMatrix(graphics)));
            if (!inverse) return () => [0, 0, 0, 0, false];
            const [x0, y0, w, h] = brush.rect;
            const p1 = Raster.premultiply(brush.colors[0]), p2 = Raster.premultiply(brush.colors[1]);
            const half = -pixelShift(graphics);
            // Win32Web (performance): the 256 interpolated colors, packed 0xAARRGGBB (premultiplied), made on first use.
            const table = new Uint32Array(256), made = new Uint8Array(256);
            const shade = (x, y) => {
                const [wx, wy] = Raster.apply(inverse, x + half, y + half);
                const u = f32((wx - x0) / w), v = f32((wy - y0) / h);
                let t = brush.mode === 0 ? u : brush.mode === 1 ? v : brush.mode === 2 ? (u + v) / 2 : (1 - u + v) / 2;
                if (brush.wrap === 0) t -= Math.floor(t);
                else { t = Math.abs(t) % 2; if (t > 1) t = 2 - t; }
                // Win32Web: a blend (GdipSetLineBlend) maps the position to a factor, piecewise linear between its
                // points (documented), within the same declared approximation.
                if (brush.blend) t = blendFactor(brush.blend, t);
                // GDI+ interpolates premultiplied colors through a 256-entry table.
                const k = Math.min(255, Math.floor(f32(t * 256) + 0.5));
                if (!made[k]) {
                    const [a, r, g, b] = brush.preset ? presetColor(brush.preset, k)
                        : [0, 1, 2, 3].map(i => p1[i] + (((p2[i] - p1[i]) * k + 128) >> 8));
                    table[k] = ((a << 24) | (r << 16) | (g << 8) | b) >>> 0;
                    made[k] = 1;
                }
                return table[k];
            };
            shade.packed = true;
            return shade;
        }
        const extension = brushShaders.get(brush.kind);
        if (extension) return extension(graphics, brush, entryName);
        throw Error("StandardWasm gdiplus!" + entryName + ": " + brush.kind + " brushes are not implemented");
    }

    const opaqueSolid = brush => brush.kind === "solid" && brush.color >>> 24 === 255;

    // Fills device polygons with a brush. rectangle marks an axis-aligned rectangle, which with an
    // opaque solid brush and no antialiasing takes GDI's fast path.
    function fillPolygons(graphics, brush, polygons, winding, entryName, rectangle) {
        const shift = pixelShift(graphics);
        const shifted = shift ? polygons.map(p => p.map(([x, y]) => [x + shift, y + shift])) : polygons;
        const mask = Raster.fillMask(shifted, { winding, antialias: antialiased(graphics), clipBounds: targetBounds(graphics, entryName) });
        // GDI's fast path exists only for a Graphics over an HDC.
        const fast = graphics.target.gdi === true && rectangle && !antialiased(graphics) && opaqueSolid(brush);
        Raster.compositeMask(graphics.target, mask, shaderOf(graphics, brush, entryName), clipTest(graphics), fast);
        return Ok;
    }

    function penWidth(graphics, pen, matrix) {
        if (pen.unit === UnitWorld) return pen.width * Math.sqrt(Math.abs(matrix[0] * matrix[3] - matrix[1] * matrix[2]));
        return pen.width * unitScale(pen.unit, "pen unit");
    }

    // ------------------------------------------------------------ dashed pens
    // Measured on Windows 11 x64 gdiplus.dll (10.0.26300) with GdiPlusRecorder's "dashes" recording;
    // verify-dashes.mjs (next to verify-highquality.mjs) replays every recorded draw through this host.
    //
    // - **Pattern.** DashStyle Dash, Dot, DashDot and DashDotDot are [3, 1], [1, 1], [3, 1, 1, 1] and
    //   [3, 1, 1, 1, 1, 1]; a custom array (GdipSetPenDashArray) alternates dash and gap. Lengths and
    //   the dash offset are in pen widths, scaled by max(width, 1): a pen of width 0 or 0.5 dashes
    //   like width 1. The offset is where the pattern starts: a positive offset moves the dashes
    //   back along the figure.
    // - **Phase.** Dashes are geometric: the pattern runs along the figure's length and continues
    //   across its vertices; a dash that crosses a vertex keeps the corner. A rectangle's pattern
    //   starts at its last corner (x, y + height) and runs up the closing edge first, then around
    //   clockwise from (x, y); it is not joined across that start.
    // - **Nominal pens** (width <= 1, aliased) draw each dash as GDI's grid-intersection lines: the
    //   dash's vertices are rounded to 28.4 fixed point, and a pixel is lit when a segment of the
    //   dash meets its diamond |x - cx| + |y - cy| < 1/2 (plus the diamond's right corner
    //   (cx + 1/2, cy) and bottom corner (cx, cy + 1/2)) and the segment does not end inside it.
    //   So a dash never lights its own end pixel, unlike a solid line, and a dash shorter than a
    //   diamond can vanish. DashCap has no effect on them. Measured for opaque solid brushes; a
    //   translucent pen draws each dash as from its left or top end with other vertex rules (one
    //   corner pixel per few figures differs), so it stays a named error.
    // - **Wide pens** (integer widths >= 2, aliased) widen each dash as one outline with flat ends:
    //   the left offsets forward, then the right offsets back, a miter (up to the miter limit) on a
    //   corner's outer side, and on its inner side the two segments' offset points joined directly;
    //   the outlines fill with the winding rule like solid wide pens. When the pattern leaves an
    //   open figure no dash at all (it fits in one gap), GDI+ strokes the whole figure solid.
    //   Widths between 1 and 2 (1.5 draws one row, not two) and non-flat dash caps (which shorten
    //   and move dashes) are not modelled.
    // - Implemented for lines, polylines and rectangles whose device segments are all horizontal or
    //   vertical, under a world-to-device transform that only translates. Diagonal dashes follow the
    //   same geometry but their diamond exits differ from it by up to 1/16 pixel along 45-degree
    //   lines, so they, antialiased dashes, curves, odd-length dash arrays (GDI+ draws stray
    //   connecting lines for them) and the cases above throw named errors.
    const dashPatterns = { 1: [3, 1], 2: [1, 1], 3: [3, 1, 1, 1], 4: [3, 1, 1, 1, 1, 1] };

    // The dashes along one figure (device points), as open polylines. pattern alternates dash and
    // gap lengths; offset is the pattern position at the figure's start.
    function dashFigure(points, closed, pattern, offset) {
        // A closed figure starts at its last point and runs the closing segment first.
        const path = closed ? [points.at(-1), ...points] : points;
        const period = pattern.reduce((sum, length) => sum + length, 0);
        let index = 0, used = (offset % period + period) % period;
        while (used >= pattern[index]) { used -= pattern[index]; index = (index + 1) % pattern.length; }
        const dashes = [];
        let current = index % 2 === 0 ? [path[0]] : null;
        for (let i = 0; i + 1 < path.length; i++) {
            const [ax, ay] = path[i], [bx, by] = path[i + 1];
            const length = Math.hypot(bx - ax, by - ay);
            if (length === 0) continue;
            let at = 0;
            for (;;) {
                const left = pattern[index] - used;
                if (at + left > length) { used += length - at; break; }
                at += left; used = 0;
                const point = [ax + (bx - ax) * at / length, ay + (by - ay) * at / length];
                if (index % 2 === 0) { current.push(point); dashes.push(current); current = null; }
                index = (index + 1) % pattern.length;
                if (index % 2 === 0) current = [point];
            }
            if (current && (current.at(-1)[0] !== bx || current.at(-1)[1] !== by)) current.push([bx, by]);
        }
        if (current && current.length > 1) dashes.push(current);
        return dashes;
    }

    // Pixels a nominal-width dash segment lights (see Nominal pens above), for an axis-aligned
    // segment. The diamonds a horizontal line at y = m meets: when m is half-way between rows, the
    // bottom corners (c, m) of row m - 1/2 only; otherwise the open chords (c - h, c + h) of row
    // round(m), h = 1/2 - |m - row|, plus the right corner c + 1/2 when the line runs through the
    // centers. A vertical line is the same with the axes swapped (right corners, bottom corner).
    function nominalDashPixels(x0, y0, x1, y1, pixels) {
        [x0, y0, x1, y1] = [Raster.fixed(x0), Raster.fixed(y0), Raster.fixed(x1), Raster.fixed(y1)];
        const horizontal = y0 === y1;
        const [a0, a1, m] = horizontal ? [x0, x1, y0] : [y0, y1, x0];
        if (a0 === a1) return;
        const low = Math.min(a0, a1), high = Math.max(a0, a1);
        const between = m - Math.floor(m) === 0.5;
        const cell = between ? m - 0.5 : Math.round(m), half = between ? 0 : 0.5 - Math.abs(m - cell), corner = m === cell;
        const inside = (a, c) => between ? a === c : (a > c - half && a < c + half) || (corner && a === c + half);
        for (let c = Math.floor(low) - 1; c <= Math.ceil(high) + 1; c++) {
            const meets = between ? low <= c && c <= high : (low < c + half && high > c - half) || (corner && low <= c + half && c + half <= high);
            // The segment's end pixel stays unlit: a GDI line leaves its last pixel out.
            if (meets && !inside(a1, c)) pixels.add(pixelKey(horizontal ? c : cell, horizontal ? cell : c));
        }
    }
    // gdiplus-raster.mjs's pixel set key (pixelSetMask decodes it).
    const pixelKey = (x, y) => (y + 0x8000) * 0x10000 + (x + 0x8000);

    // One dash widened to an outline polygon (see Wide pens above).
    function dashOutline(points, width, miterLimit) {
        const half = width / 2, normals = [];
        for (let i = 0; i + 1 < points.length; i++) {
            const dx = points[i + 1][0] - points[i][0], dy = points[i + 1][1] - points[i][1], length = Math.hypot(dx, dy);
            normals.push([dy / length * half, -dx / length * half]);   // the left side in y-down device space
        }
        const offset = (point, normal, sign) => [point[0] + sign * normal[0], point[1] + sign * normal[1]];
        const left = [offset(points[0], normals[0], 1)], right = [offset(points[0], normals[0], -1)];
        for (let i = 1; i + 1 < points.length; i++) {
            const n0 = normals[i - 1], n1 = normals[i], vertex = points[i];
            const cross = n0[0] * n1[1] - n0[1] * n1[0], dot = n0[0] * n1[0] + n0[1] * n1[1];
            if (cross === 0 && dot > 0) continue;
            const direct = sign => [offset(vertex, n0, sign), offset(vertex, n1, sign)];
            const miter = sign => {
                const bx = n0[0] + n1[0], by = n0[1] + n1[1], length = Math.hypot(bx, by);
                const reach = half / Math.sqrt(Math.max(1e-12, (1 + dot / (half * half)) / 2));
                return length > 1e-12 && reach / half <= miterLimit
                    ? [[vertex[0] + sign * bx / length * reach, vertex[1] + sign * by / length * reach]] : direct(sign);
            };
            // A right turn (cross > 0 in y-down space) puts the left side outside the corner.
            left.push(...(cross > 0 ? miter(1) : direct(1)));
            right.push(...(cross > 0 ? direct(-1) : miter(-1)));
        }
        left.push(offset(points.at(-1), normals.at(-1), 1));
        right.push(offset(points.at(-1), normals.at(-1), -1));
        return [...left, ...right.reverse()];
    }

    function strokeDashed(graphics, pen, figures, entryName, inDevice) {
        const fail = what => { throw Error("StandardWasm gdiplus!" + entryName + ": dashed pens (DashStyle " + pen.dashStyle + ") " + what + " are not implemented"); };
        if (inDevice) fail("on paths, ellipses and curves");
        const matrix = deviceMatrix(graphics);
        if (matrix[0] !== 1 || matrix[1] !== 0 || matrix[2] !== 0 || matrix[3] !== 1) fail("under a scaling, rotating or shearing transform");
        if (antialiased(graphics)) fail("with antialiasing");
        const width = penWidth(graphics, pen, matrix);
        if (pen.alignment !== 0 && width > 1) fail("with pen alignment " + pen.alignment);
        const pattern = pen.dashStyle === 5 ? pen.dashArray : dashPatterns[pen.dashStyle];
        if (pattern.length % 2) fail("with an odd-length dash array");
        if (width > 1 && !Number.isInteger(width)) fail("of width " + width);
        if (width > 1 && pen.dashCap !== 0) fail("of width " + width + " with DashCap " + pen.dashCap);
        if (width <= 1 && pen.dashCap !== 0 && pen.dashCap !== 2 && pen.dashCap !== 3) fail("with DashCap " + pen.dashCap);
        if (width <= 1 && !opaqueSolid(pen.brush)) fail("of nominal width with a translucent or non-solid brush");
        const scale = Math.max(width, 1), shift = pixelShift(graphics);
        const device = figures.map(({ points, closed }) => ({ closed,
            points: points.map(([x, y]) => { const [dx, dy] = Raster.apply(matrix, x, y); return [dx + shift, dy + shift]; }) }));
        for (const { points, closed } of device)
            for (let i = 0; i + 1 < points.length + (closed ? 1 : 0); i++) {
                const [x0, y0] = points[i], [x1, y1] = points[(i + 1) % points.length];
                if (x0 !== x1 && y0 !== y1) fail("on diagonal segments");
            }
        const bounds = targetBounds(graphics, entryName);
        let mask;
        if (width <= 1) {
            const pixels = new Set();
            for (const { points, closed } of device)
                for (const dash of dashFigure(points, closed, pattern.map(v => v * scale), pen.dashOffset * scale))
                    for (let i = 0; i + 1 < dash.length; i++) nominalDashPixels(...dash[i], ...dash[i + 1], pixels);
            mask = Raster.pixelSetMask(pixels, bounds);
        } else {
            const polygons = [];
            for (const { points, closed } of device) {
                const dashes = dashFigure(points, closed, pattern.map(v => v * scale), pen.dashOffset * scale);
                if (dashes.length === 0) {
                    // The whole figure fell in a gap: GDI+ strokes it solid (measured on open figures).
                    if (closed) fail("on a closed figure shorter than one gap");
                    const distinct = points.filter((p, i) => i === 0 || p[0] !== points[i - 1][0] || p[1] !== points[i - 1][1]);
                    if (distinct.length > 1) polygons.push(dashOutline(distinct, width, pen.miterLimit));
                }
                for (const dash of dashes) polygons.push(dashOutline(dash, width, pen.miterLimit));
            }
            mask = Raster.fillMask(polygons, { winding: true, antialias: false, clipBounds: bounds });
        }
        Raster.compositeMask(graphics.target, mask, shaderOf(graphics, pen.brush, entryName), clipTest(graphics), false);
        return Ok;
    }

    // Strokes polylines given in world coordinates: [{ points, closed }].
    // figures are in world coordinates, or in device coordinates when inDevice is set.
    function strokeFigures(graphics, pen, figures, entryName, inDevice = false) {
        if (pen.dashStyle !== 0) return strokeDashed(graphics, pen, figures, entryName, inDevice);
        const matrix = deviceMatrix(graphics);
        const width = penWidth(graphics, pen, matrix);
        if (pen.alignment !== 0 && width > 1)
            throw Error("StandardWasm gdiplus!" + entryName + ": pen alignment " + pen.alignment + " wider than one pixel is not implemented");
        if (antialiased(graphics)) approximate("antialiased strokes");
        const shift = pixelShift(graphics);
        const device = figures.map(({ points, closed }) => ({ closed,
            points: points.map(([x, y]) => { const [dx, dy] = inDevice ? [x, y] : Raster.apply(matrix, x, y); return [dx + shift, dy + shift]; }) }));
        const bounds = targetBounds(graphics, entryName);
        let mask;
        if (width <= 1 && !antialiased(graphics)) {
            const pixels = new Set();
            for (const { points, closed } of device) {
                const count = closed ? points.length : points.length - 1;
                for (let i = 0; i < count; i++) {
                    const [x0, y0] = points[i], [x1, y1] = points[(i + 1) % points.length];
                    Raster.thinLinePixels(x0, y0, x1, y1, pixels, opaqueSolid(pen.brush));
                }
            }
            mask = Raster.pixelSetMask(pixels, bounds);
        } else {
            const polygons = device.flatMap(({ points, closed }) => Raster.widenPolyline(points, Math.max(width, 1), closed, pen.miterLimit));
            mask = Raster.fillMask(polygons, { winding: true, antialias: antialiased(graphics), clipBounds: bounds });
        }
        Raster.compositeMask(graphics.target, mask, shaderOf(graphics, pen.brush, entryName), clipTest(graphics), false);
        return Ok;
    }

    const rectPolygon = (matrix, x, y, width, height) =>
        [[x, y], [x + width, y], [x + width, y + height], [x, y + height]].map(([px, py]) => Raster.apply(matrix, px, py));

    // A path's figures flattened in world coordinates.
    // A path's figures in device coordinates: Beziers are affine-invariant, so the control points
    // are transformed first and the curves flattened in device space.
    const flattenTolerance = graphics => antialiased(graphics) ? antialiasedFlatness : aliasedFlatness;
    const flattenPath = (path, matrix, tolerance) => path.figures.filter(f => f.points.length).map(f => (f.types.includes(3) &&
        approximate("Bezier flattening"), {
        points: Raster.flattenFigure({ ...f, points: f.points.map(([x, y]) => Raster.apply(matrix, x, y)) }, tolerance), closed: f.closed }));

    function isRectanglePath(path) {
        if (path.figures.length !== 1) return false;
        const { points, types } = path.figures[0];
        if (types.some(t => t === 3)) return false;
        const p = points.length === 5 && points[4][0] === points[0][0] && points[4][1] === points[0][1] ? points.slice(0, 4) : points;
        if (p.length !== 4) return false;
        return [0, 1, 2, 3].every(i => { const a = p[i], b = p[(i + 1) % 4]; return a[0] === b[0] || a[1] === b[1]; }) &&
            (p[0][0] === p[1][0]) !== (p[1][0] === p[2][0]);
    }

    // ------------------------------------------------------------ paths

    function currentFigure(path) {
        let figure = path.figures.at(-1);
        if (!figure || figure.closed || figure.ended) { figure = { points: [], types: [], closed: false }; path.figures.push(figure); }
        return figure;
    }
    function addPoints(path, points, type) {
        const figure = currentFigure(path);
        points.forEach((point, i) => {
            const first = figure.points.length === 0;
            if (i === 0 && !first) {
                const last = figure.points.at(-1);
                if (last[0] === point[0] && last[1] === point[1]) return;
                figure.points.push(point); figure.types.push(1);
                return;
            }
            figure.points.push(point);
            figure.types.push(first ? 0 : i === 0 ? 1 : type);
        });
    }

    // Win32Web: cardinal splines (DrawCurve, DrawClosedCurve, AddPathCurve...) as cubic Beziers through the points.
    // Each point's tangent is its neighbours' difference scaled by tension * 0.3, and an open curve's end tangents
    // point at the next point, as Wine's gdiplus builds them (calc_curve_bezier, TENSION_CONST); GDI+'s own
    // construction is not recorded, so this is a declared approximation ("cardinal spline construction").
    // The documented default tension is 0.5; 0 gives straight segments.
    const defaultTension = 0.5;
    function curveFigure(points, tension, closed) {
        approximate("cardinal spline construction");
        const t = tension * 0.3, n = points.length;
        const at = i => points[(i + n) % n];
        const tangent = i => [at(i + 1)[0] - at(i - 1)[0], at(i + 1)[1] - at(i - 1)[1]];
        const out = [points[0]], types = [0];
        const segments = closed ? n : n - 1;
        for (let i = 0; i < segments; i++) {
            const p0 = at(i), p1 = at(i + 1);
            let c1, c2;
            if (!closed && i === 0) c1 = [p0[0] + t * (p1[0] - p0[0]), p0[1] + t * (p1[1] - p0[1])];
            else { const d = tangent(i); c1 = [p0[0] + t * d[0], p0[1] + t * d[1]]; }
            if (!closed && i === n - 2) c2 = [p1[0] + t * (p0[0] - p1[0]), p1[1] + t * (p0[1] - p1[1])];
            else { const d = tangent(i + 1); c2 = [p1[0] - t * d[0], p1[1] - t * d[1]]; }
            out.push(c1, c2, closed && i === n - 1 ? [...points[0]] : p1);
            types.push(3, 3, 3);
        }
        return { points: out, types, closed };
    }
    // A point array read as PointF or Point, or null for a null address or too few points.
    function readPoints(state, entryName, address, count, read, minimum) {
        if ((address >>> 0) === 0 || count < minimum) return null;
        const values = read(state, entryName, address, 2 * count);
        return Array.from({ length: count }, (_, i) => [values[2 * i], values[2 * i + 1]]);
    }
    // Strokes or fills figures given in world coordinates (Beziers allowed), as GdipDrawPath / GdipFillPath do.
    function drawFigures(graphics, pen, figures, entryName) {
        return strokeFigures(graphics, pen, flattenPath({ figures }, deviceMatrix(graphics), flattenTolerance(graphics)), entryName, true);
    }
    function fillFigures(graphics, brush, figures, winding, entryName) {
        const polygons = flattenPath({ figures }, deviceMatrix(graphics), flattenTolerance(graphics)).map(f => f.points);
        return fillPolygons(graphics, brush, polygons, winding, entryName, false);
    }
    // The Bezier and curve drawing entries, each as PointF (the name) and Point (the name + "I").
    function curveEntries() {
        const entries = {};
        const both = (name, make) => { entries[name] = make(name, readFloats); entries[name + "I"] = make(name + "I", readInts); };
        const bezierRun = points => ({ points, types: points.map((_, i) => i ? 3 : 0), closed: false });
        both("GdipDrawBezier", (name, _read) => withGraphics(name, (state, graphics, penHandle, x1, y1, x2, y2, x3, y3, x4, y4) => {
            const pen = objectOf(penHandle, "pen");
            if (!pen) return InvalidParameter;
            return drawFigures(graphics, pen, [bezierRun([[x1, y1], [x2, y2], [x3, y3], [x4, y4]])], name);
        }));
        both("GdipDrawBeziers", (name, read) => withGraphics(name, (state, graphics, penHandle, address, count) => {
            const pen = objectOf(penHandle, "pen"), points = readPoints(state, name, address, count, read, 4);
            if (!pen || !points || (count - 1) % 3 !== 0) return InvalidParameter;
            return drawFigures(graphics, pen, [bezierRun(points)], name);
        }));
        const drawCurve = (name, read, address, count, offset, segments, tension, graphics, penHandle, state) => {
            const pen = objectOf(penHandle, "pen"), points = readPoints(state, name, address, count, read, 2);
            if (!pen || !points || tension < 0) return InvalidParameter;
            if (offset < 0 || segments < 1 || offset + segments > count - 1) return InvalidParameter;
            return drawFigures(graphics, pen, [curveFigure(points.slice(offset, offset + segments + 1), tension, false)], name);
        };
        both("GdipDrawCurve", (name, read) => withGraphics(name, (state, graphics, pen, address, count) =>
            drawCurve(name, read, address, count, 0, count - 1, defaultTension, graphics, pen, state)));
        both("GdipDrawCurve2", (name, read) => withGraphics(name, (state, graphics, pen, address, count, tension) =>
            drawCurve(name, read, address, count, 0, count - 1, tension, graphics, pen, state)));
        // Win32Web: DrawCurve3 draws segments offset .. offset + segments of the curve; as Wine does, its tangents come
        // from those points alone (part of the declared approximation).
        both("GdipDrawCurve3", (name, read) => withGraphics(name, (state, graphics, pen, address, count, offset, segments, tension) =>
            drawCurve(name, read, address, count, offset, segments, tension, graphics, pen, state)));
        const drawClosed = (name, read, state, graphics, penHandle, address, count, tension) => {
            const pen = objectOf(penHandle, "pen"), points = readPoints(state, name, address, count, read, 3);
            if (!pen || !points || tension < 0) return InvalidParameter;
            return drawFigures(graphics, pen, [curveFigure(points, tension, true)], name);
        };
        both("GdipDrawClosedCurve", (name, read) => withGraphics(name, (state, graphics, pen, address, count) =>
            drawClosed(name, read, state, graphics, pen, address, count, defaultTension)));
        both("GdipDrawClosedCurve2", (name, read) => withGraphics(name, (state, graphics, pen, address, count, tension) =>
            drawClosed(name, read, state, graphics, pen, address, count, tension)));
        const fillClosed = (name, read, state, graphics, brushHandle, address, count, tension, fillMode) => {
            const brush = objectOf(brushHandle, ...brushKinds), points = readPoints(state, name, address, count, read, 3);
            if (!brush || !points || tension < 0 || (fillMode !== 0 && fillMode !== 1)) return InvalidParameter;
            return fillFigures(graphics, brush, [curveFigure(points, tension, true)], fillMode === 1, name);
        };
        both("GdipFillClosedCurve", (name, read) => withGraphics(name, (state, graphics, brush, address, count) =>
            fillClosed(name, read, state, graphics, brush, address, count, defaultTension, 0)));
        both("GdipFillClosedCurve2", (name, read) => withGraphics(name, (state, graphics, brush, address, count, tension, fillMode) =>
            fillClosed(name, read, state, graphics, brush, address, count, tension, fillMode)));
        // Paths: a curve continues the open figure as a Bezier run; a closed curve is a figure of its own.
        const pathCurve = (name, read) => (state, handle, address, count, offset, segments, tension) => {
            const path = objectOf(handle, "path"), points = readPoints(state, name, address, count, read, 2);
            if (!path || !points || tension < 0 || offset < 0 || segments < 1 || offset + segments > count - 1) return InvalidParameter;
            const figure = curveFigure(points.slice(offset, offset + segments + 1), tension, false);
            addPoints(path, figure.points.slice(0, 1), 1);
            path.figures.at(-1).points.push(...figure.points.slice(1));
            path.figures.at(-1).types.push(...figure.types.slice(1));
            return Ok;
        };
        both("GdipAddPathCurve", (name, read) => entry(name, (state, handle, address, count) =>
            pathCurve(name, read)(state, handle, address, count, 0, count - 1, defaultTension)));
        both("GdipAddPathCurve2", (name, read) => entry(name, (state, handle, address, count, tension) =>
            pathCurve(name, read)(state, handle, address, count, 0, count - 1, tension)));
        both("GdipAddPathCurve3", (name, read) => entry(name, (state, handle, address, count, offset, segments, tension) =>
            pathCurve(name, read)(state, handle, address, count, offset, segments, tension)));
        const pathClosed = (name, read) => (state, handle, address, count, tension) => {
            const path = objectOf(handle, "path"), points = readPoints(state, name, address, count, read, 3);
            if (!path || !points || tension < 0) return InvalidParameter;
            path.figures.push(curveFigure(points, tension, true));
            return Ok;
        };
        both("GdipAddPathClosedCurve", (name, read) => entry(name, (state, handle, address, count) =>
            pathClosed(name, read)(state, handle, address, count, defaultTension)));
        both("GdipAddPathClosedCurve2", (name, read) => entry(name, (state, handle, address, count, tension) =>
            pathClosed(name, read)(state, handle, address, count, tension)));
        return entries;
    }

    // ------------------------------------------------------------ the registry

    // A Graphics target over an HDC (a snapshot, see the header). A DC whose selected bitmap has
    // no 32-bpp surface still yields a Graphics, as on Windows; drawing on it is then the named
    // error lane D's host raised.
    function hdcTarget(hdc) {
        let target;
        try { target = gdi.drawingTarget(hdc); }
        catch (error) { return { target: null, targetError: String(error.message).replace(/^StandardWasm [^:]*: /, "") }; }
        if (!target) return { status: OutOfMemory };
        return { target: { ...target, gdi: true } };
    }

    const graphicsDefaults = () => ({
        world: Raster.identity(), pageUnit: UnitDisplay, pageScale: 1, smoothing: 3, pixelOffset: 0, textHint: 0, textContrast: 4,
        interpolation: 3, compositingMode: 0, compositingQuality: 0, clip: null
    });
    // Win32Web: the Graphics' compositing settings as its target's flags, which gdiplus-raster.mjs reads: SourceCopy, and
    // gamma-corrected blending (carrying the approximation hook for what was not recorded).
    function syncCompositing(graphics) {
        if (!graphics.target) return;
        graphics.target.sourceCopy = graphics.compositingMode === 1;
        graphics.target.gammaCompositing = graphics.compositingQuality === 2 || graphics.compositingQuality === 3 ? { approximate } : false;
    }
    const snapshot = graphics => ({ world: [...graphics.world], pageUnit: graphics.pageUnit, pageScale: graphics.pageScale,
        smoothing: graphics.smoothing, pixelOffset: graphics.pixelOffset, textHint: graphics.textHint, textContrast: graphics.textContrast,
        interpolation: graphics.interpolation, compositingMode: graphics.compositingMode, compositingQuality: graphics.compositingQuality,
        clip: graphics.clip && structuredClone(graphics.clip) });

    function isVisibleRect(state, graphics, x, y, width, height, out) {
        if ((out >>> 0) === 0) return InvalidParameter;
        if (!graphics.target) throw Error("StandardWasm gdiplus!GdipIsVisibleRect on the desktop Graphics is not supported");
        const [a, b, c, d, e, f] = deviceMatrix(graphics);
        const corners = [[x, y], [x + width, y], [x, y + height], [x + width, y + height]].map(([px, py]) => [a * px + c * py + e, b * px + d * py + f]);
        const [cl, ct, cr, cb] = graphics.target.clip.length ? Region.boundingBox(graphics.target.clip) : [0, 0, 0, 0];
        const [dx, dy] = graphics.target.offset;
        const left = Math.max(Math.floor(Math.min(...corners.map(p => p[0]))), cl - dx), right = Math.min(Math.ceil(Math.max(...corners.map(p => p[0]))), cr - dx);
        const top = Math.max(Math.floor(Math.min(...corners.map(p => p[1]))), ct - dy), bottom = Math.min(Math.ceil(Math.max(...corners.map(p => p[1]))), cb - dy);
        const inside = clipTest(graphics);
        let visible = 0;
        for (let py = top; py < bottom && !visible; py++)
            for (let px = left; px < right; px++) if (inside(px, py)) { visible = 1; break; }
        writeUint(state, "GdipIsVisibleRect", out, visible);
        return Ok;
    }

    function withGraphics(name, body) {
        return entry(name, (state, handle, ...args) => {
            const { graphics, status } = graphicsOf(handle);
            return graphics ? body(state, graphics, ...args) : status;
        });
    }

    function setter(field, valid) {
        return (state, graphics, value) => {
            if (!valid(value)) return InvalidParameter;
            graphics[field] = value;
            return Ok;
        };
    }
    function getter(name, field) {
        return withGraphics(name, (state, graphics, out) => {
            if ((out >>> 0) === 0) return InvalidParameter;
            writeInt(state, name, out, graphics[field]);
            return Ok;
        });
    }

    function deleter(name, ...kinds) {
        return entry(name, (state, handle) => {
            const object = objectOf(handle, ...kinds);
            if (!object) return InvalidParameter;
            objects.delete(handle >>> 0);
            return Ok;
        });
    }

    function createInto(name, out, object) {
        return (state) => {
            if ((out >>> 0) === 0) return InvalidParameter;
            writeUint(state, name, out, mint(object));
            return Ok;
        };
    }

    const newPen = (brush, width, unit) => ({ kind: "pen", brush, width, unit, dashStyle: 0, dashArray: [], dashOffset: 0, dashCap: 0,
        alignment: 0, miterLimit: 10 });
    const validUnit = unit => unit >= UnitWorld && unit <= UnitMillimeter;

    const api = {
        GdiplusStartup(state, token, input, output) {
            if ((token >>> 0) === 0 || (input >>> 0) === 0) return InvalidParameter;
            const data = view(state, "GdiplusStartup", input, 16);
            const version = data.getUint32(0, true);
            if (version < 1 || version > 3) return UnsupportedGdiplusVersion;
            if (data.getInt32(4, true) !== 0)
                throw Error("StandardWasm gdiplus!GdiplusStartup: a debug event callback is not supported");
            if (data.getInt32(8, true) !== 0) {
                if ((output >>> 0) === 0) return InvalidParameter;
                throw Error("StandardWasm gdiplus!GdiplusStartup: SuppressBackgroundThread (notification hooks) is not supported");
            }
            startups++;
            writeUint(state, "GdiplusStartup", token, startups);
            return Ok;
        },
        GdiplusShutdown(state, token) {
            if (startups > 0) startups--;
            if (startups === 0) objects.clear();
        },

        // ---------------------------------------------------- graphics
        GdipCreateFromHDC: entry("GdipCreateFromHDC", (state, hdc, out) => {
            if ((out >>> 0) === 0) return InvalidParameter;
            const { target, targetError, status } = hdcTarget(hdc);
            if (status) return status;
            writeUint(state, "GdipCreateFromHDC", out, mint({ kind: "graphics", hdc: hdc >>> 0, target, targetError, ...graphicsDefaults(), saved: [] }));
            return Ok;
        }),
        GdipCreateFromHWND: entry("GdipCreateFromHWND", (state, hwnd, out) => {
            if ((out >>> 0) === 0) return InvalidParameter;
            if ((hwnd >>> 0) === 0) {
                // The desktop: transforms, DPI and measuring work; drawing fails with a named error. Win32Web: its
                // GetHdc lends the screen DC (GetDC(NULL)), released by ReleaseHdc, as Windows does.
                let screen = null;
                const lendDC = () => {
                    if (typeof windowDC !== "function")
                        throw Error("StandardWasm gdiplus!GdipGetDC: the desktop's DC needs window DCs connected to the GDI+ host");
                    screen = windowDC(0);
                    if (!screen?.hdc) throw Error("StandardWasm gdiplus!GdipGetDC: the screen DC (GetDC(NULL)) is not available");
                    return screen.hdc;
                };
                const returnDC = () => { screen?.release(); screen = null; };
                writeUint(state, "GdipCreateFromHWND", out, mint({ kind: "graphics", hdc: 0, target: null, ...graphicsDefaults(), saved: [], lendDC, returnDC }));
                return Ok;
            }
            if (typeof windowDC !== "function")
                throw Error("StandardWasm gdiplus!GdipCreateFromHWND: window DCs are not connected to the GDI+ host yet (lane C handoff)");
            const { hdc, release } = windowDC(hwnd >>> 0);
            const { target, targetError, status } = hdcTarget(hdc);
            if (status) return status;
            writeUint(state, "GdipCreateFromHWND", out, mint({ kind: "graphics", hdc, release, target, targetError, ...graphicsDefaults(), saved: [] }));
            return Ok;
        }),
        GdipDeleteGraphics: entry("GdipDeleteGraphics", (state, handle) => {
            const graphics = objectOf(handle, "graphics");
            if (!graphics) return InvalidParameter;
            if (graphics.dcOut) return ObjectBusy;
            graphics.release?.();
            objects.delete(handle >>> 0);
            return Ok;
        }),
        // Win32Web: GdipFlush(graphics, intention). This host draws each call into the target as it is made, so
        // there is nothing pending: Ok for a Graphics (ObjectBusy while its DC is out, as other calls), else
        // InvalidParameter. Both FlushIntentionFlush (0) and FlushIntentionSync (1) are accepted.
        GdipFlush: entry("GdipFlush", (state, handle, intention) => {
            const graphics = objectOf(handle, "graphics");
            if (!graphics || (intention !== 0 && intention !== 1)) return InvalidParameter;
            if (graphics.dcOut) return ObjectBusy;
            return Ok;
        }),
        GdipGetDC: entry("GdipGetDC", (state, handle, out) => {
            const graphics = objectOf(handle, "graphics");
            if (!graphics || (out >>> 0) === 0) return InvalidParameter;
            if (graphics.dcOut) return ObjectBusy;
            // A bitmap's Graphics lends a DC over a copy of its pixels (gdiplus-images.mjs).
            const hdc = graphics.lendDC ? graphics.lendDC(state) : graphics.hdc;
            if (!hdc) throw Error("StandardWasm gdiplus!GdipGetDC: a Graphics from GdipCreateFromHWND(NULL) (the desktop) has no DC in the browser host");
            graphics.dcOut = hdc;
            writeUint(state, "GdipGetDC", out, hdc);
            return Ok;
        }),
        GdipReleaseDC: entry("GdipReleaseDC", (state, handle, hdc) => {
            const graphics = objectOf(handle, "graphics");
            if (!graphics) return InvalidParameter;
            if (!graphics.dcOut || (hdc >>> 0) !== graphics.dcOut) return InvalidParameter;
            graphics.returnDC?.(state, hdc >>> 0);
            graphics.dcOut = false;
            return Ok;
        }),
        GdipSaveGraphics: withGraphics("GdipSaveGraphics", (state, graphics, out) => {
            if ((out >>> 0) === 0) return InvalidParameter;
            const token = nextState++;
            graphics.saved.push({ token, state: snapshot(graphics) });
            writeUint(state, "GdipSaveGraphics", out, token);
            return Ok;
        }),
        GdipRestoreGraphics: withGraphics("GdipRestoreGraphics", (state, graphics, token) => {
            const index = graphics.saved.findIndex(entry => entry.token === token >>> 0);
            // An unknown or already restored state is ignored, as in GDI+.
            if (index < 0) return Ok;
            Object.assign(graphics, graphics.saved[index].state);
            syncCompositing(graphics);
            graphics.saved.length = index;
            return Ok;
        }),

        GdipGetWorldTransform: withGraphics("GdipGetWorldTransform", (state, graphics, matrix) => {
            const target = objectOf(matrix, "matrix");
            if (!target) return InvalidParameter;
            target.elements = [...graphics.world];
            return Ok;
        }),
        GdipSetWorldTransform: withGraphics("GdipSetWorldTransform", (state, graphics, matrix) => {
            const source = objectOf(matrix, "matrix");
            if (!source) return InvalidParameter;
            graphics.world = [...source.elements];
            return Ok;
        }),
        GdipResetWorldTransform: withGraphics("GdipResetWorldTransform", (state, graphics) => { graphics.world = Raster.identity(); return Ok; }),
        GdipTranslateWorldTransform: withGraphics("GdipTranslateWorldTransform", (state, graphics, dx, dy, mode) => {
            if (mode !== 0 && mode !== 1) return InvalidParameter;
            graphics.world = order(graphics.world, [1, 0, 0, 1, dx, dy], mode);
            return Ok;
        }),
        GdipScaleWorldTransform: withGraphics("GdipScaleWorldTransform", (state, graphics, sx, sy, mode) => {
            if (mode !== 0 && mode !== 1) return InvalidParameter;
            graphics.world = order(graphics.world, [sx, 0, 0, sy, 0, 0], mode);
            return Ok;
        }),
        GdipMultiplyWorldTransform: withGraphics("GdipMultiplyWorldTransform", (state, graphics, matrix, mode) => {
            const source = objectOf(matrix, "matrix");
            if (!source || (mode !== 0 && mode !== 1)) return InvalidParameter;
            graphics.world = order(graphics.world, source.elements, mode);
            return Ok;
        }),
        GdipSetPageUnit: withGraphics("GdipSetPageUnit", (state, graphics, unit) => {
            if (unit <= UnitWorld || unit > UnitMillimeter) return InvalidParameter;
            graphics.pageUnit = unit;
            return Ok;
        }),
        GdipGetPageUnit: getter("GdipGetPageUnit", "pageUnit"),
        GdipSetPageScale: withGraphics("GdipSetPageScale", (state, graphics, scale) => {
            if (!(scale > 0) || scale > 1000000000) return InvalidParameter;
            graphics.pageScale = scale;
            return Ok;
        }),
        GdipGetPageScale: withGraphics("GdipGetPageScale", (state, graphics, out) => {
            if ((out >>> 0) === 0) return InvalidParameter;
            writeFloat(state, "GdipGetPageScale", out, graphics.pageScale);
            return Ok;
        }),
        // Win32Web: CompositingQuality (measured on Windows 11 x64 by tools/GdiPlusCompositingQuality): Default,
        // HighSpeed and AssumeLinear blend as this host does; HighQuality and GammaCorrected blend translucent
        // pixels gamma-corrected, as recorded by tools/GdiPlusGammaCompositing (gdiplus-gamma.mjs; what was not
        // recorded is a named error in gdiplus-raster.mjs), and opaque drawing is exact. The value reads back as set.
        GdipSetCompositingQuality: withGraphics("GdipSetCompositingQuality", (state, graphics, quality) => {
            if (quality < 0 || quality > 4) return InvalidParameter;
            graphics.compositingQuality = quality;
            syncCompositing(graphics);
            return Ok;
        }),
        // Win32Web: CompositingMode (measured on Windows by tools/GdiPlusGammaCompositing's sourcecopy mode): SourceOver (0)
        // blends; SourceCopy (1) replaces each covered pixel with the brush premultiplied, scaled by the pixel's coverage
        // on antialiased edges, whatever the compositing quality.
        GdipSetCompositingMode: withGraphics("GdipSetCompositingMode", (state, graphics, mode) => {
            if (mode !== 0 && mode !== 1) return InvalidParameter;
            graphics.compositingMode = mode;
            syncCompositing(graphics);
            return Ok;
        }),
        GdipGetCompositingMode: withGraphics("GdipGetCompositingMode", (state, graphics, out) => {
            if ((out >>> 0) === 0) return InvalidParameter;
            writeInt(state, "GdipGetCompositingMode", out, graphics.compositingMode ?? 0);
            return Ok;
        }),
        GdipGetCompositingQuality: withGraphics("GdipGetCompositingQuality", (state, graphics, out) => {
            if ((out >>> 0) === 0) return InvalidParameter;
            writeInt(state, "GdipGetCompositingQuality", out, graphics.compositingQuality ?? 0);
            return Ok;
        }),
        GdipSetSmoothingMode: withGraphics("GdipSetSmoothingMode", (state, graphics, mode) => {
            if (mode === 5) throw Error("StandardWasm gdiplus!GdipSetSmoothingMode: SmoothingModeAntiAlias8x8 is not implemented");
            if (mode < 0 || mode > 4) return InvalidParameter;
            // Default and HighSpeed read back as None, HighQuality as AntiAlias.
            graphics.smoothing = mode === 0 || mode === 1 ? 3 : mode === 2 ? 4 : mode;
            return Ok;
        }),
        GdipGetSmoothingMode: getter("GdipGetSmoothingMode", "smoothing"),
        GdipSetPixelOffsetMode: withGraphics("GdipSetPixelOffsetMode", (state, graphics, mode) => {
            if (mode < 0 || mode > 4) return InvalidParameter;
            graphics.pixelOffset = mode;
            return Ok;
        }),
        GdipGetPixelOffsetMode: getter("GdipGetPixelOffsetMode", "pixelOffset"),
        GdipSetInterpolationMode: withGraphics("GdipSetInterpolationMode", (state, graphics, mode) => {
            if (mode < 0 || mode > 7) return InvalidParameter;
            // Default and Low mean Bilinear, High means HighQualityBicubic.
            graphics.interpolation = mode === 0 || mode === 1 ? 3 : mode === 2 ? 7 : mode;
            return Ok;
        }),
        GdipGetInterpolationMode: getter("GdipGetInterpolationMode", "interpolation"),
        GdipSetTextRenderingHint: withGraphics("GdipSetTextRenderingHint", setter("textHint", mode => mode >= 0 && mode <= 5)),
        GdipGetTextRenderingHint: getter("GdipGetTextRenderingHint", "textHint"),
        // Win32Web: the gamma of anti-aliased text, 0..12 (default 4, documented). Measured: it changes AntiAliasGridFit,
        // AntiAlias and ClearType text, not SingleBitPerPixelGridFit; gdiplus-text.mjs draws only what was recorded.
        GdipSetTextContrast: withGraphics("GdipSetTextContrast", setter("textContrast", contrast => contrast >= 0 && contrast <= 12)),
        GdipGetTextContrast: getter("GdipGetTextContrast", "textContrast"),
        GdipGetDpiX: withGraphics("GdipGetDpiX", (state, graphics, out) => { writeFloat(state, "GdipGetDpiX", out, dpi); return Ok; }),
        GdipGetDpiY: withGraphics("GdipGetDpiY", (state, graphics, out) => { writeFloat(state, "GdipGetDpiY", out, dpi); return Ok; }),
        // A 32-bpp target represents every color exactly.
        GdipGetNearestColor: withGraphics("GdipGetNearestColor", (state, graphics, address) => (address >>> 0) === 0 ? InvalidParameter : Ok),
        GdipGraphicsClear: withGraphics("GdipGraphicsClear", (state, graphics, argb) => {
            const bounds = targetBounds(graphics, "GdipGraphicsClear");
            // The target's rectangle (what a mask of it covers; its coverage was never read).
            const mask = { left: bounds[0], top: bounds[1], width: Math.max(0, bounds[2] - bounds[0]), height: Math.max(0, bounds[3] - bounds[1]) };
            const color = argb >>> 0, opaque = color >>> 24 === 255 && graphics.target.gdi === true;
            // Clear copies the premultiplied color, without blending; an opaque color takes GDI's path.
            const [a, r, g, b] = Raster.premultiply(color);
            const { surface, origin: [ox, oy], offset: [dx, dy] } = graphics.target;
            const test = clipTest(graphics);
            // Win32Web (performance): only the mask's rectangle on the surface is read and written, and the clip's row
            // spans replace the per-pixel test where it has them (the same pixels change).
            const left = Math.max(mask.left, -dx - ox), top = Math.max(mask.top, -dy - oy);
            const right = Math.min(mask.left + mask.width, surface.width - dx - ox), bottom = Math.min(mask.top + mask.height, surface.height - dy - oy);
            if (right <= left || bottom <= top) return Ok;
            const width = right - left;
            const value = opaque ? (color & 0xffffff) >>> 0 : ((a << 24) | (r << 16) | (g << 8) | b) >>> 0;
            // Win32Web (performance): with the clip's row spans the surface fills them directly (the same pixels, the
            // same value) instead of reading and writing back the rectangle.
            if (test.spans && typeof surface.fillRects === "function") {
                const rects = [];
                for (let y = top; y < bottom; y++)
                    for (const [from, to] of test.spans(y)) {
                        const l = Math.max(from, left), r = Math.min(to, right);
                        if (r > l) rects.push([l + dx + ox, y + dy + oy, r + dx + ox, y + 1 + dy + oy]);
                    }
                if (rects.length) surface.fillRects(rects, value, 13); // R2_COPYPEN
                return Ok;
            }
            const pixels = surface.read(left + dx + ox, top + dy + oy, width, bottom - top);
            let changed = false;
            for (let y = top; y < bottom; y++)
                for (const [from, to] of test.spans ? test.spans(y) : [[left, right]])
                    for (let x = Math.max(from, left), end = Math.min(to, right); x < end; x++) {
                        if (!test.spans && !test(x, y)) continue;
                        pixels[(y - top) * width + x - left] = value;
                        changed = true;
                    }
            if (changed) surface.write(left + dx + ox, top + dy + oy, width, bottom - top, pixels);
            return Ok;
        }),

        // ---------------------------------------------------- clipping
        GdipSetClipRect: withGraphics("GdipSetClipRect", (state, graphics, x, y, width, height, mode) => {
            return setClip(graphics, transformRegion({ rect: normalized(x, y, width, height) }, deviceMatrix(graphics)), mode);
        }),
        GdipSetClipRegion: withGraphics("GdipSetClipRegion", (state, graphics, handle, mode) => {
            const region = objectOf(handle, "region");
            if (!region) return InvalidParameter;
            return setClip(graphics, transformRegion(region.shape, deviceMatrix(graphics)), mode);
        }),
        // Win32Web: GdipIsVisibleRect(I): whether any device pixel the world rectangle covers is inside the
        // visible clip (the DC's clip and the Graphics' own), tested per pixel with the same rule as drawing.
        GdipIsVisibleRect: withGraphics("GdipIsVisibleRect", (state, graphics, x, y, width, height, out) => isVisibleRect(state, graphics, x, y, width, height, out)),
        GdipIsVisibleRectI: withGraphics("GdipIsVisibleRectI", (state, graphics, x, y, width, height, out) => isVisibleRect(state, graphics, x | 0, y | 0, width | 0, height | 0, out)),
        GdipResetClip: withGraphics("GdipResetClip", (state, graphics) => { graphics.clip = null; return Ok; }),
        // Win32Web: GdipGetClipBounds(I): the bounds of the Graphics' clip in world coordinates, which is
        // GdipGetClip followed by GdipGetRegionBounds (the infinite region's bounds when no clip is set).
        GdipGetClipBounds: withGraphics("GdipGetClipBounds", (state, graphics, out) => {
            if ((out >>> 0) === 0) return InvalidParameter;
            const shape = graphics.clip ? transformRegion(graphics.clip, Raster.invert(deviceMatrix(graphics))) : infiniteRegion();
            const data = view(state, "GdipGetClipBounds", out, 16);
            regionBounds(shape, "GdipGetClipBounds").forEach((value, i) => data.setFloat32(4 * i, value, true));
            return Ok;
        }),
        GdipGetClipBoundsI: withGraphics("GdipGetClipBoundsI", (state, graphics, out) => {
            if ((out >>> 0) === 0) return InvalidParameter;
            const shape = graphics.clip ? transformRegion(graphics.clip, Raster.invert(deviceMatrix(graphics))) : infiniteRegion();
            const data = view(state, "GdipGetClipBoundsI", out, 16);
            regionBounds(shape, "GdipGetClipBoundsI").forEach((value, i) => data.setInt32(4 * i, Math.round(value), true));
            return Ok;
        }),
        GdipGetClip: withGraphics("GdipGetClip", (state, graphics, handle) => {
            const region = objectOf(handle, "region");
            if (!region) return InvalidParameter;
            const inverse = Raster.invert(deviceMatrix(graphics));
            region.shape = graphics.clip ? transformRegion(graphics.clip, inverse) : infiniteRegion();
            return Ok;
        }),
        GdipTranslateClip: withGraphics("GdipTranslateClip", (state, graphics, dx, dy) => {
            if (!graphics.clip || isInfinite(graphics.clip)) return Ok;
            const m = deviceMatrix(graphics);
            const [ox, oy] = [dx * m[0] + dy * m[2], dx * m[1] + dy * m[3]];
            graphics.clip = transformRegion(graphics.clip, [1, 0, 0, 1, ox, oy]);
            return Ok;
        }),

        // ---------------------------------------------------- matrices
        GdipCreateMatrix: entry("GdipCreateMatrix", (state, out) => createInto("GdipCreateMatrix", out, { kind: "matrix", elements: Raster.identity() })(state)),
        GdipCreateMatrix2: entry("GdipCreateMatrix2", (state, m11, m12, m21, m22, dx, dy, out) =>
            createInto("GdipCreateMatrix2", out, { kind: "matrix", elements: [m11, m12, m21, m22, dx, dy] })(state)),
        GdipDeleteMatrix: deleter("GdipDeleteMatrix", "matrix"),
        GdipTranslateMatrix: entry("GdipTranslateMatrix", (state, handle, dx, dy, mode) => {
            const matrix = objectOf(handle, "matrix");
            if (!matrix || (mode !== 0 && mode !== 1)) return InvalidParameter;
            matrix.elements = order(matrix.elements, [1, 0, 0, 1, dx, dy], mode).map(f32);
            return Ok;
        }),
        // Win32Web: the rest of the matrix API (documented; float32 elements, MatrixOrderPrepend 0 applies the new
        // transform first, MatrixOrderAppend 1 last). Rotation is by degrees, [cos, sin, -sin, cos]. InvertMatrix of a
        // singular matrix fails with InvalidParameter and leaves it unchanged.
        GdipCloneMatrix: entry("GdipCloneMatrix", (state, handle, out) => {
            const matrix = objectOf(handle, "matrix");
            if (!matrix || (out >>> 0) === 0) return InvalidParameter;
            writeUint(state, "GdipCloneMatrix", out, mint({ kind: "matrix", elements: [...matrix.elements] }));
            return Ok;
        }),
        GdipScaleMatrix: entry("GdipScaleMatrix", (state, handle, sx, sy, mode) => composeMatrix(handle, [sx, 0, 0, sy, 0, 0], mode)),
        GdipShearMatrix: entry("GdipShearMatrix", (state, handle, shx, shy, mode) => composeMatrix(handle, [1, shy, shx, 1, 0, 0], mode)),
        GdipRotateMatrix: entry("GdipRotateMatrix", (state, handle, angle, mode) => composeMatrix(handle, rotation(angle), mode)),
        GdipMultiplyMatrix: entry("GdipMultiplyMatrix", (state, handle, otherHandle, mode) => {
            const other = objectOf(otherHandle, "matrix");
            return other ? composeMatrix(handle, other.elements, mode) : InvalidParameter;
        }),
        GdipInvertMatrix: entry("GdipInvertMatrix", (state, handle) => {
            const matrix = objectOf(handle, "matrix");
            const inverse = matrix && Raster.invert(matrix.elements);
            if (!inverse) return InvalidParameter;
            matrix.elements = inverse.map(f32);
            return Ok;
        }),
        GdipIsMatrixIdentity: entry("GdipIsMatrixIdentity", (state, handle, out) => {
            const matrix = objectOf(handle, "matrix");
            if (!matrix || (out >>> 0) === 0) return InvalidParameter;
            writeInt(state, "GdipIsMatrixIdentity", out, matrix.elements.every((v, i) => v === [1, 0, 0, 1, 0, 0][i]) ? 1 : 0);
            return Ok;
        }),
        GdipIsMatrixInvertible: entry("GdipIsMatrixInvertible", (state, handle, out) => {
            const matrix = objectOf(handle, "matrix");
            if (!matrix || (out >>> 0) === 0) return InvalidParameter;
            writeInt(state, "GdipIsMatrixInvertible", out, Raster.invert(matrix.elements) ? 1 : 0);
            return Ok;
        }),
        GdipTransformMatrixPoints: entry("GdipTransformMatrixPoints", (state, handle, points, count) => mapMatrixPoints(state, "GdipTransformMatrixPoints", handle, points, count, false, false)),
        GdipTransformMatrixPointsI: entry("GdipTransformMatrixPointsI", (state, handle, points, count) => mapMatrixPoints(state, "GdipTransformMatrixPointsI", handle, points, count, true, false)),
        GdipVectorTransformMatrixPoints: entry("GdipVectorTransformMatrixPoints", (state, handle, points, count) => mapMatrixPoints(state, "GdipVectorTransformMatrixPoints", handle, points, count, false, true)),
        GdipVectorTransformMatrixPointsI: entry("GdipVectorTransformMatrixPointsI", (state, handle, points, count) => mapMatrixPoints(state, "GdipVectorTransformMatrixPointsI", handle, points, count, true, true)),
        GdipRotateWorldTransform: withGraphics("GdipRotateWorldTransform", (state, graphics, angle, mode) => {
            if (mode !== 0 && mode !== 1) return InvalidParameter;
            graphics.world = order(graphics.world, rotation(angle), mode);
            return Ok;
        }),
        GdipSetMatrixElements: entry("GdipSetMatrixElements", (state, handle, m11, m12, m21, m22, dx, dy) => {
            const matrix = objectOf(handle, "matrix");
            if (!matrix) return InvalidParameter;
            matrix.elements = [m11, m12, m21, m22, dx, dy];
            return Ok;
        }),
        GdipGetMatrixElements: entry("GdipGetMatrixElements", (state, handle, out) => {
            const matrix = objectOf(handle, "matrix");
            if (!matrix || (out >>> 0) === 0) return InvalidParameter;
            const data = view(state, "GdipGetMatrixElements", out, 24);
            matrix.elements.forEach((value, i) => data.setFloat32(4 * i, value, true));
            return Ok;
        }),
        GdipIsMatrixEqual: entry("GdipIsMatrixEqual", (state, first, second, out) => {
            const a = objectOf(first, "matrix"), b = objectOf(second, "matrix");
            if (!a || !b || (out >>> 0) === 0) return InvalidParameter;
            writeInt(state, "GdipIsMatrixEqual", out, a.elements.every((v, i) => f32(v) === f32(b.elements[i])) ? 1 : 0);
            return Ok;
        }),

        // ---------------------------------------------------- brushes
        // Win32Web: GdipCloneBrush, a new handle with a copy of the brush's state.
        GdipCloneBrush: entry("GdipCloneBrush", (state, handle, out) => {
            const brush = objectOf(handle, ...brushKinds);
            if (!brush || (out >>> 0) === 0) return InvalidParameter;
            writeUint(state, "GdipCloneBrush", out, mint(structuredClone(brush)));
            return Ok;
        }),
        GdipCreateSolidFill: entry("GdipCreateSolidFill", (state, argb, out) =>
            createInto("GdipCreateSolidFill", out, { kind: "solid", color: argb >>> 0 })(state)),
        GdipSetSolidFillColor: entry("GdipSetSolidFillColor", (state, handle, argb) => {
            const brush = objectOf(handle, "solid");
            if (!brush) return InvalidParameter;
            brush.color = argb >>> 0;
            return Ok;
        }),
        GdipGetSolidFillColor: entry("GdipGetSolidFillColor", (state, handle, out) => {
            const brush = objectOf(handle, "solid");
            if (!brush || (out >>> 0) === 0) return InvalidParameter;
            writeUint(state, "GdipGetSolidFillColor", out, brush.color);
            return Ok;
        }),
        GdipCreateLineBrushFromRect: entry("GdipCreateLineBrushFromRect", (state, rect, color1, color2, mode, wrap, out) => {
            if ((rect >>> 0) === 0 || (out >>> 0) === 0) return InvalidParameter;
            const [x, y, width, height] = readFloats(state, "GdipCreateLineBrushFromRect", rect, 4);
            // Windows' order and codes: a clamping wrap is invalid; a bad mode or an empty
            // rectangle fails creation with OutOfMemory.
            if (wrap < 0 || wrap > 3) return InvalidParameter;
            if (mode < 0 || mode > 3 || width === 0 || height === 0) return OutOfMemory;
            if (wrap !== 0)
                throw Error("StandardWasm gdiplus!GdipCreateLineBrushFromRect: wrap mode " + wrap + " (flipped tiling) is not implemented");
            writeUint(state, "GdipCreateLineBrushFromRect", out, mint({ kind: "linear", rect: [x, y, width, height],
                colors: [color1 >>> 0, color2 >>> 0], mode, wrap, transform: Raster.identity() }));
            return Ok;
        }),
        // Win32Web: a line gradient from an angle. At 0 and 90 degrees (scalable or not) GDI+ draws exactly the
        // Horizontal and Vertical modes' brush (measured pixel for pixel by tools/GdiPlusLineAngle), so those are that
        // brush; other angles are a named error.
        GdipCreateLineBrushFromRectWithAngle: entry("GdipCreateLineBrushFromRectWithAngle", (state, rect, color1, color2, angle, _scalable, wrap, out) => {
            const degrees = ((angle % 360) + 360) % 360;
            if (degrees !== 0 && degrees !== 90)
                throw Error("StandardWasm gdiplus!GdipCreateLineBrushFromRectWithAngle: angle " + angle + " (not 0 or 90 degrees) is not implemented");
            return api.GdipCreateLineBrushFromRect(state, rect, color1, color2, degrees === 0 ? 0 : 1, wrap, out);
        }),
        // Win32Web: a line gradient's blend: count factors and positions, positions from 0 to 1 (documented; else
        // InvalidParameter).
        GdipSetLineBlend: entry("GdipSetLineBlend", (state, handle, factors, positions, count) => {
            const brush = objectOf(handle, "linear");
            if (!brush || (factors >>> 0) === 0 || (positions >>> 0) === 0 || count < 2) return InvalidParameter;
            const f = readFloats(state, "GdipSetLineBlend", factors, count), p = readFloats(state, "GdipSetLineBlend", positions, count);
            if (p[0] !== 0 || p[count - 1] !== 1 || p.some((v, i) => i > 0 && v < p[i - 1])) return InvalidParameter;
            brush.blend = { factors: f, positions: p };
            delete brush.preset; // a blend and a preset blend replace each other
            return Ok;
        }),
        // Win32Web: a line gradient's preset blend (InterpolationColors): count ARGB colors at positions from 0 to 1
        // (documented; else InvalidParameter). It replaces the brush's blend and its two colors.
        GdipSetLinePresetBlend: entry("GdipSetLinePresetBlend", (state, handle, colors, positions, count) => {
            const brush = objectOf(handle, "linear");
            if (!brush || (colors >>> 0) === 0 || (positions >>> 0) === 0 || count < 2) return InvalidParameter;
            const p = readFloats(state, "GdipSetLinePresetBlend", positions, count);
            if (p[0] !== 0 || p[count - 1] !== 1 || p.some((v, i) => i > 0 && v < p[i - 1])) return InvalidParameter;
            const view = new DataView(state.memory.buffer), argb = [];
            for (let i = 0; i < count; i++) argb.push(view.getUint32((colors >>> 0) + 4 * i, true));
            brush.preset = { argb, colors: argb.map(c => Raster.premultiply(c)), positions: p };
            delete brush.blend;
            return Ok;
        }),
        GdipGetLinePresetBlendCount: entry("GdipGetLinePresetBlendCount", (state, handle, out) => {
            const brush = objectOf(handle, "linear");
            if (!brush || (out >>> 0) === 0) return InvalidParameter;
            writeInt(state, "GdipGetLinePresetBlendCount", out, brush.preset ? brush.preset.argb.length : 0);
            return Ok;
        }),
        GdipGetLinePresetBlend: entry("GdipGetLinePresetBlend", (state, handle, colors, positions, count) => {
            const brush = objectOf(handle, "linear");
            if (!brush || (colors >>> 0) === 0 || (positions >>> 0) === 0 || !brush.preset || count < brush.preset.argb.length) return InvalidParameter;
            const view = new DataView(state.memory.buffer);
            brush.preset.argb.forEach((c, i) => {
                view.setUint32((colors >>> 0) + 4 * i, c, true);
                view.setFloat32((positions >>> 0) + 4 * i, brush.preset.positions[i], true);
            });
            return Ok;
        }),
        // Win32Web: bell-shaped (sigma) and triangular (linear) blends, built as Wine's gdiplus builds them (an erf bell,
        // 16 steps each side of the focus; a triangle through the focus), inside the declared line-gradient approximation.
        GdipSetLineSigmaBlend: entry("GdipSetLineSigmaBlend", (state, handle, focus, scale) => {
            const brush = objectOf(handle, "linear");
            if (!brush || !(focus >= 0 && focus <= 1) || !(scale >= 0 && scale <= 1)) return InvalidParameter;
            const erf = x => { // Abramowitz and Stegun 7.1.26
                const t = 1 / (1 + 0.3275911 * Math.abs(x));
                const y = 1 - (((((1.061405429 * t - 1.453152027) * t) + 1.421413741) * t - 0.284496736) * t + 0.254829592) * t * Math.exp(-x * x);
                return x >= 0 ? y : -y;
            };
            const precision = 16, range = 2, minErf = erf(-range), scaleErf = scale / (-2 * minErf);
            const factors = [], positions = [];
            if (focus !== 0) {
                positions.push(0); factors.push(0);
                for (let i = 1; i < precision; i++) { positions.push(focus * i / precision); factors.push(scaleErf * (erf(2 * range * i / precision - range) - minErf)); }
            }
            positions.push(focus); factors.push(scale);
            if (focus !== 1) {
                for (let i = 1; i < precision; i++) { positions.push(focus + (1 - focus) * i / precision); factors.push(scaleErf * (erf(range - 2 * range * i / precision) - minErf)); }
                positions.push(1); factors.push(0);
            }
            if (positions[0] !== 0) { positions.unshift(0); factors.unshift(factors[0]); }
            brush.blend = { factors: factors.map(f32), positions: positions.map(f32) };
            return Ok;
        }),
        GdipSetLineLinearBlend: entry("GdipSetLineLinearBlend", (state, handle, focus, scale) => {
            const brush = objectOf(handle, "linear");
            if (!brush || !(focus >= 0 && focus <= 1) || !(scale >= 0 && scale <= 1)) return InvalidParameter;
            const points = [[0, 0], [focus, scale], [1, 0]].filter(([p], i, all) => i === 1 || p !== all[1][0]);
            if (points[0][0] !== 0) points.unshift([0, scale]);
            if (points[points.length - 1][0] !== 1) points.push([1, scale]);
            brush.blend = { factors: points.map(p => f32(p[1])), positions: points.map(p => f32(p[0])) };
            return Ok;
        }),
        GdipGetLineBlendCount: entry("GdipGetLineBlendCount", (state, handle, out) => {
            const brush = objectOf(handle, "linear");
            if (!brush || (out >>> 0) === 0) return InvalidParameter;
            writeInt(state, "GdipGetLineBlendCount", out, brush.blend ? brush.blend.factors.length : 1);
            return Ok;
        }),
        GdipTranslateLineTransform: entry("GdipTranslateLineTransform", (state, handle, dx, dy, mode) => {
            const brush = objectOf(handle, "linear");
            if (!brush || (mode !== 0 && mode !== 1)) return InvalidParameter;
            brush.transform = order(brush.transform, [1, 0, 0, 1, dx, dy], mode);
            return Ok;
        }),
        GdipDeleteBrush: entry("GdipDeleteBrush", (state, handle) => {
            if (!objectOf(handle, ...brushKinds)) return InvalidParameter;
            objects.delete(handle >>> 0);
            return Ok;
        }),

        // ---------------------------------------------------- pens
        GdipCreatePen1: entry("GdipCreatePen1", (state, argb, width, unit, out) => {
            if ((out >>> 0) === 0 || !validUnit(unit) || unit === UnitDisplay) return InvalidParameter;
            writeUint(state, "GdipCreatePen1", out, mint(newPen({ kind: "solid", color: argb >>> 0 }, width, unit)));
            return Ok;
        }),
        GdipCreatePen2: entry("GdipCreatePen2", (state, brushHandle, width, unit, out) => {
            const brush = objectOf(brushHandle, ...brushKinds);
            if (!brush || (out >>> 0) === 0 || !validUnit(unit) || unit === UnitDisplay) return InvalidParameter;
            // The pen keeps its own copy of the brush, as GDI+ clones it.
            writeUint(state, "GdipCreatePen2", out, mint(newPen(structuredClone(brush), width, unit)));
            return Ok;
        }),
        GdipDeletePen: deleter("GdipDeletePen", "pen"),
        GdipSetPenColor: entry("GdipSetPenColor", (state, handle, argb) => {
            const pen = objectOf(handle, "pen");
            if (!pen) return InvalidParameter;
            pen.brush = { kind: "solid", color: argb >>> 0 };
            return Ok;
        }),
        // Win32Web: a pen's width, kept as given in the pen's unit (GdipCreatePen1 keeps its width the same way).
        GdipSetPenWidth: entry("GdipSetPenWidth", (state, handle, width) => {
            const pen = objectOf(handle, "pen");
            if (!pen) return InvalidParameter;
            pen.width = f32(width);
            return Ok;
        }),
        GdipGetPenWidth: entry("GdipGetPenWidth", (state, handle, out) => {
            const pen = objectOf(handle, "pen");
            if (!pen || (out >>> 0) === 0) return InvalidParameter;
            writeFloat(state, "GdipGetPenWidth", out, pen.width);
            return Ok;
        }),
        GdipSetPenDashStyle: entry("GdipSetPenDashStyle", (state, handle, style) => {
            const pen = objectOf(handle, "pen");
            // Windows accepts any style from Custom (5) up and keeps the custom dash array for it.
            if (!pen || style < 0) return InvalidParameter;
            pen.dashStyle = Math.min(style, 5);
            pen.dashArray = [[], [3, 1], [1, 1], [3, 1, 1, 1], [3, 1, 1, 1, 1, 1], pen.dashArray][pen.dashStyle];
            return Ok;
        }),
        GdipSetPenDashArray: entry("GdipSetPenDashArray", (state, handle, dashes, count) => {
            const pen = objectOf(handle, "pen");
            if (!pen || (dashes >>> 0) === 0 || count <= 0) return InvalidParameter;
            const values = readFloats(state, "GdipSetPenDashArray", dashes, count);
            if (values.some(v => !(v > 0))) return InvalidParameter;
            pen.dashArray = values;
            pen.dashStyle = 5;
            return Ok;
        }),
        GdipSetPenDashOffset: entry("GdipSetPenDashOffset", (state, handle, offset) => {
            const pen = objectOf(handle, "pen");
            if (!pen) return InvalidParameter;
            pen.dashOffset = offset;
            return Ok;
        }),
        // DashCap Flat (0), Round (2) or Triangle (3); strokeDashed decides what it can draw.
        GdipSetPenDashCap197819: entry("GdipSetPenDashCap197819", (state, handle, cap) => {
            const pen = objectOf(handle, "pen");
            if (!pen) return InvalidParameter;
            pen.dashCap = cap;
            return Ok;
        }),
        GdipGetPenDashCap197819: entry("GdipGetPenDashCap197819", (state, handle, out) => {
            const pen = objectOf(handle, "pen");
            if (!pen || (out >>> 0) === 0) return InvalidParameter;
            writeInt(state, "GdipGetPenDashCap197819", out, pen.dashCap);
            return Ok;
        }),
        GdipGetPenDashCount: entry("GdipGetPenDashCount", (state, handle, out) => {
            const pen = objectOf(handle, "pen");
            if (!pen || (out >>> 0) === 0) return InvalidParameter;
            writeInt(state, "GdipGetPenDashCount", out, pen.dashStyle === 0 ? 0 : pen.dashArray.length);
            return Ok;
        }),
        GdipSetPenMode: entry("GdipSetPenMode", (state, handle, mode) => {
            const pen = objectOf(handle, "pen");
            // Center, Inset, Outset, Left and Right are all accepted; only Center draws yet.
            if (!pen || mode < 0 || mode > 4) return InvalidParameter;
            pen.alignment = mode;
            return Ok;
        }),

        // ---------------------------------------------------- drawing
        GdipFillRectangle: withGraphics("GdipFillRectangle", (state, graphics, brushHandle, x, y, width, height) => {
            const brush = objectOf(brushHandle, ...brushKinds);
            if (!brush) return InvalidParameter;
            return fillRects(graphics, brush, [[x, y, width, height]], "GdipFillRectangle");
        }),
        GdipFillRectangles: withGraphics("GdipFillRectangles", (state, graphics, brushHandle, rects, count) => {
            const brush = objectOf(brushHandle, ...brushKinds);
            if (!brush || (rects >>> 0) === 0 || count <= 0) return InvalidParameter;
            const values = readFloats(state, "GdipFillRectangles", rects, 4 * count);
            return fillRects(graphics, brush, Array.from({ length: count }, (_, i) => values.slice(4 * i, 4 * i + 4)), "GdipFillRectangles");
        }),
        GdipFillRectanglesI: withGraphics("GdipFillRectanglesI", (state, graphics, brushHandle, rects, count) => {
            const brush = objectOf(brushHandle, ...brushKinds);
            if (!brush || (rects >>> 0) === 0 || count <= 0) return InvalidParameter;
            const values = readInts(state, "GdipFillRectanglesI", rects, 4 * count);
            return fillRects(graphics, brush, Array.from({ length: count }, (_, i) => values.slice(4 * i, 4 * i + 4)), "GdipFillRectanglesI");
        }),
        GdipFillPolygon: withGraphics("GdipFillPolygon", (state, graphics, brushHandle, points, count, fillMode) =>
            fillPolygonEntry(state, graphics, brushHandle, points, count, fillMode, "GdipFillPolygon", readFloats)),
        GdipFillPolygonI: withGraphics("GdipFillPolygonI", (state, graphics, brushHandle, points, count, fillMode) =>
            fillPolygonEntry(state, graphics, brushHandle, points, count, fillMode, "GdipFillPolygonI", readInts)),
        GdipFillEllipse: withGraphics("GdipFillEllipse", (state, graphics, brushHandle, x, y, width, height) => {
            const brush = objectOf(brushHandle, ...brushKinds);
            if (!brush) return InvalidParameter;
            const polygons = flattenPath({ figures: [ellipseFigure(x, y, width, height)] }, deviceMatrix(graphics), flattenTolerance(graphics));
            return fillPolygons(graphics, brush, polygons.map(f => f.points), false, "GdipFillEllipse", false);
        }),
        GdipFillPath: withGraphics("GdipFillPath", (state, graphics, brushHandle, pathHandle) => {
            const brush = objectOf(brushHandle, ...brushKinds), path = objectOf(pathHandle, "path");
            if (!brush || !path) return InvalidParameter;
            const m = deviceMatrix(graphics);
            const polygons = flattenPath(path, m, flattenTolerance(graphics)).map(f => f.points);
            return fillPolygons(graphics, brush, polygons, path.fillMode === 1, "GdipFillPath", Raster.isAxisAligned(m) && isRectanglePath(path));
        }),
        GdipDrawLine: withGraphics("GdipDrawLine", (state, graphics, penHandle, x1, y1, x2, y2) => {
            const pen = objectOf(penHandle, "pen");
            if (!pen) return InvalidParameter;
            return strokeFigures(graphics, pen, [{ points: [[x1, y1], [x2, y2]], closed: false }], "GdipDrawLine");
        }),
        GdipDrawLines: withGraphics("GdipDrawLines", (state, graphics, penHandle, points, count) =>
            drawLinesEntry(state, graphics, penHandle, points, count, "GdipDrawLines", readFloats)),
        GdipDrawLinesI: withGraphics("GdipDrawLinesI", (state, graphics, penHandle, points, count) =>
            drawLinesEntry(state, graphics, penHandle, points, count, "GdipDrawLinesI", readInts)),
        GdipDrawRectangle: withGraphics("GdipDrawRectangle", (state, graphics, penHandle, x, y, width, height) => {
            const pen = objectOf(penHandle, "pen");
            if (!pen) return InvalidParameter;
            // An empty or inverted rectangle draws nothing.
            if (!(width > 0 && height > 0)) return Ok;
            return strokeFigures(graphics, pen, [{ points: [[x, y], [x + width, y], [x + width, y + height], [x, y + height]], closed: true }],
                "GdipDrawRectangle");
        }),
        GdipDrawRectangleI: withGraphics("GdipDrawRectangleI", (state, graphics, penHandle, x, y, width, height) => {
            const pen = objectOf(penHandle, "pen");
            if (!pen) return InvalidParameter;
            if (!(width > 0 && height > 0)) return Ok;
            return strokeFigures(graphics, pen, [{ points: [[x, y], [x + width, y], [x + width, y + height], [x, y + height]], closed: true }],
                "GdipDrawRectangleI");
        }),
        GdipDrawEllipse: withGraphics("GdipDrawEllipse", (state, graphics, penHandle, x, y, width, height) => {
            const pen = objectOf(penHandle, "pen");
            if (!pen) return InvalidParameter;
            return strokeFigures(graphics, pen, flattenPath({ figures: [ellipseFigure(x, y, width, height)] }, deviceMatrix(graphics),
                flattenTolerance(graphics)), "GdipDrawEllipse", true);
        }),
        ...curveEntries(),
        GdipDrawPath: withGraphics("GdipDrawPath", (state, graphics, penHandle, pathHandle) => {
            const pen = objectOf(penHandle, "pen"), path = objectOf(pathHandle, "path");
            if (!pen || !path) return InvalidParameter;
            return strokeFigures(graphics, pen, flattenPath(path, deviceMatrix(graphics), flattenTolerance(graphics)), "GdipDrawPath", true);
        }),

        // ---------------------------------------------------- paths
        GdipCreatePath: entry("GdipCreatePath", (state, fillMode, out) => {
            // Windows accepts any fill mode value here; only FillModeWinding (1) fills by winding.
            if ((out >>> 0) === 0) return InvalidParameter;
            writeUint(state, "GdipCreatePath", out, mint({ kind: "path", fillMode, figures: [] }));
            return Ok;
        }),
        GdipDeletePath: deleter("GdipDeletePath", "path"),
        // Win32Web: a path's fill mode, stored as GdipCreatePath stores it (only FillModeWinding, 1, fills by winding).
        GdipSetPathFillMode: entry("GdipSetPathFillMode", (state, handle, fillMode) => {
            const path = objectOf(handle, "path");
            if (!path) return InvalidParameter;
            path.fillMode = fillMode;
            return Ok;
        }),
        GdipGetPathFillMode: entry("GdipGetPathFillMode", (state, handle, out) => {
            const path = objectOf(handle, "path");
            if (!path || (out >>> 0) === 0) return InvalidParameter;
            writeInt(state, "GdipGetPathFillMode", out, path.fillMode);
            return Ok;
        }),
        GdipStartPathFigure: entry("GdipStartPathFigure", (state, handle) => {
            const path = objectOf(handle, "path");
            if (!path) return InvalidParameter;
            const figure = path.figures.at(-1);
            if (figure && figure.points.length) figure.ended = true;
            return Ok;
        }),
        GdipClosePathFigure: entry("GdipClosePathFigure", (state, handle) => {
            const path = objectOf(handle, "path");
            if (!path) return InvalidParameter;
            const figure = path.figures.at(-1);
            if (figure && figure.points.length && !figure.ended) figure.closed = true;
            return Ok;
        }),
        GdipAddPathLine: entry("GdipAddPathLine", (state, handle, x1, y1, x2, y2) => {
            const path = objectOf(handle, "path");
            if (!path) return InvalidParameter;
            addPoints(path, [[x1, y1], [x2, y2]], 1);
            return Ok;
        }),
        GdipAddPathArc: entry("GdipAddPathArc", (state, handle, x, y, width, height, start, sweep) => {
            const path = objectOf(handle, "path");
            if (!path) return InvalidParameter;
            if (width <= 0 || height <= 0) return InvalidParameter;
            addPoints(path, Raster.arcBeziers(x, y, width, height, start, sweep), 3);
            return Ok;
        }),
        // Win32Web: the rest of path construction (documented GraphicsPath semantics). A Bezier or a run of lines continues
        // the open figure (a line joins it to the figure's last point when they differ); a polygon or a rectangle is a
        // figure of its own, closed. Point arrays come as PointF (float) or Point (int, the ...I entries).
        GdipAddPathBezier: entry("GdipAddPathBezier", (state, handle, x1, y1, x2, y2, x3, y3, x4, y4) => {
            const path = objectOf(handle, "path");
            if (!path) return InvalidParameter;
            addPoints(path, [[x1, y1], [x2, y2], [x3, y3], [x4, y4]], 3);
            return Ok;
        }),
        GdipAddPathBezierI: entry("GdipAddPathBezierI", (state, handle, x1, y1, x2, y2, x3, y3, x4, y4) => {
            const path = objectOf(handle, "path");
            if (!path) return InvalidParameter;
            addPoints(path, [[x1, y1], [x2, y2], [x3, y3], [x4, y4]], 3);
            return Ok;
        }),
        ...pathPointsEntries("GdipAddPathBeziers", (path, points) => {
            if (points.length < 4 || (points.length - 1) % 3 !== 0) return InvalidParameter;
            addPoints(path, points, 3);
            return Ok;
        }),
        ...pathPointsEntries("GdipAddPathLine2", (path, points) => {
            if (points.length < 1) return InvalidParameter;
            addPoints(path, points, 1);
            return Ok;
        }),
        ...pathPointsEntries("GdipAddPathPolygon", (path, points) => {
            if (points.length < 3) return InvalidParameter;
            path.figures.push({ points, types: points.map((_, i) => i ? 1 : 0), closed: true });
            return Ok;
        }),
        GdipAddPathRectangles: entry("GdipAddPathRectangles", (state, handle, rects, count) => addRectangles(state, handle, rects, count, readFloats, "GdipAddPathRectangles")),
        GdipAddPathRectanglesI: entry("GdipAddPathRectanglesI", (state, handle, rects, count) => addRectangles(state, handle, rects, count, readInts, "GdipAddPathRectanglesI")),
        GdipAddPathLineI: entry("GdipAddPathLineI", (state, handle, x1, y1, x2, y2) => {
            const path = objectOf(handle, "path");
            if (!path) return InvalidParameter;
            addPoints(path, [[x1, y1], [x2, y2]], 1);
            return Ok;
        }),
        // Another path's figures; with connect, its first figure continues this path's open figure.
        GdipAddPathPath: entry("GdipAddPathPath", (state, handle, otherHandle, connect) => {
            const path = objectOf(handle, "path"), other = objectOf(otherHandle, "path");
            if (!path || !other) return InvalidParameter;
            const figures = structuredClone(other.figures.filter(f => f.points.length));
            const open = path.figures.at(-1);
            if (connect && figures.length && open && open.points.length && !open.closed && !open.ended) {
                const first = figures.shift();
                first.points.forEach((point, i) => { open.points.push(point); open.types.push(i === 0 ? 1 : first.types[i]); });
                if (first.closed) open.closed = true;
            }
            path.figures.push(...figures);
            return Ok;
        }),
        GdipClosePathFigures: entry("GdipClosePathFigures", (state, handle) => {
            const path = objectOf(handle, "path");
            if (!path) return InvalidParameter;
            for (const figure of path.figures) if (figure.points.length) figure.closed = true;
            return Ok;
        }),
        // Empties the path and sets its fill mode to FillModeAlternate (documented).
        GdipResetPath: entry("GdipResetPath", (state, handle) => {
            const path = objectOf(handle, "path");
            if (!path) return InvalidParameter;
            path.figures = [];
            path.fillMode = 0;
            return Ok;
        }),
        GdipClonePath: entry("GdipClonePath", (state, handle, out) => {
            const path = objectOf(handle, "path");
            if (!path || (out >>> 0) === 0) return InvalidParameter;
            writeUint(state, "GdipClonePath", out, mint({ kind: "path", fillMode: path.fillMode, figures: structuredClone(path.figures) }));
            return Ok;
        }),
        GdipGetPointCount: entry("GdipGetPointCount", (state, handle, out) => {
            const path = objectOf(handle, "path");
            if (!path || (out >>> 0) === 0) return InvalidParameter;
            writeInt(state, "GdipGetPointCount", out, pathPoints(path).length);
            return Ok;
        }),
        GdipGetPathPoints: entry("GdipGetPathPoints", (state, handle, out, count) => {
            const path = objectOf(handle, "path");
            const points = path && pathPoints(path);
            if (!path || (out >>> 0) === 0 || count < points.length) return InvalidParameter;
            points.forEach(([x, y], i) => { writeFloat(state, "GdipGetPathPoints", (out >>> 0) + 8 * i, x); writeFloat(state, "GdipGetPathPoints", (out >>> 0) + 8 * i + 4, y); });
            return Ok;
        }),
        GdipGetPathPointsI: entry("GdipGetPathPointsI", (state, handle, out, count) => {
            const path = objectOf(handle, "path");
            const points = path && pathPoints(path);
            if (!path || (out >>> 0) === 0 || count < points.length) return InvalidParameter;
            points.forEach(([x, y], i) => { writeInt(state, "GdipGetPathPointsI", (out >>> 0) + 8 * i, Math.round(x)); writeInt(state, "GdipGetPathPointsI", (out >>> 0) + 8 * i + 4, Math.round(y)); });
            return Ok;
        }),
        // PathPointType bytes: 0 start, 1 line, 3 Bezier; 0x80 marks a closed figure's last point.
        GdipGetPathTypes: entry("GdipGetPathTypes", (state, handle, out, count) => {
            const path = objectOf(handle, "path");
            const types = path && pathTypes(path);
            if (!path || (out >>> 0) === 0 || count < types.length) return InvalidParameter;
            new Uint8Array(view(state, "GdipGetPathTypes", out, Math.max(1, types.length)).buffer, out >>> 0, types.length).set(types);
            return Ok;
        }),
        GdipGetPathLastPoint: entry("GdipGetPathLastPoint", (state, handle, out) => {
            const path = objectOf(handle, "path");
            const points = path && pathPoints(path);
            if (!path || (out >>> 0) === 0 || points.length === 0) return InvalidParameter;
            const [x, y] = points.at(-1);
            writeFloat(state, "GdipGetPathLastPoint", out, x);
            writeFloat(state, "GdipGetPathLastPoint", (out >>> 0) + 4, y);
            return Ok;
        }),
        // A null matrix leaves the path as it is.
        GdipTransformPath: entry("GdipTransformPath", (state, handle, matrixHandle) => {
            const path = objectOf(handle, "path");
            if (!path) return InvalidParameter;
            if ((matrixHandle >>> 0) === 0) return Ok;
            const matrix = objectOf(matrixHandle, "matrix");
            if (!matrix) return InvalidParameter;
            for (const figure of path.figures) figure.points = figure.points.map(([x, y]) => Raster.apply(matrix.elements, x, y).map(Math.fround));
            return Ok;
        }),
        GdipAddPathRectangle: entry("GdipAddPathRectangle", (state, handle, x, y, width, height) => {
            const path = objectOf(handle, "path");
            if (!path) return InvalidParameter;
            if (width <= 0 || height <= 0) return Ok;
            path.figures.push({ points: [[x, y], [x + width, y], [x + width, y + height], [x, y + height]], types: [0, 1, 1, 1], closed: true });
            return Ok;
        }),
        GdipAddPathEllipse: entry("GdipAddPathEllipse", (state, handle, x, y, width, height) => {
            const path = objectOf(handle, "path");
            if (!path) return InvalidParameter;
            path.figures.push(ellipseFigure(x, y, width, height));
            return Ok;
        }),

        // ---------------------------------------------------- regions
        GdipCreateRegion: entry("GdipCreateRegion", (state, out) => createInto("GdipCreateRegion", out, { kind: "region", shape: infiniteRegion() })(state)),
        GdipCreateRegionRect: entry("GdipCreateRegionRect", (state, rect, out) => {
            if ((rect >>> 0) === 0 || (out >>> 0) === 0) return InvalidParameter;
            const [x, y, width, height] = readFloats(state, "GdipCreateRegionRect", rect, 4);
            writeUint(state, "GdipCreateRegionRect", out, mint({ kind: "region", shape: { rect: [x, y, width, height] } }));
            return Ok;
        }),
        // Win32Web: GdipCreateRegionHrgn: a GDI region's rectangles (disjoint, integer) as the polygons transformed regions use;
        // their pixel-centre membership is the GDI region's pixels. A handle that is not a region is InvalidParameter.
        GdipCreateRegionHrgn: entry("GdipCreateRegionHrgn", (state, hrgn, out) => {
            const rects = gdi?.regionRects(hrgn >>> 0);
            if (!rects || (out >>> 0) === 0) return InvalidParameter;
            const polygons = rects.map(([l, t, r, b]) => [[l, t], [r, t], [r, b], [l, b]]);
            writeUint(state, "GdipCreateRegionHrgn", out, mint({ kind: "region", shape: { polygons } }));
            return Ok;
        }),
        // Win32Web: a region from a path: its figures, flattened (Bezier tolerance 1/4 pixel, as fills flatten them),
        // become polygons, the shape transformed regions already use, with their even-odd pixel membership. TO RECORD:
        // GDI+'s own scan conversion of a path region (curves, edge pixels) is not measured. A winding-fill path,
        // which the even-odd test cannot express, is a named error.
        GdipCreateRegionPath: entry("GdipCreateRegionPath", (state, handle, out) => {
            const path = objectOf(handle, "path");
            if (!path || (out >>> 0) === 0) return InvalidParameter;
            if (path.fillMode === 1 && path.figures.length > 0)
                throw Error("StandardWasm gdiplus!GdipCreateRegionPath: a region from a winding-fill path is not implemented");
            const polygons = path.figures.filter(f => f.points.length > 0).map(f => Raster.flattenFigure(f).map(([x, y]) => [x, y]));
            writeUint(state, "GdipCreateRegionPath", out, mint({ kind: "region", shape: { polygons } }));
            return Ok;
        }),
        // Win32Web: GdipCombineRegionPath, the region combined with a path's region (GdipCreateRegionPath's shape).
        GdipCombineRegionPath: entry("GdipCombineRegionPath", (state, handle, pathHandle, mode) => {
            const region = objectOf(handle, "region"), path = objectOf(pathHandle, "path");
            if (!region || !path) return InvalidParameter;
            if (path.fillMode === 1 && path.figures.length > 0)
                throw Error("StandardWasm gdiplus!GdipCombineRegionPath: a region from a winding-fill path is not implemented");
            const shape = { polygons: path.figures.filter(f => f.points.length > 0).map(f => Raster.flattenFigure(f).map(([x, y]) => [x, y])) };
            const combined = combineRegions(region.shape, shape, mode, "GdipCombineRegionPath");
            if (!combined) return InvalidParameter;
            region.shape = combined;
            return Ok;
        }),
        GdipCloneRegion: entry("GdipCloneRegion", (state, handle, out) => {
            const region = objectOf(handle, "region");
            if (!region || (out >>> 0) === 0) return InvalidParameter;
            writeUint(state, "GdipCloneRegion", out, mint({ kind: "region", shape: structuredClone(region.shape) }));
            return Ok;
        }),
        GdipDeleteRegion: deleter("GdipDeleteRegion", "region"),
        GdipCombineRegionRect: entry("GdipCombineRegionRect", (state, handle, rect, mode) => {
            const region = objectOf(handle, "region");
            if (!region || (rect >>> 0) === 0) return InvalidParameter;
            const [x, y, width, height] = readFloats(state, "GdipCombineRegionRect", rect, 4);
            const combined = combineRegions(region.shape, { rect: normalized(x, y, width, height) }, mode, "GdipCombineRegionRect");
            if (!combined) return InvalidParameter;
            region.shape = combined;
            return Ok;
        }),
        GdipCombineRegionRegion: entry("GdipCombineRegionRegion", (state, handle, otherHandle, mode) => {
            const region = objectOf(handle, "region"), other = objectOf(otherHandle, "region");
            if (!region || !other) return InvalidParameter;
            const combined = combineRegions(region.shape, other.shape, mode, "GdipCombineRegionRegion");
            if (!combined) return InvalidParameter;
            region.shape = combined;
            return Ok;
        }),
        GdipTranslateRegion: entry("GdipTranslateRegion", (state, handle, dx, dy) => {
            const region = objectOf(handle, "region");
            if (!region) return InvalidParameter;
            if (!isInfinite(region.shape)) region.shape = transformRegion(region.shape, [1, 0, 0, 1, dx, dy]);
            return Ok;
        }),
        GdipIsInfiniteRegion: entry("GdipIsInfiniteRegion", (state, handle, graphicsHandle, out) => {
            const region = objectOf(handle, "region");
            if (!region || !objectOf(graphicsHandle, "graphics") || (out >>> 0) === 0) return InvalidParameter;
            writeInt(state, "GdipIsInfiniteRegion", out, isInfinite(region.shape) ? 1 : 0);
            return Ok;
        }),
        // Win32Web: whether a world point or rectangle is in the region. A rectangle region holds x when
        // left <= x < right (Region.IsVisible(PointF)). The Graphics, which may be null, only supplies the
        // world-to-device transform, applied to the region and the point alike, so it does not change the
        // answer for the axis-aligned shapes the host keeps. TO RECORD: GDI+'s answer exactly on a rotated edge.
        GdipIsVisibleRegionPoint: entry("GdipIsVisibleRegionPoint", (state, handle, x, y, graphicsHandle, out) =>
            isVisibleRegion(state, "GdipIsVisibleRegionPoint", handle, graphicsHandle, out, shape => regionContains(shape, x, y))),
        GdipIsVisibleRegionPointI: entry("GdipIsVisibleRegionPointI", (state, handle, x, y, graphicsHandle, out) =>
            isVisibleRegion(state, "GdipIsVisibleRegionPointI", handle, graphicsHandle, out, shape => regionContains(shape, x | 0, y | 0))),
        // A rectangle is visible when any part of it is in the region.
        GdipIsVisibleRegionRect: entry("GdipIsVisibleRegionRect", (state, handle, x, y, width, height, graphicsHandle, out) =>
            isVisibleRegion(state, "GdipIsVisibleRegionRect", handle, graphicsHandle, out,
                shape => !regionEmpty(combineRegions(shape, { rect: normalized(x, y, width, height) }, 1, "GdipIsVisibleRegionRect"), "GdipIsVisibleRegionRect"))),
        GdipIsVisibleRegionRectI: entry("GdipIsVisibleRegionRectI", (state, handle, x, y, width, height, graphicsHandle, out) =>
            isVisibleRegion(state, "GdipIsVisibleRegionRectI", handle, graphicsHandle, out,
                shape => !regionEmpty(combineRegions(shape, { rect: normalized(x | 0, y | 0, width | 0, height | 0) }, 1, "GdipIsVisibleRegionRectI"), "GdipIsVisibleRegionRectI"))),
        GdipIsEmptyRegion: entry("GdipIsEmptyRegion", (state, handle, graphicsHandle, out) => {
            const region = objectOf(handle, "region");
            if (!region || !objectOf(graphicsHandle, "graphics") || (out >>> 0) === 0) return InvalidParameter;
            writeInt(state, "GdipIsEmptyRegion", out, regionEmpty(region.shape, "GdipIsEmptyRegion") ? 1 : 0);
            return Ok;
        }),
        GdipGetRegionBounds: entry("GdipGetRegionBounds", (state, handle, graphicsHandle, out) => {
            const region = objectOf(handle, "region");
            if (!region || !objectOf(graphicsHandle, "graphics") || (out >>> 0) === 0) return InvalidParameter;
            const data = view(state, "GdipGetRegionBounds", out, 16);
            regionBounds(region.shape, "GdipGetRegionBounds").forEach((value, i) => data.setFloat32(4 * i, value, true));
            return Ok;
        }),
        // Win32Web, TO RECORD: the region's scans after the matrix, as non-overlapping rectangles in banded order,
        // rasterized at pixel centers as GdipGetRegionHRgn is (so integers); the infinite region is its one
        // bounding rectangle. LinkLabel reads its link areas this way.
        GdipGetRegionScansCount: entry("GdipGetRegionScansCount", (state, handle, out, matrixHandle) => {
            const scans = regionScans(handle, matrixHandle, "GdipGetRegionScansCount");
            if (!scans || (out >>> 0) === 0) return InvalidParameter;
            writeUint(state, "GdipGetRegionScansCount", out, scans.length);
            return Ok;
        }),
        GdipGetRegionScans: entry("GdipGetRegionScans", (state, handle, rects, countOut, matrixHandle) =>
            writeScans(state, handle, rects, countOut, matrixHandle, "GdipGetRegionScans", (data, at, value) => data.setFloat32(at, value, true))),
        GdipGetRegionScansI: entry("GdipGetRegionScansI", (state, handle, rects, countOut, matrixHandle) =>
            writeScans(state, handle, rects, countOut, matrixHandle, "GdipGetRegionScansI", (data, at, value) => data.setInt32(at, value, true))),
        GdipGetRegionHRgn: entry("GdipGetRegionHRgn", (state, handle, graphicsHandle, out) => {
            const region = objectOf(handle, "region");
            const graphics = graphicsHandle >>> 0 ? objectOf(graphicsHandle, "graphics") : undefined;
            if (!region || ((graphicsHandle >>> 0) && !graphics) || (out >>> 0) === 0) return InvalidParameter;
            if (isInfinite(region.shape)) { writeUint(state, "GdipGetRegionHRgn", out, 0); return Ok; }
            const device = graphics ? transformRegion(region.shape, deviceMatrix(graphics)) : region.shape;
            // Pixel rows of the region, sampled at pixel centers as GDI+ rasterizes it. Win32Web: a polygon region
            // (a path's, or a rotated one) gives the runs of pixels its membership test includes (regionBounds).
            const rects = device.polygons ? polygonPixelRuns(device, "GdipGetRegionHRgn") : pixelRects(rectsOf(device, "GdipGetRegionHRgn"));
            const make = gdi.registry["gdi32!CreateRectRgn"], combine = gdi.registry["gdi32!CombineRgn"];
            const hrgn = make(state, 0, 0, 0, 0);
            for (const [l, t, r, b] of rects) {
                const piece = make(state, l, t, r, b);
                combine(state, hrgn, hrgn, piece, 2);
                gdi.registry["gdi32!DeleteObject"](state, piece);
            }
            writeUint(state, "GdipGetRegionHRgn", out, hrgn);
            return Ok;
        })
    };

    // The scans of a region under a matrix: [l, t, r, b] pixel rectangles, or undefined for invalid handles.
    function regionScans(handle, matrixHandle, entryName) {
        const region = objectOf(handle, "region"), matrix = objectOf(matrixHandle, "matrix");
        if (!region || !matrix) return undefined;
        if (isInfinite(region.shape)) return [[...infiniteRect]];
        const device = transformRegion(region.shape, matrix.elements);
        if (device.polygons) throw Error("StandardWasm gdiplus!" + entryName + ": rotated or sheared regions are not implemented");
        const rects = pixelRects(rectsOf(device, entryName));
        return rects.length ? Region.unionRegions(rects, []) : [];
    }
    // Writes the scans as RectF or Rect ({x, y, width, height}) and their count; rects may be null for the count only.
    function writeScans(state, handle, rectsOut, countOut, matrixHandle, entryName, write) {
        const scans = regionScans(handle, matrixHandle, entryName);
        if (!scans || (countOut >>> 0) === 0) return InvalidParameter;
        if ((rectsOut >>> 0) !== 0 && scans.length) {
            const data = view(state, entryName, rectsOut, 16 * scans.length);
            scans.forEach(([l, t, r, b], i) => [l, t, r - l, b - t].forEach((value, k) => write(data, 16 * i + 4 * k, value)));
        }
        writeUint(state, entryName, countOut, scans.length);
        return Ok;
    }

    function setClip(graphics, region, mode) {
        if (mode < 0 || mode > 5) return InvalidParameter;
        const current = graphics.clip ?? infiniteRegion();
        const combined = combineRegions(current, region, mode, "GdipSetClip");
        graphics.clip = combined;
        return Ok;
    }

    function fillRects(graphics, brush, rects, entryName) {
        const m = deviceMatrix(graphics);
        // Empty and negative rectangles draw nothing.
        const kept = rects.filter(([, , w, h]) => w > 0 && h > 0);
        if (!kept.length) return Ok;
        const polygons = kept.map(([x, y, w, h]) => rectPolygon(m, x, y, w, h));
        return fillPolygons(graphics, brush, polygons, true, entryName, Raster.isAxisAligned(m));
    }

    function fillPolygonEntry(state, graphics, brushHandle, points, count, fillMode, entryName, read) {
        const brush = objectOf(brushHandle, ...brushKinds);
        if (!brush || (points >>> 0) === 0 || count <= 0 || (fillMode !== 0 && fillMode !== 1)) return InvalidParameter;
        const values = read(state, entryName, points, 2 * count);
        const m = deviceMatrix(graphics);
        const world = Array.from({ length: count }, (_, i) => [values[2 * i], values[2 * i + 1]]);
        const polygon = world.map(([x, y]) => Raster.apply(m, x, y));
        const path = { figures: [{ points: world, types: world.map((_, i) => i ? 1 : 0), closed: true }] };
        return fillPolygons(graphics, brush, [polygon], fillMode === 1, entryName, Raster.isAxisAligned(m) && isRectanglePath(path));
    }

    function drawLinesEntry(state, graphics, penHandle, points, count, entryName, read) {
        const pen = objectOf(penHandle, "pen");
        if (!pen || (points >>> 0) === 0 || count <= 1) return InvalidParameter;
        const values = read(state, entryName, points, 2 * count);
        return strokeFigures(graphics, pen, [{ points: Array.from({ length: count }, (_, i) => [values[2 * i], values[2 * i + 1]]), closed: false }], entryName);
    }

    // GDI+ builds an ellipse from four Beziers, one per quadrant, starting at the right.
    // A path entry over a point array, as PointF (the name) and Point (the name + "I").
    function pathPointsEntries(name, body) {
        const make = (entryName, read) => entry(entryName, (state, handle, address, count) => {
            const path = objectOf(handle, "path");
            if (!path || (address >>> 0) === 0 || count <= 0) return InvalidParameter;
            const values = read(state, entryName, address, 2 * count);
            return body(path, Array.from({ length: count }, (_, i) => [values[2 * i], values[2 * i + 1]]));
        });
        return { [name]: make(name, readFloats), [name + "I"]: make(name + "I", readInts) };
    }
    function addRectangles(state, handle, rects, count, read, entryName) {
        const path = objectOf(handle, "path");
        if (!path || (rects >>> 0) === 0 || count <= 0) return InvalidParameter;
        const values = read(state, entryName, rects, 4 * count);
        for (let i = 0; i < count; i++) {
            const [x, y, width, height] = values.slice(4 * i, 4 * i + 4);
            if (width <= 0 || height <= 0) continue;
            path.figures.push({ points: [[x, y], [x + width, y], [x + width, y + height], [x, y + height]], types: [0, 1, 1, 1], closed: true });
        }
        return Ok;
    }
    const pathPoints = path => path.figures.flatMap(f => f.points);
    const pathTypes = path => path.figures.flatMap(f => f.types.map((t, i) => i === f.types.length - 1 && f.closed ? t | 0x80 : t));

    function ellipseFigure(x, y, width, height) {
        const points = Raster.arcBeziers(x, y, width, height, 0, 360);
        return { points, types: points.map((_, i) => i ? 3 : 0), closed: true };
    }

    // The context extensions share. Coordinates: deviceMatrix(graphics) maps world to GDI+ device
    // pixels. compositeMask(graphics, mask, shade, fast) draws through the Graphics' target and
    // clips. Statuses are the GpStatus values.
    const context = {
        // iconImage(hicon) from icon-host.mjs (decision 0139), for GdipCreateBitmapFromHICON.
        gdi, iconImage, createIcon, callbacks, Raster, Region, status: { Ok, GenericError, InvalidParameter, OutOfMemory, ObjectBusy, NotImplemented, WrongState },
        entry, withGraphics, objectOf, mint, release: handle => objects.delete(handle >>> 0),
        view, writeInt, writeUint, writeFloat, readFloats, readInts,
        deviceMatrix, antialiased, pixelShift, targetBounds, clipTest, shaderOf, approximate,
        // A new Graphics over a target ({ surface, origin, clip, offset }, gdi: false), with the
        // usual defaults, plus extra fields such as lendDC/returnDC hooks.
        // A brush kind an extension owns: shader(graphics, brush, entry) returns shade(x, y) like
        // shaderOf's, and fills, pens and GdipDeleteBrush then accept it.
        addBrushKind: (kind, shader) => { brushKinds.push(kind); brushShaders.set(kind, shader); },
        newGraphics: (target, extra = {}) => mint({ kind: "graphics", hdc: 0, target, ...graphicsDefaults(), saved: [], ...extra }),
        compositeMask: (graphics, mask, shade, fast = false) => Raster.compositeMask(graphics.target, mask, shade, clipTest(graphics), fast)
    };
    for (const extend of [createGdiplusImages, ...extensions]) {
        for (const [name, fn] of Object.entries(extend(context))) {
            if (Object.hasOwn(api, name)) throw Error("StandardWasm GDI+ extension redefines gdiplus!" + name);
            api[name] = fn;
        }
    }
    const registry = Object.create(null);
    for (const [name, fn] of Object.entries(api)) registry["gdiplus!" + name] = fn;
    return { registry, debug: { objectCount: () => objects.size } };
}
