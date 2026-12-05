import { closeEnabled } from "./system-menu.mjs";
import { windowsSystemColors } from "./gdi-host.mjs";
import { addSystemMetrics } from "./system-metrics.mjs";
import { getNonClientInsets } from "./window-rect.mjs";
import { sharedWindowSurfaces } from "./window-surfaces.mjs";

// Stage 443 (#329 lane C3, decision 0133): the non-client frame of captioned windows at 96 DPI.
//
// Recorded (the Stage 443 Windows x86 oracle: hidden windows at (-32000, -32000), a DPI-unaware
// process):
//   - the frame and control metrics (below), and AdjustWindowRectEx: an 8-pixel border and a
//     31-pixel top (caption 23) for every captioned style, plus 20 for a menu;
//   - DefWindowProc(WM_NCCALCSIZE, TRUE): the client is the proposed window rectangle inset by
//     8, 31, 8, 8, and the result is 0;
//   - DefWindowProc(WM_NCHITTEST) over a dense grid of five styles. The zones below are those
//     boundaries, expressed from the window's edges so they hold for any size. They are Windows'
//     classic caption layout (system menu icon, minimize/maximize/close boxes of SM_CXSIZE - 2),
//     with its one-pixel asymmetries, which is the layout the browser-drawn frame uses;
//   - WM_SYSCOMMAND(SC_CLOSE) sends WM_CLOSE, whose default destroys the window.
// A style outside the recorded families, or another DPI, is a host diagnostic.
//
// Documented design, not recorded: the frame's pixels. Windows 11 composes the frame in DWM, outside
// any surface a hidden or off-screen window can be captured from, so the browser draws its own
// frame through lane D's GDI host (decision 0116), on DefWindowProc(WM_NCPAINT) and
// DefWindowProc(WM_NCACTIVATE), in the recorded geometry:
//   - the 7-pixel resize margin outside the 1-pixel border is left undrawn (transparent to the
//     presenter, as DWM's shadow area is);
//   - a 1-pixel border on the inside edge of the margin: COLOR_ACTIVEBORDER / COLOR_INACTIVEBORDER;
//   - the caption (rows 8 to 30) filled with COLOR_WINDOW, the title in Segoe UI 9 pt (Windows 11's
//     caption font) in COLOR_CAPTIONTEXT, or COLOR_GRAYTEXT while inactive, left-aligned after the
//     system menu box and vertically centred;
//   - 10-pixel minimize, maximize and close glyphs, 1 pixel wide, centred in the recorded boxes;
//     a box the style lacks while the other is present is drawn in COLOR_GRAYTEXT, as Windows
//     disables it.
// The window icon is not drawn (WM_GETICON answers no icon in this host), and caption buttons have
// no hover or pressed look yet.

export const frameMetrics = Object.freeze({
    2: 17, 3: 17, 4: 23, 5: 1, 6: 1, 7: 3, 8: 3, 9: 17, 10: 17, 11: 32, 12: 32, 15: 20, 20: 17, 21: 17,
    28: 136, 29: 39, 30: 36, 31: 22, 32: 4, 33: 4, 34: 136, 35: 39, 45: 2, 46: 2, 49: 16, 50: 16, 51: 23,
    52: 22, 53: 22, 54: 19, 55: 19, 56: 8, 57: 160, 71: 15, 72: 15, 83: 1, 84: 1, 92: 4
});
addSystemMetrics(frameMetrics);

const captionStyle = 0x00c00000, systemMenuStyle = 0x00080000, thickFrameStyle = 0x00040000;
const minimizeBox = 0x00020000, maximizeBox = 0x00010000, childStyle = 0x40000000;
const toolWindow = 0x00000080, modalFrame = 0x00000001, windowEdge = 0x00000100;
// + CONTROLPARENT, APPWINDOW; Win32Web: + LAYERED, TRANSPARENT and NOACTIVATE, which change how the window is composed,
// hit and activated, not its frame.
const supportedExtended = toolWindow | modalFrame | windowEdge | 0x00010000 | 0x00040000 | 0x00080000 | 0x00000020 | 0x08000000;
const HT = { nowhere: 0, client: 1, caption: 2, systemMenu: 3, minimize: 8, maximize: 9, left: 10, right: 11, top: 12,
    topLeft: 13, topRight: 14, bottom: 15, bottomLeft: 16, bottomRight: 17, border: 18, close: 20 };
