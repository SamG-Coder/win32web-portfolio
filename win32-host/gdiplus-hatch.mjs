// Win32Web: GDI+ hatch brushes (GdipCreateHatchBrush, HatchStyle 0..52), a gdiplus-host.mjs extension
// (createGdiplusHost({ extensions: [...] })), from gdiplus-hatch.json, recorded on Windows by tools/GdiPlusHatch:
// each style's 8x8 foreground weights (0..255; the diagonal styles are antialiased), which repeat every 8 pixels from
// the device origin. A pixel is the foreground and background, premultiplied, mixed by the weight (truncating), then
// composited source-over. Measured: exact wherever the weight is 0 or 255 (every pixel of the unantialiased styles);
// at the antialiased styles' fractional weights 98.9% of pixels are exact, so those draw as a declared approximation
// ("antialiased hatch patterns").

import snapshot from "./gdiplus-hatch.json" with { type: "json" };

const Ok = 0, InvalidParameter = 2;
const patterns = snapshot.patterns.map(base64 => Uint8Array.from(atob(base64), c => c.charCodeAt(0)));

export function createGdiplusHatch(context) {
    const { entry, objectOf, mint, writeInt, writeUint, Raster, approximate, addBrushKind } = context;

    addBrushKind("hatch", (graphics, brush) => {
        const weights = patterns[brush.style];
        const fore = Raster.premultiply(brush.fore >>> 0), back = Raster.premultiply(brush.back >>> 0);
        return (x, y) => {
            const w = weights[(y & 7) * 8 + (x & 7)];
            if (w === 255) return [...fore, false];
            if (w === 0) return [...back, false];
            approximate("antialiased hatch patterns");
            return [0, 1, 2, 3].map(i => Math.floor((fore[i] * w + back[i] * (255 - w)) / 255)).concat(false);
        };
    });

    const brushOf = handle => objectOf(handle, "hatch");
    return {
        GdipCreateHatchBrush: entry("GdipCreateHatchBrush", (state, style, fore, back, out) => {
            if ((out >>> 0) === 0 || style < 0 || style >= patterns.length) return InvalidParameter;
            writeUint(state, "GdipCreateHatchBrush", out, mint({ kind: "hatch", style, fore: fore >>> 0, back: back >>> 0 }));
            return Ok;
        }),
        GdipGetHatchStyle: entry("GdipGetHatchStyle", (state, handle, out) => {
            const brush = brushOf(handle);
            if (!brush || (out >>> 0) === 0) return InvalidParameter;
            writeInt(state, "GdipGetHatchStyle", out, brush.style);
            return Ok;
        }),
        GdipGetHatchForegroundColor: entry("GdipGetHatchForegroundColor", (state, handle, out) => {
            const brush = brushOf(handle);
            if (!brush || (out >>> 0) === 0) return InvalidParameter;
            writeUint(state, "GdipGetHatchForegroundColor", out, brush.fore);
            return Ok;
        }),
        GdipGetHatchBackgroundColor: entry("GdipGetHatchBackgroundColor", (state, handle, out) => {
            const brush = brushOf(handle);
            if (!brush || (out >>> 0) === 0) return InvalidParameter;
            writeUint(state, "GdipGetHatchBackgroundColor", out, brush.back);
            return Ok;
        }),
    };
}
