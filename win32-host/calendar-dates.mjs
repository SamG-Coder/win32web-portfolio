// Win32Web: dates for the comctl32 date controls (monthcal-class.mjs, datetimepicker-class.mjs): SYSTEMTIME in
// guest memory, Gregorian arithmetic on plain { year, month, day } values (no time zones), and the locale's
// calendar strings and date pictures as GetLocaleInfoEx and GetDateFormatEx give them (date-locale.json,
// recorded by tools/ComctlRecorder, which also checks formatDate against GetDateFormatEx's own results).
import dateLocales from "./date-locale.json" with { type: "json" };

// The host reports en-US as the thread and user locale (GetThreadLocale); the date controls follow it.
// globalThis.win32HostDateLocale, set before the host loads, chooses another recorded locale; the comparison
// with the Windows recording (win32web/tools/compare-dates.mjs) uses it to draw in the recording machine's locale.
let localeName = globalThis.win32HostDateLocale ?? "en-US";
export function useDateLocale(name) {
    if (!dateLocales.locales[name]) throw Error("StandardWasm date controls: the calendar strings of locale " + name + " are not recorded (date-locale.json)");
    localeName = name;
}
const strings = () => dateLocales.locales[localeName].strings;
const info = type => {
    const text = strings()["0x" + type.toString(16)];
    if (text == null) throw Error("StandardWasm date controls: LCType 0x" + type.toString(16) + " is not recorded for " + localeName);
    return text;
};
// Day names are recorded Monday first (LOCALE_SDAYNAME1 is Monday); dayOfWeek is SYSTEMTIME's, Sunday = 0.
const mondayFirst = dayOfWeek => (dayOfWeek + 6) % 7;
export const dayName = dayOfWeek => info(0x2a + mondayFirst(dayOfWeek));
export const abbreviatedDayName = dayOfWeek => info(0x31 + mondayFirst(dayOfWeek));
export const shortestDayName = dayOfWeek => info(0x60 + mondayFirst(dayOfWeek));
export const monthName = month => info(0x38 + month - 1);
export const abbreviatedMonthName = month => info(0x44 + month - 1);
// LOCALE_IFIRSTDAYOFWEEK: 0 is Monday ... 6 is Sunday; returned as SYSTEMTIME's day of week (Sunday = 0).
export const firstDayOfWeek = () => (Number(info(0x100c)) + 1) % 7;
export const shortDatePicture = () => info(0x1f);
export const longDatePicture = () => info(0x20);
export const yearMonthPicture = () => info(0x1006);
export const timePicture = () => info(0x1003);
export const amPm = hour => info(hour < 12 ? 0x28 : 0x29);

export const isLeap = year => (year % 4 === 0 && year % 100 !== 0) || year % 400 === 0;
export const daysInMonth = (year, month) => [31, isLeap(year) ? 29 : 28, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31][month - 1];
const serial = ({ year, month, day }) => Date.UTC(year, month - 1, day) / 86400000;
const fromSerial = days => { const d = new Date(days * 86400000); return { year: d.getUTCFullYear(), month: d.getUTCMonth() + 1, day: d.getUTCDate() }; };
export const dayOfWeek = date => new Date(serial(date) * 86400000).getUTCDay();
export const addDays = (date, days) => ({ ...date, ...fromSerial(serial(date) + days) });
export const compareDates = (a, b) => serial(a) - serial(b);
export const sameDay = (a, b) => a && b && a.year === b.year && a.month === b.month && a.day === b.day;
// Adds months, keeping the day within the new month.
export function addMonths(date, months) {
    const index = date.year * 12 + date.month - 1 + months, year = Math.floor(index / 12), month = index % 12 + 1;
    return { ...date, year, month, day: Math.min(date.day, daysInMonth(year, month)) };
}
export const firstOfMonth = date => ({ ...date, day: 1 });

// SYSTEMTIME: wYear, wMonth, wDayOfWeek, wDay, wHour, wMinute, wSecond, wMilliseconds.
export function readSystemTime(view, at) {
    const word = i => view.getUint16(at + 2 * i, true);
    return { year: word(0), month: word(1), day: word(3), hour: word(4), minute: word(5), second: word(6), millisecond: word(7) };
}
export function writeSystemTime(view, at, date) {
    [date.year, date.month, dayOfWeek(date), date.day, date.hour ?? 0, date.minute ?? 0, date.second ?? 0, date.millisecond ?? 0]
        .forEach((value, i) => view.setUint16(at + 2 * i, value, true));
}
export const validDate = date => date.year >= 1601 && date.year <= 30827 && date.month >= 1 && date.month <= 12 &&
    date.day >= 1 && date.day <= daysInMonth(date.year, date.month);
