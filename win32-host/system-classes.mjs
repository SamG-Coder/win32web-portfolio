// The BUTTON and STATIC system classes for the browser host (lane D2 of #329, decision 0170).
//
// Each class's window procedure is a host function that win32-host registers as an ordinary
// WNDPROC token (dynamicLibraries), and window-state registers the class as a system class
// (registerSystemClass). CreateWindowExW, GetClassInfoW, GetWindowLong(GWL_WNDPROC), subclassing
// with SetWindowLong and CallWindowProcW therefore treat it like any other window procedure. That
// is how WinForms drives these classes: it creates "BUTTON" or "STATIC", subclasses the window and
// forwards the messages it does not handle with CallWindowProcW.
//
// Measured on Windows 11 x86 inside the Common Controls 6 context that EnableVisualStyles activates
// (Stage 497, hidden controls under a hidden parent):
// - Styles are kept as given. BM_SETSTYLE replaces the low 16 bits.
// - WM_GETDLGCODE: DLGC_BUTTON | DLGC_UNDEFPUSHBUTTON (0x2020) for BS_PUSHBUTTON,
//   DLGC_BUTTON | DLGC_DEFPUSHBUTTON (0x2010) for BS_DEFPUSHBUTTON, DLGC_BUTTON for BS_OWNERDRAW;
//   DLGC_STATIC (0x100) for STATIC.
// - BM_GETSTATE: BST_PUSHED 4, BST_FOCUS 8 and BST_HOT 0x200, plus two tracking bits it reports
//   too: 0x20 while pressed by the mouse or Space, 0x40 while the mouse holds capture.
// - The left button presses: capture, pushed, then focus. Moving outside clears pushed; releasing
//   inside clicks. Space presses and its release clicks; Enter does nothing. BM_CLICK sends the
//   button WM_LBUTTONDOWN and WM_LBUTTONUP at (0, 0), so it clicks even a disabled button.
// - A click is WM_COMMAND(MAKEWPARAM(id, BN_CLICKED), hwnd) to the parent. BS_NOTIFY adds
//   BN_SETFOCUS, BN_KILLFOCUS and BN_DOUBLECLICKED (a double click that does not press).
// - The first WM_MOUSEMOVE makes the button hot and sends WM_NOTIFY BCN_HOTITEMCHANGE
//   (HICF_ENTERING | HICF_MOUSE) to the parent.
// - BS_OWNERDRAW paints by sending WM_CTLCOLORBTN twice, then WM_DRAWITEM (ODT_BUTTON,
//   ODA_DRAWENTIRE, itemID 0xFF000000, the ODS_* state with ODS_NOACCEL | ODS_NOFOCUSRECT).
// - STATIC answers WM_NCHITTEST with HTTRANSPARENT unless SS_NOTIFY.
// Stage 499 adds check boxes, three-state boxes, radio buttons and group boxes (see autoCheck,
// paintCheck and paintGroupBox, and decision 0170). Anything outside these (other button types,
// layout styles on check boxes and radio buttons) is a named error.

import { systemCursorHandle } from "./window-cursor.mjs";
import { createEditClass } from "./edit-class.mjs";
import { createProgressClass } from "./progress-class.mjs";
import { createToolTipClass } from "./tooltip-class.mjs";
import { createMenuClass, menuHostFor } from "./menu-host.mjs";
import { createListBoxClass } from "./listbox-class.mjs";
import { createScrollBarClass } from "./scrollbar-class.mjs";
import { systemMetric } from "./system-metrics.mjs";
import { createComboBoxClasses } from "./combobox-class.mjs";
import { createTrackBarClass } from "./trackbar-class.mjs";
import { createTabControlClass } from "./tabcontrol-class.mjs";
import { createTreeViewClass } from "./treeview-class.mjs";
import { createHeaderClass } from "./header-class.mjs";
import { createListViewClass } from "./listview-class.mjs";
import { createMonthCalendarClass } from "./monthcal-class.mjs";
import { createDateTimePickerClass } from "./datetimepicker-class.mjs";
import { createRichEditClass } from "./richedit-class.mjs";

const WM_CREATE = 0x0001, WM_NOTIFYFORMAT_MESSAGE = 0x0055, WM_CHANGEUISTATE = 0x0127, WM_QUERYUISTATE = 0x0129,
    UIS_INITIALIZE = 3;
const WM_SETFOCUS = 0x0007, WM_KILLFOCUS = 0x0008, WM_ENABLE = 0x000a, WM_SETTEXT = 0x000c, WM_GETTEXT = 0x000d,
    WM_GETTEXTLENGTH = 0x000e, WM_PAINT = 0x000f, WM_SETFONT = 0x0030, WM_GETFONT = 0x0031, WM_DRAWITEM = 0x002b,
    WM_NOTIFY = 0x004e, WM_NCDESTROY = 0x0082, WM_NCHITTEST = 0x0084, WM_GETDLGCODE = 0x0087, WM_KEYDOWN = 0x0100,
    WM_KEYUP = 0x0101, WM_CHAR = 0x0102, WM_COMMAND = 0x0111, WM_CTLCOLORBTN = 0x0135, WM_MOUSEMOVE = 0x0200, WM_LBUTTONDOWN = 0x0201,
    WM_LBUTTONUP = 0x0202, WM_LBUTTONDBLCLK = 0x0203, WM_CAPTURECHANGED = 0x0215, WM_MOUSELEAVE = 0x02a3,
    WM_PRINTCLIENT = 0x0318;
const BM_GETCHECK = 0x00f0, BM_SETCHECK = 0x00f1, BM_GETSTATE = 0x00f2, BM_SETSTATE = 0x00f3, BM_SETSTYLE = 0x00f4,
    BM_CLICK = 0x00f5;
const BST_PUSHED = 0x4, BST_FOCUS = 0x8, BST_HOT = 0x200, PRESSED = 0x20, CAPTURED = 0x40;
const BN_CLICKED = 0, BN_DOUBLECLICKED = 5, BN_SETFOCUS = 6, BN_KILLFOCUS = 7, BCN_HOTITEMCHANGE = -1249;
const HICF_MOUSE = 0x1, HICF_ENTERING = 0x10, HICF_LEAVING = 0x20;
const NM_CUSTOMDRAW = -12, CDDS_PREPAINT = 1, CDDS_PREERASE = 3, CDRF_DODEFAULT = 0;
const CDIS_SELECTED = 0x1, CDIS_DISABLED = 0x4, CDIS_FOCUS = 0x10, CDIS_HOT = 0x40;
const BP_RADIOBUTTON = 2, BP_CHECKBOX = 3, BP_GROUPBOX = 4, GBS_NORMAL = 1, GBS_DISABLED = 2, CDIS_SHOWKEYBOARDCUES = 0x200;
// Check-box and radio glyph size and text offset, and the group-box caption offset (96 DPI, measured).
// BS_LEFTTEXT, BS_ICON, BS_BITMAP, the BS_LEFT..BS_VCENTER alignments, BS_PUSHLIKE, BS_MULTILINE, BS_FLAT.
const CHECK_LAYOUT_STYLES = 0x20 | 0x40 | 0x80 | 0xf00 | 0x1000 | 0x2000 | 0x8000;
const CHECK_GLYPH = 13, CHECK_TEXT_LEFT = 16, GROUP_TEXT_LEFT = 9;
const BP_PUSHBUTTON = 1, PBS_NORMAL = 1, PBS_HOT = 2, PBS_PRESSED = 3, PBS_DISABLED = 4, PBS_DEFAULTED = 5;
const TMT_TEXTCOLOR = 3803, TRANSPARENT = 1, WM_CTLCOLORSTATIC = 0x0138;
const DT_CENTER = 0x1, DT_RIGHT = 0x2, DT_VCENTER = 0x4, DT_WORDBREAK = 0x10, DT_SINGLELINE = 0x20, DT_EXPANDTABS = 0x40,
    DT_CALCRECT = 0x400, DT_NOPREFIX = 0x800, DT_HIDEPREFIX = 0x100000;
