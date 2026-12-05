// Stage 440 (#329 lane C3, decision 0126): the system cursors, the thread's current cursor and
// DefWindowProcW's WM_SETCURSOR. The rules come from the Stage 440 Windows x86 oracle:
//   - LoadCursorW(NULL, IDC_*) returns one shared handle per ordinal. IDC_SIZE and IDC_ICON return
//     NULL without an error; an unknown ordinal returns NULL with ERROR_RESOURCE_NAME_NOT_FOUND.
//   - SetCursor returns the previous cursor. An invalid handle fails with
//     ERROR_INVALID_CURSOR_HANDLE and leaves the cursor unchanged.
//   - WM_SETCURSOR: the sizing hit codes (HTLEFT..HTBOTTOMRIGHT) set their sizing cursor and return
//     TRUE without asking the parent. Otherwise a child first sends WM_SETCURSOR to its parent and
//     returns its non-zero answer. Then HTCLIENT sets the window's class cursor, if it has one, and
//     every other code sets the arrow. The result is FALSE.
// The cursor shown in the browser is a CSS cursor keyword. A system cursor without a CSS keyword
// is reported to the presenter's onUnsupported callback (attachCursor) instead of being drawn as
// some other cursor.

const arrow = 32512;
// IDC_* ordinal to CSS cursor keyword; null marks a cursor CSS cannot name.
const systemCursors = new Map([
    [32512, "default"], [32513, "text"], [32514, "wait"], [32515, "crosshair"], [32516, null], // IDC_UPARROW
    [32642, "nwse-resize"], [32643, "nesw-resize"], [32644, "ew-resize"], [32645, "ns-resize"], [32646, "move"],
    [32648, "not-allowed"], [32649, "pointer"], [32650, "progress"], [32651, "help"],
    [32671, null], [32672, null] // IDC_PIN, IDC_PERSON
]);
// IDC_SIZE and IDC_ICON: obsolete ordinals that load nothing and leave the last error at 0.
const obsoleteCursors = new Set([32640, 32641]);
const handleBase = 0x10000;
// HTLEFT..HTBOTTOMRIGHT to their sizing cursors.
const sizingCursors = new Map([[10, 32644], [11, 32644], [12, 32645], [13, 32642], [14, 32643], [15, 32645],
    [16, 32643], [17, 32642]]);
const setCursorMessage = 0x0020, childStyle = 0x40000000;
const clientHit = 1, errorHit = -2, mouseMove = 0x0200;
const resourceNameNotFound = 1814, invalidCursorHandle = 1402;

export const systemCursorHandle = id => systemCursors.has(id) ? handleBase + id : 0;
const cursorId = handle => {
    const id = (handle >>> 0) - handleBase;
    return systemCursors.has(id) ? id : 0;
};

const states = new WeakMap();

// The launch's one GUI thread has one current cursor (the arrow before any SetCursor).
export function cursorState(windows) {
    let state = states.get(windows);
    if (!state) {
        const listeners = new Set();
        let current = systemCursorHandle(arrow);
        // ShowCursor's display counter: the cursor shows while it is at least 0.
        let display = 0;
        const notify = () => { for (const listener of listeners) listener(current, display >= 0); };
        state = {
            current: () => current,
            // Recorded (Windows 11): the counter starts at 0 with a mouse, ShowCursor(FALSE) lowers it by one and any
            // other argument raises it by one, and the call returns the new value (no error).
            show(visible) {
                const before = display >= 0;
                display += visible ? 1 : -1;
                if ((display >= 0) !== before) notify();
                return display;
            },
            // Returns the previous cursor. The handle is already validated.
            set(handle) {
                const previous = current;
                current = handle >>> 0;
                if (current !== previous) notify();
                return previous;
            },
            subscribe(listener) {
                listeners.add(listener);
                listener(current, display >= 0);
                return () => listeners.delete(listener);
            }
        };
        states.set(windows, state);
    }
    return state;
}

// The CSS cursor for a cursor handle: "none" for NULL, as SetCursor(NULL) hides the cursor.
// Created cursors and icons (lane D2's icon-host.mjs, decision 0139): resource-host.mjs lends its
// iconImage(handle) here, so SetCursor accepts them and the page shows them as an image cursor.
const iconSources = new WeakMap();
export function useIconImages(windows, iconImage) {
    iconSources.set(windows, iconImage);
}
const createdImage = (windows, handle) => windows ? iconSources.get(windows)?.(handle >>> 0) : undefined;

