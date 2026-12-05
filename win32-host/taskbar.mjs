// Win32Web: a taskbar along the bottom of the virtual screen, drawn by the page (not by the app), in
// one of two looks (theme): "windows11", Windows 11's centred taskbar (48 pixels at 96 DPI), or
// "classic", the classic theme's taskbar (28 pixels: a raised Start button on the left, raised task
// buttons that sink while their window is active, a sunken clock area) over the classic start menu. It is part of the screen: the work area the app sees (GetMonitorInfoW rcWork,
// SPI_GETWORKAREA, the maximized rectangle) excludes it; win32-display.mjs's processView().workArea is
// the one place that size is decided, and `height` here must be the same strip in CSS pixels.
//
// Which windows get a button follows Windows' documented rules: a visible top-level window that is
// unowned or has WS_EX_APPWINDOW, and is not WS_EX_TOOLWINDOW. Buttons keep creation order.
//
// A click does what Windows' taskbar does, through the window manager and the app's own messages (no
// state is changed directly):
//   - a minimized window: WM_SYSCOMMAND SC_RESTORE is posted to it;
//   - the active window (or the window whose owned pop-up is active): SC_MINIMIZE is posted to it;
//   - any other window: it is activated (the window manager's activation, as a caption click). A
//     disabled window (one with a modal dialog open) activates its enabled owned pop-up instead, as
//     Windows activates the last active pop-up.
//
// More windows than fit: every task button keeps a minimum width (Windows 11 112 CSS pixels, classic 80)
// and shrinks to it before anything is hidden. Past that:
//   - windows11: the bar shows as many as fit and a "..." button; it opens a flyout listing the rest,
//     whose entries act as their buttons would. The active window always keeps a button on the bar
//     (it takes the last visible place), as Windows 11 keeps the active app in view.
//   - classic: the buttons are split into pages of as many as fit, with the classic up/down arrows
//     to the right of them; the page that holds the active window is shown when it changes.
// The space is the bar less the start button and the tray (Windows 11 keeps the buttons centred, so
// the tray's width is left free on both sides).
//
// The buttons follow the window manager's top-level change notifications (onTopLevelChange) and the
// window-state changes the caller reports (refresh()), coalesced to one update per animation frame so
// the taskbar never reads window state in the middle of one of the app's calls. Activation of a window
// that is already on top and title changes have no notification; the caller refreshes after input.

const visibleStyle = 0x10000000, minimizeStyle = 0x20000000, disabledStyle = 0x08000000;
const toolWindowStyle = 0x80, appWindowStyle = 0x40000;
const sysCommand = 0x0112, scMinimize = 0xf020, scRestore = 0xf120;

