// Win32Web: user32's scroll bar control, the ScrollBar system class (WinForms' HScrollBar and VScrollBar).
//
// Documented behaviour (Microsoft's scroll bar reference) with Wine's geometry (scroll.c); none of it is
// recorded against a Windows oracle yet (TO RECORD):
//   - State: range [min, max], page, position, track position, enabled arrows. SBM_SETSCROLLINFO takes
//     SIF_RANGE/SIF_PAGE/SIF_POS; the page is clamped to [0, max - min + 1] and the position to
//     [min, max - max(page - 1, 0)]. It returns the new position. SBM_SETPOS returns the previous one.
//   - Geometry (SBS_HORZ; SBS_VERT is the same along y): each arrow is SM_CXHSCROLL wide (SM_CYVSCROLL
//     tall), or half the bar when it is shorter than two arrows; the thumb is
//     max(MulDiv(page, track, range + 1), SM_CXHTHUMB) long (SM_CXHTHUMB when the page is 0) and sits at
//     track start + MulDiv(position - min, track - thumb, range + 1 - max(page, 1)). No thumb when the
//     track is shorter than the thumb, or the range is empty.
//   - Mouse: an arrow sends SB_LINEUP/SB_LINEDOWN (WM_HSCROLL or WM_VSCROLL to the parent, lParam the
//     control), repeating on a timer while held (first after 200 ms... TO RECORD: Windows' delays); the track
//     before/after the thumb sends SB_PAGEUP/SB_PAGEDOWN; dragging the thumb sends SB_THUMBTRACK with the
//     tracked position, and the release SB_THUMBPOSITION; every release ends with SB_ENDSCROLL.
//   - Paint (themed): SCROLLBAR SBP_ARROWBTN in its direction and state, SBP_*TRACK* before and after the
//     thumb, SBP_THUMBBTN* and its gripper, as comctl32 v6 draws them.
// Not implemented, so diagnosed: SBS_SIZEBOX/SBS_SIZEGRIP, keyboard scrolling, and drawing at a DPI other
// than 96 (the recorded arrow images are 17 x 17).

const WM_CREATE = 0x0001, WM_PAINT = 0x000f, WM_ERASEBKGND = 0x0014, WM_PRINTCLIENT = 0x0318, WM_NCDESTROY = 0x0082,
    WM_TIMER = 0x0113, WM_HSCROLL = 0x0114, WM_VSCROLL = 0x0115, WM_LBUTTONDOWN = 0x0201, WM_LBUTTONUP = 0x0202,
    WM_LBUTTONDBLCLK = 0x0203, WM_MOUSEMOVE = 0x0200, WM_MOUSELEAVE = 0x02a3, WM_ENABLE = 0x000a, WM_GETDLGCODE = 0x0087;
const SBM_SETPOS = 0xe0, SBM_GETPOS = 0xe1, SBM_SETRANGE = 0xe2, SBM_GETRANGE = 0xe3, SBM_ENABLE_ARROWS = 0xe4,
    SBM_SETRANGEREDRAW = 0xe6, SBM_SETSCROLLINFO = 0xe9, SBM_GETSCROLLINFO = 0xea, SBM_GETSCROLLBARINFO = 0xeb;
const SB_LINEUP = 0, SB_LINEDOWN = 1, SB_PAGEUP = 2, SB_PAGEDOWN = 3, SB_THUMBPOSITION = 4, SB_THUMBTRACK = 5, SB_ENDSCROLL = 8;
const SIF_RANGE = 1, SIF_PAGE = 2, SIF_POS = 4, SIF_TRACKPOS = 0x10;
const SBS_VERT = 0x1, SBS_SIZEBOX = 0x8, SBS_SIZEGRIP = 0x10;
// SCROLLBAR theme parts and states (vsstyle.h).
const SBP_ARROWBTN = 1, SBP_THUMBBTNHORZ = 2, SBP_THUMBBTNVERT = 3, SBP_LOWERTRACKHORZ = 4, SBP_UPPERTRACKHORZ = 5,
    SBP_LOWERTRACKVERT = 6, SBP_UPPERTRACKVERT = 7, SBP_GRIPPERHORZ = 8, SBP_GRIPPERVERT = 9;
