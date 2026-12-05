// user32 DrawTextW / DrawTextExW layout for the browser host (lane D, issue #329, decision 0117).
//
// layoutDrawText turns a DrawText call into lines of glyph runs: where each tab segment starts,
// which character carries the mnemonic underline, the DT_CALCRECT rectangle, the return value and
// the DT_MODIFYSTRING text. It measures with GDI's integer advances (text-host.mjs) and draws
// nothing itself. The structure follows Windows as the Stage 383 probes observed it (decision
// 0117 lists them), which in most respects is the line breaker Wine documents:
//   * Lines end at CR, LF or CRLF unless DT_SINGLELINE. DT_VCENTER and DT_BOTTOM apply only to a
//     single line; the vertical centre truncates toward zero, the horizontal one rounds down.
//   * DT_WORDBREAK breaks after the last space that fits. A left-aligned line keeps the trailing
//     spaces that still fit; a centred or right-aligned one drops the last one. A word longer than the line is not
//     broken (the line overflows) unless DT_EDITCONTROL.
//   * Drawing stops after the line that reaches the rectangle's bottom, unless DT_NOCLIP or
//     DT_CALCRECT. The return value is the distance from the rectangle's top to the last line's
//     bottom; a top-aligned empty string returns 1 and DT_CALCRECT makes its rectangle empty.
//   * '&' underlines the next character and "&&" is a literal ampersand; a trailing '&' is
//     dropped.
//   * End ellipsis keeps as many characters as fit with "..." (at least one character), path
//     ellipsis removes characters before the last separator until "prefix...\last" fits, and text
//     without separators stays as it is.
//   * DT_TABSTOP turns bits 8..15 into the tab size (in average character widths), so those
//     bits are not flags.
//   * DT_EDITCONTROL (WinForms' TextFormatFlags.TextBoxControl; Stage 631's probes, Windows 11 x86):
//     - a line after the first whose bottom passes the rectangle's bottom is not drawn, and drawing
//       stops before it: the return value is the last drawn line's bottom and uiLengthDrawn is where
//       the skipped line starts. DT_CALCRECT and DT_NOCLIP lay out every line as without it.
//     - a word that does not fit on a line of its own breaks after its last character that fits
//       (at least one); breaks at spaces are unchanged. Single lines are unchanged.
//     - expanded tabs (the edit control's tab width) and ellipses with it were not modelled and
//       raise an error.
// Combinations the probes have not pinned down raise an error naming DrawText and the flags.

export const DT = Object.freeze({
    CENTER: 1, RIGHT: 2, VCENTER: 4, BOTTOM: 8, WORDBREAK: 0x10, SINGLELINE: 0x20, EXPANDTABS: 0x40, TABSTOP: 0x80,
    NOCLIP: 0x100, EXTERNALLEADING: 0x200, CALCRECT: 0x400, NOPREFIX: 0x800, INTERNAL: 0x1000, EDITCONTROL: 0x2000,
    PATH_ELLIPSIS: 0x4000, END_ELLIPSIS: 0x8000, MODIFYSTRING: 0x10000, RTLREADING: 0x20000, WORD_ELLIPSIS: 0x40000,
    NOFULLWIDTHCHARBREAK: 0x80000, HIDEPREFIX: 0x100000, PREFIXONLY: 0x200000
});

const TAB = 9, LF = 10, CR = 13, SPACE = 32, PREFIX = 38, BACKSLASH = 92, SLASH = 47;
const ELLIPSIS = [46, 46, 46];

