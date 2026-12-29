import type { Provider } from '@lumio/protocol';

const FILES = import.meta.glob<string>('./brands/*.svg', {
  eager: true,
  query: '?url',
  import: 'default',
});

export interface BrandAsset {
  url: string;
  /** Logo monochrome : teinté avec la couleur du texte. */
  mono: boolean;
}

export const BRAND_ASSETS: ReadonlyMap<string, BrandAsset> = new Map(
  Object.entries(FILES).map(([path, url]) => {
    const file = path.slice(path.lastIndexOf('/') + 1);
    return [file.replace(/(\.mono)?\.svg$/, ''), { url, mono: file.endsWith('.mono.svg') }];
  }),
);

export const PROVIDER_BRAND: Record<Provider, string> = {
  claude: 'claude',
  codex: 'openai',
  agy: 'gemini',
  ollama: 'ollama',
  opencode: 'opencode',
  deepseek: 'deepseek',
};

/** Reconnaissance par le nom du modèle (sans préfixe de compte) ; le premier motif qui correspond l'emporte. */
const MODEL_BRANDS: ReadonlyArray<readonly [RegExp, string]> = [
  [/claude|opus|sonnet|haiku|fable/, 'claude'],
  [/deepseek/, 'deepseek'],
  [/gpt|codex|^o\d/, 'openai'],
  [/gemma/, 'gemma'],
  [/gemini/, 'gemini'],
  [/qwen|qwq/, 'qwen'],
  [/glm/, 'zai'],
  [/kimi|moonshot/, 'kimi'],
  [/minimax/, 'minimax'],
  [/grok/, 'grok'],
  [/mimo/, 'xiaomimimo'],
  [/hunyuan|^hy\d/, 'hunyuan'],
  [/longcat/, 'longcat'],
  [/^muse/, 'muse'],
  [/^step-/, 'stepfun'],
  [/nemotron/, 'nvidia'],
  [/amazon|^nova/, 'nova'],
  [/mi[sx]tral|codestral|devstral|magistral/, 'mistral'],
  [/llama/, 'meta'],
  [/^phi/, 'microsoft'],
  [/^command|cohere/, 'cohere'],
];

/**
 * Marque d'un modèle d'après son identifiant (`opencode-go/kimi-k3` → `kimi`). Modèle inconnu (ex. modèle anonyme
 * proposé par OpenCode) : logo du fournisseur, jamais une marque devinée.
 */
export function brandOfModel(model: string | null | undefined, provider?: Provider): string | null {
  const name = (model ?? '').toLowerCase().split('/').at(-1) ?? '';
  const hit = name ? MODEL_BRANDS.find(([re]) => re.test(name)) : undefined;
  return hit?.[1] ?? (provider ? PROVIDER_BRAND[provider] : null);
}
