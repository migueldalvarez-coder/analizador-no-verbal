// app.js — interfaz simplificada: mensajes y alarmas de potencial desviación
{
const $ = id => document.getElementById(id);
const vid = $('vid'), ov = $('ov');
const MOD = { cara: 'var(--cara)', cuerpo: 'var(--cuerpo)', voz: 'var(--voz)', texto: 'var(--texto)' };
const MODNAME = { cara: 'Cara', cuerpo: 'Cuerpo', voz: 'Voz', texto: 'Palabras' };
const ST = { alarma: ['var(--red)', 'ALARMA · potencial desviación'], atencion: ['var(--amber)', 'ATENCIÓN'], normal: ['var(--ok)', 'Normal'], base: ['var(--line)', 'Línea base'] };
const S = { file: null, url: null, dur: 0, face: null, audio: null, msgs: [], demo: true, base: 20, thr: 2, busy: false, stop: false, notes: [] };

const fmt = t => { t = Math.max(0, Math.round(t)); return Math.floor(t / 60) + ':' + String(t % 60).padStart(2, '0'); };
const esc = s => String(s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const chById = id => NV.CHANNELS.find(c => c.id === id);
const cap = s => s.charAt(0).toUpperCase() + s.slice(1);
const prog = (p, t) => { $('prog').hidden = false; $('pBar').style.width = (p * 100).toFixed(1) + '%'; if (t) $('pTxt').textContent = t; };

// ---------- vídeo ----------
function onFile(e) {
  const f = e.target.files && e.target.files[0]; if (!f) return;
  if (S.url) URL.revokeObjectURL(S.url);
  $('bmode').value = 'todo';
  S.file = f; S.url = URL.createObjectURL(f); vid.srcObject = null; vid.src = S.url; vid.muted = true;
  $('msg').hidden = true; $('go').hidden = false; $('go').disabled = true; $('go').textContent = 'Cargando vídeo…'; e.target.value = '';
}
$('fRec').addEventListener('change', e => { S.yt = null; hideYt(); onFile(e); });
$('fUp').addEventListener('change', e => { S.yt = null; hideYt(); onFile(e); });
vid.addEventListener('loadedmetadata', async () => {
  if (!S.file) return;
  let d = vid.duration;
  if (!isFinite(d)) {
    d = await new Promise(res => { const h = () => { if (isFinite(vid.duration)) { vid.removeEventListener('durationchange', h); res(vid.duration); } }; vid.addEventListener('durationchange', h); vid.currentTime = 1e7; setTimeout(() => res(vid.duration), 3000); });
    vid.currentTime = 0;
  }
  S.dur = isFinite(d) ? d : 0;
  ov.width = vid.videoWidth || 640; ov.height = vid.videoHeight || 480;
  if (vid.videoWidth) $('stage').style.aspectRatio = vid.videoWidth + '/' + vid.videoHeight;
  $('go').disabled = !S.dur; $('go').textContent = S.dur ? `Analizar vídeo (${fmt(S.dur)})` : 'No se pudo leer el vídeo';
  if (S.dur && +$('base').value > S.dur * 0.5) $('base').value = Math.max(5, Math.round(S.dur * 0.3 / 5) * 5);
});
vid.addEventListener('error', () => { if (S.file) { $('go').textContent = 'Este formato no se puede reproducir aquí'; $('go').disabled = true; } });

// ---------- MediaPipe ----------
let fmP = null, lastLm = null, lastPose = null;
// Fuera de Claude se usa MediaPipe Holistic (cara + cuerpo + manos); dentro de Claude, Face Mesh (solo cara)
const HOLISTIC = !window.claude;
function loadScript(src) { return new Promise((res, rej) => { const s = document.createElement('script'); s.src = src; s.onload = res; s.onerror = () => rej(new Error('No se cargó ' + src)); document.head.append(s); }); }
function getFM() {
  if (fmP) return fmP;
  fmP = (async () => {
    let m;
    if (HOLISTIC) {
      if (!window.Holistic) await loadScript('mp/holistic.js');
      m = new Holistic({ locateFile: f => 'mp/' + f });
      m.setOptions({ modelComplexity: coarse ? 0 : 1, smoothLandmarks: true, enableSegmentation: false, refineFaceLandmarks: true, minDetectionConfidence: 0.5, minTrackingConfidence: 0.5 });
      m.onResults(r => { lastLm = r.faceLandmarks || null; lastPose = r.poseLandmarks || null; drawOverlay(lastLm, lastPose); });
    } else {
      if (!window.FaceMesh) throw new Error('No se cargó MediaPipe');
      if (!window.__MPB) await loadScript('mp/bin.js');
      m = new FaceMesh({ locateFile: f => 'mp/' + f });
      m.setOptions({ maxNumFaces: 1, refineLandmarks: true, minDetectionConfidence: 0.5, minTrackingConfidence: 0.5 });
      m.onResults(r => { lastLm = (r.multiFaceLandmarks && r.multiFaceLandmarks[0]) || null; lastPose = null; drawOverlay(lastLm, null); });
    }
    await m.initialize();
    return m;
  })();
  fmP.catch(() => { fmP = null; });
  return fmP;
}
// Lee un fotograma: rasgos de la cara y del cuerpo
async function readFrame(m, el, t) {
  lastLm = null; lastPose = null;
  try { await m.send({ image: el }); } catch (e) {}
  const w = el.videoWidth || el.width, h = el.videoHeight || el.height;
  const f = lastLm ? Object.assign(NV.faceFeatures(lastLm, w, h), { ok: true }) : { ok: false };
  f.t = t;
  const b = lastPose ? NV.bodyFeatures(lastPose, w, h) : null; if (b) Object.assign(f, b);
  return f;
}
const BONES = [[11, 12], [11, 13], [13, 15], [12, 14], [14, 16], [11, 23], [12, 24], [23, 24]];
function drawOverlay(lm, pose) {
  const c = ov.getContext('2d'), w = ov.width, h = ov.height;
  c.clearRect(0, 0, w, h); if (!lm && !pose) return;
  const r = Math.max(1, w / 400);
  if (pose) {
    c.strokeStyle = 'rgba(255,255,255,.75)'; c.lineWidth = r * 1.5; c.beginPath();
    for (const [a, b] of BONES) { const p = pose[a], q = pose[b]; if (p && q && (p.visibility ?? 1) > 0.5 && (q.visibility ?? 1) > 0.5) { c.moveTo(p.x * w, p.y * h); c.lineTo(q.x * w, q.y * h); } }
    c.stroke(); c.fillStyle = '#e8251a';
    for (const i of [11, 12, 15, 16]) { const p = pose[i]; if (p && (p.visibility ?? 1) > 0.5) { c.beginPath(); c.arc(p.x * w, p.y * h, r * 3, 0, 7); c.fill(); } }
  }
  if (!lm) return;
  c.fillStyle = 'rgba(255,255,255,.7)';
  for (let i = 0; i < 468; i += 2) { const p = lm[i]; c.fillRect(p.x * w - r / 2, p.y * h - r / 2, r, r); }
  c.fillStyle = '#e8251a';
  for (const i of [33, 133, 362, 263, 159, 145, 386, 374, 61, 291, 13, 14, 105, 334, 107, 336, 1, 468, 473]) { const p = lm[i]; if (p) { c.beginPath(); c.arc(p.x * w, p.y * h, r * 2.2, 0, 7); c.fill(); } }
}
vid.addEventListener('play', () => { if (!S.busy) drawOverlay(null); });
function seek(t) {
  return new Promise(res => {
    let done = false; const fin = () => { if (done) return; done = true; vid.removeEventListener('seeked', fin); clearTimeout(to); res(); };
    const to = setTimeout(fin, 4000); vid.addEventListener('seeked', fin); vid.currentTime = t;
  });
}
async function decodeAudio(file) {
  const AC = window.AudioContext || window.webkitAudioContext; if (!AC) return null;
  const buf = await file.arrayBuffer(); const ac = new AC();
  try {
    const ab = await new Promise((res, rej) => { const p = ac.decodeAudioData(buf, res, rej); if (p && p.then) p.then(res, rej); });
    const n = ab.length, ch = ab.numberOfChannels, mono = new Float32Array(n);
    for (let c = 0; c < ch; c++) { const d = ab.getChannelData(c); for (let i = 0; i < n; i++) mono[i] += d[i] / ch; }
    return { mono, sr: ab.sampleRate };
  } finally { try { ac.close(); } catch (e) {} }
}

// ---------- cámara en directo ----------
const coarse = matchMedia('(pointer: coarse)').matches;
const SR = window.SpeechRecognition || window.webkitSpeechRecognition;
const L = { on: false };
let wake = null;
async function keepAwake(on) { try { if (on && navigator.wakeLock) wake = await navigator.wakeLock.request('screen'); else if (!on && wake) { await wake.release(); wake = null; } } catch (e) {} }
function hint(t) { $('liveHint').hidden = !t; $('liveHint').textContent = t || ''; }
$('live').addEventListener('click', () => { if (L.on) stopLive(); else startLive('cam'); });
$('ytGo').addEventListener('click', () => { if (CL.on) return; if (CAN_TAB) { if (L.on) stopLive(); else startTab(); return; } if (!getTok()) { ytMsg(SETUP); return; } cloudAnalyze(); });

// ---------- YouTube ----------
const YT_RE = /(?:youtu\.be\/|youtube(?:-nocookie)?\.com\/(?:watch\?(?:.*&)?v=|shorts\/|embed\/|live\/))([\w-]{11})/;
let ytPlayer = null, ytApi = null;
function loadYtApi() {
  if (ytApi) return ytApi;
  ytApi = new Promise((res, rej) => {
    if (window.YT && window.YT.Player) return res();
    window.onYouTubeIframeAPIReady = () => res();
    const s = document.createElement('script'); s.src = 'https://www.youtube.com/iframe_api'; s.onerror = () => { ytApi = null; rej(); }; document.head.append(s);
  });
  return ytApi;
}
// En el ordenador (Chrome o Edge) se captura la propia pestaña; en el móvil no es posible
const CAN_TAB = !matchMedia('(pointer: coarse)').matches && !!(navigator.mediaDevices && navigator.mediaDevices.getDisplayMedia && window.CropTarget && window.MediaStreamTrackProcessor);
let ytId = null;
function ytMsg(html) { $('ytMsg').hidden = !html; $('ytMsg').innerHTML = html || ''; }
function hideYt() { $('ytBox').hidden = true; $('ytGo').hidden = true; ytMsg(''); vid.hidden = false; try { ytPlayer && ytPlayer.pauseVideo(); } catch (e) {} }
// ---------- análisis de YouTube en el servidor (GitHub Actions) ----------
const GH = (() => { const o = location.hostname.endsWith('.github.io') ? location.hostname.split('.')[0] : 'migueldalvarez-coder'; const r = location.hostname.endsWith('.github.io') ? (location.pathname.split('/')[1] || 'analizador-no-verbal') : 'analizador-no-verbal'; return { o, r, api: `https://api.github.com/repos/${o}/${r}` }; })();
const CL = { on: false };
function getTok() { try { return localStorage.getItem('nv_gh') || ''; } catch (e) { return ''; } }
function setTok(t) { try { if (t) localStorage.setItem('nv_gh', t); else localStorage.removeItem('nv_gh'); } catch (e) {} $('ghOff').hidden = !t; }
const SETUP = `<b>Conexión con tu GitHub (solo una vez).</b> El vídeo se analiza en un servidor de tu cuenta de GitHub, así que la app necesita un permiso:
<ol><li>Abre <a href="https://github.com/settings/personal-access-tokens/new" target="_blank" rel="noopener">github.com/settings/personal-access-tokens/new</a>.</li>
<li>Nombre: <b>Analizador</b>. Caducidad: la que quieras (por ejemplo, 1 año).</li>
<li>En <b>Repository access</b>, elige <b>Only select repositories</b> y marca <b>analizador-no-verbal</b>.</li>
<li>En <b>Permissions → Repository</b>, pon <b>Actions: Read and write</b> y <b>Contents: Read and write</b>.</li>
<li>Pulsa <b>Generate token</b>, cópialo y pégalo aquí:</li></ol>
<div class="ytf"><input id="ghTok" type="password" autocomplete="off" placeholder="github_pat_…" aria-label="Token de GitHub"><button id="ghSave" class="primary">Guardar y analizar</button></div>
<p style="margin:6px 0 0;font-size:13px">Se guarda solo en este dispositivo y solo da acceso a este repositorio.</p>`;
$('ytMsg').addEventListener('click', e => {
  if (e.target.id !== 'ghSave') return;
  const t = ($('ghTok').value || '').replace(/\s+/g, '');
  if (!/^(github_pat_|ghp_)\w{20,}$/.test(t)) { let w = $('tokWarn'); if (!w) { w = document.createElement('p'); w.id = 'tokWarn'; w.style.cssText = 'margin:6px 0 0;color:var(--red);font-weight:600'; $('ghSave').parentNode.after(w); } w.textContent = t ? 'Eso no parece un token de GitHub: debe empezar por github_pat_ (cópialo entero).' : 'Pega primero el token.'; $('ghTok').focus(); return; }
  setTok(t); cloudAnalyze();
});
$('ghOff').addEventListener('click', () => { setTok(''); ytMsg('Conexión con GitHub eliminada de este dispositivo.'); });
const gh = (path, opt = {}) => fetch(GH.api + path, { ...opt, headers: { Authorization: 'Bearer ' + getTok(), Accept: 'application/vnd.github+json', 'X-GitHub-Api-Version': '2022-11-28', ...(opt.headers || {}) }, cache: 'no-store' });
const sleep = ms => new Promise(r => setTimeout(r, ms));
const STEP_TXT = { 'Preparar': 'Preparando el servidor', 'Descargar el vídeo': 'Descargando el vídeo de YouTube', 'Extraer cara y cuerpo': 'Analizando cara y cuerpo fotograma a fotograma', 'Extraer audio': 'Extrayendo la voz', 'Transcribir': 'Transcribiendo lo que se dice', 'Calcular indicadores': 'Calculando indicadores', 'Entregar el resultado': 'Enviando el resultado' };

async function cloudAnalyze() {
  const url = $('ytUrl').value.trim();
  if (!YT_RE.test(url)) { ytMsg('Pega primero un enlace de YouTube válido.'); return; }
  if (S.busy || L.on) return;
  CL.on = true; S.busy = true; keepAwake(true);
  $('ytGo').disabled = true; $('ytGo').textContent = 'Analizando en el servidor…';
  const id = Date.now().toString(36) + Math.random().toString(36).slice(2, 6), t0 = Date.now();
  const status = (txt, p) => { ytMsg(`<b>${txt}</b> <span style="font-size:13px">(${Math.round((Date.now() - t0) / 1000)} s)</span><br><span style="font-size:13px">Puedes dejar la app abierta; suele tardar entre 2 y 6 minutos.</span>`); prog(p, txt); };
  try {
    status('Enviando el vídeo al servidor…', 0.02);
    let d;
    try { d = await Promise.race([gh('/actions/workflows/analizar.yml/dispatches', { method: 'POST', body: JSON.stringify({ ref: 'main', inputs: { url, id } }) }), sleep(25000).then(() => { throw new Error('timeout'); })]); }
    catch (err) { throw new Error(err.message === 'timeout' ? 'GitHub no responde. Revisa la conexión e inténtalo de nuevo.' : 'No se pudo contactar con GitHub (' + (err.message || 'error de red') + ').'); }
    if (d.status === 401) { setTok(''); throw new Error('El token no es válido o ha caducado. Vuelve a pulsar el botón para pegar uno nuevo.'); }
    if (d.status === 403 || d.status === 404) throw new Error('El token no tiene permiso de Actions (lectura y escritura) sobre analizador-no-verbal.');
    if (!d.ok) { let m = ''; try { m = (await d.json()).message || ''; } catch (e) {} throw new Error('GitHub respondió ' + d.status + (m ? ': ' + m : '') + '.'); }
    let runId = null, res = null;
    while (Date.now() - t0 < 35 * 60e3) {
      await sleep(6000);
      const mins = (Date.now() - t0) / 60e3;
      if (!runId) {
        const rr = await gh('/actions/runs?event=workflow_dispatch&per_page=10');
        if (rr.ok) { const run = (await rr.json()).workflow_runs.find(x => x.display_title === 'Análisis ' + id); if (run) runId = run.id; }
        if (!runId) { if (mins > 2) throw new Error('GitHub aceptó la petición pero el servidor no ha arrancado. Comprueba en github.com que Actions está activado en el repositorio analizador-no-verbal.'); status('En cola en el servidor…', 0.04); continue; }
      }
      const jr = await gh(`/actions/runs/${runId}/jobs`);
      let stepName = '', done = false;
      if (jr.ok) {
        const job = (await jr.json()).jobs[0];
        if (job) { const st = job.steps || []; const cur = st.find(s => s.status === 'in_progress'); stepName = cur ? cur.name : ''; done = job.status === 'completed'; }
      }
      const ord = Object.keys(STEP_TXT), k = Math.max(0, ord.indexOf(stepName));
      status((STEP_TXT[stepName] || 'Trabajando') + '… ' + Math.floor(mins) + ' min', 0.05 + 0.85 * (k + 0.5) / ord.length);
      if (!done) continue;
      const fr = await gh(`/contents/r/${id}.json?ref=resultados`, { headers: { Accept: 'application/vnd.github.raw+json' } });
      if (fr.ok) { res = await fr.json(); if (res.id === id) break; res = null; }
      if (done) { await sleep(3000); const f2 = await gh(`/contents/r/${id}.json?ref=resultados`, { headers: { Accept: 'application/vnd.github.raw+json' } }); if (f2.ok) { res = await f2.json(); if (res.id === id) break; } throw new Error('El servidor terminó sin resultado. Prueba otra vez.'); }
    }
    if (!res) throw new Error('El análisis está tardando demasiado. Prueba con un vídeo más corto.');
    gh('/git/refs/heads/resultados', { method: 'DELETE' }).catch(() => {}); // no dejar el resultado en GitHub
    if (res.error) throw new Error(/Sign in|bot/i.test(res.error) ? 'YouTube ha bloqueado la descarga desde el servidor esta vez. Prueba de nuevo en un rato o con otro vídeo.' : res.error);
    loadCloud(res);
    ytMsg(`<b>Análisis listo${res.title ? ': ' + esc(res.title) : ''}.</b> Toca «Ver» en cualquier alarma para ir a ese momento del vídeo.`);
  } catch (e) {
    ytMsg('<b>No se pudo analizar.</b> ' + esc(e && e.message || e));
  } finally {
    CL.on = false; S.busy = false; keepAwake(false); $('prog').hidden = true;
    $('ytGo').disabled = false; $('ytGo').textContent = '● Analizar este vídeo';
  }
}
window.__nvLoad = r => loadCloud(r); // para pruebas
function loadCloud(r) {
  $('bmode').value = 'todo';
  S.face = r.face && r.face.frames.length ? r.face : null; S.audio = r.audio; S.dur = r.duration; S.file = null;
  if (S.url) { URL.revokeObjectURL(S.url); S.url = null; }
  S.yt = r.videoId; S.notes = [];
  if (S.face && S.face.detected < 0.5 && S.face.body < 0.5) S.notes.push(`Cara visible en el ${Math.round(S.face.detected * 100)} % y cuerpo en el ${Math.round(S.face.body * 100)} % del vídeo: cambios de plano o varias personas.`);
  if (r.transcript) { $('tx').value = r.transcript; $('wordsBox').open = true; save(); }
  S.demo = false; compute();
  $('secList').scrollIntoView({ behavior: 'smooth', block: 'start' });
}
$('ytForm').addEventListener('submit', async e => {
  e.preventDefault();
  const m = $('ytUrl').value.trim().match(YT_RE);
  if (!m) { ytMsg('No reconozco ese enlace de YouTube. Pega uno del tipo youtube.com/watch?v=… o youtu.be/…'); return; }
  if (window.claude) { ytMsg('YouTube solo funciona en la app instalada (migueldalvarez-coder.github.io/analizador-no-verbal), no dentro de Claude.'); $('ytGo').hidden = true; return; }
  if (L.on || S.busy) return;
  hint('');
  try { await loadYtApi(); } catch (err) { ytMsg('No se pudo cargar YouTube. Revisa la conexión.'); return; }
  $('msg').hidden = true; vid.hidden = true; $('ytBox').hidden = false; $('go').hidden = true;
  $('stage').style.aspectRatio = '16/9'; drawOverlay(null);
  ytId = m[1];
  if (ytPlayer) ytPlayer.cueVideoById(m[1]);
  else ytPlayer = new YT.Player('ytp', { videoId: m[1], playerVars: { playsinline: 1, rel: 0, modestbranding: 1 }, events: { onStateChange: ev => { if (ev.data === 0 && L.on && L.mode === 'tab' && L.playing) { L.ended = true; stopLive(); } } } });
  $('ytGo').hidden = false;
  $('ytGo').textContent = '● Analizar este vídeo';
  ytMsg('');
});

async function startLive() {
  if (S.busy) return;
  let stream;
  {
    if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) { hint('Este navegador no da acceso a la cámara. Usa «Grabar con la cámara».'); return; }
    try { stream = await navigator.mediaDevices.getUserMedia({ video: { facingMode: 'user', width: { ideal: 640 }, height: { ideal: 480 } }, audio: { echoCancellation: false, noiseSuppression: false, autoGainControl: false } }); }
    catch (e) { hint(window.claude ? 'Dentro de Claude la cámara en directo está bloqueada: abre la app instalada en el móvil o usa «Grabar con la cámara».' : 'No se pudo abrir la cámara: revisa el permiso de cámara y micrófono en el navegador.'); return; }
    hint(''); S.yt = null; hideYt();
  }
  $('bmode').value = 'inicio';
  S.busy = true; L.on = true; L.mode = 'cam'; L.rate2 = 1; L.stream = stream; L.frames = []; L.chunks = []; L.audio = []; L.words = [];
  const btn = $('live');
  btn.classList.add('on'); btn.textContent = '■ Detener y analizar'; $('go').disabled = true;
  $('msg').hidden = true;
  if (S.url) { URL.revokeObjectURL(S.url); S.url = null; } S.file = null;
  const src = vid;
  { $('stage').classList.add('mirror'); vid.removeAttribute('src'); vid.controls = false; }
  src.muted = true; src.playsInline = true; src.srcObject = stream;
  await src.play().catch(() => {});
  if (!src.videoWidth) await new Promise(r => src.addEventListener('loadedmetadata', r, { once: true }));
  { ov.width = src.videoWidth; ov.height = src.videoHeight; $('stage').style.aspectRatio = src.videoWidth + '/' + src.videoHeight; }
  keepAwake(true);
  const fmReady = getFM().catch(() => null);
  L.t0 = performance.now(); const now = () => (performance.now() - L.t0) / 1000; L.now = now;
  if (stream.getAudioTracks().length) {
    const AC = window.AudioContext || window.webkitAudioContext; L.ac = new AC();
    const as = L.ac.createMediaStreamSource(stream), proc = L.ac.createScriptProcessor(4096, 1, 1);
    proc.onaudioprocess = e => { if (L.on) L.audio.push(new Float32Array(e.inputBuffer.getChannelData(0))); };
    as.connect(proc); proc.connect(L.ac.destination); L.proc = proc; L.rate = L.ac.sampleRate;
  } else { L.ac = null; L.proc = null; L.rate = 48000; }
  try { L.rec = new MediaRecorder(stream); L.rec.ondataavailable = e => { if (e.data && e.data.size) L.chunks.push(e.data); }; L.rec.start(1000); } catch (e) { L.rec = null; }
  if (SR) {
    const r = new SR(); r.lang = 'es-ES'; r.continuous = true; r.interimResults = true; let segT = null;
    r.onresult = e => { for (let i = e.resultIndex; i < e.results.length; i++) { const res = e.results[i]; if (segT == null) segT = Math.max(0, now() - 0.8); if (res.isFinal) { const tx = res[0].transcript.trim(); if (tx) L.words.push({ t: segT, text: tx }); segT = null; } } };
    r.onend = () => { if (L.on) try { r.start(); } catch (e) {} };
    r.onerror = () => {};
    try { r.start(); } catch (e) {}
    L.speech = r;
  } else L.speech = null;
  L.timer = setInterval(() => {
    const t = now(), b = +$('base').value || 20; $('rec').hidden = false;
    $('recTxt').textContent = t < b ? `Línea base: habla con normalidad · ${Math.ceil(b - t)} s` : `Analizando ${fmt(t)} · pulsa Detener al acabar`;
    if (t > 300) stopLive();
  }, 250);
  const fm = await fmReady;
  if (!fm) hint('No se pudo cargar el modelo facial: se analizará solo la voz.');
  const minDt = coarse ? 1 / 12 : 1 / 15; let last = -1;
  while (L.on && fm) {
    const t = now();
    if (t - last >= minDt && src.readyState >= 2) {
      last = t;
      const f = await readFrame(fm, src, t);
      await new Promise(r => setTimeout(r, 0)); // deja responder a la página (botón Detener) en móviles lentos
      if (!L.on) break;
      L.frames.push(f);
    } else await new Promise(r => requestAnimationFrame(r));
  }
}

// ---------- YouTube en el ordenador: captura de la propia pestaña, a x2 y en segundo plano ----------
// Reloj del vídeo: el reproductor informa del tiempo a saltos; entre avisos se interpola según la velocidad
function mediaClock(rate) {
  let m = 0, p = performance.now(), rep = -1; const log = [];
  L.now = () => {
    const n = performance.now(), playing = ytPlayer.getPlayerState() === 1, r = ytPlayer.getCurrentTime() || 0;
    if (playing) m += (n - p) / 1000 * rate;
    p = n;
    if (r !== rep) { const d = r - m; m = Math.abs(d) > 0.6 ? r : m + d * 0.1; rep = r; }
    else if (m - r > 1.5 * rate) m = r + 1.5 * rate; // parado (cargando): no seguir avanzando
    L.playing = playing; log.push([performance.timeOrigin + n, m, playing]);
    return m;
  };
  // segundo del vídeo que se veía en un instante dado (null si estaba parado)
  L.at = abs => {
    let lo = 0, hi = log.length - 1; if (hi < 1 || abs < log[0][0]) return null; if (abs >= log[hi][0]) return log[hi][2] ? log[hi][1] : null;
    while (hi - lo > 1) { const c = (lo + hi) >> 1; if (log[c][0] <= abs) lo = c; else hi = c; }
    const A = log[lo], B = log[hi]; if (!A[2] || !B[2]) return null;
    return A[1] + (B[1] - A[1]) * (abs - A[0]) / ((B[0] - A[0]) || 1);
  };
}
const blobUrl = code => URL.createObjectURL(new Blob([code], { type: 'text/javascript' }));

async function startTab() {
  if (S.busy || !ytPlayer || !ytPlayer.getPlayerState) return;
  S.busy = true;
  const deck = document.querySelector('.deck'), abort = msg => { S.busy = false; deck.classList.remove('wide'); keepAwake(false); $('prog').hidden = true; ytMsg(msg); };
  deck.classList.add('wide'); // vídeo grande: más detalle de la cara
  ytMsg('Chrome te pide permiso para ver <b>esta pestaña</b>: deja activado el <b>audio</b> y acepta.');
  let stream;
  try {
    stream = await navigator.mediaDevices.getDisplayMedia({ video: { frameRate: 30 }, audio: { suppressLocalAudioPlayback: true, echoCancellation: false, noiseSuppression: false, autoGainControl: false }, preferCurrentTab: true, selfBrowserSurface: 'include', surfaceSwitching: 'exclude' });
  } catch (e) { return abort('No se compartió la pestaña, así que no se puede analizar. Pulsa otra vez el botón y acepta el permiso.'); }
  const vt = stream.getVideoTracks()[0], end = () => stream.getTracks().forEach(t => t.stop());
  try { await vt.cropTo(await CropTarget.fromElement($('ytBox'))); }
  catch (e) { end(); return abort('Has compartido otra ventana. Pulsa otra vez el botón y elige <b>esta pestaña</b>.'); }
  const hasAudio = stream.getAudioTracks().length > 0;
  prog(0, 'Cargando el modelo de cara y cuerpo (la primera vez tarda)…');
  let fm; try { fm = await getFM(); fm.setOptions({ modelComplexity: 0 }); const c0 = document.createElement('canvas'); c0.width = 640; c0.height = 360; c0.getContext('2d').fillRect(0, 0, 640, 360); await fm.send({ image: c0 }); /* precalentar antes de arrancar el vídeo */ } catch (e) { end(); return abort('No se pudo cargar el modelo de cara y cuerpo. Revisa la conexión e inténtalo de nuevo.'); }
  if (vt.readyState === 'ended') return abort('Se dejó de compartir la pestaña.');
  keepAwake(true); $('bmode').value = 'todo'; $('tx').value = '';
  if (S.url) { URL.revokeObjectURL(S.url); S.url = null; } S.file = null;
  Object.assign(L, { mode: 'tab', stream, frames: [], chunks: [], audio: [], words: [], speech: null, rec: null, proc: null, ac: null, rate: 16000, playing: false, ended: false });
  // arranca el vídeo y fija la velocidad (YouTube permite como máximo x2)
  const want = +$('speed').value || 2;
  ytPlayer.seekTo(0, true); ytPlayer.playVideo(); ytPlayer.setPlaybackRate(want);
  for (let k = 0; k < 100 && !(ytPlayer.getPlayerState() === 1 && ytPlayer.getPlaybackRate() === want); k++) { await sleep(100); if (k % 10 === 9) ytPlayer.setPlaybackRate(want); }
  if (ytPlayer.getPlayerState() !== 1) { end(); return abort('El vídeo no ha arrancado. Dale al play una vez en el reproductor y vuelve a pulsar el botón.'); }
  const rate = L.rate2 = ytPlayer.getPlaybackRate() || 1, dur = ytPlayer.getDuration() || 0;
  mediaClock(rate); L.on = true; L.now(); L.t0 = performance.now();
  vt.addEventListener('ended', () => stopLive());
  $('ytGo').classList.add('on'); $('ytGo').textContent = '■ Detener y analizar';
  ytMsg((hasAudio ? '' : '<b>Sin audio:</b> solo se analizarán cara y cuerpo. Para la voz, detén y vuelve a empezar con el audio activado.<br>') + 'Puedes cambiar de pestaña o de programa y seguir trabajando. No cierres esta pestaña ni muevas el vídeo fuera de la vista.');
  if (hasAudio) {
    L.ac = new AudioContext({ sampleRate: 16000 });
    const url = blobUrl(`registerProcessor('cap', class extends AudioWorkletProcessor { constructor() { super(); this.b = new Float32Array(3200); this.n = 0; } process(i) { const c = i[0], k = c.length; for (let j = 0; j < 128; j++) { let s = 0; for (let q = 0; q < k; q++) s += c[q][j]; this.b[this.n++] = k ? s / k : 0; if (this.n === 3200) { this.port.postMessage({ b: this.b, t: currentTime + (j + 1) / sampleRate }); this.b = new Float32Array(3200); this.n = 0; } } return true; } });`);
    await L.ac.audioWorklet.addModule(url); URL.revokeObjectURL(url);
    const node = new AudioWorkletNode(L.ac, 'cap'); let off = 0; L.proc = node;
    node.port.onmessage = ({ data }) => { if (L.on) L.audio.push({ b: data.b, p: off + data.t * 1000 }); };
    await L.ac.resume(); off = performance.timeOrigin + performance.now() - L.ac.currentTime * 1000;
    L.ac.createMediaStreamSource(stream).connect(node); node.connect(L.ac.destination);
  }
  // Un worker lee la captura y guarda 12 fotogramas por segundo de vídeo; así no se pierde ninguno aunque el análisis vaya más lento
  const stream2 = new MediaStreamTrackProcessor({ track: vt }).readable, queue = [], recent = []; let captured = 0;
  const wurl = blobUrl(`let last = -1e9; setInterval(() => postMessage(0), 20);
    onmessage = async ({ data }) => { const rd = data.s.getReader(), cv = new OffscreenCanvas(2, 2), cx = cv.getContext('2d');
      for (;;) { const { value: f, done } = await rd.read(); if (done) break; const p = performance.timeOrigin + performance.now();
        if (p - last < data.gap) { f.close(); continue; } last = p;
        const k = Math.min(1, 854 / f.displayWidth); cv.width = Math.round(f.displayWidth * k); cv.height = Math.round(f.displayHeight * k);
        cx.drawImage(f, 0, 0, cv.width, cv.height); f.close(); postMessage({ p, b: await cv.convertToBlob({ type: 'image/jpeg', quality: 0.85 }) }); } };`);
  const w = new Worker(wurl); let wakeTick = null, shown = 0, logged = 0;
  w.postMessage({ s: stream2, gap: 1000 / 12 / rate - 8 }, [stream2]);
  w.onmessage = ({ data }) => {
    if (data) { if (L.on) { queue.push(data); captured++; recent.push(data.p); while (recent[0] < data.p - 1500) recent.shift(); } }
    if (wakeTick) { const f = wakeTick; wakeTick = null; f(); }
    const n = performance.now(); if (!L.on) return;
    if (n - logged > 60) { logged = n; L.now(); }
    if (n - shown < 500) return; shown = n;
    const t = L.now(), left = Math.max(0, dur - t) / rate;
    if (ytPlayer.getPlaybackRate() !== rate) ytPlayer.setPlaybackRate(rate);
    const pc = dur ? Math.min(99, Math.round(t / dur * 100)) : 0;
    prog(pc / 100, L.playing ? `Viendo el vídeo a x${rate} · ${fmt(t)} de ${fmt(dur)} · quedan ${fmt(left)}` : 'Vídeo parado: dale al play para continuar');
    document.title = pc + ' % · Analizador';
    if (dur && t >= dur - 0.2) { L.ended = true; stopLive(); }
    else if (n - L.t0 > 5400e3) stopLive();
  };
  const cv = document.createElement('canvas'), cx = cv.getContext('2d');
  L.done = (async () => {
    while (L.on || queue.length) {
      // si la captura va justa de fotogramas, el modelo espera a que termine el vídeo para no quitarle potencia
      if (!queue.length || (L.on && recent.length < 1.5 * 12 * rate * 0.75)) { await new Promise(r => { wakeTick = r; }); continue; }
      const { p, b } = queue.shift(); if (L.on) L.now();
      const t = L.at(p); if (t == null) continue; // vídeo parado o anuncio
      const im = await createImageBitmap(b); cv.width = im.width; cv.height = im.height; cx.drawImage(im, 0, 0); im.close();
      L.frames.push(await readFrame(fm, cv, t)); drawOverlay(null);
      if (!L.on && L.frames.length % 5 === 0) { const q = 1 - queue.length / captured; prog(q, `Terminando de analizar cara y cuerpo… ${Math.round(q * 100)} %`); document.title = Math.round(q * 100) + ' % · Analizador'; }
      if (L.frames.length % 5 === 0) await new Promise(r => { wakeTick = r; }); // deja respirar a la página
    }
    w.terminate(); URL.revokeObjectURL(wurl);
  })();
}

// Coloca los trozos de audio en su sitio del vídeo (salta lo que sonó en pausas o cargas)
function joinAudio(chunks, dur, rate, sr) {
  const out = new Float32Array(Math.ceil(dur / rate * sr) + sr); let cur = 0;
  for (const { b, p } of chunks) {
    const end = L.at(p); if (end == null) continue;
    const pos = Math.max(0, Math.round(end / rate * sr) - b.length); if (Math.abs(pos - cur) > 0.25 * sr) cur = pos;
    if (cur + b.length <= out.length) out.set(b, cur); cur += b.length;
  }
  return out;
}

async function stopLive() {
  if (!L.on) return;
  L.on = false; clearInterval(L.timer); $('rec').hidden = true;
  for (const [b, t] of [['live', '● Cámara en directo'], ['ytGo', '● Analizar este vídeo']]) { $(b).classList.remove('on'); $(b).textContent = t; }
  const tab = L.mode === 'tab', dur = tab && L.ended ? ytPlayer.getDuration() : L.now();
  try { L.speech && L.speech.stop(); } catch (e) {}
  if (L.rec && L.rec.state !== 'inactive') await new Promise(r => { L.rec.onstop = r; try { L.rec.stop(); } catch (e) { r(); } setTimeout(r, 3000); });
  try { L.proc && L.proc.disconnect(); } catch (e) {} try { L.ac && L.ac.close(); } catch (e) {}
  if (tab) { try { ytPlayer.pauseVideo(); ytPlayer.setPlaybackRate(1); } catch (e) {} document.querySelector('.deck').classList.remove('wide'); ytMsg(''); }
  L.stream.getTracks().forEach(t => t.stop());
  vid.srcObject = null; $('stage').classList.remove('mirror'); drawOverlay(null);
  try {
    if (tab) { $('ytGo').disabled = true; await L.done; }
    prog(0.05, 'Analizando la voz…');
    let mono, n;
    if (tab) { mono = joinAudio(L.audio, dur, L.rate2, L.rate); n = L.audio.length ? mono.length : 0; L.frames = L.frames.filter((f, i, q) => !i || f.t > q[i - 1].t); }
    else { n = L.audio.reduce((s, x) => s + x.length, 0); mono = new Float32Array(n); let o = 0; for (const x of L.audio) { mono.set(x, o); o += x.length; } }
    L.audio = [];
    S.audio = n > L.rate ? await NV.analyzeAudio(mono, L.rate, p => prog(0.05 + 0.9 * p, 'Analizando la voz…'), L.rate2) : null;
    const pf = NV.processFace(L.frames); S.face = L.frames.length ? { frames: L.frames, ...pf } : null;
    S.dur = dur; S.notes = [];
    if (S.face && pf.detected < 0.5 && pf.body < 0.5) S.notes.push(`Cara detectada en el ${Math.round(pf.detected * 100)} % y cuerpo en el ${Math.round(pf.body * 100)} % del tiempo: mejora luz o encuadre.`);
    if (L.words.length) { $('tx').value = L.words.map(w => `[${fmt(w.t)}] ${w.text}`).join('\n'); $('wordsBox').open = true; save(); }
    if (tab) {
      S.yt = ytId;
      if (S.face && S.face.detected < 0.5) S.notes.push('Si el vídeo cambia de plano o enfoca a otras personas, la cara se pierde.');
      const v = L.frames.length / Math.max(1, dur); if (v < 7) S.notes.push(`Solo se han podido leer ${v.toFixed(1)} fotogramas por segundo de vídeo: parpadeo y microgestos son poco fiables. Prueba con velocidad x1 en Ajustes.`);
      if (!S.audio) S.notes.push('Sin audio: no se ha analizado la voz.');
    }
    if (L.chunks.length) { S.url = URL.createObjectURL(new Blob(L.chunks, { type: L.chunks[0].type || 'video/webm' })); vid.src = S.url; }
    vid.controls = true; S.demo = false; compute();
    if (tab) document.title = `✔ ${$('nAl').textContent} alarmas · Analizador`;
    $('go').hidden = true;
    $('secList').scrollIntoView({ behavior: 'smooth', block: 'start' });
  } finally { S.busy = false; $('ytGo').disabled = false; keepAwake(false); $('prog').hidden = true; }
}

// ---------- análisis ----------
$('go').addEventListener('click', async () => {
  if (S.busy || !S.file) return;
  S.busy = true; S.stop = false; $('go').disabled = true; keepAwake(true);
  vid.muted = true; const pp = vid.play(); if (pp && pp.then) pp.then(() => vid.pause(), () => {}); else vid.pause();
  const notes = [];
  try {
    prog(0, 'Extrayendo el audio…'); S.audio = null;
    try { const a = await decodeAudio(S.file); if (a) S.audio = await NV.analyzeAudio(a.mono, a.sr, p => prog(p * 0.15, 'Analizando la voz…')); }
    catch (e) { notes.push('No se pudo leer el audio.'); }
    prog(0.15, 'Cargando el modelo de cara y cuerpo (la primera vez tarda)…');
    let fm = null; try { fm = await getFM(); } catch (e) { notes.push('No se pudo cargar el modelo facial en este navegador.'); }
    S.face = null;
    if (fm) {
      vid.pause();
      const fps = coarse ? 10 : 12, total = Math.max(1, Math.floor(S.dur * fps)), frames = [];
      for (let i = 0; i <= total && !S.stop; i++) {
        const t = Math.min(S.dur - 0.01, i / fps);
        await seek(t);
        frames.push(await readFrame(fm, vid, t));
        if (i % 3 === 0) prog(0.15 + 0.85 * i / total, `Analizando cara y cuerpo… ${fmt(t)} de ${fmt(S.dur)}`);
      }
      if (S.stop) notes.push('Análisis detenido en ' + fmt(frames.length ? frames[frames.length - 1].t : 0) + '.');
      const pf = NV.processFace(frames); S.face = { frames, ...pf };
      if (pf.detected < 0.5 && pf.body < 0.5) notes.push(`Cara detectada en el ${Math.round(pf.detected * 100)} % y cuerpo en el ${Math.round(pf.body * 100)} % del vídeo: mejora luz o encuadre.`);
    }
    S.demo = false; S.notes = notes; compute(); vid.currentTime = 0;
    $('secList').scrollIntoView({ behavior: 'smooth', block: 'start' });
  } catch (e) { $('pTxt').textContent = 'Error: ' + (e && e.message || e); }
  finally { S.busy = false; keepAwake(false); $('go').disabled = false; $('go').textContent = 'Volver a analizar'; setTimeout(() => { $('prog').hidden = true; }, 600); }
});
$('stop').addEventListener('click', () => { S.stop = true; });

function parseTx() {
  const timed = [];
  for (const line of $('tx').value.split('\n')) { const m = line.match(/^\s*\[(\d+):(\d{1,2})\]\s*(.*)$/); if (m) timed.push({ t: +m[1] * 60 + +m[2], text: m[3] }); }
  return timed;
}

function compute() {
  S.base = +$('base').value || 20; S.thr = +$('thr').value || 2; S.global = $('bmode').value === 'todo';
  if (S.demo) { demo(); }
  else {
    const words = parseTx(), o = { duration: S.dur, base: S.base, face: S.face, audio: S.audio, words };
    const sc = NV.score(NV.windowize({ ...o, W: 2 }), { base: S.base, global: S.global });
    S.msgs = NV.judge(NV.addLatency(NV.measure({ ...o, segs: NV.segments(S.audio, S.dur) })), sc, { base: S.base, thr: S.thr, global: S.global });
  }
  render();
}
for (const id of ['base', 'thr', 'bmode']) $(id).addEventListener('change', () => { compute(); save(); });

// ---------- demo ----------
function demo() {
  let seed = 11; const rnd = () => { seed = (seed * 16807) % 2147483647; return seed / 2147483647 - 0.5; };
  S.dur = 96;
  const means = { cuerpo: 0.08, manos: 0.3, automano: 4, hombros: 0.55, parpadeo: 17, mirada: 10, micro: 6, cabeza: 0.12, gestos: 0.05, labios: 0.11, asimetria: 0.012, cejas: 0.075, ceno: 0.21, tono: 7, variacion: 2.2, volumen: -28, pausas: 22, velocidad: 4.6, texto: 0.6 };
  const sd = { cuerpo: 0.02, manos: 0.08, automano: 4, hombros: 0.02, parpadeo: 3, mirada: 6, micro: 3, cabeza: 0.03, gestos: 0.01, labios: 0.004, asimetria: 0.003, cejas: 0.004, ceno: 0.004, tono: 0.6, variacion: 0.4, volumen: 1.2, pausas: 6, velocidad: 0.4, texto: 0.5 };
  const bumps = [[44, 50, { automano: 3.2, parpadeo: 3.1, mirada: 2.8, micro: 3, tono: 2.6, pausas: 2.9, labios: -2.5 }], [63, 67, { cejas: 2.3, volumen: 2.2 }], [72, 77, { manos: -2.7, hombros: -2.4, gestos: -2.6, volumen: -2.4, velocidad: -2.8, texto: 3.5 }]];
  const gen = (a, b, k) => { let z = rnd() * 1.4; for (const [x, y, m] of bumps) if (a < y && b > x && m[k]) z = m[k] + rnd() * 0.3; return means[k] + z * sd[k]; };
  const wins = []; for (let t = 0; t < S.dur; t += 2) { const v = {}; for (const k in means) v[k] = gen(t, t + 2, k); wins.push({ t0: t, t1: t + 2, v }); }
  const sc = NV.score(wins, { base: S.base });
  const texts = { 44: 'Bueno, la verdad es que no sé… creo que salí sobre las ocho', 72: 'Eh, o sea, te lo juro, yo no estuve allí', 63: '¿Cómo que dónde estaba?', 4: 'Hoy he venido en coche, había bastante tráfico', 28: 'Trabajo en el área de operación desde hace años' };
  const msgs = []; let t = 0.5, i = 0;
  while (t < S.dur - 2) {
    const len = 3 + (i % 3) * 1.2; const t0 = Math.round(t), t1 = Math.min(S.dur, t0 + len);
    const v = {}; for (const k in means) v[k] = gen(t0, t1, k) * 0.5 + gen(t0, t1, k) * 0.5;
    msgs.push({ t0, t1, v, text: texts[t0] || '' }); t = t1 + 1.2; i++;
  }
  for (const m of msgs) for (const [x, , ] of bumps) if (Math.abs(m.t0 - x) <= 2 && texts[x]) m.text = texts[x];
  NV.addLatency(msgs); for (const m of msgs) if (m.v.latencia != null) m.v.latencia = 1.2 + rnd() * 0.5 + (Math.abs(m.t0 - 72) <= 2 ? 1.6 : 0);
  S.msgs = NV.judge(msgs, sc, { base: S.base, thr: S.thr });
}

// ---------- pintado ----------
function render() {
  const ms = S.msgs, n = k => ms.filter(m => m.status === k).length;
  const al = n('alarma');
  $('demo').hidden = !S.demo;
  $('nAl').textContent = al;
  $('nTxt').textContent = al === 1 ? 'alarma de potencial desviación' : 'alarmas de potencial desviación';
  $('cA').textContent = al; $('cT').textContent = n('atencion'); $('cN').textContent = n('normal');
  const judged = ms.filter(m => m.status !== 'base').length;
  $('meta').textContent = `${judged} mensajes analizados en ${fmt(S.dur)} · ${S.global ? 'referencia: su comportamiento habitual en todo el vídeo' : 'línea base 0:00–' + fmt(S.base)}` + (S.notes.length ? ' · ' + S.notes.join(' ') : '');
  const X = t => (t / S.dur * 100).toFixed(2) + '%';
  $('tl').innerHTML = `<div class="bl" style="width:${X(S.base)}"></div>` + ms.map((m, i) => `<i data-i="${i}" title="${fmt(m.t0)} · ${ST[m.status][1]}" style="left:${X(m.t0)};width:calc(${X(m.t1 - m.t0)} - 1px);--c:${ST[m.status][0]}"></i>`).join('') + '<div class="cur" id="cur"></div>';
  $('axis').innerHTML = [0, 1, 2, 3, 4].map(k => `<span>${fmt(S.dur * k / 4)}</span>`).join('');
  renderList();
}
function renderList() {
  const all = $('showAll').checked, txOn = parseTx().length || S.demo;
  const ms = S.msgs.filter(m => m.status === 'alarma' || m.status === 'atencion' || (all && m.status !== 'base'));
  ms.sort((a, b) => (a.status === 'alarma' ? 0 : 1) - (b.status === 'alarma' ? 0 : 1) || a.t0 - b.t0);
  if (!ms.length) { $('list').innerHTML = '<p class="empty">Ningún mensaje se desvía de la línea base. Prueba con sensibilidad alta o revisa que la línea base sea charla neutra.</p>'; return; }
  $('list').innerHTML = ms.map(m => {
    const [c, lab] = ST[m.status];
    const q = m.text ? `<q>${esc(m.text)}</q>` : `<q class="none">${txOn ? 'Sin texto en este tramo' : 'Añade lo que se dice (abajo) para ver la frase'}</q>`;
    const li = m.changes.slice(0, 6).map(x => { const ch = chById(x.id); return `<li style="--m:${MOD[ch.mod]}">${cap(x.z > 0 ? ch.up : ch.down)}<em>${MODNAME[ch.mod]} · ${x.z > 0 ? '+' : ''}${x.z.toFixed(1)}σ</em></li>`; }).join('');
    return `<article class="card ${m.status}" style="--c:${c}"><header><span class="badge">${lab}</span><button data-t="${m.t0}" ${S.demo ? 'disabled' : ''}>Ver ${fmt(m.t0)}</button></header>${q}${li ? `<ul>${li}</ul>` : '<p class="empty">Sin indicadores fuera de rango.</p>'}<p class="tech">${tech(m)}</p></article>`;
  }).join('');
}
function pf(p) { if (p == null) return '—'; if (p >= 0.001) return p.toFixed(3); const [m, e] = p.toExponential(1).split('e'); return m + '×10' + String(+e).replace(/./g, c => '⁰¹²³⁴⁵⁶⁷⁸⁹'['0123456789'.indexOf(c)] || '⁻'); }
function tech(m) { return `Desviación conjunta ${(m.sig || 0).toFixed(1)}σ · Mahalanobis D²=${(m.d2 || 0).toFixed(1)} (${m.df} gl) · p=${pf(m.p)} · q(FDR)=${pf(m.q)} · ${m.changes.length}/${m.df} indicadores ≥ ${S.thr}σ`; }
$('showAll').addEventListener('change', renderList);
$('list').addEventListener('click', e => {
  const b = e.target.closest('button[data-t]'); if (!b) return;
  if (S.yt && ytPlayer) { if (ytId !== S.yt) { ytId = S.yt; ytPlayer.loadVideoById(S.yt, Math.max(0, +b.dataset.t - 0.5)); } $('msg').hidden = true; vid.hidden = true; $('ytBox').hidden = false; try { ytPlayer.seekTo(Math.max(0, +b.dataset.t - 0.5), true); ytPlayer.playVideo(); } catch (err) {} $('stage').scrollIntoView({ behavior: 'smooth', block: 'center' }); return; }
  vid.currentTime = Math.max(0, +b.dataset.t - 0.5); vid.muted = false;
  $('stage').scrollIntoView({ behavior: 'smooth', block: 'center' }); const p = vid.play(); if (p && p.catch) p.catch(() => {});
});
$('tl').addEventListener('click', e => {
  if (S.demo || S.busy) return; const r = $('tl').getBoundingClientRect();
  if (S.yt && ytPlayer) { try { ytPlayer.seekTo((e.clientX - r.left) / r.width * S.dur, true); } catch (err) {} return; }
  vid.currentTime = (e.clientX - r.left) / r.width * S.dur;
});
vid.addEventListener('timeupdate', () => { const c = $('cur'); if (c && !S.demo) c.style.left = (vid.currentTime / S.dur * 100) + '%'; });

// ---------- texto y dictado ----------
$('txGo').addEventListener('click', () => { if (!S.demo) compute(); save(); });
$('tx').addEventListener('input', save);
let dict = null, listening = false, segStart = null;
if (window.claude && window.claude.use) {
  window.claude.use('dictation').then(d => {
    if (!d) return; dict = d; $('dict').hidden = false;
    d.onPartial(() => { if (segStart == null) segStart = vid.currentTime; });
    d.onFinal(({ text }) => { if (!text) return; const t = segStart ?? vid.currentTime; segStart = null; const ta = $('tx'); ta.value += (ta.value && !ta.value.endsWith('\n') ? '\n' : '') + `[${fmt(t)}] ${text}`; save(); });
    d.onState(({ state }) => { listening = state === 'listening'; $('dict').textContent = listening ? 'Parar el dictado' : 'Dictar mientras suena el vídeo'; if (!listening) { vid.pause(); if (!S.demo) compute(); } });
  }).catch(() => {});
}
$('dict').addEventListener('click', () => {
  if (!dict) return;
  if (listening) { dict.stop().catch(() => {}); return; }
  if (!S.file) return;
  dict.start().catch(() => {});
  vid.muted = false; vid.currentTime = 0; const p = vid.play(); if (p && p.catch) p.catch(() => {});
});
vid.addEventListener('ended', () => { if (listening && dict) dict.stop().catch(() => {}); });

// ---------- copiar ----------
$('copy').addEventListener('click', () => {
  const L = [`Analizador no verbal — ${fmt(S.dur)}${S.demo ? ' (ejemplo simulado)' : ''}`, `Línea base 0:00–${fmt(S.base)} · umbral ±${S.thr}σ`, ''];
  for (const m of S.msgs.filter(x => x.status === 'alarma' || x.status === 'atencion')) {
    L.push(`${fmt(m.t0)}–${fmt(m.t1)} · ${ST[m.status][1]}${m.text ? ' — «' + m.text + '»' : ''}`);
    L.push('   ' + tech(m));
    for (const x of m.changes) L.push(`   - ${cap(x.z > 0 ? chById(x.id).up : chById(x.id).down)} (${MODNAME[chById(x.id).mod]}, ${x.z > 0 ? '+' : ''}${x.z.toFixed(1)}σ)`);
  }
  if (L.length === 3) L.push('Sin mensajes con desviación.');
  navigator.clipboard.writeText(L.join('\n')).then(() => { $('copyMsg').textContent = 'Copiado'; }, () => { $('copyMsg').textContent = 'No se pudo copiar'; });
  setTimeout(() => { $('copyMsg').textContent = ''; }, 2500);
});

// ---------- estado ----------
function save() { try { window.claude?.hot?.snapshot?.(() => ({ tx: $('tx').value, base: $('base').value, thr: $('thr').value, bmode: $('bmode').value, speed: $('speed').value })); } catch (e) {} }
function start(d) { d = d || {}; if (d.tx) { $('tx').value = d.tx; $('wordsBox').open = true; } if (d.base) $('base').value = d.base; if (d.thr) $('thr').value = d.thr; if (d.bmode) $('bmode').value = d.bmode; if (d.speed) $('speed').value = d.speed; compute(); save(); }
$('ghOff').hidden = !getTok();
addEventListener('focus', () => { if (!L.on) document.title = 'Analizador no verbal'; });
window.claude?.hot?.ready ? window.claude.hot.ready(start) : start(window.claude?.hot?.data ?? {});
if ('serviceWorker' in navigator && !window.claude) {
  const had = !!navigator.serviceWorker.controller; let reloaded = false;
  navigator.serviceWorker.addEventListener('controllerchange', () => { if (had && !reloaded && !S.busy) { reloaded = true; location.reload(); } }); // versión nueva: recarga una vez
  navigator.serviceWorker.register('sw.js', { updateViaCache: 'none' }).catch(() => {});
}
}
