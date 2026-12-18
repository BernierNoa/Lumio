import { expect, test } from '@playwright/test';
import { launch, newUserData, pick } from './helpers';

test('projets : créer, instructions, connaissances, conversation rattachée', async () => {
  const { app, page, errors } = await launch(newUserData());
  await page.getByRole('button', { name: 'Projets', exact: true }).click();
  await expect(page.getByTestId('projects-empty')).toBeVisible();

  await page.getByTestId('new-project').click();
  await page.getByTestId('project-name').fill('Thèse');
  await page.getByTestId('project-description').fill('Rédaction du chapitre 2');
  await page.getByTestId('project-submit').click();
  await expect(page.getByTestId('project-title')).toHaveText('Thèse');

  await page.getByTestId('instructions-edit').click();
  await page.getByTestId('instructions-input').fill('Réponds toujours en français.');
  await page.getByTestId('instructions-save').click();
  await expect(page.getByTestId('instructions-preview')).toHaveText(
    'Réponds toujours en français.',
  );

  await page.getByTestId('knowledge-add').click();
  await page.getByTestId('knowledge-add-text').click();
  await page.getByTestId('doc-title').fill('plan.md');
  await page.getByTestId('doc-content').fill('# Plan\n1. Intro\n2. Méthode');
  await page.getByTestId('doc-save').click();
  await expect(page.getByTestId('knowledge-list')).toContainText('plan.md');
  await expect(page.getByTestId('knowledge-capacity')).toContainText('% de la capacité');

  // Modèle et puissance choisis avant de démarrer la conversation du projet.
  await pick(page, 'project-model-select', 'claude-opus-5-5');
  await expect(page.getByTestId('project-model-summary')).toContainText('Opus 5.5');
  await page.getByTestId('project-effort').locator('[data-stop="high"]').click();
  await expect(page.getByTestId('project-effort')).toHaveAttribute('data-value', 'high');
  await expect(page.getByTestId('project-model-summary')).toContainText('Élevé');

  // Premier message depuis la page du projet : la conversation s'ouvre dans Chat, rangée dans le projet.
  await page.getByTestId('project-composer').fill('Bonjour');
  await page.getByTestId('project-send').click();
  await expect(page.locator('[data-testid="msg-assistant"][data-streaming="false"]')).toBeVisible();
  await expect(page.getByTestId('chat-project-chip').first()).toHaveText('Thèse');
  await expect(page.getByTestId('chat-effort')).toHaveAttribute('data-value', 'high');

  // Retour au projet via la pastille : la conversation y est listée.
  await page.getByTestId('chat-project-chip').first().click();
  await expect(page.getByTestId('project-chats')).toBeVisible();

  await page.getByTestId('projects-back').click();
  await expect(page.getByTestId('project-card')).toContainText('Thèse');
  expect(errors).toEqual([]);
  await app.close();
});
