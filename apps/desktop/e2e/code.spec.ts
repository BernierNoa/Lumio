import { expect, test, type Page } from '@playwright/test';
import { launch, makeProject, newUserData, openCodeTab, screenshotsDir } from './helpers';

const shoot = process.env['LUMIO_SCREENSHOTS'] === '1';
const snap = async (page: Page, name: string) => {
  if (shoot) await page.screenshot({ path: `${screenshotsDir}/${name}.png` });
};

async function type(page: Page, text: string) {
  const box = page.getByLabel('Message');
  await box.click();
  await box.fill(text);
  await box.press('Enter');
}
const waitIdle = (page: Page) =>
  expect(page.getByRole('button', { name: 'Envoyer' })).toBeVisible();

test('projet, session, outils, permissions, plan, modes, Échap, redémarrage', async () => {
  const userData = newUserData();
  const project = makeProject('mon-projet');
  const env = { LUMIO_E2E_PICK_FOLDER: project, LUMIO_FAKE_DELAY: '40' };
  let { app, page, errors } = await launch(userData, env);
  await openCodeTab(page);

  // Projet : état vide, puis ajout via le sélecteur natif (simulé), branche git détectée
  await expect(page.getByTestId('projects-empty')).toBeVisible();
  await page.getByTestId('add-project').click();
  const proj = page.getByTestId('project');
  await expect(proj).toContainText('mon-projet');
  await expect(page.getByTestId('project-branch')).toContainText('main');
  await expect(proj).toContainText('Local');

  // Session : créée dans le projet, mode « Demander » affiché
  await page.getByTestId('new-session').click();
  await expect(page.getByTestId('code-session')).toHaveCount(1);
  await expect(page.getByTestId('mode-badge')).toHaveText('Demander');
  await expect(page.getByTestId('session-branch')).toContainText('main');

  // Appels d'outils : cartes repliables (Read, Bash)
  await type(page, '[tool] regarde le projet');
  await expect(page.getByTestId('tool-card')).toHaveCount(2);
  const bash = page.locator('[data-testid="tool-card"][data-tool="Bash"]');
  await expect(bash).toContainText('Lister les fichiers');
  await expect(bash).toHaveAttribute('data-open', 'false');
  await bash.getByRole('button').first().click();
  await expect(bash).toHaveAttribute('data-open', 'true');
  await expect(bash).toContainText('ls -la');
  await expect(bash).toContainText('hello.txt');
  await waitIdle(page);
  await snap(page, 'code-tool');

  // Permission : autoriser une fois
  await type(page, '[perm] modifie hello.txt');
  const card = page.getByTestId('permission-card').last();
  await expect(card).toContainText('Autorisation demandée : Write');
  await expect(card.getByTestId('perm-always')).toContainText(
    'Toujours autoriser Write pour cette session',
  );
  await expect(page.getByTestId('code-session')).toHaveAttribute('data-indicator', 'waiting');
  await snap(page, 'code-permission');
  // DIAGNOSTIC TEMPORAIRE (échec Windows)
  console.log('DIAG', JSON.stringify(await page.evaluate(() => ({ dpr: devicePixelRatio, w: innerWidth, h: innerHeight, cards: document.querySelectorAll('[data-testid="permission-card"]').length, btns: ['perm-allow', 'perm-always', 'perm-deny'].map((t) => { const r = document.querySelector(`[data-testid="${t}"]`)?.getBoundingClientRect(); return r && [t, Math.round(r.x), Math.round(r.y), Math.round(r.width), Math.round(r.height)]; }) }))));
  await card.getByTestId('perm-allow').click();
  console.log('DIAG after', JSON.stringify(await page.getByTestId('permission-outcome').allTextContents()));
  await expect(card.getByTestId('permission-outcome')).toHaveText('Autorisé une fois');
  await waitIdle(page);
  await expect(page.getByTestId('turn-summary').last()).toContainText('1 fichier modifié');
  await expect(page.getByTestId('turn-summary').last()).toContainText('+2');

  // Permission : refuser
  await type(page, '[perm] encore');
  const second = page.getByTestId('permission-card').last();
  await second.getByTestId('perm-deny').click();
  await expect(second.getByTestId('permission-outcome')).toHaveText('Refusé');
  await waitIdle(page);

  // Permission : toujours autoriser (cette session, cet outil) puis plus aucune demande pour Write
  await type(page, '[perm] toujours');
  const third = page.getByTestId('permission-card').last();
  await third.getByTestId('perm-always').click();
  await expect(third.getByTestId('permission-outcome')).toContainText('toute la session');
  await waitIdle(page);
  const before = await page.getByTestId('permission-card').count();
  await type(page, '[perm] sans nouvelle demande');
  await expect(page.getByTestId('msg-user').last()).toContainText('sans nouvelle demande');
  await waitIdle(page);
  expect(await page.getByTestId('permission-card').count()).toBe(before);

  // Maj+Tab : default → acceptEdits → plan
  const box = page.getByLabel('Message');
  await box.click();
  await box.press('Shift+Tab');
  await expect(page.getByTestId('mode-badge')).toHaveText('Accepter les éditions');
  await expect(page.getByTestId('mode-select')).toHaveValue('acceptEdits');
  await box.press('Shift+Tab');
  await expect(page.getByTestId('mode-badge')).toHaveText('Plan');

  // Plan : affiché en entier, Approuver → on sort du mode plan
  await type(page, '[plan] propose un plan');
  const plan = page.getByTestId('plan-card');
  await expect(plan).toContainText('Ajouter la fonction');
  await expect(plan).toContainText("Aucun fichier n'est modifié avant ton accord.");
  await snap(page, 'code-plan');
  await plan.getByTestId('plan-approve').click();
  await expect(plan.getByTestId('permission-outcome')).toHaveText('Plan approuvé');
  await expect(page.getByTestId('mode-badge')).toHaveText('Demander');
  await waitIdle(page);

  // Liste de tâches de l'agent
  await type(page, '[todo] planifie');
  await expect(page.getByTestId('todo-panel')).toContainText('Lancer les tests');
  await waitIdle(page);
  await expect(page.getByTestId('todo-panel').locator('[data-status="completed"]')).toHaveCount(1);

  // Échap interrompt le tour en cours
  await type(page, '[slow] long');
  await expect(page.getByRole('button', { name: 'Arrêter la réponse' })).toBeVisible();
  await expect(page.locator('[data-testid="msg-assistant"][data-streaming="true"]')).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(page.getByTestId('interrupted')).toContainText('Terminée (interrompue)');
  await waitIdle(page);
  await expect(page.getByTestId('code-session')).toHaveAttribute('data-indicator', 'done');
  await snap(page, 'code-projects');
  expect(errors).toEqual([]);

  // Redémarrage complet : projet, session et historique retrouvés, la session continue
  const count = await page.getByTestId('tool-card').count();
  await app.close();
  ({ app, page, errors } = await launch(userData, env));
  await openCodeTab(page);
  await expect(page.getByTestId('project')).toContainText('mon-projet');
  await expect(page.getByTestId('code-session')).toHaveCount(1);
  await page.getByTestId('code-session').click();
  await expect(page.getByTestId('tool-card')).toHaveCount(count);
  await expect(page.getByTestId('plan-card')).toBeVisible();
  await expect(page.getByTestId('interrupted')).toBeVisible();
  await type(page, '[tool] reprise');
  await expect(page.getByTestId('tool-card')).toHaveCount(count + 2);
  await waitIdle(page);
  expect(errors).toEqual([]);
  await app.close();
});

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
  await page.getByTestId('perm-allow').click();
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

  const box = page.getByLabel('Message');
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
