// Win32Web: comctl32's header control, the SysHeader32 system class (a list view's column headers, and
// standalone headers).
//
// Documented behaviour (Microsoft's header control reference) with Wine's header.c for what it leaves open;
// not yet recorded against a Windows oracle (TO RECORD):
//   - Items: HDITEMW { mask, cxy, pszText, hbm, cchTextMax, fmt, lParam, iImage, iOrder, type, pvFilter, state }
//     with HDI_WIDTH, HDI_TEXT (LPSTR_TEXTCALLBACK asks the parent with HDN_GETDISPINFOW), HDI_FORMAT,
//     HDI_LPARAM, HDI_BITMAP, HDI_IMAGE (I_IMAGECALLBACK likewise) and HDI_ORDER; items lie left to right in
//     display order.
//   - Height (HDM_LAYOUT): the font's height plus 6, at least the Header theme's HP_HEADERITEM true height;
//     0 with HDS_HIDDEN. HDM_LAYOUT places the header at the rectangle's top and moves the rectangle's top
//     down by that height.
//   - Content (both looks, Wine's HEADER_DrawItem): the image (HDF_IMAGE, from HDM_SETIMAGELIST's list), the
//     bitmap (HDF_BITMAP) and the text, each 6 pixels (3 x SM_CXEDGE, the bitmap margin) apart and in from the
//     item's sides, the image and bitmap after the text with HDF_BITMAP_ON_RIGHT, the whole aligned by
//     HDF_LEFT / HDF_CENTER / HDF_RIGHT, the text ellipsized when short of room, images and bitmaps centred
//     vertically.
//   - Paint (themed): each item as HP_HEADERITEM (normal, hot, pressed; the sorted states with HDF_SORTUP /
//     HDF_SORTDOWN), its text in COLOR_WINDOWTEXT; a sort arrow (HP_HEADERSORTARROW) at the item's top centre;
//     the space after the last item as a normal HP_HEADERITEM.
//   - NM_CUSTOMDRAW (NMCUSTOMDRAW): pre-paint, then with CDRF_NOTIFYITEMDRAW each item's pre-paint
//     (CDRF_SKIPDEFAULT: the parent drew it) and, when asked, post-paint stages, then the post-paint stage.
//     HDF_OWNERDRAW items are drawn by the parent with WM_DRAWITEM (ODT_HEADER) over their background.
//   - The user: the item under the pointer is hot. With HDS_BUTTONS a press and release on the same item
//     sends HDN_ITEMCLICKW. A press within 4 pixels of an item's right edge (the divider; not with
//     HDF_FIXEDWIDTH) drags its width: HDN_BEGINTRACKW (non-zero refuses), then HDN_ITEMCHANGINGW /
//     HDN_ITEMCHANGEDW for each width (live; the header always drags in full), HDN_ENDTRACKW. A double click on
//     a divider sends HDN_DIVIDERDBLCLICKW. Over a divider the cursor is IDC_SIZEWE (Windows uses comctl32's
//     own divider cursor, not recorded).
//   - HDS_DRAGDROP: a press on an item moved past SM_CXDRAG sends HDN_BEGINDRAG (pitem NULL, as Wine sends it;
//     non-zero leaves the drag to the parent); the item then follows the pointer, a 2-pixel divider marks where
//     it would land, and the release sends HDN_ENDDRAG with pitem's HDI_ORDER iOrder the new position; zero
//     moves the item there. The header then repaints its parent too, whose columns moved (a list view).
// Not implemented, so diagnosed: filters, drop-down (split) buttons, check boxes, HDS_CHECKBOXES and
// HDS_FILTERBAR.

const WM_SIZE = 0x0005, WM_ENABLE = 0x000a, WM_PAINT = 0x000f, WM_ERASEBKGND = 0x0014, WM_SETCURSOR = 0x0020,
    WM_DRAWITEM = 0x002b, WM_SETFONT = 0x0030, WM_GETFONT = 0x0031, WM_NOTIFY = 0x004e, WM_NCDESTROY = 0x0082,
    WM_MOUSEMOVE = 0x0200, WM_LBUTTONDOWN = 0x0201, WM_LBUTTONUP = 0x0202, WM_LBUTTONDBLCLK = 0x0203,
    WM_CAPTURECHANGED = 0x0215, WM_MOUSELEAVE = 0x02a3, WM_PRINTCLIENT = 0x0318;
const HDM = { GETITEMCOUNT: 0x1200, DELETEITEM: 0x1202, LAYOUT: 0x1205, HITTEST: 0x1206, GETITEMRECT: 0x1207,
    SETIMAGELIST: 0x1208, GETIMAGELIST: 0x1209, INSERTITEMW: 0x120a, GETITEMW: 0x120b, SETITEMW: 0x120c,
    ORDERTOINDEX: 0x120f, GETORDERARRAY: 0x1211, SETORDERARRAY: 0x1212, SETHOTDIVIDER: 0x1213, GETBITMAPMARGIN: 0x1215,
    SETBITMAPMARGIN: 0x1214, SETFILTERCHANGETIMEOUT: 0x1216 };
const CCM_SETUNICODEFORMAT = 0x2005, CCM_GETUNICODEFORMAT = 0x2006, CCM_SETVERSION = 0x2007, CCM_GETVERSION = 0x2008;
const HDI_WIDTH = 0x1, HDI_TEXT = 0x2, HDI_FORMAT = 0x4, HDI_LPARAM = 0x8, HDI_BITMAP = 0x10, HDI_IMAGE = 0x20, HDI_ORDER = 0x80,
    HDI_FILTER = 0x100, HDI_STATE = 0x200, HDI_DI_SETITEM = 0x40;
