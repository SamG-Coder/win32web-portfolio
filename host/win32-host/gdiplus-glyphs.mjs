// GDI+ grid-fitted glyphs and their placement (lane D of #329, decision 0230), for
// gdiplus-text.mjs's GdipDrawString.
//
// gdiplus-glyphs.json (tools/GdiPlusGlyphs) holds, per face, style and integer em size and per mode:
//   mono:      each character's hinted advance (GDI's NONANTIALIASED_QUALITY width) and its
//              SingleBitPerPixelGridFit ink as GDI+ draws it alone;
//   clearType: each character's CLEARTYPE_NATURAL_QUALITY advance and its ClearTypeGridFit levels
//              (0..6 per channel) as GDI+ draws it alone through an HDC-backed Graphics;
// plus GDI+'s ClearType blend table. The tool composed these at the positions fitLine computes and
// compared them with GDI+'s own rendering of test strings, at fractional origins and in both
// layouts; a font record with any mismatch was left out.
//
// Placement (measured, decision 0230). Grid-fitted GDI+ text sits at hinted advances, then is fitted
// to the ideal line width:
//   target = the ideal width (design advances x em / emHeight, tracked x1.03 outside the
//            typographic layout) truncated to 1/16 pixel and rounded half down;
//   excess = hinted width - target. When positive, the last glyph's advance gives up 1 pixel; then
//            spaces give up pixels, spread evenly (see fitLine); then the glyphs before the last,
//            from the end, 1 pixel each.
// The model declines (fitLine returns null, a named error in the host) where it was not measured to
// hold: a shortfall of 12 pixels or more (GDI+ may widen the line), an excess of 2 or more outside
// the typographic layout, and, in a record where the space rule failed its capture check (its
// "spaces" flag is false), an excess of 2 or more with a space before the last glyph.
// The snapshot's raw-deflate blobs are decoded with DecompressionStream at load (top-level await).

import snapshot from "./gdiplus-glyphs.json" with { type: "json" };
// Win32Web: AntiAliasGridFit ("gray") glyphs, recorded the same way (tools/GdiPlusGlyphsGray): each character's
// ANTIALIASED_QUALITY advance and its grey levels (0..full) drawn alone through an HDC-backed Graphics. Where glyphs
// overlap the larger level wins (measured). A touched pixel is GDI+'s premultiplied source-over with alpha
// e = round(brush alpha x the level's coverage), the coverage being 255 less the level's black-on-white value (the
// recording checks this against every text/destination pair at every level, and translucent brushes over DCs and bitmaps). Some faces (Segoe UI) sit at quarter pixels vertically: the origin's y rounds to the nearest 1/4 and such a
// record holds each glyph at the 4 phases (0, 1/4, 1/2, 3/4); x rounds to whole pixels. A record has its own code
// ranges (symbol faces: arrows and shapes) and lists the fractional pixel sizes the recording verified to draw exactly
// as its whole-pixel size (not every nearby size does); a few fractional sizes that do not are recorded in their own
// right (placed with the rounded size's GDI advances, verified the same way).
import graySnapshot from "./gdiplus-glyphs-gray.json" with { type: "json" };

const decode = text => Uint8Array.from(atob(text), c => c.charCodeAt(0));
async function inflate(base64) {
    if (typeof DecompressionStream !== "function")
        throw Error("StandardWasm GDI+ text drawing needs DecompressionStream to decode the Windows glyph snapshot.");
    const stream = new Blob([decode(base64)]).stream().pipeThrough(new DecompressionStream("deflate-raw"));
    return new Uint8Array(await new Response(stream).arrayBuffer());
}

const codePoints = [];
for (const [first, last] of snapshot.ranges) for (let code = first; code <= last; code++) codePoints.push(code);

