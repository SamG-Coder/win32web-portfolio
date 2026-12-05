import fontMargins from "./edit-font-margins.json" with { type: "json" };

// The EDIT system class for the browser host (lane C3 of #329, decision 0167, Stage 521): a single-line
// edit as WinForms' TextBox creates it inside the Common Controls 6 context, on lane D2's system-class
// seam (system-classes.mjs registers it beside BUTTON and STATIC). richedit-class.mjs builds RICHEDIT50W on
// this engine (see `variant` below).
//
// Measured on Windows 11 x86 (Stage 521: hidden edits under a hidden form, and a shown one on a private
// desktop, subclassed so the edit's own messages are logged):
// - Class: CS_GLOBALCLASS | CS_PARENTDC | CS_DBLCLKS (0x4088), four window-extra bytes, the I-beam
//   cursor, no background brush.
// - Creation with text sends the parent EN_UPDATE then EN_CHANGE (without text, nothing), then (as BUTTON
//   does) WM_NOTIFYFORMAT and WM_QUERYUISTATE. ES_PASSWORD starts with the password character U+25CF.
// - Every text change (WM_SETTEXT, EM_REPLACESEL, EM_UNDO, typing, deletion) sends EN_UPDATE, then, for
//   a visible edit, redraws at once through its own DC (WM_CTLCOLOREDIT), then EN_CHANGE. An insertion
//   past the limit (30000 by default; EM_SETLIMITTEXT 0 means 0x7FFFFFFE) sends EN_MAXTEXT instead.
// - WM_SETTEXT selects nothing at 0, clears the modified flag and the undo buffer. EM_REPLACESEL leaves
//   the caret after the new text; with wParam TRUE it can be undone. EM_UNDO restores the replaced text,
//   selected, and the undo then redoes.
// - EM_SETSEL orders its ends; -1 as the start keeps the caret and drops the selection, -1 as the end
//   means the end of the text.
// - EM_SETREADONLY and EM_SETPASSWORDCHAR change the style through SetWindowLong, so the edit receives
//   WM_STYLECHANGING and WM_STYLECHANGED.
// - Layout: the text line starts 1 pixel in from a WS_EX_CLIENTEDGE edit's client edge horizontally, and
//   1 pixel down when the client is at least the line height plus 2 high, then the left margin. WM_SETFONT
//   sets the font's margins (edit-font-margins.json, recorded per font by tools/EditFontMargins);
//   EM_SETMARGINS sets either margin, EC_USEFONTINFO (0xFFFF) meaning the font's. EM_POSFROMCHAR reports
//   the character's x and y 0, and -1 at or past the end; EM_CHARFROMPOS the nearest character
//   boundary, and -1 outside the client area.
// - WM_SETFOCUS redraws through a buffer (WM_CTLCOLOREDIT), creates and shows the caret at the caret's character, and
//   sends EN_SETFOCUS; WM_KILLFOCUS sends EN_KILLFOCUS, destroys the caret and invalidates a shown edit's client
//   (Stage 632). Both answer 1.
// - Painting fills the client area with the parent's WM_CTLCOLOREDIT brush, or WM_CTLCOLORSTATIC's for a
//   read-only or disabled edit, then draws the text with the DC's colours (COLOR_GRAYTEXT when
//   disabled) and the selection in COLOR_HIGHLIGHT and COLOR_HIGHLIGHTTEXT (COLOR_GRAYTEXT when disabled)
//   when focused or ES_NOHIDESEL. The default COLOR_WINDOW brush is drawn as an opaque theme fill.
//   WM_ERASEBKGND draws nothing and answers 1. A focused edit's WM_PAINT then redraws its line as WM_SETFOCUS
//   does (Stage 631).
// - WM_NCPAINT of the themed WS_EX_CLIENTEDGE border: WM_CTLCOLOREDIT, the parent's background
//   (DrawThemeParentBackground), WM_CTLCOLORSTATIC, then the EDIT theme's EP_EDITBORDER_NOSCROLL part over
//   the window rectangle. It answers 1.
// Win32Web, TO RECORD (Microsoft's edit control reference, and Wine's edit.c where it is silent; not yet measured):
// - Multiline (ES_MULTILINE): the text breaks into lines at CR LF (and a lone CR or LF); without
//   ES_AUTOHSCROLL or WS_HSCROLL each line wraps at the format rectangle's width after the last space that
//   fits (trailing spaces stay on their line; a word wider than the line breaks between characters). The
//   format rectangle is as for one line, its bottom cut to the whole lines that fit. The first visible
//   line scrolls (EM_LINESCROLL, EM_SCROLL, WM_VSCROLL, the wheel's SPI_GETWHEELSCROLLLINES lines per notch);
//   WS_VSCROLL / WS_HSCROLL bars get SIF_RANGE | SIF_PAGE | SIF_POS | SIF_DISABLENOSCROLL: lines 0 to
//   count - 1, a page of the visible lines; pixels 0 to the widest line - 1, a page of the format width.
//   Scroll bars and the wheel send EN_VSCROLL / EN_HSCROLL first.
// - Measuring: a character's advance is GetTextExtentPoint32W's, plus the kerning pair with the next character
//   (DrawTextW of the pair less both advances), so a boundary is where DrawTextW's kerned run puts it (recorded:
//   "Te" is a pixel tighter). Without WM_SETFONT the edit measures and draws in the stock SYSTEM_FONT, with no
//   font margins. Control characters other than tab (a lone CR or LF in one line, for instance) are zero-width
//   and not drawn, as Uniscribe treats them.
// - Tabs (multiline): a tab advances to the next tab stop from the line's start. EM_SETTABSTOPS sets them in
//   dialog units of GdiGetCharDimensions' average width / 4: none means every 32, one means every n, several
//   are those stops and then every 32 (Uniscribe's SCRIPT_TABDEF). EM_SETTABSTOPS answers FALSE for one line and
//   does not redraw. Tabs in a single-line edit (drawn without SSA_TAB) are a named error.
// - ES_CENTER / ES_RIGHT: a line narrower than the format rectangle starts (width - line) / 2 or width - line
//   in (truncating); a wider one starts at the left.
// - Keeping the caret in view: one line scrolls by whole characters, so that a caret past the left edge
//   ends a third of the width in and one past the right edge a third of the width before it; a multiline
//   edit scrolls by pixels by the same thirds, and by lines. This happens with or without ES_AUTOHSCROLL /
//   ES_AUTOVSCROLL, which instead limit insertions: an insertion that would make one line wider than the format
//   rectangle (no ES_AUTOHSCROLL) or a multiline edit's lines more than fit (no ES_AUTOVSCROLL) is cut, from its
//   end, until it fits, and EN_MAXTEXT is sent. An insertion past the text limit sends EN_MAXTEXT first and is
//   cut to the room left (the selection is still replaced).
// - Undo: one level, as Wine keeps it: { position, inserted count, removed text }. A deletion next to the last
//   deletion extends it, an insertion at its position or just after the last insertion extends the
//   insertion; anything else starts a new record. EM_UNDO selects the inserted text and replaces it with the
//   removed text, recording the reverse (so a second EM_UNDO redoes). With nothing to undo, or read-only,
//   EM_UNDO answers TRUE for one line and FALSE for multiline (documented), changing nothing.
// - Keys: arrows (Up/Down to the nearest boundary on the neighbouring line), Home/End (the line's ends;
//   with Ctrl the text's), Page Up/Down (a page of lines), Ctrl+Left/Right (Wine's word breaks: WB_LEFT /
//   WB_RIGHT on spaces, within the line), Shift extends the selection from the anchor. An arrow with a
//   selection and no Shift moves from the caret. Delete removes the selection or the next character;
//   Shift+Delete cuts the selection (or deletes the previous character); Ctrl+Delete deletes to the line's end;
//   Shift+Insert pastes, Ctrl+Insert copies. Characters: Ctrl+C copies (not under ES_PASSWORD), Ctrl+X cuts
//   (not under ES_PASSWORD or ES_READONLY), Ctrl+V pastes and Ctrl+Z undoes (not under ES_READONLY), Ctrl+A
//   selects all; backspace removes the selection or the previous character; 0x7F (Ctrl+Backspace, which
//   WinForms handles itself first) inserts nothing; Enter in a multiline edit inserts CR LF (read-only: moves to
//   the next line's start); Tab inserts a tab in a multiline edit. ES_UPPERCASE / ES_LOWERCASE convert every
//   insertion (EM_REPLACESEL and WM_SETTEXT included). A non-digit typed into ES_NUMBER is a named error
//   (Windows shows a balloon tip, not implemented).
// - Clipboard: WM_COPY puts the selection as CF_UNICODETEXT (OpenClipboard(edit), EmptyClipboard,
//   SetClipboardData, CloseClipboard; nothing under ES_PASSWORD); WM_CUT copies and clears; WM_CLEAR deletes the
//   selection (undoable; not read-only); WM_PASTE replaces the selection with CF_UNICODETEXT up to its NUL, a
//   single-line edit keeping only the text before the first line break (not read-only).
// - Mouse: a press focuses the edit, places the caret at the nearest boundary (Shift extends) and
//   captures the mouse; moving with the button down extends the selection; while the pointer is outside the
//   format rectangle a 100 ms timer keeps extending one character (left/right) or line (up/down). A double click
//   selects the word and its trailing spaces (WB_LEFT / WB_RIGHT). WM_CONTEXTMENU (the edit's own menu) is a named
//   error: native popup menus do not exist yet.
// - EM_SETCUEBANNER (single-line only): with no text, unfocused (or with fDrawFocused), the banner is drawn in
//   COLOR_GRAYTEXT at the format rectangle's corner. Restyling a shown edit (EM_SETREADONLY, EM_SETPASSWORDCHAR),
//   EM_SETMARGINS and WM_SETFONT with a redraw invalidate it; WM_SETFONT re-creates a focused edit's caret.
// Anything else unrecorded is a named error.

const WM_CREATE = 0x0001, WM_SETFOCUS = 0x0007, WM_KILLFOCUS = 0x0008, WM_SETTEXT = 0x000c, WM_GETTEXT = 0x000d,
    WM_GETTEXTLENGTH = 0x000e, WM_PAINT = 0x000f, WM_ERASEBKGND = 0x0014, WM_SETFONT = 0x0030, WM_GETFONT = 0x0031,
    WM_NOTIFYFORMAT = 0x0055, WM_STYLECHANGING = 0x007c, WM_STYLECHANGED = 0x007d, WM_NCDESTROY = 0x0082,
    WM_NCPAINT = 0x0085, WM_GETDLGCODE = 0x0087, WM_KEYDOWN = 0x0100, WM_KEYUP = 0x0101, WM_CHAR = 0x0102,
    WM_COMMAND = 0x0111, WM_TIMER = 0x0113, WM_QUERYUISTATE = 0x0129, WM_CTLCOLOREDIT = 0x0133, WM_CTLCOLORSTATIC = 0x0138,
    WM_PRINTCLIENT = 0x0318, WM_CUT = 0x0300, WM_COPY = 0x0301, WM_PASTE = 0x0302, WM_CLEAR = 0x0303, WM_UNDO = 0x0304;
const EM_GETSEL = 0x00b0, EM_SETSEL = 0x00b1, EM_GETMODIFY = 0x00b8, EM_SETMODIFY = 0x00b9, EM_GETLINECOUNT = 0x00ba,
    EM_LINELENGTH = 0x00c1, EM_REPLACESEL = 0x00c2, EM_LIMITTEXT = 0x00c5, EM_CANUNDO = 0x00c6, EM_UNDO = 0x00c7,
    EM_SETTABSTOPS = 0x00cb, EM_SETPASSWORDCHAR = 0x00cc, EM_EMPTYUNDOBUFFER = 0x00cd, EM_GETFIRSTVISIBLELINE = 0x00ce,
    EM_SETREADONLY = 0x00cf, EM_GETPASSWORDCHAR = 0x00d2, EM_SETMARGINS = 0x00d3, EM_GETMARGINS = 0x00d4, EM_GETLIMITTEXT = 0x00d5,
    EM_POSFROMCHAR = 0x00d6, EM_CHARFROMPOS = 0x00d7, EM_GETRECT = 0x00b2, EM_SCROLL = 0x00b5, EM_LINESCROLL = 0x00b6,
    EM_SCROLLCARET = 0x00b7, EM_LINEINDEX = 0x00bb, EM_GETLINE = 0x00c4, EM_LINEFROMCHAR = 0x00c9,
    EM_SETCUEBANNER = 0x1501, EM_GETCUEBANNER = 0x1502;
