// Win32Web: user32's native menus: menu handles and items (CreateMenu, AppendMenuW, InsertMenuItemW, ...), and popup
// menus shown by the host itself (the EDIT control's context menu, the window's system menu) in windows of the
// "#32768" class.
//
// Documented behaviour (Microsoft's menu reference; Wine's menu.c for details), not recorded (TO RECORD):
//   - A menu is a list of items: a string (with an & mnemonic and a \t-separated accelerator text), a separator
//     (MFT_SEPARATOR) or a submenu (MF_POPUP), each with an ID, state bits (MFS_GRAYED/MFS_DISABLED, MFS_CHECKED,
//     MFS_DEFAULT, MFS_HILITE), MFT_RADIOCHECK and item data. Items are addressed by ID (searching submenus too) or,
//     with MF_BYPOSITION, by position. The window's system menu (system-menu.mjs) is one of these menus.
//   - A popup menu opens at a screen point, aligned by TPM_* flags and kept on the screen; the owner gets
//     WM_ENTERMENULOOP, then WM_INITMENUPOPUP for each menu as it opens, WM_MENUSELECT as items are highlighted,
//     WM_UNINITMENUPOPUP as each closes and WM_EXITMENULOOP at the end. A chosen command is posted to the owner as
//     WM_COMMAND (WM_SYSCOMMAND for the system menu), or given to the host's own handler.
//   - Mouse: the menu holds the capture; moving highlights, resting on a submenu item for the menu show delay
//     (SPI_GETMENUSHOWDELAY, 400 ms) opens it, releasing the button on an enabled command chooses it, pressing
//     outside every open menu closes them all without a command.
//   - Keyboard (the menu takes it without moving the focus): Up/Down move between items (skipping separators),
//     Right opens a submenu, Left or Escape closes one level, Enter or Space chooses, a mnemonic letter chooses its
//     item (or opens its submenu), Alt and F10 close everything.
//   - Paint, themed: the MENU class's MENU_POPUPBACKGROUND and MENU_POPUPBORDERS over the window, MENU_POPUPGUTTER
//     beside the check column, MENU_POPUPITEM's hot state behind the highlighted item, MENU_POPUPCHECKBACKGROUND and
//     MENU_POPUPCHECK for checked items, MENU_POPUPSEPARATOR, MENU_POPUPSUBMENU's arrow, text in the menu font
//     (SPI_GETNONCLIENTMETRICS lfMenuFont). Classic: COLOR_MENU with a raised edge, COLOR_HIGHLIGHT behind the
//     highlighted item, embossed disabled text. The metrics below are documented, not measured (TO RECORD).
// Win32Web divergence (documented here, not silent): Windows' TrackPopupMenu runs a modal loop and returns when
// the menu closes. The host's menus open from inside a window procedure the application called synchronously, so
// the host cannot wait there; the menu runs as a session over the application's own message loop instead, and the
// command arrives afterwards (posted, as Windows posts it). TrackPopupMenu(Ex) called by the application itself is
// a named error until a suspending stub exists for it.
// Not implemented, so diagnosed: bitmap and owner-drawn items, menu bars (SetMenu with a menu), MNS_* menu info and
// the right-to-left flags.

import { allocateMenuHandle, systemMenuState } from "./system-menu.mjs";

const MF_GRAYED = 0x1, MF_DISABLED = 0x2, MF_BITMAP = 0x4, MF_CHECKED = 0x8, MF_POPUP = 0x10, MF_MENUBARBREAK = 0x20,
    MF_MENUBREAK = 0x40, MF_OWNERDRAW = 0x100, MF_BYPOSITION = 0x400, MF_SEPARATOR = 0x800, MF_DEFAULT = 0x1000, MF_HILITE = 0x80;
const MFT_RADIOCHECK = 0x200, MFT_SEPARATOR = 0x800, MFT_BITMAP = 0x4, MFT_OWNERDRAW = 0x100, MFT_RIGHTORDER = 0x2000;
const MIIM_STATE = 0x1, MIIM_ID = 0x2, MIIM_SUBMENU = 0x4, MIIM_CHECKMARKS = 0x8, MIIM_TYPE = 0x10, MIIM_DATA = 0x20,
    MIIM_STRING = 0x40, MIIM_BITMAP = 0x80, MIIM_FTYPE = 0x100;
const TPM_CENTERALIGN = 0x4, TPM_RIGHTALIGN = 0x8, TPM_VCENTERALIGN = 0x10, TPM_BOTTOMALIGN = 0x20, TPM_NONOTIFY = 0x80, TPM_RETURNCMD = 0x100;
const WM_COMMAND = 0x0111, WM_SYSCOMMAND = 0x0112, WM_INITMENUPOPUP = 0x0117, WM_MENUSELECT = 0x011f, WM_ENTERMENULOOP = 0x0211,
    WM_EXITMENULOOP = 0x0212, WM_UNINITMENUPOPUP = 0x0125, WM_PAINT = 0x000f, WM_ERASEBKGND = 0x0014, WM_MOUSEMOVE = 0x0200,
    WM_LBUTTONDOWN = 0x0201, WM_LBUTTONUP = 0x0202, WM_RBUTTONDOWN = 0x0204, WM_RBUTTONUP = 0x0205, WM_KEYDOWN = 0x0100,
    WM_SYSKEYDOWN = 0x0104, WM_CHAR = 0x0102, WM_SYSCHAR = 0x0106, WM_TIMER = 0x0113, WM_CAPTURECHANGED = 0x0215,
    WM_MOUSEACTIVATE = 0x0021, WM_NCDESTROY = 0x0082, WM_PRINTCLIENT = 0x0318, WM_KEYUP = 0x0101, WM_SYSKEYUP = 0x0105;
