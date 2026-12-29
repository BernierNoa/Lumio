import tailwindcss from '@tailwindcss/vite';
import react from '@vitejs/plugin-react';
import { fileURLToPath } from 'node:url';
import { defineConfig } from 'vite';

/**
 * Interface web (docs/web.md) : le même renderer, servi par le cœur lancé avec `--web`. Pas de preload : l'amorçage
 * passe par `/api/web/*` (voir src/renderer/src/host/web-host.ts). Le cœur envoie aussi ce CSP en en-tête HTTP
 * (packages/core/src/web.ts) ; la balise ne sert que de filet.
 */
const CSP_WEB =
  "default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; font-src 'self'; img-src 'self' data: blob:; media-src 'self' blob: data:; connect-src 'self'; frame-src 'self'; object-src 'none'; base-uri 'none'";

export default defineConfig({
  root: fileURLToPath(new URL('./src/renderer', import.meta.url)),
  base: './',
  plugins: [
    react(),
    tailwindcss(),
    {
      name: 'lumio-csp',
      transformIndexHtml: (html: string) => html.replace('__CSP__', CSP_WEB),
    },
  ],
  build: {
    outDir: fileURLToPath(new URL('./out/web', import.meta.url)),
    emptyOutDir: true,
  },
});