// A created cursor as a CSS url() cursor at its hotspot. An alpha image keeps its straight ARGB
// pixels; otherwise mask 1 with color 0 is transparent and mask 0 is opaque. Mask 1 with a
// nonzero color inverts the screen on Windows, which CSS cannot show, so it is reported.
function cssImageCursor(handle, image) {
    const { width, height, pixels, mask, alpha, hotspot } = image;
    if (typeof document === "undefined")
        throw Error("StandardWasm: showing a created cursor needs a page document (the cursor is set from a worker)");
    const canvas = document.createElement("canvas");
    canvas.width = width;
    canvas.height = height;
    const context = canvas.getContext("2d");
    const data = context.createImageData(width, height);
    for (let i = 0; i < width * height; i++) {
        const pixel = pixels[i] >>> 0, rgb = [pixel >>> 16 & 0xff, pixel >>> 8 & 0xff, pixel & 0xff];
        let a;
        if (alpha) a = pixel >>> 24;
        else if (mask[i]) {
            if ((pixel & 0xffffff) !== 0)
                throw Error(`StandardWasm: created cursor 0x${(handle >>> 0).toString(16)} inverts screen pixels (an AND-mask 1 with a nonzero XOR color), which a CSS cursor cannot show`);
            a = 0;
        } else a = 255;
        data.data.set([...rgb, a], 4 * i);
    }
    context.putImageData(data, 0, 0);
    return `url("${canvas.toDataURL("image/png")}") ${hotspot[0]} ${hotspot[1]}, auto`;
}

export function cssCursor(handle, windows) {
    if ((handle >>> 0) === 0) return "none";
    const image = cursorId(handle) === 0 ? createdImage(windows, handle) : undefined;
    if (image) return cssImageCursor(handle, image);
    const css = systemCursors.get(cursorId(handle));
    if (!css) throw Error(`StandardWasm: the system cursor ${cursorId(handle)} has no CSS cursor in this host`);
    return css;
}

// Shows the guest's current cursor on a DOM element. Returns the unsubscribe function.
export function attachCursor(element, windows, onUnsupported = error => { throw error; }) {
    return cursorState(windows).subscribe((handle, visible = true) => {
        try {
            element.style.cursor = visible ? cssCursor(handle, windows) : "none";
        } catch (error) {
            onUnsupported(error);
        }
    });
}

// DefWindowProcW(WM_SETCURSOR). send(hwnd, message, wParam, lParam) sends to another window.
export function defaultSetCursor(windows, hwnd, wParam, lParam, send) {
    const state = cursorState(windows);
    const hit = (lParam << 16) >> 16, message = lParam >>> 16;
    const sizing = sizingCursors.get(hit);
    if (sizing) {
        state.set(systemCursorHandle(sizing));
        return 1;
    }
    if ((windows.getWindowLong(hwnd, -16, () => {}) & childStyle) !== 0) {
        const answer = send(windows.getWindowAttributes(hwnd).parent >>> 0, setCursorMessage, wParam, lParam) | 0;
        if (answer !== 0) return answer;
    }
    if (hit === clientHit) {
        const cursor = windows.getWindowAttributes(hwnd)?.classCursor >>> 0;
        if (cursor) state.set(cursor);
    } else if (hit === errorHit && message !== mouseMove) {
        // Windows beeps for a click on an error area; the host has no MessageBeep yet.
        throw Error("StandardWasm: DefWindowProcW(WM_SETCURSOR) for a click on HTERROR is not implemented by this host");
    } else state.set(systemCursorHandle(arrow));
    return 0;
}

export function createCursorRegistry(windows) {
    const state = cursorState(windows);
    return {
        "user32!LoadCursorW"(registryState, instance, name) {
            if ((instance >>> 0) !== 0)
                throw Error("StandardWasm: user32!LoadCursorW for a module's cursor resource is not implemented by this host");
            const id = name >>> 0;
            if (id > 0xffff) throw Error("StandardWasm: user32!LoadCursorW with a cursor name string is not implemented by this host");
            if (obsoleteCursors.has(id)) {
                registryState.system = 0;
                return 0;
            }
            const handle = systemCursorHandle(id);
            registryState.system = handle === 0 ? resourceNameNotFound : 0;
            return handle;
        },
        "user32!SetCursor"(registryState, handle) {
            handle >>>= 0;
            if (handle !== 0 && cursorId(handle) === 0 && !createdImage(windows, handle)) {
                registryState.system = invalidCursorHandle;
                return 0;
            }
            registryState.system = 0;
            return state.set(handle);
        },
        "user32!GetCursor": () => state.current(),
        "user32!ShowCursor"(registryState, show) {
            registryState.system = 0;
            return state.show((show | 0) !== 0);
        },
        // A page cannot move the pointer.
        "user32!SetCursorPos"() {
            throw Error("StandardWasm: user32!SetCursorPos cannot move the browser's pointer");
        }
    };
}
