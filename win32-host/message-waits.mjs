import { currentProcess, currentThread, kernelHandleTable } from "./thread-handle-host.mjs";
import { threadMessageQueue } from "./window-messages.mjs";

// Stage 446 (#329 lane C3, decision 0147): the waits WinForms' message loops use.
// ComponentManager.FPushMessageLoop calls WaitMessage when PeekMessage(PM_NOREMOVE) finds nothing,
// and Control.WaitForWaitHandle calls MsgWaitForMultipleObjectsEx. Both wait on the queue's QS_*
// change bits (window-messages.mjs), and both are JSPI suspending imports (decision 0026): they
// return at once when they can, and otherwise return a Promise that suspends the guest while the
// browser keeps running.
//
// A launch has one thread. While the guest is suspended no managed code runs, so a kernel object
// cannot become signaled during the wait; only queue input (a post from a host callback, browser
// input, a timer coming due) can end it. A wait that nothing could end is a located diagnostic,
// as in kernel32-host.mjs.

const waitTimeout = 0x102, waitFailed = 0xffffffff, infinite = 0xffffffff;
const errorInvalidHandle = 6, errorInvalidParameter = 87;
const allInput = 0x4ff; // QS_ALLINPUT
const waitAll = 0x1, inputAvailable = 0x4; // MWMO_WAITALL, MWMO_INPUTAVAILABLE
// MAXIMUM_WAIT_OBJECTS - 1: the input queue takes the last slot.
const maximumHandles = 63;

function handleWords(state, pointer, count) {
    if (count === 0) return [];
    const at = pointer >>> 0;
    if (!(state.memory instanceof WebAssembly.Memory) || at === 0 || at + 4 * count > state.memory.buffer.byteLength)
        throw Error("StandardWasm: access violation at native address " + at);
    const view = new DataView(state.memory.buffer);
    return Array.from({ length: count }, (_, i) => view.getInt32(at + 4 * i, true));
}

// The same signaled rule as kernel32-host.mjs: the current process and thread never signal.
const signaled = object => object !== currentProcess && object !== currentThread && object.signaled === true;
// An auto-reset event releases one waiter and resets itself.
const consume = object => { if (!object.manual) object.signaled = false; };

export function createMessageWaitRegistry(windows, onIdle) {
    const queue = threadMessageQueue(windows);

    // Suspends until ready() returns a result, or until the deadline passes (timeout()).
    function suspend(ready, milliseconds, timeout) {
        const deadline = milliseconds === infinite ? Infinity : performance.now() + milliseconds;
        return (async () => {
            for (;;) {
                let timer;
                const waits = [queue.nextChange()];
                if (deadline !== Infinity)
                    waits.push(new Promise(resolve => { timer = setTimeout(resolve, Math.ceil(Math.max(0, deadline - performance.now()))); }));
                await Promise.race(waits);
                clearTimeout(timer);
                const result = ready();
                if (result !== null) return result;
                if (performance.now() >= deadline) return timeout();
            }
        })();
    }

    // WaitMessage returns once input of any type is new. It clears nothing, so it returns again
    // for the same input until PeekMessage, GetMessage or GetQueueStatus checks the queue.
    function waitMessage() {
        if (queue.inputReady(allInput, false)) return 1;
        onIdle?.();
        return suspend(() => (queue.inputReady(allInput, false) ? 1 : null), infinite);
    }
    waitMessage.suspending = true;

    // The recorded order: the count is checked first; then, without MWMO_WAITALL, new (or with
    // MWMO_INPUTAVAILABLE, queued) input of the mask's types wins over every handle and returns
    // WAIT_OBJECT_0 + count before the handles are even validated; otherwise the first signaled
    // handle returns its index. With MWMO_WAITALL the wait ends only when every handle is
    // signaled and the input condition holds, and returns WAIT_OBJECT_0. Unknown wake-mask and
    // flag bits are ignored. MWMO_ALERTABLE changes nothing: no APC can be queued in a launch.
    function msgWaitForMultipleObjectsEx(state, count, handles, milliseconds, mask, flags) {
        count >>>= 0;
        if (count > maximumHandles) {
            state.system = errorInvalidParameter;
            return waitFailed;
        }
        const words = handleWords(state, handles, count);
        const table = kernelHandleTable(state.memory);
        const all = (flags & waitAll) !== 0, available = (flags & inputAvailable) !== 0;
        function attempt() {
            const input = queue.inputReady(mask >>> 0, available);
            if (!all && input) return count;
            const objects = words.map(handle => table.get(handle));
            if (objects.some(object => object === undefined)) {
                state.system = errorInvalidHandle;
                return waitFailed;
            }
            if (all) {
                if (!input || !objects.every(signaled)) return null;
                objects.forEach(consume);
                return 0;
            }
            const index = objects.findIndex(signaled);
            if (index < 0) return null;
            consume(objects[index]);
            return index;
        }
        const result = attempt();
        if (result !== null) return result;
        milliseconds >>>= 0;
        if (milliseconds === 0) return waitTimeout;
        if ((mask & allInput) === 0) {
            // Only a handle could end this wait, and no managed code runs while it waits.
            if (milliseconds === infinite)
                throw Error("StandardWasm: user32 MsgWaitForMultipleObjectsEx would wait forever on the launch's only thread " +
                    "(INFINITE timeout, no wake mask and no handle is signaled).");
        }
        return suspend(attempt, milliseconds, () => waitTimeout);
    }
    msgWaitForMultipleObjectsEx.suspending = true;

    return {
        "user32!WaitMessage": waitMessage,
        "user32!MsgWaitForMultipleObjectsEx": msgWaitForMultipleObjectsEx,
        // The types in the queue (high word) and the new types (low word); clears the asked bits.
        "user32!GetQueueStatus": (_state, flags) => queue.queueStatus(flags >>> 0)
    };
}
