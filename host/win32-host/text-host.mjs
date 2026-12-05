// GDI fonts and text measurement for the browser host (lane D, issue #330, decision 0116).
//
// GDI measures text with hinted integer advance widths: GetTextExtentPoint32W is the sum of
// the per-glyph advances (no kerning), and the cell height is TEXTMETRIC.tmHeight. The browser
// reports unhinted fractional advances, which differ from GDI at small sizes. For the faces
// WinForms uses (Segoe UI, Microsoft Sans Serif, Tahoma) at the sizes default DPI scales
// produce, gdi-font-metrics.json holds Windows-captured TEXTMETRICW records and advance widths
// (tools/GdiFontMetrics). Those are exact. Other faces, weights or sizes fall back to the
// backend's measurement rounded per glyph. That is not Windows parity, so the host reports each
// such font once through onApproximateFont (a console warning by default). DrawText also kerns,
// from the snapshot's printable-ASCII kerning pairs (decision 0117).

import snapshot from "./gdi-font-metrics.json" with { type: "json" };
// Win32Web: each record's ABC widths (GetCharABCWidthsW), recorded by tools/GdiAbcWidths, which checks A + B + C
// against the record's advances.
import abcSnapshot from "./gdi-abc-widths.json" with { type: "json" };
// Win32Web: CR and LF measured as characters (GetTextExtentPoint32W of each alone) for every record above, and whether
// drawing them marks a pixel, recorded by tools/DrawTextEllipsisRecorder ("breaks"): DrawText keeps them in the line it
// end-ellipsizes after word-broken text (gdi-drawtext.mjs).
import lineBreakSnapshot from "./gdi-line-breaks.json" with { type: "json" };

export const logFontBytes = 92, textMetricBytes = 60;

const decode = text => Uint8Array.from(atob(text), c => c.charCodeAt(0));

// Code unit -> index into a record's advance bytes, from the snapshot's ranges.
const rangeIndex = new Map();
{
    let next = 0;
    for (const [first, last] of snapshot.ranges) for (let unit = first; unit <= last; unit++) rangeIndex.set(unit, next++);
}

// Kerning pairs (printable ASCII only): (first << 16 | second) -> amount.
function kerningPairs(base64) {
    const bytes = decode(base64), pairs = new Map();
    for (let at = 0; at < bytes.length; at += 5)
        pairs.set((bytes[at] | bytes[at + 1] << 8) << 16 | (bytes[at + 2] | bytes[at + 3] << 8), (bytes[at + 4] << 24) >> 24);
    return pairs;
}

const signed = base64 => Int8Array.from(decode(base64), b => (b << 24) >> 24);
const abcRecords = new Map(abcSnapshot.fonts.map(font => [
    font.face.toLowerCase() + "|" + font.weight + "|" + font.italic + "|" + font.height, { a: signed(font.a), c: signed(font.c) }]));
if (JSON.stringify(abcSnapshot.ranges) !== JSON.stringify(snapshot.ranges)) throw Error("StandardWasm: gdi-abc-widths.json does not match gdi-font-metrics.json's ranges");
const lineBreakRecords = new Map(lineBreakSnapshot.fonts.map(font => [
    font.face.toLowerCase() + "|" + font.weight + "|" + (font.italic ? 1 : 0) + "|" + font.height, font]));
const records = new Map(snapshot.fonts.map(font => [
    font.face.toLowerCase() + "|" + font.weight + "|" + font.italic + "|" + font.height,
    { textMetric: decode(font.textMetric), advances: decode(font.advances), kerning: kerningPairs(font.kerning),
        abc: abcRecords.get(font.face.toLowerCase() + "|" + font.weight + "|" + font.italic + "|" + font.height) }
]));

// LOGFONTW fields (x86): lfHeight 0, lfWidth 4, lfEscapement 8, lfOrientation 12, lfWeight 16,
// lfItalic 20, lfUnderline 21, lfStrikeOut 22, lfQuality 26, lfFaceName 28.
export function describeLogFont(bytes) {
    const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
    let face = "";
    for (let i = 0; i < 32; i++) {
        const unit = view.getUint16(28 + 2 * i, true);
        if (unit === 0) break;
        face += String.fromCharCode(unit);
    }
    return { height: view.getInt32(0, true), weight: view.getInt32(16, true), italic: bytes[20] !== 0, face,
        width: view.getInt32(4, true), escapement: view.getInt32(8, true), orientation: view.getInt32(12, true),
        underline: bytes[21] !== 0, strikeOut: bytes[22] !== 0, quality: bytes[26] };
}

