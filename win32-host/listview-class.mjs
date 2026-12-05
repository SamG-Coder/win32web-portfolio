// Win32Web: comctl32's list view, the SysListView32 system class (WinForms' ListView), in its five views.
//
// Documented behaviour (Microsoft's list-view reference) with Wine's listview.c for the geometry and message
// details the reference leaves open. None of it is recorded against a Windows oracle yet (TO RECORD); values
// taken from Wine are named where they are used.
//   - Views: LVS_ICON, LVS_SMALLICON, LVS_LIST and LVS_REPORT (the style's type bits) and comctl32 v6's tile view
//     (LVM_SETVIEW(LV_VIEW_TILE), which leaves the style alone). LVM_SETVIEW of the first four sets the style's
//     type bits (SetWindowLongW, so WM_STYLECHANGED follows), as Wine does.
//   - Items: LVITEMW { mask, iItem, iSubItem, state, stateMask, pszText, cchTextMax, iImage, lParam, iIndent,
//     iGroupId, cColumns, puColumns, ... }; a text per column (sub-item), LPSTR_TEXTCALLBACK and I_IMAGECALLBACK
//     asked of the parent with LVN_GETDISPINFOW (LVIF_DI_SETITEM keeps the answer), and the states in
//     LVM_SETCALLBACKMASK's mask kept by the parent. LVS_OWNERDATA lists keep no items: LVM_SETITEMCOUNT sets the
//     count, every field comes from LVN_GETDISPINFOW, LVN_ODCACHEHINT precedes each paint and LVN_ODFINDITEMW
//     answers the type-ahead search; the control keeps the selection (as ranges) and the focus only.
//   - Columns: LVCOLUMNW { mask, fmt, cx, pszText, cchTextMax, iSubItem, iImage, iOrder } kept in the list view's
//     header (SysHeader32, header-class.mjs), its child, placed with HDM_LAYOUT and shown in report view only.
//     Column images are the header's HDF_IMAGE items drawn from the small image list (LVM_SETIMAGELIST(LVSIL_SMALL)
//     gives the header that list, as Wine does).
//   - Image lists (imagelist-host.mjs): LVSIL_NORMAL for the icon and tile views, LVSIL_SMALL for the others,
//     LVSIL_STATE in front of the icon (state image n of LVIS_STATEIMAGEMASK is the list's image n - 1).
//     Selected items' icons draw blended 50% with COLOR_HIGHLIGHT while the list has the focus (ILD_SELECTED), as
//     Wine does. LVS_EX_CHECKBOXES makes a two-image state list (unchecked, checked; drawn with the Button
//     theme's BP_CHECKBOX, or DrawFrameControl(DFCS_BUTTONCHECK | DFCS_MONO) without visual styles, Wine's
//     LISTVIEW_CreateCheckBoxIL), gives every item state image 1, and a click on the state image or Space
//     toggles 1 and 2.
//   - Geometry, from Wine (LISTVIEW_GetItemMetrics, _CalculateItemWidth/Height, _SetIconSpacing):
//       report: rows of max(font height, small icon height, state icon height) + 1 under the header (the small
//         icon counts as 16 with no list, which the earlier report-only version showed); the first column holds
//         the indent (iIndent small-icon widths), the state icon, the small icon and the label, 2 pixels in
//         (REPORT_MARGINX); label text 4 in, sub-item text 6 in, all one line ellipsized.
//       icon: cells of the icon spacing (SM_CXICONSPACING - SM_CXICON + the normal list's width, likewise for
//         the height; LVM_SETICONSPACING), the icon centred 4 pixels from the top (ICON_TOP_PADDING), the label
//         under it from 2 + icon height + 4, centred, word-wrapped to two lines (all of them for the focused item
//         while the list has the focus), the last one ellipsized.
//       small icon and list: cells as tall as report rows and as wide as the widest label plus the icons plus 12
//         (WIDTH_PADDING), at least 128 (DEFAULT_COLUMN_WIDTH); the list view's columns are top to bottom and
//         LVM_SETCOLUMNWIDTH(0) fixes their width.
//       tile: LVM_SETTILEVIEWINFO's size (or one from the content, TO RECORD), the normal icon at the left and
//         the label with cLines sub-item lines (LVIF_COLUMNS / LVM_SETTILEINFO) beside it, the sub-items in
//         COLOR_GRAYTEXT. Check boxes do not show in tile view (documented).
//       Icon views place items left to right in rows (LVS_ALIGNTOP) or top to bottom in columns
//       (LVS_ALIGNLEFT); LVS_AUTOARRANGE re-arranges on each change, otherwise items keep LVM_SETITEMPOSITION's
//       positions and new ones take the next free cell. LVM_ARRANGE arranges again.
//   - Groups (comctl32 v6): LVM_INSERTGROUP etc. and LVIF_GROUPID; with LVM_ENABLEGROUPVIEW(TRUE), in every view
//     but list view, each group with items shows a header (its text in the group's alignment and a rule) and
//     then its items in the view's arrangement; items in no group are not shown. LVGS_COLLAPSED hides a
//     LVGS_COLLAPSIBLE group's items; a click on its header toggles it. Header and rule metrics TO RECORD.
//   - Selection: selected labels (the whole row with LVS_EX_FULLROWSELECT in report view) on COLOR_HIGHLIGHT in
//     COLOR_HIGHLIGHTTEXT while focused, on COLOR_BTNFACE in COLOR_BTNTEXT unfocused with LVS_SHOWSELALWAYS; a
//     focus rectangle round the focused label while focus cues show. NM_CUSTOMDRAW (NMLVCUSTOMDRAW: pre-paint,
//     item, sub-item in report view, post-paint) sets an item's colours and font or draws it; LVS_OWNERDRAWFIXED
//     report lists draw each item with WM_DRAWITEM (ODT_LISTVIEW) after a WM_MEASUREITEM for the row height.
//   - Notifications: LVN_ITEMCHANGINGW (non-zero refuses) and LVN_ITEMCHANGEDW per item (owner data: one
//     LVN_ITEMCHANGED with iItem -1 for changes to every item, which WinForms' virtual mode handles, and
//     LVN_ODSTATECHANGED for a Shift range); LVN_INSERTITEM, LVN_DELETEITEM, LVN_DELETEALLITEMS (non-zero skips
//     the per-item ones), LVN_BEGINDRAG when an item is dragged past SM_CXDRAG / SM_CYDRAG, LVN_HOTTRACK.
//   - Mouse: a press focuses the list and selects the item under it (Ctrl toggles, Shift extends from the
//     selection mark; a press on a selected item keeps the others selected until the release, so they can be
//     dragged); a press on empty space clears the selection and, without LVS_SINGLESEL, drags a marquee that
//     selects what it touches (LVN_MARQUEEBEGIN, non-zero refuses). NM_CLICK on release; a double click sends
//     NM_DBLCLK and LVN_ITEMACTIVATE; LVS_EX_ONECLICKACTIVATE activates on the click, LVS_EX_TWOCLICKACTIVATE on a
//     click on a selected item; a right press NM_RCLICK then WM_CONTEXTMENU. LVS_EX_TRACKSELECT selects the item
//     the pointer rests on (after NM_HOVER, LVM_SETHOVERTIME); the hot item (LVS_EX_ONECLICKACTIVATE,
//     TWOCLICKACTIVATE or TRACKSELECT) is underlined with LVS_EX_UNDERLINEHOT (others with UNDERLINECOLD), in
//     COLOR_HOTLIGHT, with the hand cursor (LVM_SETHOTCURSOR) when an activation style is set.
//   - Keys: LVN_KEYDOWN first. Report: Up / Down by row, Page Up / Page Down to the first or last visible row
//     and then by a page, Left / Right scroll; list: Left / Right by column; icon views: the nearest item in the
//     arrow's direction (LVNI_ABOVE ... LVNI_TORIGHT); Home / End. Shift extends, Ctrl moves only the focus,
//     Space selects (Ctrl+Space toggles; with check boxes it toggles the focused item's check), Enter sends
//     NM_RETURN then LVN_ITEMACTIVATE. Characters search the labels incrementally (prefix, case-insensitive;
//     a repeated first letter cycles), restarting after 450 ms without a key (Wine's KEY_DELAY).
//   - Label editing (LVS_EDITLABELS): a click on the focused, selected item's label starts LVM_EDITLABELW after
//     the double-click time (a double click cancels it). An EDIT child over the label with the list's font gets
//     the text; LVN_BEGINLABELEDITW (non-zero refuses) then the edit takes the focus with all its text
//     selected. Enter or losing the focus ends it with LVN_ENDLABELEDITW carrying the text (the item takes it
//     when the parent answers non-zero), Escape with a NULL pszText; LVM_CANCELEDITLABEL cancels.
//   - Scrolling: the window's scroll bars; report rows vertically (pixels with groups) and pixels
//     horizontally, list columns horizontally, icon views pixels both ways (10 a line, Wine's
//     LISTVIEW_SCROLL_DIV_SIZE). The wheel scrolls 3 lines a notch (list view: horizontally).
//   - With no WM_SETFONT the list measures and draws in the icon-title font (Wine creates it from
//     SPI_GETICONTITLELOGFONT). This host's SystemParametersInfoW has no SPI_GETICONTITLELOGFONT yet, so the
//     list uses SPI_GETNONCLIENTMETRICS' lfMessageFont, which is the same Segoe UI 9 pt on Windows 10 and 11's
//     defaults (TO RECORD; switch when the action exists).
//   - Tips: LVS_EX_INFOTIP and LVS_EX_LABELTIP make a tooltip (tooltips_class32, LVM_GETTOOLTIPS) whose one
//     tool covers the item under the pointer. Its text: with LVS_EX_INFOTIP, LVN_GETINFOTIPW's (pszText holds
//     the label when it is truncated, else LVGIT_UNFOLDED; the parent may write its own text); with only
//     LVS_EX_LABELTIP, the label when truncated. No text, no tip.
// Not implemented, so diagnosed: background images, work areas, overlay images, drag images (LVM_CREATEDRAGIMAGE), group
// subtitles, tasks, descriptions and images, group callbacks, footers' own alignment, the extended styles
// listed in unsupportedExtendedStyles, and LVM_SORTITEMS / LVM_SORTITEMSEX / LVM_SORTGROUPS without the host's
// guest calls (callFunction).

const WM_CREATE = 0x0001, WM_SIZE = 0x0005, WM_SETFOCUS = 0x0007, WM_KILLFOCUS = 0x0008, WM_ENABLE = 0x000a,
    WM_GETTEXT = 0x000d, WM_GETTEXTLENGTH = 0x000e, WM_PAINT = 0x000f, WM_ERASEBKGND = 0x0014, WM_SETCURSOR = 0x0020,
    WM_DRAWITEM = 0x002b, WM_MEASUREITEM = 0x002c, WM_SETFONT = 0x0030, WM_GETFONT = 0x0031, WM_NOTIFY = 0x004e,
    WM_NOTIFYFORMAT = 0x0055, WM_CONTEXTMENU = 0x007b, WM_STYLECHANGED = 0x007d, WM_NCDESTROY = 0x0082,
    WM_GETDLGCODE = 0x0087, WM_KEYDOWN = 0x0100, WM_CHAR = 0x0102, WM_TIMER = 0x0113, WM_HSCROLL = 0x0114,
    WM_VSCROLL = 0x0115, WM_QUERYUISTATE = 0x0129, WM_MOUSEMOVE = 0x0200, WM_LBUTTONDOWN = 0x0201, WM_LBUTTONUP = 0x0202,
    WM_LBUTTONDBLCLK = 0x0203, WM_RBUTTONDOWN = 0x0204, WM_MOUSEWHEEL = 0x020a, WM_CAPTURECHANGED = 0x0215,
    WM_MOUSEHOVER = 0x02a1, WM_MOUSELEAVE = 0x02a3, WM_PRINTCLIENT = 0x0318;
const LVM = { GETBKCOLOR: 0x1000, SETBKCOLOR: 0x1001, GETIMAGELIST: 0x1002, SETIMAGELIST: 0x1003, GETITEMCOUNT: 0x1004,
    DELETEITEM: 0x1008, DELETEALLITEMS: 0x1009, GETCALLBACKMASK: 0x100a, SETCALLBACKMASK: 0x100b, GETNEXTITEM: 0x100c,
    GETITEMRECT: 0x100e, SETITEMPOSITION: 0x100f, GETITEMPOSITION: 0x1010, HITTEST: 0x1012, ENSUREVISIBLE: 0x1013,
    SCROLL: 0x1014, REDRAWITEMS: 0x1015, ARRANGE: 0x1016, GETEDITCONTROL: 0x1018, DELETECOLUMN: 0x101c,
    GETCOLUMNWIDTH: 0x101d, SETCOLUMNWIDTH: 0x101e, GETHEADER: 0x101f, CREATEDRAGIMAGE: 0x1021, GETVIEWRECT: 0x1022,
    GETTEXTCOLOR: 0x1023, SETTEXTCOLOR: 0x1024, GETTEXTBKCOLOR: 0x1025, SETTEXTBKCOLOR: 0x1026, GETTOPINDEX: 0x1027,
    GETCOUNTPERPAGE: 0x1028, GETORIGIN: 0x1029, UPDATE: 0x102a, SETITEMSTATE: 0x102b, GETITEMSTATE: 0x102c,
    SETITEMCOUNT: 0x102f, SORTITEMS: 0x1030, SETITEMPOSITION32: 0x1031, GETSELECTEDCOUNT: 0x1032, GETITEMSPACING: 0x1033,
    SETICONSPACING: 0x1035, SETEXTENDEDLISTVIEWSTYLE: 0x1036, GETEXTENDEDLISTVIEWSTYLE: 0x1037, GETSUBITEMRECT: 0x1038,
    SUBITEMHITTEST: 0x1039, SETCOLUMNORDERARRAY: 0x103a, GETCOLUMNORDERARRAY: 0x103b, SETHOTITEM: 0x103c,
    GETHOTITEM: 0x103d, SETHOTCURSOR: 0x103e, GETHOTCURSOR: 0x103f, APPROXIMATEVIEWRECT: 0x1040, SETWORKAREAS: 0x1041,
    GETSELECTIONMARK: 0x1042, SETSELECTIONMARK: 0x1043, GETWORKAREAS: 0x1046, SETHOVERTIME: 0x1047, GETHOVERTIME: 0x1048,
    GETNUMBEROFWORKAREAS: 0x1049, SETTOOLTIPS: 0x104a, GETITEMW: 0x104b, SETITEMW: 0x104c, INSERTITEMW: 0x104d,
    GETTOOLTIPS: 0x104e, SORTITEMSEX: 0x1051, FINDITEMW: 0x1053, GETSTRINGWIDTHW: 0x1057, GETGROUPSTATE: 0x105c,
    GETFOCUSEDGROUP: 0x105d, GETCOLUMNW: 0x105f, SETCOLUMNW: 0x1060, INSERTCOLUMNW: 0x1061, GETGROUPRECT: 0x1062,
    GETITEMTEXTW: 0x1073, SETITEMTEXTW: 0x1074, GETISEARCHSTRINGW: 0x1075, EDITLABELW: 0x1076, SETBKIMAGEW: 0x108a,
    GETBKIMAGEW: 0x108b, SETSELECTEDCOLUMN: 0x108c, SETVIEW: 0x108e, GETVIEW: 0x108f, INSERTGROUP: 0x1091,
    SETGROUPINFO: 0x1093, GETGROUPINFO: 0x1095, REMOVEGROUP: 0x1096, MOVEGROUP: 0x1097, GETGROUPCOUNT: 0x1098,
    GETGROUPINFOBYINDEX: 0x1099, MOVEITEMTOGROUP: 0x109a, SETGROUPMETRICS: 0x109b, GETGROUPMETRICS: 0x109c,
    ENABLEGROUPVIEW: 0x109d, SORTGROUPS: 0x109e, INSERTGROUPSORTED: 0x109f, REMOVEALLGROUPS: 0x10a0, HASGROUP: 0x10a1,
    SETTILEVIEWINFO: 0x10a2, GETTILEVIEWINFO: 0x10a3, SETTILEINFO: 0x10a4, GETTILEINFO: 0x10a5, SETINSERTMARK: 0x10a6,
    GETINSERTMARK: 0x10a7, INSERTMARKHITTEST: 0x10a8, GETINSERTMARKRECT: 0x10a9, SETINSERTMARKCOLOR: 0x10aa,
    GETINSERTMARKCOLOR: 0x10ab, SETINFOTIP: 0x10ad, GETSELECTEDCOLUMN: 0x10ae, ISGROUPVIEWENABLED: 0x10af,
    GETOUTLINECOLOR: 0x10b0, SETOUTLINECOLOR: 0x10b1, CANCELEDITLABEL: 0x10b3, MAPINDEXTOID: 0x10b4, MAPIDTOINDEX: 0x10b5,
    ISITEMVISIBLE: 0x10b6 };
const CCM_SETUNICODEFORMAT = 0x2005, CCM_GETUNICODEFORMAT = 0x2006, CCM_SETVERSION = 0x2007, CCM_GETVERSION = 0x2008;
const LV_VIEW = { ICON: 0, DETAILS: 1, SMALLICON: 2, LIST: 3, TILE: 4 };
const LVIF_TEXT = 0x1, LVIF_IMAGE = 0x2, LVIF_PARAM = 0x4, LVIF_STATE = 0x8, LVIF_INDENT = 0x10, LVIF_GROUPID = 0x100,
    LVIF_COLUMNS = 0x200, LVIF_COLFMT = 0x10000, LVIF_DI_SETITEM = 0x1000;
const LVIS_FOCUSED = 0x1, LVIS_SELECTED = 0x2, LVIS_CUT = 0x4, LVIS_DROPHILITED = 0x8, LVIS_OVERLAYMASK = 0xf00,
    LVIS_STATEIMAGEMASK = 0xf000;
const I_IMAGECALLBACK = -1, I_IMAGENONE = -2, I_GROUPIDCALLBACK = -1, I_GROUPIDNONE = -2, I_COLUMNSCALLBACK = -1;
const LPSTR_TEXTCALLBACK = 0xffffffff;
const LVCF_FMT = 0x1, LVCF_WIDTH = 0x2, LVCF_TEXT = 0x4, LVCF_SUBITEM = 0x8, LVCF_IMAGE = 0x10, LVCF_ORDER = 0x20,
    LVCF_MINWIDTH = 0x40, LVCF_DEFAULTWIDTH = 0x80, LVCF_IDEALWIDTH = 0x100;
const LVCFMT_JUSTIFYMASK = 0x3, LVCFMT_RIGHT = 0x1, LVCFMT_CENTER = 0x2, LVCFMT_FIXED_WIDTH = 0x100, LVCFMT_IMAGE = 0x800,
    LVCFMT_BITMAP_ON_RIGHT = 0x1000, LVCFMT_COL_HAS_IMAGES = 0x8000, LVCFMT_SPLITBUTTON = 0x1000000;
const LVS_TYPEMASK = 0x3, LVS_REPORT = 0x1, LVS_SINGLESEL = 0x4, LVS_SHOWSELALWAYS = 0x8, LVS_SORTASCENDING = 0x10,
    LVS_SORTDESCENDING = 0x20, LVS_SHAREIMAGELISTS = 0x40, LVS_NOLABELWRAP = 0x80, LVS_AUTOARRANGE = 0x100,
    LVS_EDITLABELS = 0x200, LVS_OWNERDRAWFIXED = 0x400, LVS_ALIGNLEFT = 0x800, LVS_OWNERDATA = 0x1000,
    LVS_NOSCROLL = 0x2000, LVS_NOCOLUMNHEADER = 0x4000, LVS_NOSORTHEADER = 0x8000;
const LVS_EX = { GRIDLINES: 0x1, SUBITEMIMAGES: 0x2, CHECKBOXES: 0x4, TRACKSELECT: 0x8, HEADERDRAGDROP: 0x10,
    FULLROWSELECT: 0x20, ONECLICKACTIVATE: 0x40, TWOCLICKACTIVATE: 0x80, INFOTIP: 0x400, UNDERLINEHOT: 0x800,
    UNDERLINECOLD: 0x1000, MULTIWORKAREAS: 0x2000, LABELTIP: 0x4000, DOUBLEBUFFER: 0x10000, SNAPTOGRID: 0x80000 };
const supportedExtendedStyles = Object.values(LVS_EX).reduce((all, bit) => all | bit, 0);
// Named: FLATSB 0x100, REGIONAL 0x200, BORDERSELECT 0x8000, HIDELABELS 0x20000, SINGLEROW 0x40000,
// SIMPLESELECT 0x100000, JUSTIFYCOLUMNS 0x200000, TRANSPARENTBKGND 0x400000, TRANSPARENTSHADOWTEXT 0x800000,
// AUTOAUTOARRANGE 0x1000000, HEADERINALLVIEWS 0x2000000, AUTOCHECKSELECT 0x8000000, AUTOSIZECOLUMNS 0x10000000,
// COLUMNSNAPPOINTS 0x40000000, COLUMNOVERFLOW 0x80000000.
const LVNI_FOCUSED = 0x1, LVNI_SELECTED = 0x2, LVNI_CUT = 0x4, LVNI_DROPHILITED = 0x8, LVNI_STATEMASK = 0xf,
    LVNI_VISIBLEORDER = 0x10, LVNI_PREVIOUS = 0x20, LVNI_SAMEGROUPONLY = 0x80, LVNI_ABOVE = 0x100, LVNI_BELOW = 0x200,
    LVNI_TOLEFT = 0x400, LVNI_TORIGHT = 0x800;
const LVIR_BOUNDS = 0, LVIR_ICON = 1, LVIR_LABEL = 2, LVIR_SELECTBOUNDS = 3;
const LVHT = { NOWHERE: 0x1, ONITEMICON: 0x2, ONITEMLABEL: 0x4, ONITEMSTATEICON: 0x8, ABOVE: 0x8, BELOW: 0x10,
    TORIGHT: 0x20, TOLEFT: 0x40, EX_GROUP_HEADER: 0x10000000 };
const LVN = { ITEMCHANGING: -100, ITEMCHANGED: -101, INSERTITEM: -102, DELETEITEM: -103, DELETEALLITEMS: -104,
    COLUMNCLICK: -108, BEGINDRAG: -109, ODCACHEHINT: -113, ITEMACTIVATE: -114, ODSTATECHANGED: -115, HOTTRACK: -121,
    KEYDOWN: -155, MARQUEEBEGIN: -156, BEGINLABELEDITW: -175, ENDLABELEDITW: -176, GETDISPINFOW: -177,
    ODFINDITEMW: -179 };
const HDN_ITEMCHANGINGW = -320, HDN_ITEMCHANGEDW = -321, HDN_ITEMCLICKW = -322, HDN_DIVIDERDBLCLICKW = -325,
    HDN_BEGINTRACKW = -326, HDN_ENDTRACKW = -327, HDN_TRACKW = -328, HDN_BEGINDRAG = -310, HDN_ENDDRAG = -311;
const NM_CLICK = -2, NM_DBLCLK = -3, NM_RETURN = -4, NM_RCLICK = -5, NM_SETFOCUS = -7, NM_KILLFOCUS = -8,
    NM_CUSTOMDRAW = -12, NM_HOVER = -13;
const CDDS_PREPAINT = 0x1, CDDS_POSTPAINT = 0x2, CDDS_ITEMPREPAINT = 0x10001, CDDS_ITEMPOSTPAINT = 0x10002, CDDS_SUBITEM = 0x20000;
const CDRF_NEWFONT = 0x2, CDRF_SKIPDEFAULT = 0x4, CDRF_NOTIFYPOSTPAINT = 0x10, CDRF_NOTIFYITEMDRAW = 0x20, CDRF_NOTIFYSUBITEMDRAW = 0x20;
const CDIS_SELECTED = 0x1, CDIS_FOCUS = 0x10, CDIS_HOT = 0x40;
const HDM_LAYOUT = 0x1205, HDM_INSERTITEMW = 0x120a, HDM_DELETEITEM = 0x1202, HDM_GETITEMW = 0x120b, HDM_SETITEMW = 0x120c,
    HDM_GETITEMRECT = 0x1207, HDM_SETIMAGELIST = 0x1208, HDM_GETORDERARRAY = 0x1211, HDM_SETORDERARRAY = 0x1212;
const HDI_WIDTH = 0x1, HDI_TEXT = 0x2, HDI_FORMAT = 0x4, HDI_IMAGE = 0x20, HDI_ORDER = 0x80;
const HDF_STRING = 0x4000, HDS_HORZ = 0, HDS_BUTTONS = 0x2, HDS_FULLDRAG = 0x80, HDS_DRAGDROP = 0x40;
const LVSIL_NORMAL = 0, LVSIL_SMALL = 1, LVSIL_STATE = 2, LVSIL_GROUPHEADER = 3;
const LVGF = { HEADER: 0x1, FOOTER: 0x2, STATE: 0x4, ALIGN: 0x8, GROUPID: 0x10, SUBTITLE: 0x100, TASK: 0x200,
    DESCRIPTIONTOP: 0x400, DESCRIPTIONBOTTOM: 0x800, TITLEIMAGE: 0x1000, EXTENDEDIMAGE: 0x2000, ITEMS: 0x4000,
    SUBSET: 0x8000, SUBSETITEMS: 0x10000 };
const LVGS_COLLAPSED = 0x1, LVGS_HIDDEN = 0x2, LVGS_NOHEADER = 0x4, LVGS_COLLAPSIBLE = 0x8;
const LVGA_HEADER_LEFT = 0x1, LVGA_HEADER_CENTER = 0x2, LVGA_HEADER_RIGHT = 0x4, LVGA_FOOTER_CENTER = 0x10, LVGA_FOOTER_RIGHT = 0x20;
const WS_CHILD = 0x40000000, WS_VISIBLE = 0x10000000, WS_CLIPSIBLINGS = 0x04000000, WS_BORDER = 0x00800000,
    ES_LEFT = 0, ES_CENTER = 0x1, ES_AUTOHSCROLL = 0x80, GWL_STYLE = -16;