const COLOR_3DSHADOW = 16, COLOR_3DHILIGHT = 20, COLOR_WINDOWFRAME = 6, COLOR_BTNTEXT = 18;
const DFC_BUTTON = 4, DFCS_BUTTONCHECK = 0x0, DFCS_BUTTONRADIO = 0x4, DFCS_BUTTON3STATE = 0x8, DFCS_BUTTONPUSH = 0x10,
    DFCS_INACTIVE = 0x100, DFCS_PUSHED = 0x200, DFCS_CHECKED = 0x400, DFCS_FLAT = 0x4000;
const UISF_HIDEFOCUS = 0x1, UISF_HIDEACCEL = 0x2, BS_FLAT = 0x8000, BS_LEFT = 0x100, BS_VCENTER = 0xc00, BS_MULTILINE = 0x2000;
const SS_TYPEMASK = 0x1f, SS_LEFT = 0, SS_CENTER = 1, SS_RIGHT = 2, SS_NOPREFIX = 0x80;
const BS_PUSHBUTTON = 0, BS_DEFPUSHBUTTON = 1, BS_CHECKBOX = 2, BS_AUTOCHECKBOX = 3, BS_RADIOBUTTON = 4, BS_3STATE = 5,
    BS_AUTO3STATE = 6, BS_GROUPBOX = 7, BS_AUTORADIOBUTTON = 9, BS_OWNERDRAW = 0xb, BS_NOTIFY = 0x4000, BS_TYPEMASK = 0xf;
const DLGC_DEFPUSHBUTTON = 0x10, DLGC_RADIOBUTTON = 0x40, DLGC_UNDEFPUSHBUTTON = 0x20, DLGC_STATIC = 0x100, DLGC_BUTTON = 0x2000;
const BST_CHECKMASK = 0x3, WS_GROUP = 0x00020000, WS_TABSTOP = 0x00010000;
const implementedTypes = new Set([BS_PUSHBUTTON, BS_DEFPUSHBUTTON, BS_CHECKBOX, BS_AUTOCHECKBOX, BS_RADIOBUTTON, BS_3STATE,
    BS_AUTO3STATE, BS_GROUPBOX, BS_AUTORADIOBUTTON, BS_OWNERDRAW]);
const isCheckBox = type => type === BS_CHECKBOX || type === BS_AUTOCHECKBOX || type === BS_3STATE || type === BS_AUTO3STATE;
const isRadio = type => type === BS_RADIOBUTTON || type === BS_AUTORADIOBUTTON;
const SS_NOTIFY = 0x100, HTTRANSPARENT = -1, VK_SPACE = 0x20;
const ODT_BUTTON = 4, ODA_DRAWENTIRE = 1, ODS_SELECTED = 0x1, ODS_DISABLED = 0x4, ODS_FOCUS = 0x10,
    ODS_NOACCEL = 0x100, ODS_NOFOCUSRECT = 0x200;
const GWL_STYLE = -16, GWL_ID = -12;
const pageBytes = 65536;

const typeNames = ["BS_PUSHBUTTON", "BS_DEFPUSHBUTTON", "BS_CHECKBOX", "BS_AUTOCHECKBOX", "BS_RADIOBUTTON", "BS_3STATE",
    "BS_AUTO3STATE", "BS_GROUPBOX", "BS_USERBUTTON", "BS_AUTORADIOBUTTON", "BS_PUSHBOX", "BS_OWNERDRAW",
    "BS_SPLITBUTTON", "BS_DEFSPLITBUTTON", "BS_COMMANDLINK", "BS_DEFCOMMANDLINK"];