const VK = { RETURN: 0x0d, ESCAPE: 0x1b, SPACE: 0x20, LEFT: 0x25, UP: 0x26, RIGHT: 0x27, DOWN: 0x28, MENU: 0x12, F10: 0x79, HOME: 0x24, END: 0x23 };
const MENU = { POPUPBACKGROUND: 9, POPUPBORDERS: 10, POPUPCHECK: 11, POPUPCHECKBACKGROUND: 12, POPUPGUTTER: 13, POPUPITEM: 14,
    POPUPSEPARATOR: 15, POPUPSUBMENU: 16 };
const COLOR_MENU = 4, COLOR_MENUTEXT = 7, COLOR_HIGHLIGHT = 13, COLOR_HIGHLIGHTTEXT = 14, COLOR_GRAYTEXT = 17, COLOR_3DHILIGHT = 20, COLOR_BTNSHADOW = 16;
const DT_SINGLELINE = 0x20, DT_VCENTER = 0x4, DT_LEFT = 0, DT_RIGHT = 0x2, DT_HIDEPREFIX = 0x100000, DT_CALCRECT = 0x400, DT_EXPANDTABS = 0x40;
const invalidMenu = 1401;
const showTimer = 0x6d1, menuShowDelay = 400;
// Documented metrics at 96 DPI (TO RECORD against Windows 11's menus).
const metrics = { border: 3, checkColumn: 22, gutter: 3, textGap: 6, accelGap: 24, arrowColumn: 22, rightPad: 4, separatorHeight: 7, itemPad: 6 };

// The shared menu table (system-menu.mjs's), by the launch's windows.
const sessions = new WeakMap();

// The launch's one menu host (the API registry and the "#32768" class share it).
const hosts = new WeakMap();
export function menuHostFor(windows) {
    let host = hosts.get(windows);
    if (!host) hosts.set(windows, host = createMenuHost(windows));
    return host;
}