// Glyph blobs: int8 left, int8 top (from the rounded drawing origin), uint8 width, uint8 height,
// then `channels` bytes per pixel (mono: ink 0/1; ClearType: red, green, blue levels 0..6).
function parseGlyphs(data, channels, name, phases = 1, codes = codePoints) {
    const all = [];
    let at = 0;
    for (let phase = 0; phase < phases; phase++) {
    const glyphs = new Map();
    all.push(glyphs);
    for (const code of codes) {
        const left = data[at] << 24 >> 24, top = data[at + 1] << 24 >> 24, width = data[at + 2], height = data[at + 3];
        at += 4;
        glyphs.set(code, { left, top, width, height, pixels: data.subarray(at, at + width * height * channels) });
        at += width * height * channels;
    }
    }
    if (at !== data.length) throw Error("StandardWasm: gdiplus-glyphs.json record " + name + " is malformed");
    return phases === 1 ? all[0] : all;
}
const widthMap = (base64, codes = codePoints) => new Map(codes.map((code, i) => [code, decode(base64)[i]]));

// "face/style/em" -> { mono, clearType, gray }, each { advances, glyphs, spaces } or undefined.
// A mode is absent where tools/GdiPlusGlyphs found the model not to hold (its "excluded" list).
const records = new Map();
for (const font of snapshot.fonts) {
    const name = font.face + " style " + font.style + " " + font.em + " px";
    records.set(font.face + "/" + font.style + "/" + font.em, {
        mono: font.mono ? { advances: widthMap(font.hinted), glyphs: parseGlyphs(await inflate(font.mono), 1, name), spaces: font.monoSpaces } : undefined,
        clearType: font.clearType ? { advances: widthMap(font.natural), glyphs: parseGlyphs(await inflate(font.clearType), 3, name), spaces: font.clearTypeSpaces } : undefined
    });
}

if (graySnapshot.levelValues === undefined)
    throw Error("StandardWasm: gdiplus-glyphs-gray.json is malformed");
export const grayFull = graySnapshot.levelValues.length - 1;
const grayFractional = new Map();   // "face/style/float32 em" -> a verified whole-pixel gray record
for (const font of graySnapshot.records) {
    const name = font.face + " style " + font.style + " " + font.em + " px (gray)";
    const key = font.face + "/" + font.style + "/" + font.em;
    if (!records.has(key)) records.set(key, {});
    const phases = font.phases ?? 1;
    const codes = [];
    for (const [first, last] of font.ranges ?? snapshot.ranges) for (let code = first; code <= last; code++) codes.push(code);
    const parsed = parseGlyphs(await inflate(font.gray), 1, name, phases, codes);
    const byPhase = phases === 1 ? [parsed] : parsed;
    const record = { advances: widthMap(font.antialiased, codes), glyphs: byPhase[0], byPhase, spaces: font.graySpaces };
    // A record at a fractional size (recorded in its own right) is found by its float32 size only.
    if (Number.isInteger(font.em)) records.get(key).gray = record;
    else grayFractional.set(font.face + "/" + font.style + "/" + Math.fround(font.em), record);
    for (const fractional of font.fractionalEms ?? []) grayFractional.set(font.face + "/" + font.style + "/" + Math.fround(fractional), record);
}
const grayCoverage = graySnapshot.levelValues.map(value => 255 - value);
const round255 = value => Math.floor((value + 127) / 255);
// The source-over alpha of grey level 1..full under a brush alpha 0..255.
export const grayAlpha = (level, brushAlpha) => round255(brushAlpha * grayCoverage[level]);
// Output channel for source-over alpha 0..255, text 0..255 and destination 0..255.
export const blendGray = (alpha, text, destination) => round255(text * alpha) + round255(destination * (255 - alpha));

// GDI+'s ClearType blend (decision 0230): output channel for level 0..6, text 0..255 and
// destination 0..255, delta-coded along the destination. Level 0 is a zero channel of a touched pixel.
const clearTypeTable = await inflate(snapshot.clearTypeBlend);
for (let row = 0; row < clearTypeTable.length; row += 256)
    for (let i = row + 1; i < row + 256; i++) clearTypeTable[i] = (clearTypeTable[i] + clearTypeTable[i - 1]) & 0xff;
export const blendClearType = (level, text, destination) => clearTypeTable[(level * 256 + text) * 256 + destination];

