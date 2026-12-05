// Win32Web: user32's list box, the ListBox system class (WinForms' ListBox and CheckedListBox).
//
// Documented behaviour (Microsoft's list box reference), with the geometry Wine's listbox.c uses; none of
// it is recorded against a Windows oracle yet (TO RECORD):
//   - Items: strings (LBS_HASSTRINGS, or any list box that is not owner-drawn) or, for an owner-drawn list
//     without LBS_HASSTRINGS, the 32-bit value itself; each has item data (LB_SETITEMDATA). LB_ERR is -1.
//     LBS_SORT inserts LB_ADDSTRING items in order: strings compared ignoring case (CompareStringW with
//     NORM_IGNORECASE; TO RECORD: Windows' order for strings equal but for case, here after the equal ones),
//     owner-drawn values by asking the parent (WM_COMPAREITEM). LB_INSERTSTRING never sorts.
//   - Selection: single (the caret item is the selection), LBS_MULTIPLESEL (a click or Space toggles the
//     item) or LBS_EXTENDEDSEL (a click selects only that item; Shift+click and Shift+arrows select the range
//     from the anchor; Ctrl+click toggles one item and moves the anchor; Ctrl+arrows move only the caret,
//     Ctrl+Space toggles it). Dragging with the button down selects the item under the pointer (single) or
//     the range from the anchor (extended), scrolling when the pointer leaves the list.
//   - Keyboard: Up/Down, PageUp/PageDown (a page of rows), Home/End, Left/Right (a column in a multicolumn
//     list, else a row), and a typed character selects the next item starting with it (WM_CHAR).
//     LBS_WANTKEYBOARDINPUT asks the parent first (WM_VKEYTOITEM).
//   - Notifications (LBS_NOTIFY): WM_COMMAND to the parent with LBN_SELCHANGE after a selection the user
//     makes, LBN_DBLCLK, LBN_SETFOCUS and LBN_KILLFOCUS. Programmatic changes do not notify.
//   - Geometry: the item height is the font's tmHeight (LB_SETITEMHEIGHT changes it; an owner-drawn
//     fixed list asks its parent once with WM_MEASUREITEM, a variable one per item); items stack from
//     LB_GETTOPINDEX. LBS_MULTICOLUMN lays items out top to bottom in columns LB_SETCOLUMNWIDTH wide (150 by
//     default, as Wine) and scrolls by columns with a horizontal bar.
//   - Scroll bars: the vertical bar shows when the items outgrow the client area (range the items, page the
//     rows that fit, position the top item); WS_HSCROLL's bar shows when LB_SETHORIZONTALEXTENT's extent is
//     wider than the client area and scrolls the items sideways in pixels; both are the window's own bars
//     (window-scrollbars.mjs), cleared at creation and shown by SetScrollInfo when needed.
//   - Paint: the parent's WM_CTLCOLORLISTBOX brush (COLOR_WINDOW when it answers none) behind the items;
//     an item is ExtTextOutW at (left + 1, top), opaque, in COLOR_HIGHLIGHT/COLOR_HIGHLIGHTTEXT when
//     selected (TabbedTextOutW with LBS_USETABSTOPS), with a focus rectangle around the caret item of a
//     focused multiple-selection list; an owner-drawn item is WM_DRAWITEM to the parent (ODA_DRAWENTIRE,
//     ODS_SELECTED, ODS_FOCUS, ODS_DISABLED).
// Not implemented, so diagnosed: LBS_NODATA (LB_SETCOUNT), LB_DIR/LB_ADDFILE and WM_CHARTOITEM.

const WM_NCCREATE = 0x0081, WM_SETFOCUS = 0x0007, WM_KILLFOCUS = 0x0008, WM_PAINT = 0x000f, WM_ERASEBKGND = 0x0014,
    WM_SETFONT = 0x0030, WM_GETFONT = 0x0031, WM_GETDLGCODE = 0x0087, WM_KEYDOWN = 0x0100, WM_CHAR = 0x0102, WM_COMMAND = 0x0111,
    WM_MOUSEMOVE = 0x0200, WM_LBUTTONDOWN = 0x0201, WM_LBUTTONUP = 0x0202, WM_LBUTTONDBLCLK = 0x0203, WM_NCDESTROY = 0x0082,
    WM_PRINTCLIENT = 0x0318, WM_CTLCOLORLISTBOX = 0x0134, WM_MEASUREITEM = 0x002c, WM_DRAWITEM = 0x002b, WM_COMPAREITEM = 0x0039,
    WM_DELETEITEM = 0x002d, WM_VKEYTOITEM = 0x002e, WM_SIZE = 0x0005, WM_HSCROLL = 0x0114, WM_VSCROLL = 0x0115, WM_MOUSEWHEEL = 0x020a,
    WM_TIMER = 0x0113, WM_CAPTURECHANGED = 0x0215, WM_ENABLE = 0x000a;
const LB = { ADDSTRING: 0x180, INSERTSTRING: 0x181, DELETESTRING: 0x182, SELITEMRANGEEX: 0x183, RESETCONTENT: 0x184, SETSEL: 0x185,
    SETCURSEL: 0x186, GETSEL: 0x187, GETCURSEL: 0x188, GETTEXT: 0x189, GETTEXTLEN: 0x18a, GETCOUNT: 0x18b, SELECTSTRING: 0x18c,
    DIR: 0x18d, GETTOPINDEX: 0x18e, FINDSTRING: 0x18f, GETSELCOUNT: 0x190, GETSELITEMS: 0x191, SETTABSTOPS: 0x192,
    GETHORIZONTALEXTENT: 0x193, SETHORIZONTALEXTENT: 0x194, SETCOLUMNWIDTH: 0x195, ADDFILE: 0x196, SETTOPINDEX: 0x197,
    GETITEMRECT: 0x198, GETITEMDATA: 0x199, SETITEMDATA: 0x19a, SELITEMRANGE: 0x19b, SETANCHORINDEX: 0x19c, GETANCHORINDEX: 0x19d,
    SETCARETINDEX: 0x19e, GETCARETINDEX: 0x19f, SETITEMHEIGHT: 0x1a0, GETITEMHEIGHT: 0x1a1, FINDSTRINGEXACT: 0x1a2,
    SETLOCALE: 0x1a5, GETLOCALE: 0x1a6, SETCOUNT: 0x1a7, INITSTORAGE: 0x1a8, ITEMFROMPOINT: 0x1a9, GETLISTBOXINFO: 0x1b2 };
