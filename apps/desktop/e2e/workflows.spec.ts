import { expect, test } from '@playwright/test';
import { launch, newUserData } from './helpers';

test('workflows : créer depuis un modèle, activer, lancer, historique', async () => {
  const { app, page, errors } = await launch(newUserData());
  await page.getByRole('button', { name: 'Workflows', exact: true }).click();

  await page.getByTestId('wf-new').click();
  await page.getByTestId('wf-template-Résumé quotidien').click();
  await expect(page.getByTestId('wf-title')).toBeVisible();

  await page.getByTestId('wf-enabled').click();
  await expect(page.getByTestId('wf-enabled')).toBeChecked();
  await page.getByTestId('wf-run').click();
  await expect(page.getByTestId('wf-history')).toContainText(/succès|terminé|réussi/i, {
    timeout: 20_000,
  });
  expect(errors).toEqual([]);
  await app.close();
});
