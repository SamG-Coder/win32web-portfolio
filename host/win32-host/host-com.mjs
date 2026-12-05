// Win32Web: COM objects the host hands to Windows code (type libraries, standard accessible objects): a vtable of
// host functions as guest function pointers, and objects that answer QueryInterface for their interfaces and count
// references. Objects live as long as the launch (their Release only counts), as the system's cached objects do.
//
// functionPointer(signature, fn): a host function as a guest-callable function pointer (the adapter's thunk).
// allocate(state, bytes): fixed guest memory.

const S_OK = 0, E_NOINTERFACE = 0x80004002 | 0, E_POINTER = 0x80004003 | 0;
export const iidUnknown = "00000000-0000-0000-c000-000000000046";

export function guidText(state, at) {
    const b = new Uint8Array(state.memory.buffer, at >>> 0, 16), hex = i => b[i].toString(16).padStart(2, "0");
    return [3, 2, 1, 0].map(hex).join("") + "-" + [5, 4].map(hex).join("") + "-" + [7, 6].map(hex).join("") + "-" +
        [8, 9].map(hex).join("") + "-" + [10, 11, 12, 13, 14, 15].map(hex).join("");
}

// owner: the name used in diagnostics ("oleaut32", "oleacc").
export function createHostComObjects({ owner, functionPointer, allocate }) {
    const failNamed = problem => Error("Win32Web " + owner + ": " + problem);
    const view = state => new DataView(state.memory.buffer);
    // Every interface pointer of an object maps to the object's one record: { primary, pointers: iid -> address,
    // references, fields }. QueryInterface(IUnknown) answers the primary pointer, so COM identity holds.
    const objects = new Map();

    const host = {
        failNamed,
        // A method slot: body(state, this, ...args) runs with the state of the call that built the vtable.
        method(state, signature, body) {
            if (!functionPointer) throw failNamed("host COM objects need the launch's host function pointers");
            return functionPointer(signature, (...args) => body(state, ...args));
        },
        // A method that is a named error when called.
        notModelled(state, signature, name, reason) {
            return host.method(state, signature, () => { throw failNamed(name + " is not modelled (" + reason + ")"); });
        },
        // IUnknown's three slots. QueryInterface answers the object's interfaces; unknownInterface(iid) decides any
        // other: undefined is E_NOINTERFACE, or it throws its own named error.
        unknown(state, unknownInterface) {
            return [
                host.method(state, "stdcall:i32(p32,p32,p32)", (s, object, iid, result) => {
                    if ((result >>> 0) === 0) return E_POINTER;
                    const asked = guidText(s, iid), record = objects.get(object >>> 0);
                    const answer = asked === iidUnknown ? record.primary : record.pointers.get(asked);
                    if (answer === undefined) {
                        unknownInterface?.(asked, record);
                        view(s).setUint32(result >>> 0, 0, true);
                        return E_NOINTERFACE;
                    }
                    record.references++;
                    view(s).setUint32(result >>> 0, answer, true);
                    return S_OK;
                }),
                host.method(state, "stdcall:u32(p32)", (s, object) => ++objects.get(object >>> 0).references),
                host.method(state, "stdcall:u32(p32)", (s, object) => Math.max(0, --objects.get(object >>> 0).references)),
            ];
        },
        vtable(state, methods) {
            if (!allocate) throw failNamed("host COM objects need guest memory");
            const at = allocate(state, 4 * methods.length);
            methods.forEach((pointer, i) => view(state).setUint32(at + 4 * i, pointer, true));
            return at;
        },
        // A new object (one reference) with the given vtable and interfaces; fields are the host's own data.
        create(state, vtable, iids, fields = {}) {
            return host.createMulti(state, [{ vtable, iids }], fields);
        },
        // A new object with several interfaces, each its own vtable pointer: [{ vtable, iids }], the first primary.
        // Each vtable's methods receive that interface's pointer as `this`; record(this) finds the object.
        createMulti(state, interfaces, fields = {}) {
            const object = allocate(state, 4 * interfaces.length + 4);
            const record = { primary: object, pointers: new Map(), references: 1, fields };
            interfaces.forEach(({ vtable, iids }, i) => {
                view(state).setUint32(object + 4 * i, vtable, true);
                objects.set(object + 4 * i, record);
                for (const iid of iids) record.pointers.set(iid, object + 4 * i);
            });
            return object;
        },
        record: object => objects.get(object >>> 0),
        // The pointer an object answers for an interface, or undefined.
        pointerFor: (object, iid) => objects.get(object >>> 0)?.pointers.get(iid),
        addRef: object => { objects.get(object >>> 0).references++; },
    };
    return host;
}
