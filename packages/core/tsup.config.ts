import { defineConfig } from 'tsup';

export default defineConfig({
  entry: ['src/index.ts', 'src/bin.ts'],
  format: ['esm'],
  platform: 'node',
  target: 'node22',
  clean: true,
  sourcemap: true,
  // Les paquets du workspace sont embarqués ; les dépendances npm restent externes.
  // Les dépendances JS pures sont aussi embarquées : un seul fichier au lieu de centaines de résolutions de
  // modules (très lent sous Windows : antivirus + petits fichiers). Restent externes : modules natifs
  // (better-sqlite3, node-pty), ssh2 (addon optionnel) et le SDK Claude (localise son binaire).
  noExternal: [
    '@lumio/protocol',
    'zod',
    'drizzle-orm',
    'ws',
    'simple-git',
    '@modelcontextprotocol/sdk',
  ],
  banner: {
    js: "import { createRequire as __lumioCreateRequire } from 'node:module'; const require = __lumioCreateRequire(import.meta.url);",
  },
});
