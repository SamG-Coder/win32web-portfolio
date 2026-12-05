// Win32Web: comctl32's month calendar, the SysMonthCal32 system class (WinForms' MonthCalendar, and the
// date and time picker's drop-down).
//
// Recorded on Windows 11 at 96 DPI (tools/ComctlRecorder: hidden windows, MCM_GETCALENDARGRIDINFO, and
// WM_PRINTCLIENT pixels as the visual reference):
//   - The themed calendar ignores WM_SETFONT: its layout and pixels are identical for every font. It draws in
//     the message font (SPI_GETNONCLIENTMETRICS lfMessageFont). One month needs 225 x 160 (MCM_GETMINREQRECT).
//   - A larger client centres the 225 x 160 layout (offset (width - 225) / 2, (height - 160) / 2, rounded
//     down; WinForms makes it 227 x 162) and leaves the pixels around it unpainted (recorded at 227 x 162 and
//     240 x 170). Geometry relative to that layout: the calendar [4, 4, 221, 156]; the title [4, 4, 221, 33] with the previous
//     and next buttons [4, 10, 20, 26] and [205, 10, 221, 26]; the body [4, 33, 221, 139]: the day-name row
//     [4, 34, 221, 49], then six rows of 15 from y = 49, seven columns of 31 from x = 4; the footer
//     [56, 139, 169, 156] whatever today's date.
//   - The grid starts on the first day of the week on or before the month's first day, a whole week earlier
//     when the month starts on that day (June 2026 shows from May 25).
//   - Paint: white, MC_BORDERS over the layout's 225 x 160 (a 1-pixel #979797 frame); the title (LOCALE_SYEARMONTH)
//     centred in the title row; MC_NAVPREV / MC_NAVNEXT; the abbreviated day names (LOCALE_SABBREVDAYNAME)
//     centred in their cells, above MC_COLHEADERSPLITTER at [8, 48, 217, 49]; each date right-aligned in the
//     width of "00" centred in its cell, MC_GRIDCELL's text colour, MC_TRAILINGGRIDCELL's for other months;
//     the selection as MC_GRIDCELLBACKGROUND (MCGCB_SELECTED focused, MCGCB_SELECTEDNOTFOCUSED otherwise) over
//     the cell; today framed in MC_GRIDCELL's MCGC_TODAY text colour; the footer's sample frame at
//     [60, 141, 89, 154] and "Today: " with the short date 4 pixels after it. Text is vertically centred.
// Documented, not yet recorded (TO RECORD): the frames' blended corner pixels (left out), the hot cell,
// MCN_SELCHANGE / MCN_SELECT / MCN_GETDAYSTATE timing, navigation moving the selection by a month (without
// MCS_NOSELCHANGEONNAV), the "Today:" caption (Windows' English resource), and colours set with MCM_SETCOLOR,
// which the themed calendar does not use. Not implemented, so diagnosed: several months, week numbers,
// MCS_NOTODAY, other DPIs and calendars.
// Win32Web, documented (Windows 7's calendar views; TO RECORD against a Windows oracle, including the cell
// geometry, the labels' exact form and the zoom animation, which the host does not play): the zoomed-out views
// MCMV_YEAR (the twelve months, abbreviated names), MCMV_DECADE (twelve years, the decade's ten and one either
// side as trailing cells) and MCMV_CENTURY (twelve decades, "2000-2009", likewise). Their cells are a 4 x 3 grid
// over the body and day-name rows [4, 33, 221, 139]. Clicking the title zooms out (not past MCMV_CENTURY),
// clicking a cell zooms back in on it, the arrows move by a year, a decade or a century, and the footer's today
// link returns to the month view with today selected. Each change sends MCN_VIEWCHANGE (NMVIEWCHANGE). The
// selected cell is the one holding the selection, drawn as a selected grid cell; today's cell gets the today
// frame. Arrows move between cells and Enter zooms in.

import * as Dates from "./calendar-dates.mjs";

const WM_CREATE = 0x0001, WM_DESTROY = 0x0002, WM_SIZE = 0x0005, WM_SETFOCUS = 0x0007, WM_KILLFOCUS = 0x0008, WM_ENABLE = 0x000a,
    WM_PAINT = 0x000f, WM_ERASEBKGND = 0x0014, WM_SETFONT = 0x0030, WM_GETFONT = 0x0031, WM_NOTIFY = 0x004e,
    WM_NCDESTROY = 0x0082, WM_GETDLGCODE = 0x0087, WM_KEYDOWN = 0x0100, WM_MOUSEMOVE = 0x0200, WM_LBUTTONDOWN = 0x0201,
    WM_LBUTTONUP = 0x0202, WM_LBUTTONDBLCLK = 0x0203, WM_MOUSELEAVE = 0x02a3, WM_PRINTCLIENT = 0x0318, WM_CAPTURECHANGED = 0x0215;
const MCM = { GETCURSEL: 0x1001, SETCURSEL: 0x1002, GETMAXSELCOUNT: 0x1003, SETMAXSELCOUNT: 0x1004, GETSELRANGE: 0x1005,
    SETSELRANGE: 0x1006, GETMONTHRANGE: 0x1007, SETDAYSTATE: 0x1008, GETMINREQRECT: 0x1009, SETCOLOR: 0x100a, GETCOLOR: 0x100b,
    SETTODAY: 0x100c, GETTODAY: 0x100d, HITTEST: 0x100e, SETFIRSTDAYOFWEEK: 0x100f, GETFIRSTDAYOFWEEK: 0x1010, GETRANGE: 0x1011,
    SETRANGE: 0x1012, GETMONTHDELTA: 0x1013, SETMONTHDELTA: 0x1014, GETMAXTODAYWIDTH: 0x1015, GETCURRENTVIEW: 0x1016,
    GETCALENDARCOUNT: 0x1017, GETCALENDARGRIDINFO: 0x1018, GETCALID: 0x101b, SETCALID: 0x101c, SIZERECTTOMIN: 0x101d,
    SETCALENDARBORDER: 0x101e, GETCALENDARBORDER: 0x101f, SETCURRENTVIEW: 0x1020 };
const CCM_SETUNICODEFORMAT = 0x2005, CCM_GETUNICODEFORMAT = 0x2006, CCM_SETVERSION = 0x2007, CCM_GETVERSION = 0x2008;
const MCS_DAYSTATE = 0x1, MCS_MULTISELECT = 0x2, MCS_WEEKNUMBERS = 0x4, MCS_NOTODAYCIRCLE = 0x8, MCS_NOTODAY = 0x10,
    MCS_NOTRAILINGDATES = 0x40, MCS_SHORTDAYSOFWEEK = 0x80, MCS_NOSELCHANGEONNAV = 0x100;