const css = `
.w32-taskbar { position:absolute; left:0; right:0; bottom:0; z-index:2147483000; display:flex; align-items:center;
  box-sizing:border-box; font:12px "Segoe UI Variable Text","Segoe UI",system-ui,sans-serif; color:#1a1a1a;
  background:rgba(238,240,244,0.86); backdrop-filter:blur(30px) saturate(1.6); -webkit-backdrop-filter:blur(30px) saturate(1.6);
  border-top:1px solid rgba(255,255,255,0.55); box-shadow:0 -1px 0 rgba(0,0,0,0.08); user-select:none; cursor:default; }
.w32-taskbar * { box-sizing:border-box; }
.w32-taskbar-apps { flex:1; display:flex; justify-content:center; align-items:center; gap:4px; min-width:0; height:100%; padding:0 8px; }
.w32-taskbar-button { position:relative; display:flex; align-items:center; gap:8px; height:40px; min-width:40px; max-width:184px;
  padding:0 8px; border:1px solid transparent; border-radius:4px; background:transparent; color:inherit; font:inherit;
  transition:background-color 83ms linear, border-color 83ms linear; outline:none; }
.w32-taskbar-button:hover { background:rgba(255,255,255,0.62); border-color:rgba(0,0,0,0.04); }
.w32-taskbar-button:active { background:rgba(255,255,255,0.42); }
.w32-taskbar-button:active .w32-taskbar-icon { transform:scale(0.88); }
.w32-taskbar-button:focus-visible { box-shadow:0 0 0 2px #1a1a1a inset; }
.w32-taskbar-button.w32-active { background:rgba(255,255,255,0.74); border-color:rgba(0,0,0,0.05); }
.w32-taskbar-button.w32-active:hover { background:rgba(255,255,255,0.86); }
.w32-taskbar-icon { flex:none; width:24px; height:24px; display:grid; place-items:center; transition:transform 120ms ease; }
.w32-taskbar-icon > * { width:24px; height:24px; image-rendering:auto; }
.w32-taskbar-label { overflow:hidden; white-space:nowrap; text-overflow:ellipsis; }
.w32-taskbar-button::after { content:""; position:absolute; left:50%; bottom:2px; width:6px; height:3px; margin-left:-3px;
  border-radius:2px; background:#8a8a8a; transition:width 167ms cubic-bezier(.17,.17,0,1), margin-left 167ms cubic-bezier(.17,.17,0,1); }
.w32-taskbar-button.w32-active::after { width:16px; margin-left:-8px; background:#005fb8; }
.w32-taskbar-button.w32-minimized .w32-taskbar-label { opacity:0.72; }
.w32-taskbar-start { flex:none; padding:0; width:40px; justify-content:center; }
.w32-taskbar:not(.w32-classic) .w32-taskbar-start .w32-taskbar-label { display:none; }
.w32-taskbar-side { flex:1 1 0; min-width:0; display:flex; justify-content:flex-end; height:100%; }
.w32-taskbar-start::after, .w32-taskbar-tray .w32-taskbar-button::after { display:none; }
.w32-taskbar-tray { flex:none; display:flex; align-items:center; gap:2px; height:100%; padding-right:12px; }
.w32-taskbar-tray .w32-taskbar-button { max-width:none; }
.w32-taskbar-clock { flex-direction:column; justify-content:center; align-items:flex-end; gap:0; line-height:16px; text-align:right; }
.w32-start-menu { position:absolute; left:50%; z-index:2147483001; width:min(560px, calc(100% - 24px)); transform:translateX(-50%) translateY(12px);
  opacity:0; pointer-events:none; transition:opacity 150ms ease, transform 200ms cubic-bezier(.1,.9,.2,1);
  font:12px "Segoe UI Variable Text","Segoe UI",system-ui,sans-serif; color:#1a1a1a;
  background:rgba(243,243,243,0.9); backdrop-filter:blur(40px) saturate(1.6); -webkit-backdrop-filter:blur(40px) saturate(1.6);
  border:1px solid rgba(0,0,0,0.1); border-radius:8px; box-shadow:0 16px 48px rgba(0,0,0,0.22); overflow:hidden; user-select:none; }
.w32-start-menu.w32-open { opacity:1; transform:translateX(-50%) translateY(0); pointer-events:auto; }
.w32-start-menu h2 { margin:0; padding:20px 28px 8px; font-size:14px; font-weight:600; }
.w32-start-list { display:flex; flex-direction:column; padding:0 16px 16px; gap:2px; }
.w32-start-item { display:flex; align-items:center; gap:12px; height:40px; padding:0 12px; border:0; border-radius:4px; background:transparent;
  color:inherit; font:inherit; text-align:left; }
.w32-start-item:hover { background:rgba(0,0,0,0.05); }
.w32-start-item .w32-taskbar-icon > * { width:20px; height:20px; }
.w32-start-empty { padding:6px 12px 10px; color:#5d5d5d; }
.w32-start-footer { display:flex; justify-content:space-between; align-items:center; gap:8px; padding:12px 28px; background:rgba(0,0,0,0.035);
  border-top:1px solid rgba(0,0,0,0.06); color:#3d3d3d; }
.w32-start-footer .w32-start-item { height:32px; }
.w32-taskbar-apps > .w32-taskbar-button[data-win32-taskbutton] { flex:0 1 auto; min-width:112px; }
.w32-taskbar-more { width:40px; min-width:40px; padding:0; justify-content:center; font-size:16px; letter-spacing:1px; }
.w32-taskbar-more::after { display:none; }
.w32-taskbar-more.w32-has-active::after { display:block; width:16px; margin-left:-8px; background:#005fb8; }
.w32-overflow { position:absolute; z-index:2147483001; display:none; flex-direction:column; gap:2px; padding:8px; max-height:60%; overflow:auto;
  min-width:220px; max-width:320px; box-sizing:border-box; transform:translateX(-50%);
  font:12px "Segoe UI Variable Text","Segoe UI",system-ui,sans-serif; color:#1a1a1a; background:rgba(243,243,243,0.92);
  backdrop-filter:blur(40px) saturate(1.6); -webkit-backdrop-filter:blur(40px) saturate(1.6);
  border:1px solid rgba(0,0,0,0.1); border-radius:8px; box-shadow:0 16px 48px rgba(0,0,0,0.22); user-select:none; }
.w32-overflow.w32-open { display:flex; }
.w32-overflow .w32-start-item { width:100%; }
.w32-overflow .w32-start-item > span:last-child { overflow:hidden; white-space:nowrap; text-overflow:ellipsis; }
.w32-overflow .w32-start-item.w32-active { background:rgba(0,0,0,0.06); font-weight:600; }
.w32-taskbar-pager { flex:none; display:none; flex-direction:column; gap:0; height:22px; width:16px; }
.w32-taskbar-pager.w32-open { display:flex; }
.w32-taskbar-pager button { flex:1; width:16px; padding:0; margin:0; border:0; background:#d4d0c8; display:grid; place-items:center;
  box-shadow:inset -1px -1px #404040, inset 1px 1px #fff, inset -2px -2px #808080; }
.w32-taskbar-pager button:active:not(:disabled) { box-shadow:inset 1px 1px #404040, inset -1px -1px #fff; }
.w32-taskbar-pager button::before { content:""; border:3px solid transparent; }
.w32-taskbar-pager button:first-child::before { border-bottom:3px solid #000; border-top:0; }
.w32-taskbar-pager button:last-child::before { border-top:3px solid #000; border-bottom:0; }
.w32-taskbar-pager button:disabled::before { border-bottom-color:#808080; border-top-color:#808080; filter:drop-shadow(1px 1px #fff); }

/* The classic look: the classic theme's 3D face colours and bevels, Tahoma 8 pt. */
.w32-taskbar.w32-classic { font:11px Tahoma,"Microsoft Sans Serif","Segoe UI",sans-serif; color:#000; background:#d4d0c8;
  backdrop-filter:none; -webkit-backdrop-filter:none; border:0; box-shadow:inset 0 1px #d4d0c8, inset 0 2px #fff; padding:4px 2px 2px; }
.w32-classic .w32-taskbar-side:first-child { display:none; }
.w32-classic .w32-taskbar-side { flex:none; }
.w32-classic .w32-taskbar-apps { justify-content:flex-start; gap:3px; padding:0; }
.w32-classic .w32-taskbar-button { height:22px; min-width:0; gap:4px; padding:0 5px 0 4px; border:0; border-radius:0; background:#d4d0c8; transition:none;
  box-shadow:inset -1px -1px #404040, inset 1px 1px #fff, inset -2px -2px #808080, inset 2px 2px #d4d0c8; }
.w32-classic .w32-taskbar-apps { flex:1 1 0; min-width:0; }
.w32-classic .w32-taskbar-apps > .w32-taskbar-button[data-win32-taskbutton] { flex:0 1 160px; min-width:80px; }
.w32-classic .w32-taskbar-pager { margin-left:auto; }
.w32-classic .w32-taskbar-button:hover { background:#d4d0c8; border:0; }
.w32-classic .w32-taskbar-button::after { display:none; }
.w32-classic .w32-taskbar-button.w32-active, .w32-classic .w32-taskbar-button:active {
  background:repeating-conic-gradient(#fff 0 25%, #d4d0c8 0 50%) 0 0/2px 2px; font-weight:bold; padding:1px 4px 0 5px;
  box-shadow:inset 1px 1px #404040, inset -1px -1px #fff, inset 2px 2px #808080, inset -2px -2px #d4d0c8; }
.w32-classic .w32-taskbar-button:active .w32-taskbar-icon { transform:none; }
.w32-classic .w32-taskbar-button:focus-visible { outline:1px dotted #000; outline-offset:-4px; box-shadow:inset -1px -1px #404040, inset 1px 1px #fff, inset -2px -2px #808080, inset 2px 2px #d4d0c8; }
.w32-classic .w32-taskbar-icon, .w32-classic .w32-taskbar-icon > * { width:16px; height:16px; }
.w32-classic .w32-taskbar-start { width:auto; padding:0 6px 0 3px; margin-right:3px; font-weight:bold; }
.w32-classic .w32-taskbar-start.w32-active { background:#d4d0c8; padding:1px 5px 0 4px; }
.w32-classic .w32-taskbar-tray { height:22px; gap:4px; padding:0 8px 0 4px;
  box-shadow:inset 1px 1px #808080, inset -1px -1px #fff; }
.w32-classic .w32-taskbar-tray .w32-taskbar-button, .w32-classic .w32-taskbar-tray .w32-taskbar-button:active {
  height:18px; padding:0; background:transparent; box-shadow:none; font-weight:normal; }
.w32-classic .w32-taskbar-tray .w32-taskbar-button:not(.w32-taskbar-clock) { width:18px; justify-content:center; }
.w32-classic .w32-taskbar-clock { flex-direction:row; line-height:18px; }
.w32-classic .w32-taskbar-clock > :last-child { display:none; }
.w32-start-menu.w32-classic { left:2px; width:240px; min-height:104px; box-sizing:border-box; transform:none; transition:none; border:0; border-radius:0; padding:2px 2px 2px 26px;
  font:11px Tahoma,"Microsoft Sans Serif","Segoe UI",sans-serif; color:#000; background:#d4d0c8; backdrop-filter:none; -webkit-backdrop-filter:none;
  box-shadow:inset -1px -1px #404040, inset 1px 1px #d4d0c8, inset -2px -2px #808080, inset 2px 2px #fff, 2px 2px 0 rgba(0,0,0,0.15); }
.w32-start-menu.w32-classic.w32-open { transform:none; }
.w32-start-menu.w32-classic::before { content:"Win32Web"; position:absolute; left:3px; top:3px; bottom:3px; width:21px; box-sizing:border-box; padding:6px 0; overflow:hidden; white-space:nowrap;
  writing-mode:vertical-rl; transform:rotate(180deg); display:flex; align-items:center; justify-content:flex-start;
  font:bold 13px Tahoma,"Segoe UI",sans-serif; color:#d4d0c8; background:linear-gradient(0deg, #0a246a, #a6caf0); }
.w32-classic h2 { padding:6px 8px 4px; font-size:11px; font-weight:bold; color:#000; }
.w32-classic .w32-start-list { padding:0; gap:0; }
.w32-classic .w32-start-item { height:24px; gap:8px; padding:0 8px; border-radius:0; }
.w32-classic .w32-start-item:hover { background:#0a246a; color:#fff; }
.w32-classic .w32-start-item .w32-taskbar-icon > * { width:16px; height:16px; }
.w32-classic .w32-start-empty { padding:4px 8px; color:#808080; }
.w32-classic .w32-start-footer { padding:4px 0 0; margin-top:3px; background:transparent; border-top:1px solid #808080; box-shadow:inset 0 1px #fff; color:#000; }
.w32-classic .w32-start-footer > span { display:none; }
.w32-classic .w32-start-footer .w32-start-item { flex:1; }
`;

