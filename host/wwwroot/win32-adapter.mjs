// Adapter: Win32Web's Win32 hosts (win32web/win32-host in this repo, published as ./win32-host/) behind the
// generated C stubs' globalThis.win32Host.call(module, entry, args) on .NET's browser-wasm runtime.
//
// Two host shapes exist (inherited from StandardWasm, where these hosts started):
//  - the native registry, keyed "<dll without .dll, lower case>!<Entry>", each f(state, ...args)
//    (kernel32, user32 basics, gdi32, gdiplus, uxtheme, ole32...);
//  - win32-host (window manager: classes, windows, messages, paint), camelCase f(...args).
// Pointers are addresses in the .NET runtime's linear memory, which both hosts read through
// `memory.buffer`. Managed callbacks (WNDPROCs) arrive as wasm table indices: the dynamic-library
// host is extended to call those through the runtime's table.
const base = './win32-host/';
const { createWindowState } = await import(base + 'window-state.mjs');
const { createPlatformServices } = await import(base + 'platform-services.mjs');
const { createUser32Registry } = await import(base + 'user32-host.mjs');
const { createWindowClassQueries } = await import(base + 'window-class-queries.mjs');
const { createGdiHost } = await import(base + 'gdi-host.mjs');
const { createGdiPalettes } = await import(base + 'gdi-palettes.mjs');
const { createUxThemeHost } = await import(base + 'uxtheme-host.mjs');
const { createGdiplusHost } = await import(base + 'gdiplus-host.mjs');
const { createGdiplusCodecs } = await import(base + 'gdiplus-codecs.mjs');
const { createGdiplusPathGradient } = await import(base + 'gdiplus-pathgradient.mjs');
const { createGdiplusHatch } = await import(base + 'gdiplus-hatch.mjs');
const { createWindowSubclasses } = await import(base + 'window-subclass.mjs');
const { createGdiplusFonts } = await import(base + 'gdiplus-fonts.mjs');
const { createGdiplusText } = await import(base + 'gdiplus-text.mjs');
const { createIconHost } = await import(base + 'icon-host.mjs');
const { createImageListHost } = await import(base + 'imagelist-host.mjs');
const { createVersionHost } = await import(base + 'version-host.mjs');
const { createPictureHost } = await import(base + 'picture-host.mjs');
const { useIconImages } = await import(base + 'window-cursor.mjs');
const { createMemoryStreams } = await import(base + 'memory-streams.mjs');
const { createPresenterSource } = await import(base + 'presenter.mjs');
const { createLayeredWindows } = await import(base + 'window-layered.mjs');
const { createDwmHost } = await import(base + 'dwm-host.mjs');
const { createWindowHooks } = await import(base + 'window-hooks.mjs');
const { createWindowRegions } = await import(base + 'window-region.mjs');
const { createWindowManagerAdapter } = await import(base + 'window-adapter.mjs');
const { createPresenterView } = await import(base + 'presenter-page.mjs');
const { attachMouseInput } = await import(base + 'mouse-input.mjs');
const { attachKeyboardInput } = await import(base + 'keyboard-input.mjs');
const { applyWindowStates } = await import(base + 'window-states.mjs');
const { createTaskbar } = await import(base + 'taskbar.mjs');
const { createScrollApi } = await import(base + 'scroll-api.mjs');
const { applyWindowScrollBars } = await import(base + 'window-scrollbars.mjs');
const { mouseState } = await import(base + 'mouse-input.mjs');
const { threadMessageQueue } = await import(base + 'window-messages.mjs');
const { createDynamicLibraryHost } = await import(base + 'dynamic-library-host.mjs');
const { createWin32Host, win32ImportNames } = await import(base + 'win32-host.mjs');
const { windowsScalars, windowsClock, normalizeDll } = await import(base + 'native-imports.mjs');
const { registerDesktopKernel32 } = await import(base + 'desktop-kernel32.mjs');
const { registerDesktopSystemModules, desktopSystemModules } = await import(base + 'desktop-system-modules.mjs');
const { applyHostExtras } = await import('./win32-host-extras.mjs');
const { resolveDisplay, processView, taskbarHeightFor } = await import('./win32-display.mjs');
const { isProcessDpiAware } = await import(base + 'dpi-awareness.mjs');
const { createOpenGLHost } = await import(base + 'opengl-host.mjs');
const { createGlfwHost } = await import(base + 'glfw-host.mjs');
const { registerBareNameEntries } = await import(base + 'user32-bare-names.mjs');

