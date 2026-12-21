// Caché para que la app abra al instante y funcione sin conexión
const V = 'analizador-v2';
const FILES = ['./', 'index.html', 'app.js', 'analysis.js', 'manifest.webmanifest', 'icon-180.png', 'icon-192.png', 'icon-512.png',
  'mp/shim.js', 'mp/bin.js', 'mp/face_mesh.js', 'mp/face_mesh_solution_packed_assets_loader.js',
  'mp/face_mesh_solution_simd_wasm_bin.js', 'mp/face_mesh_solution_simd_wasm_bin.wasm'];
self.addEventListener('install', e => { e.waitUntil(caches.open(V).then(c => c.addAll(FILES)).then(() => self.skipWaiting())); });
self.addEventListener('activate', e => { e.waitUntil(caches.keys().then(ks => Promise.all(ks.filter(k => k !== V).map(k => caches.delete(k)))).then(() => self.clients.claim())); });
self.addEventListener('fetch', e => {
  if (e.request.method !== 'GET' || new URL(e.request.url).origin !== location.origin) return;
  e.respondWith(caches.match(e.request).then(r => r || fetch(e.request).then(res => { const cp = res.clone(); caches.open(V).then(c => c.put(e.request, cp)); return res; })));
});
