// Sirve a MediaPipe los ficheros binarios desde mp/bin.js (el alojamiento no admite .data ni .binarypb)
{
  const cache = {};
  const key = u => { const s = String(u).split('?')[0]; const n = s.slice(s.lastIndexOf('/') + 1); return window.__MPB && n in window.__MPB ? n : (/^(face_mesh\.binarypb|face_mesh_solution_.*\.data)$/.test(n) ? n : null); };
  const buf = n => {
    if (!cache[n]) { const b = atob((window.__MPB || {})[n] || ''), a = new Uint8Array(b.length); for (let i = 0; i < b.length; i++) a[i] = b.charCodeAt(i); cache[n] = a.buffer; }
    return cache[n];
  };
  const of = window.fetch.bind(window);
  window.fetch = function (u, o) { const k = key(u && u.url ? u.url : u); return k ? Promise.resolve(new Response(buf(k).slice(0), { status: 200 })) : of(u, o); };
  const P = XMLHttpRequest.prototype, po = P.open, ps = P.send;
  P.open = function (m, u, ...r) { this.__mp = key(u); if (!this.__mp) return po.call(this, m, u, ...r); };
  P.send = function (b) {
    if (!this.__mp) return ps.call(this, b);
    const data = buf(this.__mp), n = data.byteLength, x = this;
    for (const [k, v] of Object.entries({ readyState: 4, status: 200, statusText: 'OK', response: data })) Object.defineProperty(x, k, { value: v, configurable: true });
    setTimeout(() => { for (const t of ['progress', 'readystatechange', 'load', 'loadend']) x.dispatchEvent(t === 'readystatechange' ? new Event(t) : new ProgressEvent(t, { lengthComputable: true, loaded: n, total: n })); }, 0);
  };
}
