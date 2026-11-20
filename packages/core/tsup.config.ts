import { defineConfig } from 'tsup';

export default defineConfig({
  entry: ['src/index.ts', 'src/bin.ts'],
  format: ['esm'],
  platform: 'node',
  target: 'node22',
  clean: true,
  sourcemap: true,
  // Les paquets du workspace sont embarqués ; les dépendances npm restent externes.
  noExternal: ['@lumio/protocol'],
});
