// Win32Web probe page: the host shell around the virtual screen.
//
// - chooseDisplay(): the start-up chooser. Before the runtime starts, the user picks the screen
//   (resolution, scale = DPI, visual style, taskbar). The choice is remembered (localStorage) and
//   becomes createWin32Bridge's display options (win32-display.mjs). Display options in the URL
//   (?width=&height=&dpi=&style=&taskbar=) skip the chooser and are used as given, and so does an
//   automated browser (navigator.webdriver), so scripted runs are unchanged. ?chooser=1 shows it anyway
//   (prefilled from the URL), ?chooser=0 never.
// - fitScreen(): the page is borderless: the screen element sits alone in a viewport-filling stage with
//   no margin, border or scroll bars. A screen that differs from the browser window is scaled to fit
//   it, keeping its aspect ratio: a CSS transform scale(s) with s = min(viewport width / screen width,
//   viewport height / screen height), centred, the rest of the stage is a dark letterbox. The screen
//   keeps its own CSS size (width * 96 / dpi), so the windows' pixels are unchanged; only the
//   browser's compositing scales them. The mouse input divides the same scale out (win32-adapter.mjs).
//   ?fit=none shows the screen unscaled at the top left (the default for an automated browser that
//   skips the chooser, whose click coordinates are screen coordinates); ?fit=contain scales it.
// - attachConsole(): the log (<pre id="out">) is a drop-down console over the screen, hidden until the
//   ` (Backquote) key or the taskbar's console button toggles it, like a game console. Hidden, it is
//   moved out of view, not removed from the page, so its text stays in the page's text. While the
//   console is used for the toggle, the app does not receive the ` key.

import { recordedDpis, resolveDisplay } from "./win32-display.mjs";

const storageKey = "win32web.display";
const displayNames = ["width", "height", "dpi", "style", "taskbar"];

export const resolutionPresets = Object.freeze([
    [1024, 768], [1280, 720], [1280, 800], [1366, 768], [1440, 900], [1600, 900], [1680, 1050],
    [1920, 1080], [1920, 1200], [2560, 1440], [3840, 2160],
]);
const scaleDpis = recordedDpis.filter(dpi => dpi >= 96); // 100% to 300%; 72 DPI is not a Windows scale

function remembered() {
    try { return JSON.parse(localStorage.getItem(storageKey) ?? "null") ?? {}; } catch { return {}; }
}
function remember(options) {
    try { localStorage.setItem(storageKey, JSON.stringify(options)); } catch { /* storage may be unavailable */ }
}

// Whether a DPI-unaware process can see this screen: Windows' DPI virtualization gives it a
// width * 96 / dpi screen, which Win32Web needs whole (win32-display.mjs processView).
const wholeAt = (pixels, dpi) => (pixels * 96) % dpi === 0;
const step = dpi => dpi / gcd(96, dpi); // pixels must be a multiple of this to be whole at dpi
function gcd(a, b) { while (b) [a, b] = [b, a % b]; return a; }

// The fit mode: "contain" or "none".
export function fitMode(search) {
    const value = new URLSearchParams(search).get("fit");
    if (value === "none" || value === "contain") return value;
    return navigator.webdriver && new URLSearchParams(search).get("chooser") !== "1" ? "none" : "contain";
}

// Resolves to the display options for createWin32Bridge. queryOptions: displayOptionsFromQuery's.
export function chooseDisplay(search, queryOptions) {
    const query = new URLSearchParams(search);
    const fromUrl = displayNames.some(name => query.has(name));
    const forced = query.get("chooser");
    if (forced === "0" || (forced !== "1" && (fromUrl || navigator.webdriver))) return Promise.resolve(queryOptions);
    const initial = { width: 1920, height: 1080, dpi: 96, style: "windows11", taskbar: true, ...remembered(), ...queryOptions };
    return new Promise(resolve => showChooser(initial, options => { remember(options); resolve(options); }));
}