const getIcon = 0x007f, close = 0x0010, sysCommand = 0x0112, ncCalcSize = 0x0083, scClose = 0xf060;

// The recorded families, or null for a window this module does not frame.
function frameFamily(style, extendedStyle) {
    if ((style & childStyle) !== 0 || (style & captionStyle) !== captionStyle) return null;
    if ((extendedStyle & ~supportedExtended) !== 0)
        throw Error(`StandardWasm: the non-client frame for extended style 0x${(extendedStyle >>> 0).toString(16)} is not implemented by this host`);
    const thick = (style & thickFrameStyle) !== 0, tool = (extendedStyle & toolWindow) !== 0;
    // Win32Web: a fixed tool window (WinForms' hidden owner of its drop-downs) gets the recorded insets every captioned
    // style has, so it can be created and sized; its caption's zones and look are not recorded, so hit testing and
    // painting it are named errors (frameHitCode, paint).
    if (tool && !thick) return "toolFixed";
    return tool ? "tool" : thick ? "sizable" : "fixed";
}

// The caption row's zones (x relative to the window's left edge, width w), or null for plain
// caption. The system menu icon is 19 wide after the border; the close box ends at the right
// border; maximize sits left of it and minimize left of that with a 2-pixel gap.
function captionButton(x, w, { systemMenu, boxes }) {
    const closeLeft = w - 8 - 34;
    if (x >= closeLeft && x < w - 8) return HT.close;
    if (boxes) {
        if (x >= closeLeft - 34 && x < closeLeft) return HT.maximize;
        if (x >= closeLeft - 68 && x < closeLeft - 36) return HT.minimize;
    }
    if (systemMenu && x >= 8 && x < 27) return HT.systemMenu;
    return null;
}

// Hit code for a point (x, y) relative to the window's top-left corner of a w x h window.
// The margin, in pixels from each edge of the window rectangle, that the browser-drawn frame leaves
// undrawn (the resize area outside its 1-pixel border, which DWM shows as transparent): 7 for a
// window this module frames, 0 for any other.
export function undrawnFrameMargin(style, extendedStyle) {
    return frameFamily(style, extendedStyle) ? 7 : 0;
}

export function frameHitCode(family, x, y, w, h, { systemMenu, boxes, client }) {
    if (x < 0 || y < 0 || x >= w || y >= h) return HT.nowhere;
    if (family === "toolFixed") throw Error("StandardWasm: hit testing the frame of a fixed tool window is not implemented by this host");
    const inClient = x >= client[0] && x < client[2] && y >= client[1] && y < client[3];
    if (family === "fixed") {
        // The caption band (borders included) to row 30. Below it the 8-pixel side borders are
        // border down to row 122; from row 123 (a constant row for heights 200, 300 and 500) only
        // a 3-pixel left and 2-pixel right edge plus one inner column each are border, with
        // client-hit padding between. The bottom 8 rows keep only the outer edges, and the last
        // 2 rows are border.
        if (y <= 30) {
            if (y >= 8 && y <= 29) return captionButton(x, w, { systemMenu, boxes: false }) ?? HT.caption;
            return HT.caption;
        }
        if (y >= h - 2) return HT.border;
        if (y >= h - 8) return x < 3 || x >= w - 2 ? HT.border : HT.client;
        if (y < 123) return x < 8 || x >= w - 8 ? HT.border : HT.client;
        if (x < 3 || x === 7 || x >= w - 2 || x === w - 8 || x === w - 7) return HT.border;
        return HT.client;
    }
    // Sizable frames share the bottom and the client band.
    if (y > h - 8) return x < 18 ? HT.bottomLeft : x >= w - 17 ? HT.bottomRight : HT.bottom;
    if (y === h - 8) return x < 9 ? HT.left : x < 18 ? HT.bottomLeft : x >= w - 8 ? HT.right : x >= w - 17 ? HT.bottomRight : HT.bottom;
    if (y >= 31) return x < 8 ? HT.left : x >= w - 8 ? HT.right : inClient ? HT.client : HT.border;
    if (family === "sizable") {
        if (y < 8) return x < 19 ? HT.topLeft : x >= w - 18 ? HT.topRight : HT.top;
        if (y === 30) return x < 19 ? HT.left : x >= w - 18 ? HT.right : HT.caption;
        if (x < 8) return y === 8 ? HT.topLeft : HT.left;
        if (x >= w - 8) return y === 8 ? HT.topRight : HT.right;
        return captionButton(x, w, { systemMenu, boxes }) ?? (y === 8 ? HT.top : HT.caption);
    }
    // Tool window: a 3-pixel top, a corner that narrows over rows 3 and 4, and a 21-wide close box.
    if (y < 3) return x < 15 ? HT.topLeft : x >= w - 14 ? HT.topRight : HT.top;
    const corner = y === 3 ? 5 : y === 4 ? 4 : 3;
    if (x < corner) return y <= 16 ? HT.topLeft : HT.left;
    if (x >= w - corner) return y <= 16 ? HT.topRight : HT.right;
    if (y >= 8 && y <= 29 && x >= w - 29 && x < w - 8) return HT.close;
    return HT.caption;
}