const WM_SIZE = 0x0005, WM_VSCROLL = 0x0115, WM_HSCROLL = 0x0114, WM_MOUSEMOVE = 0x0200, WM_LBUTTONDOWN = 0x0201,
    WM_LBUTTONUP = 0x0202, WM_LBUTTONDBLCLK = 0x0203, WM_MOUSEWHEEL = 0x020a, WM_CONTEXTMENU = 0x007b, WM_CAPTURECHANGED = 0x0215;
const ES_AUTOVSCROLL = 0x40, ES_AUTOHSCROLL = 0x80, WS_VSCROLL = 0x00200000, WS_HSCROLL = 0x00100000, MK_LBUTTON = 0x1, MK_SHIFT = 0x4;
const VK_PRIOR = 0x21, VK_NEXT = 0x22, VK_UP = 0x26, VK_DOWN = 0x28, VK_INSERT = 0x2d;
const EN_SETFOCUS = 0x0100, EN_KILLFOCUS = 0x0200, EN_CHANGE = 0x0300, EN_UPDATE = 0x0400, EN_MAXTEXT = 0x0501,
    EN_HSCROLL = 0x0601, EN_VSCROLL = 0x0602;
const ES_CENTER = 0x1, ES_RIGHT = 0x2, ES_MULTILINE = 0x4, ES_UPPERCASE = 0x8, ES_LOWERCASE = 0x10, ES_PASSWORD = 0x20,
    ES_NOHIDESEL = 0x100, ES_READONLY = 0x800, ES_NUMBER = 0x2000;
const WS_EX_CLIENTEDGE = 0x200, GWL_STYLE = -16, GWL_EXSTYLE = -20;
const EC_LEFTMARGIN = 1, EC_RIGHTMARGIN = 2, EC_USEFONTINFO = 0xffff;
const DLGC_WANTARROWS = 0x1, DLGC_HASSETSEL = 0x8, DLGC_WANTCHARS = 0x80;
const VK_END = 0x23, VK_HOME = 0x24, VK_LEFT = 0x25, VK_RIGHT = 0x27, VK_DELETE = 0x2e, VK_SHIFT = 0x10, VK_CONTROL = 0x11;
const COLOR_HIGHLIGHT = 13, COLOR_HIGHLIGHTTEXT = 14, COLOR_GRAYTEXT = 17;
const ETO_OPAQUE = 2, ETO_CLIPPED = 4, TRANSPARENT = 1;
const EP_EDITBORDER_NOSCROLL = 6, EPSN_NORMAL = 1, EPSN_FOCUSED = 3, EPSN_DISABLED = 4;
const EP_EDITTEXT = 1, ETS_NORMAL = 1, TMT_FILLCOLOR = 3802, COLOR_WINDOW = 5;
const DT_SINGLELINE = 0x20, DT_CALCRECT = 0x400, DT_NOPREFIX = 0x800;
const SYSTEM_FONT = 13, CF_UNICODETEXT = 13, GMEM_MOVEABLE = 0x2;
const defaultLimit = 30000, unlimited = 0x7ffffffe, defaultPasswordChar = 0x25cf;
const autoScrollTimer = 0x45444954; // "EDIT": the drag-selection timer's id (Wine uses 0; any id the edit owns)
const drawChunk = 4000;             // characters per ExtTextOutW, so a string and its advances fit one scratch page

const marginsByFont = new Map(fontMargins.margins.map(({ face, weight, italic, height, left, right }) =>
    [face + "|" + weight + "|" + italic + "|" + height, [left, right]]));

