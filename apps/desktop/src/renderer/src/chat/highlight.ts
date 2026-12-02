import type { ShikiThemeId } from '@lumio/ui';
import type { HighlighterCore } from 'shiki/core';

/**
 * Coloration Shiki chargée à la demande (import dynamique) avec le moteur JavaScript :
 * pas de WebAssembly, donc compatible avec la CSP stricte de l'app. Polices et thèmes sont embarqués.
 */
const ALIASES: Record<string, string> = {
  ts: 'typescript',
  js: 'javascript',
  sh: 'bash',
  shell: 'bash',
  zsh: 'bash',
  console: 'bash',
  ps1: 'powershell',
  py: 'python',
  yml: 'yaml',
  md: 'markdown',
  rs: 'rust',
  golang: 'go',
};
const KNOWN = new Set([
  'typescript',
  'javascript',
  'tsx',
  'jsx',
  'json',
  'bash',
  'powershell',
  'python',
  'yaml',
  'markdown',
  'css',
  'html',
  'sql',
  'rust',
  'go',
  'diff',
]);

let promise: Promise<HighlighterCore> | undefined;

function load(): Promise<HighlighterCore> {
  promise ??= (async () => {
    const [{ createHighlighterCore }, { createJavaScriptRegexEngine }] = await Promise.all([
      import('shiki/core'),
      import('shiki/engine/javascript'),
    ]);
    return createHighlighterCore({
      engine: createJavaScriptRegexEngine(),
      themes: [
        import('shiki/dist/themes/github-dark.mjs'),
        import('shiki/dist/themes/vitesse-dark.mjs'),
        import('shiki/dist/themes/catppuccin-mocha.mjs'),
        import('shiki/dist/themes/github-light.mjs'),
        import('shiki/dist/themes/vitesse-light.mjs'),
      ],
      langs: [
        import('shiki/dist/langs/typescript.mjs'),
        import('shiki/dist/langs/javascript.mjs'),
        import('shiki/dist/langs/tsx.mjs'),
        import('shiki/dist/langs/jsx.mjs'),
        import('shiki/dist/langs/json.mjs'),
        import('shiki/dist/langs/bash.mjs'),
        import('shiki/dist/langs/powershell.mjs'),
        import('shiki/dist/langs/python.mjs'),
        import('shiki/dist/langs/yaml.mjs'),
        import('shiki/dist/langs/markdown.mjs'),
        import('shiki/dist/langs/css.mjs'),
        import('shiki/dist/langs/html.mjs'),
        import('shiki/dist/langs/sql.mjs'),
        import('shiki/dist/langs/rust.mjs'),
        import('shiki/dist/langs/go.mjs'),
        import('shiki/dist/langs/diff.mjs'),
      ],
    });
  })();
  return promise;
}

export function resolveLanguage(lang: string | undefined): string {
  const l = (lang ?? '').toLowerCase();
  const name = ALIASES[l] ?? l;
  return KNOWN.has(name) ? name : 'text';
}

/** HTML coloré (déjà échappé par Shiki). */
export async function highlight(
  code: string,
  lang: string | undefined,
  theme: ShikiThemeId = 'github-dark',
): Promise<string> {
  const h = await load();
  return h.codeToHtml(code, { lang: resolveLanguage(lang), theme });
}
