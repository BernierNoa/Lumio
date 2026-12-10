import js from '@eslint/js';
import reactHooks from 'eslint-plugin-react-hooks';
import globals from 'globals';
import { builtinModules } from 'node:module';
import tseslint from 'typescript-eslint';

const nodePatterns = [...builtinModules.map((m) => m), 'node:*'];

/** Règles d'architecture PLAN §2 (doublées par tools/arch-check, qui échoue aussi dans `pnpm test`). */
const rendererRestriction = {
  paths: [
    {
      name: 'electron',
      message: "Le renderer n'importe pas Electron (preload minimal uniquement).",
    },
    { name: '@lumio/core', message: 'Le renderer ne parle au core que par WebSocket (PLAN §2).' },
    ...nodePatterns.map((name) => ({ name, message: 'Aucune API Node dans le renderer.' })),
  ],
  patterns: [
    {
      group: ['@lumio/core/*'],
      message: 'Le renderer ne parle au core que par WebSocket (PLAN §2).',
    },
    {
      group: ['electron/*', 'node-pty', 'better-sqlite3', 'simple-git', '@anthropic-ai/*'],
      message: 'Dépendance réservée au main/core.',
    },
    {
      group: ['**/main/**', '**/preload/**', '**/packages/core/**'],
      message: 'Import relatif interdit hors du renderer.',
    },
  ],
};

const coreRestriction = {
  paths: [{ name: 'electron', message: 'Le core ne dépend pas d’Electron (PLAN §2).' }],
  patterns: [
    {
      group: ['electron/*', '@electron/*', '@lumio/ui', '@lumio/desktop', '**/apps/**'],
      message: 'Le core est indépendant d’Electron, de l’UI et de l’app.',
    },
  ],
};

export default tseslint.config(
  {
    ignores: [
      '.claude/**',
      '**/node_modules/**',
      '**/out/**',
      '**/dist/**',
      'spikes/**',
      'docs/**',
      'packages/core/test/fixtures/**',
    ],
  },
  js.configs.recommended,
  ...tseslint.configs.recommended,
  {
    plugins: { 'react-hooks': reactHooks },
    rules: {
      ...reactHooks.configs.recommended.rules,
      '@typescript-eslint/consistent-type-imports': 'error',
    },
  },
  { files: ['**/*.{ts,tsx,js,cjs,mjs}'], languageOptions: { globals: { ...globals.node } } },
  {
    files: ['apps/desktop/src/renderer/**/*.{ts,tsx}', 'packages/ui/**/*.{ts,tsx}'],
    languageOptions: { globals: { ...globals.browser } },
  },
  {
    files: ['apps/desktop/src/renderer/public/sw.js'],
    languageOptions: { globals: { ...globals.serviceworker } },
  },
  {
    files: ['apps/desktop/src/renderer/**/*.{ts,tsx}'],
    rules: { 'no-restricted-imports': ['error', rendererRestriction] },
  },
  {
    files: ['packages/core/**/*.ts'],
    rules: { 'no-restricted-imports': ['error', coreRestriction] },
  },
  { files: ['**/*.cjs'], rules: { '@typescript-eslint/no-require-imports': 'off' } },
);
