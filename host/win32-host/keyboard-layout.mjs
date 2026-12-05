// Stage 374 (#329 lane C): the guest's keyboard state and the US keyboard layout (00000409), as
// MapVirtualKeyW, GetKeyState, GetKeyboardState, SetKeyboardState and TranslateMessage see them.
// The layout is written from the published US layout, not copied from the oracle. The Stage 374
// Windows oracle checks every entry. A key or modifier combination outside the table is a host
// diagnostic, never a guess.

const states = new WeakMap();

// Stage 448: GetKeyboardLayout's HKL for this layout (language and device 0409), as recorded.
export const usKeyboardLayout = 0x04090409;

// The launch's one GUI thread keyboard state: 256 bytes, 0x80 = down, 0x01 = toggled.
export function keyboardState(windows) {
    let state = states.get(windows);
    if (!state) states.set(windows, state = new Uint8Array(256));
    return state;
}

// Scan code set 1, by virtual key.
const scanCodes = new Map([
    ..."QWERTYUIOP".split("").map((key, i) => [key.charCodeAt(0), 0x10 + i]),
    ..."ASDFGHJKL".split("").map((key, i) => [key.charCodeAt(0), 0x1e + i]),
    ..."ZXCVBNM".split("").map((key, i) => [key.charCodeAt(0), 0x2c + i]),
    ..."123456789".split("").map((key, i) => [key.charCodeAt(0), 0x02 + i]), [0x30, 0x0b],
    [0x1b, 0x01], [0x08, 0x0e], [0x09, 0x0f], [0x0d, 0x1c], [0x20, 0x39], [0x14, 0x3a],
    [0x10, 0x2a], [0xa0, 0x2a], [0xa1, 0x36], [0x11, 0x1d], [0xa2, 0x1d], [0xa3, 0x1d],
    [0x12, 0x38], [0xa4, 0x38], [0xa5, 0x38], [0x90, 0x45], [0x91, 0x46],
    ...Array.from({ length: 10 }, (_, i) => [0x70 + i, 0x3b + i]), [0x7a, 0x57], [0x7b, 0x58], // F1-F12
    // Numeric keypad and the navigation keys that share its scan codes.
    [0x67, 0x47], [0x68, 0x48], [0x69, 0x49], [0x6d, 0x4a], [0x64, 0x4b], [0x65, 0x4c], [0x66, 0x4d],
    [0x6b, 0x4e], [0x61, 0x4f], [0x62, 0x50], [0x63, 0x51], [0x60, 0x52], [0x6e, 0x53], [0x6a, 0x37], [0x6f, 0x35],
    [0x24, 0x47], [0x26, 0x48], [0x21, 0x49], [0x25, 0x4b], [0x0c, 0x4c], [0x27, 0x4d], [0x23, 0x4f],
    [0x28, 0x50], [0x22, 0x51], [0x2d, 0x52], [0x2e, 0x53],
    [0xba, 0x27], [0xbb, 0x0d], [0xbc, 0x33], [0xbd, 0x0c], [0xbe, 0x34], [0xbf, 0x35], [0xc0, 0x29],
    [0xdb, 0x1a], [0xdc, 0x2b], [0xdd, 0x1b], [0xde, 0x28], [0xe2, 0x56],
    // Win32Web (documented scan code set 1, TO RECORD against the oracle): Print Screen (E0 37, which
    // MapVirtualKey reports as 0x54, the Alt+SysRq code), Pause (E1 1D 45, reported as 0x45), the Windows
    // keys (E0 5B, E0 5C) and the Menu key (E0 5D).
    [0x2c, 0x54], [0x13, 0x45], [0x5b, 0x5b], [0x5c, 0x5c], [0x5d, 0x5d]
]);
// Keys the layout knows but assigns no scan code.
// VK_PROCESSKEY (0xe5) stands in for a key an input method is composing with; it translates to no character.
const unscanned = new Set([0x6c, 0xe5]); // VK_SEPARATOR, VK_PROCESSKEY

// MAPVK_VSC_TO_VK returns the generic modifier, the navigation key for a shared keypad scan code,
// and VK_OEM_2 for the slash and keypad divide.
const preferred = new Set([0x10, 0x11, 0x12, 0x24, 0x26, 0x21, 0x25, 0x0c, 0x27, 0x23, 0x28, 0x22, 0x2d, 0x2e, 0xbf]);
const virtualKeys = new Map([[0, 0]]); // scan code 0 (an unscanned key) maps to no key
for (const [key, scan] of scanCodes)
    if (!virtualKeys.has(scan) || preferred.has(key)) virtualKeys.set(scan, key);
