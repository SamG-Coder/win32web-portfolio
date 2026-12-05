// Page side of the window-surface presenter (lane D, issue #329, decision 0128).
//
// Shows the scene and frames presenter.mjs posts from the launch worker. Each visible top-level
// window is an absolutely positioned element in container:
//   <div data-win32-window="hwnd">                     the outer window rectangle, z-ordered
//     <canvas>                                          the window's surface, 1:1 device pixels
//     <div data-win32-client="hwnd">                    the client rectangle (decision 0115)
//     <button data-win32-close="hwnd">                  the frame's close button (decision 0115)
// Screen device pixels map to CSS pixels by dividing by devicePixelRatio. The canvas keeps the
// surface's device-pixel size and only its CSS box is scaled, with image-rendering: pixelated, so
// at an integral or exactly representable ratio each guest pixel is one screen pixel. The page
// draws no frame of its own beyond the close button; non-client pixels are whatever the surface
// holds.
//
// onClose(hwnd) is called when a close button is pressed; routing it to the window (WM_SYSCOMMAND
// SC_CLOSE) is the window manager's job.

export function createPresenterView(container, { ratio = () => globalThis.devicePixelRatio || 1, onClose } = {}) {
    const windows = new Map(); // hwnd -> { element, canvas, client, close, frame }
    if (getComputedStyle(container).position === "static") container.style.position = "relative";

    function elementFor(hwnd) {
        let entry = windows.get(hwnd);
        if (entry) return entry;
        const element = document.createElement("div");
        element.dataset.win32Window = String(hwnd);
        element.style.cssText = "position:absolute;overflow:hidden;display:none";
        const canvas = document.createElement("canvas");
        canvas.style.cssText = "position:absolute;left:0;top:0;image-rendering:pixelated";
        const client = document.createElement("div");
        client.dataset.win32Client = String(hwnd);
        client.style.cssText = "position:absolute";
        const close = document.createElement("button");
        close.dataset.win32Close = String(hwnd);
        close.type = "button";
        close.textContent = "×";
        close.setAttribute("aria-label", "Close");
        close.style.cssText = "position:absolute;top:0;right:0;border:0;margin:0;padding:0 0.5em;background:transparent;cursor:default";
        close.addEventListener("click", () => onClose?.(hwnd));
        element.append(canvas, client, close);
        container.append(element);
        entry = { element, canvas, client, close, frame: null };
        windows.set(hwnd, entry);
        return entry;
    }

    // Win32Web: the window's full source words (entry.source), updated by whole frames and by partial frames
    // ({ x, y, w, h }: only the changed box, presenter.mjs), and converted only where they changed.
    function accept(entry, frame) {
        const words = new Uint32Array(frame.pixels, 0, (frame.w ?? frame.width) * (frame.h ?? frame.height));
        if (frame.x === undefined || entry.source?.length !== frame.width * frame.height || entry.sourceWidth !== frame.width) {
            if (frame.x !== undefined) return false; // a partial frame for a size the page does not have: wait for a whole one
            entry.source = words;
            entry.sourceWidth = frame.width;
            entry.box = [0, 0, frame.width, frame.height];
            return true;
        }
        for (let row = 0; row < frame.h; row++)
            entry.source.set(words.subarray(row * frame.w, row * frame.w + frame.w), (frame.y + row) * frame.width + frame.x);
        entry.box = [frame.x, frame.y, frame.x + frame.w, frame.y + frame.h];
        return true;
    }

    function paint(entry, whole = false) {
        const frame = entry.frame;
        if (!frame || !entry.source) return;
        const { canvas } = entry;
        if (canvas.width !== frame.width || canvas.height !== frame.height) { canvas.width = frame.width; canvas.height = frame.height; whole = true; }
        // 0x00RRGGBB little-endian words are bytes B, G, R, 0; ImageData wants R, G, B, A, which read as a
        // little-endian word is 0xAABBGGRR. One word at a time (Win32Web: the byte loop was the largest
        // cost of a live resize), reusing the ImageData while the size holds.
        const source = entry.source;
        if (entry.image?.width !== frame.width || entry.image?.height !== frame.height) {
            entry.image = new ImageData(frame.width, frame.height);
            whole = true;
        }
        const target = new Uint32Array(entry.image.data.buffer);
        const [boxLeft, boxTop, boxRight, boxBottom] = whole ? [0, 0, frame.width, frame.height] : entry.box;
        const rowWidth = frame.width;
        // Win32Web: a layered window's colour key (COLORREF 0x00BBGGRR; window-layered.mjs) is transparent.
        const key = entry.colorKey ?? null;
        const keyWord = key === null ? -1 : ((key & 0xff) << 16) | (key & 0xff00) | ((key >>> 16) & 0xff);
        if (frame.alpha) {
            // An UpdateLayeredWindow window: premultiplied 0xAARRGGBB, unpremultiplied for ImageData.
            for (let y = boxTop; y < boxBottom; y++)
            for (let i = y * rowWidth + boxLeft, end = y * rowWidth + boxRight; i < end; i++) {
                const word = source[i], a = word >>> 24;
                if (a === 0) { target[i] = 0; continue; }
                // An opaque pixel needs no division (un(c) is c at alpha 255).
                if (a === 255) { target[i] = (0xff000000 | ((word & 0xff) << 16) | (word & 0xff00) | ((word >>> 16) & 0xff)) >>> 0; continue; }
                const un = c => Math.min(255, Math.round(c * 255 / a));
                target[i] = ((a << 24) | (un(word & 0xff) << 16) | (un((word >>> 8) & 0xff) << 8) | un((word >>> 16) & 0xff)) >>> 0;
            }
        } else for (let y = boxTop; y < boxBottom; y++)
            for (let i = y * rowWidth + boxLeft, end = y * rowWidth + boxRight; i < end; i++) {
                const word = source[i];
                target[i] = (word & 0xffffff) === keyWord ? 0 : 0xff000000 | ((word & 0xff) << 16) | (word & 0xff00) | ((word >>> 16) & 0xff);
            }
        (entry.context ??= canvas.getContext("2d")).putImageData(entry.image, 0, 0, boxLeft, boxTop, boxRight - boxLeft, boxBottom - boxTop);
    }

    function layout(entry, window, z) {
        const scale = ratio();
        const [left, top, right, bottom] = window.outer;
        const [clientLeft, clientTop, clientRight, clientBottom] = window.client;
        const { element, canvas, client } = entry;
        element.style.display = window.visible ? "block" : "none";
        // Win32Web: a layered window's constant alpha and colour key (window-layered.mjs).
        element.style.opacity = window.alpha === null || window.alpha === undefined ? "" : String(window.alpha / 255);
        const colorKey = window.colorKey ?? null;
        if (entry.colorKey !== colorKey) { entry.colorKey = colorKey; paint(entry, true); }
        element.style.zIndex = String(z);
        element.style.left = left / scale + "px";
        element.style.top = top / scale + "px";
        element.style.width = (right - left) / scale + "px";
        element.style.height = (bottom - top) / scale + "px";
        canvas.style.width = canvas.width / scale + "px";
        canvas.style.height = canvas.height / scale + "px";
        // The frame's undrawn resize margin is transparent, as DWM shows it; the shadow DWM draws there
        // is a page-side approximation (CSS drop-shadow), not part of any window's pixels.
        const margin = (window.frameMargin ?? 0) / scale;
        canvas.style.clipPath = margin ? `inset(${margin}px)` : "";
        element.style.filter = margin ? "drop-shadow(0 2px 6px rgba(0, 0, 0, 0.35))" : "";
        // Win32Web: a window region (SetWindowRgn, window-region.mjs) clips the whole window, frame included.
        element.style.clipPath = window.region
            ? "path('" + window.region.map(([l, t, r, b]) => `M${l / scale} ${t / scale}H${r / scale}V${b / scale}H${l / scale}Z`).join("") + "')"
            : "";
        element.style.overflow = margin ? "visible" : "hidden";
        // With a browser-drawn frame, the close button is an invisible target over the frame's own
        // close box (window-frame.mjs: 34 x 23 pixels, 8 from the top and right edges).
        const { close } = entry;
        if (margin) Object.assign(close.style, { top: 8 / scale + "px", right: 8 / scale + "px", width: 34 / scale + "px",
            height: 23 / scale + "px", padding: "0", color: "transparent" });
        // A window without a browser-drawn frame (a pop-up such as a combo box's list) has no close button.
        close.style.display = margin ? "" : "none";
        client.style.left = (clientLeft - left) / scale + "px";
        client.style.top = (clientTop - top) / scale + "px";
        client.style.width = (clientRight - clientLeft) / scale + "px";
        client.style.height = (clientBottom - clientTop) / scale + "px";
    }

    let lastScene = [];
    return {
        // Handles one worker message; returns false for messages that are not the presenter's.
        handle(data) {
            const message = data?.presenter;
            if (!message) return false;
            if (message.frame) {
                const entry = elementFor(message.frame.hwnd);
                if (accept(entry, message.frame)) {
                    entry.frame = message.frame;
                    paint(entry);
                }
                // A resized surface changes the canvas box.
                const window = lastScene.find(candidate => candidate.hwnd === message.frame.hwnd);
                if (window) layout(entry, window, lastScene.length - lastScene.indexOf(window));
            }
            if (message.scene) {
                lastScene = message.scene;
                const alive = new Set(message.scene.map(window => window.hwnd));
                for (const [hwnd, entry] of windows)
                    if (!alive.has(hwnd)) { entry.element.remove(); windows.delete(hwnd); }
                // Topmost first: the first window gets the highest z-index.
                message.scene.forEach((window, index) => layout(elementFor(window.hwnd), window, message.scene.length - index));
            }
            return true;
        },
        windows
    };
}
