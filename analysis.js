// analysis.js — cálculo puro (sin DOM): rasgos faciales, voz, texto, línea base y momentos a revisar.
// Funciona en el navegador (window.NV) y en Node (module.exports) para poder probarlo.
(function (root) {
  const NV = {};

  // ---------- utilidades ----------
  const dist = (a, b) => Math.hypot(a.x - b.x, a.y - b.y);
  const mean = a => a.length ? a.reduce((s, x) => s + x, 0) / a.length : null;
  const std = a => { if (a.length < 2) return null; const m = mean(a); return Math.sqrt(a.reduce((s, x) => s + (x - m) ** 2, 0) / (a.length - 1)); };
  const median = a => { if (!a.length) return null; const s = [...a].sort((x, y) => x - y), k = s.length >> 1; return s.length % 2 ? s[k] : (s[k - 1] + s[k]) / 2; };
  const pct = (a, p) => { if (!a.length) return null; const s = [...a].sort((x, y) => x - y); return s[Math.min(s.length - 1, Math.max(0, Math.round(p * (s.length - 1))))]; };
  NV.util = { mean, std, median, pct };

  // ---------- CARA ----------
  // Índices de MediaPipe Face Mesh (468 puntos + 10 de iris con refineLandmarks)
  const MOTION_IDX = [61, 291, 13, 14, 0, 17, 105, 334, 107, 336, 159, 145, 386, 374, 152, 70, 300];

  NV.faceFeatures = function (lm, w, h) {
    const P = i => ({ x: lm[i].x * w, y: lm[i].y * h });
    const fw = dist(P(234), P(454)) || 1, fh = dist(P(10), P(152)) || 1;
    const ear = (a, b, c, d, e, f) => (dist(P(b), P(f)) + dist(P(c), P(e))) / (2 * (dist(P(a), P(d)) || 1));
    const earR = ear(33, 160, 158, 133, 153, 144), earL = ear(362, 385, 387, 263, 373, 380);
    let gazeX = null, gazeY = null;
    if (lm.length >= 478) {
      const gx = (iris, c1, c2) => { const a = P(c1), b = P(c2), i = P(iris); const lo = a.x < b.x ? a : b, hi = a.x < b.x ? b : a; return (i.x - lo.x) / ((hi.x - lo.x) || 1); };
      const gy = (iris, t, b) => { const i = P(iris), T = P(t), B = P(b); return (i.y - T.y) / ((B.y - T.y) || 1); };
      gazeX = (gx(468, 33, 133) + gx(473, 362, 263)) / 2;
      gazeY = (gy(468, 159, 145) + gy(473, 386, 374)) / 2;
    }
    const nose = P(1), cl = P(234), cr = P(454), eo1 = P(33), eo2 = P(263), chin = P(152);
    const yaw = (dist(nose, cl) - dist(nose, cr)) / ((dist(nose, cl) + dist(nose, cr)) || 1);
    const eyeMid = { x: (eo1.x + eo2.x) / 2, y: (eo1.y + eo2.y) / 2 };
    const pitch = (nose.y - eyeMid.y) / ((chin.y - eyeMid.y) || 1);
    const roll = Math.atan2(eo2.y - eo1.y, eo2.x - eo1.x) * 180 / Math.PI;
    const c13 = P(13);
    const pts = MOTION_IDX.map(i => { const p = P(i); return [(p.x - nose.x) / fw, (p.y - nose.y) / fw]; });
    return {
      ear: (earR + earL) / 2,
      gazeX, gazeY, yaw, pitch, roll,
      mouthW: dist(P(61), P(291)) / fw,
      lipThick: (dist(P(0), P(13)) + dist(P(14), P(17))) / fh,
      mouthOpen: dist(P(13), P(14)) / fh,
      asym: Math.abs((P(61).y - c13.y) - (P(291).y - c13.y)) / fh,
      browRaise: ((P(159).y - P(105).y) + (P(386).y - P(334).y)) / 2 / fh,
      browGap: dist(P(107), P(336)) / fw,
      nx: nose.x / fw, ny: nose.y / fw,
      pts
    };
  };

  // Rasgos corporales por fotograma (33 puntos de MediaPipe Pose, coordenadas normalizadas)
  NV.bodyFeatures = function (pl, w, h) {
    const ok = i => pl[i] && (pl[i].visibility == null || pl[i].visibility > 0.5);
    if (!ok(11) || !ok(12)) return null;
    const P = i => ({ x: pl[i].x * w, y: pl[i].y * h });
    const l = P(11), r = P(12), sw = dist(l, r) || 1, mid = { x: (l.x + r.x) / 2, y: (l.y + r.y) / 2 };
    const out = { bok: true, bx: mid.x / sw, by: mid.y / sw, sw };
    if (ok(0)) { const n = P(0); out.shRel = (mid.y - n.y) / sw; }
    const okH = i => pl[i] && (pl[i].visibility == null || pl[i].visibility > 0.65);
    const hands = [[15, 17, 19, 21], [16, 18, 20, 22]].map(ix => ix.filter(okH).map(P));
    out.wr = hands.map(hh => hh.length ? { x: mean(hh.map(p => p.x)) / sw, y: mean(hh.map(p => p.y)) / sw } : null);
    if (ok(0)) {
      const face = P(0), fr = sw * 0.42;
      out.near = hands.some(hh => hh.some(p => dist(p, face) < fr)) ? 1 : 0;
    }
    return out;
  };

  // Post-proceso de la serie de fotogramas: velocidades y parpadeos
  NV.processFace = function (frames) {
    const ok = frames.filter(f => f.ok), warm = frames.length ? frames[0].t + 1 : 0; // el primer segundo el seguimiento se está estabilizando
    for (let i = 1; i < frames.length; i++) {
      const a = frames[i - 1], b = frames[i];
      if (!a.ok || !b.ok || b.t < warm) continue;
      const dt = Math.max(1e-3, b.t - a.t);
      b.head = (Math.hypot(b.nx - a.nx, b.ny - a.ny) + Math.abs(b.yaw - a.yaw) + Math.abs(b.pitch - a.pitch) * 0.5) / dt;
      let s = 0; for (let k = 0; k < b.pts.length; k++) s += Math.hypot(b.pts[k][0] - a.pts[k][0], b.pts[k][1] - a.pts[k][1]);
      b.motion = s / b.pts.length / dt;
    }
    for (let i = 1; i < frames.length; i++) {
      const a = frames[i - 1], b = frames[i];
      if (!a.bok || !b.bok || b.t < warm) continue;
      const dt = Math.max(1e-3, b.t - a.t);
      b.bmove = Math.hypot(b.bx - a.bx, b.by - a.by) / dt;
      const sp = [0, 1].filter(k => a.wr[k] && b.wr[k]).map(k => Math.hypot(b.wr[k].x - a.wr[k].x, b.wr[k].y - a.wr[k].y) / dt);
      if (sp.length) b.hmove = Math.max(...sp);
    }
    const open = pct(ok.map(f => f.ear), 0.75) || 0.28;
    const thr = open * 0.72;
    const blinks = []; let prev = null;
    for (const f of frames) {
      if (!f.ok) { prev = null; continue; }
      if (f.ear < thr && prev !== null && prev >= thr) {
        if (!blinks.length || f.t - blinks[blinks.length - 1] > 0.2) blinks.push(f.t);
      }
      prev = f.ear;
    }
    return { blinks, open, detected: frames.length ? ok.length / frames.length : 0, body: frames.length ? frames.filter(f => f.bok).length / frames.length : 0 };
  };

  // ---------- VOZ ----------
  // samples: Float32Array mono; sr: frecuencia de muestreo
  NV.analyzeAudio = async function (samples, sr, onProgress, rate = 1) { // rate: velocidad a la que sonaba el vídeo; los tiempos salen en segundos del vídeo
    const k = Math.max(1, Math.round(sr / 16000));
    const n = Math.floor(samples.length / k), x = new Float32Array(n);
    for (let i = 0; i < n; i++) { let s = 0; for (let j = 0; j < k; j++) s += samples[i * k + j]; x[i] = s / k; }
    const fs = sr / k, N = Math.round(0.04 * fs), hop = Math.round(0.02 * fs / rate);
    const tauMin = Math.floor(fs / 400), tauMax = Math.ceil(fs / 70);
    const frames = Math.max(0, Math.floor((n - N - tauMax) / hop));
    const db = new Float32Array(frames), f0 = new Float32Array(frames), times = new Float32Array(frames);
    for (let i = 0; i < frames; i++) {
      let s = 0; const o = i * hop; for (let j = 0; j < N; j++) s += x[o + j] * x[o + j];
      db[i] = 10 * Math.log10(s / N + 1e-12); times[i] = (o + N / 2) / fs * rate;
    }
    const dbs = Array.from(db), floor = pct(dbs, 0.1), peak = pct(dbs, 0.95);
    const thr = Math.max(floor + 6, floor + 0.35 * (peak - floor));
    const speech = new Uint8Array(frames);
    for (let i = 0; i < frames; i++) speech[i] = db[i] > thr ? 1 : 0;
    // pequeño suavizado: rellenar huecos de 1-2 tramas
    for (let i = 2; i < frames - 2; i++) if (!speech[i] && speech[i - 1] && (speech[i + 1] || speech[i + 2])) speech[i] = 1;
    // tono (YIN simplificado) solo donde hay voz
    const dif = new Float32Array(tauMax + 1), cm = new Float32Array(tauMax + 1);
    for (let i = 0; i < frames; i++) {
      if (!speech[i]) continue;
      const o = i * hop;
      for (let tau = 1; tau <= tauMax; tau++) { let s = 0; for (let j = 0; j < N; j++) { const d = x[o + j] - x[o + j + tau]; s += d * d; } dif[tau] = s; }
      let run = 0, best = -1;
      for (let tau = 1; tau <= tauMax; tau++) { run += dif[tau]; cm[tau] = dif[tau] * tau / (run || 1); }
      for (let tau = tauMin; tau <= tauMax; tau++) {
        if (cm[tau] < 0.15) { best = tau; while (best + 1 <= tauMax && cm[best + 1] < cm[best]) best++; break; }
      }
      f0[i] = best > 0 ? fs / best : 0;
      if (onProgress && i % 400 === 0) { onProgress(i / frames); await new Promise(r => setTimeout(r, 0)); }
    }
    // filtro de mediana sobre tramas con tono para quitar saltos de octava
    const f0f = new Float32Array(frames);
    for (let i = 0; i < frames; i++) {
      if (!f0[i]) continue; const w = [];
      for (let j = i - 3; j <= i + 3; j++) if (j >= 0 && j < frames && f0[j]) w.push(f0[j]);
      const m = median(w); f0f[i] = (f0[i] > m * 1.6 || f0[i] < m / 1.6) ? m : f0[i];
    }
    // pausas: silencios >= 0.35 s entre tramos de habla
    const pauses = []; let first = speech.indexOf(1), last = speech.lastIndexOf(1);
    if (first >= 0) {
      let s0 = null;
      for (let i = first; i <= last; i++) {
        if (!speech[i] && s0 === null) s0 = i;
        if (speech[i] && s0 !== null) { const d = (i - s0) * hop / fs * rate; if (d >= 0.35) pauses.push([times[s0], times[i]]); s0 = null; }
      }
    }
    // sílabas: picos de energía en tramos de voz
    const sm = new Float32Array(frames);
    for (let i = 0; i < frames; i++) { let s = 0, c = 0; for (let j = i - 2; j <= i + 2; j++) if (j >= 0 && j < frames) { s += db[j]; c++; } sm[i] = s / c; }
    const syl = []; const gap = Math.round(0.1 * fs / hop / rate);
    for (let i = gap; i < frames - gap; i++) {
      if (!speech[i] || !f0f[i]) continue;
      let isMax = true, lo = Infinity;
      for (let j = i - gap; j <= i + gap; j++) { if (sm[j] > sm[i]) { isMax = false; break; } lo = Math.min(lo, sm[j]); }
      if (isMax && sm[i] - lo > 2 && (!syl.length || times[i] - syl[syl.length - 1] > 0.1)) syl.push(times[i]);
    }
    if (onProgress) onProgress(1);
    return { times, db, f0: f0f, speech, pauses, syl, hop: hop / fs * rate, floor, thr, duration: n / fs * rate, speechFrac: frames ? speech.reduce((a, b) => a + b, 0) / frames : 0 };
  };

  // ---------- TEXTO ----------
  const norm = s => s.toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/[^a-z0-9ñ'\s]/g, ' ').replace(/\s+/g, ' ').trim();
  const LEX = {
    evasivas: ['creo que', 'creo', 'quizas', 'quiza', 'tal vez', 'a lo mejor', 'supongo', 'puede que', 'mas o menos', 'no se', 'no recuerdo', 'no me acuerdo', 'digamos', 'por asi decirlo', 'en principio', 'yo diria', 'que yo sepa', 'probablemente', 'i think', 'maybe', 'perhaps', 'i guess', 'sort of', 'kind of', "i don't know", "i don't remember", 'probably', 'i believe', 'as far as i know'],
    sinceridad: ['sinceramente', 'honestamente', 'la verdad', 'de verdad', 'te lo juro', 'lo juro', 'para ser sincero', 'para serte sincero', 'creeme', 'te prometo', 'francamente', 'en serio', 'honestly', 'to be honest', 'believe me', 'i swear', 'trust me', 'frankly', 'truthfully'],
    muletillas: ['eh', 'em', 'mm', 'mmm', 'este', 'o sea', 'bueno', 'pues', 'en plan', 'sabes', 'um', 'uh', 'erm', 'you know', 'i mean'],
    negaciones: ['no', 'nunca', 'nada', 'jamas', 'nadie', 'ninguno', 'ninguna', 'never', 'nothing', 'not', 'nobody', "didn't", "don't", "wasn't"],
    primera: ['yo', 'me', 'mi', 'mis', 'conmigo', 'mio', 'mia', 'i', 'my', 'mine', 'myself'],
    distancia: ['eso', 'esa', 'ese', 'aquello', 'aquel', 'aquella', 'esa persona', 'that', 'that person', 'those'],
    detalle: ['lunes', 'martes', 'miercoles', 'jueves', 'viernes', 'sabado', 'domingo', 'ayer', 'hora', 'horas', 'minutos', 'enero', 'febrero', 'marzo', 'abril', 'mayo', 'junio', 'julio', 'agosto', 'septiembre', 'octubre', 'noviembre', 'diciembre', 'calle', 'despues', 'antes', 'entonces', 'monday', 'tuesday', 'yesterday', 'hours', 'minutes', 'after', 'before', 'then']
  };
  NV.LEX = LEX;
  NV.countLex = function (text) {
    const t = ' ' + norm(text) + ' ', out = {}, hits = {};
    for (const [k, list] of Object.entries(LEX)) {
      let c = 0, tt = t; const h = [];
      for (const p of [...list].sort((a, b) => b.length - a.length)) {
        const re = new RegExp(' ' + p + '(?= )', 'g'); const m = tt.match(re);
        if (m) { c += m.length; h.push(p); tt = tt.replace(re, ' |'); }
      }
      out[k] = c; hits[k] = h;
    }
    const words = norm(text).split(' ').filter(Boolean);
    out.numeros = words.filter(w => /\d/.test(w)).length; out.detalle += out.numeros;
    return { counts: out, hits, words: words.length, unique: new Set(words).size };
  };

  // ---------- VENTANAS, LÍNEA BASE Y MOMENTOS ----------
  NV.CHANNELS = [
    { id: 'parpadeo', mod: 'cara', name: 'Parpadeo', unit: '/min', up: 'parpadea más', down: 'parpadea menos', floor: 4 },
    { id: 'mirada', mod: 'cara', name: 'Mirada apartada', unit: '%', up: 'aparta más la mirada', down: 'mirada más fija', floor: 8 },
    { id: 'micro', mod: 'cara', name: 'Microgestos', unit: '/min', up: 'más microgestos (<0,5 s)', down: 'menos microgestos', floor: 3 },
    { id: 'cabeza', mod: 'cara', name: 'Mov. cabeza', unit: '', up: 'mueve más la cabeza', down: 'cabeza más quieta', floor: 0.02 },
    { id: 'gestos', mod: 'cara', name: 'Actividad facial', unit: '', up: 'más actividad facial', down: 'cara más «congelada»', floor: 0.01 },
    { id: 'labios', mod: 'cara', name: 'Labios', unit: '', up: 'labios más relajados', down: 'aprieta los labios', floor: 0.004 },
    { id: 'asimetria', mod: 'cara', name: 'Asimetría boca', unit: '', up: 'gesto de boca asimétrico', down: 'boca más simétrica', floor: 0.004 },
    { id: 'cejas', mod: 'cara', name: 'Cejas', unit: '', up: 'levanta las cejas', down: 'baja las cejas', floor: 0.004 },
    { id: 'ceno', mod: 'cara', name: 'Entrecejo', unit: '', up: 'entrecejo relajado', down: 'frunce el ceño', floor: 0.004 },
    { id: 'cuerpo', mod: 'cuerpo', name: 'Mov. corporal', unit: '', up: 'mueve más el cuerpo', down: 'cuerpo más rígido', floor: 0.03 },
    { id: 'manos', mod: 'cuerpo', name: 'Gesticulación', unit: '', up: 'gesticula más con las manos', down: 'gesticula menos (manos quietas)', floor: 0.06 },
    { id: 'automano', mod: 'cuerpo', name: 'Mano a la cara', unit: '%', up: 'se toca la cara o la boca', down: 'deja de tocarse la cara', floor: 6 },
    { id: 'hombros', mod: 'cuerpo', name: 'Hombros', unit: '', up: 'baja los hombros', down: 'sube o encoge los hombros', floor: 0.02 },
    { id: 'tono', mod: 'voz', name: 'Tono', unit: 'st', up: 'tono más agudo', down: 'tono más grave', floor: 0.8 },
    { id: 'variacion', mod: 'voz', name: 'Variación tono', unit: 'st', up: 'entonación más variable', down: 'entonación más plana', floor: 0.5 },
    { id: 'volumen', mod: 'voz', name: 'Volumen', unit: 'dB', up: 'habla más fuerte', down: 'habla más bajo', floor: 1.5 },
    { id: 'pausas', mod: 'voz', name: 'Silencios', unit: '%', up: 'más silencios y pausas', down: 'menos pausas', floor: 8 },
    { id: 'velocidad', mod: 'voz', name: 'Velocidad', unit: 'síl/s', up: 'habla más rápido', down: 'habla más despacio', floor: 0.5 },
    { id: 'latencia', mod: 'voz', name: 'Latencia', unit: 's', up: 'tarda más en arrancar a hablar', down: 'responde más rápido', floor: 0.3 },
    { id: 'texto', mod: 'texto', name: 'Evasivas', unit: '', up: 'más evasivas o muletillas', down: 'menos evasivas', floor: 0.7 }
  ];

  // face: {frames, blinks, ...}; audio: resultado analyzeAudio; words: [{t, text}] (opcional, con tiempos)
  NV.windowize = function (o) {
    const W = o.W || 2, segs = [];
    for (let t = 0; t < o.duration; t += W) segs.push([t, Math.min(o.duration, t + W)]);
    return NV.measure({ ...o, segs });
  };

  // Mensajes: tramos de habla separados por pausas >= 0,7 s (máx. 8 s cada uno)
  NV.segments = function (audio, duration) {
    const out = [];
    if (!audio || !audio.times.length) { for (let t = 0; t < duration; t += 4) out.push([t, Math.min(duration, t + 4)]); return out; }
    const h = audio.hop, runs = []; let s = null;
    for (let i = 0; i < audio.speech.length; i++) {
      if (audio.speech[i] && s === null) s = i;
      if (!audio.speech[i] && s !== null) { runs.push([audio.times[s], audio.times[i - 1] + h]); s = null; }
    }
    if (s !== null) runs.push([audio.times[s], audio.times[audio.times.length - 1] + h]);
    const merged = [];
    for (const r of runs) { const l = merged[merged.length - 1]; if (l && r[0] - l[1] < 0.7) l[1] = r[1]; else merged.push([...r]); }
    for (const [a, b] of merged) {
      if (b - a < 0.6) continue;
      const n = Math.ceil((b - a) / 8), d = (b - a) / n;
      for (let k = 0; k < n; k++) out.push([a + k * d, a + (k + 1) * d]);
    }
    return out.length ? out : [[0, duration]];
  };

  // ---------- motor estadístico ----------
  // Funciones especiales: ln Γ (Lanczos), gamma incompleta regularizada, χ² y normal inversa (Acklam)
  const lnG = x => { const g = [76.18009172947146, -86.50532032941677, 24.01409824083091, -1.231739572450155, 0.1208650973866179e-2, -0.5395239384953e-5]; let y = x, t = x + 5.5; t -= (x + 0.5) * Math.log(t); let ser = 1.000000000190015; for (const c of g) ser += c / ++y; return -t + Math.log(2.5066282746310005 * ser / x); };
  const gammaP = (a, x) => {
    if (x <= 0) return 0;
    if (x < a + 1) { let ap = a, sum = 1 / a, del = sum; for (let n = 0; n < 500; n++) { del *= x / ++ap; sum += del; if (Math.abs(del) < Math.abs(sum) * 1e-12) break; } return sum * Math.exp(-x + a * Math.log(x) - lnG(a)); }
    let b = x + 1 - a, c = 1e300, d = 1 / b, h = d;
    for (let i = 1; i < 500; i++) { const an = -i * (i - a); b += 2; d = an * d + b; if (Math.abs(d) < 1e-300) d = 1e-300; c = b + an / c; if (Math.abs(c) < 1e-300) c = 1e-300; d = 1 / d; const del = d * c; h *= del; if (Math.abs(del - 1) < 1e-12) break; }
    return 1 - Math.exp(-x + a * Math.log(x) - lnG(a)) * h;
  };
  NV.chi2sf = (x, k) => Math.max(1e-16, 1 - gammaP(k / 2, x / 2));
  NV.normInv = p => {
    p = Math.min(1 - 1e-16, Math.max(1e-16, p));
    const a = [-3.969683028665376e1, 2.209460984245205e2, -2.759285104469687e2, 1.383577518672690e2, -3.066479806614716e1, 2.506628277459239],
      b = [-5.447609879822406e1, 1.615858368580409e2, -1.556989798598866e2, 6.680131188771972e1, -1.328068155288572e1],
      c = [-7.784894002430293e-3, -3.223964580411365e-1, -2.400758277161838, -2.549732539343734, 4.374664141464968, 2.938163982698783],
      d = [7.784695709041462e-3, 3.224671290700398e-1, 2.445134137142996, 3.754408661907416];
    const pl = 0.02425; let q, r;
    if (p < pl) { q = Math.sqrt(-2 * Math.log(p)); return (((((c[0] * q + c[1]) * q + c[2]) * q + c[3]) * q + c[4]) * q + c[5]) / ((((d[0] * q + d[1]) * q + d[2]) * q + d[3]) * q + 1); }
    if (p > 1 - pl) { q = Math.sqrt(-2 * Math.log(1 - p)); return -(((((c[0] * q + c[1]) * q + c[2]) * q + c[3]) * q + c[4]) * q + c[5]) / ((((d[0] * q + d[1]) * q + d[2]) * q + d[3]) * q + 1); }
    q = p - 0.5; r = q * q; return (((((a[0] * r + a[1]) * r + a[2]) * r + a[3]) * r + a[4]) * r + a[5]) * q / (((((b[0] * r + b[1]) * r + b[2]) * r + b[3]) * r + b[4]) * r + 1);
  };
  const invert = M => { // Gauss-Jordan con pivote parcial
    const n = M.length, A = M.map((r, i) => [...r, ...Array.from({ length: n }, (_, j) => +(i === j))]);
    for (let i = 0; i < n; i++) {
      let p = i; for (let r = i + 1; r < n; r++) if (Math.abs(A[r][i]) > Math.abs(A[p][i])) p = r;
      [A[i], A[p]] = [A[p], A[i]]; const v = A[i][i]; if (Math.abs(v) < 1e-12) return null;
      for (let j = 0; j < 2 * n; j++) A[i][j] /= v;
      for (let r = 0; r < n; r++) if (r !== i) { const f = A[r][i]; if (f) for (let j = 0; j < 2 * n; j++) A[r][j] -= f * A[i][j]; }
    }
    return A.map(r => r.slice(n));
  };
  const mad = a => { const m = median(a); return median(a.map(x => Math.abs(x - m))); };

  // Rasgos de fotograma que dependen de la línea base: mirada apartada y microgestos
  NV.frameEvents = function (face, base) {
    const fr = face.frames.filter(f => f.ok), bFr = fr.filter(f => f.t <= base), ref = bFr.length >= 10 ? bFr : fr;
    const gx0 = median(ref.map(f => f.gazeX).filter(v => v != null)), gy0 = median(ref.map(f => f.gazeY).filter(v => v != null));
    const dev = f => f.gazeX == null ? null : Math.abs(f.gazeX - gx0) + 0.5 * Math.abs(f.gazeY - gy0);
    const gThr = Math.max(0.04, pct(ref.map(dev).filter(v => v != null), 0.9) || 0);
    for (const f of fr) { const d = dev(f); f.away = d == null ? null : d > gThr; }
    const mo = ref.map(f => f.motion).filter(v => v != null), mMed = median(mo) || 0, mMad = Math.max(1e-4, 1.4826 * (mad(mo) || 0));
    const spikes = []; let run = [];
    const flush = () => { if (run.length && run[run.length - 1].t - run[0].t <= 0.5) spikes.push(run[0].t); run = []; };
    for (const f of face.frames) { if (f.ok && f.motion != null && f.motion > mMed + 5 * mMad) run.push(f); else flush(); }
    flush();
    return { spikes, gThr };
  };

  NV.measure = function ({ segs, duration, base = 20, face, audio, words }) {
    const wins = [];
    const ev = face ? NV.frameEvents(face, base) : null;
    const owner = (words || []).map(w => segs.findIndex(([a, b]) => w.t >= a - 0.5 && w.t < b));
    for (const [si, [t0, t1]] of segs.entries()) {
      const tc = (t0 + t1) / 2, v = {};
      if (face) {
        const all = face.frames.filter(f => f.t >= t0 && f.t < t1), ff = all.filter(f => f.ok);
        if (all.length && ff.length / all.length >= 0.4) {
          const a = Math.max(0, tc - 5), b = Math.min(duration, tc + 5);
          v.parpadeo = face.blinks.filter(t => t >= a && t < b).length / ((b - a) || 1) * 60;
          v.micro = ev.spikes.filter(t => t >= a && t < b).length / ((b - a) || 1) * 60;
          const g = ff.filter(f => f.away != null); if (g.length) v.mirada = g.filter(f => f.away).length / g.length * 100;
          const hd = ff.filter(f => f.head != null).map(f => f.head); if (hd.length) v.cabeza = median(hd);
          const mo = ff.filter(f => f.motion != null).map(f => f.motion); if (mo.length) v.gestos = median(mo);
          // control de calidad: los rasgos de expresión solo con la cara de frente (|giro| < 0,35)
          const fq = ff.filter(f => Math.abs(f.yaw) < 0.35 && Math.abs(f.roll) < 25);
          if (fq.length >= 2) { v.labios = median(fq.map(f => f.lipThick)); v.asimetria = median(fq.map(f => f.asym)); v.cejas = median(fq.map(f => f.browRaise)); v.ceno = median(fq.map(f => f.browGap)); }
        }
      }
      if (face) {
        const all = face.frames.filter(f => f.t >= t0 && f.t < t1), bf = all.filter(f => f.bok);
        if (all.length && bf.length / all.length >= 0.4) {
          const bm = bf.filter(f => f.bmove != null).map(f => f.bmove); if (bm.length) v.cuerpo = median(bm);
          const hm = bf.filter(f => f.hmove != null).map(f => f.hmove); if (hm.length >= 2) v.manos = median(hm);
          const nr = bf.filter(f => f.near != null); if (nr.length) v.automano = nr.filter(f => f.near).length / nr.length * 100;
          const sh = bf.filter(f => f.shRel != null).map(f => f.shRel); if (sh.length) v.hombros = median(sh);
        }
      }
      if (audio) {
        const h = audio.hop, i0 = Math.floor(t0 / h), i1 = Math.min(audio.times.length, Math.floor(t1 / h));
        const st = [], dbs = []; let sp = 0, n = 0;
        for (let j = i0; j < i1; j++) { n++; if (audio.speech[j]) { sp++; dbs.push(audio.db[j]); if (audio.f0[j]) st.push(12 * Math.log2(audio.f0[j] / 100)); } }
        if (st.length >= 8) { v.tono = median(st); const p10 = pct(st, 0.1), p90 = pct(st, 0.9); v.variacion = (p90 - p10) / 2.563; }
        if (dbs.length >= 5) v.volumen = median(dbs);
        const firstSp = audio.times[audio.speech.indexOf(1)] ?? 0, lastSp = audio.times[audio.speech.lastIndexOf(1)] ?? 0;
        if (n && tc >= firstSp && tc <= lastSp) v.pausas = (1 - sp / n) * 100;
        const spT = sp * h; if (spT >= 0.6) v.velocidad = audio.syl.filter(t => t >= t0 && t < t1).length / spT;
      }
      if (words && words.length) {
        const txt = words.filter((w, k) => owner[k] === si).map(w => w.text).join(' ');
        const c = NV.countLex(txt).counts; v.texto = c.evasivas + c.muletillas + c.sinceridad;
      }
      wins.push({ t0, t1, v, text: (words || []).filter((w, k) => owner[k] === si).map(w => w.text).join(' ') });
    }
    return wins;
  };

  // Línea base robusta: mediana y MAD escalada (1,4826), con suelo físico por indicador
  NV.robustStats = function (vals, ch) {
    const m = median(vals), s = Math.max(1.4826 * (mad(vals) || 0), 0.5 * (std(vals) || 0), ch.floor, Math.abs(m) * 0.05);
    return { m, s, n: vals.length };
  };

  // global = true: la referencia es el comportamiento habitual en todo el vídeo (mediana y MAD de todo)
  NV.score = function (wins, { base = 20, global = false }) {
    const stats = {}, inBase = w => global || w.t1 <= base + 1e-6;
    for (const ch of NV.CHANNELS) {
      const bv = wins.filter(w => inBase(w) && w.v[ch.id] != null).map(w => w.v[ch.id]);
      if (bv.length >= 3) stats[ch.id] = NV.robustStats(bv, ch);
    }
    // matriz de correlación de la línea base (Spearman sobre z robustos), con contracción hacia la identidad
    const ids = Object.keys(stats), bw = wins.filter(inBase);
    const Z = bw.map(w => ids.map(id => w.v[id] == null ? null : (w.v[id] - stats[id].m) / stats[id].s));
    const R = ids.map((_, i) => ids.map((_, j) => {
      if (i === j) return 1;
      const pr = Z.filter(r => r[i] != null && r[j] != null); if (pr.length < 5) return 0;
      const rank = a => { const o = a.map((v, k) => [v, k]).sort((x, y) => x[0] - y[0]), r = []; o.forEach(([, k], n) => { r[k] = n; }); return r; };
      const ri = rank(pr.map(r => r[i])), rj = rank(pr.map(r => r[j])), mi = mean(ri), mj = mean(rj);
      let num = 0, di = 0, dj = 0; for (let k = 0; k < pr.length; k++) { num += (ri[k] - mi) * (rj[k] - mj); di += (ri[k] - mi) ** 2; dj += (rj[k] - mj) ** 2; }
      return di && dj ? num / Math.sqrt(di * dj) : 0;
    }));
    const lambda = Math.min(0.9, Math.max(0.3, ids.length / (bw.length + ids.length)));
    return { stats, corr: { ids, R, lambda, n: bw.length } };
  };

  // Valora cada mensaje: z robusto ajustado por duración, línea base adaptativa, Mahalanobis + χ² y control FDR
  NV.judge = function (msgs, sc, { base = 20, thr = 2, W = 2, global = false }) {
    const stats = { ...sc.stats };
    const lat = msgs.filter(m => (global || m.t1 <= base + 0.5) && m.v.latencia != null).map(m => m.v.latencia);
    if (lat.length >= 3) stats.latencia = NV.robustStats(lat, NV.CHANNELS.find(c => c.id === 'latencia'));
    const avail = new Set(Object.keys(stats).map(id => NV.CHANNELS.find(c => c.id === id).mod));
    const { ids, R, lambda } = sc.corr;
    for (const m of msgs) {
      m.isBase = !global && m.t1 <= base + 0.5;
      const prev = msgs.filter(p => p !== m && !p.isBase && p.status === 'normal' && p.t1 <= m.t0 && p.t1 >= m.t0 - 30);
      const f = Math.max(0.6, Math.sqrt(W / Math.max(W, m.t1 - m.t0)));
      m.z = {};
      for (const [id, st] of Object.entries(stats)) {
        if (m.v[id] == null) continue;
        let c = st.m; const pv = prev.map(p => p.v[id]).filter(x => x != null);
        if (!global && !m.isBase && pv.length >= 3) c = 0.75 * st.m + 0.25 * median(pv); // deriva lenta (cansancio, relajación)
        m.z[id] = (m.v[id] - c) / (st.s * f);
      }
      // distancia de Mahalanobis sobre los indicadores disponibles
      const k = ids.filter(id => m.z[id] != null);
      if (k.length >= 2) {
        const idx = k.map(id => ids.indexOf(id));
        const Rs = idx.map(i => idx.map(j => (i === j ? 1 : (1 - lambda) * R[i][j])));
        const inv = invert(Rs), z = k.map(id => Math.max(-6, Math.min(6, m.z[id])));
        let d2 = 0; if (inv) for (let i = 0; i < k.length; i++) for (let j = 0; j < k.length; j++) d2 += z[i] * inv[i][j] * z[j]; else d2 = z.reduce((s, x) => s + x * x, 0);
        m.d2 = d2; m.df = k.length; m.p = NV.chi2sf(d2, k.length); m.sig = Math.max(0, NV.normInv(1 - m.p));
      } else { m.p = 1; m.sig = 0; m.df = k.length; }
      m.changes = Object.entries(m.z).filter(([, z]) => Math.abs(z) >= thr).sort((a, b) => Math.abs(b[1]) - Math.abs(a[1])).map(([id, z]) => ({ id, z }));
      m.status = m.isBase ? 'base' : m.changes.length >= 2 ? 'dev' : 'normal'; // provisional, para la línea base adaptativa
    }
    // Benjamini-Hochberg sobre los mensajes evaluados
    const ev = msgs.filter(m => !m.isBase).sort((a, b) => a.p - b.p), N = ev.length;
    let run = 1; for (let i = N - 1; i >= 0; i--) { run = Math.min(run, ev[i].p * N / (i + 1)); ev[i].q = run; }
    for (const m of msgs) {
      if (m.isBase) { m.status = 'base'; continue; }
      const mods = new Set(m.changes.map(c => NV.CHANNELS.find(x => x.id === c.id).mod));
      const multi = mods.size >= 2 || avail.size < 2;
      if (m.changes.length >= 3 && multi && m.q <= 0.2) m.status = 'alarma';
      else if (m.changes.length >= 2 || m.q <= 0.1) m.status = 'atencion';
      else m.status = 'normal';
    }
    return msgs;
  };

  // Latencia: silencio antes de cada mensaje (máx. 5 s)
  NV.addLatency = function (msgs) { for (let i = 1; i < msgs.length; i++) { const g = msgs[i].t0 - msgs[i - 1].t1; if (g > 0.05) msgs[i].v.latencia = Math.min(5, g); } return msgs; };

  if (typeof module !== 'undefined' && module.exports) module.exports = NV; else root.NV = NV;
})(typeof window !== 'undefined' ? window : globalThis);
