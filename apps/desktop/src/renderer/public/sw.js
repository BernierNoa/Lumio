self.addEventListener('install', () => self.skipWaiting());

self.addEventListener('activate', (event) => event.waitUntil(self.clients.claim()));

self.addEventListener('push', (event) => {
  let data;
  try {
    data = event.data ? event.data.json() : {};
  } catch {
    data = { title: 'Lumio', body: event.data ? event.data.text() : '' };
  }
  const title = data.title || 'Lumio';
  const token = data.action && data.action.token;
  event.waitUntil(
    self.registration.showNotification(title, {
      body: data.body || '',
      icon: './icon-192.png',
      badge: './icon-192.png',
      tag: data.id || 'lumio',
      renotify: false,
      // Ignoré par les navigateurs sans boutons (iOS, Firefox) : toucher la notification ouvre alors Lumio.
      actions: token
        ? [
            ...(data.action.canApprove ? [{ action: 'approve', title: 'Autoriser' }] : []),
            { action: 'reject', title: 'Refuser' },
          ]
        : [],
      requireInteraction: Boolean(token),
      data: { url: data.url || '#/chat', id: data.id || null, token: token || null },
    }),
  );
});

async function openLumio(url) {
  const scope = self.registration.scope;
  const clients = await self.clients.matchAll({ type: 'window', includeUncontrolled: true });
  for (const client of clients) {
    if (!client.url.startsWith(scope)) continue;
    await client.focus();
    client.postMessage({ type: 'lumio:navigate', url });
    return;
  }
  await self.clients.openWindow(scope + url);
}

/** Envoie la décision ; un échec se voit toujours, car l'agent, lui, attend encore. */
async function decide(decision, notification) {
  const { token, url, id } = notification.data;
  let error = 'Lumio est injoignable. Touche pour répondre dans l’application.';
  try {
    const res = await fetch(new URL('api/push/action', self.registration.scope), {
      method: 'POST',
      credentials: 'same-origin',
      // Un portail (Authelia…) redirige vers sa page de connexion : la suivre passerait pour un succès.
      redirect: 'manual',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ token, decision }),
    });
    if (res.ok) error = null;
    else if (res.status === 401 || res.type === 'opaqueredirect')
      error = 'Session expirée. Touche pour te reconnecter et répondre.';
    else if (res.status === 409) error = 'Cette demande n’attend plus de réponse.';
    else error = 'Décision refusée par Lumio. Touche pour répondre dans l’application.';
  } catch {
    /* hors ligne : message par défaut */
  }
  await self.registration.showNotification(
    error ? 'Décision non transmise' : decision === 'approve' ? 'Autorisé ✓' : 'Refusé ✓',
    {
      body: error || notification.title,
      icon: './icon-192.png',
      badge: './icon-192.png',
      tag: id || 'lumio',
      silent: true,
      data: { url, id, token: null },
    },
  );
}

self.addEventListener('notificationclick', (event) => {
  event.notification.close();
  const data = event.notification.data || {};
  if (data.token && (event.action === 'approve' || event.action === 'reject'))
    event.waitUntil(decide(event.action, event.notification));
  else event.waitUntil(openLumio(data.url || '#/chat'));
});
