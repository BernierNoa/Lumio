import { expect, test } from '@playwright/test';
import { launch, newUserData, send } from './helpers';

test('quotas : tableau de bord ; recherche globale dans la palette', async () => {
  const { app, page, errors } = await launch(newUserData());

  await send(page, 'Parle-moi des girafes');
  await expect(page.locator('[data-testid="msg-assistant"][data-streaming="false"]')).toBeVisible();

  // Recherche globale (Ctrl+Maj+F) : titre et message trouvés, accents ignorés, ouverture de la session.
  await page.keyboard.press('Control+N');
  await expect(page.getByTestId('msg-user')).toHaveCount(0);
  await page.keyboard.press('Control+Shift+F');
  await page.getByTestId('palette-input').fill('demonstration');
  const hit = page.getByTestId('search-hit');
  await expect(hit.first()).toBeVisible();
  await expect(hit.first()).toContainText('Parle-moi des girafes');
  await expect(hit.locator('mark').first()).toHaveText(/démonstration/i);
  await hit.first().click();
  await expect(page.getByTestId('palette')).toHaveCount(0);
  await expect(page.getByTestId('msg-user').first()).toContainText('girafes');

  // Quotas : le tour du chat est compté (fixture : 30 + 60 + 21 400 + 1 800 tokens).
  await page.getByRole('button', { name: 'Quotas' }).click();
  await expect(page.getByTestId('usage-totals')).toContainText('23,3 k');
  await expect(page.getByTestId('usage-totals')).toContainText('1 tours');
  await expect(page.getByTestId('usage-no-limits')).toBeVisible();
  await expect(page.getByTestId('usage-providers')).toContainText('Claude');
  await page.getByTestId('usage-period-30').click();
  await expect(page.getByTestId('usage-days').locator('div')).toHaveCount(30);
  await page.getByTestId('usage-sessions').getByRole('button').first().click();
  await expect(page.getByTestId('msg-user').first()).toContainText('girafes');

  expect(errors).toEqual([]);
  await app.close();
});