const repeatTimer = 0x5c10; // the scroll bar's own timer id for arrow and page repeat

// The layout along a bar of the given length: arrow length, track start and end, and the thumb
// [start, end] (null when there is none), plus the thumb's travel and the scroll span for dragging.
export function scrollBarLayout(length, vertical, bar, enabled, systemMetric) {
    const arrowMetric = vertical ? systemMetric(20) : systemMetric(21); // SM_CYVSCROLL, SM_CXHSCROLL
    const arrow = length < 2 * arrowMetric ? Math.floor(length / 2) : arrowMetric;
    const trackStart = arrow, trackEnd = length - arrow, track = trackEnd - trackStart;
    const range = bar.max - bar.min;
    const thumbMinimum = vertical ? systemMetric(9) : systemMetric(10); // SM_CYVTHUMB, SM_CXHTHUMB
    const thumb = bar.page ? Math.max(Math.trunc(bar.page * track / (range + 1)), thumbMinimum) : thumbMinimum;
    if (range <= 0 || track < thumb || !enabled) return { length, arrow, trackStart, trackEnd, thumb: null };
    const span = range + 1 - Math.max(bar.page, 1);
    const at = trackStart + (span > 0 ? Math.trunc((bar.pos - bar.min) * (track - thumb) / span) : 0);
    return { length, arrow, trackStart, trackEnd, thumb: [at, at + thumb], track: track - thumb, span };
}