// context: { memory, windows, defWindowProc(hwnd, message, wparam, lparam), mouse (mouse-input's
// mouseState: setCapture, releaseCapture, getCapture), windowPaint() (window-paint.mjs's imports:
// beginPaint and endPaint, for WM_PAINT; Stage 520), windowDC() (display-context.mjs's DCs, for EDIT's
// redraw and border; Stage 521) }.
// Returns [{ name, style, extraBytes, cursor, procedure(hwnd, message, wparam, lparam) }].
export function createSystemClasses({ memory, windows, defWindowProc: basicDefault, mouse, windowPaint, windowDC, createWindow, callFunction }) {
    // The launch's native registry (gdi32, user32 DrawTextW, uxtheme), connected by resource-host
    // once it exists; painting uses it.
    let native = null;
    // Unhandled messages go to the launch's typed DefWindowProcW (user32-host: frame, child geometry,
    // mouse, activation, show, text and WM_CTLCOLOR* defaults) once the registry is connected,
    // else to window-state's basic default procedure.
    const defWindowProc = (hwnd, message, wparam, lparam) => native?.["user32!DefWindowProcW"]
        ? native["user32!DefWindowProcW"]({ memory: memoryNow(), system: 0 }, hwnd, message, wparam, lparam)
        : basicDefault(hwnd, message, wparam, lparam);
    const call = (name, ...args) => {
        const entry = native?.[name];
        if (!entry) throw fail("system classes", "painting needs " + name + " from the launch's native registry");
        return entry({ memory: memoryNow(), system: 0 }, ...args);
    };
    const memoryNow = () => windows.guestMemory?.() ?? memory;
    const fail = (name, problem) => Error("StandardWasm " + name + ": " + problem);

    // A guest scratch page for the structures notifications point at (NMHDR, DRAWITEMSTRUCT).
    // Nested sends get their own page, as CreateWindowExW's frames do.
    const frames = [];
    let depth = 0;
    function withFrame(body) {
        const frame = frames[depth] ??= memoryNow().grow(1) * pageBytes;
        depth++;
        try { return body(frame); } finally { depth--; }
    }
    const view = () => new DataView(memoryNow().buffer);
    // WM_PAINT: BeginPaint into a scratch PAINTSTRUCT, draw, EndPaint. Answers 0. comctl32 v6 paints its
    // controls through a buffer (uxtheme's buffered paint), so draw renders into a 32-bpp memory DC the
    // client area's size, which is then copied onto the paint DC: GDI text in the buffer blends as on a
    // memory DC, not as on a window surface (decision 0209; Stages 520 and 521 record both).
    // after, when given, draws onto the paint DC once the buffer is copied (a focused EDIT's line, Stage 631).
    function paintWindow(hwnd, draw, after) {
        const paint = windowPaint?.();
        if (!paint) throw fail("system classes", "WM_PAINT needs the launch's window paint host");
        return withFrame(frame => {
            const hdc = paint.beginPaint(hwnd, frame);
            try {
                if (hdc) {
                    drawBuffered(hwnd, hdc, draw);
                    after?.(hdc);
                }
            } finally {
                paint.endPaint(hwnd, frame);
            }
            return 0;
        });
    }
    // area, when given, is the [left, top, right, bottom] part of the buffer copied (EDIT's focus redraw).
    function drawBuffered(hwnd, hdc, draw, area) {
        const [width, height] = clientSize(hwnd);
        if (width <= 0 || height <= 0) return;
        const [left, top, right, bottom] = area ?? [0, 0, width, height];
        const buffer = call("gdi32!CreateCompatibleDC", hdc);
        const bitmap = call("gdi32!CreateBitmap", width, height, 1, 32, 0);
        const previous = call("gdi32!SelectObject", buffer, bitmap);
        try {
            draw(buffer);
            if (right > left && bottom > top) call("gdi32!BitBlt", hdc, left, top, right - left, bottom - top, buffer, left, top, 0x00cc0020);
        } finally {
            call("gdi32!SelectObject", buffer, previous);
            call("gdi32!DeleteObject", bitmap);
            call("gdi32!DeleteDC", buffer);
        }
    }
    const send = (hwnd, message, wparam, lparam) => windows.dispatchWindowMessage(hwnd, message, wparam | 0, lparam | 0) | 0;
    const parentOf = hwnd => windows.getWindowAttributes(hwnd)?.parent >>> 0;
    const style = hwnd => windows.getWindowLong(hwnd, GWL_STYLE, () => {}) >>> 0;
    const idOf = hwnd => windows.getWindowLong(hwnd, GWL_ID, () => {}) | 0;
    const clientSize = hwnd => {
        const [left, top, right, bottom] = windows.getWindowGeometry(hwnd)?.client ?? [0, 0, 0, 0];
        return [right - left, bottom - top];
    };
    const pointOf = lparam => [(lparam << 16) >> 16, lparam >> 16];

    // Text and font, shared by both classes (WM_SETTEXT, WM_GETTEXT, WM_GETTEXTLENGTH, WM_SETFONT,
    // WM_GETFONT).
    const fonts = new Map();
    function textMessage(hwnd, message, wparam, lparam) {
        switch (message) {
            case WM_SETTEXT: {
                let text = "";
                if ((lparam >>> 0) !== 0) for (let at = lparam >>> 0; ; at += 2) {
                    const unit = view().getUint16(at, true);
                    if (unit === 0) break;
                    text += String.fromCharCode(unit);
                }
                windows.setWindowTitle(hwnd, text);
                return 1;
            }
            case WM_GETTEXT: {
                const text = windows.getWindowTitle(hwnd) ?? "", capacity = wparam >>> 0, at = lparam >>> 0;
                if (capacity === 0 || at === 0) return 0;
                const count = Math.min(text.length, capacity - 1);
                const data = view();
                for (let i = 0; i < count; i++) data.setUint16(at + 2 * i, text.charCodeAt(i), true);
                data.setUint16(at + 2 * count, 0, true);
                return count;
            }
            case WM_GETTEXTLENGTH: return (windows.getWindowTitle(hwnd) ?? "").length;
            case WM_SETFONT: fonts.set(hwnd >>> 0, wparam >>> 0); return 0;
            case WM_GETFONT: return fonts.get(hwnd >>> 0) ?? 0;
        }
        return undefined;
    }

    // ------------------------------------------------------------------------------- BUTTON
    const buttons = new Map();   // hwnd -> state bits
    function notify(hwnd, code) {
        const parent = parentOf(hwnd);
        if (parent) send(parent, WM_COMMAND, (code << 16) | (idOf(hwnd) & 0xffff), hwnd);
    }
    function buttonType(hwnd) {
        const type = style(hwnd) & BS_TYPEMASK;
        if (!implementedTypes.has(type)) throw fail("BUTTON", typeNames[type] + " buttons are not implemented");
        return type;
    }
    function setState(hwnd, bits) { buttons.set(hwnd >>> 0, bits); }

    // A click's effect on automatic buttons, before BN_CLICKED: an automatic check box toggles, an
    // automatic three-state box cycles unchecked, checked, indeterminate, and an automatic radio
    // button checks itself and unchecks the other radio buttons of its group (the
    // siblings from the nearest WS_GROUP at or before it up to the next WS_GROUP). Each change is a
    // BM_SETCHECK sent through the window's procedure, so subclasses see it (Stage 499).
    function autoCheck(hwnd) {
        const type = buttonType(hwnd), check = stateOf(hwnd) & BST_CHECKMASK;
        if (type === BS_AUTOCHECKBOX) send(hwnd, BM_SETCHECK, check ? 0 : 1, 0);
        else if (type === BS_AUTO3STATE) send(hwnd, BM_SETCHECK, (check + 1) % 3, 0);
        else if (type === BS_AUTORADIOBUTTON) {
            const siblings = windows.childWindows(parentOf(hwnd)) ?? [], at = siblings.indexOf(hwnd >>> 0);
            let first = at;
            while (first > 0 && !(style(siblings[first]) & WS_GROUP)) first--;
            let last = at;
            while (last + 1 < siblings.length && !(style(siblings[last + 1]) & WS_GROUP)) last++;
            // As user32's group walk: siblings that answer DLGC_RADIOBUTTON are unchecked.
            for (let i = first; i <= last; i++) {
                const sibling = siblings[i];
                if (sibling !== (hwnd >>> 0) && send(sibling, WM_GETDLGCODE, 0, 0) & DLGC_RADIOBUTTON)
                    send(sibling, BM_SETCHECK, 0, 0);
            }
            send(hwnd, BM_SETCHECK, 1, 0);
        }
    }
    const stateOf = hwnd => buttons.get(hwnd >>> 0) ?? 0;
    function release(hwnd) {
        const state = stateOf(hwnd);
        setState(hwnd, state & ~(PRESSED | CAPTURED | BST_PUSHED));
        if ((state & CAPTURED) && mouse.getCapture() === (hwnd >>> 0)) mouse.releaseCapture({ system: 0 });
    }
    function inside(hwnd, lparam) {
        const [x, y] = pointOf(lparam), [width, height] = clientSize(hwnd);
        return x >= 0 && y >= 0 && x < width && y < height;
    }
    function hot(hwnd) {
        const state = stateOf(hwnd);
        if (state & BST_HOT) return;
        setState(hwnd, state | BST_HOT);
        hotNotify(hwnd, HICF_ENTERING | HICF_MOUSE);
    }
    function hotNotify(hwnd, flags) {
        const parent = parentOf(hwnd);
        if (!parent) return;
        // NMBCHOTITEM: NMHDR (hwndFrom, idFrom, code), dwFlags.
        withFrame(frame => {
            const data = view();
            data.setUint32(frame, hwnd >>> 0, true);
            data.setUint32(frame + 4, idOf(hwnd) >>> 0, true);
            data.setInt32(frame + 8, BCN_HOTITEMCHANGE, true);
            data.setUint32(frame + 12, flags, true);
            send(parent, WM_NOTIFY, idOf(hwnd), frame);
        });
    }

    // Writes text as a NUL-terminated UTF-16 string at `at` and returns the address.
    function writeString(at, text) {
        const data = view();
        for (let i = 0; i < text.length; i++) data.setUint16(at + 2 * i, text.charCodeAt(i), true);
        data.setUint16(at + 2 * text.length, 0, true);
        return at;
    }
    const writeRect = (at, rect) => { rect.forEach((value, i) => view().setInt32(at + 4 * i, value, true)); return at; };

    // Native themed push-button painting, as comctl32 v6 does it (Stage 498):
    //   DrawThemeParentBackground (WM_ERASEBKGND, then WM_PRINTCLIENT(PRF_CLIENT) to the parent),
    //   WM_CTLCOLORBTN, NM_CUSTOMDRAW at CDDS_PREERASE and CDDS_PREPAINT, the BP_PUSHBUTTON
    //   background in its state, then the text centred in the part's content rectangle in the
    //   state's TMT_TEXTCOLOR, transparently, prefixes hidden (the UI state hides keyboard cues).
    // States: disabled PBS_DISABLED, pushed PBS_PRESSED, hot PBS_HOT, BS_DEFPUSHBUTTON
    // PBS_DEFAULTED, else PBS_NORMAL. Focus changes nothing visible: no focus rectangle while
    // cues are hidden.
    function paintPushButton(hwnd, hdc) {
        if (!buttonThemed(hwnd)) { paintClassicPushButton(hwnd, hdc); return; }
        const parent = parentOf(hwnd), state = stateOf(hwnd), [width, height] = clientSize(hwnd);
        const enabled = windows.isWindowEnabled(hwnd);
        withFrame(frame => {
            const rect = writeRect(frame, [0, 0, width, height]), content = frame + 16, color = frame + 32, name = frame + 64;
            call("uxtheme!DrawThemeParentBackground", hwnd, hdc, 0);
            // The parent's button brush fills the client area before the themed part (measured: a
            // parent that paints no background still leaves COLOR_3DFACE around the part's corners).
            const brush = parent ? send(parent, WM_CTLCOLORBTN, hdc, hwnd) : 0;
            if (brush) call("user32!FillRect", hdc, rect, brush);
            const itemState = (state & BST_PUSHED ? CDIS_SELECTED : 0) | (enabled ? 0 : CDIS_DISABLED) |
                (state & BST_FOCUS ? CDIS_FOCUS : 0) | (state & BST_HOT ? CDIS_HOT : 0);
            for (const stage of [CDDS_PREERASE, CDDS_PREPAINT]) {
                const result = customDraw(hwnd, parent, stage, hdc, [0, 0, width, height], itemState);
                if (result !== CDRF_DODEFAULT)
                    throw fail("BUTTON", "NM_CUSTOMDRAW result 0x" + (result >>> 0).toString(16) + " is not implemented");
            }
            const partState = !enabled ? PBS_DISABLED : state & BST_PUSHED ? PBS_PRESSED : state & BST_HOT ? PBS_HOT :
                (style(hwnd) & BS_TYPEMASK) === BS_DEFPUSHBUTTON ? PBS_DEFAULTED : PBS_NORMAL;
            const theme = call("uxtheme!OpenThemeData", hwnd, writeString(name, "Button"));
            if (!theme) throw fail("BUTTON", "themed painting needs the Button theme class");
            try {
                call("uxtheme!DrawThemeBackground", theme, hdc, BP_PUSHBUTTON, partState, rect, 0);
                call("uxtheme!GetThemeBackgroundContentRect", theme, hdc, BP_PUSHBUTTON, partState, rect, content);
                call("uxtheme!GetThemeColor", theme, BP_PUSHBUTTON, partState, TMT_TEXTCOLOR, color);
                const text = windows.getWindowTitle(hwnd) ?? "";
                if (text) {
                    const saved = call("gdi32!SaveDC", hdc);
                    try {
                        const font = fonts.get(hwnd >>> 0);
                        if (font) call("gdi32!SelectObject", hdc, font);
                        call("gdi32!SetTextColor", hdc, view().getUint32(color, true));
                        call("gdi32!SetBkMode", hdc, TRANSPARENT);
                        call("user32!DrawTextW", hdc, writeString(name, text), -1, content,
                            DT_CENTER | DT_VCENTER | DT_SINGLELINE | DT_HIDEPREFIX);
                    } finally {
                        call("gdi32!RestoreDC", hdc, saved);
                    }
                }
            } finally {
                call("uxtheme!CloseThemeData", theme);
            }
        });
    }

    // Whether the Button theme class opens for the window: false when visual styles are off.
    function buttonThemed(hwnd) {
        return withFrame(frame => {
            const theme = call("uxtheme!OpenThemeData", hwnd, writeString(frame, "Button"));
            if (theme) call("uxtheme!CloseThemeData", theme);
            return theme !== 0;
        });
    }

    // Visual styles off: user32's (comctl32 v5's) classic buttons, the documented classic look with Wine's
    // geometry (button.c PB_Paint, CB_Paint, BUTTON_DrawLabel; TO RECORD against a Windows oracle). No
    // NM_CUSTOMDRAW and no DrawThemeParentBackground: those are comctl32 v6's.
    // The label: the text in the window's font, transparently, in COLOR_BTNTEXT; disabled, embossed as
    // DrawState's DSS_DISABLED draws it (COLOR_BTNHIGHLIGHT one pixel down and right, then COLOR_BTNSHADOW);
    // prefixes hidden while the UI state hides accelerators (UISF_HIDEACCEL). Returns the text's rectangle.
    function drawClassicLabel(hwnd, hdc, rect, format, frame) {
        const text = windows.getWindowTitle(hwnd) ?? "";
        if (!text) return null;
        const cues = send(hwnd, WM_QUERYUISTATE, 0, 0);
        format |= cues & UISF_HIDEACCEL ? DT_HIDEPREFIX : 0;
        const saved = call("gdi32!SaveDC", hdc);
        try {
            const font = fonts.get(hwnd >>> 0);
            if (font) call("gdi32!SelectObject", hdc, font);
            call("gdi32!SetBkMode", hdc, TRANSPARENT);
            const label = writeString(frame + 64, text);
            const draw = (box, color) => {
                call("gdi32!SetTextColor", hdc, call("user32!GetSysColor", color));
                call("user32!DrawTextW", hdc, label, -1, writeRect(frame + 32, box), format);
            };
            if (windows.isWindowEnabled(hwnd)) draw(rect, COLOR_BTNTEXT);
            else {
                draw([rect[0] + 1, rect[1] + 1, rect[2] + 1, rect[3] + 1], COLOR_3DHILIGHT);
                draw(rect, COLOR_3DSHADOW);
            }
            // The text's own extent, for the focus rectangle: DT_CALCRECT from the rectangle's left and top, then
            // placed as the format places it (centred, or vertically centred).
            call("user32!DrawTextW", hdc, label, -1, writeRect(frame + 32, rect), (format & ~(DT_VCENTER | DT_CENTER)) | DT_CALCRECT);
            const width = view().getInt32(frame + 40, true) - rect[0], height = view().getInt32(frame + 44, true) - rect[1];
            const left = format & DT_CENTER ? rect[0] + Math.trunc((rect[2] - rect[0] - width) / 2) : rect[0];
            const top = format & DT_VCENTER ? rect[1] + Math.trunc((rect[3] - rect[1] - height) / 2) : rect[1];
            return [left, top, left + width, top + height];
        } finally {
            call("gdi32!RestoreDC", hdc, saved);
        }
    }
    const focusShown = (hwnd, state) => (state & BST_FOCUS) !== 0 && !(send(hwnd, WM_QUERYUISTATE, 0, 0) & UISF_HIDEFOCUS);

    // Classic push buttons: the parent's WM_CTLCOLORBTN (asked, its brush unused: the colours are fixed);
    // BS_DEFPUSHBUTTON first draws a one-pixel COLOR_WINDOWFRAME frame and the rest inside it; then
    // DrawFrameControl(DFC_BUTTON, DFCS_BUTTONPUSH) with DFCS_PUSHED while pushed (DFCS_FLAT for the default
    // button) and DFCS_CHECKED for a checked state; the label centred on one line inside the edges, one
    // pixel down and right while pushed; with focus shown, a focus rectangle 3 pixels inside the edge.
    function paintClassicPushButton(hwnd, hdc) {
        const parent = parentOf(hwnd), state = stateOf(hwnd), [width, height] = clientSize(hwnd);
        if (style(hwnd) & BS_FLAT) throw fail("BUTTON", "classic (visual styles off) BS_FLAT push buttons are not implemented");
        withFrame(frame => {
            if (parent) send(parent, WM_CTLCOLORBTN, hdc, hwnd);
            let rect = [0, 0, width, height];
            const isDefault = (style(hwnd) & BS_TYPEMASK) === BS_DEFPUSHBUTTON, pushed = (state & BST_PUSHED) !== 0;
            if (isDefault) {
                call("user32!FillRect", hdc, writeRect(frame, rect), call("user32!GetSysColorBrush", COLOR_WINDOWFRAME));
                rect = [1, 1, width - 1, height - 1];
            }
            const flags = DFCS_BUTTONPUSH | (pushed ? (isDefault ? DFCS_FLAT : DFCS_PUSHED) : 0) |
                (state & BST_CHECKMASK ? DFCS_CHECKED : 0);
            call("user32!DrawFrameControl", hdc, writeRect(frame, rect), DFC_BUTTON, flags);
            const shift = pushed ? 1 : 0;
            drawClassicLabel(hwnd, hdc, [rect[0] + 2 + shift, rect[1] + 2 + shift, rect[2] - 2 + shift, rect[3] - 2 + shift],
                DT_CENTER | DT_VCENTER | DT_SINGLELINE, frame);
            if (focusShown(hwnd, state)) call("user32!DrawFocusRect", hdc, writeRect(frame, [rect[0] + 3, rect[1] + 3, rect[2] - 3, rect[3] - 3]));
        });
    }

    // Classic check boxes, three-state boxes and radio buttons: the parent's WM_CTLCOLORSTATIC brush over the
    // client area; the 13 x 13 glyph at the left, centred vertically, as DrawFrameControl(DFC_BUTTON,
    // DFCS_BUTTONRADIO / DFCS_BUTTONCHECK, or DFCS_BUTTON3STATE while indeterminate) with DFCS_CHECKED when
    // checked or indeterminate, DFCS_PUSHED while pushed and DFCS_INACTIVE when disabled; the label from x 16
    // (the themed layout's measured offset; TO RECORD the classic one), centred vertically on one line; with
    // focus shown, a focus rectangle around the text widened by a pixel each side.
    function paintClassicCheck(hwnd, hdc, type) {
        const parent = parentOf(hwnd), state = stateOf(hwnd), [width, height] = clientSize(hwnd);
        const enabled = windows.isWindowEnabled(hwnd), check = state & BST_CHECKMASK;
        withFrame(frame => {
            const brush = parent ? send(parent, WM_CTLCOLORSTATIC, hdc, hwnd) : 0;
            if (brush) call("user32!FillRect", hdc, writeRect(frame, [0, 0, width, height]), brush);
            const kind = isRadio(type) ? DFCS_BUTTONRADIO : check === 2 ? DFCS_BUTTON3STATE : DFCS_BUTTONCHECK;
            const flags = kind | (check ? DFCS_CHECKED : 0) | (state & BST_PUSHED ? DFCS_PUSHED : 0) | (enabled ? 0 : DFCS_INACTIVE);
            const top = Math.floor((height - CHECK_GLYPH) / 2);
            call("user32!DrawFrameControl", hdc, writeRect(frame, [0, top, CHECK_GLYPH, top + CHECK_GLYPH]), DFC_BUTTON, flags);
            const label = checkLabel(hwnd, hdc, width, height, frame + 256);
            const text = drawClassicLabel(hwnd, hdc, label.rect, label.format, frame);
            if (text && focusShown(hwnd, state))
                call("user32!DrawFocusRect", hdc, writeRect(frame, [Math.max(0, text[0] - 1), Math.max(0, text[1]), Math.min(width, text[2] + 1), Math.min(height, text[3])]));
        });
    }

    // Draws the button's text in `rect` with the window's font: in the part state's TMT_TEXTCOLOR when
    // the theme defines one (the disabled states), else in the DC colour the parent's WM_CTLCOLOR*
    // answer set; transparently, prefixes hidden. `scratch` is guest space for the colour and text.
    function drawButtonText(hwnd, hdc, theme, part, partState, rect, format, scratch) {
        const text = windows.getWindowTitle(hwnd) ?? "";
        if (!text) return;
        const saved = call("gdi32!SaveDC", hdc);
        try {
            const font = fonts.get(hwnd >>> 0);
            if (font) call("gdi32!SelectObject", hdc, font);
            if (call("uxtheme!GetThemeColor", theme, part, partState, TMT_TEXTCOLOR, scratch) === 0)
                call("gdi32!SetTextColor", hdc, view().getUint32(scratch, true));
            call("gdi32!SetBkMode", hdc, TRANSPARENT);
            call("user32!DrawTextW", hdc, writeString(scratch + 16, text), -1, rect, format);
        } finally {
            call("gdi32!RestoreDC", hdc, saved);
        }
    }
    function withButtonTheme(hwnd, body) {
        return withFrame(frame => {
            const theme = call("uxtheme!OpenThemeData", hwnd, writeString(frame, "Button"));
            if (!theme) throw fail("BUTTON", "themed painting needs the Button theme class");
            try { return body(theme); } finally { call("uxtheme!CloseThemeData", theme); }
        });
    }

    // Native themed check boxes and radio buttons, as comctl32 v6 paints them (Stage 499):
    //   DrawThemeParentBackground, WM_CTLCOLORSTATIC (its brush fills the client area), NM_CUSTOMDRAW
    //   at CDDS_PREERASE and CDDS_PREPAINT with CDIS_SHOWKEYBOARDCUES in uItemState, the 13x13
    //   BP_CHECKBOX or BP_RADIOBUTTON glyph at the left edge, centred vertically, then the text from
    //   x 16, centred vertically on one line. Glyph states: unchecked, checked, indeterminate (check
    //   boxes only) in blocks of four, each normal, hot, pressed, disabled. Focus draws nothing while
    //   keyboard cues are hidden.
    function paintCheck(hwnd, hdc, type) {
        // BS_LEFT and BS_VCENTER name the default placement (WinForms' FlatStyle.System sets them, with
        // BS_MULTILINE); any other placement, image or look is diagnosed.
        const layout = style(hwnd) & CHECK_LAYOUT_STYLES & ~(BS_LEFT | BS_VCENTER | BS_MULTILINE);
        if (layout) throw fail("BUTTON", "painting a check box or radio button with style bits 0x" + layout.toString(16) +
            " (text placement, multiline, push-like, image or flat) is not implemented");
        if (!buttonThemed(hwnd)) { paintClassicCheck(hwnd, hdc, type); return; }
        const parent = parentOf(hwnd), state = stateOf(hwnd), [width, height] = clientSize(hwnd);
        const enabled = windows.isWindowEnabled(hwnd);
        withButtonTheme(hwnd, theme => withFrame(frame => {
            const client = [0, 0, width, height];
            call("uxtheme!DrawThemeParentBackground", hwnd, hdc, 0);
            const brush = parent ? send(parent, WM_CTLCOLORSTATIC, hdc, hwnd) : 0;
            if (brush) call("user32!FillRect", hdc, writeRect(frame, client), brush);
            const itemState = CDIS_SHOWKEYBOARDCUES | (state & BST_PUSHED ? CDIS_SELECTED : 0) | (enabled ? 0 : CDIS_DISABLED) |
                (state & BST_HOT ? CDIS_HOT : 0);
            for (const stage of [CDDS_PREERASE, CDDS_PREPAINT]) {
                const result = customDraw(hwnd, parent, stage, hdc, client, itemState);
                if (result !== CDRF_DODEFAULT)
                    throw fail("BUTTON", "NM_CUSTOMDRAW result 0x" + (result >>> 0).toString(16) + " is not implemented");
            }
            const part = isRadio(type) ? BP_RADIOBUTTON : BP_CHECKBOX;
            const partState = 1 + 4 * (state & BST_CHECKMASK) +
                (!enabled ? 3 : state & BST_PUSHED ? 2 : state & BST_HOT ? 1 : 0);
            const top = Math.floor((height - CHECK_GLYPH) / 2);
            call("uxtheme!DrawThemeBackground", theme, hdc, part, partState,
                writeRect(frame, [0, top, CHECK_GLYPH, top + CHECK_GLYPH]), 0);
            const label = checkLabel(hwnd, hdc, width, height, frame + 64);
            drawButtonText(hwnd, hdc, theme, part, partState, writeRect(frame, label.rect), label.format | DT_HIDEPREFIX, frame + 16);
        }));
    }

    // Where a check box's or radio button's label goes, from x 16: on one line centred vertically; with
    // BS_MULTILINE word-wrapped in the width left, the wrapped block centred vertically (Wine's
    // BUTTON_CalcLabelRect for BS_VCENTER, documented; TO RECORD against a Windows oracle).
    function checkLabel(hwnd, hdc, width, height, scratch) {
        if (!(style(hwnd) & BS_MULTILINE)) return { rect: [CHECK_TEXT_LEFT, 0, width, height], format: DT_VCENTER | DT_SINGLELINE };
        const text = windows.getWindowTitle(hwnd) ?? "";
        const saved = call("gdi32!SaveDC", hdc);
        let textHeight;
        try {
            const font = fonts.get(hwnd >>> 0);
            if (font) call("gdi32!SelectObject", hdc, font);
            call("user32!DrawTextW", hdc, writeString(scratch + 16, text), -1, writeRect(scratch, [CHECK_TEXT_LEFT, 0, width, height]),
                DT_WORDBREAK | DT_CALCRECT | DT_HIDEPREFIX);
            textHeight = view().getInt32(scratch + 12, true);
        } finally {
            call("gdi32!RestoreDC", hdc, saved);
        }
        const top = Math.max(0, Math.floor((height - textHeight) / 2));
        return { rect: [CHECK_TEXT_LEFT, top, width, top + textHeight], format: DT_WORDBREAK };
    }

    // Native themed group boxes (Stage 499): WM_CTLCOLORSTATIC first, then DrawThemeParentBackground;
    // no custom draw, and the interior is left unpainted. The BP_GROUPBOX frame runs from half the
    // caption's height to the bottom (its image leaves the last row clear); the caption (text at x 9) sits on the
    // WM_CTLCOLORSTATIC brush widened by two pixels each side and two below. Enabled and disabled
    // draw the same pixels.
    // Visual styles off (documented classic look, Wine's BUTTON GB_Paint; TO RECORD): the WM_CTLCOLORSTATIC brush, an
    // etched frame (DrawEdge EDGE_ETCHED, BF_RECT) from half the caption's height, and the caption at x 9 on the brush,
    // in COLOR_GRAYTEXT when disabled.
    function paintClassicGroupBox(hwnd, hdc) {
        const parent = parentOf(hwnd), [width, height] = clientSize(hwnd);
        const brush = (parent ? send(parent, WM_CTLCOLORSTATIC, hdc, hwnd) : 0) || call("user32!GetSysColorBrush", 15);
        withFrame(frame => {
            const text = windows.getWindowTitle(hwnd) ?? "";
            const saved = call("gdi32!SaveDC", hdc);
            try {
                const font = fonts.get(hwnd >>> 0);
                if (font) call("gdi32!SelectObject", hdc, font);
                const caption = writeRect(frame, [GROUP_TEXT_LEFT, 0, width, height]);
                let captionHeight = 0, right = GROUP_TEXT_LEFT;
                if (text) {
                    call("user32!DrawTextW", hdc, writeString(frame + 64, text), -1, caption, DT_SINGLELINE | DT_HIDEPREFIX | DT_CALCRECT);
                    captionHeight = view().getInt32(caption + 12, true);
                    right = view().getInt32(caption + 8, true);
                }
                call("user32!DrawEdge", hdc, writeRect(frame + 16, [0, Math.floor(captionHeight / 2), width, height]), 0x6, 0xf); // EDGE_ETCHED, BF_RECT
                if (!text) return;
                call("user32!FillRect", hdc, writeRect(frame + 16, [GROUP_TEXT_LEFT - 2, 0, right + 2, captionHeight]), brush);
                call("gdi32!SetBkMode", hdc, 1);
                if (!windows.isWindowEnabled(hwnd)) call("gdi32!SetTextColor", hdc, call("user32!GetSysColor", 17));
                writeRect(caption, [GROUP_TEXT_LEFT, 0, width, height]);
                call("user32!DrawTextW", hdc, writeString(frame + 64, text), -1, caption, DT_SINGLELINE | DT_HIDEPREFIX);
            } finally {
                call("gdi32!RestoreDC", hdc, saved);
            }
        });
    }

    function paintGroupBox(hwnd, hdc) {
        const parent = parentOf(hwnd), [width, height] = clientSize(hwnd);
        const enabled = windows.isWindowEnabled(hwnd);
        const themed = withFrame(frame => { const t = call("uxtheme!OpenThemeData", hwnd, writeString(frame, "Button")); if (t) call("uxtheme!CloseThemeData", t); return t !== 0; });
        if (!themed) return paintClassicGroupBox(hwnd, hdc);
        const brush = parent ? send(parent, WM_CTLCOLORSTATIC, hdc, hwnd) : 0;
        withButtonTheme(hwnd, theme => withFrame(frame => {
            call("uxtheme!DrawThemeParentBackground", hwnd, hdc, 0);
            const partState = enabled ? GBS_NORMAL : GBS_DISABLED;
            const caption = writeRect(frame, [GROUP_TEXT_LEFT, 0, width, height]);
            const text = windows.getWindowTitle(hwnd) ?? "";
            let captionHeight = 0;
            if (text) {
                // Measure first: the frame's top depends on the caption height.
                const saved = call("gdi32!SaveDC", hdc);
                const font = fonts.get(hwnd >>> 0);
                if (font) call("gdi32!SelectObject", hdc, font);
                call("user32!DrawTextW", hdc, writeString(frame + 64, text), -1, caption, DT_SINGLELINE | DT_HIDEPREFIX | DT_CALCRECT);
                call("gdi32!RestoreDC", hdc, saved);
                captionHeight = view().getInt32(caption + 12, true);
            }
            const top = Math.floor(captionHeight / 2);
            call("uxtheme!DrawThemeBackground", theme, hdc, BP_GROUPBOX, partState,
                writeRect(frame + 16, [0, top, width, height]), 0);
            if (!text) return;
            const data = view(), right = data.getInt32(caption + 8, true);
            if (brush) call("user32!FillRect", hdc, writeRect(frame + 16, [GROUP_TEXT_LEFT - 2, 0, right + 2, captionHeight + 2]), brush);
            drawButtonText(hwnd, hdc, theme, BP_GROUPBOX, partState, caption, DT_SINGLELINE | DT_HIDEPREFIX, frame + 32);
        }));
    }

    // NMCUSTOMDRAW to the parent: NMHDR, dwDrawStage, hdc, rc, dwItemSpec (the control ID),
    // uItemState, lItemlParam. Returns the parent's answer.
    function customDraw(hwnd, parent, stage, hdc, rect, itemState) {
        if (!parent) return CDRF_DODEFAULT;
        return withFrame(frame => {
            const fields = [hwnd, idOf(hwnd), NM_CUSTOMDRAW, stage, hdc, ...rect, idOf(hwnd), itemState, 0];
            const data = view();
            fields.forEach((value, i) => data.setInt32(frame + 4 * i, value | 0, true));
            return send(parent, WM_NOTIFY, idOf(hwnd), frame);
        });
    }
    function drawOwner(hwnd, hdc) {
        const parent = parentOf(hwnd);
        if (!parent) return;
        // Windows asks the parent for the button's brush twice and fills the client area with it
        // before WM_DRAWITEM (measured).
        send(parent, WM_CTLCOLORBTN, hdc, hwnd);
        const brush = send(parent, WM_CTLCOLORBTN, hdc, hwnd);
        const state = stateOf(hwnd), [width, height] = clientSize(hwnd);
        if (brush) withFrame(frame => call("user32!FillRect", hdc, writeRect(frame, [0, 0, width, height]), brush));
        const itemState = (state & BST_PUSHED ? ODS_SELECTED : 0) | (windows.isWindowEnabled(hwnd) ? 0 : ODS_DISABLED) |
            (state & BST_FOCUS ? ODS_FOCUS : 0) | ODS_NOACCEL | ODS_NOFOCUSRECT;
        withFrame(frame => {
            // DRAWITEMSTRUCT: CtlType, CtlID, itemID, itemAction, itemState, hwndItem, hDC, rcItem, itemData.
            const fields = [ODT_BUTTON, idOf(hwnd), 0xff000000 | 0, ODA_DRAWENTIRE, itemState, hwnd, hdc, 0, 0, width, height, 0];
            const data = view();
            fields.forEach((value, i) => data.setInt32(frame + 4 * i, value | 0, true));
            send(parent, WM_DRAWITEM, idOf(hwnd), frame);
        });
    }

    function buttonProcedure(hwnd, message, wparam, lparam) {
        const text = textMessage(hwnd, message, wparam, lparam);
        if (text !== undefined) return text;
        switch (message) {
            // comctl32 v6 asks the parent for its notify format and keyboard-cue state, then
            // initializes its own cue state (Stage 497).
            case WM_CREATE: {
                const type = buttonType(hwnd);
                const parent = parentOf(hwnd);
                if (parent) {
                    send(parent, WM_NOTIFYFORMAT_MESSAGE, hwnd, 3);
                    send(parent, WM_QUERYUISTATE, 0, 0);
                }
                // Only push and owner-draw buttons initialize their cue state: check boxes, radio
                // buttons and group boxes created under a fresh parent leave its UI state alone (Stage 499).
                if (!isCheckBox(type) && !isRadio(type) && type !== BS_GROUPBOX) send(hwnd, WM_CHANGEUISTATE, UIS_INITIALIZE, 0);
                return defWindowProc(hwnd, message, wparam, lparam);
            }
            case WM_GETDLGCODE: {
                const type = buttonType(hwnd);
                if (type === BS_GROUPBOX) return DLGC_STATIC;
                return DLGC_BUTTON | (type === BS_PUSHBUTTON ? DLGC_UNDEFPUSHBUTTON : type === BS_DEFPUSHBUTTON ? DLGC_DEFPUSHBUTTON :
                    isRadio(type) ? DLGC_RADIOBUTTON : 0);
            }
            case BM_GETSTATE: buttonType(hwnd); return stateOf(hwnd);
            case BM_SETSTATE: {
                buttonType(hwnd);
                const state = stateOf(hwnd);
                setState(hwnd, wparam ? state | BST_PUSHED : state & ~BST_PUSHED);
                return 0;
            }
            // Check boxes and radio buttons keep BST_CHECKED/BST_INDETERMINATE in the state's low bits
            // (BM_GETSTATE reports them too). A two-state button takes any non-zero BM_SETCHECK as
            // checked; an automatic radio button also gains or loses WS_TABSTOP with its check.
            // Push buttons and group boxes have no check state (measured, Stage 499).
            case BM_GETCHECK: {
                const type = buttonType(hwnd);
                return isCheckBox(type) || isRadio(type) ? stateOf(hwnd) & BST_CHECKMASK : 0;
            }
            case BM_SETCHECK: {
                const type = buttonType(hwnd);
                if (!isCheckBox(type) && !isRadio(type)) return 0;
                const threeState = type === BS_3STATE || type === BS_AUTO3STATE;
                const check = threeState ? wparam & BST_CHECKMASK : wparam ? 1 : 0;
                setState(hwnd, (stateOf(hwnd) & ~BST_CHECKMASK) | check);
                if (type === BS_AUTORADIOBUTTON)
                    windows.setWindowStyle(hwnd, (check ? style(hwnd) | WS_TABSTOP : style(hwnd) & ~WS_TABSTOP) >>> 0);
                return 0;
            }
            case BM_SETSTYLE:
                windows.setWindowStyle(hwnd, ((style(hwnd) & 0xffff0000) | (wparam & 0xffff)) >>> 0);
                return 0;
            case BM_CLICK:
                buttonProcedure(hwnd, WM_LBUTTONDOWN, 0, 0);
                buttonProcedure(hwnd, WM_LBUTTONUP, 0, 0);
                return 0;
            case WM_SETFOCUS: {
                setState(hwnd, stateOf(hwnd) | BST_FOCUS);
                if (style(hwnd) & BS_NOTIFY) notify(hwnd, BN_SETFOCUS);
                // A radio button that gains focus other than by a press (keyboard navigation, SetFocus)
                // tells the parent it was clicked while unchecked, but does not check itself (Stage 499).
                if (isRadio(buttonType(hwnd)) && mouse.getCapture() !== (hwnd >>> 0) && !(stateOf(hwnd) & BST_CHECKMASK))
                    notify(hwnd, BN_CLICKED);
                return 0;
            }
            case WM_KILLFOCUS: {
                const state = stateOf(hwnd);
                if (state & PRESSED) release(hwnd);
                setState(hwnd, stateOf(hwnd) & ~BST_FOCUS);
                if (style(hwnd) & BS_NOTIFY) notify(hwnd, BN_KILLFOCUS);
                return 0;
            }
            case WM_LBUTTONDBLCLK:
                if (style(hwnd) & BS_NOTIFY) { notify(hwnd, BN_DOUBLECLICKED); return 0; }
                // fall through: without BS_NOTIFY a double click presses like a single one
            case WM_LBUTTONDOWN: {
                buttonType(hwnd);
                // Capture before focus: a radio button's WM_SETFOCUS sees the capture and does not
                // report a click of its own (Stage 499).
                mouse.setCapture({ system: 0 }, hwnd);
                setState(hwnd, stateOf(hwnd) | PRESSED | CAPTURED | BST_PUSHED);
                if (windows.getFocus() !== (hwnd >>> 0)) windows.setFocus(hwnd, () => {});
                return 0;
            }
            case WM_MOUSEMOVE: {
                const state = stateOf(hwnd);
                if (state & CAPTURED) setState(hwnd, inside(hwnd, lparam) ? state | BST_PUSHED : state & ~BST_PUSHED);
                hot(hwnd);
                return 0;
            }
            case WM_LBUTTONUP: {
                const state = stateOf(hwnd);
                if (!(state & CAPTURED)) return 0;
                const click = (state & BST_PUSHED) !== 0 && inside(hwnd, lparam);
                release(hwnd);
                if (click) { autoCheck(hwnd); notify(hwnd, BN_CLICKED); }
                return 0;
            }
            case WM_CAPTURECHANGED: {
                const state = stateOf(hwnd);
                if ((state & CAPTURED) && (lparam >>> 0) !== (hwnd >>> 0)) setState(hwnd, state & ~(PRESSED | CAPTURED | BST_PUSHED));
                return 0;
            }
            case WM_MOUSELEAVE: {
                const state = stateOf(hwnd);
                if (!(state & BST_HOT)) return 0;
                setState(hwnd, state & ~BST_HOT);
                hotNotify(hwnd, HICF_LEAVING | HICF_MOUSE);
                return 0;
            }
            case WM_KEYDOWN: {
                if (wparam !== VK_SPACE) return 0;
                const state = stateOf(hwnd);
                if (!(state & PRESSED)) setState(hwnd, state | PRESSED | BST_PUSHED);
                return 0;
            }
            case WM_KEYUP: {
                if (wparam !== VK_SPACE) return 0;
                const state = stateOf(hwnd);
                if (!(state & PRESSED)) return 0;
                setState(hwnd, state & ~(PRESSED | BST_PUSHED));
                if (state & BST_PUSHED) { autoCheck(hwnd); notify(hwnd, BN_CLICKED); }
                return 0;
            }
            case WM_ENABLE: return 0;
            // Characters do nothing to a button (DefWindowProc answers WM_CHAR with 0).
            case WM_CHAR: return 0;
            case WM_PRINTCLIENT: {
                const type = buttonType(hwnd);
                if (type === BS_OWNERDRAW) drawOwner(hwnd, wparam);
                else if (type === BS_GROUPBOX) paintGroupBox(hwnd, wparam);
                else if (isCheckBox(type) || isRadio(type)) paintCheck(hwnd, wparam, type);
                else paintPushButton(hwnd, wparam);
                return 0;
            }
            case WM_PAINT: {
                // Stage 520 (lane C3): a shown push button paints through BeginPaint's DC exactly
                // what WM_PRINTCLIENT prints, with the same parent messages (recorded). Check boxes,
                // three-state boxes and radio buttons paint the same way, as WM_PRINTCLIENT does
                // (documented; TO RECORD their WM_PAINT). Group boxes' and owner-drawn buttons' WM_PAINT is
                // not recorded yet.
                const type = buttonType(hwnd);
                if (isCheckBox(type) || isRadio(type)) return paintWindow(hwnd, hdc => paintCheck(hwnd, hdc, type));
                // Win32Web (documented; TO RECORD): group boxes and owner-drawn buttons paint as WM_PRINTCLIENT does.
                if (type === BS_GROUPBOX) return paintWindow(hwnd, hdc => paintGroupBox(hwnd, hdc));
                if (type === BS_OWNERDRAW) return paintWindow(hwnd, hdc => drawOwner(hwnd, hdc));
                if (type !== BS_PUSHBUTTON && type !== BS_DEFPUSHBUTTON)
                    throw fail("BUTTON", "WM_PAINT of " + typeNames[type] + " buttons is not implemented yet (Stage 520 records push buttons)");
                return paintWindow(hwnd, hdc => paintPushButton(hwnd, hdc));
            }
            case WM_NCDESTROY: buttons.delete(hwnd >>> 0); fonts.delete(hwnd >>> 0); return defWindowProc(hwnd, message, wparam, lparam);
        }
        return defWindowProc(hwnd, message, wparam, lparam);
    }

    // ------------------------------------------------------------------------------- STATIC
    // Text statics (SS_LEFT, SS_CENTER, SS_RIGHT; Stage 498): the parent's WM_CTLCOLORSTATIC brush
    // fills the client area, then the text wraps in the client rectangle (DT_WORDBREAK |
    // DT_EXPANDTABS) with the DC colours the parent set, prefixes hidden unless SS_NOPREFIX.
    function paintStatic(hwnd, hdc) {
        const type = style(hwnd) & SS_TYPEMASK;
        if (type !== SS_LEFT && type !== SS_CENTER && type !== SS_RIGHT)
            throw fail("STATIC", "style type 0x" + type.toString(16) + " is not implemented");
        const parent = parentOf(hwnd), [width, height] = clientSize(hwnd);
        withFrame(frame => {
            const rect = writeRect(frame, [0, 0, width, height]), name = frame + 32;
            const brush = parent ? send(parent, WM_CTLCOLORSTATIC, hdc, hwnd) : 0;
            if (brush) call("user32!FillRect", hdc, rect, brush);
            const text = windows.getWindowTitle(hwnd) ?? "";
            if (!text) return;
            const saved = call("gdi32!SaveDC", hdc);
            try {
                const font = fonts.get(hwnd >>> 0);
                if (font) call("gdi32!SelectObject", hdc, font);
                const align = type === SS_CENTER ? DT_CENTER : type === SS_RIGHT ? DT_RIGHT : 0;
                const format = align | DT_WORDBREAK | DT_EXPANDTABS | (style(hwnd) & SS_NOPREFIX ? DT_NOPREFIX : DT_HIDEPREFIX);
                if (windows.isWindowEnabled(hwnd)) {
                    call("user32!DrawTextW", hdc, writeString(name, text), -1, rect, format);
                    return;
                }
                // Disabled: the classic embossed text DrawState draws (measured, Stage 498): the text
                // aliased, once in COLOR_3DHILIGHT one pixel down and right, then in COLOR_3DSHADOW in
                // place, transparently.
                const logfont = frame + 16 + 2 * (text.length + 1) + 4 & ~3;
                const current = call("gdi32!GetCurrentObject", hdc, 6);
                if (call("gdi32!GetObjectW", current, 92, logfont) !== 92) throw fail("STATIC", "the selected font has no LOGFONT");
                view().setUint8(logfont + 26, 3); // NONANTIALIASED_QUALITY
                const aliased = call("gdi32!CreateFontIndirectW", logfont);
                call("gdi32!SelectObject", hdc, aliased);
                call("gdi32!SetBkMode", hdc, TRANSPARENT);
                const shifted = writeRect(logfont + 92, [1, 1, width + 1, height + 1]);
                call("gdi32!SetTextColor", hdc, call("user32!GetSysColor", COLOR_3DHILIGHT));
                call("user32!DrawTextW", hdc, writeString(name, text), -1, shifted, format);
                call("gdi32!SetTextColor", hdc, call("user32!GetSysColor", COLOR_3DSHADOW));
                call("user32!DrawTextW", hdc, writeString(name, text), -1, rect, format);
                call("gdi32!SelectObject", hdc, current);
                call("gdi32!DeleteObject", aliased);
            } finally {
                call("gdi32!RestoreDC", hdc, saved);
            }
        });
    }

    function staticProcedure(hwnd, message, wparam, lparam) {
        const text = textMessage(hwnd, message, wparam, lparam);
        if (text !== undefined) return text;
        switch (message) {
            // SS_SUNKEN's half-sunken border is WS_EX_STATICEDGE, added before the non-client area is calculated
            // (documented; Wine's STATIC_WindowProc WM_NCCREATE). WinForms' Label BorderStyle.Fixed3D sets SS_SUNKEN.
            case 0x0081: // WM_NCCREATE
                if (style(hwnd) & 0x1000) windows.setWindowLongValue(hwnd, -20, (windows.getWindowLong(hwnd, -20, () => {}) | 0x20000) >>> 0, () => {});
                break;
            case WM_GETDLGCODE: return DLGC_STATIC;
            case WM_NCHITTEST: if (!(style(hwnd) & SS_NOTIFY)) return HTTRANSPARENT; break;
            case BM_GETSTATE: case BM_GETCHECK: return 0;
            case WM_PRINTCLIENT: paintStatic(hwnd, wparam); return 0;
            // Stage 520: a shown text static paints what WM_PRINTCLIENT prints, through BeginPaint.
            case WM_PAINT: return paintWindow(hwnd, hdc => paintStatic(hwnd, hdc));
            case WM_NCDESTROY: fonts.delete(hwnd >>> 0); break;
        }
        return defWindowProc(hwnd, message, wparam, lparam);
    }

    // The class fields Windows reports (GetClassLongW, Stage 497): CS_GLOBALCLASS | CS_PARENTDC |
    // CS_DBLCLKS, plus CS_HREDRAW | CS_VREDRAW for BUTTON; four window-extra bytes; the system arrow
    // cursor; no background brush.
    const arrow = systemCursorHandle(32512);
    const monthCalendar = createMonthCalendarClass({ windows, call, send, withFrame, view, writeString, writeRect, fail, defWindowProc,
        paintWindow, parentOf, idOf, style, clientSize, cursor: arrow });
    // Win32Web: native popup menus' "#32768" windows and sessions (menu-host.mjs), which EDIT's context menu opens.
    const menus = createMenuClass({ windows, call, send, withFrame, view, writeString, writeRect, fail, defWindowProc, paintWindow,
        style, clientSize, createWindow, cursor: arrow }, menuHostFor(windows));
    windows.setSystemMenuOpener?.((hwnd, x, y, keyboard) => {
        const handle = call("user32!GetSystemMenu", hwnd, 0);
        if (handle) menus.open(handle, x, y, hwnd, 0, { keyboardCues: keyboard });
    });
    const classes = [
        menus.cls,
        { name: "Button", style: 0x4000 | 0x0080 | 0x0008 | 0x0002 | 0x0001, extraBytes: 4, cursor: arrow, procedure: buttonProcedure },
        { name: "Static", style: 0x4000 | 0x0080 | 0x0008, extraBytes: 4, cursor: arrow, procedure: staticProcedure },
        // Lane C3, decision 0167 (Stage 521).
        createEditClass({ windows, call, send, withFrame, view, writeString, writeRect, fail, defWindowProc, paintWindow,
            parentOf, idOf, style, clientSize, windowDC, drawBuffered, menus, cursor: systemCursorHandle(32513) }),
        // Win32Web: msftedit's rich edit (richedit-class.mjs), on the EDIT engine.
        createRichEditClass({ windows, call, send, withFrame, view, writeString, writeRect, fail, defWindowProc, paintWindow,
            parentOf, idOf, style, clientSize, windowDC, drawBuffered, callFunction, menus, cursor: systemCursorHandle(32513) }),
        // Win32Web: comctl32's progress bar (progress-class.mjs).
        createProgressClass({ windows, call, withFrame, view, writeString, writeRect, fail, defWindowProc, paintWindow,
            style, clientSize, cursor: arrow }),
        // Win32Web: comctl32's tooltip (tooltip-class.mjs).
        createToolTipClass({ windows, call, send, withFrame, view, writeString, writeRect, fail, defWindowProc, paintWindow,
            style, clientSize, windowDC, cursor: arrow }),
        // Win32Web: user32's list box (listbox-class.mjs).
        createListBoxClass({ windows, call, send, withFrame, view, writeString, writeRect, fail, defWindowProc, paintWindow,
            parentOf, idOf, style, clientSize, cursor: arrow }),
        // Win32Web: user32's scroll bar control (scrollbar-class.mjs).
        createScrollBarClass({ windows, call, send, withFrame, view, writeString, writeRect, fail, defWindowProc, paintWindow,
            parentOf, style, clientSize, systemMetric, cursor: arrow }),
        // Win32Web: comctl32's month calendar and date and time picker (monthcal-class.mjs, datetimepicker-class.mjs).
        monthCalendar,
        createDateTimePickerClass({ windows, call, send, withFrame, view, writeString, writeRect, fail, defWindowProc, paintWindow,
            parentOf, idOf, style, clientSize, createWindow, monthCalendar, cursor: arrow }),
        // Win32Web: comctl32's header and list view (header-class.mjs, listview-class.mjs).
        createHeaderClass({ windows, call, send, withFrame, view, writeString, writeRect, fail, defWindowProc, paintWindow,
            parentOf, idOf, style, clientSize, cursor: arrow, sizeCursor: systemCursorHandle(32644) }),
        createListViewClass({ windows, call, send, withFrame, view, writeString, writeRect, fail, defWindowProc, paintWindow,
            parentOf, idOf, style, clientSize, createWindow, callFunction, cursor: arrow }),
        // Win32Web: comctl32's tree view (treeview-class.mjs).
        createTreeViewClass({ windows, call, send, withFrame, view, writeString, writeRect, fail, defWindowProc, paintWindow,
            parentOf, idOf, style, clientSize, createWindow, cursor: arrow }),
        // Win32Web: comctl32's tab control (tabcontrol-class.mjs).
        createTabControlClass({ windows, call, send, withFrame, view, writeString, writeRect, fail, defWindowProc, paintWindow,
            parentOf, idOf, style, clientSize, createWindow, cursor: arrow }),
        // Win32Web: comctl32's track bar (trackbar-class.mjs).
        createTrackBarClass({ windows, call, send, withFrame, view, writeString, writeRect, fail, defWindowProc, paintWindow,
            parentOf, style, clientSize, cursor: arrow }),
        // Win32Web: user32's combo box and its drop-down list (combobox-class.mjs).
        ...createComboBoxClasses({ windows, call, send, withFrame, view, writeString, writeRect, fail, defWindowProc, paintWindow,
            parentOf, idOf, style, clientSize, systemMetric, createWindow, cursor: arrow })
    ];
    // Connects the launch's native registry for painting.
    classes.useNativeRegistry = registry => { native = registry; };
    return classes;
}
