// Caché: el código se pide siempre primero a la red (para recibir las actualizaciones)
// y solo se usa la copia guardada sin conexión; el modelo facial y los iconos, desde la caché.
const V = 'analizador-v10';
const FILES = ['./', 'index.html', 'app.js', 'analysis.js', 'manifest.webmanifest', 'icon-180.png', 'icon-192.png', 'icon-512.png',
  'mp/shim.js', 'mp/bin.js', 'mp/face_mesh.js', 'mp/face_mesh_solution_packed_assets_loader.js',
  'mp/face_mesh_solution_simd_wasm_bin.js', 'mp/face_mesh_solution_simd_wasm_bin.wasm'];
self.addEventListener('install', e => { e.waitUntil(caches.open(V).then(c => c.addAll(FILES.map(f => new Request(f, { cache: 'reload' })))).then(() => self.skipWaiting())); });
self.addEventListener('activate', e => { e.waitUntil(caches.keys().then(ks => Promise.all(ks.filter(k => k !== V).map(k => caches.delete(k)))).then(() => self.clients.claim())); });
self.addEventListener('fetch', e => {
  const u = new URL(e.request.url);
  if (e.request.method !== 'GET' || u.origin !== location.origin) return;
  const heavy = u.pathname.includes('/mp/') || u.pathname.endsWith('.png');
  const put = res => { if (res.ok) { const cp = res.clone(); caches.open(V).then(c => c.put(e.request, cp)); } return res; };
  if (heavy) e.respondWith(caches.match(e.request).then(r => r || fetch(e.request).then(put)));
  else e.respondWith(fetch(u.href, { cache: 'no-cache' }).then(put).catch(() => caches.match(e.request, { ignoreSearch: true })));
});
