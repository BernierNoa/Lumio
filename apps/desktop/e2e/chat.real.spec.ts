/**
 * Conversation RÉELLE avec Claude depuis l'onglet Chat (connexion `claude login`, sans clé API).
 * Désactivé par défaut (consomme du quota) :
 *   bash       : LUMIO_E2E_CLAUDE=1 pnpm e2e
 *   PowerShell : $env:LUMIO_E2E_CLAUDE=1; pnpm e2e
 */
import { expect, test } from '@playwright/test';
import { launch, newUserData, send } from './helpers';

test.skip(
  !process.env['LUMIO_E2E_CLAUDE'],
  'définir LUMIO_E2E_CLAUDE=1 pour lancer ce test (consomme du quota)',
);

test('discuter avec le vrai Claude depuis le Chat, puis retrouver la conversation après redémarrage', async () => {
  test.setTimeout(240_000);
  const userData = newUserData();
  let { app, page, errors } = await launch(userData, { LUMIO_ENGINE: 'claude' });
  await expect(page.getByText('moteur fake')).toHaveCount(0);

  await page.getByLabel('Modèle').selectOption('claude-haiku-5-5');
  await send(page, 'Réponds uniquement par le mot : pong');
  await expect(page.getByTestId('msg-user').first()).toContainText('pong');
  const reply = page.locator('[data-testid="msg-assistant"][data-streaming="false"]').first();
  await expect(reply).toContainText(/pong/i, { timeout: 180_000 });
  await expect(page.getByTestId('error-auth')).toHaveCount(0);
  await expect(page.getByTestId('conversation-item')).toHaveCount(1);
  expect(errors).toEqual([]);

  // Redémarrage : la conversation revient et `resume` permet de continuer le fil
  await app.close();
  ({ app, page, errors } = await launch(userData, { LUMIO_ENGINE: 'claude' }));
  await page.getByTestId('conversation-item').first().click();
  await expect(page.getByTestId('msg-user')).toHaveCount(1);
  await send(page, 'Quel mot t’ai-je demandé de répondre ? Un seul mot.');
  await expect(
    page.locator('[data-testid="msg-assistant"][data-streaming="false"]').last(),
  ).toContainText(/pong/i, { timeout: 180_000 });
  expect(errors).toEqual([]);
  await app.close();
});
