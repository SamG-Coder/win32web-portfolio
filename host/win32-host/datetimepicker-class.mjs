// Win32Web: comctl32's date and time picker, the SysDateTimePick32 system class (WinForms' DateTimePicker).
//
// Recorded on Windows 11 at 96 DPI (tools/ComctlRecorder: hidden windows, WM_PRINTCLIENT pixels, text widths):
//   - Paint: DP_DATEBORDER over the client area (the same image as the ComboBox theme's CP_BORDER), and, for
//     fonts at least 15 pixels high (Segoe UI 9 and 12), the ComboBox theme's CP_DROPDOWNBUTTONRIGHT chevron
//     over a 17-pixel button at the right (smaller fonts get a 34-pixel DatePicker calendar button, not
//     implemented); then the date in the control's font.
//   - The date is laid out field by field from x = 2: each field of the picture (DTS_SHORTDATEFORMAT,
//     DTS_LONGDATEFORMAT, DTS_TIMEFORMAT or DTM_SETFORMAT) is as wide as its widest possible value, names centred
//     in it and numbers right-aligned; literals take their own width. Text is vertically centred.
// Documented, not yet recorded (TO RECORD): the highlighted field while focused, the hot and pressed button,
// the drop-down's position (below the control, left-aligned; right-aligned with DTS_RIGHTALIGN), and typing.
// Not implemented, so diagnosed: DTS_UPDOWN, DTS_SHOWNONE (the check box), DTS_APPCANPARSE, callback fields
// ('X'), DTM_GETIDEALSIZE, and the smaller fonts' button.

import * as Dates from "./calendar-dates.mjs";
import { monthCalendarSize } from "./monthcal-class.mjs";

const WM_SIZE = 0x0005, WM_SETFOCUS = 0x0007, WM_KILLFOCUS = 0x0008, WM_ENABLE = 0x000a, WM_PAINT = 0x000f,
    WM_ERASEBKGND = 0x0014, WM_SETFONT = 0x0030, WM_GETFONT = 0x0031, WM_NOTIFY = 0x004e, WM_NCDESTROY = 0x0082,
    WM_GETDLGCODE = 0x0087, WM_KEYDOWN = 0x0100, WM_CHAR = 0x0102, WM_SYSKEYDOWN = 0x0104, WM_LBUTTONDOWN = 0x0201,
    WM_LBUTTONDBLCLK = 0x0203, WM_PRINTCLIENT = 0x0318;
const DTM = { GETSYSTEMTIME: 0x1001, SETSYSTEMTIME: 0x1002, GETRANGE: 0x1003, SETRANGE: 0x1004, SETMCCOLOR: 0x1006,
    GETMCCOLOR: 0x1007, GETMONTHCAL: 0x1008, SETMCFONT: 0x1009, GETMCFONT: 0x100a, SETMCSTYLE: 0x100b, GETMCSTYLE: 0x100c,
    CLOSEMONTHCAL: 0x100d, GETDATETIMEPICKERINFO: 0x100e, GETIDEALSIZE: 0x100f, SETFORMATW: 0x1032 };
