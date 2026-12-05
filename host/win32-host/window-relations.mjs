// Stage 448 (#329 lane C3): GetWindow and GetWindowPlacement, as the Stage 448 Windows x86 oracle
// recorded them with hidden windows.
//
// GetWindow:
// - Children are in creation order: GW_CHILD is the first child created, and GW_HWNDNEXT walks to
//   later ones. The host diagnoses child z-order changes (window-geometry.mjs), so this order holds.
// - Top-level siblings follow the launch's z-order, newest first. On Windows the chain continues
//   into other applications' windows; a browser page has none, so it ends at the launch's own.
// - GW_OWNER is a top-level window's owner (Stage 449); GW_ENABLEDPOPUP is described below.
// - A null or invalid HWND fails with ERROR_INVALID_WINDOW_HANDLE; a command above GW_ENABLEDPOPUP
//   with ERROR_INVALID_GW_COMMAND.
// GetWindowPlacement ignores the length field and writes WINDOWPLACEMENT { 44, 0, SW_SHOWNORMAL,
// (-1, -1), (-1, -1), rcNormalPosition }, the window rectangle in workspace coordinates (a child's in
// its parent's client coordinates). A page has no taskbar, so the workspace is the screen.

const invalidWindow = 1400, invalidCommand = 1443;
const first = 0, last = 1, next = 2, previous = 3, owner = 4, child = 5, enabledPopup = 6;
const childStyle = 0x40000000, popupStyle = 0x80000000 | 0, minimizeStyle = 0x20000000, maximizeStyle = 0x01000000;

export function createWindowRelations(windows) {
    const style = hwnd => windows.getWindowLong(hwnd, -16, () => {});
    const isChild = hwnd => (style(hwnd) & childStyle) !== 0;

    function siblings(hwnd) {
        if (isChild(hwnd)) return windows.childWindows(windows.getWindowAttributes(hwnd).parent >>> 0);
        if (windows.isMessageOnlyWindow(hwnd))
            throw Error("StandardWasm: user32!GetWindow among message-only windows is not implemented by this host");
        return windows.zOrder();
    }

    function geometryOf(hwnd) {
        const geometry = windows.getWindowGeometry(hwnd);
        if (!geometry) throw Error("StandardWasm: user32!GetWindowPlacement on a window without geometry in this host");
        return geometry;
    }

    // Stage 449: GetWindowLongW and SetWindowLongW with WinForms' CsWin32 shapes (HWND and
    // WINDOW_LONG_PTR_INDEX), which bind as typed imports rather than the win32 bindings. They read the
    // same window state. SetWindowLongW implements GWLP_HWNDPARENT (Form.Owner); other indices are a
    // located diagnostic here, never ignored.
    const readLong = (state, hwnd, index) => windows.getWindowLong(hwnd >>> 0, index | 0, error => { state.system = error; });
    function writeLong(state, hwnd, index, value) {
        if ((index | 0) === -8) return windows.setOwner(hwnd >>> 0, value, error => { state.system = error; });
        if ((index | 0) !== -4) return windows.setWindowLongValue(hwnd >>> 0, index, value, error => { state.system = error; });
        throw Error(`StandardWasm: user32!SetWindowLongW index ${index | 0} through the typed import is not implemented by this host`);
    }

    return {
        "user32!GetWindowLongW": readLong,
        "user32!GetWindowLongPtrW": readLong,
        "user32!SetWindowLongW": writeLong,
        "user32!SetWindowLongPtrW": writeLong,
        "user32!GetWindow"(state, hwnd, command) {
            hwnd >>>= 0;
            if (hwnd === 0 || !windows.hasWindow(hwnd)) {
                state.system = invalidWindow;
                return 0;
            }
            switch (command >>> 0) {
                case child: return windows.childWindows(hwnd)[0] ?? 0;
                // Stage 449: a top-level window's owner; a child has none.
                case owner: return windows.getOwner(hwnd);
                // The first enabled, shown WS_POPUP window hwnd owns, in z-order. The Stage 449 oracle
                // records NULL for hidden owned popups; the shown case follows Microsoft's description.
                case enabledPopup:
                    return windows.ownedWindows(hwnd).find(window => windows.isWindowVisible(window) && windows.isWindowEnabled(window) &&
                        (style(window) & popupStyle) !== 0) ?? 0;
                case first: return siblings(hwnd)[0] ?? 0;
                case last: return siblings(hwnd).at(-1) ?? 0;
                case next: case previous: {
                    const list = siblings(hwnd), index = list.indexOf(hwnd);
                    return list[index + ((command >>> 0) === next ? 1 : -1)] ?? 0;
                }
            }
            state.system = invalidCommand;
            return 0;
        },
        "user32!GetWindowPlacement"(state, hwnd, pointer) {
            hwnd >>>= 0;
            if (!windows.hasWindow(hwnd)) {
                state.system = invalidWindow;
                return 0;
            }
            if ((style(hwnd) & (minimizeStyle | maximizeStyle)) !== 0)
                throw Error("StandardWasm: user32!GetWindowPlacement of a minimized or maximized window is not implemented by this host");
            const at = pointer >>> 0;
            if (!(state.memory instanceof WebAssembly.Memory) || at === 0 || at + 44 > state.memory.buffer.byteLength)
                throw Error("StandardWasm: access violation at native address " + at);
            let [left, top, right, bottom] = geometryOf(hwnd).outer;
            if (isChild(hwnd)) {
                const [x, y] = geometryOf(windows.getWindowAttributes(hwnd).parent >>> 0).client;
                [left, top, right, bottom] = [left - x, top - y, right - x, bottom - y];
            }
            const view = new DataView(state.memory.buffer);
            [44, 0, 1, -1, -1, -1, -1, left, top, right, bottom].forEach((value, i) => view.setInt32(at + 4 * i, value, true));
            return 1;
        }
    };
}
