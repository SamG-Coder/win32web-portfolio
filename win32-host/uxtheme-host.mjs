// uxtheme for the browser host: theme handles, theme properties and themed background drawing
// from a Windows-captured Aero snapshot (lane D, issue #329, decision 0125).
//
// uxtheme-aero.json (tools/GdiThemes) records, for each class, part and state the host supports,
// every property uxtheme reports through its query functions (with its state -> part -> class
// inheritance already applied) and the premultiplied source image DrawThemeBackground draws. The
// capture tool checked this drawing model against DrawThemeBackground into memory DCs:
//   * The state's sub-image (vertical layout, IMAGECOUNT images) is composited with premultiplied
//     alpha: dst = src + (dst * (255 - a) + 127) / 255 per channel, alpha included.
//   * ST_STRETCH: a nine-grid. Margins copy 1:1 and the middle maps by nearest neighbour,
//     floor(offset * sourceMiddle / destinationMiddle). A rectangle smaller than the two margins
//     gives each margin destination * first / (first + last) pixels (the first rounded down),
//     sampled at pixel centres.
//   * ST_TRUESIZE: the image at its own size, centred (rounding down). A smaller rectangle shrinks
//     it, uniformly under UNIFORMSIZING, sampling at pixel centres.
//   * ST_TILE: margins copy 1:1 and the middle repeats; BORDERONLY leaves the middle untouched. A
//     tiled part smaller than its margins is not modelled and raises an error.
// A class, part, state or property outside the snapshot raises a located error naming the entry;
// the host never answers with a guess. Theme handles are per host instance.

import snapshot from "./uxtheme-aero.json" with { type: "json" };

const S_OK = 0, E_FAIL = 0x80004005 | 0, E_HANDLE = 0x80070006 | 0, E_INVALIDARG = 0x80070057 | 0, E_PROP_ID_UNSUPPORTED = 0x80070490 | 0;
const BGTYPE = "4001", SIZINGTYPE = "4004", IMAGELAYOUT = "4011", IMAGECOUNT = "2401", BORDERONLY = "2203",
    UNIFORMSIZING = "2210", SIZINGMARGINS = "3601", CONTENTMARGINS = "3602";

const decode = text => Uint8Array.from(atob(text), c => c.charCodeAt(0));
async function inflate(base64) {
    const stream = new Blob([decode(base64)]).stream().pipeThrough(new DecompressionStream("deflate-raw"));
    return new Uint8Array(await new Response(stream).arrayBuffer());
}
const images = await Promise.all(snapshot.images.map(async image => {
    const bytes = await inflate(image.pixels);
    return { width: image.width, height: image.height, pixels: new Uint32Array(bytes.buffer, bytes.byteOffset, bytes.byteLength / 4) };
}));
const classes = new Map(Object.entries(snapshot.classes).map(([name, parts]) => [name.toUpperCase(), parts]));
// Per-DPI glyphs for parts that select their image by DPI: dpi -> class -> part -> state -> image.
const dpiGlyphs = new Map(Object.entries(snapshot.dpis ?? {}).map(([dpi, byClass]) =>
    [Number(dpi), new Map(Object.entries(byClass).map(([name, parts]) => [name.toUpperCase(), parts]))]));
const IMAGESELECTTYPE = "4013";

// Destination offset -> source offset for one axis of a nine-grid stretch.
export function stretchOffset(d, destination, source, first, last) {
    if (destination < first + last) {
        const head = Math.floor(destination * first / (first + last)), tail = destination - head;
        return d < head ? Math.floor((2 * d + 1) * first / (2 * head))
            : source - last + Math.floor((2 * (d - head) + 1) * last / (2 * tail));
    }
    if (d < first) return d;
    if (d >= destination - last) return source - (destination - d);
    return first + Math.floor((d - first) * (source - first - last) / (destination - first - last));
}

function tileOffset(d, destination, source, first, last) {
    if (d < first) return d;
    if (d >= destination - last) return source - (destination - d);
    return first + (d - first) % (source - first - last);
}