export function createMenuHost(windows) {
    const shared = systemMenuState(windows);
    const menuOf = handle => shared.menus.get(handle >>> 0);
    const failMenu = problem => Error("StandardWasm user32 menus: " + problem + " is not implemented by this host");

    function newMenu(popup) {
        const menu = { handle: allocateMenuHandle(), popup, items: [], default: -1 };
        shared.menus.set(menu.handle, menu);
        return menu.handle;
    }
    function destroy(handle) {
        const menu = menuOf(handle);
        if (!menu) return false;
        shared.menus.delete(menu.handle);
        if (menu.system) shared.byWindow.delete(menu.hwnd);
        for (const item of menu.items) if (item.submenu) destroy(item.submenu);
        return true;
    }
    // An item by position, or by command ID searching submenus depth first: { menu, index } or null.
    function find(handle, item, byPosition) {
        const menu = menuOf(handle);
        if (!menu) return null;
        if (byPosition) return item >>> 0 < menu.items.length ? { menu, index: item >>> 0 } : null;
        for (let index = 0; index < menu.items.length; index++) {
            const entry = menu.items[index];
            if (!entry.submenu && entry.id === (item & 0xffff)) return { menu, index };
            if (entry.submenu) { const inner = find(entry.submenu, item, false); if (inner) return inner; }
        }
        return null;
    }

    // ------------------------------------------------------------------ registry (the Win32 API)
    return { menuOf, newMenu, destroy, find, registry: memory => {
        const view = () => new DataView(memory().buffer);
        const readString = address => { const data = view(); let text = ""; for (let at = address >>> 0; ; at += 2) { const unit = data.getUint16(at, true); if (!unit) return text; text += String.fromCharCode(unit); } };
        const writeString = (address, text) => { const data = view(); for (let i = 0; i < text.length; i++) data.setUint16((address >>> 0) + 2 * i, text.charCodeAt(i), true); data.setUint16((address >>> 0) + 2 * text.length, 0, true); return address; };
        const fail = (state, code) => { state.system = code; return 0; };
        // An item from MF_* flags and the ID/submenu and string arguments of AppendMenuW / InsertMenuW / ModifyMenuW.
        function itemFromFlags(flags, idOrPopup, text) {
            if (flags & (MF_BITMAP | MF_OWNERDRAW)) throw failMenu("bitmap and owner-drawn menu items (MF_BITMAP, MF_OWNERDRAW)");
            if (flags & (MF_MENUBARBREAK | MF_MENUBREAK)) throw failMenu("menu columns (MF_MENUBREAK, MF_MENUBARBREAK)");
            const separator = (flags & MF_SEPARATOR) !== 0;
            return { type: separator ? MFT_SEPARATOR : 0, state: flags & (MF_GRAYED | MF_DISABLED | MF_CHECKED | MF_HILITE | MF_DEFAULT),
                id: flags & MF_POPUP ? 0 : idOrPopup & 0xffff, submenu: flags & MF_POPUP ? idOrPopup >>> 0 : 0,
                text: separator || !text ? "" : readString(text), data: 0 };
        }
        // MENUITEMINFOW { cbSize, fMask, fType, fState, wID, hSubMenu, hbmpChecked, hbmpUnchecked, dwItemData,
        // dwTypeData, cch, hbmpItem }.
        function applyInfo(item, at) {
            const data = view(), mask = data.getUint32(at + 4, true);
            if (mask & (MIIM_TYPE | MIIM_FTYPE)) {
                const type = data.getUint32(at + 8, true);
                if (type & (MFT_BITMAP | MFT_OWNERDRAW)) throw failMenu("bitmap and owner-drawn menu items (MFT_BITMAP, MFT_OWNERDRAW)");
                if (type & MFT_RIGHTORDER) throw failMenu("right-to-left menus (MFT_RIGHTORDER)");
                item.type = type;
            }
            if (mask & MIIM_STATE) item.state = data.getUint32(at + 12, true);
            if (mask & MIIM_ID) item.id = data.getUint32(at + 16, true) & 0xffff;
            if (mask & MIIM_SUBMENU) item.submenu = data.getUint32(at + 20, true);
            if (mask & MIIM_CHECKMARKS && (data.getUint32(at + 24, true) || data.getUint32(at + 28, true))) throw failMenu("custom check-mark bitmaps (MIIM_CHECKMARKS)");
            if (mask & MIIM_DATA) item.data = data.getUint32(at + 32, true);
            if (mask & (MIIM_STRING | MIIM_TYPE) && !(item.type & MFT_SEPARATOR)) {
                const text = data.getUint32(at + 36, true);
                item.text = text ? readString(text) : "";
            }
            if (mask & MIIM_BITMAP && data.getUint32(at + 44, true)) throw failMenu("item bitmaps (MIIM_BITMAP)");
        }
        function writeInfo(item, at) {
            const data = view(), mask = data.getUint32(at + 4, true);
            if (mask & (MIIM_TYPE | MIIM_FTYPE)) data.setUint32(at + 8, item.type, true);
            if (mask & MIIM_STATE) data.setUint32(at + 12, item.state, true);
            if (mask & MIIM_ID) data.setUint32(at + 16, item.id, true);
            if (mask & MIIM_SUBMENU) data.setUint32(at + 20, item.submenu, true);
            if (mask & MIIM_CHECKMARKS) { data.setUint32(at + 24, 0, true); data.setUint32(at + 28, 0, true); }
            if (mask & MIIM_DATA) data.setUint32(at + 32, item.data, true);
            if (mask & (MIIM_STRING | MIIM_TYPE)) {
                const buffer = data.getUint32(at + 36, true), size = data.getUint32(at + 40, true);
                if (buffer && size) writeString(buffer, item.text.slice(0, size - 1));
                data.setUint32(at + 40, item.text.length, true);
            }
            if (mask & MIIM_BITMAP) data.setUint32(at + 44, 0, true);
        }
        const flagsOf = item => (item.state & (MF_GRAYED | MF_DISABLED | MF_CHECKED | MF_HILITE | MF_DEFAULT)) |
            (item.type & MFT_SEPARATOR ? MF_SEPARATOR : 0) | (item.submenu ? MF_POPUP : 0);
        const insertAt = (menu, position, byPosition, item) => {
            let index = menu.items.length;
            if (byPosition) index = (position >>> 0) <= menu.items.length ? position >>> 0 : menu.items.length;
            else if ((position | 0) !== -1) { const found = find(menu.handle, position, false); if (found) { found.menu.items.splice(found.index, 0, item); return 1; } }
            menu.items.splice(index, 0, item);
            return 1;
        };
        return {
            // No window has a menu bar in this host (SetMenu with a menu is a named error), so GetMenu answers NULL;
            // for a child window it answers its control ID, as documented.
            "user32!GetMenu"(state, hwnd) {
                if (!windows.hasWindow(hwnd >>> 0)) return fail(state, 1400);
                return windows.getWindowLong(hwnd >>> 0, -16, () => {}) & 0x40000000 ? windows.getWindowLong(hwnd >>> 0, -12, () => {}) : 0;
            },
            "user32!CreateMenu": () => newMenu(false),
            "user32!CreatePopupMenu": () => newMenu(true),
            "user32!DestroyMenu": (state, handle) => destroy(handle) ? 1 : fail(state, invalidMenu),
            "user32!IsMenu": (state, handle) => menuOf(handle) ? 1 : 0,
            "user32!GetMenuItemCount": (state, handle) => { const menu = menuOf(handle); return menu ? menu.items.length : (fail(state, invalidMenu), -1); },
            "user32!AppendMenuW"(state, handle, flags, idOrPopup, text) {
                const menu = menuOf(handle);
                if (!menu) return fail(state, invalidMenu);
                menu.items.push(itemFromFlags(flags, idOrPopup, text));
                return 1;
            },
            "user32!InsertMenuW"(state, handle, position, flags, idOrPopup, text) {
                const menu = menuOf(handle);
                if (!menu) return fail(state, invalidMenu);
                return insertAt(menu, position, (flags & MF_BYPOSITION) !== 0, itemFromFlags(flags & ~MF_BYPOSITION, idOrPopup, text));
            },
            "user32!ModifyMenuW"(state, handle, position, flags, idOrPopup, text) {
                const found = find(handle, position, (flags & MF_BYPOSITION) !== 0);
                if (!found) return 0;
                found.menu.items[found.index] = itemFromFlags(flags & ~MF_BYPOSITION, idOrPopup, text);
                return 1;
            },
            "user32!InsertMenuItemW"(state, handle, position, byPosition, info) {
                const menu = menuOf(handle);
                if (!menu) return fail(state, invalidMenu);
                const item = { type: 0, state: 0, id: 0, submenu: 0, data: 0, text: "" };
                applyInfo(item, info >>> 0);
                return insertAt(menu, position, byPosition !== 0, item);
            },
            "user32!SetMenuItemInfoW"(state, handle, position, byPosition, info) {
                const found = find(handle, position, byPosition !== 0);
                if (!found) return fail(state, 1456); // ERROR_MENU_ITEM_NOT_FOUND
                applyInfo(found.menu.items[found.index], info >>> 0);
                return 1;
            },
            "user32!GetMenuItemInfoW"(state, handle, position, byPosition, info) {
                const found = find(handle, position, byPosition !== 0);
                if (!found) return fail(state, 1456);
                writeInfo(found.menu.items[found.index], info >>> 0);
                return 1;
            },
            // Win32Web: the ANSI form, which an ANSI DllImport of the bare name binds to (DevExpress): as GetMenuItemInfoW,
            // except an item's text (MIIM_TYPE, MIIM_STRING), whose ANSI form is a named error.
            "user32!GetMenuItemInfoA"(state, handle, position, byPosition, info) {
                const mask = (info >>> 0) ? new DataView(state.memory.buffer).getUint32((info >>> 0) + 4, true) : 0;
                if (mask & (0x10 | 0x40)) throw Error("Win32Web: user32!GetMenuItemInfoA for an item's text (fMask 0x" + mask.toString(16) + ") is not implemented");
                const found = find(handle, position, byPosition !== 0);
                if (!found) return fail(state, 1456);
                writeInfo(found.menu.items[found.index], info >>> 0);
                return 1;
            },
            "user32!RemoveMenu"(state, handle, position, flags) {
                const found = find(handle, position, (flags & MF_BYPOSITION) !== 0);
                if (!found) return 0;
                found.menu.items.splice(found.index, 1);
                return 1;
            },
            "user32!DeleteMenu"(state, handle, position, flags) {
                const found = find(handle, position, (flags & MF_BYPOSITION) !== 0);
                if (!found) return 0;
                const [item] = found.menu.items.splice(found.index, 1);
                if (item.submenu) destroy(item.submenu);
                return 1;
            },
            "user32!GetSubMenu": (state, handle, position) => menuOf(handle)?.items[position >>> 0]?.submenu ?? 0,
            "user32!GetMenuItemID"(state, handle, position) {
                const item = menuOf(handle)?.items[position >>> 0];
                return !item ? -1 : item.submenu ? -1 : item.id;
            },
            "user32!GetMenuState"(state, handle, position, flags) {
                const found = find(handle, position, (flags & MF_BYPOSITION) !== 0);
                if (!found) return -1;
                const item = found.menu.items[found.index];
                const count = item.submenu ? (menuOf(item.submenu)?.items.length ?? 0) : 0;
                return (flagsOf(item) | (count << 8)) >>> 0;
            },
            "user32!GetMenuStringW"(state, handle, position, buffer, size, flags) {
                const found = find(handle, position, (flags & MF_BYPOSITION) !== 0);
                if (!found) return 0;
                const text = found.menu.items[found.index].text;
                if (buffer && size > 0) writeString(buffer, text.slice(0, size - 1));
                return Math.min(text.length, size > 0 ? size - 1 : text.length);
            },
            "user32!CheckMenuItem"(state, handle, position, flags) {
                const found = find(handle, position, (flags & MF_BYPOSITION) !== 0);
                if (!found) return -1;
                const item = found.menu.items[found.index], previous = item.state & MF_CHECKED;
                item.state = (item.state & ~MF_CHECKED) | (flags & MF_CHECKED);
                return previous;
            },
            "user32!CheckMenuRadioItem"(state, handle, first, last, check, flags) {
                const byPosition = (flags & MF_BYPOSITION) !== 0;
                const a = find(handle, first, byPosition), b = find(handle, last, byPosition), c = find(handle, check, byPosition);
                if (!a || !b || !c || a.menu !== b.menu || a.menu !== c.menu) return 0;
                for (let index = Math.min(a.index, b.index); index <= Math.max(a.index, b.index); index++) {
                    const item = a.menu.items[index];
                    if (index === c.index) { item.state |= MF_CHECKED; item.type |= MFT_RADIOCHECK; }
                    else item.state &= ~MF_CHECKED;
                }
                return 1;
            },
            "user32!EnableMenuItem"(state, handle, position, flags) {
                const menu = menuOf(handle);
                if (!menu) return fail(state, invalidMenu), -1;
                const found = find(handle, position, (flags & MF_BYPOSITION) !== 0);
                if (!found) return -1;
                const item = found.menu.items[found.index], previous = item.state & (MF_GRAYED | MF_DISABLED);
                item.state = (item.state & ~(MF_GRAYED | MF_DISABLED)) | (flags & (MF_GRAYED | MF_DISABLED));
                // A window's close box follows its system menu's SC_CLOSE (system-menu.mjs).
                if (menu.system && item.id === 0xf060 && (previous === 0) !== ((item.state & 3) === 0)) shared.repaint(state, menu.hwnd);
                return previous;
            },
            "user32!SetMenuDefaultItem"(state, handle, item, byPosition) {
                const menu = menuOf(handle);
                if (!menu) return fail(state, invalidMenu);
                for (const entry of menu.items) entry.state &= ~MF_DEFAULT;
                if ((item | 0) === -1) return 1;
                const found = find(handle, item, byPosition !== 0);
                if (!found || found.menu !== menu) return 0;
                menu.items[found.index].state |= MF_DEFAULT;
                return 1;
            },
            "user32!GetMenuDefaultItem"(state, handle, byPosition) {
                const menu = menuOf(handle);
                if (!menu) return -1;
                const index = menu.items.findIndex(item => item.state & MF_DEFAULT);
                return index < 0 ? -1 : byPosition ? index : menu.items[index].id;
            },
            "user32!TrackPopupMenu"() { throw failMenu("TrackPopupMenu called by the application (its modal loop needs a suspending stub)"); },
            "user32!TrackPopupMenuEx"() { throw failMenu("TrackPopupMenuEx called by the application (its modal loop needs a suspending stub)"); },
        };
    } };
}

