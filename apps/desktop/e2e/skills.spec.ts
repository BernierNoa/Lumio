import { expect, test, type Page } from '@playwright/test';
import { launch, newUserData, screenshotsDir } from './helpers';

const shoot = process.env['LUMIO_SCREENSHOTS'] === '1';
const snap = async (page: Page, name: string) => {
  if (shoot) await page.screenshot({ path: `${screenshotsDir}/${name}.png` });
};

test('skills : créer, modifier, désactiver, économie de tokens', async () => {
  const { app, page, errors } = await launch(newUserData());
  await page.getByRole('button', { name: 'MCP & Skills', exact: true }).click();
  await page.getByRole('tab', { name: 'Skills', exact: true }).click();
  await expect(page.getByTestId('skills-empty')).toBeVisible();
  await expect(page.getByTestId('skills-claude-empty')).toBeVisible();
  await expect(page.getByTestId('skill-filter')).toHaveAttribute('aria-checked', 'true');

  await page.getByTestId('skill-new').click();
  await page.getByTestId('skill-name').fill('Revue');
  await expect(page.getByTestId('skill-name')).toHaveValue('revue'); // minuscules imposées
  await page
    .getByTestId('skill-description')
    .fill('Relire un diff avant commit : bugs, sécurité, lisibilité.');
  await page
    .getByTestId('skill-instructions')
    .fill(
      '1. Lance `git diff`.\n2. Classe les problèmes par gravité.\n3. Propose les corrections.',
    );
  await snap(page, 'skills-editor');
  await page.getByTestId('skill-save').click();
  const row = page.locator('[data-skill="lumio:revue"]');
  await expect(row).toContainText('lumio:revue');
  await expect(row.getByTestId('skill-toggle')).toHaveAttribute('aria-checked', 'true');

  // Doublon : erreur affichée dans le formulaire.
  await page.getByTestId('skill-new').click();
  await page.getByTestId('skill-name').fill('revue');
  await page.getByTestId('skill-description').fill('x');
  await page.getByTestId('skill-save').click();
  await expect(page.getByTestId('skill-error')).toContainText('existe déjà');
  await page.getByRole('button', { name: 'Annuler' }).click();

  // Renommage : les instructions sont rechargées et conservées.
  await row.hover();
  await page.getByRole('button', { name: 'Modifier revue' }).click();
  await expect(page.getByTestId('skill-instructions')).toHaveValue(/git diff/);
  await page.getByTestId('skill-name').fill('relecture');
  await page.getByTestId('skill-save').click();
  const renamed = page.locator('[data-skill="lumio:relecture"]');
  await expect(renamed).toBeVisible();

  await renamed.getByTestId('skill-toggle').click();
  await expect(renamed.getByTestId('skill-toggle')).toHaveAttribute('aria-checked', 'false');
  await page.getByTestId('skill-filter').click();
  await expect(page.getByTestId('skill-filter')).toHaveAttribute('aria-checked', 'false');
  await page.getByTestId('skill-filter').click();
  await snap(page, 'skills');

  expect(errors).toEqual([]);
  await app.close();
});

test('contexte : jauge après un tour, détail, compaction de la conversation', async () => {
  const { app, page, errors } = await launch(newUserData());
  const box = page.getByLabel('Message', { exact: true });
  await box.fill('Bonjour Lumio');
  await box.press('Enter');
  const meter = page.getByTestId('context-meter');
  await expect(meter).toBeVisible({ timeout: 20_000 });
  await expect(meter).toHaveAttribute('data-ratio', '12'); // 23 202 / 200 000
  await meter.click();
  await expect(page.getByTestId('context-details')).toContainText('23 k / 200 k');
  await expect(page.getByTestId('context-details')).toContainText('(92 %)'); // part de l'entrée lue en cache
  await snap(page, 'context-meter');
  await page.getByTestId('compact-session').click();
  await expect(page.getByTestId('compacted')).toContainText('48 k → 6 k');
  await expect(meter).toHaveAttribute('data-ratio', '3');
  expect(errors).toEqual([]);
  await app.close();
});
