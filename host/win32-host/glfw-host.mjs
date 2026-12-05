// Win32Web: glfw3.dll, the GLFW 3.4 C API, over the Win32 hosts and opengl-host.mjs.
//
// What OpenTK 4 uses it for (OpenTK.Windowing.Desktop's NativeWindow, and through it OpenTK's
// WinForms GLControl): a window with an OpenGL context. As GLFW does on Windows, a GLFW window here
// is a real Win32 window of its own class ("GLFW30"), created and steered through the user32 hosts,
// so glfwGetWin32Window gives an HWND the app can SetParent into a WinForms control. Its context is
// a WebGL2 canvas (opengl-host.mjs) laid over the window's client area and kept there on every swap,
// move and size.
//
// Implemented: initialization, hints, errors, the one monitor (the display the app runs on), window
// creation, geometry, visibility, attributes, the context (current, swap, swap interval, entry
// points) and the callbacks GLFW's window procedure raises (size, framebuffer size, position, focus,
// refresh). Not implemented, so a call fails with the adapter's named error: input polling
// (glfwGetKey, glfwGetMouseButton...), cursors and clipboard beyond creation, joysticks, Vulkan,
// fullscreen (glfwSetWindowMonitor). A window's own input: GLControl disables its GLFW child
// (WS_DISABLED), so input goes to the control, as on Windows.
//
// Context versions: an OpenGL request up to 3.3 (any profile) or OpenGL ES up to 3.0 gets a WebGL2
// context; anything newer fails as GLFW does, with GLFW_VERSION_UNAVAILABLE and a description.

const GLFW_FOCUSED = 0x20001, GLFW_ICONIFIED = 0x20002, GLFW_RESIZABLE = 0x20003, GLFW_VISIBLE = 0x20004, GLFW_DECORATED = 0x20005,
    GLFW_MAXIMIZED = 0x20008, GLFW_HOVERED = 0x2000B, GLFW_FOCUS_ON_SHOW = 0x2000C, GLFW_TRANSPARENT_FRAMEBUFFER = 0x2000A;
const GLFW_ALPHA_BITS = 0x21004, GLFW_DEPTH_BITS = 0x21005, GLFW_STENCIL_BITS = 0x21006, GLFW_SAMPLES = 0x2100D;
const GLFW_CLIENT_API = 0x22001, GLFW_CONTEXT_VERSION_MAJOR = 0x22002, GLFW_CONTEXT_VERSION_MINOR = 0x22003;
const GLFW_NO_API = 0, GLFW_OPENGL_API = 0x30001, GLFW_OPENGL_ES_API = 0x30002;
const GLFW_VERSION_UNAVAILABLE = 0x10007, GLFW_API_UNAVAILABLE = 0x10006, GLFW_NO_WINDOW_CONTEXT = 0x1000A;
const WM_MOVE = 0x3, WM_SIZE = 0x5, WM_SETFOCUS = 0x7, WM_KILLFOCUS = 0x8, WM_PAINT = 0xF, WM_ERASEBKGND = 0x14, WM_NCDESTROY = 0x82;
const WS_POPUP = 0x80000000 | 0, WS_CLIPSIBLINGS = 0x04000000, WS_CLIPCHILDREN = 0x02000000, WS_CHILD = 0x40000000;
const SWP_NOSIZE = 0x1, SWP_NOMOVE = 0x2, SWP_NOZORDER = 0x4, SWP_NOACTIVATE = 0x10;

