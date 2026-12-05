// Windows GDI glyph coverage and text blending for the browser host (lane D, issue #329,
// decision 0117).
//
// gdi-glyphs.json (tools/GdiGlyphs) holds, for the WinForms faces at 8, 9, 10 and 12 pt, every
// glyph's coverage levels as GDI rasterizes it in each quality mode, and the tables GDI blends
// coverage with. The capture tool checked the model this module relies on:
//   * glyphs sit at integer pen positions and their coverage does not depend on x;
//   * overlapping glyphs add their levels, clamped to the mode's maximum;
//   * mono: level 1 writes the text colour; gray: levels 0..16, where 0 and 1 keep the
//     destination, 16 writes the text colour, and 2..15 add a delta that depends only on the level
//     and (text - destination); ClearType: one level 0..6 per colour channel, blended per channel
//     through a full (level, text, destination) table, because GDI's gamma correction is not a
//     function of the difference and even level 6 is quantized.
//
// Text drawn on a window surface (decision 0209, lane C3b; blend.window) blends through other tables:
// gray and ClearType each through a full (level, text, destination) gamma table. gdi-host.mjs applies
// the window rules (the whole text cell is touched, alpha is kept or, for mono, made opaque).
// The tables need the snapshot's raw-deflate blobs inflated, which DecompressionStream does
// asynchronously, so this module finishes loading only after they are decoded (top-level await).

import snapshot from "./gdi-glyphs.json" with { type: "json" };

const decode = text => Uint8Array.from(atob(text), c => c.charCodeAt(0));

async function inflate(base64) {
    if (typeof DecompressionStream !== "function")
        throw Error("StandardWasm GDI text drawing needs DecompressionStream to decode the Windows glyph snapshot.");
    const stream = new Blob([decode(base64)]).stream().pipeThrough(new DecompressionStream("deflate-raw"));
    return new Uint8Array(await new Response(stream).arrayBuffer());
}

export const maxLevel = Object.freeze({ mono: 1, gray: 16, clearType: 6 });
export const channelsOf = mode => mode === "clearType" ? 3 : 1;

// Code points in glyph order.
const codePoints = [];
for (const [first, last] of snapshot.ranges) for (let unit = first; unit <= last; unit++) codePoints.push(unit);

// gray: |delta| for levels 2..15 and difference -255..255.
const grayDelta = decode(snapshot.blend.gray);
// clearType: output for levels 0..6 (0: a zero channel of a touched pixel), text 0..255 and
// destination 0..255, delta-coded along the destination.
const clearTypeTable = await inflate(snapshot.blend.clearType);
for (let row = 0; row < clearTypeTable.length; row += 256)
    for (let i = row + 1; i < row + 256; i++) clearTypeTable[i] = (clearTypeTable[i] + clearTypeTable[i - 1]) & 0xff;

// Window-surface tables (decision 0209): gray for levels 0..16 and ClearType for levels 0..6, each by
// text 0..255 and destination 0..255, delta-coded along the destination.
async function fullTable(blob) {
    const table = await inflate(blob);
    for (let row = 0; row < table.length; row += 256)
        for (let i = row + 1; i < row + 256; i++) table[i] = (table[i] + table[i - 1]) & 0xff;
    return table;
}
if (!snapshot.blend.window) throw Error("StandardWasm: the GDI glyph snapshot has no window-surface tables (regenerate it with tools/GdiGlyphs).");
const windowGrayTable = await fullTable(snapshot.blend.window.gray);
const windowClearTypeTable = await fullTable(snapshot.blend.window.clearType);

// One channel of text blended on a window surface (decision 0209). Mono writes the text colour.
export function blendWindowChannel(mode, level, text, destination) {
    if (mode === "mono") return level ? text : destination;
    const table = mode === "gray" ? windowGrayTable : windowClearTypeTable;
    return table[(level * 256 + text) * 256 + destination];
}

// One channel of the blended output for a coverage level. For ClearType the caller handles
// untouched and fully covered pixels; this is the table for every channel of the others.
export function blendChannel(mode, level, text, destination) {
    if (mode === "mono") return level ? text : destination;
    if (mode === "gray") {
        if (level <= 1) return destination;
        if (level >= 16) return text;
        const difference = text - destination;
        const delta = grayDelta[(level - 2) * 511 + difference + 255];
        return difference >= 0 ? destination + delta : destination - delta;
    }
    return clearTypeTable[(level * 256 + text) * 256 + destination];
}

function parseGlyphs(bytes, channels) {
    const glyphs = new Map();
    let at = 0;
    const signed = value => value > 127 ? value - 256 : value;
    for (const unit of codePoints) {
        const left = signed(bytes[at]), top = signed(bytes[at + 1]), width = bytes[at + 2], height = bytes[at + 3];
        at += 4;
        const size = width * height * channels;
        glyphs.set(unit, { left, top, width, height, levels: bytes.subarray(at, at + size) });
        at += size;
    }
    if (at !== bytes.length) throw Error("StandardWasm: the GDI glyph snapshot is malformed.");
    return glyphs;
}

const fonts = new Map();
await Promise.all(snapshot.fonts.map(async font => {
    const key = font.face.toLowerCase() + "|" + font.weight + "|" + font.italic + "|" + font.height;
    const modes = {};
    for (const mode of ["mono", "gray", "clearType"]) modes[mode] = parseGlyphs(await inflate(font[mode]), channelsOf(mode));
    fonts.set(key, { modes, decoration: font.decoration });
}));

// The captured glyphs of one font in one mode, or undefined outside the snapshot.
// face is the actual (substituted) face; weight 0 means regular.
export function glyphSet(face, weight, italic, height, mode) {
    const font = fonts.get(face.toLowerCase() + "|" + (weight === 0 ? 400 : weight) + "|" + (italic ? 1 : 0) + "|" + height);
    return font && font.modes[mode];
}

// Underline and strike-out positions and thicknesses from OUTLINETEXTMETRICW, or undefined.
export function decorationOf(face, weight, italic, height) {
    const font = fonts.get(face.toLowerCase() + "|" + (weight === 0 ? 400 : weight) + "|" + (italic ? 1 : 0) + "|" + height);
    return font && font.decoration;
}