// Draws a scroll bar (the control's client area, or a window's non-client bar) into rect on hdc with the
// SCROLLBAR theme opened for themeWindow. bar: { pressed, hot } name the part being pressed or hovered.
export function drawScrollBar({ call, withFrame, writeString, writeRect, systemMetric, classicDither }, themeWindow, hdc, rect, v, bar, enabled) {
    const [left, top, right, bottom] = rect;
    const { length, arrow, trackStart, trackEnd, thumb } = scrollBarLayout(v ? bottom - top : right - left, v, bar, enabled, systemMetric);
    const box = (from, to) => v ? [left, top + from, right, top + to] : [left + from, top, left + to, bottom];
    // Arrow states (vsstyle.h ABS_*): up 1-4, down 5-8, left 9-12, right 13-16 as normal, hot, pressed,
    // disabled; the bar-hover states 17-20 (UPHOVER, DOWNHOVER, LEFTHOVER, RIGHTHOVER) when the pointer is
    // over the bar but not that arrow.
    const arrowState = which => {
        const base = v ? (which === "first" ? 1 : 5) : (which === "first" ? 9 : 13);
        if (!enabled) return base + 3;
        if (bar.pressed === which) return base + 2;
        if (bar.hot === which) return base + 1;
        if (bar.hot) return (v ? (which === "first" ? 17 : 18) : (which === "first" ? 19 : 20));
        return base;
    };
    const partState = part => !enabled ? 4 : bar.pressed === part ? 3 : bar.hot === part ? 2 : bar.hot ? 5 : 1;
    withFrame(frame => {
        const theme = call("uxtheme!OpenThemeData", themeWindow, writeString(frame + 96, "ScrollBar"));
        if (!theme) {
            // Win32Web: visual styles off (documented classic look; TO RECORD the pixels): DFC_SCROLL arrow
            // buttons (flat and pushed while pressed, inactive when disabled), the track as the 50%
            // BTNHIGHLIGHT/BTNFACE checkerboard (Windows' brush when 3D highlight and window colors match, as
            // in the default scheme; Windows inverts a pressed track part, TO RECORD) and a raised thumb.
            if (!classicDither) throw Error("StandardWasm ScrollBar: classic painting needs the GDI host");
            const arrowFlags = which => (enabled ? 0 : 0x100) | (bar.pressed === which ? 0x4200 : 0);
            const kinds = v ? [0, 1] : [2, 3]; // DFCS_SCROLLUP/DOWN or LEFT/RIGHT
            call("user32!DrawFrameControl", hdc, writeRect(frame, box(0, arrow)), 3, kinds[0] | arrowFlags("first"));
            call("user32!DrawFrameControl", hdc, writeRect(frame, box(length - arrow, length)), 3, kinds[1] | arrowFlags("second"));
            if (trackEnd > trackStart) classicDither(hdc, box(trackStart, trackEnd));
            if (thumb) call("user32!DrawEdge", hdc, writeRect(frame, box(thumb[0], thumb[1])), 0x5, 0x80f); // EDGE_RAISED, BF_RECT | BF_MIDDLE
            return;
        }
        try {
            const draw = (part, state, area) => call("uxtheme!DrawThemeBackground", theme, hdc, part, state, writeRect(frame, area), 0);
            draw(SBP_ARROWBTN, arrowState("first"), box(0, arrow));
            draw(SBP_ARROWBTN, arrowState("second"), box(length - arrow, length));
            const lower = v ? SBP_LOWERTRACKVERT : SBP_LOWERTRACKHORZ, upper = v ? SBP_UPPERTRACKVERT : SBP_UPPERTRACKHORZ;
            if (!thumb) {
                if (trackEnd > trackStart) draw(lower, partState("lower"), box(trackStart, trackEnd));
                return;
            }
            if (thumb[0] > trackStart) draw(lower, partState("lower"), box(trackStart, thumb[0]));
            if (trackEnd > thumb[1]) draw(upper, partState("upper"), box(thumb[1], trackEnd));
            draw(v ? SBP_THUMBBTNVERT : SBP_THUMBBTNHORZ, partState("thumb"), box(thumb[0], thumb[1]));
            draw(v ? SBP_GRIPPERVERT : SBP_GRIPPERHORZ, partState("thumb"), box(thumb[0], thumb[1]));
        } finally {
            call("uxtheme!CloseThemeData", theme);
        }
    });
}

// Which part of a bar a point along its axis is on: "first"/"second" arrow, "lower"/"upper" track, "thumb".
export function scrollBarPartAt(layout, along) {
    const { length, arrow, thumb } = layout;
    if (along < arrow) return "first";
    if (along >= length - arrow) return "second";
    if (!thumb) return "lower";
    if (along < thumb[0]) return "lower";
    if (along >= thumb[1]) return "upper";
    return "thumb";
}