// A start glyph of Win32Web's own (four rounded panes in the accent colour), not any vendor's logo.
const startGlyph = `<svg viewBox="0 0 24 24" aria-hidden="true"><defs><linearGradient id="w32-start-g" x1="0" y1="0" x2="1" y2="1">
<stop offset="0" stop-color="#2fb4ff"/><stop offset="1" stop-color="#0067c0"/></linearGradient></defs>
<g fill="url(#w32-start-g)"><rect x="2" y="2" width="9.4" height="9.4" rx="2.2"/><rect x="12.6" y="2" width="9.4" height="9.4" rx="2.2"/>
<rect x="2" y="12.6" width="9.4" height="9.4" rx="2.2"/><rect x="12.6" y="12.6" width="9.4" height="9.4" rx="2.2"/></g></svg>`;
// A window without an icon of its own: a generic application window.
const windowGlyph = `<svg viewBox="0 0 24 24" aria-hidden="true"><rect x="2.5" y="4" width="19" height="16" rx="2.5" fill="#fff" stroke="#6b7280"/>
<path d="M2.5 6.5a2.5 2.5 0 0 1 2.5-2.5h14a2.5 2.5 0 0 1 2.5 2.5V8h-19z" fill="#0067c0"/></svg>`;
const consoleGlyph = `<svg viewBox="0 0 24 24" aria-hidden="true"><rect x="2.5" y="4" width="19" height="16" rx="2.5" fill="#1f1f1f"/>
<path d="M6.5 9l3 3-3 3M11.5 15.5h5" stroke="#e6e6e6" stroke-width="1.6" fill="none" stroke-linecap="round" stroke-linejoin="round"/></svg>`;

