import {
  _electron as electron,
  expect,
  type ElectronApplication,
  type Page,
} from '@playwright/test';
import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));
export const appDir = resolve(here, '..');
export const fixtures = resolve(appDir, '../../packages/core/test/fixtures');
export const screenshotsDir = resolve(appDir, '../../docs/screenshots');
const electronPath = createRequire(import.meta.url)('electron') as string;

export const newUserData = () => mkdtempSync(join(tmpdir(), 'lumio-e2e-'));

/** Fichier d'état de connexion Claude simulé (`ok` | `not_logged_in`) pour les tests e2e. */
export function claudeStateFile(state: 'ok' | 'not_logged_in' = 'ok'): string {
  const f = join(mkdtempSync(join(tmpdir(), 'lumio-e2e-claude-')), 'state');
  writeFileSync(f, state);
  return f;
}

export interface Launched {
  app: ElectronApplication;
  page: Page;
  errors: string[];
  /** Tout ce que le processus principal (et le core) a écrit sur stdout/stderr. */
  output: () => string;
}

/** Lance l'app compilée avec le moteur `fake` (aucun appel à Claude, aucun quota consommé). */
export async function launch(
  userData: string,
  env: Record<string, string> = {},
): Promise<Launched> {
  const app = await electron.launch({
    executablePath: electronPath,
    args: [appDir, ...(process.platform === 'linux' ? ['--no-sandbox'] : [])],
    env: {
      ...(process.env as Record<string, string>),
      LUMIO_USER_DATA: userData,
      LUMIO_ENGINE: 'fake',
      LUMIO_FAKE_DELAY: '60',
      LUMIO_E2E_CLAUDE_STATE_FILE: claudeStateFile('ok'),
      LUMIO_E2E_HOOKS: '1',
      ...env,
    },
  });
  let out = '';
  app.process().stdout?.on('data', (d) => (out += String(d)));
  app.process().stderr?.on('data', (d) => (out += String(d)));
  const page = await app.firstWindow();
  const errors: string[] = [];
  page.on('console', (m) => m.type() === 'error' && errors.push(m.text()));
  page.on('pageerror', (e) => errors.push(e.message));
  await page.waitForSelector('[data-testid="new-chat"]');
  return { app, page, errors, output: () => out };
}

export async function send(page: Page, text: string): Promise<void> {
  const box = page.getByLabel('Message', { exact: true });
  await box.click();
  await box.fill(text);
  await box.press('Enter');
}

/** Dossier de projet de test : dépôt git factice (branche `main`) avec quelques fichiers. */
export function makeProject(name: string): string {
  const dir = join(mkdtempSync(join(tmpdir(), 'lumio-e2e-proj-')), name);
  mkdirSync(join(dir, '.git'), { recursive: true });
  mkdirSync(join(dir, 'src'), { recursive: true });
  writeFileSync(join(dir, '.git', 'HEAD'), 'ref: refs/heads/main\n');
  writeFileSync(join(dir, 'README.md'), '# Projet de test\n');
  writeFileSync(join(dir, 'src', 'app.ts'), 'export const a = 1;\n');
  return dir;
}

export async function openCodeTab(page: Page): Promise<void> {
  await page.getByRole('button', { name: 'Code', exact: true }).click();
  await page.waitForSelector('[data-testid="add-project"]');
}

/** Ouvre une vue secondaire via le lanceur Bento « Outils » de la barre supérieure. */
export async function openToolRoute(page: Page, label: string): Promise<void> {
  await page.getByTestId('tools-launcher').click();
  const popover = page.getByTestId('tools-popover');
  await expect(popover).toBeVisible();
  await popover.getByRole('menuitem', { name: new RegExp(`^${label}`) }).click();
}

/** Vrai dépôt Git (identité locale, un commit initial) pour les tests de diff et de commit. */
export function makeRealRepo(name: string): string {
  const dir = join(mkdtempSync(join(tmpdir(), 'lumio-e2e-repo-')), name);
  mkdirSync(join(dir, 'src'), { recursive: true });
  const git = (...args: string[]) => execFileSync('git', args, { cwd: dir, stdio: 'pipe' });
  git('init', '-q', '-b', 'main');
  git('config', 'user.name', 'Testeur');
  git('config', 'user.email', 'testeur@example.com');
  git('config', 'commit.gpgsign', 'false');
  writeFileSync(join(dir, 'README.md'), '# Projet\n');
  writeFileSync(join(dir, 'src', 'app.ts'), 'export const a = 1;\nexport const b = 2;\n');
  git('add', '-A');
  git('commit', '-q', '-m', 'initial');
  return dir;
}

/** Dossier simple, sans Git. */
export function makePlainDir(name: string): string {
  const dir = join(mkdtempSync(join(tmpdir(), 'lumio-e2e-plain-')), name);
  mkdirSync(dir, { recursive: true });
  writeFileSync(join(dir, 'notes.txt'), 'bonjour\n');
  return dir;
}

/**
 * Choisit une option dans une liste `Select` de l'app (bouton + liste déroulante). Réessaie : juste après le
 * démarrage, l'interface se remonte une fois quand la vérification de Claude se termine (la liste s'est alors fermée).
 */
export async function pick(page: Page, testId: string, value: string): Promise<void> {
  await expect(async () => {
    await page.getByTestId(testId).click({ timeout: 4000 });
    await page
      .locator(`[role="listbox"] [role="option"][data-value="${value}"]`)
      .click({ timeout: 4000 });
  }).toPass({ timeout: 30_000 });
}
