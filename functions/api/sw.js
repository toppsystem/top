/* TOPP service worker: makes the site installable, caches the shell for weak networks, shows push alerts. */
const V = 'topp-v1';
const SHELL = ['icon-192.png', 'icon-512.png', 'topp-icon.png', 'manifest.webmanifest'];
self.addEventListener('install', (e) => { e.waitUntil(caches.open(V).then((c) => c.addAll(SHELL).catch(() => {})).then(() => self.skipWaiting())); });
self.addEventListener('activate', (e) => { e.waitUntil(caches.keys().then((ks) => Promise.all(ks.filter((k) => k !== V).map((k) => caches.delete(k)))).then(() => self.clients.claim())); });
self.addEventListener('fetch', (e) => {
  const r = e.request, u = new URL(r.url);
  if (r.method !== 'GET' || u.origin !== location.origin || u.pathname.startsWith('/api/')) return; // never touch API, Supabase or payments
  if (r.mode === 'navigate') { // pages: network first, cached copy when offline
    e.respondWith(fetch(r).then((res) => { const cp = res.clone(); caches.open(V).then((c) => c.put(r, cp)); return res; })
      .catch(() => caches.match(r).then((m) => m || caches.match('./') || caches.match('index.html'))));
    return;
  }
  if (/\.(png|webp|svg|jpg|jpeg|woff2?)$/.test(u.pathname)) { // images: cache first
    e.respondWith(caches.match(r).then((m) => m || fetch(r).then((res) => { const cp = res.clone(); caches.open(V).then((c) => c.put(r, cp)); return res; })));
  }
});
self.addEventListener('push', (e) => {
  let d = {}; try { d = e.data ? e.data.json() : {}; } catch (_) { d = { body: e.data ? e.data.text() : '' }; }
  e.waitUntil(self.registration.showNotification(d.title || 'TOPP Systems', { body: d.body || '', icon: 'icon-192.png', badge: 'topp-icon.png',
    tag: d.tag || 'topp', renotify: true, data: { url: d.url || './' } }));
});
self.addEventListener('notificationclick', (e) => {
  e.notification.close();
  const url = (e.notification.data && e.notification.data.url) || './';
  e.waitUntil(self.clients.matchAll({ type: 'window', includeUncontrolled: true }).then((cs) => {
    for (const c of cs) { if ('focus' in c) { c.focus(); if ('navigate' in c) c.navigate(url).catch(() => {}); return; } }
    return self.clients.openWindow(url);
  }));
});
