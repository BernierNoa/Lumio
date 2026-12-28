import { expect, test, type ElectronApplication, type Page } from '@playwright/test';
import { launch, makeProject, newUserData, screenshotsDir, send } from './helpers';

const shoot = process.env['LUMIO_SCREENSHOTS'] === '1';
const snap = async (page: Page, name: string) => {
  if (shoot) await page.screenshot({ path: `${screenshotsDir}/${name}.png` });
};

/** Fenêtre au format téléphone (390 × 844) : même mise en page que l'interface web sur mobile (< 768 px). */
async function phone(app: ElectronApplication, page: Page): Promise<void> {
  await app.evaluate(({ BrowserWindow }) => {
    const w = BrowserWindow.getAllWindows()[0]!;
    w.setMinimumSize(320, 480);
    w.setContentSize(390, 844);
  });
  await expect.poll(() => page.evaluate(() => window.innerWidth)).toBe(390);
}

const noHorizontalScroll = (page: Page) =>
  expect
    .poll(() => page.evaluate(() => document.documentElement.scrollWidth))
    .toBeLessThanOrEqual(390);

test('mobile : barre d’onglets, liste puis détail, retour, menu Plus', async () => {
  const { app, page, errors } = await launch(newUserData());
  await phone(app, page);

  // La barre supérieure bureau laisse place à la barre d'onglets du bas.
  await expect(page.getByTestId('mobile-tabbar')).toBeVisible();
  await expect(page.getByRole('navigation', { name: 'Fonctionnalités' }).last()).toBeVisible();
  await expect(page.getByTestId('desktop-nav')).toBeHidden();

  // Chat : la liste occupe l'écran ; « Nouveau chat » ouvre la conversation, plein écran.
  await expect(page.getByRole('region', { name: 'Conversations' })).toBeVisible();
  await expect(page.getByRole('main', { name: 'Conversation' })).toBeHidden();
  await snap(page, 'mobile-chat-list');
  await page.getByTestId('new-chat').click();
  await expect(page.getByRole('main', { name: 'Conversation' })).toBeVisible();
  await expect(page.getByRole('region', { name: 'Conversations' })).toBeHidden();
  await expect(page.getByTestId('mobile-back')).toHaveText(/Conversations/);

  await send(page, 'Bonjour depuis le téléphone');
  await expect(page.locator('[data-testid="msg-assistant"][data-streaming="false"]')).toBeVisible();
  await noHorizontalScroll(page);
  await snap(page, 'mobile-chat');

  // Sélecteur aligné à droite et jauge de contexte : leurs menus restent visibles dans les 390 px.
  await page.getByTestId('chat-model-select').click();
  const modelList = page.getByRole('listbox', { name: 'Modèle' });
  await expect(modelList).toBeVisible();
  const modelBox = await modelList.boundingBox();
  expect(modelBox).not.toBeNull();
  expect(modelBox!.x).toBeGreaterThanOrEqual(0);
  expect(modelBox!.x + modelBox!.width).toBeLessThanOrEqual(390);
  await page.keyboard.press('Escape');

  await page.getByTestId('context-meter').click();
  const ctxBox = await page.getByTestId('context-details').boundingBox();
  expect(ctxBox).not.toBeNull();
  expect(ctxBox!.x).toBeGreaterThanOrEqual(0);
  expect(ctxBox!.x + ctxBox!.width).toBeLessThanOrEqual(390);
  expect(ctxBox!.height).toBeGreaterThan(100);
  await page.keyboard.press('Escape');

  // Retour à la liste : la conversation y figure, et la rouvrir ramène au détail.
  await page.getByTestId('mobile-back').click();
  await expect(page.getByRole('region', { name: 'Conversations' })).toBeVisible();
  await expect(page.getByTestId('mobile-back')).toBeHidden();
  await page.getByTestId('conversation-item').first().click();
  await expect(page.getByTestId('conv-title')).toHaveText('Bonjour depuis le téléphone');

  // Menu « Plus » : pages secondaires, puis Réglages en liste → section.
  await page.getByTestId('mobile-tab-more').click();
  await expect(page.getByTestId('mobile-more-sheet')).toBeVisible();
  await snap(page, 'mobile-more');
  await page.getByTestId('mobile-tab-settings').click();
  await expect(page.getByTestId('mobile-more-sheet')).toBeHidden();
  await expect(page.getByTestId('mobile-tab-more')).toHaveAttribute('aria-current', 'page');
  await page.getByTestId('settings-tab-appearance').click();
  await expect(page.getByTestId('settings-appearance')).toBeVisible();
  await expect(page.getByRole('navigation', { name: 'Sections des réglages' })).toBeHidden();
  await page.getByTestId('mobile-back').click();
  await expect(page.getByRole('navigation', { name: 'Sections des réglages' })).toBeVisible();

  // Revenir à une largeur de bureau rétablit les deux colonnes et la navigation supérieure.
  await app.evaluate(({ BrowserWindow }) =>
    BrowserWindow.getAllWindows()[0]!.setContentSize(1280, 800),
  );
  await expect(page.getByTestId('mobile-tabbar')).toBeHidden();
  await expect(page.getByTestId('desktop-nav')).toBeVisible();

  expect(errors).toEqual([]);
  await app.close();
});

test('mobile : session de code, panneau Diff en plein écran puis retour à la conversation', async () => {
  const project = makeProject('mobile-proj');
  const { app, page, errors } = await launch(newUserData(), { LUMIO_E2E_PICK_FOLDER: project });
  await phone(app, page);

  await page.getByTestId('mobile-tab-code').click();
  await page.getByTestId('add-project').click();
  await expect(page.getByTestId('project')).toBeVisible();
  await page.getByTestId('new-session').first().click();

  // La session s'ouvre seule à l'écran (un seul volet, pas de scission).
  await expect(page.getByRole('main', { name: 'Espace Code' })).toBeVisible();
  await expect(page.getByRole('region', { name: 'Projets et sessions' })).toBeHidden();
  await expect(page.getByTestId('code-pane-split')).toBeHidden();
  await expect(page.getByTestId('mobile-back')).toHaveText(/Projets/);

  // Panneau : il remplace la conversation ; « Conversation » y ramène.
  await page.getByTestId('panel-show').click();
  await expect(page.getByTestId('bottom-panel')).toBeVisible();
  await expect(page.getByTestId('code-pane')).toBeHidden();
  await noHorizontalScroll(page);
  await snap(page, 'mobile-code-diff');
  await page.getByTestId('panel-conversation').click();
  await expect(page.getByTestId('code-pane')).toBeVisible();
  await expect(page.getByTestId('panel-show')).toBeVisible();

  expect(errors).toEqual([]);
  await app.close();
});
