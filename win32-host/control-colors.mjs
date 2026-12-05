// DefWindowProc's answers to WM_CTLCOLOR* for the browser host (lane D2 of #329, decision 0170).
// The BUTTON and STATIC system classes ask their parent for colours with WM_CTLCOLORBTN and
// WM_CTLCOLORSTATIC; a parent that does not handle them reaches DefWindowProc. Measured on Windows
// 11 x86 (Stage 497, memory DCs):
// - WM_CTLCOLORMSGBOX, WM_CTLCOLORBTN, WM_CTLCOLORDLG and WM_CTLCOLORSTATIC set the text colour to
//   COLOR_WINDOWTEXT and the background colour to COLOR_3DFACE, and return
//   GetSysColorBrush(COLOR_3DFACE).
// - WM_CTLCOLOREDIT and WM_CTLCOLORLISTBOX do the same with COLOR_WINDOW.
// - The background mode is left as it was.
// - WM_CTLCOLORSCROLLBAR returns a brush that is not a system-colour brush; it is a named error.

const COLOR_WINDOW = 5, COLOR_WINDOWTEXT = 8, COLOR_3DFACE = 15;
const WM_CTLCOLORMSGBOX = 0x0132, WM_CTLCOLOREDIT = 0x0133, WM_CTLCOLORLISTBOX = 0x0134, WM_CTLCOLORSCROLLBAR = 0x0137,
    WM_CTLCOLORSTATIC = 0x0138;

const WM_ERASEBKGND = 0x0014, WM_DRAWITEM = 0x002b, WM_NOTIFY = 0x004e, WM_COMMAND = 0x0111, WM_PRINTCLIENT = 0x0318;

// The default for a control's message to its parent: WM_COMMAND, WM_NOTIFY and WM_DRAWITEM are
// answered with 0 (a notification nobody handles; NM_CUSTOMDRAW's 0 is CDRF_DODEFAULT, so the
// control draws itself), and WM_CTLCOLOR* as defaultControlColor. A themed control's
// DrawThemeParentBackground sends the parent WM_ERASEBKGND and WM_PRINTCLIENT: for a class without
// a background brush both answer 0 and draw nothing (Stage 498). With a brush (Stage 520, shown
// windows on Windows x86), WM_ERASEBKGND fills the DC's clip region with it and answers 1, and
// WM_PRINTCLIENT still draws nothing and answers 0: a themed button's corners show the class brush
// alone. A window whose class this host cannot read is a named error. classBrush(hwnd) reads the
// window's class hbrBackground (undefined when the class state is not connected). Undefined for any
// other message.
export function defaultControlMessage(gdi, state, message, wparam, hwnd, classBrush) {
    if (message === WM_COMMAND || message === WM_NOTIFY || message === WM_DRAWITEM) return 0;
    if (message === WM_ERASEBKGND || message === WM_PRINTCLIENT) {
        const name = message === WM_ERASEBKGND ? "WM_ERASEBKGND" : "WM_PRINTCLIENT";
        const brush = classBrush?.(hwnd);
        if (brush === undefined) throw Error("StandardWasm user32!DefWindowProcW: " + name + " needs the window's class (the class state is not connected)");
        if (brush === 0 || message === WM_PRINTCLIENT) return 0;
        if (!gdi) throw Error("StandardWasm user32!DefWindowProcW: WM_ERASEBKGND needs the launch's GDI host");
        // FillRect over the clip box, as Windows does; the DC's clip region bounds it.
        const reach = 0x10000000;
        return gdi.fillRectWithBrush(wparam, [-reach, -reach, reach, reach], brush) ? 1 : 0;
    }
    return defaultControlColor(gdi, state, message, wparam);
}

// The default for one WM_CTLCOLOR* message, or undefined for any other message. gdi: the launch's
// gdi-host (its gdi32 and user32 colour entries).
export function defaultControlColor(gdi, state, message, hdc) {
    if (message < WM_CTLCOLORMSGBOX || message > WM_CTLCOLORSTATIC) return undefined;
    if (message === WM_CTLCOLORSCROLLBAR)
        throw Error("StandardWasm user32!DefWindowProcW: WM_CTLCOLORSCROLLBAR (Windows answers with a non-system brush) is not implemented");
    if (!gdi) throw Error("StandardWasm user32!DefWindowProcW: WM_CTLCOLOR* needs the launch's GDI host");
    const call = (name, ...args) => gdi.registry[name](state, ...args);
    const background = message === WM_CTLCOLOREDIT || message === WM_CTLCOLORLISTBOX ? COLOR_WINDOW : COLOR_3DFACE;
    call("gdi32!SetTextColor", hdc, call("user32!GetSysColor", COLOR_WINDOWTEXT));
    call("gdi32!SetBkColor", hdc, call("user32!GetSysColor", background));
    return call("user32!GetSysColorBrush", background);
}
