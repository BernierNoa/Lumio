import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect, test, type Page } from '@playwright/test';
import { fixtures, launch, makeProject, newUserData, screenshotsDir } from './helpers';

const shoot = process.env['LUMIO_SCREENSHOTS'] === '1';
const snap = async (page: Page, name: string) => {
  if (shoot) await page.screenshot({ path: `${screenshotsDir}/${name}.png` });
};
const SECRET = 'secret-e2e-valeur-9d41';
const SERVER = join(fixtures, 'mcp-server.mjs');

const claudeJson = `{
  "oauthAccount": { "emailAddress": "moi@example.com", "accessToken": "CANARY-OAUTH-ACCESS" },
  "userID": "CANARY-USERID",
  "mcpServers": {
    "github": { "type": "http", "url": "https://api.githubcopilot.com/mcp/", "headers": { "Authorization": "Bearer GH-HEADER-VALUE-1" } },
    "notion": { "command": "npx", "args": ["-y", "@notionhq/notion-mcp-server"], "env": { "NOTION_TOKEN": "NOTION-VALUE-2" } }
  },
  "projects": { "/x": { "mcpServers": { "local-only": { "command": "CANARY-PROJECT-SERVER" } } } }
}`;

const goMcp = (page: Page) => page.getByRole('button', { name: 'MCP & Skills', exact: true }).click();
const goCode = (page: Page) => page.getByRole('button', { name: 'Code', exact: true }).click();
const waitIdle = (page: Page) =>
  expect(page.getByRole('button', { name: 'Envoyer' })).toBeVisible();

test('ajouter (avec confirmation stdio), tester, lier à un projet, voir l’indicateur et la carte d’outil MCP', async () => {
  const project = makeProject('mon-projet');
  const home = mkdtempSync(join(tmpdir(), 'lumio-e2e-home-'));
  const { app, page, errors } = await launch(newUserData(), {
    LUMIO_E2E_PICK_FOLDER: project,
    LUMIO_E2E_SECRET_STORE: 'memory',
    LUMIO_CLAUDE_HOME: home,
    LUMIO_FAKE_DELAY: '30',
  });

  // Projet + session (pour la liaison et l'indicateur)
  await goCode(page);
  await page.getByTestId('add-project').click();
  await expect(page.getByTestId('project')).toBeVisible();
  await page.getByTestId('new-session').click();
  await expect(page.getByTestId('code-session')).toHaveCount(1);
  await expect(page.getByTestId('mcp-indicator')).toHaveCount(0); // rien d'actif pour l'instant

  // Onglet MCP : état vide puis formulaire
  await goMcp(page);
  await expect(page.getByTestId('mcp-empty')).toBeVisible();
  await page.getByTestId('mcp-add').click();
  await page.getByTestId('mcp-name').fill('lumio_test');
  await page.getByTestId('mcp-command').fill(process.execPath);
  await page.getByTestId('mcp-args').fill(SERVER);
  await page.getByTestId('mcp-env-add').click();
  await page.getByTestId('mcp-env-name-0').fill('API_KEY');
  await page.getByTestId('mcp-env-value-0').fill(SECRET);
  await page.getByTestId('mcp-description').fill('Serveur de test Lumio');

  // Validation : un nom invalide est refusé avant tout envoi
  await page.getByTestId('mcp-name').fill('nom invalide');
  await page.getByTestId('mcp-submit').click();
  await expect(page.getByTestId('mcp-form-error')).toContainText('name');
  await expect(page.getByTestId('stdio-confirm')).toHaveCount(0);
  await page.getByTestId('mcp-name').fill('lumio_test');

  // Confirmation stdio : la commande exacte est affichée
  await page.getByTestId('mcp-submit').click();
  const confirm = page.getByTestId('stdio-confirm');
  await expect(confirm).toBeVisible();
  await expect(page.getByTestId('stdio-command')).toContainText(SERVER);
  await expect(page.getByTestId('stdio-command')).toContainText(
    process.platform === 'win32' ? '' : process.execPath,
  );
  await snap(page, 'mcp-add-confirm');
  // Annuler n'ajoute rien
  await confirm.getByRole('button', { name: 'Annuler' }).click();
  await expect(page.getByTestId('mcp-item')).toHaveCount(0);
  await page.getByTestId('mcp-submit').click();
  await page.getByTestId('stdio-confirm-ok').click();

  // Fiche : valeurs masquées, jamais de relecture
  const item = page.getByTestId('mcp-item');
  await expect(item).toHaveCount(1);
  await expect(item).toHaveAttribute('data-status', 'untested');
  await expect(page.getByTestId('mcp-secret-names')).toHaveText('API_KEY = ••••••••');
  expect(await page.content()).not.toContain(SECRET);

  // Test de connexion : outils découverts
  await page.getByTestId('mcp-test').click();
  await expect(page.getByTestId('mcp-status')).toHaveText('Connecté', { timeout: 20_000 });
  await expect(page.getByTestId('mcp-tool')).toHaveCount(3);
  await expect(page.getByTestId('mcp-tools')).toContainText('echo');
  await expect(item).toContainText('3 outils');
  await snap(page, 'mcp-test');

  // Portée : activé pour le projet seulement
  await expect(item).toContainText('Aucun projet');
  await page.getByTestId('mcp-project-mon-projet').selectOption('on');
  await expect(item).toContainText('mon-projet');
  await snap(page, 'mcp-list');

  // Session : indicateur avant même le premier tour, puis appel d'outil MCP avec permission
  await goCode(page);
  const indicator = page.getByTestId('mcp-indicator');
  await expect(indicator).toContainText('MCP · 1');
  const box = page.getByLabel('Message', { exact: true });
  await box.click();
  await box.fill('[mcp] appelle echo');
  await box.press('Enter');
  const card = page.getByTestId('permission-card').last();
  await expect(card).toContainText('mcp__lumio_test__echo');
  await expect(card.getByTestId('perm-always')).toContainText('Toujours autoriser');
  await card.getByTestId('perm-allow').click();
  await waitIdle(page);
  const tool = page.locator('[data-testid="tool-card"][data-tool="mcp__lumio_test__echo"]');
  await expect(tool.getByTestId('tool-server')).toHaveText('lumio_test');
  await expect(tool).toContainText('echo');
  await expect(tool).toContainText('bonjour MCP');
  await tool.scrollIntoViewIfNeeded();
  await expect(indicator).toHaveAttribute('data-problems', '0');
  await expect(indicator).toHaveAttribute('title', /lumio_test — connecté/);
  await snap(page, 'mcp-tool-call');

  expect(await page.content()).not.toContain(SECRET);
  expect(errors).toEqual([]);
  await app.close();
});