const MCN_SELECT = -746, MCN_GETDAYSTATE = -747, MCN_SELCHANGE = -749, MCN_VIEWCHANGE = -750, NM_RELEASEDCAPTURE = -16;
const MCMV = { MONTH: 0, YEAR: 1, DECADE: 2, CENTURY: 3 };
const MC_BORDERS = 2, MC_COLHEADERSPLITTER = 4, MC_GRIDCELLBACKGROUND = 5, MC_GRIDCELL = 6, MC_TRAILINGGRIDCELL = 8, MC_NAVNEXT = 10, MC_NAVPREV = 11;
const MCGCB_SELECTED = 1, MCGCB_HOT = 2, MCGCB_SELECTEDHOT = 3, MCGCB_SELECTEDNOTFOCUSED = 4, MCGC_TODAY = 4, TMT_TEXTCOLOR = 3803;
const MCHT = { NOWHERE: 0, TITLE: 0x10000, CALENDAR: 0x20000, TODAYLINK: 0x30000, NEXT: 0x1000000, PREV: 0x2000000 };
const VK = { RETURN: 0x0d, SPACE: 0x20, PRIOR: 0x21, NEXT: 0x22, END: 0x23, HOME: 0x24, LEFT: 0x25, UP: 0x26, RIGHT: 0x27, DOWN: 0x28 };
const DT_CENTER = 0x1, DT_RIGHT = 0x2, DT_VCENTER = 0x4, DT_SINGLELINE = 0x20, DT_NOPREFIX = 0x800, TRANSPARENT = 1;
const todayCaption = "Today: ";
const COLOR_ACTIVECAPTION = 2, COLOR_WINDOW = 5, COLOR_WINDOWTEXT = 8, COLOR_GRAYTEXT = 17;
const DFC_SCROLL = 3, DFCS_SCROLLLEFT = 0x2, DFCS_SCROLLRIGHT = 0x3;

// The recorded one-month layout at 96 DPI.
export const monthCalendarSize = [225, 160];
const layout = {
    previous: [4, 10, 20, 26], next: [205, 10, 221, 26], title: [4, 4, 221, 33], dayRow: [4, 33, 221, 48],
    splitter: [8, 48, 217, 49], gridLeft: 4, gridTop: 49, rowHeight: 15, cellWidth: 31, footer: [56, 139, 169, 156],
    todayFrame: [60, 141, 89, 154], todayTextGap: 5, calendar: [4, 4, 221, 156], body: [4, 33, 221, 139]
};
const cellRect = (row, column) => [layout.gridLeft + column * layout.cellWidth, layout.gridTop + row * layout.rowHeight,
    layout.gridLeft + (column + 1) * layout.cellWidth, layout.gridTop + (row + 1) * layout.rowHeight];
const inside = ([l, t, r, b], x, y) => x >= l && x < r && y >= t && y < b;
// The zoomed-out views' 4 x 3 cells over the body [4, 33, 221, 139].
const zoomArea = [4, 33, 221, 139];
function zoomCellRect(index) {
    const [l, t, r, b] = zoomArea, column = index % 4, row = Math.floor(index / 4);
    return [l + Math.floor(column * (r - l) / 4), t + Math.floor(row * (b - t) / 3), l + Math.floor((column + 1) * (r - l) / 4), t + Math.floor((row + 1) * (b - t) / 3)];
}
// The cells of a zoomed-out view around `shown`: { label, start (the first day it covers), trailing, contains(date) }.
function zoomCells(viewKind, shown) {
    if (viewKind === MCMV.YEAR)
        return Array.from({ length: 12 }, (_, i) => ({ label: Dates.abbreviatedMonthName(i + 1), start: { ...shown, month: i + 1, day: 1 }, trailing: false,
            contains: date => date.year === shown.year && date.month === i + 1 }));
    const span = viewKind === MCMV.DECADE ? 1 : 10, base = Math.floor(shown.year / (span * 10)) * span * 10 - span;
    return Array.from({ length: 12 }, (_, i) => {
        const first = base + i * span;
        return { label: span === 1 ? String(first) : `${first}-\n${first + 9}`, start: { ...shown, year: first, month: 1, day: 1 },
            trailing: i === 0 || i === 11, contains: date => date.year >= first && date.year < first + span };
    });
}
function zoomTitle(viewKind, shown) {
    if (viewKind === MCMV.YEAR) return String(shown.year);
    const span = viewKind === MCMV.DECADE ? 10 : 100, base = Math.floor(shown.year / span) * span;
    return `${base}-${base + span - 1}`;
}