// The "#32768" class and the host's popup menu sessions, from the system classes' context.
export function createMenuClass(context, host) {
    const { windows, call, send, withFrame, view, writeString, writeRect, fail, defWindowProc, paintWindow, style, clientSize, createWindow, cursor } = context;
    const failMenu = problem => fail("#32768", problem);
    const state = { session: null, font: 0 };
    const menuWindows = new Map(); // menu window -> { menu handle, hot, rows: [{ top, bottom }], level }

    // ------------------------------------------------------------------ metrics
    function menuFont() {
        if (state.font) return state.font;
        return state.font = withFrame(frame => {
            view().setUint32(frame, 504, true);
            if (!call("user32!SystemParametersInfoW", 0x29, 504, frame, 0)) throw failMenu("SPI_GETNONCLIENTMETRICS failed");
            return call("gdi32!CreateFontIndirectW", frame + 224); // lfMenuFont
        });
    }
    // The text's width and height in the menu font (the accelerator text separately).
    function measure(text) {
        return withFrame(frame => {
            const dc = call("gdi32!CreateCompatibleDC", 0);
            try {
                call("gdi32!SelectObject", dc, menuFont());
                writeRect(frame, [0, 0, 0x7fff, 0]);
                call("user32!DrawTextW", dc, writeString(frame + 32, text || " "), -1, frame, DT_SINGLELINE | DT_CALCRECT);
                return [text ? view().getInt32(frame + 8, true) : 0, view().getInt32(frame + 12, true)];
            } finally { call("gdi32!DeleteDC", dc); }
        });
    }
    const splitText = text => { const tab = text.indexOf("\t"); return tab < 0 ? [text, ""] : [text.slice(0, tab), text.slice(tab + 1)]; };
    // The rows of a menu and the window size: [width, height, rows].
    function layoutMenu(menu) {
        let y = metrics.border, labelWidth = 0, accelWidth = 0, hasSubmenu = false;
        const rows = menu.items.map(item => {
            if (item.type & MFT_SEPARATOR) { const row = { top: y, bottom: y + metrics.separatorHeight }; y = row.bottom; return row; }
            const [label, accel] = splitText(item.text);
            const [lw, lh] = measure(label), [aw] = accel ? measure(accel) : [0];
            labelWidth = Math.max(labelWidth, lw); accelWidth = Math.max(accelWidth, aw);
            if (item.submenu) hasSubmenu = true;
            const height = Math.max(lh, 16) + metrics.itemPad;
            const row = { top: y, bottom: y + height };
            y = row.bottom;
            return row;
        });
        const width = metrics.border + metrics.checkColumn + metrics.gutter + metrics.textGap + labelWidth +
            (accelWidth ? metrics.accelGap + accelWidth : 0) + (hasSubmenu || true ? metrics.arrowColumn : 0) + metrics.rightPad + metrics.border;
        return [width, y + metrics.border, rows];
    }

    // ------------------------------------------------------------------ paint
    function paintMenu(hwnd, hdc) {
        const entry = menuWindows.get(hwnd >>> 0);
        const menu = entry && host.menuOf(entry.menu);
        if (!menu) return;
        const [width, height] = clientSize(hwnd);
        withFrame(frame => {
            const theme = call("uxtheme!OpenThemeData", hwnd, writeString(frame + 400, "Menu"));
            const saved = call("gdi32!SaveDC", hdc);
            try {
                call("gdi32!SelectObject", hdc, menuFont());
                call("gdi32!SetBkMode", hdc, 1);
                const draw = (part, stateId, rect) => call("uxtheme!DrawThemeBackground", theme, hdc, part, stateId, writeRect(frame, rect), 0);
                const textColor = (part, stateId, fallback) => theme && call("uxtheme!GetThemeColor", theme, part, stateId, 3803, frame + 80) === 0
                    ? view().getUint32(frame + 80, true) : call("user32!GetSysColor", fallback);
                const checkLeft = metrics.border, gutterLeft = metrics.border + metrics.checkColumn;
                const textLeft = gutterLeft + metrics.gutter + metrics.textGap;
                if (theme) {
                    draw(MENU.POPUPBACKGROUND, 0, [0, 0, width, height]);
                    draw(MENU.POPUPBORDERS, 0, [0, 0, width, height]);
                    draw(MENU.POPUPGUTTER, 0, [gutterLeft, metrics.border, gutterLeft + metrics.gutter, height - metrics.border]);
                } else {
                    call("user32!FillRect", hdc, writeRect(frame, [0, 0, width, height]), call("user32!GetSysColorBrush", COLOR_MENU));
                    call("user32!DrawEdge", hdc, writeRect(frame, [0, 0, width, height]), 0x5, 0xf); // EDGE_RAISED
                }
                menu.items.forEach((item, index) => {
                    const row = entry.rows[index], rect = [metrics.border, row.top, width - metrics.border, row.bottom];
                    if (item.type & MFT_SEPARATOR) {
                        const middle = Math.floor((row.top + row.bottom) / 2);
                        if (theme) draw(MENU.POPUPSEPARATOR, 0, [gutterLeft + metrics.gutter, middle - 2, width - metrics.border, middle + 3]);
                        else call("user32!DrawEdge", hdc, writeRect(frame, [metrics.border + 1, middle - 1, width - metrics.border - 1, middle + 1]), 0x6, 0x2); // EDGE_ETCHED, BF_TOP
                        return;
                    }
                    const disabled = (item.state & (MF_GRAYED | MF_DISABLED)) !== 0, hot = index === entry.hot;
                    const itemState = theme ? (disabled ? (hot ? 4 : 3) : hot ? 2 : 1) : 0;
                    if (hot) {
                        if (theme) draw(MENU.POPUPITEM, itemState, rect);
                        else call("user32!FillRect", hdc, writeRect(frame, rect), call("user32!GetSysColorBrush", COLOR_HIGHLIGHT));
                    }
                    const check = [checkLeft, row.top, checkLeft + metrics.checkColumn, row.bottom];
                    if (item.state & MF_CHECKED) {
                        const radio = (item.type & MFT_RADIOCHECK) !== 0;
                        if (theme) {
                            draw(MENU.POPUPCHECKBACKGROUND, disabled ? 1 : 2, check);
                            draw(MENU.POPUPCHECK, (radio ? 3 : 1) + (disabled ? 1 : 0), check);
                        } else drawClassicCheck(hdc, check, radio, hot ? COLOR_HIGHLIGHTTEXT : disabled ? COLOR_GRAYTEXT : COLOR_MENUTEXT);
                    }
                    const [label, accel] = splitText(item.text);
                    const color = theme ? textColor(MENU.POPUPITEM, itemState, disabled ? COLOR_GRAYTEXT : COLOR_MENUTEXT)
                        : call("user32!GetSysColor", disabled ? COLOR_GRAYTEXT : hot ? COLOR_HIGHLIGHTTEXT : COLOR_MENUTEXT);
                    const textRect = [textLeft, row.top, width - metrics.border - metrics.arrowColumn - metrics.rightPad, row.bottom];
                    const format = DT_SINGLELINE | DT_VCENTER | (state.session?.keyboardCues ? 0 : DT_HIDEPREFIX);
                    const bold = (item.state & MF_DEFAULT) !== 0;
                    let boldFont = 0;
                    if (bold) boldFont = boldMenuFont(hdc);
                    if (!theme && disabled && !hot) {
                        // Classic disabled text: embossed (highlight one pixel down and right, then shadow).
                        call("gdi32!SetTextColor", hdc, call("user32!GetSysColor", COLOR_3DHILIGHT));
                        drawText(hdc, frame, label, [textRect[0] + 1, textRect[1] + 1, textRect[2] + 1, textRect[3] + 1], format | DT_LEFT);
                        if (accel) drawText(hdc, frame, accel, [textRect[0] + 1, textRect[1] + 1, textRect[2] + 1, textRect[3] + 1], format | DT_RIGHT);
                        call("gdi32!SetTextColor", hdc, call("user32!GetSysColor", COLOR_BTNSHADOW));
                    } else call("gdi32!SetTextColor", hdc, color);
                    drawText(hdc, frame, label, textRect, format | DT_LEFT);
                    if (accel) drawText(hdc, frame, accel, textRect, format | DT_RIGHT);
                    if (boldFont) { call("gdi32!SelectObject", hdc, menuFont()); call("gdi32!DeleteObject", boldFont); }
                    if (item.submenu) {
                        const arrow = [width - metrics.border - metrics.arrowColumn, row.top, width - metrics.border, row.bottom];
                        if (theme) draw(MENU.POPUPSUBMENU, disabled ? 2 : 1, arrow);
                        else drawClassicArrow(hdc, arrow, hot ? COLOR_HIGHLIGHTTEXT : disabled ? COLOR_GRAYTEXT : COLOR_MENUTEXT);
                    }
                });
            } finally {
                call("gdi32!RestoreDC", hdc, saved);
                if (theme) call("uxtheme!CloseThemeData", theme);
            }
        });
    }
    function drawText(hdc, frame, text, rect, format) {
        call("user32!DrawTextW", hdc, writeString(frame + 120, text), -1, writeRect(frame + 96, rect), format);
    }
    function boldMenuFont(hdc) {
        return withFrame(frame => {
            view().setUint32(frame, 504, true);
            call("user32!SystemParametersInfoW", 0x29, 504, frame, 0);
            view().setInt32(frame + 224 + 16, 700, true);
            const font = call("gdi32!CreateFontIndirectW", frame + 224);
            call("gdi32!SelectObject", hdc, font);
            return font;
        });
    }
    // Classic check marks and submenu arrows in the text colour (the shapes DrawFrameControl's DFC_MENU glyphs have).
    function fillColor(hdc, rect, colorIndex) { withFrame(frame => call("user32!FillRect", hdc, writeRect(frame, rect), call("user32!GetSysColorBrush", colorIndex))); }
    function drawClassicCheck(hdc, [l, t, r, b], radio, colorIndex) {
        const cx = Math.floor((l + r) / 2), cy = Math.floor((t + b) / 2);
        if (radio) { for (let dy = -2; dy <= 2; dy++) { const half = 2 - Math.abs(dy) + (Math.abs(dy) < 2 ? 1 : 0); fillColor(hdc, [cx - half, cy + dy, cx + half + 1, cy + dy + 1], colorIndex); } return; }
        let x = cx - 4, y = cy - 2;
        for (let k = 0; k < 7; k++) { x++; y = k < 3 ? y + 1 : y - 1; fillColor(hdc, [x, y, x + 1, y + 3], colorIndex); }
    }
    function drawClassicArrow(hdc, [l, t, r, b], colorIndex) {
        const cx = Math.floor((l + r) / 2) - 1, cy = Math.floor((t + b) / 2);
        for (let step = 0; step < 4; step++) fillColor(hdc, [cx + step, cy - 3 + step, cx + step + 1, cy + 4 - step], colorIndex);
    }

    // ------------------------------------------------------------------ sessions
    // Opens `handle` at screen (x, y) for `owner`. onCommand(id) receives the chosen command (else it is posted to
    // the owner as WM_COMMAND, or WM_SYSCOMMAND for a system menu). keyboardCues: show mnemonic underlines.
    function open(handle, x, y, owner, flags = 0, { onCommand, keyboardCues = false } = {}) {
        const menu = host.menuOf(handle);
        if (!menu) throw failMenu("opening a menu handle that does not exist");
        if (state.session) close(null);
        state.session = { owner: owner >>> 0, flags, onCommand, keyboardCues, levels: [], system: menu.system === true };
        if (!(flags & TPM_NONOTIFY)) send(owner, WM_ENTERMENULOOP, 1, 0);
        openLevel(handle, x, y, flags);
        windows.setKeyboardCapture?.(state.session.levels[0].hwnd);
        call("user32!SetCapture", state.session.levels[0].hwnd);
    }
    // One menu window of the session, at a screen point (aligned by the TPM_* flags) kept on the screen.
    // alternateRight: for a submenu, its parent's left edge, where it goes instead when it does not fit on the right.
    function openLevel(handle, x, y, flags, alternateRight) {
        const session = state.session, menu = host.menuOf(handle);
        if (menu.system) updateSystemMenu(menu);
        if (!(session.flags & TPM_NONOTIFY)) send(session.owner, WM_INITMENUPOPUP, handle, ((session.levels.length ? 0 : 0) | (menu.system ? 1 << 16 : 0)) >>> 0);
        const [width, height, rows] = layoutMenu(menu);
        const [screenWidth, screenHeight] = [call("user32!GetSystemMetrics", 0), call("user32!GetSystemMetrics", 1)];
        let left = flags & TPM_RIGHTALIGN ? x - width : flags & TPM_CENTERALIGN ? x - Math.floor(width / 2) : x;
        let top = flags & TPM_BOTTOMALIGN ? y - height : flags & TPM_VCENTERALIGN ? y - Math.floor(height / 2) : y;
        if (left + width > screenWidth) left = alternateRight !== undefined ? alternateRight - width + metrics.border : screenWidth - width;
        if (top + height > screenHeight) top = Math.max(0, screenHeight - height);
        left = Math.max(0, left); top = Math.max(0, top);
        // WS_POPUP | WS_CLIPSIBLINGS, owned by the owner; made topmost just after (SetWindowPos HWND_TOPMOST), as
        // Windows' menus are (they also carry WS_EX_TOOLWINDOW, which changes nothing for an owned popup here).
        const hwnd = withFrame(frame => createWindow(0, writeString(frame, "#32768"), 0, 0x80000000 | 0x04000000, left, top, width, height,
            session.owner, 0, 0, 0));
        if (!hwnd) throw failMenu("creating a menu window failed");
        menuWindows.set(hwnd >>> 0, { menu: handle, hot: -1, rows, level: session.levels.length });
        session.levels.push({ hwnd: hwnd >>> 0, menu: handle });
        call("user32!SetWindowPos", hwnd, -1, 0, 0, 0, 0, 0x1 | 0x2 | 0x10); // HWND_TOPMOST, no move/size/activate
        call("user32!ShowWindow", hwnd, 8); // SW_SHOWNA
        return hwnd;
    }
    // The system menu's states follow the window (documented): Restore when minimized or maximized, Move and Size
    // when restored (Size with a sizing frame), Minimize and Maximize when their boxes allow and the window is not
    // already so; Close is the default item.
    function updateSystemMenu(menu) {
        const s = windows.getWindowLong(menu.hwnd, -16, () => {}) >>> 0;
        const minimized = (s & 0x20000000) !== 0, maximized = (s & 0x01000000) !== 0;
        const enable = { 0xf120: minimized || maximized, 0xf010: !maximized, 0xf000: !minimized && !maximized && (s & 0x00040000) !== 0,
            0xf020: !minimized && (s & 0x00020000) !== 0, 0xf030: !maximized && (s & 0x00010000) !== 0 };
        for (const item of menu.items) {
            if (item.id in enable) item.state = (item.state & ~3) | (enable[item.id] ? 0 : MF_GRAYED);
            if (item.id === 0xf060) item.state |= MF_DEFAULT;
        }
    }
    function closeLevelsAfter(level) {
        const session = state.session;
        while (session.levels.length > level + 1) {
            const { hwnd, menu } = session.levels.pop();
            if (!(session.flags & TPM_NONOTIFY)) send(session.owner, WM_UNINITMENUPOPUP, menu, 0);
            menuWindows.delete(hwnd);
            call("user32!DestroyWindow", hwnd);
        }
        call("user32!SetCapture", session.levels[session.levels.length - 1].hwnd);
    }
    // Ends the session: chosen is { id } or null. The command is posted after the menus are gone.
    function close(chosen) {
        const session = state.session;
        if (!session) return;
        state.session = null;
        windows.setKeyboardCapture?.(0);
        for (const { hwnd, menu } of session.levels.reverse()) {
            if (!(session.flags & TPM_NONOTIFY)) send(session.owner, WM_UNINITMENUPOPUP, menu, 0);
            menuWindows.delete(hwnd);
            if (windows.hasWindow(hwnd)) call("user32!DestroyWindow", hwnd);
        }
        if (call("user32!GetCapture")) call("user32!ReleaseCapture");
        if (!(session.flags & TPM_NONOTIFY)) {
            send(session.owner, WM_MENUSELECT, 0xffff0000 >>> 0, 0);
            send(session.owner, WM_EXITMENULOOP, 1, 0);
        }
        if (!chosen) return;
        if (session.onCommand) session.onCommand(chosen.id);
        else call("user32!PostMessageW", session.owner, session.system ? WM_SYSCOMMAND : WM_COMMAND, chosen.id, 0);
    }

    // Highlights an item of a level (and closes the deeper levels), reporting WM_MENUSELECT.
    function highlight(level, index) {
        const session = state.session, { hwnd, menu: handle } = session.levels[level];
        const entry = menuWindows.get(hwnd), menu = host.menuOf(handle);
        if (entry.hot === index) return;
        closeLevelsAfter(level);
        entry.hot = index;
        windows.invalidateShownWindow(hwnd);
        call("user32!KillTimer", hwnd, showTimer);
        if (index < 0) return;
        const item = menu.items[index];
        if (!(session.flags & TPM_NONOTIFY)) {
            const flags = flagsOfItem(item) | 0x8000; // MF_MOUSESELECT is not distinguished (TO RECORD)
            send(session.owner, WM_MENUSELECT, (((item.submenu ? index : item.id) & 0xffff) | ((flags & 0xffff) << 16)) >>> 0, handle);
        }
    }
    const flagsOfItem = item => (item.state & (MF_GRAYED | MF_DISABLED | MF_CHECKED | MF_HILITE | MF_DEFAULT)) |
        (item.type & MFT_SEPARATOR ? MF_SEPARATOR : 0) | (item.submenu ? MF_POPUP : 0) | MF_HILITE;
    const enabled = item => !(item.state & (MF_GRAYED | MF_DISABLED)) && !(item.type & MFT_SEPARATOR);
    // Opens a level's highlighted submenu beside its item.
    function openSubmenu(level, selectFirst) {
        const session = state.session, { hwnd, menu: handle } = session.levels[level];
        const entry = menuWindows.get(hwnd), item = host.menuOf(handle).items[entry.hot];
        if (!item?.submenu || !enabled(item) || session.levels.length > level + 1) return;
        const outer = windows.getWindowGeometry(hwnd).outer, row = entry.rows[entry.hot];
        const child = openLevel(item.submenu, outer[2] - metrics.border, outer[1] + row.top - metrics.border, 0, outer[0]);
        if (selectFirst) moveHot(level + 1, 1, -1);
        call("user32!SetCapture", child);
        windows.setKeyboardCapture?.(child);
    }
    function choose(level) {
        const session = state.session, { hwnd, menu: handle } = session.levels[level];
        const entry = menuWindows.get(hwnd), item = host.menuOf(handle).items[entry.hot];
        if (!item || !enabled(item)) return;
        if (item.submenu) { openSubmenu(level, true); return; }
        close({ id: item.id });
    }
    // Moves the highlight by `step` from `from` (wrapping), skipping separators.
    function moveHot(level, step, from = menuWindows.get(state.session.levels[level].hwnd).hot) {
        const handle = state.session.levels[level].menu, items = host.menuOf(handle).items;
        if (!items.length) return;
        let index = from;
        for (let tries = 0; tries < items.length; tries++) {
            index = (index + step + items.length) % items.length;
            if (index < 0) index += items.length;
            if (!(items[index].type & MFT_SEPARATOR)) { highlight(level, index); return; }
        }
    }
    // The level and item under a screen point, or null.
    function hitAt(x, y) {
        const session = state.session;
        for (let level = session.levels.length - 1; level >= 0; level--) {
            const { hwnd } = session.levels[level], outer = windows.getWindowGeometry(hwnd)?.outer;
            if (!outer || x < outer[0] || y < outer[1] || x >= outer[2] || y >= outer[3]) continue;
            const entry = menuWindows.get(hwnd), localY = y - outer[1];
            const index = entry.rows.findIndex(row => localY >= row.top && localY < row.bottom);
            return { level, index };
        }
        return null;
    }
    const screenPoint = (hwnd, lparam) => { const client = windows.getWindowGeometry(hwnd).client; return [client[0] + (lparam << 16 >> 16), client[1] + (lparam >> 16)]; };

    function key(hwnd, code) {
        const session = state.session;
        if (!session) return;
        const level = session.levels.length - 1, entry = menuWindows.get(session.levels[level].hwnd);
        switch (code) {
            case VK.UP: moveHot(level, -1); return;
            case VK.DOWN: moveHot(level, 1); return;
            case VK.HOME: moveHot(level, 1, -1); return;
            case VK.END: moveHot(level, -1, 0); return;
            case VK.RIGHT: if (entry.hot >= 0) openSubmenu(level, true); return;
            case VK.LEFT: case VK.ESCAPE:
                if (level > 0) { closeLevelsAfter(level - 1); windows.setKeyboardCapture?.(session.levels[level - 1].hwnd); }
                else close(null);
                return;
            case VK.RETURN: case VK.SPACE: choose(level); return;
            case VK.MENU: case VK.F10: close(null); return;
        }
        // A mnemonic: the letter after & (the next item with it after the highlight; chosen when it is the only one).
        if (code >= 0x30 && code <= 0x5a) {
            const items = host.menuOf(session.levels[level].menu).items, letter = String.fromCharCode(code).toLowerCase();
            const matches = items.map((item, index) => ({ item, index })).filter(({ item }) => {
                const at = item.text.indexOf("&");
                return at >= 0 && item.text[at + 1]?.toLowerCase() === letter && !(item.type & MFT_SEPARATOR);
            });
            if (!matches.length) return;
            const next = matches.find(m => m.index > entry.hot) ?? matches[0];
            highlight(level, next.index);
            if (matches.length === 1) choose(level);
        }
    }

    function procedure(hwnd, message, wparam, lparam) {
        const session = state.session;
        switch (message) {
            case WM_ERASEBKGND: return 1;
            case WM_PAINT: return paintWindow(hwnd, hdc => paintMenu(hwnd, hdc));
            case WM_PRINTCLIENT: paintMenu(hwnd, wparam); return 0;
            case WM_MOUSEACTIVATE: return 3; // MA_NOACTIVATE: a menu never takes activation
            case 0x0087: return 0x4 | 0x80 | 0x1; // WM_GETDLGCODE: a menu wants every key (DLGC_WANTALLKEYS | WANTCHARS | WANTARROWS)
            case WM_NCDESTROY: menuWindows.delete(hwnd >>> 0); break;
            case WM_MOUSEMOVE: {
                if (!session) return 0;
                const [x, y] = screenPoint(hwnd, lparam), hit = hitAt(x, y);
                if (!hit || hit.index < 0) return 0;
                highlight(hit.level, hit.index);
                const item = host.menuOf(session.levels[hit.level].menu).items[hit.index];
                if (item?.submenu && enabled(item)) call("user32!SetTimer", session.levels[hit.level].hwnd, showTimer, menuShowDelay, 0);
                return 0;
            }
            case WM_TIMER:
                if (wparam === showTimer && session) {
                    call("user32!KillTimer", hwnd, showTimer);
                    const level = session.levels.findIndex(l => l.hwnd === (hwnd >>> 0));
                    if (level >= 0) openSubmenu(level, false);
                }
                return 0;
            case WM_LBUTTONDOWN: case WM_RBUTTONDOWN: {
                if (!session) return 0;
                const [x, y] = screenPoint(hwnd, lparam);
                if (!hitAt(x, y)) close(null); // a press outside every menu ends the session (TO RECORD: whether it is passed on)
                return 0;
            }
            case WM_LBUTTONUP: case WM_RBUTTONUP: {
                if (!session) return 0;
                const [x, y] = screenPoint(hwnd, lparam), hit = hitAt(x, y);
                if (!hit || hit.index < 0) return 0;
                highlight(hit.level, hit.index);
                const item = host.menuOf(session.levels[hit.level].menu).items[hit.index];
                if (item?.submenu) openSubmenu(hit.level, false);
                else if (item && enabled(item)) close({ id: item.id });
                return 0;
            }
            case WM_KEYDOWN: case WM_SYSKEYDOWN: key(hwnd, wparam & 0xffff); return 0;
            case WM_KEYUP: case WM_SYSKEYUP: case WM_CHAR: case WM_SYSCHAR: return 0;
            case WM_CAPTURECHANGED:
                // Losing the capture to another window (not one of the session's) ends the session.
                if (session && lparam && !session.levels.some(l => l.hwnd === (lparam >>> 0)) && session.levels.some(l => l.hwnd === (hwnd >>> 0)))
                    close(null);
                return 0;
        }
        return defWindowProc(hwnd, message, wparam, lparam);
    }

    // CS_SAVEBITS | CS_DROPSHADOW | CS_DBLCLKS (Wine's #32768 class, TO RECORD).
    return { cls: { name: "#32768", style: 0x0800 | 0x00020000 | 0x0008, extraBytes: 4, cursor, procedure }, open, close, host,
        isOpen: () => state.session !== null };
}
