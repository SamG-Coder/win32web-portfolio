// Decision 0173 (Stage 505), lane E of #329: KERNEL32 WideCharToMultiByte and MultiByteToWideChar for the launch's code pages
// (decision 0142): UTF-8, which is also the launch's ANSI, OEM and thread code page, and the single-byte pages 1252, 437,
// 20127 and 28591. Every other code page is not installed (ERROR_INVALID_PARAMETER), as GetCPInfo reports.
//
// UTF-8 follows Windows: an unpaired surrogate encodes as U+FFFD, and an invalid byte sequence decodes to U+FFFD by Windows'
// own rule (utf8Decode), unless WC_ERR_INVALID_CHARS / MB_ERR_INVALID_CHARS asks for ERROR_NO_UNICODE_TRANSLATION. The single-byte
// pages use Windows' own tables (read from MultiByteToWideChar and re-checked by Stage 505). A character a single-byte page
// lacks becomes the default character ('?' or lpDefaultChar) under WC_NO_BEST_FIT_CHARS; Windows' best-fit mapping, used
// without that flag, is not modelled and is diagnosed. MB_COMPOSITE, MB_USEGLYPHCHARS and WC_COMPOSITECHECK are diagnosed.
import { nativeBytes } from "./native-imports.mjs";

const errorInsufficientBuffer = 122, errorInvalidParameter = 87, errorInvalidFlags = 1004, errorNoUnicodeTranslation = 1113;
const utf8 = 65001, codePageAliases = new Set([0, 1, 3]);
const wcNoBestFitChars = 0x400, wcErrInvalidChars = 0x80, wcCompositeCheck = 0x200, wcDefaultChar = 0x40, wcDiscardNs = 0x10,
    wcSepChars = 0x20;
const mbPrecomposed = 1, mbComposite = 2, mbUseGlyphChars = 4, mbErrInvalidChars = 8;
const units = text => Array.from(text.match(/..../gu), unit => parseInt(unit, 16));
// The high half (0x80..0xFF) of each single-byte page, as Windows decodes it. 20127 drops the high bit; 28591 is identity.
const highHalves = new Map([
    [1252, units(
        "20ac0081201a0192201e20262020202102c62030016020390152008d017d008f009020182019201c201d202220132014" +
        "02dc21220161203a0153009d017e017800a000a100a200a300a400a500a600a700a800a900aa00ab00ac00ad00ae00af" +
        "00b000b100b200b300b400b500b600b700b800b900ba00bb00bc00bd00be00bf00c000c100c200c300c400c500c600c7" +
        "00c800c900ca00cb00cc00cd00ce00cf00d000d100d200d300d400d500d600d700d800d900da00db00dc00dd00de00df" +
        "00e000e100e200e300e400e500e600e700e800e900ea00eb00ec00ed00ee00ef00f000f100f200f300f400f500f600f7" +
        "00f800f900fa00fb00fc00fd00fe00ff")],
    [437, units(
        "00c700fc00e900e200e400e000e500e700ea00eb00e800ef00ee00ec00c400c500c900e600c600f400f600f200fb00f9" +
        "00ff00d600dc00a200a300a520a7019200e100ed00f300fa00f100d100aa00ba00bf231000ac00bd00bc00a100ab00bb" +
        "259125922593250225242561256225562555256325512557255d255c255b251025142534252c251c2500253c255e255f" +
        "255a25542569256625602550256c25672568256425652559255825522553256b256a2518250c25882584258c25902580" +
        "03b100df039303c003a303c300b503c403a6039803a903b4221e03c603b52229226100b1226522642320232100f72248" +
        "00b0221900b7221a207f00b225a000a0")],
    [20127, Array.from({ length: 128 }, (_, i) => i)],
    [28591, Array.from({ length: 128 }, (_, i) => 0x80 + i)],
]);
const decodeTables = new Map([...highHalves].map(([page, high]) => [page, [...Array.from({ length: 128 }, (_, i) => i), ...high]]));
// The byte each character encodes to: the low half, then the page's own high-half characters (20127 maps none).
const encodeTables = new Map([...decodeTables].map(([page, table]) => {
    const map = new Map();
    table.forEach((unit, byte) => { if (!map.has(unit) && (page !== 20127 || byte < 0x80)) map.set(unit, byte); });
    return [page, map];
}));

const pageOf = codePage => codePageAliases.has(codePage >>> 0) ? utf8 : codePage >>> 0;
const installed = page => page === utf8 || decodeTables.has(page);

