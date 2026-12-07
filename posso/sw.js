// Posso service worker: network-first for the page (so updates land), cache-first fallback for everything else
const CACHE = 'posso-v15';
const ART = ['logo','av-ruth','av-franco','av-pina','av-p1','av-p2','av-p3','av-p4','av-p5','av-p6','shout-ruth','shout-franco','shout-pina','shout-guest','espresso','negroni','olives','orange','bougainvillea','chips'].map(n => './art/' + n + '.webp');
const CORE = ['./', './index.html', './title.jpg', './icon.png', './icon-192.png', './manifest.webmanifest', ...ART];
self.addEventListener('install', e => {
  e.waitUntil(caches.open(CACHE).then(c => c.addAll(CORE)).then(() => self.skipWaiting()));
});
self.addEventListener('activate', e => {
  e.waitUntil(caches.keys().then(ks => Promise.all(ks.filter(k => k !== CACHE).map(k => caches.delete(k)))).then(() => self.clients.claim()));
});
self.addEventListener('fetch', e => {
  const req = e.request;
  if (req.method !== 'GET') return;
  const url = new URL(req.url);
  // never cache the multiplayer signalling server
  if (url.hostname.endsWith('peerjs.com')) return;
  if (req.mode === 'navigate' || url.pathname.endsWith('.html')) {
    e.respondWith(fetch(req, { cache: 'no-cache' }).then(r => { const copy = r.clone(); caches.open(CACHE).then(c => c.put(req, copy)); return r; })
      .catch(() => caches.match(req).then(r => r || caches.match('./index.html'))));
    return;
  }
  e.respondWith(caches.match(req).then(hit => {
    const net = fetch(req).then(r => { if (r && (r.ok || r.type === 'opaque')) { const copy = r.clone(); caches.open(CACHE).then(c => c.put(req, copy)); } return r; }).catch(() => hit);
    return hit || net;
  }));
});