// The captured { advances, glyphs } of a mode ("mono", "clearType" or "gray") for a face, style (0..3) and
// integer em size, or undefined.
export const glyphRecord = (face, style, em, mode) => records.get(face + "/" + style + "/" + em)?.[mode];
// The record for a float em size: a whole-pixel size (within float32 error), or a fractional size the gray recording
// verified to draw as its whole-pixel record.
export function glyphRecordAt(face, style, em, mode) {
    const ppem = Math.round(em);
    if (Math.abs(em - ppem) < 1e-4) return glyphRecord(face, style, ppem, mode);
    return mode === "gray" ? grayFractional.get(face + "/" + style + "/" + Math.fround(em)) : undefined;
}

// Pen offsets (pixels from the first glyph) for `codes`, or null where the model declines.
// idealUnits[i] is the character's ideal advance in design units (tracked when not typographic).
export function fitLine(codes, record, idealUnits, em, emHeight, typographic) {
    const n = codes.length, advance = codes.map(code => record.advances.get(code));
    const idealOf = idealUnits.map(units => units * em / emHeight);
    const ideal = idealOf.reduce((sum, value) => sum + value, 0);
    const target = (Math.floor(16 * ideal) + 7) >> 4;
    let excess = advance.reduce((sum, value) => sum + value, 0) - target;
    // How far the hinted line falls short of its target (0 when it is fitted down): GDI+ aligns
    // text in a layout rectangle by its ideal width plus this shortfall (decision 0230). Outside the
    // typographic layout that target rounds half up (measured over 72 aligned lines).
    const hintedWidth = advance.reduce((sum, value) => sum + value, 0);
    const shortfall = Math.max(0, (typographic ? target : (Math.floor(16 * ideal) + 8) >> 4) - hintedWidth);
    const spaces = [];
    for (let i = 0; i < n - 1; i++) if (codes[i] === 0x20) spaces.push(i);
    if (-excess >= 12) return null;                                   // GDI+ may widen the line
    if (excess >= 2 && !typographic) return null;                      // the default format's rule is not modelled
    if (excess >= 2 && spaces.length && !record.spaces) return null;   // a record where the space rule did not hold
    const cut = new Set();
    if (excess > 0) {
        advance[n - 1]--; excess--;
        if (excess > 0 && spaces.length) {
            // Spaces first: each may give up its hinted width less half its ideal width, rounded
            // up. The cuts spread by a float32 step k/m over an accumulator that starts at 0.5
            // and cuts each time it exceeds 1 (GDI+ adds in higher precision, x87 on x86).
            const m = spaces.length, cap = Math.max(0, advance[spaces[0]] - Math.ceil(idealOf[spaces[0]] / 2));
            const k = Math.min(excess, cap * m), step = Math.fround(k / m);
            let accumulator = 0.5;
            for (const i of spaces) {
                accumulator += step;
                while (accumulator > 1) { accumulator -= 1; advance[i]--; excess--; cut.add(i); }
            }
        }
        // Then from the end, skipping spaces and a glyph whose following space was cut.
        for (let i = n - 2; excess > 0 && i >= 0; i--) {
            if (codes[i] === 0x20 || (codes[i + 1] === 0x20 && cut.has(i + 1))) continue;
            advance[i]--; excess--;
        }
        if (excess > 0) return null;
    }
    const pen = [0];
    for (let i = 1; i < n; i++) pen.push(pen[i - 1] + advance[i - 1]);
    pen.shortfall = shortfall;
    return pen;
}

// One coverage mask (0 or 256) for glyphs at pen offsets from device origin (x, y), in the shape
// gdiplus-raster.mjs's compositeMask takes. Glyph offsets are relative to the capture's origin.
export function lineMask(codes, record, pen, x, y) {
    let left = Infinity, top = Infinity, right = -Infinity, bottom = -Infinity;
    codes.forEach((code, i) => {
        const glyph = record.glyphs.get(code);
        if (!glyph.width) return;
        left = Math.min(left, x + pen[i] + glyph.left); top = Math.min(top, y + glyph.top);
        right = Math.max(right, x + pen[i] + glyph.left + glyph.width); bottom = Math.max(bottom, y + glyph.top + glyph.height);
    });
    if (left === Infinity) return { left: 0, top: 0, width: 0, height: 0, coverage: new Uint16Array(0) };
    const width = right - left, height = bottom - top, coverage = new Uint16Array(width * height);
    codes.forEach((code, i) => {
        const glyph = record.glyphs.get(code);
        for (let gy = 0; gy < glyph.height; gy++)
            for (let gx = 0; gx < glyph.width; gx++)
                if (glyph.pixels[gy * glyph.width + gx])
                    coverage[(y + glyph.top + gy - top) * width + x + pen[i] + glyph.left + gx - left] = 256;
    });
    return { left, top, width, height, coverage };
}

