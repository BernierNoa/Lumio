self.addEventListener('install', () => self.skipWaiting());

self.addEventListener('activate', (event) => event.waitUntil(self.clients.claim()));

self.addEventListener('push', (event) => {
  let data = {};
  try {
    data = event.data ? event.data.json() : {};
  } catch {
    data = { title: 'Lumio', body: event.data ? event.data.text() : '' };
  }
  const title = data.title || 'Lumio';
  event.waitUntil(
    self.registration.showNotification(title, {
      body: data.body || '',
      icon: './icon-192.png',
      badge: './icon-192.png',
      tag: data.id || 'lumio',
      renotify: false,
      data: { url: data.url || '#/chat', id: data.id || null },
    }),
  );
});

self.addEventListener('notificationclick', (event) => {
  event.notification.close();
  const url = (event.notification.data && event.notification.data.url) || '#/chat';
  event.waitUntil(
    (async () => {
      const scope = self.registration.scope;
      const clients = await self.clients.matchAll({ type: 'window', includeUncontrolled: true });
      for (const client of clients) {
        if (!client.url.startsWith(scope)) continue;
        await client.focus();
        client.postMessage({ type: 'lumio:navigate', url });
        return;
      }
      await self.clients.openWindow(scope + url);
    })(),
  );
});