test('importer depuis un faux ~/.claude.json : aperçu masqué, doublons, seule la section mcpServers', async () => {
  const home = mkdtempSync(join(tmpdir(), 'lumio-e2e-home-'));
  writeFileSync(join(home, '.claude.json'), claudeJson);
  mkdirSync(join(home, 'x'));
  const { app, page, errors } = await launch(newUserData(), {
    LUMIO_E2E_SECRET_STORE: 'memory',
    LUMIO_CLAUDE_HOME: home,
  });
  await goMcp(page);
  await page.getByTestId('mcp-import').click();
  await page.getByTestId('import-read').click();
  const preview = page.getByTestId('import-preview');
  await expect(preview).toBeVisible();
  await expect(page.getByTestId('import-item')).toHaveCount(2);
  const notion = page.locator('[data-testid="import-item"][data-name="notion"]');
  await expect(notion.getByTestId('import-secrets')).toHaveText('NOTION_TOKEN = ••••••••');
  await expect(page.locator('[data-testid="import-item"][data-name="github"]')).toContainText(
    'Authorization = ••••••••',
  );
  const html = await page.content();
  for (const forbidden of [
    'NOTION-VALUE-2',
    'GH-HEADER-VALUE-1',
    'CANARY-OAUTH-ACCESS',
    'CANARY-USERID',
    'CANARY-PROJECT-SERVER',
    'moi@example.com',
  ])
    expect(html, forbidden).not.toContain(forbidden);
  await snap(page, 'mcp-import');

  // On ne garde que github
  await notion.getByTestId('import-check').uncheck();
  await page.getByTestId('import-submit').click();
  await expect(page.getByTestId('import-dialog')).toHaveCount(0);
  await expect(page.getByTestId('mcp-item')).toHaveCount(1);
  await expect(page.getByTestId('mcp-item')).toHaveAttribute('data-name', 'github');
  await expect(page.getByTestId('mcp-secret-names')).toHaveText('Authorization = ••••••••');

  // Réimport : github est détecté comme déjà présent
  await page.getByTestId('mcp-import').click();
  await page.getByTestId('import-read').click();
  const github = page.locator('[data-testid="import-item"][data-name="github"]');
  await expect(github).toContainText('Déjà présent');
  await expect(github.getByTestId('import-check')).toBeDisabled();
  await page.keyboard.press('Escape');

  // Doublon de nom à l'ajout : erreur claire
  await page.getByTestId('mcp-add').click();
  await page.getByTestId('mcp-name').fill('GITHUB');
  await page.getByTestId('mcp-transport').selectOption('http');
  await page.getByTestId('mcp-url').fill('https://exemple.test/mcp');
  await page.getByTestId('mcp-submit').click();
  await expect(page.getByTestId('mcp-form-error')).toContainText('existe déjà');

  expect(errors).toEqual([]);
  await app.close();
});

test('erreur de test actionnable : commande introuvable', async () => {
  const { app, page } = await launch(newUserData(), { LUMIO_E2E_SECRET_STORE: 'memory' });
  await goMcp(page);
  await page.getByTestId('mcp-add').click();
  await page.getByTestId('mcp-name').fill('introuvable');
  await page.getByTestId('mcp-command').fill('commande-qui-nexiste-pas');
  await page.getByTestId('mcp-submit').click();
  await page.getByTestId('stdio-confirm-ok').click();
  await page.getByTestId('mcp-test').click();
  await expect(page.getByTestId('mcp-test-error')).toContainText('Commande introuvable');
  await expect(page.getByTestId('mcp-status')).toHaveText('Erreur');
  await expect(page.getByTestId('mcp-item')).toHaveAttribute('data-status', 'error');
  await snap(page, 'mcp-test-error');
  await app.close();
});
