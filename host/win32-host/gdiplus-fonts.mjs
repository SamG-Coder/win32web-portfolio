// GDI+ fonts and font families for the browser host (lane D2 of #329, decision 0149): a
// gdiplus-host.mjs extension (createGdiplusHost({ extensions: [createGdiplusFonts] })).
//
// One font model with lane D's GDI+ text: fonts are keyed by text-host.mjs's face names, and both
// read gdiplus-font-families.json (tools/GdiPlusFontFamilies), Windows 11's design metrics per
// face. Measured on Windows 11 x86 (Stage 485):
// - Families: one shared handle per face. Lookup is case-insensitive; "MS Shell Dlg" is Microsoft
//   Sans Serif and "MS Shell Dlg 2" Tahoma; a missing name fails with FontFamilyNotFound (14).
//   Clone, GetFamily and the generic families (Microsoft Sans Serif, Times New Roman, Courier New)
//   return that handle, and deleting it succeeds without ending it. Every style value is
//   available, with the same metrics.
// - GdipCreateFont: size > 0 (InvalidParameter otherwise), unit World, Pixel, Point, Inch,
//   Document or Millimeter (not Display); the style value is kept as given.
// - Heights and LOGFONTs: see heightGivenDpi, heightInGraphics and logFontHeight.
// - GdipCreateFontFromLogfontW: lfHeight < 0 makes a World-unit font of size -lfHeight. Weight
//   600 and above is bold; italic, underline and strike-out set their style bits. An empty face
//   maps to Arial.
// Faces outside the snapshot, positive or zero lfHeight (GDI's cell-height mapping, which reads
// each font's VDMX table) and other LOGFONT fallbacks are named errors: the host cannot tell what
// Windows would pick.

import snapshot from "./gdiplus-font-families.json" with { type: "json" };
import { actualFace } from "./text-host.mjs";

const UnitWorld = 0, UnitDisplay = 1, UnitPixel = 2, UnitPoint = 3, UnitInch = 4, UnitDocument = 5, UnitMillimeter = 6;
const FontFamilyNotFound = 14;
const dpi = 96;
const F = Math.fround;
// Units per inch of the physical units, as float32 constants (25.4 included: measured).
const perInch = { [UnitPoint]: 72, [UnitInch]: 1, [UnitDocument]: 300, [UnitMillimeter]: F(25.4) };
const faces = new Map(Object.keys(snapshot.families).map(face => [face.toLowerCase(), face]));
const metricsOf = face => snapshot.families[face].styles["0"];

// The line spacing of an em size, in its own units: float32 at each step, as GDI+ computes it.
const spacing = (em, face) => { const m = metricsOf(face); return F(F(em * m.lineSpacing) / m.emHeight); };

// GdipGetFontHeightGivenDPI: the em size in pixels at `dpiValue`, float32 (size x dpi) / units
// per inch, then its line spacing. Pixel and World fonts are not converted. Fitted to every Stage
// 485 sample (4 units, 9 sizes, 8 DPIs).
export function heightGivenDpi(font, dpiValue) {
    if (font.unit === UnitWorld || font.unit === UnitPixel) return spacing(font.size, font.face);
    return spacing(F(F(font.size * dpiValue) / perInch[font.unit]), font.face);
}

// GdipGetFontHeight: the line spacing in the Graphics' page units. A physical-unit font's em size
// converts straight to page units: size x float32 (96 / font units per inch) / page, where page
// is the page scale for Display and Pixel and float32 (96 x scale) / page units per inch
// otherwise. Pixel and World fonts are not converted. Fitted to every Stage 485 sample (4 font
// units, 9 sizes, 6 page units with scales).
export function heightInGraphics(font, pageUnit, pageScale) {
    if (font.unit === UnitWorld || font.unit === UnitPixel) return spacing(font.size, font.face);
    const page = pageUnit === UnitDisplay || pageUnit === UnitPixel ? F(pageScale) : F(F(dpi * pageScale) / perInch[pageUnit]);
    return spacing(F(font.size * F(F(dpi / perInch[font.unit]) / page)), font.face);
}

