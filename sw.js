// Guarda la app en el teléfono para que funcione sin internet.
// Al publicar cambios, subir VERSION: los teléfonos ven el aviso "Hay una versión nueva".
const VERSION = 'haberes-1.6.1';
const ARCHIVOS = [
  './', 'index.html', 'styles.css', 'manifest.webmanifest',
  'js/app.js', 'js/calc.js', 'js/ics.js', 'js/store.js', 'js/util.js', 'js/recibo.js', 'js/pistas.js', 'js/intro.js',
  'icons/v2/icon-48.png', 'icons/v2/icon-72.png', 'icons/v2/icon-96.png', 'icons/v2/icon-144.png', 'icons/v2/icon-192.png',
  'icons/v2/icon-512.png', 'icons/v2/icon-maskable-512.png', 'icons/v2/apple-touch-icon.png',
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
  // El lector de PDF (pdf.js) se baja la primera vez que se usa y queda guardado para usarlo sin internet.
  if (req.url.includes('/js/vendor/')) {
    ev.respondWith(caches.open(VERSION).then(c => c.match(req).then(r => r || fetch(req).then(res => {
      if (res.ok) c.put(req, res.clone());
      return res;
    }))));
    return;
  }
  ev.respondWith(
    caches.match(req, { ignoreSearch: true }).then(r => r || fetch(req).catch(() => caches.match('index.html')))
  );
});
