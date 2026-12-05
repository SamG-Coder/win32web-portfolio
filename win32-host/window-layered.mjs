// Win32Web: layered windows (WS_EX_LAYERED) with SetLayeredWindowAttributes: a constant opacity (LWA_ALPHA)
// and a transparent colour key (LWA_COLORKEY), as WinForms' Form.Opacity and Form.TransparencyKey and
// themed suites' borderless forms use them.
//
// Documented Windows behaviour (not recorded here):
//   - a layered window is not shown until SetLayeredWindowAttributes or UpdateLayeredWindow is called for it;
//   - SetLayeredWindowAttributes on a window without WS_EX_LAYERED fails with ERROR_INVALID_PARAMETER;
//   - GetLayeredWindowAttributes fails (ERROR_INVALID_PARAMETER) unless SetLayeredWindowAttributes set the
//     attributes; it reports the key, alpha and flags as set.
// The window's pixels stay in its surface; the presenter applies the alpha and the key when it composes the
// window (presenter-page.mjs), so the window's own drawing is unchanged.
// UpdateLayeredWindow (documented): the window's content becomes a copy of the source DC's bitmap, with its
// per-pixel alpha (ULW_ALPHA with AC_SRC_ALPHA: premultiplied), a constant alpha (BLENDFUNCTION's
// SourceConstantAlpha) and/or a colour key (ULW_COLORKEY); pptDst and psize move and size the window. It fails
// (ERROR_INVALID_PARAMETER) for a window whose attributes SetLayeredWindowAttributes set. The presenter shows that
// copy, not the window's surface, and hit testing passes through its fully transparent pixels and, as for any
// layered window with WS_EX_TRANSPARENT, through the whole window. BLENDFUNCTION operations other than
// AC_SRC_OVER and ULW_OPAQUE are named errors.

const layeredStyle = 0x00080000, colorKeyFlag = 0x1, alphaFlag = 0x2;
const invalidParameter = 87, invalidWindow = 1400, noAccess = 998;

// The layered attributes the presenter applies, or undefined for a window that is not layered.
// { applied, alpha 0..255 or null, key 0x00BBGGRR or null }
export function layeredAttributes(windows, hwnd) {
    if ((windows.getWindowLong(hwnd, -20, () => {}) & layeredStyle) === 0) return undefined;
    const attributes = windows.getWindowAttributes(hwnd);
    const layered = attributes?.layered;
    if (!layered) return { applied: false, alpha: null, key: null, content: null };
    return { applied: true, alpha: (layered.flags & alphaFlag) !== 0 ? layered.alpha : null,
        key: (layered.flags & colorKeyFlag) !== 0 ? layered.key : null, content: layered.content ?? null };
}

// Whether a layered window lets the mouse through at a screen point: WS_EX_TRANSPARENT, or an
// UpdateLayeredWindow pixel whose alpha is 0.
export function layeredPassesMouse(windows, hwnd, outer, x, y) {
    const exStyle = windows.getWindowLong(hwnd, -20, () => {});
    if ((exStyle & layeredStyle) === 0) return false;
    if ((exStyle & 0x20) !== 0) return true;
    const content = windows.getWindowAttributes(hwnd)?.layered?.content;
    if (!content?.alpha) return false;
    const px = x - outer[0], py = y - outer[1];
    if (px < 0 || py < 0 || px >= content.width || py >= content.height) return true;
    return (content.pixels[py * content.width + px] >>> 24) === 0;
}

