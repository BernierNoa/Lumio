import { expect, test } from '@playwright/test';
import { launch, pick, makeProject, newUserData, openCodeTab, send } from './helpers';

test('choisir fournisseur et modèle dans Chat et Code, capacités désactivées, persistance après redémarrage', async () => {
  const userData = newUserData();
  const projectDir = makeProject('multi-prov');
  let { app, page, errors } = await launch(userData, { LUMIO_E2E_PICK_FOLDER: projectDir });

  try {
    // 1. Chat : choisir ChatGPT (OpenAI / codex) + modèle
    const chatProv = page.getByTestId('chat-provider-select');
    await expect(chatProv).toBeVisible();
    await pick(page, 'chat-provider-select', 'codex');
    await expect(page.getByTestId('chat-tools-warning')).toBeVisible();

    await pick(page, 'chat-model-select', 'gpt-5.4-mini');

    await send(page, 'Salut Codex');
    await expect(page.getByTestId('msg-assistant').last()).toContainText('Salut Codex');
    // Le fournisseur d'une conversation existante ne peut plus changer
    await expect(chatProv).toBeDisabled();
    await expect(chatProv).toHaveAttribute('data-value', 'codex');

    // 2. Code : ajouter un projet, choisir Gemini (Google / agy) + modèle, créer une session
    await openCodeTab(page);
    await page.getByTestId('add-project').click();
    await expect(page.getByTestId('project')).toHaveCount(1);

    await pick(page, 'code-provider-select', 'agy');
    await pick(page, 'code-model-select', 'gemini-3.8-flash-low');
    await page.getByTestId('new-session').click();

    // Avant le premier message, le CLI de la session se change depuis l'en-tête
    const sessProv = page.getByTestId('session-provider-select');
    await expect(sessProv).toHaveAttribute('data-value', 'agy');
    await pick(page, 'session-provider-select', 'codex');
    await expect(sessProv).toHaveAttribute('data-value', 'codex');
    await expect(page.getByTestId('code-session')).toHaveCount(1);
    await pick(page, 'session-provider-select', 'agy');
    await expect(sessProv).toHaveAttribute('data-value', 'agy');
    await expect(page.getByTestId('code-session')).toHaveCount(1);

    // Gemini fixe le modèle par session, mais tant que rien n'est envoyé on peut le changer
    await expect(page.getByTestId('session-model-select')).toBeEnabled();

    await send(page, 'Bonjour Gemini');
    await expect(page.getByTestId('provider-badge')).toHaveAttribute('data-provider', 'agy');
    await expect(page.getByTestId('static-permissions-notice')).toBeVisible();
    // Antigravity ne permet pas de changer de modèle en cours de session
    await expect(page.getByTestId('session-model-select')).toBeDisabled();
    // L'avertissement se ferme et ne revient pas
    await page.getByTestId('static-permissions-notice-close').click();
    await expect(page.getByTestId('static-permissions-notice')).toHaveCount(0);

    expect(errors).toEqual([]);

    // 3. Redémarrage : les deux sessions conservent leur fournisseur
    await app.close();
    ({ app, page, errors } = await launch(userData));

    await page.getByTestId('conversation-item').first().click();
    await expect(page.getByTestId('chat-provider-select')).toHaveAttribute('data-value', 'codex');
    await expect(page.getByTestId('chat-provider-select')).toBeDisabled();

    await openCodeTab(page);
    await page.getByTestId('code-session').first().click();
    await expect(page.getByTestId('provider-badge')).toHaveAttribute('data-provider', 'agy');
    expect(errors).toEqual([]);
  } finally {
    await app.close();
  }
});