// context: system-classes.mjs's helpers: windows, call(name, ...args) into the launch's native registry,
// send, withFrame, view, writeString, writeRect, fail, defWindowProc, paintWindow, parentOf, idOf,
// style, clientSize, windowDC() (display-context.mjs: getWindowDC and releaseDC for WM_NCPAINT), cursor.
export function createEditClass(context) {
    const { windows, call, send, withFrame, view, writeString, writeRect, fail, defWindowProc, paintWindow,
        parentOf, idOf, style, clientSize } = context;
    const edits = new Map();
    // A control built on this engine (richedit-class.mjs) changes what EDIT records:
    //   formatRect(width, height, lineHeight), noFontMargins, colors(hwnd) -> { background, text } COLORREFs drawn
    //   without WM_CTLCOLOR*, classicBorder (DefWindowProc paints WS_EX_CLIENTEDGE), plainRedraw (changes and focus
    //   draw straight onto the window), wraps(hwnd), autoScrollBars(hwnd);
    //   styles(hwnd) -> { at(index) -> style, fallback: style, uniform } where a style is { font, color (COLORREF or
    //   null for the DC's), back (COLORREF or null) } and equal formats share one object;
    //   paragraph(hwnd, start) -> { align (0 left, 1 centre, 2 right), first, rest, right (indents, pixels),
    //   tabs: { stops: [pixels], interval }, bullet: { text, x } or null } for the paragraph starting at `start`;
    //   newline: the text Enter inserts; notifies(hwnd, code): whether EN_* `code` is sent; mayChange(hwnd, start,
    //   end): whether a change of [start, end) may go ahead; replaced(hwnd, start, end, count): the text's
    //   [start, end) became `count` new characters; selectionChanged(hwnd); copy(hwnd, start, end) and
    //   paste(hwnd) take over the clipboard's formats (return true when handled).
    // Absent, EDIT's recorded behaviour applies.
    const variant = context.variant ?? {};
    const exStyle = hwnd => windows.getWindowLong(hwnd, GWL_EXSTYLE, () => {}) >>> 0;
    const textOf = hwnd => windows.getWindowTitle(hwnd) ?? "";
    const pack = (low, high) => ((low & 0xffff) | ((high & 0xffff) << 16)) | 0;
    const failEdit = problem => fail(context.className === "RICHEDIT50W" ? "RICHEDIT50W" : "EDIT", problem);

    function stateOf(hwnd, message) {
        const state = edits.get(hwnd >>> 0);
        if (!state) throw failEdit("message 0x" + (message ?? 0).toString(16) + " to window 0x" + (hwnd >>> 0).toString(16) +
            " outside its WM_NCCREATE .. WM_NCDESTROY lifetime");
        return state;
    }

    // The edit's own context menu (documented; Wine's EDIT_WM_ContextMenu; the English items Windows shows first,
    // TO RECORD: Windows 11 also lists right-to-left reading order and the Unicode control character items, which this
    // host does not offer): Undo, Cut, Copy, Paste, Delete and Select All, each enabled as the edit allows, at the
    // point given, or for the keyboard's (-1, -1) at the client area's centre. The edit takes the focus first. A
    // chosen item sends the edit WM_UNDO, WM_CUT, WM_COPY, WM_PASTE, WM_CLEAR or EM_SETSEL(0, -1).
    function openContextMenu(hwnd, lparam) {
        const menus = context.menus;
        if (!menus) throw failEdit("the context menu needs the launch's menu host");
        if (windows.getFocus?.() !== (hwnd >>> 0)) call("user32!SetFocus", hwnd);
        const state = stateOf(hwnd, WM_CONTEXTMENU), editStyle = style(hwnd);
        const [start, end] = selection(state), length = textOf(hwnd).length;
        const readOnly = (editStyle & ES_READONLY) !== 0, password = (editStyle & ES_PASSWORD) !== 0, selected = end > start;
        const canPaste = !readOnly && call("user32!IsClipboardFormatAvailable", 13) !== 0; // CF_UNICODETEXT
        const items = [
            ["&Undo", 0x0304, !readOnly && !!(state.undo && (state.undo.inserted || state.undo.text))],
            null,
            ["Cu&t", 0x0300, selected && !readOnly && !password],
            ["&Copy", 0x0301, selected && !password],
            ["&Paste", 0x0302, canPaste],
            ["&Delete", 0x0303, selected && !readOnly],
            null,
            ["Select &All", 0x00b1, length > 0 && !(start === 0 && end === length)],
        ];
        const host = menus.host, handle = host.newMenu(true), menu = host.menuOf(handle);
        menu.items = items.map(entry => entry === null
            ? { type: 0x800, state: 0, id: 0, submenu: 0, data: 0, text: "" }
            : { type: 0, state: entry[2] ? 0 : 0x3, id: entry[1], submenu: 0, data: 0, text: entry[0] });
        let x = lparam << 16 >> 16, y = lparam >> 16;
        const keyboard = (lparam | 0) === -1;
        if (keyboard) {
            const geometry = windows.getWindowGeometry(hwnd).client;
            x = Math.floor((geometry[0] + geometry[2]) / 2); y = Math.floor((geometry[1] + geometry[3]) / 2);
        }
        menus.open(handle, x, y, hwnd, 0x0002 /* TPM_RIGHTBUTTON */, { keyboardCues: keyboard, onCommand: id => {
            host.destroy(handle);
            if (!windows.hasWindow(hwnd)) return;
            if (id === 0x00b1) send(hwnd, EM_SETSEL, 0, -1);
            else send(hwnd, id, 0, 0);
        } });
    }

    function notify(hwnd, code) {
        if (variant.notifies && !variant.notifies(hwnd, code)) return;
        const parent = parentOf(hwnd);
        if (parent) send(parent, WM_COMMAND, (code << 16) | (idOf(hwnd) & 0xffff), hwnd);
    }

    // ------------------------------------------------------------------ fonts and measuring
    // One memory DC measures every font; the font selected into it is remembered so it is selected only on change.
    let measuringDC = 0, measuringFont = 0;
    function measureWith(font) {
        if (!measuringDC) measuringDC = call("gdi32!CreateCompatibleDC", 0);
        if (measuringFont !== font) { call("gdi32!SelectObject", measuringDC, font); measuringFont = font; }
        return measuringDC;
    }
    const fontOf = hwnd => stateOf(hwnd).font || call("gdi32!GetStockObject", SYSTEM_FONT);
    // A font's TEXTMETRIC (line height, ascent, average width) and its measured advances and kerning pairs, cached
    // per font on the edit (a font handle can be reused after DeleteObject, so the cache is dropped with the font).
    function metricsOf(hwnd, font) {
        const cache = stateOf(hwnd).fonts;
        let metrics = cache.get(font);
        if (!metrics) {
            metrics = withFrame(frame => {
                const dc = measureWith(font);
                call("gdi32!GetTextMetricsW", dc, frame);
                return { font, lineHeight: view().getInt32(frame, true), ascent: view().getInt32(frame + 4, true),
                    aveCharWidth: view().getInt32(frame + 20, true), dialogUnit: 0, advances: new Map(), kerning: new Map() };
            });
            cache.set(font, metrics);
        }
        return metrics;
    }
    function advanceOf(metrics, unit) {
        let advance = metrics.advances.get(unit);
        if (advance === undefined) advance = withFrame(frame => {
            const dc = measureWith(metrics.font);
            view().setUint16(frame + 64, unit, true);
            call("gdi32!GetTextExtentPoint32W", dc, frame + 64, 1, frame + 48);
            const width = view().getInt32(frame + 48, true);
            metrics.advances.set(unit, width);
            return width;
        });
        return advance;
    }
    // The kerning pair's adjustment: DrawTextW's kerned width of the two characters less their plain advances.
    function kerningOf(metrics, first, second) {
        const key = first << 16 | second;
        let kerning = metrics.kerning.get(key);
        if (kerning === undefined) kerning = withFrame(frame => {
            const dc = measureWith(metrics.font);
            writeRect(frame + 32, [0, 0, 0, 0]);
            view().setUint16(frame + 64, first, true);
            view().setUint16(frame + 66, second, true);
            view().setUint16(frame + 68, 0, true);
            call("user32!DrawTextW", dc, frame + 64, 2, frame + 32, DT_CALCRECT | DT_SINGLELINE | DT_NOPREFIX);
            const value = view().getInt32(frame + 40, true) - advanceOf(metrics, first) - advanceOf(metrics, second);
            metrics.kerning.set(key, value);
            return value;
        });
        return kerning;
    }
    // GdiGetCharDimensions' average width: the 52 letters' extent / 26, rounded half up, / 2 (the dialog unit base).
    function dialogUnitOf(metrics) {
        if (!metrics.dialogUnit) metrics.dialogUnit = withFrame(frame => {
            const letters = "abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ";
            call("gdi32!GetTextExtentPoint32W", measureWith(metrics.font), writeString(frame + 64, letters), letters.length, frame + 48);
            return Math.trunc((Math.trunc(view().getInt32(frame + 48, true) / 26) + 1) / 2);
        });
        return metrics.dialogUnit;
    }
    const isControl = unit => unit < 0x20;

    // The styles characters are drawn in: EDIT's one font, or the variant's per-character formats.
    function stylesOf(hwnd) {
        if (variant.styles) return variant.styles(hwnd);
        const state = stateOf(hwnd), font = fontOf(hwnd);
        if (state.plainStyle?.font !== font) state.plainStyle = { font, color: null, back: null };
        const plain = state.plainStyle;
        return { at: () => plain, fallback: plain, uniform: true };
    }
    // EDIT's paragraphs: the style's alignment, no indents, the EM_SETTABSTOPS stops.
    function paragraphOf(hwnd, start) {
        if (variant.paragraph) return variant.paragraph(hwnd, start);
        const state = stateOf(hwnd), editStyle = style(hwnd);
        const unit = dialogUnitOf(metricsOf(hwnd, fontOf(hwnd)));
        const toPixels = units => Math.trunc(units * unit / 4);
        const tabs = state.tabs.length === 0 ? { stops: [], interval: toPixels(32) }
            : state.tabs.length === 1 ? { stops: [], interval: toPixels(state.tabs[0]) }
            : { stops: state.tabs.map(toPixels), interval: toPixels(32) };
        return { align: editStyle & ES_RIGHT ? 2 : editStyle & ES_CENTER ? 1 : 0, first: 0, rest: 0, right: 0, tabs, bullet: null };
    }
    // The next tab stop after x (pixels from the line's start).
    function nextTab(tabs, x) {
        for (const stop of tabs.stops) if (stop > x) return stop;
        const interval = Math.max(1, tabs.interval);
        return (Math.floor(x / interval) + 1) * interval;
    }

    // The text as displayed: the password character for each character under ES_PASSWORD.
    function displayed(hwnd) {
        const state = stateOf(hwnd), text = textOf(hwnd);
        return state.passwordChar ? String.fromCharCode(state.passwordChar).repeat(text.length) : text;
    }

    // The format rectangle: [left, top, right, bottom] in client coordinates, before the margins.
    function formatRect(hwnd, lineHeight) {
        const [width, height] = clientSize(hwnd);
        if (variant.formatRect) return variant.formatRect(width, height, lineHeight, hwnd);
        if ((exStyle(hwnd) & WS_EX_CLIENTEDGE) === 0) {
            // Win32Web, TO RECORD: Wine's EDIT_SetRectNP, which agrees with the client-edge case Stage 521
            // records below. With WS_BORDER (drawn by the edit) the rectangle comes in SM_CXBORDER + 1
            // on each side, and vertically by SM_CYBORDER + 1 when a line still fits; with no border it is
            // the whole client area (NumericUpDown's inner edit).
            if ((style(hwnd) & 0x00800000) === 0) return [0, 0, width, height];
            const inset = 2, vertical = height >= lineHeight + 2 * inset ? inset : 0;
            return [inset, vertical, width - inset, height - vertical];
        }
        const vertical = height >= lineHeight + 2 ? 1 : 0;
        return [1, vertical, width - 1, height - vertical];
    }

    // Where the next line starts after `at`: the line break's index and length (CR LF, CR or LF; length 0 at the end).
    function lineBreak(text, at) {
        for (let i = at; i < text.length; i++) {
            if (text[i] === "\r") return { index: i, length: text[i + 1] === "\n" ? 2 : 1 };
            if (text[i] === "\n") return { index: i, length: 1 };
        }
        return { index: text.length, length: 0 };
    }

    // A paragraph's measurer: step(i, x) is x after character i (from the paragraph's start), with the kerning
    // pair to the next character of the same style; a tab goes to the next stop, a control character is zero-width.
    function paragraphMeasurer(hwnd, paragraph, at, styles, tabs, singleLine) {
        return (i, x) => {
            const unit = paragraph.charCodeAt(i);
            if (unit === 9) {
                if (singleLine) throw failEdit("tab characters in a single-line edit (drawn without tab stops) are not implemented");
                return nextTab(tabs, x);
            }
            if (isControl(unit)) return x;
            const style = styles.at(at + i), metrics = metricsOf(hwnd, style.font);
            let advance = advanceOf(metrics, unit);
            if (i + 1 < paragraph.length) {
                const next = paragraph.charCodeAt(i + 1);
                if (!isControl(next) && (styles.uniform || styles.at(at + i + 1) === style)) advance += kerningOf(metrics, unit, next);
            }
            return x + advance;
        };
    }

    // Wraps one paragraph into [start, end) pieces, each measured from its own start: as many characters as fit
    // `widthOf(piece)`, then back to after the last space (trailing spaces stay on the line; a word wider than the
    // line breaks between characters). Without wrapping, one piece.
    function wrap(paragraph, step, widthOf, wraps) {
        const pieces = [];
        let s = 0;
        do {
            const offsets = [0], width = widthOf(pieces.length);
            let e = s, x = 0;
            if (!wraps) {
                for (; e < paragraph.length; e++) offsets.push(x = step(e, x));
                pieces.push({ start: s, end: e, offsets });
                break;
            }
            for (; e < paragraph.length; e++) {
                const next = step(e, x);
                if (next > width) break;
                offsets.push(x = next);
            }
            if (e >= paragraph.length) { pieces.push({ start: s, end: e, offsets }); break; }
            let b;
            if (paragraph[e] === " ") { b = e; while (b < paragraph.length && paragraph[b] === " ") b++; }
            else { b = e; while (b > s && paragraph[b - 1] !== " ") b--; if (b === s) b = Math.max(e, s + 1); }
            while (offsets.length < b - s + 1) offsets.push(x = step(s + offsets.length - 1, x));
            offsets.length = b - s + 1;
            pieces.push({ start: s, end: b, offsets });
            s = b;
        } while (s < paragraph.length);
        if (!pieces.length) pieces.push({ start: 0, end: 0, offsets: [0] });
        return pieces;
    }

    // The layout: the format rectangle, the lines ({ start, end, next: the next line's start, offsets: boundary x
    // from the line's text origin, x: that origin from the left margin, top and height (pixels from the first line's
    // top), ascent, bullet }), the whole lines visible from the first visible line, and the single line's
    // horizontal shift (pixels scrolled out on the left).
    function layout(hwnd) {
        const state = stateOf(hwnd), editStyle = style(hwnd);
        const styles = stylesOf(hwnd), fallback = metricsOf(hwnd, styles.fallback.font);
        const multiline = (editStyle & ES_MULTILINE) !== 0;
        const format = formatRect(hwnd, fallback.lineHeight);
        const left = format[0] + state.margins[0], right = format[2] - state.margins[1], width = right - left;
        const shown = displayed(hwnd);
        const wraps = multiline && (variant.wraps ? variant.wraps(hwnd) : (editStyle & (ES_AUTOHSCROLL | WS_HSCROLL)) === 0);
        const lines = [];
        let y = 0;
        for (let at = 0; ;) {
            const eol = multiline ? lineBreak(shown, at) : { index: shown.length, length: 0 };
            const paragraph = shown.slice(at, eol.index), info = paragraphOf(hwnd, at);
            const step = paragraphMeasurer(hwnd, paragraph, at, styles, info.tabs, !multiline);
            const pieces = wrap(paragraph, step, piece => width - info.right - (piece ? info.rest : info.first), wraps);
            pieces.forEach((piece, i) => {
                const start = at + piece.start, end = at + piece.end;
                const indent = i ? info.rest : info.first, room = width - info.right - indent;
                const lineWidth = piece.offsets[piece.offsets.length - 1];
                const align = lineWidth < room ? (info.align === 2 ? room - lineWidth : info.align === 1 ? Math.trunc((room - lineWidth) / 2) : 0) : 0;
                // The line's height and ascent: its tallest style (the style at its start when empty).
                let height = fallback.lineHeight, ascent = fallback.ascent;
                if (!styles.uniform) {
                    height = 0; ascent = 0;
                    let descent = 0;
                    const last = Math.max(end, start + 1);
                    for (let k = start; k < last; k++) {
                        const metrics = metricsOf(hwnd, styles.at(Math.min(k, shown.length)).font);
                        ascent = Math.max(ascent, metrics.ascent);
                        descent = Math.max(descent, metrics.lineHeight - metrics.ascent);
                    }
                    height = ascent + descent;
                }
                lines.push({ start, end, next: i + 1 < pieces.length ? at + pieces[i + 1].start : eol.index + eol.length,
                    offsets: piece.offsets, x: indent + align, top: y, height, ascent, bullet: i === 0 ? info.bullet : null });
                y += height;
            });
            if (!eol.length) break;
            at = eol.index + eol.length;
        }
        const top = format[1], formatHeight = format[3] - format[1];
        const first = multiline ? Math.min(state.firstLine, lines.length - 1) : 0;
        // Whole lines that fit from `from` (past the text, lines of the fallback height), at least one.
        const visibleFrom = from => {
            let count = 0, used = 0;
            for (let i = from; ; i++) {
                if (i >= lines.length) { count += Math.max(0, Math.floor((formatHeight - used) / fallback.lineHeight)); break; }
                if (used + lines[i].height > formatHeight) break;
                used += lines[i].height;
                count++;
            }
            return Math.max(1, count);
        };
        const visible = multiline ? visibleFrom(first) : 1;
        // The last first line that still fills the view.
        let maxFirst = lines.length - 1;
        for (let used = lines[maxFirst].height; maxFirst > 0 && used + lines[maxFirst - 1].height <= formatHeight; ) used += lines[--maxFirst].height;
        const widest = Math.max(...lines.map(line => line.x + line.offsets[line.offsets.length - 1]));
        const shift = multiline ? state.scrollX : lines[0].offsets[Math.min(state.scrollChar, shown.length)];
        const shownHeight = lines.slice(first, first + visible).reduce((sum, line) => sum + line.height, 0) +
            Math.max(0, first + visible - lines.length) * fallback.lineHeight;
        return { format: [format[0], format[1], format[2], multiline ? Math.min(top + shownHeight, format[3]) : format[3]],
            lineHeight: fallback.lineHeight, aveCharWidth: fallback.aveCharWidth, left, right, lines, visible, maxFirst,
            multiline, widest, shift, top, firstTop: lines[first].top, first, styles };
    }

    // The line holding character index `index`: at a wrapped line's end the caret is on the next line.
    function lineIndexOf(lay, index) {
        const { lines } = lay;
        for (let i = 0; i < lines.length; i++) if (index < lines[i].next || i === lines.length - 1) return i;
        return lines.length - 1;
    }
    const lineX = (lay, line) => lay.left - lay.shift + line.x;
    const lineTop = (lay, line) => lay.top + line.top - lay.firstTop;
    // The client point of boundary `index` (its x, the top of its line).
    function pointOf(hwnd, lay, index) {
        const line = lay.lines[lineIndexOf(lay, index)];
        const at = Math.min(Math.max(index, line.start), line.end) - line.start;
        return [lineX(lay, line) + line.offsets[at], lineTop(lay, line)];
    }
    // The nearest boundary to a client point: its line from y (clamped to the text), then the nearest x.
    function boundaryAt(hwnd, lay, x, y) {
        let i = 0;
        if (lay.multiline) {
            const offset = y - lay.top + lay.firstTop;
            while (i + 1 < lay.lines.length && lay.lines[i + 1].top <= offset) i++;
        }
        const line = lay.lines[i], origin = lineX(lay, line);
        const xs = line.offsets.map(offset => origin + offset);
        let at = 0;
        while (at + 1 < xs.length && x - xs[at] >= xs[at + 1] - x) at++;
        return { index: line.start + at, line: i };
    }

    // The font's margins, recorded per font; the system font has none.
    function fontMarginsOf(hwnd) {
        const state = stateOf(hwnd);
        if (!state.font) return [0, 0];
        return withFrame(frame => {
            if (!call("gdi32!GetObjectW", state.font, 92, frame)) throw failEdit("WM_SETFONT with a handle that is not a font");
            const data = view();
            let face = "";
            for (let at = frame + 28; face.length < 32; at += 2) {
                const unit = data.getUint16(at, true);
                if (!unit) break;
                face += String.fromCharCode(unit);
            }
            const key = face + "|" + data.getInt32(frame + 16, true) + "|" + data.getUint8(frame + 20) + "|" + data.getInt32(frame, true);
            const margins = marginsByFont.get(key);
            if (!margins) throw failEdit("the margins of font " + key.replaceAll("|", " ") + " are not recorded (edit-font-margins.json)");
            return [...margins];
        });
    }

    // ------------------------------------------------------------------ scrolling
    // Keeps the caret in view (EM_SCROLLCARET; after every change and caret move). Returns whether the
    // view moved. One line scrolls by whole characters (Wine's HSCROLL_FRACTION of 3), a multiline edit by
    // pixels and lines.
    function scrollCaret(hwnd) {
        const state = stateOf(hwnd), before = [state.firstLine, state.scrollX, state.scrollChar];
        let lay = layout(hwnd);
        const width = lay.right - lay.left, third = Math.trunc(width / 3);
        if (!lay.multiline) {
            const length = lay.lines[0].end;
            state.scrollChar = Math.min(state.scrollChar, length);
            let x = pointOf(hwnd, lay, state.caret)[0];
            if (x < lay.left) {
                const goal = lay.left + third;
                do { state.scrollChar--; lay = layout(hwnd); x = pointOf(hwnd, lay, state.caret)[0]; } while (x < goal && state.scrollChar > 0);
            } else if (x > lay.right) {
                const goal = lay.right - third;
                let last;
                do {
                    state.scrollChar++; lay = layout(hwnd);
                    x = pointOf(hwnd, lay, state.caret)[0]; last = lineX(lay, lay.lines[0]) + lay.lines[0].offsets[length];
                } while (x > goal && last > lay.right && state.scrollChar < length);
            }
        } else {
            const line = lineIndexOf(lay, state.caret);
            if (line < state.firstLine) state.firstLine = line;
            else {
                // Down until the caret's line ends inside the format rectangle.
                const formatHeight = formatRect(hwnd, lay.lineHeight);
                const room = formatHeight[3] - formatHeight[1];
                while (state.firstLine < line && lay.lines[line].top + lay.lines[line].height - lay.lines[state.firstLine].top > room) state.firstLine++;
            }
            const x = pointOf(hwnd, lay, state.caret)[0];
            let dx = x < lay.left ? x - lay.left - third : x > lay.right ? x - lay.right + third : 0;
            const maxShift = Math.max(0, lay.widest - width);
            if (state.scrollX + dx < 0) dx = -state.scrollX;
            if (state.scrollX + dx > maxShift) dx = maxShift - state.scrollX;
            state.scrollX += dx;
        }
        updateScrollBars(hwnd);
        return before[0] !== state.firstLine || before[1] !== state.scrollX || before[2] !== state.scrollChar;
    }

    // A multiline edit's window scroll bars (WS_VSCROLL, WS_HSCROLL), always shown, disabled when nothing scrolls.
    function updateScrollBars(hwnd) {
        const state = stateOf(hwnd);
        // The bars asked for at creation, plus any the style gained since (SetWindowLong).
        const editStyle = style(hwnd) | state.bars;
        if (!(editStyle & ES_MULTILINE) || !(editStyle & (WS_VSCROLL | WS_HSCROLL))) return;
        const lay = layout(hwnd);
        withFrame(frame => {
            const set = (bar, max, page, pos) => {
                // SIF_DISABLENOSCROLL keeps EDIT's bars shown; a variant's may hide while nothing scrolls.
                [28, 0x1 | 0x2 | 0x4 | (variant.autoScrollBars?.(hwnd) ? 0 : 0x8), 0, max, page, pos, 0].forEach((v, i) => view().setInt32(frame + 4 * i, v, true));
                call("user32!SetScrollInfo", hwnd, bar, frame, 1);
            };
            if (editStyle & WS_VSCROLL) set(1, lay.lines.length - 1, lay.visible, state.firstLine);
            if (editStyle & WS_HSCROLL) set(0, Math.max(0, lay.widest - 1), lay.right - lay.left, state.scrollX);
        });
    }

    // Scrolls a multiline edit by lines and pixels (clamped), repainting a shown edit. Returns the lines moved.
    function scrollBy(hwnd, lines, pixels) {
        const state = stateOf(hwnd), lay = layout(hwnd);
        const firstLine = Math.max(0, Math.min(state.firstLine + lines, lay.maxFirst, lay.lines.length - 1));
        const scrollX = Math.max(0, Math.min(state.scrollX + pixels, Math.max(0, lay.widest - (lay.right - lay.left))));
        const moved = firstLine - state.firstLine;
        if (moved === 0 && scrollX === state.scrollX) return 0;
        state.firstLine = firstLine;
        state.scrollX = scrollX;
        updateScrollBars(hwnd);
        if (windows.isWindowVisible(hwnd)) windows.invalidateShownWindow(hwnd);
        moveCaret(hwnd);
        return moved;
    }

    // ------------------------------------------------------------------ editing
    const selection = state => [Math.min(state.anchor, state.caret), Math.max(state.anchor, state.caret)];
    function selectionUpdated(hwnd) { variant.selectionChanged?.(hwnd); }

    // The single-level undo record (see the header): a deletion of `removed` at `start`, then an insertion of `count`.
    function recordUndo(state, start, removed, count) {
        const undo = state.undo ?? { position: 0, inserted: 0, text: "" };
        if (removed) {
            if (!undo.inserted && undo.text && start === undo.position) undo.text += removed;
            else if (!undo.inserted && undo.text && start + removed.length === undo.position) { undo.text = removed + undo.text; undo.position = start; }
            else { undo.text = removed; undo.position = start; }
            undo.inserted = 0;
        }
        if (count) {
            if (start === undo.position || (undo.inserted && start === undo.position + undo.inserted)) undo.inserted += count;
            else { undo.position = start; undo.inserted = count; undo.text = ""; }
        }
        state.undo = undo;
    }
    // The one place the text changes: [start, end) becomes `inserted`, recorded for undo or emptying it.
    function mutate(hwnd, start, end, inserted, undoable) {
        const state = stateOf(hwnd), text = textOf(hwnd);
        if (undoable) recordUndo(state, start, text.slice(start, end), inserted.length);
        else state.undo = null;
        windows.setWindowTitle(hwnd, text.slice(0, start) + inserted + text.slice(end));
        variant.replaced?.(hwnd, start, end, inserted.length);
    }
    const cased = (hwnd, text) => style(hwnd) & ES_UPPERCASE ? text.toUpperCase() : style(hwnd) & ES_LOWERCASE ? text.toLowerCase() : text;

    // Replaces [start, end) with `inserted`, leaving the caret after it, honouring the limits (see the header).
    // Returns false when nothing changed.
    function replace(hwnd, start, end, inserted, undoable) {
        const state = stateOf(hwnd), text = textOf(hwnd);
        if (variant.mayChange && !variant.mayChange(hwnd, start, end)) return false;
        inserted = cased(hwnd, inserted);
        const room = state.limit - (text.length - (end - start));
        if (inserted.length > room) {
            notify(hwnd, EN_MAXTEXT);
            inserted = room > 0 ? inserted.slice(0, room) : "";
            if (!inserted && start === end) return false;
        }
        const undoBefore = state.undo && { ...state.undo };
        mutate(hwnd, start, end, inserted, undoable);
        const editStyle = style(hwnd);
        const fits = () => {
            const lay = layout(hwnd);
            if (!lay.multiline) return lay.lines[0].x + lay.lines[0].offsets[lay.lines[0].offsets.length - 1] <= lay.right - lay.left;
            return lay.lines.length <= lay.visible;
        };
        const limited = (editStyle & ES_MULTILINE) ? !(editStyle & ES_AUTOVSCROLL) : !(editStyle & ES_AUTOHSCROLL);
        if (limited && inserted.length && !fits()) {
            // The longest prefix of the insertion that fits (the width and line count only grow with it).
            // Each trial shortens the text (and a variant's per-character records) and then restores it.
            const base = textOf(hwnd);
            let kept = inserted.length;
            const keep = length => {
                if (length < kept) {
                    windows.setWindowTitle(hwnd, base.slice(0, start + length) + base.slice(start + inserted.length));
                    variant.replaced?.(hwnd, start + length, start + kept, 0);
                } else if (length > kept) {
                    windows.setWindowTitle(hwnd, base.slice(0, start + length) + base.slice(start + inserted.length));
                    variant.replaced?.(hwnd, start + kept, start + kept, length - kept);
                }
                kept = length;
            };
            let low = 0, high = inserted.length - 1;
            while (low < high) { const middle = (low + high + 1) >> 1; keep(middle); if (fits()) low = middle; else high = middle - 1; }
            keep(low);
            state.undo = undoBefore;
            if (undoable) recordUndo(state, start, text.slice(start, end), low);
            inserted = inserted.slice(0, low);
            notify(hwnd, EN_MAXTEXT);
            if (!inserted && start === end) return false;
        }
        state.anchor = state.caret = start + inserted.length;
        state.modified = true;
        scrollCaret(hwnd);
        changed(hwnd);
        selectionUpdated(hwnd);
        return true;
    }

    // EN_UPDATE, the immediate redraw of a visible edit, EN_CHANGE.
    function changed(hwnd) {
        notify(hwnd, EN_UPDATE);
        if (windows.isWindowVisible(hwnd)) redraw(hwnd);
        notify(hwnd, EN_CHANGE);
        variant.afterChange?.(hwnd);
    }

    // Draws the client area at once through the edit's own DC. Recorded (Stage 521, a shown TextBox):
    //   * after a change, unfocused, straight onto the window: its text blends as on a window surface and
    //     keeps the opaque default fill's alpha (decision 0209); focused, as the focus redraw below (Stage 632);
    //   * on WM_SETFOCUS, through a buffer, as WM_PAINT is: its text blends as on a memory DC, and every
    //     pixel it leaves has alpha 0, the default background included, so that background is the
    //     brush's plain fill rather than the opaque theme fill. Only the line's rectangle (the format
    //     rectangle's width, the line's height) is copied; the client's edges keep what they had.
    // For a hidden edit the DC shows nothing and only the parent's colours are asked for.
    function redraw(hwnd, buffered = false) {
        const contexts = context.windowDC();
        const hdc = contexts.getDC(hwnd);
        try {
            // A focused edit redraws a change as its focus redraw does (Stage 632: typing into ReferenceForm's
            // focused TextBox leaves its line at alpha 0); an unfocused one draws straight on the window.
            // The caret is hidden while a focused edit draws, so moving it afterwards restores the new pixels.
            if (variant.plainRedraw) {
                if (stateOf(hwnd).focused) call("user32!HideCaret", hwnd);
                try { draw(hwnd, hdc); } finally { if (stateOf(hwnd).focused) call("user32!ShowCaret", hwnd); }
                return;
            }
            const focused = stateOf(hwnd).focused;
            if (focused) call("user32!HideCaret", hwnd);
            try {
                if (buffered || focused) drawFocusedLine(hwnd, hdc);
                else draw(hwnd, hdc);
            } finally {
                if (focused) call("user32!ShowCaret", hwnd);
            }
        } finally {
            contexts.releaseDC(hwnd, hdc);
        }
    }

    // The focus redraw's pass: the client drawn through a buffer with the brush's plain fill, of which only
    // the line's rectangle (the format rectangle's width, the line's height) is copied onto hdc.
    function drawFocusedLine(hwnd, hdc) {
        const { format, top, lineHeight, multiline } = layout(hwnd);
        // A multiline edit copies its whole format rectangle (Win32Web, TO RECORD).
        context.drawBuffered(hwnd, hdc, buffer => draw(hwnd, buffer, { themedFill: false }),
            multiline ? format : [format[0], top, format[2], top + lineHeight]);
    }

    // Applies a style change as SetWindowLong(GWL_STYLE) does, which EM_SETREADONLY and EM_SETPASSWORDCHAR
    // use: WM_STYLECHANGING with a STYLESTRUCT (old, new), the change, then WM_STYLECHANGED (recorded). A shown
    // edit whose style changed is invalidated (Wine; TO RECORD).
    function setStyle(hwnd, value) {
        const old = style(hwnd);
        withFrame(frame => {
            view().setUint32(frame, old, true);
            view().setUint32(frame + 4, value >>> 0, true);
            send(hwnd, WM_STYLECHANGING, GWL_STYLE, frame);
            windows.setWindowStyle(hwnd, view().getUint32(frame + 4, true) | 0);
            view().setUint32(frame, old, true);
            send(hwnd, WM_STYLECHANGED, GWL_STYLE, frame);
        });
        if (style(hwnd) !== old && windows.isWindowVisible(hwnd)) windows.invalidateShownWindow(hwnd);
    }

    // Wine's default word-break procedure (WB_LEFT, WB_RIGHT) on one line's text: words are separated by spaces.
    function wordBreak(line, index, right) {
        const count = line.length;
        if (!count) return 0;
        if (index) index--;
        if (!right) {
            if (line[index] === " ") {
                while (index && line[index] === " ") index--;
                if (index) { while (index && line[index] !== " ") index--; if (line[index] === " ") index++; }
            } else { while (index && line[index] !== " ") index--; if (line[index] === " ") index++; }
            return index;
        }
        if (line[index] === " ") { while (index < count && line[index] === " ") index++; }
        else { while (index < count && line[index] !== " ") index++; while (index < count && line[index] === " ") index++; }
        return index;
    }
    // Ctrl+Left / Ctrl+Right (Wine's EDIT_MoveWordBackward / Forward): within the line, or to the neighbouring line.
    function wordLeft(hwnd, lay, at) {
        const i = lineIndexOf(lay, at), line = lay.lines[i];
        if (at === 0) return 0;
        if (at === line.start) return i ? lay.lines[i - 1].end : at;
        return line.start + wordBreak(textOf(hwnd).slice(line.start, line.end), at - line.start, false);
    }
    function wordRight(hwnd, lay, at) {
        const i = lineIndexOf(lay, at), line = lay.lines[i];
        if (at >= line.end) return lay.multiline && i + 1 < lay.lines.length ? lay.lines[i + 1].start : at;
        return line.start + wordBreak(textOf(hwnd).slice(line.start, line.end), at - line.start + 1, true);
    }

    // Moves the caret to `target`; Shift keeps the anchor (extending the selection), otherwise the
    // selection collapses at the caret. Repaints a changed selection and keeps the caret in view.
    function moveTo(hwnd, target, extend) {
        const state = stateOf(hwnd), hadSelection = state.anchor !== state.caret;
        state.caret = target;
        if (!extend) state.anchor = target;
        const scrolled = scrollCaret(hwnd);
        if ((scrolled || hadSelection || state.anchor !== state.caret) && windows.isWindowVisible(hwnd)) windows.invalidateShownWindow(hwnd);
        moveCaret(hwnd);
        selectionUpdated(hwnd);
    }

    function keyDown(hwnd, key) {
        const state = stateOf(hwnd), text = textOf(hwnd), editStyle = style(hwnd);
        const shift = call("user32!GetKeyState", VK_SHIFT) < 0, control = call("user32!GetKeyState", VK_CONTROL) < 0;
        const [start, end] = selection(state);
        const lay = layout(hwnd), line = lineIndexOf(lay, state.caret);
        // Up/Down and Page Up/Down keep the caret's x on the target line.
        const toLine = target => {
            if (!lay.multiline) return state.caret;
            const row = Math.max(0, Math.min(target, lay.lines.length - 1));
            const [x] = pointOf(hwnd, lay, state.caret);
            return boundaryAt(hwnd, lay, x, lineTop(lay, lay.lines[row])).index;
        };
        const readOnly = (editStyle & ES_READONLY) !== 0;
        switch (key) {
            case VK_LEFT:
                moveTo(hwnd, control ? wordLeft(hwnd, lay, state.caret) : stepLeft(text, state.caret), shift); break;
            case VK_RIGHT:
                moveTo(hwnd, control ? wordRight(hwnd, lay, state.caret) : stepRight(text, state.caret), shift); break;
            case VK_UP: moveTo(hwnd, toLine(line - 1), shift); break;
            case VK_DOWN: moveTo(hwnd, toLine(line + 1), shift); break;
            case VK_PRIOR: if (lay.multiline) { scrollBy(hwnd, -lay.visible, 0); moveTo(hwnd, toLine(line - lay.visible), shift); } break;
            case VK_NEXT: if (lay.multiline) { scrollBy(hwnd, lay.visible, 0); moveTo(hwnd, toLine(line + lay.visible), shift); } break;
            case VK_HOME: moveTo(hwnd, control || !lay.multiline ? 0 : lay.lines[line].start, shift); break;
            case VK_END: moveTo(hwnd, control || !lay.multiline ? text.length : lay.lines[line].end, shift); break;
            case VK_DELETE:
                if (readOnly || (shift && control)) break;
                if (start !== end) { if (shift) cut(hwnd); else clear(hwnd); }
                else if (shift) { if (start > 0) replace(hwnd, stepLeft(text, start), start, "", true); }
                else if (control) replace(hwnd, start, lay.lines[line].end, "", true);
                else if (start < text.length) replace(hwnd, start, stepRight(text, start), "", true);
                moveCaret(hwnd);
                break;
            case VK_INSERT:
                if (shift && !control) { if (!readOnly) paste(hwnd); }
                else if (control && !shift) copy(hwnd);
                break;
            case VK_SHIFT: case VK_CONTROL: break;
            default:
                // Other keys (function keys, letters arriving as WM_CHAR) do nothing in an edit.
                return 0;
        }
        return 1;
    }
    // One character left or right, over a CR LF pair as one step.
    const stepLeft = (text, at) => at >= 2 && text[at - 2] === "\r" && text[at - 1] === "\n" ? at - 2 : Math.max(0, at - 1);
    const stepRight = (text, at) => text[at] === "\r" && text[at + 1] === "\n" ? at + 2 : Math.min(text.length, at + 1);

    function character(hwnd, code) {
        const state = stateOf(hwnd), [start, end] = selection(state), text = textOf(hwnd), editStyle = style(hwnd);
        const multiline = (editStyle & ES_MULTILINE) !== 0, readOnly = (editStyle & ES_READONLY) !== 0;
        switch (code) {
            case 0x01: state.anchor = 0; moveTo(hwnd, text.length, true); return 1;      // Ctrl+A
            case 0x03: if (!(editStyle & ES_PASSWORD)) send(hwnd, WM_COPY, 0, 0); return 1;
            case 0x16: if (!readOnly) send(hwnd, WM_PASTE, 0, 0); return 1;
            case 0x18: if (!readOnly && !(editStyle & ES_PASSWORD)) send(hwnd, WM_CUT, 0, 0); return 1;
            case 0x1a: if (!readOnly) send(hwnd, WM_UNDO, 0, 0); return 1;
        }
        if (code === 0x0d || code === 0x0a) {
            if (!multiline) return 1;
            if (readOnly) {
                const lay = layout(hwnd), line = lineIndexOf(lay, state.caret);
                moveTo(hwnd, lay.lines[Math.min(line + 1, lay.lines.length - 1)].start, false);
            } else replace(hwnd, start, end, variant.newline ?? "\r\n", true);
            moveCaret(hwnd);
            return 1;
        }
        if (readOnly) return 1;
        if (code === 8) {
            if (start !== end) replace(hwnd, start, end, "", true);
            else if (start > 0) replace(hwnd, stepLeft(text, start), start, "", true);
        } else if (code === 0x09) {
            if (!multiline) return 1;
            replace(hwnd, start, end, "\t", true);
        } else if (code >= 0x20 && code !== 0x7f) {
            if ((editStyle & ES_NUMBER) && !(code >= 0x30 && code <= 0x39))
                throw failEdit("a non-digit typed into an ES_NUMBER edit (Windows' balloon tip) is not implemented");
            replace(hwnd, start, end, String.fromCharCode(code), true);
        } else return 1; // other control characters insert nothing
        moveCaret(hwnd);
        return 1;
    }

    // ------------------------------------------------------------------ clipboard
    function copy(hwnd) {
        const state = stateOf(hwnd), [start, end] = selection(state);
        if (start === end || (style(hwnd) & ES_PASSWORD)) return;
        if (variant.copy?.(hwnd, start, end)) return;
        const text = textOf(hwnd).slice(start, end);
        const handle = call("kernel32!GlobalAlloc", GMEM_MOVEABLE, 2 * text.length + 2);
        writeString(call("kernel32!GlobalLock", handle), text);
        call("kernel32!GlobalUnlock", handle);
        if (!call("user32!OpenClipboard", hwnd)) { call("kernel32!GlobalFree", handle); return; }
        try {
            call("user32!EmptyClipboard");
            call("user32!SetClipboardData", CF_UNICODETEXT, handle);
        } finally {
            call("user32!CloseClipboard");
        }
    }
    function clear(hwnd) {
        if (style(hwnd) & ES_READONLY) return;
        const [start, end] = selection(stateOf(hwnd));
        if (start !== end) replace(hwnd, start, end, "", true);
        moveCaret(hwnd);
    }
    function cut(hwnd) {
        if (style(hwnd) & ES_PASSWORD) return;
        copy(hwnd);
        clear(hwnd);
    }
    // The clipboard's CF_UNICODETEXT up to its NUL (and the block's end), or null.
    function clipboardText(hwnd) {
        if (!call("user32!OpenClipboard", hwnd)) return null;
        try {
            const handle = call("user32!GetClipboardData", CF_UNICODETEXT);
            if (!handle) return null;
            const at = call("kernel32!GlobalLock", handle) >>> 0, units = Math.floor(call("kernel32!GlobalSize", handle) / 2);
            let text = "";
            for (let i = 0; i < units; i++) {
                const unit = view().getUint16(at + 2 * i, true);
                if (!unit) break;
                text += String.fromCharCode(unit);
            }
            call("kernel32!GlobalUnlock", handle);
            return text;
        } finally {
            call("user32!CloseClipboard");
        }
    }
    function paste(hwnd) {
        if (style(hwnd) & ES_READONLY) return;
        if (variant.paste?.(hwnd)) return;
        let text = clipboardText(hwnd);
        if (text === null) return;
        if (!(style(hwnd) & ES_MULTILINE)) {
            const newline = text.indexOf("\n");
            if (newline >= 0) text = text.slice(0, newline > 0 && text[newline - 1] === "\r" ? newline - 1 : newline);
        }
        const [start, end] = selection(stateOf(hwnd));
        replace(hwnd, start, end, text, true);
        moveCaret(hwnd);
    }

    // ------------------------------------------------------------------ caret
    function moveCaret(hwnd) {
        const state = stateOf(hwnd);
        if (!state.focused) return;
        const lay = layout(hwnd), [x, y] = pointOf(hwnd, lay, state.caret);
        const height = lay.lines[lineIndexOf(lay, state.caret)].height;
        // A line of another height (a variant's formats) gets a caret of its own height.
        if (height !== state.caretHeight) {
            call("user32!DestroyCaret");
            call("user32!CreateCaret", hwnd, 0, 1, height);
            state.caretHeight = height;
            call("user32!SetCaretPos", x, y);
            call("user32!ShowCaret", hwnd);
            return;
        }
        call("user32!SetCaretPos", x, y);
    }
    function createCaret(hwnd) {
        const state = stateOf(hwnd), lay = layout(hwnd);
        state.caretHeight = lay.lines[lineIndexOf(lay, state.caret)].height;
        call("user32!CreateCaret", hwnd, 0, 1, state.caretHeight);
        moveCaret(hwnd);
        call("user32!ShowCaret", hwnd);
    }

    // ------------------------------------------------------------------ painting
    // One line's drawable spans: runs of one style without tabs or control characters, at most drawChunk long.
    function spansOf(lay, line, shown) {
        const spans = [];
        let from = -1;
        for (let k = line.start; k <= line.end; k++) {
            const unit = k < line.end ? shown.charCodeAt(k) : 0;
            const breaks = k === line.end || isControl(unit) || (from >= 0 && (k - from >= drawChunk ||
                (!lay.styles.uniform && lay.styles.at(k) !== lay.styles.at(from))));
            if (breaks && from >= 0) { spans.push([from, k]); from = -1; }
            if (k < line.end && !isControl(unit) && from < 0) from = k;
        }
        return spans;
    }

    function draw(hwnd, hdc, { themedFill: themed = true } = {}) {
        const state = stateOf(hwnd), parent = parentOf(hwnd);
        const enabled = windows.isWindowEnabled(hwnd);
        const readOnly = (style(hwnd) & ES_READONLY) !== 0;
        const [width, height] = clientSize(hwnd);
        withFrame(frame => {
            if (variant.colors) {
                const { background, text } = variant.colors(hwnd);
                const brush = call("gdi32!CreateSolidBrush", background);
                call("user32!FillRect", hdc, writeRect(frame, [0, 0, width, height]), brush);
                call("gdi32!DeleteObject", brush);
                call("gdi32!SetTextColor", hdc, text);
            } else {
                const colorMessage = readOnly || !enabled ? WM_CTLCOLORSTATIC : WM_CTLCOLOREDIT;
                const brush = parent ? send(parent, colorMessage, hdc, hwnd) : 0;
                if (themed && colorMessage === WM_CTLCOLOREDIT && brush !== 0 && brush === call("user32!GetSysColorBrush", COLOR_WINDOW))
                    themedFill(hwnd, hdc, width, height, frame);
                else if (brush) call("user32!FillRect", hdc, writeRect(frame, [0, 0, width, height]), brush);
            }
            const shown = displayed(hwnd);
            if (!shown) { drawCueBanner(hwnd, hdc, frame); return; }
            const lay = layout(hwnd), { format } = lay;
            const saved = call("gdi32!SaveDC", hdc);
            try {
                call("gdi32!IntersectClipRect", hdc, ...format);
                let selectedFont = lay.styles.fallback.font;
                call("gdi32!SelectObject", hdc, selectedFont);
                const useFont = font => { if (font !== selectedFont) { call("gdi32!SelectObject", hdc, font); selectedFont = font; } };
                // The parent's WM_CTLCOLOR* answer set the DC's text colour; a disabled edit draws in
                // COLOR_GRAYTEXT.
                const textColor = enabled ? call("gdi32!GetTextColor", hdc) : call("user32!GetSysColor", COLOR_GRAYTEXT);
                const [start, end] = selection(state);
                const showSelection = start !== end && (state.focused || (style(hwnd) & ES_NOHIDESEL) !== 0) && !variant.selectionHidden?.(hwnd);
                call("gdi32!SetBkMode", hdc, TRANSPARENT);
                for (let i = lay.first; i < lay.lines.length; i++) {
                    const line = lay.lines[i], top = lineTop(lay, line);
                    if (top >= format[3]) break;
                    const origin = lineX(lay, line);
                    if (line.bullet) {
                        const style = lay.styles.at(line.start);
                        useFont(style.font);
                        call("gdi32!SetTextColor", hdc, enabled && style.color !== null ? style.color : textColor);
                        const bullet = writeString(frame + 32, line.bullet.text);
                        call("gdi32!ExtTextOutW", hdc, lay.left - lay.shift + line.bullet.x, top + line.ascent - metricsOf(hwnd, style.font).ascent,
                            0, 0, bullet, line.bullet.text.length, 0);
                    }
                    if (line.end === line.start) continue;
                    const xs = line.offsets.map(offset => origin + offset);
                    const spans = spansOf(lay, line, shown);
                    // A span: its style, its text and kerned advances written to the scratch page, its origin.
                    const prepare = ([from, to]) => {
                        const style = lay.styles.at(from), run = shown.slice(from, to);
                        const text = writeString(frame + 32, run);
                        // The kerned advances, so the glyphs land on the character boundaries.
                        const dx = frame + 32 + 2 * run.length + 2 + ((2 * run.length + 2) % 4 ? 2 : 0);
                        for (let k = 0; k < run.length; k++) view().setInt32(dx + 4 * k, xs[from + k + 1 - line.start] - xs[from + k - line.start], true);
                        useFont(style.font);
                        return { style, text, dx, count: run.length, x: xs[from - line.start],
                            y: top + line.ascent - metricsOf(hwnd, style.font).ascent };
                    };
                    // Formatted backgrounds (a variant's back colour) under their spans.
                    for (const [from, to] of spans) {
                        const back = lay.styles.at(from).back;
                        if (back === null || back === undefined) continue;
                        const brush = call("gdi32!CreateSolidBrush", back);
                        call("user32!FillRect", hdc, writeRect(frame + 16, [xs[from - line.start], top, xs[to - line.start], top + line.height]), brush);
                        call("gdi32!DeleteObject", brush);
                    }
                    // The line in the text colour, then, with a shown selection, the whole line again in
                    // COLOR_HIGHLIGHTTEXT on COLOR_HIGHLIGHT clipped to the highlight (ETO_OPAQUE | ETO_CLIPPED),
                    // after the unselected spans clipped to themselves. The highlight runs the line's height from
                    // the selection's first character boundary to one pixel past its last; a neighbouring glyph's
                    // edge inside it takes the highlight's colours (recorded for six ranges, on one line).
                    const from = Math.max(start, line.start), to = Math.min(end, line.end);
                    const colorOf = style => enabled && style.color !== null ? style.color : textColor;
                    if (!showSelection || from >= to) {
                        for (const span of spans) {
                            const s = prepare(span);
                            call("gdi32!SetTextColor", hdc, colorOf(s.style));
                            call("gdi32!ExtTextOutW", hdc, s.x, s.y, 0, 0, s.text, s.count, s.dx);
                        }
                        continue;
                    }
                    const highlight = [xs[from - line.start], top, xs[to - line.start] + 1, top + line.height];
                    for (const clip of [[format[0], highlight[0]], [highlight[2], format[2]]]) {
                        if (clip[0] >= clip[1]) continue;
                        for (const span of spans) {
                            const s = prepare(span);
                            call("gdi32!SetTextColor", hdc, colorOf(s.style));
                            call("gdi32!ExtTextOutW", hdc, s.x, s.y, ETO_CLIPPED, writeRect(frame + 16, [clip[0], top, clip[1], top + line.height]), s.text, s.count, s.dx);
                        }
                    }
                    call("gdi32!SetBkColor", hdc, call("user32!GetSysColor", COLOR_HIGHLIGHT));
                    // A disabled edit keeps COLOR_GRAYTEXT on the highlight (recorded).
                    if (!spans.length) {
                        call("user32!FillRect", hdc, writeRect(frame + 16, highlight), call("user32!GetSysColorBrush", COLOR_HIGHLIGHT));
                        continue;
                    }
                    spans.forEach((span, k) => {
                        const s = prepare(span);
                        call("gdi32!SetTextColor", hdc, enabled ? call("user32!GetSysColor", COLOR_HIGHLIGHTTEXT) : textColor);
                        call("gdi32!ExtTextOutW", hdc, s.x, s.y, (k === 0 ? ETO_OPAQUE : 0) | ETO_CLIPPED, writeRect(frame + 16, highlight), s.text, s.count, s.dx);
                    });
                }
            } finally {
                call("gdi32!RestoreDC", hdc, saved);
            }
        });
    }
    // EM_SETCUEBANNER's text, drawn on an empty edit (see the header).
    function drawCueBanner(hwnd, hdc, frame) {
        const state = stateOf(hwnd);
        if (!state.cue || (state.focused && !state.cue.drawFocused)) return;
        const lay = layout(hwnd), saved = call("gdi32!SaveDC", hdc);
        try {
            call("gdi32!IntersectClipRect", hdc, ...lay.format);
            call("gdi32!SelectObject", hdc, lay.styles.fallback.font);
            call("gdi32!SetBkMode", hdc, TRANSPARENT);
            call("gdi32!SetTextColor", hdc, call("user32!GetSysColor", COLOR_GRAYTEXT));
            const text = state.cue.text.slice(0, drawChunk);
            call("gdi32!ExtTextOutW", hdc, lay.left, lay.top, 0, 0, writeString(frame + 32, text), text.length, 0);
        } finally {
            call("gdi32!RestoreDC", hdc, saved);
        }
    }

    // Recorded (Stage 521): with the default WM_CTLCOLOREDIT brush (COLOR_WINDOW's), comctl32 fills the
    // client area opaquely, alpha 0xFF, in the Edit theme's EP_EDITTEXT fill colour; any other brush,
    // including the default read-only and disabled COLOR_3DFACE one, is FillRect, alpha 0. EP_EDITTEXT is a
    // border-fill part, whose border does not show; the recorded result is drawn: the part's TMT_FILLCOLOR
    // composited at full opacity over the client area.
    function themedFill(hwnd, hdc, width, height, frame) {
        const theme = call("uxtheme!OpenThemeData", hwnd, writeString(frame + 64, "Edit"));
        if (!theme) {
            // Visual styles off: comctl32 v5's edit has no theme fill, so the default background is the
            // WM_CTLCOLOREDIT brush, FillRect over the client area. The caller only gets here when that brush
            // is COLOR_WINDOW's system brush, so the same brush is used (documented classic look; TO RECORD
            // against a Windows oracle).
            call("user32!FillRect", hdc, writeRect(frame, [0, 0, width, height]), call("user32!GetSysColorBrush", COLOR_WINDOW));
            return;
        }
        try {
            if (call("uxtheme!GetThemeColor", theme, EP_EDITTEXT, ETS_NORMAL, TMT_FILLCOLOR, frame + 48) !== 0)
                throw failEdit("the Edit theme has no EP_EDITTEXT fill colour");
        } finally {
            call("uxtheme!CloseThemeData", theme);
        }
        const color = view().getUint32(frame + 48, true);
        const argb = (0xff000000 | ((color & 0xff) << 16) | (color & 0xff00) | ((color >>> 16) & 0xff)) >>> 0;
        const gdi = windows.gdi?.();
        if (!gdi || !gdi.composite(hdc, "EDIT background", [0, 0, width, height], null, () => argb))
            throw failEdit("the default background needs the launch's GDI host");
    }

    // The themed client edge in the window's non-client area.
    function paintBorder(hwnd) {
        if ((exStyle(hwnd) & WS_EX_CLIENTEDGE) === 0) return defWindowProc(hwnd, WM_NCPAINT, 1, 0);
        // Visual styles off (no Edit theme for this window): the classic sunken edge DefWindowProc paints.
        const themed = withFrame(frame => {
            const handle = call("uxtheme!OpenThemeData", hwnd, writeString(frame, "Edit"));
            if (handle) call("uxtheme!CloseThemeData", handle);
            return handle !== 0;
        });
        if (!themed) return defWindowProc(hwnd, WM_NCPAINT, 1, 0);
        // With window scroll bars, DefWindowProc paints them (and the classic edge) first; the themed
        // border then covers only the edge ring, in the part for the bars shown (EP_EDITBORDER_HSCROLL 7,
        // _VSCROLL 8, _HVSCROLL 9; Win32Web, TO RECORD: the order against Windows' own).
        const bars = style(hwnd) & (WS_VSCROLL | WS_HSCROLL);
        if (bars) defWindowProc(hwnd, WM_NCPAINT, 1, 0);
        const parent = parentOf(hwnd);
        const contexts = context.windowDC();
        const hdc = contexts.getWindowDC(hwnd);
        if (!hdc) return 1;
        try {
            withFrame(frame => {
                if (parent) send(parent, WM_CTLCOLOREDIT, hdc, hwnd);
                // uxtheme's DrawThemeParentBackground offsets the DC by the child's client origin; this DC's
                // origin is the window rectangle's, so the viewport moves by the edge first.
                const geometry = windows.getWindowGeometry(hwnd);
                const dx = geometry.client[0] - geometry.outer[0], dy = geometry.client[1] - geometry.outer[1];
                call("gdi32!OffsetViewportOrgEx", hdc, dx, dy, 0);
                if (!bars) call("uxtheme!DrawThemeParentBackground", hwnd, hdc, 0);
                call("gdi32!OffsetViewportOrgEx", hdc, -dx, -dy, 0);
                if (parent) send(parent, WM_CTLCOLORSTATIC, hdc, hwnd);
                const outerWidth = geometry.outer[2] - geometry.outer[0], outerHeight = geometry.outer[3] - geometry.outer[1];
                const theme = call("uxtheme!OpenThemeData", hwnd, writeString(frame + 32, "Edit"));
                if (!theme) throw failEdit("the themed border needs the Edit theme class");
                try {
                    // The border part's sizing margins are 2 on each side; uxtheme draws smaller rectangles
                    // differently from the model (decision 0167), so they are an error here.
                    if (outerWidth < 4 || outerHeight < 4) throw failEdit("a themed border smaller than its margins is not implemented");
                    const partState = !windows.isWindowEnabled(hwnd) ? EPSN_DISABLED : stateOf(hwnd).focused ? EPSN_FOCUSED : EPSN_NORMAL;
                    const part = bars === (WS_VSCROLL | WS_HSCROLL) ? 9 : bars === WS_VSCROLL ? 8 : bars === WS_HSCROLL ? 7 : EP_EDITBORDER_NOSCROLL;
                    if (bars) call("gdi32!ExcludeClipRect", hdc, dx, dy, outerWidth - dx, outerHeight - dy);
                    call("uxtheme!DrawThemeBackground", theme, hdc, part, partState,
                        writeRect(frame, [0, 0, outerWidth, outerHeight]), 0);
                } finally {
                    call("uxtheme!CloseThemeData", theme);
                }
            });
        } finally {
            contexts.releaseDC(hwnd, hdc);
        }
        return 1;
    }

    // ------------------------------------------------------------------ the window procedure
    function readText(lparam) {
        let text = "";
        if ((lparam >>> 0) !== 0) for (let at = lparam >>> 0; ; at += 2) {
            const unit = view().getUint16(at, true);
            if (unit === 0) break;
            text += String.fromCharCode(unit);
        }
        return text;
    }
    // The drag selection's direction outside the format rectangle: [-1, 0, 1] horizontally and vertically.
    function outsideOf(hwnd, x, y) {
        const { format } = layout(hwnd);
        return [x < format[0] ? -1 : x >= format[2] ? 1 : 0, y < format[1] ? -1 : y >= format[3] ? 1 : 0];
    }

    // WM_SETTEXT: the whole text, nothing selected at 0, unmodified, with no undo (recorded).
    function setText(hwnd, text, message = WM_SETTEXT) {
        const state = stateOf(hwnd, message), old = textOf(hwnd);
        windows.setWindowTitle(hwnd, cased(hwnd, text));
        variant.replaced?.(hwnd, 0, old.length, textOf(hwnd).length);
        state.anchor = state.caret = 0;
        state.firstLine = state.scrollX = state.scrollChar = 0;
        updateScrollBars(hwnd);
        state.modified = false;
        state.undo = null;
        changed(hwnd);
        moveCaret(hwnd);
        selectionUpdated(hwnd);
        return 1;
    }

    function editProcedure(hwnd, message, wparam, lparam) {
        hwnd >>>= 0;
        switch (message) {
            case 0x0081: { // WM_NCCREATE: the default stores the CREATESTRUCT text as the window text.
                edits.set(hwnd, { anchor: 0, caret: 0, limit: defaultLimit, modified: false, undo: null, margins: [0, 0],
                    font: 0, focused: false, passwordChar: style(hwnd) & ES_PASSWORD && !(style(hwnd) & ES_MULTILINE) ? defaultPasswordChar : 0,
                    firstLine: 0, scrollX: 0, scrollChar: 0, fonts: new Map(), plainStyle: null, selecting: false, drag: [0, 0],
                    tabs: [], cue: null, caretHeight: 0,
                    // The window scroll bars asked for at creation. A variant whose bars hide while nothing scrolls
                    // (rich edit) loses WS_VSCROLL / WS_HSCROLL from its style when SetScrollInfo hides them, and
                    // must still bring them back once the text outgrows the view (riched20 keeps its own flags).
                    bars: style(hwnd) & (WS_VSCROLL | WS_HSCROLL) });
                const result = defWindowProc(hwnd, message, wparam, lparam);
                // ES_UPPERCASE / ES_LOWERCASE apply to the creation text too.
                const text = textOf(hwnd), converted = cased(hwnd, text);
                if (converted !== text) windows.setWindowTitle(hwnd, converted);
                return result;
            }
            case WM_CREATE: {
                // The creation text counts as a change; an edit created without text sends nothing (recorded).
                if (textOf(hwnd)) changed(hwnd);
                const parent = parentOf(hwnd);
                if (parent) {
                    send(parent, WM_NOTIFYFORMAT, hwnd, 3);
                    send(parent, WM_QUERYUISTATE, 0, 0);
                }
                return 0;
            }
            case 0x0002: defWindowProc(hwnd, message, wparam, lparam); return 1; // WM_DESTROY, recorded
            case WM_NCDESTROY: edits.delete(hwnd); return defWindowProc(hwnd, message, wparam, lparam);
            case WM_SETTEXT: return setText(hwnd, readText(lparam), message);
            case WM_GETTEXT: {

                const text = textOf(hwnd), capacity = wparam >>> 0, at = lparam >>> 0;
                if (capacity === 0 || at === 0) return 0;
                const count = Math.min(text.length, capacity - 1);
                writeString(at, text.slice(0, count));
                return count;
            }
            case WM_GETTEXTLENGTH: return textOf(hwnd).length;
            case WM_SETFONT: {
                const state = stateOf(hwnd, message);
                state.font = wparam >>> 0;
                state.fonts.clear();
                measuringFont = 0;
                state.margins = variant.noFontMargins ? [0, 0] : fontMarginsOf(hwnd);
                updateScrollBars(hwnd);
                // Wine's EDIT_WM_SetFont: a focused edit's caret is made again in the new line height.
                if (state.focused) { call("user32!DestroyCaret"); createCaret(hwnd); }
                if (lparam !== 0 && windows.isWindowVisible(hwnd)) windows.invalidateShownWindow(hwnd);
                return 1; // recorded
            }
            case WM_GETFONT: return stateOf(hwnd, message).font;
            // A multiline edit also wants Enter and Tab (DLGC_WANTALLKEYS; Wine, TO RECORD).
            case WM_GETDLGCODE: return DLGC_WANTCHARS | DLGC_HASSETSEL | DLGC_WANTARROWS | (style(hwnd) & ES_MULTILINE ? 0x4 : 0);
            case WM_SIZE: {
                const state = stateOf(hwnd, message);
                if (style(hwnd) & ES_MULTILINE) {
                    const lay = layout(hwnd);
                    state.firstLine = Math.max(0, Math.min(state.firstLine, lay.maxFirst));
                    updateScrollBars(hwnd);
                    if (windows.isWindowVisible(hwnd)) windows.invalidateShownWindow(hwnd);
                }
                return defWindowProc(hwnd, message, wparam, lparam);
            }
            case WM_STYLECHANGING: return 0;
            case WM_STYLECHANGED: return 1;
            case WM_SETFOCUS: {
                const state = stateOf(hwnd, message);
                state.focused = true;
                redraw(hwnd, true);
                createCaret(hwnd);
                notify(hwnd, EN_SETFOCUS);
                return 1;
            }
            case WM_KILLFOCUS: {
                const state = stateOf(hwnd, message);
                // A selection without ES_NOHIDESEL stops showing: the invalidation below repaints the edit unfocused,
                // which draws no highlight (Win32Web, TO RECORD: Windows invalidates just the selected range).
                state.focused = false;
                state.caretHeight = 0;
                notify(hwnd, EN_KILLFOCUS);
                call("user32!DestroyCaret");
                // Stage 632: a shown edit that loses the focus repaints its client unfocused (a WM_PAINT
                // follows, so its line takes the opaque theme fill again); its border is not redrawn.
                if (windows.isWindowVisible(hwnd)) windows.invalidateShownWindow(hwnd);
                return 1;
            }
            case WM_ERASEBKGND: return 1;
            case WM_NCPAINT: return variant.classicBorder ? defWindowProc(hwnd, message, wparam, lparam) : paintBorder(hwnd);
            // A focused edit's WM_PAINT ends with the focus redraw's line pass, so its line keeps alpha 0
            // over the plain fill (Stage 631: ReferenceForm's TextBox is focused before its first paint).
            case WM_PAINT: paintWindow(hwnd, hdc => draw(hwnd, hdc), stateOf(hwnd, message).focused && !variant.plainRedraw ? hdc => drawFocusedLine(hwnd, hdc) : undefined); return 1; // recorded
            case WM_PRINTCLIENT: draw(hwnd, wparam >>> 0); return 1; // recorded
            case WM_CHAR: return character(hwnd, wparam & 0xffff);
            case WM_KEYDOWN: return keyDown(hwnd, wparam & 0xffff);
            // DefWindowProc does nothing with WM_KEYUP (only WM_SYSKEYUP reaches the menu); recorded 0.
            case WM_KEYUP: return 0;
            case EM_GETSEL: {
                const [start, end] = selection(stateOf(hwnd, message));
                if ((wparam >>> 0) !== 0) view().setUint32(wparam >>> 0, start, true);
                if ((lparam >>> 0) !== 0) view().setUint32(lparam >>> 0, end, true);
                return pack(start, end);
            }
            case EM_SETSEL: {
                const state = stateOf(hwnd, message), length = textOf(hwnd).length;
                let start = wparam | 0, end = lparam | 0;
                if (start === -1) state.anchor = state.caret;
                else {
                    if (end === -1) end = length;
                    start = Math.min(Math.max(start, 0), length);
                    end = Math.min(Math.max(end, 0), length);
                    state.anchor = Math.min(start, end);
                    state.caret = Math.max(start, end);
                }
                // A shown selection is repainted: Windows invalidates the changed range and paints it with
                // the next WM_PAINT; the host invalidates the whole edit, a superset (decision 0134).
                if (windows.isWindowVisible(hwnd) && (state.focused || style(hwnd) & ES_NOHIDESEL))
                    windows.invalidateShownWindow(hwnd);
                moveCaret(hwnd);
                selectionUpdated(hwnd);
                return 1;
            }
            case EM_REPLACESEL: {
                const state = stateOf(hwnd, message), [start, end] = selection(state);
                replace(hwnd, start, end, readText(lparam), wparam !== 0);
                moveCaret(hwnd);
                return 1;
            }
            case EM_UNDO: case WM_UNDO: {
                const state = stateOf(hwnd, message), undo = state.undo, multiline = (style(hwnd) & ES_MULTILINE) !== 0;
                if ((style(hwnd) & ES_READONLY) || !undo || (!undo.inserted && !undo.text)) return multiline ? 0 : 1;
                if (variant.mayChange && !variant.mayChange(hwnd, undo.position, undo.position + undo.inserted)) return 0;
                state.undo = null;
                mutate(hwnd, undo.position, undo.position + undo.inserted, undo.text, true);
                state.anchor = state.undo.position;
                state.caret = state.undo.position + state.undo.inserted;
                state.modified = true;
                scrollCaret(hwnd);
                changed(hwnd);
                moveCaret(hwnd);
                selectionUpdated(hwnd);
                return 1;
            }
            case EM_CANUNDO: { const undo = stateOf(hwnd, message).undo; return undo && (undo.inserted || undo.text) ? 1 : 0; }
            case EM_EMPTYUNDOBUFFER: stateOf(hwnd, message).undo = null; return 0;
            case EM_GETMODIFY: return stateOf(hwnd, message).modified ? 1 : 0;
            case EM_SETMODIFY: stateOf(hwnd, message).modified = wparam !== 0; return 1;
            case EM_LIMITTEXT: stateOf(hwnd, message).limit = (wparam >>> 0) === 0 ? unlimited : wparam >>> 0; return 1;
            case EM_GETLIMITTEXT: return stateOf(hwnd, message).limit;
            case EM_SETREADONLY: {
                setStyle(hwnd, wparam ? style(hwnd) | ES_READONLY : style(hwnd) & ~ES_READONLY);
                return 1;
            }
            case EM_SETPASSWORDCHAR: {
                const state = stateOf(hwnd, message), before = state.passwordChar;
                state.passwordChar = wparam & 0xffff;
                setStyle(hwnd, state.passwordChar ? style(hwnd) | ES_PASSWORD : style(hwnd) & ~ES_PASSWORD);
                // Wine's EDIT_EM_SetPasswordChar redraws for a new character even when the style stays.
                if (before !== state.passwordChar && windows.isWindowVisible(hwnd)) windows.invalidateShownWindow(hwnd);
                return 1;
            }
            case EM_GETPASSWORDCHAR: return stateOf(hwnd, message).passwordChar;
            case EM_SETTABSTOPS: {
                if (!(style(hwnd) & ES_MULTILINE)) return 0;
                const state = stateOf(hwnd, message), count = wparam | 0;
                if (count < 0) return 0;
                state.tabs = Array.from({ length: count }, (_, i) => view().getInt32((lparam >>> 0) + 4 * i, true));
                return 1;
            }
            case EM_SETCUEBANNER: {
                if (style(hwnd) & ES_MULTILINE) return 0;
                const state = stateOf(hwnd, message);
                state.cue = (lparam >>> 0) ? { text: readText(lparam), drawFocused: wparam !== 0 } : null;
                if (windows.isWindowVisible(hwnd)) windows.invalidateShownWindow(hwnd);
                return 1;
            }
            case EM_GETCUEBANNER: {
                if (style(hwnd) & ES_MULTILINE) return 0;
                const cue = stateOf(hwnd, message).cue, size = lparam | 0;
                if (!cue) { if ((wparam >>> 0) && size > 0) view().setUint16(wparam >>> 0, 0, true); return 0; }
                if ((wparam >>> 0) && size > 0) writeString(wparam >>> 0, cue.text.slice(0, size - 1));
                return 1;
            }
            case EM_SETMARGINS: {
                const state = stateOf(hwnd, message);
                const font = (wparam & (EC_LEFTMARGIN | EC_RIGHTMARGIN)) && ((lparam & 0xffff) === EC_USEFONTINFO || (lparam >>> 16) === EC_USEFONTINFO)
                    ? fontMarginsOf(hwnd) : null;
                if (wparam & EC_LEFTMARGIN) state.margins[0] = (lparam & 0xffff) === EC_USEFONTINFO ? font[0] : lparam & 0xffff;
                if (wparam & EC_RIGHTMARGIN) state.margins[1] = (lparam >>> 16) === EC_USEFONTINFO ? font[1] : lparam >>> 16;
                if (windows.isWindowVisible(hwnd)) { windows.invalidateShownWindow(hwnd); moveCaret(hwnd); }
                return 0;
            }
            case EM_GETMARGINS: { const [left, right] = stateOf(hwnd, message).margins; return pack(left, right); }
            case EM_GETLINECOUNT: return style(hwnd) & ES_MULTILINE ? layout(hwnd).lines.length : 1;
            case EM_LINELENGTH: {
                if (!(style(hwnd) & ES_MULTILINE)) return textOf(hwnd).length;
                const lay = layout(hwnd), state = stateOf(hwnd, message);
                if ((wparam | 0) === -1) {
                    // The unselected characters on the lines the selection touches (Wine's EDIT_EM_LineLength).
                    const [start, end] = selection(state), first = lay.lines[lineIndexOf(lay, start)], last = lay.lines[lineIndexOf(lay, end)];
                    return start - first.start + last.end - end;
                }
                if ((wparam >>> 0) > textOf(hwnd).length) return 0;
                const line = lay.lines[lineIndexOf(lay, wparam >>> 0)];
                return line.end - line.start;
            }
            case EM_LINEINDEX: {
                const lay = layout(hwnd), state = stateOf(hwnd, message);
                const index = (wparam | 0) === -1 ? lineIndexOf(lay, state.caret) : wparam | 0;
                return index >= 0 && index < lay.lines.length ? lay.lines[index].start : -1;
            }
            case EM_LINEFROMCHAR: {
                if (!(style(hwnd) & ES_MULTILINE)) return 0;
                const lay = layout(hwnd), state = stateOf(hwnd, message);
                const index = (wparam | 0) === -1 ? selection(state)[0] : Math.min(wparam >>> 0, textOf(hwnd).length);
                return lineIndexOf(lay, index);
            }
            case EM_GETLINE: {
                const lay = layout(hwnd), index = style(hwnd) & ES_MULTILINE ? wparam | 0 : 0;
                if (index < 0 || index >= lay.lines.length) return 0;
                const line = lay.lines[index], capacity = view().getUint16(lparam >>> 0, true);
                const text = textOf(hwnd).slice(line.start, line.end).slice(0, capacity);
                for (let i = 0; i < text.length; i++) view().setUint16((lparam >>> 0) + 2 * i, text.charCodeAt(i), true);
                return text.length; // not terminated
            }
            case EM_GETFIRSTVISIBLELINE: return style(hwnd) & ES_MULTILINE ? stateOf(hwnd, message).firstLine : stateOf(hwnd, message).scrollChar;
            case EM_GETRECT: {
                const lay = layout(hwnd);
                writeRect(lparam >>> 0, [lay.left, lay.top, lay.right, lay.multiline ? lay.format[3] : lay.top + lay.lineHeight]);
                return 0;
            }
            case EM_SCROLLCARET: {
                if (scrollCaret(hwnd) && windows.isWindowVisible(hwnd)) windows.invalidateShownWindow(hwnd);
                moveCaret(hwnd);
                return 1;
            }
            case EM_LINESCROLL: {
                if (!(style(hwnd) & ES_MULTILINE)) return 0;
                scrollBy(hwnd, lparam | 0, (wparam | 0) * layout(hwnd).aveCharWidth);
                return 1;
            }
            case EM_SCROLL: {
                if (!(style(hwnd) & ES_MULTILINE)) return 0;
                const lay = layout(hwnd), lines = { 0: -1, 1: 1, 2: -lay.visible, 3: lay.visible }[wparam & 0xffff];
                if (lines === undefined) return 0;
                return (0x10000 | (scrollBy(hwnd, lines, 0) & 0xffff)) | 0;
            }
            case WM_VSCROLL: case WM_HSCROLL: {
                if (!(style(hwnd) & ES_MULTILINE)) return 0;
                const lay = layout(hwnd), state = stateOf(hwnd, message), code = wparam & 0xffff, track = wparam >>> 16;
                if (code !== 8) notify(hwnd, message === WM_VSCROLL ? EN_VSCROLL : EN_HSCROLL); // not for SB_ENDSCROLL
                if (message === WM_VSCROLL) {
                    const target = { 0: state.firstLine - 1, 1: state.firstLine + 1, 2: state.firstLine - lay.visible, 3: state.firstLine + lay.visible,
                        4: track, 5: track, 6: 0, 7: lay.lines.length }[code];
                    if (target !== undefined) scrollBy(hwnd, target - state.firstLine, 0);
                } else {
                    const width = lay.right - lay.left, step = lay.aveCharWidth;
                    const target = { 0: state.scrollX - step, 1: state.scrollX + step, 2: state.scrollX - width, 3: state.scrollX + width,
                        4: track, 5: track, 6: 0, 7: lay.widest }[code];
                    if (target !== undefined) scrollBy(hwnd, 0, target - state.scrollX);
                }
                return 0;
            }
            case WM_MOUSEWHEEL: {
                if (!(style(hwnd) & ES_MULTILINE)) return defWindowProc(hwnd, message, wparam, lparam);
                notify(hwnd, EN_VSCROLL);
                // SPI_GETWHEELSCROLLLINES (3, recorded) lines per notch.
                scrollBy(hwnd, -Math.trunc(((wparam >> 16) / 120) * 3), 0);
                return 0;
            }
            case EM_POSFROMCHAR: {
                const index = wparam >>> 0;
                if (index >= textOf(hwnd).length) return -1;
                const [x, y] = pointOf(hwnd, layout(hwnd), index);
                return pack(x, y);
            }
            case EM_CHARFROMPOS: {
                const x = (lparam << 16) >> 16, y = lparam >> 16, [width, height] = clientSize(hwnd);
                if (x < 0 || y < 0 || x >= width || y >= height) return -1;
                const { index, line } = boundaryAt(hwnd, layout(hwnd), x, y);
                return pack(index, line);
            }
            case WM_LBUTTONDOWN: case WM_LBUTTONDBLCLK: {
                const state = stateOf(hwnd, message), x = (lparam << 16) >> 16, y = lparam >> 16;
                if (windows.getFocus?.() !== hwnd) call("user32!SetFocus", hwnd);
                const lay = layout(hwnd), { index, line } = boundaryAt(hwnd, lay, x, y);
                if (message === WM_LBUTTONDBLCLK) {
                    // The word under the pointer and its trailing spaces (Wine's EDIT_WM_LButtonDblClk).
                    const row = lay.lines[line], text = textOf(hwnd).slice(row.start, row.end);
                    state.anchor = row.start + wordBreak(text, index - row.start, false);
                    moveTo(hwnd, row.start + wordBreak(text, index - row.start, true), true);
                    return 0;
                }
                state.selecting = true;
                state.drag = [0, 0];
                call("user32!SetCapture", hwnd);
                call("user32!SetTimer", hwnd, autoScrollTimer, 100, 0);
                moveTo(hwnd, index, (wparam & MK_SHIFT) !== 0);
                return 0;
            }
            case WM_MOUSEMOVE: {
                const state = stateOf(hwnd, message);
                if (!state.selecting || !(wparam & MK_LBUTTON)) return 0;
                const x = (lparam << 16) >> 16, y = lparam >> 16;
                state.drag = outsideOf(hwnd, x, y);
                const { index } = boundaryAt(hwnd, layout(hwnd), x, y);
                if (index !== state.caret) moveTo(hwnd, index, true);
                return 0;
            }
            case WM_TIMER: {
                if ((wparam >>> 0) !== autoScrollTimer) return defWindowProc(hwnd, message, wparam, lparam);
                const state = stateOf(hwnd, message), [dx, dy] = state.drag;
                if (!state.selecting || (!dx && !dy)) return 0;
                const text = textOf(hwnd), lay = layout(hwnd), line = lineIndexOf(lay, state.caret);
                let target = dx < 0 ? stepLeft(text, state.caret) : dx > 0 ? stepRight(text, state.caret) : state.caret;
                if (dy && lay.multiline) {
                    const row = Math.max(0, Math.min(line + dy, lay.lines.length - 1));
                    target = boundaryAt(hwnd, lay, pointOf(hwnd, lay, target)[0], lineTop(lay, lay.lines[row])).index;
                }
                if (target !== state.caret) moveTo(hwnd, target, true);
                return 0;
            }
            case WM_LBUTTONUP: {
                const state = stateOf(hwnd, message);
                if (state.selecting) { state.selecting = false; call("user32!KillTimer", hwnd, autoScrollTimer); call("user32!ReleaseCapture"); }
                return 0;
            }
            case WM_CAPTURECHANGED: {
                const state = stateOf(hwnd, message);
                if (state.selecting) call("user32!KillTimer", hwnd, autoScrollTimer);
                state.selecting = false;
                return 0;
            }
            case WM_CONTEXTMENU: openContextMenu(hwnd, lparam); return 0;
            case WM_COPY: copy(hwnd); return 0;
            case WM_CUT: cut(hwnd); return 0;
            case WM_CLEAR: clear(hwnd); return 0;
            case WM_PASTE: paste(hwnd); return 0;
            // The edit owns the clipboard after a copy; it keeps nothing to free, so it answers as DefWindowProc does.
            case 0x0307: return 0; // WM_DESTROYCLIPBOARD
        }
        if (message >= 0x00b0 && message <= 0x00da) throw failEdit("EM message 0x" + message.toString(16) + " is not implemented");
        return defWindowProc(hwnd, message, wparam, lparam);
    }

    // The engine's internals a variant drives (richedit-class.mjs): the layout and hit test, the clipboard text,
    // text replacement with the edit's rules, the caret and the font cache.
    const engine = {
        layout, boundaryAt, pointOf, lineIndexOf, selection: hwnd => selection(stateOf(hwnd)), clipboardText,
        replace: (hwnd, start, end, text, undoable) => { const done = replace(hwnd, start, end, text, undoable); moveCaret(hwnd); return done; },
        forgetFonts: hwnd => { stateOf(hwnd).fonts.clear(); measuringFont = 0; },
        refresh: hwnd => { scrollCaret(hwnd); if (windows.isWindowVisible(hwnd)) windows.invalidateShownWindow(hwnd); moveCaret(hwnd); },
        metricsOf, fontOf, displayed, advance: (hwnd, font, unit) => advanceOf(metricsOf(hwnd, font), unit), setText: (hwnd, text) => setText(hwnd, text),
        // A multiline edit's scroll position: [x pixels, the first visible line's top in pixels], and moving it.
        scrollPosition: hwnd => { const lay = layout(hwnd); return [stateOf(hwnd).scrollX, lay.firstTop]; },
        scrollTo: (hwnd, x, y) => {
            const lay = layout(hwnd), state = stateOf(hwnd);
            let line = 0;
            while (line + 1 < lay.lines.length && lay.lines[line + 1].top <= y) line++;
            scrollBy(hwnd, line - state.firstLine, x - state.scrollX);
        },
        invalidate: hwnd => { if (windows.isWindowVisible(hwnd)) windows.invalidateShownWindow(hwnd); },
        notify,
    };
    return { name: context.className ?? "Edit", style: 0x4000 | 0x0080 | 0x0008, extraBytes: 4, cursor: context.cursor, procedure: editProcedure, engine };
}
