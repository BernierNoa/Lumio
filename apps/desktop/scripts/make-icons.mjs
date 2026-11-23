// Génère build/icon.png et build/icon.ico depuis build/icon.svg (rendu par Chromium de Playwright).
// Usage : node scripts/make-icons.mjs   (les fichiers produits sont commités ; à relancer si le logo change)
import { chromium } from '@playwright/test';
import { readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..', 'build');
const svg = readFileSync(join(root, 'icon.svg'), 'utf8');
const sizes = [16, 24, 32, 48, 64, 128, 256, 512];

const browser = await chromium.launch(
  process.env.CHROMIUM_PATH ? { executablePath: process.env.CHROMIUM_PATH } : {},
);
const png = {};
for (const size of sizes) {
  const page = await browser.newPage({
    viewport: { width: size, height: size },
    deviceScaleFactor: 1,
  });
  await page.setContent(
    `<style>html,body{margin:0;background:transparent}svg{display:block;width:${size}px;height:${size}px}</style>${svg}`,
  );
  png[size] = await page.screenshot({
    omitBackground: true,
    clip: { x: 0, y: 0, width: size, height: size },
  });
  await page.close();
}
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
writeFileSync(
  join(root, 'icon.ico'),
  Buffer.concat([header, ...entries, ...icoSizes.map((s) => png[s])]),
);
console.log('icônes générées :', icoSizes.join(', '));
