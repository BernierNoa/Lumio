/**
 * Intégration RÉELLE : Claude pilote le navigateur intégré (MCP `lumio_browser`) dans une session de code — ouvrir une
 * page locale, la lire, remplir un champ, cliquer — avec les permissions accordées dans l'UI.
 * Désactivé par défaut (consomme du quota) :
 *   bash       : LUMIO_E2E_CLAUDE=1 pnpm e2e
 *   PowerShell : $env:LUMIO_E2E_CLAUDE=1; pnpm e2e
 */
import { expect, test, type ElectronApplication } from '@playwright/test';
import { mkdtempSync } from 'node:fs';
import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { launch, newUserData, openCodeTab } from './helpers';

test.skip(
  !process.env['LUMIO_E2E_CLAUDE'],
  'définir LUMIO_E2E_CLAUDE=1 pour lancer ce test (consomme du quota)',
);

const PAGE = `<!doctype html><title>Formulaire de test</title><body style="font-family:sans-serif;padding:24px">
  <label>Nom <input id="nom"></label>
  <button onclick="document.title = 'clic:' + document.getElementById('nom').value">Envoyer</button></body>`;

const browserState = (app: ElectronApplication) =>
  app.evaluate(async () => {
    const t = (
      globalThis as unknown as {
        __lumioTest: { browser(r: unknown): Promise<{ state: { title: string } }> };
      }
    ).__lumioTest;
    return (await t.browser({ op: 'state' })).state;
  });

test('Claude ouvre une page, remplit un champ et clique, via le navigateur intégré', async () => {
  test.setTimeout(360_000);
  const server = createServer((_req, res) => {
    res.writeHead(200, { 'content-type': 'text/html; charset=utf-8' });
    res.end(PAGE);
  });
  await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));
  const url = `http://127.0.0.1:${(server.address() as AddressInfo).port}/`;
  const project = mkdtempSync(join(tmpdir(), 'lumio-real-browser-'));
  const { app, page, errors } = await launch(newUserData(), {
    LUMIO_ENGINE: 'claude',
    LUMIO_E2E_PICK_FOLDER: project,
    LUMIO_E2E_SECRET_STORE: 'memory',
    ANTHROPIC_MODEL: 'claude-haiku-5-5',
  });

  await openCodeTab(page);
  await page.getByTestId('add-project').click();
  await page.getByTestId('new-session').click();
  await page.getByTestId('tab-preview').click(); // l'utilisateur regarde ce que fait l'agent
  const box = page.getByLabel('Message', { exact: true });
  await box.fill(
    `Avec les outils du navigateur intégré (serveur MCP lumio_browser) : ouvre ${url}, lis la page, saisis « Lumio » dans le champ Nom, clique sur Envoyer, relis la page et réponds en une ligne avec son titre.`,
  );
  await box.press('Enter');
  await expect(page.getByRole('button', { name: 'Envoyer' })).toBeHidden({ timeout: 30_000 });

  const tools = new Set<string>();
  const deadline = Date.now() + 300_000;
  while (Date.now() < deadline) {
    if (await page.getByRole('button', { name: 'Envoyer' }).isVisible()) break;
    const pending = page.locator(
      '[data-testid="permission-card"]:not(:has([data-testid="permission-outcome"]))',
    );
    if (await pending.count()) {
      const card = pending.first();
      const name = /mcp__lumio_browser__(\w+)/.exec((await card.textContent()) ?? '')?.[1];
      if (name) tools.add(name);
      await card.getByTestId('perm-allow').dispatchEvent('click');
    }
    await page.waitForTimeout(300);
  }
  await expect(page.getByRole('button', { name: 'Envoyer' })).toBeVisible();
  expect([...tools]).toEqual(
    expect.arrayContaining(['browser_navigate', 'browser_type', 'browser_click']),
  );
  expect((await browserState(app)).title).toBe('clic:Lumio');
  await expect(
    page.locator('[data-testid="msg-assistant"][data-streaming="false"]').last(),
  ).toContainText('clic:Lumio');
  expect(errors).toEqual([]);
  await app.close();
  server.close();
});