const HDF_JUSTIFYMASK = 0x3, HDF_RIGHT = 0x1, HDF_CENTER = 0x2, HDF_FIXEDWIDTH = 0x100, HDF_SORTDOWN = 0x200, HDF_SORTUP = 0x400,
    HDF_IMAGE = 0x800, HDF_BITMAP_ON_RIGHT = 0x1000, HDF_BITMAP = 0x2000, HDF_OWNERDRAW = 0x8000, HDF_CHECKBOX = 0x40,
    HDF_SPLITBUTTON = 0x1000000;
const HDS_BUTTONS = 0x2, HDS_HIDDEN = 0x8, HDS_DRAGDROP = 0x40, HDS_FILTERBAR = 0x100, HDS_CHECKBOXES = 0x400;
const HDN_ITEMCHANGINGW = -320, HDN_ITEMCHANGEDW = -321, HDN_ITEMCLICKW = -322, HDN_DIVIDERDBLCLICKW = -325,
    HDN_BEGINTRACKW = -326, HDN_ENDTRACKW = -327, HDN_TRACKW = -328, HDN_GETDISPINFOW = -329, HDN_BEGINDRAG = -310,
    HDN_ENDDRAG = -311, NM_CUSTOMDRAW = -12;
const CDDS_PREPAINT = 0x1, CDDS_POSTPAINT = 0x2, CDDS_ITEMPREPAINT = 0x10001, CDDS_ITEMPOSTPAINT = 0x10002;
const CDRF_SKIPDEFAULT = 0x4, CDRF_NOTIFYPOSTPAINT = 0x10, CDRF_NOTIFYITEMDRAW = 0x20, CDIS_SELECTED = 0x1, CDIS_HOT = 0x40;
const HP_HEADERITEM = 1, HP_HEADERSORTARROW = 4, HSAS_SORTEDUP = 1, HSAS_SORTEDDOWN = 2;
const EDGE_RAISED = 0x5, EDGE_ETCHED = 0x6, BDR_RAISEDOUTER = 0x1, BF_LEFT = 0x1, BF_TOP = 0x2, BF_RIGHT = 0x4, BF_BOTTOM = 0x8,
    BF_RECT = 0xf, BF_MIDDLE = 0x800, BF_SOFT = 0x1000, BF_FLAT = 0x4000;
const HIS_NORMAL = 1, HIS_HOT = 2, HIS_PRESSED = 3, HIS_SORTEDNORMAL = 4;
const HHT = { NOWHERE: 0x1, ONHEADER: 0x2, ONDIVIDER: 0x4, ONDIVOPEN: 0x8, TORIGHT: 0x400 };
const DT_CENTER = 0x1, DT_RIGHT = 0x2, DT_VCENTER = 0x4, DT_SINGLELINE = 0x20, DT_NOPREFIX = 0x800, DT_END_ELLIPSIS = 0x8000;
const COLOR_WINDOWTEXT = 8, COLOR_BTNFACE = 15, COLOR_BTNSHADOW = 16, COLOR_GRAYTEXT = 17, COLOR_BTNTEXT = 18, COLOR_HIGHLIGHT = 13,
    TRANSPARENT = 1, textMargin = 6, dividerZone = 4;
const ODT_HEADER = 100, ODA_DRAWENTIRE = 1, ODS_SELECTED = 1, ILD_TRANSPARENT = 1, SM_CXDRAG = 68, SRCCOPY = 0x00cc0020;
const LPSTR_TEXTCALLBACK = 0xffffffff, I_IMAGECALLBACK = -1;
const CALLBACK = Symbol("LPSTR_TEXTCALLBACK");

