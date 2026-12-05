// Win32Web: comctl32's image lists (HIMAGELIST), as WinForms' ImageList and the controls that draw from one use
// them: ImageList_Create, _Add, _AddMasked, _Replace, _ReplaceIcon, _Remove, _GetImageCount, _GetIconSize, _GetImageInfo,
// _SetBkColor, _Draw, _DrawEx, _Duplicate and _Destroy.
//
// Documented behaviour (Microsoft's image list reference) with Wine's imagelist.c; not yet recorded against a
// Windows oracle (TO RECORD):
//   - A list holds images of one size (cx x cy). ImageList_Add cuts a bitmap wider than cx into as many images as
//     fit; a 32-bit list keeps a bitmap's alpha channel when any pixel has one, and otherwise uses the mask (a set
//     mask bit is transparent; with ILC_MASK and no mask bitmap the images are opaque).
//   - The list's own bitmap (ImageList_GetImageInfo's hbmImage) lays the images out four to a row, comctl32 v6's
//     tiling; rcImage is the image's cell in it.
//   - Drawing: an image with alpha is blended over the destination (its colours premultiplied as
//     floor(c x a / 255), as the icon host does); a masked image leaves its transparent pixels alone with
//     ILD_TRANSPARENT or a CLR_NONE background, and fills them with the background colour otherwise; an image
//     without a mask is copied. dx and dy (0 for the whole image) crop it from its top left.
//   - ILD_BLEND25 / ILD_BLEND50 (ILD_FOCUS / ILD_SELECTED, a list view's selected icons): the image's colours
//     mixed 25% / 50% with the blend colour rgbFg (CLR_DEFAULT: COLOR_HIGHLIGHT), as documented; with a CLR_NONE
//     blend colour the image is that much transparent over the destination instead. Windows' exact rounding is
//     not recorded (TO RECORD); this mixes as round(c x (1 - f) + fg x f) on the unpremultiplied colour.
// Not implemented, so diagnosed: colour depths other than 24 and 32 bits, overlay images, ILD_MASK,
// ILD_SCALE / ILD_DPISCALE, icons of another size than the list's, and the stream form (ImageList_Read /
// _Write / _WriteEx, which designer-made ImageLists load from resources).

const ILC_MASK = 0x1, ILC_COLORMASK = 0xfe, ILC_COLOR24 = 0x18, ILC_COLOR32 = 0x20, ILC_MIRROR = 0x2000, ILC_PERITEMMIRROR = 0x8000;
const ILD_TRANSPARENT = 0x1, ILD_BLEND25 = 0x2, ILD_BLEND50 = 0x4, ILD_MASK = 0x10, ILD_IMAGE = 0x20, ILD_OVERLAYMASK = 0xf00,
    ILD_PRESERVEALPHA = 0x1000, ILD_SCALE = 0x2000, ILD_DPISCALE = 0x4000, ILD_ASYNC = 0x8000;
const CLR_NONE = 0xffffffff, CLR_DEFAULT = 0xff000000;
const tiles = 4;

