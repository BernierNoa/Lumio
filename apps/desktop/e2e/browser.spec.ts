import { expect, test, type ElectronApplication, type Page } from '@playwright/test';
import { writeFileSync } from 'node:fs';
import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { launch, newUserData, screenshotsDir } from './helpers';

const shoot = process.env['LUMIO_SCREENSHOTS'] === '1';
const snap = async (page: Page, name: string) => {
  if (shoot) await page.screenshot({ path: `${screenshotsDir}/${name}.png` });
};

/**
 * Capture de documentation AVEC la page : la vue native du navigateur n'apparaît pas dans `page.screenshot`, on
 * superpose donc sa propre capture à l'emplacement de la zone d'affichage (canvas, dans la page de l'app).
 */
const snapWithView = async (page: Page, app: ElectronApplication, name: string) => {
  if (!shoot) return;
  const ui = (await page.screenshot()).toString('base64');
  const view = String((await agent(app, { op: 'screenshot' }))['image']);
  const png = await page.evaluate(
    async ({ ui, view }) => {
      const load = (src: string) =>
        new Promise<HTMLImageElement>((resolve, reject) => {
          const img = new Image();
          img.onload = () => resolve(img);
          img.onerror = reject;
          img.src = `data:image/png;base64,${src}`;
        });
      const [a, b] = await Promise.all([load(ui), load(view)]);
      const r = document.querySelector('[data-testid="browser-viewport"]')!.getBoundingClientRect();
      const canvas = document.createElement('canvas');
      canvas.width = a.width;
      canvas.height = a.height;
      const ctx = canvas.getContext('2d')!;
      ctx.drawImage(a, 0, 0);
      ctx.drawImage(b, r.left, r.top, r.width, r.height);
      return canvas.toDataURL('image/png').split(',')[1]!;
    },
    { ui, view },
  );
  writeFileSync(`${screenshotsDir}/${name}.png`, Buffer.from(png, 'base64'));
};

const PAGES: Record<string, string> = {
  '/': `<!doctype html><title>Accueil test</title><body style="font-family:sans-serif;padding:24px">
    <h1>Bonjour Lumio</h1>
    <label>Nom <input id="nom" placeholder="Ton nom"></label>
    <button onclick="document.title = 'clic:' + document.getElementById('nom').value">Envoyer</button>
    <p><a href="/deux">Page deux</a></p>
    <script>console.error('erreur de démonstration')</script></body>`,
  '/deux': '<!doctype html><title>Deuxième page</title><body><h1>Deux</h1></body>',
};

let server: Server;
let base = '';

test.beforeAll(async () => {
  server = createServer((req, res) => {
    const body = PAGES[req.url ?? '/'];
    res.writeHead(body ? 200 : 404, { 'content-type': 'text/html; charset=utf-8' });
    res.end(body ?? 'introuvable');
  });
  await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
});
test.afterAll(() => new Promise<void>((r) => server.close(() => r())));

/** Appelle le navigateur comme le ferait l'agent (crochet de test du processus principal). */
const agent = (app: ElectronApplication, req: Record<string, unknown>) =>
  app.evaluate(
    (_e, r) =>
      (
        globalThis as unknown as {
          __lumioTest: { browser(r: unknown): Promise<Record<string, unknown>> };
        }
      ).__lumioTest.browser(r),
    req,
  );
const visible = (app: ElectronApplication) =>
  app.evaluate(() =>
    (
      globalThis as unknown as { __lumioTest: { browserVisible(): boolean } }
    ).__lumioTest.browserVisible(),
  );

test('navigateur : saisie d’adresse, pilotage par l’agent, précédent, dialogue, Aperçu', async () => {
  const { app, page, errors } = await launch(newUserData());
  await page.getByRole('button', { name: 'Navigateur', exact: true }).click();
  await expect(page.getByTestId('browser-surface')).toBeVisible();
  await snap(page, 'browser-empty');

  // Adresse refusée : message clair, rien n'est ouvert.
  await page.getByTestId('browser-url').fill('file:///etc/passwd');
  await page.getByTestId('browser-url').press('Enter');
  await expect(page.getByTestId('browser-error')).toContainText('http(s)');

  // Saisie sans schéma : http:// ajouté pour 127.0.0.1.
  await page.getByTestId('browser-url').fill(base.replace('http://', ''));
  await page.getByTestId('browser-url').press('Enter');
  await expect(page.getByTestId('browser-url')).toHaveValue(`${base}/`);
  await expect.poll(() => visible(app)).toBe(true);

  // L'agent lit la page, remplit le champ, clique : le titre change ; capture non vide ; console lue.
  const snapshot = String((await agent(app, { op: 'snapshot' }))['snapshot']);
  expect(snapshot).toContain('Titre : Accueil test');
  const field = /\[(e\d+)\] champ « Nom »/.exec(snapshot)?.[1];
  const button = /\[(e\d+)\] bouton « Envoyer »/.exec(snapshot)?.[1];
  expect(field && button, snapshot).toBeTruthy();
  await agent(app, { op: 'type', ref: field, text: 'Lumio' });
  await agent(app, { op: 'click', ref: button });
  await expect
    .poll(async () => ((await agent(app, { op: 'state' }))['state'] as { title: string }).title)
    .toBe('clic:Lumio');
  await expect(page.getByTestId('browser-agent-active')).toBeVisible();
  const shot = String((await agent(app, { op: 'screenshot' }))['image']);
  expect(shot.length).toBeGreaterThan(1000);
  expect(((await agent(app, { op: 'console' }))['console'] as string[]).join('\n')).toContain(
    'erreur de démonstration',
  );
  await snapWithView(page, app, 'browser');

  // Lien suivi puis « Précédent » depuis l'interface.
  const link = /\[(e\d+)\] lien « Page deux »/.exec(
    String((await agent(app, { op: 'snapshot' }))['snapshot']),
  )?.[1];
  await agent(app, { op: 'click', ref: link });
  await expect(page.getByTestId('browser-url')).toHaveValue(`${base}/deux`);
  await page.getByTestId('browser-back').click();
  await expect(page.getByTestId('browser-url')).toHaveValue(`${base}/`);

  // Un dialogue (palette) masque la vue native, qui revient à la fermeture.
  await page.keyboard.press('Control+k');
  await expect(page.getByRole('dialog')).toBeVisible();
  await expect.poll(() => visible(app)).toBe(false);
  await page.keyboard.press('Escape');
  await expect.poll(() => visible(app)).toBe(true);

  // Aperçu (onglet Code) : même navigateur, même page ; la vue quitte l'écran avec l'onglet.
  await page.getByRole('button', { name: 'Code', exact: true }).click();
  await expect.poll(() => visible(app)).toBe(false);
  await page.getByTestId('tab-preview').click();
  await expect(page.getByTestId('browser-url')).toHaveValue(`${base}/`);
  await expect.poll(() => visible(app)).toBe(true);
  await snapWithView(page, app, 'code-preview');

  expect(errors).toEqual([]);
  await app.close();
});

test('navigateur : l’agent ne peut pas ouvrir autre chose que http(s)', async () => {
  const { app } = await launch(newUserData());
  await expect(agent(app, { op: 'navigate', url: 'file:///etc/passwd' })).rejects.toThrow();
  await expect(agent(app, { op: 'navigate', url: 'javascript:alert(1)' })).rejects.toThrow();
  await app.close();
});
