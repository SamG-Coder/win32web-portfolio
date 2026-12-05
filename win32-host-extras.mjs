// Win32Web additions to the StandardWasm Win32 hosts, for entry points .NET 12 WinForms reaches that
// the StandardWasm hosts (written against .NET 10 WinForms) do not implement yet. Each wraps the
// host's own registry entry and handles only what it adds, so everything else keeps the host's
// behaviour and diagnostics.
//
// Recorded values come from tools/Win32Recorder (Windows 11 10.0.26300, a DPI-unaware process at 96
// DPI with default settings, plus SystemParametersInfoForDpi at 72-288 DPI); its output is
// tools/Win32Recorder/recorded.json.

import { isProcessDpiAware } from "./win32-host/dpi-awareness.mjs";
import { processView } from "./win32-display.mjs";
import { metricsByDpi } from "./win32-host/system-metrics-dpi.mjs";

const SPI_GETHIGHCONTRAST = 0x42;
const SPI_GETNONCLIENTMETRICS = 0x29;
const SPI_GETWORKAREA = 0x30;

// HIGHCONTRASTW.dwFlags, recorded: 0x7e = HCF_AVAILABLE | HCF_HOTKEYACTIVE | HCF_CONFIRMHOTKEY |
// HCF_HOTKEYSOUND | HCF_INDICATOR | HCF_HOTKEYAVAILABLE, with HCF_HIGHCONTRASTON (1) clear.
const recordedHighContrastFlags = 0x7e;

