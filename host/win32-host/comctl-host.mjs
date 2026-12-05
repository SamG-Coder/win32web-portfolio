// Issue #274, lane E of #329 (decision 0121): the decision 0083 registry for COMCTL32's
// InitCommonControlsEx, which WinForms calls before creating common controls.
//
// Windows (Stage 410, inside the Common Controls 6 activation context that EnableVisualStyles
// activates) returns TRUE for INITCOMMONCONTROLSEX { dwSize = 8, dwICC } whenever dwICC holds only
// defined ICC_* bits, zero included, and FALSE for another size or an undefined bit. It never
// changes the thread's last error.
//
// On Windows the call also registers the requested window classes. Those classes belong to the
// launch's window manager (lane C's class registry): until it provides a common control class, a
// CreateWindowEx that names one is that registry's located diagnostic, never a silently empty window.
import { nativeBytes } from "./native-imports.mjs";

const definedClasses = 0x0000ffff;

export function createCommonControlsRegistry() {
    return {
        "comctl32!InitCommonControlsEx": (state, request) => {
            const view = new DataView(nativeBytes(state, request, 8).buffer);
            const size = view.getUint32(request >>> 0, true), classes = view.getUint32((request >>> 0) + 4, true);
            return size === 8 && (classes & ~definedClasses) === 0 ? 1 : 0;
        },
        // InitCommonControls (documented): registers the original common control classes and returns nothing.
        // Here the classes are always registered (system-classes.mjs), so there is nothing left to do.
        "comctl32!InitCommonControls": () => 0,
    };
}
