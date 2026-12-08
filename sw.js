// Guarda la app en el teléfono para que funcione sin internet.
// Al publicar cambios, subir VERSION: los teléfonos ven el aviso "Hay una versión nueva".
const VERSION = 'haberes-1.1.0';
const ARCHIVOS = [
  './', 'index.html', 'styles.css', 'manifest.webmanifest',
  'js/app.js', 'js/calc.js', 'js/ics.js', 'js/store.js', 'js/util.js',
  'icons/icon-48.png', 'icons/icon-72.png', 'icons/icon-96.png', 'icons/icon-144.png', 'icons/icon-192.png',
  'icons/icon-512.png', 'icons/icon-maskable-512.png', 'icons/apple-touch-icon.png',
];

self.addEventListener('install', ev => {
  ev.waitUntil(caches.open(VERSION).then(c => c.addAll(ARCHIVOS)));
});

self.addEventListener('activate', ev => {
  ev.waitUntil(
    caches.keys()
      .then(ks => Promise.all(ks.filter(k => k !== VERSION).map(k => caches.delete(k))))
      .then(() => self.clients.claim())
  );
});

self.addEventListener('message', ev => {
  if (ev.data === 'actualizar') self.skipWaiting();
});

self.addEventListener('fetch', ev => {
  const req = ev.request;
  if (req.method !== 'GET' || new URL(req.url).origin !== location.origin) return;
  ev.respondWith(
    caches.match(req, { ignoreSearch: true }).then(r => r || fetch(req).catch(() => caches.match('index.html')))
  );
});