const ncPaint = 0x0085, ncActivate = 0x0086;
const scratchPages = new WeakMap();
const colorIndex = { window: 5, captionText: 9, activeBorder: 10, inactiveBorder: 11, grayText: 17 };

export function createWindowFrame(windows) {
    const style = hwnd => windows.getWindowLong(hwnd, -16, () => {});
    const extendedStyle = hwnd => windows.getWindowLong(hwnd, -20, () => {});
    const send = (hwnd, message, wParam, lParam) => windows.dispatchWindowMessage(hwnd, message, wParam, lParam) | 0;

    function familyOf(hwnd) {
        return frameFamily(style(hwnd), extendedStyle(hwnd));
    }

    // The recording: the first hit test (Stage 445) or frame paint (Stage 520) of a captioned window
    // with a system menu, other than a tool window, asks for its icons; later ones do not.
    function queryIconsOnce(hwnd, family, windowStyle, attributes) {
        if (family !== "tool" && (windowStyle & systemMenuStyle) !== 0 && !attributes.iconsQueried) {
            attributes.iconsQueried = true;
            for (const kind of [2, 0, 1]) send(hwnd, getIcon, kind, 0);
        }
    }

    // DefWindowProc(WM_NCHITTEST) for a framed window, or undefined for any other window.
    function hitTest(hwnd, x, y) {
        const family = familyOf(hwnd);
        if (!family) return undefined;
        const geometry = windows.getWindowGeometry(hwnd);
        if (!geometry) throw Error("StandardWasm: WM_NCHITTEST on a framed window without geometry");
        const [left, top, right, bottom] = geometry.outer;
        const attributes = windows.getWindowAttributes(hwnd);
        const windowStyle = style(hwnd);
        queryIconsOnce(hwnd, family, windowStyle, attributes);
        const client = geometry.client.map((value, index) => value - (index % 2 === 0 ? left : top));
        return frameHitCode(family, x - left, y - top, right - left, bottom - top, {
            systemMenu: (windowStyle & systemMenuStyle) !== 0 && (extendedStyle(hwnd) & modalFrame) === 0,
            boxes: (windowStyle & (minimizeBox | maximizeBox)) !== 0, client });
    }

    // DefWindowProc(WM_NCCALCSIZE, TRUE) for a framed window: the first rectangle becomes the client.
    function calculateClient(memory, hwnd, pointer) {
        if (!familyOf(hwnd)) return undefined;
        const at = pointer >>> 0;
        if (!(memory instanceof WebAssembly.Memory) || at === 0 || at + 52 > memory.buffer.byteLength)
            throw Error("StandardWasm: access violation at native address " + at);
        const { outer, top } = getNonClientInsets(style(hwnd), extendedStyle(hwnd), false, 96);
        const view = new DataView(memory.buffer);
        const [l, t, r, b] = [0, 4, 8, 12].map(offset => view.getInt32(at + offset, true));
        const left = l + outer, topEdge = t + top;
        view.setInt32(at, left, true);
        view.setInt32(at + 4, topEdge, true);
        view.setInt32(at + 8, Math.max(left, r - outer), true);
        view.setInt32(at + 12, Math.max(topEdge, b - outer), true);
        return 0;
    }

    // A page of guest memory for the strings, LOGFONTW and RECT the GDI host reads.
    function scratch(memory) {
        let page = scratchPages.get(memory);
        if (page === undefined) scratchPages.set(memory, page = memory.grow(1) * 65536);
        return page;
    }

    // Win32Web: a child window's edges, outermost first, as DrawEdge draws them (documented, TO RECORD
    // against a Windows oracle): WS_BORDER is one pixel of COLOR_WINDOWFRAME; WS_EX_CLIENTEDGE is
    // EDGE_SUNKEN, an outer ring COLOR_BTNSHADOW (top, left) / COLOR_BTNHIGHLIGHT (bottom, right) and an
    // inner ring COLOR_3DDKSHADOW / COLOR_3DLIGHT; WS_EX_STATICEDGE is BDR_SUNKENOUTER, one ring
    // COLOR_BTNSHADOW / COLOR_BTNHIGHLIGHT. The client area is not touched.
    // into: a DC to draw the edges into at its origin (WM_PRINT's PRF_NONCLIENT) instead of the window's own frame DC.
    function paintChildEdges(memory, hwnd, into = 0) {
        const target = into ? null : sharedWindowSurfaces(windows).childFrameDC(hwnd);
        if (!into && (!target || target.visible.length === 0)) return;
        const gdi = windows.gdi();
        if (!gdi) throw Error("StandardWasm: drawing a window border needs the GDI host, which this launch did not create");
        const call = (name, ...args) => gdi.registry[name]({ memory }, ...args);
        const geometry = windows.getWindowGeometry(hwnd);
        let [left, top, right, bottom] = [0, 0, geometry.outer[2] - geometry.outer[0], geometry.outer[3] - geometry.outer[1]];
        const color = index => windowsSystemColors[index];
        const rings = [];
        if ((style(hwnd) & 0x00800000) !== 0) rings.push([color(6), color(6)]);
        if ((extendedStyle(hwnd) & 0x200) !== 0) rings.push([color(16), color(20)], [color(21), color(22)]);
        if ((extendedStyle(hwnd) & 0x20000) !== 0) rings.push([color(16), color(20)]);
        const hdc = into || gdi.acquireWindowDC(target);
        const created = [];
        try {
            for (const [topLeft, bottomRight] of rings) {
                const first = call("gdi32!CreateSolidBrush", topLeft), second = call("gdi32!CreateSolidBrush", bottomRight);
                created.push(first, second);
                gdi.fillRectWithBrush(hdc, [left, top, right - 1, top + 1], first);           // top
                gdi.fillRectWithBrush(hdc, [left, top + 1, left + 1, bottom - 1], first);     // left
                gdi.fillRectWithBrush(hdc, [left, bottom - 1, right, bottom], second);        // bottom
                gdi.fillRectWithBrush(hdc, [right - 1, top, right, bottom - 1], second);      // right
                left++; top++; right--; bottom--;
            }
        } finally {
            for (const handle of created) call("gdi32!DeleteObject", handle);
            if (!into) gdi.releaseWindowDC(hdc);
        }
    }

    // Win32Web: DefWindowProcW(WM_PRINT, hdc, flags). Recorded on Windows 11 (child windows on a private desktop, a memory
    // DC): the result is 1; PRF_NONCLIENT draws the window's edges at the DC's origin (WS_BORDER, WS_EX_CLIENTEDGE as
    // WM_NCPAINT draws them, pixel for pixel); then, with the DC moved to the client area and clipped to it (its
    // viewport origin still reads (0, 0)), PRF_ERASEBKGND sends WM_ERASEBKGND(hdc) and PRF_CLIENT WM_PRINTCLIENT(hdc,
    // flags); PRF_CHILDREN then sends WM_PRINT(hdc, flags) to each visible child, moved to its place (bottom of the
    // z-order first, TO RECORD with overlapping children). PRF_OWNED, PRF_CHECKVISIBLE on a hidden window, a framed
    // top-level window's or a scroll bar's non-client area are named errors (not recorded).
    function printWindow(state, hwnd, hdc, flags) {
        const known = 0x1 | 0x2 | 0x4 | 0x8 | 0x10;
        if ((flags & ~known) !== 0) throw Error("StandardWasm: DefWindowProcW(WM_PRINT) flags 0x" + flags.toString(16) + " (PRF_OWNED) are not implemented by this host");
        if ((flags & 0x1) !== 0 && !windows.isWindowVisible(hwnd))
            throw Error("StandardWasm: DefWindowProcW(WM_PRINT) with PRF_CHECKVISIBLE for a hidden window is not implemented by this host");
        const gdi = windows.gdi();
        if (!gdi) throw Error("StandardWasm: WM_PRINT needs the GDI host, which this launch did not create");
        const geometry = windows.getWindowGeometry(hwnd);
        if (!geometry) return 1;
        const [left, top] = geometry.outer;
        const client = [geometry.client[0] - left, geometry.client[1] - top, geometry.client[2] - left, geometry.client[3] - top];
        if ((flags & 0x2) !== 0) {
            if (familyOf(hwnd)) throw Error("StandardWasm: DefWindowProcW(WM_PRINT) PRF_NONCLIENT for a framed top-level window is not implemented by this host");
            if ((style(hwnd) & 0x00300000) !== 0) throw Error("StandardWasm: DefWindowProcW(WM_PRINT) PRF_NONCLIENT with scroll bars is not implemented by this host");
            if ((style(hwnd) & 0x00800000) !== 0 || (extendedStyle(hwnd) & 0x20200) !== 0) paintChildEdges(state.memory, hwnd, hdc);
        }
        if ((flags & (0x4 | 0x8 | 0x10)) === 0) return 1;
        gdi.withDeviceOrigin(hdc, [client[0], client[1]], [0, 0, client[2] - client[0], client[3] - client[1]], () => {
            if ((flags & 0x8) !== 0) send(hwnd, 0x0014, hdc, 0);
            if ((flags & 0x4) !== 0 && windows.hasWindow(hwnd)) send(hwnd, 0x0318, hdc, flags);
            if ((flags & 0x10) === 0 || !windows.hasWindow(hwnd)) return;
            for (const child of [...windows.childWindows(hwnd)].reverse()) {
                if (!windows.hasWindow(child) || !windows.isWindowVisible(child)) continue;
                const outer = windows.getWindowGeometry(child)?.outer;
                if (!outer) continue;
                gdi.withDeviceOrigin(hdc, [outer[0] - geometry.client[0], outer[1] - geometry.client[1]], [0, 0, outer[2] - outer[0], outer[3] - outer[1]],
                    () => send(child, 0x0317, hdc, flags));
            }
        });
        return 1;
    }

    // Draws the frame of a visible framed top-level window (see the design above).
    function paint(memory, hwnd, active) {
        const family = familyOf(hwnd);
        if (family === "toolFixed") throw Error("StandardWasm: painting the frame of a fixed tool window is not implemented by this host");
        const target = family && sharedWindowSurfaces(windows).frameDC(hwnd);
        if (!target) return;
        const gdi = windows.gdi();
        if (!gdi) throw Error("StandardWasm: drawing a window frame needs the GDI host, which this launch did not create");
        if (!(memory instanceof WebAssembly.Memory)) throw Error("StandardWasm: drawing a window frame needs the guest memory");
        const call = (name, ...args) => gdi.registry[name]({ memory }, ...args);
        const [width] = [target.visible[0][2]];
        const height = Math.max(...target.visible.map(rect => rect[3]));
        const color = index => windowsSystemColors[index];
        const windowStyle = style(hwnd);
        const systemMenu = (windowStyle & systemMenuStyle) !== 0 && (extendedStyle(hwnd) & modalFrame) === 0;
        const minimize = (windowStyle & minimizeBox) !== 0, maximize = (windowStyle & maximizeBox) !== 0;
        const hdc = gdi.acquireWindowDC(target);
        const created = [];
        const brush = colorRef => { const handle = call("gdi32!CreateSolidBrush", colorRef); created.push(handle); return handle; };
        const pen = colorRef => { const handle = call("gdi32!CreatePen", 0, 1, colorRef); created.push(handle); return handle; };
        try {
            const line = (x0, y0, x1, y1) => { call("gdi32!MoveToEx", hdc, x0, y0, 0); call("gdi32!LineTo", hdc, x1, y1); };
            // Border and caption.
            const border = brush(color(active ? colorIndex.activeBorder : colorIndex.inactiveBorder));
            for (const rect of [[7, 7, width - 7, 8], [7, 8, 8, height - 7], [width - 8, 8, width - 7, height - 7], [8, height - 8, width - 8, height - 7]])
                gdi.fillRectWithBrush(hdc, rect, border);
            gdi.fillRectWithBrush(hdc, [8, 8, width - 8, 31], brush(color(colorIndex.window)));
            // The boxes, right to left, as the hit test lays them out.
            const text = active ? color(colorIndex.captionText) : color(colorIndex.grayText);
            const boxes = [];
            // Stage 448: a grayed or disabled SC_CLOSE in the system menu grays the close box.
            const closable = closeEnabled(windows, hwnd);
            if (family === "tool") boxes.push({ left: width - 29, right: width - 8, glyph: "close", enabled: closable });
            else {
                const closeLeft = width - 42;
                boxes.push({ left: closeLeft, right: width - 8, glyph: "close", enabled: closable });
                if (family === "sizable" && (minimize || maximize)) {
                    // A maximized window's middle box restores it (SC_RESTORE), and shows the restore glyph.
                    boxes.push({ left: closeLeft - 34, right: closeLeft, glyph: (windowStyle & 0x01000000) !== 0 ? "restore" : "maximize", enabled: maximize });
                    boxes.push({ left: closeLeft - 68, right: closeLeft - 36, glyph: "minimize", enabled: minimize });
                }
            }
            for (const box of boxes) {
                const previous = call("gdi32!SelectObject", hdc, pen(box.enabled ? text : color(colorIndex.grayText)));
                const cx = Math.floor((box.left + box.right) / 2), cy = 19;
                if (box.glyph === "minimize") line(cx - 5, cy, cx + 5, cy);
                else if (box.glyph === "maximize") {
                    line(cx - 5, cy - 5, cx + 5, cy - 5); line(cx + 4, cy - 5, cx + 4, cy + 5);
                    line(cx + 4, cy + 4, cx - 5, cy + 4); line(cx - 5, cy + 4, cx - 5, cy - 5);
                } else if (box.glyph === "restore") {
                    // Win32Web, TO RECORD against Windows 11's pixels (its glyph has rounded corners): an 8-pixel front
                    // square at the lower left, and the visible top and right edges of a back square 2 pixels up and right.
                    line(cx - 5, cy - 3, cx + 3, cy - 3); line(cx + 2, cy - 3, cx + 2, cy + 5);
                    line(cx + 2, cy + 4, cx - 5, cy + 4); line(cx - 5, cy + 4, cx - 5, cy - 3);
                    line(cx - 3, cy - 3, cx - 3, cy - 5); line(cx - 3, cy - 5, cx + 5, cy - 5);
                    line(cx + 4, cy - 5, cx + 4, cy + 3); line(cx + 4, cy + 2, cx + 2, cy + 2);
                } else { line(cx - 5, cy - 5, cx + 5, cy + 5); line(cx + 4, cy - 5, cx - 6, cy + 5); }
                call("gdi32!SelectObject", hdc, previous);
            }
            // The title.
            const title = windows.getWindowTitle(hwnd) ?? "";
            if (title) {
                const base = scratch(memory);
                const view = new DataView(memory.buffer);
                // LOGFONTW: Segoe UI, 9 pt at 96 DPI (height -12), normal weight.
                new Uint8Array(memory.buffer, base, 92).fill(0);
                view.setInt32(base, -12, true);
                view.setInt32(base + 16, 400, true);
                [..."Segoe UI"].forEach((ch, i) => view.setUint16(base + 28 + 2 * i, ch.charCodeAt(0), true));
                const font = call("gdi32!CreateFontIndirectW", base);
                created.push(font);
                const units = Math.min(title.length, 1024);
                for (let i = 0; i < units; i++) view.setUint16(base + 128 + 2 * i, title.charCodeAt(i), true);
                const titleLeft = family === "tool" ? 12 : systemMenu ? 31 : 12;
                const titleRight = (boxes.at(-1)?.left ?? width - 8) - 4;
                [titleLeft, 8, titleRight, 31].forEach((value, i) => view.setInt32(base + 96 + 4 * i, value, true));
                const previousFont = call("gdi32!SelectObject", hdc, font);
                call("gdi32!SetBkMode", hdc, 1); // TRANSPARENT
                call("gdi32!SetTextColor", hdc, text);
                // DT_SINGLELINE | DT_VCENTER | DT_NOPREFIX, clipped to the title rectangle.
                if (titleRight > titleLeft) call("user32!DrawTextW", hdc, base + 128, units, base + 96, 0x20 | 0x4 | 0x800);
                call("gdi32!SelectObject", hdc, previousFont);
            }
        } finally {
            gdi.releaseWindowDC(hdc);
            for (const handle of created) call("gdi32!DeleteObject", handle);
        }
    }

    return {
        paint,
        entries: {
            "user32!AdjustWindowRectEx"(state, pointer, windowStyle, menu, extended) {
                const at = pointer >>> 0;
                if (!(state.memory instanceof WebAssembly.Memory) || at === 0 || at + 16 > state.memory.buffer.byteLength)
                    throw Error("StandardWasm: access violation at native address " + at);
                const { outer, top } = getNonClientInsets(windowStyle, extended, menu !== 0, 96);
                const view = new DataView(state.memory.buffer);
                view.setInt32(at, view.getInt32(at, true) - outer, true);
                view.setInt32(at + 4, view.getInt32(at + 4, true) - top, true);
                view.setInt32(at + 8, view.getInt32(at + 8, true) + outer, true);
                view.setInt32(at + 12, view.getInt32(at + 12, true) + outer, true);
                return 1;
            }
        },
        hitTest,
        // DefWindowProcW messages of the frame, or undefined. destroy(hwnd) is DestroyWindow.
        defaultMessage(state, hwnd, message, wParam, lParam, destroy) {
            if (message === ncCalcSize && wParam !== 0) return calculateClient(state.memory, hwnd, lParam);
            if (message === 0x0317) return printWindow(state, hwnd >>> 0, wParam >>> 0, lParam >>> 0); // WM_PRINT
            if (message === ncPaint) {
                const family = familyOf(hwnd);
                if (family) {
                    queryIconsOnce(hwnd, family, style(hwnd), windows.getWindowAttributes(hwnd));
                    if (!windows.hasWindow(hwnd)) return 0;
                    paint(state.memory, hwnd, windows.getActiveWindow() === hwnd);
                    return 0;
                }
                // A window without a non-client area (no border, frame or scroll bar styles and no
                // edge extended styles) has nothing to paint.
                if ((style(hwnd) & 0x00f40000) === 0 && (extendedStyle(hwnd) & 0x00020201) === 0) return 0;
                // Win32Web: a child window whose non-client area is only edges: WS_BORDER, WS_EX_CLIENTEDGE,
                // WS_EX_STATICEDGE (the insets Stage 494 records).
                // Scroll bars (WS_VSCROLL, WS_HSCROLL) are painted after this by window-scrollbars.mjs.
                if ((style(hwnd) & 0xc0000000) !== 0 && !familyOf(hwnd) && (style(hwnd) & 0x00f40000 & ~0x00800000 & ~0x00300000) === 0 &&
                    (extendedStyle(hwnd) & 0x00000001) === 0) {
                    paintChildEdges(state.memory, hwnd);
                    return 0;
                }
                throw Error("StandardWasm: DefWindowProcW(WM_NCPAINT) for this frame style is not implemented by this host");
            }
            if (message === ncActivate && familyOf(hwnd)) {
                paint(state.memory, hwnd, wParam !== 0);
                return 1;
            }
            if (message === sysCommand) {
                if ((wParam & 0xfff0) === scClose) {
                    send(hwnd, close, 0, 0);
                    return 0;
                }
                // SC_MOVE and SC_SIZE run the move/size loop (mouse-input.mjs, Stage 445).
                if ((wParam & 0xfff0) === 0xf010 || (wParam & 0xfff0) === 0xf000) return undefined;
                // SC_KEYMENU: ' ' opens the system menu below the window's top-left corner (documented; TO RECORD the
                // exact point); any other key would be a menu bar's mnemonic, and the window has no menu bar.
                if ((wParam & 0xfff0) === 0xf100) {
                    if ((lParam & 0xffff) === 0x20 && (style(hwnd) & 0x00080000)) {
                        const geometry = windows.getWindowGeometry(hwnd);
                        windows.openSystemMenu(hwnd, geometry.outer[0] + (geometry.client[0] - geometry.outer[0]), geometry.client[1], true);
                    }
                    return 0;
                }
                throw Error(`StandardWasm: DefWindowProcW(WM_SYSCOMMAND 0x${(wParam & 0xfff0).toString(16)}) is not implemented by this host`);
            }
            // Recorded (Stage 445): DefWindowProcW leaves a framed window's MINMAXINFO as proposed.
            if (message === 0x0024 && familyOf(hwnd)) return 0;
            if (message === close) {
                destroy(hwnd);
                return 0;
            }
            return undefined;
        }
    };
}
