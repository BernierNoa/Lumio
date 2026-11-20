import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    include: ['{packages,apps,tools}/**/test/**/*.test.{ts,tsx}'],
    setupFiles: ['packages/ui/test/setup.ts'],
    environment: 'node',
  },
});
