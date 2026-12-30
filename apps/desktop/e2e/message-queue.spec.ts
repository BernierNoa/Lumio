import { expect, test } from '@playwright/test';
import { launch, newUserData, screenshotsDir, send } from './helpers';

test('file de messages : attendre la fin du tour, modifier, retirer, pause puis reprise', async () => {
  const { app, page, errors } = await launch(newUserData(), { LUMIO_FAKE_DELAY: '250' });
  const users = page.getByTestId('msg-user');
  const queued = page.getByTestId('queued-message');
  const stop = page.getByRole('button', { name: 'Arrêter la réponse' });

  await send(page, 'Premier');
  await expect(stop).toBeVisible();
  await send(page, 'Deuxième');
  await send(page, 'À retirer');
  await expect(queued).toHaveCount(2);
  await expect(page.getByTestId('queue-state')).toHaveText('envoi à la fin du tour');
  if (process.env['LUMIO_SCREENSHOTS'] === '1')
    await page.screenshot({ path: `${screenshotsDir}/message-queue.png` });

  await page.getByLabel('Retirer le message 2').click();
  await page.getByLabel('Modifier le message 1').click();
  const editor = page.getByLabel('Modifier le message en attente');
  await editor.fill('Deuxième corrigé');
  await editor.press('Enter');
  await expect(queued).toHaveCount(1);

  // Fin du premier tour : le message part seul, avec le texte corrigé.
  await expect(users).toHaveCount(2, { timeout: 20_000 });
  await expect(users.last()).toContainText('Deuxième corrigé');
  await expect(queued).toHaveCount(0);

  // Stop met la file en pause ; Reprendre la relance.
  await send(page, 'Troisième');
  await expect(queued).toHaveCount(1);
  await stop.click();
  await expect(page.getByTestId('queue-state')).toHaveText('en pause');
  await expect(users).toHaveCount(2);
  await page.getByTestId('queue-run').click();
  await expect(users).toHaveCount(3);
  await expect(queued).toHaveCount(0);
  expect(errors).toEqual([]);
  await app.close();
});