// onContent(surface): set by the presenter wiring, called when UpdateLayeredWindow replaces a window's content.
export function createLayeredWindows(windows, memory, { gdi, registry, onContent = () => {} } = {}) {
    const view = () => new DataView(memory.buffer);
    return {
        "user32!SetLayeredWindowAttributes"(state, hwnd, key, alpha, flags) {
            hwnd >>>= 0;
            if (!windows.hasWindow(hwnd)) { state.system = invalidWindow; return 0; }
            if ((windows.getWindowLong(hwnd, -20, () => {}) & layeredStyle) === 0 || (flags & ~(colorKeyFlag | alphaFlag)) !== 0) {
                state.system = invalidParameter;
                return 0;
            }
            windows.getWindowAttributes(hwnd).layered = { key: key & 0xffffff, alpha: alpha & 0xff, flags: flags >>> 0 };
            windows.notifyTopLevelChange(hwnd, "layered");
            return 1;
        },
        "user32!GetLayeredWindowAttributes"(state, hwnd, keyOut, alphaOut, flagsOut) {
            hwnd >>>= 0;
            if (!windows.hasWindow(hwnd)) { state.system = invalidWindow; return 0; }
            const layered = windows.getWindowAttributes(hwnd).layered;
            if ((windows.getWindowLong(hwnd, -20, () => {}) & layeredStyle) === 0 || !layered) { state.system = invalidParameter; return 0; }
            const out = [[keyOut, 4, layered.key], [alphaOut, 1, layered.alpha], [flagsOut, 4, layered.flags]];
            for (const [at, size] of out) if ((at >>> 0) !== 0 && (at >>> 0) > memory.buffer.byteLength - size) { state.system = noAccess; return 0; }
            const v = view();
            for (const [at, size, value] of out) {
                if ((at >>> 0) === 0) continue;
                if (size === 1) v.setUint8(at >>> 0, value); else v.setUint32(at >>> 0, value >>> 0, true);
            }
            return 1;
        },
        "user32!UpdateLayeredWindow"(state, hwnd, hdcDst, pptDst, psize, hdcSrc, pptSrc, key, pblend, flags) {
            hwnd >>>= 0;
            if (!windows.hasWindow(hwnd)) { state.system = invalidWindow; return 0; }
            const attributes = windows.getWindowAttributes(hwnd);
            if ((windows.getWindowLong(hwnd, -20, () => {}) & layeredStyle) === 0 || (attributes.layered && !attributes.layered.content) ||
                (flags & ~7) !== 0) { state.system = invalidParameter; return 0; }
            if ((flags & 4) !== 0) throw Error("Win32Web: user32!UpdateLayeredWindow with ULW_OPAQUE is not implemented");
            const v = view();
            const point = at => (at >>> 0) === 0 ? null : [v.getInt32(at >>> 0, true), v.getInt32((at >>> 0) + 4, true)];
            const destination = point(pptDst), size = point(psize), source = point(pptSrc) ?? [0, 0];
            const geometry = windows.getWindowGeometry(hwnd);
            const [left, top, right, bottom] = geometry?.outer ?? [0, 0, 0, 0];
            const width = size ? size[0] : right - left, height = size ? size[1] : bottom - top;
            if (width <= 0 || height <= 0) { state.system = invalidParameter; return 0; }
            let blend = { constant: 255, sourceAlpha: false };
            if ((flags & 2) !== 0) {
                if ((pblend >>> 0) === 0) { state.system = invalidParameter; return 0; }
                const op = v.getUint8(pblend >>> 0), constant = v.getUint8((pblend >>> 0) + 2), format = v.getUint8((pblend >>> 0) + 3);
                if (op !== 0) throw Error("Win32Web: user32!UpdateLayeredWindow with blend operation " + op + " is not implemented");
                blend = { constant, sourceAlpha: (format & 1) !== 0 };
            }
            let content = attributes.layered?.content;
            if ((hdcSrc >>> 0) !== 0) {
                const bitmap = registry["gdi32!GetCurrentObject"](state, hdcSrc, 7);
                const pixels = gdi.bitmapPixels(bitmap);
                if (!pixels?.surface) throw Error("Win32Web: user32!UpdateLayeredWindow from a DC without a 32-bpp bitmap is not implemented");
                if (source[0] < 0 || source[1] < 0 || source[0] + width > pixels.width || source[1] + height > pixels.height)
                    { state.system = invalidParameter; return 0; }
                const words = pixels.surface.read(source[0], source[1], width, height);
                const keyWord = (flags & 1) !== 0 ? ((key & 0xff) << 16) | (key & 0xff00) | ((key >>> 16) & 0xff) : -1;
                const out = new Uint32Array(width * height);
                // Premultiplied 0xAARRGGBB: per-pixel alpha (AC_SRC_ALPHA) or opaque, times the constant alpha;
                // the colour key is fully transparent.
                // Win32Web (performance): a constant alpha of 255 without a colour key scales nothing: the words as they
                // are (AC_SRC_ALPHA) or with alpha 255, the loop's own results.
                if (blend.constant === 255 && keyWord === -1) {
                    if (blend.sourceAlpha) out.set(words);
                    else for (let i = 0; i < out.length; i++) out[i] = (words[i] | 0xff000000) >>> 0;
                } else for (let i = 0; i < out.length; i++) {
                    const word = words[i];
                    if ((word & 0xffffff) === keyWord) { out[i] = 0; continue; }
                    const a = blend.sourceAlpha ? word >>> 24 : 255;
                    const scale = blend.constant / 255;
                    const r = Math.round(((word >>> 16) & 0xff) * scale), g = Math.round(((word >>> 8) & 0xff) * scale), b = Math.round((word & 0xff) * scale);
                    const alpha = Math.round(a * scale);
                    out[i] = ((alpha << 24) | (r << 16) | (g << 8) | b) >>> 0;
                }
                content = { width, height, pixels: out, alpha: true, read: (x, y, w, h) => {
                    if (x === 0 && y === 0 && w === width && h === height) return out.slice();
                    throw Error("Win32Web: a partial read of a layered window's content is not implemented");
                } };
            } else if (!content) { state.system = invalidParameter; return 0; }
            attributes.layered = { key: 0, alpha: 255, flags: 0, content };
            if (destination || size)
                registry["user32!SetWindowPos"](state, hwnd, 0, destination?.[0] ?? left, destination?.[1] ?? top, width, height,
                    0x0004 | 0x0010 | (destination ? 0 : 0x0002) | (size ? 0 : 0x0001)); // NOZORDER | NOACTIVATE (| NOMOVE | NOSIZE)
            windows.notifyTopLevelChange(hwnd, "layered");
            onContent(content);
            return 1;
        },
    };
}
