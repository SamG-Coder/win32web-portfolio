// GDI+ text layout for the browser host (lane D of #329, decision 0205): string formats and
// GdipMeasureString, as a gdiplus-host.mjs extension
// (createGdiplusHost({ extensions: [createGdiplusFonts, createGdiplusText] })).
//
// It sits on lane D2's font model (decision 0149): fontOf gives a font's face (a face of
// gdiplus-font-families.json), size, unit and style, and fontEmPixels its em size through a
// Graphics. Advance widths come from gdiplus-advances.json (tools/GdiPlusAdvances), in design
// units per face and style.
//
// Measured on Windows 11 x86 (tools/GdiPlusAdvances checks the width rules per character, Stage
// 525 compares whole strings). GDI+ measures in float32, and the same at every TextRenderingHint:
// - GenericTypographic (and its clones): width = float32(float32(advances x em) / emHeight), the
//   design advances summed with no kerning; height = the same over the cell (ascent + descent).
// - Any other format: each advance first becomes round(advance x 1.03) ("tracking"), the width
//   gains pad = float32(em x float32(1/6)) on each side, added one at a time, and the height gains
//   float32(em / 8). The typographic layout is an internal property of the generic object: a
//   format created with GenericTypographic's flags still measures with padding.
// - Trailing spaces count only with StringFormatFlagsMeasureTrailingSpaces; without it, each one's
//   width is subtracted in turn from the whole line's.
// Anything the host does not model is a named error: line breaks, tabs, wrapping or clipping by
// the layout rectangle, hotkey prefixes, right-to-left or vertical text, characters outside the
// capture or without a glyph in the face (GDI+ falls back to another font there), world
// transforms and physical page units.
// GdipDrawString (decision 0230) draws grid-fitted text at a point, with an opaque solid brush, from
// gdiplus-glyphs.mjs's capture and line-fitting model: SingleBitPerPixelGridFit (GDI+'s mono glyphs
// at GDI's hinted widths), ClearTypeGridFit (GDI+'s ClearType levels at CLEARTYPE_NATURAL widths,
// through GDI+'s blend table, on a Graphics over a DC) and SystemDefault when it means ClearType.
// Layout rectangles align the line (near, center, far in both directions). Other hints, wrapping,
// clipping that would cut ink, and lines the model declines are named errors.

import advances from "./gdiplus-advances.json" with { type: "json" };
import { blendClearType, blendGray, grayAlpha, fitLine, glyphRecordAt, lineClearType, lineGray, lineMask } from "./gdiplus-glyphs.mjs";

const F = Math.fround;
const UnitDisplay = 1, UnitPixel = 2;
const FlagsDirectionRightToLeft = 0x1, FlagsDirectionVertical = 0x2, FlagsMeasureTrailingSpaces = 0x800, FlagsNoClip = 0x4000;
const TrimmingCharacter = 1;
const HintSystemDefault = 0, HintSingleBitPerPixelGridFit = 1, HintAntiAliasGridFit = 3, HintClearTypeGridFit = 5;
const sixth = F(1 / 6);

// code point -> index into a face's advance table.
const indexOf = new Map();
{
    let index = 0;
    for (const [first, last] of advances.ranges)
        for (let code = first; code <= last; code++) indexOf.set(code, index++);
}
const tables = new Map();   // "face/style" -> Uint16Array of design advances
function advanceTable(face, style) {
    const key = face + "/" + style;
    let table = tables.get(key);
    if (!table) {
        const encoded = advances.faces[face]?.[style];
        if (!encoded) return undefined;
        const bytes = Uint8Array.from(atob(encoded), c => c.charCodeAt(0));
        table = new Uint16Array(bytes.buffer, 0, bytes.length / 2);
        tables.set(key, table);
    }
    return table;
}

