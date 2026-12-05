// Win32Web Portfolio page: starts the .NET runtime and the Win32 hosts, then runs Portfolio.exe's Main.
// The page URL's ?open=<demo> becomes the program's command line (Main(string[] args)); the display
// options (?width=&height=&dpi=&style=&taskbar=) and the console (` key) are the Win32Web host shell's.
import { dotnet } from './_framework/dotnet.js'
import { displayOptionsFromQuery } from './win32-display.mjs';
import { chooseDisplay, fitScreen, attachConsole, fitMode } from './host-shell.mjs';

const query = new URLSearchParams(location.search);
const out = document.getElementById('out');
// ?trace: the log is also written to the browser console as it happens.
const log = t => { out.textContent += t + '\n'; if (query.has('trace')) console.log(t); };
const toggleConsole = attachConsole(out);
const stage = document.getElementById('stage'), desktop = document.getElementById('desktop');

// The generated Win32 stubs (host/native/win32) call globalThis.win32Host; win32-adapter.mjs answers.
let bridge;
globalThis.win32Host = {
    call: (module, entry, args, probe) => bridge.call(module, entry, args, probe),
    target: (module, entry, args) => bridge.target(module, entry, args),
    swapBuffers: window => bridge.swapBuffers(window),
    nextFrame: () => bridge.nextFrame(),
    callSuspending: (module, entry, args) => bridge.callSuspending(module, entry, args),
};

try {
    // The display: from the URL, or the host shell's start-up chooser.
    const display = await chooseDisplay(location.search, displayOptionsFromQuery(location.search));
    desktop.style.width = (display.width ?? 1920) * 96 / (display.dpi ?? 96) + 'px';
    desktop.style.height = (display.height ?? 1080) * 96 / (display.dpi ?? 96) + 'px';
    desktop.dataset.shellStyle = display.style ?? 'windows11';
    fitScreen(stage, desktop, fitMode(location.search));
    const starting = document.createElement('div');
    starting.className = 'shell-starting';
    starting.innerHTML = '<div class="shell-spinner"></div><div>Starting the C# portfolio…</div>';
    desktop.append(starting);
    new MutationObserver((_, observer) => {
        if (!desktop.querySelector('[data-win32-window]')) return;
        observer.disconnect(); starting.style.opacity = '0'; setTimeout(() => starting.remove(), 300);
    }).observe(desktop, { childList: true });

    const args = query.get('open') ? ['--open', query.get('open')] : [];
    const t0 = performance.now();
    await dotnet.withApplicationArguments(...args)
        .withModuleConfig({ print: log, printErr: t => log('ERR ' + t) }).create();
    log(`[startup] runtime ready after ${Math.round(performance.now() - t0)} ms`);
    const { createWin32Bridge } = await import('./win32-adapter.mjs');
    bridge = createWin32Bridge({ log, desktop, display, shell: {
        onConsole: () => toggleConsole(),
        onDisplaySettings: () => {
            for (const name of ['width', 'height', 'dpi', 'style', 'taskbar']) query.delete(name);
            query.set('chooser', '1');
            location.search = query.toString();
        },
    } });
    log(`[display] ${desktop.dataset.win32Display}`);
    const code = await dotnet.run();
    log(`== exit ${code}`);
} catch (err) { log('== threw: ' + (err?.stack ?? err)); }
if (bridge?.missing?.size) log('missing: ' + [...bridge.missing.keys()].join(', '));
window.__portfolioDone = true;
