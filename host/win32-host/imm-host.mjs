// Issue #354, lane E of #329 (decision 0122): the decision 0083 registry for the IMM32 input-context
// entries WinForms reaches. Windows 11 (Stage 411, en-US, a normal GUI thread) gives every window of
// the thread one shared default input context that is present but closed, so there is no "no IME"
// shortcut to return. The launch reproduces that context and its rules:
// - ImmGetContext(hwnd) returns the window's associated context, the thread default unless
//   ImmAssociateContext changed it (NULL included). Window 0 is NULL with error 0; a window that does
//   not exist (or no longer exists) is NULL with ERROR_INVALID_WINDOW_HANDLE.
// - ImmReleaseContext always succeeds.
// - A context starts closed with conversion mode 1 and sentence mode 8; the setters store new values.
// - ImmCreateContext makes a new context in that state; ImmDestroyContext destroys it once (then
//   ERROR_INVALID_HANDLE) and refuses the thread default without an error.
// - Any call on a context the host never issued is ERROR_INVALID_HANDLE; on NULL it fails with no error.
// - ImmNotifyIME cancelling or completing a composition succeeds, as no composition ever exists. An
//   undefined action fails with no error. The other defined actions (candidate windows, menus) and
//   IME composition itself are not modelled and are explicit host errors.
// Windows are lane C's: the registry only asks windows.hasWindow(hwnd), so a destroyed window's
// association simply stops answering.
import { nativeBytes } from "./native-imports.mjs";

const invalidHandle = 6, invalidWindowHandle = 1400;
const initialConversion = 1, initialSentence = 8;
const compositionString = 0x15, complete = 0x1, cancel = 0x4;
const definedActions = new Set([0x10, 0x11, 0x12, 0x13, 0x14, 0x15, 0x16, 0x17, 0x18]);
// Input context handles are opaque guest words in a range of their own.
let nextContext = 0x00a10000;

export function createImmRegistry({ windows }) {
    const contexts = new Map();
    const associations = new Map();
    let threadDefault = 0;
    const newContext = isDefault => {
        const handle = nextContext;
        nextContext += 4;
        contexts.set(handle, { isDefault, open: 0, conversion: initialConversion, sentence: initialSentence });
        return handle;
    };
    const defaultContext = () => threadDefault || (threadDefault = newContext(true));
    const fail = (state, error, result = 0) => { if (error) state.system = error; return result; };
    // The context a call names: { context } when the host issued it, else the failure to return.
    const lookup = (state, handle) => handle === 0 ? { failure: fail(state, 0) } :
        contexts.has(handle) ? { context: contexts.get(handle) } : { failure: fail(state, invalidHandle) };
    const liveWindow = (state, hwnd) => {
        if (hwnd === 0) return false;
        if (windows.hasWindow(hwnd)) return true;
        fail(state, invalidWindowHandle);
        return false;
    };
    const current = hwnd => associations.has(hwnd) ? associations.get(hwnd) : defaultContext();

    return {
        "imm32!ImmGetContext": (state, hwnd) => liveWindow(state, hwnd) ? current(hwnd) : 0,
        "imm32!ImmReleaseContext": () => 1,
        "imm32!ImmCreateContext": () => newContext(false),
        "imm32!ImmDestroyContext": (state, handle) => {
            const context = contexts.get(handle);
            if (!context) return fail(state, invalidHandle);
            if (context.isDefault) return 0;
            contexts.delete(handle);
            return 1;
        },
        "imm32!ImmAssociateContext": (state, hwnd, handle) => {
            if (!liveWindow(state, hwnd)) return 0;
            if (handle !== 0 && !contexts.has(handle)) return fail(state, invalidHandle);
            const previous = current(hwnd);
            associations.set(hwnd, handle);
            return previous;
        },
        "imm32!ImmGetOpenStatus": (state, handle) => {
            const { context, failure } = lookup(state, handle);
            return context ? context.open : failure;
        },
        "imm32!ImmSetOpenStatus": (state, handle, open) => {
            const { context, failure } = lookup(state, handle);
            if (!context) return failure;
            context.open = open !== 0 ? 1 : 0;
            return 1;
        },
        "imm32!ImmGetConversionStatus": (state, handle, conversion, sentence) => {
            const { context, failure } = lookup(state, handle);
            if (!context) return failure;
            if ((conversion >>> 0) !== 0)
                new DataView(nativeBytes(state, conversion, 4).buffer).setInt32(conversion >>> 0, context.conversion, true);
            if ((sentence >>> 0) !== 0)
                new DataView(nativeBytes(state, sentence, 4).buffer).setInt32(sentence >>> 0, context.sentence, true);
            return 1;
        },
        "imm32!ImmSetConversionStatus": (state, handle, conversion, sentence) => {
            const { context, failure } = lookup(state, handle);
            if (!context) return failure;
            context.conversion = conversion;
            context.sentence = sentence;
            return 1;
        },
        "imm32!ImmNotifyIME": (state, handle, action, index) => {
            const { context, failure } = lookup(state, handle);
            if (!context) return failure;
            if (!definedActions.has(action)) return 0;
            if (action === compositionString && (index === complete || index === cancel)) return 1;
            throw new Error("StandardWasm: imm32 ImmNotifyIME action 0x" + action.toString(16) + " index " + index +
                " is not modelled; the launch has no IME composition.");
        },
    };
}
