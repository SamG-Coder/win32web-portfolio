// Win32Web: comctl32 v6's tooltip control, the tooltips_class32 system class (WinForms' ToolTip and the
// PropertyGrid's grid tips).
//
// Documented behaviour (Microsoft's tooltip reference, with Wine's tooltips.c for the details the reference
// leaves open; not yet recorded against a Windows oracle, so TO RECORD):
//   - Tools: TTM_ADDTOOLW keeps a TOOLINFOW (TTTOOLINFOW_V1_SIZE 40 bytes or more): flags, the tool's
//     window, its id, its rectangle in that window's client coordinates (the whole client of the window
//     the id names with TTF_IDISHWND), and its text, a copied string or LPSTR_TEXTCALLBACKW, which asks
//     the tool's window with TTN_GETDISPINFOW each time the tip shows. A tool is named by (window, id).
//   - Mouse: the control sees the mouse messages of TTF_SUBCLASS tools' windows (as comctl32's subclass
//     does) and of TTM_RELAYEVENT. A move onto a tool starts the initial delay (TTDT_INITIAL, the
//     double-click time by default); when it elapses the tip shows below the cursor (20 pixels down,
//     moved up and left to stay on the screen), unless TTN_SHOW returns nonzero (the owner placed it).
//     It hides after TTDT_AUTOPOP (ten times the double-click time), on a button press, when the cursor
//     leaves the tool (checked every 100 ms while a tool is current), and on TTM_POP, each time with
//     TTN_POP. Moving straight to another tool reshows after TTDT_RESHOW (a fifth of it). Without
//     TTS_ALWAYSTIP nothing shows while no window of the launch is active.
//   - Tracking tips (TTF_TRACK with TTF_ABSOLUTE): TTM_TRACKACTIVATE shows or hides the tool's tip at the
//     TTM_TRACKPOSITION point at once; the mouse does not drive them.
//   - Window: WS_POPUP | WS_CLIPSIBLINGS and WS_EX_TOOLWINDOW, topmost, never activated, plus WS_BORDER when
//     not themed. WM_NCHITTEST is HTTRANSPARENT over a TTF_TRANSPARENT tool's tip.
//   - Paint, themed: TOOLTIP TTP_STANDARD (TTSS_NORMAL) over the client, the text in the theme's text
//     color (or TTM_SETTIPTEXTCOLOR's) in its content rectangle. Classic: COLOR_INFOBK with COLOR_INFOTEXT
//     text, two pixels in from each side plus TTM_SETMARGIN's margins. The font is WM_SETFONT's, or the
//     status font of SPI_GETNONCLIENTMETRICS. The text is one line, or word-wrapped to TTM_SETMAXTIPWIDTH.
// Not implemented, so diagnosed: balloon tips (TTS_BALLOON), the close button (TTS_CLOSE), titles and icons
// (TTM_SETTITLEW with a title), links (TTF_PARSELINKS), centred tips (TTF_CENTERTIP), non-absolute tracking,
// resource-string text and the fade and slide animations (they are skipped: TTS_NOANIMATE, TTS_NOFADE).

const WM_NCCREATE = 0x0081, WM_CREATE = 0x0001, WM_DESTROY = 0x0002, WM_PAINT = 0x000f, WM_ERASEBKGND = 0x0014,
    WM_SETFONT = 0x0030, WM_GETFONT = 0x0031, WM_NOTIFY = 0x004e, WM_NCHITTEST = 0x0084, WM_TIMER = 0x0113,
    WM_MOUSEMOVE = 0x0200, WM_LBUTTONDOWN = 0x0201, WM_LBUTTONUP = 0x0202, WM_RBUTTONDOWN = 0x0204, WM_MBUTTONDOWN = 0x0207,
    WM_XBUTTONDOWN = 0x020b, WM_MOUSEWHEEL = 0x020a, WM_NCMOUSEMOVE = 0x00a0, WM_PRINTCLIENT = 0x0318, WM_NCDESTROY = 0x0082,
    WM_KEYDOWN = 0x0100;
const TTM = { ACTIVATE: 0x401, SETDELAYTIME: 0x403, RELAYEVENT: 0x407, GETTOOLCOUNT: 0x40d, WINDOWFROMPOINT: 0x410,
    TRACKACTIVATE: 0x411, TRACKPOSITION: 0x412, SETTIPBKCOLOR: 0x413, SETTIPTEXTCOLOR: 0x414, GETDELAYTIME: 0x415,
    GETTIPBKCOLOR: 0x416, GETTIPTEXTCOLOR: 0x417, SETMAXTIPWIDTH: 0x418, GETMAXTIPWIDTH: 0x419, SETMARGIN: 0x41a,
    GETMARGIN: 0x41b, POP: 0x41c, UPDATE: 0x41d, GETBUBBLESIZE: 0x41e, ADJUSTRECT: 0x41f, SETTITLEW: 0x421, POPUP: 0x422,
    ADDTOOLW: 0x432, DELTOOLW: 0x433, NEWTOOLRECTW: 0x434, GETTOOLINFOW: 0x435, SETTOOLINFOW: 0x436, HITTESTW: 0x437,
    GETTEXTW: 0x438, UPDATETIPTEXTW: 0x439, ENUMTOOLSW: 0x43a, GETCURRENTTOOLW: 0x43b, SETWINDOWTHEME: 0x200b };
