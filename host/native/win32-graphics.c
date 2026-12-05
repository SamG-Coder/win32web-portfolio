// glfwSwapBuffers with a presentation barrier (glfw-host.mjs, win32-adapter.mjs).
//
// On Windows a render loop is paced by its swap: with vsync, SwapBuffers (or the next frame's first GL call)
// blocks until the display has taken a frame. An app that renders from Application.Idle in a
// `while (PeekMessage(...) == 0) Render();` loop, or that keeps itself repainting, relies on that: it never
// waits in GetMessageW. In the browser such a loop would never return to the event loop, so nothing would
// be presented and no input would arrive.
//
// Here the swap is the wait. globalThis.win32Host.swapBuffers(window) swaps (the canvas presents what was
// drawn at the page's next composite) and answers whether the caller may wait; the stub then suspends
// (JSPI) until the browser's next animation frame. It may not when a JavaScript frame is under it (a host
// call that ran app code: a window procedure the host sent a message to, a GLFW callback): JSPI cannot
// suspend through JavaScript frames, and that swap returns at once, as an unpaced one.
// StubGen leaves glfw3!glfwSwapBuffers out (--native=...); win32.pinvokes.txt maps it to this symbol.
#include <emscripten.h>
#include <stdint.h>

EM_JS(int32_t, win32_swap_buffers, (int32_t window), {
    return globalThis.win32Host.swapBuffers(window) ? 1 : 0;
});

EM_ASYNC_JS(void, win32_next_frame, (void), {
    await globalThis.win32Host.nextFrame();
});

void Win32Web_GLFW3_DLL_glfwSwapBuffers(int32_t window)
{
    if (win32_swap_buffers(window))
        win32_next_frame();
}
