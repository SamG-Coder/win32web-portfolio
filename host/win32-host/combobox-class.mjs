// Win32Web: user32's combo box, the ComboBox system class, and its drop-down list, the ComboLBox class
// (WinForms' ComboBox in its DropDown and DropDownList styles).
//
// Documented behaviour (Microsoft's combo box reference) with Wine's layout and notification order
// (combo.c); none of it is recorded against a Windows oracle yet (TO RECORD):
//   - Parts: the selection field (CBS_DROPDOWNLIST draws the selected item's text; CBS_DROPDOWN has a
//     child Edit with ES_AUTOHSCROLL), the drop-down button at the right (SM_CXVSCROLL wide), and the list:
//     a WS_POPUP window of class ComboLBox below the combo, as wide as the combo and tall enough for
//     min(count, CB_SETMINVISIBLE's 30... default 30, WinForms sets MaxDropDownItems) items.
//   - Items are strings with item data; CB_* mirror LB_* (CB_ERR -1). CB_SETCURSEL and CB_SELECTSTRING
//     update the field and do not notify.
//   - The user: a click on the button (anywhere for CBS_DROPDOWNLIST) drops the list (CBN_DROPDOWN) and
//     captures the mouse; moving over the list highlights items; a click on an item selects it and closes
//     the list with CBN_SELENDOK, CBN_SELCHANGE, CBN_CLOSEUP; a click elsewhere closes it with
//     CBN_SELENDCANCEL, CBN_CLOSEUP. Up/Down change the selection (CBN_SELCHANGE) while the list is closed;
//     F4 and Alt+Down drop it.
//   - Paint (themed): CBS_DROPDOWNLIST is the COMBOBOX CP_READONLY background with the selected text in
//     COLOR_WINDOWTEXT and the CP_DROPDOWNBUTTONRIGHT glyph; CBS_DROPDOWN is CP_BORDER around the edit with
//     the same button. The list is the items as ListBox paints them, inside a one-pixel COLOR_WINDOWFRAME
//     border.
//   - A list longer than its visible rows scrolls: a vertical scroll bar inside the list's border, drawn and
//     laid out as the ScrollBar control is (scrollbar-class.mjs), arrows and track paging with repeat (400 ms,
//     then every 50 ms; TO RECORD), thumb dragging, the wheel (SPI_GETWHEELSCROLLLINES rows a notch), and
//     Up/Down/PageUp/PageDown/Home/End keep the highlighted item in view.
//   - Owner drawn (CBS_OWNERDRAWFIXED, CBS_OWNERDRAWVARIABLE; WinForms' DrawMode): the parent measures items with
//     WM_MEASUREITEM (ODT_COMBOBOX; itemID -1 for the selection field, then 0 for a fixed list, or each item for a
//     variable one) and draws them with WM_DRAWITEM: the field of a CBS_DROPDOWNLIST combo (ODS_COMBOBOXEDIT,
//     ODS_SELECTED | ODS_FOCUS while focused and closed) and each list row (ODS_SELECTED on the highlighted one),
//     ODA_DRAWENTIRE, hwndItem the combo.
//   - CBS_SIMPLE: the edit at the top (the field's height plus 6) and the list always shown as a child below it,
//     filling the rest of the client area; a click in the list selects at once (CBN_SELCHANGE), a double click
//     sends CBN_DBLCLK.
//   - CBS_SORT inserts CB_ADDSTRING items in order, ignoring case (as LBS_SORT; owner-drawn items without strings
//     ask the parent with WM_COMPAREITEM).

import { drawScrollBar, scrollBarLayout, scrollBarPartAt } from "./scrollbar-class.mjs";

const WM_CREATE = 0x0001, WM_DESTROY = 0x0002, WM_SIZE = 0x0005, WM_SETFOCUS = 0x0007, WM_KILLFOCUS = 0x0008,
    WM_ENABLE = 0x000a, WM_SETTEXT = 0x000c, WM_GETTEXT = 0x000d, WM_GETTEXTLENGTH = 0x000e, WM_PAINT = 0x000f,
    WM_ERASEBKGND = 0x0014, WM_SETFONT = 0x0030, WM_GETFONT = 0x0031, WM_GETDLGCODE = 0x0087, WM_NCDESTROY = 0x0082,
    WM_KEYDOWN = 0x0100, WM_SYSKEYDOWN = 0x0104, WM_COMMAND = 0x0111, WM_MOUSEMOVE = 0x0200, WM_LBUTTONDOWN = 0x0201,
    WM_LBUTTONUP = 0x0202, WM_LBUTTONDBLCLK = 0x0203, WM_CAPTURECHANGED = 0x0215, WM_PRINTCLIENT = 0x0318,
    WM_CTLCOLOREDIT = 0x0133, WM_CTLCOLORLISTBOX = 0x0134, WM_CTLCOLORSTATIC = 0x0138, WM_TIMER = 0x0113, WM_MOUSEWHEEL = 0x020a;
const EDGE_SUNKEN = 0xa, BF_RECT = 0xf, DFC_SCROLL = 3, DFCS_SCROLLCOMBOBOX = 0x5, DFCS_INACTIVE = 0x100, DFCS_PUSHED = 0x200;
const COLOR_BTNFACE = 15, COLOR_GRAYTEXT = 17;
const CB = { GETEDITSEL: 0x140, LIMITTEXT: 0x141, SETEDITSEL: 0x142, ADDSTRING: 0x143, DELETESTRING: 0x144, GETCOUNT: 0x146,
    GETCURSEL: 0x147, GETLBTEXT: 0x148, GETLBTEXTLEN: 0x149, INSERTSTRING: 0x14a, RESETCONTENT: 0x14b, FINDSTRING: 0x14c,
    SELECTSTRING: 0x14d, SETCURSEL: 0x14e, SHOWDROPDOWN: 0x14f, GETITEMDATA: 0x150, SETITEMDATA: 0x151,
    GETDROPPEDCONTROLRECT: 0x152, SETITEMHEIGHT: 0x153, GETITEMHEIGHT: 0x154, SETEXTENDEDUI: 0x155, GETEXTENDEDUI: 0x156,
    GETDROPPEDSTATE: 0x157, FINDSTRINGEXACT: 0x158, SETLOCALE: 0x159, GETLOCALE: 0x15a, GETTOPINDEX: 0x15b, SETTOPINDEX: 0x15c,
    GETHORIZONTALEXTENT: 0x15d, SETHORIZONTALEXTENT: 0x15e, GETDROPPEDWIDTH: 0x15f, SETDROPPEDWIDTH: 0x160, INITSTORAGE: 0x161,
    GETCOMBOBOXINFO: 0x164, SETMINVISIBLE: 0x1701, GETMINVISIBLE: 0x1702, SETCUEBANNER: 0x1703, GETCUEBANNER: 0x1704 };