export function createImageListHost({ gdi, iconImage }) {
    const lists = new Map();
    let nextHandle = 0x7f100000;
    const failList = (entry, problem) => Error("StandardWasm comctl32!" + entry + ": " + problem);
    const listOf = handle => lists.get(handle >>> 0);
    const view = (state, entry, address, length) => {
        if (!(state.memory instanceof WebAssembly.Memory)) throw failList(entry, "needs state.memory");
        if ((address >>> 0) === 0 || (address >>> 0) + length > state.memory.buffer.byteLength) throw failList(entry, "an invalid pointer");
        return new DataView(state.memory.buffer, address >>> 0, length);
    };
    const changed = list => { if (list.strip) { gdi.registry["gdi32!DeleteObject"]({}, list.strip); list.strip = 0; } };

    // A bitmap's pixels as 0xAARRGGBB words, rows top-down (a 1-bpp bitmap's set bits as 1 in its mask form).
    function pixelsOf(entry, handle) {
        const bitmap = gdi.bitmapPixels(handle >>> 0);
        if (!bitmap) throw failList(entry, "0x" + (handle >>> 0).toString(16) + " is not a bitmap");
        if (bitmap.bitsPerPixel === 1) {
            const stride = Math.ceil(bitmap.width / 16) * 2, bits = new Uint32Array(bitmap.width * bitmap.height);
            for (let y = 0; y < bitmap.height; y++) for (let x = 0; x < bitmap.width; x++)
                bits[y * bitmap.width + x] = (bitmap.rows[y * stride + (x >> 3)] >> (7 - (x & 7))) & 1 ? 0x00ffffff : 0;
            return { width: bitmap.width, height: bitmap.height, pixels: bits };
        }
        return { width: bitmap.width, height: bitmap.height, pixels: bitmap.surface.read(0, 0, bitmap.width, bitmap.height) };
    }
    // The images cut from a bitmap (and its mask): one per cx columns.
    function cut(entry, list, imageHandle, maskHandle) {
        const image = pixelsOf(entry, imageHandle), mask = maskHandle >>> 0 ? pixelsOf(entry, maskHandle) : null;
        const count = Math.floor(image.width / list.cx);
        if (count < 1 || image.height < list.cy) return [];
        const alpha = list.depth === 32 && image.pixels.some(p => p >>> 24 !== 0);
        const images = [];
        for (let k = 0; k < count; k++) {
            const pixels = new Uint32Array(list.cx * list.cy), bits = mask && !alpha ? new Uint8Array(list.cx * list.cy) : null;
            for (let y = 0; y < list.cy; y++) for (let x = 0; x < list.cx; x++) {
                const source = y * image.width + k * list.cx + x;
                pixels[y * list.cx + x] = alpha ? image.pixels[source] >>> 0 : (0xff000000 | image.pixels[source]) >>> 0;
                if (bits) bits[y * list.cx + x] = (mask.pixels[y * mask.width + k * list.cx + x] & 0xffffff) ? 1 : 0;
            }
            images.push({ pixels, mask: bits, alpha });
        }
        return images;
    }
    function fromIcon(entry, list, iconHandle) {
        const icon = iconImage(iconHandle >>> 0);
        if (!icon) throw failList(entry, "0x" + (iconHandle >>> 0).toString(16) + " is not an icon");
        if (icon.width !== list.cx || icon.height !== list.cy)
            throw failList(entry, "a " + icon.width + "x" + icon.height + " icon in a " + list.cx + "x" + list.cy + " list (scaling it) is not implemented");
        const alpha = icon.alpha && list.depth === 32;
        return { pixels: Uint32Array.from(icon.pixels, p => alpha ? p >>> 0 : (0xff000000 | p) >>> 0), mask: alpha ? null : Uint8Array.from(icon.mask), alpha };
    }

    // The list's own bitmap: four images to a row (comctl32 v6's tiling), made on demand.
    function strip(list) {
        if (list.strip) return list.strip;
        const rows = Math.max(1, Math.ceil(list.images.length / tiles)), width = list.cx * tiles, height = list.cy * rows;
        const pixels = new Uint32Array(width * height);
        list.images.forEach((image, i) => {
            const ox = (i % tiles) * list.cx, oy = Math.floor(i / tiles) * list.cy;
            for (let y = 0; y < list.cy; y++) pixels.set(image.pixels.subarray(y * list.cx, (y + 1) * list.cx), (oy + y) * width + ox);
        });
        list.strip = gdi.createBitmapFromPixels(width, height, pixels);
        return list.strip;
    }

    // A pixel (0xAARRGGBB, straight alpha) premultiplied for gdi.composite.
    const premultiply = p => {
        const a = p >>> 24, pre = shift => Math.floor((p >>> shift & 0xff) * a / 255);
        return ((a << 24) | (pre(16) << 16) | (pre(8) << 8) | pre(0)) >>> 0;
    };
    // ILD_BLEND25 / ILD_BLEND50: a function from a straight pixel to the blended, premultiplied one, or null.
    function blendOf(entry, style, foreground) {
        if (!(style & (ILD_BLEND25 | ILD_BLEND50))) return null;
        const share = style & ILD_BLEND50 ? 0.5 : 0.25;
        if ((foreground >>> 0) === CLR_NONE)
            return p => premultiply(((Math.round((p >>> 24) * (1 - share)) << 24) | (p & 0xffffff)) >>> 0);
        let color = foreground >>> 0;
        if (color === CLR_DEFAULT) {
            const sysColor = gdi.registry["user32!GetSysColor"];
            if (!sysColor) throw failList(entry, "blending with CLR_DEFAULT needs user32!GetSysColor");
            color = sysColor({}, 13) >>> 0; // COLOR_HIGHLIGHT
        }
        const fg = [color & 0xff, (color >>> 8) & 0xff, (color >>> 16) & 0xff]; // COLORREF: R, G, B
        const mix = (c, f) => Math.round(c * (1 - share) + f * share);
        return p => premultiply(((p & 0xff000000) | (mix((p >>> 16) & 0xff, fg[0]) << 16) | (mix((p >>> 8) & 0xff, fg[1]) << 8) | mix(p & 0xff, fg[2])) >>> 0);
    }

    function draw(state, entry, handle, index, hdc, x, y, dx, dy, background, foreground, style) {
        const list = listOf(handle), image = list?.images[index];
        if (!image) return 0;
        if (style & ILD_OVERLAYMASK) throw failList(entry, "overlay images are not implemented");
        if (style & (ILD_MASK | ILD_SCALE | ILD_DPISCALE)) throw failList(entry, "ILD_MASK, ILD_SCALE and ILD_DPISCALE are not implemented");
        const width = (dx | 0) > 0 ? Math.min(dx | 0, list.cx) : list.cx, height = (dy | 0) > 0 ? Math.min(dy | 0, list.cy) : list.cy;
        const back = (background >>> 0) === CLR_DEFAULT ? list.background : background >>> 0;
        const transparent = (style & ILD_TRANSPARENT) !== 0 || back === CLR_NONE;
        const backPixel = (0xff000000 | ((back & 0xff) << 16) | (back & 0xff00) | ((back >>> 16) & 0xff)) >>> 0;
        const blend = blendOf(entry, style, foreground);
        const ok = gdi.composite(hdc, "comctl32!" + entry, [x, y, x + width, y + height], null, (px, py) => {
            const k = py * list.cx + px, p = image.pixels[k];
            if (image.alpha) {
                const a = p >>> 24;
                if (a === 0) return null;
                return blend ? blend(p) : premultiply(p);
            }
            if (image.mask && image.mask[k]) return transparent ? null : blend ? blend(backPixel) : backPixel;
            return blend ? blend(p) : p;
        });
        return ok ? 1 : 0;
    }

    const registry = {
        "comctl32!ImageList_Create": (state, cx, cy, flags, initial, grow) => {
            const depth = (flags & ILC_COLORMASK) === ILC_COLOR32 ? 32 : (flags & ILC_COLORMASK) === ILC_COLOR24 ? 24 : 0;
            if (!depth) throw failList("ImageList_Create", "colour depth flags 0x" + (flags & ILC_COLORMASK).toString(16) + " (other than ILC_COLOR24 / ILC_COLOR32) are not implemented");
            if (flags & (ILC_MIRROR | ILC_PERITEMMIRROR)) throw failList("ImageList_Create", "mirrored image lists are not implemented");
            if ((cx | 0) <= 0 || (cy | 0) <= 0) return 0;
            const handle = nextHandle++;
            lists.set(handle, { cx: cx | 0, cy: cy | 0, flags, depth, images: [], background: CLR_NONE, strip: 0 });
            return handle;
        },
        "comctl32!ImageList_Destroy": (state, handle) => {
            const list = listOf(handle);
            if (!list) return 0;
            changed(list);
            lists.delete(handle >>> 0);
            return 1;
        },
        "comctl32!ImageList_Duplicate": (state, handle) => {
            const list = listOf(handle);
            if (!list) return 0;
            const copy = nextHandle++;
            lists.set(copy, { ...list, images: list.images.map(image => ({ pixels: image.pixels.slice(), mask: image.mask?.slice() ?? null, alpha: image.alpha })), strip: 0 });
            return copy;
        },
        "comctl32!ImageList_GetImageCount": (state, handle) => listOf(handle)?.images.length ?? 0,
        "comctl32!ImageList_GetIconSize": (state, handle, cxOut, cyOut) => {
            const list = listOf(handle);
            if (!list || !(cxOut >>> 0) || !(cyOut >>> 0)) return 0;
            view(state, "ImageList_GetIconSize", cxOut, 4).setInt32(0, list.cx, true);
            view(state, "ImageList_GetIconSize", cyOut, 4).setInt32(0, list.cy, true);
            return 1;
        },
        "comctl32!ImageList_SetBkColor": (state, handle, color) => {
            const list = listOf(handle);
            if (!list) return CLR_NONE;
            const previous = list.background;
            list.background = color >>> 0;
            return previous | 0;
        },
        "comctl32!ImageList_Add": (state, handle, image, mask) => {
            const list = listOf(handle);
            if (!list || !(image >>> 0)) return -1;
            const added = cut("ImageList_Add", list, image, (list.flags & ILC_MASK) ? mask : 0);
            if (!added.length) return -1;
            const first = list.images.length;
            list.images.push(...added);
            changed(list);
            return first;
        },
        // ImageList_AddMasked: as ImageList_Add, the mask made from the pixels of colour crMask (CLR_DEFAULT: the
        // bitmap's top-left pixel's colour) when the list has ILC_MASK; the images are opaque otherwise.
        "comctl32!ImageList_AddMasked": (state, handle, image, maskColor) => {
            const list = listOf(handle);
            if (!list || !(image >>> 0)) return -1;
            const source = pixelsOf("ImageList_AddMasked", image);
            const key = (maskColor >>> 0) === CLR_DEFAULT ? source.pixels[0] & 0xffffff
                : ((maskColor & 0xff) << 16) | (maskColor & 0xff00) | ((maskColor >>> 16) & 0xff); // COLORREF to 0xRRGGBB
            const count = Math.floor(source.width / list.cx);
            if (count < 1 || source.height < list.cy) return -1;
            const first = list.images.length;
            for (let k = 0; k < count; k++) {
                const pixels = new Uint32Array(list.cx * list.cy), bits = list.flags & ILC_MASK ? new Uint8Array(list.cx * list.cy) : null;
                for (let y = 0; y < list.cy; y++) for (let x = 0; x < list.cx; x++) {
                    const p = source.pixels[y * source.width + k * list.cx + x] & 0xffffff;
                    pixels[y * list.cx + x] = (0xff000000 | p) >>> 0;
                    if (bits) bits[y * list.cx + x] = p === key ? 1 : 0;
                }
                list.images.push({ pixels, mask: bits, alpha: false });
            }
            changed(list);
            return first;
        },
        "comctl32!ImageList_Replace": (state, handle, index, image, mask) => {
            const list = listOf(handle);
            if (!list || (index | 0) < 0 || (index | 0) >= list.images.length) return 0;
            const [replacement] = cut("ImageList_Replace", list, image, (list.flags & ILC_MASK) ? mask : 0);
            if (!replacement) return 0;
            list.images[index | 0] = replacement;
            changed(list);
            return 1;
        },
        "comctl32!ImageList_ReplaceIcon": (state, handle, index, icon) => {
            const list = listOf(handle);
            if (!list || (index | 0) < -1 || (index | 0) >= list.images.length) return -1;
            const image = fromIcon("ImageList_ReplaceIcon", list, icon);
            const at = (index | 0) === -1 ? list.images.push(image) - 1 : (list.images[index | 0] = image, index | 0);
            changed(list);
            return at;
        },
        "comctl32!ImageList_Remove": (state, handle, index) => {
            const list = listOf(handle);
            if (!list) return 0;
            if ((index | 0) === -1) list.images = [];
            else if ((index | 0) >= 0 && (index | 0) < list.images.length) list.images.splice(index | 0, 1);
            else return 0;
            changed(list);
            return 1;
        },
        // IMAGEINFO: hbmImage, hbmMask, Unused1, Unused2, rcImage.
        "comctl32!ImageList_GetImageInfo": (state, handle, index, info) => {
            const list = listOf(handle);
            if (!list || (index | 0) < 0 || (index | 0) >= list.images.length || !(info >>> 0)) return 0;
            const data = view(state, "ImageList_GetImageInfo", info, 32);
            const x = ((index | 0) % tiles) * list.cx, y = Math.floor((index | 0) / tiles) * list.cy;
            [strip(list), 0, 0, 0, x, y, x + list.cx, y + list.cy].forEach((v, i) => data.setInt32(4 * i, v, true));
            return 1;
        },
        "comctl32!ImageList_Draw": (state, handle, index, hdc, x, y, style) =>
            draw(state, "ImageList_Draw", handle, index | 0, hdc, x | 0, y | 0, 0, 0, CLR_DEFAULT, CLR_DEFAULT, style >>> 0),
        "comctl32!ImageList_DrawEx": (state, handle, index, hdc, x, y, dx, dy, background, foreground, style) =>
            draw(state, "ImageList_DrawEx", handle, index | 0, hdc, x | 0, y | 0, dx, dy, background, foreground, style >>> 0),
        "comctl32!ImageList_Read": () => { throw failList("ImageList_Read", "image lists from a stream (designer ImageStream resources) are not implemented"); },
        "comctl32!ImageList_Write": () => { throw failList("ImageList_Write", "writing image lists to a stream is not implemented"); },
        "comctl32!ImageList_WriteEx": () => { throw failList("ImageList_WriteEx", "writing image lists to a stream is not implemented"); },
    };
    return { registry, imageList: handle => listOf(handle) };
}
