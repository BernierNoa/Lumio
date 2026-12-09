import { expect, test, type Page } from '@playwright/test';
import { launch, makeProject, newUserData, openCodeTab, screenshotsDir } from './helpers';

const shoot = process.env['LUMIO_SCREENSHOTS'] === '1';
const snap = async (page: Page, name: string) => {
  if (shoot) await page.screenshot({ path: `${screenshotsDir}/${name}.png` });
};

async function type(page: Page, text: string) {
  const box = page.getByLabel('Message', { exact: true });
  await box.click();
  await box.fill(text);
  await box.press('Enter');
}
const waitIdle = (page: Page) =>
  expect(page.getByRole('button', { name: 'Envoyer' })).toBeVisible();

test('deux sessions en parallèle : indicateurs d’état et alerte quand une session non affichée attend', async () => {
  const projectA = makeProject('projet-a');
  const projectB = makeProject('projet-b');
  const { app, page, errors } = await launch(newUserData(), {
    LUMIO_E2E_PICK_FOLDER: `${projectA}|${projectB}`,
    LUMIO_FAKE_DELAY: '60',
  });
  await openCodeTab(page);
  await page.getByTestId('add-project').click();
  await page.getByTestId('add-project').click();
  await expect(page.getByTestId('project')).toHaveCount(2);
  const a = page.getByTestId('project').filter({ hasText: 'projet-a' });
  const b = page.getByTestId('project').filter({ hasText: 'projet-b' });

  // Session A : tour long en cours
  await a.getByTestId('new-session').click();
  await type(page, '[slow] long dans A');
  await expect(a.getByTestId('code-session')).toHaveAttribute('data-indicator', 'running');

  // Session B (autre projet) : attend une permission pendant qu'on regarde B... puis on revient sur A
  await b.getByTestId('new-session').click();
  await type(page, '[perm] écris dans B');
  await expect(page.getByTestId('permission-card')).toBeVisible();
  await expect(b.getByTestId('code-session')).toHaveAttribute('data-indicator', 'waiting');
  await expect(a.getByTestId('code-session')).toHaveAttribute('data-indicator', /running|done/);

  // Une 2e session dans A, en parallèle des deux autres, pendant que B attend toujours
  await a.getByTestId('new-session').click();
  await type(page, '[perm] écris dans A2');
  await expect(page.getByTestId('permission-card')).toBeVisible();
  await expect(a.getByTestId('code-session')).toHaveCount(2);

  // B attend, non affichée : alerte dans la liste
  await expect(b.getByTestId('code-session')).toHaveAttribute('data-attention', 'true');
  await snap(page, 'code-parallel');
  await b.getByTestId('code-session').click();
  await expect(page.getByTestId('permission-card')).toContainText('Write');
  await expect(b.getByTestId('code-session')).not.toHaveAttribute('data-attention', 'true');
  await page.getByTestId('perm-allow').dispatchEvent('click');
  await expect(b.getByTestId('code-session')).toHaveAttribute('data-indicator', 'done');

  // Les deux sessions de A (en cours / en attente) sont restées actives
  await expect(a.getByTestId('code-session').nth(0)).toHaveAttribute(
    'data-indicator',
    /waiting|running|done/,
  );
  expect(errors).toEqual([]);
  await app.close();
});

test('pièces jointes @ : auto-complétion au clavier, et refus d’un chemin hors du projet', async () => {
  const project = makeProject('att');
  const { app, page } = await launch(newUserData(), {
    LUMIO_E2E_PICK_FOLDER: project,
    LUMIO_FAKE_DELAY: '0',
  });
  await openCodeTab(page);
  await page.getByTestId('add-project').click();
  await page.getByTestId('new-session').click();

  const box = page.getByLabel('Message', { exact: true });
  await box.click();
  await box.type('explique @RE');
  const list = page.getByTestId('mention-list');
  await expect(list).toContainText('README.md');
  await expect(list).not.toContainText('node_modules');
  await box.press('Enter'); // choisit la suggestion au lieu d'envoyer
  await expect(box).toHaveValue('explique @README.md ');
  await box.press('Enter');
  await expect(page.getByTestId('msg-user').last()).toContainText('explique @README.md');

  // sous-dossier
  await box.type('et @app');
  await expect(page.getByTestId('mention-list')).toContainText('src/app.ts');
  await box.press('Escape'); // ferme la liste sans rien interrompre
  await expect(page.getByTestId('mention-list')).toHaveCount(0);
  await box.fill('');

  // un chemin hors du projet est refusé par le cœur, avec un message explicite
  await box.fill('lis @../../etc/passwd');
  await box.press('Enter');
  await expect(page.getByRole('status').filter({ hasText: 'hors du projet' })).toBeVisible();
  await expect(page.getByTestId('msg-user')).toHaveCount(1); // rien n'a été envoyé
  await app.close();
});

