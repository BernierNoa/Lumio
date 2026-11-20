/**
 * Intégration RÉELLE : un serveur MCP déclaré UNE fois dans Lumio est utilisé par Claude dans une session de code,
 * avec la permission demandée dans l'UI, et son secret (variable d'environnement) est bien injecté.
 * Désactivé par défaut (consomme du quota) :
 *   bash       : LUMIO_E2E_CLAUDE=1 pnpm e2e
 *   PowerShell : $env:LUMIO_E2E_CLAUDE=1; pnpm e2e
 */
import { expect, test } from '@playwright/test';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fixtures, launch, newUserData, openCodeTab } from './helpers';

test.skip(
  !process.env['LUMIO_E2E_CLAUDE'],
  'définir LUMIO_E2E_CLAUDE=1 pour lancer ce test (consomme du quota)',
);

test('Claude appelle un outil du serveur MCP déclaré dans Lumio, avec permission et secret injecté', async () => {
  test.setTimeout(360_000);
  const project = mkdtempSync(join(tmpdir(), 'lumio-real-mcp-'));
  const { app, page, errors } = await launch(newUserData(), {
    LUMIO_ENGINE: 'claude',
    LUMIO_E2E_PICK_FOLDER: project,
    // Sans trousseau (CI, xvfb) : stockage mémoire. Sous Windows, retire cette ligne pour tester safeStorage (DPAPI).
    ...(process.env['LUMIO_E2E_REAL_SAFESTORAGE'] ? {} : { LUMIO_E2E_SECRET_STORE: 'memory' }),
    ANTHROPIC_MODEL: 'claude-haiku-5-5',
  });

  // Projet
  await openCodeTab(page);
  await page.getByTestId('add-project').click();
  await expect(page.getByTestId('project')).toBeVisible();

  // Serveur MCP déclaré une seule fois dans l'onglet MCP (stdio : le serveur de test du dépôt, avec un secret)
  await page.getByRole('button', { name: 'MCP', exact: true }).click();
  await page.getByTestId('mcp-add').click();
  await page.getByTestId('mcp-name').fill('lumio_test');
  await page.getByTestId('mcp-command').fill(process.execPath);
  await page.getByTestId('mcp-args').fill(join(fixtures, 'mcp-server.mjs'));
  await page.getByTestId('mcp-env-add').click();
  await page.getByTestId('mcp-env-name-0').fill('API_KEY');
  await page.getByTestId('mcp-env-value-0').fill('valeur-secrete-e2e-real-42');
  await page.getByTestId('mcp-submit').click();
  await page.getByTestId('stdio-confirm-ok').click();
  await page.getByTestId('mcp-test').click();
  await expect(page.getByTestId('mcp-status')).toHaveText('Connecté', { timeout: 30_000 });
  await page.getByTestId('mcp-project-' + project.split(/[\\/]/).pop()).selectOption('on');

  // Session de code
  await openCodeTab(page);
  await page.getByTestId('new-session').click();
  const box = page.getByLabel('Message', { exact: true });
  await box.fill(
    "Appelle l'outil echo du serveur MCP lumio_test avec le texte ping-lumio, puis l'outil env_present avec name=API_KEY, puis réponds en une seule ligne avec les deux résultats.",
  );
  await box.press('Enter');

  // Le tour démarre (le bouton Envoyer est remplacé par Stop) avant de surveiller les permissions
  await expect(page.getByRole('button', { name: 'Envoyer' })).toBeHidden({ timeout: 30_000 });

  // Chaque appel d'outil MCP demande la permission dans l'UI ; on l'accorde (une fois)
  const sawPermissionFor = new Set<string>();
  const deadline = Date.now() + 300_000;
  while (Date.now() < deadline) {
    if (await page.getByRole('button', { name: 'Envoyer' }).isVisible()) break;
    const pending = page.locator(
      '[data-testid="permission-card"]:not(:has([data-testid="permission-outcome"]))',
    );
    if (await pending.count()) {
      const card = pending.first();
      const text = (await card.textContent()) ?? '';
      for (const t of ['echo', 'env_present'])
        if (text.includes(`mcp__lumio_test__${t}`)) sawPermissionFor.add(t);
      await card.getByTestId('perm-allow').click();
    }
    await page.waitForTimeout(300);
  }
  await expect(page.getByRole('button', { name: 'Envoyer' })).toBeVisible();
  expect([...sawPermissionFor].sort()).toEqual(['echo', 'env_present']);
  await expect(
    page.locator('[data-testid="tool-card"][data-tool="mcp__lumio_test__echo"]'),
  ).toBeVisible();
  await expect(page.getByTestId('mcp-indicator')).toHaveAttribute('data-problems', '0');
  const answer = page.locator('[data-testid="msg-assistant"][data-streaming="false"]').last();
  await expect(answer).toContainText('ping-lumio');
  await expect(answer).toContainText(/API_KEY=défini|API_KEY\s*[:=]\s*défini|défini/i);
  expect(await page.content()).not.toContain('valeur-secrete-e2e-real-42');
  expect(errors).toEqual([]);
  await app.close();
});