function injectStyle(documentRef) {
    if (documentRef.getElementById("w32-taskbar-style")) return;
    const style = documentRef.createElement("style");
    style.id = "w32-taskbar-style";
    style.textContent = css;
    documentRef.head.append(style);
}

// An icon-host image ({ width, height, pixels 0xAARRGGBB, mask (1 = AND bit), alpha }) as a canvas.
function iconCanvas(documentRef, image) {
    const { width, height, pixels } = image;
    if (!width || !height || !pixels) return null;
    const canvas = documentRef.createElement("canvas");
    canvas.width = width; canvas.height = height;
    const data = new ImageData(width, height);
    for (let i = 0; i < width * height; i++) {
        const word = pixels[i] >>> 0;
        const transparent = !image.alpha && image.mask && image.mask[i];
        data.data.set([(word >>> 16) & 0xff, (word >>> 8) & 0xff, word & 0xff, transparent ? 0 : image.alpha ? word >>> 24 : 0xff], 4 * i);
    }
    canvas.getContext("2d").putImageData(data, 0, 0);
    return canvas;
}

// desktop: the virtual screen element (the taskbar is placed inside it, at the bottom).
// windows: the window state (window-state.mjs).
// height: the strip in CSS pixels of the screen (win32-display.mjs taskbarHeights: 48 for Windows 11,
// 28 for classic, at any scale).
// theme: "windows11" (default) or "classic", the look.
// post(hwnd, message, wParam, lParam): posts to the window's thread queue.
// iconFor(hwnd): an icon-host image for the window, or undefined (a generic glyph is drawn).
// onConsole(): the tray's console button (optional; no button without it).
// onDisplaySettings(): the start menu's "Display settings" entry (optional).
export function createTaskbar({ desktop, windows, height = 48, theme = "windows11", post, iconFor = () => undefined, onConsole, onDisplaySettings, now = () => new Date() }) {
    const doc = desktop.ownerDocument;
    if (theme !== "windows11" && theme !== "classic") throw RangeError(`Win32Web taskbar: theme ${JSON.stringify(theme)} is not windows11 or classic`);
    const classic = theme === "classic";
    injectStyle(doc);
    const bar = doc.createElement("div");
    bar.className = "w32-taskbar" + (classic ? " w32-classic" : "");
    bar.dataset.win32Taskbar = "";
    bar.style.height = height + "px";
    bar.setAttribute("role", "toolbar");
    bar.setAttribute("aria-label", "Taskbar");
    // The taskbar's pointer input is the page's, not the app's: stop it before the desktop's mouse input.
    for (const type of ["pointerdown", "pointerup", "pointermove", "pointerover", "pointerout", "pointerenter", "pointerleave",
        "mousedown", "mouseup", "mousemove", "click", "dblclick", "wheel", "contextmenu"])
        bar.addEventListener(type, event => { event.stopPropagation(); if (type === "contextmenu") event.preventDefault(); });

    const left = doc.createElement("div");
    left.className = "w32-taskbar-side";
    const apps = doc.createElement("div");
    apps.className = "w32-taskbar-apps";
    const tray = doc.createElement("div");
    tray.className = "w32-taskbar-tray";
    const right = doc.createElement("div");
    right.className = "w32-taskbar-side";
    right.append(tray);
    bar.append(left, apps, right);

    const start = button("Start", startGlyph);
    start.classList.add("w32-taskbar-start");
    start.dataset.win32Start = "";

    if (onConsole) {
        const consoleButton = button("Console (`)", consoleGlyph);
        consoleButton.querySelector(".w32-taskbar-label").remove();
        consoleButton.dataset.win32Console = "";
        consoleButton.addEventListener("click", () => onConsole());
        tray.append(consoleButton);
    }
    const clock = doc.createElement("div");
    clock.className = "w32-taskbar-button w32-taskbar-clock";
    clock.dataset.win32Clock = "";
    const time = doc.createElement("span"), date = doc.createElement("span");
    clock.append(time, date);
    tray.append(clock);
    function tick() {
        const at = now();
        time.textContent = at.toLocaleTimeString([], { hour: "numeric", minute: "2-digit" });
        date.textContent = at.toLocaleDateString();
        clock.title = at.toLocaleString([], { dateStyle: "full", timeStyle: "short" });
    }
    tick();
    // The clock changes on the minute: one timer to the next minute, then one a minute.
    let clockTimer = setTimeout(function next() { tick(); clockTimer = setTimeout(next, 60000 - now().getSeconds() * 1000); },
        60000 - now().getSeconds() * 1000);

    // Start menu: the open app windows and the shell's own entries.
    const menu = doc.createElement("div");
    menu.className = "w32-start-menu" + (classic ? " w32-classic" : "");
    menu.dataset.win32StartMenu = "";
    // Windows 11's flyout floats 12 pixels above the taskbar; the classic menu sits on the Start button.
    menu.style.bottom = (classic ? height - 2 : height + 12) + "px";
    for (const type of ["pointerdown", "pointerup", "pointermove", "mousedown", "mouseup", "mousemove", "click", "dblclick", "wheel", "contextmenu"])
        menu.addEventListener(type, event => event.stopPropagation());
    const setMenu = open => {
        menu.classList.toggle("w32-open", open);
        start.classList.toggle("w32-active", open);
        if (open) fillMenu();
    };
    start.addEventListener("click", () => setMenu(!menu.classList.contains("w32-open")));
    desktop.addEventListener("pointerdown", event => { if (!start.contains(event.target) && !menu.contains(event.target)) setMenu(false); }, true);
    function fillMenu() {
        const heading = doc.createElement("h2");
        heading.textContent = "Open windows";
        const list = doc.createElement("div");
        list.className = "w32-start-list";
        const shown = taskWindows();
        if (shown.length === 0) {
            const empty = doc.createElement("div");
            empty.className = "w32-start-empty";
            empty.textContent = "No windows are open.";
            list.append(empty);
        }
        for (const hwnd of shown) {
            const item = doc.createElement("button");
            item.type = "button";
            item.className = "w32-start-item";
            item.append(iconElement(hwnd), doc.createTextNode(windows.getWindowTitle(hwnd) || "(untitled)"));
            item.addEventListener("click", () => { setMenu(false); bringUp(hwnd); });
            list.append(item);
        }
        const footer = doc.createElement("div");
        footer.className = "w32-start-footer";
        const label = doc.createElement("span");
        label.textContent = "Win32Web";
        footer.append(label);
        if (onDisplaySettings) {
            const settings = doc.createElement("button");
            settings.type = "button";
            settings.className = "w32-start-item";
            settings.textContent = "Display settings…";
            settings.addEventListener("click", () => { setMenu(false); onDisplaySettings(); });
            footer.append(settings);
        }
        menu.replaceChildren(heading, list, footer);
    }

    // More windows than fit (see the top of the file): Windows 11's "..." button and its flyout, and
    // the classic page arrows.
    const more = button("Show more windows", "");
    more.classList.add("w32-taskbar-more");
    more.dataset.win32More = "";
    more.querySelector(".w32-taskbar-icon").remove();
    more.querySelector(".w32-taskbar-label").replaceWith(doc.createTextNode("\u2026"));
    const overflow = doc.createElement("div");
    overflow.className = "w32-overflow";
    overflow.dataset.win32Overflow = "";
    overflow.style.bottom = height + 12 + "px";
    overflow.setAttribute("role", "menu");
    for (const type of ["pointerdown", "pointerup", "pointermove", "mousedown", "mouseup", "mousemove", "click", "dblclick", "wheel", "contextmenu"])
        overflow.addEventListener(type, event => event.stopPropagation());
    let hidden = []; // the windows behind the "..." button
    const setOverflow = open => {
        overflow.classList.toggle("w32-open", open);
        more.classList.toggle("w32-active", open);
        if (open) fillOverflow();
    };
    more.addEventListener("click", () => setOverflow(!overflow.classList.contains("w32-open")));
    desktop.addEventListener("pointerdown", event => { if (!more.contains(event.target) && !overflow.contains(event.target)) setOverflow(false); }, true);
    function fillOverflow() {
        const active = activeButtonWindow();
        overflow.replaceChildren(...hidden.map(hwnd => {
            const item = doc.createElement("button");
            item.type = "button";
            item.className = "w32-start-item" + (hwnd === active ? " w32-active" : "");
            item.dataset.win32Overflowbutton = String(hwnd);
            const text = doc.createElement("span");
            text.textContent = windows.getWindowTitle(hwnd) || "(untitled)";
            item.append(iconElement(hwnd), text);
            item.addEventListener("click", () => { setOverflow(false); toggle(hwnd); });
            return item;
        }));
        // Centred over the "..." button, kept on the screen.
        const box = more.getBoundingClientRect(), screen = desktop.getBoundingClientRect();
        const scale = screen.width / desktop.offsetWidth || 1;
        const centre = (box.left + box.width / 2 - screen.left) / scale;
        const half = overflow.offsetWidth / 2;
        overflow.style.left = Math.min(Math.max(centre, half + 8), desktop.offsetWidth - half - 8) + "px";
    }
    const pager = doc.createElement("div");
    pager.className = "w32-taskbar-pager";
    pager.dataset.win32Pager = "";
    const pageUp = doc.createElement("button"), pageDown = doc.createElement("button");
    pageUp.type = pageDown.type = "button";
    pageUp.setAttribute("aria-label", "Previous taskbar page");
    pageDown.setAttribute("aria-label", "Next taskbar page");
    pager.append(pageUp, pageDown);
    let page = 0, pageFollows = 0; // the classic page shown, and the active window it was last moved to
    pageUp.addEventListener("click", () => { page--; pageFollows = activeButtonWindow(); update(); });
    pageDown.addEventListener("click", () => { page++; pageFollows = activeButtonWindow(); update(); });

    desktop.append(menu, overflow, bar);

    function button(label, glyph) {
        const element = doc.createElement("button");
        element.type = "button";
        element.className = "w32-taskbar-button";
        element.title = label;
        element.setAttribute("aria-label", label);
        const icon = doc.createElement("span");
        icon.className = "w32-taskbar-icon";
        icon.innerHTML = glyph;
        const text = doc.createElement("span");
        text.className = "w32-taskbar-label";
        text.textContent = label;
        element.append(icon, text);
        return element;
    }

    const style = hwnd => windows.getWindowLong(hwnd, -16, () => {});
    const exStyle = hwnd => windows.getWindowLong(hwnd, -20, () => {});
    const hasButton = hwnd => windows.hasWindow(hwnd) && (style(hwnd) & visibleStyle) !== 0 && (exStyle(hwnd) & toolWindowStyle) === 0 &&
        ((windows.getOwner(hwnd) >>> 0) === 0 || (exStyle(hwnd) & appWindowStyle) !== 0);
    const taskWindows = () => windows.topLevelWindows().filter(hasButton);
    // The button an active window lights: its own, or the nearest owner's that has one.
    function activeButtonWindow() {
        let hwnd = windows.getActiveWindow() >>> 0;
        for (let depth = 0; hwnd !== 0 && depth < 64; depth++) {
            if (hasButton(hwnd)) return hwnd;
            hwnd = windows.getOwner(hwnd) >>> 0;
        }
        return 0;
    }
    // A disabled window's enabled, visible owned pop-up (its modal dialog), as Windows' last active pop-up.
    function enabledPopup(hwnd) {
        for (let depth = 0; depth < 64 && (style(hwnd) & disabledStyle) !== 0; depth++) {
            const popup = (windows.ownedWindows(hwnd) ?? []).find(owned => windows.hasWindow(owned) && (style(owned) & visibleStyle) !== 0);
            if (!popup) break;
            hwnd = popup;
        }
        return hwnd;
    }
    function bringUp(hwnd) {
        if (!windows.hasWindow(hwnd)) return;
        if ((style(hwnd) & minimizeStyle) !== 0) post(hwnd, sysCommand, scRestore, 0);
        else windows.activateTopLevel(enabledPopup(hwnd), 1);
        schedule();
    }
    function toggle(hwnd) {
        if (!windows.hasWindow(hwnd)) return;
        if ((style(hwnd) & minimizeStyle) !== 0) post(hwnd, sysCommand, scRestore, 0);
        else if (activeButtonWindow() === hwnd) post(hwnd, sysCommand, scMinimize, 0);
        else windows.activateTopLevel(enabledPopup(hwnd), 1);
        schedule();
    }

    function iconElement(hwnd) {
        let image;
        try { image = iconFor(hwnd); } catch { image = undefined; }
        const holder = doc.createElement("span");
        holder.className = "w32-taskbar-icon";
        const canvas = image && iconCanvas(doc, image);
        if (canvas) holder.append(canvas); else holder.innerHTML = windowGlyph;
        return holder;
    }

    const buttons = new Map(); // hwnd -> button
    function update() {
        const shown = taskWindows();
        const active = activeButtonWindow();
        for (const [hwnd, element] of buttons) if (!shown.includes(hwnd)) { element.remove(); buttons.delete(hwnd); }
        const onBar = fit(shown, active);
        const children = [start];
        for (const hwnd of onBar) {
            let element = buttons.get(hwnd);
            if (!element) {
                element = button("", windowGlyph);
                element.dataset.win32Taskbutton = String(hwnd);
                element.querySelector(".w32-taskbar-icon").replaceWith(iconElement(hwnd));
                element.addEventListener("click", () => toggle(hwnd));
                buttons.set(hwnd, element);
            }
            const title = windows.getWindowTitle(hwnd) || "(untitled)";
            const label = element.querySelector(".w32-taskbar-label");
            if (label.textContent !== title) { label.textContent = title; element.title = title; element.setAttribute("aria-label", title); }
            const minimized = (style(hwnd) & minimizeStyle) !== 0;
            element.classList.toggle("w32-active", hwnd === active && !minimized);
            element.classList.toggle("w32-minimized", minimized);
            element.setAttribute("aria-pressed", String(hwnd === active && !minimized));
            children.push(element);
        }
        if (!classic && hidden.length) {
            more.classList.toggle("w32-has-active", hidden.includes(active));
            children.push(more);
        }
        if (classic) children.push(pager);
        // Reorder only when the order changed, so hover and focus survive an update.
        if (children.length !== apps.children.length || children.some((child, i) => apps.children[i] !== child)) apps.replaceChildren(...children);
        if (menu.classList.contains("w32-open")) fillMenu();
        if (overflow.classList.contains("w32-open")) { if (hidden.length) fillOverflow(); else setOverflow(false); }
    }
    // The windows that get a button on the bar now; sets `hidden` (Windows 11) or the page (classic).
    function fit(shown, active) {
        const minimum = classic ? 80 : 112, gap = classic ? 3 : 4;
        let space;
        if (classic) space = apps.clientWidth - start.offsetWidth - 3;
        else {
            // Centred between equal sides, each at least the tray's width.
            const width = bar.clientWidth - 2 * tray.offsetWidth - 16;
            apps.style.maxWidth = Math.max(0, width) + "px";
            space = width - 16 - start.offsetWidth;
        }
        const fits = count => count * minimum + count * gap <= space;
        let all = 0;
        while (all < shown.length && fits(all + 1)) all++;
        if (all >= shown.length) { hidden = []; page = 0; pager.classList.remove("w32-open"); return shown; }
        // Not all fit: room for the "..." button (40) or the page arrows (16).
        const extra = (classic ? 16 : 40) + gap;
        let count = 0;
        while (fits(count + 1) && (count + 1) * (minimum + gap) + extra <= space) count++;
        count = Math.max(1, count);
        if (classic) {
            const pages = Math.ceil(shown.length / count);
            const activePage = shown.indexOf(active) >= 0 ? Math.floor(shown.indexOf(active) / count) : -1;
            // A newly active window brings its page into view; the arrows move freely otherwise.
            if (active !== pageFollows) { pageFollows = active; if (activePage >= 0) page = activePage; }
            page = Math.min(Math.max(page, 0), pages - 1);
            pageUp.disabled = page === 0;
            pageDown.disabled = page === pages - 1;
            pager.classList.add("w32-open");
            hidden = [];
            return shown.slice(page * count, page * count + count);
        }
        const onBar = shown.slice(0, count);
        if (active && shown.includes(active) && !onBar.includes(active)) onBar[count - 1] = active;
        hidden = shown.filter(hwnd => !onBar.includes(hwnd));
        return onBar;
    }
    let pending = false;
    function schedule() {
        if (pending) return;
        pending = true;
        requestAnimationFrame(() => { pending = false; update(); });
    }
    const unsubscribe = windows.onTopLevelChange(() => schedule());
    // Activation of a window already on top, and title changes, come with no notification: look again
    // after the user's input reaches the app.
    const afterInput = () => schedule();
    for (const type of ["pointerup", "keyup"]) desktop.addEventListener(type, afterInput, true);
    update();

    return {
        element: bar,
        height,
        refresh: schedule,
        dispose() {
            unsubscribe();
            clearTimeout(clockTimer);
            for (const type of ["pointerup", "keyup"]) desktop.removeEventListener(type, afterInput, true);
            bar.remove(); menu.remove(); overflow.remove();
        },
    };
}
