// Lane E of #329 (issue #274, decisions 0113 and 0114): the non-window platform registries one
// launch adds to its decision 0083 typed native imports. resource-host.mjs registers them with
// one line.
//
// windows: the launch's window state, shared with the USER32 host so process and thread IDs
// agree. apartment: the COM apartment the runtime gave the main thread, "sta" for an
// [STAThread] Main such as WinForms (the default), "mta" otherwise. registry: the read-only
// browser registry snapshot (advapi-host.mjs documents the default). filesystem: the launch's
// platform.win32FileSystem, whose mount holds the files of file-host.mjs (decision 0119). culture: the
// launch culture { locale, uiLanguages } (decision 0124); by default the page's navigator languages. icu:
// the launch's ICU sidecar (createIcuSidecar, lane B) for System.Globalization.Native (decision 0123).
// Every launch also answers CoreCLR's EventPipe provider QCalls with no trace session (decision 0140).
import { windowsPointers } from "./native-imports.mjs";
import { createAccessibilityRegistry } from "./accessibility-host.mjs";
import { createAdvapiRegistry } from "./advapi-host.mjs";
import { createCodePageRegistry } from "./code-page-host.mjs";
import { createClipboardRegistry, createGlobalMemory } from "./clipboard-host.mjs";
import { createTypeLibraryRegistry } from "./typelib-host.mjs";
import { createCommonControlsRegistry } from "./comctl-host.mjs";
import { createEventPipeRegistry } from "./eventpipe-host.mjs";
import { createFileRegistry } from "./file-host.mjs";
import { createGlobalizationRegistry } from "./globalization-host.mjs";
import { createImmRegistry } from "./imm-host.mjs";
import { createKernel32Registry } from "./kernel32-host.mjs";
import { createOleRegistry } from "./ole-host.mjs";
import { createShellRegistry } from "./shell-host.mjs";
import { createSessionNotificationRegistry } from "./wtsapi-host.mjs";
import { createTimeZoneRegistry } from "./time-zone-host.mjs";
export { createWindowState } from "./window-state.mjs";

// functionPointer(signature, fn): a host function as a guest-callable function pointer (the clipboard's COM objects).
export function createPlatformServices({ windows, apartment = "sta", registry, filesystem, culture, icu, timeZone, callFunction, functionPointer }) {
    const ole = createOleRegistry({ apartment, windows, callFunction });
    // Registered type libraries the host models (oleacc's, for WinForms' accessible objects) ahead of ole-host's rules.
    // The host's own COM objects (host-com.mjs) take their vtables and objects from one heap.
    const hostComMemory = createGlobalMemory();
    const allocate = (state, bytes) => hostComMemory.allocate(state, 0, bytes);
    const typeLibraries = createTypeLibraryRegistry({ next: ole, functionPointer, allocate });
    return { ...windowsPointers, ...createKernel32Registry({ windows, culture }), ...ole, ...typeLibraries,
        ...createAdvapiRegistry(registry ? { snapshot: registry } : {}), ...createFileRegistry({ filesystem }),
        ...createCommonControlsRegistry(), ...createImmRegistry({ windows }),
        ...createSessionNotificationRegistry({ windows }), ...createGlobalizationRegistry({ icu }), ...createEventPipeRegistry(), ...createShellRegistry({ windows }), ...createAccessibilityRegistry({ windows, functionPointer, allocate }), ...createTimeZoneRegistry({ timeZone }), ...createCodePageRegistry(),
        ...createClipboardRegistry({ windows, callFunction, functionPointer, coCreateInstance: ole["ole32!CoCreateInstance"] }) };
}
