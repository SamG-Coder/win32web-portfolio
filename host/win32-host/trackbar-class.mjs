// Win32Web: comctl32's track bar, the msctls_trackbar32 system class (WinForms' TrackBar).
//
// Documented behaviour (Microsoft's trackbar reference) with Wine's geometry (trackbar.c); none of it is
// recorded against a Windows oracle yet (TO RECORD):
//   - State: range [min, max] (default 0..100), position, line size 1, page size (max - min) / 5, tick
//     frequency 1 (TBS_AUTOTICKS), selection range (TBS_ENABLESELRANGE), thumb length (theme true size).
//   - Geometry (horizontal; vertical is the same along y): the channel runs from offset to width - offset,
//     with offset = thumb length / 4 + 3, and is 4 pixels thick (3 x thumb length / 4 with
//     TBS_ENABLESELRANGE); the thumb (the TRACKBAR theme part's true size) is centred on
//     channel.left + (pos - min) x (channel width) / (max - min); ticks sit past the thumb on the TBS_BOTTOM
//     (default) / TBS_TOP / both sides, one per tick frequency, the end ticks longer.
//   - The user: dragging the thumb sends TB_THUMBTRACK then TB_THUMBPOSITION; a click on the channel pages
//     towards the click (TB_PAGEUP/TB_PAGEDOWN); keys: arrows TB_LINEUP/DOWN, Page Up/Down, Home TB_TOP,
//     End TB_BOTTOM; every interaction ends with TB_ENDTRACK. All as WM_HSCROLL (WM_VSCROLL for TBS_VERT)
//     to the parent with lParam the track bar.
//   - Paint (themed): TKP_TRACK (TKP_TRACKVERT) over the channel, ticks as TKP_TICS (TKP_TICSVERT), and the
//     thumb as TKP_THUMBBOTTOM / TKP_THUMBTOP / TKP_THUMB (both sides) or the vertical equivalents, in its
//     state (normal, hot, pressed, focused, disabled), over the parent's background.
// Not implemented, so diagnosed: tooltips (TBS_TOOLTIPS), buddy windows, custom draw, and TBS_REVERSED.

const WM_PAINT = 0x000f, WM_ERASEBKGND = 0x0014, WM_SETFOCUS = 0x0007, WM_KILLFOCUS = 0x0008, WM_ENABLE = 0x000a,
    WM_GETDLGCODE = 0x0087, WM_KEYDOWN = 0x0100, WM_HSCROLL = 0x0114, WM_VSCROLL = 0x0115, WM_MOUSEMOVE = 0x0200,
    WM_LBUTTONDOWN = 0x0201, WM_LBUTTONUP = 0x0202, WM_MOUSELEAVE = 0x02a3, WM_NCDESTROY = 0x0082, WM_PRINTCLIENT = 0x0318,
    WM_TIMER = 0x0113;
const TBM = { GETPOS: 0x400, GETRANGEMIN: 0x401, GETRANGEMAX: 0x402, GETTIC: 0x403, SETTIC: 0x404, SETPOS: 0x405,
    SETRANGE: 0x406, SETRANGEMIN: 0x407, SETRANGEMAX: 0x408, CLEARTICS: 0x409, SETSEL: 0x40a, SETSELSTART: 0x40b,
    SETSELEND: 0x40c, GETPTICS: 0x40e, GETTICPOS: 0x40f, GETNUMTICS: 0x410, GETSELSTART: 0x411, GETSELEND: 0x412,
    CLEARSEL: 0x413, SETTICFREQ: 0x414, SETPAGESIZE: 0x415, GETPAGESIZE: 0x416, SETLINESIZE: 0x417, GETLINESIZE: 0x418,
    GETTHUMBRECT: 0x419, GETCHANNELRECT: 0x41a, SETTHUMBLENGTH: 0x41b, GETTHUMBLENGTH: 0x41c, SETTOOLTIPS: 0x41d,
    GETTOOLTIPS: 0x41e, SETTIPSIDE: 0x41f, SETBUDDY: 0x420, GETBUDDY: 0x421, SETPOSNOTIFY: 0x422 };