export function createMonthCalendarClass(context) {
    const { windows, call, send, withFrame, view, writeString, writeRect, fail, defWindowProc, paintWindow,
        parentOf, idOf, style, clientSize, cursor } = context;
    const calendars = new Map();
    const failCalendar = problem => fail("SysMonthCal32", problem);
    const invalidate = hwnd => { if (windows.isWindowVisible(hwnd)) windows.invalidateShownWindow(hwnd); };

    function stateOf(hwnd) {
        let calendar = calendars.get(hwnd >>> 0);
        if (!calendar) {
            const now = Dates.today();
            calendars.set(hwnd >>> 0, calendar = { today: now, todaySet: false, selection: [now, now], shown: Dates.firstOfMonth(now),
                maxSelection: 7, firstDay: null, range: [null, null], monthDelta: 1, colors: [], font: 0, setFont: 0, bold: 0,
                focused: false, hot: null, selecting: null, dayStates: new Map(), view: MCMV.MONTH, hotCell: -1 });
        }
        return calendar;
    }
    const firstDay = calendar => calendar.firstDay ?? Dates.firstDayOfWeek();
    // Where the 225 x 160 layout sits in the client area: centred, rounded down.
    const origin = hwnd => { const [width, height] = clientSize(hwnd); return [Math.max(0, Math.trunc((width - monthCalendarSize[0]) / 2)), Math.max(0, Math.trunc((height - monthCalendarSize[1]) / 2))]; };
    const shift = ([l, t, r, b], [ox, oy]) => [l + ox, t + oy, r + ox, b + oy];
    // The first date in the grid: the first day of the week on or before the 1st, a week earlier when it is the 1st.
    function gridStart(calendar) {
        const first = calendar.shown, back = (Dates.dayOfWeek(first) - firstDay(calendar) + 7) % 7 || 7;
        return Dates.addDays(first, -back);
    }
    const dateAt = (calendar, row, column) => Dates.addDays(gridStart(calendar), row * 7 + column);
    const inRange = (calendar, date) => (!calendar.range[0] || Dates.compareDates(date, calendar.range[0]) >= 0) &&
        (!calendar.range[1] || Dates.compareDates(date, calendar.range[1]) <= 0);
    const selected = (calendar, date) => Dates.compareDates(date, calendar.selection[0]) >= 0 && Dates.compareDates(date, calendar.selection[1]) <= 0;

    function checkSupported(hwnd) {
        const s = style(hwnd);
        if (s & (MCS_WEEKNUMBERS | MCS_NOTODAY)) throw failCalendar("week numbers (MCS_WEEKNUMBERS) and MCS_NOTODAY are not recorded yet");
        const [width, height] = clientSize(hwnd);
        if (width >= 2 * monthCalendarSize[0] || height >= 2 * monthCalendarSize[1]) throw failCalendar("several months (a " + width + "x" + height + " calendar) are not implemented");
    }

    // The message font (the themed calendar's own), and its bold form for MCS_DAYSTATE dates.
    function fonts(hwnd) {
        const calendar = stateOf(hwnd);
        if (!calendar.font) withFrame(frame => {
            view().setUint32(frame, 504, true);
            if (!call("user32!SystemParametersInfoW", 0x29, 504, frame, 0)) throw failCalendar("SPI_GETNONCLIENTMETRICS failed");
            calendar.font = call("gdi32!CreateFontIndirectW", frame + 408);
            view().setInt32(frame + 408 + 16, 700, true);
            calendar.bold = call("gdi32!CreateFontIndirectW", frame + 408);
        });
        return calendar;
    }

    // NMHDR-headed notifications to the parent. NMSELCHANGE: NMHDR, stSelStart, stSelEnd.
    function notify(hwnd, code, fill, bytes = 12) {
        const parent = stateOf(hwnd).dropDown?.owner ?? parentOf(hwnd);
        if (!parent) return 0;
        return withFrame(frame => {
            for (let i = 0; i < bytes; i += 4) view().setInt32(frame + i, 0, true);
            [hwnd, idOf(hwnd), code].forEach((v, i) => view().setInt32(frame + 4 * i, v, true));
            fill?.(frame);
            return send(parent, WM_NOTIFY, idOf(hwnd), frame);
        });
    }
    function notifySelection(hwnd, code) {
        const calendar = stateOf(hwnd);
        notify(hwnd, code, at => { Dates.writeSystemTime(view(), at + 12, calendar.selection[0]); Dates.writeSystemTime(view(), at + 28, calendar.selection[1]); }, 44);
    }
    // MCN_GETDAYSTATE (MCS_DAYSTATE): NMDAYSTATE { NMHDR, stStart, cDayState, prgDayState } for the three months
    // the grid touches; the parent fills one MONTHDAYSTATE (a bit per day) for each.
    function requestDayStates(hwnd) {
        const calendar = stateOf(hwnd);
        if (!(style(hwnd) & MCS_DAYSTATE)) return;
        const first = Dates.addMonths(calendar.shown, -1);
        notify(hwnd, MCN_GETDAYSTATE, at => {
            Dates.writeSystemTime(view(), at + 12, first);
            view().setInt32(at + 28, 3, true);
            view().setUint32(at + 32, at + 48, true);
            for (let i = 0; i < 3; i++) view().setUint32(at + 48 + 4 * i, 0, true);
            calendar.readDayStates = () => [0, 1, 2].forEach(i => calendar.dayStates.set(monthKey(Dates.addMonths(first, i)), view().getUint32(at + 48 + 4 * i, true)));
        }, 64);
        calendar.readDayStates?.();
        delete calendar.readDayStates;
    }
    const monthKey = date => date.year * 12 + date.month;
    const bold = (calendar, date) => ((calendar.dayStates.get(monthKey(date)) ?? 0) >>> (date.day - 1)) & 1;

    function show(hwnd, month) {
        const calendar = stateOf(hwnd);
        const target = Dates.firstOfMonth(month);
        if (Dates.sameDay(target, calendar.shown)) return;
        calendar.shown = target;
        requestDayStates(hwnd);
        invalidate(hwnd);
    }
    function select(hwnd, start, end = start, user = true) {
        const calendar = stateOf(hwnd);
        if (!inRange(calendar, start) || !inRange(calendar, end)) return false;
        calendar.selection = Dates.compareDates(start, end) <= 0 ? [start, end] : [end, start];
        if (Dates.compareDates(calendar.selection[0], calendar.shown) < 0 || Dates.compareDates(calendar.selection[0], Dates.addMonths(calendar.shown, 1)) >= 0)
            show(hwnd, calendar.selection[0]);
        invalidate(hwnd);
        if (user) notifySelection(hwnd, MCN_SELCHANGE);
        return true;
    }
    // Navigation by the month delta; the selection moves with it unless MCS_NOSELCHANGEONNAV.
    function navigate(hwnd, months) {
        const calendar = stateOf(hwnd);
        show(hwnd, Dates.addMonths(calendar.shown, months));
        if (!(style(hwnd) & MCS_NOSELCHANGEONNAV)) {
            const span = Dates.compareDates(calendar.selection[1], calendar.selection[0]);
            const start = Dates.addMonths(calendar.selection[0], months);
            if (inRange(calendar, start)) { calendar.selection = [start, Dates.addDays(start, span)]; notifySelection(hwnd, MCN_SELCHANGE); }
        }
    }

    // The zoomed-out views (see the header).
    function setView(hwnd, next) {
        const calendar = stateOf(hwnd), previous = calendar.view;
        if (next === previous) return;
        calendar.view = next;
        calendar.hotCell = -1;
        invalidate(hwnd);
        notify(hwnd, MCN_VIEWCHANGE, at => { view().setUint32(at + 12, previous, true); view().setUint32(at + 16, next, true); }, 20);
    }
    // A zoomed-out view's arrows: a year, a decade or a century.
    const zoomStep = viewKind => viewKind === MCMV.YEAR ? 12 : viewKind === MCMV.DECADE ? 120 : 1200;
    // Zooms in on a cell: a month of the year view shows that month; a year or decade, the next view in.
    function zoomIn(hwnd, cell) {
        const calendar = stateOf(hwnd);
        if (calendar.view === MCMV.YEAR) { show(hwnd, cell.start); setView(hwnd, MCMV.MONTH); return; }
        const year = calendar.view === MCMV.DECADE ? cell.start.year : cell.start.year + (calendar.shown.year % 10);
        show(hwnd, { ...calendar.shown, year, day: 1 });
        setView(hwnd, calendar.view - 1);
    }

    function hitTest(hwnd, clientX, clientY) {
        const calendar = stateOf(hwnd), [ox, oy] = origin(hwnd), x = clientX - ox, y = clientY - oy;
        if (inside(layout.previous, x, y)) return { hit: MCHT.TITLE | MCHT.PREV | 3 };
        if (inside(layout.next, x, y)) return { hit: MCHT.TITLE | MCHT.NEXT | 3 };
        if (inside(layout.title, x, y)) return { hit: MCHT.TITLE };
        if (calendar.view !== MCMV.MONTH) {
            if (inside(zoomArea, x, y)) {
                const cells = zoomCells(calendar.view, calendar.shown);
                const index = cells.findIndex((_, i) => inside(zoomCellRect(i), x, y));
                if (index >= 0) return { hit: MCHT.CALENDAR | 1, date: cells[index].start, cell: index };
            }
            if (!(style(hwnd) & MCS_NOTODAY) && inside(layout.footer, x, y)) return { hit: MCHT.TODAYLINK, date: calendar.today };
            return inside(layout.calendar, x, y) ? { hit: 0x100000 } : { hit: MCHT.NOWHERE };
        }
        if (inside(layout.dayRow, x, y)) return { hit: MCHT.CALENDAR | 2 };
        const column = Math.floor((x - layout.gridLeft) / layout.cellWidth), row = Math.floor((y - layout.gridTop) / layout.rowHeight);
        if (row >= 0 && row < 6 && column >= 0 && column < 7) {
            const date = dateAt(calendar, row, column), month = Dates.compareDates(Dates.firstOfMonth(date), calendar.shown);
            return { hit: MCHT.CALENDAR | 1 | (month < 0 ? MCHT.PREV : month > 0 ? MCHT.NEXT : 0), date, row, column };
        }
        if (!(style(hwnd) & MCS_NOTODAY) && inside(layout.footer, x, y)) return { hit: MCHT.TODAYLINK, date: calendar.today };
        if (inside(layout.calendar, x, y)) return { hit: 0x100000 }; // MCHT_CALENDARCONTROL
        return { hit: MCHT.NOWHERE };
    }

    // Visual styles off: comctl32 v5's calendar colours and parts, the documented classic look with Wine's
    // drawing (monthcal.c; TO RECORD against a Windows oracle): COLOR_WINDOW behind everything (MCSC_BACKGROUND,
    // MCSC_MONTHBK); the title row filled in COLOR_ACTIVECAPTION (MCSC_TITLEBK) with the month and year in
    // COLOR_WINDOW (MCSC_TITLETEXT) in the bold font; the previous and next buttons as DrawFrameControl
    // (DFC_SCROLL, DFCS_SCROLLLEFT / DFCS_SCROLLRIGHT); the day names in COLOR_ACTIVECAPTION over a one-pixel
    // COLOR_WINDOWTEXT (MCSC_TEXT) line; dates in COLOR_WINDOWTEXT, other months' in COLOR_GRAYTEXT
    // (MCSC_TRAILINGTEXT); the selection filled in COLOR_ACTIVECAPTION with its date in COLOR_WINDOW; today
    // framed by a one-pixel red (RGB 255, 0, 0) rectangle, and the footer's red sample and "Today: " date in
    // the bold font. No border, no hot cell.
    // Win32Web: the geometry is the recorded themed layout (225 x 160), not v5's font-dependent one (TO
    // RECORD: comctl32 v5's MCM_GETMINREQRECT and cell sizes for the control's font).
    // A zoomed-out cell's label: one line centred, or two (a century view's decade) centred as a block.
    function zoomText(hdc, frame, label, [l, t, r, b]) {
        const lines = label.split("\n");
        const lineHeight = withFrame(inner => { call("gdi32!GetTextExtentPoint32W", hdc, writeString(inner, "0"), 1, inner + 16); return view().getInt32(inner + 20, true); });
        const top = t + Math.floor((b - t - lineHeight * lines.length) / 2);
        lines.forEach((line, i) => call("user32!DrawTextW", hdc, writeString(frame + 200, line), line.length,
            writeRect(frame + 32, [l, top + i * lineHeight, r, top + (i + 1) * lineHeight]), DT_CENTER | DT_SINGLELINE | DT_NOPREFIX));
    }

    function paintClassic(hwnd, hdc, frame) {
        const calendar = fonts(hwnd), s = style(hwnd), [width, height] = monthCalendarSize, [ox, oy] = origin(hwnd);
        const sys = index => call("user32!GetSysColor", index);
        const saved = call("gdi32!SaveDC", hdc);
        call("gdi32!OffsetViewportOrgEx", hdc, ox, oy, 0);
        try {
            const fill = (rect, color) => { const brush = call("gdi32!CreateSolidBrush", color); call("user32!FillRect", hdc, writeRect(frame + 16, rect), brush); call("gdi32!DeleteObject", brush); };
            const frameRect = ([l, t, r, b], color) => { for (const edge of [[l, t, r, t + 1], [l, b - 1, r, b], [l, t, l + 1, b], [r - 1, t, r, b]]) fill(edge, color); };
            const text = (value, rect, format) => call("user32!DrawTextW", hdc, writeString(frame + 200, value), value.length, writeRect(frame + 32, rect), format | DT_SINGLELINE | DT_NOPREFIX);
            const red = 0x0000ff;
            fill([0, 0, width, height], sys(COLOR_WINDOW));
            fill(layout.title, sys(COLOR_ACTIVECAPTION));
            call("gdi32!SetBkMode", hdc, TRANSPARENT);
            call("gdi32!SelectObject", hdc, calendar.bold);
            call("gdi32!SetTextColor", hdc, sys(COLOR_WINDOW));
            text(calendar.view === MCMV.MONTH ? Dates.formatDate(calendar.shown, Dates.yearMonthPicture()) : zoomTitle(calendar.view, calendar.shown),
                layout.title, DT_CENTER | DT_VCENTER);
            call("user32!DrawFrameControl", hdc, writeRect(frame, layout.previous), DFC_SCROLL, DFCS_SCROLLLEFT);
            call("user32!DrawFrameControl", hdc, writeRect(frame, layout.next), DFC_SCROLL, DFCS_SCROLLRIGHT);
            call("gdi32!SelectObject", hdc, calendar.font);
            if (calendar.view !== MCMV.MONTH) {
                zoomCells(calendar.view, calendar.shown).forEach((cell, index) => {
                    const rect = zoomCellRect(index), isSelected = cell.contains(calendar.selection[0]);
                    if (isSelected) fill(rect, sys(COLOR_ACTIVECAPTION));
                    if (cell.contains(calendar.today) && !(s & MCS_NOTODAYCIRCLE)) frameRect(rect, red);
                    call("gdi32!SetTextColor", hdc, sys(isSelected ? COLOR_WINDOW : cell.trailing ? COLOR_GRAYTEXT : COLOR_WINDOWTEXT));
                    zoomText(hdc, frame, cell.label, rect);
                });
                paintClassicFooter();
                return;
            }
            call("gdi32!SetTextColor", hdc, sys(COLOR_ACTIVECAPTION));
            for (let column = 0; column < 7; column++) {
                const [l, , r] = cellRect(0, column);
                const day = (firstDay(calendar) + column) % 7;
                const name = s & MCS_SHORTDAYSOFWEEK ? Dates.shortestDayName(day) : Dates.abbreviatedDayName(day);
                text(name, [l, layout.dayRow[1], r, layout.dayRow[3]], DT_CENTER | DT_VCENTER);
            }
            fill(layout.splitter, sys(COLOR_WINDOWTEXT));
            const numberWidth = withFrame(inner => { call("gdi32!GetTextExtentPoint32W", hdc, writeString(inner, "00"), 2, inner + 16); return view().getInt32(inner + 16, true); });
            for (let row = 0; row < 6; row++) for (let column = 0; column < 7; column++) {
                const date = dateAt(calendar, row, column), rect = cellRect(row, column);
                const trailing = date.month !== calendar.shown.month || date.year !== calendar.shown.year;
                if (trailing && (s & MCS_NOTRAILINGDATES)) continue;
                const isSelected = selected(calendar, date);
                if (isSelected) fill(rect, sys(COLOR_ACTIVECAPTION));
                if (Dates.sameDay(date, calendar.today) && !(s & MCS_NOTODAYCIRCLE)) frameRect(rect, red);
                call("gdi32!SelectObject", hdc, bold(calendar, date) ? calendar.bold : calendar.font);
                call("gdi32!SetTextColor", hdc, sys(isSelected ? COLOR_WINDOW : trailing ? COLOR_GRAYTEXT : COLOR_WINDOWTEXT));
                const right = rect[2] - Math.floor((layout.cellWidth - numberWidth) / 2);
                text(String(date.day), [right - numberWidth, rect[1], right, rect[3]], DT_RIGHT | DT_VCENTER | 0x100); // DT_NOCLIP
            }
            paintClassicFooter();
            function paintClassicFooter() {
                if (s & MCS_NOTODAY) return;
                if (!(s & MCS_NOTODAYCIRCLE)) frameRect(layout.todayFrame, red);
                call("gdi32!SelectObject", hdc, calendar.bold);
                call("gdi32!SetTextColor", hdc, sys(COLOR_WINDOWTEXT));
                const caption = todayCaption + Dates.formatDate(calendar.today, Dates.shortDatePicture());
                text(caption, [layout.todayFrame[2] + layout.todayTextGap, layout.footer[1], width, layout.footer[3]], DT_VCENTER);
            }
        } finally {
            call("gdi32!RestoreDC", hdc, saved);
        }
    }

    function paint(hwnd, hdc) {
        checkSupported(hwnd);
        const calendar = fonts(hwnd), s = style(hwnd), [width, height] = monthCalendarSize, [ox, oy] = origin(hwnd);
        withFrame(frame => {
            const theme = call("uxtheme!OpenThemeData", hwnd, writeString(frame + 400, "MonthCal"));
            if (!theme) { paintClassic(hwnd, hdc, frame); return; }
            const saved = call("gdi32!SaveDC", hdc);
            // The layout's coordinates from here on (the client may be larger than 225 x 160).
            call("gdi32!OffsetViewportOrgEx", hdc, ox, oy, 0);
            try {
                const draw = (part, stateId, rect) => call("uxtheme!DrawThemeBackground", theme, hdc, part, stateId, writeRect(frame, rect), 0);
                const themeColor = (part, stateId) => call("uxtheme!GetThemeColor", theme, part, stateId, TMT_TEXTCOLOR, frame + 64) === 0 ? view().getUint32(frame + 64, true) : 0;
                const fill = (rect, color) => { const brush = call("gdi32!CreateSolidBrush", color); call("user32!FillRect", hdc, writeRect(frame + 16, rect), brush); call("gdi32!DeleteObject", brush); };
                const text = (value, rect, format) => call("user32!DrawTextW", hdc, writeString(frame + 200, value), value.length, writeRect(frame + 32, rect), format | DT_SINGLELINE | DT_NOPREFIX);
                // The today frame (recorded pixels, both the cell's and the footer's): 1-pixel edges in the colour
                // given, and at each corner the corner pixel and the one diagonally inside it a premultiplied
                // 0x46082846 over what is there, the two pixels beside the corner #0080FF.
                const gdi = windows.gdi?.();
                const frameRect = ([l, t, r, b], color) => {
                    for (const edge of [[l + 2, t, r - 2, t + 1], [l + 2, b - 1, r - 2, b], [l, t + 2, l + 1, b - 2], [r - 1, t + 2, r, b - 2]]) fill(edge, color);
                    for (const [x, y, dx, dy] of [[l, t, 1, 1], [r - 1, t, -1, 1], [l, b - 1, 1, -1], [r - 1, b - 1, -1, -1]]) {
                        // COLORREF 0x00FF8000 is #0080FF.
                        for (const [px, py] of [[x + dx, y], [x, y + dy]]) fill([px, py, px + 1, py + 1], 0xff8000);
                        for (const [px, py] of [[x, y], [x + dx, y + dy]])
                            if (!gdi?.composite(hdc, "SysMonthCal32 frame", [px, py, px + 1, py + 1], null, () => 0x46082846)) throw failCalendar("drawing the today frame needs the launch's GDI host");
                    }
                };
                fill([0, 0, width, height], 0xffffff);
                draw(MC_BORDERS, 0, [0, 0, width, height]);
                call("gdi32!SelectObject", hdc, calendar.font);
                call("gdi32!SetBkMode", hdc, TRANSPARENT);
                call("gdi32!SetTextColor", hdc, themeColor(MC_GRIDCELL, 0));
                text(calendar.view === MCMV.MONTH ? Dates.formatDate(calendar.shown, Dates.yearMonthPicture()) : zoomTitle(calendar.view, calendar.shown),
                    layout.title, DT_CENTER | DT_VCENTER);
                draw(MC_NAVPREV, 1, layout.previous);
                draw(MC_NAVNEXT, 1, layout.next);
                if (calendar.view !== MCMV.MONTH) {
                    const todayColor = themeColor(MC_GRIDCELL, MCGC_TODAY);
                    zoomCells(calendar.view, calendar.shown).forEach((cell, index) => {
                        const rect = zoomCellRect(index), isSelected = cell.contains(calendar.selection[0]), isHot = index === calendar.hotCell;
                        if (isSelected) draw(MC_GRIDCELLBACKGROUND, isHot ? MCGCB_SELECTEDHOT : calendar.focused ? MCGCB_SELECTED : MCGCB_SELECTEDNOTFOCUSED, rect);
                        else if (isHot) draw(MC_GRIDCELLBACKGROUND, MCGCB_HOT, rect);
                        if (cell.contains(calendar.today) && !(s & MCS_NOTODAYCIRCLE)) frameRect(rect, todayColor);
                        call("gdi32!SetTextColor", hdc, cell.trailing ? themeColor(MC_TRAILINGGRIDCELL, 0) : themeColor(MC_GRIDCELL, 0));
                        zoomText(hdc, frame, cell.label, rect);
                    });
                    if (!(s & MCS_NOTODAY)) {
                        if (!(s & MCS_NOTODAYCIRCLE)) frameRect(layout.todayFrame, todayColor);
                        call("gdi32!SetTextColor", hdc, themeColor(MC_GRIDCELL, 0));
                        const caption = todayCaption + Dates.formatDate(calendar.today, Dates.shortDatePicture());
                        text(caption, [layout.todayFrame[2] + layout.todayTextGap, layout.footer[1], width, layout.footer[3]], DT_VCENTER);
                    }
                    return;
                }
                for (let column = 0; column < 7; column++) {
                    const [l, , r] = cellRect(0, column);
                    const day = (firstDay(calendar) + column) % 7;
                    const name = s & MCS_SHORTDAYSOFWEEK ? Dates.shortestDayName(day) : Dates.abbreviatedDayName(day);
                    // Centred without kerning ("Tue" is drawn with its plain advances; recorded).
                    const width = withFrame(inner => { call("gdi32!GetTextExtentPoint32W", hdc, writeString(inner, name), name.length, inner + 64); return [view().getInt32(inner + 64, true), view().getInt32(inner + 68, true)]; });
                    call("gdi32!ExtTextOutW", hdc, l + Math.trunc((r - l - width[0]) / 2), layout.dayRow[1] + Math.trunc((layout.dayRow[3] - layout.dayRow[1] - width[1]) / 2), 0, 0,
                        writeString(frame + 200, name), name.length, 0);
                }
                draw(MC_COLHEADERSPLITTER, 0, layout.splitter);
                // Numbers sit right-aligned in the width of "00", centred in the cell.
                const numberWidth = withFrame(inner => { call("gdi32!GetTextExtentPoint32W", hdc, writeString(inner, "00"), 2, inner + 16); return view().getInt32(inner + 16, true); });
                const todayColor = themeColor(MC_GRIDCELL, MCGC_TODAY);
                for (let row = 0; row < 6; row++) for (let column = 0; column < 7; column++) {
                    const date = dateAt(calendar, row, column), rect = cellRect(row, column);
                    const trailing = date.month !== calendar.shown.month || date.year !== calendar.shown.year;
                    if (trailing && (s & MCS_NOTRAILINGDATES)) continue;
                    const isSelected = selected(calendar, date), isHot = calendar.hot && Dates.sameDay(calendar.hot, date);
                    if (isSelected) draw(MC_GRIDCELLBACKGROUND, isHot ? MCGCB_SELECTEDHOT : calendar.focused ? MCGCB_SELECTED : MCGCB_SELECTEDNOTFOCUSED, rect);
                    else if (isHot) draw(MC_GRIDCELLBACKGROUND, MCGCB_HOT, rect);
                    if (Dates.sameDay(date, calendar.today) && !(s & MCS_NOTODAYCIRCLE)) frameRect(rect, todayColor);
                    call("gdi32!SelectObject", hdc, bold(calendar, date) ? calendar.bold : calendar.font);
                    call("gdi32!SetTextColor", hdc, trailing ? themeColor(MC_TRAILINGGRIDCELL, 0) : themeColor(MC_GRIDCELL, 0));
                    const right = rect[2] - Math.floor((layout.cellWidth - numberWidth) / 2);
                    // Unclipped: a glyph's ClearType fringe reaches past the "00" box (recorded).
                    text(String(date.day), [right - numberWidth, rect[1], right, rect[3]], DT_RIGHT | DT_VCENTER | 0x100); // DT_NOCLIP
                }
                call("gdi32!SelectObject", hdc, calendar.font);
                if (!(s & MCS_NOTODAY)) {
                    if (!(s & MCS_NOTODAYCIRCLE)) frameRect(layout.todayFrame, todayColor);
                    call("gdi32!SetTextColor", hdc, themeColor(MC_GRIDCELL, 0));
                    const caption = todayCaption + Dates.formatDate(calendar.today, Dates.shortDatePicture());
                    text(caption, [layout.todayFrame[2] + layout.todayTextGap, layout.footer[1], width, layout.footer[3]], DT_VCENTER);
                }
            } finally {
                call("gdi32!RestoreDC", hdc, saved);
                call("uxtheme!CloseThemeData", theme);
            }
        });
    }

    function procedure(hwnd, message, wparam, lparam) {
        hwnd >>>= 0;
        const calendar = stateOf(hwnd);
        switch (message) {
            case WM_CREATE: requestDayStates(hwnd); return 0;
            case WM_ERASEBKGND: return 1;
            case WM_PAINT: return paintWindow(hwnd, hdc => paint(hwnd, hdc));
            case WM_PRINTCLIENT: paint(hwnd, wparam); return 0;
            case WM_SIZE: case WM_ENABLE: invalidate(hwnd); break;
            // Kept and answered, but the themed calendar draws in its own font (recorded).
            case WM_SETFONT: calendar.setFont = wparam >>> 0; return 0;
            case WM_GETFONT: return calendar.setFont;
            case WM_SETFOCUS: calendar.focused = true; invalidate(hwnd); return 0;
            case WM_KILLFOCUS: calendar.focused = false; invalidate(hwnd); return 0;
            case WM_GETDLGCODE: return 0x0001; // DLGC_WANTARROWS
            case WM_NCDESTROY:
                if (calendar.font) { call("gdi32!DeleteObject", calendar.font); call("gdi32!DeleteObject", calendar.bold); }
                calendars.delete(hwnd);
                break;
            case WM_MOUSEMOVE: {
                if (calendar.view !== MCMV.MONTH) {
                    const { cell = -1 } = hitTest(hwnd, lparam << 16 >> 16, lparam >> 16);
                    if (cell !== calendar.hotCell) {
                        calendar.hotCell = cell;
                        invalidate(hwnd);
                        withFrame(frame => { [16, 0x2, hwnd, 0].forEach((v, i) => view().setInt32(frame + 4 * i, v, true)); call("user32!TrackMouseEvent", frame); });
                    }
                    return 0;
                }
                const x = lparam << 16 >> 16, y = lparam >> 16, { date } = hitTest(hwnd, x, y);
                if (calendar.selecting && date && (style(hwnd) & MCS_MULTISELECT)) {
                    const anchor = calendar.selecting, span = Math.abs(Dates.compareDates(date, anchor));
                    if (span < calendar.maxSelection) select(hwnd, anchor, date);
                }
                const hot = date && inRange(calendar, date) ? date : null;
                if (!Dates.sameDay(hot, calendar.hot) && (hot || calendar.hot)) {
                    calendar.hot = hot;
                    invalidate(hwnd);
                    withFrame(frame => { [16, 0x2, hwnd, 0].forEach((v, i) => view().setInt32(frame + 4 * i, v, true)); call("user32!TrackMouseEvent", frame); });
                }
                return 0;
            }
            case WM_MOUSELEAVE: if (calendar.hot || calendar.hotCell >= 0) { calendar.hot = null; calendar.hotCell = -1; invalidate(hwnd); } return 0;
            case WM_LBUTTONDOWN: case WM_LBUTTONDBLCLK: {
                if (windows.getFocus?.() !== hwnd && (style(hwnd) & 0x40000000)) call("user32!SetFocus", hwnd);
                const [width, height] = clientSize(hwnd), px = lparam << 16 >> 16, py = lparam >> 16;
                // A drop-down closes, unchanged, on a press outside it (it holds the capture while open).
                if (calendar.dropDown && (px < 0 || py < 0 || px >= width || py >= height)) { calendar.dropDown.close(false); return 0; }
                const { hit, date, cell } = hitTest(hwnd, px, py);
                if (calendar.view !== MCMV.MONTH) {
                    const step = zoomStep(calendar.view);
                    if (hit === (MCHT.TITLE | MCHT.PREV | 3)) show(hwnd, Dates.addMonths(calendar.shown, -step));
                    else if (hit === (MCHT.TITLE | MCHT.NEXT | 3)) show(hwnd, Dates.addMonths(calendar.shown, step));
                    else if (hit === MCHT.TITLE) { if (calendar.view < MCMV.CENTURY) setView(hwnd, calendar.view + 1); }
                    else if (cell !== undefined) zoomIn(hwnd, zoomCells(calendar.view, calendar.shown)[cell]);
                    else if (hit === MCHT.TODAYLINK) { setView(hwnd, MCMV.MONTH); select(hwnd, calendar.today); notifySelection(hwnd, MCN_SELECT); }
                    invalidate(hwnd);
                    return 0;
                }
                if (hit === (MCHT.TITLE | MCHT.PREV | 3)) { navigate(hwnd, -calendar.monthDelta); return 0; }
                if (hit === (MCHT.TITLE | MCHT.NEXT | 3)) { navigate(hwnd, calendar.monthDelta); return 0; }
                if (hit === MCHT.TITLE) { setView(hwnd, MCMV.YEAR); return 0; }
                if (date && inRange(calendar, date)) {
                    select(hwnd, date);
                    if (hit !== MCHT.TODAYLINK) { calendar.selecting = date; if (!calendar.dropDown) call("user32!SetCapture", hwnd); }
                    else { notifySelection(hwnd, MCN_SELECT); calendar.dropDown?.close(true); }
                }
                return 0;
            }
            case WM_LBUTTONUP: {
                if (calendar.selecting) {
                    calendar.selecting = null;
                    if (!calendar.dropDown) call("user32!ReleaseCapture");
                    notifySelection(hwnd, MCN_SELECT);
                    calendar.dropDown?.close(true);
                }
                return 0;
            }
            case 0x0021: if (calendar.dropDown) return 3; break; // WM_MOUSEACTIVATE: a drop-down never takes activation (MA_NOACTIVATE)
            case WM_CAPTURECHANGED: if (calendar.dropDown) return 0; if (calendar.selecting) { calendar.selecting = null; notify(hwnd, NM_RELEASEDCAPTURE); } return 0;
            case WM_KEYDOWN: {
                const key = wparam & 0xffff, current = calendar.selection[0];
                if (calendar.view !== MCMV.MONTH) {
                    // Arrows move the shown month, year or decade by a cell (a row up or down); Enter zooms in.
                    const unit = zoomStep(calendar.view) / 12;
                    const moves = { [VK.LEFT]: -unit, [VK.RIGHT]: unit, [VK.UP]: -4 * unit, [VK.DOWN]: 4 * unit, [VK.PRIOR]: -12 * unit, [VK.NEXT]: 12 * unit };
                    if (key === VK.RETURN || key === VK.SPACE) {
                        const cells = zoomCells(calendar.view, calendar.shown);
                        const cell = cells.find(c => c.contains(calendar.shown) && !c.trailing) ?? cells.find(c => c.contains(calendar.shown));
                        if (cell) zoomIn(hwnd, cell);
                        return 0;
                    }
                    if (moves[key] === undefined) break;
                    show(hwnd, Dates.addMonths(calendar.shown, moves[key]));
                    invalidate(hwnd);
                    return 0;
                }
                const target = { [VK.LEFT]: Dates.addDays(current, -1), [VK.RIGHT]: Dates.addDays(current, 1), [VK.UP]: Dates.addDays(current, -7),
                    [VK.DOWN]: Dates.addDays(current, 7), [VK.PRIOR]: Dates.addMonths(current, -1), [VK.NEXT]: Dates.addMonths(current, 1),
                    [VK.HOME]: Dates.firstOfMonth(current), [VK.END]: { ...current, day: Dates.daysInMonth(current.year, current.month) } }[key];
                if (!target) break;
                select(hwnd, target);
                return 0;
            }

            case MCM.GETMINREQRECT: writeRect(lparam >>> 0, [0, 0, ...monthCalendarSize]); return 1;
            case MCM.SIZERECTTOMIN: { const [l, t] = [view().getInt32(lparam >>> 0, true), view().getInt32((lparam >>> 0) + 4, true)]; writeRect(lparam >>> 0, [l, t, l + monthCalendarSize[0], t + monthCalendarSize[1]]); return 0; }
            case MCM.GETCURSEL: Dates.writeSystemTime(view(), lparam >>> 0, calendar.selection[0]); return 1;
            case MCM.SETCURSEL: {
                if (style(hwnd) & MCS_MULTISELECT) return 0;
                const date = Dates.readSystemTime(view(), lparam >>> 0);
                return Dates.validDate(date) && select(hwnd, date, date, false) ? 1 : 0;
            }
            case MCM.GETMAXSELCOUNT: return calendar.maxSelection;
            case MCM.SETMAXSELCOUNT: if ((wparam | 0) < 1 || !(style(hwnd) & MCS_MULTISELECT)) return 0; calendar.maxSelection = wparam | 0; return 1;
            case MCM.GETSELRANGE: {
                if (!(style(hwnd) & MCS_MULTISELECT)) return 0;
                Dates.writeSystemTime(view(), lparam >>> 0, calendar.selection[0]);
                Dates.writeSystemTime(view(), (lparam >>> 0) + 16, calendar.selection[1]);
                return 1;
            }
            case MCM.SETSELRANGE: {
                if (!(style(hwnd) & MCS_MULTISELECT)) return 0;
                const start = Dates.readSystemTime(view(), lparam >>> 0), end = Dates.readSystemTime(view(), (lparam >>> 0) + 16);
                if (!Dates.validDate(start) || !Dates.validDate(end) || Math.abs(Dates.compareDates(end, start)) >= calendar.maxSelection) return 0;
                return select(hwnd, start, end, false) ? 1 : 0;
            }
            case MCM.GETMONTHRANGE: {
                // GMR_VISIBLE: the whole months shown (one); GMR_DAYSTATE: the months the grid touches.
                const start = (wparam & 1) ? gridStart(calendar) : calendar.shown;
                const end = (wparam & 1) ? dateAt(calendar, 5, 6) : { ...calendar.shown, day: Dates.daysInMonth(calendar.shown.year, calendar.shown.month) };
                if (lparam) { Dates.writeSystemTime(view(), lparam >>> 0, start); Dates.writeSystemTime(view(), (lparam >>> 0) + 16, end); }
                return (wparam & 1) ? (end.month !== calendar.shown.month ? 3 : 2) : 1;
            }
            case MCM.SETDAYSTATE: {
                const count = wparam | 0, first = Dates.addMonths(calendar.shown, -1);
                for (let i = 0; i < count; i++) calendar.dayStates.set(monthKey(Dates.addMonths(first, i)), view().getUint32((lparam >>> 0) + 4 * i, true));
                invalidate(hwnd);
                return 1;
            }
            case MCM.SETCOLOR: { const index = wparam | 0, previous = calendar.colors[index] ?? -1; calendar.colors[index] = lparam >>> 0; return previous; }
            case MCM.GETCOLOR: return calendar.colors[wparam | 0] ?? -1;
            case MCM.SETTODAY: {
                if (lparam) { const date = Dates.readSystemTime(view(), lparam >>> 0); if (Dates.validDate(date)) { calendar.today = date; calendar.todaySet = true; } }
                else { calendar.today = Dates.today(); calendar.todaySet = false; }
                invalidate(hwnd);
                return 0;
            }
            case MCM.GETTODAY: Dates.writeSystemTime(view(), lparam >>> 0, calendar.today); return 1;
            case MCM.HITTEST: {
                const at = lparam >>> 0, { hit, date, row, column } = hitTest(hwnd, view().getInt32(at + 4, true), view().getInt32(at + 8, true));
                view().setUint32(at + 12, hit, true);
                if (date) Dates.writeSystemTime(view(), at + 16, date);
                if (view().getUint32(at, true) >= 60 && row !== undefined) {
                    writeRect(at + 32, shift(cellRect(row, column), origin(hwnd)));
                    [0, row, column].forEach((v, i) => view().setInt32(at + 48 + 4 * i, v, true));
                }
                return hit;
            }
            case MCM.SETFIRSTDAYOFWEEK: {
                const previous = firstDay(calendar), wasSet = calendar.firstDay !== null;
                // 0 is Monday ... 6 Sunday; anything else (WinForms sends LOCALE_IFIRSTDAYOFWEEK, 0x100C) means the
                // locale's first day (Win32Web, TO RECORD: Windows' handling of out-of-range values).
                const day = lparam | 0;
                calendar.firstDay = day >= 0 && day <= 6 ? (day + 1) % 7 : null;
                invalidate(hwnd);
                return ((previous + 6) % 7) | (wasSet ? 0x10000 : 0);
            }
            case MCM.GETFIRSTDAYOFWEEK: return ((firstDay(calendar) + 6) % 7) | (calendar.firstDay !== null ? 0x10000 : 0);
            case MCM.SETRANGE: {
                const at = lparam >>> 0;
                calendar.range = [wparam & 1 ? Dates.readSystemTime(view(), at) : null, wparam & 2 ? Dates.readSystemTime(view(), at + 16) : null];
                invalidate(hwnd);
                return 1;
            }
            case MCM.GETRANGE: {
                const at = lparam >>> 0;
                if (calendar.range[0]) Dates.writeSystemTime(view(), at, calendar.range[0]);
                if (calendar.range[1]) Dates.writeSystemTime(view(), at + 16, calendar.range[1]);
                return (calendar.range[0] ? 1 : 0) | (calendar.range[1] ? 2 : 0);
            }
            case MCM.GETMONTHDELTA: return calendar.monthDelta;
            case MCM.SETMONTHDELTA: { const previous = calendar.monthDelta; calendar.monthDelta = (wparam | 0) || 1; return previous; }
            case MCM.GETMAXTODAYWIDTH: return withFrame(frame => {
                const dc = call("gdi32!CreateCompatibleDC", 0);
                try {
                    call("gdi32!SelectObject", dc, fonts(hwnd).font);
                    const caption = todayCaption + Dates.formatDate(calendar.today, Dates.shortDatePicture());
                    call("gdi32!GetTextExtentPoint32W", dc, writeString(frame + 16, caption), caption.length, frame);
                    return layout.todayFrame[2] - layout.todayFrame[0] + layout.todayTextGap + view().getInt32(frame, true);
                } finally { call("gdi32!DeleteDC", dc); }
            });
            case MCM.GETCURRENTVIEW: return calendar.view;
            case MCM.SETCURRENTVIEW: {
                const next = lparam | 0;
                if (next < MCMV.MONTH || next > MCMV.CENTURY) return 0;
                setView(hwnd, next);
                return 1;
            }
            case MCM.GETCALENDARCOUNT: return 1;
            case MCM.GETCALID: return 1; // CAL_GREGORIAN
            case MCM.SETCALID: if ((wparam | 0) !== 1) throw failCalendar("calendars other than Gregorian are not implemented"); return 0;
            case MCM.GETCALENDARBORDER: return 0;
            case MCM.SETCALENDARBORDER: throw failCalendar("MCM_SETCALENDARBORDER is not implemented");
            case MCM.GETCALENDARGRIDINFO: throw failCalendar("MCM_GETCALENDARGRIDINFO is not implemented");
            case CCM_SETUNICODEFORMAT: case CCM_GETUNICODEFORMAT: return 1;
            case CCM_SETVERSION: case CCM_GETVERSION: return 6;
        }
        if (message >= 0x1000 && message < 0x1030) throw failCalendar("MCM message 0x" + message.toString(16) + " is not implemented");
        return defWindowProc(hwnd, message, wparam, lparam);
    }

    // Class fields (Wine's, TO RECORD): CS_GLOBALCLASS, one pointer of window extra bytes, the arrow cursor.
    // A date and time picker's drop-down: notifications go to `owner`; close(accept) ends it.
    const attachDropDown = (hwnd, owner, close) => { stateOf(hwnd).dropDown = { owner: owner >>> 0, close }; };
    return { name: "SysMonthCal32", style: 0x4000, extraBytes: 4, cursor, procedure, stateOf, select, show, attachDropDown };
}
