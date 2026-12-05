import { nativeBytes } from "./native-imports.mjs";

// CoreCLR's EventPipe QCalls (EventPipeInternal_*, decision 0140) for a launch with no trace session,
// matched against the Windows x86 CLR by Stage 481. EventSource registers every provider twice: with ETW
// (advapi32, decision 0118) and here. With no session, no provider is ever enabled, so the CLR never
// invokes a provider callback and every write is dropped; providers, events and the thread's activity ID
// are still real state.
//
// CLR semantics this keeps (Stage 481):
// - Provider names may repeat: each CreateProvider returns a new provider. GetProvider matches names
//   case-sensitively and returns the earliest live provider of that name, or 0.
// - Every DefineEvent returns a new event handle, even for an identical definition.
// - The EventPipe activity ID is its own per-thread value, separate from ETW's EventActivityIdControl.
//   Control codes are Windows' (1 Get, 2 Set, 3 Create, 4 GetSet, 5 CreateSet); others return 1 and
//   leave the ID. Create makes a random version 4 GUID, as the CLR's minipal_guid_v4_create does.
// Handles the CLR would dereference as native pointers (a deleted provider, an unknown event) are a
// located error here rather than undefined behaviour. Session entries (Enable, GetNextEvent, ...) are
// not registered: a launch cannot start a session, so a reached call stays EntryPointNotFound.
const qcall = "qcall!EventPipeInternal_";
const activityGet = 1, activitySet = 2, activityCreate = 3, activityGetSet = 4, activityCreateSet = 5;
const activitySuccess = 0, activityInvalidControl = 1;
const eventDataSize = 16; // EventProvider.EventData { ulong Ptr; uint Size; uint Reserved }

function readUtf16(state, address) {
    let text = "";
    for (let at = address >>> 0; ; at += 2) {
        const bytes = nativeBytes(state, at, 2);
        const unit = bytes[at] | bytes[at + 1] << 8;
        if (unit === 0) return text;
        text += String.fromCharCode(unit);
    }
}

export function createEventPipeRegistry() {
    // Live providers in creation order: handle -> { name, events: Set<event handle> }.
    const providers = new Map();
    const events = new Map(); // event handle -> provider handle
    // Opaque nonzero handles shared by providers and events, so the two never coincide.
    let nextHandle = 0x10;
    // The launch thread's EventPipe activity ID: 16 bytes, zero until set.
    let activity = new Uint8Array(16);
    const readGuid = (state, address) => nativeBytes(state, address, 16).slice(address >>> 0, (address >>> 0) + 16);
    const writeGuid = (state, address, bytes) => nativeBytes(state, address, 16).set(bytes, address >>> 0);
    function createGuid() {
        const bytes = crypto.getRandomValues(new Uint8Array(16));
        bytes[7] = bytes[7] & 0x0f | 0x40;
        bytes[8] = bytes[8] & 0x3f | 0x80;
        return bytes;
    }
    function liveProvider(handle, entry) {
        if (!providers.has(handle))
            throw new Error("StandardWasm: EventPipeInternal_" + entry + " was given provider handle " + handle +
                ", which is not a live provider (the CLR would dereference it).");
        return providers.get(handle);
    }

    return {
        // CreateProvider(char* providerName, callback, void* callbackContext). No session ever enables a
        // provider, so the callback is never invoked.
        [qcall + "CreateProvider"]: (state, name, callback, context) => {
            const handle = nextHandle++;
            providers.set(handle, { name: readUtf16(state, name), events: new Set() });
            return handle;
        },
        [qcall + "GetProvider"]: (state, name) => {
            const text = readUtf16(state, name);
            for (const [handle, provider] of providers) if (provider.name === text) return handle;
            return 0;
        },
        // DefineEvent(provHandle, eventID, keywords (i64), eventVersion, level, pMetadata, metadataLength)
        [qcall + "DefineEvent"]: (state, provider, eventId, keywords, version, level, metadata, length) => {
            const owner = liveProvider(provider, "DefineEvent");
            if (length >>> 0) nativeBytes(state, metadata, length >>> 0);
            const handle = nextHandle++;
            owner.events.add(handle);
            events.set(handle, provider);
            return handle;
        },
        // DeleteProvider(provHandle): the provider and its events.
        [qcall + "DeleteProvider"]: (state, provider) => {
            for (const event of liveProvider(provider, "DeleteProvider").events) events.delete(event);
            providers.delete(provider);
        },
        // WriteEventData(eventHandle, EventData*, dataCount, activityId*, relatedActivityId*): no session, dropped.
        [qcall + "WriteEventData"]: (state, event, data, count, activityId, relatedActivityId) => {
            if (!events.has(event))
                throw new Error("StandardWasm: EventPipeInternal_WriteEventData was given event handle " + event +
                    ", which belongs to no live provider (the CLR would dereference it).");
            if (count >>> 0) nativeBytes(state, data, (count >>> 0) * eventDataSize);
            if (activityId) nativeBytes(state, activityId, 16);
            if (relatedActivityId) nativeBytes(state, relatedActivityId, 16);
        },
        // EventActivityIdControl(controlCode, Guid* activityId) on the launch's only thread.
        [qcall + "EventActivityIdControl"]: (state, control, address) => {
            switch (control >>> 0) {
                case activityGet: writeGuid(state, address, activity); return activitySuccess;
                case activitySet: activity = readGuid(state, address); return activitySuccess;
                case activityCreate: writeGuid(state, address, createGuid()); return activitySuccess;
                case activityGetSet: {
                    const next = readGuid(state, address);
                    writeGuid(state, address, activity);
                    activity = next;
                    return activitySuccess;
                }
                case activityCreateSet:
                    writeGuid(state, address, activity);
                    activity = createGuid();
                    return activitySuccess;
                default: return activityInvalidControl;
            }
        },
    };
}