const LBS_NOTIFY = 0x1, LBS_SORT = 0x2, LBS_NOREDRAW = 0x4, LBS_MULTIPLESEL = 0x8, LBS_OWNERDRAWFIXED = 0x10, LBS_OWNERDRAWVARIABLE = 0x20,
    LBS_HASSTRINGS = 0x40, LBS_USETABSTOPS = 0x80, LBS_MULTICOLUMN = 0x200, LBS_WANTKEYBOARDINPUT = 0x400,
    LBS_EXTENDEDSEL = 0x800, LBS_DISABLENOSCROLL = 0x1000, LBS_NODATA = 0x2000, LBS_NOSEL = 0x4000,
    WS_VSCROLL = 0x00200000, WS_HSCROLL = 0x00100000;
const LBN_SELCHANGE = 1, LBN_DBLCLK = 2, LBN_SETFOCUS = 4, LBN_KILLFOCUS = 5;
const LB_ERR = -1;
const MK_SHIFT = 0x4, MK_CONTROL = 0x8;
const COLOR_WINDOW = 5, COLOR_HIGHLIGHT = 13, COLOR_HIGHLIGHTTEXT = 14, COLOR_GRAYTEXT = 17;
const ETO_OPAQUE = 2, ETO_CLIPPED = 4;
const VK = { UP: 0x26, DOWN: 0x28, LEFT: 0x25, RIGHT: 0x27, HOME: 0x24, END: 0x23, PRIOR: 0x21, NEXT: 0x22, SPACE: 0x20, SHIFT: 0x10, CONTROL: 0x11 };
const SB_HORZ = 0, SB_VERT = 1;
const dragTimer = 0x5c12; // auto-scroll while a drag selection holds the pointer outside the list
const defaultColumnWidth = 150;

