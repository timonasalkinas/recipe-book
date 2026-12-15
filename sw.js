// Network first so new recipes show up right away; fall back to the cache offline.
self.addEventListener('install', () => self.skipWaiting());
self.addEventListener('activate', e => e.waitUntil(self.clients.claim()));
self.addEventListener('fetch', e => {
  if (e.request.method !== 'GET') return;
  e.respondWith(
    fetch(e.request)
      .then(res => {
        const copy = res.clone();
        caches.open('recipe-book').then(c => c.put(e.request, copy));
        return res;
      })
      .catch(() => caches.match(e.request))
  );
});

// the laptop's "recipe is ready" pings
self.addEventListener('push', e => {
  const m = e.data?.json() || {};
  e.waitUntil(self.registration.showNotification(m.title || 'recipe book', { body: m.body || '', icon: 'icons/icon-192.png', data: { url: m.url || './' } }));
});
self.addEventListener('notificationclick', e => {
  e.notification.close();
  e.waitUntil(clients.openWindow(e.notification.data.url));
});
