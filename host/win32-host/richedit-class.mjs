// Win32Web: the rich edit control, RICHEDIT50W (msftedit.dll), WinForms' RichTextBox, on the EDIT engine (edit-class.mjs):
// text with a character format per character and a paragraph format per paragraph, RTF in and out, finding, zoom,
// automatic URL detection and the parent notifications.
//
// Recorded on Windows 11 (tools/ComctlRecorder: a hidden RICHEDIT50W as WinForms creates it, Segoe UI 9):
//   - WS_EX_CLIENTEDGE stays (the client area is 2 pixels in on each side) and DefWindowProc paints it: the classic
//     sunken edge, not the themed EDIT border.
//   - The format rectangle (EM_GETRECT) is the client area less 1 pixel on the left, top and right; text starts at
//     its corner (no font margins). The background is plain COLOR_WINDOW, with no WM_CTLCOLOR* to the parent.
// Documented (Microsoft's rich edit reference), with Wine's riched20 where Microsoft is silent; TO RECORD against Windows:
//   - Text: paragraph breaks are CR internally (WM_SETTEXT, EM_REPLACESEL and streams turn CR LF and LF into CR);
//     WM_GETTEXT / WM_GETTEXTLENGTH, GT_USECRLF / GTL_USECRLF and SF_TEXT stream-out report CR LF (Wine). Word wrap at
//     the window unless EM_SETTARGETDEVICE asks for none (WS_HSCROLL does not stop it); scroll bars shown only while
//     needed (ES_DISABLENOSCROLL keeps them). The default text limit is 32767 (EM_EXLIMITTEXT 0 means 64K).
//   - Character formats (EM_SETCHARFORMAT / EM_GETCHARFORMAT, CHARFORMAT2W): face, size, bold (and weight), italic,
//     underline, strike-out, charset, text colour, back colour, protection and link, per character. SCF_SELECTION on
//     an empty selection sets the format the next typed text takes (until the caret moves); SCF_WORD with it the
//     word at the caret; SCF_ALL every character and the default; SCF_DEFAULT the default, which also restyles the
//     characters still in the old default. Inserted text takes the format of the character before it (the first
//     character at the start). EM_GETCHARFORMAT's dwMask lists the attributes the whole selection shares. Effects with
//     no rendering here (sub/superscript and offsets, hidden, small caps, all caps, outline, shadow, emboss, imprint,
//     revised, disabled, underline types other than single, spacing, kerning, animation) are named errors when set.
//   - Paragraph formats (EM_SETPARAFORMAT / EM_GETPARAFORMAT, PARAFORMAT2): alignment (left, centre, right; justify is
//     a named error), start / right indents and the offset of the following lines (PFM_OFFSETINDENT relative), tab
//     stops (default every 720 twips), and bullets (PFN_BULLET: "•" at the start indent in the paragraph's first
//     character format, the text at the start indent plus the larger of the offset and the bullet's width). Spacing,
//     line spacing, numbering other than bullets, borders and shading are named errors when set. A paragraph's
//     format lives on its break (the final paragraph's on the end), so deleting a break gives the merged paragraph
//     the later one's format.
//   - Twips become pixels at 96 DPI (15 twips a pixel), times the zoom (EM_SETZOOM numerator / denominator, between
//     1/64 and 64; 0/0 turns it off), which scales the fonts and the indents.
//   - RTF (SF_RTF, SFF_SELECTION; also the clipboard's "Rich Text Format"): the reader takes \rtf1 with \ansi and
//     \ansicpg1252, the font and colour tables, \b \i \ul \ulnone \strike \fs \f \cf \highlight0 \protect \plain,
//     \pard \par \ql \qc \qr \li \ri \fi \tx \tab, bullets (\pnlvlblt, \pntext skipped), \u with \uc, \'hh, the
//     named characters (\bullet, quotes, dashes, spaces), and skips \* destinations, \info, \stylesheet and the
//     list tables. A final \par only sets the last paragraph's format. Other formatting words (\sa, \sb, \sl, \qj,
//     \sub, \super, \v, \cb, \highlight colours, pictures, objects, fields, tables, \line) are named errors; words
//     RTF readers may ignore are ignored. The writer emits RichEdit's header, font table, colour table, \pard
//     paragraphs and the changed character words per run.
//   - Notifications (EM_SETEVENTMASK): EN_CHANGE (ENM_CHANGE) and EN_UPDATE (ENM_UPDATE) are sent only when asked
//     for, EN_HSCROLL / EN_VSCROLL with ENM_SCROLL; WM_NOTIFY EN_SELCHANGE (ENM_SELCHANGE) when the selection or caret
//     moves, EN_LINK (ENM_LINK) for mouse messages and WM_SETCURSOR over a link (a nonzero answer swallows the
//     message), EN_PROTECTED (ENM_PROTECTED) before a change touching protected text (nonzero refuses it; without the
//     mask the change goes ahead), EN_MSGFILTER for keyboard (ENM_KEYEVENTS), mouse (ENM_MOUSEEVENTS) and wheel
//     (ENM_SCROLLEVENTS) messages (nonzero swallows), and EN_REQUESTRESIZE (ENM_REQUESTRESIZE) after each change and
//     on EM_REQUESTRESIZE with the format rectangle grown to the text's height.
//   - Automatic URL detection (EM_AUTOURLDETECT TRUE): runs starting with a scheme (http:, https:, ftp:, file:,
//     mailto:, news:, nntp:, telnet:, gopher:, wais:, prospero:, notes:, onenote:, tel:, callto:) or "www." up to
//     white space, less trailing punctuation, are links: underlined, in COLOR_HOTLIGHT.
//   - Clipboard: copy puts the selection as CF_UNICODETEXT (CR LF breaks) and "Rich Text Format" on the USER32 clipboard
//     with the rich edit as owner (Windows puts an OLE data object on it). Paste (WM_PASTE, Ctrl+V, Shift+Insert,
//     EM_PASTESPECIAL) asks the OLE callback's QueryAcceptData first when one is set (failure other than E_NOTIMPL
//     refuses), then takes "Rich Text Format" when present, else CF_UNICODETEXT. EM_CANPASTE answers for those.
//   - Undo is single-level, as EDIT's (EM_GETTEXTMODE reports TM_SINGLELEVELUNDO); EM_REDO redoes the last EM_UNDO.
//     Formatting is not undone.
//   - EM_FINDTEXT(EX)(W): FR_DOWN searches cpMin..cpMax forward (cpMax -1 is the end), otherwise backward from cpMin
//     down to cpMax; FR_MATCHCASE compares exactly, otherwise case-folded; FR_WHOLEWORD needs non-word characters
//     (not letters, digits or "_") around the match.
//   - ECO_SELECTIONBAR moves the text 8 pixels right (Wine's selection bar width); clicking in that bar is not modelled
//     yet (it places the caret). ECO_AUTOWORDSELECTION and the other options are kept for EM_GETOPTIONS; their
//     behaviours (word-wise drag selection) are not modelled.
// Not implemented, so diagnosed: OLE (EM_GETOLEINTERFACE: IRichEditOle and the Text Object Model), a custom copy data
// object or context menu from the OLE callback, EM_SETTARGETDEVICE with a device or a fixed width, printing
// (EM_FORMATRANGE, EM_DISPLAYBAND), and every rich edit message not handled below.
import { createEditClass } from "./edit-class.mjs";

const WM_SETTEXT = 0x000c, WM_GETTEXT = 0x000d, WM_GETTEXTLENGTH = 0x000e, WM_SETFONT = 0x0030, WM_GETFONT = 0x0031,
    WM_NCDESTROY = 0x0082, WM_CONTEXTMENU = 0x007b, WM_NCCREATE = 0x0081, WM_NOTIFY = 0x004e, WM_SETCURSOR = 0x0020,
    WM_KEYDOWN = 0x0100, WM_KEYUP = 0x0101, WM_CHAR = 0x0102, WM_SYSKEYDOWN = 0x0104, WM_SYSKEYUP = 0x0105, WM_SYSCHAR = 0x0106,
    WM_MOUSEMOVE = 0x0200, WM_LBUTTONDOWN = 0x0201, WM_LBUTTONUP = 0x0202, WM_LBUTTONDBLCLK = 0x0203, WM_RBUTTONDOWN = 0x0204,
    WM_RBUTTONUP = 0x0205, WM_RBUTTONDBLCLK = 0x0206, WM_MOUSEWHEEL = 0x020a, WM_MOUSELAST = 0x020e,
    WM_COPY = 0x0301, WM_CUT = 0x0300, WM_PASTE = 0x0302, WM_UNDO = 0x0304;
const EM_GETSEL = 0x00b0, EM_SETSEL = 0x00b1, EM_LINEFROMCHAR = 0x00c9, EM_LIMITTEXT = 0x00c5, EM_UNDO = 0x00c7,
    EM_EMPTYUNDOBUFFER = 0x00cd, EM_CANUNDO = 0x00c6, EM_SETREADONLY = 0x00cf, EM_POSFROMCHAR = 0x00d6, EM_CHARFROMPOS = 0x00d7;
const EM = { CANPASTE: 0x432, EXGETSEL: 0x434, EXLIMITTEXT: 0x435, EXLINEFROMCHAR: 0x436, EXSETSEL: 0x437, FINDTEXT: 0x438,
    GETCHARFORMAT: 0x43a, GETEVENTMASK: 0x43b, GETOLEINTERFACE: 0x43c, GETPARAFORMAT: 0x43d, GETSELTEXT: 0x43e,
    HIDESELECTION: 0x43f, PASTESPECIAL: 0x440, REQUESTRESIZE: 0x441, SELECTIONTYPE: 0x442, SETBKGNDCOLOR: 0x443,
    SETCHARFORMAT: 0x444, SETEVENTMASK: 0x445, SETOLECALLBACK: 0x446, SETPARAFORMAT: 0x447, SETTARGETDEVICE: 0x448,
    STREAMIN: 0x449, STREAMOUT: 0x44a, GETTEXTRANGE: 0x44b, SETOPTIONS: 0x44d, GETOPTIONS: 0x44e, FINDTEXTEX: 0x44f,
    SETUNDOLIMIT: 0x452, REDO: 0x454, CANREDO: 0x455, GETUNDONAME: 0x456, GETREDONAME: 0x457, STOPGROUPTYPING: 0x458,
    SETTEXTMODE: 0x459, GETTEXTMODE: 0x45a, AUTOURLDETECT: 0x45b, GETAUTOURLDETECT: 0x45c, GETTEXTEX: 0x45e,
    GETTEXTLENGTHEX: 0x45f, SETTEXTEX: 0x461, SETLANGOPTIONS: 0x478, GETLANGOPTIONS: 0x479, GETIMECOMPMODE: 0x47a,
    FINDTEXTW: 0x47b, FINDTEXTEXW: 0x47c, SETTYPOGRAPHYOPTIONS: 0x4ca, GETTYPOGRAPHYOPTIONS: 0x4cb, SETEDITSTYLE: 0x4cc,
    GETEDITSTYLE: 0x4cd, GETSCROLLPOS: 0x4dd, SETSCROLLPOS: 0x4de, GETZOOM: 0x4e0, SETZOOM: 0x4e1 };
