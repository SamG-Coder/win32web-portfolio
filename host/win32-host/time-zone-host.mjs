// Decision 0155 (Stage 491), lane E of #329: the launch's time zone, answered from Windows' own time zone data.
//
// The launch zone is an IANA id: platform.timeZone when a stage pins one, otherwise the browser's
// (Intl.DateTimeFormat().resolvedOptions().timeZone). time-zones.json, recorded on Windows by tools/TimeZoneSnapshot,
// maps it to a Windows time zone key (CLDR windowsZones, territory 001, as Windows' ICU answers
// TimeZoneInfo.TryConvertIanaIdToWindowsId) and holds every key's registry data: Display, Std, Dlt, TZI and Dynamic DST.
// The registry snapshot (advapi-host.mjs) serves that data to CoreLib, and kernel32 GetDynamicTimeZoneInformation,
// GetTimeZoneInformation and TzSpecificLocalTimeToSystemTime answer from the key's rules for the year in question. A
// zone with no Windows key is a located error, never an approximation.
import { nativeBytes } from "./native-imports.mjs";
import timeZoneSnapshot from "./time-zones.json" with { type: "json" };

export const timeZoneRoot = "HKEY_LOCAL_MACHINE\\SOFTWARE\\Microsoft\\Windows NT\\CurrentVersion\\Time Zones";
const timeZoneIdUnknown = 0, timeZoneIdStandard = 1, timeZoneIdDaylight = 2;
const hexBytes = hex => Uint8Array.from(hex.match(/../gu) ?? [], pair => parseInt(pair, 16));

// The registry snapshot entries for every recorded key (decision 0153's snapshot format, with REG_BINARY = 3).
export function timeZoneRegistrySnapshot(registryTypes) {
    const snapshot = {};
    for (const [key, zone] of Object.entries(timeZoneSnapshot.zones)) {
        snapshot[timeZoneRoot + "\\" + key] = {
            Display: { type: registryTypes.string, value: zone.Display },
            Dlt: { type: registryTypes.string, value: zone.Dlt },
            Std: { type: registryTypes.string, value: zone.Std },
            TZI: { type: registryTypes.binary, value: hexBytes(zone.TZI) },
        };
        if (zone["Dynamic DST"]) snapshot[timeZoneRoot + "\\" + key + "\\Dynamic DST"] = Object.fromEntries(
            Object.entries(zone["Dynamic DST"]).map(([name, value]) => [name, typeof value === "number"
                ? { type: registryTypes.dword, value } : { type: registryTypes.binary, value: hexBytes(value) }]));
    }
    return snapshot;
}

// The Windows key of an IANA zone, or a located error.
export function windowsTimeZoneKey(ianaZone) {
    const key = timeZoneSnapshot.ianaToWindows[ianaZone];
    if (!key) throw new Error("StandardWasm: the launch time zone " + ianaZone + " has no Windows time zone key (CLDR windowsZones).");
    return key;
}

// REG_TZI_FORMAT: Bias, StandardBias, DaylightBias (minutes), StandardDate, DaylightDate (SYSTEMTIME).
function readTzi(bytes) {
    const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
    const date = at => ({ year: view.getUint16(at, true), month: view.getUint16(at + 2, true), dayOfWeek: view.getUint16(at + 4, true),
        day: view.getUint16(at + 6, true), hour: view.getUint16(at + 8, true), minute: view.getUint16(at + 10, true),
        second: view.getUint16(at + 12, true), milliseconds: view.getUint16(at + 14, true) });
    return { bias: view.getInt32(0, true), standardBias: view.getInt32(4, true), daylightBias: view.getInt32(8, true),
        standardDate: date(12), daylightDate: date(28) };
}

// The key's rules for a year: its Dynamic DST entry, clamped to FirstEntry..LastEntry, or its base TZI.
function rulesFor(zone, year) {
    const dynamic = zone["Dynamic DST"];
    if (!dynamic) return readTzi(hexBytes(zone.TZI));
    const entry = Math.min(Math.max(year, dynamic.FirstEntry), dynamic.LastEntry);
    return readTzi(hexBytes(dynamic[String(entry)] ?? zone.TZI));
}

// A rule date of a year, as milliseconds of local wall-clock time (Date.UTC fields): month, week of month (5 = last),
// day of week and time.
function transition(rule, year) {
    if (rule.year !== 0) return Date.UTC(rule.year, rule.month - 1, rule.day, rule.hour, rule.minute, rule.second, rule.milliseconds);
    const first = new Date(Date.UTC(year, rule.month - 1, 1)).getUTCDay();
    let day = 1 + (rule.dayOfWeek - first + 7) % 7 + 7 * (rule.day - 1);
    const days = new Date(Date.UTC(year, rule.month, 0)).getUTCDate();
    while (day > days) day -= 7;
    return Date.UTC(year, rule.month - 1, day, rule.hour, rule.minute, rule.second, rule.milliseconds);
}

const hasDaylight = rules => rules.daylightDate.month !== 0 && rules.standardDate.month !== 0;

