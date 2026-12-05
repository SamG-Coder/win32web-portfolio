// Win32Web: comctl32's tab control, the SysTabControl32 system class (WinForms' TabControl).
//
// Documented behaviour (Microsoft's tab control reference) with Wine's tab.c for what the reference leaves
// open; the geometry is not yet recorded against a Windows oracle except where noted (TO RECORD):
//   - Items: TCITEMW { mask, dwState, dwStateMask, pszText, cchTextMax, iImage, lParam } with TCIF_TEXT,
//     TCIF_IMAGE, TCIF_PARAM and TCIF_STATE (TCIS_BUTTONPRESSED, TCIS_HIGHLIGHTED); TCM_SETITEMEXTRA widens
//     the application data from lParam's 4 bytes to cbExtra. The first item inserted becomes the selection;
//     deleting the selected item leaves none, deleting one before it moves it down.
//   - Sizes (Wine's TAB_SetItemBounds): the padding is (6, 3) (TCM_SETPADDING). A tab is the font's (or the
//     icon's, if taller) height plus the vertical padding high (twice it with TCS_BUTTONS; TCM_SETITEMSIZE's
//     height when given; the {4, 22} display rectangle WinForms reports for Segoe UI 9 is recorded). It is
//     its text's width plus the icon's width plus the horizontal padding (when the image list is set) plus
//     twice the horizontal padding wide, at least the minimum tab width (TCM_SETMINTABWIDTH; by default 54
//     less twice the amount the horizontal padding is under 6); TCS_FIXEDWIDTH tabs are TCM_SETITEMSIZE's
//     width (96 until set). Buttons are 3 pixels apart (TCS_FLATBUTTONS: 11).
//   - Rows: one, or with TCS_MULTILINE / TCS_VERTICAL as many as needed, wrapping where a tab would end past
//     the client's length less 4. With more than one row and without TCS_RAGGEDRIGHT, the tabs are spread
//     evenly over the rows (the extra ones in the first rows; for TCS_VERTICAL in the last) and each row is
//     stretched to the client's length less 4. Without TCS_BUTTONS the selected tab's row moves next to the
//     display area. Rows count from the outside: TCS_BOTTOM puts them along the bottom, TCS_VERTICAL along
//     the left (TCS_RIGHT with it: the right), the first tab at the top.
//   - One row too long (no TCS_MULTILINE): the tabs scroll. Windows shows an msctls_updown32 child (UDS_HORZ,
//     2 x SM_CXHSCROLL by SM_CYHSCROLL, at the right end of the tab row); this host has no up-down class, so
//     the control draws the two arrows itself in that place (themed: the Spin theme's horizontal arrows;
//     classic: DrawFrameControl(DFC_SCROLL)) and a press on one scrolls by a tab, repeating while held (400 ms,
//     then every 100 ms: TO RECORD). Selecting a tab scrolls it into view.
//   - Paint (themed): the parent's background behind the tabs, the pane (TABP_PANE), the unselected tabs
//     (TABP_TABITEM, TABP_TABITEMLEFTEDGE for the first of a row) normal, hot or disabled, then the selected
//     tab (TABP_TOPTABITEM / TABP_TOPTABITEMLEFTEDGE, TIS_SELECTED) grown 2 pixels to each side and away from
//     the pane, 1 over the pane's edge. The theme draws tabs along the top only: bottom tabs are its tabs
//     flipped top to bottom, left and right ones turned a quarter (as comctl32 v6 mirrors them; TO RECORD).
//     Labels are centred in COLOR_BTNTEXT, an icon (ImageList_Draw) before the text; left and right tabs'
//     text runs up and down (Windows draws it in a font turned 90 degrees; here the label is drawn level in
//     a buffer and the buffer turned, which differs only in glyph hinting: TO RECORD).
//   - Paint (classic, and TCS_BUTTONS in both looks): see paintClassic. TCS_OWNERDRAWFIXED: the control draws
//     each tab's shape and sends WM_DRAWITEM (ODT_TAB) for its inside.
//   - The user: a press on another tab sends TCN_SELCHANGING (a non-zero answer keeps the selection),
//     selects it and sends TCN_SELCHANGE (TCS_BUTTONS | TCS_MULTISELECT: with Ctrl, toggles the button's
//     TCIS_BUTTONPRESSED instead); a release sends NM_CLICK, a right release NM_RCLICK. Keys send TCN_KEYDOWN;
//     Left/Right (Up/Down with TCS_VERTICAL) select the neighbouring tab the same way (TCS_BUTTONS: move the
//     focus, Space or Enter selects it). Ctrl+Tab is the application's (property sheets, WinForms). A press
//     focuses the control unless TCS_FOCUSNEVER. All notifications are WM_NOTIFY to the parent.
//   - Tooltips (TCS_TOOLTIPS): a tooltips_class32 (NM_TOOLTIPSCREATED) with a tool per tab, its text asked for
//     with TTN_GETDISPINFOW, which the control passes on to its parent. Windows makes it at WM_CREATE; here
//     it is made when first needed (TCM_GETTOOLTIPS or the mouse over a tab; TO RECORD the timing).
//   - Without WM_SETFONT the tabs use the DC's default font, the System font (Wine).
// Not implemented, so diagnosed: TCS_SCROLLOPPOSITE, TCS_EX_REGISTERDROP and item text callbacks.

const WM_CREATE = 0x0001, WM_DESTROY = 0x0002, WM_SIZE = 0x0005, WM_SETFOCUS = 0x0007, WM_KILLFOCUS = 0x0008,
    WM_ENABLE = 0x000a, WM_PAINT = 0x000f, WM_ERASEBKGND = 0x0014, WM_SETFONT = 0x0030, WM_GETFONT = 0x0031,
    WM_DRAWITEM = 0x002b, WM_NOTIFY = 0x004e, WM_STYLECHANGED = 0x007d, WM_NCDESTROY = 0x0082, WM_GETDLGCODE = 0x0087,
    WM_KEYDOWN = 0x0100, WM_TIMER = 0x0113, WM_MOUSEMOVE = 0x0200, WM_LBUTTONDOWN = 0x0201, WM_LBUTTONUP = 0x0202,
    WM_LBUTTONDBLCLK = 0x0203, WM_RBUTTONDOWN = 0x0204, WM_RBUTTONUP = 0x0205, WM_MBUTTONDOWN = 0x0207,
    WM_CAPTURECHANGED = 0x0215, WM_MOUSELEAVE = 0x02a3, WM_PRINTCLIENT = 0x0318, WM_QUERYUISTATE = 0x0129;
const TCM = { GETIMAGELIST: 0x1302, SETIMAGELIST: 0x1303, GETITEMCOUNT: 0x1304, DELETEITEM: 0x1308, DELETEALLITEMS: 0x1309,
    GETITEMRECT: 0x130a, GETCURSEL: 0x130b, SETCURSEL: 0x130c, HITTEST: 0x130d, SETITEMEXTRA: 0x130e, ADJUSTRECT: 0x1328,
    SETITEMSIZE: 0x1329, REMOVEIMAGE: 0x132a, SETPADDING: 0x132b, GETROWCOUNT: 0x132c, GETTOOLTIPS: 0x132d,
    SETTOOLTIPS: 0x132e, GETCURFOCUS: 0x132f, SETCURFOCUS: 0x1330, SETMINTABWIDTH: 0x1331, DESELECTALL: 0x1332,
    HIGHLIGHTITEM: 0x1333, SETEXTENDEDSTYLE: 0x1334, GETEXTENDEDSTYLE: 0x1335, GETITEMW: 0x133c, SETITEMW: 0x133d,
    INSERTITEMW: 0x133e };
const CCM_SETUNICODEFORMAT = 0x2005, CCM_GETUNICODEFORMAT = 0x2006, CCM_SETVERSION = 0x2007, CCM_GETVERSION = 0x2008;
const TCIF_TEXT = 0x1, TCIF_IMAGE = 0x2, TCIF_PARAM = 0x8, TCIF_STATE = 0x10;
const TCIS_BUTTONPRESSED = 0x1, TCIS_HIGHLIGHTED = 0x2;
const TCS_SCROLLOPPOSITE = 0x1, TCS_BOTTOM = 0x2, TCS_MULTISELECT = 0x4, TCS_FLATBUTTONS = 0x8, TCS_FORCEICONLEFT = 0x10,
    TCS_FORCELABELLEFT = 0x20, TCS_HOTTRACK = 0x40, TCS_VERTICAL = 0x80, TCS_BUTTONS = 0x100, TCS_MULTILINE = 0x200,
    TCS_FIXEDWIDTH = 0x400, TCS_RAGGEDRIGHT = 0x800, TCS_OWNERDRAWFIXED = 0x2000, TCS_TOOLTIPS = 0x4000,
    TCS_FOCUSNEVER = 0x8000;
