// Issue #274, lane E of #329: the decision 0083 registry for KERNEL32 process services and the
// CoreLib wait QCalls. Entries are keyed "<dll>!<entry>" and receive the launch's native state
// (system and saved errors, memory 0) first, then the Wasm arguments.
//
// One launch is one Win32 process with one GUI thread, and nothing else runs while managed code
// is inside an import. The single-thread consequences are explicit:
// - A wait that only another thread could end (an unsignaled event or the own thread with an
//   INFINITE timeout, a condition variable sleep without a timeout) is a deadlock on Windows
//   too. It throws a host Error naming the entry instead of hanging the page.
// - A finite wait that cannot be satisfied lets the requested time pass (a busy wait on the
//   host clock, because the import is synchronous) and then times out, as Windows would.
// - Misuse that Windows leaves undefined (leaving a critical section the thread does not own,
//   entering one that was never initialized) throws rather than guessing.
import { createGlobalAtoms } from "./global-atoms.mjs";
import { nativeBytes } from "./native-imports.mjs";
import { currentProcess, currentThread, kernelHandleTable } from "./thread-handle-host.mjs";
import { nlsLocaleData } from "./nls-locale-data.mjs";
import { systemMessageRanges, systemMessages } from "./system-messages.mjs";

const errorInvalidHandle = 6, errorNotEnoughMemory = 8, errorInvalidParameter = 87, errorTimeout = 1460;
const waitObject0 = 0, waitTimeout = 0x102, waitFailed = -1, infinite = -1;
const manualReset = 1, initialSet = 2;
// SEM_FAILCRITICALERRORS | SEM_NOGPFAULTERRORBOX | SEM_NOOPENFILEERRORBOX: the modes
// SetThreadErrorMode accepts. Any other bit fails with ERROR_INVALID_PARAMETER.
const errorModeBits = 0x8003;
// Decision 0142: GetCPInfo's code pages. CP_ACP, CP_OEMCP and CP_THREAD_ACP (0, 1, 3) name UTF-8 in a
// launch. CP_MACCP (2) and every page not listed here are not installed.
const utf8CodePage = 65001, cpInfoSize = 18;
const codePageAliases = new Set([0, 1, 3]);
const singleByteCodePages = new Set([1252, 437, 20127, 28591]);
// The launch thread's ThreadHandle: CurrentThreadWasm.BackingMarker (int.MinValue).
const launchThreadHandle = -0x80000000;
const startupInfoSize = 68; // STARTUPINFOW on wasm32 and x86
// Decision 0152 (Stage 419): a launch's process environment and system directory. The environment holds only
// the Windows directory variables, so CoreLib's DOTNET_ switches and every other variable are absent, as in a
// process created with exactly this block. Paths name the launch's virtual Windows directory, which holds no
// files the launch can open.
export const launchEnvironment = Object.freeze({ SystemDrive: "C:", SystemRoot: "C:\\Windows", windir: "C:\\Windows" });
const systemDirectory = "C:\\Windows\\system32";
const errorEnvironmentVariableNotFound = 203;
function readUnits(state, address) {
    let text = "";
    for (let at = address >>> 0; ; at += 2) {
        const bytes = nativeBytes(state, at, 2);
        const unit = bytes[at] | bytes[at + 1] << 8;
        if (unit === 0) return text;
        text += String.fromCharCode(unit);
    }
}
// Writes text and its terminator when size units hold them: the length without the terminator; otherwise the
// size needed, terminator included (GetEnvironmentVariableW, GetSystemDirectoryW).
function writeIfFits(state, text, buffer, size) {
    if ((size >>> 0) <= text.length) return text.length + 1;
    const view = new DataView(nativeBytes(state, buffer, 2 * (text.length + 1)).buffer);
    for (let i = 0; i < text.length; i++) view.setUint16((buffer >>> 0) + 2 * i, text.charCodeAt(i), true);
    view.setUint16((buffer >>> 0) + 2 * text.length, 0, true);
    return text.length;
}

const now = () => performance.now();
// Lets `milliseconds` of host time pass. The calling thread is blocked on Windows as well.
function elapse(milliseconds) {
    const end = now() + milliseconds;
    while (now() < end) { /* synchronous import: nothing else may run */ }
}

