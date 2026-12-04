import tailwindcss from '@tailwindcss/vite';
import react from '@vitejs/plugin-react';
import { defineConfig } from 'electron-vite';

// CSP stricte en production ; le dev autorise l'inline (React Refresh) et le websocket HMR.
const CSP_PROD =
  "default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; font-src 'self'; img-src 'self' data: blob: http://127.0.0.1:*; media-src 'self' blob: data: http://127.0.0.1:*; connect-src 'self' ws://127.0.0.1:*; frame-src http://127.0.0.1:*; object-src 'none'; base-uri 'none'";
const CSP_DEV =
  "default-src 'self'; script-src 'self' 'unsafe-inline'; style-src 'self' 'unsafe-inline'; font-src 'self'; img-src 'self' data: blob: http://127.0.0.1:* http://localhost:*; media-src 'self' blob: data: http://127.0.0.1:* http://localhost:*; connect-src 'self' ws://localhost:* ws://127.0.0.1:*; frame-src http://127.0.0.1:* http://localhost:*; object-src 'none'";

export default defineConfig(({ command }) => ({
  // Les paquets du workspace (TypeScript) sont embarqués dans le bundle ; les dépendances npm restent externes
  // (sauf electron-updater : `node_modules` n'est pas embarqué dans l'app empaquetée).
  main: { build: { externalizeDeps: { exclude: ['@lumio/protocol', 'electron-updater'] } } },
  preload: {
    // Un preload sandboxé doit être en CommonJS.
    build: {
      externalizeDeps: { exclude: ['@lumio/protocol'] },
      rollupOptions: { output: { format: 'cjs', entryFileNames: '[name].cjs' } },
    },
  },
  renderer: {
    plugins: [
      react(),
      tailwindcss(),
      {
        name: 'lumio-csp',
        transformIndexHtml: (html: string) =>
          html.replace('__CSP__', command === 'serve' ? CSP_DEV : CSP_PROD),
      },
    ],
  },
}));
