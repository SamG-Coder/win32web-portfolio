import { launchMount, resolveMountPath } from "./long-path-host.mjs";
import { resolveFullPath } from "./full-path-host.mjs";
import { readPath } from "./win32-path-input.mjs";

const moduleResourceFlags = 0x80 | 0x08;
const actctxSize = 32;
const sourceOffset = 8;
const resourceNameOffset = 20;
const moduleOffset = 28;
const invalidParameter = 87;
const invalidHandle = 6;
const noAccess = 998;
const resourceNameNotFound = 1814;
const notSupported = 50, fileInvalid = 1006, cannotGenerateContext = 14001;

// Decision 0120 (Stage 394): what a manifest file's bytes are to CreateActCtxW. Windows' side-by-side
// parser is not reproduced. The host tells apart only what Stage 394 measured: an empty file
// (ERROR_FILE_INVALID), bytes that are not XML at all (ERROR_SXS_CANT_GEN_ACTCTX), and a manifest
// whose root is <assembly xmlns="urn:schemas-microsoft-com:asm.v1" manifestVersion="1.0">. Any
// other XML is diagnosed rather than guessed.
function classifyManifest(bytes) {
    if (bytes.length === 0) return { error: fileInvalid };
    const text = new TextDecoder("utf-8").decode(bytes).replace(/^﻿/u, "");
    if (!/^\s*</u.test(text)) return { error: cannotGenerateContext };
    const root = /^\s*(?:<\?xml[^>]*\?>\s*)?(?:<!--[\s\S]*?-->\s*)*<assembly\b([^>]*)>/u.exec(text);
    if (root && /\bxmlns\s*=\s*"urn:schemas-microsoft-com:asm\.v1"/u.test(root[1]) &&
        /\bmanifestVersion\s*=\s*"1\.0"/u.test(root[1]) && /<\/assembly>\s*$/u.test(text))
        return { manifest: text };
    throw new Error("StandardWasm: CreateActCtxW cannot tell how Windows would parse this manifest file; " +
        "only an asm.v1 <assembly manifestVersion=\"1.0\"> manifest is modelled.");
}

// filesystem: the launch's platform.win32FileSystem, whose mount (long-path-host.mjs) holds the
// manifest files that the lpSource form names.
// runtimeFiles(): when there is no such mount (Win32Web), the files the app's own runtime wrote, such as
// the manifest .NET 12 WinForms writes with System.IO before CreateActCtxW: { read(path) } returning
// { bytes } or { error: <Win32 error> }. With neither, the lpSource form fails with ERROR_NOT_SUPPORTED.
export function createActivationContexts(memory, findManifest, setSystemError, filesystem, runtimeFiles = () => undefined) {
    const contexts = new Map();
    const stack = [];
    let nextHandle = 1;
    let nextCookie = 1;

    function fail(error, result = 0) {
        setSystemError(error);
        return result;
    }

    function createActCtxW(pointer) {
        const address = pointer >>> 0;
        const buffer = memory.buffer;
        if (!address || address > buffer.byteLength - actctxSize) return fail(noAccess, -1);
        // ACTCTXW uses four-byte pointers in the current Wasm32 target.
        const request = new DataView(buffer, address, actctxSize);
        if (request.getUint32(0, true) !== actctxSize) return fail(invalidParameter, -1);
        // ThemingScope.CreateActivationContext(Stream) sets only cbSize and lpSource (Stage 394).
        if (request.getUint32(4, true) === 0) return createFromFile(request.getUint32(sourceOffset, true));
        if (request.getUint32(4, true) !== moduleResourceFlags) return fail(invalidParameter, -1);

        const id = request.getUint32(resourceNameOffset, true);
        if (!id || id > 0xffff) return fail(invalidParameter, -1);
        const manifest = findManifest(request.getUint32(moduleOffset, true), id);
        if (!manifest) return fail(resourceNameNotFound, -1);

        // Keep the original manifest for the browser's side-by-side resolver.
        // At this stage context creation validates resource presence and ABI only.
        const handle = nextHandle++;
        contexts.set(handle, { manifest, references: 1 });
        return handle;
    }

    // The context keeps the manifest text, so deleting the file afterwards changes nothing.
    function createFromFile(source) {
        const files = runtimeFiles();
        if (!filesystem && !files) return fail(notSupported, -1);
        const input = readPath(new DataView(memory.buffer), source >>> 0);
        if (input.error) return fail(input.error, -1);
        if (!filesystem) {
            // The path is the runtime's own (System.IO's), so it is passed through unchanged.
            const file = files.read(input.path);
            if (file.error) return fail(file.error, -1);
            const parsed = classifyManifest(file.bytes);
            if (parsed.error) return fail(parsed.error, -1);
            const handle = nextHandle++;
            contexts.set(handle, { manifest: parsed.manifest, references: 1 });
            return handle;
        }
        const absolute = resolveFullPath(input.path, filesystem.currentDirectory);
        if (absolute.error) return fail(absolute.error, -1);
        const found = resolveMountPath(absolute.result, launchMount(memory, filesystem));
        if (found.error) return fail(found.error, -1);
        if (found.node.children) throw new Error("StandardWasm: CreateActCtxW with a directory as lpSource is not modelled.");
        const parsed = classifyManifest((found.node.data ?? new Uint8Array(0)).subarray(0, found.node.size ?? 0));
        if (parsed.error) return fail(parsed.error, -1);
        const handle = nextHandle++;
        contexts.set(handle, { manifest: parsed.manifest, references: 1 });
        return handle;
    }

    function writeHandle(pointer, value) {
        const address = pointer >>> 0;
        const buffer = memory.buffer;
        if (!address || address > buffer.byteLength - 4) return false;
        new DataView(buffer).setUint32(address, value, true);
        return true;
    }

    function releaseActCtx(handle) {
        const context = contexts.get(handle >>> 0);
        if (context && --context.references === 0) contexts.delete(handle >>> 0);
    }

    function getCurrentActCtx(pointer) {
        const handle = stack.at(-1)?.handle ?? 0;
        if (!writeHandle(pointer, handle)) return fail(noAccess);
        if (handle) contexts.get(handle).references++;
        return 1;
    }

    function activateActCtx(handle, pointer) {
        handle >>>= 0;
        const context = contexts.get(handle);
        if (!context) return fail(invalidHandle);
        if (!writeHandle(pointer, nextCookie)) return fail(noAccess);
        context.references++;
        stack.push({ handle, cookie: nextCookie++ });
        return 1;
    }

    function deactivateActCtx(flags, cookie) {
        if (flags !== 0) return fail(invalidParameter);
        const current = stack.at(-1);
        if (current?.cookie !== (cookie >>> 0)) return fail(invalidParameter);
        stack.pop();
        releaseActCtx(current.handle);
        return 1;
    }

    return { createActCtxW, getCurrentActCtx, activateActCtx, deactivateActCtx, releaseActCtx };
}
