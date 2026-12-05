// Win32Web: maximized and minimized top-level windows. ShowWindow's SW_MAXIMIZE (3), SW_MINIMIZE (6),
// SW_SHOWMINIMIZED (2), SW_SHOWMINNOACTIVE (7) and SW_RESTORE (9); DefWindowProc's WM_SYSCOMMAND
// SC_MAXIMIZE, SC_MINIMIZE and SC_RESTORE (sent by the caption buttons and a caption double click);
// IsZoomed/IsIconic (window-show.mjs reads the style bits this sets); and GetWindowPlacement of such a
// window. Wraps the host's registry entries and leaves every other case to them.
//
// Windows' behaviour, as documented (not yet recorded against a Windows oracle; marked TO RECORD):
//   - Maximize: the window gets WS_MAXIMIZE; WM_GETMINMAXINFO supplies ptMaxSize and ptMaxPosition
//     (by default the work area grown by the sizing frame on each side, so the frame lies off-screen);
//     the window moves there with SWP_FRAMECHANGED; WM_SIZE says SIZE_MAXIMIZED.
//   - Minimize: WS_MINIMIZE; the window moves to (-32000, -32000) at SM_CXMINIMIZED x SM_CYMINIMIZED
//     (minimized windows have no place on screen without a taskbar); WM_SIZE says SIZE_MINIMIZED with 0x0.
//   - Restore: from minimized back to maximized if it was maximized (WPF_RESTORETOMAXIMIZED), otherwise to
//     the normal rectangle saved when it left the normal state.
// The host has one monitor. Its work area (workArea(), default the whole screen) leaves out the page's
// taskbar, and a maximized window fills the work area: WM_GETMINMAXINFO still offers the procedure
// Windows' defaults for the whole monitor, and when the answer still covers the whole monitor the
// window manager shrinks it by the part of the monitor outside the work area, as Windows does for a
// monitor with a taskbar (WM_GETMINMAXINFO's documented adjustment). A procedure that asks for a
// smaller size or another position keeps it. TO RECORD: the message order around these changes and
// the activation changes Windows makes when minimizing.

const minimizeStyle = 0x20000000, maximizeStyle = 0x01000000, visibleStyle = 0x10000000, childStyle = 0x40000000;
const getMinMaxInfo = 0x0024, sysCommand = 0x0112;
const scMinimize = 0xf020, scMaximize = 0xf030, scRestore = 0xf120;
const noZOrder = 0x4, noActivate = 0x10, frameChanged = 0x20;
const minimizedPosition = -32000;
const pageBytes = 65536;

