import { expect, test, type Page } from '@playwright/test';
import { fixtures, launch, newUserData, screenshotsDir, send } from './helpers';

const shoot = process.env['LUMIO_SCREENSHOTS'] === '1';
const snap = async (page: Page, name: string) => {
  if (shoot) await page.screenshot({ path: `${screenshotsDir}/${name}.png` });
};

test('créer, envoyer, voir le streaming, interrompre, redémarrer, retrouver', async () => {
  const userData = newUserData();
  let { app, page, errors, output } = await launch(userData);

  // État vide
  await expect(page.getByTestId('list-empty')).toBeVisible();
  await expect(page.getByText('Comment puis-je t’aider ?')).toBeVisible();
  await snap(page, 'chat-empty');

  // Envoi : la réponse arrive en streaming (texte partiel visible avant la fin)
  await send(page, 'Bonjour Lumio');
  await expect(page.getByTestId('msg-user').first()).toContainText('Bonjour Lumio');
  const streaming = page.locator('[data-testid="msg-assistant"][data-streaming="true"]');
  await expect(streaming).toBeVisible();
  const partial = (await streaming.textContent()) ?? '';
  await snap(page, 'chat-streaming');
  await expect(page.locator('[data-testid="msg-assistant"][data-streaming="false"]')).toBeVisible();
  const full = (await page.getByTestId('msg-assistant').first().textContent()) ?? '';
  expect(full.length).toBeGreaterThan(partial.length);
  expect(full).toContain('Bonjour Lumio');
  await expect(page.getByTestId('code-block')).toBeVisible();
  await expect(page.getByRole('button', { name: 'Copier le code' })).toBeVisible();

  // Titre automatique et aperçu dans la liste
  await expect(page.getByTestId('conv-title')).toHaveText('Bonjour Lumio');
  await expect(page.getByTestId('conversation-item').first()).toContainText('Voici une réponse');

  // Interruption avec Stop
  await send(page, 'Interromps-moi');
  await expect(page.getByRole('button', { name: 'Arrêter la réponse' })).toBeVisible();
  await expect(page.locator('[data-testid="msg-assistant"][data-streaming="true"]')).toBeVisible();
  await page.getByRole('button', { name: 'Arrêter la réponse' }).click();
  await expect(page.getByTestId('interrupted')).toBeVisible();
  await expect(page.getByRole('button', { name: 'Envoyer' })).toBeVisible();
  await snap(page, 'chat-conversation');
  expect(errors).toEqual([]);

  // Aucun jeton dans les logs du processus principal ni du core
  const token = await page.evaluate(
    async () => (await window.lumio.core.connection()).connection.token,
  );
  expect(token).toHaveLength(64);
  expect(output()).not.toContain(token);

  // Redémarrage complet de l'app : la conversation est retrouvée
  await app.close();
  ({ app, page, errors, output } = await launch(userData));
  const item = page.getByTestId('conversation-item');
  await expect(item).toHaveCount(1);
  await expect(item.first()).toContainText('Bonjour Lumio');
  await item.first().click();
  await expect(page.getByTestId('msg-user')).toHaveCount(2);
  await expect(page.getByTestId('interrupted')).toBeVisible();
  await expect(page.getByTestId('code-block').first()).toBeVisible();
  await snap(page, 'chat-list');

  // Reprise : on peut continuer la conversation après redémarrage
  await send(page, 'Encore une question');
  await expect(page.getByTestId('msg-user')).toHaveCount(3);
  await expect(
    page.locator('[data-testid="msg-assistant"][data-streaming="false"]').last(),
  ).toContainText('Encore une question');
  expect(errors).toEqual([]);
  expect(output()).not.toContain(
    await page.evaluate(async () => (await window.lumio.core.connection()).connection.token),
  );
  await app.close();
});

test('renommer, rechercher, supprimer avec confirmation', async () => {
  const { app, page } = await launch(newUserData(), { LUMIO_FAKE_DELAY: '0' });
  await send(page, 'Alpha premier');
  await expect(page.getByTestId('conv-title')).toHaveText('Alpha premier');
  await page.getByTestId('new-chat').click();
  await send(page, 'Bêta second');
  await expect(page.getByTestId('conversation-item')).toHaveCount(2);

  // Renommage
  await page.getByTestId('conversation-item').filter({ hasText: 'Alpha' }).hover();
  await page.getByRole('button', { name: /Renommer « Alpha premier »/ }).click();
  const input = page.getByLabel('Nouveau titre');
  await input.fill('Titre renommé');
  await input.press('Enter');
  await expect(
    page.getByTestId('conversation-item').filter({ hasText: 'Titre renommé' }),
  ).toBeVisible();

  // Recherche insensible aux accents
  await page.getByLabel('Rechercher dans les conversations').fill('beta');
  await expect(page.getByTestId('conversation-item')).toHaveCount(1);
  await expect(page.getByTestId('conversation-item')).toContainText('Bêta');
  await page.getByLabel('Rechercher dans les conversations').fill('');

  // Suppression avec confirmation (annuler puis confirmer)
  await page.getByTestId('conversation-item').filter({ hasText: 'Titre renommé' }).hover();
  await page.getByRole('button', { name: /Supprimer « Titre renommé »/ }).click();
  await expect(page.getByRole('alertdialog')).toContainText('Supprimer cette conversation ?');
  await page.getByRole('button', { name: 'Annuler' }).click();
  await expect(page.getByTestId('conversation-item')).toHaveCount(2);
  await page.getByTestId('conversation-item').filter({ hasText: 'Titre renommé' }).hover();
  await page.getByRole('button', { name: /Supprimer « Titre renommé »/ }).click();
  await page.getByTestId('confirm-delete').click();
  await expect(page.getByTestId('conversation-item')).toHaveCount(1);
  await app.close();
});

test('échec d’authentification Claude : message clair avec la commande à lancer', async () => {
  const { app, page, errors } = await launch(newUserData(), {
    LUMIO_FAKE_FIXTURE: `${fixtures}/fake-auth-error.jsonl`,
    LUMIO_FAKE_DELAY: '0',
  });
  await send(page, 'Salut');
  const card = page.getByTestId('error-auth');
  await expect(card).toBeVisible();
  await expect(card).toContainText('Claude n’est pas connecté');
  await expect(card).toContainText('claude login');
  await snap(page, 'chat-error');
  expect(errors).toEqual([]);
  await app.close();
});

test('Maj+Entrée saute une ligne, Entrée envoie', async () => {
  const { app, page } = await launch(newUserData(), { LUMIO_FAKE_DELAY: '0' });
  const box = page.getByLabel('Message', { exact: true });
  await box.click();
  await box.type('ligne 1');
  await box.press('Shift+Enter');
  await box.type('ligne 2');
  await expect(box).toHaveValue('ligne 1\nligne 2');
  await box.press('Enter');
  await expect(page.getByTestId('msg-user').first()).toContainText('ligne 1');
  await expect(page.getByTestId('msg-user').first()).toContainText('ligne 2');
  await app.close();
});
