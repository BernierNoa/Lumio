import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    include: ['{packages,apps,tools}/**/test/**/*.test.{ts,tsx}'],
    setupFiles: ['packages/ui/test/setup.ts'],
    environment: 'node',
    // Les tests lancent de vrais processus (git, serveur MCP, pty) : marge pour les machines chargées (CI Windows).
    testTimeout: 20_000,
    hookTimeout: 20_000,
  },
});