// entry: the user32 entry name for diagnostics. measure(units) -> integer width.
// metric: { height, ascent, externalLeading, aveCharWidth }.
// params: DRAWTEXTPARAMS { tabLength, leftMargin, rightMargin } or null.
// extent (optional): GetTextExtentPoint32W's measure without kerning, which decides the word-broken end ellipsis's cut.
export function layoutDrawText({ entry, units, format, rect, params, metric, measure, extent = measure }) {
    let flags = format >>> 0;
    let tabStop = 8;
    if (flags & DT.TABSTOP) {
        tabStop = params ? params.tabLength : (flags >>> 8) & 0xff;
        flags &= ~0xff00;
    } else if (params && params.tabLength) tabStop = params.tabLength;
    // Win32Web: DT_NOFULLWIDTHCHARBREAK keeps full-width (DBCS) runs together like words. This breaker never
    // breaks between full-width characters, so the flag changes nothing for text without them; text with them
    // (whose breaking without the flag is not modelled either) is a named error.
    if ((flags & DT.NOFULLWIDTHCHARBREAK) && Array.from(units).some(unit => unit >= 0x1100 && (unit <= 0x115f || (unit >= 0x2e80 && unit <= 0xa4cf) ||
        (unit >= 0xac00 && unit <= 0xd7a3) || (unit >= 0xf900 && unit <= 0xfaff) || (unit >= 0xfe30 && unit <= 0xfe4f) || (unit >= 0xff00 && unit <= 0xff60) || (unit >= 0xffe0 && unit <= 0xffe6))))
        throw Error("StandardWasm " + entry + ": DT_NOFULLWIDTHCHARBREAK with full-width characters is not implemented");
    const unsupported = DT.RTLREADING | DT.INTERNAL;
    if (flags & unsupported)
        throw Error("StandardWasm " + entry + ": format 0x" + (flags & unsupported).toString(16) + " is not implemented");
    if ((flags & DT.WORD_ELLIPSIS) && (flags & (DT.END_ELLIPSIS | DT.PATH_ELLIPSIS)))
        throw Error("StandardWasm " + entry + ": DT_WORD_ELLIPSIS combined with another ellipsis is not implemented");
    // Win32Web (measured on Windows 11, 32 cases: DT_END_ELLIPSIS with and without DT_CALCRECT, four strings, four
    // widths): multi-line text with an ellipsis but without DT_WORDBREAK and without a line break is one line, and
    // DrawTextExW gives the same rectangle and pixels as with DT_SINGLELINE, DT_EDITCONTROL changing nothing.
    // DT_VCENTER and DT_BOTTOM apply only to single lines (documented), so they come off.
    if ((flags & (DT.END_ELLIPSIS | DT.PATH_ELLIPSIS | DT.WORD_ELLIPSIS)) && !(flags & (DT.SINGLELINE | DT.WORDBREAK)) &&
        !Array.from(units).some(unit => unit === CR || unit === LF))
        flags = (flags | DT.SINGLELINE) & ~(DT.EDITCONTROL | DT.VCENTER | DT.BOTTOM);
    // Win32Web (measured on Windows 11, 64 cases: four texts, four widths, four heights): DT_CALCRECT on word-broken
    // text gives the same rectangle and height with DT_END_ELLIPSIS as without, so measuring drops the ellipsis.
    // Drawing it is the same as without the ellipsis when all the text fits the rectangle (the 78 identical drawing
    // cases of the 128 measured).
    // Drawing word-broken, left-aligned text with DT_END_ELLIPSIS that does not fit (tools/DrawTextEllipsisRecorder,
    // Windows 11, 180 cases with and without DT_EDITCONTROL, every one matching this model pixel for pixel):
    //   - the lines are laid out as without the ellipsis, and the same lines are drawn;
    //   - when text remains after the last line drawn, that line shows instead all the remaining text from its start,
    //     line breaks kept as characters (measured with their GDI advances, drawing nothing), end-ellipsized as one line:
    //     units dropped from its end until it and "..." fit;
    //   - a line ending its paragraph that overflows (a word longer than the line) is end-ellipsized as well;
    //   - DT_MODIFYSTRING leaves the text before that last line followed by its shown text, and uiLengthDrawn is that
    //     text's length.
    // Other alignments, path and word ellipses, DT_NOCLIP, expanded tabs and mnemonics there were not recorded: text
    // that does not fit is checked after the layout below and stays a named error.
    let ellipsisNeedsFit = false, endWordBroken = false;
    // Set by wordBreak: the line it returned is a word that overflows up to its paragraph's end.
    let overflowEndsParagraph = false;
    if ((flags & DT.WORDBREAK) && !(flags & DT.SINGLELINE) && (flags & (DT.END_ELLIPSIS | DT.PATH_ELLIPSIS | DT.WORD_ELLIPSIS))) {
        if (!(flags & DT.CALCRECT)) {
            const recorded = (flags & DT.END_ELLIPSIS) && !(flags & (DT.PATH_ELLIPSIS | DT.WORD_ELLIPSIS | DT.CENTER | DT.RIGHT | DT.NOCLIP)) &&
                !((flags & DT.EXPANDTABS) && units.includes(TAB)) && !(!(flags & DT.NOPREFIX) && units.includes(PREFIX));
            if (recorded) endWordBroken = true; else ellipsisNeedsFit = true;
        }
        flags &= ~(DT.END_ELLIPSIS | DT.PATH_ELLIPSIS | DT.WORD_ELLIPSIS);
    }
    const ellipsis = flags & (DT.END_ELLIPSIS | DT.PATH_ELLIPSIS | DT.WORD_ELLIPSIS);
    // Win32Web: without DT_SINGLELINE, text with no line break and no DT_WORDBREAK is one line at the top
    // (DT_VCENTER and DT_BOTTOM apply only to single-line text), so it is laid out as single-line text without them.
    if (ellipsis && !(flags & (DT.SINGLELINE | DT.WORDBREAK)) && !units.includes(CR) && !units.includes(LF))
        flags = (flags | DT.SINGLELINE) & ~(DT.VCENTER | DT.BOTTOM);
    if (ellipsis && !(flags & DT.SINGLELINE))
        throw Error("StandardWasm " + entry + ": ellipses on multi-line text are not implemented");
    const edit = (flags & DT.EDITCONTROL) !== 0;
    if (edit && (flags & DT.EXPANDTABS) && units.includes(TAB))
        throw Error("StandardWasm " + entry + ": DT_EDITCONTROL with expanded tabs (the edit control's tab width) is not implemented");
    if (edit && ellipsis)
        throw Error("StandardWasm " + entry + ": DT_EDITCONTROL with an ellipsis is not implemented");
    if (ellipsis && (flags & DT.EXPANDTABS) && units.includes(TAB))
        throw Error("StandardWasm " + entry + ": ellipses on text with expanded tabs are not implemented");

    const [left, top, right, bottom] = rect;
    const leftMargin = params ? params.leftMargin : 0, rightMargin = params ? params.rightMargin : 0;
    const tabWidth = metric.aveCharWidth * tabStop;
    const lineHeight = metric.height + (flags & DT.EXTERNALLEADING ? metric.externalLeading : 0);
    const width = right - left - leftMargin - rightMargin;
    const calc = (flags & DT.CALCRECT) !== 0;
    const noClip = calc || (flags & DT.NOCLIP) !== 0;
    const prefixes = !(flags & DT.NOPREFIX);

    const result = { lines: [], calcRect: null, value: 0, modified: null, lengthDrawn: 0 };
    if (units.length === 0 && !((flags & DT.SINGLELINE) && (flags & (DT.VCENTER | DT.BOTTOM)))) {
        if (calc) result.calcRect = [left, top, left, top];
        result.value = 1;
        return result;
    }

    let y = top;
    if (flags & DT.SINGLELINE) {
        if (flags & DT.VCENTER) y = top + Math.trunc((bottom - top - lineHeight) / 2);
        else if (flags & DT.BOTTOM) y = bottom - lineHeight;
    }

    let at = 0, maxWidth = 0;
    for (;;) {
        const lastLine = !noClip && y + lineHeight > bottom;
        // DT_EDITCONTROL: a partly visible line after the first is not drawn.
        if (edit && lastLine && result.lines.length > 0) break;
        const start = at;
        const line = nextLine();
        let x = left + leftMargin;
        if (flags & DT.CENTER) x = Math.floor((left + leftMargin + right - rightMargin - line.width) / 2);
        else if (flags & DT.RIGHT) x = right - rightMargin - line.width;
        maxWidth = Math.max(maxWidth, line.width);
        result.lines.push({ x, y, segments: line.segments, prefix: line.prefix, start });
        y += lineHeight;
        if (at >= units.length || lastLine) break;
    }
    result.lengthDrawn = at;
    // The recorded word-broken end ellipsis: the last line drawn shows the rest of the text (see above).
    if (endWordBroken && at < units.length && result.lines.length) {
        const last = result.lines.pop();
        const shown = endEllipsis(units.slice(last.start), extent);
        result.lines.push({ x: last.x, y: last.y, segments: breakSegments(shown), prefix: null, start: last.start });
        result.modified = units.slice(0, last.start).concat(shown);
        result.lengthDrawn = result.modified.length;
    }
    if (ellipsisNeedsFit && (at < units.length || y > bottom))
        throw Error("StandardWasm " + entry + ": an ellipsis on word-broken text that does not fit its rectangle is not implemented");
    if (calc) result.calcRect = [left, top, left + maxWidth + leftMargin + rightMargin, y];
    result.value = y - top;
    return result;

    // One line: its display units split at expanded tabs into positioned segments, its width,
    // and the mnemonic (segment, unit index) or null. Advances `at` past the line end.
    function nextLine() {
        const display = [];
        let prefixAt = -1;
        while (at < units.length) {
            const unit = units[at];
            if (!(flags & DT.SINGLELINE) && (unit === CR || unit === LF)) {
                at++;
                if (at < units.length && (units[at] === CR || units[at] === LF) && units[at] !== unit) at++;
                return finish(display, prefixAt, endWordBroken);
            }
            if (prefixes && unit === PREFIX) {
                at++;
                if (at >= units.length) break;                 // a trailing '&' is dropped
                if (units[at] === PREFIX) { display.push(PREFIX); at++; continue; }
                prefixAt = display.length;
                continue;
            }
            display.push(unit);
            at++;
            if ((flags & DT.WORDBREAK) && !(flags & DT.SINGLELINE)) {
                const broken = wordBreak(display);
                if (broken) return finish(broken, prefixAt < broken.length ? prefixAt : -1, endWordBroken && overflowEndsParagraph);
            }
        }
        return finish(display, prefixAt, endWordBroken);
    }

    // Called after each appended unit: once the line no longer fits, returns the line's units and
    // leaves `at` where the next line starts. A mnemonic that would move to the next line is not
    // modelled and raises an error.
    function wordBreak(display) {
        overflowEndsParagraph = false;
        if (measureLine(display) <= width || display[display.length - 1] === SPACE) return null;
        const fit = display.length - 1;
        // A break opportunity b: display[b - 1] is a space and display[b] is not.
        let b = fit;
        while (b > 0 && !(display[b - 1] === SPACE && display[b] !== SPACE)) b--;
        if (b > 0) {
            const centred = (flags & (DT.CENTER | DT.RIGHT)) !== 0;
            let length = centred ? b - 1 : b;
            // A left-aligned line keeps its trailing spaces only while they still fit.
            while (length > 0 && display[length - 1] === SPACE && measure(display.slice(0, length)) > width) length--;
            rewind(display.length - b);
            return display.slice(0, length);
        }
        // No space before the overflow. DT_EDITCONTROL breaks the word after its last unit that fits
        // (keeping at least one); otherwise the word continues to the next space, overflowing.
        if (edit) {
            if (fit === 0) return display.slice();
            if (prefixes && units.includes(PREFIX))
                throw Error("StandardWasm " + entry + ": DT_EDITCONTROL breaking a word in text with '&' is not implemented");
            rewind(1);
            return display.slice(0, fit);
        }
        while (at < units.length && units[at] !== SPACE && units[at] !== CR && units[at] !== LF) {
            if (prefixes && units[at] === PREFIX)
                throw Error("StandardWasm " + entry + ": a mnemonic inside an overflowing word is not implemented");
            display.push(units[at++]);
        }
        overflowEndsParagraph = at >= units.length || units[at] === CR || units[at] === LF;
        if (at < units.length && units[at] === SPACE) at++;
        return display.slice();
    }

    // Moves `at` back so the last `count` display units are read again on the next line.
    function rewind(count) {
        for (let i = 0; i < count; i++) {
            at--;
            if (prefixes && units[at] === PREFIX)
                throw Error("StandardWasm " + entry + ": a mnemonic on a wrapped line is not implemented");
        }
    }

    function measureLine(display) {
        if (!(flags & DT.EXPANDTABS)) return measure(display);
        let x = 0, segment = [];
        for (const unit of display) {
            if (unit === TAB) { x += measure(segment); x = (Math.floor(x / tabWidth) + 1) * tabWidth; segment = []; }
            else segment.push(unit);
        }
        return x + measure(segment);
    }

    // overflowEllipsis: the recorded word-broken end ellipsis of a line that ends its paragraph (see above).
    function finish(display, prefixAt, overflowEllipsis = false) {
        let shown = display;
        if (overflowEllipsis && measureLine(shown) > width) {
            shown = endEllipsis(shown, extent);
            if (flags & DT.MODIFYSTRING)
                throw Error("StandardWasm " + entry + ": DT_MODIFYSTRING with an overflowing word ending in an ellipsis is not recorded");
        } else if (ellipsis && measureLine(shown) > width) {
            shown = flags & DT.PATH_ELLIPSIS ? pathEllipsis(shown) : endEllipsis(shown);
            if (shown !== display) {
                result.modified = shown;
                if (prefixAt >= 0)
                    throw Error("StandardWasm " + entry + ": a mnemonic in ellipsized text is not implemented");
            }
        }
        // Split at expanded tabs. Each tab moves to the next multiple of the tab width measured
        // from the line start.
        const segments = [];
        let x = 0, segment = [], segmentStart = 0, prefix = null;
        const flush = () => {
            segments.push({ offset: x, units: segment });
            if (prefixAt >= segmentStart && prefixAt < segmentStart + segment.length)
                prefix = { segment: segments.length - 1, index: prefixAt - segmentStart };
            x += measure(segment);
        };
        for (let i = 0; i < shown.length; i++) {
            if ((flags & DT.EXPANDTABS) && shown[i] === TAB) {
                flush();
                x = (Math.floor(x / tabWidth) + 1) * tabWidth;
                segment = [];
                segmentStart = i + 1;
            } else segment.push(shown[i]);
        }
        flush();
        return { segments, width: x, prefix };
    }

    // A line's units as segments: CR and LF (kept in the word-broken end ellipsis's line) advance and draw nothing.
    function breakSegments(shown) {
        const segments = [];
        let x = 0, segment = [];
        for (const unit of shown) {
            if (unit === CR || unit === LF) {
                if (segment.length) { segments.push({ offset: x, units: segment }); x += measure(segment); segment = []; }
                x += measure([unit]);
            } else segment.push(unit);
        }
        if (segment.length || !segments.length) segments.push({ offset: x, units: segment });
        return segments;
    }

    // Windows decides the cut with GetTextExtentPoint32W's widths (no kerning) in the word-broken case (recorded), so that
    // case passes extent; DrawText's kerned measure otherwise.
    function endEllipsis(display, by = measure) {
        for (let length = display.length - 1; length >= 1; length--) {
            const candidate = display.slice(0, length).concat(ELLIPSIS);
            if (by(candidate) <= width || length === 1) return candidate;
        }
        return ELLIPSIS.slice();
    }

    // Removes characters before the last separator, one at a time from the right, until
    // prefix + "..." + "\last" fits (or no prefix is left).
    function pathEllipsis(display) {
        let last = -1;
        display.forEach((unit, i) => { if (unit === BACKSLASH || unit === SLASH) last = i; });
        if (last < 0) return display;
        const tail = display.slice(last);
        for (let keep = last; ; keep--) {
            const candidate = display.slice(0, keep).concat(ELLIPSIS, tail);
            if (keep === 0 || measure(candidate) <= width) return candidate;
        }
    }
}