function makeLogFont(height, weight, face) {
    const bytes = new Uint8Array(logFontBytes);
    const view = new DataView(bytes.buffer);
    view.setInt32(0, height, true);
    view.setInt32(16, weight, true);
    bytes[23] = 1; // DEFAULT_CHARSET
    for (let i = 0; i < face.length; i++) view.setUint16(28 + 2 * i, face.charCodeAt(i), true);
    return bytes;
}

// The LOGFONTW records Windows reports for the stock fonts (GetObjectW on Windows 11).
export const stockLogFonts = Object.freeze({
    10: () => makeLogFont(12, 400, "Terminal"),          // OEM_FIXED_FONT
    11: () => makeLogFont(12, 400, "Courier"),           // ANSI_FIXED_FONT
    12: () => makeLogFont(12, 400, "MS Sans Serif"),     // ANSI_VAR_FONT
    13: () => makeLogFont(16, 700, "System"),            // SYSTEM_FONT
    14: () => makeLogFont(16, 700, "System"),            // DEVICE_DEFAULT_FONT
    16: () => makeLogFont(16, 400, "Fixedsys"),          // SYSTEM_FIXED_FONT
    17: () => makeLogFont(-11, 400, "MS Shell Dlg"),     // DEFAULT_GUI_FONT
});

// HKLM\SOFTWARE\Microsoft\Windows NT\CurrentVersion\FontSubstitutes entries for the logical
// dialog faces, as Windows 11 ships them.
const substitutes = new Map([["ms shell dlg", "Microsoft Sans Serif"], ["ms shell dlg 2", "Tahoma"]]);
export const actualFace = face => substitutes.get(face.toLowerCase()) ?? face;