virtualKeys.set(0x36, 0x10); // right Shift's scan code also maps back to the generic VK_SHIFT

// Unshifted and shifted characters of the printable keys other than letters.
const pairs = new Map([
    ..."1234567890".split("").map((digit, i) => [digit.charCodeAt(0), [digit, "!@#$%^&*()"[i]]]),
    [0xba, [";", ":"]], [0xbb, ["=", "+"]], [0xbc, [",", "<"]], [0xbd, ["-", "_"]], [0xbe, [".", ">"]],
    [0xbf, ["/", "?"]], [0xc0, ["`", "~"]], [0xdb, ["[", "{"]], [0xdc, ["\\", "|"]], [0xdd, ["]", "}"]],
    [0xde, ["'", "\""]], [0xe2, ["\\", "|"]]
]);
// Keys that produce the same control character with or without Shift.
const fixed = new Map([[0x20, 0x20], [0x0d, 0x0d], [0x08, 0x08], [0x1b, 0x1b], [0x09, 0x09]]);
// Ctrl characters (unshifted, shifted). -1 means none.
const controls = new Map([[0x20, [0x20, -1]], [0x0d, [0x0a, -1]], [0x08, [0x7f, -1]], [0x1b, [0x1b, -1]],
    [0xdb, [0x1b, -1]], [0xdc, [0x1c, -1]], [0xdd, [0x1d, -1]], [0x32, [-1, 0x00]], [0x36, [-1, 0x1e]], [0xbd, [-1, 0x1f]]]);
const keypadOperators = new Map([[0x6a, 0x2a], [0x6b, 0x2b], [0x6d, 0x2d], [0x6e, 0x2e], [0x6f, 0x2f]]);

const isLetter = key => key >= 0x41 && key <= 0x5a;
const isKeypadDigit = key => key >= 0x60 && key <= 0x69;
const known = key => scanCodes.has(key) || unscanned.has(key);

function diagnostic(detail) {
    return Error(`StandardWasm: the US keyboard layout of this host has no ${detail}`);
}

// MapVirtualKeyW for MAPVK_VK_TO_VSC (0), MAPVK_VSC_TO_VK (1) and MAPVK_VK_TO_CHAR (2).
export function mapVirtualKey(code, type) {
    code >>>= 0;
    if (type === 0) {
        if (!known(code)) throw diagnostic("scan code for virtual key 0x" + code.toString(16));
        return scanCodes.get(code) ?? 0;
    }
    if (type === 1) {
        if (!virtualKeys.has(code)) throw diagnostic("virtual key for scan code 0x" + code.toString(16));
        return virtualKeys.get(code);
    }
    if (type === 2) {
        if (!known(code)) throw diagnostic("character for virtual key 0x" + code.toString(16));
        if (isLetter(code)) return code;
        if (isKeypadDigit(code)) return code - 0x30;
        return keypadOperators.get(code) ?? fixed.get(code) ?? pairs.get(code)?.[0].charCodeAt(0) ?? 0;
    }
    throw diagnostic("MapVirtualKeyW type " + type);
}

// The character TranslateMessage posts for a key, given the thread key state, or null.
export function translateKey(state, key, system) {
    if (!known(key)) throw diagnostic("character for virtual key 0x" + key.toString(16));
    const shift = (state[0x10] & 0x80) !== 0, control = (state[0x11] & 0x80) !== 0;
    const alt = (state[0x12] & 0x80) !== 0, caps = (state[0x14] & 0x01) !== 0;
    if (alt && (shift || control)) throw diagnostic("translation for Alt combined with Shift or Ctrl");
    if (control) {
        if (isLetter(key)) return key - 0x40;
        const value = controls.get(key)?.[shift ? 1 : 0] ?? -1;
        return value < 0 ? null : value;
    }
    // Alt (WM_SYSKEYDOWN) translates as the unshifted key, except keypad digits, which Windows
    // reserves for Alt+keypad character entry.
    if (alt && isKeypadDigit(key)) return null;
    if (isLetter(key)) return shift !== caps ? key : key + 0x20;
    if (isKeypadDigit(key)) return shift ? null : key - 0x30;
    if (keypadOperators.has(key)) return keypadOperators.get(key);
    if (fixed.has(key)) return fixed.get(key);
    const pair = pairs.get(key);
    return pair ? pair[shift ? 1 : 0].charCodeAt(0) : null;
}
