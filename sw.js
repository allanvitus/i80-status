/**
 * TahoeRoads Service Worker — Native Web Push Receiver
 * Delivers lock-screen notifications even when tabs/browser are closed,
 * and opens the exact highway corridor & travel direction when tapped.
 */

self.addEventListener('install', () => {
  self.skipWaiting();
});

self.addEventListener('activate', (event) => {
  event.waitUntil(self.clients.claim());
});

self.addEventListener('push', (event) => {
  let payload = {
    title: 'TahoeRoads Alert',
    body: 'Highway conditions have changed. Tap to view live cameras.',
    url: 'https://tahoeroads.pages.dev/',
    tag: 'tahoeroads-alert',
    urgent: false,
  };

  if (event.data) {
    try {
      const parsed = event.data.json();
      if (parsed && typeof parsed === 'object') {
        payload = { ...payload, ...parsed };
      }
    } catch {
      const text = event.data.text();
      if (text) payload.body = text;
    }
  }

  event.waitUntil(
    self.registration.showNotification(payload.title, {
      body: payload.body,
      icon: '/icons/icon-192.png',
      badge: '/icons/badge-72.png',
      tag: payload.tag || 'tahoeroads-alert',
      renotify: true,
      requireInteraction: Boolean(payload.urgent),
      data: { url: payload.url || 'https://tahoeroads.pages.dev/' },
    })
  );
});

self.addEventListener('notificationclick', (event) => {
  event.notification.close();
  const targetUrl = event.notification?.data?.url || 'https://tahoeroads.pages.dev/';

  event.waitUntil(
    self.clients.matchAll({ type: 'window', includeUncontrolled: true }).then((clientList) => {
      for (const client of clientList) {
        if (client.url.startsWith(self.location.origin) && 'focus' in client) {
          return client.navigate(targetUrl).then(() => client.focus()).catch(() => client.focus());
        }
      }
      if (self.clients.openWindow) {
        return self.clients.openWindow(targetUrl);
      }
      return undefined;
    })
  );
});