// NONCLIENTMETRICSW including iPaddedBorderWidth (504 bytes; no pointers, so wasm32 has the same
// layout), recorded byte for byte per DPI (SystemParametersInfoForDpi). At 96 DPI: border 1, scroll
// bars 17, caption 36x22, small caption 22x22, menu 19x19, padded border 4, and every font Segoe UI
// lfHeight -12, weight 400, DEFAULT_CHARSET. Other DPIs do not scale linearly (border 1 up to 120 DPI,
// 2 from 144, 3 from 240), which is why they are recorded.
const recordedNonClientMetrics = new Map([
    [72, "+AEAAAEAAAANAAAADQAAABwAAAARAAAA9////wAAAAAAAAAAAAAAAJABAAAAAAABAAAAAFMAZQBnAG8AZQAgAFUASQAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAARAAAAEQAAAPf///8AAAAAAAAAAAAAAACQAQAAAAAAAQAAAABTAGUAZwBvAGUAIABVAEkAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAADgAAAA4AAAD3////AAAAAAAAAAAAAAAAkAEAAAAAAAEAAAAAUwBlAGcAbwBlACAAVQBJAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAPf///8AAAAAAAAAAAAAAACQAQAAAAAAAQAAAABTAGUAZwBvAGUAIABVAEkAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA9////wAAAAAAAAAAAAAAAJABAAAAAAABAAAAAFMAZQBnAG8AZQAgAFUASQAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAADAAAA"],
    [96, "+AEAAAEAAAARAAAAEQAAACQAAAAWAAAA9P///wAAAAAAAAAAAAAAAJABAAAAAAABAAAAAFMAZQBnAG8AZQAgAFUASQAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAWAAAAFgAAAPT///8AAAAAAAAAAAAAAACQAQAAAAAAAQAAAABTAGUAZwBvAGUAIABVAEkAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAEwAAABMAAAD0////AAAAAAAAAAAAAAAAkAEAAAAAAAEAAAAAUwBlAGcAbwBlACAAVQBJAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAPT///8AAAAAAAAAAAAAAACQAQAAAAAAAQAAAABTAGUAZwBvAGUAIABVAEkAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA9P///wAAAAAAAAAAAAAAAJABAAAAAAABAAAAAFMAZQBnAG8AZQAgAFUASQAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAEAAAA"],
    [120, "+AEAAAEAAAAVAAAAFQAAAC4AAAAcAAAA8f///wAAAAAAAAAAAAAAAJABAAAAAAABAAAAAFMAZQBnAG8AZQAgAFUASQAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAcAAAAHAAAAPH///8AAAAAAAAAAAAAAACQAQAAAAAAAQAAAABTAGUAZwBvAGUAIABVAEkAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAGAAAABgAAADx////AAAAAAAAAAAAAAAAkAEAAAAAAAEAAAAAUwBlAGcAbwBlACAAVQBJAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAPH///8AAAAAAAAAAAAAAACQAQAAAAAAAQAAAABTAGUAZwBvAGUAIABVAEkAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA8f///wAAAAAAAAAAAAAAAJABAAAAAAABAAAAAFMAZQBnAG8AZQAgAFUASQAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAFAAAA"],
    [144, "+AEAAAIAAAAaAAAAGgAAADYAAAAhAAAA7v///wAAAAAAAAAAAAAAAJABAAAAAAABAAAAAFMAZQBnAG8AZQAgAFUASQAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAhAAAAIQAAAO7///8AAAAAAAAAAAAAAACQAQAAAAAAAQAAAABTAGUAZwBvAGUAIABVAEkAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAHQAAAB0AAADu////AAAAAAAAAAAAAAAAkAEAAAAAAAEAAAAAUwBlAGcAbwBlACAAVQBJAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAO7///8AAAAAAAAAAAAAAACQAQAAAAAAAQAAAABTAGUAZwBvAGUAIABVAEkAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA7v///wAAAAAAAAAAAAAAAJABAAAAAAABAAAAAFMAZQBnAG8AZQAgAFUASQAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAGAAAA"],
    [168, "+AEAAAIAAAAeAAAAHgAAAEAAAAAnAAAA6////wAAAAAAAAAAAAAAAJABAAAAAAABAAAAAFMAZQBnAG8AZQAgAFUASQAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAnAAAAJwAAAOv///8AAAAAAAAAAAAAAACQAQAAAAAAAQAAAABTAGUAZwBvAGUAIABVAEkAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAIQAAACEAAADr////AAAAAAAAAAAAAAAAkAEAAAAAAAEAAAAAUwBlAGcAbwBlACAAVQBJAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAOv///8AAAAAAAAAAAAAAACQAQAAAAAAAQAAAABTAGUAZwBvAGUAIABVAEkAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA6////wAAAAAAAAAAAAAAAJABAAAAAAABAAAAAFMAZQBnAG8AZQAgAFUASQAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAHAAAA"],
    [192, "+AEAAAIAAAAiAAAAIgAAAEgAAAAsAAAA6P///wAAAAAAAAAAAAAAAJABAAAAAAABAAAAAFMAZQBnAG8AZQAgAFUASQAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAsAAAALAAAAOj///8AAAAAAAAAAAAAAACQAQAAAAAAAQAAAABTAGUAZwBvAGUAIABVAEkAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAJgAAACYAAADo////AAAAAAAAAAAAAAAAkAEAAAAAAAEAAAAAUwBlAGcAbwBlACAAVQBJAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAOj///8AAAAAAAAAAAAAAACQAQAAAAAAAQAAAABTAGUAZwBvAGUAIABVAEkAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA6P///wAAAAAAAAAAAAAAAJABAAAAAAABAAAAAFMAZQBnAG8AZQAgAFUASQAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAIAAAA"],
    [240, "+AEAAAMAAAArAAAAKwAAAFsAAAA3AAAA4v///wAAAAAAAAAAAAAAAJABAAAAAAABAAAAAFMAZQBnAG8AZQAgAFUASQAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA3AAAANwAAAOL///8AAAAAAAAAAAAAAACQAQAAAAAAAQAAAABTAGUAZwBvAGUAIABVAEkAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAMAAAADAAAADi////AAAAAAAAAAAAAAAAkAEAAAAAAAEAAAAAUwBlAGcAbwBlACAAVQBJAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAOL///8AAAAAAAAAAAAAAACQAQAAAAAAAQAAAABTAGUAZwBvAGUAIABVAEkAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA4v///wAAAAAAAAAAAAAAAJABAAAAAAABAAAAAFMAZQBnAG8AZQAgAFUASQAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAKAAAA"],
    [288, "+AEAAAMAAAAzAAAAMwAAAG0AAABCAAAA3P///wAAAAAAAAAAAAAAAJABAAAAAAABAAAAAFMAZQBnAG8AZQAgAFUASQAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAABCAAAAQgAAANz///8AAAAAAAAAAAAAAACQAQAAAAAAAQAAAABTAGUAZwBvAGUAIABVAEkAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAOQAAADkAAADc////AAAAAAAAAAAAAAAAkAEAAAAAAAEAAAAAUwBlAGcAbwBlACAAVQBJAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAANz///8AAAAAAAAAAAAAAACQAQAAAAAAAQAAAABTAGUAZwBvAGUAIABVAEkAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA3P///wAAAAAAAAAAAAAAAJABAAAAAAABAAAAAFMAZQBnAG8AZQAgAFUASQAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAMAAAA"],
].map(([dpi, base64]) => [dpi, Uint8Array.from(atob(base64), c => c.charCodeAt(0))]));