const SCF_SELECTION = 0x1, SCF_WORD = 0x2, SCF_ALL = 0x4;
const CFM = { BOLD: 0x1, ITALIC: 0x2, UNDERLINE: 0x4, STRIKEOUT: 0x8, PROTECTED: 0x10, LINK: 0x20, SMALLCAPS: 0x40,
    ALLCAPS: 0x80, HIDDEN: 0x100, OUTLINE: 0x200, SHADOW: 0x400, EMBOSS: 0x800, IMPRINT: 0x1000, DISABLED: 0x2000,
    REVISED: 0x4000, SUBSCRIPT: 0x10000, SUPERSCRIPT: 0x20000, WEIGHT: 0x400000, UNDERLINETYPE: 0x800000, LCID: 0x2000000,
    BACKCOLOR: 0x4000000, CHARSET: 0x8000000, OFFSET: 0x10000000, FACE: 0x20000000, COLOR: 0x40000000, SIZE: 0x80000000,
    SPACING: 0x200000, KERNING: 0x100000, STYLE: 0x80000, ANIMATION: 0x40000, REVAUTHOR: 0x8000 };
const CFE_AUTOCOLOR = 0x40000000, CFE_AUTOBACKCOLOR = 0x4000000;
// The CHARFORMAT2W attributes this control models; the effect bits it cannot draw are errors when set.
const unrenderedEffects = CFM.SMALLCAPS | CFM.ALLCAPS | CFM.HIDDEN | CFM.OUTLINE | CFM.SHADOW | CFM.EMBOSS | CFM.IMPRINT |
    CFM.DISABLED | CFM.REVISED | CFM.SUBSCRIPT | CFM.SUPERSCRIPT;
const PFM = { STARTINDENT: 0x1, RIGHTINDENT: 0x2, OFFSET: 0x4, ALIGNMENT: 0x8, TABSTOPS: 0x10, NUMBERING: 0x20,
    SPACEBEFORE: 0x40, SPACEAFTER: 0x80, LINESPACING: 0x100, STYLE: 0x400, BORDER: 0x800, SHADING: 0x1000,
    NUMBERINGSTYLE: 0x2000, NUMBERINGTAB: 0x4000, NUMBERINGSTART: 0x8000, RTLPARA: 0x10000, OFFSETINDENT: 0x80000000 };
const modelledParagraph = PFM.STARTINDENT | PFM.RIGHTINDENT | PFM.OFFSET | PFM.ALIGNMENT | PFM.TABSTOPS | PFM.NUMBERING | PFM.OFFSETINDENT;
const PFA_LEFT = 1, PFA_RIGHT = 2, PFA_CENTER = 3, PFN_BULLET = 1;
const SF_TEXT = 0x1, SF_RTF = 0x2, SF_UNICODE = 0x10, SFF_SELECTION = 0x8000;
const ENM = { CHANGE: 0x1, UPDATE: 0x2, SCROLL: 0x4, SCROLLEVENTS: 0x8, KEYEVENTS: 0x10000, MOUSEEVENTS: 0x20000,
    REQUESTRESIZE: 0x40000, SELCHANGE: 0x80000, PROTECTED: 0x200000, LINK: 0x4000000 };
const EN = { CHANGE: 0x0300, UPDATE: 0x0400, HSCROLL: 0x0601, VSCROLL: 0x0602, MSGFILTER: 0x0700, REQUESTRESIZE: 0x0701,
    SELCHANGE: 0x0702, PROTECTED: 0x0704, LINK: 0x070b };
const ECO = { AUTOWORDSELECTION: 0x1, AUTOVSCROLL: 0x40, AUTOHSCROLL: 0x80, NOHIDESEL: 0x100, READONLY: 0x800,
    WANTRETURN: 0x1000, SAVESEL: 0x8000, SELECTIONBAR: 0x1000000, VERTICAL: 0x400000 };
const FR_DOWN = 1, FR_WHOLEWORD = 2, FR_MATCHCASE = 4;
const ES_DISABLENOSCROLL = 0x2000, ES_READONLY = 0x800, ES_MULTILINE = 0x4;
const COLOR_WINDOW = 5, COLOR_WINDOWTEXT = 8, COLOR_GRAYTEXT = 17, COLOR_HOTLIGHT = 26;
const CF_TEXT = 1, CF_UNICODETEXT = 13, GMEM_MOVEABLE = 0x2;
const S_OK = 0, E_NOTIMPL = 0x80004001 | 0, RECO_PASTE = 0;
const selectionBarWidth = 8, defaultTabTwips = 720, twipsPerPixel = 15;
const streamCallbackSignature = "stdcall:u32(p32,p32,i32,p32)";
const bullet = "\u2022";

// ------------------------------------------------------------------ RTF
const rtfCharacters = { bullet: "\u2022", lquote: "\u2018", rquote: "\u2019", ldblquote: "\u201c", rdblquote: "\u201d",
    endash: "\u2013", emdash: "\u2014", enspace: "\u2002", emspace: "\u2003", qmspace: "\u2005", zwj: "\u200d", zwnj: "\u200c",
    ltrmark: "\u200e", rtlmark: "\u200f", tab: "\t" };
const rtfSkippedDestinations = new Set(["fonttbl", "colortbl", "stylesheet", "info", "pntext", "pn", "listtable", "listoverridetable",
    "rsidtbl", "generator", "latentstyles", "themedata", "colorschememapping", "datastore", "xmlnstbl", "mmathPr", "header",
    "footer", "headerl", "headerr", "headerf", "footerl", "footerr", "footerf", "fldinst", "nonshppict", "revtbl", "filetbl"]);
const rtfUnsupported = new Set(["sa", "sb", "sl", "qj", "qd", "sub", "super", "up", "dn", "v", "cb", "chcbpat", "cbpat", "pict",
    "object", "field", "trowd", "cell", "row", "line", "page", "sect", "shp", "caps", "scaps", "outl", "shad", "embo", "impr",
    "expnd", "expndtw", "charscalex", "ulw", "uld", "uldb", "ulwave", "ulth", "uldash", "rtlpar", "intbl", "pnlvlbody", "pnlvlcont"]);
// Code page 1252's 0x80..0x9F (the rest of its high half is Latin-1).
const cp1252High = [0x20ac, 0x81, 0x201a, 0x192, 0x201e, 0x2026, 0x2020, 0x2021, 0x2c6, 0x2030, 0x160, 0x2039, 0x152, 0x8d, 0x17d, 0x8f,
    0x90, 0x2018, 0x2019, 0x201c, 0x201d, 0x2022, 0x2013, 0x2014, 0x2dc, 0x2122, 0x161, 0x203a, 0x153, 0x9d, 0x17e, 0x178];
const fromCp1252 = byte => byte >= 0x80 && byte < 0xa0 ? String.fromCharCode(cp1252High[byte - 0x80]) : String.fromCharCode(byte);
const toCp1252 = unit => { if (unit < 0x80 || (unit >= 0xa0 && unit <= 0xff)) return unit; const i = cp1252High.indexOf(unit); return i >= 0 ? 0x80 + i : -1; };

// Reads RTF (a string of byte values) into { text, chars: [format per character], paragraphs: [format per character and
// one for the end], last: the final paragraph's format }. base: { char, paragraph } formats \plain and \pard reset to.
export function readRtf(source, base, failRtf) {
    const fonts = new Map(), colors = [];
    let state = { char: { ...base.char }, paragraph: { ...base.paragraph, tabs: [] }, destination: "body", uc: 1, skip: 0 };
    const stack = [];
    let text = "", chars = [], paragraphs = [], pendingTabs = [], codePage = 1252, fontEntry = null, color = null, lastWasPar = false, pendingBullet = false;
    const append = unit => {
        if (state.destination !== "body") return;
        if (state.skip > 0) { state.skip--; return; }
        text += unit;
        chars.push(state.char);
        paragraphs.push(state.paragraph);
        lastWasPar = false;
    };
    const charFormat = changes => { state.char = { ...state.char, ...changes }; };
    let i = 0;
    if (!source.startsWith("{\\rtf")) throw failRtf("RTF that does not start with {\\rtf is not implemented");
    while (i < source.length) {
        const c = source[i];
        if (c === "{") { stack.push(state); state = { ...state }; i++; continue; }
        if (c === "}") {
            if (state.destination === "fonttbl" && fontEntry) fontEntry = null;
            state = stack.pop() ?? state;
            // A bullet (\pnlvlblt) named inside its {\*\pn ...} group belongs to the paragraph around it.
            if (pendingBullet && state.destination === "body") { state.paragraph = { ...state.paragraph, bullet: true }; pendingBullet = false; }
            i++;
            if (!stack.length) break;
            continue;
        }
        if (c === "\r" || c === "\n") { i++; continue; }
        if (c !== "\\") {
            i++;
            if (state.destination === "fonttbl") {
                if (c === ";") { if (fontEntry) fontEntry.name = fontEntry.name.trim(); }
                else if (fontEntry) fontEntry.name += c;
            } else if (state.destination === "colortbl") {
                if (c === ";") { colors.push(color); color = null; }
            } else append(c);
            continue;
        }
        // A control symbol or word.
        const next = source[i + 1];
        if (next === undefined) break;
        if (!/[a-zA-Z]/.test(next)) {
            i += 2;
            if (next === "'") {
                const byte = parseInt(source.substr(i, 2), 16);
                i += 2;
                if (state.destination === "fonttbl" && fontEntry) { fontEntry.name += fromCp1252(byte); continue; }
                if (state.destination !== "body") continue;
                if (codePage !== 1252) throw failRtf("RTF in code page " + codePage + " is not implemented");
                if (state.char.charset && state.char.charset !== 1) throw failRtf("RTF text in font charset " + state.char.charset + " is not implemented");
                append(fromCp1252(byte));
            } else if (next === "*") {
                state.destination = state.destination === "body" ? "ignorable" : state.destination;
                // An ignorable destination the reader knows is read; an unknown one is skipped.
                const word = /^\\([a-zA-Z]+)/.exec(source.slice(i));
                if (word && rtfSkippedDestinations.has(word[1])) state.destination = word[1] === "pn" ? "pn" : "skip";
                else state.destination = "skip";
            } else if (next === "~") append("\u00a0");
            else if (next === "_") append("\u2011");
            else if (next === "-") { /* optional hyphen: not shown */ }
            else if (next === "\r" || next === "\n") { if (state.destination === "body") { append("\r"); lastWasPar = true; } }
            else append(next);
            continue;
        }
        const match = /^\\([a-zA-Z]+)(-?\d+)? ?/.exec(source.slice(i, i + 64));
        i += match[0].length;
        const word = match[1], hasParameter = match[2] !== undefined, parameter = hasParameter ? +match[2] : 1;
        if (state.destination === "skip") continue;
        if (state.destination === "pn") { if (word === "pnlvlblt") pendingBullet = true; continue; }
        if (state.destination === "fonttbl") {
            if (word === "f") { fontEntry = { name: "", charset: 0 }; fonts.set(parameter, fontEntry); }
            else if (word === "fcharset" && fontEntry) fontEntry.charset = parameter;
            continue;
        }
        if (state.destination === "colortbl") {
            color ??= 0;
            if (word === "red") color = (color & ~0xff) | (parameter & 0xff);
            else if (word === "green") color = (color & ~0xff00) | ((parameter & 0xff) << 8);
            else if (word === "blue") color = (color & ~0xff0000) | ((parameter & 0xff) << 16);
            continue;
        }
        if (rtfSkippedDestinations.has(word)) {
            if (word === "pn") state.destination = "pn";
            else if (word === "fonttbl" || word === "colortbl") state.destination = word;
            else state.destination = "skip";
            continue;
        }
        if (rtfUnsupported.has(word) && !(hasParameter && parameter === 0 && word !== "line"))
            throw failRtf("the RTF control word \\" + word + (hasParameter ? parameter : "") + " is not implemented");
        if (word in rtfCharacters) { append(rtfCharacters[word]); continue; }
        switch (word) {
            case "ansicpg": codePage = parameter; break;
            case "mac": case "pc": case "pca": throw failRtf("RTF character set \\" + word + " is not implemented");
            case "uc": state.uc = parameter; break;
            case "u": append(String.fromCharCode(parameter < 0 ? parameter + 65536 : parameter)); state.skip = state.uc; break;
            case "par": append("\r"); lastWasPar = true; state.paragraph = { ...state.paragraph }; break;
            case "pard": state.paragraph = { ...base.paragraph, tabs: [] }; pendingTabs = []; break;
            case "plain": state.char = { ...base.char, ...(fonts.has(0) ? { face: fonts.get(0).name, charset: fonts.get(0).charset } : {}), height: 240 }; break;
            case "b": charFormat({ weight: hasParameter && parameter === 0 ? 400 : 700 }); break;
            case "i": charFormat({ italic: !(hasParameter && parameter === 0) }); break;
            case "ul": charFormat({ underline: !(hasParameter && parameter === 0) }); break;
            case "ulnone": charFormat({ underline: false }); break;
            case "strike": charFormat({ strike: !(hasParameter && parameter === 0) }); break;
            case "protect": charFormat({ protected: !(hasParameter && parameter === 0) }); break;
            case "fs": charFormat({ height: parameter * 10 }); break;
            case "f": { const font = fonts.get(parameter); if (font) charFormat({ face: font.name, charset: font.charset }); break; }
            case "cf": charFormat({ color: parameter > 0 && colors[parameter] !== null && colors[parameter] !== undefined ? colors[parameter] : null }); break;
            case "highlight": if (parameter !== 0) throw failRtf("RTF highlighting (\\highlight" + parameter + ") is not implemented"); break;
            case "ql": state.paragraph = { ...state.paragraph, align: PFA_LEFT }; break;
            case "qc": state.paragraph = { ...state.paragraph, align: PFA_CENTER }; break;
            case "qr": state.paragraph = { ...state.paragraph, align: PFA_RIGHT }; break;
            case "li": state.paragraph = { ...state.paragraph, start: parameter }; break;
            case "ri": state.paragraph = { ...state.paragraph, right: parameter }; break;
            case "fi": state.paragraph = { ...state.paragraph, firstOffset: parameter }; break;
            case "tx": pendingTabs = [...pendingTabs, parameter]; state.paragraph = { ...state.paragraph, tabs: pendingTabs }; break;
            default: break; // RTF readers ignore words they do not know (\rtf, \ansi, \deff, \lang, \viewkind, ...)
        }
    }
    // \fi is the first line's offset from \li; PARAFORMAT keeps the start indent of the first line and the offset of
    // the rest: start = li + fi, offset = -fi.
    const convert = p => ({ align: p.align, start: (p.start ?? 0) + (p.firstOffset ?? 0), right: p.right ?? 0,
        offset: -(p.firstOffset ?? 0), bullet: !!p.bullet, tabs: p.tabs ?? [] });
    let last = convert(state.paragraph);
    if (lastWasPar && text.endsWith("\r")) { last = convert(paragraphs.pop()); text = text.slice(0, -1); chars.pop(); }
    return { text, chars, paragraphs: paragraphs.map(convert), last };
}