const TB = { LINEUP: 0, LINEDOWN: 1, PAGEUP: 2, PAGEDOWN: 3, THUMBPOSITION: 4, THUMBTRACK: 5, TOP: 6, BOTTOM: 7, ENDTRACK: 8 };
const TBS_AUTOTICKS = 0x1, TBS_VERT = 0x2, TBS_TOP = 0x4, TBS_BOTH = 0x8, TBS_NOTICKS = 0x10, TBS_ENABLESELRANGE = 0x20,
    TBS_FIXEDLENGTH = 0x40, TBS_NOTHUMB = 0x80, TBS_TOOLTIPS = 0x100, TBS_REVERSED = 0x200;
const TKP_TRACK = 1, TKP_TRACKVERT = 2, TKP_THUMB = 3, TKP_THUMBBOTTOM = 4, TKP_THUMBTOP = 5, TKP_THUMBVERT = 6,
    TKP_THUMBLEFT = 7, TKP_THUMBRIGHT = 8, TKP_TICS = 9, TKP_TICSVERT = 10;
const COLOR_WINDOW = 5, COLOR_HIGHLIGHT = 13, COLOR_BTNFACE = 15, COLOR_BTNSHADOW = 16, COLOR_BTNTEXT = 18, COLOR_BTNHIGHLIGHT = 20,
    COLOR_3DDKSHADOW = 21, COLOR_3DLIGHT = 22;
const EDGE_RAISED = 0x5, EDGE_SUNKEN = 0xa, BF_RECT = 0xf, BF_MIDDLE = 0x800, BF_SOFT = 0x1000;
const WM_CTLCOLORSTATIC = 0x0138, WM_QUERYUISTATE = 0x0129, UISF_HIDEFOCUS = 0x1;
const VK = { PRIOR: 0x21, NEXT: 0x22, END: 0x23, HOME: 0x24, LEFT: 0x25, UP: 0x26, RIGHT: 0x27, DOWN: 0x28 };