export function createGdiplusText(context) {
    const { entry, withGraphics, objectOf, mint, release, view, writeInt, writeFloat, readFloats,
        status: { Ok, InvalidParameter } } = context;
    const fail = (name, problem) => Error("StandardWasm gdiplus!" + name + ": " + problem);
    const formatOf = handle => objectOf(handle, "stringformat");
    const newFormat = (flags, typographic) => ({ kind: "stringformat", flags, align: 0, lineAlign: 0,
        trimming: typographic ? 0 : TrimmingCharacter, hotkeyPrefix: 0, typographic });
    // GDI+'s generic formats are shared objects that deleting leaves alive.
    let genericDefault = 0, genericTypographic = 0;
    let firstHint = null;   // the hint of this process's first GdipDrawString

    const readText = (state, name, address, length) => {
        const data = view(state, name, address, 2);
        const memory = new DataView(data.buffer);
        let text = "";
        for (let i = 0; length < 0 || i < length; i++) {
            const unit = memory.getUint16((address >>> 0) + 2 * i, true);
            if (length < 0 && unit === 0) break;
            text += String.fromCharCode(unit);
        }
        return text;
    };

    // The measured line: width and height in world units (= device pixels: the host measures only
    // through Display or Pixel pages without a world transform).
    // Win32Web: measuring (not drawing) accepts a whole-pixel translation: sizes and regions are reported in world
    // units and the device pixel grid falls the same way under it, so the result is the untransformed one.
    function measureLine(name, graphics, font, text, format, { translation = false } = {}) {
        if (graphics.pageUnit !== UnitDisplay && graphics.pageUnit !== UnitPixel)
            throw fail(name, "text in page unit " + graphics.pageUnit + " is not implemented (only Display and Pixel)");
        const [m11, m12, m21, m22, dx, dy] = graphics.world;
        const translated = translation && Number.isInteger(dx) && Number.isInteger(dy);
        if (m11 !== 1 || m12 !== 0 || m21 !== 0 || m22 !== 1 || (!translated && (dx !== 0 || dy !== 0)))
            throw fail(name, "text under a world transform is not implemented" + (translation ? " (beyond a whole-pixel translation)" : ""));
        if (format.flags & (FlagsDirectionRightToLeft | FlagsDirectionVertical))
            throw fail(name, "right-to-left and vertical text are not implemented");
        if (format.hotkeyPrefix !== 0 && text.includes("&"))
            throw fail(name, "hotkey prefixes are not implemented");
        const style = font.style & 3;
        const metrics = context.fontFamilies[font.face].styles[style];
        const table = advanceTable(font.face, style);
        if (!metrics || !table) throw fail(name, font.face + " style " + style + " is not in gdiplus-advances.json");
        const em = context.fontEmPixels(font, graphics);
        // Units per character: design advances, tracked outside the typographic layout.
        const unitsOf = character => {
            const code = character.codePointAt(0);
            if (code === 0x0a || code === 0x0d) throw fail(name, "line breaks are not implemented");
            if (code === 0x09) throw fail(name, "tabs are not implemented");
            const index = indexOf.get(code);
            const advance = index === undefined ? 0xffff : table[index];
            if (advance === 0xfffe) throw fail(name, "U+" + code.toString(16).toUpperCase().padStart(4, "0") + " is laid out specially by GDI+ and not implemented");
            if (advance === 0xffff)
                throw fail(name, "U+" + code.toString(16).toUpperCase().padStart(4, "0") + " has no glyph in " + font.face + " in gdiplus-advances.json (GDI+ would fall back to another font)");
            return format.typographic ? advance : Math.round(advance * 1.03);
        };
        const scaled = units => F(F(units * em) / metrics.emHeight);
        const characters = [...text];
        const unitList = characters.map(unitsOf);
        let width = scaled(characters.reduce((sum, character) => sum + unitsOf(character), 0));
        // Without MeasureTrailingSpaces GDI+ measures the whole line, then takes off each trailing
        // space's width in turn, from the end (float32 at each step: not the width of the trimmed text).
        if (!(format.flags & FlagsMeasureTrailingSpaces))
            for (let i = characters.length - 1; i >= 0 && characters[i] === " "; i--) width = F(width - scaled(unitsOf(" ")));
        // The line's height is the cell (ascent + descent), not the line spacing: they differ for
        // faces with a line gap, such as Arial.
        let height = scaled(metrics.cellAscent + metrics.cellDescent);
        const pad = format.typographic ? 0 : F(em * sixth);
        if (!format.typographic) {
            width = F(F(width + pad) + pad);
            height = F(height + F(em / 8));
        }
        // Win32Web: where the first `count` characters end, from the line's left (after the leading pad).
        const prefix = count => F(pad + scaled(unitList.slice(0, count).reduce((sum, units) => sum + units, 0)));
        return { width, height, prefix, characters };
    }

    // Offset of a box of `size` within a layout extent: near, center or far; an extent of 0 is a
    // point the box aligns to.
    const aligned = (origin, extent, size, alignment) =>
        alignment === 0 ? origin : alignment === 1 ? F(origin + F(F(extent - size) / 2)) : F(origin + F(extent - size));

    return {
        GdipCreateStringFormat: entry("GdipCreateStringFormat", (state, flags, language, out) => {
            if ((out >>> 0) === 0) return InvalidParameter;
            context.writeUint(state, "GdipCreateStringFormat", out, mint(newFormat(flags | 0, false)));
            return Ok;
        }),
        GdipStringFormatGetGenericDefault: entry("GdipStringFormatGetGenericDefault", (state, out) => {
            if ((out >>> 0) === 0) return InvalidParameter;
            genericDefault ||= mint({ ...newFormat(0, false), generic: true });
            context.writeUint(state, "GdipStringFormatGetGenericDefault", out, genericDefault);
            return Ok;
        }),
        GdipStringFormatGetGenericTypographic: entry("GdipStringFormatGetGenericTypographic", (state, out) => {
            if ((out >>> 0) === 0) return InvalidParameter;
            genericTypographic ||= mint({ ...newFormat(0x6004, true), generic: true });
            context.writeUint(state, "GdipStringFormatGetGenericTypographic", out, genericTypographic);
            return Ok;
        }),
        GdipCloneStringFormat: entry("GdipCloneStringFormat", (state, handle, out) => {
            const format = formatOf(handle);
            if (!format || (out >>> 0) === 0) return InvalidParameter;
            context.writeUint(state, "GdipCloneStringFormat", out, mint({ ...format, generic: false }));
            return Ok;
        }),
        GdipDeleteStringFormat: entry("GdipDeleteStringFormat", (state, handle) => {
            const format = formatOf(handle);
            if (!format) return InvalidParameter;
            if (!format.generic) release(handle);
            return Ok;
        }),
        ...accessors("Flags", "flags", () => true),
        ...accessors("Align", "align", value => value >= 0 && value <= 2),
        ...accessors("LineAlign", "lineAlign", value => value >= 0 && value <= 2),
        ...accessors("Trimming", "trimming", value => value >= 0 && value <= 5),
        ...accessors("HotkeyPrefix", "hotkeyPrefix", value => value >= 0 && value <= 2),

        // Win32Web: measurable character ranges (GdipSetStringFormatMeasurableCharacterRanges, at most 32, as GDI+
        // allows) and GdipMeasureCharacterRanges: each range's region is the rectangle from where the characters
        // before it end to where its own end, at the measured line's height, in the measured line's box. TO RECORD:
        // derived from the recorded advance model, not compared with GDI+'s own range regions yet.
        GdipSetStringFormatMeasurableCharacterRanges: entry("GdipSetStringFormatMeasurableCharacterRanges", (state, handle, count, ranges) => {
            const format = formatOf(handle);
            if (!format || (count | 0) < 0 || ((count | 0) > 0 && (ranges >>> 0) === 0)) return InvalidParameter;
            if ((count | 0) > 32) return 11; // ValueOverflow
            const data = view(state, "GdipSetStringFormatMeasurableCharacterRanges", ranges, 8 * Math.max(1, count | 0));
            format.ranges = Array.from({ length: count | 0 }, (_, i) => [data.getInt32(8 * i, true), data.getInt32(8 * i + 4, true)]);
            return Ok;
        }),
        GdipGetStringFormatMeasurableCharacterRangeCount: entry("GdipGetStringFormatMeasurableCharacterRangeCount", (state, handle, out) => {
            const format = formatOf(handle);
            if (!format || (out >>> 0) === 0) return InvalidParameter;
            writeInt(state, "GdipGetStringFormatMeasurableCharacterRangeCount", out, format.ranges?.length ?? 0);
            return Ok;
        }),
        GdipMeasureCharacterRanges: withGraphics("GdipMeasureCharacterRanges", (state, graphics, text, length, fontHandle, layout, formatHandle, regionCount, regions) => {
            const name = "GdipMeasureCharacterRanges";
            const font = context.fontOf(fontHandle), format = formatOf(formatHandle);
            if ((text >>> 0) === 0 || !font || (layout >>> 0) === 0 || !format || (regions >>> 0) === 0) return InvalidParameter;
            const ranges = format.ranges ?? [];
            if ((regionCount | 0) < ranges.length) return InvalidParameter;
            const string = readText(state, name, text, length | 0);
            const [x, y, layoutWidth, layoutHeight] = readFloats(state, name, layout, 4);
            const line = string.length > 0 ? measureLine(name, graphics, font, string, format, { translation: true }) : { width: 0, height: 0, prefix: () => 0, characters: [] };
            if (layoutWidth > 0 && line.width > layoutWidth) throw fail(name, "wrapping text to the layout rectangle is not implemented");
            const boxX = aligned(x, layoutWidth, line.width, format.align), boxY = aligned(y, layoutHeight, line.height, format.lineAlign);
            const handles = view(state, name, regions, 4 * ranges.length);
            ranges.forEach(([first, count], i) => {
                const region = objectOf(handles.getUint32(4 * i, true), "region");
                if (!region) throw fail(name, "region " + i + " is not a region");
                const start = Math.max(0, Math.min(first, line.characters.length)), end = Math.max(start, Math.min(first + count, line.characters.length));
                const left = F(boxX + line.prefix(start)), right = F(boxX + line.prefix(end));
                region.shape = count > 0 && end > start ? { rect: [left, boxY, F(right - left), line.height] } : { rect: [0, 0, 0, 0] };
            });
            return Ok;
        }),
        // (graphics, text, length, font, layoutRect, format, boundingBox, codepointsFitted, linesFilled)
        GdipMeasureString: withGraphics("GdipMeasureString", (state, graphics, text, length, fontHandle, layout, formatHandle, box, fitted, lines) => {
            const name = "GdipMeasureString";
            const font = context.fontOf(fontHandle);
            if ((text >>> 0) === 0 || !font || (layout >>> 0) === 0 || (box >>> 0) === 0) return InvalidParameter;
            const format = (formatHandle >>> 0) === 0 ? newFormat(0, false) : formatOf(formatHandle);
            if (!format) return InvalidParameter;
            const string = readText(state, name, text, length | 0);
            const [x, y, layoutWidth, layoutHeight] = readFloats(state, name, layout, 4);
            let width = 0, height = 0;
            if (string.length > 0) ({ width, height } = measureLine(name, graphics, font, string, format, { translation: true }));
            if (layoutWidth > 0 && width > layoutWidth) throw fail(name, "wrapping text to the layout rectangle is not implemented");
            if (layoutHeight > 0 && height > layoutHeight) throw fail(name, "clipping text to the layout rectangle's height is not implemented");
            const boxX = aligned(x, layoutWidth, width, format.align), boxY = aligned(y, layoutHeight, height, format.lineAlign);
            [boxX, boxY, width, height].forEach((value, i) => writeFloat(state, name, (box >>> 0) + 4 * i, value));
            if ((fitted >>> 0) !== 0) writeInt(state, name, fitted, string.length);
            if ((lines >>> 0) !== 0) writeInt(state, name, lines, string.length > 0 ? 1 : 0);
            return Ok;
        }),
        // (graphics, text, length, font, layoutRect, format, brush): grid-fitted mono text (decision 0230).
        GdipDrawString: withGraphics("GdipDrawString", (state, graphics, text, length, fontHandle, layout, formatHandle, brushHandle) => {
            const name = "GdipDrawString";
            const font = context.fontOf(fontHandle), brush = objectOf(brushHandle, "solid");
            if ((text >>> 0) === 0 || !font || (layout >>> 0) === 0 || (brushHandle >>> 0) === 0) return InvalidParameter;
            if (!brush) throw fail(name, "text with a non-solid brush is not implemented");
            const format = (formatHandle >>> 0) === 0 ? newFormat(0, false) : formatOf(formatHandle);
            if (!format) return InvalidParameter;
            const string = readText(state, name, text, length | 0);
            if (string.length === 0) return Ok;
            // GDI+ fixes what SystemDefault means at the process's first text drawing (decision 0230):
            // ClearType (font smoothing is ClearType) if that drawing used SystemDefault, else mono.
            firstHint ??= graphics.textHint;
            let mode;
            if (graphics.textHint === HintSingleBitPerPixelGridFit) mode = "mono";
            else if (graphics.textHint === HintClearTypeGridFit) mode = "clearType";
            else if (graphics.textHint === HintAntiAliasGridFit) mode = "gray";
            else if (graphics.textHint === HintSystemDefault) {
                if (firstHint !== HintSystemDefault)
                    throw fail(name, "SystemDefault text after a drawing with hint " + firstHint + " is not implemented (GDI+ then draws it mono, decision 0230)");
                mode = "clearType";
            } else throw fail(name, "text rendering hint " + graphics.textHint + " is not implemented (decision 0230)");
            if (mode !== "mono" && graphics.compositingMode === 1)
                throw fail(name, (mode === "gray" ? "AntiAliasGridFit" : "ClearType") + " text under CompositingMode SourceCopy is not implemented (not measured)");
            if (mode !== "mono" && (graphics.textContrast ?? 4) !== 4)
                throw fail(name, (mode === "gray" ? "AntiAliasGridFit" : "ClearType") + " text at text contrast " + graphics.textContrast + " is not implemented (recorded at the default 4)");
            if (mode === "clearType" && !graphics.hdc)
                throw fail(name, "ClearType text on a Graphics that is not over a DC is not implemented (decision 0230)");
            // AntiAliasGridFit on a bitmap's Graphics draws exactly as over a DC where the destination is opaque (measured
            // in 32bppARGB, PARGB, RGB and 24bppRGB); drawGray refuses a translucent destination pixel.
            if (mode === "gray" && !graphics.hdc && !graphics.image)
                throw fail(name, "AntiAliasGridFit text on a Graphics that is neither over a DC nor over a bitmap is not implemented");
            // AntiAliasGridFit takes a translucent brush (its alpha scales each level's coverage, measured).
            if (brush.color >>> 24 !== 255 && mode !== "gray") throw fail(name, "text with a translucent brush (0x" + (brush.color >>> 0).toString(16).padStart(8, "0") + ") is not implemented");
            const [x, y, layoutWidth, layoutHeight] = readFloats(state, name, layout, 4);
            // A layout rectangle aligns the line (decision 0230); an extent of 0 is unbounded, and
            // aligning against it is not modelled.
            if ((format.align !== 0 && layoutWidth <= 0) || (format.lineAlign !== 0 && layoutHeight <= 0))
                throw fail(name, "aligned text at a point (a layout extent of 0) is not implemented");
            if (/^\s|\s$/.test(string)) throw fail(name, "leading or trailing spaces are not implemented");
            const measured = measureLine(name, graphics, font, string, format);   // the same named errors as MeasureString
            if (layoutWidth > 0 && measured.width > layoutWidth) throw fail(name, "wrapping text to the layout rectangle is not implemented");
            // Win32Web (documented): a line taller than the layout rectangle is still laid out and drawn, clipped to the
            // rectangle, unless StringFormatFlagsLineLimit (0x2000) asks for whole lines only, when nothing is drawn.
            // The ink check below keeps any ink the clip would cut a named error.
            if (layoutHeight > 0 && measured.height > layoutHeight && (format.flags & 0x2000) !== 0) return Ok;
            // Glyphs are hinted at whole pixels per em: a point size such as 9 pt reaches 12 px only
            // within float32 error (12.000001). The ideal widths keep GDI+'s float em.
            const style = font.style & 3, em = context.fontEmPixels(font, graphics), ppem = Math.round(em);
            const record = glyphRecordAt(font.face, style, em, mode);
            if (!record) throw fail(name, font.face + " style " + style + " at " + em + " px (" + mode + ", drawing " + JSON.stringify(string.length > 40 ? string.slice(0, 40) + "..." : string) + ") is not in gdiplus-glyphs" + (mode === "gray" ? "-gray" : "") + ".json");
            const codes = [...string].map(character => character.codePointAt(0));
            for (const code of codes)
                if (!record.glyphs.has(code)) throw fail(name, "U+" + code.toString(16).toUpperCase().padStart(4, "0") + " is not in gdiplus-glyphs.json");
            const table = advanceTable(font.face, style), metrics = context.fontFamilies[font.face].styles[style];
            const idealUnits = codes.map(code => {
                const advance = table[indexOf.get(code)];
                return format.typographic ? advance : Math.round(advance * 1.03);
            });
            const pen = fitLine(codes, record, idealUnits, em, metrics.emHeight, format.typographic);
            if (!pen) throw fail(name, "GDI+'s line fitting for " + JSON.stringify(string) + " is outside the measured model (decision 0230)");
            // The origin rounds half up; the default format starts em/6 in. In a layout rectangle the
            // line's box (its MeasureString size) is aligned, and a center or far line also moves
            // by half or all of the hinted line's shortfall from its target width (measured).
            const alignOffset = (alignment, extent, size) => alignment === 0 ? 0 : alignment === 1 ? (extent - size) / 2 : extent - size;
            const boxX = x + alignOffset(format.align, layoutWidth, measured.width) + pen.shortfall * format.align / 2;
            const left = format.typographic ? boxX : boxX + F(em * sixth);
            const lineY = y + alignOffset(format.lineAlign, layoutHeight, measured.height);
            const originX = Math.floor(left + 0.5), originY = Math.floor(lineY + 0.5);
            // GDI+ clips to the layout rectangle unless NoClip; the host only draws lines whose ink
            // stays inside the rectangle's whole pixels, where that clip changes nothing.
            const clipsToLayout = (layoutWidth > 0 || layoutHeight > 0) && !(format.flags & FlagsNoClip);
            const inside = box => box.width === 0 || ((layoutWidth <= 0 || (box.left >= Math.ceil(x) && box.left + box.width <= Math.floor(x + layoutWidth))) &&
                (layoutHeight <= 0 || (box.top >= Math.ceil(y) && box.top + box.height <= Math.floor(y + layoutHeight))));
            const line = mode === "mono" ? lineMask(codes, record, pen, originX, originY)
                : mode === "gray" ? lineGray(codes, record, pen, originX, lineY) : lineClearType(codes, record, pen, originX, originY);
            if (clipsToLayout && !inside(line)) throw fail(name, "text clipped by its layout rectangle is not implemented");
            if (mode === "mono") {
                context.compositeMask(graphics, line, context.shaderOf(graphics, brush, name));
                return Ok;
            }
            if (mode === "gray") drawGray(graphics, line, brush.color, name);
            else drawClearType(graphics, line, brush.color);
            return Ok;
        })
    };

    // ClearType levels onto the Graphics' target, through its clip (decision 0230): a pixel no glyph
    // touches keeps the destination, all three channels at 6 take the exact text colour, and
    // anything else blends per channel through GDI+'s table.
    function drawClearType(graphics, line, color) {
        if (!line.width) return;
        const { surface, origin: [ox, oy], offset: [dx, dy] } = graphics.target;
        const inClip = context.clipTest(graphics);
        const left = Math.max(line.left, -dx - ox), top = Math.max(line.top, -dy - oy);
        const right = Math.min(line.left + line.width, surface.width - dx - ox), bottom = Math.min(line.top + line.height, surface.height - dy - oy);
        if (right <= left || bottom <= top) return;
        const width = right - left, height = bottom - top;
        const pixels = surface.read(left + dx + ox, top + dy + oy, width, height);
        const text = [color >>> 16 & 0xff, color >>> 8 & 0xff, color & 0xff];
        for (let y = top; y < bottom; y++)
            for (let x = left; x < right; x++) {
                const at = (y - line.top) * line.width + x - line.left;
                if (!line.touched[at] || !inClip(x, y)) continue;
                const levels = line.levels.subarray(at * 3, at * 3 + 3), to = (y - top) * width + x - left;
                const d = pixels[to];
                if (levels[0] === 6 && levels[1] === 6 && levels[2] === 6) { pixels[to] = (0xff000000 | (color & 0xffffff)) >>> 0; continue; }
                const channel = (i, shift) => blendClearType(levels[i], text[i], d >>> shift & 0xff) << shift;
                pixels[to] = (0xff000000 | channel(0, 16) | channel(1, 8) | channel(2, 0)) >>> 0;
            }
        surface.write(left + dx + ox, top + dy + oy, width, height, pixels);
    }

    // Win32Web: AntiAliasGridFit grey levels onto the Graphics' target, through its clip. A touched pixel is GDI+'s
    // premultiplied source-over with alpha e = round(brush alpha x the level's coverage) (gdiplus-glyphs.mjs), alpha
    // included; on a bitmap GDI+ converts every pixel of the line's ink box to premultiplied and back, touched or not
    // (measured: 32bppARGB and PARGB destinations, translucent ones included, match GDI+ fills with alpha e), as the
    // surface's read and write do here. A translucent pixel of that box outside the clip is not measured: a named error.
    function drawGray(graphics, line, color, name) {
        // A bitmap's alpha matters except in 32bppRGB (0x00022009) and 24bppRGB, whose pixels are opaque.
        const alphaMatters = !graphics.hdc && !!graphics.image && graphics.image.format !== 0x00022009;
        if (!line.width) return;
        const { surface, origin: [ox, oy], offset: [dx, dy] } = graphics.target;
        const inClip = context.clipTest(graphics);
        const left = Math.max(line.left, -dx - ox), top = Math.max(line.top, -dy - oy);
        const right = Math.min(line.left + line.width, surface.width - dx - ox), bottom = Math.min(line.top + line.height, surface.height - dy - oy);
        if (right <= left || bottom <= top) return;
        const width = right - left, height = bottom - top;
        const pixels = surface.read(left + dx + ox, top + dy + oy, width, height);
        const round255 = value => Math.floor((value + 127) / 255);
        for (let y = top; y < bottom; y++)
            for (let x = left; x < right; x++) {
                const to = (y - top) * width + x - left, d = pixels[to];
                const translucent = alphaMatters && d >>> 24 !== 0xff;
                if (!inClip(x, y)) {
                    if (translucent)
                        throw fail(name, "AntiAliasGridFit text whose ink box holds a translucent bitmap pixel outside the clip is not implemented");
                    continue;
                }
                const level = line.levels[(y - line.top) * line.width + x - line.left];
                if (!level) continue;
                const alpha = grayAlpha(level, color >>> 24);
                if (alpha === 0) continue;
                const channel = shift => blendGray(alpha, color >>> shift & 0xff, d >>> shift & 0xff) << shift;
                const outAlpha = translucent ? alpha + round255((d >>> 24) * (255 - alpha)) : 0xff;
                pixels[to] = ((outAlpha << 24) | channel(16) | channel(8) | channel(0)) >>> 0;
            }
        surface.write(left + dx + ox, top + dy + oy, width, height, pixels);
    }

    // GdipSetStringFormat<Name> and GdipGetStringFormat<Name> over one field.
    function accessors(name, field, valid) {
        return {
            ["GdipSetStringFormat" + name]: entry("GdipSetStringFormat" + name, (state, handle, value) => {
                const format = formatOf(handle);
                if (!format || !valid(value | 0)) return InvalidParameter;
                format[field] = value | 0;
                return Ok;
            }),
            ["GdipGetStringFormat" + name]: entry("GdipGetStringFormat" + name, (state, handle, out) => {
                const format = formatOf(handle);
                if (!format || (out >>> 0) === 0) return InvalidParameter;
                writeInt(state, "GdipGetStringFormat" + name, out, format[field]);
                return Ok;
            })
        };
    }
}
