// Keeps only public files: the app's own code, fonts, icons and one offline page.
// Menus, orders, bills, rewards and every /api answer always come from the server, so nothing private is stored and no order waits in a queue.
const CACHE = 'tableloop-public-1', KEEP = ['/offline.html', '/icon-192.png'];
self.addEventListener('install', e => { e.waitUntil(caches.open(CACHE).then(c => c.addAll(KEEP)).then(() => self.skipWaiting())); });
self.addEventListener('activate', e => { e.waitUntil(caches.keys().then(ks => Promise.all(ks.filter(k => k.startsWith('tableloop-') && k !== CACHE).map(k => caches.delete(k)))).then(() => self.clients.claim())); });
async function trim(c) { const ks = await c.keys(); for (const k of ks.slice(0, Math.max(0, ks.length - 150))) if (!KEEP.includes(new URL(k.url).pathname)) await c.delete(k); }
self.addEventListener('fetch', e => {
  const r = e.request, u = new URL(r.url);
  if (r.method !== 'GET' || u.origin !== location.origin || u.pathname.startsWith('/api/')) return;
  if (r.mode === 'navigate') { e.respondWith(fetch(r).catch(() => caches.match('/offline.html'))); return; }
  // These file names change whenever their content changes, so a stored copy is never out of date.
  if (u.pathname.startsWith('/_next/static/')) e.respondWith(caches.match(r).then(hit => hit || fetch(r).then(async a => { if (a.ok) { const c = await caches.open(CACHE); await c.put(r, a.clone()); await trim(c); } return a; })));
});
