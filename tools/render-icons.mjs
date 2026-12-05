// Renders the desktop icons (tools/icons.html: a WebGL2 scene per app, framed as a rounded tile) with
// headless Edge (playwright-core):
//   assets/icons/<name>.png        64 x 64, embedded in Portfolio.exe for the desktop
//   docs/icons/<name>-256.png      256 x 256, for the README
// The PNGs keep only the chunks GDI+'s decoder needs (IHDR, PLTE, tRNS, IDAT, IEND).
// Usage: node tools/render-icons.mjs <dir containing node_modules/playwright-core>
import { writeFile, mkdir } from 'node:fs/promises';
import { join, dirname } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { createRequire } from 'node:module';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const modules = process.argv[2];
if (!modules) throw Error('usage: node tools/render-icons.mjs <dir with node_modules/playwright-core>');
const { chromium } = createRequire(join(modules, 'x.js'))('playwright-core');
const names = ['clearwater', 'smartimposter', 'lawngrass', 'patc', 'about'];

function stripPng(bytes) {
    const keep = new Set(['IHDR', 'PLTE', 'tRNS', 'IDAT', 'IEND']);
    const parts = [bytes.subarray(0, 8)];
    for (let at = 8; at < bytes.length;) {
        const size = bytes.readUInt32BE(at), type = bytes.toString('latin1', at + 4, at + 8);
        if (keep.has(type)) parts.push(bytes.subarray(at, at + 12 + size));
        at += 12 + size;
    }
    return Buffer.concat(parts);
}

const browser = await chromium.launch({ channel: 'msedge', headless: true, args: ['--enable-unsafe-swiftshader', '--use-angle=swiftshader'] });
const page = await browser.newPage();
page.on('pageerror', e => console.log('page error: ' + e.message));
await page.goto(pathToFileURL(join(root, 'tools', 'icons.html')).href);
await mkdir(join(root, 'docs', 'icons'), { recursive: true });
for (const name of names) {
    for (const [size, out] of [[64, join(root, 'assets', 'icons', name + '.png')], [256, join(root, 'docs', 'icons', name + '-256.png')]]) {
        const url = await page.evaluate(([n, s]) => window.renderIcon(n, s), [name, size]);
        await writeFile(out, stripPng(Buffer.from(url.split(',')[1], 'base64')));
    }
    console.log('rendered', name);
}
await browser.close();
