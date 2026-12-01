import { expect, test } from '@playwright/test';
import { launch, newUserData } from './helpers';

test('agents : créer, configurer une mission planifiée, lancer, conversation à part du Chat', async () => {
  const { app, page, errors } = await launch(newUserData());
  await page.getByRole('button', { name: 'Agents', exact: true }).click();

  await page.getByTestId('agent-new').click();
  await page.getByTestId('agent-new-name').fill('Veille');
  await page.getByTestId('agent-new-submit').click();
  await expect(page.getByTestId('agent-title')).toHaveText('Veille');

  // Nouvel agent sans mission : la configuration s'ouvre.
  await page.getByTestId('agent-mission').fill('Résume les nouveautés du jour.');
  await page.getByTestId('agent-schedule-enabled').check();
  await page.getByTestId('agent-save').click();
  await expect(page.getByTestId('agent-config')).toContainText('chaque jour à 8 h 00');
  await expect(page.getByTestId('agent-item-Veille')).toContainText('chaque jour à 8 h 00');

  await page.getByTestId('agent-run').click();
  await expect(page.locator('[data-testid="msg-assistant"][data-streaming="false"]')).toBeVisible();

  // La conversation de l'agent n'encombre pas la liste du Chat.
  await page.getByRole('button', { name: 'Chat', exact: true }).click();
  await expect(page.getByText('Agent · Veille')).toHaveCount(0);
  expect(errors).toEqual([]);
  await app.close();
});