export function createRichEditClass(context) {
    const { windows, call, withFrame, view, writeString, fail, defWindowProc, style, callFunction, parentOf, idOf } = context;
    const rich = new Map();
    const failRich = problem => fail("RICHEDIT50W", problem);
    const textOf = hwnd => windows.getWindowTitle(hwnd) ?? "";
    function stateOf(hwnd) {
        let state = rich.get(hwnd >>> 0);
        if (!state) rich.set(hwnd >>> 0, state = { background: null, eventMask: 0, options: 0, langOptions: 0, autoUrl: 0,
            undoLimit: 100, editStyle: 0, typography: 0, wrap: true, oleCallback: 0, zoom: null, hidden: false, redo: false,
            formats: [], formatIds: new Map(), chars: null, defaultFormat: -1, pending: null, pendingAt: -1,
            paragraphFormats: [], paragraphIds: new Map(), paragraphs: null, styles: new Map(), lastSelection: null,
            urls: { text: null, ranges: [] }, message: [0, 0, 0] });
        return state;
    }

    const edit = createEditClass({ ...context, className: "RICHEDIT50W", variant: {
        formatRect: (width, height, lineHeight, hwnd) => {
            const bar = stateOf(hwnd).options & ECO.SELECTIONBAR ? selectionBarWidth : 0;
            return [1 + bar, 1, Math.max(1 + bar, width - 1), height];
        },
        noFontMargins: true,
        plainRedraw: true,
        classicBorder: true,
        newline: "\r",
        wraps: hwnd => stateOf(hwnd).wrap,
        autoScrollBars: hwnd => !(style(hwnd) & ES_DISABLENOSCROLL),
        colors: hwnd => {
            const state = stateOf(hwnd), enabled = windows.isWindowEnabled(hwnd);
            return { background: state.background ?? call("user32!GetSysColor", COLOR_WINDOW),
                text: call("user32!GetSysColor", enabled ? COLOR_WINDOWTEXT : COLOR_GRAYTEXT) };
        },
        styles: hwnd => stylesOf(hwnd),
        paragraph: (hwnd, start) => paragraphLayout(hwnd, start),
        notifies: (hwnd, code) => {
            const mask = stateOf(hwnd).eventMask;
            if (code === EN.CHANGE) return (mask & ENM.CHANGE) !== 0;
            if (code === EN.UPDATE) return (mask & ENM.UPDATE) !== 0;
            if (code === EN.HSCROLL || code === EN.VSCROLL) return (mask & ENM.SCROLL) !== 0;
            return true;
        },
        mayChange: (hwnd, start, end) => mayChange(hwnd, start, end),
        replaced: (hwnd, start, end, count) => replaced(hwnd, start, end, count),
        selectionChanged: hwnd => selectionChanged(hwnd),
        selectionHidden: hwnd => stateOf(hwnd).hidden,
        afterChange: hwnd => { const state = stateOf(hwnd); state.redo = false; if (state.undoLimit === 0) self(hwnd, EM_EMPTYUNDOBUFFER); requestResize(hwnd); },
        copy: (hwnd, start, end) => { copy(hwnd, start, end); return true; },
        paste: hwnd => { paste(hwnd, 0); return true; },
    } });
    const { engine } = edit;
    const self = (hwnd, message, wparam = 0, lparam = 0) => edit.procedure(hwnd, message, wparam, lparam);
    const selectionOf = hwnd => engine.selection(hwnd);

    // ------------------------------------------------------------------ character formats
    // A format: { face, height (twips), weight, italic, underline, strike, charset, pitch, color (COLORREF or null:
    // automatic), back (or null), protected, link }. Equal formats share one id.
    function formatId(state, format) {
        const key = JSON.stringify(format);
        let id = state.formatIds.get(key);
        if (id === undefined) { id = state.formats.length; state.formats.push(Object.freeze({ ...format })); state.formatIds.set(key, id); }
        return id;
    }
    function paragraphId(state, paragraph) {
        const normal = { align: paragraph.align ?? PFA_LEFT, start: paragraph.start ?? 0, right: paragraph.right ?? 0, offset: paragraph.offset ?? 0,
            bullet: !!paragraph.bullet, tabs: [...(paragraph.tabs ?? [])] };
        const key = JSON.stringify(normal);
        let id = state.paragraphIds.get(key);
        if (id === undefined) { id = state.paragraphFormats.length; state.paragraphFormats.push(Object.freeze(normal)); state.paragraphIds.set(key, id); }
        return id;
    }
    // The format of a LOGFONTW in guest memory.
    // emHeight: the character height in pixels when lfHeight is a cell height (positive), from the font's TEXTMETRIC.
    function formatOfLogFont(at, emHeight) {
        const data = view(), lfHeight = data.getInt32(at, true) > 0 ? -emHeight() : data.getInt32(at, true);
        let face = "";
        for (let k = 0; k < 32; k++) { const unit = data.getUint16(at + 28 + 2 * k, true); if (!unit) break; face += String.fromCharCode(unit); }
        return { face, height: Math.round(-lfHeight * twipsPerPixel), weight: data.getInt32(at + 16, true) || 400, italic: data.getUint8(at + 20) !== 0,
            underline: data.getUint8(at + 21) !== 0, strike: data.getUint8(at + 22) !== 0, charset: data.getUint8(at + 23),
            pitch: data.getUint8(at + 27), color: null, back: null, protected: false, link: false };
    }
    function fontFormat(font) {
        return withFrame(frame => {
            for (let k = 0; k < 92; k += 4) view().setInt32(frame + k, 0, true);
            if (!call("gdi32!GetObjectW", font, 92, frame)) throw failRich("WM_SETFONT with a handle that is not a font");
            // A cell height (the stock system font's) less the internal leading is the character height.
            return formatOfLogFont(frame, () => withFrame(metrics => {
                const dc = call("gdi32!CreateCompatibleDC", 0);
                try {
                    call("gdi32!SelectObject", dc, font);
                    call("gdi32!GetTextMetricsW", dc, metrics);
                    return view().getInt32(metrics, true) - view().getInt32(metrics + 12, true);
                } finally {
                    call("gdi32!DeleteDC", dc);
                }
            }));
        });
    }
    // The per-character arrays, made on first use: every character in the default format, one default paragraph.
    function ensure(hwnd) {
        const state = stateOf(hwnd), length = textOf(hwnd).length;
        if (state.defaultFormat < 0) state.defaultFormat = formatId(state, fontFormat(engine.fontOf(hwnd)));
        if (!state.chars) {
            state.chars = new Array(length).fill(state.defaultFormat);
            state.paragraphs = new Array(length + 1).fill(paragraphId(state, {}));
        }
        if (state.chars.length !== length) throw failRich("the character formats lost track of the text (" + state.chars.length + " for " + length + ")");
        return state;
    }
    const zoomOf = state => state.zoom ? state.zoom[0] / state.zoom[1] : 1;
    const toPixels = (state, twips) => Math.round(twips * zoomOf(state) / twipsPerPixel);

    // The engine's style of a format (and link): its font (made on first use, at the zoom), colour and back colour.
    function styleOf(hwnd, id, link) {
        const state = stateOf(hwnd), key = id * 2 + (link ? 1 : 0);
        let cached = state.styles.get(key);
        if (cached) return cached;
        const format = state.formats[id];
        const font = withFrame(frame => {
            for (let k = 0; k < 92; k += 4) view().setInt32(frame + k, 0, true);
            const data = view();
            data.setInt32(frame, -Math.max(1, Math.round(format.height * zoomOf(state) / twipsPerPixel)), true);
            data.setInt32(frame + 16, format.weight, true);
            data.setUint8(frame + 20, format.italic ? 1 : 0);
            data.setUint8(frame + 21, format.underline || link ? 1 : 0);
            data.setUint8(frame + 22, format.strike ? 1 : 0);
            data.setUint8(frame + 23, format.charset);
            data.setUint8(frame + 27, format.pitch);
            for (let k = 0; k < Math.min(31, format.face.length); k++) data.setUint16(frame + 28 + 2 * k, format.face.charCodeAt(k), true);
            return call("gdi32!CreateFontIndirectW", frame);
        });
        cached = { font, color: link ? call("user32!GetSysColor", COLOR_HOTLIGHT) : format.color, back: format.back };
        state.styles.set(key, cached);
        return cached;
    }
    function dropStyles(hwnd) {
        const state = stateOf(hwnd);
        for (const { font } of state.styles.values()) call("gdi32!DeleteObject", font);
        state.styles.clear();
        engine.forgetFonts(hwnd);
    }
    function stylesOf(hwnd) {
        const state = ensure(hwnd), length = state.chars.length, links = linkRanges(hwnd);
        const linked = index => state.formats[state.chars[index]]?.link || links.some(([s, e]) => index >= s && index < e);
        const at = index => index < length ? styleOf(hwnd, state.chars[index], linked(index))
            : styleOf(hwnd, length ? state.chars[length - 1] : state.defaultFormat, false);
        const firstId = length ? state.chars[0] : state.defaultFormat;
        const uniform = !links.length && !state.formats[firstId].link && state.chars.every(id => id === firstId);
        const fallback = styleOf(hwnd, firstId, false);
        return { at, fallback, uniform };
    }

    // ------------------------------------------------------------------ paragraphs
    const breakAfter = (text, at) => { for (let k = at; k < text.length; k++) if (text[k] === "\r" || text[k] === "\n") return k; return text.length; };
    // The engine's paragraph layout: indents and tabs in pixels, the bullet's place.
    function paragraphLayout(hwnd, start) {
        const state = ensure(hwnd), text = textOf(hwnd), format = state.paragraphFormats[state.paragraphs[breakAfter(text, start)]];
        const startIndent = toPixels(state, format.start), offset = toPixels(state, format.offset);
        const tabs = { stops: format.tabs.map(twips => toPixels(state, twips & 0xffffff)).filter(x => x > 0), interval: Math.max(1, toPixels(state, defaultTabTwips)) };
        let first = startIndent, rest = startIndent + offset, mark = null;
        if (format.bullet) {
            const font = styleOf(hwnd, state.chars[start] ?? state.chars[start - 1] ?? state.defaultFormat, false).font;
            first = rest = startIndent + Math.max(offset, engine.advance(hwnd, font, bullet.charCodeAt(0)));
            mark = { text: bullet, x: startIndent };
        }
        const align = format.align === PFA_RIGHT ? 2 : format.align === PFA_CENTER ? 1 : 0;
        return { align, first, rest, right: toPixels(state, format.right), tabs, bullet: mark };
    }

    // ------------------------------------------------------------------ keeping the formats with the text
    // [start, end) became `count` characters: the new ones take the insertion format (the pending one, else the
    // character before, else the first) and the format of the paragraph whose break follows `end`.
    function replaced(hwnd, start, end, count) {
        const state = stateOf(hwnd);
        if (!state.chars) {
            // First change: the arrays describe the text before it.
            const before = textOf(hwnd).length - count + (end - start);
            if (state.defaultFormat < 0) state.defaultFormat = formatId(state, fontFormat(engine.fontOf(hwnd)));
            state.chars = new Array(before).fill(state.defaultFormat);
            state.paragraphs = new Array(before + 1).fill(paragraphId(state, {}));
        }
        const format = state.pending ?? (start > 0 ? state.chars[start - 1] : state.chars[0] ?? state.defaultFormat);
        const text = textOf(hwnd), breakAt = breakAfter(text, start + count), oldBreak = breakAt - count + (end - start);
        const paragraph = state.paragraphs[Math.min(oldBreak, state.paragraphs.length - 1)];
        state.chars.splice(start, end - start, ...new Array(count).fill(format));
        state.paragraphs.splice(start, end - start, ...new Array(count).fill(paragraph));
        if (count) state.pending = null;
    }
    // EN_PROTECTED before changing protected text (see the header).
    function mayChange(hwnd, start, end) {
        const state = ensure(hwnd);
        const touched = end > start ? state.chars.slice(start, end) : [state.chars[start - 1], state.chars[start]].filter(id => id !== undefined);
        const isProtected = end > start ? touched.some(id => state.formats[id].protected) : touched.length === 2 && touched.every(id => state.formats[id].protected);
        if (!isProtected || !(state.eventMask & ENM.PROTECTED)) return true;
        const [message, wparam, lparam] = state.message;
        return notifyParent(hwnd, EN.PROTECTED, 24, (frame, data) => {
            data.setUint32(frame + 12, message, true); data.setUint32(frame + 16, wparam, true); data.setInt32(frame + 20, lparam, true);
            data.setInt32(frame + 24, start, true); data.setInt32(frame + 28, end, true);
        }) === 0;
    }

    // ------------------------------------------------------------------ notifications
    // WM_NOTIFY to the parent with an NMHDR and `extra` bytes filled by `fill(frame, view)`; the parent's answer.
    function notifyParent(hwnd, code, extra, fill, after) {
        const parent = parentOf(hwnd);
        if (!parent) return 0;
        return withFrame(frame => {
            const data = view();
            data.setUint32(frame, hwnd >>> 0, true);
            data.setUint32(frame + 4, idOf(hwnd), true);
            data.setUint32(frame + 8, code, true);
            for (let k = 12; k < 12 + extra; k += 4) data.setUint32(frame + k, 0, true);
            fill?.(frame, data);
            const result = context.send(parent, WM_NOTIFY, idOf(hwnd), frame);
            after?.(frame, view());
            return result;
        });
    }
    function selectionChanged(hwnd) {
        const state = stateOf(hwnd), [start, end] = selectionOf(hwnd);
        if (state.pending !== null && state.pendingAt !== start) state.pending = null;
        if (state.lastSelection && state.lastSelection[0] === start && state.lastSelection[1] === end) return;
        state.lastSelection = [start, end];
        if (!(state.eventMask & ENM.SELCHANGE)) return;
        // SELCHANGE: NMHDR, CHARRANGE, seltyp (SEL_EMPTY 0, SEL_TEXT 1, SEL_MULTICHAR 4).
        notifyParent(hwnd, EN.SELCHANGE, 12, (frame, data) => {
            data.setInt32(frame + 12, start, true); data.setInt32(frame + 16, end, true);
            data.setUint16(frame + 20, end === start ? 0 : end - start > 1 ? 1 | 4 : 1, true);
        });
    }
    function requestResize(hwnd) {
        const state = stateOf(hwnd);
        if (!(state.eventMask & ENM.REQUESTRESIZE)) return;
        const lay = engine.layout(hwnd), last = lay.lines[lay.lines.length - 1];
        notifyParent(hwnd, EN.REQUESTRESIZE, 16, (frame, data) => {
            [lay.format[0], lay.top, lay.format[2], lay.top + last.top + last.height].forEach((v, k) => data.setInt32(frame + 12 + 4 * k, v, true));
        });
    }
    // EN_MSGFILTER: true when the parent swallowed the message; it may rewrite wParam and lParam.
    function filtered(hwnd, message, args) {
        const mask = stateOf(hwnd).eventMask;
        const keyboard = message >= WM_KEYDOWN && message <= WM_SYSCHAR;
        const mouse = message >= WM_MOUSEMOVE && message <= WM_MOUSELAST;
        if (!(keyboard && mask & ENM.KEYEVENTS) && !(mouse && message !== WM_MOUSEWHEEL && mask & ENM.MOUSEEVENTS) &&
            !(message === WM_MOUSEWHEEL && mask & (ENM.SCROLLEVENTS | ENM.MOUSEEVENTS))) return false;
        return notifyParent(hwnd, EN.MSGFILTER, 12, (frame, data) => {
            data.setUint32(frame + 12, message, true); data.setUint32(frame + 16, args[0], true); data.setInt32(frame + 20, args[1], true);
        }, (frame, data) => { args[0] = data.getUint32(frame + 16, true); args[1] = data.getInt32(frame + 20, true); }) !== 0;
    }

    // ------------------------------------------------------------------ links
    const urlPattern = /(?:https?:\/\/|ftp:\/\/|file:\/\/|mailto:|news:|nntp:|telnet:|gopher:|wais:|prospero:|notes:|onenote:|tel:|callto:|www\.)[^\s<>"]*/gi;
    function linkRanges(hwnd) {
        const state = stateOf(hwnd), text = textOf(hwnd);
        if (!state.autoUrl) return [];
        if (state.urls.text === text) return state.urls.ranges;
        const ranges = [];
        for (const match of text.matchAll(urlPattern)) {
            if (match.index > 0 && /[\w]/.test(text[match.index - 1])) continue;
            let end = match.index + match[0].length;
            while (end > match.index && /[.,;:!?)\]}'"]/.test(text[end - 1])) end--;
            if (end - match.index > match[0].replace(/[^:./]*$/, "").length || /^www\./i.test(match[0])) ranges.push([match.index, end]);
        }
        state.urls = { text, ranges };
        return ranges;
    }
    // The link [start, end) under a client point, or null.
    function linkAt(hwnd, x, y) {
        const state = ensure(hwnd), lay = engine.layout(hwnd), { index } = engine.boundaryAt(hwnd, lay, x, y);
        const [cx] = engine.pointOf(hwnd, lay, index);
        const character = cx > x ? index - 1 : index; // the character the point is over
        if (character < 0 || character >= textOf(hwnd).length) return null;
        const range = linkRanges(hwnd).find(([s, e]) => character >= s && character < e);
        if (range) return range;
        if (!state.formats[state.chars[character]].link) return null;
        let s = character, e = character + 1;
        while (s > 0 && state.formats[state.chars[s - 1]].link) s--;
        while (e < state.chars.length && state.formats[state.chars[e]].link) e++;
        return [s, e];
    }
    // EN_LINK for a mouse message over a link: the parent's answer (nonzero swallows the message), or null.
    function linkNotification(hwnd, message, wparam, lparam) {
        if (!(stateOf(hwnd).eventMask & ENM.LINK)) return null;
        let x = (lparam << 16) >> 16, y = lparam >> 16;
        if (message === WM_SETCURSOR) [x, y] = withFrame(frame => { call("user32!GetCursorPos", frame); call("user32!ScreenToClient", hwnd, frame); return [view().getInt32(frame, true), view().getInt32(frame + 4, true)]; });
        const range = linkAt(hwnd, x, y);
        if (!range) return null;
        return notifyParent(hwnd, EN.LINK, 20, (frame, data) => {
            data.setUint32(frame + 12, message, true); data.setUint32(frame + 16, wparam, true); data.setInt32(frame + 20, lparam, true);
            data.setInt32(frame + 24, range[0], true); data.setInt32(frame + 28, range[1], true);
        });
    }

    // ------------------------------------------------------------------ EM_SETCHARFORMAT / EM_GETCHARFORMAT
    function readCharFormat(at, current) {
        const data = view(), size = data.getUint32(at, true), mask = data.getUint32(at + 4, true) >>> 0, effects = data.getUint32(at + 8, true);
        const extended = size >= 116;
        const changes = {};
        const unsupported = mask & unrenderedEffects & effects;
        if (unsupported) throw failRich("character effects 0x" + unsupported.toString(16) + " are not implemented");
        if (mask & CFM.OFFSET && data.getInt32(at + 16, true) !== 0) throw failRich("a character offset (sub/superscript) is not implemented");
        if (extended) {
            if (mask & CFM.UNDERLINETYPE && data.getUint8(at + 112) > 1) throw failRich("underline type " + data.getUint8(at + 112) + " is not implemented");
            if (mask & CFM.SPACING && data.getInt16(at + 92, true) !== 0) throw failRich("character spacing is not implemented");
            if (mask & CFM.ANIMATION && data.getUint8(at + 113) !== 0) throw failRich("text animation is not implemented");
        }
        if (mask & CFM.BOLD) changes.weight = effects & CFM.BOLD ? 700 : 400;
        if (extended && mask & CFM.WEIGHT) changes.weight = data.getUint16(at + 90, true) || 400;
        if (mask & CFM.ITALIC) changes.italic = (effects & CFM.ITALIC) !== 0;
        if (mask & CFM.UNDERLINE) changes.underline = (effects & CFM.UNDERLINE) !== 0;
        if (mask & CFM.STRIKEOUT) changes.strike = (effects & CFM.STRIKEOUT) !== 0;
        if (mask & CFM.PROTECTED) changes.protected = (effects & CFM.PROTECTED) !== 0;
        if (mask & CFM.LINK) changes.link = (effects & CFM.LINK) !== 0;
        if (mask & CFM.SIZE) changes.height = data.getInt32(at + 12, true);
        if (mask & CFM.COLOR) changes.color = effects & CFE_AUTOCOLOR ? null : data.getUint32(at + 20, true) & 0xffffff;
        if (mask & CFM.CHARSET) changes.charset = data.getUint8(at + 24);
        if (mask & CFM.FACE) {
            let face = "";
            for (let k = 0; k < 32; k++) { const unit = data.getUint16(at + 26 + 2 * k, true); if (!unit) break; face += String.fromCharCode(unit); }
            changes.face = face;
            changes.pitch = data.getUint8(at + 25);
        }
        if (extended && mask & CFM.BACKCOLOR) changes.back = effects & CFE_AUTOBACKCOLOR ? null : data.getUint32(at + 96, true) & 0xffffff;
        return changes;
    }
    function setCharFormat(hwnd, flags, at) {
        const state = ensure(hwnd), [start, end] = selectionOf(hwnd);
        if (!(at >>> 0)) return 0;
        const apply = id => formatId(state, { ...state.formats[id], ...readCharFormat(at) });
        const restyle = (from, to) => { for (let k = from; k < to; k++) state.chars[k] = apply(state.chars[k]); };
        if (flags & SCF_ALL) {
            restyle(0, state.chars.length);
            state.defaultFormat = apply(state.defaultFormat);
            state.pending = null;
        } else if (flags & SCF_SELECTION) {
            let [from, to] = [start, end];
            if (flags & SCF_WORD && from === to) {
                const text = textOf(hwnd);
                while (from > 0 && /\w/.test(text[from - 1])) from--;
                while (to < text.length && /\w/.test(text[to])) to++;
            }
            if (from === to) {
                state.pending = apply(state.pending ?? (from > 0 ? state.chars[from - 1] : state.chars[0] ?? state.defaultFormat));
                state.pendingAt = from;
            } else restyle(from, to);
        } else if (flags === 0) {
            // SCF_DEFAULT: the default, and the characters still in it.
            const old = state.defaultFormat;
            state.defaultFormat = apply(old);
            for (let k = 0; k < state.chars.length; k++) if (state.chars[k] === old) state.chars[k] = state.defaultFormat;
        } else throw failRich("EM_SETCHARFORMAT flags 0x" + flags.toString(16) + " are not implemented");
        engine.refresh(hwnd);
        return 1;
    }
    function writeCharFormat(at, format, mask) {
        const data = view(), size = data.getUint32(at, true);
        const effects = (format.weight >= 700 ? CFM.BOLD : 0) | (format.italic ? CFM.ITALIC : 0) | (format.underline ? CFM.UNDERLINE : 0) |
            (format.strike ? CFM.STRIKEOUT : 0) | (format.protected ? CFM.PROTECTED : 0) | (format.link ? CFM.LINK : 0) |
            (format.color === null ? CFE_AUTOCOLOR : 0) | (format.back === null ? CFE_AUTOBACKCOLOR : 0);
        data.setUint32(at + 4, mask >>> 0, true);
        data.setUint32(at + 8, effects >>> 0, true);
        data.setInt32(at + 12, format.height, true);
        data.setInt32(at + 16, 0, true);
        data.setUint32(at + 20, format.color ?? 0, true);
        data.setUint8(at + 24, format.charset);
        data.setUint8(at + 25, format.pitch);
        for (let k = 0; k < 32; k++) data.setUint16(at + 26 + 2 * k, k < format.face.length ? format.face.charCodeAt(k) : 0, true);
        if (size >= 116) {
            data.setUint16(at + 90, format.weight, true);
            data.setInt16(at + 92, 0, true);
            data.setUint32(at + 96, format.back ?? 0, true);
            data.setUint32(at + 100, 0x0409, true);
            data.setUint8(at + 112, format.underline ? 1 : 0);
        }
    }
    const allCharMask = CFM.BOLD | CFM.ITALIC | CFM.UNDERLINE | CFM.STRIKEOUT | CFM.PROTECTED | CFM.LINK | CFM.SIZE | CFM.COLOR |
        CFM.FACE | CFM.CHARSET | CFM.OFFSET | unrenderedEffects;
    const extendedCharMask = CFM.WEIGHT | CFM.BACKCOLOR | CFM.UNDERLINETYPE | CFM.LCID | CFM.SPACING | CFM.KERNING | CFM.ANIMATION;
    function getCharFormat(hwnd, flags, at) {
        const state = ensure(hwnd), [start, end] = selectionOf(hwnd);
        if (!(at >>> 0)) return 0;
        const extended = view().getUint32(at, true) >= 116;
        let ids;
        if (!(flags & SCF_SELECTION)) ids = [state.defaultFormat];
        else if (start === end) ids = [state.pending ?? (start > 0 ? state.chars[start - 1] : state.chars[0] ?? state.defaultFormat)];
        else ids = [...new Set(state.chars.slice(start, end))];
        const formats = ids.map(id => state.formats[id]), first = formats[0];
        let mask = (allCharMask | (extended ? extendedCharMask : 0)) >>> 0;
        const differs = (bit, field) => { if (formats.some(f => f[field] !== first[field])) mask = (mask & ~bit) >>> 0; };
        differs(CFM.ITALIC, "italic"); differs(CFM.UNDERLINE, "underline"); differs(CFM.STRIKEOUT, "strike"); differs(CFM.PROTECTED, "protected");
        differs(CFM.LINK, "link"); differs(CFM.SIZE, "height"); differs(CFM.COLOR, "color"); differs(CFM.FACE, "face"); differs(CFM.CHARSET, "charset");
        differs(CFM.BACKCOLOR, "back");
        if (formats.some(f => (f.weight >= 700) !== (first.weight >= 700))) mask = (mask & ~CFM.BOLD) >>> 0;
        differs(CFM.WEIGHT, "weight");
        writeCharFormat(at, first, mask);
        return mask;
    }

    // ------------------------------------------------------------------ EM_SETPARAFORMAT / EM_GETPARAFORMAT
    // The paragraphs [first break index, ...] the selection touches.
    function selectedParagraphs(hwnd) {
        const text = textOf(hwnd), [start, end] = selectionOf(hwnd), marks = [];
        let at = start;
        while (at > 0 && text[at - 1] !== "\r" && text[at - 1] !== "\n") at--;
        for (; ;) {
            const mark = breakAfter(text, at);
            marks.push({ start: at, mark });
            if (mark >= end || mark >= text.length) break;
            at = mark + (text[mark] === "\r" && text[mark + 1] === "\n" ? 2 : 1);
            if (at > end) break;
        }
        return marks;
    }
    function setParaFormat(hwnd, at) {
        const state = ensure(hwnd), data = view();
        if (!(at >>> 0)) return 0;
        const size = data.getUint32(at, true), mask = data.getUint32(at + 4, true) >>> 0;
        const extended = size >= 188;
        const unsupported = (mask & ~modelledParagraph) >>> 0;
        // Attributes with no effect here are accepted only at their defaults.
        if (unsupported) {
            const zero = (bit, offset, read = "getInt32") => !(mask & bit) || !extended || data[read](at + offset, true) === 0;
            if (!(zero(PFM.SPACEBEFORE, 156) && zero(PFM.SPACEAFTER, 160) && zero(PFM.LINESPACING, 164) &&
                zero(PFM.BORDER, 186, "getUint16") && zero(PFM.SHADING, 174, "getUint16") && zero(PFM.NUMBERINGSTYLE, 178, "getUint16") &&
                zero(PFM.NUMBERINGTAB, 180, "getUint16") && zero(PFM.NUMBERINGSTART, 176, "getUint16") && zero(PFM.STYLE, 168, "getInt16")) ||
                (unsupported & ~(PFM.SPACEBEFORE | PFM.SPACEAFTER | PFM.LINESPACING | PFM.BORDER | PFM.SHADING | PFM.NUMBERINGSTYLE |
                    PFM.NUMBERINGTAB | PFM.NUMBERINGSTART | PFM.STYLE | PFM.RTLPARA)) || (mask & PFM.RTLPARA && data.getUint16(at + 10, true) & 0x1))
                throw failRich("paragraph format attributes 0x" + unsupported.toString(16) + " with non-default values are not implemented");
        }
        if (mask & PFM.ALIGNMENT) {
            const align = data.getUint16(at + 24, true);
            if (align !== PFA_LEFT && align !== PFA_RIGHT && align !== PFA_CENTER) throw failRich("paragraph alignment " + align + " (justified) is not implemented");
        }
        if (mask & PFM.NUMBERING) {
            const numbering = data.getUint16(at + 8, true);
            if (numbering !== 0 && numbering !== PFN_BULLET) throw failRich("paragraph numbering " + numbering + " is not implemented");
        }
        for (const { start, mark } of selectedParagraphs(hwnd)) {
            const current = { ...state.paragraphFormats[state.paragraphs[mark]] };
            if (mask & PFM.STARTINDENT) current.start = data.getInt32(at + 12, true);
            if (mask & PFM.OFFSETINDENT) current.start += data.getInt32(at + 12, true);
            if (mask & PFM.RIGHTINDENT) current.right = data.getInt32(at + 16, true);
            if (mask & PFM.OFFSET) current.offset = data.getInt32(at + 20, true);
            if (mask & PFM.ALIGNMENT) current.align = data.getUint16(at + 24, true);
            if (mask & PFM.NUMBERING) current.bullet = data.getUint16(at + 8, true) === PFN_BULLET;
            if (mask & PFM.TABSTOPS) current.tabs = Array.from({ length: Math.min(32, Math.max(0, data.getInt16(at + 26, true))) }, (_, k) => data.getInt32(at + 28 + 4 * k, true));
            const id = paragraphId(state, current);
            for (let k = start; k <= mark; k++) state.paragraphs[k] = id;
        }
        engine.refresh(hwnd);
        return 1;
    }
    function getParaFormat(hwnd, at) {
        const state = ensure(hwnd), data = view();
        if (!(at >>> 0)) return 0;
        const formats = [...new Set(selectedParagraphs(hwnd).map(({ mark }) => state.paragraphs[mark]))].map(id => state.paragraphFormats[id]);
        const first = formats[0];
        let mask = (modelledParagraph & ~PFM.OFFSETINDENT) >>> 0;
        const differs = (bit, test) => { if (formats.some(f => !test(f))) mask = (mask & ~bit) >>> 0; };
        differs(PFM.STARTINDENT, f => f.start === first.start); differs(PFM.RIGHTINDENT, f => f.right === first.right);
        differs(PFM.OFFSET, f => f.offset === first.offset); differs(PFM.ALIGNMENT, f => f.align === first.align);
        differs(PFM.NUMBERING, f => f.bullet === first.bullet); differs(PFM.TABSTOPS, f => f.tabs.join() === first.tabs.join());
        data.setUint32(at + 4, mask, true);
        data.setUint16(at + 8, first.bullet ? PFN_BULLET : 0, true);
        data.setUint16(at + 10, 0, true);
        data.setInt32(at + 12, first.start, true);
        data.setInt32(at + 16, first.right, true);
        data.setInt32(at + 20, first.offset, true);
        data.setUint16(at + 24, first.align, true);
        data.setInt16(at + 26, first.tabs.length, true);
        for (let k = 0; k < 32; k++) data.setInt32(at + 28 + 4 * k, first.tabs[k] ?? 0, true);
        if (data.getUint32(at, true) >= 188) for (let k = 156; k < 188; k += 4) data.setUint32(at + k, 0, true);
        return mask;
    }

    // ------------------------------------------------------------------ RTF out
    function writeRtf(hwnd, start, end) {
        const state = ensure(hwnd), text = textOf(hwnd);
        const ids = state.chars.slice(start, end), used = ids.length ? ids : [state.defaultFormat];
        const faces = [], colors = [];
        for (const id of new Set(used)) {
            const format = state.formats[id];
            if (!faces.some(f => f.face === format.face)) faces.push({ face: format.face, charset: format.charset });
            if (format.color !== null && !colors.includes(format.color)) colors.push(format.color);
        }
        const escape = run => {
            let out = "";
            for (const ch of run) {
                const unit = ch.charCodeAt(0);
                if (ch === "\\" || ch === "{" || ch === "}") out += "\\" + ch;
                else if (ch === "\t") out += "\\tab ";
                else if (unit < 0x80) out += ch;
                else { const byte = toCp1252(unit); out += byte >= 0 ? "\\'" + byte.toString(16).padStart(2, "0") : "\\u" + (unit > 32767 ? unit - 65536 : unit) + "?"; }
            }
            return out;
        };
        let out = "{\\rtf1\\ansi\\ansicpg1252\\deff0\\nouicompat\\deflang1033{\\fonttbl" +
            faces.map((f, k) => "{\\f" + k + "\\fnil\\fcharset" + f.charset + " " + f.face + ";}").join("") + "}\r\n";
        if (colors.length) out += "{\\colortbl ;" + colors.map(c => "\\red" + (c & 0xff) + "\\green" + ((c >> 8) & 0xff) + "\\blue" + ((c >> 16) & 0xff) + ";").join("") + "}\r\n";
        out += "{\\*\\generator Riched20 10.0.22621}\\viewkind4\\uc1 \r\n";
        let previous = null, previousParagraph = null;
        const paragraphWords = p => "\\pard" + (p.bullet ? "{\\pntext\\'95\\tab}{\\*\\pn\\pnlvlblt\\pnindent0{\\pntxtb\\'95}}" : "") +
            (p.align === PFA_CENTER ? "\\qc" : p.align === PFA_RIGHT ? "\\qr" : "") +
            (p.offset ? "\\fi" + -p.offset : "") + (p.start + p.offset ? "\\li" + (p.start + p.offset) : "") + (p.right ? "\\ri" + p.right : "") +
            p.tabs.map(t => "\\tx" + (t & 0xffffff)).join("");
        const charWords = f => {
            const w = [];
            if (!previous || previous.face !== f.face) w.push("\\f" + faces.findIndex(x => x.face === f.face));
            if (!previous || (previous.weight >= 700) !== (f.weight >= 700)) { if (f.weight >= 700 || previous) w.push(f.weight >= 700 ? "\\b" : "\\b0"); }
            if (!previous ? f.italic : previous.italic !== f.italic) w.push(f.italic ? "\\i" : "\\i0");
            if (!previous ? f.underline : previous.underline !== f.underline) w.push(f.underline ? "\\ul" : "\\ulnone");
            if (!previous ? f.strike : previous.strike !== f.strike) w.push(f.strike ? "\\strike" : "\\strike0");
            if (!previous ? f.protected : previous.protected !== f.protected) w.push(f.protected ? "\\protect" : "\\protect0");
            if (!previous ? f.color !== null : previous.color !== f.color) w.push("\\cf" + (f.color === null ? 0 : colors.indexOf(f.color) + 1));
            if (!previous || previous.height !== f.height) w.push("\\fs" + Math.round(f.height / 10));
            return w.join("");
        };
        let k = start;
        for (; ;) {
            const mark = Math.min(breakAfter(text, k), end), p = state.paragraphFormats[state.paragraphs[Math.min(breakAfter(text, k), text.length)]];
            // The space ends the last paragraph word, so text right after it is not read as part of the word.
            if (p !== previousParagraph) { out += paragraphWords(p) + " "; previousParagraph = p; }
            // The runs of one format; an empty paragraph still states its format when nothing has yet.
            if (mark === k && !previous) { const format = state.formats[state.chars[k] ?? state.chars[k - 1] ?? state.defaultFormat]; out += charWords(format) + " "; previous = format; }
            for (let runStart = k, j = k + 1; runStart < mark; j++) {
                if (j < mark && state.chars[j] === state.chars[runStart]) continue;
                const format = state.formats[state.chars[runStart]];
                const words = charWords(format);
                out += words + (words ? " " : "") + escape(text.slice(runStart, j));
                previous = format;
                runStart = j;
            }
            out += "\\par\r\n";
            if (mark >= end) break;
            k = mark + (text[mark] === "\r" && text[mark + 1] === "\n" ? 2 : 1);
            if (k > end) break;
        }
        return out + "}\r\n";
    }

    // ------------------------------------------------------------------ RTF in
    // Puts read RTF at [start, end) (the whole text when `whole`), with its formats.
    function insertRtf(hwnd, source, start, end, whole) {
        const state = ensure(hwnd);
        const base = { char: { ...state.formats[state.defaultFormat] }, paragraph: { align: PFA_LEFT, start: 0, right: 0, offset: 0, bullet: false, tabs: [] } };
        const read = readRtf(source, base, failRich);
        if (whole) engine.setText(hwnd, read.text);
        else if (!engine.replace(hwnd, start, end, read.text, true)) return 0;
        const at = whole ? 0 : start, count = Math.min(read.text.length, textOf(hwnd).length - at);
        for (let k = 0; k < count; k++) {
            state.chars[at + k] = formatId(state, read.chars[k]);
            state.paragraphs[at + k] = paragraphId(state, read.paragraphs[k]);
        }
        // The last paragraph's format goes on its break (or the end).
        const text = textOf(hwnd), lastMark = breakAfter(text, at + count);
        const lastId = paragraphId(state, read.last);
        for (let k = at + count; k >= at && k <= lastMark; k--) { if (k < at + count && (text[k] === "\r" || text[k] === "\n")) break; state.paragraphs[k] = lastId; }
        if (whole) state.defaultFormat = count ? state.chars[0] : state.defaultFormat;
        engine.refresh(hwnd);
        return count;
    }

    // ------------------------------------------------------------------ streams
    // EDITSTREAM (wasm32): dwCookie, dwError, pfnCallback. The callback fills (or takes) a buffer and reports the
    // bytes moved through *pcb; a non-zero answer or 0 bytes ends the stream.
    function streamIn(hwnd, format, at) {
        if (!(format & (SF_TEXT | SF_RTF))) throw failRich("EM_STREAMIN format 0x" + format.toString(16) + " is not implemented");
        if (!callFunction) throw failRich("EM_STREAMIN needs the host's guest calls (callFunction)");
        const data = view(), cookie = data.getUint32(at, true), callback = data.getUint32(at + 8, true);
        const chunks = [];
        withFrame(frame => {
            const buffer = frame + 16, capacity = 4096;
            for (; ;) {
                view().setInt32(frame, 0, true);
                const error = callFunction(callback, streamCallbackSignature, cookie, buffer, capacity, frame) >>> 0;
                const count = view().getInt32(frame, true);
                if (error) { view().setUint32(at + 4, error, true); break; }
                if (count <= 0) break;
                chunks.push(new Uint8Array(view().buffer.slice(buffer, buffer + count)));
            }
        });
        const all = new Uint8Array(chunks.reduce((n, b) => n + b.length, 0));
        let offset = 0;
        for (const chunk of chunks) { all.set(chunk, offset); offset += chunk.length; }
        const [start, end] = selectionOf(hwnd), whole = !(format & SFF_SELECTION);
        // RichEdit reads RTF even when SF_TEXT is asked for, if the stream starts with {\rtf.
        const bytes = String.fromCharCode(...all.subarray(0, 6));
        if (format & SF_RTF || (!(format & SF_UNICODE) && bytes.startsWith("{\\rtf"))) {
            let source = "";
            for (let k = 0; k < all.length; k += 8192) source += String.fromCharCode(...all.subarray(k, k + 8192));
            return insertRtf(hwnd, source, start, end, whole);
        }
        const text = normalized(new TextDecoder(format & SF_UNICODE ? "utf-16le" : "windows-1252").decode(all));
        if (whole) engine.setText(hwnd, text);
        else engine.replace(hwnd, start, end, text, true);
        return text.length;
    }
    function streamOut(hwnd, format, at) {
        if (!(format & (SF_TEXT | SF_RTF))) throw failRich("EM_STREAMOUT format 0x" + format.toString(16) + " is not implemented");
        if (!callFunction) throw failRich("EM_STREAMOUT needs the host's guest calls (callFunction)");
        const [start, end] = format & SFF_SELECTION ? selectionOf(hwnd) : [0, textOf(hwnd).length];
        let bytes;
        if (format & SF_RTF) {
            const rtf = writeRtf(hwnd, start, end);
            bytes = Uint8Array.from(rtf, c => c.charCodeAt(0));
        } else {
            const text = external(textOf(hwnd).slice(start, end), true);
            bytes = format & SF_UNICODE ? new Uint8Array(Uint16Array.from(text, c => c.charCodeAt(0)).buffer)
                : Uint8Array.from(text, c => { const byte = toCp1252(c.charCodeAt(0)); return byte >= 0 ? byte : 0x3f; });
            if (!(format & SF_UNICODE) && [...text].some(c => toCp1252(c.charCodeAt(0)) < 0))
                throw failRich("streaming out text outside code page 1252 without SF_UNICODE is not implemented");
        }
        const data = view(), cookie = data.getUint32(at, true), callback = data.getUint32(at + 8, true);
        withFrame(frame => {
            for (let offset = 0; offset < bytes.length;) {
                const chunk = bytes.subarray(offset, offset + 4096);
                new Uint8Array(view().buffer).set(chunk, frame + 16);
                view().setInt32(frame, 0, true);
                const error = callFunction(callback, streamCallbackSignature, cookie, frame + 16, chunk.length, frame) >>> 0;
                if (error) { view().setUint32(at + 4, error, true); break; }
                const written = view().getInt32(frame, true);
                if (written <= 0) break;
                offset += written;
            }
        });
        return format & SF_RTF ? bytes.length : end - start;
    }

    // Paragraph breaks are CR inside a rich edit; text taken out with CR LF has CR LF.
    function normalized(text) { return text.replace(/\r\n|\n/g, "\r"); }
    const external = (text, crlf) => crlf ? normalized(text).replace(/\r/g, "\r\n") : normalized(text);
    const readGuestText = at => {
        let text = "";
        if ((at >>> 0) !== 0) for (let k = at >>> 0; ; k += 2) { const unit = view().getUint16(k, true); if (!unit) break; text += String.fromCharCode(unit); }
        return text;
    };

    // ------------------------------------------------------------------ clipboard
    const rtfFormat = () => withFrame(frame => call("user32!RegisterClipboardFormatW", writeString(frame, "Rich Text Format")));
    function globalOf(bytes) {
        const handle = call("kernel32!GlobalAlloc", GMEM_MOVEABLE, bytes.length);
        new Uint8Array(view().buffer).set(bytes, call("kernel32!GlobalLock", handle) >>> 0);
        call("kernel32!GlobalUnlock", handle);
        return handle;
    }
    function copy(hwnd, start, end) {
        const state = stateOf(hwnd);
        if (state.oleCallback) withFrame(frame => {
            // IRichEditOleCallback::GetClipboardData(lpchrg, reco, lplpdataobj): a data object of its own is not modelled.
            view().setInt32(frame, start, true); view().setInt32(frame + 4, end, true); view().setUint32(frame + 8, 0, true);
            const hr = callGuest(state.oleCallback, 10, "stdcall:i32(p32,p32,u32,p32)", frame, 1, frame + 8);
            if (hr === S_OK && view().getUint32(frame + 8, true)) throw failRich("a copy data object from the OLE callback (GetClipboardData) is not implemented");
        });
        const text = external(textOf(hwnd).slice(start, end), true) + "\0";
        const unicode = new Uint8Array(Uint16Array.from(text, c => c.charCodeAt(0)).buffer);
        const rtf = Uint8Array.from(writeRtf(hwnd, start, end) + "\0", c => c.charCodeAt(0));
        const format = rtfFormat();
        const handles = [globalOf(unicode), globalOf(rtf)];
        if (!call("user32!OpenClipboard", hwnd)) { handles.forEach(h => call("kernel32!GlobalFree", h)); return; }
        try {
            call("user32!EmptyClipboard");
            call("user32!SetClipboardData", format, handles[1]);
            call("user32!SetClipboardData", CF_UNICODETEXT, handles[0]);
        } finally {
            call("user32!CloseClipboard");
        }
    }
    function callGuest(object, slot, signature, ...args) {
        if (!callFunction) throw failRich("the OLE callback needs the host's guest calls (callFunction)");
        const vtable = view().getUint32(object >>> 0, true);
        return callFunction(view().getUint32(vtable + 4 * slot, true), signature, object >>> 0, ...args) | 0;
    }
    // Paste (wanted: 0 for the best format, or a clipboard format): the OLE callback's QueryAcceptData first.
    function paste(hwnd, wanted) {
        const state = stateOf(hwnd);
        if (style(hwnd) & ES_READONLY) return;
        const rtf = rtfFormat();
        let format = wanted || (call("user32!IsClipboardFormatAvailable", rtf) ? rtf : call("user32!IsClipboardFormatAvailable", CF_UNICODETEXT) || call("user32!IsClipboardFormatAvailable", CF_TEXT) ? CF_UNICODETEXT : 0);
        if (!format) return;
        if (state.oleCallback) {
            const accepted = withFrame(frame => {
                if (call("ole32!OleGetClipboard", frame) !== S_OK) return false;
                const dataObject = view().getUint32(frame, true);
                try {
                    view().setUint16(frame + 4, wanted, true);
                    const hr = callGuest(state.oleCallback, 8, "stdcall:i32(p32,p32,p32,u32,i32,u32)", dataObject, frame + 4, RECO_PASTE, 1, 0);
                    if (hr < 0 && hr !== E_NOTIMPL) return false;
                    const chosen = view().getUint16(frame + 4, true);
                    if (chosen) format = chosen;
                    return true;
                } finally {
                    callGuest(dataObject, 2, "stdcall:u32(p32)");
                }
            });
            if (!accepted) return;
        }
        const [start, end] = selectionOf(hwnd);
        if (format === rtf) {
            if (!call("user32!OpenClipboard", hwnd)) return;
            let source = null;
            try {
                const handle = call("user32!GetClipboardData", rtf);
                if (handle) {
                    const at = call("kernel32!GlobalLock", handle) >>> 0, size = call("kernel32!GlobalSize", handle);
                    const bytes = new Uint8Array(view().buffer, at, size);
                    const length = bytes.indexOf(0) < 0 ? size : bytes.indexOf(0);
                    source = "";
                    for (let k = 0; k < length; k += 8192) source += String.fromCharCode(...bytes.subarray(k, Math.min(length, k + 8192)));
                    call("kernel32!GlobalUnlock", handle);
                }
            } finally {
                call("user32!CloseClipboard");
            }
            if (source !== null) insertRtf(hwnd, source, start, end, false);
            return;
        }
        if (format !== CF_UNICODETEXT && format !== CF_TEXT) throw failRich("pasting clipboard format " + format + " is not implemented");
        const text = engine.clipboardText(hwnd);
        if (text !== null) engine.replace(hwnd, start, end, normalized(text), true);
    }

    // ------------------------------------------------------------------ finding
    function find(hwnd, flags, from, to, wanted) {
        const text = textOf(hwnd), length = text.length;
        if (!wanted) return -1;
        const fold = flags & FR_MATCHCASE ? s => s : s => s.toLowerCase();
        const haystack = fold(text), needle = fold(wanted);
        const isWord = ch => ch !== undefined && /[\p{L}\p{N}_]/u.test(ch);
        const whole = at => !(flags & FR_WHOLEWORD) || (!isWord(text[at - 1]) && !isWord(text[at + wanted.length]));
        if (flags & FR_DOWN) {
            const last = (to < 0 || to > length ? length : to) - wanted.length;
            for (let at = Math.max(0, from); at <= last; at++) if (haystack.startsWith(needle, at) && whole(at)) return at;
        } else {
            const lowest = Math.max(0, to < 0 ? 0 : to);
            for (let at = Math.min(from < 0 ? length : from, length) - wanted.length; at >= lowest; at--) if (haystack.startsWith(needle, at) && whole(at)) return at;
        }
        return -1;
    }

    function procedure(hwnd, message, wparam, lparam) {
        hwnd >>>= 0;
        const state = stateOf(hwnd);
        state.message = [message >>> 0, wparam >>> 0, lparam | 0];
        // EN_MSGFILTER and EN_LINK come before the control handles input.
        if ((message >= WM_KEYDOWN && message <= WM_SYSCHAR) || (message >= WM_MOUSEMOVE && message <= WM_MOUSELAST)) {
            const args = [wparam >>> 0, lparam | 0];
            if (filtered(hwnd, message, args)) return 0;
            [wparam, lparam] = args;
        }
        if (message === WM_SETCURSOR || (message >= WM_MOUSEMOVE && message <= WM_RBUTTONDBLCLK)) {
            const answer = linkNotification(hwnd, message, wparam, lparam);
            if (answer) return message === WM_SETCURSOR ? 1 : 0;
        }
        switch (message) {
            case WM_NCCREATE: {
                // A rich edit's default text limit is 32767 characters (documented); its text has CR breaks.
                const result = edit.procedure(hwnd, message, wparam, lparam);
                self(hwnd, EM_LIMITTEXT, 32767);
                const text = textOf(hwnd);
                if (normalized(text) !== text) windows.setWindowTitle(hwnd, normalized(text));
                return result;
            }
            case WM_NCDESTROY: {
                const result = edit.procedure(hwnd, message, wparam, lparam);
                for (const { font } of state.styles.values()) call("gdi32!DeleteObject", font);
                rich.delete(hwnd);
                return result;
            }
            case WM_SETTEXT: engine.setText(hwnd, normalized(readGuestText(lparam))); return 1;
            case WM_GETTEXT: {
                const text = external(textOf(hwnd), true), capacity = wparam >>> 0;
                if (!capacity || !(lparam >>> 0)) return 0;
                const count = Math.min(text.length, capacity - 1);
                writeString(lparam >>> 0, text.slice(0, count));
                return count;
            }
            case WM_GETTEXTLENGTH: return external(textOf(hwnd), true).length;
            // WM_SETFONT sets the default character format and every character's (Wine's riched20).
            case WM_SETFONT: {
                const result = edit.procedure(hwnd, message, wparam, lparam);
                const fontFields = fontFormat(engine.fontOf(hwnd));
                ensure(hwnd);
                const restyle = id => formatId(state, { ...state.formats[id], ...fontFields, color: state.formats[id].color, back: state.formats[id].back,
                    protected: state.formats[id].protected, link: state.formats[id].link });
                state.chars = state.chars.map(restyle);
                state.defaultFormat = restyle(state.defaultFormat);
                engine.refresh(hwnd);
                return result;
            }
            case 0x00c2: { // EM_REPLACESEL: CR breaks
                const [start, end] = selectionOf(hwnd);
                engine.replace(hwnd, start, end, normalized(readGuestText(lparam)), wparam !== 0);
                return 1;
            }
            case WM_CONTEXTMENU: {
                if (!state.oleCallback) return defWindowProc(hwnd, message, wparam, lparam);
                // IRichEditOleCallback::GetContextMenu(seltype, lpoleobj, lpchrg, lphmenu): a menu would need native popups.
                return withFrame(frame => {
                    const [start, end] = selectionOf(hwnd);
                    view().setInt32(frame, start, true); view().setInt32(frame + 4, end, true); view().setUint32(frame + 8, 0, true);
                    const hr = callGuest(state.oleCallback, 12, "stdcall:i32(p32,u32,p32,p32,p32)", start === end ? 0 : 1, 0, frame, frame + 8);
                    if (hr === S_OK && view().getUint32(frame + 8, true)) throw failRich("the OLE callback's context menu needs native popup menus, which are not implemented");
                    return 0;
                });
            }
            case EM_POSFROMCHAR: {
                const packed = self(hwnd, EM_POSFROMCHAR, lparam >>> 0);
                if (packed === -1) return 0;
                view().setInt32(wparam >>> 0, packed << 16 >> 16, true);
                view().setInt32((wparam >>> 0) + 4, packed >> 16, true);
                return 0;
            }
            case EM_CHARFROMPOS: {
                const x = view().getInt32(lparam >>> 0, true), y = view().getInt32((lparam >>> 0) + 4, true);
                const packed = self(hwnd, EM_CHARFROMPOS, 0, ((x & 0xffff) | ((y & 0xffff) << 16)) | 0);
                return packed === -1 ? textOf(hwnd).length : packed & 0xffff;
            }
            case EM_UNDO: case WM_UNDO: {
                const result = edit.procedure(hwnd, message, wparam, lparam);
                state.redo = result !== 0 && self(hwnd, EM_CANUNDO) !== 0;
                return result;
            }
            case EM.CANREDO: return state.redo ? 1 : 0;
            case EM.REDO: {
                if (!state.redo) return 0;
                edit.procedure(hwnd, EM_UNDO, 0, 0);
                state.redo = false;
                return 1;
            }
            case EM.GETUNDONAME: case EM.GETREDONAME: return 0; // UID_UNKNOWN: typing and formatting are not told apart
            case EM.STOPGROUPTYPING: return 0;
            case EM.EXGETSEL: {
                const [start, end] = selectionOf(hwnd);
                view().setInt32(lparam >>> 0, start, true);
                view().setInt32((lparam >>> 0) + 4, end, true);
                return 0;
            }
            // A rich edit's EM_SETSEL and EM_EXSETSEL scroll the caret into view (Wine's riched20; EDIT's do not).
            case EM_SETSEL: { const result = edit.procedure(hwnd, message, wparam, lparam); self(hwnd, 0x00b7); return result; }
            case EM.EXSETSEL: {
                self(hwnd, EM_SETSEL, view().getInt32(lparam >>> 0, true), view().getInt32((lparam >>> 0) + 4, true));
                self(hwnd, 0x00b7); // EM_SCROLLCARET
                return selectionOf(hwnd)[1];
            }
            case EM.SELECTIONTYPE: { const [start, end] = selectionOf(hwnd); return start === end ? 0 : end - start > 1 ? 1 | 4 : 1; }
            case EM.EXLINEFROMCHAR: return self(hwnd, EM_LINEFROMCHAR, lparam);
            case EM.EXLIMITTEXT: return self(hwnd, EM_LIMITTEXT, (lparam >>> 0) || 65536);
            case EM.GETSELTEXT: {
                const [start, end] = selectionOf(hwnd), text = textOf(hwnd).slice(start, end);
                writeString(lparam >>> 0, text);
                return text.length;
            }
            case EM.GETTEXTRANGE: {
                // TEXTRANGEW: chrg { cpMin, cpMax }, lpstrText.
                const at = lparam >>> 0, length = textOf(hwnd).length;
                const from = view().getInt32(at, true), to = view().getInt32(at + 4, true), buffer = view().getUint32(at + 8, true);
                const text = textOf(hwnd).slice(Math.max(0, from), to < 0 ? length : Math.min(to, length));
                writeString(buffer, text);
                return text.length;
            }
            case EM.GETTEXTEX: {
                // GETTEXTEX: cb, flags (GT_USECRLF 1, GT_SELECTION 2), codepage, lpDefaultChar, lpUsedDefChar.
                const at = wparam >>> 0, bytes = view().getUint32(at, true), flags = view().getUint32(at + 4, true), codepage = view().getUint32(at + 8, true);
                if (codepage !== 1200) throw failRich("EM_GETTEXTEX in code page " + codepage + " is not implemented");
                const [start, end] = selectionOf(hwnd);
                const text = external(flags & 2 ? textOf(hwnd).slice(start, end) : textOf(hwnd), flags & 1);
                const count = Math.max(0, Math.min(text.length, Math.floor(bytes / 2) - 1));
                writeString(lparam >>> 0, text.slice(0, count));
                return count;
            }
            case EM.GETTEXTLENGTHEX: return external(textOf(hwnd), view().getUint32(wparam >>> 0, true) & 1).length;
            case EM.SETTEXTEX: {
                const flags = view().getUint32(wparam >>> 0, true), codepage = view().getUint32((wparam >>> 0) + 4, true);
                if (codepage !== 1200 && codepage !== 0xffffffff && lparam) throw failRich("EM_SETTEXTEX in code page " + codepage + " is not implemented");
                const text = normalized(readGuestText(lparam));
                if (flags & 2) { const [start, end] = selectionOf(hwnd); engine.replace(hwnd, start, end, text, true); }
                else engine.setText(hwnd, text);
                return 1;
            }
            case EM.STREAMIN: return streamIn(hwnd, wparam >>> 0, lparam >>> 0);
            case EM.STREAMOUT: return streamOut(hwnd, wparam >>> 0, lparam >>> 0);
            case EM.SETCHARFORMAT: return setCharFormat(hwnd, wparam >>> 0, lparam >>> 0);
            case EM.GETCHARFORMAT: return getCharFormat(hwnd, wparam >>> 0, lparam >>> 0);
            case EM.SETPARAFORMAT: return setParaFormat(hwnd, lparam >>> 0);
            case EM.GETPARAFORMAT: return getParaFormat(hwnd, lparam >>> 0);
            case EM.SETBKGNDCOLOR: {
                const previous = state.background ?? call("user32!GetSysColor", COLOR_WINDOW);
                state.background = wparam ? null : lparam >>> 0;
                engine.invalidate(hwnd);
                return previous;
            }
            case EM.SETEVENTMASK: { const previous = state.eventMask; state.eventMask = lparam >>> 0; return previous; }
            case EM.GETEVENTMASK: return state.eventMask;
            case EM.REQUESTRESIZE: { const mask = state.eventMask; state.eventMask |= ENM.REQUESTRESIZE; requestResize(hwnd); state.eventMask = mask; return 0; }
            case EM.SETOPTIONS: {
                const operation = wparam & 0xffff, value = lparam >>> 0;
                const options = (operation === 1 ? value : operation === 2 ? state.options | value : operation === 3 ? state.options & value : operation === 4 ? state.options ^ value : state.options) >>> 0;
                if (options & ECO.VERTICAL) throw failRich("vertical text (ECO_VERTICAL) is not implemented");
                const bar = (options ^ state.options) & ECO.SELECTIONBAR;
                state.options = options;
                if (((options & ECO.READONLY) !== 0) !== ((style(hwnd) & ES_READONLY) !== 0)) self(hwnd, EM_SETREADONLY, options & ECO.READONLY ? 1 : 0);
                if (bar) engine.refresh(hwnd);
                return state.options;
            }
            case EM.GETOPTIONS: return (state.options & ~ECO.READONLY | (style(hwnd) & ES_READONLY ? ECO.READONLY : 0)) >>> 0;
            case EM.SETLANGOPTIONS: state.langOptions = lparam >>> 0; return 1;
            case EM.GETLANGOPTIONS: return state.langOptions;
            case EM.GETIMECOMPMODE: return 0; // ICM_NOTOPEN: the launch has no IME
            case EM.AUTOURLDETECT: {
                if ((wparam >>> 0) > 1 || (lparam >>> 0)) throw failRich("EM_AUTOURLDETECT with flags 0x" + (wparam >>> 0).toString(16) + " or a scheme list is not implemented");
                state.autoUrl = wparam >>> 0;
                state.urls = { text: null, ranges: [] };
                engine.refresh(hwnd);
                return 0;
            }
            case EM.GETAUTOURLDETECT: return state.autoUrl;
            case EM.SETOLECALLBACK: {
                if (state.oleCallback) callGuest(state.oleCallback, 2, "stdcall:u32(p32)");
                state.oleCallback = lparam >>> 0;
                if (state.oleCallback) callGuest(state.oleCallback, 1, "stdcall:u32(p32)");
                return 1;
            }
            case EM.GETOLEINTERFACE: throw failRich("OLE (EM_GETOLEINTERFACE: IRichEditOle and the Text Object Model) is not implemented");
            case EM.SETTARGETDEVICE:
                if (wparam) throw failRich("EM_SETTARGETDEVICE with a target device is not implemented");
                if ((lparam | 0) > 1) throw failRich("a fixed line width (EM_SETTARGETDEVICE) is not implemented");
                state.wrap = (lparam | 0) === 0;
                engine.refresh(hwnd);
                return 1;
            case EM.SETUNDOLIMIT: state.undoLimit = wparam >>> 0; if (!state.undoLimit) self(hwnd, EM_EMPTYUNDOBUFFER); return Math.min(state.undoLimit, 1);
            case EM.SETTEXTMODE: {
                // TM_RICHTEXT (2) with single-level undo (4) is this control; an empty control may be asked for it.
                if (((wparam >>> 0) & ~(0x2 | 0x4 | 0x20)) !== 0) throw failRich("EM_SETTEXTMODE 0x" + (wparam >>> 0).toString(16) + " is not implemented");
                return 0;
            }
            case EM.GETTEXTMODE: return 0x2 | 0x4 | 0x20; // TM_RICHTEXT | TM_SINGLELEVELUNDO | TM_MULTICODEPAGE
            case EM.SETEDITSTYLE: state.editStyle = ((state.editStyle & ~(lparam >>> 0)) | ((wparam >>> 0) & (lparam >>> 0))) >>> 0; return state.editStyle;
            case EM.GETEDITSTYLE: return state.editStyle;
            case EM.SETTYPOGRAPHYOPTIONS: state.typography = ((state.typography & ~(lparam >>> 0)) | ((wparam >>> 0) & (lparam >>> 0))) >>> 0; return 1;
            case EM.GETTYPOGRAPHYOPTIONS: return state.typography;
            case EM.GETZOOM: {
                view().setInt32(wparam >>> 0, state.zoom ? state.zoom[0] : 0, true);
                view().setInt32(lparam >>> 0, state.zoom ? state.zoom[1] : 0, true);
                return 1;
            }
            case EM.SETZOOM: {
                const numerator = wparam | 0, denominator = lparam | 0;
                if (numerator === 0 && denominator === 0) state.zoom = null;
                else {
                    if (numerator <= 0 || denominator <= 0 || numerator / denominator <= 1 / 64 || numerator / denominator >= 64) return 0;
                    state.zoom = numerator === denominator ? null : [numerator, denominator];
                }
                dropStyles(hwnd);
                engine.refresh(hwnd);
                return 1;
            }
            case EM.HIDESELECTION: state.hidden = wparam !== 0; engine.invalidate(hwnd); return 0;
            case EM.GETSCROLLPOS: {
                const [x, y] = engine.scrollPosition(hwnd);
                view().setInt32(lparam >>> 0, x, true); view().setInt32((lparam >>> 0) + 4, y, true);
                return 1;
            }
            case EM.SETSCROLLPOS: engine.scrollTo(hwnd, view().getInt32(lparam >>> 0, true), view().getInt32((lparam >>> 0) + 4, true)); return 1;
            case EM.CANPASTE: {
                const rtf = rtfFormat(), format = wparam >>> 0;
                const formats = format ? [format].filter(f => f === rtf || f === CF_UNICODETEXT || f === CF_TEXT) : [rtf, CF_UNICODETEXT, CF_TEXT];
                return formats.some(f => call("user32!IsClipboardFormatAvailable", f)) ? 1 : 0;
            }
            case EM.PASTESPECIAL: paste(hwnd, wparam >>> 0); return 0;
            case WM_PASTE: paste(hwnd, 0); return 0;
            case EM.FINDTEXT: case EM.FINDTEXTW: case EM.FINDTEXTEX: case EM.FINDTEXTEXW: {
                // FINDTEXT(EX)W: chrg { cpMin, cpMax }, lpstrText, [chrgText].
                const at = lparam >>> 0, from = view().getInt32(at, true), to = view().getInt32(at + 4, true);
                const wanted = readGuestText(view().getUint32(at + 8, true));
                const found = find(hwnd, wparam >>> 0, from, to, wanted);
                if (message === EM.FINDTEXTEX || message === EM.FINDTEXTEXW) {
                    view().setInt32(at + 12, found, true);
                    view().setInt32(at + 16, found < 0 ? -1 : found + wanted.length, true);
                }
                return found;
            }
        }
        if (message >= 0x0400 && message < 0x0500) throw failRich("message 0x" + message.toString(16) + " (wParam 0x" + (wparam >>> 0).toString(16) + ") is not implemented");
        return edit.procedure(hwnd, message, wparam, lparam);
    }
    // LRESULTs are signed 32-bit: masks with the top bit (CFM_SIZE, PFM_OFFSETINDENT) come back negative.
    return { ...edit, name: "RICHEDIT50W", procedure: (hwnd, message, wparam, lparam) => procedure(hwnd, message, wparam, lparam) | 0 };
}
