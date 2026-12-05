// Win32Web: user32's classic 3-D drawing, DrawEdge and DrawFrameControl, which the visual-styles-off look
// (and WinForms' ControlPaint) paints check boxes, radio buttons, push buttons, scroll arrows and size grips
// with. Colors are system colors (GetSysColor); the GDI host supplies fill(hdc, rect, colorIndex) over
// logical rectangles in the DC's clip.
//
// DrawEdge's ring colors per BDR_* combination follow the documented edges (and Wine's tables, which match
// them): the outer ring first, then the inner one, top and left edges in the "light" color and bottom and
// right edges in the "dark" one, the bottom-right ones drawn last so they own the shared corners (the same
// rule window-frame.mjs's child edges use). DrawFrameControl's shapes draw Windows' Marlett glyphs as pixel
// shapes. TO RECORD: every glyph's exact pixels against a Windows oracle; until then the shapes are the
// documented ones, not a recorded copy, and anything not modelled is a named error.

const COLOR_WINDOW = 5, COLOR_WINDOWFRAME = 6, COLOR_WINDOWTEXT = 8, COLOR_BTNFACE = 15, COLOR_BTNSHADOW = 16,
    COLOR_BTNTEXT = 18, COLOR_BTNHIGHLIGHT = 20, COLOR_3DDKSHADOW = 21, COLOR_3DLIGHT = 22;
const BF_LEFT = 0x1, BF_TOP = 0x2, BF_RIGHT = 0x4, BF_BOTTOM = 0x8, BF_DIAGONAL = 0x10, BF_MIDDLE = 0x800,
    BF_SOFT = 0x1000, BF_ADJUST = 0x2000, BF_FLAT = 0x4000, BF_MONO = 0x8000, BF_RECT = 0xf;
const EDGE_RAISED = 0x5, EDGE_SUNKEN = 0xa;
const DFC_CAPTION = 1, DFC_MENU = 2, DFC_SCROLL = 3, DFC_BUTTON = 4;
const DFCS_INACTIVE = 0x100, DFCS_PUSHED = 0x200, DFCS_CHECKED = 0x400, DFCS_TRANSPARENT = 0x800, DFCS_HOT = 0x1000,
    DFCS_ADJUSTRECT = 0x2000, DFCS_FLAT = 0x4000, DFCS_MONO = 0x8000;

const _ = -1;
// Indexed by the BDR_* bits (BDR_RAISEDOUTER 1, BDR_SUNKENOUTER 2, BDR_RAISEDINNER 4, BDR_SUNKENINNER 8).
const ltInnerNormal = [_, _, _, _, _, COLOR_BTNHIGHLIGHT, COLOR_BTNHIGHLIGHT, _, _, COLOR_3DDKSHADOW, COLOR_3DDKSHADOW, _, _, _, _, _];
const ltOuterNormal = [_, COLOR_3DLIGHT, COLOR_BTNSHADOW, _, COLOR_BTNHIGHLIGHT, COLOR_3DLIGHT, COLOR_BTNSHADOW, _,
    COLOR_3DDKSHADOW, COLOR_3DLIGHT, COLOR_BTNSHADOW, _, _, COLOR_3DLIGHT, COLOR_BTNSHADOW, _];
const rbInnerNormal = [_, _, _, _, _, COLOR_BTNSHADOW, COLOR_BTNSHADOW, _, _, COLOR_3DLIGHT, COLOR_3DLIGHT, _, _, _, _, _];
const rbOuterNormal = [_, COLOR_3DDKSHADOW, COLOR_BTNHIGHLIGHT, _, COLOR_BTNSHADOW, COLOR_3DDKSHADOW, COLOR_BTNHIGHLIGHT, _,
    COLOR_3DLIGHT, COLOR_3DDKSHADOW, COLOR_BTNHIGHLIGHT, _, _, COLOR_3DDKSHADOW, COLOR_BTNHIGHLIGHT, _];
const ltInnerSoft = [_, _, _, _, _, COLOR_3DLIGHT, COLOR_3DLIGHT, _, _, COLOR_BTNSHADOW, COLOR_BTNSHADOW, _, _, _, _, _];
const ltOuterSoft = [_, COLOR_BTNHIGHLIGHT, COLOR_3DDKSHADOW, _, COLOR_3DLIGHT, COLOR_BTNHIGHLIGHT, COLOR_3DDKSHADOW, _,
    COLOR_BTNSHADOW, COLOR_BTNHIGHLIGHT, COLOR_3DDKSHADOW, _, _, COLOR_BTNHIGHLIGHT, COLOR_3DDKSHADOW, _];
