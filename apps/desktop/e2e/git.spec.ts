import { execFileSync } from 'node:child_process';
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { expect, test, type Page } from '@playwright/test';
import {
  launch,
  makePlainDir,
  makeRealRepo,
  newUserData,
  openCodeTab,
  screenshotsDir,
} from './helpers';

const shoot = process.env['LUMIO_SCREENSHOTS'] === '1';
const snap = async (page: Page, name: string) => {
  if (shoot) await page.screenshot({ path: `${screenshotsDir}/${name}.png` });
};
const waitIdle = (page: Page) =>
  expect(page.getByRole('button', { name: 'Envoyer' })).toBeVisible();

async function type(page: Page, text: string) {
  const box = page.getByLabel('Message', { exact: true });
  await box.click();
  await box.fill(text);
  await box.press('Enter');
}

async function addProjectAndSession(page: Page) {
  await openCodeTab(page);
  await page.getByTestId('add-project').click();
  await expect(page.getByTestId('project')).toBeVisible();
  await page.getByTestId('new-session').click();
  await expect(page.getByTestId('code-session')).toHaveCount(1);
}

test('diff, stage, commit : le commit apparaît dans git log, avec mon identité et sans trailer', async () => {
  const repo = makeRealRepo('mon-depot');
  const { app, page, errors } = await launch(newUserData(), {
    LUMIO_E2E_PICK_FOLDER: repo,
    LUMIO_FAKE_DELAY: '20',
  });
  await addProjectAndSession(page);

  // Dépôt propre
  await expect(page.getByTestId('bottom-panel')).toBeVisible();
  await expect(page.getByTestId('git-clean')).toBeVisible();

  // Un fichier change sur le disque ; la fin d'un tour de l'agent actualise le diff (sans clic)
  writeFileSync(
    join(repo, 'src', 'app.ts'),
    'export const a = 1;\nexport const b = 3;\nexport const c = 4;\n',
  );
  await type(page, 'bonjour');
  await waitIdle(page);
  const row = page.locator('[data-testid="git-file"][data-path="src/app.ts"]');
  await expect(row).toBeVisible();
  await expect(row.getByTestId('additions')).toHaveText('+2');
  await expect(row.getByTestId('deletions')).toHaveText('−1');
  await expect(page.getByTestId('diff-count')).toHaveText('1');

  // Diff unifié, numéros de ligne et coloration
  await row.getByRole('button').click();
  const diff = page.getByTestId('diff-view');
  await expect(diff).toHaveAttribute('data-view', 'unified');
  await expect(diff).toContainText('export const c = 4;');
  await expect(diff.locator('.diff-gutter-insert').first()).toBeVisible();
  await expect(diff.locator('.token').first()).toBeVisible();
  await snap(page, 'diff-unified');

  // Côte à côte
  await page.getByTestId('view-split').click();
  await expect(diff).toHaveAttribute('data-view', 'split');
  await expect(diff.locator('table.diff-split')).toBeVisible();
  await snap(page, 'diff-split');

  // Actualiser : un nouveau fichier non suivi apparaît
  writeFileSync(join(repo, 'notes.md'), 'nouvelle note\n');
  await page.getByTestId('diff-refresh').click();
  const notes = page.locator('[data-testid="git-file"][data-path="notes.md"]');
  await expect(notes).toBeVisible();

  // Validation : rien d'indexé / message vide → Commit désactivé
  await expect(page.getByTestId('commit-button')).toBeDisabled();
  await row.getByRole('checkbox').click();
  await expect(row).toHaveAttribute('data-staged', 'checked');
  await expect(page.getByTestId('commit-button')).toBeDisabled(); // message vide

  // Proposer un message (moteur factice) puis le modifier
  await page.getByTestId('commit-suggest').click();
  const message = page.getByTestId('commit-message');
  await expect(message).toHaveValue(/^feat: ajoute la page d'accueil/);
  await message.fill('feat: met à jour app.ts');
  await expect(page.getByTestId('commit-button')).toBeEnabled();
  await snap(page, 'commit-panel');

  await page.getByTestId('commit-button').click();
  await expect(page.getByTestId('commit-done')).toBeVisible();
  await expect(row).toHaveCount(0); // le fichier indexé a quitté la liste
  await expect(notes).toBeVisible(); // le non suivi reste

  const log = execFileSync('git', ['log', '-1', '--format=%an <%ae>%n%s%n%b'], {
    cwd: repo,
    encoding: 'utf8',
  });
  expect(log).toContain('Testeur <testeur@example.com>');
  expect(log).toContain('feat: met à jour app.ts');
  expect(log).not.toMatch(/co-authored-by|claude|generated/i);
  expect(execFileSync('git', ['status', '--porcelain'], { cwd: repo, encoding: 'utf8' })).toContain(
    '?? notes.md',
  );

  expect(errors).toEqual([]);
  await app.close();
});

test('erreur Git claire : identité manquante', async () => {
  const repo = makeRealRepo('sans-identite');
  execFileSync('git', ['config', '--unset', 'user.name'], { cwd: repo });
  execFileSync('git', ['config', '--unset', 'user.email'], { cwd: repo });
  execFileSync('git', ['config', 'user.useConfigOnly', 'true'], { cwd: repo });
  writeFileSync(join(repo, 'x.txt'), 'x\n');
  const { app, page } = await launch(newUserData(), { LUMIO_E2E_PICK_FOLDER: repo });
  await addProjectAndSession(page);
  const row = page.locator('[data-testid="git-file"][data-path="x.txt"]');
  await row.getByRole('checkbox').click();
  await page.getByTestId('commit-message').fill('feat: x');
  await page.getByTestId('commit-button').click();
  await expect(page.getByTestId('commit-error')).toContainText('Identité Git manquante');
  await expect(page.getByTestId('commit-message')).toHaveValue('feat: x'); // saisie conservée
  await app.close();
});

test('projet sans dépôt : état clair, initialisation seulement sur demande', async () => {
  const dir = makePlainDir('pas-un-depot');
  const { app, page } = await launch(newUserData(), { LUMIO_E2E_PICK_FOLDER: dir });
  await addProjectAndSession(page);
  await expect(page.getByTestId('not-a-repo')).toContainText('pas un dépôt Git');
  await page.waitForTimeout(500);
  expect(existsSync(join(dir, '.git'))).toBe(false); // jamais automatique
  await snap(page, 'git-not-a-repo');
  await page.getByTestId('git-init').click();
  await expect(page.getByTestId('git-files')).toBeVisible();
  expect(existsSync(join(dir, '.git'))).toBe(true);
  await expect(page.locator('[data-testid="git-file"][data-path="notes.txt"]')).toBeVisible();
  await app.close();
});

test('panneau : Ctrl+J le masque, la poignée se règle au clavier', async () => {
  const repo = makeRealRepo('panneau');
  const { app, page } = await launch(newUserData(), { LUMIO_E2E_PICK_FOLDER: repo });
  await addProjectAndSession(page);
  const handle = page.getByTestId('panel-resize');
  const before = Number(await handle.getAttribute('aria-valuenow'));
  await handle.focus();
  await page.keyboard.press('ArrowUp');
  await expect(handle).toHaveAttribute('aria-valuenow', String(before + 24));
  await page.keyboard.press('Control+j');
  await expect(page.getByTestId('bottom-panel')).toHaveCount(0);
  await expect(page.getByTestId('panel-show')).toBeVisible();
  await page.keyboard.press('Control+j');
  await expect(page.getByTestId('bottom-panel')).toBeVisible();
  await app.close();
});

const alive = (pid: number) => {
  try {
    process.kill(pid, 0);
    return true;
  } catch {
    return false;
  }
};
const pidCommand = (file: string) =>
  process.platform === 'win32' ? `$PID | Out-File -Encoding ascii ${file}` : `echo $$ > ${file}`;

test('terminal : commande dans le dossier du projet, historique conservé, aucun processus restant', async () => {
  const repo = makeRealRepo('terminal');
  const { app, page, errors } = await launch(newUserData(), { LUMIO_E2E_PICK_FOLDER: repo });
  await addProjectAndSession(page);
  await page.getByTestId('tab-terminal').click();
  await expect(page.getByTestId('terminal-tab')).toHaveCount(1);
  const screen = page.locator('.xterm-rows');
  await expect(screen).toBeVisible();

  const run = async (command: string) => {
    await page.locator('.xterm').click();
    await page.keyboard.type(command);
    await page.keyboard.press('Enter');
  };

  if (process.platform !== 'win32') {
    // La taille vue par le shell (stty) doit être celle de xterm : le redimensionnement atteint bien le pty.
    await run('stty size > size.txt');
    await expect.poll(() => existsSync(join(repo, 'size.txt'))).toBe(true);
    await expect
      .poll(async () => {
        const host = page.locator('[data-terminal-id]').first();
        const dims = `${await host.getAttribute('data-rows')} ${await host.getAttribute('data-cols')}`;
        await run('stty size > size.txt');
        await page.waitForTimeout(150);
        return readFileSync(join(repo, 'size.txt'), 'utf8').trim() === dims;
      })
      .toBe(true);
  }
  await run('echo lumio-e2e-sortie');
  await expect(screen).toContainText('lumio-e2e-sortie');
  await run(pidCommand('pid-a.txt'));
  await expect.poll(() => existsSync(join(repo, 'pid-a.txt'))).toBe(true); // cwd = dossier du projet
  await snap(page, 'terminal');

  // Historique conservé en changeant d'onglet de l'app
  await page.getByRole('button', { name: 'Chat', exact: true }).click();
  await openCodeTab(page);
  await page.getByTestId('tab-terminal').click();
  await expect(page.locator('.xterm-rows')).toContainText('lumio-e2e-sortie');

  // Deuxième onglet de terminal
  await page.getByTestId('terminal-new').click();
  await expect(page.getByTestId('terminal-tab')).toHaveCount(2);
  await run(pidCommand('pid-b.txt'));
  await expect.poll(() => existsSync(join(repo, 'pid-b.txt'))).toBe(true);
  const pidOf = (f: string) => Number(readFileSync(join(repo, f), 'utf8').replace(/\D/g, ''));
  const pidA = pidOf('pid-a.txt');
  const pidB = pidOf('pid-b.txt');
  expect(pidA).not.toBe(pidB);
  expect(alive(pidA) && alive(pidB)).toBe(true);

  // Fermer le premier onglet tue son processus
  await page.getByTestId('terminal-close').first().click();
  await expect(page.getByTestId('terminal-tab')).toHaveCount(1);
  await expect.poll(() => alive(pidA), { timeout: 10_000 }).toBe(false);
  expect(alive(pidB)).toBe(true);

  // Fermer l'app tue le reste
  expect(errors).toEqual([]);
  await app.close();
  await expect.poll(() => alive(pidB), { timeout: 10_000 }).toBe(false);
});

test('Git complet : branche, historique, abandon de modifications, remise', async () => {
  const repo = makeRealRepo('depot-git');
  const git = (...args: string[]) =>
    execFileSync('git', args, { cwd: repo, encoding: 'utf8', stdio: 'pipe' });
  const { app, page, errors } = await launch(newUserData(), {
    LUMIO_E2E_PICK_FOLDER: repo,
    LUMIO_FAKE_DELAY: '20',
  });
  await addProjectAndSession(page);
  await expect(page.getByTestId('git-toolbar')).toBeVisible();
  await expect(page.getByTestId('git-current-branch')).toHaveText('main');

  // Créer une branche depuis le menu (la recherche sert aussi à créer)
  await page.getByTestId('git-branch-button').click();
  await page.getByTestId('git-branch-search').fill('feat/essai');
  await page.getByTestId('git-branch-create').click();
  await expect(page.getByTestId('git-current-branch')).toHaveText('feat/essai');
  expect(git('branch', '--show-current').trim()).toBe('feat/essai');

  // Abandonner une modification (avec confirmation)
  writeFileSync(join(repo, 'README.md'), '# Modifié\n');
  await page.getByTestId('diff-refresh').click();
  const row = page.locator('[data-testid="git-file"][data-path="README.md"]');
  await expect(row).toBeVisible();
  await row.hover();
  await row.getByTestId('git-discard').click();
  await page.getByTestId('confirm-action').click();
  await expect(page.getByTestId('git-clean')).toBeVisible();
  expect(readFileSync(join(repo, 'README.md'), 'utf8').replace(/\r\n/g, '\n')).toBe('# Projet\n');

  // Remiser puis restaurer
  writeFileSync(join(repo, 'notes.md'), 'idée\n');
  await page.getByTestId('diff-refresh').click();
  await expect(page.locator('[data-testid="git-file"][data-path="notes.md"]')).toBeVisible();
  await page.getByTestId('git-stash-button').click();
  await page.getByTestId('git-stash-message').fill('mes notes');
  await page.getByTestId('git-stash-save').click();
  await expect(page.getByTestId('git-clean')).toBeVisible();
  expect(existsSync(join(repo, 'notes.md'))).toBe(false);
  await page.getByTestId('git-stash-button').click();
  await expect(page.getByTestId('git-stash-row')).toContainText('mes notes');
  await page.getByTestId('git-stash-pop').click();
  await expect(page.locator('[data-testid="git-file"][data-path="notes.md"]')).toBeVisible();

  // Historique : commit puis affichage dans l'onglet
  git('add', '-A');
  git('commit', '-q', '-m', 'ajout des notes');
  await page.getByTestId('tab-history').click();
  await expect(page.getByTestId('git-commit')).toHaveCount(2);
  await expect(page.getByTestId('git-commit').first()).toContainText('ajout des notes');
  await expect(page.getByTestId('commit-detail')).toContainText('ajout des notes');
  await expect(page.getByTestId('commit-files')).toContainText('notes.md');
  await page.getByTestId('git-commit').nth(1).click();
  await expect(page.getByTestId('commit-detail')).toContainText('initial');
  await snap(page, 'git-history');

  // Revenir sur main
  await page.getByTestId('git-branch-button').click();
  await page
    .locator('[data-testid="git-branch-row"][data-branch="main"] [role="menuitem"]')
    .click();
  await expect(page.getByTestId('git-current-branch')).toHaveText('main');
  expect(errors).toEqual([]);
  await app.close();
});