const CCM_SETUNICODEFORMAT = 0x2005, CCM_GETUNICODEFORMAT = 0x2006, CCM_SETVERSION = 0x2007, CCM_GETVERSION = 0x2008;
const DTS_UPDOWN = 0x1, DTS_SHOWNONE = 0x2, DTS_LONGDATEFORMAT = 0x4, DTS_TIMEFORMAT = 0x9, DTS_APPCANPARSE = 0x10, DTS_RIGHTALIGN = 0x20;
const GDT_VALID = 0, GDT_NONE = 1, GDTR_MIN = 1, GDTR_MAX = 2;
const DTN_DATETIMECHANGE = -759, DTN_DROPDOWN = -754, DTN_CLOSEUP = -753;
const MCN_SELCHANGE = -749, MCM_GETMINREQRECT = 0x1009, MCM_SETCURSEL = 0x1002, MCM_SETRANGE = 0x1012;
const DP_DATEBORDER = 2, CP_DROPDOWNBUTTONRIGHT = 6;
const WS_POPUP = 0x80000000;
const VK = { RETURN: 0x0d, ESCAPE: 0x1b, LEFT: 0x25, UP: 0x26, RIGHT: 0x27, DOWN: 0x28, F4: 0x73 };
const COLOR_WINDOWTEXT = 8, COLOR_HIGHLIGHT = 13, COLOR_HIGHLIGHTTEXT = 14, COLOR_GRAYTEXT = 17;
const TRANSPARENT = 1, textLeft = 2, buttonWidth = 17;
const COLOR_WINDOW = 5, EDGE_SUNKEN = 0xa, BF_RECT = 0xf, DFC_SCROLL = 3, DFCS_SCROLLCOMBOBOX = 0x5, DFCS_INACTIVE = 0x100, DFCS_PUSHED = 0x200;

// The values a field can show, to size it: names by locale, numbers by their widest value.
function candidates(field) {
    const range = (from, to, text) => Array.from({ length: to - from + 1 }, (_, i) => text(from + i));
    switch (field) {
        case "d": case "dd": return range(1, 31, day => Dates.fieldText(field, { year: 2000, month: 1, day }));
        case "ddd": case "dddd": return range(0, 6, offset => Dates.fieldText(field, Dates.addDays({ year: 2023, month: 1, day: 1 }, offset)));
        case "M": case "MM": case "MMM": case "MMMM": return range(1, 12, month => Dates.fieldText(field, { year: 2000, month, day: 1 }));
        case "y": case "yy": return ["00", "99"];
        case "yyyy": return ["0000"];
        case "h": case "hh": return range(1, 12, hour => Dates.fieldText(field, { hour }));
        case "H": case "HH": return range(0, 23, hour => Dates.fieldText(field, { hour }));
        case "m": case "mm": case "s": case "ss": return ["00", "59"];
        case "t": case "tt": return [0, 12].map(hour => Dates.fieldText(field, { hour }));
    }
    throw Error("StandardWasm SysDateTimePick32: the picture field " + field + " is not implemented");
}
const isName = field => /^(ddd|dddd|MMM|MMMM|t|tt)$/.test(field);

