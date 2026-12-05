// Win32Web: comctl32's tree view, the SysTreeView32 system class (WinForms' TreeView).
//
// Documented behaviour (Microsoft's tree-view reference) with Wine's treeview.c for what the reference leaves
// open; nothing here is yet recorded against a Windows oracle (TO RECORD):
//   - Items: TVINSERTSTRUCTW / TVITEMEXW with TVIF_TEXT, TVIF_IMAGE, TVIF_SELECTEDIMAGE, TVIF_EXPANDEDIMAGE,
//     TVIF_PARAM, TVIF_STATE, TVIF_CHILDREN and TVIF_INTEGRAL; handles are opaque. Inserting after TVI_FIRST,
//     TVI_LAST, a sibling or sorted (TVI_SORT: before the first sibling whose text compares greater, ignoring
//     case). Text (LPSTR_TEXTCALLBACKW), images (I_IMAGECALLBACK) and child counts (I_CHILDRENCALLBACK) can be
//     callbacks, asked for with TVN_GETDISPINFOW each time they are needed (TVIF_DI_SETITEM keeps the answer).
//   - Rows: the expanded items in order; an item is iIntegral rows high. The row height is the font's height
//     plus its external leading plus 2, at least 16 and at least the normal image height, rounded down to
//     even (TVS_NONEVENHEIGHT keeps it odd); the indent is 19 (at least 19). Without WM_SETFONT the items use
//     the icon title font (SPI_GETICONTITLELOGFONT). An item's lines column starts at indent x level (one
//     level less without TVS_LINESATROOT, which with lines or buttons counts the roots as level 1); then come
//     its state image (when the state image list is set and the item has a state image), its normal image
//     (when the normal image list is set) and its label, the text's width plus 4 wide with the text 2 pixels
//     in, centred vertically. TVIS_BOLD items use the font made bold.
//   - Lines (TVS_HASLINES): dotted, every other pixel, in COLOR_GRAYTEXT (TVM_SETLINECOLOR): from the column's
//     centre to the text, up to the row's top when there is a previous sibling or a parent, down to the
//     bottom when there is a next sibling, and each ancestor's column through the row when that ancestor has
//     a next sibling. The row's centre line is (centre + 2) rounded down to even, so it lands on a dot.
//   - Buttons (TVS_HASBUTTONS): the TreeView theme's TVP_GLYPH (closed, opened) at its drawn size, centred
//     on the column's centre, for items with children; classic, a 9 x 9 plus / minus box.
//   - Images: the normal image list's image (iSelectedImage for the selected item, iExpandedImage for an
//     expanded one when set) and the state image list's image at INDEXTOSTATEIMAGEMASK's index, drawn with
//     ImageList_Draw, centred vertically. TVIS_OVERLAYMASK and TVIS_CUT go to the image list as an overlay and
//     ILD_SELECTED.
//   - Check boxes (TVS_CHECKBOXES, set at creation or later with SetWindowLong): the control makes a state
//     image list of 16 x 16 images: blank, unchecked, checked (themed: BUTTON BP_CHECKBOX; classic:
//     DrawFrameControl(DFCS_BUTTONCHECK | DFCS_FLAT) 12 x 12 at (2, 2), Wine's). Items without a state image
//     get state image 1. A press on the box, or Space, toggles 1 and 2 after NM_TVSTATEIMAGECHANGING.
//   - Selection: the caret item's text on COLOR_HIGHLIGHT in COLOR_HIGHLIGHTTEXT while focused, on
//     COLOR_BTNFACE in COLOR_BTNTEXT unfocused with TVS_SHOWSELALWAYS; otherwise the text and background
//     colours (TVM_SETTEXTCOLOR / TVM_SETBKCOLOR, COLOR_WINDOWTEXT / COLOR_WINDOW by default). TVS_FULLROWSELECT
//     (without TVS_HASLINES) highlights the whole row. TVS_TRACKSELECT underlines the item under the mouse in
//     COLOR_HOTLIGHT and shows the hand cursor over it. NM_CUSTOMDRAW (CDDS_PREPAINT, CDDS_ITEMPREPAINT with
//     those colours, the post-paint stages when asked) lets the parent change each item's colours and font,
//     or draw it.
//   - Expanding: user expansion (the button, a double click, the keyboard) always sends TVN_ITEMEXPANDINGW
//     (non-zero cancels) and TVN_ITEMEXPANDEDW; TVM_EXPAND sends them only until the item has been expanded
//     once (TVIS_EXPANDEDONCE). Collapsing over the caret moves the selection to the collapsed item.
//     TVE_COLLAPSERESET also deletes the children and clears TVIS_EXPANDEDONCE. TVS_SINGLEEXPAND: a user
//     selection collapses the old selection's branch (not with Ctrl held, nor when TVN_SINGLEEXPAND answers
//     TVNRET_SKIPOLD) and expands the new item (unless TVNRET_SKIPNEW).
//   - Selecting: TVN_SELCHANGINGW (non-zero cancels) and TVN_SELCHANGEDW, with TVC_BYMOUSE, TVC_BYKEYBOARD or
//     TVC_UNKNOWN; the new caret is made visible (ancestors expanded, scrolled into view). Deleting the caret
//     selects its next sibling, else its parent, else its previous sibling. TVN_DELETEITEMW reports each
//     deleted item, children first.
//   - Mouse (Wine's TREEVIEW_LButtonDown): a press on a button toggles it; a press on an item is tracked
//     until the button is released (then NM_CLICK, non-zero stops, and the item is selected: its icon or
//     label, anywhere on the row with TVS_FULLROWSELECT; its state image toggles the check box) or the mouse
//     leaves the drag rectangle (SM_CXDRAG x SM_CYDRAG; then TVN_BEGINDRAGW, unless TVS_DISABLEDRAGDROP).
//     Windows tracks the press in a modal loop inside WM_LBUTTONDOWN; a host window procedure cannot wait, so
//     the press is tracked with the mouse captured across WM_MOUSEMOVE / WM_LBUTTONUP, which the window then
//     also sees (TO RECORD the message order). A press on the selected item's label with TVS_EDITLABELS
//     starts label editing after the double-click time instead. A double click sends NM_DBLCLK (non-zero
//     stops) and toggles the item (or its check box). The right button likewise: TVN_BEGINRDRAGW, or NM_RCLICK
//     with the item drop-highlighted and, unanswered, WM_CONTEXTMENU. The wheel scrolls
//     SPI_GETWHEELSCROLLLINES (3) rows a notch.
//   - Keys (Wine's TREEVIEW_KeyDown, after TVN_KEYDOWN): Up/Down, Home/End, Page Up/Down (by the visible
//     count); Left collapses or goes to the parent; Right expands or goes to the first child; numeric-pad +
//     and - expand and collapse, * expands the whole branch; Backspace goes to the parent; Enter sends
//     NM_RETURN; Space toggles a check box. With Ctrl the arrows, Page Up/Down and Home/End scroll without
//     moving the caret (TO RECORD). Characters search incrementally (Wine's TREEVIEW_ProcessLetterKeys):
//     those typed within 450 ms of each other build a string matched case-insensitively against the rows
//     from the caret, wrapping; a lone character moves on to the next match.
//   - Label editing (TVM_EDITLABELW, or the delayed press with TVS_EDITLABELS): an EDIT child (WS_BORDER |
//     ES_AUTOHSCROLL) over the label, in the item's font, the text's width plus two widest characters (at
//     least three, at most to the client's right), TVN_BEGINLABELEDITW (non-zero cancels) once it exists;
//     Enter and focus loss commit, Escape cancels, each with TVN_ENDLABELEDITW (pszText NULL when cancelled;
//     a non-zero answer keeps the text). EN_UPDATE re-sizes the edit to its text. Windows subclasses the edit;
//     this host watches its messages (an observer) and ends the edit from a zero-delay timer, after the edit
//     has handled the key (TO RECORD: Windows ends it inside the key's message).
//   - Tooltips (without TVS_NOTOOLTIPS): a tooltips_class32 the control creates (NM_TOOLTIPSCREATED; when first
//     needed, see ensureToolTip) or TVM_SETTOOLTIPS gives, with one tool on the row under the mouse (its text asked for with
//     TTN_GETDISPINFOW, which the tree answers with TVN_GETINFOTIPW's text under TVS_INFOTIP, else the label's
//     text when the label runs past the client's right edge); the tip shows over the label (TTN_SHOW).
//   - Scroll bars: the window's own, shown while the rows (or, without TVS_NOHSCROLL, the widest row)
//     overflow the client area; a page is the whole rows that fit. TVS_NOSCROLL has none.
// Not implemented, so diagnosed: TVS_RTLREADING, TVM_SORTCHILDRENCB (a guest callback), TVM_CREATEDRAGIMAGE,
// TVM_SHOWINFOTIP, TVM_SETBORDER and the extended styles other than TVS_EX_DOUBLEBUFFER.

const WM_CREATE = 0x0001, WM_DESTROY = 0x0002, WM_SIZE = 0x0005, WM_SETFOCUS = 0x0007, WM_KILLFOCUS = 0x0008,
    WM_ENABLE = 0x000a, WM_GETTEXT = 0x000d, WM_PAINT = 0x000f, WM_ERASEBKGND = 0x0014, WM_SYSCOLORCHANGE = 0x0015,
    WM_CANCELMODE = 0x001f, WM_SETCURSOR = 0x0020, WM_SETFONT = 0x0030, WM_GETFONT = 0x0031, WM_NOTIFY = 0x004e,
    WM_NOTIFYFORMAT = 0x0055, WM_CONTEXTMENU = 0x007b, WM_STYLECHANGED = 0x007d, WM_NCDESTROY = 0x0082,
    WM_GETDLGCODE = 0x0087, WM_KEYDOWN = 0x0100, WM_CHAR = 0x0102, WM_COMMAND = 0x0111, WM_TIMER = 0x0113,
    WM_HSCROLL = 0x0114, WM_VSCROLL = 0x0115, WM_QUERYUISTATE = 0x0129, WM_MOUSEMOVE = 0x0200,
    WM_LBUTTONDOWN = 0x0201, WM_LBUTTONUP = 0x0202, WM_LBUTTONDBLCLK = 0x0203, WM_RBUTTONDOWN = 0x0204,
    WM_RBUTTONUP = 0x0205, WM_RBUTTONDBLCLK = 0x0206, WM_MBUTTONDOWN = 0x0207, WM_MOUSEWHEEL = 0x020a,
    WM_CAPTURECHANGED = 0x0215, WM_MOUSELEAVE = 0x02a3, WM_PRINTCLIENT = 0x0318;
const TVM = { INSERTITEMW: 0x1132, DELETEITEM: 0x1101, EXPAND: 0x1102, GETITEMRECT: 0x1104, GETCOUNT: 0x1105,
    GETINDENT: 0x1106, SETINDENT: 0x1107, GETIMAGELIST: 0x1108, SETIMAGELIST: 0x1109, GETNEXTITEM: 0x110a,
    SELECTITEM: 0x110b, GETEDITCONTROL: 0x110f, GETVISIBLECOUNT: 0x1110, HITTEST: 0x1111, CREATEDRAGIMAGE: 0x1112,
    SORTCHILDREN: 0x1113, ENSUREVISIBLE: 0x1114, SORTCHILDRENCB: 0x1115, ENDEDITLABELNOW: 0x1116,
    SETTOOLTIPS: 0x1118, GETTOOLTIPS: 0x1119, SETINSERTMARK: 0x111a, SETITEMHEIGHT: 0x111b, GETITEMHEIGHT: 0x111c,
    SETBKCOLOR: 0x111d, SETTEXTCOLOR: 0x111e, GETBKCOLOR: 0x111f, GETTEXTCOLOR: 0x1120, SETSCROLLTIME: 0x1121,
    GETSCROLLTIME: 0x1122, SETBORDER: 0x1123, SETINSERTMARKCOLOR: 0x1125, GETINSERTMARKCOLOR: 0x1126,
    GETITEMSTATE: 0x1127, SETLINECOLOR: 0x1128, GETLINECOLOR: 0x1129, MAPACCIDTOHTREEITEM: 0x112a,
    MAPHTREEITEMTOACCID: 0x112b, SETEXTENDEDSTYLE: 0x112c, GETEXTENDEDSTYLE: 0x112d, SETHOT: 0x113a,
    SETAUTOSCROLLINFO: 0x113b, GETITEMW: 0x113e, SETITEMW: 0x113f, GETISEARCHSTRINGW: 0x1140, EDITLABELW: 0x1141,
    GETSELECTEDCOUNT: 0x1146, SHOWINFOTIP: 0x1147, GETITEMPARTRECT: 0x1148 };
const CCM_SETUNICODEFORMAT = 0x2005, CCM_GETUNICODEFORMAT = 0x2006, CCM_SETVERSION = 0x2007, CCM_GETVERSION = 0x2008;
const TVI_ROOT = 0xffff0000, TVI_FIRST = 0xffff0001, TVI_LAST = 0xffff0002, TVI_SORT = 0xffff0003;
const TVIF_TEXT = 0x1, TVIF_IMAGE = 0x2, TVIF_PARAM = 0x4, TVIF_STATE = 0x8, TVIF_HANDLE = 0x10, TVIF_SELECTEDIMAGE = 0x20,
    TVIF_CHILDREN = 0x40, TVIF_INTEGRAL = 0x80, TVIF_EXPANDEDIMAGE = 0x200, TVIF_DI_SETITEM = 0x1000;
const TVIS_SELECTED = 0x2, TVIS_CUT = 0x4, TVIS_DROPHILITED = 0x8, TVIS_BOLD = 0x10, TVIS_EXPANDED = 0x20,
    TVIS_EXPANDEDONCE = 0x40, TVIS_OVERLAYMASK = 0xf00, TVIS_STATEIMAGEMASK = 0xf000;