function trueSize(imageWidth, imageHeight, width, height, uniform) {
    if (width >= imageWidth && height >= imageHeight) return [imageWidth, imageHeight];
    if (!uniform) return [Math.min(width, imageWidth), Math.min(height, imageHeight)];
    if (width * imageHeight <= height * imageWidth) return [width, Math.floor(imageHeight * width / imageWidth)];
    return [Math.floor(imageWidth * height / imageHeight), height];
}

// gdi: the GDI host (its composite hook draws into DCs). appThemed: whether the launch runs inside
// the Common Controls 6 activation context EnableVisualStyles creates (decision 0121), in which
// Windows reports IsAppThemed TRUE once comctl32 is loaded; false models a launch with themes off.
// dpi: the process DPI that OpenThemeData themes are opened for (the display's LOGPIXELSX).
// windows: the launch's window state (lane C3), for DrawThemeParentBackground's parent painting.
export function createUxThemeHost({ gdi, appThemed = true, dpi = 96, windows }) {
    const themes = new Map();
    let nextTheme = 0x10000;
    const windowThemes = new Map(); // HWND -> { subApp, disabled } from SetWindowTheme

    const view = (state, entry, address, length) => {
        const memory = state.memory;
        if (!(memory instanceof WebAssembly.Memory)) throw Error("StandardWasm " + entry + " dereferences a pointer, but the host set no state.memory");
        if ((address >>> 0) === 0 || (address >>> 0) + length > memory.buffer.byteLength)
            throw Error("StandardWasm: access violation at native address " + (address >>> 0) + " in " + entry);
        return new DataView(memory.buffer, address >>> 0, length);
    };
    function readString(state, entry, address) {
        let text = "";
        for (let at = address >>> 0; ; at += 2) {
            const unit = view(state, entry, at, 2).getUint16(0, true);
            if (unit === 0) return text;
            text += String.fromCharCode(unit);
        }
    }
    const readRect = (state, entry, address) => { const v = view(state, entry, address, 16); return [0, 4, 8, 12].map(o => v.getInt32(o, true)); };

    function themeOf(handle) { return themes.get(handle >>> 0); }

    // The record for (part, state). States the snapshot captured carry uxtheme's own answers;
    // a state past the part's last one falls back to the part (state 0), as uxtheme does, and is
    // not defined itself.
    function recordOf(entry, theme, part, state) {
        const parts = theme.parts[String(part)];
        let record = parts && parts[String(state)];
        if (!record && parts && state > 0 && parts["0"]) record = { ...parts["0"], defined: 0 };
        if (!record) throw Error("StandardWasm uxtheme!" + entry + ": " + theme.name + " part " + part + " state " + state +
            " is outside the Windows theme snapshot (decision 0125)");
        return record;
    }

    // Win32Web: BGTYPE borderfill (1), as tools/GdiThemes measures and verifies it against DrawThemeBackground:
    // a one-pixel BORDERCOLOR edge inside the rectangle and FILLCOLOR inside (unless BORDERONLY); the left
    // and right edges only when the rectangle is at least 2 wide, the top and bottom only when at least 2
    // tall. A gradient or patterned fill (FILLTYPE), a non-rectangular border (BORDERTYPE), rounded corners
    // or another border width is not recorded.
    function drawBorderFill(entry, where, p, rect, use) {
        if ((p[4003] ?? 0) !== 0 || (p[4002] ?? 0) !== 0 || (p[2405] ?? 0) > 0 || (p[2406] ?? 0) > 0 || (p[2403] ?? 1) !== 1)
            throw Error("StandardWasm " + where + ": this border-fill variant is not recorded");
        const [left, top, right, bottom] = rect;
        const width = right - left, height = bottom - top;
        const opaque = colorRef => (0xff000000 | ((colorRef & 0xff) << 16) | (colorRef & 0xff00) | ((colorRef >>> 16) & 0xff)) >>> 0;
        const borderPixel = opaque(p[3801] ?? 0), fillPixel = opaque(p[3802] ?? 0xffffff);
        const borderOnly = p[2203] === 1;
        const sample = (x, y) => {
            const edge = (width >= 2 && (x < 1 || x >= width - 1)) || (height >= 2 && (y < 1 || y >= height - 1));
            return edge ? borderPixel : borderOnly ? null : fillPixel;
        };
        return use(sample);
    }

    // A part's pixels over rect, as a sampler (x, y) -> premultiplied ARGB or null (untouched), handed to use: drawing
    // composites it into a DC (DrawThemeBackground), GetThemeBackgroundRegion keeps the pixels it covers.
    function drawBackground(entry, theme, part, stateId, rect, use) {
        const record = recordOf(entry, theme, part, stateId);
        const p = record.properties;
        const where = "uxtheme!" + entry + ": " + theme.name + " part " + part + " state " + stateId;
        // Win32Web: a part recorded as uxtheme rendered it at the sizes the controls use (premultiplied, over
        // transparency) is drawn from that recording at those sizes, exactly. Otherwise, when the recorder could
        // not reproduce the part's drawing with the host's model, it is not drawn.
        const renderedHere = theme.dpi === 96 ? record.rendered?.[(rect[2] - rect[0]) + "x" + (rect[3] - rect[1])] : undefined;
        if (renderedHere !== undefined) {
            const image = images[renderedHere];
            return use((x, y) => image.pixels[y * image.width + x] >>> 0);
        }
        if (record.modelMismatch) {
            const [l, t, r, b] = rect;
            const rendered = record.rendered?.[(r - l) + "x" + (b - t)];
            if (rendered === undefined || theme.dpi !== 96)
                throw Error("StandardWasm " + where + ": drawing it at " + (r - l) + "x" + (b - t) + " is not modelled or recorded (" + record.modelMismatch.slice(0, 100) + ")");
            const image = images[rendered];
            return use((x, y) => image.pixels[y * image.width + x] >>> 0);
        }
        if (p[BGTYPE] === 1) return drawBorderFill(entry, where, p, rect, use);
        if (p[BGTYPE] !== 0 || record.image === undefined) throw Error("StandardWasm " + where + ": only image backgrounds are implemented");
        if ((p[IMAGELAYOUT] ?? 0) !== 0) throw Error("StandardWasm " + where + ": horizontal image layouts are not implemented");
        let image = images[record.image];
        let count = Math.max(1, p[IMAGECOUNT] ?? 1);
        let subHeight = image.height / count;
        let index = Math.min(Math.max(stateId, 1), count) - 1;
        const width = rect[2] - rect[0], height = rect[3] - rect[1];
        if (width <= 0 || height <= 0) return S_OK;
        // A part without SIZINGTYPE stretches (uxtheme's default, ST_STRETCH; tools/GdiThemes verifies its
        // model the same way: TAB's tab items are stretched to their text).
        const sizing = p[SIZINGTYPE] ?? 1;
        const margins = p[SIZINGMARGINS] ?? [0, 0, 0, 0];
        // A part that selects its glyph by DPI draws the theme DPI's glyph when it fits the
        // rectangle and the 96-DPI glyph otherwise; stretched parts draw the same at every DPI.
        if (p[IMAGESELECTTYPE] === 2 && theme.dpi !== 96) {
            const glyph = dpiGlyphs.get(theme.dpi)?.get(theme.name)?.[String(part)]?.[String(Math.max(stateId, 1))];
            if (!glyph) throw Error("StandardWasm " + where + ": its " + theme.dpi + "-DPI glyph is outside the Windows theme snapshot");
            const large = images[glyph.image];
            if (width >= large.width && height >= large.height) { image = large; count = 1; subHeight = large.height; index = 0; }
        }
        const pixel = (x, y) => image.pixels[(index * subHeight + y) * image.width + x];
        let sample;
        if (sizing === 0) {
            const [w, h] = trueSize(image.width, subHeight, width, height, p[UNIFORMSIZING] === 1);
            const left = Math.trunc((width - w) / 2), top = Math.trunc((height - h) / 2);
            sample = (x, y) => x < left || x >= left + w || y < top || y >= top + h ? null
                : pixel(Math.floor((2 * (x - left) + 1) * image.width / (2 * w)), Math.floor((2 * (y - top) + 1) * subHeight / (2 * h)));
        } else if (sizing === 1) {
            sample = (x, y) => pixel(stretchOffset(x, width, image.width, margins[0], margins[1]),
                stretchOffset(y, height, subHeight, margins[2], margins[3]));
        } else if (sizing === 2) {
            if (width < margins[0] + margins[1] || height < margins[2] + margins[3])
                throw Error("StandardWasm " + where + ": a tiled part smaller than its sizing margins is not implemented");
            const borderOnly = p[BORDERONLY] === 1;
            sample = (x, y) => borderOnly && x >= margins[0] && x < width - margins[1] && y >= margins[2] && y < height - margins[3] ? null
                : pixel(tileOffset(x, width, image.width, margins[0], margins[1]), tileOffset(y, height, subHeight, margins[2], margins[3]));
        } else throw Error("StandardWasm " + where + ": sizing type " + sizing + " is not implemented");
        // Win32Web: an image glyph over the background (tools/GdiThemes records it and verifies this model):
        // the glyph at its own size, one sub-image per state, centred in the rectangle less CONTENTMARGINS.
        // A glyph that does not fit, or one aligned other than centred, or at another DPI, is not recorded.
        if (record.glyph !== undefined) {
            if (theme.dpi !== 96) throw Error("StandardWasm " + where + ": its glyph at " + theme.dpi + " DPI is not recorded");
            if ((p[4005] ?? 1) !== 1 || (p[4006] ?? 1) !== 1) throw Error("StandardWasm " + where + ": a glyph that is not centred is not recorded");
            const glyph = images[record.glyph];
            const glyphCount = Math.max(1, p[IMAGECOUNT] ?? 1), glyphHeight = glyph.height / glyphCount;
            const glyphIndex = Math.min(Math.max(stateId, 1), glyphCount) - 1;
            const content = p[3602] ?? [0, 0, 0, 0];
            const innerWidth = width - content[0] - content[1], innerHeight = height - content[2] - content[3];
            if (innerWidth < glyph.width || innerHeight < glyphHeight)
                throw Error("StandardWasm " + where + ": a rectangle smaller than its glyph is not recorded (" + width + "x" + height +
                    " with content margins " + content.join(",") + " for a " + glyph.width + "x" + glyphHeight + " glyph)");
            const gx = content[0] + Math.trunc((innerWidth - glyph.width) / 2), gy = content[2] + Math.trunc((innerHeight - glyphHeight) / 2);
            const under = sample;
            const over = (top, bottom) => {
                if (top === null) return bottom;
                const alpha = top >>> 24;
                if (alpha === 255 || bottom === null) return top;
                const keep = 255 - alpha, mix = shift => ((top >>> shift & 0xff) + Math.floor(((bottom >>> shift & 0xff) * keep + 127) / 255)) & 0xff;
                return ((mix(24) << 24) | (mix(16) << 16) | (mix(8) << 8) | mix(0)) >>> 0;
            };
            sample = (x, y) => {
                const background = under(x, y);
                if (x < gx || x >= gx + glyph.width || y < gy || y >= gy + glyphHeight) return background;
                return over(glyph.pixels[(glyphIndex * glyphHeight + y - gy) * glyph.width + x - gx] >>> 0, background);
            };
        }
        return use(sample);
    }

    // The first class of a semicolon-separated list that the snapshot holds, for subApp's
    // "subApp::Class" variant when SetWindowTheme named one.
    function openTheme(names, subApp, themeDpi) {
        for (const name of names) {
            const key = (subApp ? subApp + "::" + name : name).toUpperCase();
            const parts = classes.get(key);
            if (!parts) continue;
            const handle = nextTheme++;
            themes.set(handle, { name: key, parts, dpi: themeDpi });
            return handle;
        }
        throw Error("StandardWasm uxtheme!OpenThemeData: theme class \"" + names.join(";") + "\"" +
            (subApp ? " for sub-application " + subApp : "") + " is outside the Windows theme snapshot (decision 0125)");
    }

    const entries = {
        OpenThemeData(state, hwnd, classList) {
            // The first class of the semicolon-separated list that the theme defines.
            const names = readString(state, "uxtheme!OpenThemeData", classList).split(";").map(name => name.trim()).filter(Boolean);
            const windowTheme = windowThemes.get(hwnd >>> 0);
            // SetWindowTheme(hwnd, L" ", L" ") turns visual styles off for that window, and a launch with
            // visual styles off (IsAppThemed FALSE) opens no theme at all, as on Windows: the controls fall
            // back to their classic painting.
            if (windowTheme?.disabled || !appThemed) return 0;
            return openTheme(names, windowTheme?.subApp, dpi);
        },
        // Windows 10 1703: the same theme for an explicit DPI.
        OpenThemeDataForDpi(state, hwnd, classList, themeDpi) {
            const names = readString(state, "uxtheme!OpenThemeDataForDpi", classList).split(";").map(name => name.trim()).filter(Boolean);
            const windowTheme = windowThemes.get(hwnd >>> 0);
            if (windowTheme?.disabled || !appThemed) return 0;
            return openTheme(names, windowTheme?.subApp, themeDpi);
        },
        CloseThemeData(state, handle) {
            if (!themes.delete(handle >>> 0)) return E_HANDLE;
            return S_OK;
        },
        IsAppThemed() { return appThemed ? 1 : 0; },
        // Win32Web: IsThemeActive reports whether a visual style is active for the session, not this process
        // (documented), and Windows 11 always runs one (classic Windows themes are gone), like GetCurrentThemeName.
        IsThemeActive() { return 1; },
        // STAP_ALLOW_NONCLIENT | STAP_ALLOW_CONTROLS, the Windows default.
        GetThemeAppProperties() { return 3; },
        // Reports the active visual style whether or not this process is themed, as Windows does.
        GetCurrentThemeName(state, file, fileLength, color, colorLength, size, sizeLength) {
            // A buffer too small for a name gets as much as fits and a terminator, and the call
            // reports ERROR_INSUFFICIENT_BUFFER.
            const write = (address, length, text) => {
                if ((address >>> 0) === 0 || length <= 0) return true;
                const count = Math.min(text.length, length - 1);
                const v = view(state, "uxtheme!GetCurrentThemeName", address, (count + 1) * 2);
                for (let i = 0; i < count; i++) v.setUint16(2 * i, text.charCodeAt(i), true);
                v.setUint16(2 * count, 0, true);
                return count === text.length;
            };
            const ok = write(file, fileLength, snapshot.theme.file) && write(color, colorLength, snapshot.theme.color) &&
                write(size, sizeLength, snapshot.theme.size);
            return ok ? S_OK : 0x8007007a | 0; // HRESULT_FROM_WIN32(ERROR_INSUFFICIENT_BUFFER)
        },
        DrawThemeBackground(state, handle, hdc, part, stateId, rectPointer, clipPointer) {
            const theme = themeOf(handle);
            if (!theme) return E_HANDLE;
            if ((rectPointer >>> 0) === 0) return E_INVALIDARG;
            const rect = readRect(state, "uxtheme!DrawThemeBackground", rectPointer);
            const clip = (clipPointer >>> 0) !== 0 ? readRect(state, "uxtheme!DrawThemeBackground", clipPointer) : null;
            return drawBackground("DrawThemeBackground", theme, part, stateId, rect,
                sample => gdi.composite(hdc, "uxtheme!DrawThemeBackground", rect, clip, sample) ? S_OK : E_HANDLE);
        },
        // GetThemeBackgroundRegion(hTheme, hdc, iPartId, iStateId, pRect, pRegion): a new region of the pixels the part
        // covers in pRect (documented: transparent parts of the background are excluded). Win32Web, TO RECORD: a pixel
        // counts when its alpha is not 0; uxtheme's own threshold for partially transparent images is unrecorded.
        GetThemeBackgroundRegion(state, handle, hdc, part, stateId, rectPointer, regionPointer) {
            const theme = themeOf(handle);
            if (!theme) return E_HANDLE;
            if ((rectPointer >>> 0) === 0 || (regionPointer >>> 0) === 0) return E_INVALIDARG;
            const rect = readRect(state, "uxtheme!GetThemeBackgroundRegion", rectPointer);
            const [left, top, right, bottom] = rect;
            const rects = [];
            const result = drawBackground("GetThemeBackgroundRegion", theme, part, stateId, rect, sample => {
                for (let y = 0; y < bottom - top; y++) {
                    let start = -1;
                    for (let x = 0; x <= right - left; x++) {
                        const pixel = x < right - left ? sample(x, y) : null;
                        const covered = pixel !== null && (pixel >>> 24) !== 0;
                        if (covered && start < 0) start = x;
                        if (!covered && start >= 0) { rects.push([left + start, top + y, left + x, top + y + 1]); start = -1; }
                    }
                }
                return S_OK;
            });
            if (result !== S_OK) return result;
            const region = gdi.registry["gdi32!CreateRectRgn"](state, 0, 0, 0, 0);
            if (!region || !gdi.setRegionRects(region, rects)) return E_FAIL;
            view(state, "uxtheme!GetThemeBackgroundRegion", regionPointer, 4).setUint32(0, region, true);
            return S_OK;
        },
        // Win32Web: GetThemePartSize as recorded (tools/GdiThemes partSize: TS_MIN 0, TS_TRUE 1, TS_DRAW 2,
        // each with no bounding rectangle, at 96 DPI). A bounding rectangle or another DPI is not recorded.
        GetThemePartSize(state, handle, hdc, part, stateId, rectPointer, kind, sizePointer) {
            const theme = themes.get(handle >>> 0);
            if (!theme) return E_HANDLE;
            const record = recordOf("GetThemePartSize", theme, part, stateId);
            if ((rectPointer >>> 0) !== 0)
                throw Error("StandardWasm uxtheme!GetThemePartSize with a bounding rectangle is not recorded");
            if ((theme.dpi ?? 96) !== 96)
                throw Error("StandardWasm uxtheme!GetThemePartSize at " + theme.dpi + " DPI is not recorded");
            const size = record.partSize?.[kind | 0];
            if (size === undefined) throw Error("StandardWasm uxtheme!GetThemePartSize: no recorded size of kind " + kind + " for " + theme.name + " part " + part + " state " + stateId);
            if (size === null) return E_FAIL;
            const out = view(state, "uxtheme!GetThemePartSize", sizePointer, 8);
            out.setInt32(0, size[0], true);
            out.setInt32(4, size[1], true);
            return S_OK;
        },
        GetThemeBackgroundContentRect(state, handle, hdc, part, stateId, boundsPointer, contentPointer) {
            const theme = themeOf(handle);
            if (!theme) return E_HANDLE;
            const record = recordOf("GetThemeBackgroundContentRect", theme, part, stateId);
            // CONTENTMARGINS, or the sizing margins for a part without them (the group box frame).
            const [l, r, t, b] = record.properties[CONTENTMARGINS] ?? record.properties[SIZINGMARGINS] ?? [0, 0, 0, 0];
            const [left, top, right, bottom] = readRect(state, "uxtheme!GetThemeBackgroundContentRect", boundsPointer);
            const out = view(state, "uxtheme!GetThemeBackgroundContentRect", contentPointer, 16);
            [left + l, top + t, right - r, bottom - b].forEach((value, i) => out.setInt32(4 * i, value, true));
            return S_OK;
        },
        // Win32Web (documented): the inverse of GetThemeBackgroundContentRect, the content rectangle grown by
        // the same margins. TO RECORD: Windows' answer for parts whose image is larger than that.
        GetThemeBackgroundExtent(state, handle, hdc, part, stateId, contentPointer, extentPointer) {
            const theme = themeOf(handle);
            if (!theme) return E_HANDLE;
            const record = recordOf("GetThemeBackgroundExtent", theme, part, stateId);
            const [l, r, t, b] = record.properties[CONTENTMARGINS] ?? record.properties[SIZINGMARGINS] ?? [0, 0, 0, 0];
            const [left, top, right, bottom] = readRect(state, "uxtheme!GetThemeBackgroundExtent", contentPointer);
            const out = view(state, "uxtheme!GetThemeBackgroundExtent", extentPointer, 16);
            [left - l, top - t, right + r, bottom + b].forEach((value, i) => out.setInt32(4 * i, value, true));
            return S_OK;
        },
        GetThemeColor(state, handle, part, stateId, property, colorPointer) {
            const theme = themeOf(handle);
            if (!theme) return E_HANDLE;
            if (property < 3801 || property > 3831)
                throw Error("StandardWasm uxtheme!GetThemeColor: property " + property + " is outside the colour properties the snapshot records");
            const value = recordOf("GetThemeColor", theme, part, stateId).properties[String(property)];
            if (value === undefined) return E_PROP_ID_UNSUPPORTED;
            view(state, "uxtheme!GetThemeColor", colorPointer, 4).setUint32(0, value >>> 0, true);
            return S_OK;
        },
        IsThemeBackgroundPartiallyTransparent(state, handle, part, stateId) {
            const theme = themeOf(handle);
            if (!theme) return 0;
            return recordOf("IsThemeBackgroundPartiallyTransparent", theme, part, stateId).partiallyTransparent;
        },
        IsThemePartDefined(state, handle, part, stateId) {
            const theme = themeOf(handle);
            if (!theme) return 0;
            return recordOf("IsThemePartDefined", theme, part, stateId).defined;
        },
        // The parent paints the child's background into the child's DC (measured on Windows with
        // hidden windows): within SaveDC/RestoreDC, prc (child client coordinates) is intersected
        // into the clip, the viewport origin moves by minus the child client's offset in the
        // parent's client, and the parent gets WM_ERASEBKGND (hdc, 0) and then, whatever that
        // returns, WM_PRINTCLIENT (hdc, PRF_CLIENT). A top-level window has no parent: S_OK, no
        // messages. A null window is E_HANDLE.
        DrawThemeParentBackground(state, hwnd, hdc, rectPointer) {
            const entry = "uxtheme!DrawThemeParentBackground";
            if ((hwnd >>> 0) === 0) return E_HANDLE;
            if (!windows) throw Error("StandardWasm " + entry + " needs the launch's window state");
            if (!windows.hasWindow(hwnd)) return E_HANDLE;
            const childStyle = 0x40000000;
            if ((windows.getWindowLong(hwnd, -16, () => {}) & childStyle) === 0) return S_OK;
            const parent = windows.getWindowAttributes(hwnd).parent >>> 0;
            const child = windows.getWindowGeometry(hwnd), outer = windows.getWindowGeometry(parent);
            if (!child || !outer) throw Error("StandardWasm " + entry + ": a window without geometry is not implemented");
            const dx = child.client[0] - outer.client[0], dy = child.client[1] - outer.client[1];
            const call = (name, ...args) => gdi.registry["gdi32!" + name](state, ...args);
            const saved = call("SaveDC", hdc);
            if (!saved) return E_INVALIDARG;
            try {
                if ((rectPointer >>> 0) !== 0) call("IntersectClipRect", hdc, ...readRect(state, entry, rectPointer));
                call("OffsetViewportOrgEx", hdc, -dx, -dy, 0);
                windows.dispatchWindowMessage(parent, 0x0014, hdc, 0);   // WM_ERASEBKGND
                windows.dispatchWindowMessage(parent, 0x0318, hdc, 4);   // WM_PRINTCLIENT, PRF_CLIENT
            } finally {
                call("RestoreDC", hdc, saved);
            }
            return S_OK;
        },
        // The window side (repainting, WM_THEMECHANGED) belongs to lane C's window manager;
        // uxtheme remembers the sub-application so OpenThemeData(hwnd, ...) selects
        // "subApp::Class", and a blank name, which turns visual styles off for the window.
        SetWindowTheme(state, hwnd, subApp, subIdList) {
            const name = (subApp >>> 0) ? readString(state, "uxtheme!SetWindowTheme", subApp) : null;
            if ((subIdList >>> 0) && readString(state, "uxtheme!SetWindowTheme", subIdList).trim())
                throw Error("StandardWasm uxtheme!SetWindowTheme: sub-id lists are not implemented");
            windowThemes.set(hwnd >>> 0, { subApp: name && name.trim() ? name : null, disabled: name !== null && name.length > 0 && !name.trim() });
            return S_OK;
        }
    };

    const registry = Object.create(null);
    for (const [name, entry] of Object.entries(entries)) registry["uxtheme!" + name] = entry;
    return { registry };
}
