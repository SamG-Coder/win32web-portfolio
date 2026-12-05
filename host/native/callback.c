// Win32Web probe: native code calling a managed delegate through a plain C function pointer, as
// Windows calls a window procedure (WNDPROC). The pointer comes from Marshal.GetFunctionPointerForDelegate.
#include <stdint.h>

typedef intptr_t (*wndproc)(intptr_t hwnd, uint32_t msg, intptr_t wparam, intptr_t lparam);
typedef double (*mixed)(int64_t a, float b, double c, int32_t d);

intptr_t CallWndProc(wndproc proc, intptr_t hwnd, uint32_t msg, intptr_t wparam, intptr_t lparam)
{
    return proc(hwnd, msg, wparam, lparam);
}

double CallMixed(mixed proc)
{
    return proc(5000000000LL, 1.5f, 2.25, -7);
}