const COLOR_WINDOW = 5, COLOR_WINDOWTEXT = 8, COLOR_HIGHLIGHT = 13, COLOR_HIGHLIGHTTEXT = 14, COLOR_BTNFACE = 15,
    COLOR_BTNSHADOW = 16, COLOR_GRAYTEXT = 17, COLOR_BTNTEXT = 18, COLOR_HOTLIGHT = 26, CLR_NONE = 0xffffffff,
    CLR_DEFAULT = 0xff000000;
const VK = { BACK: 0x08, RETURN: 0x0d, SHIFT: 0x10, CONTROL: 0x11, ESCAPE: 0x1b, SPACE: 0x20, PRIOR: 0x21, NEXT: 0x22,
    END: 0x23, HOME: 0x24, LEFT: 0x25, UP: 0x26, RIGHT: 0x27, DOWN: 0x28 };
const DT_CENTER = 0x1, DT_RIGHT = 0x2, DT_VCENTER = 0x4, DT_SINGLELINE = 0x20, DT_NOPREFIX = 0x800, DT_END_ELLIPSIS = 0x8000;
const ILC_COLOR24 = 0x18, ILC_MASK = 0x1, ILD_TRANSPARENT = 0x1, ILD_BLEND25 = 0x2, ILD_SELECTED = 0x4;
const SM = { CXICON: 11, CYICON: 12, CXICONSPACING: 38, CYICONSPACING: 39, CXSMICON: 49, CYSMICON: 50, CXDRAG: 68, CYDRAG: 69 };
const ODT_LISTVIEW = 102, ODA_DRAWENTIRE = 0x1, ODS_SELECTED = 0x1, ODS_FOCUS = 0x10;
const BP_CHECKBOX = 3, CBS_UNCHECKEDNORMAL = 1, CBS_CHECKEDNORMAL = 5, DFC_BUTTON = 4, DFCS_BUTTONCHECK = 0, DFCS_CHECKED = 0x400,
    DFCS_MONO = 0x8000;
const TRANSPARENT = 1;
// Wine's listview.c constants (see the header comment).
const reportMargin = 2, labelPadding = 4, subItemPadding = 6, iconTopPadding = 2, iconImageTop = 4, iconBottomPadding = 4,
    iconLabelPadding = 2, widthPadding = 12, defaultColumnWidth = 128, scrollLine = 10, searchDelay = 450,
    tileMargin = 4;
// Group header metrics (TO RECORD): the font's height plus 6 above and 6 below; 4 pixels between groups.
const groupHeaderPadding = 6, groupGap = 4, groupIndent = 10;
// Host timers on the list view's own window (the application cannot set timers on it).
const editStartTimer = 0x4c56, editEndTimer = 0x4c57;
const CALLBACK = Symbol("LPSTR_TEXTCALLBACK");
const LVN_GETINFOTIPW = -158, TTN_GETDISPINFOW = -530, TTM_ADDTOOLW = 0x432, TTM_NEWTOOLRECTW = 0x434, TTM_POP = 0x41c,
    TTM_SETMAXTIPWIDTH = 0x418, TTF_SUBCLASS = 0x10, TTF_TRANSPARENT = 0x100, TTS_ALWAYSTIP = 0x1, TTS_NOPREFIX = 0x2,
    WS_POPUP = 0x80000000, LVGIT_UNFOLDED = 0x1, infoTipCapacity = 1024;

// Sorted, disjoint, inclusive index ranges: an owner-data list's selection (a select-all is one range).
function createRanges() {
    let ranges = [];
    const merge = () => {
        ranges.sort((a, b) => a[0] - b[0]);
        const merged = [];
        for (const range of ranges) {
            const last = merged[merged.length - 1];
            if (last && range[0] <= last[1] + 1) last[1] = Math.max(last[1], range[1]); else merged.push([...range]);
        }
        ranges = merged;
    };
    return {
        has: index => ranges.some(([from, to]) => index >= from && index <= to),
        add(from, to) { if (to >= from) { ranges.push([from, to]); merge(); } },
        remove(from, to) {
            const kept = [];
            for (const [a, b] of ranges) {
                if (b < from || a > to) { kept.push([a, b]); continue; }
                if (a < from) kept.push([a, from - 1]);
                if (b > to) kept.push([to + 1, b]);
            }
            ranges = kept;
        },
        clear() { ranges = []; },
        count: () => ranges.reduce((total, [from, to]) => total + to - from + 1, 0),
        // The first selected index after `after`, or -1.
        next(after) { for (const [from, to] of ranges) { if (to > after) return Math.max(from, after + 1); } return -1; },
        previous(before) { for (let k = ranges.length - 1; k >= 0; k--) { const [from, to] = ranges[k]; if (from < before) return Math.min(to, before - 1); } return -1; },
        all: () => ranges.map(range => [...range])
    };
}

const unionRect = (a, b) => [Math.min(a[0], b[0]), Math.min(a[1], b[1]), Math.max(a[2], b[2]), Math.max(a[3], b[3])];
const inRect = (rect, x, y) => rect && x >= rect[0] && x < rect[2] && y >= rect[1] && y < rect[3];
const emptyRect = rect => !rect || rect[2] <= rect[0] || rect[3] <= rect[1];
const intersects = (a, b) => a[0] < b[2] && b[0] < a[2] && a[1] < b[3] && b[1] < a[3];
const stateImageOf = state => (state & LVIS_STATEIMAGEMASK) >>> 12;

