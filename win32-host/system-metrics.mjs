// Stage 440 (#329 lane C3, decision 0126): GetSystemMetrics, GetDoubleClickTime and
// SystemParametersInfoW for the values the host's own input and window code depends on. Each value
// is the one the Stage 440 Windows x86 oracle recorded with the default mouse settings of
// Windows 11; a browser cannot read the user's Windows mouse settings, so the launch reports this
// one profile. An index or action without a value here is a host diagnostic, never a zero.

export const mouseMetrics = Object.freeze({
    13: 32, // SM_CXCURSOR
    14: 32, // SM_CYCURSOR
    19: 1, // SM_MOUSEPRESENT
    23: 0, // SM_SWAPBUTTON
    36: 4, // SM_CXDOUBLECLK
    37: 4, // SM_CYDOUBLECLK
    43: 32, // SM_CMOUSEBUTTONS, as the recording machine's pointing devices report it
    68: 4, // SM_CXDRAG
    69: 4, // SM_CYDRAG
    75: 1, // SM_MOUSEWHEELPRESENT
    91: 0 // SM_MOUSEHORIZONTALWHEELPRESENT
});

export const doubleClickTime = 500;

// SystemParametersInfoW actions that return one UINT through pvParam.
export const mouseParameters = Object.freeze({
    0x62: 4, // SPI_GETMOUSEHOVERWIDTH
    0x64: 4, // SPI_GETMOUSEHOVERHEIGHT
    0x66: 400, // SPI_GETMOUSEHOVERTIME
    0x68: 3, // SPI_GETWHEELSCROLLLINES
    0x6c: 3, // SPI_GETWHEELSCROLLCHARS
    0x201c: 2 // SPI_GETMOUSEWHEELROUTING: MOUSEWHEEL_ROUTING_MOUSE_POS ("scroll inactive windows")
});

// Later stages add their metrics (the non-client frame, Stage 443) to the same table.
const metrics = new Map(Object.entries(mouseMetrics).map(([index, value]) => [Number(index), value]));
// Win32Web: the launch is the console session of its own desktop, never a Remote Desktop one (WinForms asks
// before choosing its classic painting paths): SM_REMOTESESSION and SM_REMOTECONTROL are 0.
metrics.set(0x1000, 0);
metrics.set(0x2001, 0);
const parameters = new Map(Object.entries(mouseParameters).map(([action, value]) => [Number(action), value]));

export function addSystemMetrics(values) {
    for (const [index, value] of Object.entries(values)) metrics.set(Number(index), value);
}

export function systemMetric(index) {
    if (!metrics.has(index | 0))
        throw Error(`StandardWasm: user32!GetSystemMetrics has no value for index ${index | 0} in this host`);
    return metrics.get(index | 0);
}

export function systemParameter(action) {
    if (!parameters.has(action >>> 0))
        throw Error(`StandardWasm: user32!SystemParametersInfoW action 0x${(action >>> 0).toString(16)} is not implemented by this host`);
    return parameters.get(action >>> 0);
}

export function createSystemMetricsRegistry() {
    return {
        "user32!GetSystemMetrics": (_state, index) => systemMetric(index),
        "user32!GetDoubleClickTime": () => doubleClickTime,
        "user32!SystemParametersInfoW"(state, action, _parameter, pointer, update) {
            const value = systemParameter(action);
            if ((update >>> 0) !== 0)
                throw Error("StandardWasm: user32!SystemParametersInfoW with update flags is not implemented by this host");
            const at = pointer >>> 0;
            if (!(state.memory instanceof WebAssembly.Memory) || at === 0 || at + 4 > state.memory.buffer.byteLength)
                throw Error("StandardWasm: access violation at native address " + at);
            new DataView(state.memory.buffer).setUint32(at, value, true);
            return 1;
        }
    };
}
