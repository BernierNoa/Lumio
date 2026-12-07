// Génère les icônes desktop (build/icon.png, build/icon.ico) et web (src/renderer/public/) depuis build/icon.svg.
// Usage : node scripts/make-icons.mjs   (les fichiers produits sont commités ; à relancer si le logo change)
import { chromium } from '@playwright/test';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const desktop = join(dirname(fileURLToPath(import.meta.url)), '..');
const root = join(desktop, 'build');
const webPublic = join(desktop, 'src', 'renderer', 'public');
const svg = readFileSync(join(root, 'icon.svg'), 'utf8');
const sizes = [16, 24, 32, 48, 64, 128, 192, 256, 512];

const browser = await chromium.launch(
  process.env.CHROMIUM_PATH ? { executablePath: process.env.CHROMIUM_PATH } : {},
);
async function render(size, bg) {
  const page = await browser.newPage({
    viewport: { width: size, height: size },
    deviceScaleFactor: 1,
  });
  await page.setContent(
    `<style>html,body{margin:0;background:${bg}}svg{display:block;width:${size}px;height:${size}px}</style>${svg}`,
  );
  const buf = await page.screenshot({
    omitBackground: bg === 'transparent',
    clip: { x: 0, y: 0, width: size, height: size },
  });
  await page.close();
  return buf;
}

const png = {};
for (const size of sizes) png[size] = await render(size, 'transparent');
// iOS masque les coins lui-même et remplit la transparence en noir : fond opaque aux couleurs du logo.
const appleTouch = await render(180, '#121220');
await browser.close();

writeFileSync(join(root, 'icon.png'), png[512]);

// ICO : en-tête + entrées PNG (Windows Vista+ accepte le PNG dans l'ICO).
const icoSizes = [16, 24, 32, 48, 64, 128, 256];
const header = Buffer.alloc(6);
header.writeUInt16LE(0, 0);
header.writeUInt16LE(1, 2);
header.writeUInt16LE(icoSizes.length, 4);
let offset = 6 + 16 * icoSizes.length;
const entries = [];
for (const size of icoSizes) {
  const e = Buffer.alloc(16);
  e.writeUInt8(size === 256 ? 0 : size, 0);
  e.writeUInt8(size === 256 ? 0 : size, 1);
  e.writeUInt16LE(1, 4);
  e.writeUInt16LE(32, 6);
  e.writeUInt32LE(png[size].length, 8);
  e.writeUInt32LE(offset, 12);
  offset += png[size].length;
  entries.push(e);
}
const ico = Buffer.concat([header, ...entries, ...icoSizes.map((s) => png[s])]);
writeFileSync(join(root, 'icon.ico'), ico);

mkdirSync(webPublic, { recursive: true });
writeFileSync(join(webPublic, 'favicon.svg'), svg);
writeFileSync(join(webPublic, 'favicon.ico'), ico);
writeFileSync(join(webPublic, 'apple-touch-icon.png'), appleTouch);
writeFileSync(join(webPublic, 'icon-192.png'), png[192]);
writeFileSync(join(webPublic, 'icon-512.png'), png[512]);
console.log('icônes générées (desktop + web) :', icoSizes.join(', '), '+ 180, 192, 512');