const innerMono = [_, _, _, _, _, COLOR_WINDOW, COLOR_WINDOW, COLOR_WINDOW, _, COLOR_WINDOW, COLOR_WINDOW, COLOR_WINDOW,
    _, COLOR_WINDOW, COLOR_WINDOW, COLOR_WINDOW];
const outerMono = [_, COLOR_WINDOWFRAME, COLOR_WINDOWFRAME, COLOR_WINDOWFRAME, COLOR_WINDOW, COLOR_WINDOWFRAME, COLOR_WINDOWFRAME,
    COLOR_WINDOWFRAME, COLOR_WINDOW, COLOR_WINDOWFRAME, COLOR_WINDOWFRAME, COLOR_WINDOWFRAME, COLOR_WINDOW, COLOR_WINDOWFRAME,
    COLOR_WINDOWFRAME, COLOR_WINDOWFRAME];
const outerFlat = [_, COLOR_BTNSHADOW, COLOR_BTNSHADOW, COLOR_BTNSHADOW, COLOR_BTNFACE, COLOR_BTNSHADOW, COLOR_BTNSHADOW,
    COLOR_BTNSHADOW, COLOR_BTNFACE, COLOR_BTNSHADOW, COLOR_BTNSHADOW, COLOR_BTNSHADOW, COLOR_BTNFACE, COLOR_BTNSHADOW,
    COLOR_BTNSHADOW, COLOR_BTNSHADOW];
const innerFlat = [_, _, _, _, _, COLOR_BTNFACE, COLOR_BTNFACE, COLOR_BTNFACE, _, COLOR_BTNFACE, COLOR_BTNFACE, COLOR_BTNFACE,
    _, COLOR_BTNFACE, COLOR_BTNFACE, COLOR_BTNFACE];

