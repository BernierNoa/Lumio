/**
 * Sorties structurées des workflows : validateur JSON Schema minimal (sous-ensemble) et extraction du JSON d'une
 * réponse d'IA. Pas de dépendance externe : le schéma vient d'un workflow (donc d'un humain ou d'une IA), on
 * n'exécute jamais de regex fournie par lui (pas de `pattern`).
 */

type Json = Record<string, unknown>;
const TYPE_NAMES = new Set(['string', 'number', 'integer', 'boolean', 'object', 'array', 'null']);
const KEYWORDS = new Set([
  'type',
  'properties',
  'required',
  'items',
  'enum',
  'const',
  'additionalProperties',
  'minimum',
  'maximum',
  'minLength',
  'maxLength',
  'minItems',
  'maxItems',
  'description',
  'title',
  '$schema',
]);

const isObj = (v: unknown): v is Json => typeof v === 'object' && v !== null && !Array.isArray(v);

/**
 * Accepte un JSON Schema simple ou un objet descriptif : `{ "summary": "string", "tags": ["string"], "meta": {"n":
 * "number"} }` (toutes les clés sont alors requises).
 */
export function normalizeSchema(schema: unknown): Json {
  if (!isObj(schema)) return {};
  const keys = Object.keys(schema);
  const looksDescriptive =
    keys.length > 0 &&
    !keys.some((k) => KEYWORDS.has(k)) &&
    Object.values(schema).every(
      (v) =>
        (typeof v === 'string' && TYPE_NAMES.has(v)) ||
        isObj(v) ||
        (Array.isArray(v) && v.length === 1),
    );
  if (!looksDescriptive) return schema;
  const describe = (v: unknown): Json => {
    if (typeof v === 'string') return { type: v };
    if (Array.isArray(v)) return { type: 'array', items: describe(v[0]) };
    const o = v as Json;
    return {
      type: 'object',
      properties: Object.fromEntries(Object.entries(o).map(([k, x]) => [k, describe(x)])),
      required: Object.keys(o),
    };
  };
  return describe(schema);
}

function typeOf(v: unknown): string {
  if (v === null) return 'null';
  if (Array.isArray(v)) return 'array';
  return typeof v;
}

function matchesType(t: string, v: unknown): boolean {
  if (t === 'integer') return typeof v === 'number' && Number.isInteger(v);
  if (t === 'number') return typeof v === 'number' && Number.isFinite(v);
  return typeOf(v) === t;
}

/** Erreurs de validation (vide = conforme). */
export function validateJson(
  schemaInput: unknown,
  value: unknown,
  path = '$',
  depth = 0,
): string[] {
  const schema = depth === 0 ? normalizeSchema(schemaInput) : (schemaInput as Json);
  if (depth > 20 || !isObj(schema)) return [];
  const errors: string[] = [];
  const fail = (msg: string) => errors.push(`${path} : ${msg}`);

  if ('const' in schema && JSON.stringify(schema['const']) !== JSON.stringify(value))
    fail(`doit valoir ${JSON.stringify(schema['const'])}`);
  if (
    Array.isArray(schema['enum']) &&
    !schema['enum'].some((e) => JSON.stringify(e) === JSON.stringify(value))
  )
    fail(`doit être l'une des valeurs ${JSON.stringify(schema['enum'])}`);

  const t = schema['type'];
  const types = typeof t === 'string' ? [t] : Array.isArray(t) ? (t as string[]) : [];
  if (types.length && !types.some((x) => matchesType(x, value))) {
    fail(`type attendu ${types.join(' | ')}, reçu ${typeOf(value)}`);
    return errors;
  }

  if (typeof value === 'number') {
    if (typeof schema['minimum'] === 'number' && value < schema['minimum'])
      fail(`doit être ≥ ${schema['minimum']}`);
    if (typeof schema['maximum'] === 'number' && value > schema['maximum'])
      fail(`doit être ≤ ${schema['maximum']}`);
  }
  if (typeof value === 'string') {
    if (typeof schema['minLength'] === 'number' && value.length < schema['minLength'])
      fail(`longueur minimale ${schema['minLength']}`);
    if (typeof schema['maxLength'] === 'number' && value.length > schema['maxLength'])
      fail(`longueur maximale ${schema['maxLength']}`);
  }
  if (Array.isArray(value)) {
    if (typeof schema['minItems'] === 'number' && value.length < schema['minItems'])
      fail(`au moins ${schema['minItems']} élément(s)`);
    if (typeof schema['maxItems'] === 'number' && value.length > schema['maxItems'])
      fail(`au plus ${schema['maxItems']} élément(s)`);
    if (isObj(schema['items']))
      value.forEach((item, i) =>
        errors.push(...validateJson(schema['items'], item, `${path}[${i}]`, depth + 1)),
      );
  }
  if (isObj(value)) {
    const props = isObj(schema['properties']) ? schema['properties'] : {};
    if (Array.isArray(schema['required']))
      for (const k of schema['required'])
        if (typeof k === 'string' && !(k in value)) fail(`propriété requise manquante « ${k} »`);
    for (const [k, sub] of Object.entries(props))
      if (k in value) errors.push(...validateJson(sub, value[k], `${path}.${k}`, depth + 1));
    if (schema['additionalProperties'] === false)
      for (const k of Object.keys(value)) if (!(k in props)) fail(`propriété non prévue « ${k} »`);
  }
  return errors;
}

/** Extrait un JSON d'une réponse d'IA : texte brut, bloc ```json, ou premier objet/tableau équilibré. */
export function extractJson(
  text: string,
): { ok: true; value: unknown } | { ok: false; error: string } {
  const candidates: string[] = [text.trim()];
  const fence = /```(?:json)?\s*([\s\S]*?)```/i.exec(text);
  if (fence) candidates.push(fence[1]!.trim());
  const start = text.search(/[{[]/);
  if (start >= 0) {
    const open = text[start]!;
    const close = open === '{' ? '}' : ']';
    const end = text.lastIndexOf(close);
    if (end > start) candidates.push(text.slice(start, end + 1));
  }
  let lastError = 'aucun JSON trouvé dans la réponse';
  for (const c of candidates) {
    if (!c) continue;
    try {
      return { ok: true, value: JSON.parse(c) };
    } catch (e) {
      lastError = e instanceof Error ? e.message : String(e);
    }
  }
  return { ok: false, error: `JSON invalide (${lastError})` };
}

/** Consigne ajoutée au prompt d'une étape IA/agent ayant un `outputSchema`. */
export function schemaInstruction(schema: unknown): string {
  return `\n\n---\nRéponds UNIQUEMENT avec un JSON valide (sans texte autour, sans bloc de code) conforme à ce schéma JSON :\n${JSON.stringify(normalizeSchema(schema))}`;
}