export function createListViewClass(context) {
    const { windows, call, send, withFrame, view, writeString, writeRect, fail, defWindowProc, paintWindow,
        parentOf, idOf, style, clientSize, createWindow, cursor, callFunction } = context;
    const lists = new Map();
    // Windows destroyed here (WM_NCDESTROY) until their handle is reused (WM_NCCREATE). A destroyed window gets no
    // messages on Windows; this host delivers the focus change of a destroyed focused window after its
    // WM_NCDESTROY, and answering it (NM_KILLFOCUS) made WinForms re-create the handle mid-destroy.
    const destroyed = new Set();
    const failList = problem => fail("SysListView32", problem);
    const listOf = hwnd => {
        let list = lists.get(hwnd >>> 0);
        if (!list) lists.set(hwnd >>> 0, list = {
            view: style(hwnd) & LVS_TYPEMASK, items: [], virtualCount: 0, virtualSelection: createRanges(),
            virtualFocus: -1, virtualStates: new Map(), columns: [], header: 0, font: 0, defaultFont: 0, hotFont: 0,
            metrics: null, widths: new Map(), focused: false, origin: [0, 0], headerHeight: 0, selectionMark: -1,
            extended: 0, bkColor: call("user32!GetSysColor", COLOR_WINDOW), textColor: call("user32!GetSysColor", COLOR_WINDOWTEXT),
            textBkColor: CLR_DEFAULT, imageLists: [0, 0, 0, 0], checkBoxList: 0, callbackMask: 0, hoverTime: -1,
            selectedColumn: -1, iconSpacing: null, listColumnWidth: 0, groupView: false, groups: [], groupMetrics: null,
            tile: { flags: 0, size: [0, 0], lines: 1, margin: [0, 0, 0, 0] }, layout: null, nextCell: 0, edit: null,
            hot: -1, hotCursor: 0, search: { text: "", time: -Infinity }, press: null, marquee: null,
            insertMark: { index: -1, after: false }, insertMarkColor: CLR_DEFAULT, outlineColor: CLR_DEFAULT, paintSpans: null,
            pendingEdit: -1, toolTips: 0 });
        return list;
    };
    const invalidate = hwnd => { if (windows.isWindowVisible(hwnd)) windows.invalidateShownWindow(hwnd); };
    const pack = (low, high) => ((low & 0xffff) | ((high & 0xffff) << 16)) | 0;
    const sysColor = index => call("user32!GetSysColor", index);
    const ownerData = hwnd => (style(hwnd) & LVS_OWNERDATA) !== 0;
    const countOf = hwnd => ownerData(hwnd) ? listOf(hwnd).virtualCount : listOf(hwnd).items.length;
    const validIndex = (hwnd, index) => index >= 0 && index < countOf(hwnd);
    const viewOf = hwnd => listOf(hwnd).view;
    const isIconArrangement = viewType => viewType === LV_VIEW.ICON || viewType === LV_VIEW.SMALLICON || viewType === LV_VIEW.TILE;

    function readText(at, limit = Infinity) {
        let text = "";
        for (let i = 0; i < limit; i++, at += 2) { const unit = view().getUint16(at, true); if (!unit) break; text += String.fromCharCode(unit); }
        return text;
    }
    // A text pointer of an LVITEMW / LVCOLUMNW: LPSTR_TEXTCALLBACK, a string or NULL ("").
    const textOrCallback = pointer => (pointer >>> 0) === LPSTR_TEXTCALLBACK ? CALLBACK : pointer ? readText(pointer >>> 0) : "";
    const plainText = (pointer, what) => {
        if ((pointer >>> 0) === LPSTR_TEXTCALLBACK) throw failList(what + " text callbacks (LPSTR_TEXTCALLBACK) are not implemented");
        return pointer ? readText(pointer >>> 0) : "";
    };

    // ------------------------------------------------------------------ notifications
    function notify(hwnd, code, fill, bytes = 12) {
        const parent = parentOf(hwnd);
        if (!parent) return 0;
        return withFrame(frame => {
            for (let i = 0; i < bytes; i += 4) view().setInt32(frame + i, 0, true);
            [hwnd, idOf(hwnd), code].forEach((v, i) => view().setInt32(frame + 4 * i, v, true));
            fill?.(frame);
            return send(parent, WM_NOTIFY, idOf(hwnd), frame);
        });
    }
    // NMLISTVIEW: NMHDR, iItem, iSubItem, uNewState, uOldState, uChanged, ptAction, lParam (NMITEMACTIVATE adds
    // uKeyFlags: LVKF_ALT 1, LVKF_CONTROL 2, LVKF_SHIFT 4).
    const notifyItem = (hwnd, code, index, subItem = 0, newState = 0, oldState = 0, changed = 0, param = 0, point = [0, 0], keys = 0) =>
        notify(hwnd, code, at => [index, subItem, newState, oldState, changed, point[0], point[1], param, keys]
            .forEach((v, i) => view().setInt32(at + 12 + 4 * i, v, true)), 48);
    const keyFlags = () => (call("user32!GetKeyState", 0x12) < 0 ? 1 : 0) | (call("user32!GetKeyState", VK.CONTROL) < 0 ? 2 : 0) |
        (call("user32!GetKeyState", VK.SHIFT) < 0 ? 4 : 0);

    // LVN_GETDISPINFOW for the fields in `mask` (NMLVDISPINFOW: NMHDR, LVITEMW). The text buffer holds 260
    // characters (Wine's DISP_TEXT_SIZE); iImage starts as I_IMAGECALLBACK, so a parent that leaves it shows no
    // image (TO RECORD). Returns the answered fields and whether the parent asked to keep them (LVIF_DI_SETITEM).
    function requestDisplayInfo(hwnd, index, subItem, mask, stateMask, param) {
        const parent = parentOf(hwnd);
        if (!parent) return { text: "", image: I_IMAGECALLBACK, indent: 0, state: 0, keep: false };
        return withFrame(frame => {
            const data = view(), item = frame + 12, buffer = frame + 256, capacity = 260;
            for (let i = 0; i < 72; i += 4) data.setInt32(frame + i, 0, true);
            [hwnd, idOf(hwnd), LVN.GETDISPINFOW].forEach((v, i) => data.setInt32(frame + 4 * i, v, true));
            [mask, index, subItem, 0, stateMask, buffer, capacity, I_IMAGECALLBACK, param, 0]
                .forEach((v, i) => data.setInt32(item + 4 * i, v, true));
            data.setUint16(buffer, 0, true);
            send(parent, WM_NOTIFY, idOf(hwnd), frame);
            const answer = view(), pointer = answer.getUint32(item + 20, true);
            return {
                text: pointer && pointer !== LPSTR_TEXTCALLBACK ? readText(pointer, pointer === buffer ? capacity - 1 : Infinity) : "",
                image: answer.getInt32(item + 28, true), indent: answer.getInt32(item + 36, true),
                state: answer.getUint32(item + 12, true) & stateMask, keep: (answer.getUint32(item, true) & LVIF_DI_SETITEM) !== 0 };
        });
    }

    // ------------------------------------------------------------------ items and their states
    // The state bits the control keeps (callback-mask bits are the parent's).
    function storedState(hwnd, index) {
        const list = listOf(hwnd);
        if (!ownerData(hwnd)) return list.items[index]?.state ?? 0;
        return (list.virtualSelection.has(index) ? LVIS_SELECTED : 0) | (list.virtualFocus === index ? LVIS_FOCUSED : 0) |
            (list.virtualStates.get(index) ?? 0);
    }
    function storeState(hwnd, index, state) {
        const list = listOf(hwnd);
        if (!ownerData(hwnd)) { list.items[index].state = state; return; }
        if (state & LVIS_SELECTED) list.virtualSelection.add(index, index); else list.virtualSelection.remove(index, index);
        if (state & LVIS_FOCUSED) list.virtualFocus = index; else if (list.virtualFocus === index) list.virtualFocus = -1;
        const rest = state & ~(LVIS_SELECTED | LVIS_FOCUSED);
        if (rest) list.virtualStates.set(index, rest); else list.virtualStates.delete(index);
    }
    // The state bits the parent keeps: the callback mask; for an owner-data list with a state image list also
    // the state image (the control keeps no per-item state images; WinForms' virtual mode answers it in
    // LVN_GETDISPINFOW; TO RECORD whether comctl32 asks without LVM_SETCALLBACKMASK).
    const parentStates = hwnd => listOf(hwnd).callbackMask | (ownerData(hwnd) && listOf(hwnd).imageLists[LVSIL_STATE] ? LVIS_STATEIMAGEMASK : 0);
    const paramOf = (hwnd, index) => ownerData(hwnd) ? 0 : listOf(hwnd).items[index]?.param ?? 0;
    function focusedIndex(hwnd) {
        const list = listOf(hwnd);
        return ownerData(hwnd) ? list.virtualFocus : list.items.findIndex(item => item.state & LVIS_FOCUSED);
    }
    function selectedCount(hwnd) {
        const list = listOf(hwnd);
        return ownerData(hwnd) ? list.virtualSelection.count() : list.items.reduce((n, item) => n + (item.state & LVIS_SELECTED ? 1 : 0), 0);
    }
    // The next index after `after` whose stored state has all of `bits`, or -1.
    function nextWithState(hwnd, after, bits) {
        const list = listOf(hwnd), count = countOf(hwnd);
        if (ownerData(hwnd) && bits === LVIS_SELECTED) return list.virtualSelection.next(after);
        for (let i = Math.max(0, after + 1); i < count; i++) if ((storedState(hwnd, i) & bits) === bits) return i;
        return -1;
    }

    // An item's text, image, indent, full state and lParam for drawing and measuring; callbacks (and every field
    // of an owner-data item) in one LVN_GETDISPINFOW.
    function itemDisplay(hwnd, index, subItem = 0) {
        const list = listOf(hwnd), virtual = ownerData(hwnd);
        const wantImage = subItem === 0 || (list.extended & LVS_EX.SUBITEMIMAGES) !== 0;
        let text, image = I_IMAGENONE, indent = 0, state = storedState(hwnd, index), param = 0, columns = [], mask = 0;
        if (virtual) mask = LVIF_TEXT | (wantImage ? LVIF_IMAGE : 0) | (subItem === 0 ? LVIF_INDENT : 0);
        else {
            const item = list.items[index];
            param = item.param; indent = item.indent; columns = item.columns;
            text = subItem === 0 ? item.text : item.subItems[subItem];
            image = subItem === 0 ? item.image : item.subImages[subItem] ?? I_IMAGECALLBACK;
            if (text === CALLBACK) mask |= LVIF_TEXT;
            if (wantImage && image === I_IMAGECALLBACK) mask |= LVIF_IMAGE;
        }
        if (subItem === 0 && parentStates(hwnd)) mask |= LVIF_STATE;
        if (mask) {
            const answer = requestDisplayInfo(hwnd, index, subItem, mask, parentStates(hwnd), param);
            if (mask & LVIF_TEXT) text = answer.text;
            if (mask & LVIF_IMAGE) image = answer.image;
            if (mask & LVIF_INDENT) indent = answer.indent;
            if (mask & LVIF_STATE) state = (state & ~parentStates(hwnd)) | answer.state;
            if (answer.keep && !virtual) {
                const item = list.items[index];
                if (mask & LVIF_TEXT) { if (subItem === 0) item.text = text; else item.subItems[subItem] = text; }
                if (mask & LVIF_IMAGE) { if (subItem === 0) item.image = image; else item.subImages[subItem] = image; }
            }
        }
        return { text: text ?? "", image: wantImage ? image : I_IMAGENONE, indent, state, param, columns };
    }
    const itemText = (hwnd, index, subItem = 0) => itemDisplay(hwnd, index, subItem).text;

    // Sets the masked state bits of item `index` with LVN_ITEMCHANGING / LVN_ITEMCHANGED; returns false when
    // refused. Bits in the callback mask are not kept, only notified.
    function setState(hwnd, index, state, mask) {
        const list = listOf(hwnd);
        if (!validIndex(hwnd, index)) return false;
        if (mask & state & LVIS_OVERLAYMASK) throw failList("overlay images (LVIS_OVERLAYMASK) are not implemented");
        const parentBits = mask & parentStates(hwnd), kept = mask & ~parentStates(hwnd);
        const old = storedState(hwnd, index), next = (old & ~kept) | (state & kept);
        if (next === old && !parentBits) return true;
        const param = paramOf(hwnd, index), newState = next | (state & parentBits);
        if (notifyItem(hwnd, LVN.ITEMCHANGING, index, 0, newState, old, LVIF_STATE, param)) return false;
        if ((next & LVIS_FOCUSED) && !(old & LVIS_FOCUSED)) {
            const previous = focusedIndex(hwnd);
            if (previous >= 0 && previous !== index) setState(hwnd, previous, 0, LVIS_FOCUSED);
        }
        if ((next & LVIS_SELECTED) && !(old & LVIS_SELECTED) && (style(hwnd) & LVS_SINGLESEL)) deselectAll(hwnd, index);
        if (!validIndex(hwnd, index)) return false; // the parent deleted it meanwhile
        storeState(hwnd, index, (storedState(hwnd, index) & ~kept) | (state & kept));
        if ((next ^ old) & LVIS_FOCUSED && list.edit && list.edit.index !== index) endEdit(hwnd, true);
        invalidate(hwnd);
        notifyItem(hwnd, LVN.ITEMCHANGED, index, 0, newState, old, LVIF_STATE, param);
        return true;
    }
    // Clears the selection of every item but `except`. Owner data: one LVN_ITEMCHANGED for item -1.
    function deselectAll(hwnd, except = -1) {
        const list = listOf(hwnd);
        if (ownerData(hwnd)) {
            const keep = except >= 0 && list.virtualSelection.has(except);
            if (list.virtualSelection.count() - (keep ? 1 : 0) === 0) return;
            list.virtualSelection.clear();
            if (keep) list.virtualSelection.add(except, except);
            invalidate(hwnd);
            notifyItem(hwnd, LVN.ITEMCHANGED, -1, 0, 0, LVIS_SELECTED, LVIF_STATE);
            return;
        }
        for (let i = 0; i < list.items.length; i++) if (i !== except && list.items[i].state & LVIS_SELECTED) setState(hwnd, i, 0, LVIS_SELECTED);
    }
    // LVM_SETITEMSTATE(-1): every item (Wine's rules: no focusing all, no selecting all with LVS_SINGLESEL).
    function setAllStates(hwnd, state, mask) {
        const list = listOf(hwnd);
        if (state & mask & LVIS_FOCUSED) return 0;
        if ((state & mask & LVIS_SELECTED) && (style(hwnd) & LVS_SINGLESEL)) return 0;
        if (!ownerData(hwnd)) {
            let ok = 1;
            for (let i = 0; i < list.items.length; i++) if (!setState(hwnd, i, state, mask)) ok = 0;
            return ok;
        }
        const count = countOf(hwnd), oldState = (selectedCount(hwnd) ? LVIS_SELECTED : 0) | (list.virtualFocus >= 0 ? LVIS_FOCUSED : 0);
        if (mask & LVIS_SELECTED) { list.virtualSelection.clear(); if (state & LVIS_SELECTED) list.virtualSelection.add(0, count - 1); }
        if (mask & LVIS_FOCUSED) list.virtualFocus = -1;
        const others = mask & ~(LVIS_SELECTED | LVIS_FOCUSED | parentStates(hwnd));
        if (others) {
            if (state & others) throw failList("setting cut, drop-highlight or state-image bits on every owner-data item is not implemented");
            for (const [index, bits] of list.virtualStates) { if (bits & ~others) list.virtualStates.set(index, bits & ~others); else list.virtualStates.delete(index); }
        }
        invalidate(hwnd);
        const newState = state & mask, old = oldState & mask;
        if (newState !== old || newState === 0) notifyItem(hwnd, LVN.ITEMCHANGED, -1, 0, newState, old, LVIF_STATE);
        return 1;
    }
    // A user's choice of `index`: alone, toggled (Ctrl) or a range from the selection mark (Shift); then focused
    // and scrolled into view.
    function choose(hwnd, index, { toggle = false, extend = false } = {}) {
        const list = listOf(hwnd), single = (style(hwnd) & LVS_SINGLESEL) !== 0;
        if (extend && !single && list.selectionMark >= 0) selectRange(hwnd, list.selectionMark, index);
        else if (toggle && !single) {
            setState(hwnd, index, storedState(hwnd, index) ^ LVIS_SELECTED, LVIS_SELECTED);
            list.selectionMark = index;
        } else {
            deselectAll(hwnd, index);
            setState(hwnd, index, LVIS_SELECTED, LVIS_SELECTED);
            list.selectionMark = index;
        }
        setState(hwnd, index, LVIS_FOCUSED, LVIS_FOCUSED);
        ensureVisible(hwnd, index, false);
    }
    // Selects the items from `from` to `to` in display order and no others.
    function selectRange(hwnd, from, to) {
        const list = listOf(hwnd), order = displayOrder(hwnd);
        if (ownerData(hwnd)) {
            const [low, high] = [Math.min(from, to), Math.max(from, to)];
            deselectAll(hwnd);
            list.virtualSelection.add(low, high);
            invalidate(hwnd);
            notify(hwnd, LVN.ODSTATECHANGED, at => [low, high, LVIS_SELECTED, 0].forEach((v, i) => view().setInt32(at + 12 + 4 * i, v, true)), 28);
            return;
        }
        const a = order.indexOf(from), b = order.indexOf(to);
        const [low, high] = [Math.min(a, b), Math.max(a, b)];
        const inside = new Set(a < 0 || b < 0 ? [to] : order.slice(low, high + 1));
        list.items.forEach((_, i) => setState(hwnd, i, inside.has(i) ? LVIS_SELECTED : 0, LVIS_SELECTED));
    }
    // Space or a click on a state image: state image 1 and 2 swap (Wine's toggle_checkbox_state).
    function toggleCheck(hwnd, index) {
        const state = itemDisplay(hwnd, index).state;
        setState(hwnd, index, (stateImageOf(state) === 1 ? 2 : 1) << 12, LVIS_STATEIMAGEMASK);
    }

    // ------------------------------------------------------------------ fonts and measuring
    // The font: WM_SETFONT's, else the default (see the header comment), made when first needed.
    function fontOf(hwnd) {
        const list = listOf(hwnd);
        if (list.font) return list.font;
        if (!list.defaultFont) list.defaultFont = withFrame(frame => {
            view().setUint32(frame, 504, true);
            if (!call("user32!SystemParametersInfoW", 0x29, 504, frame, 0)) throw failList("SPI_GETNONCLIENTMETRICS failed");
            return call("gdi32!CreateFontIndirectW", frame + 408) >>> 0; // lfMessageFont
        });
        return list.defaultFont;
    }
    function metrics(hwnd) {
        const list = listOf(hwnd), font = fontOf(hwnd);
        if (list.metrics?.font !== font) {
            list.widths.clear();
            list.metrics = withFrame(frame => {
                const dc = call("gdi32!CreateCompatibleDC", 0);
                try {
                    call("gdi32!SelectObject", dc, font);
                    call("gdi32!GetTextMetricsW", dc, frame);
                    // TEXTMETRICW: tmHeight 0, tmAveCharWidth 20, tmMaxCharWidth 24.
                    return { font, textHeight: view().getInt32(frame, true), averageWidth: view().getInt32(frame + 20, true) };
                } finally { call("gdi32!DeleteDC", dc); }
            });
        }
        return list.metrics;
    }
    function textWidth(hwnd, text) {
        if (!text) return 0;
        const list = listOf(hwnd), font = fontOf(hwnd);
        if (list.metrics?.font !== font) metrics(hwnd);
        const known = list.widths.get(text);
        if (known !== undefined) return known;
        const width = withFrame(frame => {
            const dc = call("gdi32!CreateCompatibleDC", 0);
            try {
                call("gdi32!SelectObject", dc, font);
                call("gdi32!GetTextExtentPoint32W", dc, writeString(frame + 64, text), text.length, frame);
                return view().getInt32(frame, true);
            } finally { call("gdi32!DeleteDC", dc); }
        });
        if (list.widths.size > 4096) list.widths.clear();
        list.widths.set(text, width);
        return width;
    }
    // The underlined font of hot (LVS_EX_UNDERLINEHOT) and cold (UNDERLINECOLD) items.
    function underlineFont(hwnd) {
        const list = listOf(hwnd), font = fontOf(hwnd);
        if (list.hotFont && list.hotFont.base === font) return list.hotFont.handle;
        if (list.hotFont) call("gdi32!DeleteObject", list.hotFont.handle);
        const handle = withFrame(frame => {
            if (!call("gdi32!GetObjectW", font, 92, frame)) throw failList("reading the font for the underlined hot item failed");
            view().setUint8(frame + 21, 1); // LOGFONTW.lfUnderline
            return call("gdi32!CreateFontIndirectW", frame) >>> 0;
        });
        list.hotFont = { base: font, handle };
        return handle;
    }

    // ------------------------------------------------------------------ image lists
    function imageSize(handle) {
        if (!handle) return null;
        return withFrame(frame => call("comctl32!ImageList_GetIconSize", handle, frame, frame + 4)
            ? [view().getInt32(frame, true), view().getInt32(frame + 4, true)] : null);
    }
    // The sizes the geometry uses: each list's size, or the system icon size where Wine uses it with no list.
    function imageSizes(hwnd) {
        const list = listOf(hwnd);
        if (list.sizes) return list.sizes;
        const [normal, small, state] = list.imageLists.map(imageSize);
        return list.sizes = { normal: normal ?? [call("user32!GetSystemMetrics", SM.CXICON), call("user32!GetSystemMetrics", SM.CYICON)], hasNormal: !!normal,
            small: small ?? [call("user32!GetSystemMetrics", SM.CXSMICON), call("user32!GetSystemMetrics", SM.CYSMICON)], hasSmall: !!small,
            state: state ?? [0, 0], hasState: !!state };
    }
    function drawImage(hdc, handle, index, x, y, style, foreground = CLR_DEFAULT) {
        if (!handle || index < 0) return;
        call("comctl32!ImageList_DrawEx", handle, index, hdc, x, y, 0, 0, CLR_DEFAULT, foreground, style);
    }
    // LVS_EX_CHECKBOXES' state list: image 0 unchecked, 1 checked, SM_CXSMICON square, masked to the box.
    function createCheckBoxList(hwnd) {
        const cx = call("user32!GetSystemMetrics", SM.CXSMICON), cy = call("user32!GetSystemMetrics", SM.CYSMICON);
        const handle = call("comctl32!ImageList_Create", cx, cy, ILC_COLOR24 | ILC_MASK, 2, 2) >>> 0;
        if (!handle) throw failList("creating the check box image list failed");
        withFrame(frame => {
            const dc = call("gdi32!CreateCompatibleDC", 0);
            const theme = call("uxtheme!OpenThemeData", hwnd, writeString(frame + 256, "Button"));
            try {
                let box = [2, 2, cx - 2, cy - 2]; // Wine: the cell inflated by -2
                if (theme && call("uxtheme!GetThemePartSize", theme, 0, BP_CHECKBOX, CBS_UNCHECKEDNORMAL, 0, 1, frame + 64) === 0) {
                    const [w, h] = [view().getInt32(frame + 64, true), view().getInt32(frame + 68, true)];
                    const left = Math.floor((cx - w) / 2), top = Math.floor((cy - h) / 2);
                    box = [left, top, left + w, top + h];
                }
                for (const checked of [false, true]) {
                    const image = call("gdi32!CreateBitmap", cx, cy, 1, 32, 0), mask = call("gdi32!CreateBitmap", cx, cy, 1, 32, 0);
                    const fill = (rect, color) => { const brush = call("gdi32!CreateSolidBrush", color); call("user32!FillRect", dc, writeRect(frame, rect), brush); call("gdi32!DeleteObject", brush); };
                    // The mask: set (transparent) outside the box.
                    const original = call("gdi32!SelectObject", dc, mask);
                    fill([0, 0, cx, cy], 0xffffff);
                    fill(box, 0);
                    call("gdi32!SelectObject", dc, image);
                    fill([0, 0, cx, cy], sysColor(COLOR_WINDOW));
                    if (theme) call("uxtheme!DrawThemeBackground", theme, dc, BP_CHECKBOX, checked ? CBS_CHECKEDNORMAL : CBS_UNCHECKEDNORMAL, writeRect(frame, box), 0);
                    else call("user32!DrawFrameControl", dc, writeRect(frame, box), DFC_BUTTON, DFCS_BUTTONCHECK | DFCS_MONO | (checked ? DFCS_CHECKED : 0));
                    call("gdi32!SelectObject", dc, original);
                    call("comctl32!ImageList_Add", handle, image, mask);
                    call("gdi32!DeleteObject", image);
                    call("gdi32!DeleteObject", mask);
                }
            } finally {
                if (theme) call("uxtheme!CloseThemeData", theme);
                call("gdi32!DeleteDC", dc);
            }
        });
        return handle;
    }
    function setImageList(hwnd, kind, handle) {
        const list = listOf(hwnd), previous = list.imageLists[kind];
        list.imageLists[kind] = handle;
        list.sizes = null;
        if (kind === LVSIL_STATE && list.checkBoxList && previous === list.checkBoxList && handle !== previous) {
            call("comctl32!ImageList_Destroy", list.checkBoxList);
            list.checkBoxList = 0;
        }
        if (kind === LVSIL_SMALL && list.header) send(list.header, HDM_SETIMAGELIST, 0, handle);
        if (kind === LVSIL_NORMAL && !list.iconSpacing?.explicit) list.iconSpacing = null;
        relayout(hwnd);
        return previous;
    }

    // ------------------------------------------------------------------ the header and columns
    const header = (hwnd, message, wparam, lparam) => send(listOf(hwnd).header, message, wparam, lparam);
    function columnSpans(hwnd) {
        const list = listOf(hwnd);
        if (list.paintSpans) return list.paintSpans;
        return list.columns.map((_, i) => withFrame(frame => header(hwnd, HDM_GETITEMRECT, i, frame) ? [view().getInt32(frame, true), view().getInt32(frame + 8, true)] : [0, 0]));
    }
    const columnWidth = (hwnd, i) => { const span = columnSpans(hwnd)[i]; return span ? span[1] - span[0] : 0; };
    const totalWidth = hwnd => columnSpans(hwnd).reduce((most, [, right]) => Math.max(most, right), 0);
    function columnOrder(hwnd) {
        const list = listOf(hwnd), count = list.columns.length;
        return withFrame(frame => { header(hwnd, HDM_GETORDERARRAY, count, frame); return Array.from({ length: count }, (_, i) => view().getInt32(frame + 4 * i, true)); });
    }
    function layoutHeader(hwnd) {
        const list = listOf(hwnd);
        if (!list.header) return;
        const [width] = clientSize(hwnd), report = list.view === LV_VIEW.DETAILS, hidden = (style(hwnd) & LVS_NOCOLUMNHEADER) !== 0 || !report;
        withFrame(frame => {
            writeRect(frame, [-list.origin[0], 0, width, 0x7fff]);
            view().setUint32(frame + 16, frame, true);
            view().setUint32(frame + 20, frame + 32, true);
            send(list.header, HDM_LAYOUT, 0, frame + 16);
            const [x, y, cx, cy] = [8, 12, 16, 20].map(o => view().getInt32(frame + 32 + o, true));
            call("user32!SetWindowPos", list.header, 0, x, y, cx + list.origin[0], hidden ? 0 : cy, 0x4 | 0x10); // SWP_NOZORDER | SWP_NOACTIVATE
            const shown = (style(list.header) & WS_VISIBLE) !== 0;
            if (shown === hidden) call("user32!ShowWindow", list.header, hidden ? 0 : 8); // SW_HIDE : SW_SHOWNA
            list.headerHeight = hidden ? 0 : cy;
        });
    }
    // HDITEMW from an LVCOLUMNW: the width, text, format (alignment, image, bitmap on the right, fixed width),
    // image and order.
    function columnToHeader(hwnd, at, frame) {
        const data = view(), mask = data.getUint32(at, true);
        let headerMask = 0;
        for (let i = 0; i < 12; i++) data.setInt32(frame + 4 * i, 0, true);
        if (mask & LVCF_WIDTH) { headerMask |= HDI_WIDTH; data.setInt32(frame + 4, data.getInt32(at + 8, true), true); }
        if (mask & LVCF_TEXT) {
            headerMask |= HDI_TEXT;
            if (data.getUint32(at + 12, true) === LPSTR_TEXTCALLBACK) throw failList("column text callbacks (LPSTR_TEXTCALLBACK) are not implemented");
            data.setUint32(frame + 8, data.getUint32(at + 12, true), true);
        }
        if (mask & LVCF_FMT) {
            const format = data.getInt32(at + 4, true);
            if (format & LVCFMT_SPLITBUTTON) throw failList("column split buttons (LVCFMT_SPLITBUTTON) are not implemented");
            headerMask |= HDI_FORMAT;
            data.setInt32(frame + 20, HDF_STRING | (format & (LVCFMT_JUSTIFYMASK | LVCFMT_IMAGE | LVCFMT_BITMAP_ON_RIGHT | LVCFMT_FIXED_WIDTH)), true);
        }
        if (mask & LVCF_IMAGE) { headerMask |= HDI_IMAGE; data.setInt32(frame + 28, data.getInt32(at + 24, true), true); }
        if (mask & LVCF_ORDER) { headerMask |= HDI_ORDER; data.setInt32(frame + 32, data.getInt32(at + 28, true), true); }
        if (mask & (LVCF_MINWIDTH | LVCF_IDEALWIDTH)) throw failList("column minimum and ideal widths (LVCF_MINWIDTH, LVCF_IDEALWIDTH) are not implemented");
        data.setUint32(frame, headerMask, true);
        return frame;
    }
    function setColumnWidth(hwnd, index, width) {
        withFrame(frame => {
            for (let i = 0; i < 12; i++) view().setInt32(frame + 4 * i, 0, true);
            view().setUint32(frame, HDI_WIDTH, true);
            view().setInt32(frame + 4, width, true);
            header(hwnd, HDM_SETITEMW, index, frame);
        });
        relayout(hwnd);
    }
    // LVSCW_AUTOSIZE: the widest text in the column plus its padding (column 0 also the indent and icons);
    // LVSCW_AUTOSIZE_USEHEADER also the header's text, and the last column fills the client width.
    function autosize(hwnd, index, useHeader) {
        const list = listOf(hwnd), column = list.columns[index];
        if (!column) return 0;
        const sizes = imageSizes(hwnd), count = countOf(hwnd);
        let width = 0;
        for (let i = 0; i < count; i++) {
            const shown = itemDisplay(hwnd, i, index);
            let extra = 0;
            if (index === 0) extra = shown.indent * sizes.small[0] + (sizes.hasState ? sizes.state[0] : 0) + (sizes.hasSmall ? sizes.small[0] : 0);
            else if (shown.image >= 0 && sizes.hasSmall) extra = sizes.small[0];
            width = Math.max(width, textWidth(hwnd, shown.text) + extra);
        }
        width += index === 0 ? reportMargin + labelPadding + subItemPadding : 2 * subItemPadding;
        if (useHeader) {
            width = Math.max(width, textWidth(hwnd, column.text) + 2 * 6 + 6);
            if (index === list.columns.length - 1) width = Math.max(width, clientSize(hwnd)[0] - columnSpans(hwnd)[index][0] + list.origin[0]);
        }
        setColumnWidth(hwnd, index, width);
        return 1;
    }

    // ------------------------------------------------------------------ geometry
    const rowHeight = hwnd => {
        const sizes = imageSizes(hwnd), list = listOf(hwnd);
        if (list.measuredHeight) return list.measuredHeight;
        return Math.max(metrics(hwnd).textHeight, sizes.small[1], sizes.hasState ? sizes.state[1] : 0) + 1;
    };
    function iconSpacing(hwnd) {
        const list = listOf(hwnd);
        if (list.iconSpacing) return list.iconSpacing.size;
        const sizes = imageSizes(hwnd);
        return [call("user32!GetSystemMetrics", SM.CXICONSPACING) - call("user32!GetSystemMetrics", SM.CXICON) + sizes.normal[0],
            call("user32!GetSystemMetrics", SM.CYICONSPACING) - call("user32!GetSystemMetrics", SM.CYICON) + sizes.normal[1]];
    }
    // Small icon and list cells: the widest label plus the icons plus WIDTH_PADDING, at least DEFAULT_COLUMN_WIDTH.
    // An owner-data list is not measured item by item (TO RECORD: Wine measures every item).
    function listCellWidth(hwnd) {
        const list = listOf(hwnd);
        if (list.view === LV_VIEW.LIST && list.listColumnWidth > 0) return list.listColumnWidth;
        const sizes = imageSizes(hwnd);
        let widest = 0;
        if (!ownerData(hwnd)) for (let i = 0; i < list.items.length; i++) widest = Math.max(widest, textWidth(hwnd, itemText(hwnd, i)));
        widest += (sizes.hasSmall ? sizes.small[0] : 0) + (sizes.hasState ? sizes.state[0] : 0);
        return Math.max(defaultColumnWidth, widest + widthPadding);
    }
    // Tile cells: LVM_SETTILEVIEWINFO's size; an automatic dimension from the icon and the lines (TO RECORD).
    function tileSize(hwnd) {
        const list = listOf(hwnd), sizes = imageSizes(hwnd), textHeight = metrics(hwnd).textHeight, tile = list.tile;
        let [cx, cy] = tile.size;
        if (!(tile.flags & 0x1) || cx <= 0) {
            let widest = 0;
            if (!ownerData(hwnd)) for (let i = 0; i < list.items.length; i++) {
                const shown = itemDisplay(hwnd, i);
                widest = Math.max(widest, textWidth(hwnd, shown.text), ...shown.columns.slice(0, tile.lines).map(c => textWidth(hwnd, itemText(hwnd, i, c))));
            }
            cx = Math.max(defaultColumnWidth, tileMargin * 3 + sizes.normal[0] + tile.margin[0] + tile.margin[2] + widest);
        }
        if (!(tile.flags & 0x2) || cy <= 0)
            cy = Math.max(sizes.normal[1], (1 + tile.lines) * textHeight + tile.margin[1] + tile.margin[3]) + 2 * tileMargin;
        return [cx, cy];
    }
    function cellSize(hwnd, viewType) {
        switch (viewType) {
            case LV_VIEW.ICON: return iconSpacing(hwnd);
            case LV_VIEW.DETAILS: return [totalWidth(hwnd), rowHeight(hwnd)];
            case LV_VIEW.TILE: return tileSize(hwnd);
            default: return [listCellWidth(hwnd), rowHeight(hwnd)];
        }
    }
    const groupViewShown = hwnd => { const list = listOf(hwnd); return list.groupView && list.view !== LV_VIEW.LIST && !ownerData(hwnd); };
    const groupHeaderHeight = hwnd => metrics(hwnd).textHeight + 2 * groupHeaderPadding;
    // The area items lie in: the client below the header.
    const itemArea = hwnd => { const [width, height] = clientSize(hwnd); return [width, Math.max(0, height - listOf(hwnd).headerHeight)]; };

    // The layout: each item's cell origin in view coordinates (client = view - origin, below the header), the
    // display order, the group headers and the content's size. Cached until relayout().
    function layoutOf(hwnd) {
        const list = listOf(hwnd);
        if (list.layout) return list.layout;
        const viewType = list.view, count = countOf(hwnd), [cx, cy] = cellSize(hwnd, viewType), [areaWidth, areaHeight] = itemArea(hwnd);
        const layout = { view: viewType, cell: [cx, cy], count, groups: [], order: null, bounds: [0, 0], perColumn: 1, perRow: 1, positions: null };
        if (groupViewShown(hwnd)) layoutGroups(hwnd, layout, areaWidth);
        else if (viewType === LV_VIEW.DETAILS) {
            layout.position = index => [0, index * cy];
            layout.bounds = [cx, count * cy];
        } else if (viewType === LV_VIEW.LIST) {
            const perColumn = layout.perColumn = Math.max(1, Math.floor(areaHeight / cy));
            layout.position = index => [Math.floor(index / perColumn) * cx, (index % perColumn) * cy];
            layout.bounds = [Math.ceil(count / perColumn) * cx, Math.min(count, perColumn) * cy];
        } else if (ownerData(hwnd) || (style(hwnd) & LVS_AUTOARRANGE)) {
            const grid = gridOf(hwnd, [cx, cy], areaWidth, areaHeight);
            layout.perRow = grid.perRow; layout.perColumn = grid.perColumn;
            layout.position = grid.position;
            layout.bounds = grid.bounds(count);
        } else {
            // Kept positions (LVM_SETITEMPOSITION, LVM_ARRANGE); an item without one takes the next free cell.
            const grid = gridOf(hwnd, [cx, cy], areaWidth, areaHeight);
            for (const item of list.items) if (!item.position) item.position = grid.position(list.nextCell++);
            layout.position = index => list.items[index]?.position ?? null;
            layout.bounds = list.items.reduce(([w, h], item) => [Math.max(w, item.position[0] + cx), Math.max(h, item.position[1] + cy)], [0, 0]);
            layout.perRow = grid.perRow; layout.perColumn = grid.perColumn;
        }
        list.layout = layout;
        return layout;
    }
    // The arranged grid of an icon view: rows left to right (LVS_ALIGNTOP), or columns top to bottom (LVS_ALIGNLEFT).
    function gridOf(hwnd, [cx, cy], areaWidth, areaHeight) {
        if (style(hwnd) & LVS_ALIGNLEFT) {
            const perColumn = Math.max(1, Math.floor(areaHeight / cy));
            return { perColumn, perRow: 1, position: i => [Math.floor(i / perColumn) * cx, (i % perColumn) * cy],
                bounds: count => [Math.ceil(count / perColumn) * cx, Math.min(count, perColumn) * cy] };
        }
        const perRow = Math.max(1, Math.floor(areaWidth / cx));
        return { perRow, perColumn: 1, position: i => [(i % perRow) * cx, Math.floor(i / perRow) * cy],
            bounds: count => [Math.min(count, perRow) * cx, Math.ceil(count / perRow) * cy] };
    }
    // Group view: each shown group's header, then its items in the view's arrangement (report rows, or icon
    // rows of the area's width), groupGap apart. Items in no group, a hidden group or a collapsed one have no
    // position.
    function layoutGroups(hwnd, layout, areaWidth) {
        const list = listOf(hwnd), [cx, cy] = layout.cell, report = layout.view === LV_VIEW.DETAILS;
        const positions = new Map(), order = [], members = new Map(list.groups.map(group => [group.id, []]));
        list.items.forEach((item, index) => members.get(item.groupId)?.push(index));
        const perRow = report ? 1 : Math.max(1, Math.floor((areaWidth - groupIndent) / cx));
        const width = report ? cx : Math.max(areaWidth, groupIndent + cx);
        let y = 0;
        for (const group of list.groups) {
            const indexes = members.get(group.id);
            if (!indexes.length || group.state & LVGS_HIDDEN) continue;
            if (layout.groups.length) y += groupGap;
            const headerHeight = group.state & LVGS_NOHEADER ? 0 : groupHeaderHeight(hwnd);
            const entry = { group, header: [0, y, width, y + headerHeight], items: indexes };
            y += headerHeight;
            if (!(group.state & LVGS_COLLAPSED)) {
                indexes.forEach((index, k) => {
                    positions.set(index, report ? [0, y + k * cy] : [groupIndent + (k % perRow) * cx, y + Math.floor(k / perRow) * cy]);
                    order.push(index);
                });
                y += report ? indexes.length * cy : Math.ceil(indexes.length / perRow) * cy;
            }
            entry.bounds = [0, entry.header[1], width, y];
            layout.groups.push(entry);
        }
        layout.perRow = perRow;
        layout.order = order;
        layout.position = index => positions.get(index) ?? null;
        layout.bounds = [width, y];
    }
    // Item indexes in display order (all of them without groups).
    function displayOrder(hwnd) {
        const layout = layoutOf(hwnd);
        return layout.order ?? Array.from({ length: layout.count }, (_, i) => i);
    }
    // The display order without listing it when it is the index order (an owner-data list may hold millions):
    // length, at(k), indexOf(index).
    function orderOf(hwnd) {
        const layout = layoutOf(hwnd), order = layout.order, count = layout.count;
        if (order) return { length: order.length, at: k => order[k], indexOf: index => order.indexOf(index) };
        return { length: count, at: k => k >= 0 && k < count ? k : undefined, indexOf: index => index >= 0 && index < count ? index : -1 };
    }
    const nextCellPosition = hwnd => {
        const list = listOf(hwnd), [areaWidth, areaHeight] = itemArea(hwnd);
        return gridOf(hwnd, cellSize(hwnd, list.view), areaWidth, areaHeight).position(list.nextCell++);
    };
    // Gives every item the next cell in index order (LVM_ARRANGE, and on entering an icon view).
    function arrange(hwnd) {
        const list = listOf(hwnd);
        list.nextCell = 0;
        list.layout = null;
        if (ownerData(hwnd) || !isIconArrangement(list.view)) return;
        for (const item of list.items) item.position = nextCellPosition(hwnd);
    }

    // The word-wrapped label of an icon-view item: lines of at most `maxWidth`, broken after the last space that
    // fits (a word wider than a line breaks between characters, as DT_EDITCONTROL does), at most `maxLines`; the
    // last line keeps the rest of the text and is drawn ellipsized.
    function wrapLabel(hwnd, text, maxWidth, maxLines) {
        const lines = [];
        let rest = text;
        while (rest && lines.length < maxLines - 1 && textWidth(hwnd, rest) > maxWidth) {
            let cut = 0;
            for (let at = rest.indexOf(" "); at > 0; at = rest.indexOf(" ", at + 1)) {
                if (textWidth(hwnd, rest.slice(0, at)) <= maxWidth) cut = at; else break;
            }
            let next;
            if (cut > 0) next = cut + 1;
            else { cut = 1; while (cut < rest.length && textWidth(hwnd, rest.slice(0, cut + 1)) <= maxWidth) cut++; next = cut; }
            lines.push(rest.slice(0, cut));
            rest = rest.slice(next).replace(/^ +/, "");
        }
        if (rest) lines.push(rest);
        return lines.map(line => ({ text: line, width: Math.min(maxWidth, textWidth(hwnd, line)) }));
    }

    // An item's parts in client coordinates: box (LVIR_BOUNDS), state, icon, label, the selection highlight and
    // focus rectangle, and the icon view's label lines. null when the item is not shown (a collapsed group).
    function itemParts(hwnd, index, shown = itemDisplay(hwnd, index)) {
        const list = listOf(hwnd), layout = layoutOf(hwnd), position = layout.position(index);
        if (!position) return null;
        const [cx, cy] = layout.cell, sizes = imageSizes(hwnd), textHeight = metrics(hwnd).textHeight;
        const x = position[0] - list.origin[0], y = position[1] - list.origin[1] + list.headerHeight;
        const stateShown = sizes.hasState && layout.view !== LV_VIEW.TILE;
        switch (layout.view) {
            case LV_VIEW.DETAILS: {
                const first = columnSpans(hwnd)[0] ?? [0, 0];
                const box = [x, y, x + totalWidth(hwnd), y + cy];
                let left = x + first[0] + reportMargin + shown.indent * sizes.small[0];
                const state = [left, y, left + (stateShown ? sizes.state[0] : 0), y + cy];
                const icon = [state[2], y, state[2] + (sizes.hasSmall ? sizes.small[0] : 0), y + cy];
                const label = [icon[2], y, Math.max(icon[2], x + first[1]), y + cy];
                const full = (list.extended & LVS_EX.FULLROWSELECT) !== 0;
                return { box, state, icon, label, highlight: full ? box : label, focus: full ? box : label,
                    select: full ? box : unionRect(emptyRect(icon) ? label : icon, label), textLeft: label[0] + labelPadding };
            }
            case LV_VIEW.ICON: {
                const box = [x, y, x + cx, y + cy], [iw, ih] = sizes.normal, left = x + Math.floor((cx - iw) / 2);
                const icon = sizes.hasNormal ? [left, y + iconTopPadding, left + iw, y + iconImageTop + ih] : [left, y + iconTopPadding, left, y + iconTopPadding];
                const state = stateShown ? [left - sizes.state[0] - 2, y + ih - sizes.state[1] + iconImageTop, left - 2, y + ih + iconImageTop] : [left, y, left, y];
                const oversized = list.focused && (shown.state & LVIS_FOCUSED) !== 0;
                const single = (style(hwnd) & LVS_NOLABELWRAP) !== 0;
                const lines = wrapLabel(hwnd, shown.text, cx - 2 * iconLabelPadding, single ? 1 : oversized ? Infinity : 2);
                if (single && oversized && lines.length) lines[0].width = textWidth(hwnd, shown.text);
                const width = Math.max(0, ...lines.map(line => line.width)) + 2 * iconLabelPadding;
                const top = y + iconTopPadding + ih + iconBottomPadding, height = Math.max(1, lines.length) * textHeight + 2;
                const labelLeft = x + Math.floor((cx - width) / 2);
                const label = [labelLeft, top, labelLeft + width, top + height];
                return { box: unionRect(box, label), state, icon, label, highlight: label, focus: label,
                    select: unionRect(emptyRect(icon) ? label : icon, label), lines, image: [left, y + iconImageTop] };
            }
            case LV_VIEW.TILE: {
                const box = [x, y, x + cx, y + cy], [iw, ih] = sizes.normal, tile = list.tile;
                const icon = [x + tileMargin, y + Math.floor((cy - ih) / 2), x + tileMargin + (sizes.hasNormal ? iw : 0), y + Math.floor((cy - ih) / 2) + ih];
                const texts = [shown.text, ...shown.columns.slice(0, tile.lines).map(c => itemText(hwnd, index, c))].filter((t, k) => k === 0 || t);
                const textLeft = x + tileMargin * 2 + iw + tile.margin[0], textRight = x + cx - tileMargin - tile.margin[2];
                const blockHeight = texts.length * textHeight, top = y + Math.floor((cy - blockHeight) / 2);
                const width = Math.min(textRight - textLeft, Math.max(0, ...texts.map(t => textWidth(hwnd, t))));
                const label = [textLeft - 2, top, textLeft + width + 2, top + blockHeight];
                return { box, state: [x, y, x, y], icon, label, highlight: label, focus: label, select: unionRect(icon, label),
                    lines: texts, textLeft, textRight };
            }
            default: { // small icon and list
                const box = [x, y, x + cx, y + cy];
                const state = [x, y, x + (stateShown ? sizes.state[0] : 0), y + cy];
                const icon = [state[2], y, state[2] + (sizes.hasSmall ? sizes.small[0] : 0), y + cy];
                const label = [icon[2], y, Math.min(box[2], icon[2] + textWidth(hwnd, shown.text) + 2 * labelPadding), y + cy];
                return { box, state, icon, label, highlight: label, focus: label, select: unionRect(emptyRect(icon) ? label : icon, label),
                    textLeft: label[0] + labelPadding };
            }
        }
    }
    // LVM_GETITEMRECT's rectangles.
    function itemRect(hwnd, index, kind) {
        const parts = itemParts(hwnd, index);
        if (!parts) return [0, 0, 0, 0]; // an item not shown (TO RECORD)
        switch (kind) {
            case LVIR_BOUNDS: return parts.box;
            case LVIR_ICON: return parts.icon;
            case LVIR_LABEL: return parts.label;
            case LVIR_SELECTBOUNDS: return parts.select;
        }
        return null;
    }
    // The items whose cells meet the client area, in display order.
    function visibleItems(hwnd) {
        const list = listOf(hwnd), layout = layoutOf(hwnd), [width, height] = clientSize(hwnd), [cx, cy] = layout.cell;
        const [ox, oy] = list.origin, top = oy, bottom = oy + height - list.headerHeight;
        if (!layout.order && layout.view === LV_VIEW.DETAILS) {
            const first = Math.max(0, Math.floor(top / cy)), last = Math.min(layout.count - 1, Math.floor((bottom - 1) / cy));
            return Array.from({ length: Math.max(0, last - first + 1) }, (_, k) => first + k);
        }
        if (!layout.order && layout.view === LV_VIEW.LIST) {
            const first = Math.max(0, Math.floor(ox / cx)) * layout.perColumn, last = Math.min(layout.count - 1, (Math.floor((ox + width - 1) / cx) + 1) * layout.perColumn - 1);
            return Array.from({ length: Math.max(0, last - first + 1) }, (_, k) => first + k);
        }
        const view = [ox, top, ox + width, bottom], result = [];
        const candidates = layout.order ?? (ownerData(hwnd) || (style(hwnd) & LVS_AUTOARRANGE) ? gridRange(layout, view) : Array.from({ length: layout.count }, (_, i) => i));
        for (const index of candidates) {
            const position = layout.position(index);
            if (position && intersects([position[0], position[1], position[0] + cx, position[1] + cy], view)) result.push(index);
        }
        return result;
    }
    // The indexes of an arranged grid's cells near a view rectangle (the label of an icon may reach a row below).
    function gridRange(layout, [left, top, right, bottom]) {
        const [cx, cy] = layout.cell, result = [];
        if (layout.perColumn > 1) {
            const first = Math.max(0, Math.floor(left / cx) - 1) * layout.perColumn, last = Math.min(layout.count - 1, (Math.floor(right / cx) + 1) * layout.perColumn);
            for (let i = first; i <= last; i++) result.push(i);
        } else {
            const first = Math.max(0, Math.floor(top / cy) - 1) * layout.perRow, last = Math.min(layout.count - 1, (Math.floor(bottom / cy) + 1) * layout.perRow);
            for (let i = first; i <= last; i++) result.push(i);
        }
        return result;
    }

    // Hit testing. `select` (LVM_HITTEST, the mouse) finds an item only on its state icon, icon or label (the
    // whole row with LVS_EX_FULLROWSELECT or LVS_OWNERDRAWFIXED in report view); otherwise (LVM_SUBITEMHITTEST)
    // anywhere in a report row, with the sub-item under the point (Wine's LISTVIEW_HitTest).
    function hitTest(hwnd, px, py, select = true) {
        const list = listOf(hwnd), [width, height] = clientSize(hwnd), layout = layoutOf(hwnd);
        let flags = 0;
        if (py < list.headerHeight) flags |= LVHT.ABOVE; else if (py >= height) flags |= LVHT.BELOW;
        if (px < 0) flags |= LVHT.TOLEFT; else if (px >= width) flags |= LVHT.TORIGHT;
        if (flags) return { index: -1, subItem: -1, flags };
        for (const entry of layout.groups) {
            const [l, t, r, b] = entry.header;
            if (inRect([l - list.origin[0], t - list.origin[1] + list.headerHeight, r - list.origin[0], b - list.origin[1] + list.headerHeight], px, py))
                return { index: -1, subItem: -1, flags: LVHT.NOWHERE | LVHT.EX_GROUP_HEADER, group: entry.group };
        }
        const candidates = visibleItems(hwnd);
        // The focused item's label may overlap others in icon view: it is drawn last, so it is hit first.
        if (layout.view === LV_VIEW.ICON) candidates.sort((a, b) => (storedState(hwnd, b) & LVIS_FOCUSED) - (storedState(hwnd, a) & LVIS_FOCUSED));
        for (const index of candidates) {
            const shown = itemDisplay(hwnd, index), parts = itemParts(hwnd, index, shown);
            if (!parts) continue;
            const stateIcon = stateImageOf(shown.state) > 0 && !emptyRect(parts.state);
            const on = stateIcon && inRect(parts.state, px, py) ? LVHT.ONITEMSTATEICON : inRect(parts.icon, px, py) ? LVHT.ONITEMICON
                : inRect(parts.label, px, py) ? LVHT.ONITEMLABEL : 0;
            if (layout.view === LV_VIEW.DETAILS) {
                if (!inRect(parts.box, px, py)) continue;
                const x = px + list.origin[0], subItem = columnSpans(hwnd).findIndex(([l, r]) => x >= l && x < r);
                const whole = (list.extended & LVS_EX.FULLROWSELECT) || (style(hwnd) & LVS_OWNERDRAWFIXED);
                if (on) return { index, subItem, flags: on };
                if (!select || whole) return { index, subItem, flags: subItem >= 0 || whole ? LVHT.ONITEMLABEL : LVHT.NOWHERE };
                return { index: -1, subItem, flags: LVHT.NOWHERE };
            }
            if (on) return { index, subItem: 0, flags: on };
        }
        return { index: -1, subItem: -1, flags: LVHT.NOWHERE };
    }

    // ------------------------------------------------------------------ scrolling
    // Scroll units: report rows (pixels in group view) and pixels; list columns; icon views pixels.
    function updateScrollBars(hwnd) {
        const list = listOf(hwnd);
        if (clientSize(hwnd)[1] <= 0) return;
        layoutHeader(hwnd);
        const layout = layoutOf(hwnd), [width] = clientSize(hwnd), [, areaHeight] = itemArea(hwnd), [cx, cy] = layout.cell;
        const rows = layout.view === LV_VIEW.DETAILS && !layout.order, columns = layout.view === LV_VIEW.LIST;
        const maxX = Math.max(0, layout.bounds[0] - width), maxY = Math.max(0, layout.bounds[1] - areaHeight);
        list.origin[0] = Math.max(0, Math.min(list.origin[0], columns ? Math.ceil(maxX / cx) * cx : maxX));
        list.origin[1] = columns ? 0 : Math.max(0, Math.min(list.origin[1], rows ? Math.ceil(maxY / cy) * cy : maxY));
        withFrame(frame => {
            const set = (bar, max, page, position) => {
                [28, 0x1 | 0x2 | 0x4, 0, max, page, position, 0].forEach((v, i) => view().setInt32(frame + 4 * i, v, true));
                call("user32!SetScrollInfo", hwnd, bar, frame, 1);
            };
            const noScroll = (style(hwnd) & LVS_NOSCROLL) !== 0;
            const vertical = !noScroll && !columns && layout.bounds[1] > areaHeight, horizontal = !noScroll && layout.bounds[0] > width;
            if (rows) set(1, vertical ? layout.count - 1 : 0, vertical ? Math.max(1, Math.floor(areaHeight / cy)) : 0, list.origin[1] / cy);
            else set(1, vertical ? layout.bounds[1] - 1 : 0, vertical ? areaHeight : 0, list.origin[1]);
            if (columns) {
                const total = Math.ceil(layout.count / layout.perColumn);
                set(0, horizontal ? total - 1 : 0, horizontal ? Math.max(1, Math.floor(width / cx)) : 0, list.origin[0] / cx);
            } else set(0, horizontal ? layout.bounds[0] - 1 : 0, horizontal ? width : 0, list.origin[0]);
        });
        layoutHeader(hwnd);
    }
    function scrollTo(hwnd, x, y) {
        const list = listOf(hwnd);
        if (x === list.origin[0] && y === list.origin[1]) return;
        if (list.edit) endEdit(hwnd, true);
        list.origin = [Math.max(0, x), Math.max(0, y)];
        updateScrollBars(hwnd);
        invalidate(hwnd);
    }
    const lineSize = hwnd => { const layout = layoutOf(hwnd); return layout.view === LV_VIEW.DETAILS && !layout.order ? [scrollLine, layout.cell[1]] : layout.view === LV_VIEW.LIST ? [layout.cell[0], 0] : [scrollLine, scrollLine]; };
    // Scrolls the item into view (partly visible is enough with `partial`), by whole rows or columns where those
    // are the units.
    function ensureVisible(hwnd, index, partial) {
        const list = listOf(hwnd), parts = itemParts(hwnd, index);
        if (!parts) return;
        const [width, height] = clientSize(hwnd), top = list.headerHeight, layout = layoutOf(hwnd);
        const rect = layout.view === LV_VIEW.DETAILS ? [parts.box[0] + list.origin[0], parts.box[1], parts.box[0] + list.origin[0], parts.box[3]] : unionRect(parts.box, parts.label);
        let [x, y] = list.origin;
        const visibleY = partial ? rect[3] > top && rect[1] < height : rect[1] >= top && rect[3] <= height;
        if (!visibleY) {
            const up = rect[1] < top;
            y += up ? rect[1] - top : Math.min(rect[3] - height, rect[1] - top);
            if (layout.view === LV_VIEW.DETAILS && !layout.order) y = (up ? Math.floor(y / layout.cell[1]) : Math.ceil(y / layout.cell[1])) * layout.cell[1];
        }
        if (layout.view !== LV_VIEW.DETAILS) {
            const visibleX = partial ? rect[2] > 0 && rect[0] < width : rect[0] >= 0 && rect[2] <= width;
            if (!visibleX) {
                if (rect[0] < 0) x += rect[0]; else x += Math.min(rect[2] - width, rect[0]);
                if (layout.view === LV_VIEW.LIST) x = Math.ceil(x / layout.cell[0]) * layout.cell[0];
            }
        }
        scrollTo(hwnd, x, y);
    }
    const relayout = hwnd => { const list = listOf(hwnd); list.layout = null; updateScrollBars(hwnd); invalidate(hwnd); };

    // ------------------------------------------------------------------ painting
    function checkPaintable(hwnd) {
        const list = listOf(hwnd);
        if (list.backgroundImage) throw failList("background images (LVM_SETBKIMAGEW) are not implemented");
    }
    function paint(hwnd, hdc) {
        checkPaintable(hwnd);
        const list = listOf(hwnd), [width, height] = clientSize(hwnd), layout = layoutOf(hwnd);
        const background = (list.bkColor >>> 0) === CLR_NONE ? sysColor(COLOR_WINDOW) : list.bkColor >>> 0;
        list.paintSpans = null;
        list.paintSpans = columnSpans(hwnd);
        withFrame(frame => {
            const fill = (rect, color) => { const brush = call("gdi32!CreateSolidBrush", color); call("user32!FillRect", hdc, writeRect(frame, rect), brush); call("gdi32!DeleteObject", brush); };
            fill([0, 0, width, height], background);
            const context = { hdc, frame, fill, background, customDraw: (stage, index, subItem, rect, colors) => customDraw(hwnd, hdc, stage, index, subItem, rect, colors) };
            const pre = context.customDraw(CDDS_PREPAINT, -1, 0, [0, 0, width, height], {});
            const saved = call("gdi32!SaveDC", hdc);
            try {
                call("gdi32!IntersectClipRect", hdc, 0, list.headerHeight, width, height);
                call("gdi32!SelectObject", hdc, fontOf(hwnd));
                call("gdi32!SetBkMode", hdc, TRANSPARENT);
                context.prepaint = pre;
                context.showCues = list.focused && !(send(hwnd, WM_QUERYUISTATE, 0, 0) & 0x1);
                let visible = visibleItems(hwnd);
                if (ownerData(hwnd) && visible.length)
                    notify(hwnd, LVN.ODCACHEHINT, at => { view().setInt32(at + 12, Math.min(...visible), true); view().setInt32(at + 16, Math.max(...visible), true); }, 20);
                for (const entry of layout.groups) drawGroupHeader(hwnd, context, entry);
                // The focused item last in icon view: its unwrapped label may cover the items below it.
                if (layout.view === LV_VIEW.ICON) visible = [...visible.filter(i => !(storedState(hwnd, i) & LVIS_FOCUSED)), ...visible.filter(i => storedState(hwnd, i) & LVIS_FOCUSED)];
                const ownerDraw = layout.view === LV_VIEW.DETAILS && (style(hwnd) & LVS_OWNERDRAWFIXED) !== 0;
                for (const index of visible) {
                    if (!validIndex(hwnd, index)) break; // a callback changed the list
                    if (ownerDraw) drawOwnerItem(hwnd, context, index);
                    else drawItem(hwnd, context, index);
                }
                if (layout.view === LV_VIEW.DETAILS && (list.extended & LVS_EX.GRIDLINES)) {
                    const grid = sysColor(COLOR_BTNFACE);
                    for (const [, right] of list.paintSpans) fill([right - 1 - list.origin[0], list.headerHeight, right - list.origin[0], height], grid);
                }
                drawInsertMark(hwnd, context);
                if (list.marquee) drawMarquee(hwnd, context);
            } finally {
                call("gdi32!RestoreDC", hdc, saved);
                list.paintSpans = null;
            }
            if (pre & CDRF_NOTIFYPOSTPAINT) context.customDraw(CDDS_POSTPAINT, -1, 0, [0, 0, width, height], {});
        });
    }
    // NM_CUSTOMDRAW with an NMLVCUSTOMDRAW: NMCUSTOMDRAW (48 bytes), clrText, clrTextBk, iSubItem, dwItemType,
    // clrFace, iIconEffect, iIconPhase, iPartId, iStateId, rcText, uAlign. `colors.read` gives back the colours.
    function customDraw(hwnd, hdc, stage, index, subItem, rect, colors, itemState = 0, param = 0) {
        return notify(hwnd, NM_CUSTOMDRAW, at => {
            const data = view();
            data.setUint32(at + 12, stage, true);
            data.setUint32(at + 16, hdc, true);
            rect.forEach((v, i) => data.setInt32(at + 20 + 4 * i, v, true));
            if (index >= 0) {
                data.setUint32(at + 36, index, true);
                data.setUint32(at + 40, colors.itemState ?? itemState, true);
                data.setInt32(at + 44, colors.param ?? param, true);
                data.setUint32(at + 48, colors.text, true);
                data.setUint32(at + 52, colors.back, true);
                data.setInt32(at + 56, subItem, true);
                colors.read = () => ({ text: view().getUint32(at + 48, true), back: view().getUint32(at + 52, true) });
            }
        }, 104);
    }
    // The colours and selection look of an item: selected while enabled and focused (or LVS_SHOWSELALWAYS).
    function itemLook(hwnd, shown, context) {
        const list = listOf(hwnd), enabled = windows.isWindowEnabled(hwnd), s = style(hwnd);
        const selected = (shown.state & LVIS_SELECTED) !== 0 && enabled && (list.focused || (s & LVS_SHOWSELALWAYS) !== 0) ||
            (shown.state & LVIS_DROPHILITED) !== 0;
        const highlight = list.focused || (shown.state & LVIS_DROPHILITED) ? [sysColor(COLOR_HIGHLIGHTTEXT), sysColor(COLOR_HIGHLIGHT)]
            : [sysColor(COLOR_BTNTEXT), sysColor(COLOR_BTNFACE)];
        const defaults = { text: enabled ? list.textColor : sysColor(COLOR_GRAYTEXT),
            back: (list.textBkColor >>> 0) === CLR_DEFAULT ? context.background : list.textBkColor >>> 0 };
        return { selected, highlight, defaults };
    }
    const hotTracking = hwnd => (listOf(hwnd).extended & (LVS_EX.TRACKSELECT | LVS_EX.ONECLICKACTIVATE | LVS_EX.TWOCLICKACTIVATE)) !== 0;
    // The font and colour changes of hot tracking: the hot item underlined (UNDERLINEHOT) in COLOR_HOTLIGHT,
    // the others underlined with UNDERLINECOLD (TO RECORD: the colour).
    function hotLook(hwnd, index) {
        const list = listOf(hwnd), ex = list.extended, hot = index === list.hot && hotTracking(hwnd);
        const underline = hot ? (ex & LVS_EX.UNDERLINEHOT) !== 0 : (ex & LVS_EX.UNDERLINECOLD) !== 0 && (ex & (LVS_EX.ONECLICKACTIVATE | LVS_EX.TWOCLICKACTIVATE)) !== 0;
        return { hot, underline, color: hot && (ex & LVS_EX.UNDERLINEHOT) ? sysColor(COLOR_HOTLIGHT) : null };
    }
    // The icon's ImageList_DrawEx style: blended with the highlight colour when selected and focused (ILD_SELECTED),
    // with the background when cut (Wine: ILD_SELECTED with the background as the blend colour; TO RECORD).
    function iconStyle(hwnd, shown, look) {
        const list = listOf(hwnd);
        if (shown.state & LVIS_OVERLAYMASK) throw failList("overlay images (LVIS_OVERLAYMASK) are not implemented");
        if (shown.state & LVIS_CUT) return [ILD_TRANSPARENT | ILD_SELECTED, look.defaults.back];
        if (look.selected && list.focused && !(list.view === LV_VIEW.DETAILS && (list.extended & LVS_EX.FULLROWSELECT))) return [ILD_TRANSPARENT | ILD_SELECTED, sysColor(COLOR_HIGHLIGHT)];
        return [ILD_TRANSPARENT, CLR_DEFAULT];
    }
    function drawText(context, text, rect, format) {
        if (!text || rect[2] <= rect[0]) return;
        call("user32!DrawTextW", context.hdc, writeString(context.frame + 200, text), text.length, writeRect(context.frame + 32, rect),
            format | DT_NOPREFIX);
    }
    function drawItem(hwnd, context, index) {
        const list = listOf(hwnd), layout = layoutOf(hwnd), hdc = context.hdc;
        const shown = itemDisplay(hwnd, index), parts = itemParts(hwnd, index, shown);
        if (!parts) return;
        const look = itemLook(hwnd, shown, context), hot = hotLook(hwnd, index);
        const itemState = (shown.state & LVIS_SELECTED ? CDIS_SELECTED : 0) | (shown.state & LVIS_FOCUSED && list.focused ? CDIS_FOCUS : 0) | (hot.hot ? CDIS_HOT : 0);
        let itemColors = { ...look.defaults, itemState, param: shown.param }, itemResult = 0;
        const save = call("gdi32!SaveDC", hdc);
        try {
            if (hot.underline) call("gdi32!SelectObject", hdc, underlineFont(hwnd));
            if (context.prepaint & CDRF_NOTIFYITEMDRAW) {
                itemResult = context.customDraw(CDDS_ITEMPREPAINT, index, 0, parts.box, itemColors);
                Object.assign(itemColors, itemColors.read());
                if (itemResult & CDRF_SKIPDEFAULT) return;
            }
            if (layout.view === LV_VIEW.DETAILS) drawReportItem(hwnd, context, index, shown, parts, look, hot, itemColors, itemResult);
            else drawIconItem(hwnd, context, index, shown, parts, look, hot, itemColors);
            if ((shown.state & LVIS_FOCUSED) && context.showCues && !list.edit) call("user32!DrawFocusRect", hdc, writeRect(context.frame + 16, parts.focus));
        } finally {
            call("gdi32!RestoreDC", hdc, save);
        }
        if (itemResult & CDRF_NOTIFYPOSTPAINT) context.customDraw(CDDS_ITEMPOSTPAINT, index, 0, parts.box, itemColors);
    }
    // A report row: the state image, the small icon and the label in the first column, the sub-items in the
    // others, each with its sub-item custom draw when asked.
    function drawReportItem(hwnd, context, index, shown, parts, look, hot, itemColors, itemResult) {
        const list = listOf(hwnd), hdc = context.hdc, spans = list.paintSpans, [top, bottom] = [parts.box[1], parts.box[3]];
        const fullRow = (list.extended & LVS_EX.FULLROWSELECT) !== 0;
        if (look.selected) context.fill(parts.highlight, look.highlight[1]);
        list.columns.forEach((column, subItem) => {
            const [left, right] = (spans[subItem] ?? [0, 0]).map(v => v - list.origin[0]);
            if (right <= left) return;
            const cell = subItem === 0 ? shown : itemDisplay(hwnd, index, subItem);
            let colors = itemColors;
            if (itemResult & CDRF_NOTIFYSUBITEMDRAW) {
                colors = { ...look.defaults, itemState: itemColors.itemState, param: shown.param };
                const subResult = context.customDraw(CDDS_ITEMPREPAINT | CDDS_SUBITEM, index, subItem, [left, top, right, bottom], colors);
                Object.assign(colors, colors.read());
                if (subResult & CDRF_SKIPDEFAULT) return;
            }
            const inSelection = look.selected && (fullRow || subItem === 0);
            const back = (colors.back >>> 0) === CLR_DEFAULT ? look.defaults.back : colors.back >>> 0;
            const textColor = inSelection ? look.highlight[0] : hot.color ?? ((colors.text >>> 0) === CLR_DEFAULT ? look.defaults.text : colors.text >>> 0);
            if (!inSelection && back !== context.background && (back >>> 0) !== CLR_NONE) context.fill(subItem === 0 ? [parts.label[0], top, right, bottom] : [left, top, right, bottom], back);
            const save = call("gdi32!SaveDC", hdc);
            call("gdi32!IntersectClipRect", hdc, left, top, right, bottom);
            let textLeft = left + subItemPadding;
            if (subItem === 0) {
                drawStateImage(hwnd, context, shown, parts);
                const [style, blend] = iconStyle(hwnd, shown, look);
                if (!emptyRect(parts.icon)) drawImage(hdc, list.imageLists[LVSIL_SMALL], shown.image, parts.icon[0], top + Math.floor((bottom - top - imageSizes(hwnd).small[1]) / 2), style, blend);
                textLeft = parts.textLeft;
            } else if (cell.image >= 0 && list.imageLists[LVSIL_SMALL]) {
                const size = imageSizes(hwnd).small;
                drawImage(hdc, list.imageLists[LVSIL_SMALL], cell.image, left, top + Math.floor((bottom - top - size[1]) / 2), ILD_TRANSPARENT);
                textLeft = left + size[0] + subItemPadding;
            }
            call("gdi32!RestoreDC", hdc, save);
            const align = (column.format & LVCFMT_JUSTIFYMASK) === LVCFMT_RIGHT ? DT_RIGHT : (column.format & LVCFMT_JUSTIFYMASK) === LVCFMT_CENTER ? DT_CENTER : 0;
            call("gdi32!SetTextColor", hdc, textColor);
            drawText(context, cell.text, [textLeft, top, right - subItemPadding, bottom], align | DT_VCENTER | DT_SINGLELINE | DT_END_ELLIPSIS);
        });
        if (list.extended & LVS_EX.GRIDLINES) context.fill([parts.box[0], bottom - 1, parts.box[2], bottom], sysColor(COLOR_BTNFACE));
    }
    function drawStateImage(hwnd, context, shown, parts) {
        const list = listOf(hwnd), image = stateImageOf(shown.state);
        if (image > 0 && !emptyRect(parts.state))
            drawImage(context.hdc, list.imageLists[LVSIL_STATE], image - 1, parts.state[0], parts.state[1] + Math.max(0, Math.floor((parts.state[3] - parts.state[1] - imageSizes(hwnd).state[1]) / 2)), ILD_TRANSPARENT);
    }
    // The icon, small icon, list and tile views' items.
    function drawIconItem(hwnd, context, index, shown, parts, look, hot, colors) {
        const list = listOf(hwnd), hdc = context.hdc, viewType = list.view, textHeight = metrics(hwnd).textHeight;
        const [style, blend] = iconStyle(hwnd, shown, look);
        drawStateImage(hwnd, context, shown, parts);
        if (viewType === LV_VIEW.ICON) drawImage(hdc, list.imageLists[LVSIL_NORMAL], shown.image, parts.image[0], parts.image[1], style, blend);
        else if (viewType === LV_VIEW.TILE) drawImage(hdc, list.imageLists[LVSIL_NORMAL], shown.image, parts.icon[0], parts.icon[1], style, blend);
        else if (!emptyRect(parts.icon)) drawImage(hdc, list.imageLists[LVSIL_SMALL], shown.image, parts.icon[0], parts.icon[1] + Math.floor((parts.icon[3] - parts.icon[1] - imageSizes(hwnd).small[1]) / 2), style, blend);
        const back = (colors.back >>> 0) === CLR_DEFAULT ? look.defaults.back : colors.back >>> 0;
        if (look.selected) context.fill(parts.highlight, look.highlight[1]);
        else if (back !== context.background && back !== CLR_NONE && shown.text) context.fill(parts.label, back);
        const textColor = look.selected ? look.highlight[0] : hot.color ?? ((colors.text >>> 0) === CLR_DEFAULT ? look.defaults.text : colors.text >>> 0);
        call("gdi32!SetTextColor", hdc, textColor);
        if (viewType === LV_VIEW.ICON) {
            parts.lines.forEach((line, k) => {
                const last = k === parts.lines.length - 1, top = parts.label[1] + 1 + k * textHeight;
                drawText(context, line.text, [parts.label[0] + iconLabelPadding, top, parts.label[2] - iconLabelPadding, top + textHeight],
                    DT_CENTER | DT_SINGLELINE | (last ? DT_END_ELLIPSIS : 0));
            });
        } else if (viewType === LV_VIEW.TILE) {
            parts.lines.forEach((line, k) => {
                if (k > 0 && !look.selected) call("gdi32!SetTextColor", hdc, sysColor(COLOR_GRAYTEXT));
                const top = parts.label[1] + k * textHeight;
                drawText(context, line, [parts.textLeft, top, parts.textRight, top + textHeight], DT_SINGLELINE | DT_END_ELLIPSIS);
            });
        } else drawText(context, shown.text, [parts.textLeft, parts.label[1], parts.label[2] - labelPadding, parts.label[3]], DT_VCENTER | DT_SINGLELINE | DT_END_ELLIPSIS);
    }
    // LVS_OWNERDRAWFIXED: the parent draws each row (DRAWITEMSTRUCT: CtlType, CtlID, itemID, itemAction,
    // itemState, hwndItem, hDC, rcItem, itemData), between the item custom-draw stages (as Wine does).
    function drawOwnerItem(hwnd, context, index) {
        const list = listOf(hwnd), parts = itemParts(hwnd, index, { text: "", image: I_IMAGENONE, indent: 0, state: storedState(hwnd, index), param: paramOf(hwnd, index), columns: [] });
        if (!parts) return;
        const state = storedState(hwnd, index), param = paramOf(hwnd, index);
        const itemState = (state & LVIS_SELECTED ? ODS_SELECTED : 0) | (state & LVIS_FOCUSED && list.focused ? ODS_FOCUS : 0);
        let result = 0;
        if (context.prepaint & CDRF_NOTIFYITEMDRAW) {
            result = context.customDraw(CDDS_ITEMPREPAINT, index, 0, parts.box, { text: list.textColor, back: list.textBkColor, itemState: state & LVIS_SELECTED ? CDIS_SELECTED : 0, param });
            if (result & CDRF_SKIPDEFAULT) return;
        }
        const parent = parentOf(hwnd);
        if (parent) withFrame(frame => {
            [ODT_LISTVIEW, idOf(hwnd), index, ODA_DRAWENTIRE, itemState, hwnd, context.hdc, ...parts.box, param].forEach((v, i) => view().setInt32(frame + 4 * i, v, true));
            send(parent, WM_DRAWITEM, idOf(hwnd), frame);
        });
        if (result & CDRF_NOTIFYPOSTPAINT) context.customDraw(CDDS_ITEMPOSTPAINT, index, 0, parts.box, { text: 0, back: 0, param });
    }
    // A group header: its text in the group's alignment and COLOR_HOTLIGHT, a rule after it, and a chevron for a
    // collapsible group (TO RECORD: the colours, rule and chevron).
    function drawGroupHeader(hwnd, context, entry) {
        const list = listOf(hwnd), group = entry.group;
        if (group.state & LVGS_NOHEADER) return;
        for (const [field, what] of [["subtitle", "subtitles"], ["task", "task links"], ["descriptionTop", "descriptions"], ["descriptionBottom", "descriptions"]])
            if (group[field]) throw failList("group " + what + " are not implemented");
        if (group.titleImage >= 0 || group.extendedImage >= 0) throw failList("group title and extended images are not implemented");
        const [l, t, r, b] = entry.header, x0 = l - list.origin[0], y0 = t - list.origin[1] + list.headerHeight;
        const right = Math.max(r - list.origin[0], clientSize(hwnd)[0]), color = sysColor(COLOR_HOTLIGHT), textHeight = metrics(hwnd).textHeight;
        const textTop = y0 + groupHeaderPadding, collapsible = (group.state & LVGS_COLLAPSIBLE) !== 0, chevron = collapsible ? 16 : 0;
        const textWidthPx = Math.min(textWidth(hwnd, group.header), right - x0 - 2 * groupIndent - chevron);
        const align = group.align & LVGA_HEADER_CENTER ? 1 : group.align & LVGA_HEADER_RIGHT ? 2 : 0;
        const textLeft = align === 1 ? Math.floor((x0 + right - textWidthPx) / 2) : align === 2 ? right - groupIndent - chevron - textWidthPx : x0 + groupIndent;
        call("gdi32!SetTextColor", context.hdc, color);
        drawText(context, group.header, [textLeft, textTop, textLeft + textWidthPx, textTop + textHeight], DT_SINGLELINE | DT_END_ELLIPSIS);
        const ruleY = textTop + Math.floor(textHeight / 2), mix = (a, b) => ((((a & 0xff) + (b & 0xff)) >> 1) | ((((a >> 8) & 0xff) + ((b >> 8) & 0xff)) >> 1) << 8 | ((((a >> 16) & 0xff) + ((b >> 16) & 0xff)) >> 1) << 16);
        const ruleColor = mix(color, context.background);
        if (align === 0) context.fill([textLeft + textWidthPx + 8, ruleY, right - groupIndent - chevron, ruleY + 1], ruleColor);
        else context.fill([x0 + groupIndent, y0 + b - t - 2, right - groupIndent, y0 + b - t - 1], ruleColor);
        if (collapsible) {
            // A chevron pointing up (expanded) or down (collapsed): a 7-pixel-wide outline, its point k = 0.
            const cx = right - groupIndent - 8, cy = ruleY, down = (group.state & LVGS_COLLAPSED) !== 0;
            for (let k = 0; k < 4; k++) {
                const dy = down ? 1 - k : k - 2;
                context.fill([cx - k, cy + dy, cx - k + 1, cy + dy + 1], color);
                context.fill([cx + k, cy + dy, cx + k + 1, cy + dy + 1], color);
            }
        }
    }
    // The insertion mark (LVM_SETINSERTMARK): a 2-pixel line at the left or right of the item's cell in
    // COLOR_WINDOWTEXT or LVM_SETINSERTMARKCOLOR's colour (TO RECORD: its exact look).
    function drawInsertMark(hwnd, context) {
        const list = listOf(hwnd), rect = insertMarkRect(hwnd);
        if (!rect) return;
        context.fill(rect, (list.insertMarkColor >>> 0) === CLR_DEFAULT ? sysColor(COLOR_WINDOWTEXT) : list.insertMarkColor >>> 0);
    }
    function insertMarkRect(hwnd) {
        const list = listOf(hwnd), mark = list.insertMark;
        if (mark.index < 0 || !validIndex(hwnd, mark.index)) return null;
        const parts = itemParts(hwnd, mark.index);
        if (!parts) return null;
        const box = list.view === LV_VIEW.ICON ? [parts.box[0], parts.box[1], parts.box[2], parts.label[3]] : parts.box;
        if (list.view === LV_VIEW.DETAILS) { const y = mark.after ? box[3] - 1 : box[1] - 1; return [box[0], y, box[2], y + 2]; }
        const x = mark.after ? box[2] - 1 : box[0] - 1;
        return [x, box[1], x + 2, box[3]];
    }
    // The marquee: COLOR_HIGHLIGHT's outline over a fill of it at quarter strength (TO RECORD: comctl32 v6's
    // alpha-blended look; DrawFocusRect without visual styles).
    function drawMarquee(hwnd, context) {
        const list = listOf(hwnd), m = list.marquee;
        const rect = [Math.min(m.start[0], m.end[0]) - list.origin[0], Math.min(m.start[1], m.end[1]) - list.origin[1] + list.headerHeight,
            Math.max(m.start[0], m.end[0]) - list.origin[0], Math.max(m.start[1], m.end[1]) - list.origin[1] + list.headerHeight];
        if (emptyRect(rect)) return;
        const themed = withFrame(frame => { const theme = call("uxtheme!OpenThemeData", hwnd, writeString(frame, "Button")); if (theme) call("uxtheme!CloseThemeData", theme); return theme !== 0; });
        if (!themed) { call("user32!DrawFocusRect", context.hdc, writeRect(context.frame + 16, rect)); return; }
        const h = sysColor(COLOR_HIGHLIGHT), b = context.background;
        const blend = (shift) => Math.round((((h >> shift) & 0xff) + 3 * ((b >> shift) & 0xff)) / 4) << shift;
        context.fill(rect, blend(0) | blend(8) | blend(16));
        for (const edge of [[rect[0], rect[1], rect[2], rect[1] + 1], [rect[0], rect[3] - 1, rect[2], rect[3]], [rect[0], rect[1], rect[0] + 1, rect[3]], [rect[2] - 1, rect[1], rect[2], rect[3]]])
            context.fill(edge, h);
    }

    // ------------------------------------------------------------------ items
    // LVITEMW: mask, iItem, iSubItem, state, stateMask, pszText, cchTextMax, iImage, lParam, iIndent, iGroupId,
    // cColumns, puColumns.
    function readItem(at) {
        const data = view(), mask = data.getUint32(at, true);
        const source = { mask, index: data.getInt32(at + 4, true), subItem: data.getInt32(at + 8, true), state: data.getUint32(at + 12, true),
            stateMask: data.getUint32(at + 16, true), text: mask & LVIF_TEXT ? textOrCallback(data.getUint32(at + 20, true)) : undefined,
            image: data.getInt32(at + 28, true), param: data.getInt32(at + 32, true), indent: data.getInt32(at + 36, true) };
        if (mask & LVIF_GROUPID) {
            source.groupId = data.getInt32(at + 40, true);
            if (source.groupId === I_GROUPIDCALLBACK) throw failList("group id callbacks (I_GROUPIDCALLBACK) are not implemented");
        }
        if (mask & LVIF_COLUMNS) {
            const count = data.getInt32(at + 44, true), pointer = data.getUint32(at + 48, true);
            if (count === I_COLUMNSCALLBACK) throw failList("tile column callbacks (I_COLUMNSCALLBACK) are not implemented");
            source.columns = pointer ? Array.from({ length: Math.max(0, count) }, (_, i) => view().getUint32(pointer + 4 * i, true)) : [];
        }
        if (mask & LVIF_COLFMT) throw failList("tile column formats (LVIF_COLFMT) are not implemented");
        return source;
    }
    // Where LVS_SORTASCENDING / LVS_SORTDESCENDING put a new item: after the items whose text sorts at or before
    // it, compared case-insensitively (lstrcmpi in Wine's terms; TO RECORD: the collation). Callback texts are
    // not sorted.
    function sortedPosition(hwnd, text) {
        const list = listOf(hwnd), descending = (style(hwnd) & LVS_SORTDESCENDING) !== 0;
        const compare = (a, b) => a.localeCompare(b, undefined, { sensitivity: "accent" });
        for (let i = 0; i < list.items.length; i++) {
            const other = list.items[i].text;
            if (other === CALLBACK) continue;
            const order = compare(other, text);
            if (descending ? order < 0 : order > 0) return i;
        }
        return list.items.length;
    }
    function insertItem(hwnd, at) {
        const list = listOf(hwnd), source = readItem(at);
        if (source.subItem !== 0) return -1;
        if (ownerData(hwnd)) { list.virtualCount++; relayout(hwnd); return list.virtualCount - 1; } // Wine: appended
        let index = Math.min(Math.max(source.index, 0), list.items.length);
        if ((style(hwnd) & (LVS_SORTASCENDING | LVS_SORTDESCENDING)) && source.text !== CALLBACK) index = sortedPosition(hwnd, source.text ?? "");
        const item = { text: source.text ?? "", subItems: [], subImages: [], param: source.mask & LVIF_PARAM ? source.param : 0,
            state: 0, indent: source.mask & LVIF_INDENT ? source.indent : 0, image: source.mask & LVIF_IMAGE ? source.image : 0,
            groupId: source.mask & LVIF_GROUPID ? source.groupId : I_GROUPIDNONE, columns: source.columns ?? [], position: null };
        // Check boxes: a new item shows state image 1 (unchecked), as Wine's v6 list does; LVIF_STATE's other
        // kept bits (cut, drop highlight, state image) are set without notifications, the selection and focus
        // with them once the item is in.
        if (list.extended & LVS_EX.CHECKBOXES) item.state = 1 << 12;
        if (source.mask & LVIF_STATE) {
            const quiet = source.stateMask & (LVIS_CUT | LVIS_DROPHILITED | LVIS_STATEIMAGEMASK | LVIS_OVERLAYMASK) & ~list.callbackMask;
            if (source.state & quiet & LVIS_OVERLAYMASK) throw failList("overlay images (LVIS_OVERLAYMASK) are not implemented");
            item.state = (item.state & ~quiet) | (source.state & quiet);
        }
        list.items.splice(index, 0, item);
        if (list.selectionMark >= index) list.selectionMark++;
        if (list.hot >= index) list.hot++;
        if (isIconArrangement(list.view) && !(style(hwnd) & LVS_AUTOARRANGE)) item.position = nextCellPosition(hwnd);
        list.layout = null;
        notifyItem(hwnd, LVN.INSERTITEM, index, 0, 0, 0, 0, item.param);
        if (source.mask & LVIF_STATE && source.stateMask & (LVIS_FOCUSED | LVIS_SELECTED))
            setState(hwnd, list.items.indexOf(item), source.state, source.stateMask & (LVIS_FOCUSED | LVIS_SELECTED));
        relayout(hwnd);
        return list.items.indexOf(item);
    }
    function setItemText(hwnd, index, subItem, text) {
        const list = listOf(hwnd), item = list.items[index];
        if (subItem === 0) item.text = text; else item.subItems[subItem] = text;
        if (list.view !== LV_VIEW.DETAILS) list.layout = null;
    }
    function setItem(hwnd, at) {
        const list = listOf(hwnd), source = readItem(at);
        if (!validIndex(hwnd, source.index) || source.subItem < 0 || source.subItem >= Math.max(1, list.columns.length)) return 0;
        if (ownerData(hwnd)) {
            // An owner-data list keeps only the state (the parent has the rest).
            if (source.subItem === 0 && (source.mask & LVIF_STATE)) setState(hwnd, source.index, source.state, source.stateMask);
            invalidate(hwnd);
            return 1;
        }
        const item = list.items[source.index];
        if (source.text !== undefined) setItemText(hwnd, source.index, source.subItem, source.text);
        if (source.mask & LVIF_IMAGE) { if (source.subItem === 0) item.image = source.image; else item.subImages[source.subItem] = source.image; }
        if (source.subItem === 0) {
            if (source.mask & LVIF_PARAM) item.param = source.param;
            if (source.mask & LVIF_INDENT) item.indent = source.indent;
            if (source.mask & LVIF_GROUPID && source.groupId !== item.groupId) { item.groupId = source.groupId; list.layout = null; }
            if (source.mask & LVIF_COLUMNS) { item.columns = source.columns; list.layout = null; }
            if (source.mask & LVIF_STATE) setState(hwnd, source.index, source.state, source.stateMask);
        }
        relayout(hwnd);
        return 1;
    }
    function getItem(hwnd, at) {
        const list = listOf(hwnd), data = view(), mask = data.getUint32(at, true), index = data.getInt32(at + 4, true), subItem = data.getInt32(at + 8, true);
        if (!validIndex(hwnd, index) || subItem < 0) return 0;
        // Callback fields (all of an owner-data item's but the kept states) come from the parent.
        if (mask & (LVIF_TEXT | LVIF_IMAGE | LVIF_PARAM | LVIF_INDENT)) {
            const shown = itemDisplay(hwnd, index, subItem);
            if (mask & LVIF_TEXT) {
                const buffer = view().getUint32(at + 20, true), capacity = view().getInt32(at + 24, true);
                if (buffer && capacity > 0) writeString(buffer, shown.text.slice(0, capacity - 1));
            }
            if (mask & LVIF_IMAGE) view().setInt32(at + 28, shown.image, true);
            if (subItem === 0) {
                if (mask & LVIF_PARAM) view().setInt32(at + 32, shown.param, true);
                if (mask & LVIF_INDENT) view().setInt32(at + 36, shown.indent, true);
            }
        }
        if (mask & LVIF_STATE) {
            const stateMask = view().getUint32(at + 16, true);
            const state = stateMask & parentStates(hwnd) ? itemDisplay(hwnd, index).state : storedState(hwnd, index);
            view().setUint32(at + 12, state & stateMask, true);
        }
        void data;
        if (!ownerData(hwnd) && subItem === 0) {
            const item = list.items[index];
            if (mask & LVIF_GROUPID) view().setInt32(at + 40, item.groupId, true);
            if (mask & LVIF_COLUMNS) {
                const capacity = view().getInt32(at + 44, true), pointer = view().getUint32(at + 48, true), count = Math.min(capacity, item.columns.length);
                for (let i = 0; i < count && pointer; i++) view().setUint32(pointer + 4 * i, item.columns[i], true);
                view().setInt32(at + 44, count, true);
            }
        }
        return 1;
    }
    function deleteItem(hwnd, index) {
        const list = listOf(hwnd);
        if (!validIndex(hwnd, index)) return 0;
        if (list.edit) endEdit(hwnd, false);
        if (ownerData(hwnd)) {
            // Owner data: the count shrinks and the kept states after the item move up.
            notifyItem(hwnd, LVN.DELETEITEM, index, 0, 0, 0, 0, 0);
            const states = new Map();
            for (const [i, bits] of list.virtualStates) if (i !== index) states.set(i > index ? i - 1 : i, bits);
            list.virtualStates = states;
            const ranges = list.virtualSelection.all();
            list.virtualSelection.clear();
            for (const [from, to] of ranges) list.virtualSelection.add(from > index ? from - 1 : from, to >= index ? to - 1 : to);
            if (list.virtualFocus === index) list.virtualFocus = -1; else if (list.virtualFocus > index) list.virtualFocus--;
            list.virtualCount--;
        } else {
            notifyItem(hwnd, LVN.DELETEITEM, index, 0, 0, 0, 0, list.items[index].param);
            list.items.splice(index, 1);
        }
        if (list.selectionMark === index) list.selectionMark = -1; else if (list.selectionMark > index) list.selectionMark--;
        if (list.hot === index) list.hot = -1; else if (list.hot > index) list.hot--;
        if (list.insertMark.index === index) list.insertMark.index = -1; else if (list.insertMark.index > index) list.insertMark.index--;
        relayout(hwnd);
        return 1;
    }
    function deleteAllItems(hwnd) {
        const list = listOf(hwnd);
        if (list.edit) endEdit(hwnd, false);
        const count = countOf(hwnd);
        if (!notifyItem(hwnd, LVN.DELETEALLITEMS, -1) && !ownerData(hwnd))
            for (let i = count - 1; i >= 0; i--) notifyItem(hwnd, LVN.DELETEITEM, i, 0, 0, 0, 0, list.items[i]?.param ?? 0);
        list.items = []; list.virtualCount = 0; list.virtualSelection.clear(); list.virtualFocus = -1; list.virtualStates.clear();
        list.selectionMark = -1; list.origin = [0, 0]; list.hot = -1; list.nextCell = 0; list.insertMark.index = -1;
        relayout(hwnd);
        return 1;
    }
    // LVM_SETITEMCOUNT: an owner-data list's count (LVSICF_NOSCROLL 0x2 keeps the scroll position); a capacity
    // hint otherwise.
    function setItemCount(hwnd, count, flags) {
        const list = listOf(hwnd);
        if (!ownerData(hwnd)) return 1;
        if (list.edit) endEdit(hwnd, false);
        list.virtualCount = Math.max(0, count);
        list.virtualSelection.remove(list.virtualCount, 0x7fffffff);
        if (list.virtualFocus >= list.virtualCount) list.virtualFocus = -1;
        for (const index of [...list.virtualStates.keys()]) if (index >= list.virtualCount) list.virtualStates.delete(index);
        if (list.selectionMark >= list.virtualCount) list.selectionMark = -1;
        if (!(flags & 0x2)) list.origin = [0, 0];
        relayout(hwnd);
        return 1;
    }

    // ------------------------------------------------------------------ finding and sorting
    // LVM_FINDITEMW: LVFINDINFOW { flags, psz, lParam, pt, vkDirection } after item `start` (-1: from the top).
    // Owner data: LVN_ODFINDITEMW (NMLVFINDITEMW: NMHDR, iStart, LVFINDINFOW) answers.
    function findItem(hwnd, start, at) {
        const data = view(), flags = data.getUint32(at, true), count = countOf(hwnd);
        const LVFI_PARAM = 0x1, LVFI_STRING = 0x2, LVFI_SUBSTRING = 0x4, LVFI_PARTIAL = 0x8, LVFI_WRAP = 0x20, LVFI_NEARESTXY = 0x40;
        if (flags & LVFI_NEARESTXY) return nearestItem(hwnd, data.getInt32(at + 12, true), data.getInt32(at + 16, true), data.getUint32(at + 20, true));
        if (ownerData(hwnd)) return notify(hwnd, LVN.ODFINDITEMW, frame => {
            view().setInt32(frame + 12, start + 1, true);
            new Uint8Array(view().buffer, frame + 16, 24).set(new Uint8Array(view().buffer, at, 24));
        }, 40);
        const text = flags & (LVFI_STRING | LVFI_PARTIAL | LVFI_SUBSTRING) ? plainText(data.getUint32(at + 4, true), "LVM_FINDITEMW").toLowerCase() : null;
        const param = data.getInt32(at + 8, true);
        const found = index => {
            if (flags & LVFI_PARAM) return paramOf(hwnd, index) === param;
            const own = itemText(hwnd, index).toLowerCase();
            return flags & (LVFI_PARTIAL | LVFI_SUBSTRING) ? own.startsWith(text) : flags & LVFI_STRING ? own === text : false;
        };
        const first = Math.max(0, start + 1);
        for (let k = 0; k < count; k++) {
            const index = first + k;
            if (index >= count && !(flags & LVFI_WRAP)) break;
            if (found(index % count)) return index % count;
        }
        return -1;
    }
    // The item nearest a point (client coordinates) in a direction (VK_LEFT / UP / RIGHT / DOWN, PRIOR / NEXT,
    // HOME / END), icon views only (documented); measured between cell origins (TO RECORD).
    function nearestItem(hwnd, x, y, direction) {
        if (!isIconArrangement(viewOf(hwnd))) return -1;
        const list = listOf(hwnd), layout = layoutOf(hwnd);
        let best = -1, bestDistance = Infinity;
        const order = orderOf(hwnd);
        for (let k = 0; k < order.length; k++) {
            const index = order.at(k), position = layout.position(index);
            if (!position) continue;
            const dx = position[0] - list.origin[0] - x, dy = position[1] - list.origin[1] - y;
            const ok = { [VK.LEFT]: dx < 0, [VK.RIGHT]: dx > 0, [VK.UP]: dy < 0, [VK.DOWN]: dy > 0, [VK.PRIOR]: dy < 0, [VK.NEXT]: dy > 0 }[direction] ?? true;
            const distance = dx * dx + dy * dy;
            if (ok && distance < bestDistance) { best = index; bestDistance = distance; }
        }
        return best;
    }
    // The next item from `from` in a direction (LVNI_ABOVE / BELOW / TOLEFT / TORIGHT) for each view.
    function neighbour(hwnd, from, direction) {
        const layout = layoutOf(hwnd), count = countOf(hwnd), order = orderOf(hwnd), at = order.indexOf(from);
        if (at < 0) return -1;
        switch (layout.view) {
            case LV_VIEW.DETAILS:
                if (direction === LVNI_ABOVE) return order.at(at - 1) ?? -1;
                if (direction === LVNI_BELOW) return order.at(at + 1) ?? -1;
                return -1;
            case LV_VIEW.LIST: {
                const step = { [LVNI_ABOVE]: -1, [LVNI_BELOW]: 1, [LVNI_TOLEFT]: -layout.perColumn, [LVNI_TORIGHT]: layout.perColumn }[direction];
                const next = from + step;
                return next >= 0 && next < count ? next : -1;
            }
            default: {
                // The nearest cell origin strictly in the direction, preferring the same row or column.
                const position = layout.position(from), [cx, cy] = layout.cell;
                let best = -1, bestScore = Infinity;
                for (let k = 0; k < order.length; k++) {
                    const index = order.at(k);
                    if (index === from) continue;
                    const p = layout.position(index);
                    if (!p) continue;
                    const dx = p[0] - position[0], dy = p[1] - position[1];
                    const along = { [LVNI_ABOVE]: -dy, [LVNI_BELOW]: dy, [LVNI_TOLEFT]: -dx, [LVNI_TORIGHT]: dx }[direction];
                    const across = direction === LVNI_ABOVE || direction === LVNI_BELOW ? Math.abs(dx) / cx : Math.abs(dy) / cy;
                    if (along <= 0) continue;
                    const score = across * 1e6 + along;
                    if (score < bestScore) { best = index; bestScore = score; }
                }
                return best;
            }
        }
    }
    function getNextItem(hwnd, start, flags) {
        const count = countOf(hwnd), states = flags & LVNI_STATEMASK;
        const stateBits = (states & LVNI_FOCUSED ? LVIS_FOCUSED : 0) | (states & LVNI_SELECTED ? LVIS_SELECTED : 0) |
            (states & LVNI_CUT ? LVIS_CUT : 0) | (states & LVNI_DROPHILITED ? LVIS_DROPHILITED : 0);
        const matches = index => (storedState(hwnd, index) & stateBits) === stateBits;
        const direction = flags & (LVNI_ABOVE | LVNI_BELOW | LVNI_TOLEFT | LVNI_TORIGHT);
        if (direction) {
            for (let index = neighbour(hwnd, start, direction); index >= 0; index = neighbour(hwnd, index, direction)) if (matches(index)) return index;
            return -1;
        }
        if (flags & LVNI_PREVIOUS) { for (let i = Math.min(start, count) - 1; i >= 0; i--) if (matches(i)) return i; return -1; }
        if (flags & (LVNI_VISIBLEORDER | LVNI_SAMEGROUPONLY)) {
            const order = displayOrder(hwnd), list = listOf(hwnd), group = list.items[start]?.groupId;
            const from = start < 0 ? 0 : order.indexOf(start) + 1;
            if (start >= 0 && from === 0) return -1; // `start` is not shown
            for (let k = from; k < order.length; k++) {
                const index = order[k];
                if ((flags & LVNI_SAMEGROUPONLY) && start >= 0 && list.items[index].groupId !== group) continue;
                if (matches(index)) return index;
            }
            return -1;
        }
        if (stateBits === LVIS_SELECTED) return nextWithState(hwnd, start, LVIS_SELECTED);
        if (stateBits === LVIS_FOCUSED) { const focus = focusedIndex(hwnd); return focus > start ? focus : -1; }
        for (let i = start + 1; i < count; i++) if (matches(i)) return i;
        return -1;
    }
    // LVM_SORTITEMS (the callback gets two lParams) and LVM_SORTITEMSEX (two indexes) with the application's
    // PFNLVCOMPARE; a stable sort, as comctl32's merge sort is (TO RECORD).
    function sortItems(hwnd, data, compareFunction, byIndex) {
        const list = listOf(hwnd);
        if (ownerData(hwnd)) return 0;
        if (!callFunction) throw failList("LVM_SORTITEMS needs the host's guest calls (callFunction) in its class context");
        if (list.edit) endEdit(hwnd, false);
        const indexed = list.items.map((item, index) => ({ item, index }));
        const signature = "stdcall:i32(i32,i32,i32)";
        // LVM_SORTITEMSEX passes the items' current indexes, which change as the sort proceeds in comctl32; this
        // sort passes the indexes before sorting (TO RECORD).
        indexed.sort((a, b) => callFunction(compareFunction >>> 0, signature, byIndex ? a.index : a.item.param, byIndex ? b.index : b.item.param, data) | 0);
        list.items = indexed.map(entry => entry.item);
        if (style(hwnd) & LVS_AUTOARRANGE) arrange(hwnd);
        relayout(hwnd);
        return 1;
    }

    // ------------------------------------------------------------------ groups
    // LVGROUP: cbSize, mask, pszHeader, cchHeader, pszFooter, cchFooter, iGroupId, stateMask, state, uAlign, then
    // (cbSize 0x60) pszSubtitle, cchSubtitle, pszTask, cchTask, pszDescriptionTop, cch, pszDescriptionBottom, cch,
    // iTitleImage, iExtendedImage, iFirstItem, cItems, pszSubsetTitle, cchSubsetTitle.
    function readGroup(at, group) {
        const data = view(), size = data.getUint32(at, true), mask = data.getUint32(at + 4, true), long = size >= 0x60;
        const text = offset => plainText(view().getUint32(at + offset, true), "group");
        if (mask & LVGF.HEADER) group.header = text(8);
        if (mask & LVGF.FOOTER) group.footer = text(16);
        if (mask & LVGF.GROUPID) group.id = data.getInt32(at + 24, true);
        if (mask & LVGF.STATE) { const stateMask = data.getUint32(at + 28, true); group.state = (group.state & ~stateMask) | (data.getUint32(at + 32, true) & stateMask); }
        if (mask & LVGF.ALIGN) group.align = data.getUint32(at + 36, true);
        if (long) {
            if (mask & LVGF.SUBTITLE) group.subtitle = text(40);
            if (mask & LVGF.TASK) group.task = text(48);
            if (mask & LVGF.DESCRIPTIONTOP) group.descriptionTop = text(56);
            if (mask & LVGF.DESCRIPTIONBOTTOM) group.descriptionBottom = text(64);
            if (mask & LVGF.TITLEIMAGE) group.titleImage = data.getInt32(at + 72, true);
            if (mask & LVGF.EXTENDEDIMAGE) group.extendedImage = data.getInt32(at + 76, true);
            if (mask & (LVGF.SUBSET | LVGF.SUBSETITEMS) && (mask & LVGF.SUBSET ? text(88) : "")) throw failList("group subsets (LVGF_SUBSET) are not implemented");
        }
        return group;
    }
    function writeGroup(hwnd, at, group) {
        const data = view(), size = data.getUint32(at, true), mask = data.getUint32(at + 4, true), long = size >= 0x60;
        const put = (offset, text) => { const buffer = view().getUint32(at + offset, true), capacity = view().getInt32(at + offset + 4, true); if (buffer && capacity > 0) writeString(buffer, (text ?? "").slice(0, capacity - 1)); };
        if (mask & LVGF.HEADER) put(8, group.header);
        if (mask & LVGF.FOOTER) put(16, group.footer);
        if (mask & LVGF.GROUPID) data.setInt32(at + 24, group.id, true);
        if (mask & LVGF.STATE) data.setUint32(at + 32, group.state & data.getUint32(at + 28, true), true);
        if (mask & LVGF.ALIGN) data.setUint32(at + 36, group.align, true);
        if (long) {
            if (mask & LVGF.SUBTITLE) put(40, group.subtitle);
            if (mask & LVGF.TASK) put(48, group.task);
            if (mask & LVGF.DESCRIPTIONTOP) put(56, group.descriptionTop);
            if (mask & LVGF.DESCRIPTIONBOTTOM) put(64, group.descriptionBottom);
            if (mask & LVGF.TITLEIMAGE) data.setInt32(at + 72, group.titleImage, true);
            if (mask & LVGF.EXTENDEDIMAGE) data.setInt32(at + 76, group.extendedImage, true);
            if (mask & LVGF.ITEMS) {
                const members = listOf(hwnd).items.map((item, i) => item.groupId === group.id ? i : -1).filter(i => i >= 0);
                data.setInt32(at + 80, members[0] ?? -1, true);
                data.setInt32(at + 84, members.length, true);
            }
        }
    }
    const newGroup = () => ({ id: -1, header: "", footer: "", state: 0, align: LVGA_HEADER_LEFT, subtitle: "", task: "",
        descriptionTop: "", descriptionBottom: "", titleImage: -1, extendedImage: -1 });
    const groupById = (hwnd, id) => listOf(hwnd).groups.find(group => group.id === id);
    function insertGroup(hwnd, index, at) {
        const list = listOf(hwnd), group = readGroup(at, newGroup());
        if (!(view().getUint32(at + 4, true) & LVGF.GROUPID) || groupById(hwnd, group.id)) return -1;
        const position = index < 0 || index > list.groups.length ? list.groups.length : index;
        list.groups.splice(position, 0, group);
        relayout(hwnd);
        return position;
    }
    // A click on a collapsible group's header toggles LVGS_COLLAPSED (TO RECORD: Windows toggles on the chevron
    // and on a double click of the header).
    function toggleGroup(hwnd, group) {
        if (!(group.state & LVGS_COLLAPSIBLE)) return;
        group.state ^= LVGS_COLLAPSED;
        relayout(hwnd);
    }
    function groupRect(hwnd, id, kind) {
        const list = listOf(hwnd), entry = layoutOf(hwnd).groups.find(e => e.group.id === id);
        if (!entry) return null;
        const r = kind === 1 || kind === 2 ? entry.header : entry.bounds; // LVGGR_HEADER, LVGGR_LABEL; LVGGR_GROUP
        return [r[0] - list.origin[0], r[1] - list.origin[1] + list.headerHeight, r[2] - list.origin[0], r[3] - list.origin[1] + list.headerHeight];
    }

    // ------------------------------------------------------------------ label editing
    function editLabel(hwnd, index) {
        const list = listOf(hwnd);
        if (list.edit) endEdit(hwnd, true);
        if (!validIndex(hwnd, index)) return 0;
        if (windows.getFocus?.() !== hwnd) call("user32!SetFocus", hwnd);
        ensureVisible(hwnd, index, false);
        const shown = itemDisplay(hwnd, index), parts = itemParts(hwnd, index, shown);
        if (!parts) return 0;
        const { textHeight, averageWidth } = metrics(hwnd), [clientWidth] = clientSize(hwnd), icon = list.view === LV_VIEW.ICON;
        // The edit over the label: one line as tall as the row plus its border, as wide as the text plus two
        // average characters (TO RECORD: comctl32's exact size, and the icon view's multi-line edit).
        const width = Math.min(clientWidth, Math.max(textWidth(hwnd, shown.text) + 2 * averageWidth + 8, icon ? parts.label[2] - parts.label[0] : 0));
        let left = icon ? Math.floor((parts.label[0] + parts.label[2] - width) / 2) : parts.label[0] + (list.view === LV_VIEW.TILE ? 0 : labelPadding) - 3;
        left = Math.max(0, Math.min(left, clientWidth - width));
        const top = icon ? parts.label[1] - 1 : parts.label[1] + Math.floor((parts.label[3] - parts.label[1] - textHeight) / 2) - 3;
        const edit = withFrame(frame => createWindow(0, writeString(frame, "Edit"), writeString(frame + 64, shown.text),
            WS_CHILD | WS_CLIPSIBLINGS | WS_BORDER | ES_AUTOHSCROLL | (icon ? ES_CENTER : ES_LEFT), left, top, width, textHeight + 6, hwnd, 0, 0, 0)) >>> 0;
        if (!edit) throw failList("creating the label edit failed");
        send(edit, WM_SETFONT, fontOf(hwnd), 0);
        const state = { hwnd: edit, index, ending: false, finish: null };
        list.edit = state;
        // Enter, Escape and the loss of the focus end the edit, once the edit has handled the message.
        state.stopObserving = windows.observeWindowMessages(edit, (message, wparam) => {
            if (list.edit !== state || state.ending) return;
            if (message === WM_KEYDOWN && (wparam === VK.RETURN || wparam === VK.ESCAPE)) state.finish = wparam === VK.RETURN;
            else if (message === WM_KILLFOCUS) state.finish = true;
            else return;
            call("user32!SetTimer", hwnd, editEndTimer, 0, 0);
        });
        const refused = notify(hwnd, LVN.BEGINLABELEDITW, at => fillDisplayInfo(hwnd, at, index, shown.text), 72);
        if (refused || list.edit !== state) {
            if (list.edit === state) { list.edit = null; state.stopObserving(); }
            call("user32!DestroyWindow", edit);
            return 0;
        }
        call("user32!ShowWindow", edit, 5); // SW_SHOW
        call("user32!SetFocus", edit);
        send(edit, 0x00b1, 0, -1); // EM_SETSEL: all
        invalidate(hwnd);
        return edit;
    }
    // NMLVDISPINFOW's LVITEMW for the label-edit notifications: mask LVIF_PARAM | LVIF_STATE | LVIF_TEXT.
    function fillDisplayInfo(hwnd, at, index, text) {
        const data = view(), item = at + 12;
        [LVIF_PARAM | LVIF_STATE | LVIF_TEXT, index, 0, storedState(hwnd, index), 0xffff, 0, 0, 0, paramOf(hwnd, index)]
            .forEach((v, i) => data.setInt32(item + 4 * i, v, true));
        if (text !== null) {
            const buffer = at + 512;
            writeString(buffer, text);
            data.setUint32(item + 20, buffer, true);
            data.setInt32(item + 24, text.length + 1, true);
        }
    }
    // Ends the label edit: LVN_ENDLABELEDITW with the text (NULL when cancelled); a non-zero answer keeps it.
    function endEdit(hwnd, save) {
        const list = listOf(hwnd), state = list.edit;
        if (!state || state.ending) return;
        state.ending = true;
        call("user32!KillTimer", hwnd, editEndTimer);
        state.stopObserving();
        const text = save ? withFrame(frame => {
            const length = send(state.hwnd, WM_GETTEXTLENGTH, 0, 0);
            send(state.hwnd, WM_GETTEXT, length + 1, frame);
            return readText(frame, length);
        }) : null;
        const hadFocus = windows.getFocus?.() === state.hwnd;
        const index = state.index, valid = validIndex(hwnd, index);
        const accepted = valid && notify(hwnd, LVN.ENDLABELEDITW, at => fillDisplayInfo(hwnd, at, index, text), 72);
        list.edit = null;
        if (save && accepted && text !== null && validIndex(hwnd, index) && !ownerData(hwnd) && listOf(hwnd).items[index].text !== CALLBACK) {
            setItemText(hwnd, index, 0, text);
            relayout(hwnd);
        }
        if (hadFocus) call("user32!SetFocus", hwnd);
        call("user32!DestroyWindow", state.hwnd);
        invalidate(hwnd);
    }

    // ------------------------------------------------------------------ keyboard
    function keyDown(hwnd, key) {
        const list = listOf(hwnd), count = countOf(hwnd);
        notify(hwnd, LVN.KEYDOWN, at => { view().setUint16(at + 12, key, true); view().setUint32(at + 14, 0, true); }, 20);
        if (!count || !lists.has(hwnd)) return; // empty, or the parent destroyed the list
        const shift = call("user32!GetKeyState", VK.SHIFT) < 0, control = call("user32!GetKeyState", VK.CONTROL) < 0;
        const layout = layoutOf(hwnd), order = orderOf(hwnd), focus = focusedIndex(hwnd);
        if (!order.length) return;
        const first = order.at(0), current = focus >= 0 ? focus : first;
        let target = -1;
        switch (key) {
            case VK.RETURN:
                if (!notify(hwnd, NM_RETURN) && focus >= 0) notifyItem(hwnd, LVN.ITEMACTIVATE, focus, 0, 0, 0, 0, paramOf(hwnd, focus), [0, 0], keyFlags());
                return;
            case VK.SPACE:
                if (focus < 0) return;
                if (list.extended & LVS_EX.CHECKBOXES) toggleCheck(hwnd, focus);
                keySelect(hwnd, focus, true, shift, control);
                return;
            case VK.HOME: target = first; break;
            case VK.END: target = order.at(order.length - 1); break;
            case VK.UP: target = focus < 0 ? first : neighbour(hwnd, current, LVNI_ABOVE); break;
            case VK.DOWN: target = focus < 0 ? first : neighbour(hwnd, current, LVNI_BELOW); break;
            case VK.LEFT: case VK.RIGHT:
                if (layout.view === LV_VIEW.DETAILS) { const [lineX] = lineSize(hwnd); scrollTo(hwnd, list.origin[0] + (key === VK.LEFT ? -lineX : lineX), list.origin[1]); return; }
                target = focus < 0 ? first : neighbour(hwnd, current, key === VK.LEFT ? LVNI_TOLEFT : LVNI_TORIGHT);
                break;
            case VK.PRIOR: case VK.NEXT: target = pageTarget(hwnd, current, key === VK.NEXT); break;
            default: return;
        }
        if (target >= 0 && target !== focus) keySelect(hwnd, target, false, shift, control);
    }
    // Wine's VK_PRIOR / VK_NEXT: report view goes to the first (last) visible row, then a page further; other
    // views move by a page of items (rows times columns).
    function pageTarget(hwnd, current, down) {
        const layout = layoutOf(hwnd), order = orderOf(hwnd), at = Math.max(0, order.indexOf(current));
        const [, areaHeight] = itemArea(hwnd), [width] = clientSize(hwnd), [cx, cy] = layout.cell;
        if (layout.view === LV_VIEW.DETAILS) {
            const visible = visibleItems(hwnd).filter(i => { const p = itemParts(hwnd, i); return p && p.box[1] >= listOf(hwnd).headerHeight && p.box[3] <= clientSize(hwnd)[1]; });
            const page = Math.max(1, Math.floor(areaHeight / cy));
            const first = order.indexOf(visible[0] ?? current), last = order.indexOf(visible[visible.length - 1] ?? current);
            const k = down ? (at === last ? at + page - 1 : last) : (at === first ? at - page + 1 : first);
            return order.at(Math.max(0, Math.min(order.length - 1, k)));
        }
        const perPage = layout.view === LV_VIEW.LIST ? layout.perColumn * Math.max(1, Math.floor(width / cx))
            : Math.max(1, Math.floor(areaHeight / cy)) * Math.max(1, layout.perRow);
        return order.at(Math.max(0, Math.min(order.length - 1, at + (down ? perPage : -perPage))));
    }
    // Wine's LISTVIEW_KeySelection: alone (no modifier or LVS_SINGLESEL), a range (Shift), the focus only (Ctrl),
    // or the focused item toggled (Ctrl+Space).
    function keySelect(hwnd, index, space, shift, control) {
        const list = listOf(hwnd), single = (style(hwnd) & LVS_SINGLESEL) !== 0;
        if (single || (!shift && !control)) choose(hwnd, index);
        else if (shift) {
            if (list.selectionMark < 0) list.selectionMark = index;
            selectRange(hwnd, list.selectionMark, index);
            setState(hwnd, index, LVIS_FOCUSED, LVIS_FOCUSED);
            ensureVisible(hwnd, index, false);
        } else if (space) choose(hwnd, index, { toggle: true });
        else { setState(hwnd, index, LVIS_FOCUSED, LVIS_FOCUSED); ensureVisible(hwnd, index, false); }
    }
    // Incremental search (Wine's LISTVIEW_ProcessLetterKeys): characters typed within searchDelay of each other
    // form a prefix; one repeated character steps through the items starting with it.
    function typeAhead(hwnd, code) {
        const list = listOf(hwnd), count = countOf(hwnd);
        // Wine's accepted characters: letters, digits and the listed punctuation (not Space, which selects).
        if (!count || !/[\p{L}\p{N}.`!@#$%^&*()\-_+=\\\]}[{/?><,~]/u.test(String.fromCharCode(code))) return;
        const character = String.fromCharCode(code), now = Date.now(), search = list.search;
        search.text = now - search.time < searchDelay ? search.text + character : character;
        search.time = now;
        const repeated = search.text.length > 1 && [...search.text].every(c => c.toLowerCase() === character.toLowerCase());
        const prefix = (repeated ? character : search.text).toLowerCase();
        const focus = focusedIndex(hwnd);
        const start = focus < 0 ? 0 : (search.text.length > 1 && !repeated ? focus : focus + 1) % count;
        let found = -1;
        if (ownerData(hwnd)) {
            found = withFrame(frame => {
                writeString(frame + 64, prefix);
                return notify(hwnd, LVN.ODFINDITEMW, at => {
                    view().setInt32(at + 12, start, true);
                    view().setUint32(at + 16, 0x8 | 0x20, true); // LVFI_PARTIAL | LVFI_WRAP
                    view().setUint32(at + 20, frame + 64, true);
                }, 40);
            });
        } else {
            for (let k = 0; k < count && found < 0; k++) {
                const index = (start + k) % count;
                if (itemText(hwnd, index).toLowerCase().startsWith(prefix)) found = index;
            }
        }
        if (found >= 0 && validIndex(hwnd, found)) keySelect(hwnd, found, false, false, false);
    }

    // ------------------------------------------------------------------ mouse
    function setHot(hwnd, index) {
        const list = listOf(hwnd);
        if (index === list.hot) return;
        if (index >= 0 && notifyItem(hwnd, LVN.HOTTRACK, index, 0, 0, 0, 0, paramOf(hwnd, index))) return;
        list.hot = index;
        invalidate(hwnd);
    }
    function trackMouse(hwnd, hover) {
        const list = listOf(hwnd);
        withFrame(frame => {
            // TRACKMOUSEEVENT: cbSize, dwFlags (TME_LEAVE 0x2, TME_HOVER 0x1), hwndTrack, dwHoverTime (HOVER_DEFAULT).
            [16, 0x2 | (hover ? 0x1 : 0), hwnd, list.hoverTime < 0 ? 0xffffffff : list.hoverTime].forEach((v, i) => view().setInt32(frame + 4 * i, v, true));
            call("user32!TrackMouseEvent", frame);
        });
    }
    function buttonDown(hwnd, wparam, x, y) {
        const list = listOf(hwnd);
        if (list.edit) endEdit(hwnd, true);
        call("user32!KillTimer", hwnd, editStartTimer);
        list.pendingEdit = -1;
        const hadFocus = list.focused;
        if (windows.getFocus?.() !== hwnd) call("user32!SetFocus", hwnd);
        const hit = hitTest(hwnd, x, y), control = (wparam & 0x8) !== 0, shift = (wparam & 0x4) !== 0;
        if (hit.group) { toggleGroup(hwnd, hit.group); list.press = { index: -1, x, y, hit, group: true }; return; }
        if (hit.index >= 0 && (hit.flags & LVHT.ONITEMSTATEICON) && (list.extended & LVS_EX.CHECKBOXES)) {
            toggleCheck(hwnd, hit.index);
            list.press = { index: -1, x, y, hit, check: true };
            return;
        }
        const press = { index: hit.index, x, y, hit, dragged: false, collapse: false };
        if (hit.index >= 0) {
            const state = storedState(hwnd, hit.index);
            press.wasFocusedSelection = hadFocus && (state & LVIS_SELECTED) && (state & LVIS_FOCUSED);
            press.wasSelected = (state & LVIS_SELECTED) !== 0;
            if (shift || control) choose(hwnd, hit.index, { toggle: control && !shift, extend: shift });
            else if (press.wasSelected && !(style(hwnd) & LVS_SINGLESEL)) {
                // Keep the selection for a drag; a release without one selects the item alone.
                press.collapse = true;
                setState(hwnd, hit.index, LVIS_FOCUSED, LVIS_FOCUSED);
                list.selectionMark = hit.index;
            } else choose(hwnd, hit.index);
        } else {
            if (!control && !shift) deselectAll(hwnd);
            if (!(style(hwnd) & LVS_SINGLESEL)) press.marquee = { additive: control, before: new Set(control ? selectedIndexes(hwnd) : []) };
        }
        list.press = press;
        call("user32!SetCapture", hwnd);
    }
    function selectedIndexes(hwnd) {
        const result = [];
        for (let i = nextWithState(hwnd, -1, LVIS_SELECTED); i >= 0 && result.length < 100000; i = nextWithState(hwnd, i, LVIS_SELECTED)) result.push(i);
        return result;
    }
    function mouseMove(hwnd, wparam, x, y) {
        const list = listOf(hwnd), press = list.press;
        // A release missed (outside the window without the capture): the move without the button ends the press.
        if ((press || list.marquee) && !(wparam & 0x1)) { buttonUp(hwnd, wparam, x, y); return; }
        if (press && (wparam & 0x1) && !press.check && !press.group) {
            const moved = Math.abs(x - press.x) > call("user32!GetSystemMetrics", SM.CXDRAG) || Math.abs(y - press.y) > call("user32!GetSystemMetrics", SM.CYDRAG);
            if (press.index >= 0 && moved && !press.dragged) {
                // LVN_BEGINDRAG: the parent runs the drag (WinForms' ItemDrag); the press ends here.
                press.dragged = true;
                list.press = null;
                call("user32!ReleaseCapture");
                notifyItem(hwnd, LVN.BEGINDRAG, press.index, 0, 0, 0, 0, paramOf(hwnd, press.index), [press.x, press.y]);
                return;
            }
            if (press.marquee && (moved || list.marquee)) {
                if (!list.marquee) {
                    if (notify(hwnd, LVN.MARQUEEBEGIN)) { press.marquee = null; return; }
                    list.marquee = { start: [press.x + list.origin[0], press.y + list.origin[1] - list.headerHeight] };
                }
                list.marquee.end = [x + list.origin[0], y + list.origin[1] - list.headerHeight];
                marqueeSelect(hwnd, press.marquee);
                invalidate(hwnd);
                return;
            }
        }
        trackTip(hwnd, x, y);
        if (hotTracking(hwnd) || (list.extended & LVS_EX.UNDERLINECOLD)) {
            const hit = hitTest(hwnd, x, y);
            setHot(hwnd, hit.index);
            trackMouse(hwnd, (list.extended & LVS_EX.TRACKSELECT) !== 0 && hit.index >= 0);
        }
    }
    // The marquee selects the items whose select bounds meet it (Ctrl: toggled against the earlier selection).
    function marqueeSelect(hwnd, marquee) {
        const list = listOf(hwnd), m = list.marquee;
        const rect = [Math.min(m.start[0], m.end[0]) - list.origin[0], Math.min(m.start[1], m.end[1]) - list.origin[1] + list.headerHeight,
            Math.max(m.start[0], m.end[0]) - list.origin[0], Math.max(m.start[1], m.end[1]) - list.origin[1] + list.headerHeight];
        // An owner-data list's marquee meets only the items in view (TO RECORD: Windows asks for every item's
        // label it may touch); the others' labels would each cost an LVN_GETDISPINFOW.
        const candidates = ownerData(hwnd) ? visibleItems(hwnd) : displayOrder(hwnd);
        const touched = new Set(candidates.filter(index => { const p = itemParts(hwnd, index); return p && intersects(p.select, rect); }));
        const count = countOf(hwnd);
        for (let i = 0; i < count; i++) {
            const want = marquee.additive ? marquee.before.has(i) !== touched.has(i) : touched.has(i);
            if (((storedState(hwnd, i) & LVIS_SELECTED) !== 0) !== want) setState(hwnd, i, want ? LVIS_SELECTED : 0, LVIS_SELECTED);
        }
        const last = [...touched].pop();
        if (last !== undefined) setState(hwnd, last, LVIS_FOCUSED, LVIS_FOCUSED);
    }
    function buttonUp(hwnd, wparam, x, y) {
        const list = listOf(hwnd), press = list.press, marquee = list.marquee;
        list.press = null;
        list.marquee = null;
        if (call("user32!GetCapture") === hwnd) call("user32!ReleaseCapture");
        if (marquee) { invalidate(hwnd); return; }
        if (!press) return;
        const hit = hitTest(hwnd, x, y);
        if (press.collapse && hit.index === press.index) choose(hwnd, press.index);
        notifyClick(hwnd, NM_CLICK, hit, x, y);
        if (press.check || press.group) return;
        const ex = list.extended;
        if (hit.index >= 0 && hit.index === press.index &&
            ((ex & LVS_EX.ONECLICKACTIVATE) || ((ex & LVS_EX.TWOCLICKACTIVATE) && press.wasSelected)))
            notifyItem(hwnd, LVN.ITEMACTIVATE, hit.index, hit.subItem, 0, 0, 0, paramOf(hwnd, hit.index), [x, y], keyFlags());
        // LVS_EDITLABELS: a click on the label of the item that was already focused and selected edits it after
        // the double-click time, unless a double click comes first.
        if ((style(hwnd) & LVS_EDITLABELS) && press.wasFocusedSelection && hit.index === press.index && (hit.flags & LVHT.ONITEMLABEL) && !(wparam & 0xc)) {
            list.pendingEdit = hit.index;
            call("user32!SetTimer", hwnd, editStartTimer, call("user32!GetDoubleClickTime"), 0);
        }
    }
    // comctl32 finishes a click inside WM_LBUTTONDOWN (a drag-detect loop that takes the button's release, then
    // NM_CLICK), so an application need not pass WM_LBUTTONUP on, and WinForms does not. This host has no such
    // loop: the list watches its own window's mouse moves and releases (as a comctl32 window subclass sees
    // them, before the window's procedure), whoever handles them after.
    function observeMouse(hwnd) {
        return windows.observeWindowMessages(hwnd, (message, wparam, lparam) => {
            if (!lists.has(hwnd >>> 0)) return;
            if (message === WM_MOUSEMOVE) mouseMove(hwnd, wparam, lparam << 16 >> 16, lparam >> 16);
            else if (message === WM_LBUTTONUP) buttonUp(hwnd, wparam, lparam << 16 >> 16, lparam >> 16);
        });
    }
    // NM_CLICK / NM_DBLCLK / NM_RCLICK with an NMITEMACTIVATE.
    const notifyClick = (hwnd, code, hit, x, y) => notifyItem(hwnd, code, hit.index, hit.index >= 0 ? hit.subItem : -1, 0, 0, 0,
        hit.index >= 0 ? paramOf(hwnd, hit.index) : 0, [x, y], keyFlags());

    // ------------------------------------------------------------------ info and label tips
    const tipsWanted = hwnd => (listOf(hwnd).extended & (LVS_EX.INFOTIP | LVS_EX.LABELTIP)) !== 0;
    // TOOLINFOW (48 bytes): cbSize, uFlags, hwnd, uId 1, rect, hinst, lpszText (LPSTR_TEXTCALLBACK), lParam.
    function toolInfo(hwnd, frame, rect) {
        [48, TTF_SUBCLASS | TTF_TRANSPARENT, hwnd, 1, ...rect, 0, LPSTR_TEXTCALLBACK, 0].forEach((v, i) => view().setInt32(frame + 4 * i, v, true));
        return frame;
    }
    function ensureToolTip(hwnd) {
        const list = listOf(hwnd);
        if (list.toolTips) return list.toolTips;
        list.toolTips = withFrame(frame => createWindow(0, writeString(frame, "tooltips_class32"), 0, WS_POPUP | TTS_NOPREFIX | TTS_ALWAYSTIP,
            0, 0, 0, 0, hwnd, 0, 0, 0)) >>> 0;
        if (!list.toolTips) throw failList("creating the item tip (tooltips_class32) failed");
        list.ownToolTips = list.toolTips;
        withFrame(frame => send(list.toolTips, TTM_ADDTOOLW, 0, toolInfo(hwnd, frame, [0, 0, 0, 0])));
        // The tip shows its label in the list's font (TO RECORD: comctl32 v6's tip font).
        send(list.toolTips, WM_SETFONT, fontOf(hwnd), 0);
        send(list.toolTips, TTM_SETMAXTIPWIDTH, 0, clientSize(hwnd)[0] || 300);
        return list.toolTips;
    }
    // The tool follows the item under the pointer: an empty rectangle off items, so moving to another item
    // leaves the tool and enters it again (the tip shows anew).
    function trackTip(hwnd, x, y) {
        const list = listOf(hwnd);
        if (!tipsWanted(hwnd)) return;
        const tips = ensureToolTip(hwnd), hit = hitTest(hwnd, x, y);
        const key = hit.index >= 0 ? hit.index + ":" + Math.max(0, hit.subItem) : "";
        if (key === list.tipKey) return;
        list.tipKey = key;
        list.tipItem = hit.index >= 0 ? { index: hit.index, subItem: list.view === LV_VIEW.DETAILS ? Math.max(0, hit.subItem) : 0 } : null;
        let rect = [0, 0, 0, 0];
        if (list.tipItem) {
            const parts = itemParts(hwnd, hit.index);
            if (parts) rect = list.view === LV_VIEW.DETAILS ? parts.box : unionRect(parts.select, parts.label);
        }
        withFrame(frame => send(tips, TTM_NEWTOOLRECTW, 0, toolInfo(hwnd, frame, rect)));
    }
    // Whether the item's (sub-item's) text is cut short where it is drawn.
    function labelTruncated(hwnd, index, subItem, text) {
        const list = listOf(hwnd), parts = itemParts(hwnd, index);
        if (!parts || !text) return false;
        if (list.view === LV_VIEW.DETAILS) {
            const [left, right] = columnSpans(hwnd)[subItem] ?? [0, 0];
            const start = subItem === 0 ? parts.textLeft + list.origin[0] : left + subItemPadding;
            return textWidth(hwnd, text) > right - subItemPadding - start;
        }
        if (list.view === LV_VIEW.ICON) return parts.lines.map(line => line.text).join(" ").length < text.length || parts.lines.some(line => textWidth(hwnd, line.text) > line.width);
        if (list.view === LV_VIEW.TILE) return textWidth(hwnd, text) > parts.textRight - parts.textLeft;
        return textWidth(hwnd, text) > parts.label[2] - parts.textLeft - labelPadding;
    }
    // TTN_GETDISPINFOW from the tip (NMTTDISPINFOW: lpszText at 12). The tip is this host's tooltip class,
    // whose NMTTDISPINFOW starts a whole scratch page (withFrame) that stays its own until the send returns;
    // the text goes 1024 bytes into that page and lpszText points there.
    function tipText(hwnd, at) {
        const list = listOf(hwnd), item = list.tipItem;
        let text = "";
        if (item && validIndex(hwnd, item.index)) {
            const label = itemText(hwnd, item.index, item.subItem), truncated = labelTruncated(hwnd, item.index, item.subItem, label);
            if (list.extended & LVS_EX.INFOTIP) {
                // NMLVGETINFOTIPW: NMHDR, dwFlags, pszText, cchTextMax, iItem, iSubItem, lParam.
                text = withFrame(frame => {
                    writeString(frame + 64, truncated ? label.slice(0, infoTipCapacity - 1) : "");
                    notify(hwnd, LVN_GETINFOTIPW, n => [truncated ? 0 : LVGIT_UNFOLDED, frame + 64, infoTipCapacity, item.index, item.subItem, paramOf(hwnd, item.index)]
                        .forEach((v, i) => view().setInt32(n + 12 + 4 * i, v, true)), 36);
                    return readText(frame + 64, infoTipCapacity - 1);
                });
            } else if (truncated) text = label;
        }
        writeString(at + 1024, text.slice(0, 8192));
        view().setUint32(at + 12, at + 1024, true);
        return 0;
    }

    // ------------------------------------------------------------------ views and styles
    function setExtendedStyle(hwnd, mask, value) {
        const list = listOf(hwnd), previous = list.extended;
        const next = (previous & ~mask) | (value & mask);
        if (next & ~supportedExtendedStyles) throw failList("extended styles 0x" + ((next & ~supportedExtendedStyles) >>> 0).toString(16) + " are not implemented");
        list.extended = next;
        const changed = previous ^ next;
        if (changed & LVS_EX.CHECKBOXES) {
            if (next & LVS_EX.CHECKBOXES) {
                list.checkBoxList = createCheckBoxList(hwnd);
                list.imageLists[LVSIL_STATE] = list.checkBoxList;
                list.sizes = null;
                // Every item shows state image 1 (Wine).
                if (!ownerData(hwnd)) list.items.forEach(item => { item.state = (item.state & ~LVIS_STATEIMAGEMASK) | (1 << 12); });
            } else if (list.checkBoxList && list.imageLists[LVSIL_STATE] === list.checkBoxList) {
                call("comctl32!ImageList_Destroy", list.checkBoxList);
                list.checkBoxList = 0;
                list.imageLists[LVSIL_STATE] = 0;
                list.sizes = null;
            }
        }
        if (changed & LVS_EX.HEADERDRAGDROP && list.header) {
            const headerStyle = style(list.header);
            call("user32!SetWindowLongW", list.header, GWL_STYLE, (next & LVS_EX.HEADERDRAGDROP ? headerStyle | HDS_DRAGDROP : headerStyle & ~HDS_DRAGDROP) >>> 0);
        }
        if (changed & (LVS_EX.TRACKSELECT | LVS_EX.ONECLICKACTIVATE | LVS_EX.TWOCLICKACTIVATE) && !hotTracking(hwnd)) list.hot = -1;
        if (changed & (LVS_EX.INFOTIP | LVS_EX.LABELTIP) && !tipsWanted(hwnd) && list.toolTips) {
            send(list.toolTips, TTM_POP, 0, 0);
            list.tipKey = undefined;
            withFrame(frame => send(list.toolTips, TTM_NEWTOOLRECTW, 0, toolInfo(hwnd, frame, [0, 0, 0, 0])));
        }
        relayout(hwnd);
        return previous;
    }
    function viewChanged(hwnd, previous) {
        const list = listOf(hwnd);
        if (list.view === previous) return;
        if (list.edit) endEdit(hwnd, true);
        list.origin = [0, 0];
        if (list.view !== LV_VIEW.ICON && list.iconSpacing && !list.iconSpacing.explicit) list.iconSpacing = null;
        if (isIconArrangement(list.view)) arrange(hwnd);
        measureOwnerDrawRows(hwnd);
        relayout(hwnd);
    }
    function styleChanged(hwnd, which, at) {
        const list = listOf(hwnd);
        if (which !== GWL_STYLE) return;
        const before = view().getUint32(at, true), after = view().getUint32(at + 4, true), changed = before ^ after;
        if (changed & LVS_TYPEMASK) { const previous = list.view; list.view = after & LVS_TYPEMASK; viewChanged(hwnd, previous); }
        if (changed & LVS_NOSORTHEADER && list.header) {
            const headerStyle = style(list.header);
            call("user32!SetWindowLongW", list.header, GWL_STYLE, (after & LVS_NOSORTHEADER ? headerStyle & ~HDS_BUTTONS : headerStyle | HDS_BUTTONS) >>> 0);
        }
        if (changed & (LVS_ALIGNLEFT | LVS_AUTOARRANGE) && isIconArrangement(list.view)) arrange(hwnd);
        if (changed & LVS_OWNERDRAWFIXED) measureOwnerDrawRows(hwnd);
        relayout(hwnd);
    }
    // LVS_OWNERDRAWFIXED in report view: WM_MEASUREITEM (MEASUREITEMSTRUCT: CtlType, CtlID, itemID, itemWidth,
    // itemHeight, itemData) sets the row height, sent when the font is set (Wine).
    function measureOwnerDrawRows(hwnd) {
        const list = listOf(hwnd), parent = parentOf(hwnd);
        list.measuredHeight = 0;
        if (!(style(hwnd) & LVS_OWNERDRAWFIXED) || list.view !== LV_VIEW.DETAILS || !parent) return;
        const height = rowHeight(hwnd);
        list.measuredHeight = withFrame(frame => {
            [ODT_LISTVIEW, idOf(hwnd), 0, 0, height, 0].forEach((v, i) => view().setInt32(frame + 4 * i, v, true));
            send(parent, WM_MEASUREITEM, idOf(hwnd), frame);
            return Math.max(1, view().getInt32(frame + 16, true));
        });
    }

    // ------------------------------------------------------------------ the window procedure
    function headerNotification(hwnd, at) {
        const data = view(), code = data.getInt32(at + 8, true), index = data.getInt32(at + 12, true);
        switch (code) {
            case HDN_ITEMCLICKW: notifyItem(hwnd, LVN.COLUMNCLICK, -1, index); return 0;
            case HDN_ITEMCHANGEDW: case HDN_ENDTRACKW: case HDN_TRACKW: relayout(hwnd); return 0;
            case HDN_DIVIDERDBLCLICKW: autosize(hwnd, index, false); return 0;
            // The header reorders after HDN_ENDDRAG returns; the list repaints its columns then.
            case HDN_ENDDRAG: listOf(hwnd).layout = null; invalidate(hwnd); return 0;
            case HDN_BEGINDRAG: return (listOf(hwnd).extended & LVS_EX.HEADERDRAGDROP) ? 0 : 1;
        }
        return 0;
    }

    function procedure(hwnd, message, wparam, lparam) {
        hwnd >>>= 0;
        if (message === 0x0081) destroyed.delete(hwnd); // WM_NCCREATE
        else if (destroyed.has(hwnd)) return defWindowProc(hwnd, message, wparam, lparam);
        const list = listOf(hwnd);
        switch (message) {
            case WM_CREATE: {
                const parent = parentOf(hwnd);
                if (parent) send(parent, WM_NOTIFYFORMAT, hwnd, 3);
                list.view = style(hwnd) & LVS_TYPEMASK;
                list.header = withFrame(frame => createWindow(0, writeString(frame, "SysHeader32"), 0,
                    WS_CHILD | HDS_HORZ | HDS_FULLDRAG | (style(hwnd) & LVS_NOSORTHEADER ? 0 : HDS_BUTTONS) |
                    (list.view === LV_VIEW.DETAILS && !(style(hwnd) & LVS_NOCOLUMNHEADER) ? WS_VISIBLE : 0), 0, 0, 0, 0, hwnd, 0, 0, 0)) >>> 0;
                if (!list.header) throw failList("creating the column header failed");
                send(list.header, WM_SETFONT, fontOf(hwnd), 0);
                list.stopObservingMouse = observeMouse(hwnd);
                return 0;
            }
            case WM_ERASEBKGND: return 1;
            case WM_PAINT: return paintWindow(hwnd, hdc => paint(hwnd, hdc));
            case WM_PRINTCLIENT: paint(hwnd, wparam); return 0;
            case WM_SIZE: relayout(hwnd); break;
            case WM_ENABLE: layoutHeader(hwnd); invalidate(hwnd); break;
            case WM_STYLECHANGED: styleChanged(hwnd, wparam | 0, lparam >>> 0); break;
            case WM_SETFONT: {
                list.font = wparam >>> 0; list.metrics = null;
                if (list.header) send(list.header, WM_SETFONT, fontOf(hwnd), lparam);
                measureOwnerDrawRows(hwnd);
                relayout(hwnd);
                return 0;
            }
            case WM_GETFONT: return list.font || list.defaultFont;
            case WM_SETFOCUS: list.focused = true; invalidate(hwnd); notify(hwnd, NM_SETFOCUS); return 0;
            case WM_KILLFOCUS: list.focused = false; invalidate(hwnd); notify(hwnd, NM_KILLFOCUS); return 0;
            case WM_GETDLGCODE: return 0x0001 | 0x0080; // DLGC_WANTARROWS | DLGC_WANTCHARS
            case WM_NOTIFY: {
                const from = view().getUint32(lparam >>> 0, true), code = view().getInt32((lparam >>> 0) + 8, true);
                if (from === list.header) return headerNotification(hwnd, lparam >>> 0);
                if (from === list.toolTips && from && code === TTN_GETDISPINFOW) return tipText(hwnd, lparam >>> 0);
                break;
            }
            case WM_NCDESTROY:
                if (list.defaultFont) call("gdi32!DeleteObject", list.defaultFont);
                if (list.hotFont) call("gdi32!DeleteObject", list.hotFont.handle);
                if (list.checkBoxList) call("comctl32!ImageList_Destroy", list.checkBoxList);
                if (list.ownToolTips && windows.hasWindow?.(list.ownToolTips)) call("user32!DestroyWindow", list.ownToolTips);
                list.stopObservingMouse?.();
                lists.delete(hwnd);
                destroyed.add(hwnd);
                break;
            case WM_TIMER: {
                if (wparam === editStartTimer) {
                    call("user32!KillTimer", hwnd, editStartTimer);
                    const index = list.pendingEdit;
                    list.pendingEdit = -1;
                    if (index >= 0 && validIndex(hwnd, index) && list.focused) editLabel(hwnd, index);
                    return 0;
                }
                if (wparam === editEndTimer) {
                    call("user32!KillTimer", hwnd, editEndTimer);
                    if (list.edit && list.edit.finish !== null) endEdit(hwnd, list.edit.finish);
                    return 0;
                }
                break;
            }
            case WM_LBUTTONDOWN: buttonDown(hwnd, wparam, lparam << 16 >> 16, lparam >> 16); return 0;
            case WM_LBUTTONUP: case WM_MOUSEMOVE: return 0; // seen by observeMouse
            case WM_CAPTURECHANGED:
                // WinForms releases the capture on each WM_MOUSEMOVE (comctl32's drag-detect loop would have taken
                // those moves), so losing it does not end a press or marquee: the release or a move without the
                // button (mouseMove) does.
                return 0;
            case WM_LBUTTONDBLCLK: {
                call("user32!KillTimer", hwnd, editStartTimer);
                list.pendingEdit = -1;
                const x = lparam << 16 >> 16, y = lparam >> 16, hit = hitTest(hwnd, x, y);
                if (hit.group) return 0; // the press already toggled it
                if (!notifyClick(hwnd, NM_DBLCLK, hit, x, y) && hit.index >= 0)
                    notifyItem(hwnd, LVN.ITEMACTIVATE, hit.index, hit.subItem, 0, 0, 0, paramOf(hwnd, hit.index), [x, y], keyFlags());
                return 0;
            }
            case WM_RBUTTONDOWN: {
                if (list.edit) endEdit(hwnd, true);
                if (windows.getFocus?.() !== hwnd) call("user32!SetFocus", hwnd);
                const x = lparam << 16 >> 16, y = lparam >> 16, hit = hitTest(hwnd, x, y);
                if (hit.index >= 0 && !(storedState(hwnd, hit.index) & LVIS_SELECTED)) choose(hwnd, hit.index);
                else if (hit.index < 0 && !(wparam & 0xc)) deselectAll(hwnd);
                if (!notifyClick(hwnd, NM_RCLICK, hit, x, y)) send(hwnd, WM_CONTEXTMENU, hwnd, call("user32!GetMessagePos"));
                return 0;
            }
            case WM_MOUSEHOVER: {
                if (notify(hwnd, NM_HOVER)) return 0;
                if (list.extended & LVS_EX.TRACKSELECT) {
                    const hit = hitTest(hwnd, lparam << 16 >> 16, lparam >> 16);
                    if (hit.index >= 0 && !(storedState(hwnd, hit.index) & LVIS_SELECTED && selectedCount(hwnd) === 1)) {
                        const shift = (wparam & 0x4) !== 0, control = (wparam & 0x8) !== 0;
                        keySelect(hwnd, hit.index, false, shift, control);
                    }
                }
                return 0;
            }
            case WM_MOUSELEAVE: setHot(hwnd, -1); return 0;
            case WM_SETCURSOR: {
                const activation = list.extended & (LVS_EX.ONECLICKACTIVATE | LVS_EX.TWOCLICKACTIVATE);
                if (activation && list.hot >= 0 && (lparam & 0xffff) === 1) { // HTCLIENT
                    call("user32!SetCursor", list.hotCursor || call("user32!LoadCursorW", 0, 32649)); // IDC_HAND
                    return 1;
                }
                break;
            }
            case WM_MOUSEWHEEL: {
                const notches = (wparam >> 16) / 120, layout = layoutOf(hwnd), [lineX, lineY] = lineSize(hwnd);
                if (layout.view === LV_VIEW.LIST) scrollTo(hwnd, list.origin[0] - Math.trunc(notches) * lineX, 0);
                else scrollTo(hwnd, list.origin[0], list.origin[1] - Math.trunc(notches * 3) * lineY);
                return 0;
            }
            case WM_VSCROLL: case WM_HSCROLL: {
                const vertical = message === WM_VSCROLL, code = wparam & 0xffff, layout = layoutOf(hwnd);
                const [width] = clientSize(hwnd), [, areaHeight] = itemArea(hwnd), [lineX, lineY] = lineSize(hwnd);
                const line = vertical ? lineY : lineX, page = vertical ? areaHeight : width, unit = vertical
                    ? (layout.view === LV_VIEW.DETAILS && !layout.order ? layout.cell[1] : 1) : (layout.view === LV_VIEW.LIST ? layout.cell[0] : 1);
                const now = list.origin[vertical ? 1 : 0];
                const pageStep = unit > 1 ? Math.max(unit, Math.floor(page / unit) * unit) : page;
                const target = { 0: now - line, 1: now + line, 2: now - pageStep, 3: now + pageStep, 4: (wparam >>> 16) * unit,
                    5: (wparam >>> 16) * unit, 6: 0, 7: 0x7fffffff }[code];
                if (target === undefined || !line && vertical) return 0;
                if (vertical) scrollTo(hwnd, list.origin[0], target); else scrollTo(hwnd, target, list.origin[1]);
                return 0;
            }
            case WM_KEYDOWN: keyDown(hwnd, wparam & 0xffff); return 0;
            case WM_CHAR: typeAhead(hwnd, wparam & 0xffff); return 0;

            case LVM.GETHEADER: return list.header;
            case LVM.GETITEMCOUNT: return countOf(hwnd);
            case LVM.INSERTITEMW: return insertItem(hwnd, lparam >>> 0);
            case LVM.SETITEMW: return setItem(hwnd, lparam >>> 0);
            case LVM.GETITEMW: return getItem(hwnd, lparam >>> 0);
            case LVM.SETITEMTEXTW: {
                // Only the LVITEMW's iSubItem and pszText count (the caller's structure is left as it is).
                const at = lparam >>> 0, index = wparam | 0, subItem = view().getInt32(at + 8, true);
                if (!validIndex(hwnd, index) || subItem < 0 || subItem >= Math.max(1, list.columns.length)) return 0;
                if (ownerData(hwnd)) return 0;
                setItemText(hwnd, index, subItem, textOrCallback(view().getUint32(at + 20, true)));
                if (list.view === LV_VIEW.DETAILS) invalidate(hwnd); else relayout(hwnd);
                return 1;
            }
            case LVM.GETITEMTEXTW: {
                const at = lparam >>> 0, index = wparam | 0;
                if (!validIndex(hwnd, index)) return 0;
                const text = itemText(hwnd, index, view().getInt32(at + 8, true));
                const buffer = view().getUint32(at + 20, true), capacity = view().getInt32(at + 24, true);
                if (!buffer || capacity <= 0) return 0;
                writeString(buffer, text.slice(0, capacity - 1));
                return Math.min(text.length, capacity - 1);
            }
            case LVM.DELETEITEM: return deleteItem(hwnd, wparam | 0);
            case LVM.DELETEALLITEMS: return deleteAllItems(hwnd);
            case LVM.SETITEMSTATE: {
                const at = lparam >>> 0, state = view().getUint32(at + 12, true), mask = view().getUint32(at + 16, true);
                if ((wparam | 0) === -1) return setAllStates(hwnd, state, mask);
                return setState(hwnd, wparam | 0, state, mask) ? 1 : 0;
            }
            case LVM.GETITEMSTATE: {
                const index = wparam | 0;
                if (!validIndex(hwnd, index)) return 0;
                return (lparam & parentStates(hwnd) ? itemDisplay(hwnd, index).state : storedState(hwnd, index)) & lparam;
            }
            case LVM.GETSELECTEDCOUNT: return selectedCount(hwnd);
            case LVM.GETNEXTITEM: return getNextItem(hwnd, wparam | 0, lparam & 0xffff);
            case LVM.FINDITEMW: return findItem(hwnd, wparam | 0, lparam >>> 0);
            case LVM.SETSELECTIONMARK: { const previous = list.selectionMark; list.selectionMark = lparam | 0; return previous; }
            case LVM.GETSELECTIONMARK: return list.selectionMark;
            case LVM.INSERTCOLUMNW: {
                const index = Math.min(Math.max(wparam | 0, 0), list.columns.length), at = lparam >>> 0;
                const mask = view().getUint32(at, true);
                list.columns.splice(index, 0, { text: mask & LVCF_TEXT ? plainText(view().getUint32(at + 12, true), "column") : "",
                    format: mask & LVCF_FMT ? view().getInt32(at + 4, true) : 0, image: mask & LVCF_IMAGE ? view().getInt32(at + 24, true) : -1 });
                if (index > 0) list.items.forEach(item => { item.subItems.splice(index, 0, undefined); item.subImages.splice(index, 0, undefined); });
                withFrame(frame => header(hwnd, HDM_INSERTITEMW, index, columnToHeader(hwnd, at, frame)));
                relayout(hwnd);
                return index;
            }
            case LVM.SETCOLUMNW: {
                const index = wparam | 0, at = lparam >>> 0, column = list.columns[index];
                if (!column) return 0;
                const mask = view().getUint32(at, true);
                if (mask & LVCF_TEXT) column.text = plainText(view().getUint32(at + 12, true), "column");
                if (mask & LVCF_FMT) column.format = view().getInt32(at + 4, true);
                if (mask & LVCF_IMAGE) column.image = view().getInt32(at + 24, true);
                withFrame(frame => header(hwnd, HDM_SETITEMW, index, columnToHeader(hwnd, at, frame)));
                relayout(hwnd);
                return 1;
            }
            case LVM.GETCOLUMNW: {
                const index = wparam | 0, at = lparam >>> 0, column = list.columns[index];
                if (!column) return 0;
                const mask = view().getUint32(at, true);
                if (mask & LVCF_FMT) view().setInt32(at + 4, column.format, true);
                if (mask & LVCF_WIDTH) view().setInt32(at + 8, columnWidth(hwnd, index), true);
                if (mask & LVCF_TEXT) { const buffer = view().getUint32(at + 12, true), capacity = view().getInt32(at + 16, true); if (buffer && capacity > 0) writeString(buffer, column.text.slice(0, capacity - 1)); }
                if (mask & LVCF_SUBITEM) view().setInt32(at + 20, index, true);
                if (mask & LVCF_IMAGE) view().setInt32(at + 24, column.image, true);
                if (mask & LVCF_ORDER) view().setInt32(at + 28, columnOrder(hwnd).indexOf(index), true);
                return 1;
            }
            case LVM.DELETECOLUMN: {
                const index = wparam | 0;
                if (!list.columns[index]) return 0;
                list.columns.splice(index, 1);
                list.items.forEach(item => {
                    if (index === 0) { item.text = item.subItems[1] ?? ""; item.subItems.splice(1, 1); item.subImages.splice(1, 1); }
                    else { item.subItems.splice(index, 1); item.subImages.splice(index, 1); }
                });
                header(hwnd, HDM_DELETEITEM, index, 0);
                relayout(hwnd);
                return 1;
            }
            case LVM.GETCOLUMNWIDTH: {
                if (list.view === LV_VIEW.LIST) return (wparam | 0) === 0 ? cellSize(hwnd, LV_VIEW.LIST)[0] : 0;
                if (list.view !== LV_VIEW.DETAILS) return 0;
                return columnWidth(hwnd, wparam | 0);
            }
            case LVM.SETCOLUMNWIDTH: {
                const index = wparam | 0, width = lparam << 16 >> 16;
                if (list.view === LV_VIEW.LIST) {
                    // List view: column 0 sets every column's width (the autosizes measure the labels).
                    if (index !== 0) return 0;
                    list.listColumnWidth = 0;
                    list.listColumnWidth = width === -1 || width === -2 ? cellSize(hwnd, LV_VIEW.LIST)[0] : Math.max(1, width);
                    relayout(hwnd);
                    return 1;
                }
                // Wine: only report and list views set column widths.
                if (list.view !== LV_VIEW.DETAILS || !list.columns[index]) return 0;
                if (width === -1 || width === -2) return autosize(hwnd, index, width === -2);
                setColumnWidth(hwnd, index, width);
                return 1;
            }
            case LVM.GETCOLUMNORDERARRAY: return header(hwnd, HDM_GETORDERARRAY, wparam, lparam);
            case LVM.SETCOLUMNORDERARRAY: { const result = header(hwnd, HDM_SETORDERARRAY, wparam, lparam); relayout(hwnd); return result; }
            case LVM.GETITEMRECT: {
                const at = lparam >>> 0, index = wparam | 0;
                if (!validIndex(hwnd, index)) return 0;
                const rect = itemRect(hwnd, index, view().getInt32(at, true));
                if (!rect) return 0;
                writeRect(at, rect);
                return 1;
            }
            case LVM.GETSUBITEMRECT: {
                const at = lparam >>> 0, subItem = view().getInt32(at + 4, true), kind = view().getInt32(at, true), index = wparam | 0;
                if (!validIndex(hwnd, index) || subItem < 0 || subItem >= Math.max(1, list.columns.length)) return 0;
                if (subItem === 0) { writeRect(at, itemRect(hwnd, index, kind === LVIR_BOUNDS ? LVIR_BOUNDS : kind)); return 1; }
                if (list.view !== LV_VIEW.DETAILS) return 0;
                const parts = itemParts(hwnd, index);
                if (!parts) return 0;
                const [left, right] = columnSpans(hwnd)[subItem];
                let rect = [left - list.origin[0], parts.box[1], right - list.origin[0], parts.box[3]];
                if (kind === LVIR_ICON) rect = [rect[0], rect[1], rect[0] + (list.imageLists[LVSIL_SMALL] ? imageSizes(hwnd).small[0] : 0), rect[3]];
                writeRect(at, rect);
                return 1;
            }
            case LVM.HITTEST: case LVM.SUBITEMHITTEST: {
                const at = lparam >>> 0, subItems = message === LVM.SUBITEMHITTEST;
                const { index, subItem, flags } = hitTest(hwnd, view().getInt32(at, true), view().getInt32(at + 4, true), !subItems);
                view().setUint32(at + 8, flags, true);
                view().setInt32(at + 12, index, true);
                if (subItems) view().setInt32(at + 16, index >= 0 ? Math.max(0, subItem) : -1, true);
                return index;
            }
            case LVM.ENSUREVISIBLE: if (!validIndex(hwnd, wparam | 0)) return 0; ensureVisible(hwnd, wparam | 0, lparam !== 0); return 1;
            case LVM.SCROLL: {
                const layout = layoutOf(hwnd), rows = layout.view === LV_VIEW.DETAILS && !layout.order;
                const dy = rows ? Math.trunc((lparam | 0) / layout.cell[1]) * layout.cell[1] : lparam | 0;
                const dx = layout.view === LV_VIEW.LIST ? Math.trunc((wparam | 0) / layout.cell[0]) * layout.cell[0] : wparam | 0;
                scrollTo(hwnd, list.origin[0] + dx, list.origin[1] + dy);
                return 1;
            }
            case LVM.REDRAWITEMS: case LVM.UPDATE: if (style(hwnd) & LVS_AUTOARRANGE && isIconArrangement(list.view)) list.layout = null; relayout(hwnd); return 1;
            case LVM.ARRANGE: {
                if (!isIconArrangement(list.view)) return 0;
                if ((wparam | 0) === 5) snapToGrid(hwnd); // LVA_SNAPTOGRID
                else arrange(hwnd);
                relayout(hwnd);
                return 1;
            }
            case LVM.GETTOPINDEX: {
                const layout = layoutOf(hwnd);
                if (layout.view === LV_VIEW.DETAILS) return layout.order ? (visibleItems(hwnd)[0] ?? 0) : Math.floor(list.origin[1] / layout.cell[1]);
                if (layout.view === LV_VIEW.LIST) return Math.floor(list.origin[0] / layout.cell[0]) * layout.perColumn;
                return 0;
            }
            case LVM.GETCOUNTPERPAGE: {
                const layout = layoutOf(hwnd), [width] = clientSize(hwnd), [, areaHeight] = itemArea(hwnd);
                if (layout.view === LV_VIEW.DETAILS) return Math.max(1, Math.floor(areaHeight / layout.cell[1]));
                if (layout.view === LV_VIEW.LIST) return layout.perColumn * Math.max(1, Math.floor(width / layout.cell[0]));
                return countOf(hwnd);
            }
            case LVM.GETORIGIN: {
                if (!lparam || !isIconArrangement(list.view)) return 0;
                // Wine: the view origin as LISTVIEW_GetOrigin keeps it, the negated scroll position (TO RECORD).
                view().setInt32(lparam >>> 0, -list.origin[0], true);
                view().setInt32((lparam >>> 0) + 4, -list.origin[1], true);
                return 1;
            }
            case LVM.GETVIEWRECT: {
                const layout = layoutOf(hwnd);
                writeRect(lparam >>> 0, [-list.origin[0], list.headerHeight - list.origin[1], layout.bounds[0] - list.origin[0], layout.bounds[1] - list.origin[1] + list.headerHeight]);
                return 1;
            }
            case LVM.GETITEMPOSITION: {
                const index = wparam | 0;
                if (!validIndex(hwnd, index) || !lparam) return 0;
                const parts = itemParts(hwnd, index);
                const point = !parts ? [0, 0] : list.view === LV_VIEW.ICON ? parts.image : list.view === LV_VIEW.DETAILS ? [parts.box[0] + reportMargin, parts.box[1]] : [parts.box[0], parts.box[1]];
                view().setInt32(lparam >>> 0, point[0], true);
                view().setInt32((lparam >>> 0) + 4, point[1], true);
                return 1;
            }
            case LVM.SETITEMPOSITION: case LVM.SETITEMPOSITION32: {
                const index = wparam | 0;
                const point = message === LVM.SETITEMPOSITION ? [lparam << 16 >> 16, lparam >> 16] : [view().getInt32(lparam >>> 0, true), view().getInt32((lparam >>> 0) + 4, true)];
                return setItemPosition(hwnd, index, point);
            }
            case LVM.GETEDITCONTROL: return list.edit?.hwnd ?? 0;
            case LVM.EDITLABELW: return editLabel(hwnd, wparam | 0);
            case LVM.CANCELEDITLABEL: if (list.edit) endEdit(hwnd, false); return 1;
            case LVM.SETBKCOLOR: list.bkColor = lparam >>> 0; invalidate(hwnd); return 1;
            case LVM.GETBKCOLOR: return list.bkColor;
            case LVM.SETTEXTCOLOR: list.textColor = lparam >>> 0; invalidate(hwnd); return 1;
            case LVM.GETTEXTCOLOR: return list.textColor;
            case LVM.SETTEXTBKCOLOR: list.textBkColor = lparam >>> 0; invalidate(hwnd); return 1;
            case LVM.GETTEXTBKCOLOR: return list.textBkColor;
            case LVM.SETIMAGELIST: {
                const kind = wparam | 0;
                if (kind < 0 || kind > 3) return 0;
                return setImageList(hwnd, kind, lparam >>> 0);
            }
            case LVM.GETIMAGELIST: return list.imageLists[wparam | 0] ?? 0;
            case LVM.SETCALLBACKMASK: {
                if (lparam & LVIS_OVERLAYMASK) throw failList("callback overlay states are not implemented");
                list.callbackMask = lparam >>> 0;
                invalidate(hwnd);
                return 1;
            }
            case LVM.GETCALLBACKMASK: return list.callbackMask;
            case LVM.SETITEMCOUNT: return setItemCount(hwnd, wparam | 0, lparam >>> 0);
            case LVM.SETEXTENDEDLISTVIEWSTYLE: return setExtendedStyle(hwnd, (wparam >>> 0) || 0xffffffff, lparam >>> 0);
            case LVM.GETEXTENDEDLISTVIEWSTYLE: return list.extended;
            case LVM.GETSTRINGWIDTHW: return textWidth(hwnd, plainText(lparam >>> 0, "LVM_GETSTRINGWIDTHW"));
            case LVM.SETHOTITEM: { const previous = list.hot; list.hot = validIndex(hwnd, wparam | 0) ? wparam | 0 : -1; invalidate(hwnd); return previous; }
            case LVM.GETHOTITEM: return list.hot;
            case LVM.SETHOTCURSOR: { const previous = list.hotCursor; list.hotCursor = lparam >>> 0; return previous; }
            case LVM.GETHOTCURSOR: return list.hotCursor || call("user32!LoadCursorW", 0, 32649);
            case LVM.SETHOVERTIME: { const previous = list.hoverTime; list.hoverTime = lparam | 0; return previous; }
            case LVM.GETHOVERTIME: return list.hoverTime;
            case LVM.SETTOOLTIPS: { const previous = list.toolTips; list.toolTips = wparam >>> 0; list.tipKey = undefined; return previous; }
            case LVM.GETTOOLTIPS: return list.toolTips;
            case LVM.SETSELECTEDCOLUMN: list.selectedColumn = wparam | 0; invalidate(hwnd); return 0;
            case LVM.GETSELECTEDCOLUMN: return list.selectedColumn;
            case LVM.SETVIEW: {
                const next = wparam | 0;
                if (next < 0 || next > LV_VIEW.TILE) return -1;
                const previous = list.view;
                if (next === previous) return 1;
                if (next !== LV_VIEW.TILE) call("user32!SetWindowLongW", hwnd, GWL_STYLE, ((style(hwnd) & ~LVS_TYPEMASK) | next) >>> 0);
                if (list.view !== next) { list.view = next; viewChanged(hwnd, previous); }
                return 1;
            }
            case LVM.GETVIEW: return list.view;
            case LVM.SETICONSPACING: {
                const previous = iconSpacing(hwnd), cx = lparam << 16 >> 16, cy = lparam >> 16;
                if (cx === -1 && cy === -1) list.iconSpacing = null;
                else list.iconSpacing = { explicit: true, size: [cx > 0 ? cx : previous[0], cy > 0 ? cy : previous[1]] };
                if (list.view === LV_VIEW.ICON) { if (style(hwnd) & LVS_AUTOARRANGE) arrange(hwnd); relayout(hwnd); }
                return pack(previous[0], previous[1]);
            }
            case LVM.GETITEMSPACING: {
                // wParam TRUE: the small-icon view's cell (TO RECORD), else the icon spacing.
                const size = wparam ? cellSize(hwnd, LV_VIEW.SMALLICON) : iconSpacing(hwnd);
                return pack(size[0], size[1]);
            }
            case LVM.GETISEARCHSTRINGW: {
                const live = Date.now() - list.search.time < searchDelay ? list.search.text : "";
                if (lparam) writeString(lparam >>> 0, live);
                return live.length;
            }
            case LVM.SORTITEMS: return sortItems(hwnd, wparam | 0, lparam, false);
            case LVM.SORTITEMSEX: return sortItems(hwnd, wparam | 0, lparam, true);
            case LVM.APPROXIMATEVIEWRECT: {
                const count = (wparam | 0) < 0 ? countOf(hwnd) : wparam | 0, layout = layoutOf(hwnd), [cx, cy] = layout.cell;
                if (list.view === LV_VIEW.DETAILS) return pack(cx, count * cy + list.headerHeight);
                if (list.view === LV_VIEW.LIST) { const rows = Math.max(1, layout.perColumn); return pack(Math.ceil(count / rows) * cx, Math.min(count, rows) * cy); }
                const perRow = Math.max(1, layout.perRow);
                return pack(Math.min(count, perRow) * cx, Math.ceil(count / perRow) * cy);
            }
            case LVM.SETBKIMAGEW: {
                const flags = view().getUint32(lparam >>> 0, true);
                if ((flags & 0x3) === 0) { list.backgroundImage = null; invalidate(hwnd); return 1; } // LVBKIF_SOURCE_NONE
                throw failList("background images (LVM_SETBKIMAGEW with source 0x" + (flags & 0x3).toString(16) + ") are not implemented");
            }
            case LVM.GETBKIMAGEW: view().setUint32(lparam >>> 0, 0, true); return 1;
            case LVM.SETWORKAREAS: if (wparam | 0) throw failList("work areas (LVM_SETWORKAREAS) are not implemented"); return 0;
            case LVM.GETNUMBEROFWORKAREAS: if (lparam) view().setUint32(lparam >>> 0, 0, true); return 1;
            case LVM.GETWORKAREAS: return 0;
            case LVM.CREATEDRAGIMAGE: throw failList("drag images (LVM_CREATEDRAGIMAGE) are not implemented");
            case LVM.SETINFOTIP: throw failList("info tips (LVM_SETINFOTIP) are not implemented");

            // ---- groups
            case LVM.ENABLEGROUPVIEW: {
                const enable = wparam !== 0;
                if (ownerData(hwnd)) return -1;
                if (enable === list.groupView) return 0;
                list.groupView = enable;
                list.origin = [0, 0];
                relayout(hwnd);
                return 1;
            }
            case LVM.ISGROUPVIEWENABLED: return list.groupView ? 1 : 0;
            case LVM.INSERTGROUP: return insertGroup(hwnd, wparam | 0, lparam >>> 0);
            case LVM.SETGROUPINFO: {
                const group = groupById(hwnd, wparam | 0);
                if (!group) return -1;
                readGroup(lparam >>> 0, group);
                relayout(hwnd);
                return group.id;
            }
            case LVM.GETGROUPINFO: { const group = groupById(hwnd, wparam | 0); if (!group) return -1; writeGroup(hwnd, lparam >>> 0, group); return group.id; }
            case LVM.GETGROUPINFOBYINDEX: { const group = list.groups[wparam | 0]; if (!group) return 0; writeGroup(hwnd, lparam >>> 0, group); return 1; }
            case LVM.REMOVEGROUP: {
                const index = list.groups.findIndex(group => group.id === (wparam | 0));
                if (index < 0) return -1;
                list.groups.splice(index, 1);
                relayout(hwnd);
                return index;
            }
            case LVM.REMOVEALLGROUPS: list.groups = []; relayout(hwnd); return 0;
            case LVM.HASGROUP: return groupById(hwnd, wparam | 0) ? 1 : 0;
            case LVM.GETGROUPCOUNT: return list.groups.length;
            case LVM.MOVEGROUP: {
                const index = list.groups.findIndex(group => group.id === (wparam | 0));
                if (index < 0) return -1;
                const [group] = list.groups.splice(index, 1);
                list.groups.splice(Math.min(Math.max(lparam | 0, 0), list.groups.length), 0, group);
                relayout(hwnd);
                return 1;
            }
            case LVM.MOVEITEMTOGROUP: {
                const index = wparam | 0;
                if (!validIndex(hwnd, index) || ownerData(hwnd)) return 0;
                list.items[index].groupId = lparam | 0;
                relayout(hwnd);
                return 1;
            }
            case LVM.GETGROUPSTATE: { const group = groupById(hwnd, wparam | 0); return group ? group.state & lparam : 0; }
            case LVM.GETFOCUSEDGROUP: return -1;
            case LVM.GETGROUPRECT: {
                const at = lparam >>> 0, rect = groupRect(hwnd, wparam | 0, view().getInt32(at + 4, true));
                if (!rect) return 0;
                writeRect(at, rect);
                return 1;
            }
            case LVM.SETGROUPMETRICS: {
                // LVGROUPMETRICS: cbSize, mask (LVGMF_BORDERSIZE 1, BORDERCOLOR 2, TEXTCOLOR 4), Left, Top, Right,
                // Bottom, crLeft, crTop, crRight, crBottom, crHeader, crFooter. Documented as not implemented by
                // comctl32 itself; kept so LVM_GETGROUPMETRICS answers them.
                const at = lparam >>> 0;
                list.groupMetrics = Array.from({ length: 12 }, (_, i) => view().getInt32(at + 4 * i, true));
                return 0;
            }
            case LVM.GETGROUPMETRICS: {
                const at = lparam >>> 0, kept = list.groupMetrics;
                for (let i = 2; i < 12; i++) view().setInt32(at + 4 * i, kept ? kept[i] : 0, true);
                return 0;
            }
            case LVM.SORTGROUPS: case LVM.INSERTGROUPSORTED:
                throw failList("sorting groups (LVM_SORTGROUPS, LVM_INSERTGROUPSORTED) is not implemented");

            // ---- tiles
            case LVM.SETTILEVIEWINFO: {
                // LVTILEVIEWINFO: cbSize, dwMask (TILESIZE 1, COLUMNS 2, LABELMARGIN 4), dwFlags, sizeTile, cLines,
                // rcLabelMargin.
                const at = lparam >>> 0, data = view(), mask = data.getUint32(at + 4, true);
                if (mask & 0x1) { list.tile.flags = data.getUint32(at + 8, true); list.tile.size = [data.getInt32(at + 12, true), data.getInt32(at + 16, true)]; }
                if (mask & 0x2) list.tile.lines = Math.max(0, data.getInt32(at + 20, true));
                if (mask & 0x4) list.tile.margin = [24, 28, 32, 36].map(o => data.getInt32(at + o, true));
                if (data.getUint32(at + 8, true) & 0x4) throw failList("LVTVIF_EXTENDED tiles are not implemented");
                relayout(hwnd);
                return 1;
            }
            case LVM.GETTILEVIEWINFO: {
                const at = lparam >>> 0, data = view(), tile = list.tile;
                [tile.flags, ...tile.size, tile.lines, ...tile.margin].forEach((v, i) => data.setInt32(at + 8 + 4 * i, v, true));
                return 1;
            }
            case LVM.SETTILEINFO: {
                // LVTILEINFO: cbSize, iItem, cColumns, puColumns, piColFmt.
                const at = lparam >>> 0, data = view(), index = data.getInt32(at + 4, true), count = data.getInt32(at + 8, true), pointer = data.getUint32(at + 12, true);
                if (!validIndex(hwnd, index) || ownerData(hwnd)) return 0;
                if (count === I_COLUMNSCALLBACK) throw failList("tile column callbacks (I_COLUMNSCALLBACK) are not implemented");
                list.items[index].columns = Array.from({ length: Math.max(0, count) }, (_, i) => view().getUint32(pointer + 4 * i, true));
                relayout(hwnd);
                return 1;
            }
            case LVM.GETTILEINFO: {
                const at = lparam >>> 0, data = view(), index = data.getInt32(at + 4, true);
                if (!validIndex(hwnd, index) || ownerData(hwnd)) return 0;
                const columns = list.items[index].columns, capacity = data.getInt32(at + 8, true), pointer = data.getUint32(at + 12, true);
                const count = Math.min(capacity, columns.length);
                for (let i = 0; i < count && pointer; i++) view().setUint32(pointer + 4 * i, columns[i], true);
                view().setInt32(at + 8, count, true);
                return 1;
            }

            // ---- the insertion mark
            case LVM.SETINSERTMARK: {
                // LVINSERTMARK: cbSize, dwFlags (LVIM_AFTER 1), iItem, dwReserved.
                const at = lparam >>> 0;
                list.insertMark = { index: view().getInt32(at + 8, true), after: (view().getUint32(at + 4, true) & 0x1) !== 0 };
                invalidate(hwnd);
                return 1;
            }
            case LVM.GETINSERTMARK: {
                const at = lparam >>> 0;
                view().setUint32(at + 4, list.insertMark.after ? 1 : 0, true);
                view().setInt32(at + 8, list.insertMark.index, true);
                return 1;
            }
            case LVM.INSERTMARKHITTEST: {
                // The item nearest the point; LVIM_AFTER when the point is past its cell's middle.
                const point = [view().getInt32(wparam >>> 0, true), view().getInt32((wparam >>> 0) + 4, true)], at = lparam >>> 0;
                let best = -1, after = false, bestDistance = Infinity;
                for (const index of visibleItems(hwnd)) {
                    const parts = itemParts(hwnd, index);
                    if (!parts) continue;
                    const middle = [(parts.box[0] + parts.box[2]) / 2, (parts.box[1] + parts.box[3]) / 2];
                    const distance = (middle[0] - point[0]) ** 2 + (middle[1] - point[1]) ** 2;
                    if (distance < bestDistance) { bestDistance = distance; best = index; after = list.view === LV_VIEW.DETAILS ? point[1] > middle[1] : point[0] > middle[0]; }
                }
                view().setUint32(at + 4, after ? 1 : 0, true);
                view().setInt32(at + 8, best, true);
                return best >= 0 ? 1 : 0;
            }
            case LVM.GETINSERTMARKRECT: { const rect = insertMarkRect(hwnd); if (!rect) return 0; writeRect(lparam >>> 0, rect); return 1; }
            case LVM.SETINSERTMARKCOLOR: { const previous = list.insertMarkColor; list.insertMarkColor = lparam >>> 0; invalidate(hwnd); return previous; }
            case LVM.GETINSERTMARKCOLOR: return list.insertMarkColor;
            case LVM.SETOUTLINECOLOR: { const previous = list.outlineColor; list.outlineColor = lparam >>> 0; return previous; }
            case LVM.GETOUTLINECOLOR: return list.outlineColor;
            case LVM.ISITEMVISIBLE: {
                const index = wparam | 0;
                if (!validIndex(hwnd, index)) return 0;
                return visibleItems(hwnd).includes(index) ? 1 : 0;
            }
            case LVM.MAPINDEXTOID: case LVM.MAPIDTOINDEX: throw failList("item ids (LVM_MAPINDEXTOID, LVM_MAPIDTOINDEX) are not implemented");
            case CCM_SETUNICODEFORMAT: case CCM_GETUNICODEFORMAT: return 1;
            case CCM_SETVERSION: case CCM_GETVERSION: return 6;
        }
        if (message >= 0x1000 && message < 0x1100) throw failList("LVM message 0x" + message.toString(16) + " is not implemented");
        return defWindowProc(hwnd, message, wparam, lparam);
    }
    // LVM_SETITEMPOSITION(32): icon and small icon views; the point is the icon's top left in icon view (Wine);
    // (-1, -1) takes the next free cell; LVS_EX_SNAPTOGRID snaps to the nearest cell; LVS_AUTOARRANGE
    // re-arranges, so the position does not last.
    function setItemPosition(hwnd, index, point) {
        const list = listOf(hwnd);
        if (!validIndex(hwnd, index) || ownerData(hwnd) || !isIconArrangement(list.view)) return 0;
        const [cx, cy] = cellSize(hwnd, list.view), sizes = imageSizes(hwnd);
        let [x, y] = point;
        if (x === -1 && y === -1) [x, y] = nextCellPosition(hwnd);
        else {
            x += list.origin[0]; y += list.origin[1];
            if (list.view === LV_VIEW.ICON) { x -= Math.floor((cx - sizes.normal[0]) / 2); y -= iconImageTop; }
            if (list.extended & LVS_EX.SNAPTOGRID) { x = Math.max(0, Math.round(x / cx)) * cx; y = Math.max(0, Math.round(y / cy)) * cy; }
        }
        list.items[index].position = [x, y];
        relayout(hwnd);
        return 1;
    }
    // LVA_SNAPTOGRID: every kept position to its nearest cell.
    function snapToGrid(hwnd) {
        const list = listOf(hwnd), [cx, cy] = cellSize(hwnd, list.view);
        for (const item of list.items) if (item.position) item.position = [Math.max(0, Math.round(item.position[0] / cx)) * cx, Math.max(0, Math.round(item.position[1] / cy)) * cy];
        list.layout = null;
    }

    // Class fields (Wine's, TO RECORD): CS_GLOBALCLASS | CS_DBLCLKS, one pointer of window extra bytes, the arrow cursor.
    return { name: "SysListView32", style: 0x4000 | 0x0008, extraBytes: 4, cursor, procedure };
}
