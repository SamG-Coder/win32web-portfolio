const firstRegisteredMessage = 0xc000;
const lastRegisteredMessage = 0xffff;
const maximumNameLength = 255;

// Each launch has one virtual desktop. Keep IDs stable within that lifetime
// and independent from the host machine's registered messages.
export function createWindowMessageRegistration(memory, setError) {
    const ids = new Map();
    let nextId = firstRegisteredMessage;

    function fail(error) {
        setError(error);
        return 0;
    }

    return function registerWindowMessageW(pointer) {
        let at = pointer >>> 0;
        if (at === 0) return fail(87); // ERROR_INVALID_PARAMETER
        const view = new DataView(memory.buffer);
        let name = "";
        for (let length = 0; length <= maximumNameLength; length++, at += 2) {
            if (at + 2 > view.byteLength) return fail(998); // ERROR_NOACCESS
            let unit = view.getUint16(at, true);
            if (unit === 0) break;
            if (length === maximumNameLength) return fail(234); // ERROR_MORE_DATA
            // Win32 folds ASCII case in registered names. Preserve the other
            // UTF-16 units, including isolated surrogates and a leading BOM.
            if (unit >= 65 && unit <= 90) unit += 32;
            name += String.fromCharCode(unit);
        }

        if (!name) return 0;
        const ordinal = integerMessageName(name);
        if (ordinal !== null)
            return ordinal > 0 && ordinal < firstRegisteredMessage ? ordinal : fail(87);
        const existing = ids.get(name);
        if (existing !== undefined) return existing;
        if (nextId > lastRegisteredMessage) return fail(8); // ERROR_NOT_ENOUGH_MEMORY
        const id = nextId++;
        ids.set(name, id);
        return id;
    };
}

function integerMessageName(name) {
    if (name.length < 2 || name[0] !== "#") return null;
    let ordinal = 0;
    for (let index = 1; index < name.length; index++) {
        const digit = name.charCodeAt(index) - 48;
        if (digit < 0 || digit > 9) return null;
        // Native decimal accumulation wraps at the uint32 boundary.
        ordinal = (Math.imul(ordinal, 10) + digit) >>> 0;
    }
    return ordinal;
}

const quitMessage = 0x0012; // WM_QUIT
const timerMessage = 0x0113; // WM_TIMER
// QS_* bits (GetQueueStatus, PM_QS_* >> 16, MsgWaitForMultipleObjectsEx wake masks).
const queuePosted = 0x08, queueTimer = 0x10, queuePaint = 0x20, queueSent = 0x40, queueAllPosted = 0x100;
// Stage 446 oracle: a PM_QS_HOTKEY filter returns posted messages, so QS_POSTMESSAGE, QS_HOTKEY and
// QS_TIMER each admit the posted group (PM_QS_POSTMESSAGE is all three).
const postedGroup = 0x98;
const queues = new WeakMap();

// The launch's one GUI thread queue (Stage 315, 326, 370). The Stage 74 win32 imports and the
// typed user32 registry (user32-host.mjs) share it through the window registry, so a message
// posted by either is retrieved by both PeekMessageW and GetMessageW.
export function threadMessageQueue(windows) {
    let queue = queues.get(windows);
    if (!queue) queues.set(windows, queue = createQueue(windows));
    return queue;
}