export function createListBoxClass(context) {
    const { windows, call, send, withFrame, view, writeString, writeRect, fail, defWindowProc, paintWindow,
        parentOf, idOf, style, clientSize, cursor } = context;
    const lists = new Map();
    const failList = problem => fail("ListBox", problem);
    const stateOf = hwnd => {
        let list = lists.get(hwnd >>> 0);
        if (!list) lists.set(hwnd >>> 0, list = { items: [], top: 0, caret: -1, anchor: -1, font: 0, itemHeight: 0, focused: false,
            columnWidth: defaultColumnWidth, extent: 0, scrollX: 0, hasHorizontal: false, dragging: false, dragPoint: null, dragKeys: 0,
            locale: 0x0409, tabStops: null });
        return list;
    };
    const ownerDrawn = hwnd => (style(hwnd) & (LBS_OWNERDRAWFIXED | LBS_OWNERDRAWVARIABLE)) !== 0;
    const variable = hwnd => (style(hwnd) & LBS_OWNERDRAWVARIABLE) !== 0 && (style(hwnd) & LBS_MULTICOLUMN) === 0;
    const multicolumn = hwnd => (style(hwnd) & LBS_MULTICOLUMN) !== 0;
    const hasStrings = hwnd => !ownerDrawn(hwnd) || (style(hwnd) & LBS_HASSTRINGS) !== 0;
    const multiple = hwnd => (style(hwnd) & (LBS_MULTIPLESEL | LBS_EXTENDEDSEL)) !== 0;
    const extended = hwnd => (style(hwnd) & LBS_EXTENDEDSEL) !== 0;
    const isKeyDown = key => call("user32!GetKeyState", key) < 0;
    const changed = hwnd => { if (windows.isWindowVisible(hwnd) && !(style(hwnd) & LBS_NOREDRAW)) windows.invalidateShownWindow(hwnd); };
    const notify = (hwnd, code) => {
        if (!(style(hwnd) & LBS_NOTIFY)) return;
        const parent = parentOf(hwnd);
        if (parent) send(parent, WM_COMMAND, ((idOf(hwnd) & 0xffff) | (code << 16)) >>> 0, hwnd);
    };
    function readString(address) {
        const data = view();
        let text = "";
        for (let at = address >>> 0; ; at += 2) { const unit = data.getUint16(at, true); if (!unit) return text; text += String.fromCharCode(unit); }
    }

    // ------------------------------------------------------------------ item heights
    function fontHeight(hwnd) {
        const list = stateOf(hwnd);
        return withFrame(frame => {
            const dc = call("gdi32!CreateCompatibleDC", 0);
            try {
                if (list.font) call("gdi32!SelectObject", dc, list.font);
                call("gdi32!GetTextMetricsW", dc, frame);
                return view().getInt32(frame, true);
            } finally { call("gdi32!DeleteDC", dc); }
        });
    }
    // MEASUREITEMSTRUCT { CtlType ODT_LISTBOX, CtlID, itemID, itemWidth, itemHeight, itemData }.
    function measure(hwnd, index, data, height) {
        const parent = parentOf(hwnd);
        if (!parent) return height;
        return withFrame(frame => {
            [2, idOf(hwnd), index, clientSize(hwnd)[0], height, data].forEach((v, i) => view().setInt32(frame + 4 * i, v, true));
            send(parent, WM_MEASUREITEM, idOf(hwnd), frame);
            return view().getInt32(frame + 16, true);
        });
    }
    // The fixed item height: the font's tmHeight, or the parent's WM_MEASUREITEM answer for an owner-drawn list.
    function itemHeight(hwnd) {
        const list = stateOf(hwnd);
        if (list.itemHeight) return list.itemHeight;
        list.itemHeight = fontHeight(hwnd);
        if (ownerDrawn(hwnd) && !variable(hwnd)) list.itemHeight = measure(hwnd, 0, 0, list.itemHeight);
        return list.itemHeight;
    }
    // An item's height: its own for LBS_OWNERDRAWVARIABLE, else the fixed one.
    const heightOf = (hwnd, index) => variable(hwnd) ? (stateOf(hwnd).items[index]?.height ?? itemHeight(hwnd)) : itemHeight(hwnd);

    // ------------------------------------------------------------------ layout
    // Rows per column (multicolumn), or the whole rows that fit from `top` (at least one).
    function rowsPerColumn(hwnd) { return Math.max(1, Math.floor(clientSize(hwnd)[1] / itemHeight(hwnd))); }
    function rowsFrom(hwnd, top) {
        const list = stateOf(hwnd), height = clientSize(hwnd)[1];
        if (!variable(hwnd)) return Math.max(1, Math.floor(height / itemHeight(hwnd)));
        let used = 0, rows = 0;
        for (let index = top; index < list.items.length; index++) {
            used += heightOf(hwnd, index);
            if (used > height) break;
            rows++;
        }
        return Math.max(1, rows);
    }
    const visibleColumns = hwnd => Math.max(1, Math.floor(clientSize(hwnd)[0] / stateOf(hwnd).columnWidth));
    // The largest top that still fills the client area.
    function maxTop(hwnd) {
        const list = stateOf(hwnd), count = list.items.length;
        if (multicolumn(hwnd)) {
            const rows = rowsPerColumn(hwnd);
            return Math.max(0, Math.ceil(count / rows) - visibleColumns(hwnd)) * rows;
        }
        if (!variable(hwnd)) return Math.max(0, count - rowsFrom(hwnd, 0));
        const height = clientSize(hwnd)[1];
        let used = 0, top = count;
        while (top > 0 && used + heightOf(hwnd, top - 1) <= height) used += heightOf(hwnd, --top);
        return Math.min(top, Math.max(0, count - 1));
    }
    // An item's rectangle in client coordinates (it may lie outside the client area).
    function itemRect(hwnd, index) {
        const list = stateOf(hwnd), [width] = clientSize(hwnd);
        if (multicolumn(hwnd)) {
            const rows = rowsPerColumn(hwnd), h = itemHeight(hwnd);
            const column = Math.floor(index / rows) - Math.floor(list.top / rows), row = index % rows;
            return [column * list.columnWidth, row * h, (column + 1) * list.columnWidth, (row + 1) * h];
        }
        let y = 0;
        if (index >= list.top) for (let i = list.top; i < index; i++) y += heightOf(hwnd, i);
        else for (let i = index; i < list.top; i++) y -= heightOf(hwnd, i);
        return [-list.scrollX, y, Math.max(width, list.extent) - list.scrollX, y + heightOf(hwnd, index)];
    }
    // The item at a client point, or -1 past the items; `clamp` picks the nearest one instead.
    function itemAt(hwnd, x, y, clamp = false) {
        const list = stateOf(hwnd), count = list.items.length;
        if (!count) return -1;
        if (multicolumn(hwnd)) {
            const rows = rowsPerColumn(hwnd), h = itemHeight(hwnd);
            const row = Math.max(0, Math.min(rows - 1, Math.floor(y / h))), column = Math.floor(Math.max(0, x) / list.columnWidth);
            const index = list.top + column * rows + row;
            return index < count ? index : clamp ? count - 1 : -1;
        }
        if (y < 0) return clamp ? Math.max(0, list.top - 1) : -1;
        let top = 0;
        for (let index = list.top; index < count; index++) {
            const bottom = top + heightOf(hwnd, index);
            if (y < bottom) return index;
            top = bottom;
        }
        return clamp ? count - 1 : -1;
    }

    // ------------------------------------------------------------------ scroll bars
    function updateScrollBars(hwnd) {
        const list = stateOf(hwnd);
        const [width, height] = clientSize(hwnd);
        if (width <= 0 || height <= 0) return;
        list.top = Math.max(0, Math.min(list.top, maxTop(hwnd)));
        const setBar = (which, max, page, pos) => withFrame(frame => {
            const disableNoScroll = (style(hwnd) & LBS_DISABLENOSCROLL) !== 0;
            [28, 0x1 | 0x2 | 0x4 | (disableNoScroll ? 0x8 : 0), 0, max, page, pos, 0].forEach((v, i) => view().setInt32(frame + 4 * i, v, true));
            call("user32!SetScrollInfo", hwnd, which, frame, 1);
        });
        const count = list.items.length;
        if (multicolumn(hwnd)) {
            // The columns scroll sideways; the range counts columns.
            const rows = rowsPerColumn(hwnd), columns = visibleColumns(hwnd);
            const total = Math.ceil(count / rows), overflow = total > columns;
            setBar(SB_HORZ, overflow ? total - 1 : 0, overflow ? columns : 0, Math.floor(list.top / rows));
            return;
        }
        const overflow = count > rowsFrom(hwnd, 0) || list.top > 0;
        setBar(SB_VERT, overflow ? count - 1 : 0, overflow ? rowsFrom(hwnd, list.top) : 0, list.top);
        if (list.hasHorizontal) {
            const wide = list.extent > width;
            list.scrollX = wide ? Math.max(0, Math.min(list.scrollX, list.extent - width)) : 0;
            setBar(SB_HORZ, wide ? list.extent - 1 : 0, wide ? width : 0, list.scrollX);
        }
    }
    function scrollTo(hwnd, top) {
        const list = stateOf(hwnd);
        const clamped = Math.max(0, Math.min(top, maxTop(hwnd)));
        if (clamped === list.top) return;
        list.top = clamped;
        updateScrollBars(hwnd);
        changed(hwnd);
    }
    // Keeps an item in view (keyboard selection, drag selection).
    function ensureVisible(hwnd, index) {
        const list = stateOf(hwnd);
        if (index < 0 || index >= list.items.length) return;
        if (multicolumn(hwnd)) {
            const rows = rowsPerColumn(hwnd), columns = visibleColumns(hwnd);
            const column = Math.floor(index / rows), first = Math.floor(list.top / rows);
            if (column < first) scrollTo(hwnd, column * rows);
            else if (column >= first + columns) scrollTo(hwnd, (column - columns + 1) * rows);
            return;
        }
        if (index < list.top) scrollTo(hwnd, index);
        else {
            let top = list.top;
            while (index >= top + rowsFrom(hwnd, top)) top++;
            scrollTo(hwnd, top);
        }
    }

    // ------------------------------------------------------------------ paint
    function paint(hwnd, hdc) {
        const list = stateOf(hwnd);
        const [width, height] = clientSize(hwnd);
        const parent = parentOf(hwnd), enabled = windows.isWindowEnabled(hwnd);
        withFrame(frame => {
            const brush = (parent && send(parent, WM_CTLCOLORLISTBOX, hdc, hwnd)) || call("user32!GetSysColorBrush", COLOR_WINDOW);
            call("user32!FillRect", hdc, writeRect(frame, [0, 0, width, height]), brush);
            const textColor = call("gdi32!GetTextColor", hdc), backColor = call("gdi32!GetBkColor", hdc);
            if (list.font) call("gdi32!SelectObject", hdc, list.font);
            for (let index = list.top; index < list.items.length; index++) {
                const rect = itemRect(hwnd, index);
                if (rect[0] >= width || rect[1] >= height) { if (!multicolumn(hwnd) || rect[0] >= width) break; continue; }
                const item = list.items[index];
                const focusHere = list.focused && index === list.caret;
                if (ownerDrawn(hwnd)) {
                    // DRAWITEMSTRUCT { CtlType, CtlID, itemID, itemAction, itemState, hwndItem, hDC, rcItem, itemData }.
                    const itemState = (item.selected ? 0x1 : 0) | (focusHere ? 0x10 : 0) | (enabled ? 0 : 0x4);
                    [2, idOf(hwnd), index, 1, itemState, hwnd, hdc, ...rect, item.data].forEach((v, i) => view().setInt32(frame + 16 + 4 * i, v, true));
                    send(parent, WM_DRAWITEM, idOf(hwnd), frame + 16);
                    continue;
                }
                const selected = item.selected && !(style(hwnd) & LBS_NOSEL);
                call("gdi32!SetBkColor", hdc, selected ? call("user32!GetSysColor", COLOR_HIGHLIGHT) : backColor);
                call("gdi32!SetTextColor", hdc, selected ? call("user32!GetSysColor", COLOR_HIGHLIGHTTEXT)
                    : enabled ? textColor : call("user32!GetSysColor", COLOR_GRAYTEXT));
                const text = writeString(frame + 128, item.text);
                if (style(hwnd) & LBS_USETABSTOPS && item.text.includes("\t")) {
                    // TabbedTextOutW with the list's tab stops (dialog units, LB_SETTABSTOPS) over the item's background.
                    call("user32!FillRect", hdc, writeRect(frame + 32, rect), selected ? call("user32!GetSysColorBrush", COLOR_HIGHLIGHT) : brush);
                    const previousMode = call("gdi32!SetBkMode", hdc, 1);
                    // Dialog units to pixels with the font's average character width (four dialog units a character);
                    // TO RECORD: Windows uses GdiGetCharDimensions' average, which can differ from tmAveCharWidth.
                    const average = withFrame(metrics => { call("gdi32!GetTextMetricsW", hdc, metrics); return view().getInt32(metrics + 20, true); });
                    const stops = (list.tabStops ?? [32]).map(stop => Math.trunc(stop * average / 4));
                    stops.forEach((v, i) => view().setInt32(frame + 64 + 4 * i, v, true));
                    call("user32!TabbedTextOutW", hdc, rect[0] + 1, rect[1], text, item.text.length, stops.length, stops.length ? frame + 64 : 0, rect[0]);
                    call("gdi32!SetBkMode", hdc, previousMode);
                } else call("gdi32!ExtTextOutW", hdc, rect[0] + 1, rect[1], ETO_OPAQUE | ETO_CLIPPED, writeRect(frame + 32, rect), text, item.text.length, 0);
                if (focusHere && multiple(hwnd)) call("user32!DrawFocusRect", hdc, writeRect(frame + 32, rect));
            }
            call("gdi32!SetTextColor", hdc, textColor);
            call("gdi32!SetBkColor", hdc, backColor);
        });
    }

    // ------------------------------------------------------------------ selection
    function setCaret(hwnd, index) {
        stateOf(hwnd).caret = index;
        ensureVisible(hwnd, index);
        changed(hwnd);
    }
    // Selects only `index` (single and extended lists), toggles it, or selects the range from the anchor;
    // returns whether the selection changed.
    function choose(hwnd, index, { toggle = false, range = false, keepOthers = false } = {}) {
        const list = stateOf(hwnd);
        if (index < 0 || index >= list.items.length) return false;
        const before = list.items.map(item => item.selected);
        if (style(hwnd) & LBS_MULTIPLESEL) {
            if (toggle) list.items[index].selected = !list.items[index].selected;
        } else if (extended(hwnd) && range) {
            const anchor = list.anchor < 0 ? index : list.anchor;
            const [low, high] = [Math.min(anchor, index), Math.max(anchor, index)];
            list.items.forEach((item, i) => { if (i >= low && i <= high) item.selected = true; else if (!keepOthers) item.selected = false; });
        } else if (extended(hwnd) && toggle) {
            list.items[index].selected = !list.items[index].selected;
            list.anchor = index;
        } else {
            list.items.forEach((item, i) => { item.selected = i === index; });
            list.anchor = index;
        }
        setCaret(hwnd, index);
        return list.items.some((item, i) => item.selected !== before[i]);
    }
    const selectedIndex = list => list.items.findIndex(item => item.selected);

    // ------------------------------------------------------------------ items
    function compare(hwnd, a, b, indexA, indexB) {
        if (hasStrings(hwnd)) return a.text.localeCompare(b.text, "en-US", { sensitivity: "accent" });
        // COMPAREITEMSTRUCT { CtlType ODT_LISTBOX, CtlID, hwndItem, itemID1, itemData1, itemID2, itemData2, dwLocaleId }.
        const parent = parentOf(hwnd);
        return withFrame(frame => {
            [2, idOf(hwnd), hwnd, indexA, a.data, indexB, b.data, stateOf(hwnd).locale].forEach((v, i) => view().setInt32(frame + 4 * i, v, true));
            return send(parent, WM_COMPAREITEM, idOf(hwnd), frame) | 0;
        });
    }
    function insert(hwnd, index, value, sorted) {
        const list = stateOf(hwnd);
        const item = hasStrings(hwnd) ? { text: readString(value), data: 0, selected: false } : { text: "", data: value | 0, selected: false };
        let at;
        if (sorted) {
            // After every item that does not sort after it.
            at = 0;
            while (at < list.items.length && compare(hwnd, list.items[at], item, at, -1) <= 0) at++;
        } else at = index < 0 || index > list.items.length ? list.items.length : index;
        list.items.splice(at, 0, item);
        if (variable(hwnd)) item.height = measure(hwnd, at, item.data, fontHeight(hwnd));
        if (list.caret >= at) list.caret++;
        if (list.anchor >= at) list.anchor++;
        updateScrollBars(hwnd);
        changed(hwnd);
        return at;
    }
    function remove(hwnd, index) {
        const list = stateOf(hwnd), [item] = list.items.splice(index, 1);
        if (ownerDrawn(hwnd) && !hasStrings(hwnd) && parentOf(hwnd)) {
            // DELETEITEMSTRUCT { CtlType, CtlID, itemID, hwndItem, itemData }.
            withFrame(frame => {
                [2, idOf(hwnd), index, hwnd, item.data].forEach((v, i) => view().setInt32(frame + 4 * i, v, true));
                send(parentOf(hwnd), WM_DELETEITEM, idOf(hwnd), frame);
            });
        }
        if (list.caret > index || list.caret >= list.items.length) list.caret--;
        if (list.anchor > index || list.anchor >= list.items.length) list.anchor--;
    }

    function find(hwnd, start, text, exact) {
        const list = stateOf(hwnd), wanted = text.toLowerCase();
        for (let step = 1; step <= list.items.length; step++) {
            const index = (start + step + list.items.length) % list.items.length;
            const candidate = list.items[index].text.toLowerCase();
            if (exact ? candidate === wanted : candidate.startsWith(wanted)) return index;
        }
        return LB_ERR;
    }

    // ------------------------------------------------------------------ input
    function navigate(hwnd, key) {
        const list = stateOf(hwnd), count = list.items.length;
        if (!count) return;
        const shift = extended(hwnd) && isKeyDown(VK.SHIFT), control = extended(hwnd) && isKeyDown(VK.CONTROL);
        const caret = list.caret < 0 ? 0 : list.caret;
        if (key === VK.SPACE) {
            if (style(hwnd) & LBS_MULTIPLESEL || control) { if (choose(hwnd, caret, { toggle: true })) notify(hwnd, LBN_SELCHANGE); }
            else if (extended(hwnd) && choose(hwnd, caret, { range: shift })) notify(hwnd, LBN_SELCHANGE);
            return;
        }
        const rows = multicolumn(hwnd) ? rowsPerColumn(hwnd) : 1;
        const page = multicolumn(hwnd) ? rowsPerColumn(hwnd) * visibleColumns(hwnd) : Math.max(1, rowsFrom(hwnd, list.top) - 1);
        const target = { [VK.UP]: caret - 1, [VK.DOWN]: caret + 1, [VK.LEFT]: caret - rows, [VK.RIGHT]: caret + rows,
            [VK.PRIOR]: caret - page, [VK.NEXT]: caret + page, [VK.HOME]: 0, [VK.END]: count - 1 }[key];
        if (target === undefined) return;
        const index = Math.max(0, Math.min(count - 1, target));
        if (style(hwnd) & LBS_MULTIPLESEL || control) { setCaret(hwnd, index); return; }
        if (choose(hwnd, index, { range: shift })) notify(hwnd, LBN_SELCHANGE);
    }

    function buttonDown(hwnd, x, y, keys, double) {
        const list = stateOf(hwnd);
        if (windows.getFocus?.() !== hwnd) call("user32!SetFocus", hwnd);
        const index = itemAt(hwnd, x, y);
        if (double) { if (index >= 0) notify(hwnd, LBN_DBLCLK); return; }
        if (index < 0) return;
        let selectionChanged;
        if (style(hwnd) & LBS_MULTIPLESEL) selectionChanged = choose(hwnd, index, { toggle: true });
        else if (extended(hwnd)) selectionChanged = choose(hwnd, index, { range: (keys & MK_SHIFT) !== 0,
            toggle: (keys & MK_CONTROL) !== 0 && !(keys & MK_SHIFT), keepOthers: (keys & MK_CONTROL) !== 0 });
        else selectionChanged = choose(hwnd, index);
        if (selectionChanged) notify(hwnd, LBN_SELCHANGE);
        // Dragging selects as the pointer moves (not in a multiple-selection list, where each click toggles).
        if (!(style(hwnd) & LBS_MULTIPLESEL)) {
            list.dragging = true;
            list.dragKeys = keys;
            call("user32!SetCapture", hwnd);
        }
    }
    function dragTo(hwnd, x, y) {
        const list = stateOf(hwnd), [width, height] = clientSize(hwnd);
        list.dragPoint = [x, y];
        const outside = y < 0 || y >= height || (multicolumn(hwnd) && (x < 0 || x >= width));
        if (outside) call("user32!SetTimer", hwnd, dragTimer, 50, 0);
        else call("user32!KillTimer", hwnd, dragTimer);
        const index = itemAt(hwnd, x, y, true);
        if (index < 0 || index === list.caret) return;
        const range = extended(hwnd);
        if (choose(hwnd, index, { range, keepOthers: range && (list.dragKeys & MK_CONTROL) !== 0 })) notify(hwnd, LBN_SELCHANGE);
    }
    function endDrag(hwnd) {
        const list = stateOf(hwnd);
        if (!list.dragging) return;
        list.dragging = false;
        call("user32!KillTimer", hwnd, dragTimer);
        if (call("user32!GetCapture") === (hwnd >>> 0)) call("user32!ReleaseCapture");
    }

    // ------------------------------------------------------------------ procedure
    function procedure(hwnd, message, wparam, lparam) {
        const list = stateOf(hwnd);
        const count = list.items.length;
        const valid = index => index >= 0 && index < count;
        switch (message) {
            case WM_NCCREATE:
                // The scroll bars show only when needed: a new list has no items, so WS_VSCROLL and WS_HSCROLL are
                // cleared before the non-client area is calculated, as ShowScrollBar(FALSE) would clear them, and
                // SetScrollInfo shows them again when the items need them.
                if (style(hwnd) & LBS_NODATA) throw failList("LBS_NODATA (a list without item data) is not implemented");
                list.hasHorizontal = (style(hwnd) & WS_HSCROLL) !== 0;
                windows.setWindowStyle(hwnd, style(hwnd) & ~(WS_VSCROLL | WS_HSCROLL));
                break;
            case WM_SIZE: updateScrollBars(hwnd); break;
            case WM_ERASEBKGND: return 1;
            case WM_PAINT: return paintWindow(hwnd, hdc => paint(hwnd, hdc));
            case WM_PRINTCLIENT: paint(hwnd, wparam); return 0;
            case WM_ENABLE: changed(hwnd); return 0;
            case WM_SETFONT: list.font = wparam >>> 0; list.itemHeight = 0; updateScrollBars(hwnd); if (lparam) changed(hwnd); return 0;
            case WM_GETFONT: return list.font;
            case WM_GETDLGCODE: return 0x0001 | 0x0080; // DLGC_WANTARROWS | DLGC_WANTCHARS
            case WM_SETFOCUS:
                list.focused = true;
                if (list.caret < 0 && count) list.caret = Math.max(0, selectedIndex(list));
                changed(hwnd); notify(hwnd, LBN_SETFOCUS);
                return 0;
            case WM_KILLFOCUS: list.focused = false; endDrag(hwnd); changed(hwnd); notify(hwnd, LBN_KILLFOCUS); return 0;
            case WM_LBUTTONDOWN: case WM_LBUTTONDBLCLK:
                buttonDown(hwnd, lparam << 16 >> 16, lparam >> 16, wparam & 0xffff, message === WM_LBUTTONDBLCLK);
                return 0;
            case WM_MOUSEMOVE: if (list.dragging) dragTo(hwnd, lparam << 16 >> 16, lparam >> 16); return 0;
            case WM_LBUTTONUP: endDrag(hwnd); return 0;
            case WM_CAPTURECHANGED:
                if (list.dragging && (lparam >>> 0) !== (hwnd >>> 0)) { list.dragging = false; call("user32!KillTimer", hwnd, dragTimer); }
                return 0;
            case WM_TIMER:
                if (wparam === dragTimer) {
                    if (!list.dragging || !list.dragPoint) { call("user32!KillTimer", hwnd, dragTimer); return 0; }
                    // Auto-scroll toward the pointer, a row (or column) a tick, selecting what comes into view.
                    const [x, y] = list.dragPoint, [width, height] = clientSize(hwnd);
                    if (multicolumn(hwnd)) { const rows = rowsPerColumn(hwnd); if (x < 0) scrollTo(hwnd, list.top - rows); else if (x >= width) scrollTo(hwnd, list.top + rows); }
                    else if (y < 0) scrollTo(hwnd, list.top - 1);
                    else if (y >= height) scrollTo(hwnd, list.top + 1);
                    dragTo(hwnd, x, y);
                    return 0;
                }
                break;
            case WM_KEYDOWN: {
                const key = wparam & 0xffff;
                if (style(hwnd) & LBS_WANTKEYBOARDINPUT) {
                    // WM_VKEYTOITEM: the parent handles the key (-2), names the item to act on (>= 0) or lets the list (-1).
                    const parent = parentOf(hwnd);
                    const answer = parent ? send(parent, WM_VKEYTOITEM, ((key & 0xffff) | ((list.caret & 0xffff) << 16)) >>> 0, hwnd) | 0 : -1;
                    if (answer === -2) return 0;
                    if (answer >= 0) { if (valid(answer) && choose(hwnd, answer)) notify(hwnd, LBN_SELCHANGE); return 0; }
                }
                navigate(hwnd, key);
                return 0;
            }
            case WM_CHAR: {
                // A typed character selects the next item starting with it.
                const char = String.fromCharCode(wparam & 0xffff);
                if (char < " " || !count) return 0;
                if (!hasStrings(hwnd)) throw failList("WM_CHARTOITEM (typing in an owner-drawn list without strings) is not implemented");
                const index = find(hwnd, list.caret, char, false);
                if (index >= 0 && choose(hwnd, index)) notify(hwnd, LBN_SELCHANGE);
                return 0;
            }
            case WM_NCDESTROY: lists.delete(hwnd >>> 0); break;
            case WM_VSCROLL: case WM_HSCROLL: {
                // The list's own bars: SB_LINEUP/DOWN, SB_PAGEUP/DOWN, SB_THUMBTRACK/POSITION, SB_TOP/BOTTOM.
                const code = wparam & 0xffff, position = wparam >>> 16;
                if (message === WM_HSCROLL && !multicolumn(hwnd)) {
                    const width = clientSize(hwnd)[0], step = Math.max(1, Math.floor(width / 10));
                    const target = { 0: list.scrollX - step, 1: list.scrollX + step, 2: list.scrollX - width, 3: list.scrollX + width,
                        4: position, 5: position, 6: 0, 7: list.extent }[code];
                    if (target !== undefined) { list.scrollX = Math.max(0, Math.min(target, Math.max(0, list.extent - width))); updateScrollBars(hwnd); changed(hwnd); }
                    return 0;
                }
                const unit = multicolumn(hwnd) ? rowsPerColumn(hwnd) : 1;
                const pageUnits = multicolumn(hwnd) ? visibleColumns(hwnd) : rowsFrom(hwnd, list.top);
                const first = Math.floor(list.top / unit);
                const target = { 0: first - 1, 1: first + 1, 2: first - pageUnits, 3: first + pageUnits, 4: position, 5: position, 6: 0, 7: count }[code];
                if (target !== undefined) scrollTo(hwnd, target * unit);
                return 0;
            }
            case WM_MOUSEWHEEL: { // SPI_GETWHEELSCROLLLINES rows (a column in a multicolumn list) per notch, at most a page
                const notches = Math.trunc((wparam >> 16) / 120);
                const lines = withFrame(frame => { call("user32!SystemParametersInfoW", 0x68, 0, frame, 0); return view().getUint32(frame, true); });
                if (multicolumn(hwnd)) scrollTo(hwnd, list.top - notches * rowsPerColumn(hwnd));
                else scrollTo(hwnd, list.top - notches * Math.min(lines, Math.max(1, rowsFrom(hwnd, list.top) - 1)));
                return 0;
            }

            case LB.ADDSTRING: return insert(hwnd, -1, lparam, (style(hwnd) & LBS_SORT) !== 0);
            case LB.INSERTSTRING: return insert(hwnd, wparam | 0, lparam, false);
            case LB.DELETESTRING: {
                const index = wparam | 0;
                if (!valid(index)) return LB_ERR;
                remove(hwnd, index);
                updateScrollBars(hwnd);
                changed(hwnd);
                return list.items.length;
            }
            case LB.RESETCONTENT:
                while (list.items.length) remove(hwnd, list.items.length - 1);
                list.top = 0; list.caret = -1; list.anchor = -1; list.scrollX = 0;
                updateScrollBars(hwnd); changed(hwnd);
                return 0;
            case LB.INITSTORAGE: return count;
            case LB.SETCOUNT: throw failList("LB_SETCOUNT (LBS_NODATA lists) is not implemented");
            case LB.GETCOUNT: return count;
            case LB.GETTEXTLEN: return valid(wparam | 0) ? (hasStrings(hwnd) ? list.items[wparam | 0].text.length : 4) : LB_ERR;
            case LB.GETTEXT: {
                const index = wparam | 0;
                if (!valid(index)) return LB_ERR;
                if (!hasStrings(hwnd)) { view().setInt32(lparam >>> 0, list.items[index].data, true); return 4; }
                writeString(lparam >>> 0, list.items[index].text);
                return list.items[index].text.length;
            }
            case LB.GETITEMDATA: return valid(wparam | 0) ? list.items[wparam | 0].data : LB_ERR;
            case LB.SETITEMDATA: {
                if ((wparam | 0) === -1) { for (const item of list.items) item.data = lparam | 0; return 0; }
                if (!valid(wparam | 0)) return LB_ERR;
                list.items[wparam | 0].data = lparam | 0;
                return 0;
            }
            case LB.SETCURSEL: {
                if (multiple(hwnd)) return LB_ERR;
                const index = wparam | 0;
                for (const item of list.items) item.selected = false;
                if (valid(index)) { list.items[index].selected = true; list.caret = index; list.anchor = index; ensureVisible(hwnd, index); }
                changed(hwnd);
                return valid(index) ? index : LB_ERR;
            }
            case LB.GETCURSEL: return multiple(hwnd) ? list.caret : selectedIndex(list);
            case LB.SELECTSTRING: {
                if (multiple(hwnd) || !count) return LB_ERR;
                const index = find(hwnd, wparam | 0, readString(lparam), false);
                if (index >= 0) { list.items.forEach((item, i) => { item.selected = i === index; }); list.caret = index; ensureVisible(hwnd, index); changed(hwnd); }
                return index;
            }
            case LB.SETSEL: {
                if (!multiple(hwnd)) return LB_ERR;
                const index = lparam | 0;
                if (index === -1) for (const item of list.items) item.selected = wparam !== 0;
                else if (valid(index)) { list.items[index].selected = wparam !== 0; if (wparam) { list.caret = index; list.anchor = index; } }
                else return LB_ERR;
                changed(hwnd);
                return 0;
            }
            case LB.SELITEMRANGE: case LB.SELITEMRANGEEX: {
                if (!multiple(hwnd)) return LB_ERR;
                let first, last, on;
                if (message === LB.SELITEMRANGE) { first = lparam & 0xffff; last = lparam >>> 16; on = wparam !== 0; }
                else { first = wparam | 0; last = lparam | 0; on = first <= last; if (!on) [first, last] = [last, first]; }
                for (let i = Math.max(0, first); i <= Math.min(count - 1, last); i++) list.items[i].selected = on;
                changed(hwnd);
                return 0;
            }
            case LB.GETSEL: return valid(wparam | 0) ? (list.items[wparam | 0].selected ? 1 : 0) : LB_ERR;
            case LB.GETSELCOUNT: return multiple(hwnd) ? list.items.filter(item => item.selected).length : LB_ERR;
            case LB.GETSELITEMS: {
                if (!multiple(hwnd)) return LB_ERR;
                const selected = list.items.map((item, index) => item.selected ? index : -1).filter(index => index >= 0).slice(0, wparam | 0);
                selected.forEach((index, i) => view().setInt32((lparam >>> 0) + 4 * i, index, true));
                return selected.length;
            }
            case LB.GETTOPINDEX: return list.top;
            case LB.SETTOPINDEX: {
                if (!valid(wparam | 0) && count) return LB_ERR;
                const rows = multicolumn(hwnd) ? rowsPerColumn(hwnd) : 1;
                scrollTo(hwnd, Math.floor((wparam | 0) / rows) * rows);
                return 0;
            }
            case LB.SETANCHORINDEX: if (!valid(wparam | 0)) return LB_ERR; list.anchor = wparam | 0; return 0;
            case LB.GETANCHORINDEX: return list.anchor;
            case LB.SETCARETINDEX: if (!valid(wparam | 0)) return LB_ERR; list.caret = wparam | 0; if (!lparam) ensureVisible(hwnd, list.caret); changed(hwnd); return 0;
            case LB.GETCARETINDEX: return list.caret;
            case LB.SETITEMHEIGHT: {
                const height = lparam & 0xffff;
                if (height > 255) return LB_ERR;
                if (variable(hwnd)) { if (!valid(wparam | 0)) return LB_ERR; list.items[wparam | 0].height = height; }
                else list.itemHeight = height;
                updateScrollBars(hwnd); changed(hwnd);
                return 0;
            }
            case LB.GETITEMHEIGHT: return variable(hwnd) ? (valid(wparam | 0) ? heightOf(hwnd, wparam | 0) : LB_ERR) : itemHeight(hwnd);
            case LB.GETITEMRECT: {
                const index = wparam | 0;
                if (!valid(index) && !(index === 0 && count === 0)) return LB_ERR;
                writeRect(lparam >>> 0, itemRect(hwnd, index));
                return 1;
            }
            case LB.ITEMFROMPOINT: {
                const x = lparam << 16 >> 16, y = lparam >> 16, [width, height] = clientSize(hwnd);
                const found = itemAt(hwnd, x, y, true);
                const outside = itemAt(hwnd, x, y) < 0 || x < 0 || y < 0 || x >= width || y >= height;
                return ((Math.max(0, found) & 0xffff) | ((outside ? 1 : 0) << 16)) >>> 0;
            }
            case LB.FINDSTRING: case LB.FINDSTRINGEXACT:
                if (!count) return LB_ERR;
                return find(hwnd, wparam | 0, readString(lparam), message === LB.FINDSTRINGEXACT);
            case LB.SETHORIZONTALEXTENT: list.extent = wparam | 0; updateScrollBars(hwnd); changed(hwnd); return 0;
            case LB.GETHORIZONTALEXTENT: return list.extent;
            case LB.SETCOLUMNWIDTH: list.columnWidth = Math.max(1, wparam | 0); updateScrollBars(hwnd); changed(hwnd); return 0;
            case LB.SETTABSTOPS:
                // Tab stops in dialog units, kept as given (TabbedTextOutW receives them).
                list.tabStops = wparam === 0 ? null : Array.from({ length: wparam >>> 0 }, (_, i) => view().getInt32((lparam >>> 0) + 4 * i, true));
                changed(hwnd);
                return 1;
            // The locale sorting uses; it starts as the thread locale (en-US, as the hosts model it).
            case LB.SETLOCALE: { const previous = list.locale; list.locale = wparam >>> 0; return previous; }
            case LB.GETLOCALE: return list.locale;
            case LB.GETLISTBOXINFO: return multicolumn(hwnd) ? rowsPerColumn(hwnd) : 0;
            case LB.DIR: case LB.ADDFILE: throw failList("LB_DIR and LB_ADDFILE (file listings) are not implemented");
        }
        if (message >= 0x180 && message <= 0x1b2) throw failList("list box message 0x" + message.toString(16) + " is not implemented");
        return defWindowProc(hwnd, message, wparam, lparam);
    }

    // Class fields, TO RECORD: CS_GLOBALCLASS | CS_PARENTDC | CS_DBLCLKS, one pointer of window extra
    // bytes, the arrow cursor, no background brush (Wine's).
    return { name: "ListBox", style: 0x4000 | 0x0080 | 0x0008, extraBytes: 4, cursor, procedure };
}
