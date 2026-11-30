// public/sw.js — Requestly PWA Service Worker & Push Notification Handler
const CACHE_NAME = 'requestly-pwa-v1';

self.addEventListener('install', (event) => {
  self.skipWaiting();
});

self.addEventListener('activate', (event) => {
  event.waitUntil(self.clients.claim());
});

// Network-first fetch handler so the app is installable as a PWA while staying live
self.addEventListener('fetch', (event) => {
  if (event.request.method !== 'GET') return;
  const url = new URL(event.request.url);
  if (url.origin !== self.location.origin) return;
  if (url.pathname.startsWith('/.netlify/functions/')) return;

  event.respondWith(
    fetch(event.request).catch(() => caches.match(event.request))
  );
});

// Handle real Web Push notifications (even when phone is locked or user is in another app)
self.addEventListener('push', (event) => {
  let payload = {};
  try {
    payload = event.data ? event.data.json() : {};
  } catch {
    payload = { body: event.data ? event.data.text() : 'New song request received!' };
  }

  const title = payload.title || '🎵 New Live Song Request!';
  const options = {
    body: payload.body || 'A fan just sent a paid song request!',
    icon: '/mainlogo1.png',
    badge: '/mainlogo1.png',
    vibrate: [200, 100, 200, 100, 250],
    tag: payload.tag || `requestly-${Date.now()}`,
    renotify: true,
    requireInteraction: true,
    data: {
      url: payload.url || '/dashboard',
    },
  };

  event.waitUntil(self.registration.showNotification(title, options));
});

// Allow foreground/background client to trigger OS notification via Service Worker
self.addEventListener('message', (event) => {
  if (event.data && event.data.type === 'SHOW_NOTIFICATION') {
    const { title, body, url, tag } = event.data;
    event.waitUntil(
      self.registration.showNotification(title || '🎵 New Live Song Request!', {
        body: body || 'A fan just sent a song request!',
        icon: '/mainlogo1.png',
        badge: '/mainlogo1.png',
        vibrate: [200, 100, 200],
        tag: tag || `requestly-${Date.now()}`,
        renotify: true,
        requireInteraction: true,
        data: { url: url || '/dashboard' },
      })
    );
  }
});

// Focus existing app window or open /dashboard when notification is tapped
self.addEventListener('notificationclick', (event) => {
  event.notification.close();
  const targetUrl = event.notification.data?.url || '/dashboard';

  event.waitUntil(
    self.clients.matchAll({ type: 'window', includeUncontrolled: true }).then((clientList) => {
      for (const client of clientList) {
        if ('focus' in client) {
          client.navigate(targetUrl);
          return client.focus();
        }
      }
      if (self.clients.openWindow) {
        return self.clients.openWindow(targetUrl);
      }
    })
  );
});
