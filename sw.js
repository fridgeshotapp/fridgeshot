const CACHE = 'fridgeshot-v15';
const STATIC = ['/app', '/assets/logo.svg', '/assets/favicon.svg', '/manifest.json', '/assets/icon-180-v2.png', '/assets/icon-192-v2.png', '/assets/icon-512-v2.png', '/assets/supabase.min.js', '/assets/match.js'];

self.addEventListener('install', e => {
  e.waitUntil(caches.open(CACHE).then(c => c.addAll(STATIC)));
  self.skipWaiting();
});

self.addEventListener('activate', e => {
  e.waitUntil(caches.keys().then(keys =>
    Promise.all(keys.filter(k => k !== CACHE).map(k => caches.delete(k)))
  ));
  self.clients.claim();
});

self.addEventListener('fetch', e => {
  const url = new URL(e.request.url);

  // Solo gestionamos peticiones del propio origen. Supabase (auth/DB/storage), Google,
  // PostHog y fuentes van directas a la red sin pasar por el SW.
  if (url.origin !== self.location.origin) return;

  // API calls: always network, return offline error if failed
  if (url.pathname.startsWith('/api/')) {
    e.respondWith(
      fetch(e.request).catch(() =>
        new Response(
          JSON.stringify({ error: 'Sin conexión. Conéctate a internet e inténtalo de nuevo.' }),
          { status: 503, headers: { 'Content-Type': 'application/json' } }
        )
      )
    );
    return;
  }

  if (e.request.method !== 'GET') return;

  // Catálogo de recetas: red primero (se actualiza con cada deploy) y copia en caché para
  // que la app funcione sin conexión una vez descargado.
  if (url.pathname.startsWith('/data/')) {
    e.respondWith(
      fetch(e.request).then(res => {
        if (res.ok) { const copy = res.clone(); caches.open(CACHE).then(c => c.put(e.request, copy)); }
        return res;
      }).catch(() => caches.match(e.request))
    );
    return;
  }

  // HTML: siempre red primero para evitar servir versiones viejas.
  // ignoreSearch: el retorno de OAuth puede traer ?code=/?error= en la URL.
  if (e.request.mode === 'navigate') {
    e.respondWith(
      fetch(e.request).catch(() =>
        caches.match(e.request, { ignoreSearch: true }).then(r => r || caches.match('/app'))
      )
    );
    return;
  }

  e.respondWith(
    caches.match(e.request).then(cached => cached || fetch(e.request))
  );
});