// desktop: the page element the app's windows appear in. display: { width, height, dpi, style }, the
// virtual display the app runs on (win32-display.mjs; every field has a default). shell: the page
// shell's entries the taskbar offers ({ onConsole, onDisplaySettings }, both optional).
export function createWin32Bridge({ log, desktop, display: displayOptions, shell = {} } = {}) {
    const display = resolveDisplay(displayOptions);
    const rt = globalThis.win32Runtime;
    if (!rt) throw Error('win32Runtime was not published (native/win32runtime.c)');
    // The hosts read memory.buffer and reserve space with memory.grow(pages). Give them the runtime's
    // memory with grow() backed by the runtime's allocator (page-aligned blocks), so emscripten's heap
    // views and allocator stay consistent. grow() returns the first page index, as WebAssembly's does.
    // It inherits WebAssembly.Memory.prototype (hosts check `instanceof WebAssembly.Memory`); its own
    // buffer and grow shadow the prototype's, which only work on a real Memory.
    const memory = Object.create(WebAssembly.Memory.prototype, {
        buffer: { get: () => rt.memory.buffer },
        grow: {
            value: pages => {
                const address = rt.allocPages(pages);
                if (!address) throw new RangeError('win32 bridge: out of memory allocating ' + pages + ' pages');
                return address / 65536;
            },
        },
    });
    const errors = { system: 0, pinvoke: 0, memory };
    // Set once the presenter exists: UpdateLayeredWindow content replacements (window-layered.mjs).
    const layeredHooks = { onContent: () => {} };
    const windows = createWindowState();

    // Managed callbacks: wasm table indices from the .NET runtime.
    const libraries = createDynamicLibraryHost(errors);
    const hostHasTarget = libraries.hasTarget, hostInvoke = libraries.invoke;
    const managed = token => { const t = token >>> 0; return t !== 0 && t < rt.table.length && typeof rt.table.get(t) === 'function'; };
    libraries.hasTarget = (token, signature) => hostHasTarget(token, signature) || managed(token);
    libraries.invoke = (token, signature, ...args) => {
        if (hostHasTarget(token, signature)) return hostInvoke(token, signature, ...args);
        // Win32Web (performance): one table read checks and calls the managed target.
        const t = token >>> 0, target = t !== 0 && t < rt.table.length ? rt.table.get(t) : null;
        if (typeof target !== 'function') throw Error('win32 bridge: call through unknown function pointer 0x' + t.toString(16));
        return target(...args);
    };

    // Host exports reached through GetProcAddress: StandardWasm returns a host token, but .NET calls
    // a function pointer with call_indirect into its table. Remember each registered export's
    // signature, and give a returned token a real table slot: a one-function wasm module that
    // imports the host function with the export's exact wasm type and exports it again.
    const exportSignatures = new Map();      // "library!Entry" (library lower case) -> signature
    const hostRegisterLibrary = libraries.registerLibrary;
    libraries.registerLibrary = (name, entries, ...rest) => {
        for (const [entry, info] of entries) exportSignatures.set(name.toLowerCase() + '!' + entry, info.signature);
        return hostRegisterLibrary(name, entries, ...rest);
    };
    const slots = new Map();                 // host token -> table index
    const wasmType = t => /^(?:i|u|p)64$/.test(t) ? 0x7e : t === 'f32' ? 0x7d : t === 'f64' ? 0x7c : 0x7f;
    // JavaScript frames between the app's wasm and the browser: a host call (call() below, a function-table
    // thunk) is one while it runs, and app code it calls (a window procedure, a callback) runs above it.
    // JSPI cannot suspend through them, so a wait (the swap barrier) is only taken at depth 0.
    let hostDepth = 0;
    function thunk(signature, hostCall) {
        const call = (...args) => { hostDepth++; try { return hostCall(...args); } finally { hostDepth--; } };
        const m = /^[a-z]+:(\w+)\(([^)]*)\)$/.exec(signature);
        if (!m) throw Error('win32 bridge: unparsed signature ' + signature);
        const params = m[2] ? m[2].split(',').map(wasmType) : [];
        const results = m[1] === 'void' ? [] : [wasmType(m[1])];
        const type = [0x60, params.length, ...params, results.length, ...results];
        const section = (id, bytes) => [id, bytes.length, ...bytes];
        const bytes = new Uint8Array([0, 0x61, 0x73, 0x6d, 1, 0, 0, 0,
            ...section(1, [1, ...type]),
            ...section(2, [1, 1, 0x65, 1, 0x66, 0, 0]),        // import "e"."f" : type 0
            ...section(7, [1, 1, 0x66, 0, 0])]);                // export "f" = func 0
        const instance = new WebAssembly.Instance(new WebAssembly.Module(bytes), { e: { f: call } });
        const index = rt.table.grow(1);
        rt.table.set(index, instance.exports.f);
        return index;
    }
    const decodeAnsi = address => { const heap = new Uint8Array(memory.buffer); let s = '', i = address >>> 0; while (heap[i]) s += String.fromCharCode(heap[i++]); return s; };

    // As a StandardWasm desktop launch does: kernel32 resident, comctl32 and uxtheme loadable.
    registerDesktopKernel32(libraries, 'C:\\StandardWasm\\Temp\\');
    registerDesktopSystemModules(libraries);

    const registry = { ...windowsScalars, ...windowsClock,
        ...createPlatformServices({ windows, callFunction: (pointer, signature, ...args) => libraries.invoke(pointer >>> 0, signature, ...args),
            functionPointer: thunk }) };
    Object.assign(registry, createUser32Registry(windows, {}));
    Object.assign(registry, createWindowClassQueries(windows));
    windows.useMemory(memory);
    // The screen's device capabilities as this process sees them (DPI virtualization until it is aware).
    const screen = processView(display, () => isProcessDpiAware(windows));
    windows.useDisplayCapabilities(screen.capabilities);
    const gdi = createGdiHost({ displayCapabilities: screen.capabilities, extensions: [createGdiPalettes] });
    Object.assign(registry, gdi.registry);
    windows.useGdi(gdi);
    // Style: visual styles on (the Windows 11 theme snapshot) or off (IsAppThemed FALSE: classic controls).
    Object.assign(registry, createUxThemeHost({ gdi, appThemed: display.style === 'windows11', dpi: 96, windows }).registry);
    // A DPI-aware process on a display above or below 96 DPI gets its themes at the display's DPI, as
    // Windows opens them for the process DPI; an unaware one keeps 96 (it is stretched as a whole).
    const openThemeData = registry['uxtheme!OpenThemeData'];
    registry['uxtheme!OpenThemeData'] = (state, hwnd, classList) =>
        isProcessDpiAware(windows) && display.dpi !== 96
            ? registry['uxtheme!OpenThemeDataForDpi'](state, hwnd, classList, display.dpi)
            : openThemeData(state, hwnd, classList);
    // Presenting: each visible top-level window's surface goes to a canvas in `desktop` (StandardWasm's
    // presenter, decision 0128). EndPaint and ReleaseDC are the paint completion points. The app runs on
    // the page's thread here, so the presenter's messages go straight to the view.
    let presenterView = null;
    let glfw = null;
    if (desktop) {
        // The screen at its logical size (width * 96 / dpi CSS pixels). A window surface is in device
        // pixels for a DPI-aware process (dpi / 96 of them per CSS pixel) and in 96-DPI pixels for an
        // unaware one (one per CSS pixel; the browser stretches it, like Windows' DPI virtualization).
        desktop.style.width = display.width * 96 / display.dpi + 'px';
        desktop.style.height = display.height * 96 / display.dpi + 'px';
        desktop.dataset.win32Display = `${display.width}x${display.height}@${display.dpi} ${display.style}`;
        const view = presenterView = createPresenterView(desktop, { ratio: () => isProcessDpiAware(windows) ? display.dpi / 96 : 1 });
        const presenter = createPresenterSource({ adapter: createWindowManagerAdapter(windows), post: message => view.handle(message) });
        // Released surfaces are sent once per animation frame, not on every ReleaseDC/EndPaint: one
        // resize step paints the form and each control, and each paint used to send the whole window.
        let flushPending = false;
        const released = surface => {
            presenter.surfaceReleased(surface);
            if (flushPending) return;
            flushPending = true;
            // An OpenGL window's canvas follows its window when a parent moved or resized it (glfw-host.mjs).
            requestAnimationFrame(() => { flushPending = false; presenter.flush(); glfw?.layoutAll(); });
        };
        gdi.onWindowDCReleased(released);
        // An UpdateLayeredWindow content replacement is presented like a released window DC.
        layeredHooks.onContent = released;
        // Input: the desktop's pointer, wheel and keyboard events become the app's raw input (StandardWasm's
        // mouse-input.mjs / keyboard-input.mjs), in the same coordinates the presenter draws in. The desktop
        // takes keyboard focus when clicked. Input the hosts cannot express yet is reported, not dropped.
        const reportInput = error => log?.('INPUT ' + (error?.message ?? error));
        desktop.tabIndex = 0;
        desktop.style.outline = 'none'; // the windows show focus themselves
        desktop.addEventListener('pointerdown', () => desktop.focus());
        // The page may scale the whole screen to fit the browser (a CSS transform on the desktop,
        // host-shell.mjs); pointer offsets are then in scaled CSS pixels, so divide that scale out.
        const fitScale = () => desktop.getBoundingClientRect().width / desktop.offsetWidth || 1;
        attachMouseInput(desktop, windows, { scale: () => (isProcessDpiAware(windows) ? display.dpi / 96 : 1) / fitScale(), onUnsupported: reportInput });
        // The text area that takes composed text sits in the desktop's own (untransformed) CSS pixels.
        attachKeyboardInput(desktop, windows, reportInput, { scale: () => isProcessDpiAware(windows) ? display.dpi / 96 : 1 });
    }
    // Icons (LoadIconW, CreateIconFromResourceEx...) and memory streams. No module images yet: an
    // hInstance-relative icon lookup fails with the host's named error.
    const icons = createIconHost({ gdi, moduleImage: () => undefined });
    useIconImages(windows, icons.iconImage);
    Object.assign(registry, icons.registry);
    // comctl32's image lists (ImageList, and controls drawing from one), over the GDI and icon hosts.
    Object.assign(registry, createImageListHost({ gdi, iconImage: icons.iconImage }).registry);
    // version.dll's version resources (FileVersionInfo), recorded from the System32 modules the hosts load by name.
    Object.assign(registry, createVersionHost({ memory: () => memory }));
    Object.assign(registry, createMemoryStreams().registry);
    // GDI+ on the same GDI host, with stage 74's extensions. Guest callbacks: GDI+ calls a managed COM
    // object's vtable (the IStream ComWrappers makes for Bitmap(Stream) / Image.FromStream). A vtable entry
    // is a function-table index ([UnmanagedCallersOnly] thunk), called with the object as its first argument.
    // GdipCreateFromHWND draws through the window's DC (GetDC, released with the Graphics).
    const callbacks = {
        int64Arguments: true,
        callVtable(heap, object, slot, args) {
            const view = new DataView(heap.buffer);
            const vtable = view.getUint32(object >>> 0, true);
            const target = view.getUint32(vtable + slot * 4, true);
            if (!managed(target)) throw Error('win32 bridge: COM object 0x' + (object >>> 0).toString(16) + ' has no function at vtable slot ' + slot);
            return rt.table.get(target)(object, ...args);
        },
    };
    const windowDC = hwnd => { const hdc = win32.getDC(hwnd); return { hdc, release: () => win32.releaseDC(hwnd, hdc) }; };
    Object.assign(registry, createGdiplusHost({ gdi, iconImage: icons.iconImage, createIcon: icons.createIcon, windowDC, callbacks,
        extensions: [createGdiplusCodecs, createGdiplusFonts, createGdiplusText, createGdiplusPathGradient, createGdiplusHatch] }).registry);
    // Layered windows (WS_EX_LAYERED): SetLayeredWindowAttributes' alpha and colour key, applied by the presenter.
    // Window hooks (WH_SHELL for this thread): the hook procedures are the app's functions in the runtime's table.
    let hookScratch = 0;
    Object.assign(registry, createWindowHooks(windows, { memory, scratch: () => hookScratch ||= rt.allocPages(1),
        invoke: (proc, code, wParam, lParam) => libraries.invoke(proc, 'stdcall:i32(i32,u32,i32)', code, wParam, lParam) }));
    // comctl32 window subclasses (SetWindowSubclass): a master window procedure, a table function, walks a window's
    // subclass procedures; the win32 host's GWLP_WNDPROC (which binds a procedure) swaps it in and out.
    Object.assign(registry, createWindowSubclasses(windows, {
        windowProcedure: hwnd => win32.getWindowLongPtrW(hwnd, -4),
        setWindowProcedure: (hwnd, token) => win32.setWindowLongPtrW(hwnd, -4, token),
        makeProcedure: fn => thunk('stdcall:i32(p32,u32,u32,i32)', fn),
        callProcedure: (token, hwnd, message, wParam, lParam) => libraries.invoke(token, 'stdcall:i32(p32,u32,u32,i32)', hwnd, message, wParam, lParam),
        callSubclass: (proc, hwnd, message, wParam, lParam, id, ref) =>
            libraries.invoke(proc, 'stdcall:i32(p32,u32,u32,i32,u32,u32)', hwnd, message, wParam, lParam, id, ref) }));
    // Window regions (SetWindowRgn): the presenter clips a window to its region, and the mouse passes outside it.
    Object.assign(registry, createWindowRegions(windows, { gdi, registry }));
    // dwmapi: composition, cloaking and the frame attributes at their defaults (dwm-host.mjs).
    Object.assign(registry, createDwmHost(windows, memory));
    Object.assign(registry, createLayeredWindows(windows, memory, { gdi, registry, onContent: content => layeredHooks.onContent(content) }));
    // Win32Web: entry points .NET 12 WinForms reaches that the StandardWasm hosts don't implement yet.
    applyHostExtras(registry, memory, { display, windows });
    // Win32Web: PostMessageA, which an ANSI DllImport of the bare name PostMessage binds to (DevExpress posts WM_SYSCOMMAND
    // and WM_NULL so). It posts as PostMessageW does, except that Windows converts a posted character message's
    // (WM_CHAR, WM_DEADCHAR, WM_SYSCHAR, WM_SYSDEADCHAR, WM_IME_CHAR) code-page character to UTF-16 for a Unicode window:
    // the same value for ASCII, and a named error above it, where the code page decides.
    if (!registry["user32!PostMessageA"]) registry["user32!PostMessageA"] = (_state, hwnd, message, wParam, lParam) => {
        if ([0x0102, 0x0103, 0x0106, 0x0107, 0x0286].includes(message >>> 0) && (wParam >>> 0) > 0x7f)
            throw Error("Win32Web: user32!PostMessageA of character message 0x" + (message >>> 0).toString(16) +
                " with code-page character 0x" + (wParam >>> 0).toString(16) + " (converted to UTF-16 on Windows) is not implemented");
        return win32.postMessageW(hwnd, message, wParam, lParam);
    };
    // A window's own scroll bars (WS_VSCROLL/WS_HSCROLL), with the host helpers their painter needs.
    let barScratch = 0;
    const helpers = {
        call: (name, ...args) => registry[name](errors, ...args),
        withFrame: body => body(barScratch ||= rt.allocPages(1)),
        writeString: (at, text) => { const v = new DataView(memory.buffer); for (let i = 0; i < text.length; i++) v.setUint16(at + 2 * i, text.charCodeAt(i), true); v.setUint16(at + 2 * text.length, 0, true); return at; },
        writeRect: (at, rect) => { const v = new DataView(memory.buffer); rect.forEach((x, i) => v.setInt32(at + 4 * i, x, true)); return at; },
    };
    const windowBars = applyWindowScrollBars(registry, memory, windows, { gdi, mouse: mouseState(windows),
        systemMetric: index => registry['user32!GetSystemMetrics'](errors, index), ...helpers });
    Object.assign(registry, createScrollApi(windows, windowBars));
    // The taskbar (win32-host/src/taskbar.mjs), in the style's look, along the bottom of the screen, part of
    // it: the work area the app sees (screen.workArea: GetMonitorInfoW rcWork, SPI_GETWORKAREA, the
    // maximized rectangle) ends above it. Its buttons post WM_SYSCOMMAND SC_RESTORE / SC_MINIMIZE or
    // activate through the window manager. Icons: the window class's icon (GCLP_HICON), if it has one.
    const taskbar = desktop && display.taskbar ? createTaskbar({
        desktop, windows, height: taskbarHeightFor(display), theme: display.style,
        post: (hwnd, message, wParam, lParam) => threadMessageQueue(windows).post(hwnd, message, wParam, lParam),
        iconFor: hwnd => {
            const saved = errors.system;
            try { const icon = registry['user32!GetClassLongW']?.(errors, hwnd, -14); return icon ? icons.iconImage(icon) : undefined; }
            catch { return undefined; } finally { errors.system = saved; }
        },
        onConsole: shell.onConsole, onDisplaySettings: shell.onDisplaySettings,
    }) : null;
    // Maximized and minimized windows (win32-host/src/window-states.mjs), maximized into the work area.
    const windowStates = applyWindowStates(registry, memory, windows, {
        screenSize: screen.screenSize,
        workArea: screen.workArea,
        metric: index => registry['user32!GetSystemMetrics'](errors, index),
        onChange: () => taskbar?.refresh(),
    });

    // user32.dll's exports through GetProcAddress are the same functions its P/Invokes reach, as on
    // Windows: WinForms takes DefWindowProcW's address as every window's default procedure. (Without
    // this, win32-host registers a creation-only default procedure for GetProcAddress.)
    libraries.registerLibrary('user32.dll', new Map([['DefWindowProcW', {
        signature: 'stdcall:i32(p32,u32,u32,i32)',
        invoke: (hwnd, message, wParam, lParam) => registry['user32!DefWindowProcW'](errors, hwnd, message, wParam, lParam),
    }]]), true);
    const win32 = createWin32Host(memory, 'C:\\StandardWasm\\App\\App.exe', [], windows, errors, libraries,
        undefined, undefined, true, screen.capabilities, undefined, gdi);
    // CreateWindowExW with WS_MAXIMIZE (a Form with WindowState = Maximized) creates the window maximized.
    win32.createWindowExW = windowStates.wrapCreateWindow(win32.createWindowExW.bind(win32), errors);
    win32.useNativeRegistry?.(registry);
    // Files the app wrote with System.IO live in the runtime's filesystem (CreateActCtxW reads one).
    win32.useRuntimeFiles({ read: path => rt.readFile(path) });
    // GetDeviceCaps: the GDI host knows every DC (window DCs are GDI DCs too); the window-DC binding
    // answers 0 for memory DCs and display DCs from CreateDCW.
    win32.getDeviceCaps = (hdc, index) => registry['gdi32!GetDeviceCaps'](errors, hdc, index);

    // EnumThreadWindows: the host binding takes StandardWasm's compiled callback (a table slot plus its
    // compiled entry, decision 0098); here the WNDENUMPROC is a function in the runtime's table. Windows
    // top to bottom; a callback returning FALSE stops the enumeration and the call returns FALSE.
    win32.enumThreadWindows = (thread, callback, lParam) => {
        const procedure = callback >>> 0;
        if (!managed(procedure)) throw Error('win32 bridge: EnumThreadWindows callback 0x' + procedure.toString(16) + ' is not a function');
        const next = windows.openThreadWindows(thread);
        for (let window = next(); window !== 0; window = next())
            if ((rt.table.get(procedure)(window, lParam) | 0) === 0) return 0;
        return 1;
    };
    // EnumDisplayMonitors(hdc, lprcClip, MONITORENUMPROC, lParam): the one monitor (GetMonitorInfoW's),
    // whose rectangle is passed in memory; with a clip rectangle, only if it meets the monitor. An HDC
    // (monitors intersecting a DC's visible region) is not implemented. The callback is a function in the
    // runtime's table; FALSE from it stops the enumeration (the call still succeeds).
    let monitorRect = 0;
    registry['user32!EnumDisplayMonitors'] = (state, hdc, clip, callback, lParam) => {
        if ((hdc >>> 0) !== 0) throw Error('Win32Web: EnumDisplayMonitors with an HDC is not implemented');
        const procedure = callback >>> 0;
        if (!managed(procedure)) throw Error('win32 bridge: EnumDisplayMonitors callback 0x' + procedure.toString(16) + ' is not a function');
        const monitor = registry['user32!MonitorFromPoint'](state, 0, 0, 1);
        monitorRect ||= rt.allocPages(1);
        const view = new DataView(memory.buffer);
        const [width, height] = [screen.screenSize(0), screen.screenSize(1)];
        if ((clip >>> 0) !== 0) {
            const [l, t, r, b] = [0, 4, 8, 12].map(o => view.getInt32((clip >>> 0) + o, true));
            if (!(l < width && r > 0 && t < height && b > 0 && r > l && b > t)) return 1;
            [Math.max(l, 0), Math.max(t, 0), Math.min(r, width), Math.min(b, height)].forEach((v, i) => view.setInt32(monitorRect + 4 * i, v, true));
        } else [0, 0, width, height].forEach((v, i) => view.setInt32(monitorRect + 4 * i, v, true));
        rt.table.get(procedure)(monitor, 0, monitorRect, lParam);
        return 1;
    };

    // The launch's System32: the browser runtime's paths are Unix-style, so the System32 modules the hosts provide
    // (desktop-system-modules.mjs) are placeholder files in /Windows/System32 of the runtime's filesystem, where
    // .NET can find them (FileVersionInfo checks File.Exists first); their version resources come from
    // version-host.mjs. Windows reports C:\Windows\SYSTEM32\<name>, which no browser path can name.
    const systemDirectory = '/Windows/System32';
    for (const name of desktopSystemModules) rt.writeFile(systemDirectory + '/' + name, new Uint8Array(0));
    // GetModuleFileNameW for the modules LoadLibraryExW loaded: a System32 module's path in the launch's System32 (RichTextBox
    // reads msftedit.dll's version from it). Truncation follows Windows: nSize characters, NUL-terminated,
    // ERROR_INSUFFICIENT_BUFFER. NULL (the executable's path) is not implemented.
    registry['kernel32!GetModuleFileNameW'] = (state, module, buffer, size) => {
        if (!(module >>> 0)) throw Error("StandardWasm kernel32!GetModuleFileNameW: the executable's path (NULL module) is not implemented");
        const name = libraries.moduleName(module);
        if (!name) { state.system = 126; return 0; } // ERROR_MOD_NOT_FOUND
        const path = systemDirectory + '/' + name, capacity = size >>> 0;
        if (!capacity) { state.system = 122; return 0; }
        const count = Math.min(path.length, capacity - 1), view = new DataView(memory.buffer);
        for (let i = 0; i < count; i++) view.setUint16((buffer >>> 0) + 2 * i, path.charCodeAt(i), true);
        view.setUint16((buffer >>> 0) + 2 * count, 0, true);
        if (count < path.length) { state.system = 122; return capacity; }
        return count;
    };

    // GetProcAddress: a host token becomes a table slot with the export's own signature.
    const moduleNames = new Map();          // module handle -> library name, from GetModuleHandleW/LoadLibraryExW
    const hostGetProcAddress = win32.getProcAddress;
    win32.getProcAddress = (module, name, ...rest) => {
        const token = hostGetProcAddress(module, name, ...rest);
        if (!token) return token;
        if (slots.has(token)) return slots.get(token);
        const entry = (name >>> 0) < 0x10000 ? '#' + name : decodeAnsi(name);
        const signature = [...exportSignatures].find(([key]) => key.endsWith('!' + entry))?.[1];
        if (!signature) throw Error(`win32 bridge: no signature for GetProcAddress export ${entry}`);
        const index = thunk(signature, (...args) => libraries.invoke(token, signature, ...args));
        slots.set(token, index);
        log?.(`GetProcAddress ${entry} -> table slot ${index} (${signature})`);
        return index;
    };

    // Host-made COM objects (oleaut32's OLE picture) live in guest memory: a bump allocator over runtime pages
    // for their small blocks, and guest function pointers (thunks) for their vtables.
    let guestHeapAt = 0, guestHeapEnd = 0;
    const allocateGuest = bytes => {
        const size = (bytes + 7) & ~7;
        if (size > 0x8000) return rt.allocPages(Math.ceil(size / 0x10000));
        if (guestHeapAt + size > guestHeapEnd) { guestHeapAt = rt.allocPages(1); guestHeapEnd = guestHeapAt + 0x10000; }
        const at = guestHeapAt;
        guestHeapAt += size;
        return at;
    };
    Object.assign(registry, createPictureHost({ memory: () => memory, allocate: allocateGuest, makeFunction: thunk,
        callFunction: (pointer, signature, ...args) => libraries.invoke(pointer >>> 0, signature, ...args), registry }));
    // OpenGL on WebGL2 (opengl-host.mjs) and glfw3.dll over it (glfw-host.mjs): OpenTK's GLControl and
    // any app that makes a GLFW window. GL entry points are functions in the runtime's table that call
    // WebGL2 directly, not host calls through the stubs. The bare-name user32 entries are how Windows
    // libraries such as OpenTK import SetWindowLong (user32-bare-names.mjs).
    registerBareNameEntries(registry);
    const hostCall = (key, ...args) => {
        const [module, entry] = key.split('!');
        const f = resolve(module, entry);
        if (!f) throw Error(`win32Host: ${key} is not implemented`);
        errors.system = 0;
        return f(...args);
    };
    const gl = createOpenGLHost({ memory, log, scale: () => isProcessDpiAware(windows) ? display.dpi / 96 : 1 });
    glfw = createGlfwHost({ memory, gl, call: hostCall, windows, display, log,
        elementOf: hwnd => presenterView?.windows.get(hwnd)?.element,
        tableFunction: (signature, fn) => thunk(signature, fn),
        callFunction: (pointer, ...args) => {
            if (!managed(pointer)) throw Error('win32 bridge: call through unknown function pointer 0x' + (pointer >>> 0).toString(16));
            return rt.table.get(pointer >>> 0)(...args);
        },
        registerProcedure: invoke => {
            libraries.registerLibrary('win32web-glfw.dll', new Map([['GLFWWindowProcedure', { signature: 'stdcall:i32(p32,u32,u32,i32)', invoke }]]), true);
            return libraries.getProcAddress(libraries.getModuleHandle('win32web-glfw.dll'), 'GLFWWindowProcedure');
        } });
    Object.assign(registry, glfw.registry);
    // Frame rates of every OpenGL context, every two seconds while there is one (opengl-host.mjs stats()).
    let lastStats = null, lastStatsTime = performance.now();
    setInterval(() => {
        const stats = gl.stats(), now = performance.now(), seconds = (now - lastStatsTime) / 1000;
        if (stats.length && lastStats) stats.forEach((s, i) => {
            const before = lastStats[i] ?? { frames: 0, presented: 0 };
            log?.(`[gl] context ${i}: ${s.width}x${s.height}, ${((s.presented - before.presented) / seconds).toFixed(1)} fps presented, ${((s.frames - before.frames) / seconds).toFixed(1)} swaps/s, ${s.callsPerFrame} GL calls/frame`);
        });
        lastStats = stats; lastStatsTime = now;
    }, 2000);

    const camel = entry => entry[0].toLowerCase() + entry.slice(1);
    const seen = new Map();
    function resolve(module, entry) {
        const key = normalizeDll(module) + '!' + entry;
        let f = seen.get(key);
        if (f !== undefined) return f;
        const name = camel(entry);
        if (win32ImportNames.has(name) && typeof win32[name] === 'function') f = (...args) => win32[name](...args);
        else if (Object.hasOwn(registry, key)) f = (...args) => registry[key](errors, ...args);
        else f = null;
        seen.set(key, f);
        return f;
    }

    const missing = new Map();
    // probe: for a DllImport without ExactSpelling, the export names .NET on Windows tries, in order
    // (Unicode/Auto: EntryW, Entry; Ansi: Entry, EntryA; StubGen passes them); the first the host has is called.
    // Win32Web (performance): each stub's (module, entry) resolves once (resolve() caches each name the same way; a
    // stub always passes the same probe names), so a call is two Map lookups.
    const stubs = new Map();
    function call(module, entry, args, probe) {
        let entries = stubs.get(module);
        if (!entries) stubs.set(module, entries = new Map());
        let f = entries.get(entry);
        if (f === undefined) {
            f = (probe ? probe.map(name => resolve(module, name)).find(found => found) : resolve(module, entry)) ?? null;
            entries.set(entry, f);
        }
        if (!f) {
            const key = normalizeDll(module) + '!' + entry;
            missing.set(key, (missing.get(key) ?? 0) + 1);
            log?.(`MISSING ${key}(${args.join(', ')})`);
            throw Error(`win32Host: ${key} is not implemented`);
        }
        errors.system = 0;
        hostDepth++;
        let value;
        try { value = f(...args); } finally { hostDepth--; }
        // Only a suspending stub (callSuspending) can wait for a Promise; anywhere else it is a bug.
        if (value && typeof value.then === 'function')
            throw Error(`win32Host: ${module}!${entry} returned a Promise to a stub that cannot suspend`);
        return finish(value);
    }
    const finish = value => {
        rt.setLastError(errors.system);
        return typeof value === 'boolean' ? (value ? 1 : 0) : value ?? 0;
    };
    // The JSPI suspending stubs (GetMessageW, WaitMessage, MsgWaitForMultipleObjectsEx; see StubGen
    // --suspending): the host returns a Promise when it must wait for the page (an empty queue), and
    // the app's wasm stack stays suspended until it settles, while the browser keeps running.
    // A message loop that always finds a message waiting (a 1 ms timer, a render loop whose swap cannot
    // wait because a host frame is under it) would never return to the browser: no presentation, no input,
    // GPU work queued without end. The suspending waits therefore let the page run (one macrotask) once
    // yieldInterval ms have passed without the app's thread having waited, before answering.
    const yieldInterval = 50;
    let lastYield = performance.now();
    const channel = new MessageChannel();
    const pageTurns = [];
    channel.port1.onmessage = () => pageTurns.shift()?.();
    const pageTurn = () => new Promise(resolve => { pageTurns.push(resolve); channel.port2.postMessage(0); });
    async function callSuspending(module, entry, args) {
        const f = resolve(module, entry);
        if (!f) return call(module, entry, args); // the same named error
        if (performance.now() - lastYield > yieldInterval) { await pageTurn(); lastYield = performance.now(); }
        errors.system = 0;
        let value = f(...args);
        // A Promise: the host waited for the page (an empty queue), which is the page's turn.
        if (value && typeof value.then === 'function') { value = await value; lastYield = performance.now(); }
        return finish(value);
    }
    // native/win32-direct-calls.c: DispatchMessageW, SendMessageW and CallWindowProcW ask here first. A
    // procedure that is the app's own (a function in the runtime's table, not a host procedure token)
    // is returned for the stub to call from wasm, with no JavaScript frame under it, so a nested message
    // loop inside it can suspend. Every other case runs in the host and its result is returned. The
    // checks before a direct call are the host's own (an invalid HWND fails, HWND 0 answers 0, a
    // WM_TIMER with a TIMERPROC is diagnosed), so both paths behave the same.
    const view = () => new DataView(memory.buffer);
    const appProcedure = token => {
        const t = token >>> 0;
        return managed(t) && !hostHasTarget(t, 'stdcall:i32(p32,u32,u32,i32)') ? t : 0;
    };
    const windowProcedure = hwnd => windows.hasWindow(hwnd >>> 0) ? appProcedure(windows.getWindowLong(hwnd >>> 0, -4, () => {})) : 0;
    function target(module, entry, args) {
        let direct = 0;
        if (entry === 'DispatchMessageW') {
            const at = args[0] >>> 0;
            if (at !== 0 && at + 28 <= memory.buffer.byteLength) {
                const hwnd = view().getUint32(at, true), message = view().getUint32(at + 4, true), lParam = view().getInt32(at + 12, true);
                if (hwnd !== 0 && !(message === 0x113 && lParam !== 0)) direct = windowProcedure(hwnd);
                // A direct call still passes the window's message observers (comctl32-style subclasses).
                if (direct) windows.notifyMessageObservers(hwnd, message, view().getUint32(at + 8, true), lParam);
            }
        } else if (entry === 'SendMessageW') {
            if ((args[0] >>> 0) !== 0xffff) direct = windowProcedure(args[0]);
            if (direct) {
                windows.notifySentMessage(args[0], args[1], args[2], args[3]);
                windows.notifyMessageObservers(args[0], args[1], args[2], args[3]);
            }
        } else if (entry === 'CallWindowProcW') {
            direct = appProcedure(args[0]);
        } else throw Error(`win32Host.target: ${entry} is not a direct-call entry`);
        if (direct) return { target: direct };
        return { result: call(module, entry, args) };
    }
    // native/win32-graphics.c: glfwSwapBuffers swaps, then waits for the browser's next animation frame when
    // it may (no JavaScript frame under it): the presentation barrier that paces render loops which never
    // wait for a message, as a vsync'd swap paces them on Windows.
    const swapBuffers = window => { call('glfw3.dll', 'glfwSwapBuffers', [window]); return hostDepth === 0; };
    // A wait for the next animation frame is the page's turn too (callSuspending's yieldInterval).
    const nextFrame = () => new Promise(resolve => requestAnimationFrame(() => { lastYield = performance.now(); resolve(); }));
    return { call, callSuspending, target, swapBuffers, nextFrame, missing, windows, gdi, gl, glfw };
}
