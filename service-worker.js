importScripts('config.js');
const CACHE = 'todo-sync-v16';
const SHELL = ['./', 'index.html', 'styles.css', 'app.js', 'ai.js', 'jobassign.js', 'config.js', 'manifest.json', 'icons/icon-192.png', 'icons/icon-512.png', 'icons/apple-touch-icon.png'];

self.addEventListener('install', e => {
  e.waitUntil(caches.open(CACHE).then(c => c.addAll(SHELL)).then(() => self.skipWaiting()));
});
self.addEventListener('activate', e => {
  e.waitUntil(caches.keys().then(ks => Promise.all(ks.filter(k => k !== CACHE).map(k => caches.delete(k)))).then(() => self.clients.claim()));
});
self.addEventListener('push', e => {
  e.waitUntil((async () => {
    let items = [];
    try {
      const sub = await self.registration.pushManager.getSubscription();
      const w = (self.TODO_CFG || {}).workerUrl;
      if (sub && w) { const r = await fetch(`${w}/pending?e=${encodeURIComponent(sub.endpoint)}`); if (r.ok) items = await r.json(); }
    } catch { }
    if (!items.length) items = [{ title: '⏰ ถึงเวลาเตือนงาน', body: 'เปิดแอปเพื่อดูรายละเอียด' }];
    await Promise.all(items.map(i => self.registration.showNotification(i.title, { body: i.body, icon: 'icons/icon-192.png', badge: 'icons/icon-192.png', tag: i.tag, data: { url: './' } })));
  })());
});
self.addEventListener('notificationclick', e => {
  e.notification.close();
  e.waitUntil(clients.matchAll({ type: 'window', includeUncontrolled: true }).then(cs => cs.length ? cs[0].focus() : clients.openWindow('./')));
});
self.addEventListener('fetch', e => {
  const req = e.request, url = new URL(req.url);
  if (req.method !== 'GET' || url.hostname === 'api.github.com') return; // ไม่แคช GitHub API
  // stale-while-revalidate (แอปเอง + ฟอนต์)
  e.respondWith(caches.open(CACHE).then(async c => {
    const hit = await c.match(req, { ignoreSearch: false });
    const net = fetch(req).then(r => { if (r && (r.ok || r.type === 'opaque')) c.put(req, r.clone()); return r; }).catch(() => hit || (req.mode === 'navigate' ? c.match('index.html') : undefined));
    return hit || net;
  }));
});