function utf8Encode(text, strict) {
    const bytes = [];
    for (let i = 0; i < text.length; i++) {
        let point = text.charCodeAt(i);
        if (point >= 0xd800 && point <= 0xdbff && i + 1 < text.length && (text.charCodeAt(i + 1) & 0xfc00) === 0xdc00)
            point = 0x10000 + ((point - 0xd800) << 10) + (text.charCodeAt(++i) - 0xdc00);
        else if (point >= 0xd800 && point <= 0xdfff) {
            if (strict) return null;
            point = 0xfffd;
        }
        if (point < 0x80) bytes.push(point);
        else if (point < 0x800) bytes.push(0xc0 | point >> 6, 0x80 | point & 0x3f);
        else if (point < 0x10000) bytes.push(0xe0 | point >> 12, 0x80 | point >> 6 & 0x3f, 0x80 | point & 0x3f);
        else bytes.push(0xf0 | point >> 18, 0x80 | point >> 12 & 0x3f, 0x80 | point >> 6 & 0x3f, 0x80 | point & 0x3f);
    }
    return bytes;
}

// Windows' UTF-8 decoder (Stage 505): each invalid sequence becomes one U+FFFD. Unlike WHATWG's maximal subpart, a lead byte
// whose second byte is a continuation byte (80..BF) outside the lead's own range (E0 80..9F, ED A0..BF, F0 80..8F, F4 90..BF)
// takes that byte into the same U+FFFD. A truncated sequence is one U+FFFD; the byte that broke it starts over. strict returns
// null at the first invalid sequence.
function utf8Decode(bytes, strict) {
    let text = "";
    const continuation = at => at < bytes.length && (bytes[at] & 0xc0) === 0x80;
    for (let at = 0; at < bytes.length;) {
        const lead = bytes[at];
        const length = lead < 0x80 ? 1 : lead >= 0xc2 && lead <= 0xdf ? 2 : lead >= 0xe0 && lead <= 0xef ? 3 : lead >= 0xf0 && lead <= 0xf4 ? 4 : 0;
        if (length === 1) { text += String.fromCharCode(lead); at++; continue; }
        let used = 1, valid = length > 0;
        if (valid && !continuation(at + 1)) valid = false;
        else if (valid) {
            const second = bytes[at + 1];
            used = 2;
            if (lead === 0xe0 && second < 0xa0 || lead === 0xed && second > 0x9f || lead === 0xf0 && second < 0x90 || lead === 0xf4 && second > 0x8f)
                valid = false;
            for (let i = 2; valid && i < length; i++) {
                if (!continuation(at + i)) valid = false;
                else used = i + 1;
            }
        }
        if (!valid) {
            if (strict) return null;
            text += "�";
            at += used;
            continue;
        }
        let point = lead & (length === 2 ? 0x1f : length === 3 ? 0x0f : 0x07);
        for (let i = 1; i < length; i++) point = point << 6 | bytes[at + i] & 0x3f;
        text += String.fromCodePoint(point);
        at += length;
    }
    return text;
}

