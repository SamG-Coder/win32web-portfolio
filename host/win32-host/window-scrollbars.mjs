// Win32Web: a window's own scroll bars (WS_VSCROLL, WS_HSCROLL): the standard bars in the non-client area of
// any window, as DefWindowProc provides them, and SetScrollInfo & co. for SB_HORZ (0) / SB_VERT (1).
//
// Documented behaviour (Microsoft's scroll bar reference; TO RECORD against a Windows oracle):
//   - WM_NCCALCSIZE: a visible vertical bar takes SM_CXVSCROLL off the client's right, a horizontal one
//     SM_CYHSCROLL off its bottom, inside the edges; where both meet, the corner is the size box area.
//   - SetScrollInfo shows a bar when its range exceeds its page (nMax - nMin + 1 > nPage, any range when
//     the page is 0), hides it otherwise, or keeps it shown and disabled with SIF_DISABLENOSCROLL; showing
//     or hiding toggles the style bit and recalculates the frame (SWP_FRAMECHANGED). The position is
//     clamped to [nMin, nMax - max(nPage - 1, 0)].
//   - WM_NCHITTEST answers HTVSCROLL (7) / HTHSCROLL (6) over a bar.
//   - WM_NCLBUTTONDOWN on a bar: an arrow sends SB_LINEUP/SB_LINEDOWN, the track SB_PAGEUP/SB_PAGEDOWN,
//     the thumb SB_THUMBTRACK while dragged and SB_THUMBPOSITION on release, then SB_ENDSCROLL, each as
//     WM_VSCROLL/WM_HSCROLL to the window itself with lParam 0.
//   - Paint: the bar's parts from the SCROLLBAR theme (scrollbar-class.mjs's painter) over COLOR_BTNFACE;
//     the corner where two bars meet in COLOR_BTNFACE.
// Not implemented yet, so absent or diagnosed: arrow and page auto-repeat while held, the hover look (the
// thin Windows 11 bar widening under the pointer), and the size box grip.

import { drawScrollBar, scrollBarLayout, scrollBarPartAt } from "./scrollbar-class.mjs";
import { sharedWindowSurfaces } from "./window-surfaces.mjs";

const WS_VSCROLL = 0x00200000, WS_HSCROLL = 0x00100000, WS_CHILD = 0x40000000;
const WM_NCCALCSIZE = 0x0083, WM_NCHITTEST = 0x0084, WM_NCPAINT = 0x0085, WM_NCLBUTTONDOWN = 0x00a1, WM_NCLBUTTONDBLCLK = 0x00a3,
    WM_HSCROLL = 0x0114, WM_VSCROLL = 0x0115, WM_NCDESTROY = 0x0082;
const HTHSCROLL = 6, HTVSCROLL = 7;
const SB_HORZ = 0, SB_VERT = 1, SB_BOTH = 3;
const SIF_RANGE = 1, SIF_PAGE = 2, SIF_POS = 4, SIF_DISABLENOSCROLL = 8, SIF_TRACKPOS = 0x10;
const SB_LINEUP = 0, SB_LINEDOWN = 1, SB_PAGEUP = 2, SB_PAGEDOWN = 3, SB_THUMBPOSITION = 4, SB_THUMBTRACK = 5, SB_ENDSCROLL = 8;
const COLOR_BTNFACE = 15;