// ClearType levels for glyphs at pen offsets from device origin (x, y): levels add per channel,
// capped at 6. Returns { left, top, width, height, levels (3 per pixel), touched (1 per pixel) }.
export function lineClearType(codes, record, pen, x, y) {
    let left = Infinity, top = Infinity, right = -Infinity, bottom = -Infinity;
    codes.forEach((code, i) => {
        const glyph = record.glyphs.get(code);
        if (!glyph.width) return;
        left = Math.min(left, x + pen[i] + glyph.left); top = Math.min(top, y + glyph.top);
        right = Math.max(right, x + pen[i] + glyph.left + glyph.width); bottom = Math.max(bottom, y + glyph.top + glyph.height);
    });
    if (left === Infinity) return { left: 0, top: 0, width: 0, height: 0, levels: new Uint8Array(0), touched: new Uint8Array(0) };
    const width = right - left, height = bottom - top;
    const levels = new Uint8Array(width * height * 3), touched = new Uint8Array(width * height);
    codes.forEach((code, i) => {
        const glyph = record.glyphs.get(code);
        for (let gy = 0; gy < glyph.height; gy++)
            for (let gx = 0; gx < glyph.width; gx++) {
                const from = (gy * glyph.width + gx) * 3;
                if (!glyph.pixels[from] && !glyph.pixels[from + 1] && !glyph.pixels[from + 2]) continue;
                const to = (y + glyph.top + gy - top) * width + x + pen[i] + glyph.left + gx - left;
                touched[to] = 1;
                for (let channel = 0; channel < 3; channel++) levels[to * 3 + channel] = Math.min(6, levels[to * 3 + channel] + glyph.pixels[from + channel]);
            }
    });
    return { left, top, width, height, levels, touched };
}

// Grey levels for glyphs at pen offsets from device origin x and y (a float: rounded to the nearest 1/4 where the record
// has vertical phases, else to the pixel, halves up): overlapping glyphs keep the larger level.
// Returns { left, top, width, height, levels (1 per pixel, 0 untouched) }.
export function lineGray(codes, phased, pen, x, fy) {
    const quarter = Math.floor(4 * fy + 0.5), single = phased.byPhase.length === 1;
    const y = single ? Math.floor(fy + 0.5) : quarter >> 2;
    const record = { glyphs: phased.byPhase[single ? 0 : quarter & 3] };
    let left = Infinity, top = Infinity, right = -Infinity, bottom = -Infinity;
    codes.forEach((code, i) => {
        const glyph = record.glyphs.get(code);
        if (!glyph.width) return;
        left = Math.min(left, x + pen[i] + glyph.left); top = Math.min(top, y + glyph.top);
        right = Math.max(right, x + pen[i] + glyph.left + glyph.width); bottom = Math.max(bottom, y + glyph.top + glyph.height);
    });
    if (left === Infinity) return { left: 0, top: 0, width: 0, height: 0, levels: new Uint8Array(0) };
    const width = right - left, height = bottom - top, levels = new Uint8Array(width * height);
    codes.forEach((code, i) => {
        const glyph = record.glyphs.get(code);
        for (let gy = 0; gy < glyph.height; gy++)
            for (let gx = 0; gx < glyph.width; gx++) {
                const level = glyph.pixels[gy * glyph.width + gx];
                if (!level) continue;
                const to = (y + glyph.top + gy - top) * width + x + pen[i] + glyph.left + gx - left;
                levels[to] = Math.max(levels[to], level);
            }
    });
    return { left, top, width, height, levels };
}