function showChooser(initial, done) {
    const doc = document;
    const root = doc.createElement("div");
    root.className = "shell-chooser";
    root.innerHTML = `
<form class="shell-card" autocomplete="off">
  <header>
    <div class="shell-mark" aria-hidden="true"><svg viewBox="0 0 24 24"><defs><linearGradient id="shell-mark-g" x1="0" y1="0" x2="1" y2="1">
<stop offset="0" stop-color="#2fb4ff"/><stop offset="1" stop-color="#0067c0"/></linearGradient></defs><g fill="url(#shell-mark-g)">
<rect x="2" y="2" width="9.4" height="9.4" rx="2.2"/><rect x="12.6" y="2" width="9.4" height="9.4" rx="2.2"/>
<rect x="2" y="12.6" width="9.4" height="9.4" rx="2.2"/><rect x="12.6" y="12.6" width="9.4" height="9.4" rx="2.2"/></g></svg></div>
    <div><h1>Win32Web</h1><p>Choose the screen the app runs on.</p></div>
  </header>
  <section>
    <label class="shell-row"><span>Resolution</span>
      <select name="resolution"></select></label>
    <div class="shell-row shell-custom" hidden><span>Custom size</span>
      <span class="shell-pair"><input name="width" type="number" min="320" max="16384" step="1" aria-label="Width in pixels">
      <span aria-hidden="true">&times;</span>
      <input name="height" type="number" min="320" max="16384" step="1" aria-label="Height in pixels"></span></div>
    <label class="shell-row"><span>Scale</span>
      <select name="dpi"></select></label>
    <fieldset class="shell-row"><legend>Style</legend>
      <div class="shell-styles">
        <label class="shell-style"><input type="radio" name="style" value="windows11"><span class="shell-swatch shell-swatch-11"></span>
          <span><b>Windows 11</b><small>Visual styles on</small></span></label>
        <label class="shell-style"><input type="radio" name="style" value="classic"><span class="shell-swatch shell-swatch-classic"></span>
          <span><b>Classic</b><small>Visual styles off</small></span></label>
      </div></fieldset>
    <label class="shell-check"><input type="checkbox" name="taskbar"><span>Show the taskbar</span></label>
    <p class="shell-note" aria-live="polite"></p>
  </section>
  <footer>
    <span class="shell-hint">Press <kbd>\`</kbd> for the console.</span>
    <button type="submit" class="shell-launch">Launch</button>
  </footer>
</form>`;
    const form = root.querySelector("form");
    const resolution = form.elements.resolution, dpiSelect = form.elements.dpi;
    const widthInput = form.elements.width, heightInput = form.elements.height;
    const custom = root.querySelector(".shell-custom"), note = root.querySelector(".shell-note"), launch = root.querySelector(".shell-launch");

    const option = (select, value, text) => { const o = doc.createElement("option"); o.value = value; o.textContent = text; select.append(o); };
    const ratio = (w, h) => { const d = gcd(w, h); const [a, b] = [w / d, h / d]; return a === 8 && b === 5 ? "16:10" : `${a}:${b}`; };
    for (const [w, h] of resolutionPresets) option(resolution, `${w}x${h}`, `${w} × ${h}  (${ratio(w, h)})`);
    option(resolution, "window", "Fit this browser window");
    option(resolution, "custom", "Custom…");
    for (const dpi of scaleDpis) option(dpiSelect, String(dpi), `${Math.round(dpi / 96 * 100)}%${dpi === 96 ? " (100% = 96 DPI)" : `  (${dpi} DPI)`}`);

    // The browser window's own size in screen pixels at the chosen scale, made whole for that scale.
    const windowSize = dpi => {
        const k = 96 / gcd(96, dpi); // logical pixels per whole step
        const logical = axis => Math.max(320 * 96 / dpi, Math.floor((axis === 0 ? innerWidth : innerHeight) / k) * k);
        return [logical(0) * dpi / 96, logical(1) * dpi / 96].map(Math.round);
    };
    const preset = `${initial.width}x${initial.height}`;
    resolution.value = [...resolution.options].some(o => o.value === preset) ? preset : "custom";
    widthInput.value = initial.width; heightInput.value = initial.height;
    dpiSelect.value = String(scaleDpis.includes(initial.dpi) ? initial.dpi : 96);
    form.elements.style.value = initial.style === "classic" ? "classic" : "windows11";
    form.elements.taskbar.checked = initial.taskbar !== false;

    function current() {
        const dpi = Number(dpiSelect.value);
        let width, height;
        if (resolution.value === "custom") [width, height] = [Number(widthInput.value), Number(heightInput.value)];
        else if (resolution.value === "window") [width, height] = windowSize(dpi);
        else [width, height] = resolution.value.split("x").map(Number);
        return { width, height, dpi, style: form.elements.style.value, taskbar: form.elements.taskbar.checked };
    }
    function validate() {
        custom.hidden = resolution.value !== "custom";
        const options = current();
        let problem = "";
        try { resolveDisplay(options); } catch (error) { problem = error.message.replace(/^Win32Web display: /, ""); }
        if (!problem && (!wholeAt(options.width, options.dpi) || !wholeAt(options.height, options.dpi)))
            problem = `At ${Math.round(options.dpi / 96 * 100)}% the width and height must be multiples of ${step(options.dpi)} ` +
                "(an app that is not DPI aware sees the screen at 100%, and that size must be whole).";
        const logical = `${Math.round(options.width * 96 / options.dpi)} × ${Math.round(options.height * 96 / options.dpi)}`;
        note.textContent = problem || `${options.width} × ${options.height} pixels at ${options.dpi} DPI; ` +
            `apps that are not DPI aware see ${logical}.`;
        note.classList.toggle("shell-error", !!problem);
        launch.disabled = !!problem;
        return problem ? null : options;
    }
    form.addEventListener("input", validate);
    form.addEventListener("change", validate);
    form.addEventListener("submit", event => {
        event.preventDefault();
        const options = validate();
        if (!options) return;
        root.classList.add("shell-leaving");
        setTimeout(() => root.remove(), 220);
        done(options);
    });
    validate();
    doc.body.append(root);
    launch.focus();
}

