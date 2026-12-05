// #232, Stage 891: the System32 modules a desktop (WinForms) launch loads by name at run time, registered in the
// dynamic-library registry (decision 0089) so LoadLibraryExW and GetModuleHandleW find them as on Windows.
//
// - comctl32.dll: Control.CreateParams calls GetModuleHandleW("comctl32.dll"), then PInvoke.LoadComctl32, which
//   tries <StartupPath>\comctl32.dll (a full path the registry never matches: ERROR_MOD_NOT_FOUND, as for a missing
//   file) and then LoadLibraryExW("comctl32.dll", 0, LOAD_LIBRARY_SEARCH_SYSTEM32). A 0 handle throws
//   Win32Exception(LoadDLLError, "comctl32.dll").
// - uxtheme.dll: the visual-styles module whose functions WinForms P/Invokes (uxtheme-host.mjs).
//
// Neither registers GetProcAddress exports. Their implemented functions (comctl-host.mjs, uxtheme-host.mjs) are
// decision 0083 registry entries, reached through the P/Invoke bindings, not through function pointers. So
// GetProcAddress on either handle fails with ERROR_PROC_NOT_FOUND rather than returning a stub. The one GetProcAddress
// WinForms makes here, Application.InitializeComCtlSupportsVisualStyles' "ImageList_WriteEx" probe, runs only with
// visual styles off (with them on it returns true first), and there NULL is what Windows answers too: without
// the visual-styles activation context System32 comctl32 is version 5, which lacks ImageList_WriteEx.
// - msftedit.dll: RichTextBox loads it (LoadLibraryExW) before creating a RICHEDIT50W window; the class itself is
//   always registered here (richedit-class.mjs), so the module needs no exports.
// The modules are loaded on demand (not resident), so GetModuleHandleW fails until a LoadLibraryExW loads them.
export const desktopSystemModules = Object.freeze(["comctl32.dll", "uxtheme.dll", "msftedit.dll"]);

export function registerDesktopSystemModules({ registerLibrary }) {
    for (const name of desktopSystemModules) registerLibrary(name, new Map());
}
