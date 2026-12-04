import { expect, test } from '@playwright/test';
import { launch, newUserData, pick, screenshotsDir, send } from './helpers';

const shoot = process.env['LUMIO_SCREENSHOTS'] === '1';

test('chat : aperçu HTML/Markdown, barre d’effort, outils', async () => {
  const { app, page, errors } = await launch(newUserData());
  try {
    // Attend que le cœur soit joint (l'interface se remonte une fois au démarrage)
    await expect(page.getByLabel('Message', { exact: true })).toBeEnabled();
    // Écran d'accueil et suggestions
    await expect(page.getByText('Comment puis-je t’aider ?')).toBeVisible();
    await expect(page.getByTestId('suggestion')).toHaveCount(4);

    // Barre d'effort Claude : moyen par défaut, choix « Élevé »
    const effort = page.getByTestId('chat-effort');
    await expect(effort).toHaveAttribute('data-value', 'medium');
    await effort.locator('[data-stop="high"]').click();
    await expect(effort).toHaveAttribute('data-value', 'high');
    await effort.focus();
    await page.keyboard.press('ArrowLeft');
    await expect(effort).toHaveAttribute('data-value', 'medium');
    await effort.locator('[data-stop="high"]').click();

    // Haiku : pas de réglage d'effort
    await pick(page, 'chat-model-select', 'claude-haiku-5-5');
    await expect(page.getByTestId('chat-effort')).toHaveCount(0);
    await pick(page, 'chat-model-select', 'claude-sonnet-5-5');
    await expect(page.getByTestId('chat-effort')).toHaveAttribute('data-value', 'high');

    // Page HTML et document Markdown : aperçu isolé, onglet Code
    await send(page, '[artifact] fais-moi une page');
    const blocks = page.getByTestId('artifact-block');
    await expect(blocks).toHaveCount(2);
    const html = blocks.nth(0);
    const frame = html.locator('iframe');
    await expect(frame).toHaveAttribute('sandbox', 'allow-scripts');
    // La page est servie par le cœur, scripts exécutés, sans accès à l'application
    await expect(frame).toHaveAttribute(
      'src',
      /^http:\/\/127\.0\.0\.1:\d+\/artifact\/[0-9a-f]{48}$/,
    );
    const inner = page.frameLocator('[data-testid="artifact-frame"]').first();
    await expect(inner.locator('#titre')).toHaveText('Café du coin');
    await expect(inner.locator('#p')).toHaveText('Script exécuté');
    const md = blocks.nth(1);
    await expect(
      md.getByTestId('artifact-markdown').getByRole('heading', { name: 'Plan de projet' }),
    ).toBeVisible();
    if (shoot) await page.screenshot({ path: `${screenshotsDir}/chat-artifacts.png` });
    await html.getByTestId('artifact-tab-code').click();
    await expect(html.getByTestId('code-block')).toContainText('Café du coin');
    await html.getByTestId('artifact-tab-preview').click();
    await expect(frame).toBeVisible();

    // L'effort choisi est conservé dans la conversation
    await expect(page.getByTestId('chat-effort')).toHaveAttribute('data-value', 'high');
    expect(errors, errors.join('\n')).toEqual([]);
  } finally {
    await app.close();
  }
});