const TCS_EX_FLATSEPARATORS = 0x1, TCS_EX_REGISTERDROP = 0x2;
const TCN_KEYDOWN = -550, TCN_SELCHANGE = -551, TCN_SELCHANGING = -552, TCN_FOCUSCHANGE = -554;
const NM_CLICK = -2, NM_RCLICK = -5, NM_TOOLTIPSCREATED = -19, TTN_GETDISPINFOW = -530;
const TABP_TABITEM = 1, TABP_TABITEMLEFTEDGE = 2, TABP_TOPTABITEM = 5, TABP_TOPTABITEMLEFTEDGE = 6, TABP_PANE = 9;
const TIS_NORMAL = 1, TIS_HOT = 2, TIS_SELECTED = 3, TIS_DISABLED = 4;
const SPNP_UPHORZ = 3, SPNP_DOWNHORZ = 4, SPIN_NORMAL = 1, SPIN_HOT = 2, SPIN_PRESSED = 3, SPIN_DISABLED = 4;
const VK = { RETURN: 0x0d, CONTROL: 0x11, SPACE: 0x20, LEFT: 0x25, UP: 0x26, RIGHT: 0x27, DOWN: 0x28 };
const COLOR_HIGHLIGHT = 13, COLOR_HIGHLIGHTTEXT = 14, COLOR_BTNFACE = 15, COLOR_BTNSHADOW = 16, COLOR_GRAYTEXT = 17,
    COLOR_BTNTEXT = 18, COLOR_BTNHIGHLIGHT = 20, COLOR_3DDKSHADOW = 21, COLOR_3DLIGHT = 22;
const EDGE_RAISED = 0x5, EDGE_SUNKEN = 0xa, EDGE_ETCHED = 0x6, BF_LEFT = 0x1, BF_RECT = 0xf, BF_MIDDLE = 0x800, BF_SOFT = 0x1000;
const DFC_SCROLL = 3, DFCS_SCROLLLEFT = 0x2, DFCS_SCROLLRIGHT = 0x3, DFCS_INACTIVE = 0x100, DFCS_PUSHED = 0x200;
const UISF_HIDEFOCUS = 0x1, ODT_TAB = 101, ODA_DRAWENTIRE = 1, ODS_SELECTED = 0x1, ODS_FOCUS = 0x10;
const DT_LEFT = 0x0, DT_CENTER = 0x1, DT_VCENTER = 0x4, DT_SINGLELINE = 0x20, DT_NOPREFIX = 0x800, TRANSPARENT = 1;
const ILD_TRANSPARENT = 0x1, WS_POPUP = 0x80000000, LPSTR_TEXTCALLBACKW = 0xffffffff, TTF_TRANSPARENT = 0x100;
const TTM_ADDTOOLW = 0x432, TTM_DELTOOLW = 0x433, TTM_RELAYEVENT = 0x407;
// Wine's tab.c constants.
const selectedTabOffset = 2, borderAndPadding = 4, buttonSpacing = 3, flatButtonSpacing = 8, defaultMinTabWidth = 54,
    defaultPaddingX = 6, defaultFixedWidth = 96;
const scrollTimer = 1;