export function createCodePageRegistry() {
    const fail = (state, error) => { state.system = error; return 0; };
    const readWide = (state, address, count) => {
        const view = new DataView(nativeBytes(state, address, 2 * Math.max(count, 1)).buffer);
        let text = "";
        if (count >= 0) for (let i = 0; i < count; i++) text += String.fromCharCode(view.getUint16((address >>> 0) + 2 * i, true));
        else for (let at = address >>> 0; ; at += 2) {
            const unit = new DataView(nativeBytes(state, at, 2).buffer).getUint16(at, true);
            text += String.fromCharCode(unit);
            if (unit === 0) break;
        }
        return text;
    };
    const readBytes = (state, address, count) => {
        if (count >= 0) return Array.from(nativeBytes(state, address, Math.max(count, 1)).subarray(address >>> 0, (address >>> 0) + count));
        const bytes = [];
        for (let at = address >>> 0; ; at++) {
            const byte = nativeBytes(state, at, 1)[at];
            bytes.push(byte);
            if (byte === 0) return bytes;
        }
    };
    return {
        // WideCharToMultiByte(CodePage, dwFlags, lpWideCharStr, cchWideChar, lpMultiByteStr, cbMultiByte, lpDefaultChar,
        // lpUsedDefaultChar): the bytes written, or the size needed when cbMultiByte is 0.
        "kernel32!WideCharToMultiByte": (state, codePage, flags, wide, count, output, size, defaultChar, usedDefault) => {
            const page = pageOf(codePage);
            if ((wide >>> 0) === 0 || count === 0 || count < -1 || size < 0 || (size > 0 && (output >>> 0) === 0))
                return fail(state, errorInvalidParameter);
            if (!installed(page)) return fail(state, errorInvalidParameter);
            if (flags & (wcCompositeCheck | wcDefaultChar | wcDiscardNs | wcSepChars))
                throw new Error("StandardWasm: kernel32 WideCharToMultiByte flags 0x" + (flags >>> 0).toString(16) + " are not modelled.");
            const text = readWide(state, wide, count);
            let bytes, used = false;
            if (page === utf8) {
                // Windows x86 (Stage 505) accepts WC_NO_BEST_FIT_CHARS, lpDefaultChar and lpUsedDefaultChar for UTF-8, which
                // has no default character: the default is never used.
                if ((flags & ~(wcErrInvalidChars | wcNoBestFitChars)) !== 0) return fail(state, errorInvalidFlags);
                bytes = utf8Encode(text, (flags & wcErrInvalidChars) !== 0);
                if (!bytes) return fail(state, errorNoUnicodeTranslation);
            } else {
                if (flags & wcErrInvalidChars) return fail(state, errorInvalidFlags);
                const table = encodeTables.get(page);
                const fallback = (defaultChar >>> 0) !== 0 ? nativeBytes(state, defaultChar, 1)[defaultChar >>> 0] : 0x3f;
                bytes = [];
                // Each UTF-16 unit maps on its own: a surrogate pair a page lacks becomes two default characters (Stage 505).
                for (let i = 0; i < text.length; i++) {
                    const unit = text.charCodeAt(i), byte = table.get(unit);
                    if (byte !== undefined) { bytes.push(byte); continue; }
                    if (!(flags & wcNoBestFitChars))
                        throw new Error("StandardWasm: kernel32 WideCharToMultiByte best-fit mapping of U+" +
                            unit.toString(16).padStart(4, "0") + " to code page " + page + " is not modelled; pass WC_NO_BEST_FIT_CHARS.");
                    bytes.push(fallback);
                    used = true;
                }
            }
            if ((usedDefault >>> 0) !== 0) new DataView(nativeBytes(state, usedDefault, 4).buffer).setInt32(usedDefault >>> 0, used ? 1 : 0, true);
            if (size === 0) return bytes.length;
            if (bytes.length > size) return fail(state, errorInsufficientBuffer);
            nativeBytes(state, output, bytes.length).set(bytes, output >>> 0);
            return bytes.length;
        },
        // MultiByteToWideChar(CodePage, dwFlags, lpMultiByteStr, cbMultiByte, lpWideCharStr, cchWideChar): the characters
        // written, or the size needed when cchWideChar is 0.
        "kernel32!MultiByteToWideChar": (state, codePage, flags, input, count, wide, size) => {
            const page = pageOf(codePage);
            if ((input >>> 0) === 0 || count === 0 || count < -1 || size < 0 || (size > 0 && (wide >>> 0) === 0))
                return fail(state, errorInvalidParameter);
            if (!installed(page)) return fail(state, errorInvalidParameter);
            if (flags & (mbComposite | mbUseGlyphChars))
                throw new Error("StandardWasm: kernel32 MultiByteToWideChar flags 0x" + (flags >>> 0).toString(16) + " are not modelled.");
            const bytes = readBytes(state, input, count);
            let text;
            if (page === utf8) {
                if ((flags & ~mbErrInvalidChars) !== 0) return fail(state, errorInvalidFlags);
                text = utf8Decode(bytes, (flags & mbErrInvalidChars) !== 0);
                if (text === null) return fail(state, errorNoUnicodeTranslation);
            } else {
                if ((flags & ~(mbPrecomposed | mbErrInvalidChars)) !== 0) return fail(state, errorInvalidFlags);
                const table = decodeTables.get(page);
                text = String.fromCharCode(...bytes.map(byte => table[byte]));
            }
            if (size === 0) return text.length;
            if (text.length > size) return fail(state, errorInsufficientBuffer);
            const view = new DataView(nativeBytes(state, wide, 2 * text.length).buffer);
            for (let i = 0; i < text.length; i++) view.setUint16((wide >>> 0) + 2 * i, text.charCodeAt(i), true);
            return text.length;
        },
    };
}