const CBN = { SELCHANGE: 1, DBLCLK: 2, SETFOCUS: 3, KILLFOCUS: 4, EDITCHANGE: 5, EDITUPDATE: 6, DROPDOWN: 7, CLOSEUP: 8, SELENDOK: 9, SELENDCANCEL: 10 };
const CBS_SIMPLE = 1, CBS_DROPDOWN = 2, CBS_DROPDOWNLIST = 3, CBS_OWNERDRAWFIXED = 0x10, CBS_OWNERDRAWVARIABLE = 0x20,
    CBS_AUTOHSCROLL = 0x40, CBS_SORT = 0x100, CBS_HASSTRINGS = 0x200;
const EN_CHANGE = 0x300, EN_UPDATE = 0x400;
const CB_ERR = -1;
const CP_BORDER = 4, CP_READONLY = 5, CP_DROPDOWNBUTTONRIGHT = 6;
const COLOR_WINDOW = 5, COLOR_WINDOWTEXT = 8, COLOR_HIGHLIGHT = 13, COLOR_HIGHLIGHTTEXT = 14, COLOR_WINDOWFRAME = 6;
const ETO_OPAQUE = 2, ETO_CLIPPED = 4, TRANSPARENT = 1, DT_SINGLELINE = 0x20, DT_VCENTER = 0x4, DT_NOPREFIX = 0x800, DT_LEFT = 0;
const WS_CHILD = 0x40000000, WS_VISIBLE = 0x10000000, WS_POPUP = 0x80000000 | 0, WS_BORDER = 0x00800000, ES_AUTOHSCROLL = 0x80;
const ODT_COMBOBOX = 3, WM_MEASUREITEM = 0x002c, WM_DRAWITEM = 0x002b, WM_COMPAREITEM = 0x0039,
    ODS_SELECTED = 0x1, ODS_DISABLED = 0x4, ODS_FOCUS = 0x10, ODS_COMBOBOXEDIT = 0x1000, ODA_DRAWENTIRE = 0x1;
const VK = { UP: 0x26, DOWN: 0x28, F4: 0x73, RETURN: 0x0d, ESCAPE: 0x1b, PRIOR: 0x21, NEXT: 0x22, END: 0x23, HOME: 0x24 };
const repeatTimer = 0x5c11; // the drop-down list's own timer for arrow and page repeat