export function createDateTimePickerClass(context) {
    const { windows, call, send, withFrame, view, writeString, writeRect, fail, defWindowProc, paintWindow,
        parentOf, idOf, style, clientSize, createWindow, monthCalendar, cursor } = context;
    const pickers = new Map();
    const failPicker = problem => fail("SysDateTimePick32", problem);
    const invalidate = hwnd => { if (windows.isWindowVisible(hwnd)) windows.invalidateShownWindow(hwnd); };

    function stateOf(hwnd) {
        let picker = pickers.get(hwnd >>> 0);
        if (!picker) pickers.set(hwnd >>> 0, picker = { value: Dates.today(), valid: true, format: null, font: 0, field: -1,
            focused: false, range: [null, null], mcColors: [], mcFont: 0, mcStyle: 0, dropDown: 0, widths: null });
        return picker;
    }
    function checkStyle(hwnd) {
        if (style(hwnd) & (DTS_UPDOWN | DTS_SHOWNONE | DTS_APPCANPARSE))
            throw failPicker("DTS_UPDOWN, DTS_SHOWNONE (the check box) and DTS_APPCANPARSE are not implemented");
    }
    function picture(hwnd) {
        const picker = stateOf(hwnd), s = style(hwnd);
        if (picker.format !== null) return picker.format;
        if ((s & DTS_TIMEFORMAT) === DTS_TIMEFORMAT) return Dates.timePicture();
        return s & DTS_LONGDATEFORMAT ? Dates.longDatePicture() : Dates.shortDatePicture();
    }
    const fieldParts = hwnd => Dates.parsePicture(picture(hwnd)).map(part => {
        if (part.field && /X/.test(part.field)) throw failPicker("callback fields ('X') are not implemented");
        return part;
    });
    // Each part with its x and width in client coordinates.
    function layout(hwnd, dc) {
        const extent = text => withFrame(frame => { call("gdi32!GetTextExtentPoint32W", dc, writeString(frame + 16, text), text.length, frame); return view().getInt32(frame, true); });
        let x = textLeft;
        return fieldParts(hwnd).map(part => {
            const width = part.literal !== undefined ? extent(part.literal) : Math.max(...candidates(part.field).map(extent));
            const placed = { ...part, x, width };
            x += width;
            return placed;
        });
    }
    function withDC(hwnd, body) {
        const picker = stateOf(hwnd);
        if (!picker.font) throw failPicker("measuring the date in the system font (no WM_SETFONT) is not implemented");
        const dc = call("gdi32!CreateCompatibleDC", 0);
        try { call("gdi32!SelectObject", dc, picker.font); return body(dc); }
        finally { call("gdi32!DeleteDC", dc); }
    }
    const buttonRect = hwnd => { const [width, height] = clientSize(hwnd); return [width - buttonWidth, 0, width, height]; };

    // Visual styles off: comctl32 v5's picker, the documented classic look (Wine's datetime.c; TO RECORD
    // against a Windows oracle): a sunken client edge, DrawEdge(EDGE_SUNKEN, BF_RECT), here drawn over the
    // client area because this host's picker has no WS_EX_CLIENTEDGE non-client edge; the inside in
    // COLOR_WINDOW (the MCSC_BACKGROUND default Wine erases with); and the combo-style drop button inside the
    // edge at the right, DrawFrameControl(DFC_SCROLL, DFCS_SCROLLCOMBOBOX), DFCS_PUSHED while the calendar is
    // dropped and DFCS_INACTIVE when disabled. Fonts of any height use this button (the v6 calendar glyph is
    // themed only). Returns the left of the button, the right of the date's area.
    function paintClassicFrame(hwnd, hdc, frame, width, height, enabled) {
        const picker = stateOf(hwnd);
        call("user32!DrawEdge", hdc, writeRect(frame, [0, 0, width, height]), EDGE_SUNKEN, BF_RECT);
        const inner = [2, 2, width - 2, height - 2];
        const button = [Math.max(inner[0], inner[2] - buttonWidth), inner[1], inner[2], inner[3]];
        call("user32!FillRect", hdc, writeRect(frame, [inner[0], inner[1], button[0], inner[3]]), call("user32!GetSysColorBrush", COLOR_WINDOW));
        call("user32!DrawFrameControl", hdc, writeRect(frame, button), DFC_SCROLL,
            DFCS_SCROLLCOMBOBOX | (picker.dropDown ? DFCS_PUSHED : 0) | (enabled ? 0 : DFCS_INACTIVE));
        return button[0];
    }

    function paint(hwnd, hdc) {
        checkStyle(hwnd);
        const picker = stateOf(hwnd), [width, height] = clientSize(hwnd), enabled = windows.isWindowEnabled(hwnd);
        withFrame(frame => {
            const theme = call("uxtheme!OpenThemeData", hwnd, writeString(frame + 400, "DatePicker"));
            const saved = call("gdi32!SaveDC", hdc);
            try {
                call("gdi32!SelectObject", hdc, picker.font);
                call("gdi32!GetTextMetricsW", hdc, frame + 64);
                const textHeight = view().getInt32(frame + 64, true);
                // The area the date is drawn in, right of which nothing is: up to the button.
                let textRight;
                if (!theme) textRight = paintClassicFrame(hwnd, hdc, frame, width, height, enabled);
                else {
                    if (textHeight < 15) throw failPicker("the drop-down button for fonts under 15 pixels high (a calendar glyph) is not recorded");
                    const draw = (part, stateId, rect) => call("uxtheme!DrawThemeBackground", theme, hdc, part, stateId, writeRect(frame, rect), 0);
                    draw(DP_DATEBORDER, !enabled ? 4 : picker.focused ? 3 : 1, [0, 0, width, height]);
                    const combo = call("uxtheme!OpenThemeData", hwnd, writeString(frame + 400, "ComboBox"));
                    if (!combo) throw failPicker("the drop-down button needs the ComboBox theme class");
                    try { call("uxtheme!DrawThemeBackground", combo, hdc, CP_DROPDOWNBUTTONRIGHT, !enabled ? 4 : picker.dropDown ? 3 : 1, writeRect(frame, buttonRect(hwnd)), 0); }
                    finally { call("uxtheme!CloseThemeData", combo); }
                    textRight = buttonRect(hwnd)[0];
                }
                if (!picker.valid) return;
                const top = Math.trunc((height - textHeight) / 2), parts = layout(hwnd, hdc);
                call("gdi32!IntersectClipRect", hdc, 0, 0, textRight, height);
                call("gdi32!SetBkMode", hdc, TRANSPARENT);
                let fieldIndex = -1;
                for (const part of parts) {
                    const value = part.literal ?? Dates.fieldText(part.field, picker.value);
                    if (part.field) fieldIndex++;
                    const textWidth = withFrame(inner => { call("gdi32!GetTextExtentPoint32W", hdc, writeString(inner, value), value.length, inner + 16); return view().getInt32(inner + 16, true); });
                    const x = part.literal !== undefined ? part.x : isName(part.field) ? part.x + Math.trunc((part.width - textWidth) / 2) : part.x + part.width - textWidth;
                    const highlighted = part.field && picker.focused && fieldIndex === picker.field && !picker.dropDown;
                    if (highlighted) {
                        const brush = call("user32!GetSysColorBrush", COLOR_HIGHLIGHT);
                        call("user32!FillRect", hdc, writeRect(frame + 16, [x, top, x + textWidth, top + textHeight]), brush);
                    }
                    call("gdi32!SetTextColor", hdc, call("user32!GetSysColor", !enabled ? COLOR_GRAYTEXT : highlighted ? COLOR_HIGHLIGHTTEXT : COLOR_WINDOWTEXT));
                    call("gdi32!ExtTextOutW", hdc, x, top, 0, 0, writeString(frame + 200, value), value.length, 0);
                }
            } finally {
                call("gdi32!RestoreDC", hdc, saved);
                if (theme) call("uxtheme!CloseThemeData", theme);
            }
        });
    }

    function notifyChange(hwnd) {
        const picker = stateOf(hwnd), parent = parentOf(hwnd);
        if (!parent) return;
        withFrame(frame => {
            [hwnd, idOf(hwnd), DTN_DATETIMECHANGE, picker.valid ? GDT_VALID : GDT_NONE].forEach((v, i) => view().setInt32(frame + 4 * i, v, true));
            Dates.writeSystemTime(view(), frame + 16, picker.value);
            send(parent, WM_NOTIFY, idOf(hwnd), frame);
        });
    }
    const simpleNotify = (hwnd, code) => { const parent = parentOf(hwnd); if (parent) withFrame(frame => { [hwnd, idOf(hwnd), code].forEach((v, i) => view().setInt32(frame + 4 * i, v, true)); send(parent, WM_NOTIFY, idOf(hwnd), frame); }); };
    const clampToRange = (picker, date) => {
        if (picker.range[0] && Dates.compareDates(date, picker.range[0]) < 0) return { ...picker.range[0] };
        if (picker.range[1] && Dates.compareDates(date, picker.range[1]) > 0) return { ...picker.range[1] };
        return date;
    };
    function setValue(hwnd, date, user) {
        const picker = stateOf(hwnd), next = clampToRange(picker, date);
        const changed = !Dates.sameDay(next, picker.value) || next.hour !== picker.value.hour || next.minute !== picker.value.minute || next.second !== picker.value.second;
        picker.value = next;
        picker.valid = true;
        invalidate(hwnd);
        if (user && changed) notifyChange(hwnd);
    }

    // The drop-down: a WS_POPUP month calendar below the control, holding the capture until a date is chosen
    // or the user presses outside it.
    function dropDown(hwnd) {
        const picker = stateOf(hwnd);
        if (picker.dropDown) return;
        const [left, , right, bottom] = windows.getWindowGeometry(hwnd).outer;
        const [w, h] = monthCalendarSize;
        const x = style(hwnd) & DTS_RIGHTALIGN ? right - w : left;
        const popup = withFrame(frame => createWindow(0, writeString(frame, "SysMonthCal32"), 0, WS_POPUP | picker.mcStyle, x, bottom, w, h, hwnd, 0, 0, 0)) >>> 0;
        if (!popup) throw failPicker("creating the drop-down calendar failed");
        picker.dropDown = popup;
        monthCalendar.attachDropDown(popup, hwnd, accept => closeUp(hwnd, accept));
        withFrame(frame => {
            if (picker.range[0] || picker.range[1]) {
                if (picker.range[0]) Dates.writeSystemTime(view(), frame, picker.range[0]);
                if (picker.range[1]) Dates.writeSystemTime(view(), frame + 16, picker.range[1]);
                send(popup, MCM_SETRANGE, (picker.range[0] ? 1 : 0) | (picker.range[1] ? 2 : 0), frame);
            }
            Dates.writeSystemTime(view(), frame, picker.value);
            send(popup, MCM_SETCURSEL, 0, frame);
        });
        simpleNotify(hwnd, DTN_DROPDOWN);
        call("user32!ShowWindow", popup, 4); // SW_SHOWNOACTIVATE
        call("user32!SetCapture", popup);
        invalidate(hwnd);
    }
    function closeUp(hwnd, accept) {
        const picker = stateOf(hwnd), popup = picker.dropDown;
        if (!popup) return;
        picker.dropDown = 0;
        call("user32!ReleaseCapture");
        call("user32!DestroyWindow", popup);
        simpleNotify(hwnd, DTN_CLOSEUP);
        invalidate(hwnd);
    }

    function fieldCount(hwnd) { return fieldParts(hwnd).filter(part => part.field).length; }
    // Up/Down on the selected field: the field's unit, wrapping within the field (the day within its month).
    function step(hwnd, delta) {
        const picker = stateOf(hwnd), field = fieldParts(hwnd).filter(part => part.field)[picker.field]?.field;
        if (!field) return;
        const value = { ...picker.value }, wrap = (v, low, high) => ((v - low + delta) % (high - low + 1) + (high - low + 1)) % (high - low + 1) + low;
        switch (field[0]) {
            case "d": if (field.length >= 3) Object.assign(value, Dates.addDays(value, delta)); else value.day = wrap(value.day, 1, Dates.daysInMonth(value.year, value.month)); break;
            case "M": { const day = value.day; value.month = wrap(value.month, 1, 12); value.day = Math.min(day, Dates.daysInMonth(value.year, value.month)); break; }
            case "y": value.year = Math.min(9999, Math.max(1601, value.year + delta)); value.day = Math.min(value.day, Dates.daysInMonth(value.year, value.month)); break;
            case "h": case "H": value.hour = wrap(value.hour ?? 0, 0, 23); break;
            case "m": value.minute = wrap(value.minute ?? 0, 0, 59); break;
            case "s": value.second = wrap(value.second ?? 0, 0, 59); break;
            case "t": value.hour = ((value.hour ?? 0) + 12) % 24; break;
        }
        setValue(hwnd, value, true);
    }

    function procedure(hwnd, message, wparam, lparam) {
        hwnd >>>= 0;
        const picker = stateOf(hwnd);
        switch (message) {
            case 0x0081: // WM_NCCREATE
                // The themed picker draws its own border: WS_EX_CLIENTEDGE (which WinForms sets) comes off before the
                // non-client area is calculated, so the client area is the whole window (recorded: with and without
                // WS_EX_CLIENTEDGE a 200 x 23 picker has a 200 x 23 client area and the same pixels).
                if (windows.setWindowLongValue) windows.setWindowLongValue(hwnd, -20, windows.getWindowLong(hwnd, -20, () => {}) & ~0x200, () => {});
                break;
            case WM_ERASEBKGND: return 1;
            case WM_PAINT: return paintWindow(hwnd, hdc => paint(hwnd, hdc));
            case WM_PRINTCLIENT: paint(hwnd, wparam); return 0;
            case WM_SIZE: case WM_ENABLE: invalidate(hwnd); break;
            case WM_SETFONT: picker.font = wparam >>> 0; if (lparam) invalidate(hwnd); return 0;
            case WM_GETFONT: return picker.font;
            case WM_SETFOCUS: picker.focused = true; if (picker.field < 0) picker.field = 0; invalidate(hwnd); return 0;
            case WM_KILLFOCUS: picker.focused = false; closeUp(hwnd, false); invalidate(hwnd); return 0;
            case WM_GETDLGCODE: return 0x0001 | 0x0080; // DLGC_WANTARROWS | DLGC_WANTCHARS
            case WM_NCDESTROY: if (picker.dropDown) closeUp(hwnd, false); pickers.delete(hwnd); break;
            case WM_NOTIFY: {
                // The drop-down's selection becomes the value at once; MCN_SELECT closes it (monthcal-class.mjs).
                const at = lparam >>> 0, from = view().getUint32(at, true), code = view().getInt32(at + 8, true);
                if (from === picker.dropDown && code === MCN_SELCHANGE) {
                    const date = Dates.readSystemTime(view(), at + 12);
                    setValue(hwnd, { ...picker.value, year: date.year, month: date.month, day: date.day }, true);
                    return 0;
                }
                break;
            }
            case WM_LBUTTONDOWN: case WM_LBUTTONDBLCLK: {
                if (windows.getFocus?.() !== hwnd) call("user32!SetFocus", hwnd);
                const x = lparam << 16 >> 16;
                if (x >= buttonRect(hwnd)[0]) { if (picker.dropDown) closeUp(hwnd, false); else dropDown(hwnd); return 0; }
                const parts = withDC(hwnd, dc => layout(hwnd, dc));
                let index = -1, chosen = -1;
                for (const part of parts) { if (part.field) index++; if (part.field && x >= part.x && x < part.x + part.width) chosen = index; }
                if (chosen >= 0) { picker.field = chosen; invalidate(hwnd); }
                return 0;
            }
            case WM_SYSKEYDOWN:
                if ((wparam & 0xffff) === VK.DOWN || (wparam & 0xffff) === VK.UP) { if (picker.dropDown) closeUp(hwnd, false); else dropDown(hwnd); return 0; }
                break;
            case WM_KEYDOWN: {
                const key = wparam & 0xffff;
                if (picker.dropDown) {
                    if (key === VK.ESCAPE || key === VK.RETURN || key === VK.F4) closeUp(hwnd, key === VK.RETURN);
                    else send(picker.dropDown, message, wparam, lparam);
                    return 0;
                }
                if (key === VK.F4) { dropDown(hwnd); return 0; }
                const count = fieldCount(hwnd);
                if (key === VK.LEFT) { picker.field = (picker.field - 1 + count) % count; invalidate(hwnd); return 0; }
                if (key === VK.RIGHT) { picker.field = (picker.field + 1) % count; invalidate(hwnd); return 0; }
                if (key === VK.UP) { step(hwnd, 1); return 0; }
                if (key === VK.DOWN) { step(hwnd, -1); return 0; }
                break;
            }
            case WM_CHAR: {
                const code = wparam & 0xffff;
                if (code >= 0x30 && code <= 0x39) throw failPicker("typing a field's value is not implemented");
                return 0;
            }

            case DTM.GETSYSTEMTIME: if (!picker.valid) return GDT_NONE; Dates.writeSystemTime(view(), lparam >>> 0, picker.value); return GDT_VALID;
            case DTM.SETSYSTEMTIME: {
                if ((wparam | 0) === GDT_NONE) { if (!(style(hwnd) & DTS_SHOWNONE)) return 0; picker.valid = false; invalidate(hwnd); return 1; }
                const date = Dates.readSystemTime(view(), lparam >>> 0);
                if (!Dates.validDate(date)) return 0;
                setValue(hwnd, date, false);
                return 1;
            }
            case DTM.GETRANGE: {
                if (picker.range[0]) Dates.writeSystemTime(view(), lparam >>> 0, picker.range[0]);
                if (picker.range[1]) Dates.writeSystemTime(view(), (lparam >>> 0) + 16, picker.range[1]);
                return (picker.range[0] ? GDTR_MIN : 0) | (picker.range[1] ? GDTR_MAX : 0);
            }
            case DTM.SETRANGE: {
                picker.range = [wparam & GDTR_MIN ? Dates.readSystemTime(view(), lparam >>> 0) : null, wparam & GDTR_MAX ? Dates.readSystemTime(view(), (lparam >>> 0) + 16) : null];
                picker.value = clampToRange(picker, picker.value);
                invalidate(hwnd);
                return 1;
            }
            case DTM.SETFORMATW: {
                let text = null;
                if (lparam) { text = ""; for (let at = lparam >>> 0; ; at += 2) { const unit = view().getUint16(at, true); if (!unit) break; text += String.fromCharCode(unit); } }
                picker.format = text;
                invalidate(hwnd);
                return 1;
            }
            case DTM.SETMCCOLOR: { const previous = picker.mcColors[wparam | 0] ?? -1; picker.mcColors[wparam | 0] = lparam >>> 0; return previous; }
            case DTM.GETMCCOLOR: return picker.mcColors[wparam | 0] ?? -1;
            case DTM.GETMONTHCAL: return picker.dropDown;
            case DTM.SETMCFONT: picker.mcFont = wparam >>> 0; return 0;
            case DTM.GETMCFONT: return picker.mcFont;
            case DTM.SETMCSTYLE: { const previous = picker.mcStyle; picker.mcStyle = lparam & 0xffff; return previous; }
            case DTM.GETMCSTYLE: return picker.mcStyle;
            case DTM.CLOSEMONTHCAL: closeUp(hwnd, false); return 0;
            case DTM.GETDATETIMEPICKERINFO: {
                // DATETIMEPICKERINFO (wasm32): cbSize, rcCheck, stateCheck, rcButton, stateButton, hwndEdit, hwndUD, hwndDropDown.
                const at = lparam >>> 0;
                writeRect(at + 4, [0, 0, 0, 0]);
                view().setUint32(at + 20, 0, true);
                writeRect(at + 24, buttonRect(hwnd));
                view().setUint32(at + 40, picker.dropDown ? 0x8 : 0, true); // STATE_SYSTEM_PRESSED
                [0, 0, picker.dropDown].forEach((v, i) => view().setUint32(at + 44 + 4 * i, v, true));
                return 0;
            }
            case DTM.GETIDEALSIZE: throw failPicker("DTM_GETIDEALSIZE is not recorded yet");
            case CCM_SETUNICODEFORMAT: case CCM_GETUNICODEFORMAT: return 1;
            case CCM_SETVERSION: case CCM_GETVERSION: return 6;
        }
        if (message >= 0x1000 && message < 0x1040) throw failPicker("DTM message 0x" + message.toString(16) + " is not implemented");
        return defWindowProc(hwnd, message, wparam, lparam);
    }

    // Class fields (Wine's, TO RECORD): CS_GLOBALCLASS, one pointer of window extra bytes, the arrow cursor.
    return { name: "SysDateTimePick32", style: 0x4000, extraBytes: 4, cursor, procedure };
}