const localeSName = 0x5c, muiLanguageName = 0x8, errorInsufficientBuffer = 122, localeReturnNumber = 0x20000000;
// FORMAT_MESSAGE_FROM_SYSTEM; ALLOCATE_BUFFER | FROM_STRING | FROM_HMODULE | MAX_WIDTH_MASK are not modelled.
const formatFromSystem = 0x1000, formatUnmodelled = 0x100 | 0x400 | 0x800 | 0xff, errorMessageNotFound = 317;

// The page's culture: navigator.language and navigator.languages, else en-US (decision 0124).
function launchCulture() {
    const locale = globalThis.navigator?.language || "en-US";
    const languages = globalThis.navigator?.languages?.length ? [...globalThis.navigator.languages] : [locale];
    return { locale, uiLanguages: languages };
}

// Writes text (UTF-16) as GetLocaleInfoEx does: a zero length asks for the size in units; a buffer
// shorter than the text fails with ERROR_INSUFFICIENT_BUFFER.
function writeUnits(state, text, data, length) {
    if (length === 0) return text.length;
    if (length < text.length) { state.system = errorInsufficientBuffer; return 0; }
    const view = new DataView(nativeBytes(state, data, 2 * text.length).buffer);
    for (let i = 0; i < text.length; i++) view.setUint16((data >>> 0) + 2 * i, text.charCodeAt(i), true);
    return text.length;
}

function deadlock(entry, detail) {
    return new Error("StandardWasm: kernel32 " + entry + " would wait forever on the launch's only thread (" + detail + ").");
}