export function createScrollBarClass(context) {
    const { windows, call, send, withFrame, view, writeString, writeRect, fail, defWindowProc, paintWindow,
        parentOf, style, clientSize, systemMetric, cursor } = context;
    const bars = new Map();
    const failBar = problem => fail("ScrollBar", problem);
    const stateOf = hwnd => {
        let bar = bars.get(hwnd >>> 0);
        if (!bar) bars.set(hwnd >>> 0, bar = { min: 0, max: 100, page: 0, pos: 0, trackPos: 0, arrows: 0, pressed: null, hot: null, tracking: null });
        return bar;
    };
    const vertical = hwnd => (style(hwnd) & SBS_VERT) !== 0;
    const changed = hwnd => { if (windows.isWindowVisible(hwnd)) windows.invalidateShownWindow(hwnd); };
    const maxPos = bar => bar.max - Math.max(bar.page - 1, 0);
    const clampPos = bar => { bar.pos = Math.min(Math.max(bar.pos, bar.min), Math.max(bar.min, maxPos(bar))); };

    const layout = hwnd => {
        const [width, height] = clientSize(hwnd);
        return scrollBarLayout(vertical(hwnd) ? height : width, vertical(hwnd), stateOf(hwnd), windows.isWindowEnabled(hwnd), systemMetric);
    };

    function paint(hwnd, hdc) {
        if (style(hwnd) & (SBS_SIZEBOX | SBS_SIZEGRIP)) throw failBar("SBS_SIZEBOX / SBS_SIZEGRIP is not implemented");
        const [width, height] = clientSize(hwnd);
        // The bar's parts are partly transparent (Windows 11's thin tracks), so the parent's background goes
        // behind them first, as uxtheme-drawn controls do (DrawThemeParentBackground).
        call("uxtheme!DrawThemeParentBackground", hwnd, hdc, 0);
        drawScrollBar({ call, withFrame, writeString, writeRect, systemMetric, classicDither: windows.gdi?.()?.classicDither }, hwnd, hdc, [0, 0, width, height],
            vertical(hwnd), stateOf(hwnd), windows.isWindowEnabled(hwnd));
    }

    const partAt = (hwnd, along) => scrollBarPartAt(layout(hwnd), along);
    const scrollCode = part => ({ first: SB_LINEUP, second: SB_LINEDOWN, lower: SB_PAGEUP, upper: SB_PAGEDOWN })[part];
    function notify(hwnd, code, position = 0) {
        const parent = parentOf(hwnd);
        if (parent) send(parent, vertical(hwnd) ? WM_VSCROLL : WM_HSCROLL, ((code & 0xffff) | ((position & 0xffff) << 16)) >>> 0, hwnd);
    }
    const along = (hwnd, lparam) => vertical(hwnd) ? (lparam >> 16) : (lparam << 16 >> 16);

    function setScrollInfo(hwnd, pointer, redraw) {
        const bar = stateOf(hwnd), data = view(), at = pointer >>> 0;
        const mask = data.getUint32(at + 4, true);
        if (mask & SIF_RANGE) { bar.min = data.getInt32(at + 8, true); bar.max = data.getInt32(at + 12, true); }
        if (mask & SIF_PAGE) bar.page = Math.min(Math.max(data.getUint32(at + 16, true), 0), Math.max(bar.max - bar.min + 1, 0));
        if (mask & SIF_POS) bar.pos = data.getInt32(at + 20, true);
        clampPos(bar);
        if (redraw) changed(hwnd);
        return bar.pos;
    }

    function procedure(hwnd, message, wparam, lparam) {
        const bar = stateOf(hwnd);
        switch (message) {
            case WM_CREATE: stateOf(hwnd); break;
            case WM_ERASEBKGND: return 1;
            case WM_PAINT: return paintWindow(hwnd, hdc => paint(hwnd, hdc));
            case WM_PRINTCLIENT: paint(hwnd, wparam); return 0;
            case WM_ENABLE: changed(hwnd); return 0;
            case WM_GETDLGCODE: return 0;
            case WM_NCDESTROY: bars.delete(hwnd >>> 0); break;
            case WM_MOUSEMOVE: {
                const part = partAt(hwnd, along(hwnd, lparam));
                if (bar.tracking) {
                    const { trackStart, track, span } = layout(hwnd);
                    if (track > 0 && span > 0) {
                        const offset = along(hwnd, lparam) - bar.tracking.grab - trackStart;
                        bar.trackPos = Math.min(Math.max(bar.min + Math.round(offset * span / track), bar.min), maxPos(bar));
                        notify(hwnd, SB_THUMBTRACK, bar.trackPos);
                    }
                    return 0;
                }
                if (part !== bar.hot) { bar.hot = part; changed(hwnd); trackLeave(hwnd); }
                return 0;
            }
            case WM_MOUSELEAVE: if (bar.hot) { bar.hot = null; changed(hwnd); } return 0;
            case WM_LBUTTONDOWN: case WM_LBUTTONDBLCLK: {
                if (!windows.isWindowEnabled(hwnd)) return 0;
                const position = along(hwnd, lparam), part = partAt(hwnd, position);
                call("user32!SetCapture", hwnd);
                bar.pressed = part;
                if (part === "thumb") {
                    bar.tracking = { grab: position - layout(hwnd).thumb[0] };
                    bar.trackPos = bar.pos;
                } else {
                    notify(hwnd, scrollCode(part));
                    call("user32!SetTimer", hwnd, repeatTimer, 400, 0);
                }
                changed(hwnd);
                return 0;
            }
            case WM_TIMER:
                if ((wparam >>> 0) === repeatTimer && bar.pressed && bar.pressed !== "thumb") {
                    call("user32!SetTimer", hwnd, repeatTimer, 50, 0);
                    notify(hwnd, scrollCode(bar.pressed));
                    return 0;
                }
                break;
            case WM_LBUTTONUP: {
                if (!bar.pressed) return 0;
                call("user32!KillTimer", hwnd, repeatTimer);
                if (bar.tracking) { notify(hwnd, SB_THUMBPOSITION, bar.trackPos); bar.tracking = null; }
                bar.pressed = null;
                call("user32!ReleaseCapture");
                notify(hwnd, SB_ENDSCROLL);
                changed(hwnd);
                return 0;
            }
            case SBM_SETPOS: { const previous = bar.pos; bar.pos = wparam | 0; clampPos(bar); if (lparam) changed(hwnd); return previous; }
            case SBM_GETPOS: return bar.pos;
            case SBM_SETRANGE: case SBM_SETRANGEREDRAW: {
                const previous = bar.pos;
                bar.min = wparam | 0; bar.max = lparam | 0; clampPos(bar);
                if (message === SBM_SETRANGEREDRAW) changed(hwnd);
                return previous;
            }
            case SBM_GETRANGE: {
                if (wparam >>> 0) view().setInt32(wparam >>> 0, bar.min, true);
                if (lparam >>> 0) view().setInt32(lparam >>> 0, bar.max, true);
                return 0;
            }
            case SBM_ENABLE_ARROWS: bar.arrows = wparam >>> 0; changed(hwnd); return 1;
            case SBM_SETSCROLLINFO: return setScrollInfo(hwnd, lparam, wparam !== 0);
            case SBM_GETSCROLLINFO: {
                const data = view(), at = lparam >>> 0, mask = data.getUint32(at + 4, true);
                if (mask & SIF_RANGE) { data.setInt32(at + 8, bar.min, true); data.setInt32(at + 12, bar.max, true); }
                if (mask & SIF_PAGE) data.setUint32(at + 16, bar.page, true);
                if (mask & SIF_POS) data.setInt32(at + 20, bar.pos, true);
                if (mask & SIF_TRACKPOS) data.setInt32(at + 24, bar.tracking ? bar.trackPos : bar.pos, true);
                return 1;
            }
            case SBM_GETSCROLLBARINFO: throw failBar("SBM_GETSCROLLBARINFO is not implemented");
        }
        return defWindowProc(hwnd, message, wparam, lparam);
    }

    // TrackMouseEvent(TME_LEAVE) on the bar: the hover state ends when the pointer leaves.
    function trackLeave(hwnd) {
        withFrame(frame => {
            [16, 0x2, hwnd, 0].forEach((v, i) => view().setInt32(frame + 4 * i, v, true)); // TRACKMOUSEEVENT
            call("user32!TrackMouseEvent", frame);
        });
    }

    // Class fields, TO RECORD: CS_GLOBALCLASS | CS_PARENTDC | CS_DBLCLKS | CS_VREDRAW | CS_HREDRAW, no extra
    // bytes, the arrow cursor (Wine's).
    return { name: "ScrollBar", style: 0x4000 | 0x0080 | 0x0008 | 0x0001 | 0x0002, extraBytes: 0, cursor, procedure,
        setScrollInfo };
}
