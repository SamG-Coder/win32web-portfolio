import { isProcessDpiAware } from "./dpi-awareness.mjs";
import { metricsByDpi } from "./system-metrics-dpi.mjs";

// Stage 448 (#329 lane C3, the Stage 401 startup entries): the DPI queries WinForms makes before its
// first idle.
//
// - GetDpiForSystem: 96 in a DPI-unaware process, as the Stage 448 oracle records; once the process is
//   system or per-monitor aware (SetProcessDpiAwarenessContext, dpi-awareness.mjs), the display's
//   DPI, which is GetDeviceCaps(LOGPIXELSX) of the launch's display capabilities (96 when the page
//   supplied none).
// - Get/SetThreadDpiHostingBehavior: the thread's DPI_HOSTING_BEHAVIOR, DEFAULT (0) or MIXED (1).
//   Any other value fails with ERROR_INVALID_PARAMETER and returns DPI_HOSTING_BEHAVIOR_INVALID.
// - GetSystemMetricsForDpi: the recorded table. A zero DPI, a negative index and indices 97-0xFFF fail
//   with ERROR_INVALID_PARAMETER, as recorded. A DPI or machine metric the table lacks is a located
//   diagnostic: Windows' per-metric rounding is not derived, only recorded.

const invalidParameter = 87, hostingInvalid = -1;
const logPixelsX = 88;
const remoteSession = 0x1000; // SM_REMOTESESSION: a launch is never a remote session.

export function createDpiMetricsRegistry(windows) {
    let hosting = 0;
    return {
        "user32!GetDpiForSystem": () => isProcessDpiAware(windows) ? windows.displayCapabilities()?.[logPixelsX] ?? 96 : 96,
        // Win32Web: GetDpiForWindow (documented): the DPI of the window's monitor in its DPI awareness, so 96 for
        // a DPI-unaware window and the display's DPI for an aware one; 0 for an invalid window. There is one
        // monitor, and a window's awareness is the process's (the awareness it was created under is not tracked
        // separately: WinForms sets it before its first window).
        "user32!GetDpiForWindow"(state, hwnd) {
            if (!windows.hasWindow(hwnd >>> 0)) { state.system = 1400; return 0; }
            return isProcessDpiAware(windows) ? windows.displayCapabilities()?.[logPixelsX] ?? 96 : 96;
        },
        "user32!GetThreadDpiHostingBehavior": () => hosting,
        "user32!SetThreadDpiHostingBehavior"(state, value) {
            if (value !== 0 && value !== 1) {
                state.system = invalidParameter;
                return hostingInvalid;
            }
            const previous = hosting;
            hosting = value;
            return previous;
        },
        "user32!GetSystemMetricsForDpi"(state, index, dpi) {
            index |= 0;
            dpi >>>= 0;
            if (dpi === 0 || index < 0 || (index >= 97 && index < remoteSession)) {
                state.system = invalidParameter;
                return 0;
            }
            if (index === remoteSession) return 0;
            const table = metricsByDpi[dpi];
            if (!table) throw Error(`StandardWasm: user32!GetSystemMetricsForDpi has no recorded metrics at ${dpi} DPI in this host`);
            if (!Object.hasOwn(table, index))
                throw Error(`StandardWasm: user32!GetSystemMetricsForDpi has no value for index ${index} in this host`);
            return table[index];
        }
    };
}
