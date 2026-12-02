import { spawn } from 'node:child_process';
import { writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { createRequire } from 'node:module';
import { expect, test, type Page } from '@playwright/test';
import { appDir, claudeStateFile, launch, newUserData, screenshotsDir } from './helpers';

const shoot = process.env['LUMIO_SCREENSHOTS'] === '1';
const snap = async (page: Page, name: string) => {
  if (shoot) await page.screenshot({ path: `${screenshotsDir}/${name}.png` });
};

test('premier lancement non connecté, puis connecté', async () => {
  const state = claudeStateFile('not_logged_in');
  const { app, page } = await launch(newUserData(), {
    LUMIO_E2E_CLAUDE_STATE_FILE: state,
    LUMIO_E2E_OTHERS_STATE: 'not_logged_in',
  });
  await expect(page.getByTestId('welcome')).toBeVisible();
  await expect(page.getByTestId('welcome-steps')).toContainText('claude login');
  await snap(page, 'welcome');
  await page.getByTestId('welcome-terminal').click();
  await expect(page.getByTestId('welcome-terminal-box').locator('.xterm-rows')).toBeVisible();
  writeFileSync(state, 'ok');
  await page.getByTestId('welcome-recheck').click();
  await expect(page.getByTestId('welcome')).toHaveCount(0);
  await expect(page.getByTestId('new-chat')).toBeVisible();
  await app.close();
});

test('Claude non connecté mais un autre CLI connecté : pas d’accueil, Code utilisable', async () => {
  const { app, page } = await launch(newUserData(), {
    LUMIO_E2E_CLAUDE_STATE_FILE: claudeStateFile('not_logged_in'),
  });
  await expect(page.getByTestId('new-chat')).toBeVisible();
  await expect(page.getByTestId('welcome')).toHaveCount(0);
  await app.close();
});

test('palette Ctrl+K, aide Ctrl+/, raccourcis de navigation', async () => {
  const { app, page } = await launch(newUserData());
  await page.keyboard.press('Control+k');
  await expect(page.getByTestId('palette')).toBeVisible();
  await expect(page.getByTestId('palette-input')).toBeFocused();
  await page.getByTestId('palette-input').fill('reglages');
  await expect(page.getByTestId('palette-item')).toHaveCount(1);
  await snap(page, 'palette');
  await page.keyboard.press('Enter');
  await expect(page.getByTestId('palette')).toHaveCount(0);
  await expect(page.getByTestId('settings-general')).toBeVisible();
  await page.keyboard.press('Control+/');
  await expect(page.getByTestId('shortcuts-help')).toContainText('Palette de commandes');
  await snap(page, 'shortcuts-help');
  await page.keyboard.press('Escape');
  await page.keyboard.press('Control+6');
  await expect(page.getByTestId('mcp-add')).toBeVisible();
  await page.keyboard.press('Control+1');
  await expect(page.getByTestId('new-chat')).toBeVisible();
  await page.getByRole('button', { name: 'Chat', exact: true }).focus();
  await page.keyboard.press('ArrowDown');
  await expect(page.getByRole('button', { name: 'Projets', exact: true })).toBeFocused();
  await app.close();
});

test('réglages : version, connecteurs du compte, modèle et mode par défaut', async () => {
  const { app, page } = await launch(newUserData());
  await page.keyboard.press('Control+,');
  await expect(page.getByTestId('version-app')).toHaveText(/^v\d+\.\d+\.\d+$/);
  await expect(page.getByTestId('version-core')).toHaveText(/^v\d+\.\d+\.\d+$/);
  await expect(page.getByTestId('claude-state')).toContainText('Connecté');
  await snap(page, 'settings');
  await page.getByTestId('settings-tab-model').click();
  await page.getByTestId('setting-mode').selectOption('plan');
  await page.getByTestId('setting-model').selectOption('claude-haiku-5-5');
  await page.getByTestId('settings-tab-claude').click();
  const sw = page.getByTestId('setting-connectors');
  await expect(sw).toHaveAttribute('aria-checked', 'false');
  await sw.click();
  await expect(sw).toHaveAttribute('aria-checked', 'true');
  await app.close();
});

test('le cœur redémarre après un plantage, avec un message visible', async () => {
  const { app, page } = await launch(newUserData());
  // Les états du cœur sont relevés dans la page : le redémarrage est très rapide.
  await page.evaluate(() => {
    const w = window as unknown as { __states: string[] };
    w.__states = [];
    window.lumio.core.onStatus((s) => w.__states.push(s.state));
  });
  await app.evaluate(() =>
    (globalThis as unknown as { __lumioTest: { crashCore(): void } }).__lumioTest.crashCore(),
  );
  await expect
    .poll(() => page.evaluate(() => (window as unknown as { __states: string[] }).__states), {
      timeout: 30_000,
    })
    .toEqual(expect.arrayContaining(['restarting', 'ready']));
  await expect(page.getByTestId('new-chat')).toBeEnabled({ timeout: 30_000 });
  await app.close();
});

test('une seule instance à la fois', async () => {
  const userData = newUserData();
  const { app } = await launch(userData);
  const electronPath = createRequire(import.meta.url)('electron') as string;
  const second = spawn(
    electronPath,
    [appDir, ...(process.platform === 'linux' ? ['--no-sandbox'] : [])],
    {
      env: { ...process.env, LUMIO_USER_DATA: userData, LUMIO_ENGINE: 'fake' },
      stdio: 'ignore',
    },
  );
  const code = await new Promise<number | null>((resolve) => {
    const t = setTimeout(() => {
      second.kill();
      resolve(-1);
    }, 20_000);
    second.on('exit', (c) => {
      clearTimeout(t);
      resolve(c);
    });
  });
  expect(code).toBe(0);
  await app.close();
});

test('300 conversations : la liste est virtualisée', async () => {
  const userData = newUserData();
  // Première ouverture : crée la base (migrations) ; puis 300 conversations insérées directement en base.
  await (await launch(userData)).app.close();
  const Database = createRequire(join(appDir, '../../packages/core/package.json'))(
    'better-sqlite3',
  ) as new (f: string) => {
    prepare(sql: string): { run(...a: unknown[]): void };
    close(): void;
  };
  const db = new Database(join(userData, 'core', 'lumio.db'));
  const ins = db.prepare(
    "INSERT INTO sessions (id, kind, title, engine, permission_mode, cwd, preview, status, created_at, updated_at) VALUES (?, 'chat', ?, 'fake', 'default', '/tmp', ?, 'idle', ?, ?)",
  );
  const now = Date.now();
  for (let i = 0; i < 300; i++)
    ins.run(`s${i}`, `Chat ${i}`, `aperçu ${i}`, now - i * 1000, now - i * 1000);
  db.close();

  const { app, page } = await launch(userData);
  await expect(page.getByTestId('conversation-list')).toBeVisible();
  await expect.poll(() => page.getByTestId('conversation-item').count()).toBeGreaterThan(5);
  expect(await page.getByTestId('conversation-item').count()).toBeLessThan(60);
  await page.getByTestId('conversation-list').evaluate((el) => (el.scrollTop = 6000));
  await expect.poll(() => page.getByTestId('conversation-item').first().innerText()).not.toBe('');
  expect(await page.getByTestId('conversation-item').count()).toBeLessThan(60);
  await app.close();
});
