import { readdirSync, readFileSync, statSync } from 'node:fs';
import { builtinModules } from 'node:module';
import { join, posix, relative, sep } from 'node:path';

export interface Violation {
  file: string;
  specifier: string;
  rule: string;
}

interface Zone {
  name: string;
  /** Dossier de la zone, relatif à la racine du dépôt. */
  dir: string;
  /** Spécificateurs interdits (regex sur l'import tel qu'écrit). */
  forbidden: Array<{ re: RegExp; why: string }>;
  /** Si défini : seuls ces spécificateurs « externes » sont autorisés (liste blanche). */
  allowOnly?: RegExp[];
  /** Dossiers (relatifs à la racine) où les imports relatifs ne doivent jamais atterrir. */
  forbiddenDirs?: string[];
  /** Si vrai, un import relatif ne peut pas sortir du dossier de la zone. */
  confineRelative?: boolean;
}

const NODE_BUILTINS = new RegExp(
  `^(node:|(${builtinModules.map((m) => m.replace('/', '\\/')).join('|')})(/|$))`,
);

export const ZONES: Zone[] = [
  {
    name: 'renderer',
    dir: 'apps/desktop/src/renderer',
    forbidden: [
      {
        re: /^@lumio\/core(\/|$)/,
        why: 'le renderer ne parle au core que par WebSocket (PLAN §2.1)',
      },
      {
        re: /^electron(\/|$)/,
        why: "le renderer n'importe pas Electron : tout passe par le preload minimal",
      },
      { re: NODE_BUILTINS, why: 'aucune API Node dans le renderer (nodeIntegration désactivé)' },
      {
        re: /^(node-pty|better-sqlite3|simple-git|@anthropic-ai\/)/,
        why: 'dépendance réservée au core',
      },
    ],
    confineRelative: true,
  },
  {
    name: 'preload',
    dir: 'apps/desktop/src/preload',
    forbidden: [{ re: /^@lumio\/core(\/|$)/, why: 'le preload reste minimal, sans le core' }],
    allowOnly: [/^electron$/],
    confineRelative: true,
  },
  {
    name: 'core',
    dir: 'packages/core',
    forbidden: [
      { re: /^electron(\/|$)/, why: 'le core ne dépend pas d’Electron (PLAN §2.2)' },
      { re: /^@lumio\/ui(\/|$)/, why: 'le core ne dépend pas de l’UI' },
      { re: /^@lumio\/desktop(\/|$)/, why: 'le core ne dépend pas de l’app' },
    ],
    forbiddenDirs: ['apps'],
  },
  {
    name: 'protocol',
    dir: 'packages/protocol',
    forbidden: [
      { re: /^electron(\/|$)/, why: 'le protocole est indépendant d’Electron' },
      {
        re: /^@lumio\/(core|ui|desktop)(\/|$)/,
        why: 'le protocole ne dépend d’aucun autre paquet Lumio',
      },
    ],
    forbiddenDirs: ['apps'],
  },
  {
    name: 'ui',
    dir: 'packages/ui',
    forbidden: [
      { re: /^electron(\/|$)/, why: 'l’UI est indépendante d’Electron' },
      { re: /^@lumio\/(core|desktop)(\/|$)/, why: 'l’UI ne dépend ni du core ni de l’app' },
    ],
    forbiddenDirs: ['apps'],
  },
];

