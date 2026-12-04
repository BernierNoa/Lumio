import { expect, test } from '@playwright/test';
import { launch, makeProject, newUserData, openCodeTab } from './helpers';

test('sessions de code côte à côte : onglets, split, Échap isolé, brouillons et redémarrage', async () => {
  const userData = newUserData();
  const projectA = makeProject('projet-alpha');
  const projectB = makeProject('projet-beta');
  const env = {
    LUMIO_E2E_PICK_FOLDER: `${projectA}|${projectB}`,
    LUMIO_FAKE_DELAY: '60',
  };

  let { app, page, errors } = await launch(userData, env);
  await openCodeTab(page);

  await page.getByTestId('add-project').click();
  await page.getByTestId('add-project').click();
  await expect(page.getByTestId('project')).toHaveCount(2);

  const projA = page.getByTestId('project').filter({ hasText: 'projet-alpha' });
  const projB = page.getByTestId('project').filter({ hasText: 'projet-beta' });

  // Crée 2 sessions (A et B) : ouvertes comme 2 onglets dans le même volet.
  await projA.getByTestId('new-session').click();
  await projB.getByTestId('new-session').click();
  await expect(page.getByTestId('code-pane')).toHaveCount(1);
  await expect(page.getByTestId('code-tab')).toHaveCount(2);

  // Brouillon conservé lorsqu'on change d'onglet.
  await page.getByLabel('Message', { exact: true }).fill('brouillon beta');
  await page.getByTestId('code-tab').nth(0).getByRole('tab').click();
  await expect(page.getByLabel('Message', { exact: true })).toHaveValue('');
  await page.getByTestId('code-tab').nth(1).getByRole('tab').click();
  await expect(page.getByLabel('Message', { exact: true })).toHaveValue('brouillon beta');
  await page.getByLabel('Message', { exact: true }).fill('');

  // Ouvre la session de projet-alpha côte à côte via le bouton Split au survol.
  await projA.getByTestId('code-session').hover();
  await projA.getByTestId('open-split').click();
  await expect(page.getByTestId('code-pane')).toHaveCount(2);
  await expect(page.getByTestId('panel-project-name')).toBeVisible();

  const pane1 = page.getByTestId('code-pane').nth(0);
  const pane2 = page.getByTestId('code-pane').nth(1);

  // Lance [perm] dans le volet 1 et [slow] dans le volet 2 en parallèle.
  const box1 = pane1.getByLabel('Message', { exact: true });
  await box1.click();
  await box1.fill('[perm] édite beta');
  await box1.press('Enter');
  await expect(pane1.getByTestId('permission-card')).toBeVisible();

  const box2 = pane2.getByLabel('Message', { exact: true });
  await box2.click();
  await box2.fill('[slow] travail long alpha');
  await box2.press('Enter');
  await expect(pane2.getByRole('button', { name: 'Arrêter la réponse' })).toBeVisible();
  await expect(pane2).toHaveAttribute('data-active', 'true');

  // Échap n'interrompt QUE le volet actif (volet 2), le volet 1 garde sa permission en attente.
  await page.keyboard.press('Escape');
  await expect(pane2.getByTestId('interrupted')).toBeVisible();
  await expect(pane1.getByTestId('permission-card')).toBeVisible();

  // Cliquer dans le volet 1 l'active et permet de valider sa permission.
  await pane1.getByTestId('perm-allow').dispatchEvent('click');
  await expect(pane1.getByTestId('permission-outcome')).toHaveText('Autorisé une fois');

  // Replier et ré-afficher la colonne Projets.
  await page.getByTestId('projects-collapse').click();
  await expect(page.getByTestId('add-project')).toHaveCount(0);
  await page.getByTestId('projects-expand').click();
  await expect(page.getByTestId('add-project')).toBeVisible();

  expect(errors).toEqual([]);

  // Redémarrage : les 2 volets côte à côte sont restaurés avec leurs historiques.
  await app.close();
  ({ app, page, errors } = await launch(userData, env));
  await openCodeTab(page);
  await expect(page.getByTestId('code-pane')).toHaveCount(2);
  await expect(page.getByTestId('code-pane').nth(0).getByTestId('permission-outcome')).toHaveText(
    'Autorisé une fois',
  );
  await expect(page.getByTestId('code-pane').nth(1).getByTestId('interrupted')).toBeVisible();

  // Fermer l'onglet du volet 2 revient proprement en mono-volet.
  await page.getByTestId('code-pane').nth(1).getByTestId('code-tab-close').click();
  await expect(page.getByTestId('code-pane')).toHaveCount(1);
  expect(errors).toEqual([]);

  await app.close();
});