const TTF_IDISHWND = 0x1, TTF_CENTERTIP = 0x2, TTF_SUBCLASS = 0x10, TTF_TRACK = 0x20, TTF_ABSOLUTE = 0x80,
    TTF_TRANSPARENT = 0x100, TTF_PARSELINKS = 0x1000, TTF_DI_SETITEM = 0x8000;
const TTS_ALWAYSTIP = 0x1, TTS_NOPREFIX = 0x2, TTS_BALLOON = 0x40, TTS_CLOSE = 0x80;
const TTN_GETDISPINFOW = -530, TTN_SHOW = -521, TTN_POP = -522;
const TTDT_AUTOMATIC = 0, TTDT_RESHOW = 1, TTDT_AUTOPOP = 2, TTDT_INITIAL = 3;
const LPSTR_TEXTCALLBACKW = 0xffffffff;
const WS_POPUP = 0x80000000, WS_BORDER = 0x00800000, WS_CLIPSIBLINGS = 0x04000000, WS_CHILD = 0x40000000, WS_DLGFRAME = 0x00400000;
const WS_EX_TOOLWINDOW = 0x80;
const HTTRANSPARENT = -1;
const TTP_STANDARD = 1, TTSS_NORMAL = 1, TMT_TEXTCOLOR = 3803;
const COLOR_INFOTEXT = 23, COLOR_INFOBK = 24;
const DT_SINGLELINE = 0x20, DT_WORDBREAK = 0x10, DT_EXPANDTABS = 0x40, DT_NOPREFIX = 0x800, DT_CALCRECT = 0x400,
    DT_EXTERNALLEADING = 0x200;
const showTimer = 1, popTimer = 2, leaveTimer = 3;
const textMargin = 2; // the classic text inset on each side (Wine's NORMAL_TEXT_MARGIN)
const cursorDrop = 20; // how far below the cursor's hot spot the tip shows (TO RECORD against Windows)
const CLR_DEFAULT = 0xff000000 | 0;