export function createComboBoxClasses(context) {
    const { windows, call, send, withFrame, view, writeString, writeRect, fail, defWindowProc, paintWindow,
        parentOf, idOf, style, clientSize, systemMetric, createWindow, cursor } = context;
    const combos = new Map();
    const lists = new Map(); // ComboLBox hwnd -> combo hwnd
    const failCombo = problem => fail("ComboBox", problem);
    const kind = hwnd => style(hwnd) & 3;
    const stateOf = hwnd => {
        let combo = combos.get(hwnd >>> 0);
        if (!combo) combos.set(hwnd >>> 0, combo = { items: [], cursel: -1, font: 0, itemHeight: 0, edit: 0, list: 0, hot: -1,
            minVisible: 30, droppedWidth: 0, focused: false, pressed: false, extendedUI: false, locale: 0x0409,
            top: 0, rows: 0, bar: null });
        return combo;
    };
    const changed = hwnd => { if (windows.isWindowVisible(hwnd)) windows.invalidateShownWindow(hwnd); };
    const notify = (hwnd, code) => {
        const parent = parentOf(hwnd);
        if (parent) send(parent, WM_COMMAND, ((idOf(hwnd) & 0xffff) | (code << 16)) >>> 0, hwnd);
    };
    function readString(address) {
        const data = view();
        let text = "";
        for (let at = address >>> 0; ; at += 2) { const unit = data.getUint16(at, true); if (!unit) return text; text += String.fromCharCode(unit); }
    }
    function fontHeight(hwnd) {
        const combo = stateOf(hwnd);
        return withFrame(frame => {
            const dc = call("gdi32!CreateCompatibleDC", 0);
            try {
                if (combo.font) call("gdi32!SelectObject", dc, combo.font);
                call("gdi32!GetTextMetricsW", dc, frame);
                return view().getInt32(frame, true);
            } finally { call("gdi32!DeleteDC", dc); }
        });
    }
    const ownerDrawn = hwnd => (style(hwnd) & (CBS_OWNERDRAWFIXED | CBS_OWNERDRAWVARIABLE)) !== 0;
    const variableItems = hwnd => (style(hwnd) & CBS_OWNERDRAWVARIABLE) !== 0;
    // MEASUREITEMSTRUCT { CtlType ODT_COMBOBOX, CtlID, itemID, itemWidth, itemHeight, itemData } to the parent.
    function measure(hwnd, index, data, height) {
        const parent = parentOf(hwnd);
        if (!parent) return height;
        return withFrame(frame => {
            [ODT_COMBOBOX, idOf(hwnd), index, clientSize(hwnd)[0], height, data].forEach((v, i) => view().setInt32(frame + 4 * i, v, true));
            send(parent, WM_MEASUREITEM, idOf(hwnd), frame);
            return view().getInt32(frame + 16, true);
        });
    }
    // DRAWITEMSTRUCT { CtlType, CtlID, itemID, itemAction, itemState, hwndItem, hDC, rcItem, itemData } to the parent.
    function drawOwnerItem(hwnd, hdc, index, rect, itemState) {
        const combo = stateOf(hwnd), parent = parentOf(hwnd);
        if (!parent) return;
        withFrame(frame => {
            [ODT_COMBOBOX, idOf(hwnd), index, ODA_DRAWENTIRE, itemState, hwnd, hdc, ...rect, index >= 0 ? combo.items[index].data : 0]
                .forEach((v, i) => view().setInt32(frame + 4 * i, v, true));
            send(parent, WM_DRAWITEM, idOf(hwnd), frame);
        });
    }
    // The list's item height (owner drawn: the parent's answer for item 0), or a variable item's own.
    function itemHeight(hwnd) {
        const combo = stateOf(hwnd);
        if (combo.itemHeight) return combo.itemHeight;
        const height = fontHeight(hwnd);
        return combo.itemHeight = ownerDrawn(hwnd) && !variableItems(hwnd) ? measure(hwnd, 0, 0, height) : height;
    }
    const heightOf = (hwnd, index) => variableItems(hwnd) ? (stateOf(hwnd).items[index]?.height ?? itemHeight(hwnd)) : itemHeight(hwnd);
    // The selection field's height (owner drawn: the parent's answer for item -1).
    function fieldHeight(hwnd) {
        const combo = stateOf(hwnd);
        return combo.fieldHeight ||= ownerDrawn(hwnd) ? measure(hwnd, -1, 0, fontHeight(hwnd)) : fontHeight(hwnd);
    }
    const buttonWidth = () => systemMetric(2); // SM_CXVSCROLL
    const selectedText = combo => combo.cursel >= 0 ? combo.items[combo.cursel].text : "";

    // The edit of a CBS_DROPDOWN combo shows the selection's text.
    function syncEdit(hwnd) {
        const combo = stateOf(hwnd);
        if (!combo.edit) return;
        withFrame(frame => send(combo.edit, WM_SETTEXT, 0, writeString(frame + 64, selectedText(combo))));
    }
    function setSelection(hwnd, index) {
        const combo = stateOf(hwnd);
        combo.cursel = index >= 0 && index < combo.items.length ? index : -1;
        syncEdit(hwnd);
        changed(hwnd);
        if (combo.simpleList) { combo.hot = combo.cursel; keepInView(combo); windows.invalidateShownWindow(combo.simpleList); }
    }

    // Visual styles off: comctl32 v5's combo box, the documented classic look with Wine's geometry (combo.c
    // CBPaintBorder, CBPaintButton, CBPaintText; TO RECORD against a Windows oracle):
    //   - a sunken client edge, DrawEdge(EDGE_SUNKEN, BF_RECT), over the client area (the combo moved
    //     WS_EX_CLIENTEDGE off its extended style at WM_NCCREATE and paints the edge itself);
    //   - the background inside it in the parent's WM_CTLCOLOREDIT (CBS_DROPDOWN), WM_CTLCOLORLISTBOX
    //     (CBS_DROPDOWNLIST) or, disabled, WM_CTLCOLORSTATIC brush;
    //   - the button, SM_CXVSCROLL wide inside the edge at the right: DrawFrameControl(DFC_SCROLL,
    //     DFCS_SCROLLCOMBOBOX), DFCS_PUSHED while dropped or pressed, DFCS_INACTIVE when disabled;
    //   - CBS_DROPDOWNLIST's text field, the area left of the button inset by one pixel: focused and closed,
    //     COLOR_HIGHLIGHT with COLOR_HIGHLIGHTTEXT and a focus rectangle; otherwise the text in the DC colour
    //     (COLOR_GRAYTEXT when disabled). CBS_DROPDOWN's edit child paints its own field.
    function paintClassicCombo(hwnd, hdc, frame, width, height, enabled) {
        const combo = stateOf(hwnd), parent = parentOf(hwnd);
        call("user32!DrawEdge", hdc, writeRect(frame, [0, 0, width, height]), EDGE_SUNKEN, BF_RECT);
        const inner = [2, 2, width - 2, height - 2];
        const button = [Math.max(inner[0], inner[2] - buttonWidth()), inner[1], inner[2], inner[3]];
        const field = [inner[0], inner[1], button[0], inner[3]];
        const colorMessage = !enabled ? WM_CTLCOLORSTATIC : combo.edit ? WM_CTLCOLOREDIT : WM_CTLCOLORLISTBOX;
        const brush = (parent ? send(parent, colorMessage, hdc, hwnd) : 0) || call("user32!GetSysColorBrush", enabled ? COLOR_WINDOW : COLOR_BTNFACE);
        call("user32!FillRect", hdc, writeRect(frame, field), brush);
        const pushed = combo.list || combo.pressed;
        call("user32!DrawFrameControl", hdc, writeRect(frame, button), DFC_SCROLL,
            DFCS_SCROLLCOMBOBOX | (pushed ? DFCS_PUSHED : 0) | (enabled ? 0 : DFCS_INACTIVE));
        if (kind(hwnd) !== CBS_DROPDOWNLIST) return;
        const text = selectedText(combo), area = [field[0] + 1, field[1] + 1, field[2] - 1, field[3] - 1];
        const highlighted = enabled && combo.focused && !combo.list;
        if (ownerDrawn(hwnd)) {
            drawOwnerItem(hwnd, hdc, combo.cursel, area, ODS_COMBOBOXEDIT | (highlighted ? ODS_SELECTED | ODS_FOCUS : 0) | (enabled ? 0 : ODS_DISABLED));
            return;
        }
        if (combo.font) call("gdi32!SelectObject", hdc, combo.font);
        call("gdi32!SetBkMode", hdc, TRANSPARENT);
        if (highlighted) call("user32!FillRect", hdc, writeRect(frame, area), call("user32!GetSysColorBrush", COLOR_HIGHLIGHT));
        if (!enabled) call("gdi32!SetTextColor", hdc, call("user32!GetSysColor", COLOR_GRAYTEXT));
        else if (highlighted) call("gdi32!SetTextColor", hdc, call("user32!GetSysColor", COLOR_HIGHLIGHTTEXT));
        // The text one pixel in from the field, vertically centred (Win32Web: Wine draws it at the field's top,
        // which is centred when the combo has its default height).
        writeRect(frame + 32, [area[0] + 1, area[1], area[2], area[3]]);
        call("user32!DrawTextW", hdc, writeString(frame + 64, text), text.length, frame + 32, DT_LEFT | DT_SINGLELINE | DT_VCENTER | DT_NOPREFIX);
        if (highlighted) call("user32!DrawFocusRect", hdc, writeRect(frame, area));
    }

    function paintCombo(hwnd, hdc) {
        const combo = stateOf(hwnd);
        const [width, height] = clientSize(hwnd);
        const enabled = windows.isWindowEnabled(hwnd);
        withFrame(frame => {
            if (kind(hwnd) === CBS_SIMPLE) {
                // The edit and the list paint themselves; the rest is the parent's background.
                const parent = parentOf(hwnd);
                const brush = (parent ? send(parent, WM_CTLCOLORSTATIC, hdc, hwnd) : 0) || call("user32!GetSysColorBrush", COLOR_BTNFACE);
                call("user32!FillRect", hdc, writeRect(frame, [0, 0, width, height]), brush);
                return;
            }
            const theme = call("uxtheme!OpenThemeData", hwnd, writeString(frame + 160, "ComboBox"));
            if (!theme) { paintClassicCombo(hwnd, hdc, frame, width, height, enabled); return; }
            try {
                const state = !enabled ? 4 : combo.list || combo.pressed ? 3 : combo.hotSelf ? 2 : 1;
                call("uxtheme!DrawThemeParentBackground", hwnd, hdc, 0);
                const whole = writeRect(frame, [0, 0, width, height]);
                call("uxtheme!DrawThemeBackground", theme, hdc, kind(hwnd) === CBS_DROPDOWNLIST ? CP_READONLY : CP_BORDER, state, whole, 0);
                // The button over the full client height at the right (TO RECORD: comctl32's exact inset); its glyph
                // needs the height (10 x 19 plus a 1-pixel content margin).
                const button = [width - buttonWidth(), 0, width, height];
                call("uxtheme!DrawThemeBackground", theme, hdc, CP_DROPDOWNBUTTONRIGHT, state, writeRect(frame + 16, button), 0);
                if (kind(hwnd) === CBS_DROPDOWNLIST && ownerDrawn(hwnd)) {
                    const highlighted = enabled && combo.focused && !combo.list;
                    if (combo.font) call("gdi32!SelectObject", hdc, combo.font);
                    drawOwnerItem(hwnd, hdc, combo.cursel, [3, 3, button[0] - 3, height - 3], // COMBOBOXINFO's rcItem
                        ODS_COMBOBOXEDIT | (highlighted ? ODS_SELECTED | ODS_FOCUS : 0) | (enabled ? 0 : ODS_DISABLED));
                } else if (kind(hwnd) === CBS_DROPDOWNLIST) {
                    if (combo.font) call("gdi32!SelectObject", hdc, combo.font);
                    call("gdi32!SetBkMode", hdc, TRANSPARENT);
                    call("gdi32!SetTextColor", hdc, call("user32!GetSysColor", enabled ? COLOR_WINDOWTEXT : 17));
                    const text = selectedText(combo);
                    writeRect(frame + 32, [4, 0, button[0], height]);
                    call("user32!DrawTextW", hdc, writeString(frame + 64, text), text.length, frame + 32, DT_LEFT | DT_SINGLELINE | DT_VCENTER | DT_NOPREFIX);
                }
            } finally {
                call("uxtheme!CloseThemeData", theme);
            }
        });
    }

    // CBS_SORT's order: strings ignoring case (CompareStringW NORM_IGNORECASE; TO RECORD: ties), else WM_COMPAREITEM.
    function compareItems(hwnd, a, b, indexA) {
        if (!ownerDrawn(hwnd) || (style(hwnd) & CBS_HASSTRINGS)) return a.text.localeCompare(b.text, "en-US", { sensitivity: "accent" });
        const parent = parentOf(hwnd);
        return withFrame(frame => {
            // COMPAREITEMSTRUCT { CtlType, CtlID, hwndItem, itemID1, itemData1, itemID2, itemData2, dwLocaleId }.
            [ODT_COMBOBOX, idOf(hwnd), hwnd, indexA, a.data, -1, b.data, stateOf(hwnd).locale].forEach((v, i) => view().setInt32(frame + 4 * i, v, true));
            return send(parent, WM_COMPAREITEM, idOf(hwnd), frame) | 0;
        });
    }
    // CBS_SIMPLE: the edit across the top and the list below it.
    function layoutSimple(hwnd) {
        const combo = stateOf(hwnd), [width, height] = clientSize(hwnd);
        const editHeight = Math.min(height, fieldHeight(hwnd) + 6);
        call("user32!SetWindowPos", combo.edit, 0, 0, 0, width, editHeight, 0x4 | 0x10);
        call("user32!SetWindowPos", combo.simpleList, 0, 0, editHeight, width, Math.max(0, height - editHeight), 0x4 | 0x10);
        syncSimpleList(hwnd);
    }
    // The always-shown list's rows, scroll bar and highlighted (selected) item.
    function syncSimpleList(hwnd) {
        const combo = stateOf(hwnd);
        if (!combo.simpleList) return;
        const [, listHeight] = clientSize(combo.simpleList);
        combo.rows = Math.max(1, Math.floor((listHeight - 2) / itemHeight(hwnd)));
        combo.hot = combo.cursel;
        combo.bar = combo.items.length > combo.rows ? { min: 0, max: combo.items.length - 1, page: combo.rows, pos: combo.top, pressed: null, hot: null, grab: 0 } : null;
        scrollTo(combo, combo.top);
        keepInView(combo);
        windows.invalidateShownWindow(combo.simpleList);
    }

    // The drop-down list: a WS_POPUP ComboLBox window below the combo.
    function dropDown(hwnd) {
        const combo = stateOf(hwnd);
        if (combo.list || combo.simpleList) return; // a CBS_SIMPLE list is always shown
        notify(hwnd, CBN.DROPDOWN);
        const [left, , right, bottom] = windows.getWindowGeometry(hwnd).outer;
        const rows = Math.max(1, Math.min(combo.items.length, combo.minVisible));
        const width = Math.max(combo.droppedWidth, right - left);
        // The first `rows` items' heights (all the same unless CBS_OWNERDRAWVARIABLE).
        let height = 2;
        for (let i = 0; i < rows; i++) height += heightOf(hwnd, i);
        combo.rows = rows;
        combo.hot = combo.cursel;
        combo.top = 0;
        combo.bar = combo.items.length > rows ? { min: 0, max: combo.items.length - 1, page: rows, pos: 0, pressed: null, hot: null, grab: 0 } : null;
        keepInView(combo);
        // A borderless WS_POPUP (the host's window manager supports those); the list draws its one-pixel
        // COLOR_WINDOWFRAME border itself, the pixels WS_BORDER would give it.
        combo.list = withFrame(frame => createWindow(0, writeString(frame, "ComboLBox"), 0,
            WS_POPUP, left, bottom, width, height, hwnd, 0, 0, 0));
        if (!combo.list) throw failCombo("creating the drop-down list window failed");
        lists.set(combo.list, hwnd >>> 0);
        call("user32!ShowWindow", combo.list, 4); // SW_SHOWNOACTIVATE
        call("user32!SetCapture", combo.list);
        changed(hwnd);
    }
    const wheelLines = () => withFrame(frame => { call("user32!SystemParametersInfoW", 0x68, 0, frame, 0); return view().getUint32(frame, true); });

    // The list's first visible row, kept so the highlighted item shows, within [0, count - rows].
    function scrollTo(combo, top) {
        combo.top = Math.max(0, Math.min(top, combo.items.length - combo.rows));
        if (combo.bar) combo.bar.pos = combo.top;
    }
    function keepInView(combo) {
        if (combo.hot < 0) return scrollTo(combo, combo.top);
        if (combo.hot < combo.top) scrollTo(combo, combo.hot);
        else if (combo.hot >= combo.top + combo.rows) scrollTo(combo, combo.hot - combo.rows + 1);
    }
    // The highlighted item moved by the keyboard while dropped.
    function moveHot(hwnd, key) {
        const combo = stateOf(hwnd), count = combo.items.length;
        if (!count) return;
        const page = Math.max(1, combo.rows - 1);
        const from = combo.hot < 0 ? (key === VK.UP || key === VK.PRIOR ? count : -1) : combo.hot;
        const target = { [VK.UP]: from - 1, [VK.DOWN]: from + 1, [VK.PRIOR]: from - page, [VK.NEXT]: from + page, [VK.HOME]: 0, [VK.END]: count - 1 }[key];
        combo.hot = Math.max(0, Math.min(count - 1, target));
        keepInView(combo);
        windows.invalidateShownWindow(combo.list);
    }

    function closeUp(hwnd, accept) {
        const combo = stateOf(hwnd);
        if (!combo.list) return;
        const list = combo.list;
        combo.list = 0;
        lists.delete(list);
        call("user32!KillTimer", list, repeatTimer);
        combo.bar = null;
        if (accept && combo.hot >= 0) {
            notify(hwnd, CBN.SELENDOK);
            const before = combo.cursel;
            setSelection(hwnd, combo.hot);
            if (combo.cursel !== before) notify(hwnd, CBN.SELCHANGE);
        } else notify(hwnd, CBN.SELENDCANCEL);
        call("user32!ReleaseCapture");
        call("user32!DestroyWindow", list);
        notify(hwnd, CBN.CLOSEUP);
        changed(hwnd);
    }

    function comboProcedure(hwnd, message, wparam, lparam) {
        const combo = stateOf(hwnd);
        const count = combo.items.length;
        const valid = index => index >= 0 && index < count;
        switch (message) {
            case 0x0081: // WM_NCCREATE
                // The combo draws its own border and its list has the scroll bar: WS_BORDER, WS_VSCROLL and
                // WS_HSCROLL come off the style and WS_EX_CLIENTEDGE off the extended style before the
                // non-client area is calculated (Wine's COMBO_NCCreate; TO RECORD).
                windows.setWindowStyle(hwnd, style(hwnd) & ~(WS_BORDER | 0x00200000 | 0x00100000));
                if (windows.setWindowLongValue) windows.setWindowLongValue(hwnd, -20, windows.getWindowLong(hwnd, -20, () => {}) & ~0x200, () => {});
                break;
            case WM_CREATE: {
                // An owner-drawn combo measures its field (itemID -1) and a fixed list's items (itemID 0) as it is
                // created (documented; the order the enterprise suites rely on).
                if (ownerDrawn(hwnd)) { fieldHeight(hwnd); itemHeight(hwnd); }
                if (kind(hwnd) === CBS_SIMPLE) {
                    // The list first, then the edit, which so tops the z-order (Wine's COMBO_Create order; WinForms
                    // finds the edit as the combo's first child, GW_CHILD).
                    combo.simpleList = withFrame(frame => createWindow(0, writeString(frame, "ComboLBox"), 0, WS_CHILD | WS_VISIBLE,
                        0, 0, 0, 0, hwnd, 1000, 0, 0));
                    combo.edit = withFrame(frame => createWindow(0, writeString(frame, "Edit"), 0, WS_CHILD | WS_VISIBLE | ES_AUTOHSCROLL | WS_BORDER,
                        0, 0, 0, 0, hwnd, 1001, 0, 0));
                    if (!combo.edit || !combo.simpleList) throw failCombo("creating a CBS_SIMPLE combo's edit or list failed");
                    lists.set(combo.simpleList, hwnd >>> 0);
                    layoutSimple(hwnd);
                    break;
                }
                if (kind(hwnd) === CBS_DROPDOWN) {
                    const [width, height] = clientSize(hwnd);
                    combo.edit = withFrame(frame => createWindow(0, writeString(frame, "Edit"), 0,
                        WS_CHILD | WS_VISIBLE | ES_AUTOHSCROLL | ((style(hwnd) & CBS_AUTOHSCROLL) ? 0 : 0), 3, 3,
                        Math.max(0, width - buttonWidth() - 6), Math.max(0, height - 6), hwnd, 1001, 0, 0));
                    if (!combo.edit) throw failCombo("creating the combo box's edit failed");
                }
                break;
            }
            case WM_SIZE:
                if (combo.simpleList) { layoutSimple(hwnd); return 0; }
                if (combo.edit) {
                    const [width, height] = clientSize(hwnd);
                    call("user32!SetWindowPos", combo.edit, 0, 3, 3, Math.max(0, width - buttonWidth() - 6), Math.max(0, height - 6), 0x4 | 0x10);
                }
                return 0;
            case WM_ERASEBKGND: return 1;
            case WM_PAINT: return paintWindow(hwnd, hdc => paintCombo(hwnd, hdc));
            case WM_PRINTCLIENT: paintCombo(hwnd, wparam); return 0;
            case WM_ENABLE: changed(hwnd); if (combo.edit) call("user32!EnableWindow", combo.edit, wparam); return 0;
            case WM_SETFONT:
                combo.font = wparam >>> 0; combo.itemHeight = 0;
                if (combo.edit) send(combo.edit, WM_SETFONT, wparam, lparam);
                if (lparam) changed(hwnd);
                return 0;
            case WM_GETFONT: return combo.font;
            case WM_GETDLGCODE: return 0x0001 | 0x0080; // DLGC_WANTARROWS | DLGC_WANTCHARS
            case WM_SETFOCUS:
                if (combo.edit) call("user32!SetFocus", combo.edit);
                combo.focused = true; changed(hwnd); notify(hwnd, CBN.SETFOCUS);
                return 0;
            case WM_KILLFOCUS: combo.focused = false; closeUp(hwnd, false); changed(hwnd); notify(hwnd, CBN.KILLFOCUS); return 0;
            case WM_SETTEXT:
                if (combo.edit) return send(combo.edit, WM_SETTEXT, wparam, lparam);
                { const index = combo.items.findIndex(item => item.text === readString(lparam)); if (index >= 0) setSelection(hwnd, index); return index >= 0 ? 1 : CB_ERR; }
            case WM_GETTEXT: {
                if (combo.edit) return send(combo.edit, WM_GETTEXT, wparam, lparam);
                const text = selectedText(combo).slice(0, Math.max(0, (wparam >>> 0) - 1));
                if (wparam >>> 0) writeString(lparam >>> 0, text);
                return text.length;
            }
            case WM_GETTEXTLENGTH: return combo.edit ? send(combo.edit, WM_GETTEXTLENGTH, 0, 0) : selectedText(combo).length;
            case WM_COMMAND:
                // The edit's EN_CHANGE / EN_UPDATE become CBN_EDITCHANGE / CBN_EDITUPDATE.
                if ((lparam >>> 0) === combo.edit && combo.edit) {
                    const code = wparam >>> 16;
                    if (code === EN_CHANGE) notify(hwnd, CBN.EDITCHANGE);
                    else if (code === EN_UPDATE) notify(hwnd, CBN.EDITUPDATE);
                    return 0;
                }
                break;
            case WM_LBUTTONDOWN: case WM_LBUTTONDBLCLK: {
                if (!windows.isWindowEnabled(hwnd)) return 0;
                const x = lparam << 16 >> 16;
                const onButton = x >= clientSize(hwnd)[0] - buttonWidth() - 1;
                if (windows.getFocus?.() !== hwnd && !combo.edit) call("user32!SetFocus", hwnd);
                if (combo.list) { closeUp(hwnd, false); return 0; }
                if (kind(hwnd) === CBS_DROPDOWNLIST || onButton) dropDown(hwnd);
                return 0;
            }
            case WM_KEYDOWN: case WM_SYSKEYDOWN: {
                const key = wparam & 0xffff;
                if (key === VK.F4 || (message === WM_SYSKEYDOWN && (key === VK.DOWN || key === VK.UP))) {
                    if (combo.list) closeUp(hwnd, true); else dropDown(hwnd);
                    return 0;
                }
                if (combo.list) {
                    if (key === VK.RETURN) closeUp(hwnd, true);
                    else if (key === VK.ESCAPE) closeUp(hwnd, false);
                    else if ([VK.UP, VK.DOWN, VK.PRIOR, VK.NEXT, VK.HOME, VK.END].includes(key)) moveHot(hwnd, key);
                    return 0;
                }
                if (key === VK.UP || key === VK.DOWN) {
                    const target = Math.max(0, Math.min(count - 1, (combo.cursel < 0 ? -1 : combo.cursel) + (key === VK.UP ? -1 : 1)));
                    if (valid(target) && target !== combo.cursel) { setSelection(hwnd, target); notify(hwnd, CBN.SELCHANGE); }
                    return 0;
                }
                // Closed, Home and End select the first and last item, and PageUp and PageDown move by the drop-down's page
                // (its visible rows less one, as the open list moves; documented: the keys reach the list box, Wine's
                // LISTBOX_HandleKeyDown; TO RECORD the page against Windows).
                if ([VK.PRIOR, VK.NEXT, VK.HOME, VK.END].includes(key) && count) {
                    const page = Math.max(1, Math.max(1, Math.min(count, combo.minVisible)) - 1);
                    const from = combo.cursel < 0 ? (key === VK.PRIOR ? count : -1) : combo.cursel;
                    const target = Math.max(0, Math.min(count - 1, { [VK.PRIOR]: from - page, [VK.NEXT]: from + page, [VK.HOME]: 0, [VK.END]: count - 1 }[key]));
                    if (valid(target) && target !== combo.cursel) { setSelection(hwnd, target); notify(hwnd, CBN.SELCHANGE); }
                    return 0;
                }
                break;
            }
            case WM_MOUSEWHEEL: {
                // Dropped: the list scrolls; closed: each notch moves the selection one item (documented, TO RECORD).
                const notches = Math.trunc((wparam >> 16) / 120);
                if (!notches) return 0;
                if (combo.list) {
                    if (combo.bar) { scrollTo(combo, combo.top - notches * wheelLines()); windows.invalidateShownWindow(combo.list); }
                    return 0;
                }
                const target = Math.max(0, Math.min(count - 1, (combo.cursel < 0 ? 0 : combo.cursel) - notches));
                if (valid(target) && target !== combo.cursel) { setSelection(hwnd, target); notify(hwnd, CBN.SELCHANGE); }
                return 0;
            }
            case WM_NCDESTROY: if (combo.list) call("user32!DestroyWindow", combo.list); combos.delete(hwnd >>> 0); break;

            case CB.ADDSTRING: case CB.INSERTSTRING: {
                const strings = !ownerDrawn(hwnd) || (style(hwnd) & CBS_HASSTRINGS) !== 0;
                const item = strings ? { text: readString(lparam), data: 0 } : { text: "", data: lparam | 0 };
                let at = message === CB.ADDSTRING || (wparam | 0) < 0 || (wparam | 0) > count ? count : wparam | 0;
                if (message === CB.ADDSTRING && (style(hwnd) & CBS_SORT)) {
                    at = 0;
                    while (at < count && compareItems(hwnd, combo.items[at], item, at) <= 0) at++;
                }
                combo.items.splice(at, 0, item);
                if (variableItems(hwnd)) item.height = measure(hwnd, at, item.data, fontHeight(hwnd));
                if (combo.simpleList) syncSimpleList(hwnd);
                if (combo.cursel >= at) combo.cursel++;
                return at;
            }
            case CB.DELETESTRING: {
                if (!valid(wparam | 0)) return CB_ERR;
                combo.items.splice(wparam | 0, 1);
                if (combo.cursel === (wparam | 0)) setSelection(hwnd, -1); else if (combo.cursel > (wparam | 0)) combo.cursel--;
                return combo.items.length;
            }
            case CB.RESETCONTENT: combo.items = []; setSelection(hwnd, -1); return 0;
            case CB.INITSTORAGE: return count;
            case CB.GETCOUNT: return count;
            case CB.GETCURSEL: return combo.cursel;
            case CB.SETCURSEL: setSelection(hwnd, wparam | 0); return valid(wparam | 0) ? wparam | 0 : CB_ERR;
            case CB.GETLBTEXTLEN: return valid(wparam | 0) ? combo.items[wparam | 0].text.length : CB_ERR;
            case CB.GETLBTEXT: if (!valid(wparam | 0)) return CB_ERR; writeString(lparam >>> 0, combo.items[wparam | 0].text); return combo.items[wparam | 0].text.length;
            case CB.GETITEMDATA: return valid(wparam | 0) ? combo.items[wparam | 0].data : CB_ERR;
            case CB.SETITEMDATA: if (!valid(wparam | 0)) return CB_ERR; combo.items[wparam | 0].data = lparam | 0; return 0;
            case CB.FINDSTRING: case CB.FINDSTRINGEXACT: case CB.SELECTSTRING: {
                if (!count) return CB_ERR;
                const wanted = readString(lparam).toLowerCase(), start = wparam | 0;
                for (let step = 1; step <= count; step++) {
                    const index = (start + step + count) % count, text = combo.items[index].text.toLowerCase();
                    if (message === CB.FINDSTRINGEXACT ? text === wanted : text.startsWith(wanted)) {
                        if (message === CB.SELECTSTRING) setSelection(hwnd, index);
                        return index;
                    }
                }
                return CB_ERR;
            }
            case CB.SHOWDROPDOWN: if (wparam) dropDown(hwnd); else closeUp(hwnd, false); return 1;
            case CB.GETDROPPEDSTATE: return combo.list ? 1 : 0;
            case CB.GETDROPPEDCONTROLRECT: {
                const [left, , right, bottom] = windows.getWindowGeometry(hwnd).outer;
                const rows = Math.max(1, Math.min(count, combo.minVisible));
                writeRect(lparam >>> 0, [left, bottom, left + Math.max(combo.droppedWidth, right - left), bottom + rows * itemHeight(hwnd) + 2]);
                return 1;
            }
            case CB.SETITEMHEIGHT:
                if ((wparam | 0) === -1) combo.fieldHeight = lparam & 0xffff;
                else if (variableItems(hwnd)) { if (!valid(wparam | 0)) return CB_ERR; combo.items[wparam | 0].height = lparam & 0xffff; }
                else combo.itemHeight = lparam & 0xffff;
                changed(hwnd);
                return 0;
            case CB.GETITEMHEIGHT:
                if ((wparam | 0) === -1) return ownerDrawn(hwnd) ? fieldHeight(hwnd) : clientSize(hwnd)[1] - 6;
                return variableItems(hwnd) ? (valid(wparam | 0) ? heightOf(hwnd, wparam | 0) : CB_ERR) : itemHeight(hwnd);
            case CB.SETEXTENDEDUI: combo.extendedUI = wparam !== 0; return 0;
            case CB.GETEXTENDEDUI: return combo.extendedUI ? 1 : 0;
            case CB.SETLOCALE: { const previous = combo.locale; combo.locale = wparam >>> 0; return previous; }
            case CB.GETLOCALE: return combo.locale;
            case CB.SETDROPPEDWIDTH: combo.droppedWidth = wparam | 0; return combo.droppedWidth;
            case CB.GETDROPPEDWIDTH: return Math.max(combo.droppedWidth, clientSize(hwnd)[0]);
            case CB.SETMINVISIBLE: if ((wparam | 0) < 1) return 0; combo.minVisible = wparam | 0; return 1;
            case CB.GETMINVISIBLE: return combo.minVisible;
            case CB.SETHORIZONTALEXTENT: case CB.GETHORIZONTALEXTENT: return 0;
            case CB.LIMITTEXT: if (combo.edit) send(combo.edit, 0x00c5, wparam, 0); return 1; // EM_LIMITTEXT
            case CB.GETEDITSEL: return combo.edit ? send(combo.edit, 0x00b0, wparam, lparam) : CB_ERR; // EM_GETSEL
            case CB.SETEDITSEL: return combo.edit ? (send(combo.edit, 0x00b1, lparam & 0xffff, (lparam >> 16)), 1) : CB_ERR; // EM_SETSEL
            case CB.GETCOMBOBOXINFO: {
                // COMBOBOXINFO { cbSize, rcItem, rcButton, stateButton, hwndCombo, hwndItem, hwndList } (52 bytes).
                const at = lparam >>> 0;
                if (!at || view().getUint32(at, true) !== 52) return 0;
                const [width, height] = clientSize(hwnd);
                writeRect(at + 4, [3, 3, width - buttonWidth() - 3, height - 3]);
                writeRect(at + 20, [width - buttonWidth() - 1, 1, width - 1, height - 1]);
                [combo.list ? 0x8 : 0, hwnd, combo.edit || hwnd, combo.list].forEach((v, i) => view().setInt32(at + 36 + 4 * i, v, true));
                return 1;
            }
            case CB.SETCUEBANNER: case CB.GETCUEBANNER: return 0;
        }
        if (message >= 0x140 && message <= 0x170) throw failCombo("combo box message 0x" + message.toString(16) + " is not implemented");
        return defWindowProc(hwnd, message, wparam, lparam);
    }

    // The drop-down list window (ComboLBox): paints the combo's visible items and, when they do not all fit,
    // a vertical scroll bar inside its one-pixel border; tracks the hovered item; passes clicks on items back to
    // its combo (it holds the capture while dropped) and scrolls on clicks and drags on its bar.
    const barWidth = () => systemMetric(2); // SM_CXVSCROLL
    function listLayout(hwnd, combo) {
        const [width, height] = clientSize(hwnd);
        const bar = combo.bar ? [width - 1 - barWidth(), 1, width - 1, height - 1] : null;
        return { width, height, bar, itemsRight: bar ? bar[0] : width - 1 };
    }
    const barGeometry = (combo, rect) => scrollBarLayout(rect[3] - rect[1], true, combo.bar, true, systemMetric);
    // One scroll step for the pressed bar part (arrows: a row; track: a page).
    function stepBar(hwnd, combo) {
        const part = combo.bar?.pressed;
        const delta = { first: -1, second: 1, lower: -combo.rows, upper: combo.rows }[part];
        if (delta === undefined) return;
        const { bar } = listLayout(hwnd, combo);
        if ((part === "lower" || part === "upper") && combo.bar.at !== undefined) {
            // Paging stops once the thumb reaches the pointer.
            const thumb = barGeometry(combo, bar).thumb;
            if (thumb && (part === "lower" ? combo.bar.at >= thumb[0] : combo.bar.at < thumb[1])) return;
        }
        scrollTo(combo, combo.top + delta);
        windows.invalidateShownWindow(hwnd);
    }

    // A row's top (client y) and the row at a y, from the first shown item (heights vary with CBS_OWNERDRAWVARIABLE).
    function rowTop(comboHwnd, combo, index) {
        let y = 1;
        for (let i = combo.top; i < index; i++) y += heightOf(comboHwnd, i);
        return y;
    }
    function rowAt(comboHwnd, combo, y) {
        let top = 1;
        for (let i = combo.top; i < combo.items.length; i++) {
            const bottom = top + heightOf(comboHwnd, i);
            if (y >= top && y < bottom) return i;
            top = bottom;
        }
        return y < 1 ? combo.top : combo.items.length - 1;
    }

    function listProcedure(hwnd, message, wparam, lparam) {
        const comboHwnd = lists.get(hwnd >>> 0);
        const combo = comboHwnd && stateOf(comboHwnd);
        const simple = combo && combo.simpleList === (hwnd >>> 0);
        switch (message) {
            case WM_ERASEBKGND: return 1;
            case WM_PAINT:
                return paintWindow(hwnd, hdc => {
                    if (!combo) return;
                    const { width, height, bar, itemsRight } = listLayout(hwnd, combo);
                    const rowHeight = itemHeight(comboHwnd);
                    withFrame(frame => {
                        call("user32!FillRect", hdc, writeRect(frame, [0, 0, width, height]), call("user32!GetSysColorBrush", COLOR_WINDOWFRAME));
                        call("user32!FillRect", hdc, writeRect(frame, [1, 1, itemsRight, height - 1]), call("user32!GetSysColorBrush", COLOR_WINDOW));
                        if (combo.font) call("gdi32!SelectObject", hdc, combo.font);
                        for (let row = 0, top = 1; row < combo.rows; row++) {
                            const index = combo.top + row;
                            if (index >= combo.items.length || top >= height - 1) break;
                            const item = combo.items[index], hot = index === combo.hot, h = heightOf(comboHwnd, index);
                            const rowRect = [1, top, itemsRight, top + h];
                            top += h;
                            if (ownerDrawn(comboHwnd)) {
                                drawOwnerItem(comboHwnd, hdc, index, rowRect, (hot ? ODS_SELECTED | (simple ? 0 : ODS_FOCUS) : 0));
                                continue;
                            }
                            const rowTopY = rowRect[1];
                            call("gdi32!SetBkColor", hdc, call("user32!GetSysColor", hot ? COLOR_HIGHLIGHT : COLOR_WINDOW));
                            call("gdi32!SetTextColor", hdc, call("user32!GetSysColor", hot ? COLOR_HIGHLIGHTTEXT : COLOR_WINDOWTEXT));
                            call("gdi32!ExtTextOutW", hdc, 2, rowTopY, ETO_OPAQUE | ETO_CLIPPED, writeRect(frame + 16, rowRect),
                                writeString(frame + 64, item.text), item.text.length, 0);
                        }
                    });
                    if (bar) drawScrollBar({ call, withFrame, writeString, writeRect, systemMetric, classicDither: windows.gdi?.()?.classicDither },
                        hwnd, hdc, bar, true, combo.bar, true);
                });
            case WM_MOUSEMOVE: {
                if (!combo) return 0;
                const { width, height, bar, itemsRight } = listLayout(hwnd, combo), x = lparam << 16 >> 16, y = lparam >> 16;
                if (combo.bar?.pressed === "thumb") {
                    // Dragging the thumb: the first row follows the pointer along the track.
                    const { trackStart, track, span } = barGeometry(combo, bar);
                    if (track > 0 && span > 0) {
                        scrollTo(combo, Math.round((y - bar[1] - combo.bar.grab - trackStart) * span / track));
                        windows.invalidateShownWindow(hwnd);
                    }
                    return 0;
                }
                if (combo.bar) {
                    combo.bar.at = y - (bar?.[1] ?? 0);
                    const part = bar && x >= bar[0] && x < bar[2] && y >= bar[1] && y < bar[3] ? scrollBarPartAt(barGeometry(combo, bar), y - bar[1]) : null;
                    if (part !== combo.bar.hot && !combo.bar.pressed) { combo.bar.hot = part; windows.invalidateShownWindow(hwnd); }
                    if (combo.bar.pressed) return 0;
                }
                if (simple) return 0; // an always-shown list highlights its selection, not the pointer
                if (x < 0 || y < 1 || x >= itemsRight || y >= height - 1) return 0;
                const index = rowAt(comboHwnd, combo, y);
                if (index !== combo.hot && index >= 0 && index < combo.items.length) { combo.hot = index; windows.invalidateShownWindow(hwnd); }
                return 0;
            }
            case WM_LBUTTONDOWN: case WM_LBUTTONDBLCLK: case WM_LBUTTONUP: {
                if (!combo) return 0;
                const { width, height, bar, itemsRight } = listLayout(hwnd, combo), x = lparam << 16 >> 16, y = lparam >> 16;
                const onBar = bar && x >= bar[0] && x < bar[2] && y >= bar[1] && y < bar[3];
                if (message !== WM_LBUTTONUP) {
                    if (onBar) {
                        const layout = barGeometry(combo, bar), part = scrollBarPartAt(layout, y - bar[1]);
                        combo.bar.pressed = part;
                        combo.bar.at = y - bar[1];
                        if (part === "thumb") combo.bar.grab = y - bar[1] - layout.thumb[0];
                        else { stepBar(hwnd, combo); call("user32!SetTimer", hwnd, repeatTimer, 400, 0); }
                        if (simple) call("user32!SetCapture", hwnd);
                        windows.invalidateShownWindow(hwnd);
                        return 0;
                    }
                    if (simple) {
                        // A click selects at once; a double click also reports CBN_DBLCLK.
                        if (x >= 0 && y >= 1 && x < itemsRight && y < height - 1 && combo.items.length) {
                            const index = rowAt(comboHwnd, combo, y);
                            if (index !== combo.cursel) { setSelection(comboHwnd, index); notify(comboHwnd, CBN.SELCHANGE); }
                            if (message === WM_LBUTTONDBLCLK) notify(comboHwnd, CBN.DBLCLK);
                        }
                        return 0;
                    }
                    const inside = x >= 0 && y >= 0 && x < width && y < height;
                    // A press outside the list (on the combo's button included) closes it unchanged; inside, the
                    // selection happens on release.
                    if (!inside) closeUp(comboHwnd, false);
                    return 0;
                }
                if (combo.bar?.pressed) {
                    combo.bar.pressed = null;
                    call("user32!KillTimer", hwnd, repeatTimer);
                    if (simple) call("user32!ReleaseCapture");
                    windows.invalidateShownWindow(hwnd);
                    return 0;
                }
                if (simple) return 0;
                if (x < 0 || y < 0 || x >= itemsRight || y >= height) return 0;
                combo.hot = Math.max(0, Math.min(rowAt(comboHwnd, combo, y), combo.items.length - 1));
                closeUp(comboHwnd, true);
                return 0;
            }
            case WM_TIMER:
                if (wparam === repeatTimer && combo?.bar?.pressed) {
                    stepBar(hwnd, combo);
                    call("user32!SetTimer", hwnd, repeatTimer, 50, 0);
                }
                return 0;
            case WM_MOUSEWHEEL:
                if (combo) send(comboHwnd, message, wparam, lparam);
                return 0;
            case WM_CAPTURECHANGED: return 0;
            case 0x0021: if (simple) break; return 3; // WM_MOUSEACTIVATE: MA_NOACTIVATE, a drop-down list never takes activation
        }
        return defWindowProc(hwnd, message, wparam, lparam);
    }

    // Class fields, TO RECORD: Wine's (ComboBox: CS_PARENTDC | CS_DBLCLKS | CS_VREDRAW | CS_HREDRAW | CS_GLOBALCLASS;
    // ComboLBox: CS_SAVEBITS | CS_DBLCLKS | CS_DROPSHADOW | CS_GLOBALCLASS), the arrow cursor.
    return [
        { name: "ComboBox", style: 0x4000 | 0x0080 | 0x0008 | 0x0001 | 0x0002, extraBytes: 4, cursor, procedure: comboProcedure },
        { name: "ComboLBox", style: 0x4000 | 0x0800 | 0x0008, extraBytes: 4, cursor, procedure: listProcedure },
    ];
}
