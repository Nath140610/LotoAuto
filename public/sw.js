// Loto Auto : l'appli s'ouvre même sans réseau (dernière planche connue)
const V = 'lotoauto-v4';
const SHELL = ['./', './index.html', './manifest.webmanifest', './icon-192.png', './icon-512.png', './apple-touch-icon.png'];
self.addEventListener('install', e => { e.waitUntil(caches.open(V).then(c => Promise.allSettled(SHELL.map(u => c.add(u))))); self.skipWaiting(); });
self.addEventListener('activate', e => {
  e.waitUntil(caches.keys().then(ks => Promise.all(ks.filter(k => k !== V).map(k => caches.delete(k)))).then(() => self.clients.claim()));
});
self.addEventListener('fetch', e => {
  const req = e.request, u = new URL(req.url);
  if (req.method !== 'GET' || u.origin !== location.origin) return;
  const put = r => { if (r && r.ok) { const cp = r.clone(); caches.open(V).then(c => c.put(req, cp)); } return r; };
  if (u.pathname.startsWith('/api/pages/'))           // images de la planche : jamais modifiées -> cache d'abord
    return e.respondWith(caches.match(req).then(m => m || fetch(req).then(put)));
  if (u.pathname.startsWith('/api/')) return;          // le reste de l'API : toujours le réseau
  e.respondWith(fetch(req).then(put).catch(() => caches.match(req, { ignoreSearch: true }).then(m => m || caches.match('./index.html'))));
});