export function createTabControlClass(context) {
    const { windows, call, send, withFrame, view, writeString, writeRect, fail, defWindowProc, paintWindow,
        parentOf, idOf, style, clientSize, cursor, createWindow } = context;
    const tabs = new Map();
    const failTab = problem => fail("SysTabControl32", problem);
    const stateOf = hwnd => {
        let tab = tabs.get(hwnd >>> 0);
        if (!tab) tabs.set(hwnd >>> 0, tab = { items: [], selected: -1, focusItem: -1, font: 0, padding: [6, 3], itemSize: [0, 0],
            fixedWidth: (style(hwnd) & TCS_FIXEDWIDTH) ? defaultFixedWidth : 0, minTabWidth: -1, imageList: 0, hot: -1,
            focused: false, extraBytes: 4, exStyle: 0, firstVisible: 0, arrow: null, arrowHot: null, tooltip: 0,
            ownTooltip: 0, toolTipGone: false, tools: [] });
        return tab;
    };
    const changed = hwnd => { if (windows.isWindowVisible(hwnd)) windows.invalidateShownWindow(hwnd); };
    const pointOf = lparam => [lparam << 16 >> 16, lparam >> 16];
    const inside = ([l, t, r, b], x, y) => x >= l && x < r && y >= t && y < b;

    function notify(hwnd, code, fill, bytes = 12) {
        const parent = parentOf(hwnd);
        if (!parent) return 0;
        return withFrame(frame => {
            new Uint8Array(view().buffer, frame, bytes).fill(0);
            [hwnd, idOf(hwnd), code].forEach((v, i) => view().setInt32(frame + 4 * i, v, true)); // NMHDR
            fill?.(frame);
            return send(parent, WM_NOTIFY, idOf(hwnd), frame);
        });
    }

    function readText(at) {
        let text = "";
        if (at && at !== LPSTR_TEXTCALLBACKW) for (; ; at += 2) { const unit = view().getUint16(at, true); if (!unit) break; text += String.fromCharCode(unit); }
        return text;
    }
    // TCITEMW: mask, dwState, dwStateMask, pszText, cchTextMax, iImage, then cbExtra bytes of application data
    // (lParam's 4 by default).
    function readItem(hwnd, at, item) {
        const data = view(), mask = data.getUint32(at, true), tab = stateOf(hwnd);
        if (mask & TCIF_TEXT) {
            if (data.getUint32(at + 12, true) === LPSTR_TEXTCALLBACKW) throw failTab("item text callbacks (LPSTR_TEXTCALLBACKW) are not implemented");
            item.text = readText(data.getUint32(at + 12, true));
        }
        if (mask & TCIF_IMAGE) item.image = data.getInt32(at + 20, true);
        if (mask & TCIF_PARAM) item.extra = new Uint8Array(view().buffer.slice(at + 24, at + 24 + tab.extraBytes));
        if (mask & TCIF_STATE) { const stateMask = data.getUint32(at + 8, true); item.state = (item.state & ~stateMask) | (data.getUint32(at + 4, true) & stateMask); }
        return item;
    }
    function writeItem(hwnd, at, item) {
        const data = view(), mask = data.getUint32(at, true);
        if (mask & TCIF_TEXT) {
            const buffer = data.getUint32(at + 12, true), capacity = data.getInt32(at + 16, true);
            if (buffer && capacity > 0) writeString(buffer, item.text.slice(0, capacity - 1));
        }
        if (mask & TCIF_IMAGE) view().setInt32(at + 20, item.image, true);
        if (mask & TCIF_PARAM) new Uint8Array(view().buffer, at + 24, item.extra.length).set(item.extra);
        if (mask & TCIF_STATE) view().setUint32(at + 4, item.state & view().getUint32(at + 8, true), true);
    }
    const itemData = item => item.extra.length >= 4 ? new DataView(item.extra.buffer, item.extra.byteOffset).getUint32(0, true) : 0;
    const newItem = hwnd => ({ text: "", image: -1, state: 0, extra: new Uint8Array(stateOf(hwnd).extraBytes) });

    // ------------------------------------------------------------------ geometry
    // The tabs' font: WM_SETFONT's, else the stock SYSTEM_FONT (recorded, Windows 11 comctl32 v6 on a private desktop:
    // TCM_ADJUSTRECT of one item is 4,25,296,196 for 0,0,300,200 before any WM_SETFONT, as after WM_SETFONT(SYSTEM_FONT)).
    const fontOf = hwnd => stateOf(hwnd).font || call("gdi32!GetStockObject", 13); // SYSTEM_FONT
    function imageSize(handle) {
        if (!handle) return [0, 0];
        return withFrame(frame => call("comctl32!ImageList_GetIconSize", handle, frame, frame + 4)
            ? [view().getInt32(frame, true), view().getInt32(frame + 4, true)] : [0, 0]);
    }
    // The orientation the tabs face: "top", "bottom", "left" (TCS_VERTICAL) or "right" (TCS_VERTICAL | TCS_RIGHT).
    function orientationOf(s) {
        if (s & TCS_VERTICAL) return s & TCS_BOTTOM ? "right" : "left";
        return s & TCS_BOTTOM ? "bottom" : "top";
    }
    // Each tab's length along its row and its row (Wine's TAB_SetItemBounds), from the text measured in the font.
    function measureTabs(hwnd, s, length) {
        const tab = stateOf(hwnd), buttons = (s & TCS_BUTTONS) !== 0, [iconWidth, iconHeight] = imageSize(tab.imageList);
        const gap = buttons ? buttonSpacing + ((s & TCS_FLATBUTTONS) ? flatButtonSpacing : 0) : 0;
        return withFrame(frame => {
            const dc = call("gdi32!CreateCompatibleDC", 0);
            try {
                call("gdi32!SelectObject", dc, fontOf(hwnd));
                call("gdi32!GetTextMetricsW", dc, frame);
                const textHeight = view().getInt32(frame, true);
                const thickness = tab.itemSize[1] || Math.max(textHeight, iconHeight) + (buttons ? 2 : 1) * tab.padding[1];
                const iconSpace = tab.imageList ? iconWidth + ((s & TCS_FIXEDWIDTH) ? 4 : tab.padding[0]) : 0;
                const minimum = tab.minTabWidth < 0 ? defaultMinTabWidth - (defaultPaddingX - tab.padding[0]) * 2 : tab.minTabWidth;
                const wraps = (s & (TCS_MULTILINE | TCS_VERTICAL)) !== 0, limit = length - borderAndPadding;
                let left = 0, row = 0;
                const spans = tab.items.map(item => {
                    let width;
                    if (s & TCS_FIXEDWIDTH) width = Math.max(tab.fixedWidth, iconSpace);
                    else if (!item.text) width = minimum;
                    else {
                        call("gdi32!GetTextExtentPoint32W", dc, writeString(frame + 64, item.text), item.text.length, frame + 32);
                        width = Math.max(view().getInt32(frame + 32, true) + iconSpace + 2 * tab.padding[0], minimum);
                    }
                    if (wraps && left > 0 && left + width > limit) { row++; left = 0; }
                    const span = { left, right: left + width, row };
                    left = span.right + gap;
                    return span;
                });
                return { thickness, spans, rows: tab.items.length ? row + 1 : 0, gap };
            } finally {
                call("gdi32!DeleteDC", dc);
            }
        });
    }
    // More than one row without TCS_RAGGEDRIGHT: the tabs spread evenly over the rows, each row stretched to the
    // client's length less 4 (Wine's balancing and justifying).
    function balanceRows(s, spans, rows, length, gap) {
        if (rows < 2 || (s & TCS_RAGGEDRIGHT) || !(s & (TCS_MULTILINE | TCS_VERTICAL))) return;
        const perRow = Math.floor(spans.length / rows), extra = spans.length % rows, vertical = (s & TCS_VERTICAL) !== 0;
        let row = 0, count = 0, left = 0;
        for (const span of spans) {
            const capacity = vertical ? (row >= rows - extra ? perRow + 1 : perRow) : (row < extra ? perRow + 1 : perRow);
            if (count >= capacity) { row++; count = 0; left = 0; }
            const width = span.right - span.left;
            Object.assign(span, { left, right: left + width, row });
            left = span.right + gap;
            count++;
        }
        for (let r = 0; r < rows; r++) {
            const members = spans.filter(span => span.row === r);
            if (!members.length) continue;
            if (members.length === 1) { members[0].left = 0; members[0].right = length - borderAndPadding; continue; }
            const room = length - 2 * selectedTabOffset - members[members.length - 1].right;
            const share = Math.trunc(room / members.length), remainder = room % members.length;
            members.forEach((span, i) => { span.left += i * share; span.right += (i + 1) * share; });
            members[members.length - 1].right += remainder;
        }
    }
    // The whole layout: each tab's rectangle (before the selected tab's growth), the pane, the rows and the
    // scroll arrows (single-row overflow).
    function layout(hwnd) {
        const tab = stateOf(hwnd), s = style(hwnd), [width, height] = clientSize(hwnd);
        if (s & TCS_SCROLLOPPOSITE) throw failTab("TCS_SCROLLOPPOSITE is not implemented");
        const orientation = orientationOf(s), vertical = orientation === "left" || orientation === "right";
        const buttons = (s & TCS_BUTTONS) !== 0, length = vertical ? height : width;
        const { thickness, spans, rows, gap } = measureTabs(hwnd, s, length);
        balanceRows(s, spans, rows, length, gap);
        // The selected tab's row moves next to the display area (the last row), the rows after it closing up.
        if (rows > 1 && !buttons && tab.selected >= 0 && spans[tab.selected]) {
            const from = spans[tab.selected].row;
            for (const span of spans) span.row = span.row === from ? rows - 1 : span.row > from ? span.row - 1 : span.row;
        }
        // One row overflowing: the arrows, and the first visible tab.
        const scrolls = !(s & (TCS_MULTILINE | TCS_VERTICAL)) && spans.length > 0 && spans[spans.length - 1].right > width;
        let arrows = null, maxFirst = 0;
        if (scrolls) {
            const arrowWidth = 2 * call("user32!GetSystemMetrics", 21), arrowHeight = call("user32!GetSystemMetrics", 3); // SM_CXHSCROLL, SM_CYHSCROLL
            arrows = orientation === "bottom" ? [width - arrowWidth, height - thickness, width, height - thickness + arrowHeight]
                : [width - arrowWidth, thickness - arrowHeight, width, thickness];
            // The last first tab that still leaves the last tab whole before the arrows (Wine's up-down range).
            const visible = width - arrowWidth - 1, end = spans[spans.length - 1].right;
            maxFirst = spans.length;
            while (maxFirst > 0 && !(end - spans[maxFirst - 1].left > visible)) maxFirst--;
            if (maxFirst === spans.length) maxFirst--;
            maxFirst = Math.max(0, maxFirst);
        }
        tab.firstVisible = scrolls ? Math.max(0, Math.min(tab.firstVisible, maxFirst)) : 0;
        const shift = spans.length ? spans[Math.min(tab.firstVisible, spans.length - 1)].left : 0;
        const across = row => row * thickness + (buttons ? row * buttonSpacing : selectedTabOffset);
        const rects = spans.map(({ left, right, row }) => {
            const a = left - shift + selectedTabOffset, b = right - shift + selectedTabOffset;
            switch (orientation) {
                case "top": { const top = across(row); return [a, top, b, top + thickness]; }
                case "bottom": { const bottom = height - across(row); return [a, bottom - thickness, b, bottom]; }
                case "left": { const left = selectedTabOffset + row * thickness + (buttons ? row * buttonSpacing : 0); return [left, a, left + thickness, b]; }
                default: { const right = width - selectedTabOffset - row * thickness - (buttons ? row * buttonSpacing : 0); return [right - thickness, a, right, b]; }
            }
        });
        const band = rows * thickness + selectedTabOffset;
        const pane = !rows ? [0, 0, width, height] : { top: [0, band, width, height], bottom: [0, 0, width, height - band],
            left: [band, 0, width, height], right: [0, 0, width - band, height] }[orientation];
        return { orientation, vertical, buttons, thickness, rows, rects, pane, arrows, maxFirst, width, height };
    }
    // The selected tab's rectangle: 2 pixels wider each way along the row and 2 further from the pane, 1 over
    // the pane's edge (buttons do not grow).
    function grown(geometry, [l, t, r, b]) {
        if (geometry.buttons) return [l, t, r, b];
        switch (geometry.orientation) {
            case "top": return [l - 2, t - 2, r + 2, b + 1];
            case "bottom": return [l - 2, t - 1, r + 2, b + 2];
            case "left": return [l - 2, t - 2, r + 1, b + 2];
            default: return [l - 1, t - 2, r + 2, b + 2];
        }
    }
    // The tab under a client point (-1: none); the arrows hide what is under them.
    function itemAt(hwnd, x, y, geometry = layout(hwnd)) {
        const tab = stateOf(hwnd), { rects, arrows } = geometry;
        if (arrows && inside(arrows, x, y)) return -1;
        if (tab.selected >= 0 && rects[tab.selected] && inside(grown(geometry, rects[tab.selected]), x, y)) return tab.selected;
        return rects.findIndex(rect => inside(rect, x, y));
    }
    // The selected tab in view: scrolled to (one row).
    function ensureSelectionVisible(hwnd) {
        const tab = stateOf(hwnd);
        const geometry = layout(hwnd);
        if (!geometry.arrows || tab.selected < 0) return;
        if (tab.selected < tab.firstVisible) tab.firstVisible = tab.selected;
        else {
            while (tab.firstVisible < Math.min(tab.selected, geometry.maxFirst)) {
                const rect = layout(hwnd).rects[tab.selected];
                if (rect[2] <= geometry.arrows[0]) break;
                tab.firstVisible++;
            }
        }
    }

    // ------------------------------------------------------------------ drawing helpers
    // Draws `draw(dc, [0, 0, along, across])` as for a tab facing up, onto `rect` facing `orientation`: bottom
    // flips it top to bottom, left turns it a quarter anticlockwise (its start at the bottom), right a quarter
    // clockwise. The destination's pixels are copied in first, so what the drawing leaves shows through.
    function drawOriented(hwnd, hdc, rect, orientation, draw) {
        if (orientation === "top") { draw(hdc, rect); return; }
        const gdi = windows.gdi?.();
        if (!gdi) throw failTab("painting needs the launch's GDI host");
        const [l, t, r, b] = rect, vertical = orientation === "left" || orientation === "right";
        const along = vertical ? b - t : r - l, across = vertical ? r - l : b - t;
        if (along <= 0 || across <= 0) return;
        // (u, v) in the upward frame to (x, y) in the destination rectangle, and back.
        const place = (u, v) => orientation === "bottom" ? [u, across - 1 - v] : orientation === "left" ? [v, along - 1 - u] : [across - 1 - v, u];
        const unplace = (x, y) => orientation === "bottom" ? [x, across - 1 - y] : orientation === "left" ? [along - 1 - y, x] : [y, across - 1 - x];
        const target = gdi.drawingTarget(hdc);
        if (!target) throw failTab("drawing a turned tab needs a GDI device context");
        // The destination's pixels inside the client (a scrolled tab can reach past it), as 0x00RRGGBB.
        const [width, height] = clientSize(hwnd), [ox, oy] = target.origin, [dx, dy] = target.offset;
        const cl = Math.max(0, l), ct = Math.max(0, t), cr = Math.min(width, r), cb = Math.min(height, b);
        const source = cr > cl && cb > ct ? target.surface.read(cl + dx + ox, ct + dy + oy, cr - cl, cb - ct) : new Uint32Array(0);
        const dc = call("gdi32!CreateCompatibleDC", hdc), bitmap = call("gdi32!CreateBitmap", along, across, 1, 32, 0);
        const previous = call("gdi32!SelectObject", dc, bitmap);
        try {
            const surface = gdi.bitmapPixels(bitmap).surface, copy = new Uint32Array(along * across);
            for (let v = 0; v < across; v++) for (let u = 0; u < along; u++) {
                const [x, y] = place(u, v), sx = l + x - cl, sy = t + y - ct;
                if (sx >= 0 && sy >= 0 && sx < cr - cl && sy < cb - ct) copy[v * along + u] = source[sy * (cr - cl) + sx];
            }
            surface.write(0, 0, along, across, copy);
            call("gdi32!SelectObject", dc, fontOf(hwnd));
            draw(dc, [0, 0, along, across]);
            const drawn = surface.read(0, 0, along, across);
            gdi.composite(hdc, "SysTabControl32", rect, null, (x, y) => {
                const [u, v] = unplace(x, y);
                return (0xff000000 | drawn[v * along + u]) >>> 0;
            });
        } finally {
            call("gdi32!SelectObject", dc, previous);
            call("gdi32!DeleteObject", bitmap);
            call("gdi32!DeleteDC", dc);
        }
    }
    // The label in an upward rectangle: centred, or after the icon; TCS_FIXEDWIDTH with TCS_FORCEICONLEFT /
    // TCS_FORCELABELLEFT puts the icon (and the label) at the left padding.
    function drawLabel(hwnd, dc, frame, index, rect, color, iconDc) {
        const tab = stateOf(hwnd), item = tab.items[index], s = style(hwnd);
        const [cx, cy] = tab.imageList && item.image >= 0 ? imageSize(tab.imageList) : [0, 0];
        const [l, t, r, b] = rect;
        call("gdi32!SetTextColor", dc, color);
        if (!cx) {
            if (item.text) call("user32!DrawTextW", dc, writeString(frame + 128, item.text), item.text.length, writeRect(frame + 32, rect),
                DT_CENTER | DT_VCENTER | DT_SINGLELINE | DT_NOPREFIX);
            return;
        }
        const textWidth = item.text ? withFrame(inner => {
            call("gdi32!GetTextExtentPoint32W", dc, writeString(inner + 64, item.text), item.text.length, inner);
            return view().getInt32(inner, true);
        }) : 0;
        const forced = (s & TCS_FIXEDWIDTH) && (s & (TCS_FORCEICONLEFT | TCS_FORCELABELLEFT));
        const content = cx + tab.padding[0] + textWidth;
        const start = forced ? l + tab.padding[0] : l + Math.max(2, Math.trunc((r - l - content) / 2));
        iconDc(start, t + Math.trunc((b - t - cy) / 2), cx, cy);
        if (!item.text) return;
        const textLeft = start + cx + tab.padding[0];
        const centred = forced && !(s & TCS_FORCELABELLEFT);
        call("user32!DrawTextW", dc, writeString(frame + 128, item.text), item.text.length, writeRect(frame + 32, [textLeft, t, r, b]),
            (centred ? DT_CENTER : DT_LEFT) | DT_VCENTER | DT_SINGLELINE | DT_NOPREFIX);
    }
    // The inside of a tab as WM_DRAWITEM's rcItem and the label's room: the rectangle less its edges (2 pixels;
    // the pane side keeps the selected tab's overlap), a pressed button's moved 1 down and right (TO RECORD).
    function innerRect(geometry, rect, selected, pressed) {
        const [l, t, r, b] = rect;
        if (geometry.buttons) return pressed ? [l + 3, t + 3, r - 1, b - 1] : [l + 2, t + 2, r - 2, b - 2];
        switch (geometry.orientation) {
            case "top": return [l + 2, t + 2, r - 2, selected ? b - 1 : b];
            case "bottom": return [l + 2, selected ? t + 1 : t, r - 2, b - 2];
            case "left": return [l + 2, t + 2, selected ? r - 1 : r, b - 2];
            default: return [selected ? l + 1 : l, t + 2, r - 2, b - 2];
        }
    }

    // One tab's inside: the label (and icon), or WM_DRAWITEM with TCS_OWNERDRAWFIXED, then the focus rectangle.
    function drawInside(hwnd, hdc, frame, geometry, index, outer, selected) {
        const tab = stateOf(hwnd), s = style(hwnd), item = tab.items[index];
        const pressed = geometry.buttons && (selected || (item.state & TCIS_BUTTONPRESSED) !== 0);
        const inner = innerRect(geometry, outer, selected, pressed);
        if (item.state & TCIS_HIGHLIGHTED) call("user32!FillRect", hdc, writeRect(frame, inner), call("user32!GetSysColorBrush", COLOR_HIGHLIGHT));
        if (s & TCS_OWNERDRAWFIXED) {
            // DRAWITEMSTRUCT: CtlType, CtlID, itemID, itemAction, itemState, hwndItem, hDC, rcItem, itemData.
            const saved = call("gdi32!SaveDC", hdc);
            withFrame(at => {
                [ODT_TAB, idOf(hwnd), index, ODA_DRAWENTIRE, (selected ? ODS_SELECTED : 0) | (tab.focused && index === tab.focusItem ? ODS_FOCUS : 0), hwnd, hdc,
                    ...inner, itemData(item)].forEach((v, i) => view().setInt32(at + 4 * i, v, true));
                send(parentOf(hwnd), WM_DRAWITEM, idOf(hwnd), at);
            });
            call("gdi32!RestoreDC", hdc, saved);
        } else {
            const hot = (s & TCS_HOTTRACK) && index === tab.hot && !geometry.themed;
            const color = call("user32!GetSysColor", !windows.isWindowEnabled(hwnd) ? COLOR_GRAYTEXT : item.state & TCIS_HIGHLIGHTED ? COLOR_HIGHLIGHTTEXT
                : hot ? COLOR_HIGHLIGHT : COLOR_BTNTEXT);
            const labelRect = geometry.buttons || !selected ? outer : { top: [outer[0], outer[1], outer[2], outer[3] - 1],
                bottom: [outer[0], outer[1] + 1, outer[2], outer[3]], left: [outer[0], outer[1], outer[2] - 1, outer[3]],
                right: [outer[0] + 1, outer[1], outer[2], outer[3]] }[geometry.orientation];
            const label = pressed ? [labelRect[0] + 1, labelRect[1] + 1, labelRect[2] + 1, labelRect[3] + 1] : labelRect;
            const drawIcon = (dc, origin) => (x, y) => call("comctl32!ImageList_Draw", tab.imageList, item.image, dc, origin[0] + x, origin[1] + y, ILD_TRANSPARENT);
            if (!geometry.vertical) drawLabel(hwnd, hdc, frame, index, label, color, (x, y) => drawIcon(hdc, [0, 0])(x, y));
            else {
                // The label turned with the tab; the icon is drawn level where the turned label puts it.
                const [l, t, r, b] = label, along = b - t, across = r - l;
                let iconAt = null;
                drawOriented(hwnd, hdc, label, geometry.orientation, dc => {
                    call("gdi32!SetBkMode", dc, TRANSPARENT);
                    drawLabel(hwnd, dc, frame, index, [0, 0, along, across], color, (x, y, cx, cy) => { iconAt = [x, y, cx, cy]; });
                });
                if (iconAt) {
                    const [x, y, cx, cy] = iconAt;
                    const [ix, iy] = geometry.orientation === "left" ? [l + y, t + along - x - cx] : [l + across - y - cy, t + x];
                    call("comctl32!ImageList_Draw", tab.imageList, item.image, hdc, ix, iy, ILD_TRANSPARENT);
                }
            }
        }
        if (tab.focused && index === (geometry.buttons ? tab.focusItem : tab.selected) && !(send(hwnd, WM_QUERYUISTATE, 0, 0) & UISF_HIDEFOCUS))
            call("user32!DrawFocusRect", hdc, writeRect(frame, [outer[0] + 3, outer[1] + 3, outer[2] - 3, outer[3] - 3]));
    }

    // ------------------------------------------------------------------ painting
    // Visual styles off (and TCS_BUTTONS in both looks): comctl32 v5's tabs, the documented classic look with
    // Wine's geometry (tab.c TAB_DrawItem, TAB_DrawBorder; TO RECORD against a Windows oracle). Behind the tabs
    // is the parent's background, as the themed path draws it. The pane is DrawEdge(EDGE_RAISED, BF_RECT |
    // BF_SOFT | BF_MIDDLE). Each tab is COLOR_BTNFACE with the soft raised edge on its three outer sides (the
    // highlight on the top and left, the shadow on the bottom and right) and one-pixel rounded corners; no
    // edge on the pane side. The selected tab, drawn last, is grown as the themed one, joining the pane.
    // TCS_BUTTONS: each button DrawEdge(EDGE_RAISED, BF_RECT | BF_SOFT) (TCS_FLATBUTTONS: no edge), a selected
    // or TCIS_BUTTONPRESSED one DrawEdge(EDGE_SUNKEN, BF_RECT | BF_SOFT) over a COLOR_BTNHIGHLIGHT /
    // COLOR_BTNFACE checker, its label 1 pixel down and right; TCS_EX_FLATSEPARATORS puts an etched line
    // between flat buttons. Labels in COLOR_BTNTEXT (COLOR_HIGHLIGHT for the hot tab under TCS_HOTTRACK).
    function classicTabShape(hdc, frame, orientation, [l, t, r, b]) {
        const fill = (rect, index) => { if (rect[2] > rect[0] && rect[3] > rect[1]) call("user32!FillRect", hdc, writeRect(frame, rect), call("user32!GetSysColorBrush", index)); };
        const H = COLOR_BTNHIGHLIGHT, L = COLOR_3DLIGHT, S = COLOR_BTNSHADOW, D = COLOR_3DDKSHADOW;
        const parts = {
            top: [[[l + 1, t + 1, r - 1, b], COLOR_BTNFACE], [[l, t + 2, l + 1, b], H], [[l + 1, t + 1, l + 2, t + 2], H], [[l + 2, t, r - 2, t + 1], H],
                [[l + 1, t + 2, l + 2, b], L], [[l + 2, t + 1, r - 2, t + 2], L], [[r - 2, t + 2, r - 1, b], S], [[r - 1, t + 2, r, b], D], [[r - 2, t + 1, r - 1, t + 2], D]],
            bottom: [[[l + 1, t, r - 1, b - 1], COLOR_BTNFACE], [[l, t, l + 1, b - 2], H], [[l + 1, t, l + 2, b - 2], L], [[l + 1, b - 2, l + 2, b - 1], D],
                [[l + 2, b - 1, r - 2, b], D], [[l + 2, b - 2, r - 2, b - 1], S], [[r - 1, t, r, b - 2], D], [[r - 2, t, r - 1, b - 2], S], [[r - 2, b - 2, r - 1, b - 1], D]],
            left: [[[l + 1, t + 1, r, b - 1], COLOR_BTNFACE], [[l + 2, t, r, t + 1], H], [[l + 1, t + 1, l + 2, t + 2], H], [[l, t + 2, l + 1, b - 2], H],
                [[l + 2, t + 1, r, t + 2], L], [[l + 1, t + 2, l + 2, b - 2], L], [[l + 2, b - 1, r, b], D], [[l + 2, b - 2, r, b - 1], S], [[l + 1, b - 2, l + 2, b - 1], D]],
            right: [[[l, t + 1, r - 1, b - 1], COLOR_BTNFACE], [[l, t, r - 2, t + 1], H], [[l, t + 1, r - 2, t + 2], L], [[r - 2, t + 1, r - 1, t + 2], D],
                [[r - 1, t + 2, r, b - 2], D], [[r - 2, t + 2, r - 1, b - 2], S], [[l, b - 1, r - 2, b], D], [[l, b - 2, r - 2, b - 1], S], [[r - 2, b - 2, r - 1, b - 1], D]]
        }[orientation];
        for (const [rect, color] of parts) fill(rect, color);
    }
    function classicButton(hwnd, hdc, frame, rect, pressed) {
        const s = style(hwnd);
        if (pressed) {
            // The pressed button's checker: COLOR_BTNHIGHLIGHT and COLOR_BTNFACE pixels alternating.
            const gdi = windows.gdi?.(), light = argb(call("user32!GetSysColor", COLOR_BTNHIGHLIGHT)), face = argb(call("user32!GetSysColor", COLOR_BTNFACE));
            gdi?.composite(hdc, "SysTabControl32 buttons", [rect[0] + 2, rect[1] + 2, rect[2] - 2, rect[3] - 2], null,
                (x, y) => ((rect[0] + 2 + x + rect[1] + 2 + y) & 1) ? face : light);
            call("user32!DrawEdge", hdc, writeRect(frame, rect), EDGE_SUNKEN, BF_RECT | BF_SOFT);
        } else if (!(s & TCS_FLATBUTTONS)) call("user32!DrawEdge", hdc, writeRect(frame, rect), EDGE_RAISED, BF_RECT | BF_SOFT | BF_MIDDLE);
    }
    const argb = color => (0xff000000 | ((color & 0xff) << 16) | (color & 0xff00) | ((color >>> 16) & 0xff)) >>> 0;
    function paintButtons(hwnd, hdc, frame, geometry) {
        const tab = stateOf(hwnd), s = style(hwnd);
        tab.items.forEach((item, i) => {
            const rect = geometry.rects[i], pressed = i === tab.selected || (item.state & TCIS_BUTTONPRESSED) !== 0;
            classicButton(hwnd, hdc, frame, rect, pressed);
            if ((s & TCS_FLATBUTTONS) && (tab.exStyle & TCS_EX_FLATSEPARATORS) && i < tab.items.length - 1) {
                const x = geometry.vertical ? 0 : rect[2] + Math.trunc((buttonSpacing + flatButtonSpacing) / 2) - 1;
                if (!geometry.vertical) call("user32!DrawEdge", hdc, writeRect(frame, [x, rect[1], x + 2, rect[3]]), EDGE_ETCHED, BF_LEFT);
            }
            drawInside(hwnd, hdc, frame, geometry, i, rect, i === tab.selected);
        });
    }
    function paintClassic(hwnd, hdc, frame, geometry) {
        const tab = stateOf(hwnd);
        call("user32!DrawEdge", hdc, writeRect(frame, geometry.pane), EDGE_RAISED, BF_RECT | BF_SOFT | BF_MIDDLE);
        tab.items.forEach((item, i) => {
            if (i === tab.selected) return;
            classicTabShape(hdc, frame, geometry.orientation, geometry.rects[i]);
            drawInside(hwnd, hdc, frame, geometry, i, geometry.rects[i], false);
        });
        if (tab.selected >= 0 && tab.selected < geometry.rects.length) {
            const rect = grown(geometry, geometry.rects[tab.selected]);
            classicTabShape(hdc, frame, geometry.orientation, rect);
            drawInside(hwnd, hdc, frame, geometry, tab.selected, rect, true);
        }
    }
    function paintThemed(hwnd, hdc, frame, geometry, theme) {
        const tab = stateOf(hwnd), enabled = windows.isWindowEnabled(hwnd);
        const draw = (part, state, rect) => drawOriented(hwnd, hdc, rect, geometry.orientation, (dc, upward) =>
            call("uxtheme!DrawThemeBackground", theme, dc, part, state, writeRect(frame, upward), 0));
        call("uxtheme!DrawThemeBackground", theme, hdc, TABP_PANE, 0, writeRect(frame, geometry.pane), 0);
        // The first tab of a row (its outer end at the control's start) takes the left-edge part.
        const rowStart = rect => geometry.vertical ? rect[1] <= selectedTabOffset : rect[0] <= selectedTabOffset;
        tab.items.forEach((item, i) => {
            if (i === tab.selected) return;
            const state = !enabled ? TIS_DISABLED : i === tab.hot ? TIS_HOT : TIS_NORMAL;
            draw(rowStart(geometry.rects[i]) ? TABP_TABITEMLEFTEDGE : TABP_TABITEM, state, geometry.rects[i]);
            drawInside(hwnd, hdc, frame, geometry, i, geometry.rects[i], false);
        });
        if (tab.selected >= 0 && tab.selected < geometry.rects.length) {
            const rect = grown(geometry, geometry.rects[tab.selected]);
            draw(rowStart(geometry.rects[tab.selected]) ? TABP_TOPTABITEMLEFTEDGE : TABP_TOPTABITEM, enabled ? TIS_SELECTED : TIS_DISABLED, rect);
            drawInside(hwnd, hdc, frame, geometry, tab.selected, rect, true);
        }
    }
    // The scroll arrows (see the header): left disabled at the first tab, right at the last scroll position.
    function paintArrows(hwnd, hdc, frame, geometry, themed) {
        const tab = stateOf(hwnd), [l, t, r, b] = geometry.arrows, middle = l + Math.trunc((r - l) / 2);
        const halves = [["left", [l, t, middle, b], tab.firstVisible > 0], ["right", [middle, t, r, b], tab.firstVisible < geometry.maxFirst]];
        const theme = themed ? withFrame(inner => call("uxtheme!OpenThemeData", hwnd, writeString(inner, "Spin"))) : 0;
        try {
            for (const [side, rect, active] of halves) {
                const pressed = tab.arrow === side, hot = tab.arrowHot === side;
                if (theme) call("uxtheme!DrawThemeBackground", theme, hdc, side === "left" ? SPNP_DOWNHORZ : SPNP_UPHORZ,
                    !active ? SPIN_DISABLED : pressed ? SPIN_PRESSED : hot ? SPIN_HOT : SPIN_NORMAL, writeRect(frame, rect), 0);
                else call("user32!DrawFrameControl", hdc, writeRect(frame, rect), DFC_SCROLL,
                    (side === "left" ? DFCS_SCROLLLEFT : DFCS_SCROLLRIGHT) | (!active ? DFCS_INACTIVE : 0) | (pressed ? DFCS_PUSHED : 0));
            }
        } finally {
            if (theme) call("uxtheme!CloseThemeData", theme);
        }
    }
    function paint(hwnd, hdc) {
        const geometry = layout(hwnd);
        syncTools(hwnd, geometry);
        call("uxtheme!DrawThemeParentBackground", hwnd, hdc, 0);
        withFrame(frame => {
            const theme = call("uxtheme!OpenThemeData", hwnd, writeString(frame + 64, "Tab"));
            const saved = call("gdi32!SaveDC", hdc);
            try {
                geometry.themed = theme !== 0 && !geometry.buttons;
                call("gdi32!SelectObject", hdc, fontOf(hwnd));
                call("gdi32!SetBkMode", hdc, TRANSPARENT);
                // The tabs stop at the arrows.
                if (geometry.arrows) call("gdi32!ExcludeClipRect", hdc, ...geometry.arrows);
                if (geometry.buttons) paintButtons(hwnd, hdc, frame, geometry);
                else if (theme) paintThemed(hwnd, hdc, frame, geometry, theme);
                else paintClassic(hwnd, hdc, frame, geometry);
            } finally {
                call("gdi32!RestoreDC", hdc, saved);
                if (theme) call("uxtheme!CloseThemeData", theme);
            }
            if (geometry.arrows) paintArrows(hwnd, hdc, frame, geometry, theme !== 0);
        });
    }

    // ------------------------------------------------------------------ tooltips
    function ensureToolTip(hwnd) {
        const tab = stateOf(hwnd);
        if (tab.tooltip || tab.toolTipGone || !(style(hwnd) & TCS_TOOLTIPS)) return tab.tooltip;
        if (!createWindow) throw failTab("tooltips need the system classes' createWindow (system-classes.mjs passes none to SysTabControl32)");
        tab.toolTipGone = true;
        const tip = withFrame(frame => createWindow(0, writeString(frame, "tooltips_class32"), 0, WS_POPUP >>> 0, 0, 0, 0, 0, hwnd, 0, 0, 0)) >>> 0;
        if (!tip) return 0;
        tab.tooltip = tab.ownTooltip = tip;
        tab.tools = [];
        notify(hwnd, NM_TOOLTIPSCREATED, at => view().setUint32(at + 12, tip, true), 16);
        syncTools(hwnd, layout(hwnd));
        return tip;
    }
    // One tool per tab (id: its index; rectangle: its tab's), kept in step with the layout.
    function syncTools(hwnd, geometry) {
        const tab = stateOf(hwnd);
        if (!tab.tooltip || !windows.hasWindow(tab.tooltip)) return;
        const tool = (frame, id, rect) => { [44, TTF_TRANSPARENT, hwnd, id, ...rect, 0, LPSTR_TEXTCALLBACKW, 0].forEach((v, i) => view().setInt32(frame + 4 * i, v, true)); return frame; };
        withFrame(frame => {
            geometry.rects.forEach((rect, i) => {
                const key = rect.join(",");
                if (tab.tools[i] !== key) { send(tab.tooltip, TTM_ADDTOOLW, 0, tool(frame, i, rect)); tab.tools[i] = key; }
            });
            for (let i = geometry.rects.length; i < tab.tools.length; i++) send(tab.tooltip, TTM_DELTOOLW, 0, tool(frame, i, [0, 0, 0, 0]));
            tab.tools.length = geometry.rects.length;
        });
    }
    function relayToToolTip(hwnd, message, wparam, lparam) {
        const tab = stateOf(hwnd);
        if (!tab.tooltip || !windows.hasWindow(tab.tooltip)) return;
        withFrame(frame => {
            [hwnd, message, wparam, lparam, 0, 0, 0].forEach((v, i) => view().setInt32(frame + 4 * i, v, true));
            send(tab.tooltip, TTM_RELAYEVENT, 0, frame);
        });
    }

    // ------------------------------------------------------------------ the user
    // A user selection: TCN_SELCHANGING (non-zero cancels), the change, TCN_SELCHANGE.
    function userSelect(hwnd, index) {
        const tab = stateOf(hwnd);
        if (index < 0 || index >= tab.items.length || index === tab.selected) return;
        if (notify(hwnd, TCN_SELCHANGING)) return;
        tab.selected = tab.focusItem = index;
        ensureSelectionVisible(hwnd);
        changed(hwnd);
        notify(hwnd, TCN_SELCHANGE);
    }
    // TCS_BUTTONS: the keyboard moves the focus between buttons (TCN_FOCUSCHANGE), not the selection.
    function moveFocus(hwnd, index) {
        const tab = stateOf(hwnd);
        if (index < 0 || index >= tab.items.length || index === tab.focusItem) return;
        tab.focusItem = index;
        changed(hwnd);
        notify(hwnd, TCN_FOCUSCHANGE);
    }
    function press(hwnd, x, y, keys) {
        const tab = stateOf(hwnd), s = style(hwnd), geometry = layout(hwnd);
        if (!(s & TCS_FOCUSNEVER) && windows.getFocus?.() !== hwnd) call("user32!SetFocus", hwnd);
        if (geometry.arrows && inside(geometry.arrows, x, y)) {
            const side = x < geometry.arrows[0] + Math.trunc((geometry.arrows[2] - geometry.arrows[0]) / 2) ? "left" : "right";
            tab.arrow = side;
            scrollStep(hwnd);
            call("user32!SetCapture", hwnd);
            call("user32!SetTimer", hwnd, scrollTimer, 400, 0);
            return;
        }
        const index = itemAt(hwnd, x, y, geometry);
        if (index < 0) return;
        if ((s & TCS_BUTTONS) && (s & TCS_MULTISELECT) && (keys & 0x8)) { // MK_CONTROL toggles a button
            tab.items[index].state ^= TCIS_BUTTONPRESSED;
            changed(hwnd);
            return;
        }
        if ((s & TCS_BUTTONS) && (s & TCS_MULTISELECT)) tab.items.forEach(item => { item.state &= ~TCIS_BUTTONPRESSED; });
        userSelect(hwnd, index);
    }
    function scrollStep(hwnd) {
        const tab = stateOf(hwnd), geometry = layout(hwnd);
        const next = tab.firstVisible + (tab.arrow === "left" ? -1 : 1);
        if (next < 0 || next > geometry.maxFirst) return;
        tab.firstVisible = next;
        changed(hwnd);
    }
    function endArrowPress(hwnd) {
        const tab = stateOf(hwnd);
        if (!tab.arrow) return;
        tab.arrow = null;
        call("user32!KillTimer", hwnd, scrollTimer);
        if (call("user32!GetCapture") === hwnd) call("user32!ReleaseCapture");
        changed(hwnd);
    }
    function keyDown(hwnd, key, lparam) {
        const tab = stateOf(hwnd), s = style(hwnd);
        // NMTCKEYDOWN (packed): NMHDR, wVKey at 12, flags at 14.
        notify(hwnd, TCN_KEYDOWN, at => { view().setUint16(at + 12, key, true); view().setUint32(at + 14, lparam, true); }, 20);
        if (!windows.hasWindow(hwnd)) return true;
        const vertical = (s & TCS_VERTICAL) !== 0;
        const back = vertical ? VK.UP : VK.LEFT, forward = vertical ? VK.DOWN : VK.RIGHT;
        const current = s & TCS_BUTTONS ? (tab.focusItem >= 0 ? tab.focusItem : tab.selected) : tab.selected;
        if (key === back || key === forward) {
            const target = current + (key === back ? -1 : 1);
            if (s & TCS_BUTTONS) moveFocus(hwnd, target); else userSelect(hwnd, target);
            return true;
        }
        if ((s & TCS_BUTTONS) && (key === VK.SPACE || key === VK.RETURN) && tab.focusItem >= 0) { userSelect(hwnd, tab.focusItem); return true; }
        return false;
    }

    function procedure(hwnd, message, wparam, lparam) {
        hwnd >>>= 0;
        const tab = stateOf(hwnd);
        switch (message) {
            case WM_CREATE: return 0;
            case WM_ERASEBKGND: return 1;
            case WM_PAINT: return paintWindow(hwnd, hdc => paint(hwnd, hdc));
            case WM_PRINTCLIENT: paint(hwnd, wparam); return 0;
            case WM_SIZE: if (tab.items.length) ensureSelectionVisible(hwnd); changed(hwnd); break;
            case WM_ENABLE: case WM_STYLECHANGED: changed(hwnd); break;
            case WM_SETFONT: tab.font = wparam >>> 0; if (lparam) changed(hwnd); return 0;
            case WM_GETFONT: return tab.font;
            case WM_SETFOCUS: tab.focused = true; changed(hwnd); return 0;
            case WM_KILLFOCUS: tab.focused = false; changed(hwnd); return 0;
            case WM_GETDLGCODE: return 0x0001 | 0x0080; // DLGC_WANTARROWS | DLGC_WANTCHARS
            case WM_DESTROY:
                endArrowPress(hwnd);
                if (tab.ownTooltip && windows.hasWindow(tab.ownTooltip)) call("user32!DestroyWindow", tab.ownTooltip);
                tab.tooltip = tab.ownTooltip = 0;
                break;
            case WM_NCDESTROY: tabs.delete(hwnd); break;
            case WM_NOTIFY: {
                // The tooltip's notifications go on to the parent (TTN_GETDISPINFOW: the tab's text is the parent's).
                const from = view().getUint32(lparam >>> 0, true);
                if (tab.tooltip && from === tab.tooltip && parentOf(hwnd)) return send(parentOf(hwnd), WM_NOTIFY, wparam, lparam);
                return 0;
            }
            case WM_LBUTTONDOWN: case WM_LBUTTONDBLCLK: {
                relayToToolTip(hwnd, message, wparam, lparam);
                press(hwnd, ...pointOf(lparam), wparam);
                return 0;
            }
            case WM_LBUTTONUP:
                relayToToolTip(hwnd, message, wparam, lparam);
                if (tab.arrow) { endArrowPress(hwnd); return 0; }
                notify(hwnd, NM_CLICK);
                return 0;
            case WM_RBUTTONDOWN: case WM_MBUTTONDOWN: relayToToolTip(hwnd, message, wparam, lparam); break;
            case WM_RBUTTONUP:
                relayToToolTip(hwnd, message, wparam, lparam);
                if (notify(hwnd, NM_RCLICK)) return 0;
                break; // DefWindowProc: WM_CONTEXTMENU
            case WM_CAPTURECHANGED: if (tab.arrow && (lparam >>> 0) !== hwnd) endArrowPress(hwnd); break;
            case WM_TIMER:
                if (wparam === scrollTimer && tab.arrow) { scrollStep(hwnd); call("user32!SetTimer", hwnd, scrollTimer, 100, 0); return 0; }
                break;
            case WM_MOUSEMOVE: {
                const [x, y] = pointOf(lparam), geometry = layout(hwnd);
                if (tab.items.length && (style(hwnd) & TCS_TOOLTIPS) && !tab.tooltip) ensureToolTip(hwnd);
                relayToToolTip(hwnd, message, wparam, lparam);
                const hot = itemAt(hwnd, x, y, geometry);
                const arrowHot = geometry.arrows && inside(geometry.arrows, x, y) ? (x < geometry.arrows[0] + Math.trunc((geometry.arrows[2] - geometry.arrows[0]) / 2) ? "left" : "right") : null;
                if (hot !== tab.hot || arrowHot !== tab.arrowHot) {
                    tab.hot = hot;
                    tab.arrowHot = arrowHot;
                    changed(hwnd);
                    withFrame(frame => { [16, 0x2, hwnd, 0].forEach((v, i) => view().setInt32(frame + 4 * i, v, true)); call("user32!TrackMouseEvent", frame); });
                }
                return 0;
            }
            case WM_MOUSELEAVE: if (tab.hot !== -1 || tab.arrowHot) { tab.hot = -1; tab.arrowHot = null; changed(hwnd); } return 0;
            case WM_KEYDOWN: relayToToolTip(hwnd, message, wparam, lparam); if (keyDown(hwnd, wparam & 0xffff, lparam)) return 0; break;

            case TCM.GETITEMCOUNT: return tab.items.length;
            case TCM.INSERTITEMW: {
                const index = Math.min(Math.max(wparam | 0, 0), tab.items.length);
                if ((wparam | 0) < 0) return -1;
                tab.items.splice(index, 0, readItem(hwnd, lparam >>> 0, newItem(hwnd)));
                if (tab.selected === -1 && tab.items.length === 1) tab.selected = 0;
                else if (tab.selected >= index) tab.selected++;
                if (tab.focusItem >= index) tab.focusItem++;
                changed(hwnd);
                return index;
            }
            case TCM.SETITEMW: {
                const item = tab.items[wparam | 0];
                if (!item) return 0;
                readItem(hwnd, lparam >>> 0, item);
                changed(hwnd);
                return 1;
            }
            case TCM.GETITEMW: {
                const item = tab.items[wparam | 0];
                if (!item) return 0;
                writeItem(hwnd, lparam >>> 0, item);
                return 1;
            }
            case TCM.DELETEITEM: {
                const index = wparam | 0;
                if (index < 0 || index >= tab.items.length) return 0;
                tab.items.splice(index, 1);
                if (tab.selected === index) tab.selected = -1;
                else if (tab.selected > index) tab.selected--;
                if (tab.focusItem === index) tab.focusItem = -1;
                else if (tab.focusItem > index) tab.focusItem--;
                if (tab.hot >= tab.items.length) tab.hot = -1;
                changed(hwnd);
                return 1;
            }
            case TCM.DELETEALLITEMS: tab.items = []; tab.selected = tab.hot = tab.focusItem = -1; tab.firstVisible = 0; changed(hwnd); return 1;
            case TCM.GETCURSEL: return tab.selected;
            case TCM.SETCURSEL: {
                const index = wparam | 0, previous = tab.selected;
                if (index < -1 || index >= tab.items.length) return -1;
                tab.selected = tab.focusItem = index;
                if (index >= 0) ensureSelectionVisible(hwnd);
                changed(hwnd);
                return previous;
            }
            case TCM.GETCURFOCUS: return tab.focusItem >= 0 ? tab.focusItem : tab.selected;
            case TCM.SETCURFOCUS: {
                const index = wparam | 0;
                if (style(hwnd) & TCS_BUTTONS) { if (index >= -1 && index < tab.items.length) { tab.focusItem = index; changed(hwnd); } }
                else userSelect(hwnd, index);
                return 0;
            }
            case TCM.GETITEMRECT: {
                const rect = layout(hwnd).rects[wparam | 0];
                if (!rect) return 0;
                if (lparam >>> 0) writeRect(lparam >>> 0, rect);
                return 1;
            }
            case TCM.HITTEST: {
                const at = lparam >>> 0, x = view().getInt32(at, true), y = view().getInt32(at + 4, true);
                const index = itemAt(hwnd, x, y);
                view().setUint32(at + 8, index >= 0 ? 6 : 1, true); // TCHT_ONITEM : TCHT_NOWHERE
                return index;
            }
            case TCM.ADJUSTRECT: {
                // Wine's TAB_AdjustRect: the tabs' rows (and the 3-pixel gaps between rows of buttons at the top),
                // then 2 pixels of padding and 2 of border on each side.
                const at = lparam >>> 0;
                if (!at) return -1;
                const s = style(hwnd), geometry = layout(hwnd), band = geometry.thickness * geometry.rows;
                const gaps = (s & TCS_BUTTONS) && geometry.rows > 1 ? 3 * (geometry.rows - 1) : 0;
                let [l, t, r, b] = [0, 4, 8, 12].map(o => view().getInt32(at + o, true));
                const vertical = (s & TCS_VERTICAL) !== 0, bottom = (s & TCS_BOTTOM) !== 0;
                if (wparam) {
                    if (bottom) { if (vertical) r += band; else b += band; }
                    else if (vertical) l -= band + gaps; else t -= band + gaps;
                    [l, t, r, b] = [l - borderAndPadding, t - borderAndPadding, r + borderAndPadding, b + borderAndPadding];
                } else {
                    [l, t, r, b] = [l + borderAndPadding, t + borderAndPadding, r - borderAndPadding, b - borderAndPadding];
                    if (bottom) { if (vertical) r -= band; else b -= band; }
                    else if (vertical) l += band + gaps; else t += band + gaps;
                }
                writeRect(at, [l, t, r, b]);
                return 0;
            }
            case TCM.SETITEMSIZE: {
                // TCS_FIXEDWIDTH takes the width; the height applies to every style (0: the font's again).
                const previous = ((tab.fixedWidth & 0xffff) | ((layout(hwnd).thickness & 0xffff) << 16)) | 0;
                if (style(hwnd) & TCS_FIXEDWIDTH) tab.fixedWidth = lparam & 0xffff;
                tab.itemSize = [lparam & 0xffff, lparam >>> 16];
                changed(hwnd);
                return previous;
            }
            case TCM.SETMINTABWIDTH: {
                const previous = tab.minTabWidth < 0 ? defaultMinTabWidth - (defaultPaddingX - tab.padding[0]) * 2 : tab.minTabWidth;
                tab.minTabWidth = lparam | 0;
                changed(hwnd);
                return previous;
            }
            case TCM.SETPADDING: tab.padding = [lparam & 0xffff, lparam >>> 16]; changed(hwnd); return 0;
            case TCM.GETROWCOUNT: return layout(hwnd).rows;
            case TCM.SETIMAGELIST: { const previous = tab.imageList; tab.imageList = lparam >>> 0; changed(hwnd); return previous; }
            case TCM.GETIMAGELIST: return tab.imageList;
            case TCM.REMOVEIMAGE: {
                // The image goes from the list; tabs showing it show none, later images move down one.
                const index = wparam | 0;
                if (tab.imageList && index >= 0) call("comctl32!ImageList_Remove", tab.imageList, index);
                for (const item of tab.items) item.image = item.image === index ? -1 : item.image > index ? item.image - 1 : item.image;
                changed(hwnd);
                return 0;
            }
            case TCM.SETITEMEXTRA: {
                // Only before the first tab; the application data is then cbExtra bytes.
                if (tab.items.length || (wparam | 0) < 0) return 0;
                tab.extraBytes = wparam | 0;
                return 1;
            }
            case TCM.GETTOOLTIPS: return ensureToolTip(hwnd);
            case TCM.SETTOOLTIPS: {
                const previous = tab.tooltip;
                tab.tooltip = wparam >>> 0;
                tab.toolTipGone = true;
                tab.tools = [];
                if (tab.tooltip) syncTools(hwnd, layout(hwnd));
                return previous;
            }
            case TCM.DESELECTALL: {
                // TCS_BUTTONS: every button but (with wParam) the selected one is released.
                for (const [i, item] of tab.items.entries()) if (!(wparam && i === tab.selected)) item.state &= ~TCIS_BUTTONPRESSED;
                changed(hwnd);
                return 0;
            }
            case TCM.HIGHLIGHTITEM: {
                const item = tab.items[wparam | 0];
                if (!item) return 0;
                item.state = (lparam & 0xffff) ? item.state | TCIS_HIGHLIGHTED : item.state & ~TCIS_HIGHLIGHTED;
                changed(hwnd);
                return 1;
            }
            case TCM.SETEXTENDEDSTYLE: {
                const mask = wparam >>> 0 || 0xffffffff, previous = tab.exStyle, value = (tab.exStyle & ~mask) | (lparam & mask);
                if (value & TCS_EX_REGISTERDROP) throw failTab("TCS_EX_REGISTERDROP (TCN_GETOBJECT drag and drop) is not implemented");
                if (value & ~TCS_EX_FLATSEPARATORS) throw failTab("extended styles 0x" + (value & ~TCS_EX_FLATSEPARATORS).toString(16) + " are not implemented");
                tab.exStyle = value;
                changed(hwnd);
                return previous;
            }
            case TCM.GETEXTENDEDSTYLE: return tab.exStyle;
            case CCM_SETUNICODEFORMAT: return 1;
            case CCM_GETUNICODEFORMAT: return 1;
            case CCM_SETVERSION: return 6;
            case CCM_GETVERSION: return 6;
        }
        if (message >= 0x1300 && message < 0x1340) throw failTab("TCM message 0x" + message.toString(16) + " is not implemented");
        return defWindowProc(hwnd, message, wparam, lparam);
    }

    // Class fields (Wine's, TO RECORD): CS_GLOBALCLASS | CS_DBLCLKS | CS_HREDRAW | CS_VREDRAW, one pointer of
    // window extra bytes, the arrow cursor.
    return { name: "SysTabControl32", style: 0x4000 | 0x0008 | 0x0002 | 0x0001, extraBytes: 4, cursor, procedure };
}