function createQueue(windows) {
    const messages = [];
    // Stage 374: hardware input (keyboard events from the browser) waits in its own queue, which
    // GetMessage reads after posted messages, as Microsoft documents. A WM_CHAR that
    // TranslateMessage posts is therefore retrieved before a key release that already arrived.
    const inputs = [];
    const maximumPostedMessages = 10000;
    const waiters = [];
    let seenDestructions = windows.getDestroyedWindowCount();
    let quitCode = null;
    // Stage 372: timers, newest first, which is the order Windows reports ready timers in.
    // A timer is ready once its due time passes. Retrieving it with PM_REMOVE re-arms it one
    // period later, so elapsed periods coalesce into a single WM_TIMER.
    const timers = [];
    let nextThreadTimer = 0x7fef;
    // The window-paint source. It is consulted only after no posted message or quit request
    // is eligible, because Windows synthesizes WM_PAINT on demand.
    let nextPaint = () => 0;
    let paintPending = () => false;
    // Stage 446: the QS_* change bits, the input types that arrived since a call last checked the
    // queue (GetQueueStatus's low word). WaitMessage and MsgWaitForMultipleObjectsEx wake on these.
    // The Windows oracle fixes who clears them: PeekMessage and GetMessage clear every bit, with any
    // filter, except QS_ALLPOSTMESSAGE, which only an unfiltered call clears; GetQueueStatus clears
    // the bits it is asked about; the two waits clear nothing. Timers and paint have no arrival
    // event, so a timer sets QS_TIMER once when it comes due (again after each re-arm), and paint
    // sets QS_PAINT when the first update region appears.
    let changed = 0;
    let paintSeen = false;
    // Stage 440: the cursor position in screen coordinates, which each queued message records as
    // its MSG.pt, and the position of the last message retrieved (GetMessagePos).
    const cursor = [0, 0];
    let lastPosition = [0, 0];

    function pruneDestroyedTargets() {
        const count = windows.getDestroyedWindowCount();
        if (count === seenDestructions) return;
        seenDestructions = count;
        for (const list of [messages, inputs]) {
            let live = 0;
            for (const entry of list)
                if (entry.hwnd === 0 || windows.hasWindow(entry.hwnd)) list[live++] = entry;
            list.length = live;
        }
    }

    function refreshChanges() {
        const now = performance.now();
        for (const timer of timers)
            if (!timer.announced && timer.due <= now && (timer.hwnd === 0 || windows.hasWindow(timer.hwnd))) {
                timer.announced = true;
                changed |= queueTimer;
            }
        const painting = paintPending();
        if (painting && !paintSeen) changed |= queuePaint;
        paintSeen = painting;
    }

    // GetQueueStatus's high word: the types in the queue now. Posts and WM_QUIT are QS_POSTMESSAGE
    // and QS_ALLPOSTMESSAGE; keyboard and mouse input carry their own bits. An activation change
    // from the browser (status 0xffff, window-activation.mjs) sends messages when it runs, so it
    // counts as QS_SENDMESSAGE.
    function wakeBits() {
        pruneDestroyedTargets();
        let bits = messages.length !== 0 || quitCode !== null ? queuePosted | queueAllPosted : 0;
        for (const entry of inputs) bits |= entry.status === 0xffff ? queueSent : entry.status;
        const now = performance.now();
        if (timers.some(timer => timer.due <= now && (timer.hwnd === 0 || windows.hasWindow(timer.hwnd)))) bits |= queueTimer;
        if (paintPending()) bits |= queuePaint;
        return bits;
    }

    function wake() {
        // GetMessageW waits re-check the queue in arrival order on later microtasks.
        for (const resume of waiters.splice(0)) resume();
    }

    // The first eligible hardware input (keyboard from Stage 374, mouse from Stage 440). Raw mouse
    // entries are resolved in arrival order as the scan reaches them.
    function takeInput(filter, minimum, maximum, queueStatus, remove, allMessages) {
        const postedBefore = messages.length;
        for (let index = 0; index < inputs.length; index++) {
            const entry = inputs[index];
            if (queueStatus !== 0 && (queueStatus & entry.status) === 0) continue;
            if (entry.resolve && !entry.resolved) {
                entry.resolved = true;
                const kept = entry.resolve(entry) !== false;
                if (!kept) inputs.splice(index--, 1);
                if (messages.length !== postedBefore) return "posted";
                if (!kept) continue;
            }
            const { hwnd, message } = entry;
            if (!(allMessages || (message >= minimum && message <= maximum)) ||
                !(filter === 0 || hwnd === filter || windows.isWindowChild(filter, hwnd))) continue;
            if (!remove) return entry;
            inputs.splice(index, 1);
            entry.retrieved?.();
            lastPosition = entry.pt;
            // WM_MOUSEACTIVATE can eat a button message; the scan continues with the next input.
            if (entry.deliver && entry.deliver(entry) === false) {
                index--;
                continue;
            }
            return entry;
        }
        return null;
    }

    return {
        setPaintSource(source, pending = () => false) {
            nextPaint = source;
            paintPending = pending;
        },
        // Stage 446: PeekMessage or GetMessage checked the queue with these filters.
        checked(filter, minimum, maximum, queueStatus) {
            refreshChanges();
            const unfiltered = filter === 0 && minimum === 0 && maximum === 0 && queueStatus === 0;
            changed = unfiltered ? 0 : changed & queueAllPosted;
        },
        // GetQueueStatus. When QS_POSTMESSAGE is asked for, the oracle reports no QS_ALLPOSTMESSAGE.
        queueStatus(flags) {
            refreshChanges();
            const reported = (flags & queuePosted) !== 0 ? flags & ~queueAllPosted : flags;
            const result = ((wakeBits() & reported) << 16 | (changed & reported)) >>> 0;
            changed &= ~flags;
            return result;
        },
        // Whether input of the mask's types is new, or with MWMO_INPUTAVAILABLE merely queued.
        inputReady(mask, available) {
            refreshChanges();
            return ((changed | (available ? wakeBits() : 0)) & mask) !== 0;
        },
        // Resolves on the next arrival or when the next timer comes due that has not set QS_TIMER
        // yet. The caller re-checks.
        nextChange() {
            const now = performance.now();
            let due = Infinity;
            for (const timer of timers)
                if (!timer.announced && (timer.hwnd === 0 || windows.hasWindow(timer.hwnd))) due = Math.min(due, timer.due);
            if (due === Infinity) return this.nextArrival();
            let timeout;
            return Promise.race([this.nextArrival(),
                new Promise(resolve => { timeout = setTimeout(resolve, Math.ceil(Math.max(0, due - now))); })])
                .finally(() => clearTimeout(timeout));
        },
        // Returns false when the per-queue post quota is exhausted (ERROR_NOT_ENOUGH_QUOTA).
        post(hwnd, message, wParam, lParam) {
            pruneDestroyedTargets();
            if (messages.length === maximumPostedMessages) return false;
            messages.push({ hwnd: hwnd >>> 0, message: message >>> 0, wParam: wParam >>> 0, lParam: lParam | 0,
                time: performance.now() >>> 0, pt: cursor.slice() });
            changed |= queuePosted | queueAllPosted;
            wake();
            return true;
        },
        // Host input for a window: a keystroke the browser delivered.
        // retrieved runs when the message is removed: the thread key state changes then, as on
        // Windows, where GetKeyState reflects the input messages already retrieved.
        postInput(hwnd, message, wParam, lParam, retrieved) {
            pruneDestroyedTargets();
            inputs.push({ hwnd: hwnd >>> 0, message: message >>> 0, wParam: wParam >>> 0, lParam: lParam | 0,
                time: performance.now() >>> 0, pt: cursor.slice(), retrieved, status: 0x01 });
            changed |= 0x01;
            wake();
        },
        // Stage 440 (decision 0126): raw mouse input. The target window, message and coordinates
        // are not known when the browser event arrives, because hit testing sends WM_NCHITTEST,
        // which only a guest import may do (decision 0026). entry.resolve() runs the first time a
        // retrieval scans the entry, inside PeekMessageW or GetMessageW, and fills hwnd, message,
        // wParam and lParam, or returns false to drop the input. entry.deliver() runs when the
        // entry is removed and sends WM_MOUSEACTIVATE and WM_SETCURSOR; false eats the message.
        // status is QS_MOUSEMOVE (0x02) or QS_MOUSEBUTTON (0x04). A move replaces an unresolved
        // move at the tail, as Windows coalesces pending mouse moves.
        postMouseInput(entry) {
            pruneDestroyedTargets();
            const last = inputs[inputs.length - 1];
            const record = { hwnd: 0, message: 0, wParam: 0, lParam: 0, pt: entry.pt.slice(), ...entry };
            if (entry.coalesce && last?.coalesce && !last.resolved) inputs[inputs.length - 1] = record;
            else inputs.push(record);
            changed |= record.status === 0xffff ? queueSent : record.status;
            wake();
        },
        // The cursor position later posts record (mouse-input.mjs moves it).
        setCursorPosition(x, y) {
            cursor[0] = x | 0;
            cursor[1] = y | 0;
        },
        cursorPosition() {
            return cursor.slice();
        },
        lastMessagePosition() {
            return lastPosition.slice();
        },
        // PostQuitMessage sets a flag rather than posting. A later request replaces the exit code.
        quit(code) {
            quitCode = code | 0;
            changed |= queuePosted | queueAllPosted;
            wake();
        },
        // The next message a PeekMessageW/GetMessageW with these filters retrieves, or null.
        // filter is an HWND, 0 for any, or 0xffffffff for thread messages only. The Windows
        // oracle (Stage 370) fixes the order: posted messages, then (Stage 374, from the documented
        // order) host keyboard input, then WM_QUIT once no posted message or input remains at all (regardless of the HWND and range filters, and only when
        // QS_POSTMESSAGE is eligible), then synthesized WM_PAINT. PM_REMOVE consumes a post or
        // the quit request but never a WM_PAINT, which stays until the window is validated.
        take(filter, minimum, maximum, queueStatus, remove) {
            const threadOnly = filter === 0xffffffff;
            const postedEligible = queueStatus === 0 || (queueStatus & postedGroup) !== 0;
            pruneDestroyedTargets();
            const allMessages = minimum === 0 && maximum === 0;
            // A thread post of WM_QUIT follows the range filter like any other post.
            const index = !postedEligible ? -1 : messages.findIndex(({ hwnd, message }) =>
                (allMessages || (message >= minimum && message <= maximum)) &&
                (filter === 0 || (threadOnly ? hwnd === 0 : hwnd === filter || windows.isWindowChild(filter, hwnd))));
            if (index >= 0) {
                const entry = messages[index];
                if (remove) {
                    messages.splice(index, 1);
                    lastPosition = entry.pt;
                }
                return entry;
            }
            const input = threadOnly ? null : takeInput(filter, minimum, maximum, queueStatus, remove, allMessages);
            // Resolving mouse input can post (WM_MOUSELEAVE), so look at the posted list again.
            if (input === "posted") return this.take(filter, minimum, maximum, queueStatus, remove);
            if (input) return input;
            if (postedEligible && quitCode !== null && messages.length === 0 && inputs.length === 0) {
                const entry = { hwnd: 0, message: quitMessage, wParam: quitCode >>> 0, lParam: 0, time: performance.now() >>> 0,
                    pt: cursor.slice() };
                if (remove) quitCode = null;
                return entry;
            }
            const paintTarget = nextPaint(filter, minimum, maximum, queueStatus);
            if (paintTarget !== 0)
                return { hwnd: paintTarget, message: 0x000f, wParam: 0, lParam: 0, time: performance.now() >>> 0, pt: cursor.slice() };
            // The Windows oracle returns timers for QS_POSTMESSAGE as well as QS_TIMER, and never
            // returns a thread timer for the thread-only (-1) filter.
            if (queueStatus !== 0 && (queueStatus & postedGroup) === 0) return null;
            if (!(allMessages || (timerMessage >= minimum && timerMessage <= maximum)) || threadOnly) return null;
            const now = performance.now();
            const timer = timers.find(entry => entry.due <= now && (entry.hwnd === 0 || windows.hasWindow(entry.hwnd)) &&
                (filter === 0 || entry.hwnd === filter || windows.isWindowChild(filter, entry.hwnd)));
            if (!timer) return null;
            if (remove) {
                timer.due = now + timer.period;
                timer.announced = false;
            }
            return { hwnd: timer.hwnd, message: timerMessage, wParam: timer.id, lParam: 0, time: now >>> 0, pt: cursor.slice() };
        },
        // SetTimer without a TIMERPROC. A window timer keeps its ID; a thread timer (null HWND)
        // gets a new system ID unless it names an existing thread timer.
        setTimer(hwnd, id, elapse) {
            hwnd >>>= 0;
            id >>>= 0;
            const period = Math.min(0x7fffffff, Math.max(10, elapse >>> 0)); // USER_TIMER_MINIMUM
            let timer = timers.find(entry => entry.hwnd === hwnd && entry.id === id && (hwnd !== 0 || id !== 0));
            if (timer) timers.splice(timers.indexOf(timer), 1);
            else timer = { hwnd, id: hwnd === 0 ? nextThreadTimer++ : id };
            timer.period = period;
            timer.due = performance.now() + period;
            timers.unshift(timer);
            return timer.id;
        },
        killTimer(hwnd, id) {
            const index = timers.findIndex(entry => entry.hwnd === (hwnd >>> 0) && entry.id === (id >>> 0));
            if (index < 0) return false;
            timers.splice(index, 1);
            return true;
        },
        // Milliseconds until the next timer of a live window is due, or Infinity.
        nextTimerDelay() {
            const now = performance.now();
            let due = Infinity;
            for (const entry of timers)
                if (entry.hwnd === 0 || windows.hasWindow(entry.hwnd)) due = Math.min(due, entry.due);
            return Math.max(0, due - now);
        },
        // Resolves once a post or quit request arrives. The caller retries take().
        nextArrival() {
            return new Promise(resolve => waiters.push(resolve));
        }
    };
}

