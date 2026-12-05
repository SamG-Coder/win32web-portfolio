// Win32Web: user32 entries imported by their bare name (no A or W suffix).
//
// On Windows, a [DllImport] without ExactSpelling binds "SetWindowLong" to SetWindowLongA (CharSet.Ansi,
// the default) or SetWindowLongW (CharSet.Unicode, or Auto). The browser runtime binds a statically
// linked import by its exact name and does no such probe (coreclr dllimport.cpp, PInvokeOverride), so
// the import arrives here as user32!SetWindowLong. Libraries written for Windows do this: OpenTK's
// GLControl and OpenTK.Windowing.Desktop import SetParent, GetWindowLong(Ptr) and SetWindowLong(Ptr)
// so.
//
// They are bound as Windows binds them, to the A entry. For these entries the A and W forms differ
// only in the window procedure (GWL_WNDPROC / GWLP_WNDPROC, -4): the A form gets and sets an ANSI
// procedure, which Win32Web's window manager does not model, so that index fails with a named error.
// Every other index forwards to the W entry. (SetParent has no A/W forms; it binds as it is.)
const procedureIndex = -4;

export function registerBareNameEntries(registry) {
    const ansiLong = (name, wide) => (state, hwnd, index, ...rest) => {
        if ((index | 0) === procedureIndex)
            throw Error(`Win32Web user32!${name}: GWL_WNDPROC through the ANSI entry (an ANSI window procedure) is not implemented`);
        const target = registry[`user32!${wide}`];
        if (!target) throw Error(`Win32Web user32!${name}: user32!${wide} is not implemented`);
        return target(state, hwnd, index, ...rest);
    };
    registry['user32!GetWindowLong'] ??= ansiLong('GetWindowLong', 'GetWindowLongW');
    registry['user32!SetWindowLong'] ??= ansiLong('SetWindowLong', 'SetWindowLongW');
    // On a 32-bit process Windows' GetWindowLongPtrA/W are GetWindowLongA/W (winuser.h); wasm32 is 32-bit.
    registry['user32!GetWindowLongPtr'] ??= ansiLong('GetWindowLongPtr', 'GetWindowLongW');
    registry['user32!SetWindowLongPtr'] ??= ansiLong('SetWindowLongPtr', 'SetWindowLongW');
}
