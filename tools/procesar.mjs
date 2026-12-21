// Convierte puntos, audio y subtítulos en el resultado que carga la app (mismo motor: analysis.js)
import { readFileSync, writeFileSync, existsSync, readdirSync } from 'node:fs';
import { createRequire } from 'node:module';
const NV = createRequire(import.meta.url)('../analysis.js');
const [, , work, out, id] = process.argv;

const lines = readFileSync(`${work}/marcas.ndjson`, 'utf8').trim().split('\n');
const { w, h } = JSON.parse(lines[0]);
const frames = [];
for (const ln of lines.slice(1)) {
  const r = JSON.parse(ln);
  let f = { ok: false };
  if (r.f) { const lm = []; for (let k = 0; k < r.f.length; k += 2) lm.push({ x: r.f[k], y: r.f[k + 1] }); f = Object.assign(NV.faceFeatures(lm, w, h), { ok: true }); }
  f.t = r.t;
  if (r.p) { const pl = []; for (let k = 0; k < r.p.length; k += 3) pl.push({ x: r.p[k], y: r.p[k + 1], visibility: r.p[k + 2] }); const b = NV.bodyFeatures(pl, w, h); if (b) Object.assign(f, b); }
  frames.push(f);
}
const pf = NV.processFace(frames);
const KEEP = ['t', 'ok', 'ear', 'gazeX', 'gazeY', 'yaw', 'pitch', 'roll', 'mouthW', 'lipThick', 'mouthOpen', 'asym', 'browRaise', 'browGap', 'head', 'motion', 'bok', 'shRel', 'near', 'bmove', 'hmove'];
const rnd = v => typeof v === 'number' ? Math.round(v * 1e4) / 1e4 : v;
const slim = frames.map(f => { const o = {}; for (const k of KEEP) if (f[k] != null) o[k] = rnd(f[k]); return o; });

// audio: PCM float32 mono 16 kHz
let audio = null;
if (existsSync(`${work}/audio.raw`)) {
  const buf = readFileSync(`${work}/audio.raw`);
  const pcm = new Float32Array(buf.buffer, buf.byteOffset, Math.floor(buf.length / 4));
  if (pcm.length > 16000) {
    const a = await NV.analyzeAudio(pcm, 16000);
    const arr = (x, d = 2) => Array.from(x, v => Math.round(v * 10 ** d) / 10 ** d);
    audio = { times: arr(a.times, 3), db: arr(a.db, 1), f0: arr(a.f0, 1), speech: Array.from(a.speech), pauses: a.pauses, syl: arr(a.syl, 3), hop: a.hop, floor: a.floor, thr: a.thr, duration: a.duration, speechFrac: a.speechFrac };
  }
}

// subtítulos (automáticos o manuales) → líneas [m:ss] texto
let transcript = '';
const vtt = readdirSync(work).filter(n => n.endsWith('.vtt')).sort((a, b) => (a.includes('.es') ? -1 : 1) - (b.includes('.es') ? -1 : 1))[0];
if (vtt) {
  const fmt = t => Math.floor(t / 60) + ':' + String(Math.floor(t % 60)).padStart(2, '0');
  const cues = readFileSync(`${work}/${vtt}`, 'utf8').split(/\n\n+/);
  const outL = []; let prev = '';
  for (const c of cues) {
    const m = c.match(/(\d+):(\d+):(\d+)\.\d+ -->/); if (!m) continue;
    const t = +m[1] * 3600 + +m[2] * 60 + +m[3];
    const txt = c.split('\n').slice(1).map(s => s.replace(/<[^>]+>/g, '').trim()).filter(Boolean).pop() || '';
    if (txt && txt !== prev) { outL.push(`[${fmt(t)}] ${txt}`); prev = txt; }
  }
  transcript = outL.join('\n');
}
if (!transcript && existsSync(`${work}/transcripcion.txt`)) transcript = readFileSync(`${work}/transcripcion.txt`, 'utf8').trim();

const meta = existsSync(`${work}/meta.txt`) ? readFileSync(`${work}/meta.txt`, 'utf8').trim().split('|') : [];
const duration = Math.max(audio ? audio.duration : 0, frames.length ? frames[frames.length - 1].t : 0, +meta[2] || 0);
const result = { id, videoId: meta[0] || null, title: meta[1] || '', duration, w, h,
  face: { frames: slim, blinks: pf.blinks.map(rnd), open: pf.open, detected: pf.detected, body: pf.body }, audio, transcript };
writeFileSync(out, JSON.stringify(result));
console.log(`ok · ${frames.length} fotogramas · cara ${Math.round(pf.detected * 100)} % · cuerpo ${Math.round(pf.body * 100)} % · audio ${audio ? 'sí' : 'no'} · subtítulos ${transcript ? 'sí' : 'no'}`);