// Places the screen element in the stage, scaled to fit (mode "contain") or unscaled (mode "none"),
// and keeps it fitted as the browser window changes.
export function fitScreen(stage, screen, mode) {
    stage.classList.toggle("shell-fit-none", mode === "none");
    function fit() {
        const width = screen.offsetWidth, height = screen.offsetHeight;
        if (mode === "none" || !width || !height) { screen.style.transform = ""; screen.classList.remove("shell-smooth"); return; }
        const scale = Math.min(stage.clientWidth / width, stage.clientHeight / height);
        screen.style.transform = `translate(-50%, -50%) scale(${scale})`;
        screen.dataset.fitScale = String(scale);
        // Whole scales keep the windows' pixels sharp (pixelated); any other scale resamples them
        // smoothly, which loses less than dropping pixels would.
        screen.classList.toggle("shell-smooth", !Number.isInteger(scale));
    }
    new ResizeObserver(fit).observe(stage);
    new ResizeObserver(fit).observe(screen);
    fit();
    return fit;
}

// The log as a drop-down console. Returns toggle(open?).
export function attachConsole(out) {
    out.classList.add("shell-console");
    out.setAttribute("aria-label", "Console");
    out.tabIndex = -1;
    let open = false;
    const toggle = (value = !open) => {
        open = value;
        out.classList.toggle("shell-console-open", open);
        out.setAttribute("aria-hidden", String(!open));
        if (open) out.scrollTop = out.scrollHeight;
    };
    // Follow new output while the view is at the bottom.
    let atBottom = true;
    out.addEventListener("scroll", () => { atBottom = out.scrollTop + out.clientHeight >= out.scrollHeight - 4; });
    new MutationObserver(() => { if (atBottom) out.scrollTop = out.scrollHeight; }).observe(out, { childList: true, characterData: true, subtree: true });
    // Capture phase on the window: the toggle key never reaches the desktop's keyboard input.
    addEventListener("keydown", event => {
        if (event.code !== "Backquote" || event.ctrlKey || event.altKey || event.metaKey) return;
        if (event.target instanceof HTMLInputElement || event.target instanceof HTMLSelectElement) return;
        event.preventDefault();
        event.stopPropagation();
        if (!event.repeat) toggle();
    }, true);
    addEventListener("keyup", event => { if (event.code === "Backquote" && !event.ctrlKey && !event.altKey && !event.metaKey) event.stopPropagation(); }, true);
    addEventListener("keydown", event => { if (event.key === "Escape" && open) { event.stopPropagation(); event.preventDefault(); toggle(false); } }, true);
    toggle(false);
    return toggle;
}