// Today in the browser's local time zone (what GetLocalTime gives a Windows machine in that zone).
export function today() {
    const now = new Date();
    return { year: now.getFullYear(), month: now.getMonth() + 1, day: now.getDate(), hour: now.getHours(), minute: now.getMinutes(),
        second: now.getSeconds(), millisecond: now.getMilliseconds() };
}

// A date picture's parts: { field: "d" | "dd" | "ddd" | "dddd" | "M" ... | "yyyy" | "h" ... | "tt", } or { literal }.
// Quoted text ('...', '' for a quote) is literal; letters other than the field letters are literal.
export function parsePicture(picture) {
    const parts = [];
    const literal = text => { if (parts.length && parts[parts.length - 1].literal !== undefined) parts[parts.length - 1].literal += text; else parts.push({ literal: text }); };
    for (let i = 0; i < picture.length;) {
        const ch = picture[i];
        if (ch === "'") {
            let j = i + 1, text = "";
            for (; j < picture.length; j++) {
                if (picture[j] === "'") { if (picture[j + 1] === "'") { text += "'"; j++; continue; } break; }
                text += picture[j];
            }
            literal(i + 1 === j && picture[j] === "'" ? "'" : text);
            i = j + 1;
            continue;
        }
        if ("dMyhHmst".includes(ch)) {
            let j = i;
            while (picture[j] === ch) j++;
            let field = picture.slice(i, j);
            if (ch === "d" && field.length > 4) field = "dddd";
            if (ch === "M" && field.length > 4) field = "MMMM";
            if (ch === "y" && field.length > 4) field = "yyyy";
            if (ch === "y" && field.length === 3) field = "yyyy";
            if ("hHms".includes(ch) && field.length > 2) field = ch + ch;
            if (ch === "t" && field.length > 2) field = "tt";
            parts.push({ field });
            i = j;
            continue;
        }
        literal(ch);
        i++;
    }
    return parts;
}
// The text of one field for a date.
export function fieldText(field, date) {
    const pad = (value, width) => String(value).padStart(width, "0");
    switch (field) {
        case "d": return String(date.day);
        case "dd": return pad(date.day, 2);
        case "ddd": return abbreviatedDayName(dayOfWeek(date));
        case "dddd": return dayName(dayOfWeek(date));
        case "M": return String(date.month);
        case "MM": return pad(date.month, 2);
        case "MMM": return abbreviatedMonthName(date.month);
        case "MMMM": return monthName(date.month);
        case "y": return String(date.year % 100);
        case "yy": return pad(date.year % 100, 2);
        case "yyyy": return pad(date.year, 4);
        case "h": return String((date.hour ?? 0) % 12 || 12);
        case "hh": return pad((date.hour ?? 0) % 12 || 12, 2);
        case "H": return String(date.hour ?? 0);
        case "HH": return pad(date.hour ?? 0, 2);
        case "m": return String(date.minute ?? 0);
        case "mm": return pad(date.minute ?? 0, 2);
        case "s": return String(date.second ?? 0);
        case "ss": return pad(date.second ?? 0, 2);
        case "t": return amPm(date.hour ?? 0).slice(0, 1);
        case "tt": return amPm(date.hour ?? 0);
    }
    throw Error("StandardWasm date controls: the picture field " + field + " is not implemented");
}
// GetDateFormatEx with a picture (or DATE_SHORTDATE 1, DATE_LONGDATE 2, DATE_YEARMONTH 8 when picture is null).
export function formatDate(date, picture, flags = 0) {
    if (picture == null) picture = flags & 2 ? longDatePicture() : flags & 8 ? yearMonthPicture() : shortDatePicture();
    return parsePicture(picture).map(part => part.literal ?? fieldText(part.field, date)).join("");
}
// The recorded GetDateFormatEx samples, as [expected, actual] pairs (used by the verification script).
export function checkSamples() {
    const results = [];
    for (const name of Object.keys(dateLocales.locales)) {
        useDateLocale(name);
        for (const sample of dateLocales.locales[name].samples) {
            const [year, month, day] = sample.date.split("-").map(Number);
            results.push({ locale: name, expected: sample.text, actual: formatDate({ year, month, day }, sample.format, sample.flags) });
        }
    }
    useDateLocale("en-US");
    return results;
}
