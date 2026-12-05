import { createTempPathHost } from "./temp-path-host.mjs";

// #232: the kernel32 exports a desktop launch registers in the dynamic-library registry (decision 0089), for the
// functions .NET resolves by name at run time rather than through a P/Invoke import. This is the single place desktop
// launches register kernel32 exports; launch.mjs's configureNativeLibraries only calls it.
//
// - GetTempPath2W / GetTempPathW: Path.GetTempPath loads kernel32 with LoadLibraryEx and calls whichever export
//   exists through `delegate* unmanaged<int, char*, uint>`. Without a registered kernel32 the handle is 0 and
//   NativeLibrary.TryGetExport throws ArgumentNullException, which ended WinForms startup in
//   Application.EnableVisualStyles (ThemingScope.CreateActivationContext writes its manifest to a temp file).
//   `tempDirectory` is the launch mount's writable Temp directory (launchFileSystem).
//
// kernel32 is resident: every Win32 process has it mapped, so GetModuleHandleW("kernel32.dll") succeeds before any
// LoadLibraryEx. WinForms' LoadLibraryFromSystemPathIfAvailable checks exactly that before it loads comctl32 from
// System32 (#232, Stage 891).
const getTempPathSignature = "platform:u32(i32,p32)";

export function registerDesktopKernel32({ memory, errors, registerLibrary }, tempDirectory) {
    const temp = createTempPathHost(memory, tempDirectory, errors);
    registerLibrary("kernel32", new Map([
        ["GetTempPath2W", { signature: getTempPathSignature, invoke: temp.getTempPath2W }],
        ["GetTempPathW", { signature: getTempPathSignature, invoke: temp.getTempPathW }]
    ]), true);
}