// The em size in device pixels through a Graphics (LOGFONT's lfHeight is its negated rounding):
// physical units at 96 dpi; Pixel and World fonts take the size in page units.
export function emPixels(font, pageUnit, pageScale) {
    if (font.unit === UnitWorld || font.unit === UnitPixel)
        return pageUnit === UnitDisplay || pageUnit === UnitPixel ? font.size * pageScale : font.size * F(dpi / perInch[pageUnit]) * pageScale;
    return F(font.size * F(dpi / perInch[font.unit]));
}

export function createGdiplusFonts(context) {
    const { entry, objectOf, mint, release, view, writeInt, writeFloat, status: { Ok, InvalidParameter } } = context;
    const families = new Map();   // face -> handle
    const familyHandle = face => {
        let handle = families.get(face);
        if (!handle) { handle = mint({ kind: "fontfamily", face }); families.set(face, handle); }
        return handle;
    };
    const familyOf = handle => objectOf(handle, "fontfamily");
    const fontOf = handle => objectOf(handle, "font");
    const fail = (name, problem) => Error("StandardWasm gdiplus!" + name + ": " + problem);

    // A face name -> the snapshot's face, through text-host's substitutes (the one face model
    // lane D's GDI text uses); undefined when missing.
    const resolve = name => faces.get(actualFace(name).toLowerCase());
    function readString(state, name, address, maxUnits) {
        const data = view(state, name, address, 2);
        let text = "";
        for (let i = 0; i < maxUnits; i++) {
            const unit = new DataView(data.buffer).getUint16((address >>> 0) + 2 * i, true);
            if (unit === 0) break;
            text += String.fromCharCode(unit);
        }
        return text;
    }
    const writeShort = (state, name, address, value) => view(state, name, address, 2).setInt16(0, value, true);
    const graphicsOf = (name, handle) => {
        const graphics = objectOf(handle, "graphics");
        if (!graphics) throw fail(name, "the Graphics argument is not a Graphics (Windows dereferences it)");
        return graphics;
    };
    const metric = (name, field) => entry(name, (state, handle, style, out) => {
        const family = familyOf(handle);
        if (!family || (out >>> 0) === 0) return InvalidParameter;
        writeShort(state, name, out, metricsOf(family.face)[field]);
        return Ok;
    });
    const generic = (name, face) => entry(name, (state, out) => {
        if ((out >>> 0) === 0) return InvalidParameter;
        context.writeUint(state, name, out, familyHandle(face));
        return Ok;
    });

    // The shared font model, for lane D's GDI+ text (decision 0149): a font handle's
    // { face, size, unit, style }, and its em size in device pixels through a Graphics.
    context.fontOf = handle => { const font = fontOf(handle); return font && { face: font.face, size: font.size, unit: font.unit, style: font.style }; };
    context.fontEmPixels = (font, graphics) => emPixels(font, graphics.pageUnit, graphics.pageScale);
    // Design metrics from gdiplus-font-families.json, plus pixel values at emPx, the em size in
    // device pixels at 96 dpi through a Display-unit page (lane D's glyph lookup key is
    // -round(emPx)).
    context.fontMetrics = font => {
        const m = metricsOf(font.face), emPx = emPixels(font, UnitDisplay, 1), scale = emPx / m.emHeight;
        return { unitsPerEm: m.emHeight, cellAscent: m.cellAscent, cellDescent: m.cellDescent, lineSpacing: m.lineSpacing,
            emPx, ascentPx: m.cellAscent * scale, descentPx: m.cellDescent * scale, lineSpacingPx: m.lineSpacing * scale };
    };
    context.fontFamilies = snapshot.families;

    return {
        GdipCreateFontFamilyFromName: entry("GdipCreateFontFamilyFromName", (state, name, collection, out) => {
            if ((name >>> 0) === 0 || (out >>> 0) === 0) return InvalidParameter;
            if ((collection >>> 0) !== 0) throw fail("GdipCreateFontFamilyFromName", "private font collections are not implemented");
            const text = readString(state, "GdipCreateFontFamilyFromName", name, 64);
            const face = resolve(text);
            if (!face) {
                // Windows fails with FontFamilyNotFound only for faces it lacks; the host cannot
                // tell those from installed faces outside its snapshot.
                throw fail("GdipCreateFontFamilyFromName", "font family " + JSON.stringify(text) + " is not in gdiplus-font-families.json");
            }
            context.writeUint(state, "GdipCreateFontFamilyFromName", out, familyHandle(face));
            return Ok;
        }),
        GdipCloneFontFamily: entry("GdipCloneFontFamily", (state, handle, out) => {
            const family = familyOf(handle);
            if (!family || (out >>> 0) === 0) return InvalidParameter;
            context.writeUint(state, "GdipCloneFontFamily", out, handle >>> 0);
            return Ok;
        }),
        GdipDeleteFontFamily: entry("GdipDeleteFontFamily", (state, handle) => familyOf(handle) ? Ok : InvalidParameter),
        GdipGetGenericFontFamilySansSerif: generic("GdipGetGenericFontFamilySansSerif", "Microsoft Sans Serif"),
        GdipGetGenericFontFamilySerif: generic("GdipGetGenericFontFamilySerif", "Times New Roman"),
        GdipGetGenericFontFamilyMonospace: generic("GdipGetGenericFontFamilyMonospace", "Courier New"),
        // The name and its terminator, at most LF_FACESIZE (32) units; the rest is untouched.
        GdipGetFamilyName: entry("GdipGetFamilyName", (state, handle, out, language) => {
            const family = familyOf(handle);
            if (!family || (out >>> 0) === 0) return InvalidParameter;
            const name = snapshot.families[family.face].name;
            const data = view(state, "GdipGetFamilyName", out, 2 * (name.length + 1));
            [...name, "\0"].forEach((c, i) => data.setUint16(2 * i, c.charCodeAt(0), true));
            return Ok;
        }),
        GdipIsStyleAvailable: entry("GdipIsStyleAvailable", (state, handle, style, out) => {
            if (!familyOf(handle) || (out >>> 0) === 0) return InvalidParameter;
            writeInt(state, "GdipIsStyleAvailable", out, 1);
            return Ok;
        }),
        GdipGetEmHeight: metric("GdipGetEmHeight", "emHeight"),
        GdipGetCellAscent: metric("GdipGetCellAscent", "cellAscent"),
        GdipGetCellDescent: metric("GdipGetCellDescent", "cellDescent"),
        GdipGetLineSpacing: metric("GdipGetLineSpacing", "lineSpacing"),

        GdipCreateFont: entry("GdipCreateFont", (state, handle, size, style, unit, out) => {
            const family = familyOf(handle);
            if (!family || (out >>> 0) === 0 || !(size > 0) || unit < UnitWorld || unit > UnitMillimeter || unit === UnitDisplay) return InvalidParameter;
            context.writeUint(state, "GdipCreateFont", out, mint({ kind: "font", face: family.face, size: F(size), style: style | 0, unit }));
            return Ok;
        }),
        GdipCreateFontFromLogfontW: entry("GdipCreateFontFromLogfontW", (state, hdc, logfont, out) => {
            const name = "GdipCreateFontFromLogfontW";
            if ((logfont >>> 0) === 0 || (out >>> 0) === 0) return InvalidParameter;
            const lf = view(state, name, logfont, 92);
            const height = lf.getInt32(0, true), weight = lf.getInt32(16, true);
            if (height >= 0) throw fail(name, "lfHeight " + height + " (GDI's cell-height font mapping) is not implemented");
            const text = readString(state, name, (logfont >>> 0) + 28, 32);
            const charset = lf.getUint8(23), pitchAndFamily = lf.getUint8(27);
            let face = resolve(text);
            // An empty face maps to Arial for these LOGFONTs (measured); other fallbacks depend on
            // GDI's font mapper.
            if (!face && text === "" && charset <= 1 && pitchAndFamily === 0) face = "Arial";
            if (!face) throw fail(name, "the face " + JSON.stringify(text) + " is not in gdiplus-font-families.json (Windows' font mapper would choose a fallback)");
            const style = (weight >= 600 ? 1 : 0) | (lf.getUint8(20) ? 2 : 0) | (lf.getUint8(21) ? 4 : 0) | (lf.getUint8(22) ? 8 : 0);
            // lfHeight -1 makes a 2-unit font (measured); every other negative height is exact.
            context.writeUint(state, name, out, mint({ kind: "font", face, size: F(Math.max(2, -height)), style, unit: UnitWorld }));
            return Ok;
        }),
        GdipCloneFont: entry("GdipCloneFont", (state, handle, out) => {
            const font = fontOf(handle);
            if (!font || (out >>> 0) === 0) return InvalidParameter;
            context.writeUint(state, "GdipCloneFont", out, mint({ ...font }));
            return Ok;
        }),
        GdipDeleteFont: entry("GdipDeleteFont", (state, handle) => {
            if (!fontOf(handle)) return InvalidParameter;
            release(handle);
            return Ok;
        }),
        GdipGetFamily: entry("GdipGetFamily", (state, handle, out) => {
            const font = fontOf(handle);
            if (!font || (out >>> 0) === 0) return InvalidParameter;
            context.writeUint(state, "GdipGetFamily", out, familyHandle(font.face));
            return Ok;
        }),
        GdipGetFontSize: entry("GdipGetFontSize", (state, handle, out) => {
            const font = fontOf(handle);
            if (!font || (out >>> 0) === 0) return InvalidParameter;
            writeFloat(state, "GdipGetFontSize", out, font.size);
            return Ok;
        }),
        GdipGetFontUnit: entry("GdipGetFontUnit", (state, handle, out) => {
            const font = fontOf(handle);
            if (!font || (out >>> 0) === 0) return InvalidParameter;
            writeInt(state, "GdipGetFontUnit", out, font.unit);
            return Ok;
        }),
        GdipGetFontStyle: entry("GdipGetFontStyle", (state, handle, out) => {
            const font = fontOf(handle);
            if (!font || (out >>> 0) === 0) return InvalidParameter;
            writeInt(state, "GdipGetFontStyle", out, font.style);
            return Ok;
        }),
        GdipGetFontHeight: entry("GdipGetFontHeight", (state, handle, graphicsHandle, out) => {
            const font = fontOf(handle);
            if (!font || (out >>> 0) === 0) return InvalidParameter;
            const graphics = graphicsOf("GdipGetFontHeight", graphicsHandle);
            writeFloat(state, "GdipGetFontHeight", out, heightInGraphics(font, graphics.pageUnit, graphics.pageScale));
            return Ok;
        }),
        GdipGetFontHeightGivenDPI: entry("GdipGetFontHeightGivenDPI", (state, handle, dpiValue, out) => {
            const font = fontOf(handle);
            if (!font || (out >>> 0) === 0) return InvalidParameter;
            writeFloat(state, "GdipGetFontHeightGivenDPI", out, heightGivenDpi(font, F(dpiValue)));
            return Ok;
        }),
        // LOGFONTW through a Graphics: lfHeight = -round(em pixels), lfWeight 700 or 400, the
        // italic, underline and strike-out bytes, every other field 0 (lfCharSet included), then
        // the face name and its terminator; the rest of lfFaceName is untouched (measured).
        GdipGetLogFontW: entry("GdipGetLogFontW", (state, handle, graphicsHandle, out) => {
            const font = fontOf(handle);
            if (!font || (out >>> 0) === 0) return InvalidParameter;
            const graphics = graphicsOf("GdipGetLogFontW", graphicsHandle);
            const name = snapshot.families[font.face].name;
            const lf = view(state, "GdipGetLogFontW", out, 28 + 2 * (name.length + 1));
            for (let i = 0; i < 28; i++) lf.setUint8(i, 0);
            lf.setInt32(0, -Math.floor(emPixels(font, graphics.pageUnit, graphics.pageScale) + 0.5), true);
            lf.setInt32(16, font.style & 1 ? 700 : 400, true);
            lf.setUint8(20, font.style & 2 ? 1 : 0);
            lf.setUint8(21, font.style & 4 ? 1 : 0);
            lf.setUint8(22, font.style & 8 ? 1 : 0);
            [...name, "\0"].forEach((c, i) => lf.setUint16(28 + 2 * i, c.charCodeAt(0), true));
            return Ok;
        })
    };
}