test('réglages de projet : réglages Claude Code désactivés par défaut avec avertissement ; suppression confirmée', async () => {
  const project = makeProject('reglages');
  const { app, page } = await launch(newUserData(), { LUMIO_E2E_PICK_FOLDER: project });
  await openCodeTab(page);
  await page.getByTestId('add-project').click();
  await page.getByRole('button', { name: /Réglages du projet reglages/ }).click();

  const dialog = page.getByRole('dialog');
  await expect(dialog.getByTestId('project-path')).toContainText('reglages');
  await expect(dialog.getByTestId('use-claude-settings')).toHaveValue('inherit');
  await expect(dialog.getByTestId('settings-warning')).toContainText('nettement plus lent');
  await dialog.getByTestId('use-claude-settings').selectOption('on');
  await expect(dialog.getByTestId('use-claude-settings')).toHaveValue('on');
  await dialog.getByRole('button', { name: 'Fermer' }).click();
  await page.getByRole('button', { name: /Réglages du projet reglages/ }).click(); // persisté
  await expect(page.getByRole('dialog').getByTestId('use-claude-settings')).toHaveValue('on');

  await page.getByRole('button', { name: 'Retirer le projet' }).click();
  await expect(page.getByRole('alertdialog')).toContainText('ne sont jamais touchés');
  await page.getByTestId('confirm-action').click();
  await expect(page.getByTestId('projects-empty')).toBeVisible();
  await app.close();
});

test('renommer, archiver et supprimer une session avec confirmation', async () => {
  const project = makeProject('gestion');
  const { app, page } = await launch(newUserData(), {
    LUMIO_E2E_PICK_FOLDER: project,
    LUMIO_FAKE_DELAY: '0',
  });
  await openCodeTab(page);
  await page.getByTestId('add-project').click();
  await page.getByTestId('new-session').click();
  await type(page, '[tool] premier');
  await waitIdle(page);

  const row = page.getByTestId('code-session').first();
  await row.hover();
  await page.getByRole('button', { name: /Renommer/ }).click();
  const input = page.getByLabel('Nouveau titre');
  await input.fill('Ma session');
  await input.press('Enter');
  await expect(page.getByTestId('code-session').first()).toContainText('Ma session');

  await page.getByTestId('code-session').first().hover();
  await page.getByRole('button', { name: /Archiver « Ma session »/ }).click();
  await expect(page.getByTestId('code-session')).toHaveCount(0);
  await page.getByRole('button', { name: /Afficher les archivées \(1\)/ }).click();
  await expect(page.getByTestId('code-session')).toHaveCount(1);
  await page.getByTestId('code-session').first().hover();
  await page.getByRole('button', { name: /Désarchiver/ }).click();
  await expect(page.getByRole('button', { name: /archivées/ })).toHaveCount(0);

  await page.getByTestId('code-session').first().hover();
  await page.getByRole('button', { name: /Supprimer « Ma session »/ }).click();
  await page.getByRole('button', { name: 'Annuler' }).click();
  await expect(page.getByTestId('code-session')).toHaveCount(1);
  await page.getByTestId('code-session').first().hover();
  await page.getByRole('button', { name: /Supprimer « Ma session »/ }).click();
  await page.getByTestId('confirm-action').click();
  await expect(page.getByTestId('code-session')).toHaveCount(0);
  await app.close();
});