export function createClassicDrawing({ fill }) {
    const pixel = (hdc, x, y, color) => fill(hdc, [x, y, x + 1, y + 1], color);

    // One ring: top and left in `light`, then bottom and right in `dark`, on the sides `sides` names.
    function ring(hdc, [l, t, r, b], light, dark, sides) {
        if (light !== _) {
            if (sides & BF_TOP) fill(hdc, [l, t, r, t + 1], light);
            if (sides & BF_LEFT) fill(hdc, [l, t, l + 1, b], light);
        }
        if (dark !== _) {
            if (sides & BF_BOTTOM) fill(hdc, [l, b - 1, r, b], dark);
            if (sides & BF_RIGHT) fill(hdc, [r - 1, t, r, b], dark);
        }
    }
    const inset = ([l, t, r, b], sides, by = 1) =>
        [l + (sides & BF_LEFT ? by : 0), t + (sides & BF_TOP ? by : 0), r - (sides & BF_RIGHT ? by : 0), b - (sides & BF_BOTTOM ? by : 0)];

    // DrawEdge over a rectangle; returns the rectangle inside the edges (BF_ADJUST's result).
    function drawEdge(hdc, rect, edge, flags) {
        if (flags & BF_DIAGONAL) throw Error("StandardWasm: user32!DrawEdge with BF_DIAGONAL is not implemented by this host");
        const kind = edge & 0xf, sides = flags & BF_RECT;
        let ltOuter, rbOuter, ltInner, rbInner;
        if (flags & BF_MONO) { ltInner = rbInner = innerMono[kind]; ltOuter = rbOuter = outerMono[kind]; }
        else if (flags & BF_FLAT) { ltOuter = rbOuter = outerFlat[kind]; ltInner = rbInner = innerFlat[kind]; }
        else if (flags & BF_SOFT) { ltOuter = ltOuterSoft[kind]; ltInner = ltInnerSoft[kind]; rbOuter = rbOuterNormal[kind]; rbInner = rbInnerNormal[kind]; }
        else { ltOuter = ltOuterNormal[kind]; ltInner = ltInnerNormal[kind]; rbOuter = rbOuterNormal[kind]; rbInner = rbInnerNormal[kind]; }
        let inner = rect;
        if (ltOuter !== _ || rbOuter !== _) { ring(hdc, inner, ltOuter, rbOuter, sides); inner = inset(inner, sides); }
        if (ltInner !== _ || rbInner !== _) { ring(hdc, inner, ltInner, rbInner, sides); inner = inset(inner, sides); }
        if (flags & BF_MIDDLE) fill(hdc, inner, flags & BF_MONO ? COLOR_WINDOW : COLOR_BTNFACE);
        return flags & BF_ADJUST ? inner : rect;
    }

    // The square of the rectangle's smaller side, centred on the other axis.
    function square([l, t, r, b]) {
        const width = r - l, height = b - t, side = Math.min(width, height);
        if (width < height) t += Math.floor((height - width) / 2);
        else l += Math.floor((width - height) / 2);
        return [l, t, l + side, t + side];
    }

    // A one-pixel checkerboard of BTNHIGHLIGHT and BTNFACE, aligned to the DC origin (a checked push button
    // or three-state box).
    function ditherFill(hdc, [l, t, r, b]) {
        fill(hdc, [l, t, r, b], COLOR_BTNFACE);
        for (let y = t; y < b; y++) for (let x = l; x < r; x++) if (((x + y) & 1) === 0) pixel(hdc, x, y, COLOR_BTNHIGHLIGHT);
    }

    function pushButton(hdc, rect, flags) {
        const edge = flags & (DFCS_PUSHED | DFCS_CHECKED | DFCS_FLAT) ? EDGE_SUNKEN : EDGE_RAISED;
        if (flags & DFCS_CHECKED) {
            const inner = drawEdge(hdc, rect, edge, (flags & DFCS_MONO ? BF_MONO : (flags & DFCS_FLAT) | BF_SOFT) | BF_RECT | BF_ADJUST);
            ditherFill(hdc, inner);
        } else if (flags & DFCS_MONO) {
            fill(hdc, drawEdge(hdc, rect, edge, BF_MONO | BF_RECT | BF_ADJUST), COLOR_BTNFACE);
        } else drawEdge(hdc, rect, edge, (flags & DFCS_FLAT) | BF_MIDDLE | BF_RECT | BF_SOFT);
    }

    function checkBox(hdc, rect, flags, threeState) {
        let box = square(rect);
        box = drawEdge(hdc, box, EDGE_SUNKEN, BF_RECT | BF_ADJUST | (flags & DFCS_FLAT ? BF_FLAT : flags & DFCS_MONO ? BF_MONO : 0));
        if (!(flags & DFCS_TRANSPARENT)) {
            if (flags & (DFCS_INACTIVE | DFCS_PUSHED)) fill(hdc, box, COLOR_BTNFACE);
            else if (threeState && (flags & DFCS_CHECKED)) ditherFill(hdc, box);
            else fill(hdc, box, COLOR_WINDOW);
        }
        if (flags & DFCS_CHECKED) {
            // The check: seven columns three pixels tall, falling for three columns and rising for four.
            const color = (flags & DFCS_INACTIVE) || threeState ? COLOR_BTNSHADOW : COLOR_WINDOWTEXT;
            let x = box[0], y = box[1] + 2;
            for (let k = 0; k < 7; k++) {
                x++;
                y = k < 3 ? y + 1 : y - 1;
                fill(hdc, [x, y, x + 1, y + 3], color);
            }
        }
    }

    // A radio button as two rings (BTNSHADOW/BTNHIGHLIGHT outside, 3DDKSHADOW/3DLIGHT inside, split along
    // the falling diagonal), a WINDOW (or BTNFACE when inactive or pushed) disc and a WINDOWTEXT dot.
    function radio(hdc, rect, flags, mask, image) {
        const [l, t, r] = square(rect), size = r - l, center = size / 2, outer = size / 2;
        for (let y = 0; y < size; y++) for (let x = 0; x < size; x++) {
            const dx = x + 0.5 - center, dy = y + 0.5 - center, distance = Math.hypot(dx, dy), upper = dx + dy < 0;
            let color = _;
            if (mask) color = distance <= outer ? COLOR_WINDOWTEXT : _;
            else if (distance <= outer && distance > outer - 1) color = upper ? COLOR_BTNSHADOW : COLOR_BTNHIGHLIGHT;
            else if (distance <= outer - 1 && distance > outer - 2) color = upper ? COLOR_3DDKSHADOW : COLOR_3DLIGHT;
            else if (distance <= outer - 2 && !(flags & DFCS_TRANSPARENT)) color = flags & (DFCS_INACTIVE | DFCS_PUSHED) ? COLOR_BTNFACE : COLOR_WINDOW;
            if (!mask && (flags & DFCS_CHECKED) && distance <= size / 6) color = flags & DFCS_INACTIVE ? COLOR_BTNSHADOW : COLOR_WINDOWTEXT;
            if (image && color === _) color = COLOR_WINDOWTEXT;
            if (color !== _) pixel(hdc, l + x, t + y, color);
        }
    }

    // A filled triangle pointing `direction` ("up", "down", "left", "right"), `half` pixels either side of
    // its axis, centred in the rectangle.
    function arrow(hdc, [l, t, r, b], direction, half, color) {
        const width = r - l, height = b - t;
        const vertical = direction === "up" || direction === "down";
        const length = half + 1;
        const cx = l + Math.floor(width / 2), cy = t + Math.floor(height / 2);
        for (let step = 0; step < length; step++) {
            const spread = direction === "down" || direction === "right" ? half - step : step;
            if (vertical) {
                const y = t + Math.floor((height - length) / 2) + step;
                fill(hdc, [cx - spread, y, cx + spread + 1, y + 1], color);
            } else {
                const x = l + Math.floor((width - length) / 2) + step;
                fill(hdc, [x, cy - spread, x + 1, cy + spread + 1], color);
            }
        }
    }

    function scrollControl(hdc, rect, flags) {
        const kind = flags & 0xff;
        if (kind === 8 || kind === 16) { // DFCS_SCROLLSIZEGRIP, DFCS_SCROLLSIZEGRIPRIGHT
            if (kind === 16) throw Error("StandardWasm: user32!DrawFrameControl's right-to-left size grip is not implemented by this host");
            const [l, t, r, b] = square(rect), size = r - l;
            if (!(flags & DFCS_TRANSPARENT)) fill(hdc, [l, t, r, b], COLOR_BTNFACE);
            // Diagonal lines from the bottom-right corner: highlight, shadow, shadow, then a gap, repeated.
            for (let y = 0; y < size; y++) for (let x = 0; x < size; x++) {
                const distance = (size - 1 - x) + (size - 1 - y);
                if (distance === 0 || distance > size - 1) continue;
                const phase = (distance - 1) % 4;
                if (phase === 0) pixel(hdc, l + x, t + y, COLOR_BTNHIGHLIGHT);
                else if (phase !== 3) pixel(hdc, l + x, t + y, COLOR_BTNSHADOW);
            }
            return;
        }
        const direction = { 0: "up", 1: "down", 2: "left", 3: "right", 5: "down" }[kind];
        if (!direction) throw Error(`StandardWasm: user32!DrawFrameControl(DFC_SCROLL, 0x${kind.toString(16)}) is not implemented by this host`);
        // The button: raised, or with DFCS_PUSHED a flat sunken one whose glyph moves one pixel down and right.
        if (flags & DFCS_PUSHED) drawEdge(hdc, rect, EDGE_SUNKEN, BF_RECT | BF_MIDDLE | BF_FLAT);
        else pushButton(hdc, rect, flags & (DFCS_FLAT | DFCS_MONO));
        const [l, t, r, b] = rect, shift = flags & DFCS_PUSHED ? 1 : 0;
        const half = Math.max(1, Math.floor((Math.min(r - l, b - t) - 4) / 4));
        const at = [l + shift, t + shift, r + shift, b + shift];
        if (flags & DFCS_INACTIVE) {
            arrow(hdc, [at[0] + 1, at[1] + 1, at[2] + 1, at[3] + 1], direction, half, COLOR_BTNHIGHLIGHT);
            arrow(hdc, at, direction, half, COLOR_BTNSHADOW);
        } else arrow(hdc, at, direction, half, COLOR_BTNTEXT);
    }

    // Caption buttons: a raised push button and its glyph (close, minimize, maximize, restore).
    function captionControl(hdc, rect, flags) {
        const kind = flags & 0xff;
        if (kind > 3) throw Error(`StandardWasm: user32!DrawFrameControl(DFC_CAPTION, 0x${kind.toString(16)}) is not implemented by this host`);
        pushButton(hdc, rect, flags & (DFCS_PUSHED | DFCS_FLAT | DFCS_MONO));
        const shift = flags & DFCS_PUSHED ? 1 : 0;
        const [l, t, r, b] = rect, side = Math.min(r - l, b - t), glyph = Math.max(4, side - 8);
        const gl = l + Math.floor((r - l - glyph) / 2) + shift, gt = t + Math.floor((b - t - glyph) / 2) + shift;
        const draw = (offset, color) => {
            const x0 = gl + offset, y0 = gt + offset;
            if (kind === 0) for (let i = 0; i < glyph; i++) {
                fill(hdc, [x0 + i, y0 + i, x0 + i + 2, y0 + i + 1], color);
                fill(hdc, [x0 + glyph - 1 - i, y0 + i, x0 + glyph + 1 - i, y0 + i + 1], color);
            }
            else if (kind === 1) fill(hdc, [x0, y0 + glyph - 2, x0 + glyph - 2, y0 + glyph], color);
            else if (kind === 2) { fill(hdc, [x0, y0, x0 + glyph, y0 + 2], color); fill(hdc, [x0, y0, x0 + 1, y0 + glyph], color);
                fill(hdc, [x0 + glyph - 1, y0, x0 + glyph, y0 + glyph], color); fill(hdc, [x0, y0 + glyph - 1, x0 + glyph, y0 + glyph], color); }
            else {
                const small = glyph - 3;
                for (const [x, y] of [[x0 + 3, y0], [x0, y0 + 3]]) {
                    fill(hdc, [x, y, x + small, y + 2], color); fill(hdc, [x, y, x + 1, y + small], color);
                    fill(hdc, [x + small - 1, y, x + small, y + small], color); fill(hdc, [x, y + small - 1, x + small, y + small], color);
                }
            }
        };
        if (flags & DFCS_INACTIVE) { draw(1, COLOR_BTNHIGHLIGHT); draw(0, COLOR_BTNSHADOW); }
        else draw(0, COLOR_BTNTEXT);
    }

    // Menu glyphs on their own (no button): DFCS_MENUARROW, DFCS_MENUCHECK, DFCS_MENUBULLET, DFCS_MENUARROWRIGHT.
    // The glyph is drawn in black on white, as Windows draws these for use as a mask.
    function menuControl(hdc, rect, flags) {
        const kind = flags & 0xff;
        const [l, t, r, b] = rect;
        fill(hdc, rect, COLOR_WINDOW);
        if (kind === 0 || kind === 4) arrow(hdc, rect, kind === 0 ? "right" : "left", Math.max(1, Math.floor((Math.min(r - l, b - t) - 4) / 4)), COLOR_WINDOWTEXT);
        else if (kind === 1) checkBox(hdc, rect, DFCS_CHECKED | DFCS_TRANSPARENT | DFCS_FLAT, false);
        else if (kind === 2) radio(hdc, [l + 3, t + 3, r - 3, b - 3], 0, true, false);
        else throw Error(`StandardWasm: user32!DrawFrameControl(DFC_MENU, 0x${kind.toString(16)}) is not implemented by this host`);
    }

    function drawFrameControl(hdc, rect, type, flags) {
        if (flags & DFCS_HOT && type !== DFC_BUTTON) flags &= ~DFCS_HOT; // classic controls have no hot look
        if (type === DFC_BUTTON) {
            const kind = flags & 0xff;
            if (kind === 0x10) pushButton(hdc, rect, flags);                      // DFCS_BUTTONPUSH
            else if (kind === 0 || kind === 8) checkBox(hdc, rect, flags, kind === 8); // DFCS_BUTTONCHECK, DFCS_BUTTON3STATE
            else if (kind === 4 || kind === 2 || kind === 1) radio(hdc, rect, flags, kind === 2, kind === 1); // RADIO, RADIOMASK, RADIOIMAGE
            else throw Error(`StandardWasm: user32!DrawFrameControl(DFC_BUTTON, 0x${kind.toString(16)}) is not implemented by this host`);
        } else if (type === DFC_SCROLL) scrollControl(hdc, rect, flags);
        else if (type === DFC_CAPTION) captionControl(hdc, rect, flags);
        else if (type === DFC_MENU) menuControl(hdc, rect, flags);
        else throw Error(`StandardWasm: user32!DrawFrameControl type ${type} is not implemented by this host`);
        // DFCS_ADJUSTRECT: the rectangle less the button's edges.
        return flags & DFCS_ADJUSTRECT ? [rect[0] + 2, rect[1] + 2, rect[2] - 2, rect[3] - 2] : rect;
    }

    return { drawEdge, drawFrameControl, ditherFill };
}