const TVS_HASBUTTONS = 0x1, TVS_HASLINES = 0x2, TVS_LINESATROOT = 0x4, TVS_EDITLABELS = 0x8, TVS_DISABLEDRAGDROP = 0x10,
    TVS_SHOWSELALWAYS = 0x20, TVS_RTLREADING = 0x40, TVS_NOTOOLTIPS = 0x80, TVS_CHECKBOXES = 0x100, TVS_TRACKSELECT = 0x200,
    TVS_SINGLEEXPAND = 0x400, TVS_INFOTIP = 0x800, TVS_FULLROWSELECT = 0x1000, TVS_NOSCROLL = 0x2000,
    TVS_NONEVENHEIGHT = 0x4000, TVS_NOHSCROLL = 0x8000;
const TVS_EX_DOUBLEBUFFER = 0x4;
const TVE_COLLAPSE = 1, TVE_EXPAND = 2, TVE_TOGGLE = 3, TVE_COLLAPSERESET = 0x8000;
const TVC_UNKNOWN = 0, TVC_BYMOUSE = 1, TVC_BYKEYBOARD = 2;
const TVSIL_NORMAL = 0, TVSIL_STATE = 2;
const TVGN = { ROOT: 0, NEXT: 1, PREVIOUS: 2, PARENT: 3, CHILD: 4, FIRSTVISIBLE: 5, NEXTVISIBLE: 6, PREVIOUSVISIBLE: 7,
    DROPHILITE: 8, CARET: 9, LASTVISIBLE: 10, NEXTSELECTED: 11 };
const TVSI_NOSINGLEEXPAND = 0x8000;
const TVHT = { NOWHERE: 0x1, ONITEMICON: 0x2, ONITEMLABEL: 0x4, ONITEMINDENT: 0x8, ONITEMBUTTON: 0x10, ONITEMRIGHT: 0x20,
    ONITEMSTATEICON: 0x40, ABOVE: 0x100, BELOW: 0x200, TORIGHT: 0x400, TOLEFT: 0x800 };
const TVHT_ONITEM = TVHT.ONITEMICON | TVHT.ONITEMLABEL | TVHT.ONITEMSTATEICON;
const TVN_SELCHANGINGW = -450, TVN_SELCHANGEDW = -451, TVN_GETDISPINFOW = -452, TVN_SETDISPINFOW = -453,
    TVN_ITEMEXPANDINGW = -454, TVN_ITEMEXPANDEDW = -455, TVN_BEGINDRAGW = -456, TVN_BEGINRDRAGW = -457,
    TVN_DELETEITEMW = -458, TVN_BEGINLABELEDITW = -459, TVN_ENDLABELEDITW = -460, TVN_KEYDOWN = -412,
    TVN_GETINFOTIPW = -414, TVN_SINGLEEXPAND = -415;
const TVNRET_SKIPOLD = 1, TVNRET_SKIPNEW = 2;
const NM_CLICK = -2, NM_DBLCLK = -3, NM_RETURN = -4, NM_RCLICK = -5, NM_SETFOCUS = -7, NM_KILLFOCUS = -8,
    NM_CUSTOMDRAW = -12, NM_SETCURSOR = -17, NM_TOOLTIPSCREATED = -19, NM_TVSTATEIMAGECHANGING = -24;
const TTN_GETDISPINFOW = -530, TTN_SHOW = -521;
const CDDS_PREPAINT = 0x1, CDDS_POSTPAINT = 0x2, CDDS_ITEMPREPAINT = 0x10001, CDDS_ITEMPOSTPAINT = 0x10002;
const CDRF_NEWFONT = 0x2, CDRF_SKIPDEFAULT = 0x4, CDRF_NOTIFYPOSTPAINT = 0x10, CDRF_NOTIFYITEMDRAW = 0x20;
const CDIS_SELECTED = 0x1, CDIS_FOCUS = 0x10, CDIS_HOT = 0x40;
const TVP_GLYPH = 2, GLPS_CLOSED = 1, GLPS_OPENED = 2;
const BP_CHECKBOX = 3, CBS_UNCHECKEDNORMAL = 1, CBS_CHECKEDNORMAL = 5, TS_DRAW = 2;
const DFC_BUTTON = 4, DFCS_BUTTONCHECK = 0x0, DFCS_CHECKED = 0x400, DFCS_FLAT = 0x4000;
const COLOR_WINDOW = 5, COLOR_WINDOWTEXT = 8, COLOR_HIGHLIGHT = 13, COLOR_HIGHLIGHTTEXT = 14, COLOR_BTNFACE = 15,
    COLOR_GRAYTEXT = 17, COLOR_BTNTEXT = 18, COLOR_HOTLIGHT = 26, CLR_DEFAULT = 0xff000000, CLR_NONE = 0xffffffff;
const VK = { BACK: 0x08, RETURN: 0x0d, CONTROL: 0x11, ESCAPE: 0x1b, SPACE: 0x20, PRIOR: 0x21, NEXT: 0x22, END: 0x23,
    HOME: 0x24, LEFT: 0x25, UP: 0x26, RIGHT: 0x27, DOWN: 0x28, MULTIPLY: 0x6a, ADD: 0x6b, SUBTRACT: 0x6d };
const ETO_OPAQUE = 2, ETO_CLIPPED = 4, TRANSPARENT = 1, minimumIndent = 19;
const ILC_COLOR32 = 0x20, ILC_MASK = 0x1, ILD_TRANSPARENT = 0x1, ILD_SELECTED = 0x4;
const LPSTR_TEXTCALLBACKW = 0xffffffff, I_IMAGECALLBACK = -1, I_IMAGENONE = -2, I_CHILDRENCALLBACK = -1, I_CHILDRENAUTO = -2;
const WS_CHILD = 0x40000000, WS_POPUP = 0x80000000, WS_BORDER = 0x00800000, WS_CLIPSIBLINGS = 0x04000000,
    ES_AUTOHSCROLL = 0x80, ES_WANTRETURN = 0x1000;
const EM_SETSEL = 0x00b1, EM_SETLIMITTEXT = 0x00c5, EN_UPDATE = 0x0400;
const TTM_ADDTOOLW = 0x432, TTM_DELTOOLW = 0x433, TTM_RELAYEVENT = 0x407, TTM_ADJUSTRECT = 0x41f;
const TTF_TRANSPARENT = 0x100;
const editTimer = 2, endEditTimer = 0x7745; // Wine's TV_EDIT_TIMER; endEditTimer is this host's (see label editing)
const searchDelay = 450; // Wine's KEY_DELAY, the incremental search's gap between characters
const textCallbackCapacity = 260; // the buffer TVN_GETDISPINFOW's text goes into (MAX_PATH)

