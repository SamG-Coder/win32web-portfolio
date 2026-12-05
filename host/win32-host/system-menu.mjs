// Stage 448 (#329 lane C3): the window system menu, as far as WinForms uses it before its first idle:
// GetSystemMenu and EnableMenuItem (Form disables SC_CLOSE when it has no close box). The Stage 448
// Windows x86 oracle, with a hidden WS_OVERLAPPEDWINDOW window, fixes:
// - GetSystemMenu(hwnd, FALSE) returns the window's own copy, made on the first call and the same
//   handle after that; NULL (no error) for a window without WS_SYSMENU. GetSystemMenu(hwnd, TRUE)
//   discards the copy and returns NULL; the next copy is a new handle. An invalid HWND fails with
//   ERROR_INVALID_WINDOW_HANDLE.
// - The copy holds Restore, Move, Size, Minimize, Maximize, a separator (ID 0, MF_GRAYED |
//   MF_DISABLED) and Close, all enabled.
// - EnableMenuItem returns the item's previous MF_GRAYED | MF_DISABLED state, or -1 when no item
//   matches (no error). MF_BYPOSITION addresses by index; otherwise the first item with the ID
//   matches, so ID 0 is the separator. An invalid HMENU returns -1 with ERROR_INVALID_MENU_HANDLE.
// Documented, not recorded (hidden windows show no frame): a shown frame draws its close box gray and
// ignores clicks on it while SC_CLOSE is grayed or disabled, and repaints when that state changes.
// Opening the menu itself (HTSYSMENU, Alt+Space) and other menu entries remain diagnostics.

const invalidWindow = 1400, invalidMenu = 1401;
const systemMenuStyle = 0x00080000, byPosition = 0x400, stateBits = 0x3;
export const scClose = 0xf060;
const template = [0xf120, 0xf010, 0xf000, 0xf020, 0xf030, 0, 0xf060];

// Menu handles: a range of their own, distinct from window, GDI and icon handles.
let nextMenu = 0x00a00000;
// A new menu handle (menu-host.mjs's CreateMenu / CreatePopupMenu share the range).
export function allocateMenuHandle() { const handle = nextMenu; nextMenu += 4; return handle; }
// The system menu's entries' text and the SC_* commands (Windows' English resource, TO RECORD).
export const systemMenuText = { 0xf120: "&Restore", 0xf010: "&Move", 0xf000: "&Size", 0xf020: "Mi&nimize", 0xf030: "Ma&ximize", 0xf060: "&Close	Alt+F4" };
const states = new WeakMap();

export function systemMenuState(windows) {
    let state = states.get(windows);
    if (!state) states.set(windows, state = { byWindow: new Map(), menus: new Map(), repaint: () => {} });
    return state;
}

// Whether a window's close box works: its system menu copy (if any) has SC_CLOSE enabled.
export function closeEnabled(windows, hwnd) {
    const menu = systemMenuState(windows).byWindow.get(hwnd >>> 0);
    const item = menu?.items.find(entry => entry.id === scClose);
    return !item || item.state === 0;
}

export function createSystemMenuRegistry(windows) {
    const shared = systemMenuState(windows);
    const liveMenu = handle => {
        const menu = shared.menus.get(handle >>> 0);
        if (menu && menu.system && !windows.hasWindow(menu.hwnd)) {
            shared.menus.delete(handle >>> 0);
            shared.byWindow.delete(menu.hwnd);
            return undefined;
        }
        return menu;
    };
    return {
        "user32!GetSystemMenu"(state, hwnd, revert) {
            hwnd >>>= 0;
            if (!windows.hasWindow(hwnd)) {
                state.system = invalidWindow;
                return 0;
            }
            const existing = shared.byWindow.get(hwnd);
            if (revert !== 0) {
                if (existing) {
                    shared.byWindow.delete(hwnd);
                    shared.menus.delete(existing.handle);
                    if (existing.items.find(item => item.id === scClose).state !== 0) shared.repaint(state, hwnd);
                }
                return 0;
            }
            if ((windows.getWindowLong(hwnd, -16, () => {}) & systemMenuStyle) === 0) return 0;
            if (existing) return existing.handle;
            const menu = { handle: allocateMenuHandle(), hwnd, popup: true, system: true,
                items: template.map(id => ({ id, state: id === 0 ? 3 : 0, type: id === 0 ? 0x800 : 0, text: systemMenuText[id] ?? "", submenu: 0, data: 0 })) };
            shared.menus.set(menu.handle, menu);
            shared.byWindow.set(hwnd, menu);
            return menu.handle;
        },
        "user32!EnableMenuItem"(state, handle, item, flags) {
            const menu = liveMenu(handle);
            if (!menu) {
                state.system = invalidMenu;
                return -1;
            }
            const entry = (flags & byPosition) !== 0 ? menu.items[item >>> 0] : menu.items.find(candidate => candidate.id === (item >>> 0));
            if (!entry) return -1;
            const previous = entry.state;
            entry.state = flags & stateBits;
            if (entry.id === scClose && (previous === 0) !== (entry.state === 0)) shared.repaint(state, menu.hwnd);
            return previous;
        }
    };
}