export function createHeaderClass(context) {
    const { windows, call, send, withFrame, view, writeString, writeRect, fail, defWindowProc, paintWindow,
        parentOf, idOf, style, clientSize, cursor, sizeCursor } = context;
    const headers = new Map();
    const failHeader = problem => fail("SysHeader32", problem);
    const headerOf = hwnd => {
        let header = headers.get(hwnd >>> 0);
        if (!header) headers.set(hwnd >>> 0, header = { items: [], order: [], font: 0, imageList: 0, hot: -1, pressed: -1, track: null,
            press: null, drag: null, hotDivider: -1 });
        return header;
    };
    const invalidate = hwnd => { if (windows.isWindowVisible(hwnd)) windows.invalidateShownWindow(hwnd); };

    function readText(at, limit = Infinity) {
        let text = "";
        for (let i = 0; i < limit; i++, at += 2) { const unit = view().getUint16(at, true); if (!unit) break; text += String.fromCharCode(unit); }
        return text;
    }
    // HDITEMW: mask, cxy, pszText, hbm, cchTextMax, fmt, lParam, iImage, iOrder, type, pvFilter, state.
    function readItem(at, item) {
        const data = view(), mask = data.getUint32(at, true);
        if (mask & HDI_FILTER) throw failHeader("filters (HDI_FILTER) are not implemented");
        if (mask & HDI_WIDTH) item.width = data.getInt32(at + 4, true);
        if (mask & HDI_TEXT) {
            const text = data.getUint32(at + 8, true);
            item.text = text === LPSTR_TEXTCALLBACK ? CALLBACK : text ? readText(text) : "";
        }
        if (mask & HDI_BITMAP) item.bitmap = data.getUint32(at + 12, true);
        if (mask & HDI_FORMAT) {
            item.format = data.getInt32(at + 20, true);
            if (item.format & (HDF_CHECKBOX | HDF_SPLITBUTTON))
                throw failHeader("check boxes and drop-down buttons (fmt 0x" + item.format.toString(16) + ") are not implemented");
        }
        if (mask & HDI_LPARAM) item.param = data.getInt32(at + 24, true);
        if (mask & HDI_IMAGE) item.image = data.getInt32(at + 28, true);
        if (mask & HDI_STATE) item.state = data.getUint32(at + 44, true);
        return { item, order: mask & HDI_ORDER ? data.getInt32(at + 32, true) : undefined };
    }
    function writeItem(hwnd, at, index) {
        const header = headerOf(hwnd), item = header.items[index], data = view(), mask = data.getUint32(at, true);
        if (mask & HDI_WIDTH) data.setInt32(at + 4, item.width, true);
        if (mask & HDI_TEXT) {
            const buffer = data.getUint32(at + 8, true), capacity = data.getInt32(at + 16, true);
            if (buffer && capacity > 0) writeString(buffer, textOf(hwnd, index).slice(0, capacity - 1));
        }
        if (mask & HDI_BITMAP) view().setUint32(at + 12, item.bitmap, true);
        if (mask & HDI_FORMAT) view().setInt32(at + 20, item.format, true);
        if (mask & HDI_LPARAM) view().setInt32(at + 24, item.param, true);
        if (mask & HDI_IMAGE) view().setInt32(at + 28, imageOf(hwnd, index), true);
        if (mask & HDI_ORDER) view().setInt32(at + 32, header.order.indexOf(index), true);
        if (mask & HDI_STATE) view().setUint32(at + 44, item.state, true);
    }

    // NMHEADERW: NMHDR, iItem, iButton, pitem (an HDITEMW with the given width or order, or NULL).
    function notify(hwnd, code, index, fields) {
        const parent = parentOf(hwnd);
        if (!parent) return 0;
        return withFrame(frame => {
            for (let i = 0; i < 96; i += 4) view().setInt32(frame + i, 0, true);
            [hwnd, idOf(hwnd), code, index, 0].forEach((v, i) => view().setInt32(frame + 4 * i, v, true));
            if (fields) {
                view().setUint32(frame + 20, frame + 32, true);
                if (fields.width !== undefined) { view().setUint32(frame + 32, HDI_WIDTH, true); view().setInt32(frame + 36, fields.width, true); }
                if (fields.order !== undefined) { view().setUint32(frame + 32, HDI_ORDER, true); view().setInt32(frame + 64, fields.order, true); }
            }
            return send(parent, WM_NOTIFY, idOf(hwnd), frame);
        });
    }
    // HDN_GETDISPINFOW (NMHDDISPINFOW: NMHDR, iItem, mask, pszText, cchTextMax, iImage, lParam) for a callback
    // text or image; HDI_DI_SETITEM keeps the answer.
    function displayInfo(hwnd, index, mask) {
        const header = headerOf(hwnd), item = header.items[index], parent = parentOf(hwnd);
        if (!parent) return { text: "", image: -1 };
        return withFrame(frame => {
            const buffer = frame + 64, capacity = 260;
            [hwnd, idOf(hwnd), HDN_GETDISPINFOW, index, mask, buffer, capacity, I_IMAGECALLBACK, item.param].forEach((v, i) => view().setInt32(frame + 4 * i, v, true));
            view().setUint16(buffer, 0, true);
            send(parent, WM_NOTIFY, idOf(hwnd), frame);
            const pointer = view().getUint32(frame + 20, true);
            const answer = { text: pointer && pointer !== LPSTR_TEXTCALLBACK ? readText(pointer, pointer === buffer ? capacity - 1 : Infinity) : "",
                image: view().getInt32(frame + 28, true) };
            if (view().getUint32(frame + 16, true) & HDI_DI_SETITEM) {
                if (mask & HDI_TEXT) item.text = answer.text;
                if (mask & HDI_IMAGE) item.image = answer.image;
            }
            return answer;
        });
    }
    const textOf = (hwnd, index) => { const item = headerOf(hwnd).items[index]; return item.text === CALLBACK ? displayInfo(hwnd, index, HDI_TEXT).text : item.text; };
    const imageOf = (hwnd, index) => { const item = headerOf(hwnd).items[index]; return item.image === I_IMAGECALLBACK ? displayInfo(hwnd, index, HDI_IMAGE).image : item.image; };

    // Each item's [left, right] in display order, by item index.
    function spans(hwnd) {
        const header = headerOf(hwnd), result = new Array(header.items.length);
        let x = 0;
        for (const index of header.order) { result[index] = [x, x + Math.max(0, header.items[index].width)]; x = result[index][1]; }
        return result;
    }
    function height(hwnd) {
        const header = headerOf(hwnd);
        if (style(hwnd) & HDS_HIDDEN) return 0;
        return withFrame(frame => {
            let textHeight = 16;
            if (header.font) {
                const dc = call("gdi32!CreateCompatibleDC", 0);
                try { call("gdi32!SelectObject", dc, header.font); call("gdi32!GetTextMetricsW", dc, frame); textHeight = view().getInt32(frame, true); }
                finally { call("gdi32!DeleteDC", dc); }
            }
            let themed = 0;
            const theme = call("uxtheme!OpenThemeData", hwnd, writeString(frame + 64, "Header"));
            if (theme) {
                try { if (call("uxtheme!GetThemePartSize", theme, 0, HP_HEADERITEM, HIS_NORMAL, 0, 1, frame + 32) === 0) themed = view().getInt32(frame + 36, true); }
                finally { call("uxtheme!CloseThemeData", theme); }
            }
            return Math.max(textHeight + 6, themed);
        });
    }
    function hitTest(hwnd, x, y) {
        const header = headerOf(hwnd), [width, h] = clientSize(hwnd), all = spans(hwnd);
        if (y < 0 || y >= h || x < 0) return { index: -1, flags: HHT.NOWHERE };
        // Dividers first, the last item's right edge included, from the right so that a zero-width item's
        // divider is the one dragged; HDF_FIXEDWIDTH items have none.
        for (let k = header.order.length - 1; k >= 0; k--) {
            const index = header.order[k], right = all[index][1];
            if (header.items[index].format & HDF_FIXEDWIDTH) continue;
            if (Math.abs(x - right) <= dividerZone && (x >= right - dividerZone)) return { index, flags: HHT.ONDIVIDER };
        }
        const index = all.findIndex(span => span && x >= span[0] && x < span[1]);
        if (index >= 0) return { index, flags: HHT.ONHEADER };
        return { index: -1, flags: x >= width ? HHT.TORIGHT : HHT.NOWHERE };
    }
    // The drop position of a drag at x: the display position before which the item would land (0 .. count).
    function dropPosition(hwnd, x) {
        const header = headerOf(hwnd), all = spans(hwnd);
        for (let k = 0; k < header.order.length; k++) {
            const [left, right] = all[header.order[k]];
            if (x < (left + right) / 2) return k;
        }
        return header.order.length;
    }

    // ------------------------------------------------------------------ painting
    function textWidth(hdc, frame, text) {
        if (!text) return 0;
        call("gdi32!GetTextExtentPoint32W", hdc, writeString(frame + 200, text), text.length, frame + 96);
        return view().getInt32(frame + 96, true);
    }
    function bitmapSize(frame, bitmap) {
        // BITMAP: bmType, bmWidth, bmHeight, ...
        if (!bitmap || !call("gdi32!GetObjectW", bitmap, 24, frame + 128)) return [0, 0];
        return [view().getInt32(frame + 132, true), view().getInt32(frame + 136, true)];
    }
    // An item's image, bitmap and text inside [left, right) (see the header comment for the placement);
    // `shift` moves a pressed classic item's content one pixel down and right.
    function drawContent(hwnd, hdc, frame, index, [left, top, right, bottom], shift, reserve = 0) {
        const header = headerOf(hwnd), item = header.items[index], format = item.format;
        const text = textOf(hwnd, index), h = bottom - top;
        let imageWidth = 0, imageHeight = 0, image = -1;
        if ((format & HDF_IMAGE) && header.imageList) {
            image = imageOf(hwnd, index);
            if (image >= 0 && call("comctl32!ImageList_GetIconSize", header.imageList, frame + 112, frame + 116))
                [imageWidth, imageHeight] = [view().getInt32(frame + 112, true), view().getInt32(frame + 116, true)];
        }
        const [bitmapWidth, bitmapHeight] = format & HDF_BITMAP ? bitmapSize(frame, item.bitmap) : [0, 0];
        const parts = [];
        const graphics = [];
        if (imageWidth) graphics.push({ kind: "image", width: imageWidth });
        if (bitmapWidth) graphics.push({ kind: "bitmap", width: bitmapWidth });
        const textPart = { kind: "text", width: textWidth(hdc, frame, text) };
        if (format & HDF_BITMAP_ON_RIGHT) parts.push(textPart, ...graphics); else parts.push(...graphics, textPart);
        const shown = parts.filter(part => part.width > 0 || part.kind === "text");
        const room = right - left - 2 * textMargin - reserve;
        const gaps = textMargin * Math.max(0, shown.filter(p => p.width > 0).length - 1);
        const needed = shown.reduce((sum, part) => sum + part.width, 0) + gaps;
        // Short of room, the text gives way (ellipsized); images and bitmaps keep their size.
        if (needed > room) textPart.width = Math.max(0, textPart.width - (needed - room));
        const total = Math.min(room, needed);
        const align = format & HDF_JUSTIFYMASK;
        let x = align === HDF_CENTER ? left + textMargin + Math.floor((room - total) / 2) : align === HDF_RIGHT ? right - textMargin - reserve - total : left + textMargin;
        let textRight = x;
        for (const part of shown) {
            if (part.width <= 0 && part.kind !== "text") continue;
            if (part.kind === "image")
                call("comctl32!ImageList_DrawEx", header.imageList, image, hdc, x + shift, top + Math.floor((h - imageHeight) / 2) + shift, 0, 0, 0xff000000, 0xff000000, ILD_TRANSPARENT);
            else if (part.kind === "bitmap") {
                const dc = call("gdi32!CreateCompatibleDC", hdc), old = call("gdi32!SelectObject", dc, item.bitmap);
                const y = top + Math.floor((h - bitmapHeight) / 2) + shift;
                call("gdi32!BitBlt", hdc, x + shift, Math.max(top, y), Math.min(part.width, right - x), Math.min(bitmapHeight, h), dc, 0, Math.max(0, top - y), SRCCOPY);
                call("gdi32!SelectObject", dc, old);
                call("gdi32!DeleteDC", dc);
            } else {
                if (text && part.width > 0)
                    call("user32!DrawTextW", hdc, writeString(frame + 200, text), text.length,
                        writeRect(frame + 32, [x + shift, top + shift, x + part.width + shift, bottom + shift]), DT_VCENTER | DT_SINGLELINE | DT_NOPREFIX | DT_END_ELLIPSIS);
                textRight = x + part.width;
            }
            x += part.width + (part.width > 0 ? textMargin : 0);
        }
        return { textRight };
    }
    // NM_CUSTOMDRAW with an NMCUSTOMDRAW: NMHDR, dwDrawStage, hdc, rc, dwItemSpec, uItemState, lItemlParam.
    function customDraw(hwnd, hdc, stage, rect, index = 0, itemState = 0, param = 0) {
        const parent = parentOf(hwnd);
        if (!parent) return 0;
        return withFrame(frame => {
            [hwnd, idOf(hwnd), NM_CUSTOMDRAW, stage, hdc, ...rect, index, itemState, param].forEach((v, i) => view().setInt32(frame + 4 * i, v, true));
            return send(parent, WM_NOTIFY, idOf(hwnd), frame);
        });
    }
    // WM_DRAWITEM for an HDF_OWNERDRAW item (DRAWITEMSTRUCT: CtlType, CtlID, itemID, itemAction, itemState,
    // hwndItem, hDC, rcItem, itemData).
    function ownerDraw(hwnd, hdc, index, rect) {
        const header = headerOf(hwnd), parent = parentOf(hwnd);
        if (!parent) return;
        withFrame(frame => {
            [ODT_HEADER, idOf(hwnd), index, ODA_DRAWENTIRE, index === header.pressed ? ODS_SELECTED : 0, hwnd, hdc, ...rect, header.items[index].param]
                .forEach((v, i) => view().setInt32(frame + 4 * i, v, true));
            send(parent, WM_DRAWITEM, idOf(hwnd), frame);
        });
    }

    // Visual styles off: comctl32 v5's header, the documented classic look with Wine's geometry (header.c
    // HEADER_DrawItem, HEADER_Refresh; TO RECORD against a Windows oracle):
    //   - HDS_BUTTONS: each item a raised button, DrawEdge(EDGE_RAISED, BF_RECT | BF_SOFT | BF_MIDDLE);
    //     pressed, a flat one, DrawEdge(BDR_RAISEDOUTER, BF_RECT | BF_FLAT | BF_MIDDLE), its content one pixel
    //     down and right. The space after the last item is the same raised edge without its right side.
    //   - Without HDS_BUTTONS: COLOR_BTNFACE with an etched edge, DrawEdge(EDGE_ETCHED, BF_BOTTOM | BF_RIGHT);
    //     the space after the last item has the etched bottom only.
    //   - Content as the themed path places it, the text in COLOR_BTNTEXT (COLOR_GRAYTEXT disabled). No hot look.
    //   - HDF_SORTUP / HDF_SORTDOWN: a triangle 7 pixels wide and 4 tall in COLOR_BTNSHADOW, pointing up or down,
    //     a margin after the content, which gives up that room (TO RECORD: comctl32 v5's arrow is a 3-D outline).
    function drawItemClassic(hwnd, hdc, frame, index, rect, buttons) {
        const header = headerOf(hwnd), item = header.items[index], [left, , right, h] = rect;
        const face = call("user32!GetSysColorBrush", COLOR_BTNFACE);
        const pressed = buttons && index === header.pressed && !header.drag;
        if (!buttons) {
            call("user32!FillRect", hdc, writeRect(frame, rect), face);
            call("user32!DrawEdge", hdc, writeRect(frame, rect), EDGE_ETCHED, BF_BOTTOM | BF_RIGHT);
        } else if (pressed) call("user32!DrawEdge", hdc, writeRect(frame, rect), BDR_RAISEDOUTER, BF_RECT | BF_FLAT | BF_MIDDLE);
        else call("user32!DrawEdge", hdc, writeRect(frame, rect), EDGE_RAISED, BF_RECT | BF_SOFT | BF_MIDDLE);
        if (item.format & HDF_OWNERDRAW) { ownerDraw(hwnd, hdc, index, rect); return; }
        const sorted = (item.format & (HDF_SORTUP | HDF_SORTDOWN)) !== 0;
        // The arrow's room (its width and a margin) comes off the content's right.
        const { textRight } = drawContent(hwnd, hdc, frame, index, rect, pressed ? 1 : 0, sorted ? 7 + textMargin : 0);
        if (sorted) {
            const arrowLeft = Math.min(right - textMargin - 7, textRight + textMargin), up = (item.format & HDF_SORTUP) !== 0;
            if (arrowLeft >= left + textMargin) {
                const brush = call("user32!GetSysColorBrush", COLOR_BTNSHADOW), top = Math.floor((h - 4) / 2);
                for (let row = 0; row < 4; row++) {
                    const inset = up ? 3 - row : row;
                    call("user32!FillRect", hdc, writeRect(frame + 16, [arrowLeft + inset, top + row, arrowLeft + 7 - inset, top + row + 1]), brush);
                }
            }
        }
    }
    function drawItemThemed(hwnd, hdc, frame, theme, index, rect) {
        const header = headerOf(hwnd), item = header.items[index], [left, , right] = rect;
        const sorted = (item.format & (HDF_SORTUP | HDF_SORTDOWN)) !== 0;
        const stateId = index === header.pressed ? HIS_PRESSED : index === header.hot ? HIS_HOT : HIS_NORMAL;
        call("uxtheme!DrawThemeBackground", theme, hdc, HP_HEADERITEM, sorted ? stateId + HIS_SORTEDNORMAL - 1 : stateId, writeRect(frame, rect), 0);
        if (sorted) {
            call("uxtheme!GetThemePartSize", theme, hdc, HP_HEADERSORTARROW, HSAS_SORTEDUP, 0, 1, frame + 96);
            const [aw, ah] = [view().getInt32(frame + 96, true), view().getInt32(frame + 100, true)];
            const ax = left + Math.trunc((right - left - aw) / 2);
            call("uxtheme!DrawThemeBackground", theme, hdc, HP_HEADERSORTARROW, item.format & HDF_SORTUP ? HSAS_SORTEDUP : HSAS_SORTEDDOWN,
                writeRect(frame, [ax, 0, ax + aw, ah]), 0);
        }
        if (item.format & HDF_OWNERDRAW) { ownerDraw(hwnd, hdc, index, rect); return; }
        drawContent(hwnd, hdc, frame, index, rect, 0);
    }

    function paint(hwnd, hdc) {
        const header = headerOf(hwnd), [width, h] = clientSize(hwnd), all = spans(hwnd);
        const enabled = windows.isWindowEnabled(hwnd), buttons = (style(hwnd) & HDS_BUTTONS) !== 0;
        withFrame(frame => {
            const theme = call("uxtheme!OpenThemeData", hwnd, writeString(frame + 160, "Header"));
            const saved = call("gdi32!SaveDC", hdc);
            try {
                if (header.font) call("gdi32!SelectObject", hdc, header.font);
                call("gdi32!SetBkMode", hdc, TRANSPARENT);
                const textColor = call("user32!GetSysColor", !enabled ? COLOR_GRAYTEXT : theme ? COLOR_WINDOWTEXT : COLOR_BTNTEXT);
                call("gdi32!SetTextColor", hdc, textColor);
                const pre = customDraw(hwnd, hdc, CDDS_PREPAINT, [0, 0, width, h]);
                let end = 0;
                const drawOne = (index, rect) => {
                    const item = header.items[index];
                    let result = 0;
                    const save = call("gdi32!SaveDC", hdc);
                    try {
                        if (pre & CDRF_NOTIFYITEMDRAW) {
                            result = customDraw(hwnd, hdc, CDDS_ITEMPREPAINT, rect, index,
                                (index === header.pressed ? CDIS_SELECTED : 0) | (index === header.hot ? CDIS_HOT : 0), item.param);
                            if (result & CDRF_SKIPDEFAULT) return;
                        }
                        if (theme) drawItemThemed(hwnd, hdc, frame, theme, index, rect);
                        else drawItemClassic(hwnd, hdc, frame, index, rect, buttons);
                    } finally {
                        call("gdi32!RestoreDC", hdc, save);
                    }
                    if (result & CDRF_NOTIFYPOSTPAINT) customDraw(hwnd, hdc, CDDS_ITEMPOSTPAINT, rect, index, 0, item.param);
                };
                for (const index of header.order) {
                    const [left, right] = all[index];
                    end = right;
                    if (right <= left || (header.drag && header.drag.index === index)) continue;
                    drawOne(index, [left, 0, right, h]);
                }
                if (end < width) {
                    const rest = [end, 0, width, h];
                    if (theme) call("uxtheme!DrawThemeBackground", theme, hdc, HP_HEADERITEM, HIS_NORMAL, writeRect(frame, rest), 0);
                    else if (buttons) call("user32!DrawEdge", hdc, writeRect(frame, rest), EDGE_RAISED, BF_LEFT | BF_TOP | BF_BOTTOM | BF_SOFT | BF_MIDDLE);
                    else {
                        call("user32!FillRect", hdc, writeRect(frame, rest), call("user32!GetSysColorBrush", COLOR_BTNFACE));
                        call("user32!DrawEdge", hdc, writeRect(frame, rest), EDGE_ETCHED, BF_BOTTOM);
                    }
                }
                if (header.drag) {
                    // The dragged item where the pointer holds it, and the divider where it would land.
                    const { index, x, offset } = header.drag, item = header.items[index], left = x - offset;
                    drawOne(index, [left, 0, left + Math.max(0, item.width), h]);
                    const position = dropPosition(hwnd, x), at = position < header.order.length ? all[header.order[position]][0] : end;
                    call("user32!FillRect", hdc, writeRect(frame, [Math.max(0, at - 1), 0, at + 1, h]), call("user32!GetSysColorBrush", COLOR_HIGHLIGHT));
                }
                else if (header.hotDivider >= 0 && header.hotDivider <= header.order.length) {
                    // HDM_SETHOTDIVIDER's divider (an application's own drag).
                    const at = header.hotDivider < header.order.length ? all[header.order[header.hotDivider]][0] : end;
                    call("user32!FillRect", hdc, writeRect(frame, [Math.max(0, at - 1), 0, at + 1, h]), call("user32!GetSysColorBrush", COLOR_HIGHLIGHT));
                }
                if (pre & CDRF_NOTIFYPOSTPAINT) customDraw(hwnd, hdc, CDDS_POSTPAINT, [0, 0, width, h]);
            } finally {
                call("gdi32!RestoreDC", hdc, saved);
                if (theme) call("uxtheme!CloseThemeData", theme);
            }
        });
    }

    function setWidth(hwnd, index, width) {
        const header = headerOf(hwnd), item = header.items[index];
        width = Math.max(0, width);
        if (item.width === width) return;
        if (notify(hwnd, HDN_ITEMCHANGINGW, index, { width })) return;
        item.width = width;
        invalidate(hwnd);
        notify(hwnd, HDN_ITEMCHANGEDW, index, { width });
    }
    // Moves item `index` to display position `order` (0 .. count - 1).
    function moveToOrder(hwnd, index, order) {
        const header = headerOf(hwnd);
        header.order = header.order.filter(i => i !== index);
        header.order.splice(Math.min(Math.max(order, 0), header.order.length), 0, index);
    }
    function endDrag(hwnd, x) {
        const header = headerOf(hwnd), { index } = header.drag;
        header.drag = null;
        const from = header.order.indexOf(index), position = dropPosition(hwnd, x);
        const order = position > from ? position - 1 : position;
        if (!notify(hwnd, HDN_ENDDRAG, index, { order }) && headerOf(hwnd).items[index]) {
            moveToOrder(hwnd, index, order);
            const parent = parentOf(hwnd);
            if (parent && windows.isWindowVisible(parent)) windows.invalidateShownWindow(parent);
        }
        invalidate(hwnd);
    }

    function procedure(hwnd, message, wparam, lparam) {
        hwnd >>>= 0;
        const header = headerOf(hwnd);
        switch (message) {
            case WM_ERASEBKGND: return 1;
            case WM_PAINT: return paintWindow(hwnd, hdc => paint(hwnd, hdc));
            case WM_PRINTCLIENT: paint(hwnd, wparam); return 0;
            case WM_SIZE: case WM_ENABLE: invalidate(hwnd); break;
            case WM_SETFONT: header.font = wparam >>> 0; if (lparam) invalidate(hwnd); return 0;
            case WM_GETFONT: return header.font;
            case WM_NCDESTROY: headers.delete(hwnd); break;
            case WM_SETCURSOR: {
                const point = withFrame(frame => { call("user32!GetCursorPos", frame); call("user32!ScreenToClient", hwnd, frame); return [view().getInt32(frame, true), view().getInt32(frame + 4, true)]; });
                if (header.track || (!header.drag && hitTest(hwnd, point[0], point[1]).flags & HHT.ONDIVIDER)) { call("user32!SetCursor", sizeCursor); return 1; }
                break;
            }
            case WM_MOUSEMOVE: {
                const x = lparam << 16 >> 16, y = lparam >> 16;
                if (header.track) {
                    const { index, start, width } = header.track;
                    notify(hwnd, HDN_TRACKW, index, { width: Math.max(0, width + x - start) });
                    setWidth(hwnd, index, width + x - start);
                    return 0;
                }
                if (header.drag) { header.drag.x = x; invalidate(hwnd); return 0; }
                if (header.press && (style(hwnd) & HDS_DRAGDROP) && Math.abs(x - header.press.x) > call("user32!GetSystemMetrics", SM_CXDRAG)) {
                    const { index } = header.press;
                    header.press = null;
                    if (!notify(hwnd, HDN_BEGINDRAG, index) && header.items[index]) {
                        header.drag = { index, x, offset: x - spans(hwnd)[index][0] };
                        invalidate(hwnd);
                    }
                    return 0;
                }
                const { index, flags } = hitTest(hwnd, x, y);
                const hot = flags & HHT.ONHEADER ? index : -1;
                if (hot !== header.hot) {
                    header.hot = hot;
                    invalidate(hwnd);
                    withFrame(frame => { [16, 0x2, hwnd, 0].forEach((v, i) => view().setInt32(frame + 4 * i, v, true)); call("user32!TrackMouseEvent", frame); });
                }
                return 0;
            }
            case WM_MOUSELEAVE: if (header.hot !== -1) { header.hot = -1; invalidate(hwnd); } return 0;
            case WM_LBUTTONDOWN: case WM_LBUTTONDBLCLK: {
                const x = lparam << 16 >> 16, { index, flags } = hitTest(hwnd, x, lparam >> 16);
                if (flags & HHT.ONDIVIDER) {
                    if (message === WM_LBUTTONDBLCLK) { notify(hwnd, HDN_DIVIDERDBLCLICKW, index); return 0; }
                    if (notify(hwnd, HDN_BEGINTRACKW, index, { width: header.items[index].width })) return 0;
                    header.track = { index, start: x, width: header.items[index].width };
                    call("user32!SetCapture", hwnd);
                    return 0;
                }
                if ((flags & HHT.ONHEADER) && (style(hwnd) & (HDS_BUTTONS | HDS_DRAGDROP))) {
                    if (style(hwnd) & HDS_BUTTONS) header.pressed = index;
                    header.press = { index, x };
                    call("user32!SetCapture", hwnd);
                    invalidate(hwnd);
                }
                return 0;
            }
            case WM_LBUTTONUP: {
                const x = lparam << 16 >> 16;
                if (header.track) {
                    const { index } = header.track;
                    header.track = null;
                    call("user32!ReleaseCapture");
                    notify(hwnd, HDN_ENDTRACKW, index, { width: header.items[index].width });
                    return 0;
                }
                if (header.drag) {
                    header.pressed = -1;
                    header.press = null;
                    endDrag(hwnd, x);
                    call("user32!ReleaseCapture");
                    return 0;
                }
                header.press = null;
                if (header.pressed >= 0) {
                    const pressed = header.pressed, { index, flags } = hitTest(hwnd, x, lparam >> 16);
                    header.pressed = -1;
                    call("user32!ReleaseCapture");
                    invalidate(hwnd);
                    if ((flags & HHT.ONHEADER) && index === pressed) notify(hwnd, HDN_ITEMCLICKW, index);
                } else if (call("user32!GetCapture") === hwnd) call("user32!ReleaseCapture");
                return 0;
            }
            case WM_CAPTURECHANGED:
                if (header.track || header.pressed >= 0 || header.drag || header.press) {
                    header.track = null; header.pressed = -1; header.drag = null; header.press = null; invalidate(hwnd);
                }
                return 0;

            case HDM.GETITEMCOUNT: return header.items.length;
            case HDM.INSERTITEMW: {
                const index = Math.min(Math.max(wparam | 0, 0), header.items.length);
                const { item, order } = readItem(lparam >>> 0, { width: 0, text: "", format: 0, param: 0, state: 0, image: 0, bitmap: 0 });
                header.items.splice(index, 0, item);
                header.order = header.order.map(i => i >= index ? i + 1 : i);
                header.order.splice(order === undefined ? header.order.length : Math.min(Math.max(order, 0), header.order.length), 0, index);
                invalidate(hwnd);
                return index;
            }
            case HDM.DELETEITEM: {
                const index = wparam | 0;
                if (index < 0 || index >= header.items.length) return 0;
                header.items.splice(index, 1);
                header.order = header.order.filter(i => i !== index).map(i => i > index ? i - 1 : i);
                if (header.hot >= header.items.length) header.hot = -1;
                header.drag = null; header.press = null;
                invalidate(hwnd);
                return 1;
            }
            case HDM.GETITEMW: { const index = wparam | 0; if (!header.items[index]) return 0; writeItem(hwnd, lparam >>> 0, index); return 1; }
            case HDM.SETITEMW: {
                const index = wparam | 0, item = header.items[index];
                if (!item) return 0;
                const before = item.width;
                const { order } = readItem(lparam >>> 0, item);
                if (order !== undefined) moveToOrder(hwnd, index, order);
                invalidate(hwnd);
                // HDM_SETITEM's width change notifies as a drag does (HDN_ITEMCHANGING / HDN_ITEMCHANGED).
                if (item.width !== before) { const width = item.width; item.width = before; setWidth(hwnd, index, width); }
                return 1;
            }
            case HDM.LAYOUT: {
                // HDLAYOUT: prc (RECT*), pwpos (WINDOWPOS*).
                const rect = view().getUint32(lparam >>> 0, true), position = view().getUint32((lparam >>> 0) + 4, true);
                const [l, t, r] = [0, 4, 8].map(o => view().getInt32(rect + o, true)), h = height(hwnd);
                [hwnd, 0, l, t, r - l, h, 0].forEach((v, i) => view().setInt32(position + 4 * i, v, true));
                view().setInt32(rect + 4, t + h, true);
                return 1;
            }
            case HDM.HITTEST: {
                const at = lparam >>> 0, { index, flags } = hitTest(hwnd, view().getInt32(at, true), view().getInt32(at + 4, true));
                view().setUint32(at + 8, flags, true);
                view().setInt32(at + 12, index, true);
                return index;
            }
            case HDM.GETITEMRECT: {
                const span = spans(hwnd)[wparam | 0];
                if (!span) return 0;
                writeRect(lparam >>> 0, [span[0], 0, span[1], clientSize(hwnd)[1]]);
                return 1;
            }
            case HDM.SETIMAGELIST: {
                if ((wparam | 0) !== 0) throw failHeader("the state image list (HDSIL_STATE, check boxes) is not implemented");
                const previous = header.imageList; header.imageList = lparam >>> 0; invalidate(hwnd); return previous;
            }
            case HDM.GETIMAGELIST: return (wparam | 0) === 0 ? header.imageList : 0;
            case HDM.ORDERTOINDEX: return header.order[wparam | 0] ?? (wparam | 0);
            case HDM.GETORDERARRAY: {
                if ((wparam | 0) < header.items.length) return 0;
                header.order.forEach((index, i) => view().setInt32((lparam >>> 0) + 4 * i, index, true));
                return 1;
            }
            case HDM.SETORDERARRAY: {
                if ((wparam | 0) !== header.items.length) return 0;
                header.order = Array.from({ length: wparam | 0 }, (_, i) => view().getInt32((lparam >>> 0) + 4 * i, true));
                invalidate(hwnd);
                return 1;
            }
            case HDM.SETHOTDIVIDER: {
                // wParam TRUE: lParam is a point (client coordinates) whose drop position is shown; FALSE: a
                // divider index. -1 hides it. Returns the divider index.
                const divider = wparam ? dropPosition(hwnd, lparam << 16 >> 16) : lparam | 0;
                header.hotDivider = divider;
                invalidate(hwnd);
                return divider;
            }
            case HDM.GETBITMAPMARGIN: return textMargin;
            case CCM_SETUNICODEFORMAT: case CCM_GETUNICODEFORMAT: return 1;
            case CCM_SETVERSION: case CCM_GETVERSION: return 6;
        }
        if (message >= 0x1200 && message < 0x1220) throw failHeader("HDM message 0x" + message.toString(16) + " is not implemented");
        return defWindowProc(hwnd, message, wparam, lparam);
    }

    function checkStyle(hwnd) {
        if (style(hwnd) & (HDS_FILTERBAR | HDS_CHECKBOXES)) throw failHeader("HDS_FILTERBAR and HDS_CHECKBOXES are not implemented");
    }

    // Class fields (Wine's, TO RECORD): CS_GLOBALCLASS | CS_DBLCLKS, one pointer of window extra bytes, the arrow cursor.
    return { name: "SysHeader32", style: 0x4000 | 0x0008, extraBytes: 4, cursor,
        procedure: (hwnd, message, wparam, lparam) => { if (message === 0x0001) checkStyle(hwnd); return procedure(hwnd, message, wparam, lparam); } };
}
