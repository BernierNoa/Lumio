import { expect, test, type Page } from '@playwright/test';
import type { AddressInfo } from 'node:net';
import ssh2 from 'ssh2';
import { launch, newUserData, screenshotsDir } from './helpers';

const { Server: SshServer, utils: sshUtils } = ssh2; // module CommonJS

const shoot = process.env['LUMIO_SCREENSHOTS'] === '1';
const snap = async (page: Page, name: string) => {
  if (shoot) await page.screenshot({ path: `${screenshotsDir}/${name}.png` });
};

/**
 * Serveur SSH de test (ssh2, en mémoire) : présente une clé d'hôte, accepte le mot de passe « bon » et répond aux
 * commandes comme un macOS (système non pris en charge) — on vérifie ainsi tout le chemin interface → cœur local →
 * SSH, jusqu'à l'erreur affichée, sans rien installer.
 */
async function sshServer() {
  const hostKey = sshUtils.generateKeyPairSync('ed25519');
  const server = new SshServer({ hostKeys: [hostKey.private] }, (client) => {
    client.on('authentication', (ctx) =>
      ctx.method === 'password' && ctx.password === 'bon' ? ctx.accept() : ctx.reject(['password']),
    );
    client.on('ready', () =>
      client.on('session', (accept) =>
        accept().on('exec', (acc) => {
          const ch = acc();
          ch.write('os=Darwin arch=arm64\n');
          ch.exit(0);
          ch.end();
        }),
      ),
    );
    client.on('error', () => undefined);
  });
  await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));
  return { server, port: (server.address() as AddressInfo).port };
}

test('serveurs : ajout, empreinte à confirmer, erreur claire, sélecteur de machine', async () => {
  const { server, port } = await sshServer();
  const { app, page, errors } = await launch(newUserData(), { LUMIO_E2E_SECRET_STORE: 'memory' });

  await expect(page.getByTestId('machine-switcher')).toContainText('Ce PC');
  await expect(page.getByTestId('machine-switcher')).toHaveAttribute('data-link', 'open');
  await page.getByRole('button', { name: 'Serveurs', exact: true }).click();
  await expect(page.getByTestId('remote-empty')).toBeVisible();

  await page.getByTestId('remote-add').click();
  await page.getByTestId('remote-name').fill('VPS de test');
  await page.getByTestId('remote-host').fill('127.0.0.1');
  await page.getByTestId('remote-port').fill(String(port));
  await page.getByTestId('remote-user').fill('lumio');
  await page.getByTestId('remote-auth-password').click();
  await page.getByTestId('remote-secret').fill('bon');
  await snap(page, 'servers-add');
  await page.getByTestId('remote-save').click();
  const card = page.getByTestId('machine-remote');
  await expect(card).toContainText('VPS de test');
  await expect(card).toContainText(`lumio@127.0.0.1:${port}`);

  // Première connexion : l'empreinte est demandée, rien n'est accepté sans confirmation.
  await card.getByTestId('remote-use').click();
  const dialog = page.getByTestId('host-key-dialog');
  await expect(dialog).toBeVisible();
  await expect(page.getByTestId('host-key-fp')).toContainText('SHA256:');
  await snap(page, 'servers-host-key');
  await page.getByTestId('host-key-trust').click();

  // Le serveur répond « macOS » : erreur explicite, l'interface reste sur ce PC.
  await expect(card.getByTestId('remote-message')).toContainText('Linux x86_64 requis', {
    timeout: 20_000,
  });
  await expect(page.getByTestId('remote-error')).toHaveCount(0); // pas de doublon : l'erreur est sur la carte
  await expect(page.getByTestId('machine-switcher')).toContainText('Ce PC');
  await snap(page, 'servers');

  // Le sélecteur de machine liste le serveur.
  await page.getByTestId('machine-switcher').click();
  await expect(page.getByTestId('machine-option')).toHaveCount(2);
  await page.keyboard.press('Escape');

  expect(errors).toEqual([]);
  await app.close();
  server.close();
});