export function applyWindowScrollBars(registry, memory, windows, { gdi, mouse, systemMetric, call, withFrame, writeString, writeRect }) {
    const bars = new Map(); // hwnd -> { [SB_HORZ]: bar, [SB_VERT]: bar }
    const style = hwnd => windows.getWindowLong(hwnd, -16, () => {});
    const stateOf = (hwnd, which) => {
        let entry = bars.get(hwnd >>> 0);
        if (!entry) bars.set(hwnd >>> 0, entry = {});
        return entry[which] ??= { min: 0, max: 100, page: 0, pos: 0, trackPos: 0, disabled: false, pressed: null, hot: null };
    };
    const shown = (hwnd, which) => (style(hwnd) & (which === SB_VERT ? WS_VSCROLL : WS_HSCROLL)) !== 0;
    const maxPos = bar => bar.max - Math.max(bar.page - 1, 0);
    const clamp = bar => { bar.pos = Math.min(Math.max(bar.pos, bar.min), Math.max(bar.min, maxPos(bar))); };
    const thickness = which => which === SB_VERT ? systemMetric(2) : systemMetric(3); // SM_CXVSCROLL, SM_CYHSCROLL

    // The bars' rectangles in screen coordinates: { [SB_VERT]: rect, [SB_HORZ]: rect, corner }.
    function barRects(hwnd) {
        const [cl, ct, cr, cb] = windows.getWindowGeometry(hwnd).client;
        const v = shown(hwnd, SB_VERT), h = shown(hwnd, SB_HORZ);
        return {
            [SB_VERT]: v ? [cr, ct, cr + thickness(SB_VERT), cb] : null,
            [SB_HORZ]: h ? [cl, cb, cr, cb + thickness(SB_HORZ)] : null,
            corner: v && h ? [cr, cb, cr + thickness(SB_VERT), cb + thickness(SB_HORZ)] : null,
        };
    }
    const inside = ([l, t, r, b], x, y) => x >= l && x < r && y >= t && y < b;

    function paintBars(hwnd) {
        const rects = barRects(hwnd);
        if (!rects[SB_VERT] && !rects[SB_HORZ]) return;
        const surfaces = sharedWindowSurfaces(windows);
        const target = (style(hwnd) & WS_CHILD) ? surfaces.childFrameDC(hwnd) : surfaces.frameDC(hwnd);
        if (!target || target.visible.length === 0) return;
        const [ol, ot] = windows.getWindowGeometry(hwnd).outer;
        const local = ([l, t, r, b]) => [l - ol, t - ot, r - ol, b - ot];
        const hdc = gdi.acquireWindowDC(target);
        try {
            const brush = call("user32!GetSysColorBrush", COLOR_BTNFACE);
            for (const which of [SB_VERT, SB_HORZ]) {
                const rect = rects[which];
                if (!rect) continue;
                gdi.fillRectWithBrush(hdc, local(rect), brush);
                const bar = stateOf(hwnd, which);
                drawScrollBar({ call, withFrame, writeString, writeRect, systemMetric, classicDither: gdi?.classicDither }, hwnd, hdc, local(rect), which === SB_VERT, bar,
                    windows.isWindowEnabled(hwnd) && !bar.disabled);
            }
            if (rects.corner) gdi.fillRectWithBrush(hdc, local(rects.corner), brush);
        } finally {
            gdi.releaseWindowDC(hdc);
        }
    }
    const repaint = hwnd => { if (windows.isWindowVisible(hwnd)) paintBars(hwnd); };

    // Shows or hides a bar by its style bit, recalculating the frame as Windows does.
    function setShown(state, hwnd, which, show) {
        const bit = which === SB_VERT ? WS_VSCROLL : WS_HSCROLL;
        if (shown(hwnd, which) === show) return;
        windows.setWindowStyle(hwnd, show ? style(hwnd) | bit : style(hwnd) & ~bit);
        registry["user32!SetWindowPos"](state, hwnd, 0, 0, 0, 0, 0, 0x1 | 0x2 | 0x4 | 0x10 | 0x20); // NOSIZE|NOMOVE|NOZORDER|NOACTIVATE|FRAMECHANGED
    }

    function setScrollInfo(state, hwnd, which, pointer, redraw) {
        const bar = stateOf(hwnd, which), view = new DataView(memory.buffer), at = pointer >>> 0;
        const mask = view.getUint32(at + 4, true);
        if (mask & SIF_RANGE) { bar.min = view.getInt32(at + 8, true); bar.max = view.getInt32(at + 12, true); }
        if (mask & SIF_PAGE) bar.page = Math.min(view.getUint32(at + 16, true), Math.max(bar.max - bar.min + 1, 0));
        if (mask & SIF_POS) bar.pos = view.getInt32(at + 20, true);
        clamp(bar);
        if (mask & (SIF_RANGE | SIF_PAGE)) {
            const needed = bar.max > bar.min && (bar.page === 0 || bar.max - bar.min + 1 > bar.page);
            bar.disabled = !needed && (mask & SIF_DISABLENOSCROLL) !== 0;
            setShown(state, hwnd, which, needed || bar.disabled);
        }
        if (redraw) repaint(hwnd);
        return bar.pos;
    }

    function getScrollInfo(hwnd, which, pointer) {
        const bar = stateOf(hwnd, which), view = new DataView(memory.buffer), at = pointer >>> 0;
        const mask = view.getUint32(at + 4, true);
        if (mask & SIF_RANGE) { view.setInt32(at + 8, bar.min, true); view.setInt32(at + 12, bar.max, true); }
        if (mask & SIF_PAGE) view.setUint32(at + 16, bar.page, true);
        if (mask & SIF_POS) view.setInt32(at + 20, bar.pos, true);
        if (mask & SIF_TRACKPOS) view.setInt32(at + 24, bar.pressed === "thumb" ? bar.trackPos : bar.pos, true);
        return 1;
    }

    // WM_NCLBUTTONDOWN on a bar: the scroll interaction, in the mouse host's modal loop.
    function track(hwnd, which, x, y) {
        const rect = barRects(hwnd)[which];
        const bar = stateOf(hwnd, which);
        const v = which === SB_VERT;
        const message = v ? WM_VSCROLL : WM_HSCROLL;
        const along = ([px, py]) => v ? py - rect[1] : px - rect[0];
        const layoutNow = () => scrollBarLayout(v ? rect[3] - rect[1] : rect[2] - rect[0], v, bar, windows.isWindowEnabled(hwnd) && !bar.disabled, systemMetric);
        if (!windows.isWindowEnabled(hwnd) || bar.disabled) return;
        const part = scrollBarPartAt(layoutNow(), along([x, y]));
        const notify = (code, position = 0) => windows.dispatchWindowMessage(hwnd, message, ((code & 0xffff) | ((position & 0xffff) << 16)) | 0, 0);
        bar.pressed = part;
        let grab = 0;
        if (part === "thumb") { grab = along([x, y]) - layoutNow().thumb[0]; bar.trackPos = bar.pos; }
        else notify({ first: SB_LINEUP, second: SB_LINEDOWN, lower: SB_PAGEUP, upper: SB_PAGEDOWN }[part]);
        repaint(hwnd);
        mouse.beginCustomLoop(hwnd, {
            move(point) {
                if (bar.pressed !== "thumb" || !windows.hasWindow(hwnd)) return;
                const { trackStart, track: travel, span } = layoutNow();
                if (!(travel > 0 && span > 0)) return;
                bar.trackPos = Math.min(Math.max(bar.min + Math.round((along(point) - grab - trackStart) * span / travel), bar.min), maxPos(bar));
                notify(SB_THUMBTRACK, bar.trackPos);
            },
            up() {
                if (!windows.hasWindow(hwnd)) return;
                if (bar.pressed === "thumb") notify(SB_THUMBPOSITION, bar.trackPos);
                bar.pressed = null;
                notify(SB_ENDSCROLL);
                repaint(hwnd);
            },
        });
    }

    // Win32Web: the hover look (the themed bar widens and shows its arrows while the pointer is over it): the
    // part under the pointer is the bar's hot part, from the mouse host's pointer tracking; it clears when
    // the pointer moves off the bar or out of the window.
    let hotWindow = 0, hotWhich = null;
    function clearHot() {
        if (!hotWindow) return;
        const window = hotWindow, bar = bars.get(window)?.[hotWhich];
        hotWindow = 0; hotWhich = null;
        if (bar?.hot && windows.hasWindow(window)) { bar.hot = null; repaint(window); }
    }
    mouse?.observePointer?.((hwnd, hit, [x, y]) => {
        const which = hit === HTVSCROLL ? SB_VERT : hit === HTHSCROLL ? SB_HORZ : null;
        if (which === null || !windows.hasWindow(hwnd) || !shown(hwnd, which)) { clearHot(); return; }
        if (hotWindow !== (hwnd >>> 0) || hotWhich !== which) clearHot();
        const rect = barRects(hwnd)[which];
        if (!rect) return;
        const bar = stateOf(hwnd, which), v = which === SB_VERT;
        const layout = scrollBarLayout(v ? rect[3] - rect[1] : rect[2] - rect[0], v, bar, windows.isWindowEnabled(hwnd) && !bar.disabled, systemMetric);
        const part = scrollBarPartAt(layout, v ? y - rect[1] : x - rect[0]);
        hotWindow = hwnd >>> 0; hotWhich = which;
        if (bar.hot !== part) { bar.hot = part; repaint(hwnd >>> 0); }
    });

    const defWindowProc = registry["user32!DefWindowProcW"];
    registry["user32!DefWindowProcW"] = (state, hwnd, message, wParam, lParam) => {
        const msg = message >>> 0;
        if (!windows.hasWindow(hwnd >>> 0) || (style(hwnd) & (WS_VSCROLL | WS_HSCROLL)) === 0) {
            if (msg === WM_NCDESTROY) bars.delete(hwnd >>> 0);
            return defWindowProc(state, hwnd, message, wParam, lParam);
        }
        switch (msg) {
            case WM_NCCALCSIZE: {
                const result = defWindowProc(state, hwnd, message, wParam, lParam);
                const view = new DataView(memory.buffer), at = lParam >>> 0;
                const [l, t, r, b] = [0, 4, 8, 12].map(o => view.getInt32(at + o, true));
                if (shown(hwnd, SB_VERT)) view.setInt32(at + 8, Math.max(l, r - thickness(SB_VERT)), true);
                if (shown(hwnd, SB_HORZ)) view.setInt32(at + 12, Math.max(t, b - thickness(SB_HORZ)), true);
                return result;
            }
            case WM_NCHITTEST: {
                const x = lParam << 16 >> 16, y = lParam >> 16, rects = barRects(hwnd);
                if (rects[SB_VERT] && inside(rects[SB_VERT], x, y)) return HTVSCROLL;
                if (rects[SB_HORZ] && inside(rects[SB_HORZ], x, y)) return HTHSCROLL;
                if (rects.corner && inside(rects.corner, x, y)) return 0; // HTNOWHERE (TO RECORD: HTGROWBOX cases)
                return defWindowProc(state, hwnd, message, wParam, lParam);
            }
            case WM_NCPAINT: {
                const result = defWindowProc(state, hwnd, message, wParam, lParam);
                if (windows.hasWindow(hwnd >>> 0)) repaint(hwnd >>> 0);
                return result;
            }
            case WM_NCLBUTTONDOWN: case WM_NCLBUTTONDBLCLK:
                if ((wParam >>> 0) === HTVSCROLL || (wParam >>> 0) === HTHSCROLL) {
                    track(hwnd >>> 0, (wParam >>> 0) === HTVSCROLL ? SB_VERT : SB_HORZ, lParam << 16 >> 16, lParam >> 16);
                    return 0;
                }
                break;
        }
        return defWindowProc(state, hwnd, message, wParam, lParam);
    };

    // The SB_HORZ / SB_VERT / SB_BOTH side of the scroll functions (scroll-api.mjs routes SB_CTL itself).
    return {
        setScrollInfo, getScrollInfo,
        setScrollPos(state, hwnd, which, position, redraw) {
            const bar = stateOf(hwnd, which), previous = bar.pos;
            bar.pos = position | 0; clamp(bar);
            if (redraw) repaint(hwnd);
            return previous;
        },
        getScrollPos: (hwnd, which) => stateOf(hwnd, which).pos,
        setScrollRange(state, hwnd, which, min, max, redraw) {
            return withFrame(frame => {
                [28, SIF_RANGE, min | 0, max | 0].forEach((v, i) => new DataView(memory.buffer).setInt32(frame + 4 * i, v, true));
                setScrollInfo(state, hwnd, which, frame, redraw);
                return 1;
            });
        },
        getScrollRange(hwnd, which, minPointer, maxPointer) {
            const bar = stateOf(hwnd, which), view = new DataView(memory.buffer);
            if (minPointer >>> 0) view.setInt32(minPointer >>> 0, bar.min, true);
            if (maxPointer >>> 0) view.setInt32(maxPointer >>> 0, bar.max, true);
            return 1;
        },
        showScrollBar(state, hwnd, which, show) {
            for (const each of which === SB_BOTH ? [SB_HORZ, SB_VERT] : [which]) setShown(state, hwnd, each, show !== 0);
            return 1;
        },
        enableScrollBar(state, hwnd, which, arrows) {
            for (const each of which === SB_BOTH ? [SB_HORZ, SB_VERT] : [which]) stateOf(hwnd, each).disabled = (arrows >>> 0) === 3; // ESB_DISABLE_BOTH
            repaint(hwnd);
            return 1;
        },
    };
}