// host: { memory, gl (opengl-host), call(name, ...args) (a user32/win32 entry by registry key),
//         windows (window state), elementOf(hwnd) (a top-level window's presenter element),
//         tableFunction(signature, fn) (a function in the runtime's table), callFunction(pointer, ...args),
//         registerProcedure(fn) (a WNDPROC token), display: { width, height, dpi }, log }
export function createGlfwHost({ memory, gl, call, windows, elementOf, tableFunction, callFunction, registerProcedure, display, log }) {
    let arena = 0, arenaNext = 0;
    const alloc = bytes => {
        bytes = (bytes + 7) & ~7;
        if (!arena || arenaNext + bytes > arena + 65536) { arena = memory.grow(1) * 65536; arenaNext = arena; }
        const at = arenaNext; arenaNext += bytes; return at;
    };
    const view = () => new DataView(memory.buffer);
    const writeInt = (pointer, value) => { if (pointer >>> 0) view().setInt32(pointer >>> 0, value, true); };
    const writeFloat = (pointer, value) => { if (pointer >>> 0) view().setFloat32(pointer >>> 0, value, true); };
    const wideString = text => { const at = alloc(2 * text.length + 2), v = view(); for (let i = 0; i < text.length; i++) v.setUint16(at + 2 * i, text.charCodeAt(i), true); v.setUint16(at + 2 * text.length, 0, true); return at; };
    const utf8String = text => { const bytes = new TextEncoder().encode(text + '\0'), at = alloc(bytes.length); new Uint8Array(memory.buffer).set(bytes, at); return at; };

    // ---- errors ----
    let errorCode = 0, errorText = 0, errorCallback = 0;
    function fail(code, description) {
        errorCode = code; errorText = utf8String(description);
        log?.(`glfw3: error 0x${code.toString(16)}: ${description}`);
        if (errorCallback) callFunction(errorCallback, code, errorText);
        return 0;
    }

    // ---- the monitor: the display the app runs on ----
    const monitor = alloc(16);
    const videoMode = alloc(24);
    const monitorList = alloc(4);
    const writeVideoMode = () => { const v = view(); [display.width, display.height, 8, 8, 8, 60].forEach((x, i) => v.setInt32(videoMode + 4 * i, x, true)); };
    const monitorName = utf8String('Win32Web display');

    // ---- hints ----
    const defaults = () => new Map([[GLFW_VISIBLE, 1], [GLFW_DECORATED, 1], [GLFW_RESIZABLE, 1], [GLFW_FOCUSED, 1], [GLFW_FOCUS_ON_SHOW, 1],
        [GLFW_CLIENT_API, GLFW_OPENGL_API], [GLFW_CONTEXT_VERSION_MAJOR, 1], [GLFW_CONTEXT_VERSION_MINOR, 0],
        [GLFW_DEPTH_BITS, 24], [GLFW_STENCIL_BITS, 8], [GLFW_ALPHA_BITS, 8], [GLFW_SAMPLES, 0]]);
    let hints = defaults();

    // ---- windows ----
    const glfwWindows = new Map(); // GLFWwindow* -> state
    const byHwnd = new Map();
    let className = 0, current = 0;
    const procedure = registerProcedure((hwnd, message, wParam, lParam) => windowProcedure(hwnd >>> 0, message >>> 0, wParam, lParam));
    function registerClass() {
        if (className) return;
        className = wideString('GLFW30');
        const wc = alloc(40), v = view();
        [0x23 /* CS_HREDRAW|CS_VREDRAW|CS_OWNDC */, procedure, 0, 0, 0, 0, 0, 0, 0, className].forEach((x, i) => v.setUint32(wc + 4 * i, x >>> 0, true));
        if (!call('user32!RegisterClassW', wc)) throw Error('glfw3: RegisterClassW("GLFW30") failed');
    }
    const geometry = hwnd => windows.getWindowGeometry(hwnd);
    function rootOf(hwnd) {
        let h = hwnd;
        while (h && (windows.getWindowLong(h, -16, () => {}) & WS_CHILD)) h = call('user32!GetParent', h) >>> 0;
        return h;
    }
    // Keeps the context's canvas over the window's client area (opengl-host.mjs place()).
    function layout(state) {
        if (!state.context) return;
        const g = geometry(state.hwnd);
        if (!g) return;
        const root = rootOf(state.hwnd), rootGeometry = geometry(root), element = elementOf(root);
        const [left, top, right, bottom] = g.client;
        gl.place(state.context, element, left - (rootGeometry?.outer[0] ?? 0), top - (rootGeometry?.outer[1] ?? 0),
            right - left, bottom - top, !!element && windows.isWindowVisible(state.hwnd));
    }
    function windowProcedure(hwnd, message, wParam, lParam) {
        const state = byHwnd.get(hwnd);
        if (state) switch (message) {
            case WM_ERASEBKGND: return 1; // the context covers the client area
            case WM_PAINT:
                // As GLFW's own window procedure: report the damage, then DefWindowProcW paints (BeginPaint /
                // EndPaint), which empties the whole update region, frame included. ValidateRect alone would
                // leave a pending frame repaint (a SetParent repaint) and WM_PAINT would come back forever.
                if (state.callbacks.refresh) callFunction(state.callbacks.refresh, state.pointer);
                break;
            case WM_SIZE: {
                const width = lParam & 0xffff, height = (lParam >>> 16) & 0xffff;
                layout(state);
                if (state.callbacks.framebufferSize) callFunction(state.callbacks.framebufferSize, state.pointer, width, height);
                if (state.callbacks.size) callFunction(state.callbacks.size, state.pointer, width, height);
                return 0;
            }
            case WM_MOVE:
                layout(state);
                if (state.callbacks.position) callFunction(state.callbacks.position, state.pointer, (lParam << 16) >> 16, lParam >> 16);
                return 0;
            case WM_SETFOCUS: case WM_KILLFOCUS:
                if (state.callbacks.focus) callFunction(state.callbacks.focus, state.pointer, message === WM_SETFOCUS ? 1 : 0);
                break;
            case WM_NCDESTROY:
                if (state.context) gl.destroyContext(state.context);
                byHwnd.delete(hwnd); glfwWindows.delete(state.pointer);
                break;
        }
        return call('user32!DefWindowProcW', hwnd, message, wParam, lParam);
    }
    const windowOf = pointer => {
        const state = glfwWindows.get(pointer >>> 0);
        if (!state) throw Error(`glfw3: 0x${(pointer >>> 0).toString(16)} is not a GLFW window`);
        return state;
    };
    function clientSize(state) {
        const g = geometry(state.hwnd);
        return g ? [g.client[2] - g.client[0], g.client[3] - g.client[1]] : [0, 0];
    }

    function createWindow(width, height, title, monitorPointer, share) {
        if (monitorPointer >>> 0) return fail(GLFW_API_UNAVAILABLE, 'Win32Web: full-screen windows (glfwCreateWindow with a monitor) are not implemented');
        const api = hints.get(GLFW_CLIENT_API), major = hints.get(GLFW_CONTEXT_VERSION_MAJOR), minor = hints.get(GLFW_CONTEXT_VERSION_MINOR);
        if (api === GLFW_OPENGL_API && (major > 3 || (major === 3 && minor > 3)))
            return fail(GLFW_VERSION_UNAVAILABLE, `Win32Web: OpenGL ${major}.${minor} is not available; WebGL2 provides OpenGL 3.3 core-profile entry points (opengl-host.mjs)`);
        if (api === GLFW_OPENGL_ES_API && major > 3) return fail(GLFW_VERSION_UNAVAILABLE, `Win32Web: OpenGL ES ${major}.${minor} is not available; WebGL2 is OpenGL ES 3.0`);
        if (api !== GLFW_NO_API && api !== GLFW_OPENGL_API && api !== GLFW_OPENGL_ES_API) return fail(GLFW_API_UNAVAILABLE, `Win32Web: client API 0x${api.toString(16)} is not available`);
        registerClass();
        const decorated = hints.get(GLFW_DECORATED);
        const style = WS_CLIPSIBLINGS | WS_CLIPCHILDREN | (decorated ? 0x00CF0000 /* WS_OVERLAPPEDWINDOW */ : WS_POPUP);
        const name = wideString(new TextDecoder().decode(new Uint8Array(memory.buffer, title >>> 0, Math.max(0, new Uint8Array(memory.buffer).indexOf(0, title >>> 0) - (title >>> 0)))));
        const hwnd = call('user32!CreateWindowExW', 0, className, name, style, 0, 0, width, height, 0, 0, 0, 0) >>> 0;
        if (!hwnd) return fail(0x10008 /* GLFW_PLATFORM_ERROR */, 'Win32Web: CreateWindowExW failed for a GLFW window');
        const pointer = alloc(16);
        const state = { pointer, hwnd, callbacks: {}, attributes: new Map(hints), shouldClose: 0, inputModes: new Map(), context: null };
        if (api !== GLFW_NO_API) {
            state.context = gl.createContext({ depth: hints.get(GLFW_DEPTH_BITS) > 0, stencil: hints.get(GLFW_STENCIL_BITS) > 0,
                antialias: hints.get(GLFW_SAMPLES) > 0, alpha: !!hints.get(GLFW_TRANSPARENT_FRAMEBUFFER) });
        }
        glfwWindows.set(pointer, state); byHwnd.set(hwnd, state);
        // A client area of the requested size (an undecorated window's is the whole window).
        if (decorated) setSize(state, width, height);
        if (hints.get(GLFW_VISIBLE)) call('user32!ShowWindow', hwnd, hints.get(GLFW_FOCUS_ON_SHOW) ? 5 : 8);
        layout(state);
        return pointer;
    }
    function setSize(state, width, height) {
        const g = geometry(state.hwnd);
        const extraW = g ? (g.outer[2] - g.outer[0]) - (g.client[2] - g.client[0]) : 0, extraH = g ? (g.outer[3] - g.outer[1]) - (g.client[3] - g.client[1]) : 0;
        call('user32!SetWindowPos', state.hwnd, 0, 0, 0, width + extraW, height + extraH, SWP_NOMOVE | SWP_NOZORDER | SWP_NOACTIVATE);
        layout(state);
    }

    // glfwGetProcAddress: the entry's function in the runtime's table, made once per name.
    const procAddresses = new Map(), missing = new Set();
    function procAddress(namePointer) {
        const name = gl.cString(namePointer);
        if (procAddresses.has(name)) return procAddresses.get(name);
        const entry = gl.exports.get(name);
        let index = 0;
        if (entry) index = tableFunction(entry.signature, entry.invoke);
        else missing.add(name);
        procAddresses.set(name, index);
        return index;
    }

    const setCallback = key => (state, window, callback) => { const s = windowOf(window), previous = s.callbacks[key] ?? 0; s.callbacks[key] = callback >>> 0; return previous; };
    const registry = {
        'glfw3!glfwInit': () => { writeVideoMode(); view().setUint32(monitorList, monitor, true); return 1; },
        'glfw3!glfwTerminate': () => { for (const s of [...glfwWindows.values()]) call('user32!DestroyWindow', s.hwnd); },
        'glfw3!glfwInitHint': () => {},
        'glfw3!glfwGetVersion': (state, major, minor, revision) => { writeInt(major, 3); writeInt(minor, 4); writeInt(revision, 0); },
        'glfw3!glfwGetVersionString': () => utf8String('3.4.0 Win32Web WebGL2'),
        'glfw3!glfwGetError': (state, description) => { const code = errorCode; if (description >>> 0) view().setUint32(description >>> 0, code ? errorText : 0, true); errorCode = 0; return code; },
        'glfw3!glfwSetErrorCallback': (state, callback) => { const previous = errorCallback; errorCallback = callback >>> 0; return previous; },
        'glfw3!glfwGetTime': () => performance.now() / 1000,
        'glfw3!glfwPollEvents': () => {},
        // monitors
        'glfw3!glfwGetPrimaryMonitor': () => monitor,
        'glfw3!glfwGetMonitors': (state, count) => { writeInt(count, 1); return monitorList; },
        'glfw3!glfwGetMonitorPos': (state, m, x, y) => { writeInt(x, 0); writeInt(y, 0); },
        'glfw3!glfwGetMonitorWorkarea': (state, m, x, y, w, h) => {
            const work = alloc(16); call('user32!SystemParametersInfoW', 0x30 /* SPI_GETWORKAREA */, 0, work, 0);
            const v = view(); writeInt(x, v.getInt32(work, true)); writeInt(y, v.getInt32(work + 4, true));
            writeInt(w, v.getInt32(work + 8, true) - v.getInt32(work, true)); writeInt(h, v.getInt32(work + 12, true) - v.getInt32(work + 4, true)); },
        'glfw3!glfwGetMonitorPhysicalSize': (state, m, w, h) => { writeInt(w, Math.round(display.width * 25.4 / display.dpi)); writeInt(h, Math.round(display.height * 25.4 / display.dpi)); },
        'glfw3!glfwGetMonitorContentScale': (state, m, x, y) => { writeFloat(x, display.dpi / 96); writeFloat(y, display.dpi / 96); },
        'glfw3!glfwGetMonitorName': () => monitorName,
        'glfw3!glfwGetVideoMode': () => videoMode,
        'glfw3!glfwGetVideoModes': (state, m, count) => { writeInt(count, 1); return videoMode; },
        'glfw3!glfwSetMonitorCallback': () => 0,
        // windows
        'glfw3!glfwDefaultWindowHints': () => { hints = defaults(); },
        'glfw3!glfwWindowHint': (state, hint, value) => { hints.set(hint >>> 0, value | 0); },
        'glfw3!glfwWindowHintString': () => {},
        'glfw3!glfwCreateWindow': (state, width, height, title, m, share) => createWindow(width, height, title, m, share),
        'glfw3!glfwDestroyWindow': (state, window) => { const s = windowOf(window); if (current === s.pointer) { current = 0; gl.makeCurrent(null); } call('user32!DestroyWindow', s.hwnd); },
        'glfw3!glfwGetWin32Window': (state, window) => windowOf(window).hwnd,
        'glfw3!glfwWindowShouldClose': (state, window) => windowOf(window).shouldClose,
        'glfw3!glfwSetWindowShouldClose': (state, window, value) => { windowOf(window).shouldClose = value; },
        'glfw3!glfwSetWindowTitle': (state, window, title) => { const s = windowOf(window); call('user32!SetWindowTextW', s.hwnd, wideString(gl.cString(title))); },
        'glfw3!glfwSetWindowIcon': () => {},
        'glfw3!glfwGetWindowPos': (state, window, x, y) => { const g = geometry(windowOf(window).hwnd); writeInt(x, g?.client[0] ?? 0); writeInt(y, g?.client[1] ?? 0); },
        'glfw3!glfwSetWindowPos': (state, window, x, y) => { const s = windowOf(window); call('user32!SetWindowPos', s.hwnd, 0, x, y, 0, 0, SWP_NOSIZE | SWP_NOZORDER | SWP_NOACTIVATE); layout(s); },
        'glfw3!glfwGetWindowSize': (state, window, w, h) => { const [cw, ch] = clientSize(windowOf(window)); writeInt(w, cw); writeInt(h, ch); },
        'glfw3!glfwSetWindowSize': (state, window, w, h) => setSize(windowOf(window), w, h),
        'glfw3!glfwSetWindowSizeLimits': (state, window, ...limits) => { windowOf(window).limits = limits; },
        'glfw3!glfwSetWindowAspectRatio': (state, window, n, d) => { windowOf(window).aspect = [n, d]; },
        'glfw3!glfwGetFramebufferSize': (state, window, w, h) => { const [cw, ch] = clientSize(windowOf(window)); writeInt(w, cw); writeInt(h, ch); },
        'glfw3!glfwGetWindowFrameSize': (state, window, l, t, r, b) => { const g = geometry(windowOf(window).hwnd);
            writeInt(l, g ? g.client[0] - g.outer[0] : 0); writeInt(t, g ? g.client[1] - g.outer[1] : 0); writeInt(r, g ? g.outer[2] - g.client[2] : 0); writeInt(b, g ? g.outer[3] - g.client[3] : 0); },
        'glfw3!glfwGetWindowContentScale': (state, window, x, y) => { writeFloat(x, display.dpi / 96); writeFloat(y, display.dpi / 96); },
        'glfw3!glfwShowWindow': (state, window) => { const s = windowOf(window); call('user32!ShowWindow', s.hwnd, 8 /* SW_SHOWNA */); layout(s); },
        'glfw3!glfwHideWindow': (state, window) => { const s = windowOf(window); call('user32!ShowWindow', s.hwnd, 0); layout(s); },
        'glfw3!glfwFocusWindow': (state, window) => { call('user32!SetFocus', windowOf(window).hwnd); },
        'glfw3!glfwGetWindowMonitor': () => 0,
        'glfw3!glfwGetWindowAttrib': (state, window, attribute) => {
            const s = windowOf(window);
            switch (attribute) {
                case GLFW_VISIBLE: return windows.isWindowVisible(s.hwnd) ? 1 : 0;
                case GLFW_FOCUSED: return (call('user32!GetFocus') >>> 0) === s.hwnd ? 1 : 0;
                case GLFW_ICONIFIED: case GLFW_MAXIMIZED: case GLFW_HOVERED: return 0;
                default: return s.attributes.get(attribute >>> 0) ?? 0;
            }
        },
        'glfw3!glfwSetWindowAttrib': (state, window, attribute, value) => { windowOf(window).attributes.set(attribute >>> 0, value); },
        'glfw3!glfwSetInputMode': (state, window, mode, value) => { windowOf(window).inputModes.set(mode >>> 0, value); },
        'glfw3!glfwGetInputMode': (state, window, mode) => windowOf(window).inputModes.get(mode >>> 0) ?? 0,
        'glfw3!glfwRawMouseMotionSupported': () => 0,
        'glfw3!glfwGetCursorPos': (state, window, x, y) => {
            const point = alloc(8); call('user32!GetCursorPos', point); call('user32!ScreenToClient', windowOf(window).hwnd, point);
            const v = view(); if (x >>> 0) v.setFloat64(x >>> 0, v.getInt32(point, true), true); if (y >>> 0) v.setFloat64(y >>> 0, v.getInt32(point + 4, true), true); },
        'glfw3!glfwSetWindowPosCallback': setCallback('position'),
        'glfw3!glfwSetWindowSizeCallback': setCallback('size'),
        'glfw3!glfwSetFramebufferSizeCallback': setCallback('framebufferSize'),
        'glfw3!glfwSetWindowCloseCallback': setCallback('close'),
        'glfw3!glfwSetWindowRefreshCallback': setCallback('refresh'),
        'glfw3!glfwSetWindowFocusCallback': setCallback('focus'),
        'glfw3!glfwSetWindowIconifyCallback': setCallback('iconify'),
        'glfw3!glfwSetWindowMaximizeCallback': setCallback('maximize'),
        'glfw3!glfwSetWindowContentScaleCallback': setCallback('contentScale'),
        // Input callbacks are kept; the window gets no input of its own while disabled (GLControl's child).
        'glfw3!glfwSetKeyCallback': setCallback('key'),
        'glfw3!glfwSetCharCallback': setCallback('char'),
        'glfw3!glfwSetMouseButtonCallback': setCallback('mouseButton'),
        'glfw3!glfwSetCursorPosCallback': setCallback('cursorPos'),
        'glfw3!glfwSetCursorEnterCallback': setCallback('cursorEnter'),
        'glfw3!glfwSetScrollCallback': setCallback('scroll'),
        'glfw3!glfwSetDropCallback': setCallback('drop'),
        'glfw3!glfwSetJoystickCallback': () => 0,
        'glfw3!glfwJoystickPresent': () => 0,
        // contexts
        'glfw3!glfwMakeContextCurrent': (state, window) => {
            if (!(window >>> 0)) { current = 0; gl.makeCurrent(null); return; }
            const s = windowOf(window);
            if (!s.context) { fail(GLFW_NO_WINDOW_CONTEXT, 'glfwMakeContextCurrent: the window has no context'); return; }
            current = s.pointer; gl.makeCurrent(s.context);
        },
        'glfw3!glfwGetCurrentContext': () => current,
        'glfw3!glfwSwapBuffers': (state, window) => { const s = windowOf(window); if (!s.context) return fail(GLFW_NO_WINDOW_CONTEXT, 'glfwSwapBuffers: the window has no context'); gl.swap(s.context); layout(s); },
        // The browser presents at the display's refresh, whatever the interval (0 included): a frame swapped
        // twice before the page composites shows only the second, as with a compositor's vsync.
        'glfw3!glfwSwapInterval': (state, interval) => { if (current) windowOf(current).context.swapInterval = interval; },
        'glfw3!glfwExtensionSupported': () => 0,
        'glfw3!glfwGetProcAddress': (state, name) => procAddress(name),
    };
    return { registry, missing, layoutAll: () => { for (const s of glfwWindows.values()) layout(s); } };
}
