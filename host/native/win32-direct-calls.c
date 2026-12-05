// The user32 entries that call a window procedure: DispatchMessageW, SendMessageW and CallWindowProcW.
// When the procedure is the app's own (a managed WNDPROC, a function in the runtime's table), it is
// called here, from wasm, not from the host's JavaScript. That keeps JavaScript frames off the stack
// under every window procedure, so a nested message loop inside one (ShowDialog or MessageBox in a
// click handler) can suspend in GetMessageW: JSPI cannot suspend through JavaScript frames.
//
// Protocol: globalThis.win32Host.target(module, entry, args) answers either a procedure to call (a
// function-table index, returned) or the finished call's result (written to *result, 0 returned) when
// the host handled it itself: a system-class procedure, an invalid HWND, HWND 0, a broadcast...
// StubGen leaves these entries out (--native=...); win32.pinvokes.txt still maps them to these symbols.
#include <emscripten.h>
#include <stdint.h>

typedef int32_t (*WindowProcedure)(int32_t hwnd, int32_t message, int32_t wparam, int32_t lparam);

EM_JS(int32_t, win32_call_target, (const char* entry, const int32_t* args, int32_t count, int32_t* result), {
    const words = Array.from(HEAP32.subarray(args >>> 2, (args >>> 2) + count));
    const answer = globalThis.win32Host.target("USER32.dll", UTF8ToString(entry), words);
    if (answer.target) return answer.target;
    HEAP32[result >>> 2] = answer.result | 0;
    return 0;
});

// MSG on wasm32: hwnd, message, wParam, lParam, time, pt (x, y), lPrivate.
int32_t Win32Web_USER32_DLL_DispatchMessageW(const int32_t* msg)
{
    int32_t args[1] = { (int32_t)(intptr_t)msg };
    int32_t result = 0;
    int32_t target = win32_call_target("DispatchMessageW", args, 1, &result);
    return target ? ((WindowProcedure)(intptr_t)target)(msg[0], msg[1], msg[2], msg[3]) : result;
}

int32_t Win32Web_USER32_DLL_SendMessageW(int32_t hwnd, int32_t message, int32_t wparam, int32_t lparam)
{
    int32_t args[4] = { hwnd, message, wparam, lparam };
    int32_t result = 0;
    int32_t target = win32_call_target("SendMessageW", args, 4, &result);
    return target ? ((WindowProcedure)(intptr_t)target)(hwnd, message, wparam, lparam) : result;
}

int32_t Win32Web_USER32_DLL_CallWindowProcW(int32_t procedure, int32_t hwnd, int32_t message, int32_t wparam, int32_t lparam)
{
    int32_t args[5] = { procedure, hwnd, message, wparam, lparam };
    int32_t result = 0;
    int32_t target = win32_call_target("CallWindowProcW", args, 5, &result);
    return target ? ((WindowProcedure)(intptr_t)target)(hwnd, message, wparam, lparam) : result;
}