// SystemParametersInfoW actions that return one 32-bit value through pvParam, recorded on the reference
// machine (tools/Win32Recorder, recorded.json): the user's settings there, e.g. ClearType font smoothing
// (SPI_GETFONTSMOOTHINGTYPE 2) and 3 wheel lines. SPI_GETFOREGROUNDLOCKTIMEOUT is left out: its recorded
// value (2398220824) is not a plausible timeout, so it stays a diagnostic until recorded again.
const singleValueParameters = new Map([
    [0x1042, 1], // SPI_GETCLIENTAREAANIMATION,
    [0x100a, 0], // SPI_GETKEYBOARDCUES,
    [0x2006, 1], // SPI_GETCARETWIDTH,
    [0x200e, 1], // SPI_GETFOCUSBORDERWIDTH,
    [0x2010, 1], // SPI_GETFOCUSBORDERHEIGHT,
    [0x5f, 0], // SPI_GETSNAPTODEFBUTTON,
    [0xa, 31], // SPI_GETKEYBOARDSPEED,
    [0x16, 1], // SPI_GETKEYBOARDDELAY,
    [0x4a, 1], // SPI_GETFONTSMOOTHING,
    [0x26, 1], // SPI_GETDRAGFULLWINDOWS,
    [0x62, 4], // SPI_GETMOUSEHOVERWIDTH,
    [0x64, 4], // SPI_GETMOUSEHOVERHEIGHT,
    [0x66, 400], // SPI_GETMOUSEHOVERTIME,
    [0x68, 3], // SPI_GETWHEELSCROLLLINES,
    [0x6a, 400], // SPI_GETMENUSHOWDELAY,
    [0x6c, 3], // SPI_GETWHEELSCROLLCHARS,
    [0x1002, 1], // SPI_GETMENUANIMATION,
    [0x1004, 1], // SPI_GETCOMBOBOXANIMATION,
    [0x1006, 1], // SPI_GETLISTBOXSMOOTHSCROLLING,
    [0x1008, 1], // SPI_GETGRADIENTCAPTIONS,
    [0x100e, 1], // SPI_GETHOTTRACKING,
    [0x1012, 1], // SPI_GETMENUFADE,
    [0x1014, 1], // SPI_GETSELECTIONFADE,
    [0x1016, 1], // SPI_GETTOOLTIPANIMATION,
    [0x1018, 1], // SPI_GETTOOLTIPFADE,
    [0x101a, 0], // SPI_GETCURSORSHADOW,
    [0x103e, 1], // SPI_GETUIEFFECTS,
    [0x1024, 1], // SPI_GETDROPSHADOW,
    [0x200a, 2], // SPI_GETFONTSMOOTHINGTYPE,
    [0x200c, 1200], // SPI_GETFONTSMOOTHINGCONTRAST,
    [0x1b, 0], // SPI_GETMENUDROPALIGNMENT,
    [0x19, 1], // SPI_GETICONTITLEWRAP,
    [0x1, 1], // SPI_GETBEEP,
    [0x5, 1], // SPI_GETBORDER,
    [0x10, 0], // SPI_GETSCREENSAVEACTIVE,
    [0x44, 0], // SPI_GETKEYBOARDPREF,
    [0x46, 0], // SPI_GETSCREENREADER,
    [0x1000, 0], // SPI_GETACTIVEWINDOWTRACKING,
    [0x1020, 1], // SPI_GETMOUSEVANISH,
    [0x104c, 0], // SPI_GETCARETBROWSING,
    [0x70, 10], // SPI_GETMOUSESPEED,
    [0x101c, 0], // SPI_GETMOUSESONAR,
]);