// Whether a local instant (ms, Date.UTC fields) of a year is daylight time: DaylightDate is in local standard time,
// StandardDate in local daylight time (Windows' convention). Southern-hemisphere rules wrap the year. For a wall-clock
// time (wall), daylight begins only once the clock has jumped, so a time in the skipped interval converts as standard
// time, as Windows' TzSpecificLocalTimeToSystemTime does (Stage 491); a repeated time converts as daylight time.
function inDaylight(rules, localStandard, year, wall = false) {
    if (!hasDaylight(rules)) return false;
    const start = transition(rules.daylightDate, year) - (wall ? rules.daylightBias * 60000 : 0);
    const end = transition(rules.standardDate, year) - rules.daylightBias * 60000;
    return start < end ? localStandard >= start && localStandard < end : localStandard >= start || localStandard < end;
}

export function createTimeZoneRegistry({ timeZone } = {}) {
    const ianaZone = () => timeZone ?? globalThis.Intl?.DateTimeFormat().resolvedOptions().timeZone ?? "UTC";
    const zone = () => {
        const key = windowsTimeZoneKey(ianaZone());
        return { key, data: timeZoneSnapshot.zones[key] };
    };
    // The zone's TIME_ZONE_ID now, with the rules of the current year.
    function current() {
        const { key, data } = zone();
        const now = Date.now(), year = new Date(now).getUTCFullYear();
        const rules = rulesFor(data, year);
        const localStandard = now - (rules.bias + rules.standardBias) * 60000;
        const id = !hasDaylight(rules) ? timeZoneIdUnknown : inDaylight(rules, localStandard, year) ? timeZoneIdDaylight : timeZoneIdStandard;
        return { key, data, rules, id };
    }
    // TIME_ZONE_INFORMATION (172 bytes); DYNAMIC_TIME_ZONE_INFORMATION adds TimeZoneKeyName[128] and a BOOLEAN (432 bytes).
    function writeInformation(state, address, { key, data, rules }, dynamic) {
        const size = dynamic ? 432 : 172;
        const bytes = nativeBytes(state, address, size), at = address >>> 0;
        bytes.fill(0, at, at + size);
        const view = new DataView(bytes.buffer);
        const text = (offset, value, units) => {
            for (let i = 0; i < Math.min(value.length, units - 1); i++) view.setUint16(at + offset + 2 * i, value.charCodeAt(i), true);
        };
        const date = (offset, d) => [d.year, d.month, d.dayOfWeek, d.day, d.hour, d.minute, d.second, d.milliseconds]
            .forEach((field, i) => view.setUint16(at + offset + 2 * i, field, true));
        view.setInt32(at, rules.bias, true);
        text(4, data.Std, 32);
        date(68, rules.standardDate);
        view.setInt32(at + 84, rules.standardBias, true);
        text(88, data.Dlt, 32);
        date(152, rules.daylightDate);
        view.setInt32(at + 168, rules.daylightBias, true);
        if (dynamic) text(172, key, 128);
    }
    const readSystemTime = (state, address) => {
        const view = new DataView(nativeBytes(state, address, 16).buffer), at = address >>> 0;
        const field = i => view.getUint16(at + 2 * i, true);
        return Date.UTC(field(0), field(1) - 1, field(3), field(4), field(5), field(6), field(7));
    };
    const writeSystemTime = (state, address, ms) => {
        const view = new DataView(nativeBytes(state, address, 16).buffer), at = address >>> 0, d = new Date(ms);
        [d.getUTCFullYear(), d.getUTCMonth() + 1, d.getUTCDay(), d.getUTCDate(), d.getUTCHours(), d.getUTCMinutes(),
            d.getUTCSeconds(), d.getUTCMilliseconds()].forEach((value, i) => view.setUint16(at + 2 * i, value, true));
    };

    return {
        // GetDynamicTimeZoneInformation(PDYNAMIC_TIME_ZONE_INFORMATION): the rules of the current year.
        "kernel32!GetDynamicTimeZoneInformation": (state, information) => {
            const now = current();
            writeInformation(state, information, now, true);
            return now.id;
        },
        "kernel32!GetTimeZoneInformation": (state, information) => {
            const now = current();
            writeInformation(state, information, now, false);
            return now.id;
        },
        // TzSpecificLocalTimeToSystemTime(lpTimeZoneInformation, lpLocalTime, lpUniversalTime) for the launch zone (a null
        // lpTimeZoneInformation), with the rules of the local time's year.
        "kernel32!TzSpecificLocalTimeToSystemTime": (state, information, local, universal) => {
            if ((information >>> 0) !== 0)
                throw new Error("StandardWasm: kernel32 TzSpecificLocalTimeToSystemTime with an explicit TIME_ZONE_INFORMATION is not modelled.");
            const { data } = zone();
            const localTime = readSystemTime(state, local), year = new Date(localTime).getUTCFullYear();
            const rules = rulesFor(data, year);
            const daylight = inDaylight(rules, localTime, year, true);
            writeSystemTime(state, universal, localTime + (rules.bias + (daylight ? rules.daylightBias : rules.standardBias)) * 60000);
            return 1;
        },
    };
}
