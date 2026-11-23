import { expect, test } from '@playwright/test';
import { launch, makeProject, newUserData, openCodeTab, send } from './helpers';

test('choisir fournisseur et modèle dans Chat et Code, capacités désactivées, persistance après redémarrage', async () => {
  const userData = newUserData();
  const projectDir = makeProject('multi-prov');
  let { app, page, errors } = await launch(userData, { LUMIO_E2E_PICK_FOLDER: projectDir });

  try {
    // 1. Chat : choisir ChatGPT (OpenAI / codex) + modèle
    const chatProv = page.getByTestId('chat-provider-select');
    await expect(chatProv).toBeVisible();
    await chatProv.selectOption('codex');
    await expect(page.getByTestId('chat-tools-warning')).toBeVisible();

    const chatModel = page.getByTestId('chat-model-select');
    await chatModel.selectOption('gpt-5.4-mini');

    await send(page, 'Salut Codex');
    await expect(page.getByTestId('msg-assistant').last()).toContainText('Salut Codex');
    // Le fournisseur d'une conversation existante ne peut plus changer
    await expect(chatProv).toBeDisabled();
    await expect(chatProv).toHaveValue('codex');

    // 2. Code : ajouter un projet, choisir Gemini (Google / agy) + modèle, créer une session
    await openCodeTab(page);
    await page.getByTestId('add-project').click();
    await expect(page.getByTestId('project')).toHaveCount(1);

    await page.getByTestId('code-provider-select').selectOption('agy');
    await page.getByTestId('code-model-select').selectOption('gemini-3.8-flash-low');
    await page.getByTestId('new-session').click();

    await expect(page.getByTestId('provider-badge')).toHaveAttribute('data-provider', 'agy');
    await expect(page.getByTestId('static-permissions-notice')).toBeVisible();
    // Antigravity ne permet pas de changer de modèle en cours de session
    await expect(page.getByTestId('session-model-select')).toBeDisabled();

    expect(errors).toEqual([]);

    // 3. Redémarrage : les deux sessions conservent leur fournisseur
    await app.close();
    ({ app, page, errors } = await launch(userData));

    await page.getByTestId('conversation-item').first().click();
    await expect(page.getByTestId('chat-provider-select')).toHaveValue('codex');
    await expect(page.getByTestId('chat-provider-select')).toBeDisabled();

    await openCodeTab(page);
    await page.getByTestId('code-session').first().click();
    await expect(page.getByTestId('provider-badge')).toHaveAttribute('data-provider', 'agy');
    expect(errors).toEqual([]);
  } finally {
    await app.close();
  }
});