// display: win32-display.mjs's resolved display. windows: the window state, whose process DPI
// awareness (SetProcessDpiAwarenessContext) decides which DPI the app's metrics are for.
export function applyHostExtras(registry, memory, { display, windows }) {
    if (!display) throw Error("Win32Web: applyHostExtras needs the display (win32-display.mjs)");
    // What the process sees: the display once it is DPI aware, a virtualized 96-DPI screen before.
    const view = processView(display, () => isProcessDpiAware(windows));
    const metricsDpi = view.dpi, screenSize = view.screenSize, workArea = view.workArea;
    // SM_CXMAXTRACK / SM_CYMAXTRACK (59/60): the virtual screen plus a fixed margin. Recorded at 96
    // DPI on a 2560x1440 screen: 2580x1460, so the margin is 20 on each axis (with SM_CXSIZEFRAME 4 and
    // SM_CXPADDEDBORDER 4; the margin is not 2 x (frame + padded), which would be 16). Not recorded at
    // other DPIs.
    const maxTrack = axis => {
        if (metricsDpi() !== 96) throw Error(`Win32Web: SM_C${axis ? "Y" : "X"}MAXTRACK is recorded at 96 DPI only, not ${metricsDpi()}`);
        return screenSize(axis) + 20;
    };
    const screenMetrics = new Map([
        [0, () => screenSize(0)], [1, () => screenSize(1)],     // SM_CXSCREEN, SM_CYSCREEN
        [76, () => 0], [77, () => 0],                           // SM_XVIRTUALSCREEN, SM_YVIRTUALSCREEN
        [78, () => screenSize(0)], [79, () => screenSize(1)],   // SM_CXVIRTUALSCREEN, SM_CYVIRTUALSCREEN
        [80, () => 1],                                          // SM_CMONITORS
        [59, () => maxTrack(0)], [60, () => maxTrack(1)],
    ]);
    // Every other metric: the host's 96-DPI answer, or for a DPI-aware process on a display at another
    // DPI, the recorded GetSystemMetricsForDpi table at that DPI (what Windows answers such a process).
    const getSystemMetrics = registry["user32!GetSystemMetrics"];
    registry["user32!GetSystemMetrics"] = (state, index) => {
        index |= 0;
        if (screenMetrics.has(index)) return screenMetrics.get(index)();
        const dpi = metricsDpi();
        // At 96 DPI the host's own table, and for an index it lacks, the recorded 96-DPI table
        // (GetSystemMetricsForDpi, e.g. SM_CXMINIMIZED/SM_CYMINIMIZED 160 x 28).
        if (dpi === 96 && !Object.hasOwn(metricsByDpi[96], index)) return getSystemMetrics(state, index);
        if (dpi === 96) { try { return getSystemMetrics(state, index); } catch { return metricsByDpi[96][index]; } }
        const table = metricsByDpi[dpi];
        if (!table || !Object.hasOwn(table, index))
            throw Error(`Win32Web: user32!GetSystemMetrics(${index}) has no recorded value at ${dpi} DPI`);
        return table[index];
    };

    // Monitors: the display is one monitor at the origin, the whole virtual screen. Its work area is the
    // screen above the page's taskbar (win32-display.mjs processView().workArea; the whole monitor when
    // the display has no taskbar). MONITOR_DEFAULTTONULL (0) answers no monitor for a rectangle
    // that misses the screen (a minimized window at -32000); MONITOR_DEFAULTTOPRIMARY (1) and
    // MONITOR_DEFAULTTONEAREST (2) answer the monitor. Sizes are the process's view (DPI virtualization).
    const primaryMonitor = 0x00010001;
    const screenRect = () => [0, 0, screenSize(0), screenSize(1)];
    const meets = ([l, t, r, b]) => { const [, , w, h] = screenRect(); return l < w && r > 0 && t < h && b > 0 && r > l && b > t; };
    const monitorFor = (rect, flags) => (flags >>> 0) === 0 && !meets(rect) ? 0 : primaryMonitor;
    registry["user32!MonitorFromWindow"] = (state, hwnd, flags) => {
        const outer = windows.getWindowGeometry(hwnd >>> 0)?.outer;
        if (!outer) { state.system = 1400; return (flags >>> 0) === 0 ? 0 : primaryMonitor; }
        return monitorFor(outer, flags);
    };
    registry["user32!MonitorFromPoint"] = (_state, x, y, flags) => monitorFor([x | 0, y | 0, (x | 0) + 1, (y | 0) + 1], flags);
    registry["user32!MonitorFromRect"] = (_state, pointer, flags) => {
        const at = pointer >>> 0, view = new DataView(memory.buffer);
        return monitorFor([0, 4, 8, 12].map(o => view.getInt32(at + o, true)), flags);
    };
    // MONITORINFO { cbSize; rcMonitor; rcWork; dwFlags } (40 bytes), MONITORINFOEXW adds szDevice[32] (104).
    registry["user32!GetMonitorInfoW"] = (state, monitor, pointer) => {
        const at = pointer >>> 0, view = new DataView(memory.buffer);
        if ((monitor >>> 0) !== primaryMonitor || at === 0) { state.system = 87; return 0; }
        const size = view.getUint32(at, true);
        if (size !== 40 && size !== 104) { state.system = 87; return 0; }
        [...screenRect(), ...workArea(), 1].forEach((value, i) => view.setInt32(at + 4 + 4 * i, value, true)); // MONITORINFOF_PRIMARY
        if (size === 104) {
            const device = "\\\\.\\DISPLAY1"; // the device name \\.\DISPLAY1
            for (let i = 0; i < 32; i++) view.setUint16(at + 40 + 2 * i, i < device.length ? device.charCodeAt(i) : 0, true);
        }
        return 1;
    };
    // Win32Web: SHAppBarMessage's taskbar queries. Recorded on Windows 11 (a taskbar that does not auto-hide, which is
    // what the page's taskbar is): ABM_GETSTATE answers 0 whatever cbSize; ABM_GETAUTOHIDEBAR(EX) answers NULL for
    // every edge; ABM_GETTASKBARPOS answers TRUE with the taskbar's edge (ABE_BOTTOM) and screen rectangle, and leaves
    // hWnd as it was. Here the taskbar is the screen below the work area. Registering app bars and the other messages,
    // and ABM_GETTASKBARPOS when the display has no taskbar, are named errors. APPBARDATA (x86): cbSize, hWnd,
    // uCallbackMessage, uEdge at 12, rc at 16, lParam (36 bytes).
    registry["shell32!SHAppBarMessage"] = (_state, message, pointer) => {
        switch (message >>> 0) {
            case 4: return 0;                 // ABM_GETSTATE
            case 7: case 11: return 0;        // ABM_GETAUTOHIDEBAR, ABM_GETAUTOHIDEBAREX
            case 5: {                         // ABM_GETTASKBARPOS
                const at = pointer >>> 0;
                if (at === 0 || at + 36 > memory.buffer.byteLength) throw Error("Win32Web: access violation at native address " + at + " in shell32!SHAppBarMessage");
                const [, , width, height] = screenRect(), [, , , workBottom] = workArea();
                if (workBottom >= height) throw Error("Win32Web: shell32!SHAppBarMessage(ABM_GETTASKBARPOS) without a taskbar is not implemented");
                const view = new DataView(memory.buffer);
                [3, 0, workBottom, width, height].forEach((value, i) => view.setInt32(at + 12 + 4 * i, value, true)); // ABE_BOTTOM
                return 1;
            }
            default:
                throw Error("Win32Web: shell32!SHAppBarMessage message " + (message >>> 0) + " is not implemented");
        }
    };
    // DisableProcessWindowsGhosting: Windows stops replacing a hung window with a ghost window. This host
    // never ghosts a window (a busy app blocks its own page), so there is nothing to disable.
    registry["user32!DisableProcessWindowsGhosting"] = () => undefined;
    // GetMonitorInfoA: the same for MONITORINFO (40 bytes); MONITORINFOEXA (72) has an ANSI device name.
    registry["user32!GetMonitorInfoA"] = (state, monitor, pointer) => {
        const at = pointer >>> 0, view = new DataView(memory.buffer);
        if ((monitor >>> 0) !== primaryMonitor || at === 0) { state.system = 87; return 0; }
        const size = view.getUint32(at, true);
        if (size !== 40 && size !== 72) { state.system = 87; return 0; }
        [...screenRect(), ...workArea(), 1].forEach((value, i) => view.setInt32(at + 4 + 4 * i, value, true)); // MONITORINFOF_PRIMARY
        if (size === 72) {
            const device = "\\\\.\\DISPLAY1"; // the device name \\.\DISPLAY1
            for (let i = 0; i < 32; i++) view.setUint8(at + 40 + i, i < device.length ? device.charCodeAt(i) : 0);
        }
        return 1;
    };

    // CreateDCW for the display ("DISPLAY") or its monitor (\\.\DISPLAY1, from GetMonitorInfoW): a DC
    // with the screen's device capabilities (GetDeviceCaps), deleted with DeleteDC. WinForms' Screen
    // reads BITSPIXEL from it. Limitation: it is a memory DC, so drawing on it does not reach the
    // screen as it would on Windows. Any other device (a printer) is not implemented.
    registry["gdi32!CreateDCW"] = (state, driver, device, _output, _devmode) => {
        const read = at => { if (!at) return ""; let text = "", view = new DataView(memory.buffer);
            for (let i = at >>> 0; view.getUint16(i, true) !== 0; i += 2) text += String.fromCharCode(view.getUint16(i, true)); return text; };
        const names = [read(driver), read(device)].map(name => name.toUpperCase());
        if (!names.some(name => name === "DISPLAY" || name === "\\\\.\\DISPLAY1"))
            throw Error(`Win32Web: gdi32!CreateDCW for ${JSON.stringify(names)} (not the display) is not implemented`);
        return registry["gdi32!CreateCompatibleDC"](state, 0);
    };

    // GetComboBoxInfo(hwnd, COMBOBOXINFO*): CB_GETCOMBOBOXINFO, as Windows implements it.
    registry["user32!GetComboBoxInfo"] = (state, hwnd, info) => {
        if (!windows.hasWindow(hwnd >>> 0)) { state.system = 1400; return 0; }
        return windows.dispatchWindowMessage(hwnd >>> 0, 0x0164, 0, info | 0) | 0;
    };

    // GetAncestor(hwnd, GA_PARENT 1 | GA_ROOT 2 | GA_ROOTOWNER 3). GA_ROOT follows parents (WS_CHILD) to the
    // top-level window; GA_ROOTOWNER then follows owners. GA_PARENT is a child's parent, and for a top-level
    // window the desktop window.
    // Win32Web: the ANSI window-long entries (GetWindowLongA, SetWindowLongA and the Ptr forms), which an ANSI DllImport
    // of the bare name binds to (suites declare them so): the same values as the W entries, except GWLP_WNDPROC, whose
    // ANSI form is a different procedure handle on Windows and is not modelled.
    for (const [ansi, wide] of [["GetWindowLongA", "GetWindowLongW"], ["GetWindowLongPtrA", "GetWindowLongPtrW"],
        ["SetWindowLongA", "SetWindowLongW"], ["SetWindowLongPtrA", "SetWindowLongPtrW"]]) {
        if (registry["user32!" + ansi]) continue;
        registry["user32!" + ansi] = (state, hwnd, index, ...rest) => {
            if ((index | 0) === -4) throw Error("Win32Web: user32!" + ansi + "(GWLP_WNDPROC), the ANSI window procedure, is not implemented");
            return registry["user32!" + wide](state, hwnd, index, ...rest);
        };
    }
    // The ANSI class-long entries likewise, except GCLP_WNDPROC (-24) and GCLP_MENUNAME (-8), whose ANSI forms differ.
    for (const [ansi, wide] of [["GetClassLongA", "GetClassLongW"], ["GetClassLongPtrA", "GetClassLongPtrW"],
        ["SetClassLongA", "SetClassLongW"], ["SetClassLongPtrA", "SetClassLongPtrW"]]) {
        if (registry["user32!" + ansi]) continue;
        registry["user32!" + ansi] = (state, hwnd, index, ...rest) => {
            if ((index | 0) === -24 || (index | 0) === -8)
                throw Error("Win32Web: user32!" + ansi + " index " + (index | 0) + " (its ANSI form) is not implemented");
            const wideEntry = registry["user32!" + wide];
            if (!wideEntry) throw Error("Win32Web: user32!" + ansi + " needs user32!" + wide + ", which this host does not implement");
            return wideEntry(state, hwnd, index, ...rest);
        };
    }
    // Win32Web: GetTopWindow (documented): NULL (or the desktop window) gives the topmost top-level window of the z-order,
    // a window its topmost child; 0 when there is none (no error).
    registry["user32!GetTopWindow"] = (state, hwnd) => {
        hwnd >>>= 0;
        if (hwnd === 0 || hwnd === windows.getDesktopWindow()) return windows.zOrder()[0] ?? 0;
        if (!windows.hasWindow(hwnd)) { state.system = 1400; return 0; }
        return windows.childWindows(hwnd)[0] ?? 0;
    };
    registry["user32!GetDesktopWindow"] = () => windows.getDesktopWindow();
    registry["user32!GetAncestor"] = (state, hwnd, flags) => {
        let current = hwnd >>> 0;
        if (!windows.hasWindow(current)) { state.system = 1400; return 0; }
        const isChild = handle => (windows.getWindowLong(handle, -16, () => {}) & 0x40000000) !== 0;
        const parent = handle => windows.getWindowAttributes(handle).parent >>> 0;
        switch (flags >>> 0) {
            case 1:
                // A top-level window's parent is the desktop window (window-state.mjs's getDesktopWindow); the desktop
                // window itself has none.
                if (current === windows.getDesktopWindow()) return 0;
                if (!isChild(current)) return windows.getDesktopWindow();
                return parent(current);
            case 2: case 3:
                while (isChild(current) && parent(current)) current = parent(current);
                if ((flags >>> 0) === 3) for (let owner = windows.getOwner(current); owner; owner = windows.getOwner(current)) current = owner;
                return current;
        }
        return 0;
    };

    // DrawEdge(hdc, RECT*, edge, flags): the classic 3D edges, as Microsoft documents them with Wine's colour
    // table (UITOOLS95_DrawRectEdge; TO RECORD). The outer ring is BDR_RAISEDOUTER (top-left COLOR_3DLIGHT,
    // bottom-right COLOR_3DDKSHADOW) or BDR_SUNKENOUTER (COLOR_BTNSHADOW, COLOR_BTNHIGHLIGHT); the inner ring
    // BDR_RAISEDINNER (COLOR_BTNHIGHLIGHT, COLOR_BTNSHADOW) or BDR_SUNKENINNER (COLOR_3DDKSHADOW, COLOR_3DLIGHT).
    // BF_FLAT draws the outer ring in COLOR_BTNSHADOW and the inner in COLOR_BTNFACE (BF_MONO: COLOR_WINDOWFRAME
    // and COLOR_WINDOW); BF_LEFT/TOP/RIGHT/BOTTOM pick the sides; BF_MIDDLE fills the inside with
    // COLOR_BTNFACE (COLOR_WINDOW when mono); BF_ADJUST shrinks the RECT by the edges drawn. BF_DIAGONAL is not
    // implemented.
    registry["user32!DrawEdge"] = (state, hdc, rectPointer, edge, flags) => {
        edge >>>= 0; flags >>>= 0;
        if (flags & 0x10) throw Error("Win32Web: user32!DrawEdge with BF_DIAGONAL is not implemented");
        const view = new DataView(memory.buffer), at = rectPointer >>> 0;
        let [left, top, right, bottom] = [0, 4, 8, 12].map(o => view.getInt32(at + o, true));
        const flat = (flags & 0x4000) !== 0, mono = (flags & 0x8000) !== 0;
        const rings = [];
        const outer = edge & 0x3, inner = edge & 0xc;
        if (outer) rings.push(flat || mono ? [mono ? 6 : 16, mono ? 6 : 16] : outer & 1 ? [22, 21] : [16, 20]);
        if (inner) rings.push(flat || mono ? [mono ? 5 : 15, mono ? 5 : 15] : inner & 4 ? [20, 16] : [21, 22]);
        const brush = index => registry["user32!GetSysColorBrush"](state, index);
        const fill = (rect, index) => {
            if (rect[2] <= rect[0] || rect[3] <= rect[1]) return;
            [0, 4, 8, 12].forEach((o, i) => view.setInt32(rectScratch + o, rect[i], true));
            registry["user32!FillRect"](state, hdc, rectScratch, brush(index));
        };
        for (const [topLeft, bottomRight] of rings) {
            if (flags & 0x1) fill([left, top, left + 1, bottom], topLeft);
            if (flags & 0x2) fill([left, top, right, top + 1], topLeft);
            if (flags & 0x4) fill([right - 1, top, right, bottom], bottomRight);
            if (flags & 0x8) fill([left, bottom - 1, right, bottom], bottomRight);
            if (flags & 0x1) left++;
            if (flags & 0x2) top++;
            if (flags & 0x4) right--;
            if (flags & 0x8) bottom--;
        }
        if (flags & 0x800) fill([left, top, right, bottom], mono ? 5 : 15);
        if (flags & 0x2000) [left, top, right, bottom].forEach((v, i) => view.setInt32(at + 4 * i, v, true));
        return 1;
    };
    let rectScratch = memory.grow(1) * 65536;

    // GetThreadLocale: the thread's LCID. The hosts model an en-US machine (the US keyboard layout
    // 0x04090409, UI language 0x409), so 0x0409, en-US.
    registry["kernel32!GetThreadLocale"] = () => 0x0409;
    // GetSystemDefaultLCID / GetUserDefaultLCID: the same en-US machine.
    registry["kernel32!GetSystemDefaultLCID"] = () => 0x0409;
    // ChildWindowFromPointEx (documented): the direct child of hwnd whose window rectangle holds the point (in hwnd's
    // client coordinates), skipping invisible (CWP_SKIPINVISIBLE 1), disabled (2) and WS_EX_TRANSPARENT (4) children
    // as asked; hwnd itself when the point is in it but on no such child; NULL when it is outside hwnd. Children are
    // searched from the top of their z-order.
    registry["user32!ChildWindowFromPointEx"] = (state, hwnd, x, y, flags) => {
        hwnd >>>= 0;
        if (!windows.hasWindow(hwnd)) { state.system = 1400; return 0; }
        const geometry = windows.getWindowGeometry(hwnd);
        if (!geometry) return 0;
        const [cl, ct] = geometry.client, sx = cl + (x | 0), sy = ct + (y | 0);
        const [ol, ot, or, ob] = geometry.outer;
        if (sx < ol || sy < ot || sx >= or || sy >= ob) return 0;
        for (const child of windows.childWindows(hwnd)) {
            const childStyle = windows.getWindowLong(child, -16, () => {}) >>> 0, childEx = windows.getWindowLong(child, -20, () => {}) >>> 0;
            if ((flags & 1) && !(childStyle & 0x10000000)) continue;
            if ((flags & 2) && (childStyle & 0x08000000)) continue;
            if ((flags & 4) && (childEx & 0x20)) continue;
            const [l, t, r, b] = windows.getWindowGeometry(child)?.outer ?? [0, 0, 0, 0];
            if (sx >= l && sy >= t && sx < r && sy < b) return child;
        }
        return hwnd;
    };
    registry["user32!ChildWindowFromPoint"] = (state, hwnd, x, y) => registry["user32!ChildWindowFromPointEx"](state, hwnd, x, y, 0);
    // SetMenu: the hosts give no window a menu bar (WinForms' MenuStrip is a control), so SetMenu(hwnd, NULL), which
    // WinForms sends to its drop-down windows, has nothing to remove; a real menu bar is not implemented.
    registry["user32!SetMenu"] = (state, hwnd, menu) => {
        if (!windows.hasWindow(hwnd >>> 0)) { state.system = 1400; return 0; }
        if ((menu >>> 0) !== 0) throw Error("Win32Web: user32!SetMenu with a menu bar is not implemented");
        return 1;
    };
    registry["kernel32!GetUserDefaultLCID"] ??= () => 0x0409;

    // IsChild(parent, window): whether window descends from parent through WS_CHILD windows only (an
    // owned top-level window is not a child). FALSE for an invalid handle.
    registry["user32!IsChild"] = (_state, parent, window) => {
        parent >>>= 0;
        let current = window >>> 0;
        while (windows.hasWindow(current) && (windows.getWindowLong(current, -16, () => {}) & 0x40000000) !== 0) {
            current = windows.getWindowAttributes(current).parent >>> 0;
            if (current === parent) return windows.hasWindow(parent) ? 1 : 0;
        }
        return 0;
    };

    // DefWindowProc's window icons (WM_SETICON 0x80 / WM_GETICON 0x7f), for every window: three slots
    // (ICON_SMALL 0, ICON_BIG 1, and ICON_SMALL2 2, which only WM_GETICON accepts). WM_SETICON stores
    // the HICON and returns the slot's previous one; WM_GETICON returns the slot. Windows also answers
    // ICON_SMALL2 with a small icon derived from the big one; that derivation is not modelled, so it is
    // diagnosed. Limitation: StandardWasm's browser-drawn frame does not draw the caption icon yet.
    const iconSlots = new Map(); // hwnd -> [small, big]
    const defWindowProc = registry["user32!DefWindowProcW"];
    registry["user32!DefWindowProcW"] = (state, hwnd, message, wParam, lParam) => {
        const msg = message >>> 0;
        if (msg === 0x80 || msg === 0x7f) {
            const slot = wParam >>> 0;
            const icons = iconSlots.get(hwnd >>> 0) ?? [0, 0];
            if (msg === 0x80 && slot <= 1) {
                const previous = icons[slot];
                icons[slot] = lParam >>> 0;
                iconSlots.set(hwnd >>> 0, icons);
                return previous;
            }
            if (msg === 0x7f && slot <= 1) return icons[slot];
            if (msg === 0x7f && slot === 2 && (icons[0] !== 0 || icons[1] === 0)) return icons[0];
            throw Error(`Win32Web: DefWindowProcW(${msg === 0x80 ? "WM_SETICON" : "WM_GETICON"}, ${slot}) is not implemented`);
        }
        if (msg === 0x82) iconSlots.delete(hwnd >>> 0); // WM_NCDESTROY: the window's icon slots go with it
        // WM_SETFONT and WM_GETFONT: DefWindowProc keeps no font (a control that has one handles them
        // itself), so it ignores WM_SETFONT and answers WM_GETFONT with NULL (the system font).
        if (msg === 0x30 || msg === 0x31) return 0;
        // WM_STYLECHANGING / WM_STYLECHANGED: DefWindowProc does nothing with them and returns 0.
        if (msg === 0x7c || msg === 0x7d) return 0;
        return defWindowProc(state, hwnd, message, wParam, lParam);
    };

    const systemParametersInfo = registry["user32!SystemParametersInfoW"];
    registry["user32!SystemParametersInfoW"] = (state, action, parameter, pointer, update) => {
        if ((action >>> 0) === SPI_GETWORKAREA && (update >>> 0) === 0) {
            // The primary monitor's work area (GetMonitorInfoW's rcWork), a RECT through pvParam.
            const at = pointer >>> 0;
            const view = new DataView(memory.buffer);
            if (at === 0 || at + 16 > view.byteLength) { state.system = 87; return 0; }
            workArea().forEach((value, i) => view.setInt32(at + 4 * i, value, true));
            return 1;
        }
        if ((action >>> 0) === SPI_GETHIGHCONTRAST) {
            // HIGHCONTRASTW { UINT cbSize; DWORD dwFlags; LPWSTR lpszDefaultScheme; } (12 bytes on wasm32).
            // Recorded flags (high contrast off) and no default scheme. WinForms reads only
            // HCF_HIGHCONTRASTON (SystemInformation.HighContrast).
            const at = pointer >>> 0;
            const view = new DataView(memory.buffer);
            if (at === 0 || at + 12 > view.byteLength || view.getUint32(at, true) < 12) {
                state.system = 87; // ERROR_INVALID_PARAMETER
                return 0;
            }
            view.setUint32(at + 4, recordedHighContrastFlags, true);
            view.setUint32(at + 8, 0, true);
            return 1;
        }
        if ((action >>> 0) === SPI_GETNONCLIENTMETRICS && (update >>> 0) === 0) {
            // Windows checks cbSize: the current size (504) or the pre-Vista one without
            // iPaddedBorderWidth (500); anything else fails with ERROR_INVALID_PARAMETER.
            const at = pointer >>> 0;
            const view = new DataView(memory.buffer);
            const size = at === 0 || at + 4 > view.byteLength ? 0 : view.getUint32(at, true);
            if ((size !== 504 && size !== 500) || at + size > view.byteLength) { state.system = 87; return 0; }
            new Uint8Array(memory.buffer, at + 4, size - 4).set(recordedNonClientMetrics.get(metricsDpi()).subarray(4, size));
            return 1;
        }
        if (singleValueParameters.has(action >>> 0) && (update >>> 0) === 0) {
            const at = pointer >>> 0;
            const view = new DataView(memory.buffer);
            if (at === 0 || at + 4 > view.byteLength) { state.system = 87; return 0; }
            view.setUint32(at, singleValueParameters.get(action >>> 0), true);
            return 1;
        }
        return systemParametersInfo(state, action, parameter, pointer, update);
    };

    // WinRT strings (HSTRING): opaque handles to immutable UTF-16 strings. Win32Web keeps them in a handle
    // table; no WinForms path reads their raw buffer through this host.
    const strings = new Map();
    let nextString = 0x48000000;
    const E_INVALIDARG = 0x80070057 | 0;
    registry["api-ms-win-core-winrt-string-l1-1-0!WindowsCreateString"] = (_state, source, length, result) => {
        const out = result >>> 0, src = source >>> 0, units = length >>> 0;
        const view = new DataView(memory.buffer);
        if (out === 0 || out + 4 > view.byteLength || (units !== 0 && src === 0)) return E_INVALIDARG;
        if (units === 0) { view.setUint32(out, 0, true); return 0; } // the empty string is the null HSTRING
        if (src + units * 2 > view.byteLength) return E_INVALIDARG;
        const text = String.fromCharCode(...new Uint16Array(memory.buffer, src, units));
        const handle = nextString++;
        strings.set(handle, text);
        view.setUint32(out, handle, true);
        return 0;
    };
    registry["api-ms-win-core-winrt-string-l1-1-0!WindowsDeleteString"] = (_state, handle) => {
        strings.delete(handle >>> 0);
        return 0;
    };

    // WinRT activation. Win32Web has no WinRT runtime, so every class answers as an unregistered one
    // does on Windows (REGDB_E_CLASSNOTREG, null instance). Callers take their documented fallback:
    // .NET 12 WinForms asks for Windows.UI.ViewManagement.UISettings (system colour mode) and falls back
    // to the classic light colours. TO RECORD: compare the resulting colour mode with the reference run.
    const REGDB_E_CLASSNOTREG = 0x80040154 | 0;
    registry["api-ms-win-core-winrt-l1-1-0!RoActivateInstance"] = (_state, classId, instance) => {
        const out = instance >>> 0;
        const view = new DataView(memory.buffer);
        if (out === 0 || out + 4 > view.byteLength) return E_INVALIDARG;
        view.setUint32(out, 0, true);
        return REGDB_E_CLASSNOTREG;
    };
}
