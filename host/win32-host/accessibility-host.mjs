// Decision 0150 (Stage 418), lane E of #329: the accessibility entries the WinForms reference app binds before
// its first idle (lane F's Stage 401 capture): OLEACC CreateStdAccessibleObject and LresultFromObject, and
// UIAutomationCore UiaClientsAreListening and UiaRaiseAutomationEvent.
//
// A launch has no assistive technology attached: no UI Automation client listens, and no MSAA client sends
// WM_GETOBJECT. UiaClientsAreListening therefore reports FALSE, so WinForms raises no UIA events. (Windows
// often reports TRUE, because system components listen; Stage 418 records that as a profile difference.)
// The other entries answer the inputs Windows rejects with its recorded codes.
//
// Win32Web: CreateStdAccessibleObject for a live window answers a host standard accessible object (host-com.mjs): it
// answers QueryInterface for IUnknown, IDispatch and IAccessible and counts references, as WinForms' ControlAccessibleObject
// needs to hold one (it asks when a control's accessible object is created, e.g. keyboard editing in a DataGridView).
// What it would describe (its IAccessible and IDispatch methods) only serves an accessibility client, which a launch
// does not have, so every method, IEnumVARIANT's enumeration and the standard object's other interfaces
// (IServiceProvider, IAccIdentity) are named errors, except what the client object (OBJID_CLIENT) says of itself:
// accLocation, get_accRole and get_accState (Wine's oleacc client object). IOleWindow::GetWindow answers the window. Marshalling an object (LresultFromObject) stays diagnosed.
import { nativeBytes } from "./native-imports.mjs";
import { createHostComObjects, guidText, iidUnknown } from "./host-com.mjs";

const eInvalidArg = 0x80070057 | 0, eFail = 0x80004005 | 0;
const uiaRootObjectId = -25;

const iidDispatch = "00020400-0000-0000-c000-000000000046", iidAccessible = "618736e0-3c3d-11cf-810c-00aa00389b71";
// The standard accessible object's other interfaces (documented), which are not modelled.
const iidOleWindow = "00000114-0000-0000-c000-000000000046", iidEnumVariant = "00020404-0000-0000-c000-000000000046";
const standardOnly = {
    "6d5140c1-7436-11ce-8034-00aa006009fa": "IServiceProvider", "7852b78d-1cfd-41c1-a615-9c0c85960b5f": "IAccIdentity" };

