/**
 * Session de code RÉELLE : Claude modifie un fichier d'un vrai dossier, avec validation de la permission
 * dans l'UI (connexion `claude login`, sans clé API). Désactivé par défaut (consomme du quota) :
 *   bash       : LUMIO_E2E_CLAUDE=1 pnpm e2e
 *   PowerShell : $env:LUMIO_E2E_CLAUDE=1; pnpm e2e
 */
import { expect, test } from '@playwright/test';
import { mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { launch, newUserData, openCodeTab } from './helpers';

test.skip(
  !process.env['LUMIO_E2E_CLAUDE'],
  'définir LUMIO_E2E_CLAUDE=1 pour lancer ce test (consomme du quota)',
);

test('demander à Claude de modifier un fichier d’un vrai projet, valider la permission, retrouver la session', async () => {
  test.setTimeout(300_000);
  const project = mkdtempSync(join(tmpdir(), 'lumio-real-'));
  const file = join(project, 'hello.txt');
  writeFileSync(file, 'salut\n');
  const env = {
    LUMIO_ENGINE: 'claude',
    LUMIO_E2E_PICK_FOLDER: project,
    ANTHROPIC_MODEL: 'claude-haiku-5-5',
  };
  const userData = newUserData();

  let { app, page, errors } = await launch(userData, env);
  await openCodeTab(page);
  await page.getByTestId('add-project').click();
  await expect(page.getByTestId('project')).toBeVisible();
  await page.getByTestId('new-session').click();
  await expect(page.getByTestId('mode-select')).toHaveAttribute('data-value', 'default');

  const box = page.getByLabel('Message', { exact: true });
  await box.fill(
    'Remplace tout le contenu de @hello.txt par exactement : bonjour. Utilise un outil d’édition, sans commentaire.',
  );
  await box.press('Enter');

  // La permission d'édition est demandée dans l'UI ; le fichier n'est PAS modifié avant l'accord
  const card = page.getByTestId('permission-card').first();
  await expect(card).toBeVisible({ timeout: 180_000 });
  expect(readFileSync(file, 'utf8')).toBe('salut\n');
  await card.getByTestId('perm-allow').click();
  await expect(card.getByTestId('permission-outcome')).toHaveText('Autorisé une fois');
  await expect(page.getByRole('button', { name: 'Envoyer' })).toBeVisible({ timeout: 180_000 });
  expect(readFileSync(file, 'utf8').trim()).toBe('bonjour');
  await expect(page.getByTestId('tool-card').first()).toBeVisible();
  expect(errors).toEqual([]);

  // Reprise : après redémarrage, la session et son historique reviennent et `resume` continue le contexte
  await app.close();
  ({ app, page, errors } = await launch(userData, env));
  await openCodeTab(page);
  await page.getByTestId('code-session').click();
  await expect(page.getByTestId('tool-card').first()).toBeVisible();
  await page
    .getByLabel('Message', { exact: true })
    .fill('Quel fichier viens-tu de modifier ? Réponds par son nom seul.');
  await page.getByLabel('Message', { exact: true }).press('Enter');
  await expect(
    page.locator('[data-testid="msg-assistant"][data-streaming="false"]').last(),
  ).toContainText(/hello/i, { timeout: 180_000 });
  expect(errors).toEqual([]);
  await app.close();
});
