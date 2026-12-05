// Win32Web: GDI+'s gamma-corrected source-over (Graphics.CompositingQuality GammaCorrected, and HighQuality, which
// draws the same), recorded on Windows by tools/GdiPlusGammaCompositing: for a solid brush of alpha a (1..254) and
// channel value fg over an opaque destination channel bg, the channel GDI+ writes. Channels blend independently and
// the result does not depend on the pixel's position (both checked by the tool). No closed form reproduced it bit for
// bit, so the table is used as recorded. The snapshot is decoded at load (top-level await).

import snapshot from "./gdiplus-gamma.json" with { type: "json" };

async function inflate(base64) {
    if (typeof DecompressionStream !== "function")
        throw Error("StandardWasm GDI+ gamma-corrected compositing needs DecompressionStream to decode its Windows snapshot.");
    const bytes = Uint8Array.from(atob(base64), c => c.charCodeAt(0));
    const stream = new Blob([bytes]).stream().pipeThrough(new DecompressionStream("deflate-raw"));
    return new Uint8Array(await new Response(stream).arrayBuffer());
}

const table = await inflate(snapshot.table);
if (table.length !== 1 << 24) throw Error("StandardWasm: gdiplus-gamma.json is malformed");
for (let row = 0; row < table.length; row += 256)
    for (let i = row + 1; i < row + 256; i++) table[i] = (table[i] + table[i - 1]) & 0xff;

// The channel GDI+ writes for a brush channel fg of alpha a over an opaque destination channel bg.
export const gammaBlend = (a, fg, bg) => table[(a << 16) | (fg << 8) | bg];