// functionPointer and allocate as host-com.mjs takes them (the launch's thunks and guest memory).
// windows: the launch's window state (the client object's location and state).
export function createAccessibilityRegistry({ windows, functionPointer, allocate } = {}) {
    const com = createHostComObjects({ owner: "oleacc", functionPointer, allocate });
    let vtable = 0, oleWindowVtable = 0, enumVtable = 0;
    const why = "a launch has no accessibility client to describe the window to";
    // IOleWindow (documented): GetWindow answers the window the object was made for; ContextSensitiveHelp is not modelled.
    function buildOleWindow(state) {
        return com.vtable(state, [
            ...com.unknown(state, asked => {
                if (standardOnly[asked]) throw com.failNamed("the standard accessible object's " + standardOnly[asked] + " is not modelled (" + why + ")");
            }),
            com.method(state, "stdcall:i32(p32,p32)", (s, object, result) => {
                if ((result >>> 0) === 0) return 0x80004003 | 0; // E_POINTER
                new DataView(s.memory.buffer).setUint32(result >>> 0, com.record(object).fields.window, true);
                return 0;
            }),
            com.notModelled(state, "stdcall:i32(p32,i32)", "standard IOleWindow::ContextSensitiveHelp", why),
        ]);
    }
    // IEnumVARIANT (the object's children): held by WinForms' ControlAccessibleObject; enumerating is not modelled.
    function buildEnum(state) {
        const no = (signature, name) => com.notModelled(state, signature, "standard IEnumVARIANT::" + name, why);
        return com.vtable(state, [
            ...com.unknown(state, asked => {
                if (standardOnly[asked]) throw com.failNamed("the standard accessible object's " + standardOnly[asked] + " is not modelled (" + why + ")");
            }),
            no("stdcall:i32(p32,u32,p32,p32)", "Next"),
            no("stdcall:i32(p32,u32)", "Skip"),
            no("stdcall:i32(p32)", "Reset"),
            no("stdcall:i32(p32,p32)", "Clone"),
        ]);
    }
    function build(state) {
        const no = (signature, name) => com.notModelled(state, signature, "standard IAccessible::" + name, why);
        // A VARIANT argument by value arrives as a pointer to it (the wasm32 C ABI passes a multi-field struct
        // indirectly; CoreCLR's unmanaged calls follow it).
        const v = "p32";
        // The client object (OBJID_CLIENT) itself, CHILDID_SELF (VT_I4 0), as Wine's oleacc client object answers;
        // another object or child is a named error. VARIANT (wasm32): vt u16 at 0, the value at 8.
        const view = s => new DataView(s.memory.buffer);
        const self = (s, object, method, variant) => {
            const { window, objectId } = com.record(object).fields;
            if (objectId !== -4) throw com.failNamed("standard IAccessible::" + method + " of object " + objectId + " (not OBJID_CLIENT) is not modelled");
            const at = variant >>> 0, type = view(s).getUint16(at, true), child = view(s).getInt32(at + 8, true);
            if (type !== 3 || child !== 0) throw com.failNamed("standard IAccessible::" + method + " of a child (VARTYPE " + type + ", id " + child + ") is not modelled");
            if (!windows?.hasWindow(window)) return null;
            return window;
        };
        const writeI4 = (s, at, value) => { view(s).setUint16(at >>> 0, 3, true); view(s).setInt32((at >>> 0) + 8, value, true); };
        const E_INVALIDARG = 0x80070057 | 0, E_FAIL = 0x80004005 | 0;
        return com.vtable(state, [
            ...com.unknown(state, asked => {
                if (standardOnly[asked]) throw com.failNamed("the standard accessible object's " + standardOnly[asked] + " is not modelled (" + why + ")");
            }),
            no("stdcall:i32(p32,p32)", "GetTypeInfoCount"),
            no("stdcall:i32(p32,u32,u32,p32)", "GetTypeInfo"),
            no("stdcall:i32(p32,p32,p32,u32,u32,p32)", "GetIDsOfNames"),
            no("stdcall:i32(p32,i32,p32,u32,u32,p32,p32,p32,p32)", "Invoke"),
            no("stdcall:i32(p32,p32)", "get_accParent"),
            no("stdcall:i32(p32,p32)", "get_accChildCount"),
            no(`stdcall:i32(p32,${v},p32)`, "get_accChild"),
            no(`stdcall:i32(p32,${v},p32)`, "get_accName"),
            no(`stdcall:i32(p32,${v},p32)`, "get_accValue"),
            no(`stdcall:i32(p32,${v},p32)`, "get_accDescription"),
            // get_accRole: ROLE_SYSTEM_CLIENT (10).
            com.method(state, `stdcall:i32(p32,${v},p32)`, (s, object, variant, result) => {
                if ((result >>> 0) === 0) return E_INVALIDARG;
                if (self(s, object, "get_accRole", variant) === null) return E_FAIL;
                writeI4(s, result, 10);
                return 0;
            }),
            // get_accState: UNAVAILABLE (0x1) for a disabled window, else FOCUSABLE (0x100000); FOCUSED (0x4) for the
            // focus window; INVISIBLE (0x8000) without WS_VISIBLE.
            com.method(state, `stdcall:i32(p32,${v},p32)`, (s, object, variant, result) => {
                if ((result >>> 0) === 0) return E_INVALIDARG;
                const window = self(s, object, "get_accState", variant);
                if (window === null) return E_FAIL;
                const style = windows.getWindowLong(window, -16, () => {});
                let value = style & 0x08000000 ? 0x1 : 0x100000;
                if ((windows.getFocus() >>> 0) === window) value |= 0x4;
                if (!(style & 0x10000000)) value |= 0x8000;
                writeI4(s, result, value);
                return 0;
            }),
            no(`stdcall:i32(p32,${v},p32)`, "get_accHelp"),
            no(`stdcall:i32(p32,p32,${v},p32)`, "get_accHelpTopic"),
            no(`stdcall:i32(p32,${v},p32)`, "get_accKeyboardShortcut"),
            no("stdcall:i32(p32,p32)", "get_accFocus"),
            no("stdcall:i32(p32,p32)", "get_accSelection"),
            no(`stdcall:i32(p32,${v},p32)`, "get_accDefaultAction"),
            no(`stdcall:i32(p32,i32,${v})`, "accSelect"),
            // accLocation: the client area in screen coordinates (left, top, width, height).
            com.method(state, `stdcall:i32(p32,p32,p32,p32,p32,${v})`, (s, object, x, y, width, height, variant) => {
                if (!(x >>> 0) || !(y >>> 0) || !(width >>> 0) || !(height >>> 0)) return E_INVALIDARG;
                const window = self(s, object, "accLocation", variant);
                const client = window === null ? null : windows.getWindowGeometry(window)?.client;
                if (!client) return E_FAIL;
                [[x, client[0]], [y, client[1]], [width, client[2] - client[0]], [height, client[3] - client[1]]]
                    .forEach(([at, value]) => view(s).setInt32(at >>> 0, value, true));
                return 0;
            }),
            no(`stdcall:i32(p32,i32,${v},p32)`, "accNavigate"),
            no("stdcall:i32(p32,i32,i32,p32)", "accHitTest"),
            no(`stdcall:i32(p32,${v})`, "accDoDefaultAction"),
            no(`stdcall:i32(p32,${v},p32)`, "put_accName"),
            no(`stdcall:i32(p32,${v},p32)`, "put_accValue"),
        ]);
    }
    return {
        // CreateStdAccessibleObject(hwnd, idObject, riid, ppvObject): a null ppvObject is E_INVALIDARG; a null
        // window is E_FAIL with the output cleared.
        "oleacc!CreateStdAccessibleObject": (state, window, objectId, iid, result) => {
            if ((result >>> 0) === 0) return eInvalidArg;
            if ((window >>> 0) === 0) {
                new DataView(nativeBytes(state, result, 4).buffer).setUint32(result >>> 0, 0, true);
                return eFail;
            }
            // A live window's standard object (a new one per call, as Windows makes), asked for by interface.
            vtable ||= build(state);
            oleWindowVtable ||= buildOleWindow(state);
            enumVtable ||= buildEnum(state);
            const asked = guidText(state, iid);
            const view = new DataView(nativeBytes(state, result, 4).buffer);
            if (asked !== iidUnknown && asked !== iidDispatch && asked !== iidAccessible && asked !== iidOleWindow && asked !== iidEnumVariant) {
                if (standardOnly[asked]) throw com.failNamed("CreateStdAccessibleObject for " + standardOnly[asked] + " is not modelled (" + why + ")");
                view.setUint32(result >>> 0, 0, true);
                return 0x80004002 | 0; // E_NOINTERFACE
            }
            const object = com.createMulti(state, [{ vtable, iids: [iidDispatch, iidAccessible] }, { vtable: oleWindowVtable, iids: [iidOleWindow] },
                { vtable: enumVtable, iids: [iidEnumVariant] }], { window: window >>> 0, objectId: objectId | 0 });
            view.setUint32(result >>> 0, com.pointerFor(object, asked) ?? object, true);
            return 0;
        },
        // LresultFromObject(riid, wParam, punk): a null object is E_INVALIDARG.
        "oleacc!LresultFromObject": (state, iid, wParam, unknown) => {
            if ((unknown >>> 0) === 0) return eInvalidArg;
            throw new Error("StandardWasm: oleacc LresultFromObject is not modelled: a launch has no MSAA clients to marshal to.");
        },
        "uiautomationcore!UiaClientsAreListening": () => 0,
        // Decision 0157 (Stage 492): the entries lane F's interaction capture (#474) shows WinForms binding when text
        // changes and when a window closes. A null provider or window gets Windows' recorded codes. A launch hands out no
        // UIA providers, so a real provider or a host provider for a live window is diagnosed.
        // UiaRaiseAutomationPropertyChangedEvent(pProvider, id, oldValue, newValue): each VARIANT arrives as four words
        // (decision 0164) and is not read.
        "uiautomationcore!UiaRaiseAutomationPropertyChangedEvent": (state, provider, propertyId) => {
            if ((provider >>> 0) === 0) return eInvalidArg;
            throw new Error("StandardWasm: uiautomationcore UiaRaiseAutomationPropertyChangedEvent " + propertyId +
                " is not modelled; UiaClientsAreListening reports that no client listens in a launch.");
        },
        // UiaReturnRawElementProvider(hwnd, wParam, lParam, el): with no provider, WinForms' release on close (lParam 0) is
        // 0, and answering UiaRootObjectId is E_INVALIDARG.
        "uiautomationcore!UiaReturnRawElementProvider": (state, window, wParam, lParam, provider) => {
            if ((provider >>> 0) === 0 && lParam === 0) return 0;
            if ((provider >>> 0) === 0 && lParam === uiaRootObjectId) return eInvalidArg;
            throw new Error("StandardWasm: uiautomationcore UiaReturnRawElementProvider for object " + lParam +
                " with provider " + provider + " is not modelled: a launch has no UIA clients to marshal to.");
        },
        // UiaDisconnectProvider(pProvider): releases the references UI Automation clients hold to the provider (documented).
        // A launch has no clients (UiaClientsAreListening is FALSE and UiaReturnRawElementProvider never hands a provider
        // out), so none holds one: S_OK with nothing to release. WinForms calls it as a control's window is destroyed.
        "uiautomationcore!UiaDisconnectProvider": (state, provider) => {
            if ((provider >>> 0) === 0) return eInvalidArg;
            return 0;
        },
        // UiaHostProviderFromHwnd(hwnd, ppProvider): a null output or window 0 is E_INVALIDARG (the output cleared).
        "uiautomationcore!UiaHostProviderFromHwnd": (state, window, result) => {
            if ((result >>> 0) === 0) return eInvalidArg;
            if ((window >>> 0) === 0) {
                new DataView(nativeBytes(state, result, 4).buffer).setUint32(result >>> 0, 0, true);
                return eInvalidArg;
            }
            throw new Error("StandardWasm: uiautomationcore UiaHostProviderFromHwnd for window " + window +
                " is not modelled: a launch has no UIA host providers.");
        },
        // UiaRaiseAutomationEvent(pProvider, id): a null provider is E_INVALIDARG.
        "uiautomationcore!UiaRaiseAutomationEvent": (state, provider, eventId) => {
            if ((provider >>> 0) === 0) return eInvalidArg;
            throw new Error("StandardWasm: uiautomationcore UiaRaiseAutomationEvent " + eventId +
                " is not modelled; UiaClientsAreListening reports that no client listens in a launch.");
        },
    };
}
