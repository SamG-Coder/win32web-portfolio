// Win32Web: registered type libraries (oleaut32 LoadRegTypeLib) that Windows code loads for its own IDispatch support.
//
// WinForms' AccessibleObject implements IDispatch over IAccessible's type information (AccessibleDispatch), which it loads
// from oleacc.dll's registered type library ({1EA4DBF0-3C3B-11CF-810C-00AA00389B71} 1.1) when the first accessible
// object is created: keyboard navigation in a menu does that. The type information only serves an accessibility client
// calling IDispatch, which no browser page has.
//
// Modelled (documented ITypeLib/ITypeInfo contracts): LoadRegTypeLib of that library answers one host ITypeLib (each
// load AddRef's it, as Windows' type library cache does); ITypeLib::GetTypeInfoOfGuid(IID_IAccessible) answers its
// ITypeInfo; both answer QueryInterface for IUnknown and their own interface and count references (host-com.mjs).
// Not modelled, so diagnosed by name: every other ITypeLib and ITypeInfo method (the type descriptions themselves: an
// IDispatch call on an accessible object), other types of the library, and other type libraries (left to ole-host.mjs).
import { createHostComObjects, guidText } from "./host-com.mjs";

const S_OK = 0, E_INVALIDARG = 0x80070057 | 0;
const iidTypeLib = "00020402-0000-0000-c000-000000000046", iidTypeInfo = "00020401-0000-0000-c000-000000000046";
const accessibilityLibrary = "1ea4dbf0-3c3b-11cf-810c-00aa00389b71", iidAccessible = "618736e0-3c3d-11cf-810c-00aa00389b71";
const why = "the type information only serves IDispatch calls from an accessibility client";

// next: the registry entries this one falls back to (ole-host.mjs's LoadRegTypeLib); functionPointer and allocate as
// host-com.mjs takes them.
export function createTypeLibraryRegistry({ next, functionPointer, allocate }) {
    const com = createHostComObjects({ owner: "oleaut32", functionPointer, allocate });
    let library = 0, accessibleInfo = 0;

    function build(state) {
        const no = (signature, name) => com.notModelled(state, signature, name, why);
        const typeLib = com.vtable(state, [
            ...com.unknown(state),
            no("stdcall:u32(p32)", "ITypeLib::GetTypeInfoCount"),
            no("stdcall:i32(p32,u32,p32)", "ITypeLib::GetTypeInfo"),
            no("stdcall:i32(p32,u32,p32)", "ITypeLib::GetTypeInfoType"),
            // GetTypeInfoOfGuid(guid, ppTInfo)
            com.method(state, "stdcall:i32(p32,p32,p32)", (s, object, guid, result) => {
                if ((result >>> 0) === 0 || (guid >>> 0) === 0) return E_INVALIDARG;
                const asked = guidText(s, guid);
                if (asked !== iidAccessible) throw com.failNamed("ITypeLib::GetTypeInfoOfGuid of {" + asked + "} in the accessibility type library is not modelled");
                com.addRef(accessibleInfo);
                new DataView(s.memory.buffer).setUint32(result >>> 0, accessibleInfo, true);
                return S_OK;
            }),
            no("stdcall:i32(p32,p32)", "ITypeLib::GetLibAttr"),
            no("stdcall:i32(p32,p32)", "ITypeLib::GetTypeComp"),
            no("stdcall:i32(p32,i32,p32,p32,p32,p32)", "ITypeLib::GetDocumentation"),
            no("stdcall:i32(p32,p32,u32,p32)", "ITypeLib::IsName"),
            no("stdcall:i32(p32,p32,u32,p32,p32,p32)", "ITypeLib::FindName"),
            no("stdcall:void(p32,p32)", "ITypeLib::ReleaseTLibAttr"),
        ]);
        const of = name => name + " of IAccessible";
        const typeInfo = com.vtable(state, [
            ...com.unknown(state),
            no("stdcall:i32(p32,p32)", of("ITypeInfo::GetTypeAttr")),
            no("stdcall:i32(p32,p32)", of("ITypeInfo::GetTypeComp")),
            no("stdcall:i32(p32,u32,p32)", of("ITypeInfo::GetFuncDesc")),
            no("stdcall:i32(p32,u32,p32)", of("ITypeInfo::GetVarDesc")),
            no("stdcall:i32(p32,i32,p32,u32,p32)", of("ITypeInfo::GetNames")),
            no("stdcall:i32(p32,u32,p32)", of("ITypeInfo::GetRefTypeOfImplType")),
            no("stdcall:i32(p32,u32,p32)", of("ITypeInfo::GetImplTypeFlags")),
            no("stdcall:i32(p32,p32,u32,p32)", of("ITypeInfo::GetIDsOfNames")),
            no("stdcall:i32(p32,p32,i32,u32,p32,p32,p32,p32)", of("ITypeInfo::Invoke")),
            no("stdcall:i32(p32,i32,p32,p32,p32,p32)", of("ITypeInfo::GetDocumentation")),
            no("stdcall:i32(p32,i32,i32,p32,p32,p32)", of("ITypeInfo::GetDllEntry")),
            no("stdcall:i32(p32,u32,p32)", of("ITypeInfo::GetRefTypeInfo")),
            no("stdcall:i32(p32,i32,i32,p32)", of("ITypeInfo::AddressOfMember")),
            no("stdcall:i32(p32,p32,p32,p32)", of("ITypeInfo::CreateInstance")),
            no("stdcall:i32(p32,i32,p32)", of("ITypeInfo::GetMops")),
            no("stdcall:i32(p32,p32,p32)", of("ITypeInfo::GetContainingTypeLib")),
            no("stdcall:void(p32,p32)", of("ITypeInfo::ReleaseTypeAttr")),
            no("stdcall:void(p32,p32)", of("ITypeInfo::ReleaseFuncDesc")),
            no("stdcall:void(p32,p32)", of("ITypeInfo::ReleaseVarDesc")),
        ]);
        library = com.create(state, typeLib, [iidTypeLib]);
        accessibleInfo = com.create(state, typeInfo, [iidTypeInfo]);
    }

    const loadRegTypeLib = next["oleaut32!LoadRegTypeLib"];
    return {
        // LoadRegTypeLib(rguid, wVerMajor, wVerMinor, lcid, pptlib): oleacc's library 1.0 or 1.1 (the registered 1.1
        // satisfies any 1.x up to it); anything else as before.
        "oleaut32!LoadRegTypeLib": (state, guid, major, minor, lcid, result) => {
            if ((result >>> 0) === 0 || (guid >>> 0) === 0 || guidText(state, guid) !== accessibilityLibrary || (major & 0xffff) !== 1 || (minor & 0xffff) > 1)
                return loadRegTypeLib(state, guid, major, minor, lcid, result);
            if (!library) build(state);
            else com.addRef(library);
            new DataView(state.memory.buffer).setUint32(result >>> 0, library, true);
            return S_OK;
        },
    };
}