export function createTrackBarClass(context) {
    const { windows, call, send, withFrame, view, writeString, writeRect, fail, defWindowProc, paintWindow,
        parentOf, style, clientSize, cursor } = context;
    const bars = new Map();
    const failBar = problem => fail("msctls_trackbar32", problem);
    const stateOf = hwnd => {
        let bar = bars.get(hwnd >>> 0);
        if (!bar) bars.set(hwnd >>> 0, bar = { min: 0, max: 100, pos: 0, line: 1, page: 20, freq: 1, tics: [], selStart: 0, selEnd: 0,
            thumbLength: 0, hot: false, pressed: false, focused: false, drag: null });
        return bar;
    };
    const vertical = hwnd => (style(hwnd) & TBS_VERT) !== 0;
    const changed = hwnd => { if (windows.isWindowVisible(hwnd)) windows.invalidateShownWindow(hwnd); };
    const clampPos = bar => { bar.pos = Math.min(Math.max(bar.pos, bar.min), Math.max(bar.min, bar.max)); };
    const notify = (hwnd, code, position = 0) => {
        const parent = parentOf(hwnd);
        if (parent) send(parent, vertical(hwnd) ? WM_VSCROLL : WM_HSCROLL, ((code & 0xffff) | ((position & 0xffff) << 16)) >>> 0, hwnd);
    };

    // The thumb part for the tick side: TKP_THUMBBOTTOM (ticks below, the default), TKP_THUMBTOP, TKP_THUMB (both).
    function thumbPart(hwnd) {
        const s = style(hwnd), v = vertical(hwnd);
        if (s & TBS_BOTH) return v ? TKP_THUMBVERT : TKP_THUMB;
        if (s & TBS_TOP) return v ? TKP_THUMBLEFT : TKP_THUMBTOP;
        return v ? TKP_THUMBRIGHT : TKP_THUMBBOTTOM;
    }
    // The thumb's size along and across the bar: the theme part's true size. Visual styles off, Wine's
    // classic thumb (documented classic look; TO RECORD against a Windows oracle): 21 pixels across (23 with
    // TBS_ENABLESELRANGE) and (across / 2) | 1 along.
    function thumbSize(hwnd) {
        return withFrame(frame => {
            const theme = call("uxtheme!OpenThemeData", hwnd, writeString(frame + 64, "TrackBar"));
            if (!theme) {
                const across = (style(hwnd) & TBS_ENABLESELRANGE) ? 23 : 21;
                return { along: (across >> 1) | 1, across };
            }
            try {
                call("uxtheme!GetThemePartSize", theme, 0, thumbPart(hwnd), 1, 0, 1, frame);
                const [w, h] = [view().getInt32(frame, true), view().getInt32(frame + 4, true)];
                return vertical(hwnd) ? { along: h, across: w } : { along: w, across: h };
            } finally { call("uxtheme!CloseThemeData", theme); }
        });
    }
    function layout(hwnd) {
        const bar = stateOf(hwnd), v = vertical(hwnd), s = style(hwnd);
        const [width, height] = clientSize(hwnd);
        const length = v ? height : width;
        const thumb = thumbSize(hwnd);
        const thumbLength = bar.thumbLength || thumb.across;
        const offset = Math.trunc(thumbLength / 4) + 3;
        const thickness = (s & TBS_ENABLESELRANGE) ? Math.trunc(3 * thumbLength / 4) : 4;
        const across = (s & TBS_BOTH) ? Math.trunc(((v ? width : height) - thickness) / 2) : (s & TBS_TOP) ? (v ? width : height) - offset - thickness : offset;
        const channel = { start: offset, end: length - offset, across, thickness };
        const range = Math.max(1, bar.max - bar.min);
        const center = channel.start + Math.trunc((bar.pos - bar.min) * (channel.end - channel.start) / range);
        const thumbStart = center - Math.trunc(thumb.along / 2);
        const thumbAcross = across + Math.trunc(thickness / 2) - Math.trunc(thumbLength / 2);
        return { v, channel, range, thumb: { start: thumbStart, end: thumbStart + thumb.along, across: thumbAcross, length: thumbLength } };
    }
    const rectOf = (v, alongStart, alongEnd, acrossStart, acrossEnd) => v ? [acrossStart, alongStart, acrossEnd, alongEnd] : [alongStart, acrossStart, alongEnd, acrossEnd];
    const ticks = bar => {
        const values = new Set([bar.min, bar.max, ...bar.tics]);
        if (bar.freq > 0) for (let value = bar.min; value <= bar.max; value += bar.freq) values.add(value);
        return [...values].sort((a, b) => a - b);
    };

    // Visual styles off: comctl32 v5's track bar, the documented classic look with Wine's drawing (trackbar.c
    // TRACKBAR_Refresh, TRACKBAR_DrawChannel, TRACKBAR_DrawTics, TRACKBAR_DrawThumb; TO RECORD against a
    // Windows oracle), on the same layout as the themed path:
    //   - the parent's WM_CTLCOLORSTATIC brush over the client area;
    //   - the channel, DrawEdge(EDGE_SUNKEN, BF_RECT); with TBS_ENABLESELRANGE its inside COLOR_WINDOW and
    //     the selection range in COLOR_HIGHLIGHT;
    //   - ticks where the themed ones are, in COLOR_BTNTEXT;
    //   - the thumb: with TBS_BOTH a raised rectangle, DrawEdge(EDGE_RAISED, BF_RECT | BF_SOFT | BF_MIDDLE);
    //     otherwise a raised shape pointing at the ticks (down by default, up with TBS_TOP; right / left
    //     when vertical), its point's diagonals at 45 degrees: COLOR_BTNFACE inside, COLOR_BTNHIGHLIGHT
    //     then COLOR_3DLIGHT on the sides facing up and left, COLOR_3DDKSHADOW then COLOR_BTNSHADOW on the
    //     sides facing down and right. No hot or pressed look (TO RECORD: the pressed thumb);
    //   - with focus shown, a focus rectangle around the client area.
    function paintClassic(hwnd, hdc, frame, { v, channel, range, thumb }) {
        const s = style(hwnd), bar = stateOf(hwnd), [width, height] = clientSize(hwnd), parent = parentOf(hwnd);
        const brush = parent ? send(parent, WM_CTLCOLORSTATIC, hdc, hwnd) : 0;
        if (brush) call("user32!FillRect", hdc, writeRect(frame, [0, 0, width, height]), brush);
        const fill = (rect, index) => { if (rect[2] > rect[0] && rect[3] > rect[1]) call("user32!FillRect", hdc, writeRect(frame, rect), call("user32!GetSysColorBrush", index)); };
        const channelRect = rectOf(v, channel.start, channel.end, channel.across, channel.across + channel.thickness);
        call("user32!DrawEdge", hdc, writeRect(frame, channelRect), EDGE_SUNKEN, BF_RECT);
        if (s & TBS_ENABLESELRANGE) {
            const inner = [channelRect[0] + 2, channelRect[1] + 2, channelRect[2] - 2, channelRect[3] - 2];
            fill(inner, COLOR_WINDOW);
            if (bar.selEnd > bar.selStart) {
                const at = value => channel.start + Math.trunc((value - bar.min) * (channel.end - channel.start) / range);
                const [a, b] = [at(bar.selStart), at(bar.selEnd)];
                fill(v ? [inner[0], Math.max(inner[1], a), inner[2], Math.min(inner[3], b)] : [Math.max(inner[0], a), inner[1], Math.min(inner[2], b), inner[3]], COLOR_HIGHLIGHT);
            }
        }
        if ((s & TBS_AUTOTICKS) && !(s & TBS_NOTICKS)) {
            const sides = (s & TBS_BOTH) ? ["before", "after"] : (s & TBS_TOP) ? ["before"] : ["after"];
            for (const value of ticks(bar)) {
                const at = channel.start + Math.trunc((value - bar.min) * (channel.end - channel.start) / range);
                const length = value === bar.min || value === bar.max ? 4 : 3;
                for (const side of sides) {
                    const from = side === "after" ? thumb.across + thumb.length + 2 : thumb.across - 2 - length;
                    fill(rectOf(v, at, at + 1, from, from + length), COLOR_BTNTEXT);
                }
            }
        }
        if (!(s & TBS_NOTHUMB)) {
            const along = thumb.end - thumb.start, across = thumb.length;
            if (s & TBS_BOTH) {
                call("user32!DrawEdge", hdc, writeRect(frame, rectOf(v, thumb.start, thumb.end, thumb.across, thumb.across + across)), EDGE_RAISED, BF_RECT | BF_SOFT | BF_MIDDLE);
            } else {
                // Rows run across the bar (row 0 nearest the top / left); each row's span along the bar narrows
                // by a pixel a side over the last `half` rows towards the point.
                const pointAfter = !(s & TBS_TOP), half = (along - 1) >> 1;
                const span = row => {
                    const fromPoint = pointAfter ? across - 1 - row : row;
                    const inset = Math.max(0, half - fromPoint);
                    return [inset, along - inset];
                };
                const at = (alongFrom, alongTo, row) => rectOf(v, thumb.start + alongFrom, thumb.start + alongTo, thumb.across + row, thumb.across + row + 1);
                for (let row = 0; row < across; row++) {
                    const [lo, hi] = span(row);
                    fill(at(lo, hi, row), COLOR_BTNFACE);
                    // The sides (and, near the point, the diagonals), as DrawEdge's rings: outer light, outer dark,
                    // inner light, inner dark, so the dark side owns the tip.
                    fill(at(lo, lo + 1, row), COLOR_BTNHIGHLIGHT);
                    fill(at(hi - 1, hi, row), COLOR_3DDKSHADOW);
                    if (hi - lo > 2) { fill(at(lo + 1, lo + 2, row), COLOR_3DLIGHT); fill(at(hi - 2, hi - 1, row), COLOR_BTNSHADOW); }
                    // The flat end: its outer row in the edge's colour, the next row's inside in the inner one.
                    if (pointAfter && row === 0) fill(at(lo, hi - 1, row), COLOR_BTNHIGHLIGHT);
                    else if (pointAfter && row === 1) fill(at(lo + 1, hi - 2, row), COLOR_3DLIGHT);
                    else if (!pointAfter && row === across - 1) fill(at(lo, hi, row), COLOR_3DDKSHADOW);
                    else if (!pointAfter && row === across - 2) fill(at(lo + 1, hi - 1, row), COLOR_BTNSHADOW);
                }
            }
        }
        if (bar.focused && !(send(hwnd, WM_QUERYUISTATE, 0, 0) & UISF_HIDEFOCUS))
            call("user32!DrawFocusRect", hdc, writeRect(frame, [0, 0, width, height]));
    }

    function paint(hwnd, hdc) {
        const s = style(hwnd);
        if (s & (TBS_TOOLTIPS | TBS_REVERSED)) throw failBar("TBS_TOOLTIPS and TBS_REVERSED are not implemented");
        const bar = stateOf(hwnd);
        const { v, channel, range, thumb } = layout(hwnd);
        const enabled = windows.isWindowEnabled(hwnd);
        call("uxtheme!DrawThemeParentBackground", hwnd, hdc, 0);
        withFrame(frame => {
            const theme = call("uxtheme!OpenThemeData", hwnd, writeString(frame + 64, "TrackBar"));
            if (!theme) { paintClassic(hwnd, hdc, frame, { v, channel, range, thumb }); return; }
            try {
                const draw = (part, state, rect) => call("uxtheme!DrawThemeBackground", theme, hdc, part, state, writeRect(frame, rect), 0);
                draw(v ? TKP_TRACKVERT : TKP_TRACK, 1, rectOf(v, channel.start, channel.end, channel.across, channel.across + channel.thickness));
                if ((s & TBS_AUTOTICKS) && !(s & TBS_NOTICKS)) {
                    const sides = (s & TBS_BOTH) ? ["before", "after"] : (s & TBS_TOP) ? ["before"] : ["after"];
                    for (const value of ticks(bar)) {
                        const at = channel.start + Math.trunc((value - bar.min) * (channel.end - channel.start) / range);
                        const long = value === bar.min || value === bar.max;
                        for (const side of sides) {
                            const length = long ? 4 : 3;
                            const from = side === "after" ? thumb.across + thumb.length + 2 : thumb.across - 2 - length;
                            draw(v ? TKP_TICSVERT : TKP_TICS, 1, rectOf(v, at, at + 1, from, from + length));
                        }
                    }
                }
                if (!(s & TBS_NOTHUMB)) {
                    const state = !enabled ? 5 : bar.pressed ? 3 : bar.hot ? 2 : bar.focused ? 4 : 1;
                    draw(thumbPart(hwnd), state, rectOf(v, thumb.start, thumb.end, thumb.across, thumb.across + thumb.length));
                }
            } finally { call("uxtheme!CloseThemeData", theme); }
        });
    }

    function setPosition(hwnd, position, code) {
        const bar = stateOf(hwnd), before = bar.pos;
        bar.pos = position; clampPos(bar);
        if (bar.pos !== before) changed(hwnd);
        notify(hwnd, code, bar.pos);
    }
    const along = (hwnd, lparam) => vertical(hwnd) ? (lparam >> 16) : (lparam << 16 >> 16);
    const valueAt = (hwnd, point) => {
        const bar = stateOf(hwnd), { channel, range } = layout(hwnd);
        return bar.min + Math.round((point - channel.start) * range / Math.max(1, channel.end - channel.start));
    };

    function procedure(hwnd, message, wparam, lparam) {
        const bar = stateOf(hwnd);
        switch (message) {
            case WM_ERASEBKGND: return 1;
            case WM_PAINT: return paintWindow(hwnd, hdc => paint(hwnd, hdc));
            case WM_PRINTCLIENT: paint(hwnd, wparam); return 0;
            case WM_ENABLE: changed(hwnd); return 0;
            case WM_SETFOCUS: bar.focused = true; changed(hwnd); return 0;
            case WM_KILLFOCUS: bar.focused = false; changed(hwnd); return 0;
            case WM_GETDLGCODE: return 0x0001; // DLGC_WANTARROWS
            case WM_NCDESTROY: bars.delete(hwnd >>> 0); break;
            case WM_LBUTTONDOWN: {
                if (!windows.isWindowEnabled(hwnd)) return 0;
                call("user32!SetFocus", hwnd);
                const point = along(hwnd, lparam), { thumb } = layout(hwnd);
                call("user32!SetCapture", hwnd);
                if (point >= thumb.start && point < thumb.end) { bar.pressed = true; bar.drag = point - Math.trunc((thumb.start + thumb.end) / 2); changed(hwnd); return 0; }
                const target = valueAt(hwnd, point);
                setPosition(hwnd, bar.pos + (target < bar.pos ? -bar.page : bar.page), target < bar.pos ? TB.PAGEUP : TB.PAGEDOWN);
                return 0;
            }
            case WM_MOUSEMOVE: {
                if (bar.pressed) { setPosition(hwnd, valueAt(hwnd, along(hwnd, lparam) - bar.drag), TB.THUMBTRACK); return 0; }
                const point = along(hwnd, lparam), { thumb } = layout(hwnd);
                const hot = point >= thumb.start && point < thumb.end;
                if (hot !== bar.hot) {
                    bar.hot = hot; changed(hwnd);
                    withFrame(frame => { [16, 0x2, hwnd, 0].forEach((v, i) => view().setInt32(frame + 4 * i, v, true)); call("user32!TrackMouseEvent", frame); });
                }
                return 0;
            }
            case WM_MOUSELEAVE: if (bar.hot) { bar.hot = false; changed(hwnd); } return 0;
            case WM_LBUTTONUP:
                if (bar.pressed) { bar.pressed = false; notify(hwnd, TB.THUMBPOSITION, bar.pos); changed(hwnd); }
                call("user32!ReleaseCapture");
                notify(hwnd, TB.ENDTRACK);
                return 0;
            case WM_KEYDOWN: {
                const key = wparam & 0xffff;
                const step = { [VK.LEFT]: [-bar.line, TB.LINEUP], [VK.UP]: [-bar.line, TB.LINEUP], [VK.RIGHT]: [bar.line, TB.LINEDOWN],
                    [VK.DOWN]: [bar.line, TB.LINEDOWN], [VK.PRIOR]: [-bar.page, TB.PAGEUP], [VK.NEXT]: [bar.page, TB.PAGEDOWN] }[key];
                if (step) setPosition(hwnd, bar.pos + step[0], step[1]);
                else if (key === VK.HOME) setPosition(hwnd, bar.min, TB.TOP);
                else if (key === VK.END) setPosition(hwnd, bar.max, TB.BOTTOM);
                else break;
                notify(hwnd, TB.ENDTRACK);
                return 0;
            }
            case TBM.GETPOS: return bar.pos;
            case TBM.GETRANGEMIN: return bar.min;
            case TBM.GETRANGEMAX: return bar.max;
            case TBM.SETPOS: bar.pos = lparam | 0; clampPos(bar); if (wparam) changed(hwnd); return 0;
            case TBM.SETPOSNOTIFY: setPosition(hwnd, lparam | 0, TB.THUMBPOSITION); return 0;
            case TBM.SETRANGE: bar.min = lparam << 16 >> 16; bar.max = lparam >> 16; bar.page = Math.max(1, Math.trunc((bar.max - bar.min) / 5)); clampPos(bar); if (wparam) changed(hwnd); return 0;
            case TBM.SETRANGEMIN: bar.min = lparam | 0; clampPos(bar); if (wparam) changed(hwnd); return 0;
            case TBM.SETRANGEMAX: bar.max = lparam | 0; clampPos(bar); if (wparam) changed(hwnd); return 0;
            case TBM.SETTIC: if ((lparam | 0) < bar.min || (lparam | 0) > bar.max) return 0; bar.tics.push(lparam | 0); return 1;
            case TBM.GETTIC: return (wparam | 0) >= 0 && (wparam | 0) < bar.tics.length ? bar.tics[wparam | 0] : -1;
            case TBM.CLEARTICS: bar.tics = []; if (wparam) changed(hwnd); return 0;
            case TBM.GETNUMTICS: return (style(hwnd) & TBS_NOTICKS) ? 0 : ticks(bar).length;
            case TBM.SETTICFREQ: bar.freq = wparam | 0; changed(hwnd); return 0;
            case TBM.SETPAGESIZE: { const previous = bar.page; bar.page = lparam | 0; return previous; }
            case TBM.GETPAGESIZE: return bar.page;
            case TBM.SETLINESIZE: { const previous = bar.line; bar.line = lparam | 0; return previous; }
            case TBM.GETLINESIZE: return bar.line;
            case TBM.SETSEL: bar.selStart = lparam << 16 >> 16; bar.selEnd = lparam >> 16; if (wparam) changed(hwnd); return 0;
            case TBM.SETSELSTART: bar.selStart = lparam | 0; if (wparam) changed(hwnd); return 0;
            case TBM.SETSELEND: bar.selEnd = lparam | 0; if (wparam) changed(hwnd); return 0;
            case TBM.GETSELSTART: return bar.selStart;
            case TBM.GETSELEND: return bar.selEnd;
            case TBM.CLEARSEL: bar.selStart = bar.selEnd = 0; if (wparam) changed(hwnd); return 0;
            case TBM.SETTHUMBLENGTH: if (style(hwnd) & TBS_FIXEDLENGTH) { bar.thumbLength = wparam | 0; changed(hwnd); } return 0;
            case TBM.GETTHUMBLENGTH: return layout(hwnd).thumb.length;
            case TBM.GETTHUMBRECT: { const { v, thumb } = layout(hwnd); writeRect(lparam >>> 0, rectOf(v, thumb.start, thumb.end, thumb.across, thumb.across + thumb.length)); return 0; }
            case TBM.GETCHANNELRECT: { const { channel } = layout(hwnd); writeRect(lparam >>> 0, [channel.start, channel.across, channel.end, channel.across + channel.thickness]); return 0; }
            case TBM.SETTOOLTIPS: case TBM.GETTOOLTIPS: case TBM.SETTIPSIDE: return 0;
            case TBM.SETBUDDY: case TBM.GETBUDDY: throw failBar("buddy windows are not implemented");
            case TBM.GETPTICS: case TBM.GETTICPOS: throw failBar("TBM_GETPTICS / TBM_GETTICPOS are not implemented");
        }
        return defWindowProc(hwnd, message, wparam, lparam);
    }

    // Class fields, TO RECORD: CS_GLOBALCLASS (Wine's), one pointer of window extra bytes, the arrow cursor.
    return { name: "msctls_trackbar32", style: 0x4000, extraBytes: 4, cursor, procedure };
}
