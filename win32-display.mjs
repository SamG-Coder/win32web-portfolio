// The virtual display a Win32Web host presents to the app: chosen by the embedding page, not taken from
// the browser. The app sees one monitor of `width` x `height` device pixels at `dpi`, drawn in `style`.
//
// - width, height: the screen in device pixels (SM_CXSCREEN/SM_CYSCREEN for a DPI-aware process,
//   GetDeviceCaps HORZRES/VERTRES). Default 1920x1080.
// - dpi: the display's DPI (GetDeviceCaps LOGPIXELSX/Y, GetDpiForSystem once the app is DPI aware).
//   Only DPIs with recorded Windows metrics are accepted (system metrics and non-client metrics differ
//   from linear scaling, so they are recorded, not derived). Default 96.
// - style: "windows11" runs the app with visual styles (IsAppThemed TRUE, the Windows 11 theme
//   snapshot); "classic" runs it with visual styles off (IsAppThemed FALSE), as an app that never
//   enabled them, and controls draw the classic way. Default "windows11".
//
// - taskbar: true (default) keeps a taskbar strip along the bottom of the screen
//   (win32-host/src/taskbar.mjs) in the style's look: Windows 11's (48 pixels at 96 DPI) or the
//   classic one (28 pixels at 96 DPI), scaled with the DPI like Windows' (height * dpi / 96 device
//   pixels). The work area the app sees (GetMonitorInfoW rcWork,
//   SPI_GETWORKAREA, the maximized rectangle) is the screen above it: processView().workArea.
//   false: no taskbar, and the work area is the whole screen.
//
// On the page, the screen is shown at its logical size: width * 96 / dpi CSS pixels wide. A DPI-aware
// app draws at full resolution into that box; a DPI-unaware app draws at 96 DPI and is scaled up by
// dpi / 96, as Windows' DPI virtualization stretches it.

export const recordedDpis = Object.freeze([72, 96, 120, 144, 168, 192, 240, 288]);
export const styles = Object.freeze(["windows11", "classic"]);

const bitsPixel = 12, planes = 14, horizontalResolution = 8, verticalResolution = 10, logPixelsX = 88, logPixelsY = 90;

// The taskbar's height at 96 DPI, in pixels (and in CSS pixels of the page's screen at any DPI), by
// style: Windows 11's taskbar, or the classic one (one row of 22-pixel buttons). Both are whole at
// every recorded DPI (height * dpi / 96).
export const taskbarHeights = Object.freeze({ windows11: 48, classic: 28 });
export const taskbarHeightFor = display => taskbarHeights[display.style];

export function resolveDisplay({ width = 1920, height = 1080, dpi = 96, style = "windows11", taskbar = true } = {}) {
    const size = (name, value) => {
        if (!Number.isInteger(value) || value < 320 || value > 16384)
            throw RangeError(`Win32Web display: ${name} must be an integer from 320 to 16384 device pixels, not ${value}`);
        return value;
    };
    if (!recordedDpis.includes(dpi))
        throw RangeError(`Win32Web display: dpi ${dpi} has no recorded Windows metrics; use one of ${recordedDpis.join(", ")}`);
    if (!styles.includes(style))
        throw RangeError(`Win32Web display: style must be one of ${styles.join(", ")}, not ${JSON.stringify(style)}`);
    if (typeof taskbar !== "boolean")
        throw RangeError(`Win32Web display: taskbar must be true or false, not ${JSON.stringify(taskbar)}`);
    width = size("width", width);
    height = size("height", height);
    return Object.freeze({ width, height, dpi, style, taskbar });
}

// What the process sees of the display, by its DPI awareness (isAware: () => boolean, read on every
// query because the app may become aware at any time): the display itself once it is DPI aware;
// for an unaware process, Windows' DPI virtualization, a 96-DPI screen of width * 96 / dpi pixels.
// That size must be whole: Windows' rounding of a fractional virtualized size is not recorded.
export function processView(display, isAware) {
    const dpi = () => isAware() ? display.dpi : 96;
    const size = axis => {
        const pixels = axis === 0 ? display.width : display.height;
        if ((pixels * 96) % dpi() !== 0)
            throw Error(`Win32Web: a DPI-unaware process on a ${display.width}x${display.height} screen at ${display.dpi} DPI ` +
                "has a fractional virtualized screen size; Windows' rounding of it is not recorded");
        return pixels * 96 / dpi();
    };
    // GetDeviceCaps for the screen DC, as a getter per index. 32 bits per pixel, one plane, as a
    // Windows 11 desktop reports.
    const capabilities = Object.defineProperties({}, {
        [bitsPixel]: { value: 32, enumerable: true },
        [planes]: { value: 1, enumerable: true },
        [horizontalResolution]: { get: () => size(0), enumerable: true },
        [verticalResolution]: { get: () => size(1), enumerable: true },
        [logPixelsX]: { get: dpi, enumerable: true },
        [logPixelsY]: { get: dpi, enumerable: true },
    });
    // The work area [left, top, right, bottom] in the process's pixels: the screen less the taskbar,
    // which is taskbarHeightFor(display) CSS pixels, so that many * dpi / 96 pixels of a DPI-aware
    // process (whole at every recorded DPI) and that many pixels of an unaware one.
    const workArea = () => [0, 0, size(0), size(1) - (display.taskbar ? taskbarHeightFor(display) * dpi() / 96 : 0)];
    return { dpi, screenSize: size, workArea, capabilities };
}

// Options from a query string (?width=1280&height=720&dpi=120&style=classic&taskbar=0). Absent ones
// take the defaults; present ones must parse.
export function displayOptionsFromQuery(search) {
    const query = new URLSearchParams(search);
    const options = {};
    for (const name of ["width", "height", "dpi"]) {
        if (!query.has(name)) continue;
        const text = query.get(name);
        if (!/^\d+$/.test(text)) throw RangeError(`Win32Web display: ${name}=${text} is not a whole number`);
        options[name] = Number(text);
    }
    if (query.has("style")) options.style = query.get("style");
    if (query.has("taskbar")) {
        const text = query.get("taskbar");
        if (text !== "0" && text !== "1") throw RangeError(`Win32Web display: taskbar=${text} is not 0 or 1`);
        options.taskbar = text === "1";
    }
    return options;
}
