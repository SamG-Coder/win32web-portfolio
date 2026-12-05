// Win32Web: GDI+ path gradient brushes, a gdiplus-host.mjs extension (createGdiplusHost({ extensions: [...] })), as
// UI suites' ribbons and glows use them (Krypton).
//
// Documented behaviour, drawn as a declared approximation (approximate("path gradient interpolation"), like the host's
// line gradients): the brush covers the inside of its path (the outside is not painted); a point's colour runs from the
// surround color at the path's boundary to the center color at the center point, along the ray from the center
// through the point. With several surround colors, the boundary color is interpolated along each edge between its
// points' colors. A blend (GdipSetPathGradientBlend / SigmaBlend / LinearBlend) maps the position from the boundary (0)
// to the center (1) to the factor of the center color; focus scales make an inner copy of the path, scaled about the
// center, that is the center color. Defaults: center at the path points' centroid, center and surround colors white
// (opaque), wrap mode clamp. GDI+'s own triangulated interpolation is not reproduced pixel for pixel (TO RECORD).

const Ok = 0, InvalidParameter = 2;

export function createGdiplusPathGradient(context) {
    const { entry, objectOf, mint, readFloats, readInts, writeInt, writeUint, Raster, deviceMatrix, approximate, addBrushKind } = context;
    const f32 = Math.fround;

    const premultiply = argb => Raster.premultiply(argb >>> 0);

    function shader(graphics, brush) {
        approximate("path gradient interpolation");
        const inverse = Raster.invert(Raster.multiply(brush.transform, deviceMatrix(graphics)));
        if (!inverse) return () => [0, 0, 0, 0, false];
        const polygon = brush.points, n = polygon.length;
        const [cx, cy] = brush.center;
        const center = premultiply(brush.centerColor);
        const surround = brush.surround.map(premultiply);
        const surroundAt = (edge, s) => {
            if (surround.length === 1) return surround[0];
            const a = surround[Math.min(edge, surround.length - 1)], b = surround[Math.min((edge + 1) % n, surround.length - 1)];
            return a.map((v, i) => v + (b[i] - v) * s);
        };
        const inside = (x, y) => {
            let result = false;
            for (let i = 0, j = n - 1; i < n; j = i++) {
                const [xi, yi] = polygon[i], [xj, yj] = polygon[j];
                if ((yi > y) !== (yj > y) && x < xi + (y - yi) * (xj - xi) / (yj - yi)) result = !result;
            }
            return result;
        };
        const factorAt = position => {
            const blend = brush.blend;
            if (!blend) return position;
            for (let i = 1; i < blend.positions.length; i++)
                if (position <= blend.positions[i]) {
                    const span = blend.positions[i] - blend.positions[i - 1];
                    return span > 0 ? blend.factors[i - 1] + (blend.factors[i] - blend.factors[i - 1]) * (position - blend.positions[i - 1]) / span : blend.factors[i];
                }
            return blend.factors[blend.factors.length - 1];
        };
        return (x, y) => {
            const [px, py] = Raster.apply(inverse, x + 0.5, y + 0.5);
            if (!inside(px, py)) return [0, 0, 0, 0, false];
            const dx = px - cx, dy = py - cy;
            // The boundary point on the ray from the center through (px, py): the nearest edge crossing.
            let best = Infinity, edgeIndex = 0, along = 0;
            for (let i = 0; i < n; i++) {
                const [ax, ay] = polygon[i], [bx, by] = polygon[(i + 1) % n];
                const ex = bx - ax, ey = by - ay;
                const denominator = dx * ey - dy * ex;
                if (Math.abs(denominator) < 1e-12) continue;
                const t = ((ax - cx) * ey - (ay - cy) * ex) / denominator;     // along the ray
                const s = ((ax - cx) * dy - (ay - cy) * dx) / denominator;     // along the edge
                if (t > 0 && s >= 0 && s <= 1 && t < best) { best = t; edgeIndex = i; along = s; }
            }
            if (!(best < Infinity)) return [...center, false];
            // Position from the boundary (0) to the center (1); focus scales hold the inner part at the center color.
            let position = 1 - Math.min(1, 1 / best);
            const [fx, fy] = brush.focus;
            const focus = Math.max(fx, fy);
            if (focus > 0) position = position >= 1 - focus ? 1 : position / (1 - focus);
            const factor = factorAt(position);
            const edge = surroundAt(edgeIndex, along);
            return [0, 1, 2, 3].map(i => Math.round(edge[i] + (center[i] - edge[i]) * factor)).concat(false);
        };
    }
    addBrushKind("pathGradient", shader);

    const brushOf = handle => objectOf(handle, "pathGradient");
    return {
        GdipCreatePathGradientFromPath: entry("GdipCreatePathGradientFromPath", (state, pathHandle, out) => {
            const path = objectOf(pathHandle, "path");
            if (!path || (out >>> 0) === 0) return InvalidParameter;
            if (path.figures.length !== 1)
                throw Error("StandardWasm gdiplus!GdipCreatePathGradientFromPath: a path of " + path.figures.length + " figures is not implemented");
            const points = Raster.flattenFigure(path.figures[0]).map(([x, y]) => [x, y]);
            if (points.length < 3) return InvalidParameter;
            const center = [points.reduce((s, p) => s + p[0], 0) / points.length, points.reduce((s, p) => s + p[1], 0) / points.length].map(f32);
            writeUint(state, "GdipCreatePathGradientFromPath", out, mint({ kind: "pathGradient", points, center, centerColor: 0xffffffff,
                surround: [0xffffffff], focus: [0, 0], blend: null, wrap: 0, transform: Raster.identity() }));
            return Ok;
        }),
        GdipCreatePathGradient: entry("GdipCreatePathGradient", (state, pointsAddress, count, wrap, out) => {
            if ((pointsAddress >>> 0) === 0 || count < 3 || (out >>> 0) === 0) return InvalidParameter;
            const values = readFloats(state, "GdipCreatePathGradient", pointsAddress, 2 * count);
            const points = Array.from({ length: count }, (_, i) => [values[2 * i], values[2 * i + 1]]);
            const center = [points.reduce((s, p) => s + p[0], 0) / count, points.reduce((s, p) => s + p[1], 0) / count].map(f32);
            writeUint(state, "GdipCreatePathGradient", out, mint({ kind: "pathGradient", points, center, centerColor: 0xffffffff,
                surround: [0xffffffff], focus: [0, 0], blend: null, wrap, transform: Raster.identity() }));
            return Ok;
        }),
        GdipSetPathGradientCenterColor: entry("GdipSetPathGradientCenterColor", (state, handle, argb) => {
            const brush = brushOf(handle);
            if (!brush) return InvalidParameter;
            brush.centerColor = argb >>> 0;
            return Ok;
        }),
        GdipGetPathGradientCenterColor: entry("GdipGetPathGradientCenterColor", (state, handle, out) => {
            const brush = brushOf(handle);
            if (!brush || (out >>> 0) === 0) return InvalidParameter;
            writeUint(state, "GdipGetPathGradientCenterColor", out, brush.centerColor);
            return Ok;
        }),
        GdipSetPathGradientCenterPoint: entry("GdipSetPathGradientCenterPoint", (state, handle, point) => {
            const brush = brushOf(handle);
            if (!brush || (point >>> 0) === 0) return InvalidParameter;
            brush.center = readFloats(state, "GdipSetPathGradientCenterPoint", point, 2);
            return Ok;
        }),
        GdipGetPathGradientPointCount: entry("GdipGetPathGradientPointCount", (state, handle, out) => {
            const brush = brushOf(handle);
            if (!brush || (out >>> 0) === 0) return InvalidParameter;
            writeInt(state, "GdipGetPathGradientPointCount", out, brush.points.length);
            return Ok;
        }),
        GdipGetPathGradientSurroundColorCount: entry("GdipGetPathGradientSurroundColorCount", (state, handle, out) => {
            const brush = brushOf(handle);
            if (!brush || (out >>> 0) === 0) return InvalidParameter;
            writeInt(state, "GdipGetPathGradientSurroundColorCount", out, brush.surround.length);
            return Ok;
        }),
        // Up to one color per path point; fewer than the points repeat the last (documented).
        GdipSetPathGradientSurroundColorsWithCount: entry("GdipSetPathGradientSurroundColorsWithCount", (state, handle, colors, countAddress) => {
            const brush = brushOf(handle);
            if (!brush || (colors >>> 0) === 0 || (countAddress >>> 0) === 0) return InvalidParameter;
            const count = readInts(state, "GdipSetPathGradientSurroundColorsWithCount", countAddress, 1)[0];
            if (count < 1 || count > brush.points.length) return InvalidParameter;
            brush.surround = readInts(state, "GdipSetPathGradientSurroundColorsWithCount", colors, count).map(c => c >>> 0);
            return Ok;
        }),
        GdipSetPathGradientFocusScales: entry("GdipSetPathGradientFocusScales", (state, handle, x, y) => {
            const brush = brushOf(handle);
            if (!brush) return InvalidParameter;
            brush.focus = [x, y];
            return Ok;
        }),
        GdipSetPathGradientWrapMode: entry("GdipSetPathGradientWrapMode", (state, handle, wrap) => {
            const brush = brushOf(handle);
            if (!brush || wrap < 0 || wrap > 4) return InvalidParameter;
            brush.wrap = wrap;
            return Ok;
        }),
        GdipSetPathGradientBlend: entry("GdipSetPathGradientBlend", (state, handle, factors, positions, count) => {
            const brush = brushOf(handle);
            if (!brush || (factors >>> 0) === 0 || (positions >>> 0) === 0 || count < 2) return InvalidParameter;
            const f = readFloats(state, "GdipSetPathGradientBlend", factors, count), p = readFloats(state, "GdipSetPathGradientBlend", positions, count);
            if (p[0] !== 0 || p[count - 1] !== 1) return InvalidParameter;
            brush.blend = { factors: f, positions: p };
            return Ok;
        }),
        GdipSetPathGradientLinearBlend: entry("GdipSetPathGradientLinearBlend", (state, handle, focus, scale) => {
            const brush = brushOf(handle);
            if (!brush || !(focus >= 0 && focus <= 1) || !(scale >= 0 && scale <= 1)) return InvalidParameter;
            const points = [[0, 0], [focus, scale], [1, 0]].filter(([p], i, all) => i === 1 || p !== all[1][0]);
            if (points[0][0] !== 0) points.unshift([0, scale]);
            if (points[points.length - 1][0] !== 1) points.push([1, scale]);
            brush.blend = { factors: points.map(p => p[1]), positions: points.map(p => p[0]) };
            return Ok;
        }),
        GdipSetPathGradientSigmaBlend: entry("GdipSetPathGradientSigmaBlend", (state, handle, focus, scale) => {
            const brush = brushOf(handle);
            if (!brush || !(focus >= 0 && focus <= 1) || !(scale >= 0 && scale <= 1)) return InvalidParameter;
            const erf = x => { const t = 1 / (1 + 0.3275911 * Math.abs(x)); const y = 1 - (((((1.061405429 * t - 1.453152027) * t) + 1.421413741) * t - 0.284496736) * t + 0.254829592) * t * Math.exp(-x * x); return x >= 0 ? y : -y; };
            const precision = 16, range = 2, minErf = erf(-range), scaleErf = scale / (-2 * minErf);
            const factors = [], positions = [];
            if (focus !== 0) { positions.push(0); factors.push(0); for (let i = 1; i < precision; i++) { positions.push(focus * i / precision); factors.push(scaleErf * (erf(2 * range * i / precision - range) - minErf)); } }
            positions.push(focus); factors.push(scale);
            if (focus !== 1) { for (let i = 1; i < precision; i++) { positions.push(focus + (1 - focus) * i / precision); factors.push(scaleErf * (erf(range - 2 * range * i / precision) - minErf)); } positions.push(1); factors.push(0); }
            if (positions[0] !== 0) { positions.unshift(0); factors.unshift(factors[0]); }
            brush.blend = { factors, positions };
            return Ok;
        }),
    };
}
