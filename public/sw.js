/* __MO_READER_PRECACHE_START__ */
const PRECACHE_VERSION = 'dev';
const PRECACHE_ENTRIES = [];
/* __MO_READER_PRECACHE_END__ */

const SCOPE = self.registration.scope;
const cacheUrl = (path) => new URL(path, SCOPE).href;
const CACHE_NAME = `mo-reader-shell-${PRECACHE_VERSION}`;
const SW_PATH = new URL('sw.js', SCOPE).pathname;
const SHELL = [
  '',
  'index.html',
  'manifest.webmanifest',
  'icons/mo-reader-192.png',
  'icons/mo-reader-512.png',
  'icons/mo-reader.svg',
].map(cacheUrl);

// Precarga tolerante: si un recurso falta, el service worker nuevo igual se
// activa; el resto del paquete offline queda disponible.
async function addAllTolerant(cache, urls) {
  const batchSize = 8;
  for (let index = 0; index < urls.length; index += batchSize) {
    await Promise.all(urls.slice(index, index + batchSize).map(async (url) => {
      try { await cache.add(new Request(url, { cache: 'reload' })); } catch { /* recurso opcional */ }
    }));
  }
}

self.addEventListener('install', (event) => {
  event.waitUntil((async () => {
    const cache = await caches.open(CACHE_NAME);
    const urls = [...new Set([...SHELL, ...PRECACHE_ENTRIES.map(cacheUrl)])];
    await addAllTolerant(cache, urls);
  })());
});

self.addEventListener('activate', (event) => {
  event.waitUntil((async () => {
    const keys = await caches.keys();
    await Promise.all(keys.filter((key) => key !== CACHE_NAME).map((key) => caches.delete(key)));
    await self.clients.claim();
  })());
});

self.addEventListener('message', (event) => {
  if (event.data?.type === 'SKIP_WAITING') self.skipWaiting();
});

function isCacheable(request, response) {
  if (!response || !response.ok) return false;
  if (request.method !== 'GET') return false;
  // Solo cacheamos respuestas del mismo origen y de tipo básico.
  return response.type === 'basic';
}

// Navegación: red primero para recibir siempre el index.html más reciente y no
// quedarse con una versión antigua en caché. Si no hay red, se usa la copia.
async function networkFirstIndex(request) {
  const cache = await caches.open(CACHE_NAME);
  const indexUrl = cacheUrl('index.html');
  try {
    const response = await fetch(request);
    if (isCacheable(request, response)) await cache.put(indexUrl, response.clone());
    return response;
  } catch {
    const cached = await cache.match(indexUrl);
    if (cached) return cached;
    throw new Error('Sin conexión y sin copia de la aplicación.');
  }
}

// Recursos con hash de Vite: cache-first es seguro porque el nombre cambia con
// el contenido. Si no está en caché, se pide a la red y se guarda.
async function cacheFirst(request) {
  const cache = await caches.open(CACHE_NAME);
  const cached = await cache.match(request);
  if (cached) return cached;
  const response = await fetch(request);
  if (isCacheable(request, response)) await cache.put(request, response.clone());
  return response;
}

self.addEventListener('fetch', (event) => {
  const request = event.request;
  if (request.method !== 'GET') return;

  const url = new URL(request.url);
  if (url.origin !== self.location.origin) return;
  // Nunca cachear el propio service worker para no bloquear las actualizaciones.
  if (url.pathname === SW_PATH) return;

  if (request.mode === 'navigate') {
    event.respondWith(networkFirstIndex(request));
    return;
  }

  event.respondWith(cacheFirst(request).catch(() => caches.match(request).then((cached) => cached || Response.error())));
});