export function createToolTipClass(context) {
    const { windows, call, send, withFrame, view, writeString, writeRect, fail, defWindowProc, paintWindow, style, clientSize, windowDC, cursor } = context;
    const tips = new Map();
    const failTip = problem => fail("tooltips_class32", problem);
    const stateOf = hwnd => {
        let tip = tips.get(hwnd >>> 0);
        if (!tip) tips.set(hwnd >>> 0, tip = { tools: [], active: true, current: null, shown: false, tracking: null,
            trackPoint: [0, 0], maxWidth: -1, delays: null, margin: [0, 0, 0, 0], textColor: CLR_DEFAULT, backColor: CLR_DEFAULT,
            font: 0, observers: new Map(), title: "", noTheme: false });
        return tip;
    };
    const doubleClickTime = () => call("user32!GetDoubleClickTime");
    function delay(tip, which) {
        const automatic = doubleClickTime();
        const value = tip.delays?.[which];
        if (value !== undefined && value >= 0) return value;
        return which === TTDT_INITIAL ? automatic : which === TTDT_AUTOPOP ? automatic * 10 : Math.trunc(automatic / 5);
    }

    function readString(address) {
        const at = address >>> 0, data = view();
        let text = "";
        for (let i = at; ; i += 2) {
            const unit = data.getUint16(i, true);
            if (unit === 0) return text;
            text += String.fromCharCode(unit);
        }
    }

    // A TOOLINFOW from guest memory. The text is a string, "callback", or (with TTM_*TOOLINFO's text) null.
    function readToolInfo(pointer) {
        const at = pointer >>> 0, data = view();
        const size = data.getUint32(at, true);
        if (size < 40) throw failTip(`a TOOLINFOW of ${size} bytes (less than TTTOOLINFOW_V1_SIZE) is not supported`);
        const flags = data.getUint32(at + 4, true), hwnd = data.getUint32(at + 8, true), id = data.getUint32(at + 12, true);
        const rect = [0, 4, 8, 12].map(o => data.getInt32(at + 16 + o, true));
        const instance = data.getUint32(at + 32, true), textPointer = data.getUint32(at + 36, true);
        const parameter = size >= 44 ? data.getUint32(at + 40, true) : 0;
        let text;
        if (textPointer === LPSTR_TEXTCALLBACKW) text = "callback";
        else if (textPointer === 0) text = "";
        else if (instance !== 0 && textPointer < 0x10000) throw failTip("tool text from a string resource is not implemented");
        else text = readString(textPointer);
        return { size, flags, hwnd, id, rect, instance, text, parameter };
    }
    const findTool = (tip, hwnd, id) => tip.tools.findIndex(tool => tool.hwnd === (hwnd >>> 0) && tool.id === (id >>> 0));

    // The window whose client a tool covers, and that rectangle in its client coordinates.
    function toolArea(tool) {
        if (tool.flags & TTF_IDISHWND) {
            if (!windows.hasWindow(tool.id)) return null;
            const [width, height] = clientSize(tool.id);
            return { window: tool.id, rect: [0, 0, width, height] };
        }
        return { window: tool.hwnd, rect: tool.rect };
    }
    const inside = ([l, t, r, b], x, y) => x >= l && x < r && y >= t && y < b;
    function toolAt(tip, window, x, y) {
        return tip.tools.find(tool => {
            if (tool.flags & TTF_TRACK) return false;
            const area = toolArea(tool);
            return area && area.window === (window >>> 0) && inside(area.rect, x, y);
        }) ?? null;
    }

    // TTF_SUBCLASS: watch the window the tool covers.
    function watch(hwnd, tip, tool) {
        if (!(tool.flags & TTF_SUBCLASS)) return;
        const window = tool.flags & TTF_IDISHWND ? tool.id : tool.hwnd;
        if (tip.observers.has(window) || !windows.hasWindow(window)) return;
        tip.observers.set(window, windows.observeWindowMessages(window, (message, wparam, lparam) =>
            relay(hwnd, window, message, lparam)));
    }
    function unwatchUnused(tip) {
        for (const [window, remove] of tip.observers)
            if (!tip.tools.some(tool => (tool.flags & TTF_SUBCLASS) && (tool.flags & TTF_IDISHWND ? tool.id : tool.hwnd) === window)) {
                remove();
                tip.observers.delete(window);
            }
    }

    function notify(hwnd, tool, code, fill, size = 12) {
        return withFrame(frame => {
            const data = view();
            new Uint8Array(data.buffer, frame, size).fill(0);
            data.setUint32(frame, hwnd >>> 0, true);
            data.setUint32(frame + 4, tool.id, true);
            data.setInt32(frame + 8, code, true);
            fill?.(frame);
            const result = send(tool.hwnd, WM_NOTIFY, tool.id, frame);
            return { result, frame };
        });
    }

    // The tool's text now: its own, or TTN_GETDISPINFOW's (NMTTDISPINFOW: lpszText at 12, szText[80] at 16,
    // hinst at 176, uFlags at 180, lParam at 184).
    function toolText(hwnd, tool) {
        if (tool.text !== "callback") return tool.text;
        return withFrame(frame => {
            const data = view();
            new Uint8Array(data.buffer, frame, 188).fill(0);
            data.setUint32(frame, hwnd >>> 0, true);
            data.setUint32(frame + 4, tool.id, true);
            data.setInt32(frame + 8, TTN_GETDISPINFOW, true);
            data.setUint32(frame + 12, frame + 16, true);
            data.setUint32(frame + 180, tool.flags, true);
            data.setUint32(frame + 184, tool.parameter, true);
            send(tool.hwnd, WM_NOTIFY, tool.id, frame);
            const after = view();
            const pointer = after.getUint32(frame + 12, true), instance = after.getUint32(frame + 176, true);
            let text;
            if (pointer === 0 || pointer === LPSTR_TEXTCALLBACKW) text = "";
            else if (instance !== 0 && pointer < 0x10000) throw failTip("TTN_GETDISPINFOW text from a string resource is not implemented");
            else text = readString(pointer);
            if (after.getUint32(frame + 180, true) & TTF_DI_SETITEM) tool.text = text;
            return text;
        });
    }

    function theme(hwnd, frame) {
        if (stateOf(hwnd).noTheme) return 0;
        return call("uxtheme!OpenThemeData", hwnd, writeString(frame + 160, "Tooltip"));
    }

    // Draws (or, with DT_CALCRECT, measures) the text with the tip's font.
    function withFont(hwnd, hdc, body) {
        const tip = stateOf(hwnd);
        return withFrame(frame => {
            let font = tip.font, created = 0;
            if (!font) {
                view().setUint32(frame, 504, true); // NONCLIENTMETRICSW.cbSize first, as SPI_GETNONCLIENTMETRICS requires
                if (!call("user32!SystemParametersInfoW", 0x29, 504, frame, 0)) throw failTip("SPI_GETNONCLIENTMETRICS failed");
                font = created = call("gdi32!CreateFontIndirectW", frame + 316); // lfStatusFont
            }
            const previous = call("gdi32!SelectObject", hdc, font);
            try {
                return body(frame + 504);
            } finally {
                call("gdi32!SelectObject", hdc, previous);
                if (created) call("gdi32!DeleteObject", created);
            }
        });
    }
    const textFormat = hwnd => DT_EXTERNALLEADING | DT_EXPANDTABS | (style(hwnd) & TTS_NOPREFIX ? DT_NOPREFIX : 0) |
        (stateOf(hwnd).maxWidth >= 0 ? DT_WORDBREAK : DT_SINGLELINE);

    // The text's size, and the window size around it: themed, the TTP_STANDARD extent of the text rectangle;
    // classic, the text margin and TTM_SETMARGIN's on each side plus the border.
    function measure(hwnd, text) {
        const tip = stateOf(hwnd);
        const contexts = windowDC();
        const hdc = contexts.getDC(hwnd);
        if (!hdc) throw failTip("measuring a tip needs a display context");
        try {
            return withFont(hwnd, hdc, frame => {
                const limit = tip.maxWidth >= 0 ? tip.maxWidth : 0x7fff;
                const rect = writeRect(frame, [0, 0, limit, 0]);
                call("user32!DrawTextW", hdc, writeString(frame + 256, text), -1, rect, textFormat(hwnd) | DT_CALCRECT);
                const [, , textWidth, textHeight] = [0, 4, 8, 12].map(o => view().getInt32(rect + o, true));
                const [ml, mt, mr, mb] = tip.margin;
                const handle = theme(hwnd, frame);
                if (handle) {
                    try {
                        const content = writeRect(frame + 16, [0, 0, textWidth + ml + mr, textHeight + mt + mb]);
                        if (call("uxtheme!GetThemeBackgroundExtent", handle, hdc, TTP_STANDARD, TTSS_NORMAL, content, frame + 48) !== 0)
                            throw failTip("the Tooltip theme has no TTP_STANDARD extent");
                        const [l, t, r, b] = [0, 4, 8, 12].map(o => view().getInt32(frame + 48 + o, true));
                        return { width: r - l, height: b - t, textWidth, textHeight };
                    } finally {
                        call("uxtheme!CloseThemeData", handle);
                    }
                }
                const border = style(hwnd) & WS_BORDER ? 1 : 0;
                return { width: textWidth + 2 * textMargin + ml + mr + 2 * border, height: textHeight + 2 * textMargin + mt + mb + 2 * border,
                    textWidth, textHeight };
            });
        } finally {
            contexts.releaseDC(hwnd, hdc);
        }
    }

    function checkShowable(hwnd, tool) {
        if (style(hwnd) & TTS_BALLOON) throw failTip("balloon tips (TTS_BALLOON) are not implemented");
        if (style(hwnd) & TTS_CLOSE) throw failTip("the close button (TTS_CLOSE) is not implemented");
        if (stateOf(hwnd).title) throw failTip("tip titles (TTM_SETTITLEW) are not implemented");
        if (tool.flags & TTF_PARSELINKS) throw failTip("links in tips (TTF_PARSELINKS) are not implemented");
        if (tool.flags & TTF_CENTERTIP) throw failTip("centred tips (TTF_CENTERTIP) are not implemented");
    }

    // Shows the tool's tip: at the cursor (below it) or, for a tracking tip, at the tracking point.
    // A themed tip whose background is partially transparent (Windows 11's rounded TTP_STANDARD) takes the background's
    // shape as its window region, so what lies under its corners shows through, as Windows 11 rounds tooltip windows
    // (Win32Web, TO RECORD: Windows does it with DWM's corner rounding, which antialiases the edge). A classic tip, or
    // an opaque theme, has no region.
    function shape(hwnd, width, height) {
        withFrame(frame => {
            const handle = theme(hwnd, frame);
            let region = 0;
            if (handle) {
                try {
                    if (call("uxtheme!IsThemeBackgroundPartiallyTransparent", handle, TTP_STANDARD, TTSS_NORMAL)) {
                        const rect = writeRect(frame, [0, 0, width, height]);
                        if (call("uxtheme!GetThemeBackgroundRegion", handle, 0, TTP_STANDARD, TTSS_NORMAL, rect, frame + 16) !== 0)
                            throw failTip("the Tooltip theme has no TTP_STANDARD background region");
                        region = view().getUint32(frame + 16, true);
                    }
                } finally {
                    call("uxtheme!CloseThemeData", handle);
                }
            }
            call("user32!SetWindowRgn", hwnd, region, 0);
        });
    }

    function show(hwnd, tool, tracking = false) {
        const tip = stateOf(hwnd);
        checkShowable(hwnd, tool);
        const text = toolText(hwnd, tool);
        if (!windows.hasWindow(hwnd)) return;
        if (text === "") { hide(hwnd); return; }
        tip.text = text;
        const { width, height } = measure(hwnd, text);
        const [screenWidth, screenHeight] = [call("user32!GetSystemMetrics", 0), call("user32!GetSystemMetrics", 1)];
        let x, y;
        if (tracking) [x, y] = tip.trackPoint;
        else {
            [x, y] = withFrame(frame => { call("user32!GetCursorPos", frame); return [view().getInt32(frame, true), view().getInt32(frame + 4, true)]; });
            y += cursorDrop;
            if (y + height > screenHeight) y = Math.max(0, y - cursorDrop - height - 2);
            x = Math.max(0, Math.min(x, screenWidth - width));
        }
        // The window is placed first, so TTN_SHOW's handler can read and move it.
        call("user32!SetWindowPos", hwnd, -1, x, y, width, height, 0x0010 | 0x0200); // HWND_TOPMOST, SWP_NOACTIVATE | SWP_NOOWNERZORDER
        if (!windows.hasWindow(hwnd)) return;
        shape(hwnd, width, height);
        notify(hwnd, tool, TTN_SHOW);
        if (!windows.hasWindow(hwnd)) return;
        tip.shown = true;
        tip.shownTool = tool;
        if (!(style(hwnd) & 0x10000000)) call("user32!ShowWindow", hwnd, 8); // SW_SHOWNA
        else windows.invalidateShownWindow(hwnd);
        if (!tracking) call("user32!SetTimer", hwnd, popTimer, delay(tip, TTDT_AUTOPOP), 0);
    }

    function hide(hwnd) {
        const tip = stateOf(hwnd);
        call("user32!KillTimer", hwnd, showTimer);
        call("user32!KillTimer", hwnd, popTimer);
        if (!tip.shown) return;
        const tool = tip.shownTool;
        tip.shown = false;
        tip.shownTool = null;
        call("user32!ShowWindow", hwnd, 0);
        if (tool && windows.hasWindow(hwnd)) notify(hwnd, tool, TTN_POP);
    }

    // A mouse message of a tool's window (subclassed or relayed). Coordinates are the window's client ones.
    function relay(hwnd, window, message, lparam) {
        if (!windows.hasWindow(hwnd)) return;
        const tip = stateOf(hwnd);
        if (message === WM_MOUSEMOVE) {
            if (!tip.active || tip.tracking) return;
            if (!(style(hwnd) & TTS_ALWAYSTIP) && windows.getActiveWindow() === 0) return;
            const x = lparam << 16 >> 16, y = lparam >> 16;
            const tool = toolAt(tip, window, x, y);
            if (tool === tip.current) return;
            const wasShown = tip.shown;
            if (wasShown) hide(hwnd);
            tip.current = tool;
            if (!tool) { call("user32!KillTimer", hwnd, leaveTimer); return; }
            call("user32!SetTimer", hwnd, showTimer, wasShown ? delay(tip, TTDT_RESHOW) : delay(tip, TTDT_INITIAL), 0);
            call("user32!SetTimer", hwnd, leaveTimer, 100, 0);
        } else if (message === WM_LBUTTONDOWN || message === WM_RBUTTONDOWN || message === WM_MBUTTONDOWN ||
            message === WM_XBUTTONDOWN || message === WM_MOUSEWHEEL || message === WM_KEYDOWN || message === WM_LBUTTONUP) {
            if (tip.tracking) return;
            hide(hwnd);
            if (message !== WM_LBUTTONUP) tip.current = null;
        }
    }

    // Whether the cursor is still over the current tool (the leave check).
    function cursorStillOnTool(tip) {
        const tool = tip.current;
        if (!tool) return false;
        const area = toolArea(tool);
        if (!area) return false;
        return withFrame(frame => {
            call("user32!GetCursorPos", frame);
            const x = view().getInt32(frame, true), y = view().getInt32(frame + 4, true);
            if (call("user32!WindowFromPoint", x, y) !== area.window) return false;
            call("user32!ScreenToClient", area.window, frame);
            return inside(area.rect, view().getInt32(frame, true), view().getInt32(frame + 4, true));
        });
    }

    function paint(hwnd, hdc) {
        const tip = stateOf(hwnd);
        const [width, height] = clientSize(hwnd);
        withFont(hwnd, hdc, frame => {
            const client = writeRect(frame, [0, 0, width, height]);
            const handle = theme(hwnd, frame);
            const [ml, mt, mr, mb] = tip.margin;
            let textRect, color;
            if (handle) {
                try {
                    call("uxtheme!DrawThemeBackground", handle, hdc, TTP_STANDARD, TTSS_NORMAL, client, 0);
                    if (call("uxtheme!GetThemeBackgroundContentRect", handle, hdc, TTP_STANDARD, TTSS_NORMAL, client, frame + 16) !== 0)
                        throw failTip("the Tooltip theme has no TTP_STANDARD content rectangle");
                    const [l, t, r, b] = [0, 4, 8, 12].map(o => view().getInt32(frame + 16 + o, true));
                    textRect = [l + ml, t + mt, r - mr, b - mb];
                    if (tip.textColor !== CLR_DEFAULT) color = tip.textColor;
                    else if (call("uxtheme!GetThemeColor", handle, TTP_STANDARD, TTSS_NORMAL, TMT_TEXTCOLOR, frame + 48) === 0) color = view().getUint32(frame + 48, true);
                    else color = call("user32!GetSysColor", COLOR_INFOTEXT);
                } finally {
                    call("uxtheme!CloseThemeData", handle);
                }
            } else {
                const back = tip.backColor !== CLR_DEFAULT ? call("gdi32!CreateSolidBrush", tip.backColor) : 0;
                call("user32!FillRect", hdc, client, back || call("user32!GetSysColorBrush", COLOR_INFOBK));
                if (back) call("gdi32!DeleteObject", back);
                textRect = [textMargin + ml, textMargin + mt, width - textMargin - mr, height - textMargin - mb];
                color = tip.textColor !== CLR_DEFAULT ? tip.textColor : call("user32!GetSysColor", COLOR_INFOTEXT);
            }
            call("gdi32!SetBkMode", hdc, 1); // TRANSPARENT
            call("gdi32!SetTextColor", hdc, color);
            call("user32!DrawTextW", hdc, writeString(frame + 64, tip.text ?? ""), -1, writeRect(frame + 32, textRect), textFormat(hwnd));
        });
    }

    function writeToolInfo(pointer, tool, withText) {
        const at = pointer >>> 0, data = view();
        const size = data.getUint32(at, true);
        data.setUint32(at + 4, tool.flags, true);
        data.setUint32(at + 8, tool.hwnd, true);
        data.setUint32(at + 12, tool.id, true);
        tool.rect.forEach((value, i) => data.setInt32(at + 16 + 4 * i, value, true));
        data.setUint32(at + 32, tool.instance, true);
        if (withText) {
            // The caller's lpszText buffer receives the text (callback tools report LPSTR_TEXTCALLBACKW).
            const buffer = data.getUint32(at + 36, true);
            if (tool.text === "callback") data.setUint32(at + 36, LPSTR_TEXTCALLBACKW, true);
            else if (buffer !== 0 && buffer !== LPSTR_TEXTCALLBACKW) writeString(buffer, tool.text);
        }
        if (size >= 44) data.setUint32(at + 40, tool.parameter, true);
    }

    function procedure(hwnd, message, wparam, lparam) {
        const tip = stateOf(hwnd);
        switch (message) {
            case WM_NCCREATE: {
                // WS_POPUP | WS_CLIPSIBLINGS (| WS_BORDER unthemed) and WS_EX_TOOLWINDOW, whatever the caller asked.
                const themed = withFrame(frame => {
                    const handle = call("uxtheme!OpenThemeData", hwnd, writeString(frame, "Tooltip"));
                    if (handle) call("uxtheme!CloseThemeData", handle);
                    return handle !== 0;
                });
                const current = style(hwnd) & ~(WS_CHILD | WS_BORDER | WS_DLGFRAME);
                windows.setWindowStyle(hwnd, (current | WS_POPUP | WS_CLIPSIBLINGS | (themed ? 0 : WS_BORDER)) >>> 0);
                call("user32!SetWindowLongW", hwnd, -20, (windows.getWindowLong(hwnd, -20, () => {}) | WS_EX_TOOLWINDOW) >>> 0);
                break;
            }
            case WM_DESTROY:
                for (const timer of [showTimer, popTimer, leaveTimer]) call("user32!KillTimer", hwnd, timer);
                for (const remove of tip.observers.values()) remove();
                tip.observers.clear();
                break;
            case WM_NCDESTROY: tips.delete(hwnd >>> 0); break;
            case WM_NCHITTEST: if (tip.shownTool && (tip.shownTool.flags & TTF_TRANSPARENT)) return HTTRANSPARENT; break;
            case WM_MOUSEMOVE: if (!(tip.shownTool && (tip.shownTool.flags & TTF_TRANSPARENT)) && !tip.tracking) hide(hwnd); return 0;
            case WM_ERASEBKGND: return 1;
            case WM_PAINT: return paintWindow(hwnd, hdc => paint(hwnd, hdc));
            case WM_PRINTCLIENT: paint(hwnd, wparam); return 0;
            case WM_SETFONT: tip.font = wparam >>> 0; return 0;
            case WM_GETFONT: return tip.font;
            case WM_TIMER: {
                if (wparam === showTimer) {
                    call("user32!KillTimer", hwnd, showTimer);
                    if (tip.current && tip.active) show(hwnd, tip.current);
                } else if (wparam === popTimer) hide(hwnd);
                else if (wparam === leaveTimer) {
                    if (!cursorStillOnTool(tip)) {
                        call("user32!KillTimer", hwnd, leaveTimer);
                        hide(hwnd);
                        tip.current = null;
                    }
                }
                return 0;
            }
            case TTM.ACTIVATE:
                tip.active = wparam !== 0;
                if (!tip.active) { hide(hwnd); tip.current = null; }
                return 0;
            case TTM.SETDELAYTIME: {
                const value = (lparam & 0xffff) === 0xffff ? -1 : lparam & 0xffff;
                tip.delays ??= {};
                if (wparam === TTDT_AUTOMATIC) {
                    if (value < 0) tip.delays = null;
                    else tip.delays = { [TTDT_INITIAL]: value, [TTDT_AUTOPOP]: value * 10, [TTDT_RESHOW]: Math.trunc(value / 5) };
                } else tip.delays[wparam] = value;
                return 0;
            }
            case TTM.GETDELAYTIME: return delay(tip, wparam === TTDT_AUTOMATIC ? TTDT_INITIAL : wparam);
            case TTM.ADDTOOLW: {
                const tool = readToolInfo(lparam);
                const existing = findTool(tip, tool.hwnd, tool.id);
                if (existing >= 0) tip.tools.splice(existing, 1);
                tip.tools.push(tool);
                watch(hwnd, tip, tool);
                return 1;
            }
            case TTM.DELTOOLW: {
                const { hwnd: window, id } = readToolInfo(lparam);
                const index = findTool(tip, window, id);
                if (index >= 0) {
                    const [tool] = tip.tools.splice(index, 1);
                    if (tip.current === tool) tip.current = null;
                    if (tip.shownTool === tool) hide(hwnd);
                    unwatchUnused(tip);
                }
                return 0;
            }
            case TTM.NEWTOOLRECTW: {
                const info = readToolInfo(lparam);
                const tool = tip.tools[findTool(tip, info.hwnd, info.id)];
                if (tool) tool.rect = info.rect;
                return 0;
            }
            case TTM.SETTOOLINFOW: {
                const info = readToolInfo(lparam);
                const index = findTool(tip, info.hwnd, info.id);
                if (index >= 0) {
                    tip.tools[index] = info;
                    watch(hwnd, tip, info);
                    unwatchUnused(tip);
                }
                return 0;
            }
            case TTM.UPDATETIPTEXTW: {
                const info = readToolInfo(lparam);
                const tool = tip.tools[findTool(tip, info.hwnd, info.id)];
                if (tool) {
                    tool.text = info.text;
                    if (tip.shownTool === tool) show(hwnd, tool, tip.tracking === tool);
                }
                return 0;
            }
            case TTM.GETTOOLINFOW: {
                const info = readToolInfo(lparam);
                const tool = tip.tools[findTool(tip, info.hwnd, info.id)];
                if (!tool) return 0;
                writeToolInfo(lparam, tool, true);
                return 1;
            }
            case TTM.GETTEXTW: {
                const info = view(), at = lparam >>> 0;
                const tool = tip.tools[findTool(tip, info.getUint32(at + 8, true), info.getUint32(at + 12, true))];
                const buffer = info.getUint32(at + 36, true);
                if (tool && buffer) writeString(buffer, tool.text === "callback" ? toolText(hwnd, tool) : tool.text);
                return 0;
            }
            case TTM.GETTOOLCOUNT: return tip.tools.length;
            case TTM.ENUMTOOLSW: {
                const tool = tip.tools[wparam >>> 0];
                if (!tool || !lparam) return 0;
                writeToolInfo(lparam, tool, true);
                return 1;
            }
            case TTM.GETCURRENTTOOLW: {
                const tool = tip.shownTool ?? null;
                if (!tool) return 0;
                if (lparam) writeToolInfo(lparam, tool, true);
                return 1;
            }
            case TTM.HITTESTW: {
                // TTHITTESTINFOW: hwnd, pt, then a TOOLINFOW.
                const data = view(), at = lparam >>> 0;
                const tool = toolAt(tip, data.getUint32(at, true), data.getInt32(at + 4, true), data.getInt32(at + 8, true));
                if (!tool) return 0;
                writeToolInfo(at + 12, tool, false);
                return 1;
            }
            case TTM.WINDOWFROMPOINT: {
                const data = view(), at = lparam >>> 0;
                return call("user32!WindowFromPoint", data.getInt32(at, true), data.getInt32(at + 4, true));
            }
            case TTM.RELAYEVENT: {
                const data = view(), at = lparam >>> 0;
                if (at === 0) return 0;
                const window = data.getUint32(at, true), relayed = data.getUint32(at + 4, true), relayedL = data.getInt32(at + 12, true);
                const tool = tip.tools.find(t => (t.flags & TTF_IDISHWND ? t.id : t.hwnd) === window && !(t.flags & TTF_SUBCLASS));
                if (tool) relay(hwnd, window, relayed, relayedL);
                return 0;
            }
            case TTM.TRACKACTIVATE: {
                const info = readToolInfo(lparam);
                const tool = tip.tools[findTool(tip, info.hwnd, info.id)];
                if (!tool) return 0;
                // Deactivating hides the tip only if this tool is being tracked; WinForms' ToolTip.Hide deactivates every
                // tool it removes, tracking or not (documented; Wine's comctl32 does not check TTF_TRACK either).
                if (wparam && !(tool.flags & TTF_TRACK)) throw failTip("TTM_TRACKACTIVATE(TRUE) for a tool without TTF_TRACK is not implemented");
                if (wparam) {
                    if (!(tool.flags & TTF_ABSOLUTE)) throw failTip("tracking tips without TTF_ABSOLUTE are not implemented");
                    tip.tracking = tool;
                    show(hwnd, tool, true);
                } else if (tip.tracking === tool) {
                    tip.tracking = null;
                    hide(hwnd);
                }
                return 0;
            }
            case TTM.TRACKPOSITION:
                tip.trackPoint = [lparam << 16 >> 16, lparam >> 16];
                if (tip.tracking && tip.shown) show(hwnd, tip.tracking, true);
                return 0;
            case TTM.SETTIPBKCOLOR: tip.backColor = wparam | 0; windows.invalidateShownWindow(hwnd); return 0;
            case TTM.SETTIPTEXTCOLOR: tip.textColor = wparam | 0; windows.invalidateShownWindow(hwnd); return 0;
            case TTM.GETTIPBKCOLOR: return tip.backColor === CLR_DEFAULT ? call("user32!GetSysColor", COLOR_INFOBK) : tip.backColor;
            case TTM.GETTIPTEXTCOLOR: return tip.textColor === CLR_DEFAULT ? call("user32!GetSysColor", COLOR_INFOTEXT) : tip.textColor;
            case TTM.SETMAXTIPWIDTH: { const previous = tip.maxWidth; tip.maxWidth = lparam | 0; return previous; }
            case TTM.GETMAXTIPWIDTH: return tip.maxWidth;
            case TTM.SETMARGIN: if (lparam) tip.margin = [0, 4, 8, 12].map(o => view().getInt32((lparam >>> 0) + o, true)); return 0;
            case TTM.GETMARGIN: if (lparam) tip.margin.forEach((v, i) => view().setInt32((lparam >>> 0) + 4 * i, v, true)); return 0;
            case TTM.POP: hide(hwnd); return 0;
            case TTM.POPUP: {
                // Shows the tip of the tool under the cursor at once.
                const tool = withFrame(frame => {
                    call("user32!GetCursorPos", frame);
                    const window = call("user32!WindowFromPoint", view().getInt32(frame, true), view().getInt32(frame + 4, true));
                    if (!window) return null;
                    call("user32!ScreenToClient", window, frame);
                    return toolAt(tip, window, view().getInt32(frame, true), view().getInt32(frame + 4, true));
                });
                if (tool) { tip.current = tool; show(hwnd, tool); }
                return 0;
            }
            case TTM.UPDATE:
                if (tip.shown && tip.shownTool) show(hwnd, tip.shownTool, tip.tracking === tip.shownTool);
                return 0;
            case TTM.GETBUBBLESIZE: {
                const info = readToolInfo(lparam);
                const tool = tip.tools[findTool(tip, info.hwnd, info.id)];
                if (!tool) return 0;
                const { width, height } = measure(hwnd, toolText(hwnd, tool));
                return ((width & 0xffff) | ((height & 0xffff) << 16)) | 0;
            }
            case TTM.ADJUSTRECT: {
                // Text rectangle <-> window rectangle with the same margins as a shown tip (themed: the
                // TTP_STANDARD extent and content rectangle; classic: the text margins and the border).
                const at = lparam >>> 0;
                if (!at) return 0;
                const data = view();
                const [l, t, r, b] = [0, 4, 8, 12].map(o => data.getInt32(at + o, true));
                const probe = measure(hwnd, "");
                const extraX = probe.width - probe.textWidth, extraY = probe.height - probe.textHeight;
                const left = Math.floor(extraX / 2), top = Math.floor(extraY / 2);
                const adjusted = wparam ? [l - left, t - top, r + (extraX - left), b + (extraY - top)]
                    : [l + left, t + top, r - (extraX - left), b - (extraY - top)];
                adjusted.forEach((v, i) => data.setInt32(at + 4 * i, v, true));
                return 1;
            }
            case TTM.SETTITLEW: tip.title = lparam ? readString(lparam) : ""; if (wparam && tip.title) throw failTip("tip title icons are not implemented"); return 1;
            case TTM.SETWINDOWTHEME: return 0;
        }
        return defWindowProc(hwnd, message, wparam, lparam);
    }

    // CS_DBLCLKS | CS_SAVEBITS | CS_GLOBALCLASS, as comctl32 registers it (TO RECORD), and the arrow cursor.
    return { name: "tooltips_class32", style: 0x4000 | 0x0800 | 0x0008, extraBytes: 4, cursor, procedure };
}