// Native x86 MSG has seven 32-bit words. pt is the cursor position the queue recorded with the
// message (Stage 440), or zero before any mouse input.
export function writeMessage(memory, pointer, { hwnd, message, wParam, lParam, time, pt = [0, 0] }) {
    const view = new DataView(memory.buffer);
    view.setUint32(pointer, hwnd, true);
    view.setUint32(pointer + 4, message, true);
    view.setUint32(pointer + 8, wParam, true);
    view.setInt32(pointer + 12, lParam, true);
    view.setUint32(pointer + 16, time, true);
    view.setInt32(pointer + 20, pt[0], true);
    view.setInt32(pointer + 24, pt[1], true);
}

// nextPaint is the window-paint source; see threadMessageQueue.
export function createThreadMessageQueue(memory, windows, setError, nextPaint = () => 0, paintPending = () => false) {
    const queue = threadMessageQueue(windows);
    queue.setPaintSource(nextPaint, paintPending);

    function fail(error) {
        setError(error);
        return 0;
    }

    function post(hwnd, message, wParam, lParam) {
        return queue.post(hwnd, message, wParam, lParam) ? 1 : fail(1816); // ERROR_NOT_ENOUGH_QUOTA
    }

    return {
        postThreadMessageW(thread, message, wParam, lParam) {
            if ((thread >>> 0) !== (windows.getCurrentThreadId() >>> 0)) return fail(1444); // ERROR_INVALID_THREAD_ID
            return post(0, message, wParam, lParam);
        },
        postMessageW(hwnd, message, wParam, lParam) {
            hwnd >>>= 0;
            if (hwnd === 0xffff) return fail(50); // HWND_BROADCAST
            if (hwnd !== 0 && !windows.hasWindow(hwnd)) return fail(1400); // ERROR_INVALID_WINDOW_HANDLE
            // These system messages borrow caller memory and require synchronous dispatch.
            if (message === 0x000c || message === 0x000d || message === 0x004a) return fail(1159); // ERROR_MESSAGE_SYNC_ONLY
            return post(hwnd, message, wParam, lParam);
        },
        peekMessageW(pointer, window, minimum, maximum, flags) {
            const filter = window >>> 0;
            if (filter !== 0 && filter !== 0xffffffff && !windows.hasWindow(filter)) return fail(1400);
            const at = pointer >>> 0;
            if (at === 0 || at + 28 > memory.buffer.byteLength) {
                // Only a retrievable message is written; check before consuming it.
                if (!queue.take(filter, minimum >>> 0, maximum >>> 0, flags >>> 16, false)) return 0;
                return fail(998); // ERROR_NOACCESS
            }
            queue.checked(filter, minimum >>> 0, maximum >>> 0, flags >>> 16);
            const entry = queue.take(filter, minimum >>> 0, maximum >>> 0, flags >>> 16, (flags & 1) !== 0); // PM_REMOVE
            if (!entry) return 0;
            writeMessage(memory, at, entry);
            return 1;
        }
    };
}
