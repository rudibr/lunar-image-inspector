// Background worker: loads reference data + OpenCV (WebAssembly) and registers images.
const BUILD = '1.2.3';
const V = self.location.search || '';
importScripts('ephem.js' + V, 'register-core.js' + V);

let cv = null, ready = null;

async function decode(url, raw) {
  const blob = await (await fetch(url)).blob();
  const bmp = await createImageBitmap(blob, raw ? { colorSpaceConversion: 'none', premultiplyAlpha: 'none' } : {});
  const c = new OffscreenCanvas(bmp.width, bmp.height), g = c.getContext('2d', { willReadFrequently: true });
  g.drawImage(bmp, 0, 0);
  return { data: g.getImageData(0, 0, bmp.width, bmp.height).data, w: bmp.width, h: bmp.height };
}

let T0 = 0;
function init() {
  if (ready) return ready;
  T0 = performance.now();
  ready = (async () => {
    post({ type: 'status', msg: 'Loading lunar reference maps…' });
    const [alb, dem] = await Promise.all([decode('../data/albedo2k.jpg', false), decode('../data/dem_near.png', true)]);
    const A = new Float32Array(alb.w * alb.h);
    for (let i = 0; i < A.length; i++) A[i] = alb.data[4 * i] / 255;
    const H = new Float32Array(dem.w * dem.h);
    for (let i = 0; i < H.length; i++) H[i] = dem.data[4 * i] * 256 + dem.data[4 * i + 1] - 20000;
    RegCore.setData({ albedo: A, aW: alb.w, aH: alb.h, dem: H, dW: dem.w, dH: dem.h, dLon0: -112.5, dLon1: 112.5 });
    post({ type: 'status', msg: 'Loading image-analysis engine (WebAssembly)…' });
    importScripts('../lib/opencv.js' + V);
    let c = self.cv;
    if (c && typeof c.then === 'function') c = await c;
    else if (c && !c.Mat) await new Promise(r => (c.onRuntimeInitialized = r));
    cv = c;
    // sanity statistics of the decoded reference data (for the diagnostics report)
    let hmin = 1e9, hmax = -1e9, hs = 0, as = 0;
    for (let i = 0; i < H.length; i += 7) { const v = H[i]; if (v < hmin) hmin = v; if (v > hmax) hmax = v; hs += v; }
    for (let i = 0; i < A.length; i += 7) as += A[i];
    const tych = H[Math.floor((90 + 43.3) / 180 * dem.h) * dem.w + Math.floor((-11.22 + 112.5) / 225 * dem.w)];
    post({ type: 'ready', build: BUILD, info: { build: BUILD, dem: `${dem.w}x${dem.h}`, demMin: Math.round(hmin), demMax: Math.round(hmax), demMean: Math.round(hs / (H.length / 7)), demAtTycho: Math.round(tych),
      albedo: `${alb.w}x${alb.h}`, albMean: +(as / (A.length / 7)).toFixed(4), loadMs: Math.round(performance.now() - T0), opencv: !!(cv && cv.ORB) } });
  })().catch(e => { post({ type: 'fatal', msg: String(e && e.message || e) }); throw e; });
  return ready;
}

function post(m) { self.postMessage(m); }

// high-resolution maps for the fine alignment (loaded the first time they are needed)
let hiReady = null;
function loadHi(progress) {
  if (hiReady) return hiReady;
  progress && progress('Loading high-resolution maps for fine alignment (≈18 MB, first time only)…');
  hiReady = (async () => {
    const [alb, dem] = await Promise.all([decode('../data/albedo_hi.jpg' + V, false), decode('../data/dem_hi.png' + V, true)]);
    const A = new Uint8Array(alb.w * alb.h); for (let i = 0; i < A.length; i++) A[i] = alb.data[4 * i];
    const H = new Float32Array(dem.w * dem.h); for (let i = 0; i < H.length; i++) H[i] = dem.data[4 * i] * 256 + dem.data[4 * i + 1] - 20000;
    RegCore.setHiData({ alb: A, aW: alb.w, aH: alb.h, dem: H, dW: dem.w, dH: dem.h, lon0: -112.5, lon1: 112.5 });
    return true;
  })().catch(e => { hiReady = null; throw e; });
  return hiReady;
}
async function fine(m, res, progress) {
  try {
    await loadHi(progress);
    const t0 = performance.now();
    RegCore.fineAlign(cv, m.gray, m.w, m.h, res, res.sun, progress);
    res.fineMs = performance.now() - t0;
  } catch (e) { res.fineError = String(e && e.message || e); }
}

const queue = [];
let busy = false;
self.onmessage = async ev => {
  const m = ev.data;
  if (m.type === 'init') { init(); return; }
  if (m.type === 'register' || m.type === 'fine') { queue.push(m); pump(); }
};
async function pump() {
  if (busy) return; busy = true;
  while (queue.length) {
    const m = queue.shift();
    if (queue.some(q => q.id === m.id)) continue; // a newer request for the same image is waiting
    try {
      await init();
      const progress = msg => post({ type: 'progress', id: m.id, job: m.job, msg });
      if (m.type === 'fine') {
        // fine alignment starting from a placement made by hand (or an earlier run)
        const res = { ok: true, T: m.T, earth: m.earth, B: m.B, warp: m.warp, sun: m.sun, snap: true };
        await fine(m, res, progress);
        post({ type: 'result', id: m.id, job: m.job, res: { ...res, fineOnly: true } });
        continue;
      }
      try { await loadHi(progress); } catch (e) { /* placement still works with the standard maps */ }
      const eph = m.time != null ? Ephem.compute(new Date(m.time)) : null;
      const t0 = performance.now();
      const res = RegCore.register(cv, m.gray, m.w, m.h, eph, progress, m.hints);
      if (res.ok) await fine(m, res, progress);
      res.ms = performance.now() - t0;
      if (eph) res.eph = eph;
      post({ type: 'result', id: m.id, job: m.job, res });
    } catch (e) {
      post({ type: 'result', id: m.id, job: m.job, res: { ok: false, error: String(e && e.message || e) } });
    }
  }
  busy = false;
}
