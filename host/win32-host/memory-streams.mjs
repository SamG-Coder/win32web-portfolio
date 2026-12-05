// Memory IStreams created by the host (lane D2 of #329, decision 0146): shlwapi!SHCreateMemStream
// copies guest bytes into a stream object whose IStream pointer lives in guest memory, as on
// Windows. GDI+'s stream entries (gdiplus-codecs.mjs) read the bytes back with memoryStream().
//
// Only the host reads these streams. The object's vtable holds no callable slots, so a guest
// call through it (Read, Seek, Release, ...) fails in the decision 0086 COM dispatcher as an
// unregistered receiver; it never runs silently. The objects are never freed. A stream the guest
// implements itself, such as .NET's managed IStream wrapper behind Image.FromStream, is not a
// memory stream: reading it needs lane C2's callback helper (#360).

const pageSize = 65536;
// IStream has 14 methods (IUnknown 3, ISequentialStream 2, IStream 9).
const vtableSlots = 14;
const objectBytes = 8;

// memory -> { streams: Map<pointer, Uint8Array>, vtable, next, limit }
const registries = new WeakMap();

// The bytes of a stream SHCreateMemStream returned in this memory, or undefined.
export function memoryStream(memory, pointer) {
    return registries.get(memory)?.streams.get(pointer >>> 0);
}

export function createMemoryStreams() {
    function registryOf(memory) {
        let registry = registries.get(memory);
        if (!registry) {
            registry = { streams: new Map(), vtable: 0, next: 0, limit: 0 };
            registries.set(memory, registry);
        }
        return registry;
    }
    function allocate(memory, registry, bytes) {
        if (registry.next + bytes > registry.limit) {
            registry.next = memory.grow(1) * pageSize;
            registry.limit = registry.next + pageSize;
        }
        const address = registry.next;
        registry.next += bytes;
        return address;
    }
    return {
        registry: {
            // SHCreateMemStream(pInit, cbInit): a new stream holding a copy of cbInit bytes. A null
            // pInit makes an empty stream (as Windows does when cbInit is 0).
            "shlwapi!SHCreateMemStream"(state, data, size) {
                const memory = state.memory;
                if (!(memory instanceof WebAssembly.Memory))
                    throw Error("StandardWasm shlwapi!SHCreateMemStream reads guest memory, but the host set no state.memory");
                const address = data >>> 0, length = (data >>> 0) === 0 ? 0 : size >>> 0;
                if (address !== 0 && address + length > memory.buffer.byteLength)
                    throw Error("StandardWasm: access violation at native address " + address + " in shlwapi!SHCreateMemStream");
                const bytes = new Uint8Array(memory.buffer, address, length).slice();
                const registry = registryOf(memory);
                if (!registry.vtable) registry.vtable = allocate(memory, registry, 4 * vtableSlots);
                const stream = allocate(memory, registry, objectBytes);
                new DataView(memory.buffer).setUint32(stream, registry.vtable, true);
                registry.streams.set(stream, bytes);
                return stream;
            }
        }
    };
}