// windows: the launch window state (window-state.mjs), whose process and thread IDs make
// GetCurrentThreadId agree with GetWindowThreadProcessId. initialErrorMode: the thread error mode a CLR main thread starts
// with on Windows, recorded by the Stage 390 oracle. culture: the launch culture (decision 0124),
// { locale, uiLanguages }; by default the page's navigator.language and navigator.languages.
export function createKernel32Registry({ windows, initialErrorMode = 0, culture = launchCulture() }) {
    let threadErrorMode = initialErrorMode;
    let background = false;
    const environmentValue = name => {
        const key = Object.keys(launchEnvironment).find(candidate => candidate.toUpperCase() === name.toUpperCase());
        return key === undefined ? undefined : launchEnvironment[key];
    };
    // Decision 0150 (Stage 418): SetConsoleCtrlHandler's handler list and the Ctrl+C ignore flag. A launch
    // has no console, so no handler is ever invoked; registration and removal follow Windows.
    const consoleHandlers = [];
    let ignoreCtrlC = false;
    function launchThread(thread, entry) {
        if ((thread | 0) !== launchThreadHandle)
            throw new Error("StandardWasm: ThreadNative_" + entry + " was given thread handle " + thread +
                "; a launch has only its main thread.");
    }
    // Critical sections by address: { recursion }. The CRITICAL_SECTION bytes stay opaque.
    const sections = new Map();
    const handlesOf = state => kernelHandleTable(state.memory);

    function enter(entry, address) {
        const section = sections.get(address >>> 0);
        if (!section) throw new Error("StandardWasm: kernel32 " + entry + " on a CRITICAL_SECTION at " + (address >>> 0) +
            " that InitializeCriticalSection did not initialize.");
        section.recursion++;
        return section;
    }

    function leave(entry, address) {
        const section = sections.get(address >>> 0);
        if (!section || section.recursion === 0) throw new Error("StandardWasm: kernel32 " + entry +
            " on a CRITICAL_SECTION at " + (address >>> 0) + " that the thread does not own.");
        section.recursion--;
        return section;
    }

    // One wait over handles. Returns WAIT_OBJECT_0 + index, WAIT_TIMEOUT, or WAIT_FAILED with
    // ERROR_INVALID_HANDLE in the system error.
    function wait(state, entry, handles, all, timeout) {
        const table = handlesOf(state);
        const objects = handles.map(handle => table.get(handle));
        if (objects.some(object => object === undefined)) { state.system = errorInvalidHandle; return waitFailed; }
        const signaled = object => object !== currentProcess && object !== currentThread && object.signaled;
        const ready = all ? (objects.every(signaled) ? 0 : -1) : objects.findIndex(signaled);
        if (ready >= 0) {
            // An auto-reset event releases one waiter and resets itself.
            for (const object of all ? objects : [objects[ready]]) if (!object.manual) object.signaled = false;
            return waitObject0 + ready;
        }
        if (timeout === infinite) throw deadlock(entry, "INFINITE timeout and no handle is signaled");
        elapse(timeout >>> 0);
        return waitTimeout;
    }

    return {
        // The global atom table (global-atoms.mjs).
        ...createGlobalAtoms(windows),
        // Pseudo handles and launch identities.
        "kernel32!GetCurrentProcess": () => currentProcess,
        "kernel32!GetCurrentThread": () => currentThread,
        "kernel32!GetCurrentProcessId": () => windows.getCurrentProcessId(),
        "kernel32!GetCurrentThreadId": () => windows.getCurrentThreadId(),

        // Clocks. The launch's "boot" is the host clock's origin: milliseconds for the tick count,
        // 100 ns units for the unbiased interrupt time. Both are monotonic, as on Windows.
        "kernel32!GetTickCount64": () => BigInt(Math.floor(now())),
        "kernel32!QueryUnbiasedInterruptTime": (state, address) => {
            const bytes = nativeBytes(state, address, 8);
            new DataView(bytes.buffer).setBigUint64(address >>> 0, BigInt(Math.floor(now() * 10000)), true);
            return 1;
        },
        // SYSTEMTIME in UTC: year, month, day of week, day, hour, minute, second, milliseconds.
        "kernel32!GetSystemTime": (state, address) => {
            const view = new DataView(nativeBytes(state, address, 16).buffer);
            const date = new Date();
            [date.getUTCFullYear(), date.getUTCMonth() + 1, date.getUTCDay(), date.getUTCDate(), date.getUTCHours(),
                date.getUTCMinutes(), date.getUTCSeconds(), date.getUTCMilliseconds()]
                .forEach((value, i) => view.setUint16((address >>> 0) + 2 * i, value, true));
        },

        // SetThreadErrorMode(newMode, oldMode*): the previous mode goes to the optional output.
        "kernel32!SetThreadErrorMode": (state, mode, previous) => {
            if ((mode & ~errorModeBits) !== 0) { state.system = errorInvalidParameter; return 0; }
            if ((previous >>> 0) !== 0)
                new DataView(nativeBytes(state, previous, 4).buffer).setUint32(previous >>> 0, threadErrorMode, true);
            threadErrorMode = mode >>> 0;
            return 1;
        },

        // Critical sections. The owner is always the launch's thread, so Enter never blocks.
        "kernel32!InitializeCriticalSection": (state, address) => {
            nativeBytes(state, address, 24);
            sections.set(address >>> 0, { recursion: 0 });
        },
        "kernel32!EnterCriticalSection": (state, address) => { enter("EnterCriticalSection", address); },
        "kernel32!LeaveCriticalSection": (state, address) => { leave("LeaveCriticalSection", address); },
        "kernel32!DeleteCriticalSection": (state, address) => { sections.delete(address >>> 0); },

        // Condition variables: CONDITION_VARIABLE_INIT is one null pointer. No other thread can
        // be sleeping on one, so a wake has nobody to release.
        "kernel32!InitializeConditionVariable": (state, address) => {
            new DataView(nativeBytes(state, address, 4).buffer).setUint32(address >>> 0, 0, true);
        },
        "kernel32!WakeConditionVariable": (state, address) => { nativeBytes(state, address, 4); },
        "kernel32!WakeAllConditionVariable": (state, address) => { nativeBytes(state, address, 4); },
        // The sleeper releases the critical section, waits, and reacquires it at the same depth.
        // Only another thread could wake it, so a finite sleep times out with ERROR_TIMEOUT.
        "kernel32!SleepConditionVariableCS": (state, variable, address, milliseconds) => {
            nativeBytes(state, variable, 4);
            const section = sections.get(address >>> 0);
            if (!section || section.recursion === 0) throw new Error("StandardWasm: kernel32 SleepConditionVariableCS" +
                " requires the thread to own the CRITICAL_SECTION at " + (address >>> 0) + ".");
            if (milliseconds === infinite) throw deadlock("SleepConditionVariableCS", "INFINITE timeout and no other thread can wake it");
            const depth = section.recursion;
            section.recursion = 0;
            elapse(milliseconds >>> 0);
            section.recursion = depth;
            state.system = errorTimeout;
            return 0;
        },

        // Events. Named events and security attributes need a kernel object namespace and
        // inheritance, which one launch does not have: they are diagnosed, not ignored.
        "kernel32!CreateEventExW": (state, attributes, name, flags) => {
            if ((attributes >>> 0) !== 0) throw new Error("StandardWasm: kernel32 CreateEventExW with SECURITY_ATTRIBUTES is not supported.");
            if ((name >>> 0) !== 0) throw new Error("StandardWasm: kernel32 CreateEventExW with a name is not supported.");
            if ((flags & ~(manualReset | initialSet)) !== 0) { state.system = errorInvalidParameter; return 0; }
            const handle = handlesOf(state).add({ kind: "event", manual: (flags & manualReset) !== 0, signaled: (flags & initialSet) !== 0 });
            if (handle === 0) state.system = errorNotEnoughMemory;
            return handle;
        },
        "kernel32!SetEvent": (state, handle) => setSignal(state, handle, true),
        "kernel32!ResetEvent": (state, handle) => setSignal(state, handle, false),
        "kernel32!CloseHandle": (state, handle) => {
            if (handle === currentProcess || handle === currentThread || handlesOf(state).remove(handle)) return 1;
            state.system = errorInvalidHandle;
            return 0;
        },

        // Sleep(0) yields to nobody. A positive time passes; INFINITE never returns.
        "kernel32!Sleep": (state, milliseconds) => {
            if (milliseconds === infinite) throw deadlock("Sleep", "INFINITE");
            elapse(milliseconds >>> 0);
        },

        // The kernel32 waits, with the same single-thread rules as the CoreLib QCalls below.
        "kernel32!WaitForSingleObject": (state, handle, timeout) => wait(state, "WaitForSingleObject", [handle], false, timeout),
        "kernel32!WaitForMultipleObjects": (state, count, handles, all, timeout) => {
            if (count === 0 || count > 64) { state.system = errorInvalidParameter; return waitFailed; }
            const view = new DataView(nativeBytes(state, handles, 4 * count).buffer);
            const list = Array.from({ length: count }, (_, i) => view.getInt32((handles >>> 0) + 4 * i, true));
            return wait(state, "WaitForMultipleObjects", list, all !== 0, timeout);
        },

        // CoreLib QCalls behind WaitHandle and Thread.Sleep (System.Private.CoreLib, module QCall).
        "qcall!WaitHandle_WaitOneCore": (state, handle, timeout) => wait(state, "WaitHandle_WaitOneCore", [handle], false, timeout),
        "qcall!WaitHandle_WaitMultipleIgnoringSyncContext": (state, handles, count, all, timeout) => {
            const view = new DataView(nativeBytes(state, handles, 4 * count).buffer);
            const list = Array.from({ length: count }, (_, i) => view.getInt32((handles >>> 0) + 4 * i, true));
            return wait(state, "WaitHandle_WaitMultipleIgnoringSyncContext", list, all !== 0, timeout);
        },
        "qcall!ThreadNative_Sleep": (state, milliseconds) => {
            if (milliseconds === infinite) throw deadlock("Thread.Sleep", "INFINITE");
            elapse(milliseconds >>> 0);
        },

        // Decision 0142 (Stage 416). A launch runs managed code on one thread, so it has one processor,
        // as the CLR reports under DOTNET_PROCESSOR_COUNT=1 (Environment.ProcessorCount, spin limits).
        "qcall!Environment_GetProcessorCount": () => 1,
        // Thread.IsBackground on the launch thread. Its ThreadHandle is the current-thread binding's
        // backing word (CurrentThreadWasm.BackingMarker); the main thread starts in the foreground.
        "qcall!ThreadNative_GetIsBackground": (state, thread) => (launchThread(thread, "GetIsBackground"), background ? 1 : 0),
        "qcall!ThreadNative_SetIsBackground": (state, thread, value) => {
            launchThread(thread, "SetIsBackground");
            background = value !== 0;
        },
        // Decision 0172 (Stage 493): the other runtime thread QCalls on the launch's only thread.
        // SpinWait(iterations) burns processor time and has no other effect, so it returns at once.
        "qcall!ThreadNative_SpinWait": () => {},
        // YieldThread() is SwitchToThread: TRUE only when another thread was ready to run. A launch has none.
        "qcall!ThreadNative_YieldThread": () => 0,
        // InformThreadNameChange(ThreadHandle, name, length) tells the runtime (and a debugger) the new name; CoreLib keeps
        // the name itself, so the launch only checks the thread and the characters.
        "qcall!ThreadNative_InformThreadNameChange": (state, thread, name, length) => {
            launchThread(thread, "InformThreadNameChange");
            if ((name >>> 0) !== 0 && length > 0) nativeBytes(state, name, 2 * length);
        },
        // StartInternal would create a second managed thread, which a launch can't run.
        "qcall!ThreadNative_Start": () => {
            throw new Error("StandardWasm: ThreadNative_Start (Thread.Start) is not modelled: a launch runs managed code on one thread.");
        },
        // DebugDebugger_Log(level, category, message): no debugger is attached to a launch, so the message is dropped, as on
        // Windows without one.
        "qcall!DebugDebugger_Log": (state, level, category, message) => {
            if ((category >>> 0) !== 0) readUnits(state, category);
            if ((message >>> 0) !== 0) readUnits(state, message);
        },
        // SetConsoleCtrlHandler(HandlerRoutine, Add). A handler may be added more than once and each removal
        // removes one; removing one that isn't registered is ERROR_INVALID_PARAMETER. A null handler sets or
        // clears the process's Ctrl+C ignore flag (Stage 418 records all of these).
        "kernel32!SetConsoleCtrlHandler": (state, handler, add) => {
            if ((handler >>> 0) === 0) { ignoreCtrlC = add !== 0; return 1; }
            if (add !== 0) { consoleHandlers.push(handler >>> 0); return 1; }
            const at = consoleHandlers.lastIndexOf(handler >>> 0);
            if (at < 0) { state.system = errorInvalidParameter; return 0; }
            consoleHandlers.splice(at, 1);
            return 1;
        },
        // GetStartupInfoW(LPSTARTUPINFOW): a plain launch, as CreateProcessW with a zeroed STARTUPINFOW
        // gives: cb 68 and every other field zero, so no STARTF_USESHOWWINDOW and no inherited handles.
        // Windows' lpReserved, lpDesktop and lpTitle point at process-lifetime strings a launch doesn't
        // have; they are null here (Stage 418 records lpReserved as a profile difference).
        "kernel32!GetStartupInfoW": (state, info) => {
            const bytes = nativeBytes(state, info, startupInfoSize);
            bytes.fill(0, info >>> 0, (info >>> 0) + startupInfoSize);
            new DataView(bytes.buffer).setUint32(info >>> 0, startupInfoSize, true);
        },
        // GetEnvironmentVariableW(lpName, lpBuffer, nSize): names match case-insensitively; a missing one is 0
        // with ERROR_ENVVAR_NOT_FOUND.
        "kernel32!GetEnvironmentVariableW": (state, name, buffer, size) => {
            const value = environmentValue(readUnits(state, name));
            if (value === undefined) { state.system = errorEnvironmentVariableNotFound; return 0; }
            return writeIfFits(state, value, buffer, size);
        },
        // ExpandEnvironmentStringsW(lpSrc, lpDst, nSize): each %NAME% of a defined variable is replaced; any
        // other % is kept and the scan resumes at the next %. The result is the length with its terminator,
        // written only when nSize holds it (Stage 419).
        "kernel32!ExpandEnvironmentStringsW": (state, source, buffer, size) => {
            const text = readUnits(state, source);
            let result = "";
            for (let at = 0; at < text.length;) {
                const close = text[at] === "%" ? text.indexOf("%", at + 1) : -1;
                if (close < 0) { result += text[at++]; continue; }
                const value = environmentValue(text.slice(at + 1, close));
                if (value !== undefined && close > at + 1) { result += value; at = close + 1; }
                else { result += text.slice(at, close); at = close; }
            }
            if ((size >>> 0) >= result.length + 1) writeIfFits(state, result, buffer, size);
            return result.length + 1;
        },
        // GetSystemDirectoryW(lpBuffer, uSize).
        "kernel32!GetSystemDirectoryW": (state, buffer, size) => writeIfFits(state, systemDirectory, buffer, size),
        // GetCPInfo(CodePage, LPCPINFO): CPINFO { UINT MaxCharSize; BYTE DefaultChar[2]; BYTE LeadByte[12]; }.
        // The launch's code pages are UTF-8 (also its ANSI, OEM and thread code page) and the single-byte
        // pages in singleByteCodePages, with Windows' answers (Stage 416). Any other code page is not
        // installed in the launch and fails as an uninstalled code page does on Windows.
        "kernel32!GetCPInfo": (state, codePage, info) => {
            const page = codePageAliases.has(codePage >>> 0) ? utf8CodePage : codePage >>> 0;
            const maxCharSize = page === utf8CodePage ? 4 : singleByteCodePages.has(page) ? 1 : 0;
            if (maxCharSize === 0) { state.system = errorInvalidParameter; return 0; }
            const bytes = nativeBytes(state, info, cpInfoSize);
            const at = info >>> 0;
            new DataView(bytes.buffer).setUint32(at, maxCharSize, true);
            bytes[at + 4] = 0x3f; // '?'
            bytes[at + 5] = 0;
            bytes.fill(0, at + 6, at + cpInfoSize); // no lead-byte ranges
            return 1;
        },

        // CoreLib InternalCalls with a fixed answer for the launch. Its only thread is the CLR's
        // main thread, whose managed ID is 2 on .NET 10 (x86 and x64 alike; Stage 390 records it).
        // The CLR's workstation GC has generations 0 to 2.
        "internalcall!System.Environment::get_CurrentManagedThreadId": () => 2,
        "internalcall!System.GC::GetMaxGeneration": () => 2,

        // Decision 0124 (Stage 412): the two NLS queries CoreLib makes for the launch culture even in
        // ICU mode. Only the user default name is an NLS question; every other locale query is ICU's
        // (globalization-host.mjs), so it is diagnosed here rather than answered from other data.
        // GetLocaleInfoEx(lpLocaleName, LCType, lpLCData, cchData)
        // Lane C3b (#232): CoreLib on Windows in ICU mode ends CultureData.InitCultureDataCore with
        // `GetLocaleInfoEx(_sRealName, LOCALE_SNAME, buffer, 85) > 0`, checking that Windows also knows the culture.
        // For the launch culture's own name (matched without case, as Windows does) the answer is that culture's name,
        // as for the user default.
        // Stage 851: for the user default culture CoreLib reads number, currency, sign and separator data from NLS
        // even in ICU mode (CultureData.ShouldUseUserOverrideNlsData). A named locale's other LCTypes are answered only
        // from the Windows recording in nls-locale-data.mjs, exactly as recorded (text, value, count or Win32 error).
        // A locale or LCType (with its flags) that was not recorded is diagnosed; no locale answers for another.
        "kernel32!GetLocaleInfoEx": (state, locale, type, data, length) => {
            const named = (locale >>> 0) !== 0;
            const name = named ? readUnits(state, locale) : undefined;
            const lcType = type >>> 0;
            if (lcType === localeSName && (!named || name.toLowerCase() === culture.locale.toLowerCase()))
                return writeUnits(state, culture.locale + "\0", data, length);
            if (!named)
                throw new Error("StandardWasm: kernel32 GetLocaleInfoEx is modelled only for LOCALE_NAME_USER_DEFAULT and " +
                    "LOCALE_SNAME; other user default data is not recorded (LCType 0x" + lcType.toString(16) + ").");
            const recorded = Object.keys(nlsLocaleData).find(key => key.toLowerCase() === name.toLowerCase());
            if (recorded === undefined)
                throw new Error("StandardWasm: kernel32 GetLocaleInfoEx has no recorded Windows NLS data for locale \"" + name +
                    "\" (LCType 0x" + lcType.toString(16) + "); recorded: " + Object.keys(nlsLocaleData).join(", ") + " (Stage 851).");
            const number = (lcType & localeReturnNumber) !== 0;
            const key = "0x" + (number ? lcType & ~localeReturnNumber : lcType).toString(16);
            const table = number ? nlsLocaleData[recorded].numbers : nlsLocaleData[recorded].strings;
            if (!Object.hasOwn(table, key))
                throw new Error("StandardWasm: kernel32 GetLocaleInfoEx has no recorded " + recorded + " answer for LCType 0x" +
                    lcType.toString(16) + "; record it with STANDARDWASM_RECORD_NLS=1 (Stage 851).");
            const entry = table[key];
            if (entry.error !== undefined) { state.system = entry.error; return 0; }
            if (!number) return writeUnits(state, entry.text + "\0", data, length);
            // LOCALE_RETURN_NUMBER: a 32-bit value; cchData and the result count UTF-16 units (Windows answers 2).
            if (length === 0) return entry.written;
            if (length < entry.written) { state.system = errorInsufficientBuffer; return 0; }
            new DataView(nativeBytes(state, data, 4).buffer).setInt32(data >>> 0, entry.value, true);
            return entry.written;
        },
        // GetUserPreferredUILanguages(dwFlags, pulNumLanguages, pwszLanguagesBuffer, pcchLanguagesBuffer):
        // a double-NUL-terminated list. Without a buffer it reports the size; a short buffer fails with
        // ERROR_INSUFFICIENT_BUFFER and still reports the size.
        // Decision 0127 (Stage 414): FormatMessageW as CoreLib's GetMessage calls it, answered from the
        // system message table recorded on Windows (system-messages.mjs). An id Windows has no message
        // for is ERROR_MR_MID_NOT_FOUND; an id Windows has a message for that was not recorded, module or
        // string sources, allocated buffers, line-width formatting and other languages are diagnosed.
        "kernel32!FormatMessageW": (state, flags, source, id, language, buffer, size) => {
            if ((flags & formatFromSystem) === 0 || (flags & formatUnmodelled) !== 0 || language !== 0)
                throw new Error("StandardWasm: kernel32 FormatMessageW is modelled only for FROM_SYSTEM | IGNORE_INSERTS text " +
                    "in the default language (flags 0x" + (flags >>> 0).toString(16) + ", language " + language + ").");
            const key = String(id >>> 0);
            if (!Object.hasOwn(systemMessages, key)) {
                const code = id >>> 0;
                if (code <= 20000 && !systemMessageRanges.some(([first, last]) => code >= first && code <= last)) {
                    state.system = errorMessageNotFound;
                    return 0;
                }
                throw new Error("StandardWasm: kernel32 FormatMessageW has no recorded system message for id " + code +
                    "; record it with STANDARDWASM_RECORD_MESSAGES=1 (Stage 414).");
            }
            const text = systemMessages[key];
            // The text and its NUL must fit.
            if ((size >>> 0) < text.length + 1) { state.system = errorInsufficientBuffer; return 0; }
            writeUnits(state, text + "\0", buffer, text.length + 1);
            return text.length;
        },
        "kernel32!GetUserPreferredUILanguages": (state, flags, count, buffer, size) => {
            if (flags !== muiLanguageName)
                throw new Error("StandardWasm: kernel32 GetUserPreferredUILanguages is modelled only for MUI_LANGUAGE_NAME.");
            const list = culture.uiLanguages.join("\0") + "\0\0";
            const view = new DataView(nativeBytes(state, size, 4).buffer);
            if ((count >>> 0) !== 0) new DataView(nativeBytes(state, count, 4).buffer).setUint32(count >>> 0, culture.uiLanguages.length, true);
            const capacity = view.getUint32(size >>> 0, true);
            view.setUint32(size >>> 0, list.length, true);
            if ((buffer >>> 0) === 0) return 1;
            if (capacity < list.length) { state.system = errorInsufficientBuffer; return 0; }
            writeUnits(state, list, buffer, list.length);
            return 1;
        },
    };

    function setSignal(state, handle, signaled) {
        const object = handlesOf(state).get(handle);
        if (object?.kind !== "event") { state.system = errorInvalidHandle; return 0; }
        object.signaled = signaled;
        return 1;
    }
}
