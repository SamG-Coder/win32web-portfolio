// Win32Web: comctl32's window subclassing (SetWindowSubclass, DefSubclassProc, RemoveWindowSubclass,
// GetWindowSubclass), as documented: the first subclass of a window replaces its window procedure with a master
// procedure that calls the window's subclass procedures, newest first; each passes a message on with
// DefSubclassProc, and the last DefSubclassProc calls the window's original procedure. A subclass is keyed by its
// procedure and ID; setting it again replaces its reference data. Removing the last subclass restores the original
// procedure. GetWindowLongPtr(GWLP_WNDPROC) meanwhile reads the master procedure, as it reads comctl32's on Windows.
// SUBCLASSPROC: LRESULT (HWND, UINT, WPARAM, LPARAM, UINT_PTR uIdSubclass, DWORD_PTR dwRefData).
//
// The context supplies: windowProcedure(hwnd) / setWindowProcedure(hwnd, token) (GWLP_WNDPROC), makeProcedure(fn)
// (a callable WNDPROC token for a JS function), callProcedure(token, hwnd, message, wParam, lParam) (a WNDPROC call)
// and callSubclass(proc, hwnd, message, wParam, lParam, id, refData).

export function createWindowSubclasses(windows, { windowProcedure, setWindowProcedure, makeProcedure, callProcedure, callSubclass }) {
    const subclassed = new Map();   // hwnd -> { original, master, chain: [{ proc, id, ref }] newest first, depth: [] }
    let master = 0;                 // one master procedure serves every window

    function dispatch(hwnd, message, wParam, lParam) {
        const record = subclassed.get(hwnd >>> 0);
        if (!record) throw Error("Win32Web: comctl32's master subclass procedure called for a window without subclasses");
        return callAt(record, 0, hwnd, message, wParam, lParam);
    }
    function callAt(record, index, hwnd, message, wParam, lParam) {
        if (index >= record.chain.length) return callProcedure(record.original, hwnd, message, wParam, lParam);
        const { proc, id, ref } = record.chain[index];
        record.depth.push(index);
        try { return callSubclass(proc, hwnd, message, wParam, lParam, id, ref); }
        finally { record.depth.pop(); }
    }

    return {
        "comctl32!SetWindowSubclass"(state, hwnd, proc, id, ref) {
            hwnd >>>= 0; proc >>>= 0; id >>>= 0;
            if (!windows.hasWindow(hwnd) || proc === 0) return 0;
            let record = subclassed.get(hwnd);
            if (!record) {
                master ||= makeProcedure(dispatch);
                record = { original: windowProcedure(hwnd) >>> 0, chain: [], depth: [] };
                subclassed.set(hwnd, record);
                setWindowProcedure(hwnd, master);
            }
            const existing = record.chain.find(entry => entry.proc === proc && entry.id === id);
            if (existing) existing.ref = ref >>> 0;
            else record.chain.unshift({ proc, id, ref: ref >>> 0 });
            return 1;
        },
        "comctl32!GetWindowSubclass"(state, hwnd, proc, id, refOut) {
            const record = subclassed.get(hwnd >>> 0);
            const entry = record?.chain.find(e => e.proc === proc >>> 0 && e.id === id >>> 0);
            if (!entry) return 0;
            if ((refOut >>> 0) !== 0) new DataView(state.memory.buffer).setUint32(refOut >>> 0, entry.ref, true);
            return 1;
        },
        "comctl32!RemoveWindowSubclass"(state, hwnd, proc, id) {
            hwnd >>>= 0;
            const record = subclassed.get(hwnd);
            const at = record ? record.chain.findIndex(e => e.proc === proc >>> 0 && e.id === id >>> 0) : -1;
            if (at < 0) return 0;
            if (record.depth.length)
                throw Error("Win32Web: comctl32!RemoveWindowSubclass while that window's subclass procedures are running is not implemented");
            record.chain.splice(at, 1);
            if (record.chain.length === 0) {
                subclassed.delete(hwnd);
                if (windows.hasWindow(hwnd)) setWindowProcedure(hwnd, record.original);
            }
            return 1;
        },
        // The next subclass procedure below the one running for hwnd, or the original window procedure.
        "comctl32!DefSubclassProc"(state, hwnd, message, wParam, lParam) {
            const record = subclassed.get(hwnd >>> 0);
            if (!record || record.depth.length === 0)
                throw Error("Win32Web: comctl32!DefSubclassProc outside a subclass procedure of that window is not implemented");
            return callAt(record, record.depth.at(-1) + 1, hwnd, message, wParam, lParam);
        },
    };
}