const IMPORT_RE =
  /(?:import|export)\s+(?:type\s+)?(?:[^'"()]*?\s+from\s+)?['"]([^'"]+)['"]|import\(\s*['"]([^'"]+)['"]\s*\)|require\(\s*['"]([^'"]+)['"]\s*\)/g;

export function extractSpecifiers(source: string): string[] {
  const out: string[] = [];
  for (const m of source.matchAll(IMPORT_RE)) {
    const s = m[1] ?? m[2] ?? m[3];
    if (s) out.push(s);
  }
  return out;
}

function inDir(file: string, dir: string): boolean {
  return file === dir || file.startsWith(`${dir}/`);
}

/** Vérifie les imports d'un fichier (chemin relatif à la racine) contre la zone qui le contient. */
export function checkSource(fileInput: string, source: string): Violation[] {
  // Chemins normalisés en POSIX (les zones et les cibles relatives le sont ; sous Windows `sep` vaut `\`).
  const file = fileInput.split(sep).join('/');
  const zone = ZONES.find((z) => inDir(file, z.dir));
  if (!zone) return [];
  const violations: Violation[] = [];
  for (const spec of extractSpecifiers(source)) {
    const isRelative = spec.startsWith('.');
    if (isRelative) {
      const target = posix.resolve('/', posix.dirname(file), spec).slice(1);
      if (zone.confineRelative && !inDir(target, zone.dir)) {
        violations.push({
          file,
          specifier: spec,
          rule: `${zone.name}: import relatif hors de ${zone.dir}`,
        });
      }
      for (const d of zone.forbiddenDirs ?? []) {
        if (inDir(target, d))
          violations.push({
            file,
            specifier: spec,
            rule: `${zone.name}: import relatif vers ${d}/`,
          });
      }
      for (const other of ZONES) {
        if (other !== zone && inDir(target, other.dir) && zone.confineRelative) {
          violations.push({
            file,
            specifier: spec,
            rule: `${zone.name}: import relatif vers ${other.name}`,
          });
        }
      }
      continue;
    }
    for (const f of zone.forbidden) {
      if (f.re.test(spec))
        violations.push({ file, specifier: spec, rule: `${zone.name}: ${f.why}` });
    }
    if (
      zone.allowOnly &&
      !spec.startsWith('@lumio/') &&
      !zone.allowOnly.some((re) => re.test(spec))
    ) {
      violations.push({
        file,
        specifier: spec,
        rule: `${zone.name}: import non autorisé (liste blanche: ${zone.allowOnly.join(', ')})`,
      });
    }
  }
  return violations;
}

const SKIP = new Set(['node_modules', 'out', 'dist', 'test', 'fixtures', '.git']);

function walk(dir: string, acc: string[] = []): string[] {
  for (const name of readdirSync(dir)) {
    if (SKIP.has(name)) continue;
    const p = join(dir, name);
    if (statSync(p).isDirectory()) walk(p, acc);
    else if (/\.(ts|tsx|mts|cts|js|cjs|mjs)$/.test(name)) acc.push(p);
  }
  return acc;
}

/** Vérifie aussi les dépendances déclarées dans les package.json des paquets. */
function checkPackageJson(root: string): Violation[] {
  const rules: Array<{ pkg: string; forbid: RegExp; why: string }> = [
    {
      pkg: 'packages/core',
      forbid: /^(electron|electron-.*|@electron\/.*)$/,
      why: 'core: aucune dépendance Electron',
    },
    {
      pkg: 'packages/core',
      forbid: /^@lumio\/(ui|desktop)$/,
      why: 'core: ne dépend pas de l’UI/app',
    },
    {
      pkg: 'packages/protocol',
      forbid: /^(electron|@lumio\/(core|ui|desktop))$/,
      why: 'protocol: aucune dépendance interne ou Electron',
    },
    {
      pkg: 'packages/ui',
      forbid: /^(electron|@lumio\/(core|desktop))$/,
      why: 'ui: ni Electron, ni core, ni app',
    },
  ];
  const out: Violation[] = [];
  for (const r of rules) {
    const file = join(root, r.pkg, 'package.json');
    const json = JSON.parse(readFileSync(file, 'utf8')) as Record<
      string,
      Record<string, string> | undefined
    >;
    const deps = {
      ...json['dependencies'],
      ...json['devDependencies'],
      ...json['peerDependencies'],
      ...json['optionalDependencies'],
    };
    for (const name of Object.keys(deps)) {
      if (r.forbid.test(name))
        out.push({ file: relative(root, file), specifier: name, rule: r.why });
    }
  }
  return out;
}

export function checkArchitecture(root: string): Violation[] {
  const violations: Violation[] = [];
  for (const zone of ZONES) {
    const dir = join(root, zone.dir);
    for (const abs of walk(dir)) {
      const rel = relative(root, abs).split(sep).join('/');
      violations.push(...checkSource(rel, readFileSync(abs, 'utf8')));
    }
  }
  violations.push(...checkPackageJson(root));
  return violations;
}