export function createTreeViewClass(context) {
    const { windows, call, send, withFrame, view, writeString, writeRect, fail, defWindowProc, paintWindow,
        parentOf, idOf, style, clientSize, cursor, createWindow } = context;
    const trees = new Map();
    let nextHandle = 0x10000;
    const failTree = problem => fail("SysTreeView32", problem);
    const treeOf = hwnd => {
        let tree = trees.get(hwnd >>> 0);
        if (!tree) trees.set(hwnd >>> 0, tree = { root: { handle: TVI_ROOT, parent: null, children: [], state: TVIS_EXPANDED, integral: 1 },
            items: new Map(), caret: null, dropHilite: null, hot: null, font: 0, defaultFont: 0, fonts: null, metrics: null,
            itemHeight: 0, customHeight: false, indent: minimumIndent, firstRow: 0, scrollX: 0, focused: false,
            bkColor: CLR_DEFAULT, textColor: CLR_DEFAULT, lineColor: CLR_DEFAULT, insertMarkColor: CLR_DEFAULT,
            insertMark: null, imageLists: [0, 0, 0], ownStateList: 0, extendedStyle: 0, scrollTime: 50,
            search: { text: "", time: -Infinity, single: 0 }, layout: null, edit: null, press: null, tooltip: 0,
            ownTooltip: 0, toolRow: null, trackingLeave: false, autoScroll: [0, 0] });
        return tree;
    };
    const invalidate = hwnd => { if (windows.isWindowVisible(hwnd)) windows.invalidateShownWindow(hwnd); };
    const colorOf = (value, fallback) => (value >>> 0) === CLR_DEFAULT ? call("user32!GetSysColor", fallback) : value >>> 0;
    const argbOf = color => (0xff000000 | ((color & 0xff) << 16) | (color & 0xff00) | ((color >>> 16) & 0xff)) >>> 0;
    const pointOf = lparam => [lparam << 16 >> 16, lparam >> 16];
    const needCreateWindow = what => {
        if (!createWindow) throw failTree(what + " needs the system classes' createWindow (system-classes.mjs passes none to SysTreeView32)");
        return createWindow;
    };

    // ------------------------------------------------------------------ the item tree
    const itemOf = (tree, handle) => (handle >>> 0) === TVI_ROOT ? tree.root : tree.items.get(handle >>> 0) ?? null;
    const levelOf = item => { let level = -1; for (let at = item; at.parent; at = at.parent) level++; return level; };
    const expanded = item => (item.state & TVIS_EXPANDED) !== 0;
    const siblings = item => item.parent.children;
    const isDescendant = (item, ancestor) => { for (let at = item?.parent; at; at = at.parent) if (at === ancestor) return true; return false; };
    const stateImageIndex = item => (item.state & TVIS_STATEIMAGEMASK) >>> 12;
    // The visible rows (the expanded items in order) and each one's first row unit (an item is iIntegral units
    // high); kept until the tree's shape or an expansion changes (touch).
    function layoutOf(tree) {
        if (tree.layout) return tree.layout;
        const items = [], tops = [];
        let units = 0;
        const walk = item => { for (const child of item.children) { items.push(child); tops.push(units); units += child.integral; if (expanded(child)) walk(child); } };
        walk(tree.root);
        return tree.layout = { items, tops, units, index: new Map(items.map((item, i) => [item, i])) };
    }
    const rows = tree => layoutOf(tree).items;
    const rowIndex = (tree, item) => layoutOf(tree).index.get(item) ?? -1;
    const touch = tree => { tree.layout = null; };
    const shownAncestry = item => { for (let at = item.parent; at && at.parent; at = at.parent) if (!expanded(at)) return false; return true; };

    function readText(at) {
        let text = "";
        for (; ; at += 2) { const unit = view().getUint16(at, true); if (!unit) break; text += String.fromCharCode(unit); }
        return text;
    }

    // ------------------------------------------------------------------ notifications
    // Sends WM_NOTIFY with a zeroed structure of `bytes` (NMHDR filled, then fill(frame)); read(frame), when
    // given, reads the structure back after the parent answered. Returns the answer, or { result, ...read }.
    function notify(hwnd, code, fill, bytes = 12, read) {
        const parent = parentOf(hwnd);
        if (!parent) return read ? { result: 0 } : 0;
        return withFrame(frame => {
            new Uint8Array(view().buffer, frame, bytes).fill(0);
            [hwnd, idOf(hwnd), code].forEach((v, i) => view().setInt32(frame + 4 * i, v, true));
            fill?.(frame);
            const result = send(parent, WM_NOTIFY, idOf(hwnd), frame);
            return read ? { result, ...read(frame) } : result;
        });
    }
    // A TVITEMW (mask TVIF_HANDLE | TVIF_STATE | TVIF_PARAM) at `at`.
    function writeTvItem(at, item, extraMask = 0) {
        if (!item) return;
        const data = view();
        [TVIF_HANDLE | TVIF_STATE | TVIF_PARAM | extraMask, item.handle, item.state, 0xffff].forEach((v, i) => data.setInt32(at + 4 * i, v, true));
        data.setInt32(at + 36, item.param, true);
    }
    // NMTREEVIEWW: NMHDR, action, itemOld and itemNew (TVITEMW), ptDrag.
    function notifyTree(hwnd, code, action, oldItem, newItem, point) {
        return notify(hwnd, code, frame => {
            view().setInt32(frame + 12, action, true);
            writeTvItem(frame + 16, oldItem);
            writeTvItem(frame + 56, newItem);
            if (point) { view().setInt32(frame + 96, point[0], true); view().setInt32(frame + 100, point[1], true); }
        }, 104);
    }

    // Callback fields: TVN_GETDISPINFOW (NMTVDISPINFOEXW: NMHDR, then TVITEMEXW with pszText at 28, cchTextMax
    // 32, iImage 36, iSelectedImage 40, cChildren 44, lParam 48, iExpandedImage 64) asks the parent; with
    // TVIF_DI_SETITEM in the answered mask the item keeps the answer.
    function askDisplayInfo(hwnd, item, mask) {
        return withFrame(buffer => {
            view().setUint16(buffer, 0, true);
            const answer = notify(hwnd, TVN_GETDISPINFOW, at => {
                const data = view();
                [mask, item.handle, item.state, 0xffff, buffer, textCallbackCapacity, item.image, item.selectedImage]
                    .forEach((v, i) => data.setInt32(at + 12 + 4 * i, v, true));
                data.setInt32(at + 48, item.param, true);
                data.setInt32(at + 64, item.expandedImage, true);
            }, 72, at => {
                const data = view(), pointer = data.getUint32(at + 28, true);
                return { mask: data.getUint32(at + 12, true), text: pointer && pointer !== LPSTR_TEXTCALLBACKW ? readText(pointer) : "",
                    image: data.getInt32(at + 36, true), selectedImage: data.getInt32(at + 40, true), children: data.getInt32(at + 44, true),
                    expandedImage: data.getInt32(at + 64, true) };
            });
            if (answer.mask & TVIF_DI_SETITEM) {
                if (mask & TVIF_TEXT) { item.text = answer.text; item.textCallback = false; }
                if (mask & TVIF_IMAGE) item.image = answer.image;
                if (mask & TVIF_SELECTEDIMAGE) item.selectedImage = answer.selectedImage;
                if (mask & TVIF_CHILDREN) item.childCount = answer.children;
                if (mask & TVIF_EXPANDEDIMAGE) item.expandedImage = answer.expandedImage;
            }
            return answer;
        });
    }
    const textOf = (hwnd, item) => item.textCallback ? askDisplayInfo(hwnd, item, TVIF_TEXT).text : item.text;
    function imageOf(hwnd, item, field, flag) {
        const value = item[field];
        return value === I_IMAGECALLBACK ? askDisplayInfo(hwnd, item, flag)[field] : value;
    }
    function hasChildren(hwnd, item) {
        if (item.childCount === null) return item.children.length > 0;
        if (item.childCount === I_CHILDRENCALLBACK) return askDisplayInfo(hwnd, item, TVIF_CHILDREN).children > 0;
        return item.childCount > 0;
    }

    // TVITEMEXW: mask, hItem, state, stateMask, pszText, cchTextMax, iImage, iSelectedImage, cChildren, lParam,
    // iIntegral, uStateEx, hwnd, iExpandedImage. TVIF_INTEGRAL and TVIF_EXPANDEDIMAGE only for the EX form
    // (exLength true: TVINSERTSTRUCTW's itemex, or a TVM_SETITEMW caller's TVITEMEXW; WinForms sends TVITEMW).
    function readItem(hwnd, at, item, ex) {
        const data = view(), mask = data.getUint32(at, true);
        if (mask & TVIF_TEXT) {
            const text = data.getUint32(at + 16, true);
            item.textCallback = text === LPSTR_TEXTCALLBACKW;
            item.text = item.textCallback ? "" : text ? readText(text) : "";
        }
        if (mask & TVIF_IMAGE) item.image = data.getInt32(at + 24, true);
        if (mask & TVIF_SELECTEDIMAGE) item.selectedImage = data.getInt32(at + 28, true);
        if (mask & TVIF_CHILDREN) {
            const count = data.getInt32(at + 32, true);
            item.childCount = count === I_CHILDRENAUTO ? null : count;
        }
        if (mask & TVIF_PARAM) item.param = data.getInt32(at + 36, true);
        if (mask & TVIF_STATE) {
            // TVIS_SELECTED follows the caret (TVM_SELECTITEM), so a caller's value for it is ignored.
            const stateMask = data.getUint32(at + 12, true) & ~TVIS_SELECTED, value = data.getUint32(at + 8, true);
            item.state = (item.state & ~stateMask) | (value & stateMask);
        }
        if (ex && (mask & TVIF_INTEGRAL)) item.integral = Math.max(1, data.getInt32(at + 40, true));
        if (ex && (mask & TVIF_EXPANDEDIMAGE)) item.expandedImage = data.getInt32(at + 52, true);
        return item;
    }
    function writeItem(hwnd, at, item) {
        const data = view(), mask = data.getUint32(at, true);
        if (mask & TVIF_TEXT) {
            const buffer = data.getUint32(at + 16, true), capacity = data.getInt32(at + 20, true);
            if (item.textCallback) data.setUint32(at + 16, LPSTR_TEXTCALLBACKW, true);
            else if (buffer && capacity > 0) writeString(buffer, item.text.slice(0, capacity - 1));
        }
        if (mask & TVIF_IMAGE) view().setInt32(at + 24, item.image, true);
        if (mask & TVIF_SELECTEDIMAGE) view().setInt32(at + 28, item.selectedImage, true);
        if (mask & TVIF_CHILDREN) view().setInt32(at + 32, item.childCount === I_CHILDRENCALLBACK ? I_CHILDRENCALLBACK : hasChildren(hwnd, item) ? 1 : 0, true);
        if (mask & TVIF_PARAM) view().setInt32(at + 36, item.param, true);
        if (mask & TVIF_STATE) view().setUint32(at + 8, item.state & view().getUint32(at + 12, true), true);
        if (mask & TVIF_INTEGRAL) view().setInt32(at + 40, item.integral, true);
    }

    // ------------------------------------------------------------------ fonts and metrics
    // The font the items use: WM_SETFONT's, else the icon title font (Wine's and comctl32's default).
    function baseFont(hwnd) {
        const tree = treeOf(hwnd);
        if (tree.font) return tree.font;
        if (!tree.defaultFont) tree.defaultFont = withFrame(frame => {
            if (!call("user32!SystemParametersInfoW", 0x1f, 92, frame, 0)) throw failTree("SPI_GETICONTITLELOGFONT failed");
            return call("gdi32!CreateFontIndirectW", frame);
        });
        return tree.defaultFont;
    }
    // The base font made bold (TVIS_BOLD), underlined (the TVS_TRACKSELECT hot item) or both, made on demand
    // from its LOGFONTW (lfWeight at 16, lfUnderline at 21) and dropped when the base font changes.
    function fontFor(hwnd, bold, underline) {
        const tree = treeOf(hwnd), base = baseFont(hwnd);
        if (!bold && !underline) return base;
        if (tree.fonts?.base !== base) { releaseFonts(tree); tree.fonts = { base }; }
        const key = (bold ? "b" : "") + (underline ? "u" : "");
        tree.fonts[key] ??= withFrame(frame => {
            if (!call("gdi32!GetObjectW", base, 92, frame)) throw failTree("the font 0x" + base.toString(16) + " has no LOGFONTW");
            if (bold) view().setInt32(frame + 16, 700, true); // FW_BOLD
            if (underline) view().setUint8(frame + 21, 1);
            return call("gdi32!CreateFontIndirectW", frame);
        });
        return tree.fonts[key];
    }
    function releaseFonts(tree) {
        if (!tree.fonts) return;
        for (const [key, font] of Object.entries(tree.fonts)) if (key !== "base" && font) call("gdi32!DeleteObject", font);
        tree.fonts = null;
    }
    const isHot = (hwnd, item) => item === treeOf(hwnd).hot && (style(hwnd) & TVS_TRACKSELECT) !== 0;
    const itemFont = (hwnd, item) => fontFor(hwnd, (item.state & TVIS_BOLD) !== 0, isHot(hwnd, item));

    function metrics(hwnd) {
        const tree = treeOf(hwnd), font = baseFont(hwnd);
        if (tree.metrics?.font !== font) tree.metrics = withFrame(frame => {
            const dc = call("gdi32!CreateCompatibleDC", 0);
            try {
                call("gdi32!SelectObject", dc, font);
                call("gdi32!GetTextMetricsW", dc, frame);
                return { font, textHeight: view().getInt32(frame, true), externalLeading: view().getInt32(frame + 16, true),
                    maxCharWidth: view().getInt32(frame + 24, true), widths: new Map() };
            } finally {
                call("gdi32!DeleteDC", dc);
            }
        });
        return tree.metrics;
    }
    // An image list's image size, [0, 0] without one.
    function imageSize(handle) {
        if (!handle) return [0, 0];
        return withFrame(frame => call("comctl32!ImageList_GetIconSize", handle, frame, frame + 4)
            ? [view().getInt32(frame, true), view().getInt32(frame + 4, true)] : [0, 0]);
    }
    function naturalHeight(hwnd) {
        const { textHeight, externalLeading } = metrics(hwnd);
        const height = Math.max(16, textHeight + externalLeading + 2, imageSize(treeOf(hwnd).imageLists[TVSIL_NORMAL])[1]);
        return style(hwnd) & TVS_NONEVENHEIGHT ? height : height & ~1;
    }
    const itemHeight = hwnd => { const tree = treeOf(hwnd); return tree.customHeight ? tree.itemHeight : naturalHeight(hwnd); };
    // A label's width: the text's in the item's font, plus 4.
    function labelWidth(hwnd, item) {
        const text = textOf(hwnd, item), font = itemFont(hwnd, item), m = metrics(hwnd), key = font + "\u0000" + text;
        let width = m.widths.get(key);
        if (width === undefined) {
            width = !text ? 0 : withFrame(frame => {
                const dc = call("gdi32!CreateCompatibleDC", 0);
                try {
                    call("gdi32!SelectObject", dc, font);
                    call("gdi32!GetTextExtentPoint32W", dc, writeString(frame + 64, text), text.length, frame);
                    return view().getInt32(frame, true);
                } finally {
                    call("gdi32!DeleteDC", dc);
                }
            });
            if (m.widths.size > 4096) m.widths.clear();
            m.widths.set(key, width);
        }
        return width + 4;
    }
    // An item's horizontal metrics (client x): the lines column, its centre, the state image, the image, the
    // label's start and width (Wine's TREEVIEW_ComputeItemInternalMetrics).
    function columns(hwnd, item) {
        const tree = treeOf(hwnd), s = style(hwnd);
        const linesAtRoot = (s & (TVS_LINESATROOT | TVS_HASLINES | TVS_HASBUTTONS)) > TVS_LINESATROOT;
        const lines = tree.indent * (linesAtRoot ? levelOf(item) : levelOf(item) - 1) - tree.scrollX;
        const state = lines + tree.indent;
        const stateWidth = tree.imageLists[TVSIL_STATE] && stateImageIndex(item) ? imageSize(tree.imageLists[TVSIL_STATE])[0] : 0;
        const image = state + stateWidth;
        const text = image + imageSize(tree.imageLists[TVSIL_NORMAL])[0];
        return { lines, center: Math.trunc((lines + state) / 2), state, image, text, width: labelWidth(hwnd, item) };
    }
    const visibleRowCount = hwnd => Math.max(0, Math.floor(clientSize(hwnd)[1] / itemHeight(hwnd)));
    // A row's top and bottom in client pixels.
    function rowSpan(hwnd, row) {
        const tree = treeOf(hwnd), { tops, items } = layoutOf(tree), height = itemHeight(hwnd);
        const top = (tops[row] - (tops[tree.firstRow] ?? 0)) * height;
        return [top, top + items[row].integral * height];
    }

    function checkStyle(hwnd) {
        if (style(hwnd) & TVS_RTLREADING) throw failTree("right-to-left reading order (TVS_RTLREADING) is not implemented");
    }

    // ------------------------------------------------------------------ scrolling
    // The first row index that still fills the client area at the end (all rows fit: 0).
    function lastFirstRow(hwnd) {
        const { tops, units, items } = layoutOf(treeOf(hwnd)), visible = visibleRowCount(hwnd);
        for (let i = 0; i < items.length; i++) if (units - tops[i] <= visible) return i;
        return Math.max(0, items.length - 1);
    }
    // The row containing a row unit.
    function rowAtUnit(tree, unit) {
        const { tops } = layoutOf(tree);
        let row = 0;
        while (row + 1 < tops.length && tops[row + 1] <= unit) row++;
        return row;
    }
    function updateScrollBars(hwnd) {
        const tree = treeOf(hwnd);
        // Nothing to measure before WM_SETFONT and the first item (WinForms sets the font after creating).
        if (clientSize(hwnd)[1] <= 0 || (!tree.font && !tree.items.size)) return;
        const { items, tops, units } = layoutOf(tree), visible = visibleRowCount(hwnd), [width] = clientSize(hwnd);
        tree.firstRow = Math.max(0, Math.min(tree.firstRow, lastFirstRow(hwnd)));
        if (style(hwnd) & TVS_NOSCROLL) return;
        const widest = items.reduce((most, item) => { const c = columns(hwnd, item); return Math.max(most, c.text + c.width + tree.scrollX); }, 0);
        const horizontal = !(style(hwnd) & TVS_NOHSCROLL);
        if (horizontal) tree.scrollX = Math.max(0, Math.min(tree.scrollX, widest - width));
        withFrame(frame => {
            const set = (bar, max, page, pos) => {
                [28, 0x1 | 0x2 | 0x4, 0, max, page, pos, 0].forEach((v, i) => view().setInt32(frame + 4 * i, v, true));
                call("user32!SetScrollInfo", hwnd, bar, frame, 1);
            };
            const vOverflow = units > visible;
            set(1, vOverflow ? units - 1 : 0, vOverflow ? visible : 0, tops[tree.firstRow] ?? 0);
            if (horizontal) { const hOverflow = widest > width; set(0, hOverflow ? widest - 1 : 0, hOverflow ? width : 0, tree.scrollX); }
        });
    }
    function scrollTo(hwnd, firstRow, scrollX = treeOf(hwnd).scrollX) {
        const tree = treeOf(hwnd);
        firstRow = Math.max(0, Math.min(firstRow, lastFirstRow(hwnd)));
        scrollX = Math.max(0, scrollX);
        if (firstRow === tree.firstRow && scrollX === tree.scrollX) return;
        tree.firstRow = firstRow;
        tree.scrollX = scrollX;
        updateScrollBars(hwnd);
        invalidate(hwnd);
    }
    function relayout(hwnd) { touch(treeOf(hwnd)); updateScrollBars(hwnd); invalidate(hwnd); }

    // ------------------------------------------------------------------ expanding and selecting
    // Expands, collapses or toggles; `user` expansion always notifies, TVM_EXPAND only until TVIS_EXPANDEDONCE.
    function expand(hwnd, item, action, user) {
        const tree = treeOf(hwnd);
        if (!item || item === tree.root) return false;
        if (action === TVE_TOGGLE) action = expanded(item) ? TVE_COLLAPSE : TVE_EXPAND;
        if (action === TVE_EXPAND && (expanded(item) || !hasChildren(hwnd, item))) return action === TVE_EXPAND && expanded(item);
        if (action === TVE_COLLAPSE && !expanded(item)) return false;
        const notifies = user || !(item.state & TVIS_EXPANDEDONCE);
        if (notifies && notifyTree(hwnd, TVN_ITEMEXPANDINGW, action, null, item)) return false;
        if (action === TVE_EXPAND) item.state |= TVIS_EXPANDED | TVIS_EXPANDEDONCE;
        else {
            item.state &= ~TVIS_EXPANDED;
            touch(tree);
            if (tree.caret && isDescendant(tree.caret, item)) select(hwnd, item, TVC_UNKNOWN);
        }
        touch(tree);
        if (notifies) notifyTree(hwnd, TVN_ITEMEXPANDEDW, action, null, item);
        relayout(hwnd);
        return true;
    }
    // TVE_COLLAPSE | TVE_COLLAPSERESET: collapses (notifying as TVM_EXPAND does), then deletes the children and
    // forgets TVIS_EXPANDEDONCE, so the next expansion notifies again.
    function collapseReset(hwnd, item) {
        if (!item || item === treeOf(hwnd).root) return false;
        expand(hwnd, item, TVE_COLLAPSE, false);
        for (const child of [...item.children]) remove(hwnd, child);
        item.state &= ~(TVIS_EXPANDED | TVIS_EXPANDEDONCE);
        relayout(hwnd);
        return true;
    }
    function ensureVisible(hwnd, item) {
        const tree = treeOf(hwnd);
        for (let at = item.parent; at && at !== tree.root; at = at.parent) if (!expanded(at)) expand(hwnd, at, TVE_EXPAND, true);
        const row = rowIndex(tree, item);
        if (row < 0) return;
        const { tops } = layoutOf(tree), visible = Math.max(1, visibleRowCount(hwnd));
        if (row < tree.firstRow) scrollTo(hwnd, row);
        else if (tops[row] + item.integral > tops[tree.firstRow] + visible) {
            let first = tree.firstRow;
            while (first < row && tops[row] + item.integral - tops[first] > visible) first++;
            scrollTo(hwnd, first);
        }
    }
    // Moves the caret: TVN_SELCHANGINGW (non-zero cancels), the change, TVN_SELCHANGEDW; the caret is made visible.
    function select(hwnd, item, cause) {
        const tree = treeOf(hwnd), previous = tree.caret;
        if (item === previous) { if (item) ensureVisible(hwnd, item); return true; }
        if (notifyTree(hwnd, TVN_SELCHANGINGW, cause, previous, item)) return false;
        if (previous && tree.items.has(previous.handle)) previous.state &= ~TVIS_SELECTED;
        tree.caret = item;
        if (item) item.state |= TVIS_SELECTED;
        if (item) ensureVisible(hwnd, item);
        invalidate(hwnd);
        notifyTree(hwnd, TVN_SELCHANGEDW, cause, previous, item);
        return true;
    }
    // TVS_SINGLEEXPAND after a user selection (Wine's TREEVIEW_SingleExpand): TVN_SINGLEEXPAND, then the old
    // selection and its ancestors that are not the new item's collapse (not with Ctrl held), and the new item
    // expands.
    function singleExpand(hwnd, previous, item) {
        if (!(style(hwnd) & TVS_SINGLEEXPAND) || treeOf(hwnd).edit || !item) return;
        const answer = notifyTree(hwnd, TVN_SINGLEEXPAND, TVC_UNKNOWN, previous, item);
        if (!(answer & TVNRET_SKIPOLD) && previous && call("user32!GetKeyState", VK.CONTROL) >= 0) {
            for (let at = previous; at && at !== treeOf(hwnd).root; at = at.parent)
                if (at !== item && !isDescendant(item, at)) expand(hwnd, at, TVE_COLLAPSE, true);
        }
        if (!(answer & TVNRET_SKIPNEW)) expand(hwnd, item, TVE_EXPAND, true);
    }
    function userSelect(hwnd, item, cause) {
        const previous = treeOf(hwnd).caret;
        if (select(hwnd, item, cause)) singleExpand(hwnd, previous, item);
    }

    // ------------------------------------------------------------------ inserting, removing, sorting
    // Text order for TVI_SORT and TVM_SORTCHILDREN: lstrcmpiW (CompareStringW, NORM_IGNORECASE); here the
    // en-US collation ignoring case, as the list box's LBS_SORT does (TO RECORD against Windows).
    const compareText = (a, b) => a.localeCompare(b, "en-US", { sensitivity: "accent" });
    function insert(hwnd, at) {
        const tree = treeOf(hwnd), data = view();
        const parentHandle = data.getUint32(at, true), after = data.getUint32(at + 4, true);
        const parent = parentHandle === 0 ? tree.root : itemOf(tree, parentHandle);
        if (!parent) return 0;
        const item = readItem(hwnd, at + 8, { handle: nextHandle++, parent, children: [], text: "", textCallback: false, image: 0,
            selectedImage: 0, expandedImage: I_IMAGENONE, param: 0, state: 0, childCount: null, integral: 1 }, true);
        // TVS_CHECKBOXES: an item without a state image shows the unchecked box.
        if ((style(hwnd) & TVS_CHECKBOXES) && !stateImageIndex(item)) item.state |= 1 << 12;
        const list = parent.children;
        if (after === TVI_FIRST) list.unshift(item);
        else if (after === TVI_LAST || after === TVI_ROOT || after === 0) list.push(item);
        else if (after === TVI_SORT) {
            const text = textOf(hwnd, item);
            const index = list.findIndex(sibling => compareText(text, textOf(hwnd, sibling)) < 0);
            list.splice(index < 0 ? list.length : index, 0, item);
        } else {
            const index = list.findIndex(sibling => sibling.handle === after);
            list.splice(index < 0 ? list.length : index + 1, 0, item);
        }
        tree.items.set(item.handle, item);
        relayout(hwnd);
        return item.handle;
    }
    function remove(hwnd, item) {
        const tree = treeOf(hwnd);
        if (tree.edit && (tree.edit.item === item || isDescendant(tree.edit.item, item) || item === tree.root)) endEdit(hwnd, true);
        const removeTree = node => {
            for (const child of [...node.children]) removeTree(child);
            node.children = [];
            if (node === tree.root) return;
            notifyTree(hwnd, TVN_DELETEITEMW, TVC_UNKNOWN, node, null);
            tree.items.delete(node.handle);
            if (tree.dropHilite === node) tree.dropHilite = null;
            if (tree.hot === node) tree.hot = null;
            if (tree.insertMark?.item === node) tree.insertMark = null;
            if (tree.press?.item === node) tree.press.item = null;
        };
        let successor = null;
        if (tree.caret && (tree.caret === item || isDescendant(tree.caret, item)) && item !== tree.root) {
            const list = siblings(item), index = list.indexOf(item);
            successor = list[index + 1] ?? (item.parent !== tree.root ? item.parent : list[index - 1] ?? null);
        }
        if (item === tree.root || (tree.caret && (tree.caret === item || isDescendant(tree.caret, item)))) tree.caret = null;
        removeTree(item);
        if (item !== tree.root) siblings(item).splice(siblings(item).indexOf(item), 1);
        touch(tree);
        if (successor) select(hwnd, successor, TVC_UNKNOWN);
        relayout(hwnd);
        return 1;
    }
    // TVM_SORTCHILDREN: the children by text (stable), and with fRecurse every level below.
    function sortChildren(hwnd, item, recurse) {
        const keyed = item.children.map((child, i) => ({ child, i, text: textOf(hwnd, child) }));
        keyed.sort((a, b) => compareText(a.text, b.text) || a.i - b.i);
        item.children = keyed.map(entry => entry.child);
        if (recurse) item.children.forEach(child => sortChildren(hwnd, child, true));
    }

    // ------------------------------------------------------------------ hit testing
    function hitTest(hwnd, x, y) {
        const tree = treeOf(hwnd), [width, height] = clientSize(hwnd);
        let flags = 0;
        if (y < 0) flags |= TVHT.ABOVE; else if (y >= height) flags |= TVHT.BELOW;
        if (x < 0) flags |= TVHT.TOLEFT; else if (x >= width) flags |= TVHT.TORIGHT;
        if (flags) return { item: null, flags };
        const { tops, items } = layoutOf(tree);
        if (!items.length) return { item: null, flags: TVHT.NOWHERE };
        const unit = (tops[tree.firstRow] ?? 0) + Math.floor(y / itemHeight(hwnd));
        const row = rowAtUnit(tree, unit), item = items[row];
        if (!item || unit >= tops[row] + item.integral) return { item: null, flags: TVHT.NOWHERE };
        const c = columns(hwnd, item), s = style(hwnd);
        if (x < c.lines) return { item, flags: TVHT.ONITEMINDENT };
        if (x < c.state) {
            const buttons = (s & TVS_HASBUTTONS) && hasChildren(hwnd, item) && (levelOf(item) > 0 || (s & TVS_LINESATROOT));
            return { item, flags: buttons ? TVHT.ONITEMBUTTON : TVHT.ONITEMINDENT };
        }
        if (x < c.image) return { item, flags: TVHT.ONITEMSTATEICON };
        if (x < c.text) return { item, flags: TVHT.ONITEMICON };
        if (x < c.text + c.width) return { item, flags: TVHT.ONITEMLABEL };
        return { item, flags: TVHT.ONITEMRIGHT };
    }

    // ------------------------------------------------------------------ check boxes (TVS_CHECKBOXES)
    // The state image list the control makes: 16 x 16 images, blank, unchecked and checked, cut from a strip
    // drawn on COLOR_WINDOW (Wine's TREEVIEW_InitCheckboxes; themed, the BUTTON theme's check box at its drawn
    // size, centred in the cell: TO RECORD) and masked by that colour.
    function makeCheckBoxImages(hwnd) {
        return withFrame(frame => {
            const theme = call("uxtheme!OpenThemeData", hwnd, writeString(frame + 200, "Button"));
            let cell = 16, glyph = [12, 12];
            if (theme) {
                call("uxtheme!GetThemePartSize", theme, 0, BP_CHECKBOX, CBS_UNCHECKEDNORMAL, 0, TS_DRAW, frame + 96);
                glyph = [view().getInt32(frame + 96, true), view().getInt32(frame + 100, true)];
                cell = Math.max(16, glyph[0] + 3, glyph[1] + 3);
            }
            const list = call("comctl32!ImageList_Create", cell, cell, ILC_COLOR32 | ILC_MASK, 3, 0);
            const dc = call("gdi32!CreateCompatibleDC", 0), bitmap = call("gdi32!CreateBitmap", cell * 3, cell, 1, 32, 0);
            const previous = call("gdi32!SelectObject", dc, bitmap);
            try {
                call("user32!FillRect", dc, writeRect(frame, [0, 0, cell * 3, cell]), call("user32!GetSysColorBrush", COLOR_WINDOW));
                for (const [index, checked] of [[1, false], [2, true]]) {
                    if (theme) {
                        const left = cell * index + ((cell - glyph[0]) >> 1), top = (cell - glyph[1]) >> 1;
                        call("uxtheme!DrawThemeBackground", theme, dc, BP_CHECKBOX, checked ? CBS_CHECKEDNORMAL : CBS_UNCHECKEDNORMAL,
                            writeRect(frame, [left, top, left + glyph[0], top + glyph[1]]), 0);
                    } else call("user32!DrawFrameControl", dc, writeRect(frame, [cell * index + 2, 2, cell * index + 14, 14]), DFC_BUTTON,
                        DFCS_BUTTONCHECK | DFCS_FLAT | (checked ? DFCS_CHECKED : 0));
                }
            } finally {
                call("gdi32!SelectObject", dc, previous);
                call("gdi32!DeleteDC", dc);
                if (theme) call("uxtheme!CloseThemeData", theme);
            }
            call("comctl32!ImageList_AddMasked", list, bitmap, call("user32!GetSysColor", COLOR_WINDOW));
            call("gdi32!DeleteObject", bitmap);
            return list;
        });
    }
    function initCheckBoxes(hwnd) {
        const tree = treeOf(hwnd);
        if (!tree.ownStateList) {
            tree.ownStateList = makeCheckBoxImages(hwnd);
            tree.imageLists[TVSIL_STATE] = tree.ownStateList;
        }
        for (const item of tree.items.values()) if (!stateImageIndex(item)) item.state |= 1 << 12;
        relayout(hwnd);
    }
    function dropCheckBoxes(hwnd) {
        const tree = treeOf(hwnd);
        if (tree.ownStateList && tree.imageLists[TVSIL_STATE] === tree.ownStateList) {
            tree.imageLists[TVSIL_STATE] = 0;
            call("comctl32!ImageList_Destroy", tree.ownStateList);
        }
        tree.ownStateList = 0;
        relayout(hwnd);
    }
    // A user toggle (a press on the box, Space, a double click on it): NM_TVSTATEIMAGECHANGING
    // (NMTVSTATEIMAGECHANGING: hti at 12, the old index at 16, the new at 20), then states 1 and 2 swap.
    function toggleCheckBox(hwnd, item) {
        if (!(style(hwnd) & TVS_CHECKBOXES) || !item) return;
        const current = stateImageIndex(item), next = current === 1 ? 2 : current === 2 ? 1 : current;
        notify(hwnd, NM_TVSTATEIMAGECHANGING, at => {
            view().setUint32(at + 12, item.handle, true);
            view().setInt32(at + 16, current, true);
            view().setInt32(at + 20, next, true);
        }, 24);
        if (!treeOf(hwnd).items.has(item.handle)) return;
        item.state = (item.state & ~TVIS_STATEIMAGEMASK) | (next << 12);
        invalidate(hwnd);
    }

    // ------------------------------------------------------------------ painting
    function paint(hwnd, hdc) {
        checkStyle(hwnd);
        const tree = treeOf(hwnd), s = style(hwnd), [width, height] = clientSize(hwnd);
        const { items: all } = layoutOf(tree);
        const background = colorOf(tree.bkColor, COLOR_WINDOW), foreground = colorOf(tree.textColor, COLOR_WINDOWTEXT);
        const enabled = windows.isWindowEnabled(hwnd);
        const gdi = windows.gdi?.();
        if (!gdi) throw failTree("painting needs the launch's GDI host");
        const normalList = tree.imageLists[TVSIL_NORMAL], stateList = tree.imageLists[TVSIL_STATE];
        const normalSize = imageSize(normalList), stateSize = imageSize(stateList);
        withFrame(frame => {
            const brush = call("gdi32!CreateSolidBrush", background);
            call("user32!FillRect", hdc, writeRect(frame, [0, 0, width, height]), brush);
            call("gdi32!DeleteObject", brush);
            const customDraw = (stage, item, rect, colors) => notify(hwnd, NM_CUSTOMDRAW, at => {
                const data = view();
                data.setUint32(at + 12, stage, true);
                data.setUint32(at + 16, hdc, true);
                rect.forEach((v, i) => data.setInt32(at + 20 + 4 * i, v, true));
                if (item) {
                    data.setUint32(at + 36, item.handle, true);
                    data.setUint32(at + 40, (item.state & TVIS_SELECTED ? CDIS_SELECTED : 0) | (item === tree.caret && tree.focused ? CDIS_FOCUS : 0)
                        | (isHot(hwnd, item) ? CDIS_HOT : 0), true);
                    data.setInt32(at + 44, item.param, true);
                    data.setUint32(at + 48, colors.text, true);
                    data.setUint32(at + 52, colors.back, true);
                    data.setInt32(at + 56, levelOf(item), true);
                }
            }, 60, at => item ? { text: view().getUint32(at + 48, true), back: view().getUint32(at + 52, true) } : {});
            const pre = customDraw(CDDS_PREPAINT, null, [0, 0, width, height], {}).result;
            const theme = call("uxtheme!OpenThemeData", hwnd, writeString(frame + 160, "TreeView"));
            const saved = call("gdi32!SaveDC", hdc);
            try {
                if (all.length) call("gdi32!SelectObject", hdc, baseFont(hwnd));
                call("gdi32!SetBkMode", hdc, TRANSPARENT);
                const lineArgb = argbOf(colorOf(tree.lineColor, COLOR_GRAYTEXT));
                const dotted = rect => { if (rect[2] > rect[0] && rect[3] > rect[1]) gdi.composite(hdc, "SysTreeView32 lines", rect, null,
                    (x, y) => ((rect[0] + x + rect[1] + y) & 1) === 0 ? lineArgb : null); };
                const solid = (rect, color) => { const b = call("gdi32!CreateSolidBrush", color); call("user32!FillRect", hdc, writeRect(frame, rect), b); call("gdi32!DeleteObject", b); };
                let glyph = null;
                if (theme && (s & TVS_HASBUTTONS)) {
                    call("uxtheme!GetThemePartSize", theme, hdc, TVP_GLYPH, GLPS_CLOSED, 0, TS_DRAW, frame + 96);
                    glyph = [view().getInt32(frame + 96, true), view().getInt32(frame + 100, true)];
                }
                const linesAtRoot = (s & TVS_LINESATROOT) !== 0;
                for (let row = tree.firstRow; row < all.length; row++) {
                    const [top, bottom] = rowSpan(hwnd, row);
                    if (top >= height) break;
                    const item = all[row], c = columns(hwnd, item), level = levelOf(item);
                    const selected = (item.state & TVIS_SELECTED) !== 0 || item === tree.dropHilite;
                    const colors = { text: foreground, back: background };
                    if (selected && enabled && (tree.focused || item === tree.dropHilite)) colors.text = call("user32!GetSysColor", COLOR_HIGHLIGHTTEXT), colors.back = call("user32!GetSysColor", COLOR_HIGHLIGHT);
                    else if (selected && enabled && (s & TVS_SHOWSELALWAYS)) colors.text = call("user32!GetSysColor", COLOR_BTNTEXT), colors.back = call("user32!GetSysColor", COLOR_BTNFACE);
                    else if (isHot(hwnd, item) && enabled) colors.text = call("user32!GetSysColor", COLOR_HOTLIGHT);
                    if (!enabled) colors.text = call("user32!GetSysColor", COLOR_GRAYTEXT);
                    let itemResult = 0;
                    const rowRect = [0, top, width, bottom];
                    const font = itemFont(hwnd, item);
                    call("gdi32!SelectObject", hdc, font);
                    if (pre & CDRF_NOTIFYITEMDRAW) {
                        const save = call("gdi32!SaveDC", hdc);
                        const answer = customDraw(CDDS_ITEMPREPAINT, item, rowRect, colors);
                        itemResult = answer.result;
                        colors.text = answer.text; colors.back = answer.back;
                        if (!(itemResult & CDRF_NEWFONT)) { call("gdi32!RestoreDC", hdc, save); call("gdi32!SelectObject", hdc, font); }
                        if (itemResult & CDRF_SKIPDEFAULT) continue;
                        if (!tree.items.has(item.handle)) continue;
                    }
                    // The lines and button sit in the item's first row (Wine centres them on the whole item;
                    // TO RECORD for iIntegral > 1).
                    const centerY = Math.trunc((top + bottom) / 2);
                    const centerLine = (s & TVS_HASLINES) ? (centerY + 2) & ~1 : centerY;
                    if ((s & TVS_HASLINES) && (level > 0 || linesAtRoot)) {
                        dotted([c.center, centerLine, c.state, centerLine + 1]);
                        const list = siblings(item), index = list.indexOf(item);
                        if (index > 0 || item.parent !== tree.root) dotted([c.center, top, c.center + 1, centerLine]);
                        if (index < list.length - 1) dotted([c.center, centerLine, c.center + 1, bottom + 1]);
                        for (let ancestor = item.parent; ancestor && ancestor !== tree.root && (levelOf(ancestor) > 0 || linesAtRoot); ancestor = ancestor.parent) {
                            const ancestorList = siblings(ancestor);
                            if (ancestorList.indexOf(ancestor) < ancestorList.length - 1) {
                                const x = columns(hwnd, ancestor).center;
                                dotted([x, top, x + 1, bottom + 1]);
                            }
                        }
                    }
                    const showsButton = (s & TVS_HASBUTTONS) && (level > 0 || linesAtRoot) && hasChildren(hwnd, item);
                    if (showsButton && !theme) {
                        // Visual styles off: comctl32 v5's expand box, the documented classic look with Wine's
                        // drawing (treeview.c TREEVIEW_DrawItemLines; TO RECORD against a Windows oracle): a 9 x 9
                        // box centred on the item's line, framed in the line colour (TVM_SETLINECOLOR, COLOR_GRAYTEXT
                        // by default) and filled with the background; inside, a 5-pixel minus in the text colour, and
                        // for a collapsed item the 5-pixel vertical stroke that makes it a plus.
                        const box = [c.center - 4, centerLine - 4, c.center + 5, centerLine + 5];
                        solid(box, colorOf(tree.lineColor, COLOR_GRAYTEXT));
                        solid([box[0] + 1, box[1] + 1, box[2] - 1, box[3] - 1], background);
                        solid([box[0] + 2, centerLine, box[2] - 2, centerLine + 1], foreground);
                        if (!expanded(item)) solid([c.center, box[1] + 2, c.center + 1, box[3] - 2], foreground);
                    }
                    if (showsButton && glyph) {
                        const left = c.center - Math.trunc(glyph[0] / 2), glyphTop = centerLine - Math.trunc(glyph[1] / 2);
                        call("uxtheme!DrawThemeBackground", theme, hdc, TVP_GLYPH, expanded(item) ? GLPS_OPENED : GLPS_CLOSED,
                            writeRect(frame, [left, glyphTop, left + glyph[0], glyphTop + glyph[1]]), 0);
                    }
                    // The state image, then the normal image (selected / expanded variants), centred on the row.
                    const stateIndex = stateImageIndex(item);
                    if (stateList && stateIndex)
                        call("comctl32!ImageList_Draw", stateList, stateIndex, hdc, c.state, centerY - Math.trunc(stateSize[1] / 2), ILD_TRANSPARENT);
                    if (normalList) {
                        let image = imageOf(hwnd, item, "image", TVIF_IMAGE);
                        if ((item.state & TVIS_SELECTED)) image = imageOf(hwnd, item, "selectedImage", TVIF_SELECTEDIMAGE);
                        else if (expanded(item) && item.expandedImage !== I_IMAGENONE) image = imageOf(hwnd, item, "expandedImage", TVIF_EXPANDEDIMAGE);
                        const imageStyle = ILD_TRANSPARENT | (item.state & TVIS_OVERLAYMASK) | (item.state & TVIS_CUT ? ILD_SELECTED : 0);
                        if (image >= 0) call("comctl32!ImageList_Draw", normalList, image, hdc, c.image, centerY - Math.trunc(normalSize[1] / 2), imageStyle);
                    }
                    const text = textOf(hwnd, item);
                    const textRect = (s & TVS_FULLROWSELECT) && !(s & TVS_HASLINES) ? [0, top, width, bottom] : [c.text, top, c.text + c.width, bottom];
                    call("gdi32!SetTextColor", hdc, colors.text);
                    const opaque = colors.back !== background || selected;
                    if (opaque) call("gdi32!SetBkColor", hdc, colors.back);
                    call("gdi32!GetTextMetricsW", hdc, frame + 200);
                    const textTop = top + Math.trunc((bottom - top - view().getInt32(frame + 200, true)) / 2);
                    call("gdi32!ExtTextOutW", hdc, c.text + 2, textTop, ETO_CLIPPED | (opaque ? ETO_OPAQUE : 0), writeRect(frame + 16, textRect),
                        writeString(frame + 260, text), text.length, 0);
                    // The caret's focus rectangle, unless the window's UI state hides focus cues.
                    if (item === tree.caret && tree.focused && !tree.edit && !(send(hwnd, WM_QUERYUISTATE, 0, 0) & 0x1))
                        call("user32!DrawFocusRect", hdc, writeRect(frame + 16, textRect));
                    if (tree.insertMark?.item === item) drawInsertMark(hwnd, hdc, frame, c, top, bottom);
                    if (itemResult & CDRF_NOTIFYPOSTPAINT) customDraw(CDDS_ITEMPOSTPAINT, item, rowRect, colors);
                }
            } finally {
                call("gdi32!RestoreDC", hdc, saved);
                if (theme) call("uxtheme!CloseThemeData", theme);
            }
            if (pre & CDRF_NOTIFYPOSTPAINT) customDraw(CDDS_POSTPAINT, null, [0, 0, width, height], {});
        });
    }
    // TVM_SETINSERTMARK's mark (Wine's TREEVIEW_DrawItem): a 2-pixel line in the insert mark colour (black by
    // default) across the label 2 pixels beyond each end, at the row's top (before) or bottom (after), with a
    // 7-pixel tick at each end (TO RECORD).
    function drawInsertMark(hwnd, hdc, frame, c, top, bottom) {
        const tree = treeOf(hwnd), color = tree.insertMarkColor === CLR_DEFAULT ? 0 : tree.insertMarkColor;
        const y = tree.insertMark.after ? bottom - 1 : top + 1, left = c.text - 2, right = c.text + c.width + 2;
        const brush = call("gdi32!CreateSolidBrush", color);
        for (const rect of [[left - 1, y - 3, left + 1, y + 4], [left, y - 1, right + 1, y + 1], [right - 1, y - 4, right + 1, y + 3]])
            call("user32!FillRect", hdc, writeRect(frame, rect), brush);
        call("gdi32!DeleteObject", brush);
    }

    // ------------------------------------------------------------------ label editing
    // TVM_EDITLABELW: the EDIT over the item's label; returns its handle, 0 when TVN_BEGINLABELEDITW refused.
    function editLabel(hwnd, item) {
        const tree = treeOf(hwnd);
        if (!item || item === tree.root) return 0;
        if (tree.edit?.item === item) return tree.edit.hwnd;
        if (tree.edit) endEdit(hwnd, false);
        const create = needCreateWindow("label editing");
        ensureVisible(hwnd, item);
        const row = rowIndex(tree, item);
        if (row < 0) return 0;
        const [top, bottom] = rowSpan(hwnd, row), c = columns(hwnd, item), text = textOf(hwnd, item), font = itemFont(hwnd, item);
        const edit = withFrame(frame => create(0, writeString(frame, "Edit"), 0,
            (WS_CHILD | WS_BORDER | ES_AUTOHSCROLL | WS_CLIPSIBLINGS | ES_WANTRETURN) >>> 0, 0, 0, 0, 0, hwnd, 0, 0, 0)) >>> 0;
        if (!edit) return 0;
        tree.edit = { hwnd: edit, item, ending: false, cancel: false, stopWatching: null };
        send(edit, WM_SETFONT, font, 0);
        withFrame(frame => call("user32!SetWindowTextW", edit, writeString(frame, text)));
        send(edit, EM_SETLIMITTEXT, 259, 0);
        call("user32!SetWindowPos", edit, 0, c.text - 2, top - 1, editWidth(hwnd, item, text), bottom - top + 3, 0x0004 | 0x0010); // SWP_NOZORDER | SWP_NOACTIVATE
        // TVN_BEGINLABELEDITW (NMTVDISPINFOW) once the edit exists, so TVM_GETEDITCONTROL answers it.
        const refused = withFrame(buffer => {
            writeString(buffer, text);
            return notify(hwnd, TVN_BEGINLABELEDITW, at => {
                writeTvItem(at + 12, item, TVIF_TEXT);
                view().setUint32(at + 28, buffer, true);
                view().setInt32(at + 32, text.length + 1, true);
            }, 72);
        });
        if (refused || !tree.edit || tree.edit.hwnd !== edit) {
            if (tree.edit?.hwnd === edit) tree.edit = null;
            if (windows.hasWindow(edit)) call("user32!DestroyWindow", edit);
            invalidate(hwnd);
            return 0;
        }
        // The edit's keys and focus loss end the edit (Windows' subclass procedure; see the header).
        tree.edit.stopWatching = windows.observeWindowMessages(edit, (message, wparam) => {
            const editing = treeOf(hwnd).edit;
            if (!editing || editing.hwnd !== edit || editing.ending) return;
            if (message === WM_KEYDOWN && ((wparam & 0xffff) === VK.RETURN || (wparam & 0xffff) === VK.ESCAPE)) {
                editing.ending = true;
                editing.cancel = (wparam & 0xffff) === VK.ESCAPE;
                editing.refocus = true;
                call("user32!SetTimer", hwnd, endEditTimer, 0, 0);
            } else if (message === WM_KILLFOCUS) {
                editing.ending = true;
                call("user32!SetTimer", hwnd, endEditTimer, 0, 0);
            }
        });
        call("user32!ShowWindow", edit, 5); // SW_SHOW
        call("user32!SetFocus", edit);
        send(edit, EM_SETSEL, 0, -1);
        invalidate(hwnd);
        return edit;
    }
    // The edit's width (Wine): the text plus two widest characters, at least three, at most to the client's
    // right edge, plus 3.
    function editWidth(hwnd, item, text) {
        const { maxCharWidth } = metrics(hwnd), c = columns(hwnd, item);
        const measured = text ? labelWidth(hwnd, { ...item, text, textCallback: false }) - 4 : 0;
        return Math.min(Math.max(measured + 2 * maxCharWidth, 3 * maxCharWidth), clientSize(hwnd)[0] - c.text + 2) + 3;
    }
    // Ends the edit: TVN_ENDLABELEDITW with the edit's text (NULL when cancelled); a non-zero answer keeps it
    // (a callback item's through TVN_SETDISPINFOW). Returns TRUE.
    function endEdit(hwnd, cancel) {
        const tree = treeOf(hwnd), editing = tree.edit;
        if (!editing) return 0;
        tree.edit = null;
        call("user32!KillTimer", hwnd, endEditTimer);
        editing.stopWatching?.();
        const item = tree.items.has(editing.item.handle) ? editing.item : null;
        withFrame(buffer => {
            const length = windows.hasWindow(editing.hwnd) ? send(editing.hwnd, WM_GETTEXT, 1024, buffer) : 0;
            if (!windows.hasWindow(editing.hwnd)) view().setUint16(buffer, 0, true);
            const text = readText(buffer);
            const keep = item && notify(hwnd, TVN_ENDLABELEDITW, at => {
                writeTvItem(at + 12, item, TVIF_TEXT);
                view().setUint32(at + 28, cancel ? 0 : buffer, true);
                view().setInt32(at + 32, cancel ? 0 : length + 1, true);
            }, 72);
            if (!cancel && keep && item && tree.items.has(item.handle)) {
                if (item.textCallback) notify(hwnd, TVN_SETDISPINFOW, at => {
                    writeTvItem(at + 12, item, TVIF_TEXT);
                    view().setUint32(at + 28, buffer, true);
                    view().setInt32(at + 32, text.length + 1, true);
                }, 72);
                else item.text = text;
            }
        });
        if (windows.hasWindow(editing.hwnd)) {
            const hadFocus = windows.getFocus?.() === editing.hwnd;
            call("user32!ShowWindow", editing.hwnd, 0);
            call("user32!DestroyWindow", editing.hwnd);
            if ((hadFocus || editing.refocus) && windows.hasWindow(hwnd)) call("user32!SetFocus", hwnd);
        }
        if (windows.hasWindow(hwnd)) relayout(hwnd);
        return 1;
    }
    // EN_UPDATE: the edit grows or shrinks to its text (Wine's TREEVIEW_Command).
    function fitEdit(hwnd) {
        const editing = treeOf(hwnd).edit;
        if (!editing || !windows.hasWindow(editing.hwnd)) return;
        const text = withFrame(buffer => { send(editing.hwnd, WM_GETTEXT, 1024, buffer); return readText(buffer); });
        const row = rowIndex(treeOf(hwnd), editing.item);
        if (row < 0) return;
        const [top, bottom] = rowSpan(hwnd, row);
        call("user32!SetWindowPos", editing.hwnd, 0, 0, 0, editWidth(hwnd, editing.item, text), bottom - top + 3, 0x0002 | 0x0004 | 0x0010); // SWP_NOMOVE
    }

    // ------------------------------------------------------------------ tooltips
    // The control's own tooltip (without TVS_NOTOOLTIPS), with NM_TOOLTIPSCREATED to the parent. Windows makes
    // it at WM_CREATE; here it is made when first needed (TVM_GETTOOLTIPS, or the mouse over a row whose tip
    // would show), so a tree whose tips never show creates no popup window (TO RECORD the notification's
    // timing).
    function ensureToolTip(hwnd) {
        const tree = treeOf(hwnd);
        if (tree.tooltip || tree.toolTipGone || (style(hwnd) & TVS_NOTOOLTIPS)) return tree.tooltip;
        const create = needCreateWindow("the tree's tooltip");
        tree.toolTipGone = true; // made once; TVM_SETTOOLTIPS(NULL) afterwards leaves the tree without one
        const tip = withFrame(frame => create(0, writeString(frame, "tooltips_class32"), 0, WS_POPUP >>> 0,
            0, 0, 0, 0, hwnd, 0, 0, 0)) >>> 0;
        if (!tip) return 0;
        tree.tooltip = tree.ownTooltip = tip;
        notify(hwnd, NM_TOOLTIPSCREATED, at => view().setUint32(at + 12, tip, true), 16);
        return tip;
    }
    // TOOLINFOW (44 bytes): a tool on the tree, its id the item's handle, its rectangle the item's row, its text
    // a callback.
    function writeToolInfo(frame, hwnd, id, rect) {
        const data = view();
        [44, TTF_TRANSPARENT, hwnd, id, ...rect, 0, LPSTR_TEXTCALLBACKW, 0].forEach((v, i) => data.setInt32(frame + 4 * i, v, true));
        return frame;
    }
    // The tooltip's one tool follows the row under the mouse: on a move to another row the old tool goes (its
    // tip pops) and the new row's tool comes, so the tooltip starts its delay again and asks for the new text.
    function trackToolRow(hwnd, item) {
        const tree = treeOf(hwnd);
        if (!tree.tooltip || !windows.hasWindow(tree.tooltip) || item === tree.toolRow) return;
        if (tree.toolRow) withFrame(frame => send(tree.tooltip, TTM_DELTOOLW, 0, writeToolInfo(frame, hwnd, tree.toolRow.handle, [0, 0, 0, 0])));
        tree.toolRow = item;
        const row = item ? rowIndex(tree, item) : -1;
        if (row < 0) { tree.toolRow = null; return; }
        const [top, bottom] = rowSpan(hwnd, row);
        withFrame(frame => send(tree.tooltip, TTM_ADDTOOLW, 0, writeToolInfo(frame, hwnd, item.handle, [0, top, clientSize(hwnd)[0], bottom])));
    }
    // Whether the row's tip would show: TVS_INFOTIP, or a label running past the client's right edge.
    function wantsTip(hwnd, item) {
        if (style(hwnd) & TVS_INFOTIP) return true;
        const c = columns(hwnd, item);
        return c.text + c.width > clientSize(hwnd)[0];
    }
    function relayToToolTip(hwnd, message, wparam, lparam) {
        const tree = treeOf(hwnd);
        if (!tree.tooltip || !windows.hasWindow(tree.tooltip)) return;
        withFrame(frame => {
            [hwnd, message, wparam, lparam, 0, 0, 0].forEach((v, i) => view().setInt32(frame + 4 * i, v, true));
            send(tree.tooltip, TTM_RELAYEVENT, 0, frame);
        });
    }
    // The tip's text (TTN_GETDISPINFOW from the tree's tooltip): TVN_GETINFOTIPW's under TVS_INFOTIP, else the
    // label's text when it runs past the client's right edge, else none.
    function toolTipText(hwnd) {
        const tree = treeOf(hwnd), item = tree.toolRow;
        if (!item || !tree.items.has(item.handle)) return "";
        const text = textOf(hwnd, item);
        if (style(hwnd) & TVS_INFOTIP) return withFrame(buffer => {
            writeString(buffer, text.slice(0, 1023));
            notify(hwnd, TVN_GETINFOTIPW, at => {
                [buffer, 1024, item.handle, item.param].forEach((v, i) => view().setInt32(at + 12 + 4 * i, v, true));
            }, 28);
            return readText(buffer);
        });
        const c = columns(hwnd, item);
        return c.text + c.width > clientSize(hwnd)[0] ? text : "";
    }
    function answerToolTip(hwnd, code, at) {
        const tree = treeOf(hwnd);
        if (code === TTN_GETDISPINFOW) {
            // NMTTDISPINFOW: lpszText at 12, szText[80] at 16. Longer text goes in a scratch page, which the
            // tooltip reads as soon as this answer returns (no other scratch use comes in between).
            const text = toolTipText(hwnd);
            if (text.length < 80) { writeString(at + 16, text); view().setUint32(at + 12, at + 16, true); }
            else withFrame(page => { writeString(page, text.slice(0, 32000)); view().setUint32(at + 12, page, true); });
            return 0;
        }
        if (code === TTN_SHOW) {
            // The tip over the label (in-place), as the tree's in-place tooltips show.
            const item = tree.toolRow, row = item ? rowIndex(tree, item) : -1;
            if (row < 0) return 0;
            const [top, bottom] = rowSpan(hwnd, row), c = columns(hwnd, item);
            return withFrame(frame => {
                writeRect(frame, [c.text, top, c.text + c.width, bottom]);
                call("user32!ClientToScreen", hwnd, frame);
                send(tree.tooltip, TTM_ADJUSTRECT, 1, frame);
                call("user32!SetWindowPos", tree.tooltip, 0, view().getInt32(frame, true), view().getInt32(frame + 4, true), 0, 0, 0x0001 | 0x0004 | 0x0010);
                return 1;
            });
        }
        return 0;
    }
    // ------------------------------------------------------------------ input
    function keyDown(hwnd, key) {
        const tree = treeOf(hwnd);
        notify(hwnd, TVN_KEYDOWN, at => { view().setUint16(at + 12, key, true); view().setUint32(at + 14, 0, true); }, 20);
        if (!windows.hasWindow(hwnd)) return true;
        const all = rows(tree), caret = tree.caret && tree.items.has(tree.caret.handle) ? tree.caret : null;
        const row = caret ? rowIndex(tree, caret) : -1, page = Math.max(1, visibleRowCount(hwnd));
        if (call("user32!GetKeyState", VK.CONTROL) < 0 && scrollKey(hwnd, key)) return true;
        const go = item => { if (item && item !== caret) userSelect(hwnd, item, TVC_BYKEYBOARD); };
        switch (key) {
            case VK.UP: if (caret) go(row > 0 ? all[row - 1] : all[0]); break;
            case VK.DOWN: if (caret) go(all[row + 1]); break;
            case VK.HOME: if (caret) go(all[0]); break;
            case VK.END: if (caret) go(all[all.length - 1]); break;
            case VK.PRIOR: if (caret) go(all[Math.max(0, row - page)]); break;
            case VK.NEXT: if (caret) go(all[Math.min(all.length - 1, row + page)]); break;
            case VK.LEFT:
                if (caret && expanded(caret)) expand(hwnd, caret, TVE_COLLAPSE, true);
                else if (caret && caret.parent !== tree.root) go(caret.parent);
                break;
            case VK.BACK: if (caret && caret.parent !== tree.root) go(caret.parent); break;
            case VK.RIGHT:
                if (caret && hasChildren(hwnd, caret)) { if (!expanded(caret)) expand(hwnd, caret, TVE_EXPAND, true); else go(caret.children[0]); }
                break;
            case VK.ADD: if (caret) expand(hwnd, caret, TVE_EXPAND, true); break;
            case VK.SUBTRACT: if (caret) expand(hwnd, caret, TVE_COLLAPSE, true); break;
            case VK.MULTIPLY: {
                const branch = item => { expand(hwnd, item, TVE_EXPAND, true); item.children.forEach(branch); };
                if (caret) branch(caret);
                break;
            }
            case VK.RETURN: notify(hwnd, NM_RETURN); break;
            case VK.SPACE: if (caret) toggleCheckBox(hwnd, caret); break;
            default: return false;
        }
        return true;
    }
    // Ctrl with the navigation keys scrolls (TO RECORD).
    function scrollKey(hwnd, key) {
        const tree = treeOf(hwnd), page = Math.max(1, visibleRowCount(hwnd)), line = metrics(hwnd).maxCharWidth || 8;
        const target = { [VK.UP]: tree.firstRow - 1, [VK.DOWN]: tree.firstRow + 1, [VK.PRIOR]: tree.firstRow - page,
            [VK.NEXT]: tree.firstRow + page, [VK.HOME]: 0, [VK.END]: rows(tree).length }[key];
        if (target !== undefined) { scrollTo(hwnd, target); return true; }
        if (key === VK.LEFT || key === VK.RIGHT) { scrollTo(hwnd, tree.firstRow, tree.scrollX + (key === VK.LEFT ? -line : line)); updateScrollBars(hwnd); return true; }
        return false;
    }
    // Incremental search (Wine's TREEVIEW_ProcessLetterKeys): characters within searchDelay ms build the string;
    // the rows are searched from the caret (after it for a one-character string), wrapping, for a text that
    // starts with it ignoring case; while one character repeats, a row starting with it is the fallback.
    function character(hwnd, code) {
        if (code < 0x20) return;
        const tree = treeOf(hwnd), search = tree.search, now = Date.now(), letter = String.fromCharCode(code);
        if (code === 0x20 && (style(hwnd) & TVS_CHECKBOXES)) return; // Space toggles the box (WM_KEYDOWN)
        if (now - search.time < searchDelay) {
            search.text += letter;
            if (search.single !== code) search.single = 0;
        } else { search.text = letter; search.single = code; }
        search.time = now;
        const all = rows(tree);
        if (!all.length) return;
        const caretRow = tree.caret ? rowIndex(tree, tree.caret) : -1;
        const start = caretRow < 0 ? 0 : search.text.length === 1 ? caretRow + 1 : caretRow;
        const wanted = search.text.toLowerCase();
        let fallback = null;
        for (let i = 0; i < all.length; i++) {
            const item = all[(start + i) % all.length], text = textOf(hwnd, item).toLowerCase();
            if (caretRow < 0 && start + i >= all.length) break;
            if (text.startsWith(wanted)) { userSelect(hwnd, item, TVC_BYKEYBOARD); return; }
            if (search.single && !fallback && item !== tree.caret && text.startsWith(letter.toLowerCase())) fallback = item;
        }
        if (fallback) userSelect(hwnd, fallback, TVC_BYKEYBOARD);
    }

    // A press on an item, tracked until release or a drag (Windows' modal loop; see the header). The mouse is
    // captured and the tree's own messages are watched (an observer sees them before the window procedure, as
    // the loop would take them first): WinForms, for one, handles WM_LBUTTONUP without passing it on, because
    // under Windows the loop has taken it (it fires its click events from NM_CLICK).
    function beginPress(hwnd, button, x, y, hit) {
        const tree = treeOf(hwnd);
        endPress(hwnd);
        const press = tree.press = { button, item: hit.item, flags: hit.flags, point: [x, y], stopWatching: null };
        press.stopWatching = windows.observeWindowMessages(hwnd, (message, wparam, lparam) => {
            if (treeOf(hwnd).press !== press) return;
            if (message === WM_MOUSEMOVE) pressMoved(hwnd, ...pointOf(lparam));
            else if (message === (button === "left" ? WM_LBUTTONUP : WM_RBUTTONUP)) {
                endPress(hwnd);
                if (button === "left") leftClick(hwnd, press);
                else rightClick(hwnd, press);
            }
        });
        call("user32!SetCapture", hwnd);
    }
    // Stops tracking the press (released, dragged or cancelled) and gives the capture back.
    function endPress(hwnd) {
        const tree = treeOf(hwnd), press = tree.press;
        if (!press) return;
        tree.press = null;
        press.stopWatching?.();
        if (call("user32!GetCapture") === hwnd) call("user32!ReleaseCapture");
    }
    function pressMoved(hwnd, x, y) {
        const tree = treeOf(hwnd), press = tree.press;
        const dx = call("user32!GetSystemMetrics", 68), dy = call("user32!GetSystemMetrics", 69); // SM_CXDRAG, SM_CYDRAG
        if (Math.abs(x - press.point[0]) <= Math.trunc(dx / 2) && Math.abs(y - press.point[1]) <= Math.trunc(dy / 2)) return;
        endPress(hwnd);
        if (!press.item || !tree.items.has(press.item.handle)) return;
        notifyTree(hwnd, press.button === "left" ? TVN_BEGINDRAGW : TVN_BEGINRDRAGW, 0, null, press.item, press.point);
    }
    // The left button released without a drag: Wine's TREEVIEW_LButtonDown after its tracking loop.
    function leftClick(hwnd, press) {
        const tree = treeOf(hwnd), item = press.item && tree.items.has(press.item.handle) ? press.item : null;
        if (notify(hwnd, NM_CLICK) || !windows.hasWindow(hwnd)) return;
        const s = style(hwnd);
        const labelEdit = (s & TVS_EDITLABELS) && item && (press.flags & TVHT.ONITEMLABEL) && tree.caret === item;
        const onRow = (s & TVS_FULLROWSELECT) && (press.flags & (TVHT.ONITEMINDENT | TVHT.ONITEMRIGHT));
        if (labelEdit) call("user32!SetTimer", hwnd, editTimer, call("user32!GetDoubleClickTime"), 0);
        else if (item && ((press.flags & (TVHT.ONITEMICON | TVHT.ONITEMLABEL)) || onRow)) userSelect(hwnd, item, TVC_BYMOUSE);
        else if (item && (press.flags & TVHT.ONITEMSTATEICON)) toggleCheckBox(hwnd, item);
    }
    // The right button released without a drag (Wine's TREEVIEW_RButtonDown): the item is drop-highlighted
    // while NM_RCLICK and WM_CONTEXTMENU run.
    function rightClick(hwnd, press) {
        const tree = treeOf(hwnd), item = press.item && tree.items.has(press.item.handle) && (press.flags & TVHT_ONITEM) ? press.item : null;
        const previous = tree.dropHilite;
        if (item) { tree.dropHilite = item; invalidate(hwnd); }
        if (!notify(hwnd, NM_RCLICK) && windows.hasWindow(hwnd)) withFrame(frame => {
            writeRect(frame, [...press.point, 0, 0]);
            call("user32!ClientToScreen", hwnd, frame);
            send(hwnd, WM_CONTEXTMENU, hwnd, (view().getInt32(frame, true) & 0xffff) | (view().getInt32(frame + 4, true) << 16));
        });
        if (item && windows.hasWindow(hwnd) && tree.dropHilite === item) { tree.dropHilite = previous; invalidate(hwnd); }
    }
    // The item under the mouse for TVS_TRACKSELECT and the tooltip; leaving the window clears it.
    function trackHot(hwnd, x, y) {
        const tree = treeOf(hwnd), hit = hitTest(hwnd, x, y), item = hit.item && (hit.flags & TVHT_ONITEM) ? hit.item : null;
        if (item !== tree.hot) {
            tree.hot = item;
            // The hot row's underlined font can change its label's width, so the scroll range too.
            if (style(hwnd) & TVS_TRACKSELECT) { updateScrollBars(hwnd); invalidate(hwnd); }
        }
        if (!tree.tooltip && item && wantsTip(hwnd, item)) ensureToolTip(hwnd);
        trackToolRow(hwnd, hit.item);
        if (!tree.trackingLeave) {
            tree.trackingLeave = true;
            withFrame(frame => { [16, 0x2, hwnd, 0].forEach((v, i) => view().setInt32(frame + 4 * i, v, true)); call("user32!TrackMouseEvent", frame); });
        }
    }

    function procedure(hwnd, message, wparam, lparam) {
        hwnd >>>= 0;
        const tree = treeOf(hwnd);
        switch (message) {
            case WM_CREATE: {
                const parent = parentOf(hwnd);
                if (parent) send(parent, WM_NOTIFYFORMAT, hwnd, 3); // NF_QUERY
                if (style(hwnd) & TVS_CHECKBOXES) initCheckBoxes(hwnd);
                return 0;
            }
            case WM_ERASEBKGND: return 1;
            case WM_PAINT: return paintWindow(hwnd, hdc => paint(hwnd, hdc));
            case WM_PRINTCLIENT: paint(hwnd, wparam); return 0;
            case WM_SIZE: relayout(hwnd); break;
            case WM_ENABLE: case WM_SYSCOLORCHANGE: invalidate(hwnd); break;
            case WM_STYLECHANGED: {
                if ((wparam | 0) === -16) {
                    const before = view().getUint32(lparam >>> 0, true), after = view().getUint32((lparam >>> 0) + 4, true);
                    if ((after & TVS_CHECKBOXES) && !(before & TVS_CHECKBOXES)) initCheckBoxes(hwnd);
                    else if (!(after & TVS_CHECKBOXES) && (before & TVS_CHECKBOXES)) dropCheckBoxes(hwnd);
                    if ((after ^ before) & (TVS_NOSCROLL | TVS_NOHSCROLL) && (after & TVS_NOSCROLL))
                        withFrame(frame => { [28, 0x7, 0, 0, 0, 0, 0].forEach((v, i) => view().setInt32(frame + 4 * i, v, true)); call("user32!SetScrollInfo", hwnd, 0, frame, 1); call("user32!SetScrollInfo", hwnd, 1, frame, 1); });
                }
                relayout(hwnd);
                break;
            }
            case WM_SETFONT:
                tree.font = wparam >>> 0;
                tree.metrics = null;
                releaseFonts(tree);
                if (tree.edit && windows.hasWindow(tree.edit.hwnd)) send(tree.edit.hwnd, WM_SETFONT, itemFont(hwnd, tree.edit.item), 0);
                updateScrollBars(hwnd);
                if (lparam) invalidate(hwnd);
                return 0;
            case WM_GETFONT: return tree.font;
            case WM_SETFOCUS: tree.focused = true; invalidate(hwnd); notify(hwnd, NM_SETFOCUS); return 0;
            case WM_KILLFOCUS: tree.focused = false; invalidate(hwnd); notify(hwnd, NM_KILLFOCUS); return 0;
            case WM_GETDLGCODE: return 0x0001 | 0x0080; // DLGC_WANTARROWS | DLGC_WANTCHARS
            case WM_DESTROY:
                endPress(hwnd);
                if (tree.edit) endEdit(hwnd, true);
                if (tree.ownTooltip && windows.hasWindow(tree.ownTooltip)) call("user32!DestroyWindow", tree.ownTooltip);
                tree.tooltip = tree.ownTooltip = 0;
                break;
            case WM_NCDESTROY: {
                if (tree.root.children.length) remove(hwnd, tree.root);
                if (tree.ownStateList && tree.imageLists[TVSIL_STATE] === tree.ownStateList) call("comctl32!ImageList_Destroy", tree.ownStateList);
                releaseFonts(tree);
                if (tree.defaultFont) call("gdi32!DeleteObject", tree.defaultFont);
                trees.delete(hwnd);
                break;
            }
            case WM_COMMAND:
                if (tree.edit && (lparam >>> 0) === tree.edit.hwnd && (wparam >>> 16) === EN_UPDATE) { fitEdit(hwnd); return 0; }
                return parentOf(hwnd) ? send(parentOf(hwnd), WM_COMMAND, wparam, lparam) : 0;
            case WM_NOTIFY: {
                const from = view().getUint32(lparam >>> 0, true), code = view().getInt32((lparam >>> 0) + 8, true);
                if (tree.tooltip && from === tree.tooltip) return answerToolTip(hwnd, code, lparam >>> 0);
                return 0;
            }
            case WM_TIMER:
                if (wparam === editTimer) {
                    call("user32!KillTimer", hwnd, editTimer);
                    if (tree.caret) editLabel(hwnd, tree.caret);
                    return 0;
                }
                if (wparam === endEditTimer) {
                    call("user32!KillTimer", hwnd, endEditTimer);
                    if (tree.edit?.ending) endEdit(hwnd, tree.edit.cancel);
                    return 0;
                }
                break;
            case WM_LBUTTONDOWN: case WM_RBUTTONDOWN: {
                relayToToolTip(hwnd, message, wparam, lparam);
                if (tree.edit) { call("user32!SetFocus", hwnd); return 0; }
                const [x, y] = pointOf(lparam), hit = hitTest(hwnd, x, y);
                if (message === WM_RBUTTONDOWN) {
                    if (windows.getFocus?.() !== hwnd) call("user32!SetFocus", hwnd);
                    beginPress(hwnd, "right", x, y, hit);
                    return 0;
                }
                if (hit.item && (hit.flags & TVHT.ONITEMBUTTON)) {
                    if (!notify(hwnd, NM_CLICK)) expand(hwnd, hit.item, TVE_TOGGLE, true);
                    if (windows.hasWindow(hwnd) && windows.getFocus?.() !== hwnd) call("user32!SetFocus", hwnd);
                    return 0;
                }
                const track = hit.item && (hit.flags & TVHT_ONITEM) && !(style(hwnd) & TVS_DISABLEDRAGDROP);
                if (windows.getFocus?.() !== hwnd) call("user32!SetFocus", hwnd);
                if (!windows.hasWindow(hwnd)) return 0;
                if (track) beginPress(hwnd, "left", x, y, hit);
                else leftClick(hwnd, { item: hit.item, flags: hit.flags, point: [x, y] });
                return 0;
            }
            case WM_MOUSEMOVE: {
                if (tree.press) return 0; // the press's observer handles it
                trackHot(hwnd, ...pointOf(lparam));
                relayToToolTip(hwnd, message, wparam, lparam);
                return 0;
            }
            case WM_LBUTTONUP: case WM_RBUTTONUP: relayToToolTip(hwnd, message, wparam, lparam); return 0;
            case WM_CAPTURECHANGED: case WM_CANCELMODE:
                // Losing the capture ends a tracked press without a click or a drag.
                if (tree.press && (message === WM_CANCELMODE || (lparam >>> 0) !== hwnd)) endPress(hwnd);
                break;
            case WM_MOUSELEAVE:
                tree.trackingLeave = false;
                if (tree.hot) { tree.hot = null; if (style(hwnd) & TVS_TRACKSELECT) invalidate(hwnd); }
                trackToolRow(hwnd, null);
                return 0;
            case WM_SETCURSOR: {
                // NM_SETCURSOR (NMMOUSE: dwItemSpec 12, dwItemData 16, pt 20, dwHitInfo 28) may set it; the hand
                // over a TVS_TRACKSELECT item.
                const [x, y] = withFrame(frame => { call("user32!GetCursorPos", frame); call("user32!ScreenToClient", hwnd, frame); return [view().getInt32(frame, true), view().getInt32(frame + 4, true)]; });
                const hit = hitTest(hwnd, x, y);
                if (notify(hwnd, NM_SETCURSOR, at => {
                    [hit.item?.handle ?? 0, hit.item?.param ?? 0, x, y, lparam].forEach((v, i) => view().setInt32(at + 12 + 4 * i, v, true));
                }, 32)) return 1;
                if (hit.item && (hit.flags & TVHT_ONITEM) && (style(hwnd) & TVS_TRACKSELECT)) {
                    call("user32!SetCursor", call("user32!LoadCursorW", 0, 32649)); // IDC_HAND
                    return 1;
                }
                break;
            }
            case WM_LBUTTONDBLCLK: case WM_RBUTTONDBLCLK: {
                call("user32!KillTimer", hwnd, editTimer);
                if (windows.getFocus?.() !== hwnd) call("user32!SetFocus", hwnd);
                const hit = hitTest(hwnd, ...pointOf(lparam));
                if (message === WM_RBUTTONDBLCLK) { notify(hwnd, -6); return 0; } // NM_RDBLCLK
                if (!hit.item) { notify(hwnd, NM_DBLCLK); return 0; }
                if (notify(hwnd, NM_DBLCLK)) return 0;
                if (hit.flags & (TVHT.ONITEMLABEL | TVHT.ONITEMICON | TVHT.ONITEMBUTTON)) expand(hwnd, hit.item, TVE_TOGGLE, true);
                else if (hit.flags & TVHT.ONITEMSTATEICON) {
                    if (style(hwnd) & TVS_CHECKBOXES) toggleCheckBox(hwnd, hit.item);
                    else expand(hwnd, hit.item, TVE_TOGGLE, true);
                }
                return 0;
            }
            case WM_MBUTTONDOWN: relayToToolTip(hwnd, message, wparam, lparam); break;
            case WM_MOUSEWHEEL: {
                relayToToolTip(hwnd, message, wparam, lparam);
                if (style(hwnd) & TVS_NOSCROLL) return 0;
                const lines = withFrame(frame => { call("user32!SystemParametersInfoW", 0x68, 0, frame, 0); return view().getUint32(frame, true); });
                scrollTo(hwnd, tree.firstRow - Math.trunc(((wparam >> 16) / 120) * lines));
                return 0;
            }
            case WM_VSCROLL: {
                const code = wparam & 0xffff, page = Math.max(1, visibleRowCount(hwnd)), { tops } = layoutOf(tree);
                const first = tops[tree.firstRow] ?? 0;
                const targetUnit = { 0: first - 1, 1: first + 1, 2: first - page, 3: first + page, 4: wparam >>> 16, 5: wparam >>> 16, 6: 0, 7: Infinity }[code];
                if (targetUnit === undefined) return 0;
                if (code === 0 || code === 1) scrollTo(hwnd, tree.firstRow + (code === 0 ? -1 : 1));
                else scrollTo(hwnd, targetUnit === Infinity ? rows(tree).length : rowAtUnit(tree, Math.max(0, targetUnit)));
                return 0;
            }
            case WM_HSCROLL: {
                const code = wparam & 0xffff, width = clientSize(hwnd)[0], step = 5; // Wine's TV_HSCROLL step
                const target = { 0: tree.scrollX - step, 1: tree.scrollX + step, 2: tree.scrollX - width, 3: tree.scrollX + width,
                    4: wparam >>> 16, 5: wparam >>> 16, 6: 0, 7: 0x7fff }[code];
                if (target !== undefined) { scrollTo(hwnd, tree.firstRow, target); updateScrollBars(hwnd); }
                return 0;
            }
            case WM_KEYDOWN: relayToToolTip(hwnd, message, wparam, lparam); if (keyDown(hwnd, wparam & 0xffff)) return 0; break;
            case WM_CHAR: character(hwnd, wparam & 0xffff); return 0;

            case TVM.INSERTITEMW: return insert(hwnd, lparam >>> 0);
            case TVM.DELETEITEM: {
                const item = (lparam >>> 0) === 0 || (lparam >>> 0) === TVI_ROOT ? tree.root : itemOf(tree, lparam);
                return item ? remove(hwnd, item) : 0;
            }
            case TVM.EXPAND: {
                const action = wparam & 0xffff, item = itemOf(tree, lparam);
                if (wparam & TVE_COLLAPSERESET) return action === TVE_COLLAPSE && collapseReset(hwnd, item) ? 1 : 0;
                if (action < TVE_COLLAPSE || action > TVE_TOGGLE) return 0;
                return expand(hwnd, item, action, false) ? 1 : 0;
            }
            case TVM.GETITEMRECT: {
                const at = lparam >>> 0, item = itemOf(tree, view().getUint32(at, true));
                if (!item || item === tree.root || !shownAncestry(item)) return 0;
                const [top, bottom] = rowSpan(hwnd, rowIndex(tree, item)), c = columns(hwnd, item);
                writeRect(at, wparam ? [c.text, top, c.text + c.width, bottom] : [0, top, clientSize(hwnd)[0], bottom]);
                return 1;
            }
            case TVM.GETITEMPARTRECT: {
                // TVGETITEMPARTRECTINFO: hti, prc, partID (TVGIPR_BUTTON 1: the button column of the item's row).
                const at = lparam >>> 0, item = itemOf(tree, view().getUint32(at, true)), rect = view().getUint32(at + 4, true);
                if (!item || item === tree.root || !shownAncestry(item) || view().getInt32(at + 8, true) !== 1) return 0;
                const [top, bottom] = rowSpan(hwnd, rowIndex(tree, item)), c = columns(hwnd, item);
                writeRect(rect, [c.lines, top, c.state, bottom]);
                return 1;
            }
            case TVM.GETCOUNT: return tree.items.size;
            case TVM.GETVISIBLECOUNT: return visibleRowCount(hwnd);
            case TVM.GETINDENT: return tree.indent;
            case TVM.SETINDENT: tree.indent = Math.max(minimumIndent, wparam | 0); relayout(hwnd); return 0;
            case TVM.GETIMAGELIST: return tree.imageLists[wparam & 3] ?? 0;
            case TVM.SETIMAGELIST: {
                const kind = wparam & 3;
                if (kind !== TVSIL_NORMAL && kind !== TVSIL_STATE) return 0;
                const previous = tree.imageLists[kind];
                tree.imageLists[kind] = lparam >>> 0;
                if (kind === TVSIL_STATE && previous === tree.ownStateList && (lparam >>> 0) !== previous) tree.ownStateList = 0; // now the caller's
                relayout(hwnd);
                return previous;
            }
            case TVM.GETNEXTITEM: {
                const flag = wparam & 0xff, item = itemOf(tree, lparam), all = rows(tree);
                const handleOf = found => found ? found.handle : 0;
                switch (flag) {
                    case TVGN.ROOT: return handleOf(tree.root.children[0]);
                    case TVGN.CARET: return handleOf(tree.caret);
                    case TVGN.DROPHILITE: return handleOf(tree.dropHilite);
                    case TVGN.FIRSTVISIBLE: return handleOf(all[tree.firstRow]);
                    case TVGN.LASTVISIBLE: return handleOf(all[all.length - 1]);
                    case TVGN.NEXTSELECTED: return (lparam >>> 0) === 0 || (lparam >>> 0) === TVI_ROOT ? handleOf(tree.caret) : 0;
                }
                if (!item) return 0;
                switch (flag) {
                    case TVGN.NEXT: { const list = siblings(item); return handleOf(list[list.indexOf(item) + 1]); }
                    case TVGN.PREVIOUS: { const list = siblings(item); return handleOf(list[list.indexOf(item) - 1]); }
                    case TVGN.PARENT: return item.parent === tree.root ? 0 : handleOf(item.parent);
                    case TVGN.CHILD: return handleOf(item.children[0]);
                    case TVGN.NEXTVISIBLE: { const row = rowIndex(tree, item); return row < 0 ? 0 : handleOf(all[row + 1]); }
                    case TVGN.PREVIOUSVISIBLE: { const row = rowIndex(tree, item); return row <= 0 ? 0 : handleOf(all[row - 1]); }
                }
                throw failTree("TVM_GETNEXTITEM flag 0x" + flag.toString(16) + " is not implemented");
            }
            case TVM.SELECTITEM: {
                const flag = wparam & 0xff, item = (lparam >>> 0) ? itemOf(tree, lparam) : null;
                if ((lparam >>> 0) && !item) return 0;
                if (flag === TVGN.CARET) {
                    const previous = tree.caret;
                    if (!select(hwnd, item, TVC_UNKNOWN)) return 0;
                    if (!(wparam & TVSI_NOSINGLEEXPAND) && item !== previous) singleExpand(hwnd, previous, item);
                    return 1;
                }
                if (flag === TVGN.DROPHILITE) {
                    if (tree.dropHilite) tree.dropHilite.state &= ~TVIS_DROPHILITED;
                    tree.dropHilite = item;
                    if (item) item.state |= TVIS_DROPHILITED;
                    invalidate(hwnd);
                    return 1;
                }
                if (flag === TVGN.FIRSTVISIBLE) {
                    if (!item) return 0;
                    ensureVisible(hwnd, item);
                    scrollTo(hwnd, rowIndex(tree, item));
                    return 1;
                }
                return 0;
            }
            case TVM.GETEDITCONTROL: return tree.edit?.hwnd ?? 0;
            case TVM.EDITLABELW: return editLabel(hwnd, itemOf(tree, lparam));
            case TVM.ENDEDITLABELNOW: return endEdit(hwnd, wparam !== 0);
            case TVM.HITTEST: {
                const at = lparam >>> 0, { item, flags } = hitTest(hwnd, view().getInt32(at, true), view().getInt32(at + 4, true));
                view().setUint32(at + 8, flags, true);
                view().setUint32(at + 12, item ? item.handle : 0, true);
                return item ? item.handle : 0;
            }
            case TVM.ENSUREVISIBLE: { const item = itemOf(tree, lparam); if (!item || item === tree.root) return 0; ensureVisible(hwnd, item); return 1; }
            case TVM.SORTCHILDREN: {
                const item = (lparam >>> 0) === 0 ? tree.root : itemOf(tree, lparam);
                if (!item) return 0;
                sortChildren(hwnd, item, wparam !== 0);
                relayout(hwnd);
                return 1;
            }
            case TVM.SORTCHILDRENCB: throw failTree("TVM_SORTCHILDRENCB (a guest comparison callback) is not implemented");
            case TVM.CREATEDRAGIMAGE: throw failTree("TVM_CREATEDRAGIMAGE is not implemented");
            case TVM.SHOWINFOTIP: throw failTree("TVM_SHOWINFOTIP is not implemented");
            case TVM.SETBORDER: throw failTree("TVM_SETBORDER is not implemented");
            case TVM.SETTOOLTIPS: {
                // A new tooltip replaces the control's (which is not destroyed); the row tool moves to it.
                const previous = tree.tooltip;
                trackToolRow(hwnd, null);
                tree.tooltip = wparam >>> 0;
                tree.toolTipGone = true;
                return previous;
            }
            case TVM.GETTOOLTIPS: return ensureToolTip(hwnd);
            case TVM.SETINSERTMARK: {
                const item = (lparam >>> 0) ? itemOf(tree, lparam) : null;
                if ((lparam >>> 0) && !item) return 0;
                tree.insertMark = item && item !== tree.root ? { item, after: wparam !== 0 } : null;
                invalidate(hwnd);
                return 1;
            }
            case TVM.SETINSERTMARKCOLOR: { const previous = tree.insertMarkColor === CLR_DEFAULT ? 0 : tree.insertMarkColor; tree.insertMarkColor = lparam >>> 0; invalidate(hwnd); return previous; }
            case TVM.GETINSERTMARKCOLOR: return tree.insertMarkColor === CLR_DEFAULT ? 0 : tree.insertMarkColor;
            case TVM.SETITEMHEIGHT: {
                const previous = itemHeight(hwnd), value = wparam | 0;
                if (value === -1) tree.customHeight = false;
                else { tree.customHeight = true; tree.itemHeight = Math.max(1, style(hwnd) & TVS_NONEVENHEIGHT ? value : value & ~1 || 2); }
                relayout(hwnd);
                return previous;
            }
            case TVM.GETITEMHEIGHT: return itemHeight(hwnd);
            case TVM.SETBKCOLOR: { const previous = tree.bkColor; tree.bkColor = lparam >>> 0; invalidate(hwnd); return previous === CLR_DEFAULT ? -1 : previous; }
            case TVM.GETBKCOLOR: return tree.bkColor === CLR_DEFAULT ? -1 : tree.bkColor;
            case TVM.SETTEXTCOLOR: { const previous = tree.textColor; tree.textColor = lparam >>> 0; invalidate(hwnd); return previous === CLR_DEFAULT ? -1 : previous; }
            case TVM.GETTEXTCOLOR: return tree.textColor === CLR_DEFAULT ? -1 : tree.textColor;
            case TVM.SETLINECOLOR: { const previous = colorOf(tree.lineColor, COLOR_GRAYTEXT); tree.lineColor = lparam >>> 0; invalidate(hwnd); return previous; }
            case TVM.GETLINECOLOR: return colorOf(tree.lineColor, COLOR_GRAYTEXT);
            case TVM.SETSCROLLTIME: { const previous = tree.scrollTime; tree.scrollTime = wparam >>> 0; return previous; }
            case TVM.GETSCROLLTIME: return tree.scrollTime;
            case TVM.GETITEMSTATE: { const item = itemOf(tree, wparam); return item ? item.state & lparam : 0; }
            // Accessibility ids: this host's item handles are small integers already, so an item's id is its
            // handle (TO RECORD: Windows numbers them separately).
            case TVM.MAPACCIDTOHTREEITEM: return tree.items.has(wparam >>> 0) ? wparam >>> 0 : 0;
            case TVM.MAPHTREEITEMTOACCID: return tree.items.has(wparam >>> 0) ? wparam >>> 0 : 0;
            case TVM.SETEXTENDEDSTYLE: {
                const mask = wparam >>> 0 || 0xffffffff, value = (tree.extendedStyle & ~mask) | (lparam & mask);
                // TVS_EX_DOUBLEBUFFER changes nothing here: painting always goes through a buffer.
                if (value & ~TVS_EX_DOUBLEBUFFER) throw failTree("extended styles 0x" + (value & ~TVS_EX_DOUBLEBUFFER).toString(16) + " are not implemented");
                tree.extendedStyle = value;
                return 0; // S_OK
            }
            case TVM.GETEXTENDEDSTYLE: return tree.extendedStyle;
            case TVM.SETHOT: {
                const item = (lparam >>> 0) ? itemOf(tree, lparam) : null;
                if (item !== tree.hot) { tree.hot = item; if (style(hwnd) & TVS_TRACKSELECT) invalidate(hwnd); }
                return 1;
            }
            case TVM.SETAUTOSCROLLINFO: tree.autoScroll = [wparam >>> 0, lparam >>> 0]; return 1;
            case TVM.GETSELECTEDCOUNT: return tree.caret ? 1 : 0;
            case TVM.GETITEMW: {
                const at = lparam >>> 0, item = itemOf(tree, view().getUint32(at + 4, true));
                if (!item || item === tree.root) return 0;
                writeItem(hwnd, at, item);
                return 1;
            }
            case TVM.SETITEMW: {
                const at = lparam >>> 0, item = itemOf(tree, view().getUint32(at + 4, true));
                if (!item || item === tree.root) return 0;
                const mask = view().getUint32(at, true), wasExpanded = expanded(item);
                readItem(hwnd, at, item, (mask & (TVIF_INTEGRAL | TVIF_EXPANDEDIMAGE)) !== 0);
                if (expanded(item) !== wasExpanded) touch(tree);
                if (mask & TVIF_INTEGRAL) touch(tree);
                relayout(hwnd);
                return 1;
            }
            case TVM.GETISEARCHSTRINGW: {
                // The incremental search string while a search is in progress (within the delay), else none.
                if (Date.now() - tree.search.time >= searchDelay) return 0;
                if (lparam >>> 0) writeString(lparam >>> 0, tree.search.text);
                return tree.search.text.length;
            }
            case CCM_SETUNICODEFORMAT: case CCM_GETUNICODEFORMAT: return 1;
            case CCM_SETVERSION: case CCM_GETVERSION: return 6;
        }
        if (message >= 0x1100 && message < 0x1150) throw failTree("TVM message 0x" + message.toString(16) + " is not implemented");
        return defWindowProc(hwnd, message, wparam, lparam);
    }

    // Class fields (Wine's, TO RECORD): CS_GLOBALCLASS | CS_DBLCLKS | CS_HREDRAW | CS_VREDRAW, one pointer of window
    // extra bytes, the arrow cursor.
    return { name: "SysTreeView32", style: 0x4000 | 0x0008 | 0x0002 | 0x0001, extraBytes: 4, cursor, procedure };
}