// screenSize(axis): the screen in the process's pixels (win32-display.mjs processView).
// metric(index): GetSystemMetrics as the process sees it.
// workArea(): [left, top, right, bottom], the monitor's work area in the process's pixels
// (win32-display.mjs processView().workArea); the whole screen by default.
export function applyWindowStates(registry, memory, windows, { screenSize, metric, onChange = () => {},
    workArea = () => [0, 0, screenSize(0), screenSize(1)] }) {
    const states = new Map(); // hwnd -> { normal: [l, t, r, b], restoreToMaximized }
    const style = hwnd => windows.getWindowLong(hwnd, -16, () => {});
    const outer = hwnd => windows.getWindowGeometry(hwnd)?.outer;
    // The move never activates (the host's SetWindowPos does not); maximize and restore activate the
    // window first through the window manager, as a caption click does (activateTopLevel).
    const setPos = (state, hwnd, [left, top, right, bottom]) =>
        registry["user32!SetWindowPos"](state, hwnd, 0, left, top, right - left, bottom - top, noZOrder | noActivate | frameChanged);
    const activate = hwnd => { if (windows.getActiveWindow() !== hwnd) windows.activateTopLevel(hwnd, 1); };
    let scratch = 0;
    const words = () => new DataView(memory.buffer);

    function saveNormal(hwnd) {
        const entry = states.get(hwnd) ?? {};
        if ((style(hwnd) & (minimizeStyle | maximizeStyle)) === 0) entry.normal = [...outer(hwnd)];
        states.set(hwnd, entry);
        return entry;
    }

    // The maximized rectangle: WM_GETMINMAXINFO with Windows' defaults, as the procedure leaves it.
    function maximizedRect(hwnd) {
        const frame = metric(32) + metric(92); // SM_CXSIZEFRAME + SM_CXPADDEDBORDER
        const frameY = metric(33) + metric(92);
        const width = screenSize(0), height = screenSize(1);
        scratch ||= memory.grow(1) * pageBytes;
        // MINMAXINFO: ptReserved, ptMaxSize, ptMaxPosition, ptMinTrackSize, ptMaxTrackSize.
        [0, 0, width + 2 * frame, height + 2 * frameY, -frame, -frameY, metric(34), metric(35), metric(59), metric(60)]
            .forEach((value, i) => words().setInt32(scratch + 4 * i, value, true));
        windows.dispatchWindowMessage(hwnd, getMinMaxInfo, 0, scratch);
        let [, , w, h, x, y] = Array.from({ length: 6 }, (_, i) => words().getInt32(scratch + 4 * i, true));
        // Still at least the whole monitor: fit it to the work area.
        if (x <= 0 && y <= 0 && x + w >= width && y + h >= height) {
            const [left, top, right, bottom] = workArea();
            x += left; y += top;
            w -= width - (right - left); h -= height - (bottom - top);
        }
        return [x, y, x + w, y + h];
    }

    function maximize(state, hwnd) {
        if ((style(hwnd) & maximizeStyle) !== 0 && (style(hwnd) & minimizeStyle) === 0) return;
        const entry = (style(hwnd) & minimizeStyle) !== 0 ? states.get(hwnd) ?? saveNormal(hwnd) : saveNormal(hwnd);
        const rect = maximizedRect(hwnd);
        if (!windows.hasWindow(hwnd)) return;
        activate(hwnd);
        if (!windows.hasWindow(hwnd)) return;
        windows.setWindowStyle(hwnd, (style(hwnd) & ~minimizeStyle) | maximizeStyle);
        setPos(state, hwnd, rect);
        entry.restoreToMaximized = false;
        onChange(hwnd);
    }

    function minimize(state, hwnd) {
        if ((style(hwnd) & minimizeStyle) !== 0) return;
        const entry = saveNormal(hwnd);
        entry.restoreToMaximized = (style(hwnd) & maximizeStyle) !== 0;
        windows.setWindowStyle(hwnd, (style(hwnd) & ~maximizeStyle) | minimizeStyle);
        setPos(state, hwnd, [minimizedPosition, minimizedPosition, minimizedPosition + metric(57), minimizedPosition + metric(58)]);
        onChange(hwnd);
    }

    function restore(state, hwnd) {
        const current = style(hwnd);
        if ((current & (minimizeStyle | maximizeStyle)) === 0) return;
        const entry = states.get(hwnd);
        if (!entry?.normal) throw Error("Win32Web: restoring a window whose normal rectangle was never saved");
        if ((current & minimizeStyle) !== 0 && entry.restoreToMaximized) {
            // Back to maximized: neither state bit is set while WM_GETMINMAXINFO asks for the rectangle.
            windows.setWindowStyle(hwnd, current & ~(minimizeStyle | maximizeStyle));
            const rect = maximizedRect(hwnd);
            activate(hwnd);
            windows.setWindowStyle(hwnd, style(hwnd) | maximizeStyle);
            setPos(state, hwnd, rect);
        } else {
            windows.setWindowStyle(hwnd, current & ~(minimizeStyle | maximizeStyle));
            activate(hwnd);
            setPos(state, hwnd, entry.normal);
        }
        onChange(hwnd);
    }

    // CreateWindowExW with WS_MAXIMIZE (documented; Wine's WINPOS_MinMaximize in CreateWindowEx): the window is created
    // maximized, the creation rectangle kept as its normal one, and stays hidden until shown. The host creates it
    // without the bit, then maximizes it in place without activating it (TO RECORD: the message order).
    // WS_MINIMIZE at creation is not implemented.
    // wrapCreateWindow(create) wraps win32-host's createWindowExW (its arguments, without a state) for this; state is the
    // launch's error state the setPos and ShowWindow calls use.
    function wrapCreateWindow(create, state) {
        return (exStyle, className, title, windowStyle, ...rest) => {
            const wanted = windowStyle | 0;
            if ((wanted & childStyle) !== 0 || (wanted & (maximizeStyle | minimizeStyle)) === 0) return create(exStyle, className, title, windowStyle, ...rest);
            if (wanted & minimizeStyle) throw Error("Win32Web: CreateWindowExW with WS_MINIMIZE is not implemented");
            const hwnd = create(exStyle, className, title, wanted & ~(maximizeStyle | visibleStyle), ...rest) >>> 0;
            if (!hwnd || !windows.hasWindow(hwnd)) return hwnd;
            saveNormal(hwnd);
            const rect = maximizedRect(hwnd);
            windows.setWindowStyle(hwnd, style(hwnd) | maximizeStyle);
            setPos(state, hwnd, rect);
            if (wanted & visibleStyle) registry["user32!ShowWindow"](state, hwnd, 3);
            return hwnd;
        };
    }

    const showWindow = registry["user32!ShowWindow"];
    registry["user32!ShowWindow"] = (state, hwnd, command) => {
        hwnd >>>= 0; command |= 0;
        if (!windows.hasWindow(hwnd) || (style(hwnd) & childStyle) !== 0) return showWindow(state, hwnd, command);
        const special = (style(hwnd) & (minimizeStyle | maximizeStyle)) !== 0;
        const wasVisible = (style(hwnd) & visibleStyle) !== 0;
        const act = { 3: maximize, 2: minimize, 6: minimize, 7: minimize, 9: restore }[command]
            ?? (special && (command === 1 || command === 10) ? restore : undefined);
        if (!act) {
            if (special && command !== 5 && command !== 8 && command !== 4)
                throw Error(`Win32Web: ShowWindow command ${command} on a minimized or maximized window is not implemented`);
            if (special) return wasVisible ? 24 : 0; // already shown
            return showWindow(state, hwnd, command);
        }
        if (!wasVisible) {
            // Show it first in its current state (the host's own show), then change the state.
            const bits = style(hwnd) & (minimizeStyle | maximizeStyle);
            windows.setWindowStyle(hwnd, style(hwnd) & ~bits);
            // A window created maximized or minimized restores to the rectangle it was created with (documented:
            // CreateWindowEx's position and size are the normal rectangle), saved before it first takes its state.
            if (bits !== 0 && !states.get(hwnd)?.normal) saveNormal(hwnd);
            showWindow(state, hwnd, command === 7 ? 4 : 5);
            windows.setWindowStyle(hwnd, style(hwnd) | bits);
            // A window created maximized or minimized was framed for the plain state while shown; its frame (the
            // restore box) follows the state bits once they are back. act() below may find nothing left to change.
            if (bits !== 0 && windows.hasWindow(hwnd))
                registry["user32!SetWindowPos"](state, hwnd, 0, 0, 0, 0, 0, 0x37); // NOSIZE|NOMOVE|NOZORDER|NOACTIVATE|FRAMECHANGED
        }
        act(state, hwnd);
        return wasVisible ? 24 : 0;
    };

    const defWindowProc = registry["user32!DefWindowProcW"];
    registry["user32!DefWindowProcW"] = (state, hwnd, message, wParam, lParam) => {
        if ((message >>> 0) === sysCommand && windows.hasWindow(hwnd >>> 0) && (style(hwnd >>> 0) & childStyle) === 0) {
            const command = (wParam >>> 0) & 0xfff0;
            const show = { [scMaximize]: 3, [scMinimize]: 6, [scRestore]: 9 }[command];
            if (show !== undefined) {
                registry["user32!ShowWindow"](state, hwnd >>> 0, show);
                return 0;
            }
        }
        return defWindowProc(state, hwnd, message, wParam, lParam);
    };

    const getWindowPlacement = registry["user32!GetWindowPlacement"];
    registry["user32!GetWindowPlacement"] = (state, hwnd, pointer) => {
        hwnd >>>= 0;
        if (!windows.hasWindow(hwnd) || (style(hwnd) & (minimizeStyle | maximizeStyle)) === 0)
            return getWindowPlacement(state, hwnd, pointer);
        const entry = states.get(hwnd);
        const at = pointer >>> 0;
        if (at === 0 || at + 44 > memory.buffer.byteLength) throw Error("Win32Web: access violation at native address " + at);
        const minimized = (style(hwnd) & minimizeStyle) !== 0;
        // WINDOWPLACEMENT { length, flags, showCmd, ptMinPosition, ptMaxPosition, rcNormalPosition }.
        [44, minimized && entry.restoreToMaximized ? 2 : 0, minimized ? 2 : 3, -1, -1, -1, -1, ...entry.normal]
            .forEach((value, i) => words().setInt32(at + 4 * i, value, true));
        return 1;
    };

    // Windows the page shows in its taskbar (minimized ones), with their titles.
    return {
        minimizedWindows: () => [...states.keys()].filter(hwnd => windows.hasWindow(hwnd) && (style(hwnd) & minimizeStyle) !== 0),
        wrapCreateWindow,
    };
}