export function createTextHost(backend, onApproximateFont = font =>
    console.warn("StandardWasm GDI: " + font.face + " " + font.height + " (weight " + font.weight + "): " +
        (font.reason ?? "outside the Windows metrics snapshot; its text metrics are browser approximations") + ".")) {
    const reported = new Set();

    // The Windows-measured record for a font, or undefined. A weight of 0 (FW_DONTCARE) is
    // regular. Positive heights select by cell height, as GDI does when the record matches.
    function record(font) {
        const name = recordName(font);
        return name === undefined ? undefined : records.get(name);
    }
    // The snapshot key of a font's record, or undefined.
    function recordName(font) {
        const weight = font.weight === 0 ? 400 : font.weight;
        const key = actualFace(font.face).toLowerCase() + "|" + weight + "|" + (font.italic ? 1 : 0) + "|";
        if (font.height < 0) return records.has(key + font.height) ? key + font.height : undefined;
        for (const [name, candidate] of records)
            if (name.startsWith(key) && new DataView(candidate.textMetric.buffer).getInt32(0, true) === font.height) return name;
        return undefined;
    }

    // The advance of CR (13) or LF (10) measured as a character, as recorded; a font outside the snapshot, or a line
    // break that would draw something, is a named error.
    function lineBreakAdvance(font, unit) {
        const name = recordName(font), measured = name === undefined ? undefined : lineBreakRecords.get(name);
        if (!measured)
            throw Error("StandardWasm GDI: the advance of a line break measured as a character in " + font.face + " " + font.height +
                " (weight " + font.weight + ") is outside the recorded snapshot (gdi-line-breaks.json)");
        if (unit === 13 ? measured.crInk : measured.lfInk)
            throw Error("StandardWasm GDI: drawing a line break as a character in " + font.face + " " + font.height + " marks pixels, which is not implemented");
        return unit === 13 ? measured.cr : measured.lf;
    }

    function approximate(font) {
        const name = font.face + "|" + font.height + "|" + font.weight + "|" + font.italic;
        if (!reported.has(name)) { reported.add(name); onApproximateFont(font); }
        if (font.height >= 0)
            throw Error("StandardWasm GDI: font " + font.face + " with lfHeight " + font.height +
                " is outside the Windows metrics snapshot, and only negative (em) heights can be approximated.");
        return { ...font, emHeight: -font.height };
    }

    // Win32Web: per character. A snapshot font's recorded characters keep their recorded advances; only the characters
    // outside its ranges (or every character of a font outside the snapshot) are measured by the backend, reported once.
    // (All-or-nothing before: one unrecorded character in a run, as in GetCharWidth32W's U+0020..U+0420, turned the whole
    // run into browser measurements.)
    function advances(font, codeUnits) {
        const measured = record(font);
        if (measured && codeUnits.every(unit => rangeIndex.has(unit)))
            return codeUnits.map(unit => measured.advances[rangeIndex.get(unit)]);
        if (!measured) return backend.measureAdvances(approximate(font), codeUnits).map(Math.round);
        const outside = codeUnits.filter(unit => !rangeIndex.has(unit));
        const name = "chars|" + font.face + "|" + font.height + "|" + font.weight + "|" + font.italic;
        if (!reported.has(name)) {
            reported.add(name);
            onApproximateFont({ ...font, reason: "characters outside the Windows metrics snapshot's ranges are browser measurements" });
        }
        const em = font.height < 0 ? -font.height : undefined;
        if (em === undefined)
            throw Error("StandardWasm GDI: characters outside the snapshot's ranges in " + font.face + " with lfHeight " + font.height + " (a cell height) are not implemented");
        const measuredOutside = backend.measureAdvances({ ...font, emHeight: em }, outside).map(Math.round);
        let k = 0;
        return codeUnits.map(unit => rangeIndex.has(unit) ? measured.advances[rangeIndex.get(unit)] : measuredOutside[k++]);
    }

    function textMetric(font) {
        const measured = record(font);
        if (measured) return measured.textMetric.slice();
        const em = approximate(font).emHeight;
        const [x] = backend.measureAdvances({ ...font, emHeight: em }, [0x78]);
        // Ascent and descent follow the usual Windows ratio for UI faces; GetTextMetricsW is not
        // exact here, which onApproximateFont has reported.
        const ascent = Math.round(em * 1.0), descent = Math.round(em * 0.25);
        const bytes = new Uint8Array(textMetricBytes);
        const view = new DataView(bytes.buffer);
        [ascent + descent, ascent, descent, ascent + descent - em, 0, Math.round(x), Math.round(em * 2),
            font.weight || 400, 0, 96, 96].forEach((value, i) => view.setInt32(4 * i, value, true));
        [0x20, 0xfffc, 0x1f, 0x20].forEach((value, i) => view.setUint16(44 + 2 * i, value, true));
        bytes[52] = font.italic ? 1 : 0;
        bytes[55] = 0x27; // TMPF_VECTOR | TMPF_TRUETYPE | TMPF_DEVICE, FF_SWISS
        return bytes;
    }

    // DrawText's advances: GDI's widths adjusted by the font's kerning pairs (TextOutW and
    // GetTextExtentPoint32W do not kern). The snapshot records printable ASCII pairs; a pair with
    // another character is taken as unkerned and reported once per font.
    function kernedAdvances(font, codeUnits) {
        const result = advances(font, codeUnits);
        const measured = record(font);
        if (!measured) return result;
        for (let i = 0; i + 1 < codeUnits.length; i++) {
            const first = codeUnits[i], second = codeUnits[i + 1];
            if (first < 0x20 || first > 0x7e || second < 0x20 || second > 0x7e) {
                const name = "kerning|" + font.face + "|" + font.height + "|" + font.weight + "|" + font.italic;
                if (!reported.has(name)) {
                    reported.add(name);
                    onApproximateFont({ ...font, reason: "kerning pairs with non-ASCII characters are outside the Windows metrics snapshot" });
                }
                continue;
            }
            result[i] += measured.kerning.get(first << 16 | second) ?? 0;
        }
        return result;
    }

    return {
        kernedAdvances,
        lineBreakAdvance,
        // GDI's integer advances without kerning (GetTextExtentPoint32W's widths).
        plainAdvances: advances,
        // A font object's measurable description from its LOGFONTW bytes.
        describe: describeLogFont,
        // GetTextFaceW reports the requested face for a substituted one ("MS Shell Dlg"), while
        // the metrics come from the substitute.
        faceName: font => font.face,
        textMetric,
        // GetTextExtentPoint32W: the sum of the integer advances and the cell height.
        // Win32Web: GetCharABCWidthsW: [A, B, C] per character; exact for the snapshot's fonts and characters, else
        // the advance as B with no bearings (the reported approximation of fonts outside the snapshot).
        abcWidths(font, codeUnits) {
            const measured = record(font), abc = measured?.abc;
            const width = advances(font, codeUnits);
            return codeUnits.map((unit, i) => {
                if (abc && rangeIndex.has(unit)) {
                    const at = rangeIndex.get(unit), a = abc.a[at], c = abc.c[at];
                    return [a, measured.advances[at] - a - c, c];
                }
                const name = "abc|" + font.face + "|" + font.height + "|" + font.weight + "|" + font.italic;
                if (!reported.has(name)) {
                    reported.add(name);
                    onApproximateFont({ ...font, reason: "ABC widths outside the Windows metrics snapshot are taken as the advance with no bearings" });
                }
                return [0, width[i], 0];
            });
        },
        extent(font, codeUnits) {
            const width = advances(font, codeUnits).reduce((sum, value) => sum + value, 0);
            const height = new DataView(textMetric(font).buffer).getInt32(0, true);
            return [width, height];
        },
        advances
    };
}
