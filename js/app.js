import * as THREE from 'three';
import { OrbitControls } from '../lib/OrbitControls.js';

const APP_VERSION = '1.2.2';
const BUILD = '1.2.2'; // must match js/worker.js – both files are always uploaded together
const RAD = Math.PI / 180, MOON_KM = 1737.4;
const $ = s => document.querySelector(s);

// ---------------------------------------------------------------- feature catalogue
const TYPES = {
  c: { name: 'Craters', color: '#ffd28a' },
  s: { name: 'Satellite craters', color: '#c9b896' },
  m: { name: 'Maria & lakes', color: '#8fd3ff' },
  n: { name: 'Mountains', color: '#9ee6b0' },
  r: { name: 'Rilles, valleys & ridges', color: '#d3a8ff' },
  o: { name: 'Other', color: '#ffadc6' },
};
const typeOn = { c: true, s: true, m: true, n: true, r: true, o: true };
let FEATS = [];        // {name, lat, lon, d, t, p:[x,y,z]}

function P(lat, lon) {
  const la = lat * RAD, lo = lon * RAD;
  return [Math.cos(la) * Math.sin(lo), Math.sin(la), Math.cos(la) * Math.cos(lo)];
}

// ---------------------------------------------------------------- three.js scene
const canvas = $('#gl');
const renderer = new THREE.WebGLRenderer({ canvas, antialias: true, alpha: true });
renderer.setPixelRatio(Math.min(devicePixelRatio, 2));
const scene = new THREE.Scene();
const camera = new THREE.PerspectiveCamera(32, 1, 0.001, 200);
camera.position.set(0, 0, 4);
const controls = new OrbitControls(camera, canvas);
controls.enablePan = false; controls.enableDamping = true; controls.dampingFactor = 0.08;
controls.minDistance = 1.015; controls.maxDistance = 9; controls.zoomSpeed = 1.1;

const moon = new THREE.Group(); scene.add(moon);
const view = { southUp: false, mirror: false };
const upVec = () => new THREE.Vector3(0, view.southUp ? -1 : 1, 0);
{ const orig = controls._rotateLeft.bind(controls); controls._rotateLeft = a => orig(view.mirror ? -a : a); }
function applyView() {
  camera.up.copy(upVec());
  controls._quat.setFromUnitVectors(camera.up, new THREE.Vector3(0, 1, 0)); controls._quatInverse = controls._quat.clone().invert();
  camera.lookAt(0, 0, 0); controls.update(); camera.updateMatrixWorld();
  updateProj(); dirty = true;
}
function updateProj() {
  camera.updateProjectionMatrix();
  if (view.mirror) {
    camera.updateMatrixWorld();
    const c = new THREE.Vector3(0, 0, 0).project(camera).x; // mirror about the sphere centre, not the window centre
    camera.projectionMatrix.premultiply(new THREE.Matrix4().set(-1, 0, 0, 2 * c, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1));
    camera.projectionMatrixInverse.copy(camera.projectionMatrix).invert();
  }
}

// Occluder: writes depth only, so the back of the wireframe is hidden but the background shows through
const occ = new THREE.Mesh(new THREE.SphereGeometry(0.996, 96, 64), new THREE.MeshBasicMaterial({ colorWrite: false, side: THREE.DoubleSide }));
occ.renderOrder = 0; moon.add(occ);

function gridLines(stepDeg, filter) {
  const pts = [];
  for (let lat = -90 + stepDeg; lat < 90; lat += stepDeg) {
    if (!filter(lat, 'lat')) continue;
    for (let lon = -180; lon < 180; lon += 2) pts.push(...P(lat, lon), ...P(lat, lon + 2));
  }
  for (let lon = -180; lon < 180; lon += stepDeg) {
    if (!filter(lon, 'lon')) continue;
    for (let lat = -90; lat < 90; lat += 2) pts.push(...P(lat, lon), ...P(lat + 2, lon));
  }
  const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.Float32BufferAttribute(pts, 3)); return g;
}
const minorG = gridLines(10, v => v % 30 !== 0), majorG = gridLines(30, v => v !== 0), axisG = gridLines(90, v => v === 0);
function lineMat(color, opacity, depthTest) {
  return new THREE.LineBasicMaterial({ color, transparent: true, opacity, depthTest, depthWrite: false });
}
const wire = new THREE.Group(); moon.add(wire);
for (const [g, c, o] of [[minorG, 0x6fb8ff, 0.22], [majorG, 0x7fd0ff, 0.5], [axisG, 0xffbf5e, 0.75]]) {
  const front = new THREE.LineSegments(g, lineMat(c, o, true)); front.renderOrder = 3; wire.add(front);
  const back = new THREE.LineSegments(g, lineMat(c, o * 0.16, false)); back.renderOrder = -1; wire.add(back);
}
// Rotation axis stubs at the poles
for (const sgn of [1, -1]) {
  const g = new THREE.BufferGeometry().setFromPoints([new THREE.Vector3(0, sgn * 1.0, 0), new THREE.Vector3(0, sgn * 1.075, 0)]);
  const ln = new THREE.Line(g, new THREE.LineBasicMaterial({ color: sgn > 0 ? 0xffbf5e : 0x7fd0ff, transparent: true, opacity: 0.95 }));
  ln.renderOrder = 4; moon.add(ln);
}
// Rim (limb) glow
const glowTex = (() => {
  const c = document.createElement('canvas'); c.width = c.height = 256; const g = c.getContext('2d');
  const gr = g.createRadialGradient(128, 128, 60, 128, 128, 128);
  gr.addColorStop(0, 'rgba(127,208,255,0)'); gr.addColorStop(0.72, 'rgba(127,208,255,0.10)'); gr.addColorStop(0.79, 'rgba(127,208,255,0.06)'); gr.addColorStop(1, 'rgba(127,208,255,0)');
  g.fillStyle = gr; g.fillRect(0, 0, 256, 256); return new THREE.CanvasTexture(c);
})();
const glow = new THREE.Sprite(new THREE.SpriteMaterial({ map: glowTex, depthWrite: false, transparent: true, blending: THREE.AdditiveBlending }));
glow.scale.set(2.78, 2.78, 1); glow.renderOrder = -2; scene.add(glow);
// Stars
{
  const n = 1400, pos = new Float32Array(n * 3);
  for (let i = 0; i < n; i++) { const v = new THREE.Vector3().randomDirection().multiplyScalar(60 + Math.random() * 40); pos.set([v.x, v.y, v.z], i * 3); }
  const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.BufferAttribute(pos, 3));
  scene.add(new THREE.Points(g, new THREE.PointsMaterial({ color: 0x9fb6d8, size: 1.3, sizeAttenuation: false, transparent: true, opacity: 0.55, depthWrite: false })));
}
// Optional reference map (LROC albedo with LOLA relief shading baked in)
const refOpacity = () => +$('#optRefOp').value / 100;
let refSphere = null;
let refLoading = false;
async function toggleRef(on) {
  if (on && !refSphere && !refLoading) {
    refLoading = true;
    const big = renderer.capabilities.maxTextureSize >= 8192;
    toast(`Loading the ${big ? '8K' : '4K'} reference map…`);
    let bmp;
    try { bmp = await createImageBitmap(await (await fetch(big ? 'data/refmap8k.jpg' : 'data/refmap4k.jpg')).blob()); }
    catch (e) { refLoading = false; toast('Could not load the reference map'); return; }
    const tex = new THREE.Texture(bmp); tex.colorSpace = THREE.NoColorSpace; tex.needsUpdate = true;
    tex.anisotropy = renderer.capabilities.getMaxAnisotropy(); tex.minFilter = THREE.LinearMipmapLinearFilter; tex.generateMipmaps = true;
    // SphereGeometry u=0 at lon -180 (x=-?) ; we map with a custom shader to be explicit
    refSphere = new THREE.Mesh(new THREE.SphereGeometry(0.998, 128, 96), new THREE.ShaderMaterial({
      uniforms: { map: { value: tex }, op: { value: refOpacity() } }, transparent: true, depthWrite: false, side: THREE.DoubleSide,
      vertexShader: 'varying vec3 vP; void main(){ vP=position; gl_Position=projectionMatrix*modelViewMatrix*vec4(position,1.0); }',
      fragmentShader: `uniform sampler2D map; uniform float op; varying vec3 vP;
        void main(){ vec3 p=normalize(vP); float lat=asin(clamp(p.y,-1.,1.)); float lon=atan(p.x,p.z);
          vec2 uv=vec2(lon/6.2831853+0.5, 0.5-lat/3.1415927); /* ImageBitmap textures ignore flipY: row 0 = north */ vec3 c=texture2D(map,uv).rgb; gl_FragColor=vec4(c, op); }`
    }));
    refSphere.renderOrder = 1; moon.add(refSphere); refLoading = false;
    on = $('#optRef').checked;
  }
  if (refSphere) { refSphere.visible = on; refSphere.material.uniforms.op.value = refOpacity(); }
  dirty = true;
}

// ---------------------------------------------------------------- layout & fitting
const PANEL_GAP = 28;
let fitDist = 4, panelOffset = 0;
function panelWidth() { return innerWidth > 900 && !$('#panel').classList.contains('collapsed') ? $('#panel').offsetWidth + PANEL_GAP : 0; }
function resize() {
  const w = innerWidth, h = innerHeight;
  // set the CSS size too: on phones 100vh is taller than the visible area (address bar), which stretched the globe into an oval
  renderer.setSize(w, h, true);
  const lc = $('#labels'); lc.width = w * devicePixelRatio; lc.height = h * devicePixelRatio; lc.style.width = w + 'px'; lc.style.height = h + 'px';
  camera.aspect = w / h;
  const pw = panelWidth(); panelOffset = pw / 2;
  // phones: the globe sits between the buttons at the top and the panel bar at the bottom
  const mob = innerWidth <= 900, top = mob ? 170 : 0, bot = mob ? 96 : 0;
  camera.setViewOffset(w, h, pw / 2, (bot - top) / 2, w, h);
  updateProj();
  // largest sphere that fits the free area
  const availW = w - pw, availH = h - top - bot;
  const Rpx = 0.47 * Math.min(availW, availH);
  const k = Rpx * 2 * Math.tan(camera.fov * RAD / 2) / h;
  const newFit = Math.sqrt(1 + 1 / (k * k));
  if (Math.abs(camera.position.length() - fitDist) < 1e-3 || !layers.length) camera.position.setLength(newFit);
  fitDist = newFit; controls.maxDistance = Math.max(9, fitDist * 2);
  placeDropHint(); dirty = true;
}
function sphereScreen() {
  // centre and radius (CSS px) of the sphere silhouette
  const c = new THREE.Vector3(0, 0, 0).project(camera);
  const d = camera.position.length(), ang = Math.asin(Math.min(1, 1 / d));
  const r = Math.tan(ang) / Math.tan(camera.fov * RAD / 2) * innerHeight / 2;
  return { x: (c.x + 1) / 2 * innerWidth, y: (1 - c.y) / 2 * innerHeight, r };
}
function placeDropHint() {
  const s = sphereScreen(), el = $('#dropHint'), r = Math.min(s.r, 2000);
  Object.assign(el.style, { left: s.x - r + 'px', top: s.y - r + 'px', width: 2 * r + 'px', height: 2 * r + 'px' });
  // get out of the way while the user explores the globe up close
  el.classList.toggle('zoomed', camera.position.length() < fitDist * 0.85);
}
addEventListener('resize', resize);
if (window.visualViewport) visualViewport.addEventListener('resize', () => { if (innerWidth !== Math.round(renderer.domElement.clientWidth) || innerHeight !== Math.round(renderer.domElement.clientHeight)) resize(); });
addEventListener('orientationchange', () => setTimeout(resize, 250));

// keep rotation speed proportional to altitude
controls.addEventListener('change', () => {
  const alt = camera.position.length() - 1;
  controls.rotateSpeed = Math.max(0.015, Math.min(1, alt / (fitDist - 1)));
  dirty = true;
});

// ---------------------------------------------------------------- image layers
const layers = [];
let nextId = 1;
// A small pool of background workers, so several images are analysed in parallel.
const POOL = 2; // two analyses at a time (plus one extra slot for quick, time-stamped images)
const workers = [], jobs = [];
let engineReady = false, engineFailed = false, engineInfo = null;
function makeWorker() {
  let w;
  try { w = new Worker('js/worker.js?v=' + BUILD); }
  catch (e) { engineFailed = true; setEngine('Could not start the analysis engine: ' + (e.message || e), 'err'); return null; }
  const W = { w, job: null, last: performance.now() };
  w.onmessage = ev => { W.last = performance.now(); onWorkerMsg(W, ev.data); };
  w.onerror = e => {
    e.preventDefault && e.preventDefault();
    setEngine('Analysis engine error: ' + (e.message || 'the background worker could not run'), 'err');
    if (W.job) { const L = layers.find(l => l.id === W.job.id); W.job = null; if (L) onResult(L.id, { ok: false, error: 'analysis engine failed' }, L.job); }
    workers.splice(workers.indexOf(W), 1); pump();
  };
  w.postMessage({ type: 'init' });
  workers.push(W); return W;
}
function onWorkerMsg(W, m) {
  if (m.type === 'status') { if (!engineReady) setEngine(m.msg, ''); }
  else if (m.type === 'ready' && m.build !== BUILD) {
    engineFailed = true;
    setEngine(`Files out of date: the page is version ${BUILD} but js/worker.js is ${m.build || 'an older version'}. Upload ALL files again and reload with Ctrl+F5.`, 'err');
  }
  else if (m.type === 'ready') { engineReady = true; engineInfo = m.info || engineInfo; setEngine(`Analysis engine ready (${POOL} parallel)`, 'ready'); }
  else if (m.type === 'fatal') { engineFailed = true; setEngine('Engine failed to load: ' + m.msg, 'err'); }
  else if (m.type === 'progress') { const L = layers.find(l => l.id === m.id); if (L && L.job === m.job) { L.lastMsg = m.msg; showProgress(L); } }
  else if (m.type === 'result') {
    W.job = null;
    const L = layers.find(l => l.id === m.id); if (L && L.job === m.job) { L.t0 = null; onResult(m.id, m.res); }
    pump();
  }
}
function pump() {
  while (jobs.length) {
    let W = workers.find(x => !x.job);
    // images with a known time are quick (seconds), so they go before the slow lighting searches
    let k = jobs.findIndex(x => x.time != null || x.type === 'fine'); if (k < 0) k = 0;
    if (!W && workers.length < POOL) W = makeWorker();
    // never let a quick, time-stamped image wait behind slow searches: open one extra slot for it
    if (!W && (jobs[k].time != null || jobs[k].type === 'fine') && workers.length < POOL + 1 && workers.every(x => x.job && x.job.time == null)) W = makeWorker();
    if (!W) break;
    const j = jobs.splice(k, 1)[0], L = layers.find(l => l.id === j.id);
    if (!L || L.job !== j.job) continue;
    W.job = j; W.last = performance.now(); L.t0 = performance.now(); L.lastMsg = 'Placing on the globe…';
    const gray = L.gray.slice();
    W.w.postMessage({ ...j, gray }, [gray.buffer]); showProgress(L);
  }
  jobs.sort((a, b) => (a.time == null && a.type !== 'fine') - (b.time == null && b.type !== 'fine'));
  jobs.forEach((j, i) => { const L = layers.find(l => l.id === j.id); if (L) setStatus(L, i ? `Waiting – ${i} image${i > 1 ? 's' : ''} ahead` : 'Waiting for a free analysis slot…', 'busy'); });
}
function showProgress(L) {
  const sec = L.t0 ? Math.round((performance.now() - L.t0) / 1000) : 0;
  setStatus(L, `${L.lastMsg}${sec >= 2 ? ` · ${sec} s` : ''}`, 'busy');
}
function killWorker(W) { try { W.w.terminate(); } catch (e) { /* ignore */ } const i = workers.indexOf(W); if (i >= 0) workers.splice(i, 1); }
// Watchdog: a worker that stops talking (e.g. ran out of memory) is replaced; its image is retried once.
setInterval(() => {
  for (const L of layers) if (L.t0) showProgress(L);
  for (const W of [...workers]) {
    if (!W.job || performance.now() - W.last < 90000) continue;
    const j = W.job; killWorker(W);
    const L = layers.find(l => l.id === j.id);
    if (L && L.job === j.job) {
      j.tries = (j.tries || 0) + 1;
      if (j.tries < 2) { L.t0 = null; jobs.unshift(j); }
      else onResult(L.id, { ok: false, error: 'the analysis stopped responding' });
    }
  }
  pump();
}, 1000);
function runFine(L) {
  if (!L.placed) { toast('Place the image first'); return; }
  const sun = L.time != null ? window.Ephem.compute(new Date(L.time)).sun : L.sun;
  if (!sun) { toast('Enter the observation time (UTC) first – the fine alignment needs to know how the Moon was lit'); return; }
  L.job = (L.job || 0) + 1; L.t0 = null;
  for (let i = jobs.length - 1; i >= 0; i--) if (jobs[i].id === L.id) jobs.splice(i, 1);
  jobs.push({ type: 'fine', id: L.id, job: L.job, w: L.gw, h: L.gh, T: L.T.slice(), earth: L.earth, B: { a: [...L.B.a], u: [...L.B.u], e: [...L.B.e] }, warp: L.warp, sun });
  pump();
}
function stopJob(L) {
  for (let i = jobs.length - 1; i >= 0; i--) if (jobs[i].id === L.id) jobs.splice(i, 1);
  for (const W of [...workers]) if (W.job && W.job.id === L.id) killWorker(W);
  L.job = (L.job || 0) + 1; L.t0 = null;
  setStatus(L, 'Stopped – place it by hand, or enter the time and re-run', 'bad');
  pump();
}
function setEngine(msg, cls) { $('#engineMsg').textContent = msg; $('#engine').className = cls; }
if (location.protocol === 'file:') setEngine('Opened as a local file – automatic placement needs a web server (see README.txt). Manual placement still works.', 'err');
else makeWorker();

const vert = 'varying vec3 vP; void main(){ vP=position; gl_Position=projectionMatrix*modelViewMatrix*vec4(position,1.0); }';
const frag = `
uniform sampler2D map; uniform vec3 ax; uniform vec3 ux; uniform vec3 ex; uniform mat3 Ti; uniform float opacity; uniform float gain; uniform sampler2D mask;
uniform sampler2D warp; uniform vec2 warpScale; uniform float warpOn;
varying vec3 vP;
void main(){
  vec3 p = normalize(vP);
  float Z = dot(p, ex); if (Z < 0.0) discard;
  vec3 q = Ti * vec3(dot(p, ax), dot(p, ux), 1.0);
  vec2 uv = q.xy;
  // fine correction from the residual mesh (offsets stored as 0..1 around 0.5, scaled to uv units)
  if (warpOn > 0.5) uv += (texture2D(warp, clamp(uv, 0.0, 1.0)).rg - 0.5) * 2.0 * warpScale;
  if (uv.x < 0.0 || uv.x > 1.0 || uv.y < 0.0 || uv.y > 1.0) discard;
  vec4 c = texture2D(map, vec2(uv.x, 1.0 - uv.y));
  float m = texture2D(mask, vec2(uv.x, 1.0 - uv.y)).r;
  float l = max(c.r, max(c.g, c.b));
  c.rgb = min(vec3(1.0), c.rgb * gain);
  float edge = smoothstep(0.0, 0.012, min(min(uv.x, 1.0 - uv.x), min(uv.y, 1.0 - uv.y)));
  float a = max(smoothstep(0.03, 0.09, l), smoothstep(0.2, 0.8, m)) * edge * opacity * smoothstep(0.0, 0.06, Z);
  if (a < 0.003) discard;
  gl_FragColor = vec4(c.rgb, a);
}`;

function basis(earth) {
  const e = P(earth.lat, earth.lon), n = [0, 1, 0];
  let a = [n[1] * e[2] - n[2] * e[1], n[2] * e[0] - n[0] * e[2], n[0] * e[1] - n[1] * e[0]];
  const l = Math.hypot(...a); a = a.map(v => v / l);
  const u = [e[1] * a[2] - e[2] * a[1], e[2] * a[0] - e[0] * a[2], e[0] * a[1] - e[1] * a[0]];
  return { a, u, e };
}
function invT(T) { // 2x3 (gray px -> disc)  ->  2x3 (disc -> gray px)
  const [a, b, c, d, e, f] = T, det = a * e - b * d;
  const ia = e / det, ib = -b / det, id = -d / det, ie = a / det;
  return [ia, ib, -(ia * c + ib * f), id, ie, -(id * c + ie * f)];
}

async function addFiles(files) {
  for (const f of files) {
    if (!f.type.startsWith('image/') && !/\.(jpe?g|png|webp|gif|bmp|tiff?|fits?|fts)$/i.test(f.name)) { toast(`${f.name} is not an image`); continue; }
    try { await addImage(f); } catch (e) { console.error(e); toast(`Could not read ${f.name} (${e.message || e})`); }
  }
}

async function addImage(file) {
  let bmp, meta = null;
  if (window.Formats && Formats.isFITS(file)) { toast(`Reading FITS file ${file.name}…`); meta = await Formats.decodeFITS(file); bmp = meta.canvas; }
  else if (window.Formats && Formats.isTIFF(file)) {
    try { bmp = await createImageBitmap(file); } // Safari can decode TIFF itself
    catch (e) { toast(`Reading TIFF file ${file.name}…`); meta = await Formats.decodeTIFF(file); bmp = meta.canvas; }
  }
  else bmp = await createImageBitmap(file);
  if (meta && meta.note) toast(`${file.name}: ${meta.note}`);
  const id = nextId++;
  const W = bmp.width, H = bmp.height;
  // texture (≤ 4096) and analysis gray (≤ 2400)
  const ts = Math.min(1, 4096 / Math.max(W, H)), tw = Math.round(W * ts), th = Math.round(H * ts);
  const tc = document.createElement('canvas'); tc.width = tw; tc.height = th; tc.getContext('2d', { willReadFrequently: true }).drawImage(bmp, 0, 0, tw, th);
  const gs = Math.min(1, 2400 / Math.max(W, H)), gw = Math.round(W * gs), gh = Math.round(H * gs);
  const gc = document.createElement('canvas'); gc.width = gw; gc.height = gh;
  const gctx = gc.getContext('2d', { willReadFrequently: true }); gctx.drawImage(bmp, 0, 0, gw, gh);
  const rgba = gctx.getImageData(0, 0, gw, gh).data, gray = new Uint8Array(gw * gh);
  for (let i = 0; i < gray.length; i++) gray[i] = (rgba[4 * i] * 0.299 + rgba[4 * i + 1] * 0.587 + rgba[4 * i + 2] * 0.114) | 0;
  const mask = contentMask(gray, gw, gh);
  const hist = Uint8Array.from(gray.filter((_, i) => !(i % 7))).sort(), p995 = hist[Math.floor(hist.length * 0.995)] || 255;
  const gain = Math.max(1, Math.min(2.6, 235 / Math.max(40, p995)));
  const thumb = document.createElement('canvas'); const s = 124 / Math.min(W, H);
  thumb.width = 124; thumb.height = 124; thumb.getContext('2d').drawImage(bmp, (124 - W * s) / 2, (124 - H * s) / 2, W * s, H * s);
  bmp.close && bmp.close();

  const tinfo = meta && meta.time != null ? { time: meta.time, src: meta.timeSrc } : await guessTime(file, tc);
  const L = { id, name: file.name, W, H, gw, gh, gray, mask, texCanvas: tc, gain, thumb: thumb.toDataURL('image/jpeg', 0.8), time: tinfo.time, timeSrc: tinfo.src,
    opacity: 1, visible: true, placed: false, covered: null, mesh: null };
  layers.push(L);
  $('#dropHint').classList.add('hidden');
  buildLayerUI(L);
  runRegistration(L);
}

function runRegistration(L) {
  setStatus(L, 'Placing on the globe…', 'busy');
  L.el.querySelector('.detail').innerHTML = L.time == null ? '<span class="warn">No date found in the file – searching all lighting angles (can take a minute). Enter the date &amp; time in UTC below for a faster, more reliable result.</span>' : '';
  L.job = (L.job || 0) + 1; L.t0 = null;
  for (let i = jobs.length - 1; i >= 0; i--) if (jobs[i].id === L.id) jobs.splice(i, 1);
  if (location.protocol === 'file:') { onResult(L.id, { ok: false, error: 'automatic placement needs the page to be served by a web server' }); return; }
  // lighting of other placed images (same night?) is tried first when this image has no time
  const hints = L.time == null ? layers.filter(o => o !== L && o.placed && o.sun && o.earth).map(o => ({ sun: o.sun, earth: o.earth })) : [];
  jobs.push({ type: 'register', id: L.id, job: L.job, w: L.gw, h: L.gh, time: L.time, hints });
  pump();
}

function onResult(id, res) {
  const L = layers.find(l => l.id === id); if (!L) return;
  L.t0 = null; L.runs = (L.runs || 0) + 1;
  if (res.fineOnly) {
    L.lastFine = res;
    const used = res.fine ? res.fine.reduce((a, s) => Math.max(a, s.used || 0), 0) : 0;
    if (res.fineError || !used) { setStatus(L, 'Fine alignment found too few matching details – placement unchanged', 'bad'); refreshLayer(L); return; }
    L.T = res.T; L.warp = res.warp; L.handAdjusted = true; refreshLayer(L);
    setStatus(L, `Snapped to fit – ${used} matched spots · ${L.covered.length} named features`, 'ok');
    return;
  }
  L.lastRes = res;
  if (res.sun) L.sun = res.sun;
  if (!res.ok) {
    setStatus(L, res.error ? 'Error: ' + res.error : 'Could not place automatically', 'bad');
    L.el.querySelector('.detail').innerHTML = 'Place it yourself: use the <b>move</b> button to drag, rotate and resize it on the globe, or the <b>pin</b> button to click 3 known craters.';
    toast(`${L.name}: automatic placement failed – try manual alignment`);
    return;
  }
  L.method = res.method;
  // images without a time that failed earlier get another chance with this image's lighting
  setTimeout(() => {
    for (const o of layers) if (o !== L && !o.placed && o.time == null && o.lastRes && !o.lastRes.ok && !o.t0 && !jobs.some(j => j.id === o.id) && (o.hintTries || 0) < 2) {
      o.hintTries = (o.hintTries || 0) + 1; toast(`Retrying ${o.name} with the lighting of ${L.name}`); runRegistration(o);
    }
  }, 50);
  applyPlacement(L, res.T, res.earth, res.mirror, `${res.inliers} matched features${res.libFit ? ` · libration ${res.libFit.lat.toFixed(1)}°, ${res.libFit.lon.toFixed(1)}°` : ''}${res.fine && res.fine.some(s => s.used >= 6) ? ` · fine-aligned (${Math.max(...res.fine.map(s => s.used || 0))} spots)` : res.warp ? ' · mesh-corrected' : ''} · ${(res.ms / 1000).toFixed(1)} s`, null, res.warp);
  focusLayer(L);
}

function applyPlacement(L, T, earth, mirror, note, B, warp) {
  L.T = T; L.earth = earth; L.mirror = mirror; L.placed = true; L.note = note;
  L.warp = warp || null;
  L.B = B ? { a: [...B.a], u: [...B.u], e: [...B.e] } : basis(earth);
  if (!L.manual && !L.handAdjusted) L.auto = { T: T.slice(), B: { a: [...L.B.a], u: [...L.B.u], e: [...L.B.e] }, earth, mirror, note, warp: L.warp };
  ensureMesh(L); refreshLayer(L);
}
// residual mesh: offsets (gray px) on a coarse grid over the image
function warpAt(L, x, y) {
  const W = L.warp; if (!W) return [0, 0];
  const cw = L.gw / (W.w - 1), ch = L.gh / (W.h - 1);
  const fx = Math.max(0, Math.min(W.w - 1.001, x / cw)), fy = Math.max(0, Math.min(W.h - 1.001, y / ch)), i = fx | 0, j = fy | 0, u = fx - i, v = fy - j;
  const g = (ii, jj, c) => W.data[2 * (jj * W.w + ii) + c];
  return [0, 1].map(c => (g(i, j, c) * (1 - u) + g(i + 1, j, c) * u) * (1 - v) + (g(i, j + 1, c) * (1 - u) + g(i + 1, j + 1, c) * u) * v);
}
function setWarpUniforms(L) {
  const u = L.mesh.material.uniforms, W = L.warp;
  if (!W) { u.warpOn.value = 0; return; }
  let mx = 1e-6, my = 1e-6;
  for (let k = 0; k < W.w * W.h; k++) { mx = Math.max(mx, Math.abs(W.data[2 * k]) / L.gw); my = Math.max(my, Math.abs(W.data[2 * k + 1]) / L.gh); }
  const d = new Uint8Array(W.w * W.h * 4);
  for (let k = 0; k < W.w * W.h; k++) {
    d[4 * k] = Math.round(127.5 + 127.5 * (W.data[2 * k] / L.gw) / mx);
    d[4 * k + 1] = Math.round(127.5 + 127.5 * (W.data[2 * k + 1] / L.gh) / my); d[4 * k + 3] = 255;
  }
  if (u.warp.value) u.warp.value.dispose();
  const t = new THREE.DataTexture(d, W.w, W.h, THREE.RGBAFormat); t.magFilter = t.minFilter = THREE.LinearFilter; t.needsUpdate = true;
  u.warp.value = t; u.warpScale.value.set(mx, my); u.warpOn.value = 1;
}
function ensureMesh(L) {
  if (!L.mesh) {
    const tex = new THREE.CanvasTexture(L.texCanvas); tex.colorSpace = THREE.NoColorSpace; tex.anisotropy = 8;
    tex.minFilter = THREE.LinearMipmapLinearFilter;
    const mat = new THREE.ShaderMaterial({ vertexShader: vert, fragmentShader: frag, transparent: true, depthWrite: false, side: THREE.DoubleSide,
      uniforms: { map: { value: tex }, ax: { value: new THREE.Vector3() }, ux: { value: new THREE.Vector3() }, ex: { value: new THREE.Vector3() }, Ti: { value: new THREE.Matrix3() }, opacity: { value: L.opacity }, gain: { value: L.gain }, mask: { value: maskTexture(L.mask) }, warp: { value: null }, warpScale: { value: new THREE.Vector2(0, 0) }, warpOn: { value: 0 } } });
    L.mesh = new THREE.Mesh(new THREE.SphereGeometry(1.0005 + 0.0004 * (L.id % 20), 256, 160), mat);
    L.mesh.renderOrder = 2 + L.id * 0.001; moon.add(L.mesh);
  }
}
// (re)apply uniforms, coverage and the summary text after any change of L.T / L.B
function refreshLayer(L) {
  const T = L.T, B = L.B, Ti = invT(T);
  const m = new THREE.Matrix3().set(Ti[0] / L.gw, Ti[1] / L.gw, Ti[2] / L.gw, Ti[3] / L.gh, Ti[4] / L.gh, Ti[5] / L.gh, 0, 0, 1);
  const u = L.mesh.material.uniforms;
  setWarpUniforms(L);
  u.ax.value.set(...B.a); u.ux.value.set(...B.u); u.ex.value.set(...B.e); u.Ti.value.copy(m);
  L.mesh.visible = L.visible;
  const kmPerPx = Math.sqrt(Math.abs(T[0] * T[4] - T[1] * T[3])) * MOON_KM * (L.gw / L.W);
  const c = imgToSphere(L, L.gw / 2, L.gh / 2), cv = new THREE.Vector3(...c);
  const nTan = new THREE.Vector3(0, 1, 0).addScaledVector(cv, -cv.y).normalize();
  const c2 = cv.clone().addScaledVector(nTan, 0.002).normalize();
  const i1 = sphereToImg(L, c), i2 = sphereToImg(L, [c2.x, c2.y, c2.z]);
  let rot = i1 && i2 ? Math.atan2(i2[0] - i1[0], -(i2[1] - i1[1])) / RAD : 0;
  rot = Math.round(((rot % 360) + 360) % 360 * 10) / 10;
  L.kmPerPx = kmPerPx;
  computeCoverage(L);
  const how = L.handAdjusted ? ' (adjusted by hand)' : L.manual ? ' manually' : '';
  setStatus(L, `Placed${how} – ${L.covered.length} named features`, 'ok');
  L.el.querySelector('.detail').innerHTML =
    `${L.mirror ? 'Mirrored' : 'Not mirrored'} · north ${rot}° from up<br>${kmPerPx < 10 ? kmPerPx.toFixed(2) : kmPerPx.toFixed(1)} km/px · ${L.handAdjusted ? 'moved / rotated / resized on the globe' : L.note}`;
  dirty = true; updateLabelCount();
}
function imgToSphere(L, x, y) {
  const T = L.T, B = L.B;
  if (L.warp) { const o = warpAt(L, x, y); x -= o[0]; y -= o[1]; }
  let X = T[0] * x + T[1] * y + T[2], Y = T[3] * x + T[4] * y + T[5];
  const r = Math.hypot(X, Y); if (r > 0.999) { X *= 0.999 / r; Y *= 0.999 / r; }
  const Z = Math.sqrt(Math.max(0, 1 - X * X - Y * Y));
  return [0, 1, 2].map(i => X * B.a[i] + Y * B.u[i] + Z * B.e[i]);
}
function sphereToImg(L, p) {
  const B = L.B, Ti = invT(L.T);
  const Z = p[0] * B.e[0] + p[1] * B.e[1] + p[2] * B.e[2]; if (Z < 0) return null;
  const X = p[0] * B.a[0] + p[1] * B.a[1] + p[2] * B.a[2], Y = p[0] * B.u[0] + p[1] * B.u[1] + p[2] * B.u[2];
  let x = Ti[0] * X + Ti[1] * Y + Ti[2], y = Ti[3] * X + Ti[4] * Y + Ti[5];
  if (L.warp) { const o = warpAt(L, x, y); x += o[0]; y += o[1]; }
  return [x, y];
}

function maskTexture(M) {
  // soft-edged mask: two box-blur passes over the binary mask
  let f = Float32Array.from(M.data);
  for (let pass = 0; pass < 2; pass++) {
    const o = new Float32Array(f.length);
    for (let y = 0; y < M.h; y++) for (let x = 0; x < M.w; x++) {
      let s = 0, n = 0;
      for (let dy = -2; dy <= 2; dy++) for (let dx = -2; dx <= 2; dx++) {
        const xx = x + dx, yy = y + dy; if (xx < 0 || yy < 0 || xx >= M.w || yy >= M.h) continue; s += f[yy * M.w + xx]; n++;
      }
      o[y * M.w + x] = s / n;
    }
    f = o;
  }
  const d = new Uint8Array(M.w * M.h * 4);
  for (let i = 0; i < M.w * M.h; i++) { const v = Math.round(f[i] * 255); d[4 * i] = d[4 * i + 1] = d[4 * i + 2] = v; d[4 * i + 3] = 255; }
  const t = new THREE.DataTexture(d, M.w, M.h, THREE.RGBAFormat); t.flipY = true; t.magFilter = THREE.LinearFilter; t.minFilter = THREE.LinearFilter; t.needsUpdate = true; return t;
}
function contentMask(gray, w, h) {
  // low-res mask of "where the image shows lit Moon" (dilated so shadowed crater floors next to lit rims count)
  const s = 192 / Math.max(w, h), mw = Math.max(4, Math.round(w * s)), mh = Math.max(4, Math.round(h * s));
  const small = new Float32Array(mw * mh);
  for (let y = 0; y < mh; y++) for (let x = 0; x < mw; x++) {
    const sx = Math.min(w - 1, Math.floor((x + 0.5) / s)), sy = Math.min(h - 1, Math.floor((y + 0.5) / s));
    small[y * mw + x] = gray[sy * w + sx];
  }
  const sorted = Float32Array.from(small).sort(), hi = sorted[Math.floor(sorted.length * 0.99)] || 255;
  const thr = Math.max(14, hi * 0.16), bright = new Uint8Array(mw * mh);
  for (let i = 0; i < bright.length; i++) bright[i] = small[i] > thr ? 1 : 0;
  const R = 3, out = new Uint8Array(mw * mh);
  for (let y = 0; y < mh; y++) for (let x = 0; x < mw; x++) {
    let v = 0;
    for (let dy = -R; dy <= R && !v; dy++) for (let dx = -R; dx <= R; dx++) {
      const xx = x + dx, yy = y + dy;
      if (xx >= 0 && yy >= 0 && xx < mw && yy < mh && bright[yy * mw + xx]) { v = 1; break; }
    }
    out[y * mw + x] = v;
  }
  return { data: out, w: mw, h: mh };
}

function computeCoverage(L) {
  const B = L.B, Ti = invT(L.T), cov = [];
  for (let i = 0; i < FEATS.length; i++) {
    const f = FEATS[i], p = f.p;
    const Z = p[0] * B.e[0] + p[1] * B.e[1] + p[2] * B.e[2]; if (Z < 0.01) continue;
    const X = p[0] * B.a[0] + p[1] * B.a[1] + p[2] * B.a[2], Y = p[0] * B.u[0] + p[1] * B.u[1] + p[2] * B.u[2];
    let x = Ti[0] * X + Ti[1] * Y + Ti[2], y = Ti[3] * X + Ti[4] * Y + Ti[5];
    if (L.warp) { const o = warpAt(L, x, y); x += o[0]; y += o[1]; }
    if (x < 0 || y < 0 || x >= L.gw || y >= L.gh) continue;
    const mx = Math.floor(x / L.gw * L.mask.w), my = Math.floor(y / L.gh * L.mask.h);
    if (!L.mask.data[my * L.mask.w + mx]) continue;
    cov.push(i);
  }
  L.covered = cov;
}

function focusLayer(L) {
  if (!L.placed) return;
  const T = L.T;
  const dir = new THREE.Vector3(...imgToSphere(L, L.gw / 2, L.gh / 2)).normalize();
  // footprint radius (radians) -> distance
  const half = Math.min(1.1, Math.hypot(L.gw, L.gh) / 2 * Math.sqrt(Math.abs(T[0] * T[4] - T[1] * T[3])));
  let dist = half >= 0.9 ? fitDist : 1 + half / Math.tan(camera.fov * RAD / 2) * 0.62;
  dist = Math.min(fitDist, Math.max(1.06, dist));
  // keep lunar north up on screen while flying
  flyTo(dir, dist);
}
let fly = null;
function flyTo(dir, dist) {
  const from = camera.position.clone(), fromLen = from.length();
  fly = { t0: performance.now(), dur: 1300, from: from.normalize(), to: dir.clone().normalize(), d0: fromLen, d1: dist };
}
function stepFly(now) {
  if (!fly) return;
  let t = Math.min(1, (now - fly.t0) / fly.dur); const e = t < 0.5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2;
  const q = new THREE.Quaternion().setFromUnitVectors(fly.from, fly.to), qi = new THREE.Quaternion().slerp(q, e);
  const d = fly.d0 + (fly.d1 - fly.d0) * e;
  camera.position.copy(fly.from).applyQuaternion(qi).multiplyScalar(d);
  camera.up.copy(upVec()); camera.lookAt(0, 0, 0); controls.update();
  dirty = true; if (t >= 1) fly = null;
}

// ---------------------------------------------------------------- layer UI
const ICONS = {
  focus: '<svg viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.5"><circle cx="8" cy="8" r="5"/><path d="M8 1v3M8 12v3M1 8h3M12 8h3"/></svg>',
  eye: '<svg viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.5"><path d="M1 8s2.5-5 7-5 7 5 7 5-2.5 5-7 5-7-5-7-5z"/><circle cx="8" cy="8" r="2"/></svg>',
  move: '<svg viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round"><path d="M8 1v14M1 8h14M8 1 6 3M8 1l2 2M8 15l-2-2M8 15l2-2M1 8l2-2M1 8l2 2M15 8l-2-2M15 8l-2 2"/></svg>',
  pin: '<svg viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.5"><path d="M8 15s5-4.5 5-8.5A5 5 0 0 0 3 6.5C3 10.5 8 15 8 15z"/><circle cx="8" cy="6.5" r="1.8"/></svg>',
  redo: '<svg viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.5"><path d="M13.5 8a5.5 5.5 0 1 1-1.6-3.9"/><path d="M13 1.5v3.2H9.8"/></svg>',
  png: '<svg viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round"><path d="M8 2v8M4.5 6.5 8 10l3.5-3.5M2.5 12.5v1h11v-1"/></svg>',
  diag: '<svg viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round"><path d="M2 8h2.5l1.5-4 3 8 1.5-4H14"/></svg>',
  del: '<svg viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.5"><path d="M3 4h10M6 4V2.5h4V4M4.5 4l.7 9.5h5.6l.7-9.5"/></svg>',
};
function fmtUTC(ms) { if (ms == null) return ''; return new Date(ms).toISOString().slice(0, 19).replace('T', ' '); }
function parseUTC(v) {
  // accepts "YYYY-MM-DD HH:MM[:SS]" (also with T, / or . separators, optional trailing Z/UTC) – always interpreted as UTC
  const m = v.trim().match(/^(\d{4})[-/.](\d{1,2})[-/.](\d{1,2})(?:[ T]+(\d{1,2})[:.](\d{2})(?:[:.](\d{2}(?:\.\d+)?))?)?\s*(?:Z|UTC|UT)?$/i);
  if (!m) return NaN;
  const [, y, mo, d, h = 0, mi = 0, se = 0] = m;
  if (+mo < 1 || +mo > 12 || +d < 1 || +d > 31 || +h > 23 || +mi > 59 || +se >= 60) return NaN;
  return Date.UTC(+y, mo - 1, +d, +h, +mi, 0) + Math.round(+se * 1000);
}
function timeNote(L) {
  if (L.time == null) return '<span class="warn">No date found – enter the observation time in UTC</span>';
  const loc = new Date(L.time).toLocaleString(undefined, { year: 'numeric', month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit', timeZoneName: 'short' });
  return `${esc(L.timeSrc || '')}${L.timeSrc ? ' · ' : ''}your local time: ${esc(loc)}`;
}
function buildLayerUI(L) {
  const li = document.createElement('li'); li.className = 'layer';
  li.innerHTML = `
    <img alt="" src="${L.thumb}" title="Fly to image">
    <div style="min-width:0">
      <div class="name" title="${esc(L.name)}">${esc(L.name)}</div>
      <div class="status"></div>
      <div class="detail"></div>
      <label class="time" title="Observation time in UTC (Universal Time). The picker shows UTC, not your local time.">
        <span class="utc">UTC</span><input type="datetime-local" step="1" value="${fmtUTC(L.time).replace(' ', 'T')}"></label>
      <div class="tfmt">Time in <b>UTC</b> · YYYY-MM-DD HH:MM:SS → <b class="iso">${L.time == null ? '—' : fmtUTC(L.time)}</b></div>
      <div class="tnote">${timeNote(L)}</div>
    </div>
    <div class="tools">
      <button class="btn icon-btn" data-a="focus" title="Fly to image">${ICONS.focus}</button>
      <button class="btn icon-btn" data-a="eye" title="Show / hide">${ICONS.eye}</button>
      <input type="range" min="0" max="100" value="100" title="Opacity">
      <button class="btn icon-btn" data-a="move" title="Adjust on the globe: drag to move, Shift+drag to rotate, Ctrl/⌘+drag to resize">${ICONS.move}</button>
      <button class="btn icon-btn" data-a="pin" title="Align by clicking known craters">${ICONS.pin}</button>
      <button class="btn icon-btn" data-a="redo" title="Re-run automatic placement (uses the time above)">${ICONS.redo}</button>
      <button class="btn icon-btn t2d" data-a="2d" title="2D view: the image itself with names and outlines – zoom, pan and export as PNG">2D</button>
      <button class="btn icon-btn" data-a="png" title="Export this image with names and outlines as PNG">${ICONS.png}</button>
      <button class="btn icon-btn" data-a="diag" title="Diagnostics: what the analysis tried and saw">${ICONS.diag}</button>
      <button class="btn icon-btn" data-a="del" title="Remove image">${ICONS.del}</button>
    </div>`;
  L.el = li; $('#layers').appendChild(li);
  li.querySelector('img').onclick = () => focusLayer(L);
  li.querySelector('input[type=range]').oninput = e => { L.opacity = e.target.value / 100; if (L.mesh) L.mesh.material.uniforms.opacity.value = L.opacity; dirty = true; };
  const ti = li.querySelector('.time input'), tn = li.querySelector('.tnote'), iso = li.querySelector('.tfmt .iso');
  ti.classList.toggle('missing', L.time == null);
  let deb = null;
  const commit = () => {
    clearTimeout(deb); deb = null;
    const v = ti.value; if (!v) return;
    const t = parseUTC(v.replace('T', ' '));
    if (isNaN(t) || t === L.time) return;
    L.time = t; L.timeSrc = 'entered by you (UTC)'; tn.innerHTML = timeNote(L);
    L.manual = false; L.handAdjusted = false; if (adj.L === L) endAdjust(); runRegistration(L);
  };
  ti.oninput = ti.onchange = () => {
    const v = ti.value, t = v ? parseUTC(v.replace('T', ' ')) : NaN;
    iso.textContent = isNaN(t) ? '—' : fmtUTC(t);
    ti.classList.toggle('missing', isNaN(t));
    if (!isNaN(t) && t !== L.time) { clearTimeout(deb); deb = setTimeout(commit, 1500); }
  };
  ti.onblur = () => { if (deb) commit(); };
  ti.onkeydown = e => { if (e.key === 'Enter') commit(); };
  li.querySelectorAll('[data-a]').forEach(b => b.onclick = () => {
    const a = b.dataset.a;
    if (a === 'focus') focusLayer(L);
    if (a === 'eye') { L.visible = !L.visible; b.classList.toggle('off', !L.visible); if (L.mesh) L.mesh.visible = L.visible; dirty = true; updateLabelCount(); }
    if (a === 'pin') openAlign(L);
    if (a === 'redo') { L.manual = false; L.handAdjusted = false; if (adj.L === L) endAdjust(); runRegistration(L); }
    if (a === 'move') adj.L === L ? endAdjust() : startAdjust(L);
    if (a === 'del') removeLayer(L);
    if (a === 'diag') openDiag(L);
    if (a === 'png') exportImage(L);
    if (a === '2d') { if (V2.L === L) close2D(); else open2D(L); }
  });
}
function setStatus(L, msg, cls) {
  const s = L.el.querySelector('.status'); s.className = 'status ' + (cls || '');
  s.textContent = msg;
  const wrap = document.createElement('span'); wrap.className = 'sbtns'; s.appendChild(wrap);
  if (cls === 'busy') {
    const b = document.createElement('button'); b.className = 'stop'; b.textContent = 'Stop'; b.title = 'Stop the automatic placement';
    b.onclick = e => { e.stopPropagation(); stopJob(L); }; wrap.appendChild(b);
  }
  const d = document.createElement('button'); d.className = 'stop diagb'; d.textContent = 'Diagnose'; d.title = 'Show what the analysis tried, with a report you can copy';
  d.onclick = e => { e.stopPropagation(); openDiag(L); }; wrap.appendChild(d);
}
function removeLayer(L) {
  if (V2.L === L) close2D();
  const i = layers.indexOf(L); if (i >= 0) layers.splice(i, 1);
  if (adj.L === L) endAdjust();
  if (L.t0 || jobs.some(j => j.id === L.id)) stopJob(L);
  if (L.mesh) { moon.remove(L.mesh); L.mesh.geometry.dispose(); L.mesh.material.uniforms.map.value.dispose(); L.mesh.material.dispose(); }
  L.el.remove(); dirty = true; updateLabelCount();
  if (!layers.length) { $('#dropHint').classList.remove('hidden'); armHintFade(); flyTo(new THREE.Vector3(0, 0, 1), fitDist); }
}
const esc = s => String(s).replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));


// ---------------------------------------------------------------- reading a date/time printed into the picture (video-capture overlays)
// Glyph templates (12x16, 0-9 intensity) for the common white "YYYY/MM/DD HH:MM:SS" camera overlay font.
const OCR_RAW = {"2": "003898898400026994389730479931139985899900009999777700009999000000009999000000159974000000289950000005997300000047991000001599740000002899500000159973000000479910000000999955555555799999999998", "0": "003898899500016995389730479942139986899900009999999900009999999900009999999900009999999900009999999900009999999900009999999900009999999900009999789900009998059942149972015898699730001899999400", "6": "000798899500014895289741279942039996899900006999999910000000999964444200999997489830999995079982999900009999999900009999999900009999899900009999689900009998049952039992014898589741000799999500", "/": "000000498200000000598300000014798300000016998100000016950000000016950000000168950000000399950000000499840000000499400000002699400000005999400000005997300000005983000000005983000000004881000000", "1": "000003999500000016999500000469999500000799999500037778999500000004999500000004999500000004999500000004999500000004999500000004999500000004999500000004999500000004999500000004999500000002799500", "4": "000000289950000001799950000057999950000099999950000099999950002399999950027997699950049994499950049984289950479910499950999955799976999999999999000000499950000000499950000000499950000000179950", "5": "049998777771049995000000049995000000049995000000049910000000469964444200999944489841699900079982000000006999000000009999000000009999000000009999999900009998999900039992444855589741000799999500", "8": "000798799500014895079741179995039996899995009999789995009999049995039999014898589744000799999500049974069999469900009999999900009999999900009999789900009999049942039999014898589995000799999950", "3": "003899999600017996599840579942389961999900389961000000389961000000389961000035699730000089999500000000269999000000009999000000009999000000009999999900009998999900139984445855699730003899999500", "7": "777777999999000001599999000000489974000000489951000004999500000004999500000057993100000099990000000099990000000099990000001599740000003899510000004899510000004899510000004899510000002899510000", "9": "005998899500017995599710579942249975999900009999999900009999999900009999999900009999999900009999038996699999005999999999002444449999000000009999000000009940444400249940469955899710049999999500"};
const OCR_T = Object.entries(OCR_RAW).map(([ch, str]) => {
  const v = Float32Array.from(str, c => +c); let m = 0; v.forEach(x => m += x); m /= v.length;
  let n = 0; for (let i = 0; i < v.length; i++) { v[i] -= m; n += v[i] * v[i]; } n = Math.sqrt(n) || 1; for (let i = 0; i < v.length; i++) v[i] /= n;
  return { ch, v };
});
function ocrTimestamp(cnv) {
  const W = cnv.width, H = cnv.height, ctx = cnv.getContext('2d', { willReadFrequently: true });
  const bands = [[Math.floor(H * 0.82), H], [0, Math.ceil(H * 0.18)]];
  for (const [y0, y1] of bands) {
    const h = y1 - y0, d = ctx.getImageData(0, y0, W, h).data, bin = new Uint8Array(W * h);
    for (let i = 0; i < W * h; i++) {
      const r = d[4 * i], g = d[4 * i + 1], b = d[4 * i + 2], mx = Math.max(r, g, b), mn = Math.min(r, g, b);
      bin[i] = r > 170 && g > 170 && b > 170 && mx - mn < 60 ? 1 : 0;
    }
    // connected components (4-neighbour), bounding boxes only
    const lab = new Int32Array(W * h), comps = [], stack = [];
    for (let i = 0; i < W * h; i++) {
      if (!bin[i] || lab[i]) continue;
      const id = comps.length + 1; let x0 = W, x1 = -1, ya = h, yb = -1, n = 0;
      stack.push(i); lab[i] = id;
      while (stack.length) {
        const k = stack.pop(), x = k % W, y = (k / W) | 0; n++;
        if (x < x0) x0 = x; if (x > x1) x1 = x; if (y < ya) ya = y; if (y > yb) yb = y;
        if (n > 6000) continue;
        for (const q of [k - 1, k + 1, k - W, k + W]) {
          if (q < 0 || q >= W * h || lab[q] || !bin[q]) continue;
          if ((q === k - 1 && x === 0) || (q === k + 1 && x === W - 1)) continue;
          lab[q] = id; stack.push(q);
        }
      }
      comps.push({ id, x0, x1, y0: ya, y1: yb, w: x1 - x0 + 1, h: yb - ya + 1, n });
    }
    const cand = comps.filter(c => c.h >= H * 0.012 && c.h <= H * 0.09 && c.w <= c.h * 1.1 && c.n >= c.h * 1.5);
    // group into text lines: same top and height
    const used = new Set();
    for (const c of cand) {
      if (used.has(c)) continue;
      const line = cand.filter(o => Math.abs(o.y0 - c.y0) <= 2 + c.h * 0.15 && Math.abs(o.h - c.h) <= 2 + c.h * 0.15);
      line.forEach(o => used.add(o));
      if (line.length < 14) continue;
      line.sort((a, b) => a.x0 - b.x0);
      let str = '', ok = true;
      for (const o of line) {
        // render the glyph into a 12x16 cell (box width = 0.75 * height, centred)
        const bw = Math.round(o.h * 0.75), ox = o.x0 - Math.floor((bw - o.w) / 2), cell = new Float32Array(192);
        for (let cy = 0; cy < 16; cy++) for (let cx = 0; cx < 12; cx++) {
          let s2 = 0, cnt = 0;
          const ya2 = o.y0 + Math.floor(cy * o.h / 16), yb2 = o.y0 + Math.max(Math.floor((cy + 1) * o.h / 16), Math.floor(cy * o.h / 16) + 1);
          const xa = ox + Math.floor(cx * bw / 12), xb = ox + Math.max(Math.floor((cx + 1) * bw / 12), Math.floor(cx * bw / 12) + 1);
          for (let yy = ya2; yy < yb2; yy++) for (let xx = xa; xx < xb; xx++) { cnt++; if (xx >= 0 && xx < W && lab[yy * W + xx] === o.id) s2++; }
          cell[cy * 12 + cx] = cnt ? s2 / cnt : 0;
        }
        let m = 0; cell.forEach(x => m += x); m /= 192; let nn = 0;
        for (let i = 0; i < 192; i++) { cell[i] -= m; nn += cell[i] * cell[i]; } nn = Math.sqrt(nn) || 1;
        let best = null, bs = -1;
        for (const t of OCR_T) { let dot = 0; for (let i = 0; i < 192; i++) dot += t.v[i] * cell[i]; dot /= nn; if (dot > bs) { bs = dot; best = t.ch; } }
        if (bs < 0.55) { ok = false; break; }
        str += best;
      }
      if (!ok) continue;
      const m = str.match(/(\d{4})\/?(\d{2})\/?(\d{2})(\d{2})(\d{2})(\d{2})/);
      if (!m) continue;
      const [, Y, Mo, D, hh, mi, ss] = m.map(Number);
      if (Y < 1990 || Y > 2100 || Mo < 1 || Mo > 12 || D < 1 || D > 31 || hh > 23 || mi > 59 || ss > 59) continue;
      return { Y, Mo, D, hh, mi, ss, text: `${m[1]}-${m[2]}-${m[3]} ${m[4]}:${m[5]}:${m[6]}` };
    }
  }
  return null;
}

// ---------------------------------------------------------------- timestamps (EXIF / file name)
async function guessTime(file, cnv) {
  try {
    const buf = new DataView(await file.slice(0, 256 * 1024).arrayBuffer());
    const ex = readExifTime(buf);
    if (ex) {
      const m = ex.dt.match(/(\d{4}):(\d\d):(\d\d) (\d\d):(\d\d):(\d\d)/);
      if (m) {
        const iso = `${m[1]}-${m[2]}-${m[3]}T${m[4]}:${m[5]}:${m[6]}`;
        if (ex.off && /^[+-]\d\d:\d\d$/.test(ex.off)) return { time: Date.parse(iso + ex.off), src: 'EXIF (with time zone), converted to UTC' };
        return { time: new Date(iso).getTime(), src: 'EXIF camera clock, read as your local time and converted to UTC' };
      }
    }
  } catch (e) { /* ignore */ }
  const n = file.name;
  let m = n.match(/(20\d\d)-(\d\d)-(\d\d)-(\d\d)(\d\d)_(\d)/); // WinJUPOS / SharpCap / FireCapture convention (UT)
  if (m) return { time: Date.UTC(+m[1], m[2] - 1, +m[3], +m[4], +m[5], (+m[6]) * 6), src: 'file name (WinJUPOS style, already UTC)' };
  m = n.match(/(20\d\d)[-_.]?(\d\d)[-_.]?(\d\d)[-_ T]?(\d\d)[-_.:h]?(\d\d)[-_.:m]?(\d\d)?/);
  if (m && +m[2] >= 1 && +m[2] <= 12 && +m[3] >= 1 && +m[3] <= 31 && +m[4] < 24 && +m[5] < 60)
    return { time: new Date(+m[1], m[2] - 1, +m[3], +m[4], +m[5], +(m[6] || 0)).getTime(), src: 'file name, read as your local time and converted to UTC' };
  try {
    const o = cnv && ocrTimestamp(cnv);
    if (o) return { time: new Date(o.Y, o.Mo - 1, o.D, o.hh, o.mi, o.ss).getTime(), src: `time printed in the image (${o.text}), read as your local time and converted to UTC` };
  } catch (e) { console.warn('timestamp OCR failed', e); }
  return { time: null, src: null };
}
function readExifTime(v) {
  if (v.getUint16(0) !== 0xFFD8) return null;
  let o = 2;
  while (o < v.byteLength - 4) {
    const mk = v.getUint16(o), len = v.getUint16(o + 2);
    if (mk === 0xFFE1 && v.getUint32(o + 4) === 0x45786966) {
      const t = o + 10, le = v.getUint16(t) === 0x4949;
      const g16 = p => v.getUint16(t + p, le), g32 = p => v.getUint32(t + p, le);
      const str = (p, n) => { let s = ''; for (let i = 0; i < n; i++) { const c = v.getUint8(t + p + i); if (!c) break; s += String.fromCharCode(c); } return s; };
      const ifd = (p, want) => { const out = {}; const n = g16(p); for (let i = 0; i < n; i++) { const e = p + 2 + i * 12, tag = g16(e); if (want.includes(tag)) { const cnt = g32(e + 4); out[tag] = cnt > 4 ? str(g32(e + 8), cnt) : (g16(e + 2) === 2 ? str(e + 8, cnt) : g32(e + 8)); } } return out; };
      const i0 = ifd(g32(4), [0x8769, 0x0132]);
      let dt = i0[0x0132], off = null;
      if (i0[0x8769]) { const e = ifd(i0[0x8769], [0x9003, 0x9011]); if (e[0x9003]) dt = e[0x9003]; off = e[0x9011] || null; }
      return dt ? { dt, off } : null;
    }
    if ((mk & 0xFF00) !== 0xFF00) break;
    o += 2 + len;
  }
  return null;
}

// ---------------------------------------------------------------- labels
const lc = $('#labels'), lg = lc.getContext('2d');
let dirty = true, labelSig = '';
function density() { return +$('#optDensity').value; }
function updateLabelCount() {
  const n = new Set(); for (const L of layers) if (L.visible && L.covered) for (const i of L.covered) n.add(i);
  $('#labelCount').textContent = layers.some(l => l.placed) ? `${n.size} in images` : '';
}
function drawLabels(scaleOverride) {
  const dpr = scaleOverride || devicePixelRatio, W = innerWidth, H = innerHeight;
  lg.setTransform(dpr, 0, 0, dpr, 0, 0); lg.clearRect(0, 0, W, H);
  const placed = []; labelHits = [];
  drawSelected(); drawMeasure(placed);
  if ($('#optGrid').checked) drawGridLabels(placed);
  if ($('#optPoles').checked) drawPoles(placed);
  drawSites(placed);
  let cand;
  if ($('#optInside').checked) {
    const s = new Set(); for (const L of layers) if (L.visible && L.covered) for (const i of L.covered) s.add(i);
    cand = [...s].sort((a, b) => a - b); // FEATS sorted by size desc
  } else cand = FEATS.map((_, i) => i);
  drawAdjustOutline();
  if (!cand.length) return;
  const camPos = camera.position, cd = camPos.length(), horizon = 1 / cd;
  const cn = camPos.clone().normalize();
  const fpx = H / 2 / Math.tan(camera.fov * RAD / 2);
  const minPx = 46 - density() * 0.42; // 46 .. 4 px
  const v = new THREE.Vector3(), rings = $('#optRings').checked;
  const maxLabels = 60 + density() * 3;
  lg.textBaseline = 'middle'; lg.textAlign = 'center'; lg.lineJoin = 'round';
  for (const i of cand) {
    if (placed.length >= maxLabels + 40) break;
    const f = FEATS[i]; if (!typeOn[f.t]) continue;
    const dot = f.p[0] * cn.x + f.p[1] * cn.y + f.p[2] * cn.z;
    if (dot < horizon + 0.01) continue;
    v.set(f.p[0], f.p[1], f.p[2]);
    const dist = v.distanceTo(camPos);
    const dpx = (f.d / MOON_KM) * fpx / dist;
    const need = f.t === 's' ? minPx * 1.6 : f.t === 'm' ? minPx * 0.6 : minPx;
    if (dpx < need && !(f.d === 0 && 30 * fpx / MOON_KM / dist > need)) continue;
    v.project(camera);
    const x = (v.x + 1) / 2 * W, y = (1 - v.y) / 2 * H;
    if (x < -50 || y < -20 || x > W + 50 || y > H + 20) continue;
    const big = f.t === 'm';
    const fs = big ? Math.min(17, 11 + dpx / 60) : Math.min(15, 10.5 + dpx / 90);
    lg.font = big ? `italic 500 ${fs}px "Space Grotesk"` : `${f.t === 's' ? 400 : 600} ${fs}px "Space Grotesk"`;
    const text = big ? f.name.toUpperCase() : f.name;
    const tw = lg.measureText(text).width + (big ? text.length * 1.2 : 0);
    const box = [x - tw / 2 - 3, y - fs / 2 - 2, x + tw / 2 + 3, y + fs / 2 + 2];
    if (placed.some(b => !(box[2] < b[0] || box[0] > b[2] || box[3] < b[1] || box[1] > b[3]))) continue;
    placed.push(box); labelHits.push({ box, f });
    const col = TYPES[f.t].color;
    if (rings && (f.t === 'c' || f.t === 's') && dpx > 12) drawRing(f, col);
    else if (!big) { lg.fillStyle = col; lg.beginPath(); lg.arc(x, y + fs * 0.85, 1.6, 0, 7); lg.fill(); }
    lg.strokeStyle = 'rgba(3,6,12,.85)'; lg.lineWidth = 3.5;
    if (big && lg.letterSpacing !== undefined) lg.letterSpacing = '1.2px';
    lg.strokeText(text, x, y); lg.fillStyle = col; lg.fillText(text, x, y);
    if (big && lg.letterSpacing !== undefined) lg.letterSpacing = '0px';
  }
}
function screenOf(p) {
  const q = new THREE.Vector3(...p).project(camera);
  return { x: (q.x + 1) / 2 * innerWidth, y: (1 - q.y) / 2 * innerHeight };
}
function facing(p, margin) {
  const cn = camera.position.clone().normalize(), d = camera.position.length();
  return p[0] * cn.x + p[1] * cn.y + p[2] * cn.z > 1 / d + (margin || 0);
}
function tag(text, x, y, col, font, placed, bg) {
  lg.font = font; const tw = lg.measureText(text).width, h = parseFloat(font.match(/(\d+(\.\d+)?)px/)[1]);
  const box = [x - tw / 2 - 4, y - h / 2 - 3, x + tw / 2 + 4, y + h / 2 + 3];
  if (placed && placed.some(b => !(box[2] < b[0] || box[0] > b[2] || box[3] < b[1] || box[1] > b[3]))) return false;
  if (placed) placed.push(box);
  if (bg) { lg.fillStyle = bg; lg.beginPath(); lg.roundRect(box[0], box[1], box[2] - box[0], box[3] - box[1], 5); lg.fill(); }
  lg.strokeStyle = 'rgba(3,6,12,.85)'; lg.lineWidth = 3; lg.strokeText(text, x, y); lg.fillStyle = col; lg.fillText(text, x, y);
  return true;
}
function drawGridLabels(placed) {
  const d = camera.position.length(), step = d > 2.4 ? 30 : d > 1.25 ? 10 : 5;
  const cn = camera.position.clone().normalize();
  const subLat = Math.asin(cn.y) / RAD, subLon = Math.atan2(cn.x, cn.z) / RAD;
  // latitude labels run along the grid meridian nearest the view centre, longitude labels along the nearest grid parallel
  const gstep = step === 5 ? 10 : step;
  const mer = Math.round(subLon / gstep) * gstep, par = Math.max(-80, Math.min(80, Math.round(subLat / gstep) * gstep));
  lg.textAlign = 'center'; lg.textBaseline = 'middle';
  const font = '500 11px "JetBrains Mono"', col = 'rgba(160,215,255,.92)', bg = 'rgba(8,16,30,.62)';
  for (let lat = -90 + step; lat < 90; lat += step) {
    const p = P(lat, mer + gstep * 0.18); if (!facing(p, 0.03)) continue;
    const s = screenOf(p); tag(lat === 0 ? 'Equator' : `${Math.abs(lat)}°${lat > 0 ? 'N' : 'S'}`, s.x, s.y, col, font, placed, bg);
  }
  for (let lon = -180; lon < 180; lon += step) {
    const p = P(par + gstep * 0.12, lon); if (!facing(p, 0.03)) continue;
    const s = screenOf(p), L = ((lon + 540) % 360) - 180;
    tag(`${Math.abs(L)}°${L > 0 ? 'E' : L < 0 ? 'W' : ''}`, s.x, s.y, col, font, placed, bg);
  }
}
function drawPoles(placed) {
  const cam = camera.position;
  for (const [sgn, name, col] of [[1, 'N', '#ffbf5e'], [-1, 'S', '#7fd0ff']]) {
    const tip = new THREE.Vector3(0, sgn * 1.09, 0);
    // hidden if the line of sight to the tip passes through the Moon
    const dir = tip.clone().sub(cam), len = dir.length(); dir.normalize();
    const b = cam.dot(dir), c = cam.lengthSq() - 1, disc = b * b - c;
    const hidden = disc > 0 && (-b - Math.sqrt(disc)) < len - 1e-3 && (-b - Math.sqrt(disc)) > 0;
    const s = screenOf([0, sgn * 1.09, 0]);
    s.x = Math.max(14, Math.min(innerWidth - 14, s.x)); s.y = Math.max(14, Math.min(innerHeight - 14, s.y));
    lg.globalAlpha = hidden ? 0.35 : 1;
    lg.textAlign = 'center'; lg.textBaseline = 'middle';
    lg.fillStyle = 'rgba(8,14,26,.9)'; lg.strokeStyle = col; lg.lineWidth = 1.5;
    lg.beginPath(); lg.arc(s.x, s.y, 11, 0, 7); lg.fill(); lg.stroke();
    lg.font = '700 12px "Space Grotesk"'; lg.fillStyle = col; lg.fillText(name, s.x, s.y + 0.5);
    lg.globalAlpha = 1;
    placed.push([s.x - 13, s.y - 13, s.x + 13, s.y + 13]);
    if (facing([0, sgn, 0], 0.01)) {
      const q = screenOf([0, sgn, 0]);
      lg.strokeStyle = col; lg.lineWidth = 1.5; lg.beginPath();
      lg.moveTo(q.x - 6, q.y); lg.lineTo(q.x + 6, q.y); lg.moveTo(q.x, q.y - 6); lg.lineTo(q.x, q.y + 6); lg.stroke();
      tag(sgn > 0 ? 'North pole' : 'South pole', q.x, q.y + 15, col, '600 11px "Space Grotesk"', placed);
    }
  }
}
function drawRing(f, col) {
  const p = new THREE.Vector3(...f.p), east = new THREE.Vector3(Math.cos(f.lon * RAD), 0, -Math.sin(f.lon * RAD));
  const north = new THREE.Vector3().crossVectors(p, east);
  const rho = f.d / 2 / MOON_KM, c = Math.cos(rho), s = Math.sin(rho), q = new THREE.Vector3();
  lg.beginPath();
  for (let k = 0; k <= 40; k++) {
    const t = k / 40 * Math.PI * 2;
    q.copy(p).multiplyScalar(c).addScaledVector(east, s * Math.cos(t)).addScaledVector(north, s * Math.sin(t)).project(camera);
    const x = (q.x + 1) / 2 * innerWidth, y = (1 - q.y) / 2 * innerHeight;
    k ? lg.lineTo(x, y) : lg.moveTo(x, y);
  }
  lg.strokeStyle = col; lg.globalAlpha = 0.55; lg.lineWidth = 1; lg.stroke(); lg.globalAlpha = 1;
}

// ---------------------------------------------------------------- landing sites
// Soft landings. Positions: LRO/LROC-refined where available (Apollo, Luna, Surveyor, Chang'e), otherwise mission-published values.
const SITE_GROUPS = {
  apollo: { name: 'Apollo (crewed)', color: '#ffbf5e' },
  luna: { name: 'Luna (USSR)', color: '#ff7d7d' },
  surveyor: { name: 'Surveyor (USA)', color: '#8fd3ff' },
  change: { name: 'Chang’e (China)', color: '#ffd84d' },
  chandrayaan: { name: 'Chandrayaan (India)', color: '#ff9f43' },
  slim: { name: 'SLIM (Japan)', color: '#f0f0f0' },
  commercial: { name: 'Commercial (CLPS)', color: '#9ee6b0' },
};
const SITES = [
  ['apollo', 'Apollo 11', 0.67409, 23.47298, '20 Jul 1969', 'Mare Tranquillitatis · Armstrong, Aldrin'],
  ['apollo', 'Apollo 12', -3.01239, -23.42157, '19 Nov 1969', 'Oceanus Procellarum, next to Surveyor 3 · Conrad, Bean'],
  ['apollo', 'Apollo 14', -3.64530, -17.47136, '5 Feb 1971', 'Fra Mauro · Shepard, Mitchell'],
  ['apollo', 'Apollo 15', 26.13222, 3.63386, '30 Jul 1971', 'Hadley–Apennine · Scott, Irwin · first Lunar Roving Vehicle'],
  ['apollo', 'Apollo 16', -8.97301, 15.50019, '21 Apr 1972', 'Descartes Highlands · Young, Duke'],
  ['apollo', 'Apollo 17', 20.19080, 30.77168, '11 Dec 1972', 'Taurus–Littrow · Cernan, Schmitt'],
  ['luna', 'Luna 9', 7.08, -64.37, '3 Feb 1966', 'Oceanus Procellarum · first soft landing'],
  ['luna', 'Luna 13', 18.87, -62.05, '24 Dec 1966', 'Oceanus Procellarum'],
  ['luna', 'Luna 16', -0.513, 56.364, '20 Sep 1970', 'Mare Fecunditatis · first robotic sample return'],
  ['luna', 'Luna 17 / Lunokhod 1', 38.238, -35.0, '17 Nov 1970', 'Mare Imbrium · first rover'],
  ['luna', 'Luna 20', 3.787, 56.624, '21 Feb 1972', 'Apollonius highlands · sample return'],
  ['luna', 'Luna 21 / Lunokhod 2', 25.85, 30.45, '15 Jan 1973', 'Le Monnier · rover drove 39 km'],
  ['luna', 'Luna 24', 12.7145, 62.2129, '18 Aug 1976', 'Mare Crisium · sample return'],
  ['surveyor', 'Surveyor 1', -2.474, -43.339, '2 Jun 1966', 'Oceanus Procellarum (Flamsteed P)'],
  ['surveyor', 'Surveyor 3', -3.015, -23.418, '20 Apr 1967', 'Oceanus Procellarum · visited by Apollo 12'],
  ['surveyor', 'Surveyor 5', 1.455, 23.195, '11 Sep 1967', 'Mare Tranquillitatis'],
  ['surveyor', 'Surveyor 6', 0.474, -1.428, '10 Nov 1967', 'Sinus Medii · first lift-off from the Moon'],
  ['surveyor', 'Surveyor 7', -40.981, -11.512, '10 Jan 1968', 'Near Tycho, highlands'],
  ['change', 'Chang’e 3 / Yutu', 44.1214, -19.5116, '14 Dec 2013', 'Mare Imbrium'],
  ['change', 'Chang’e 4 / Yutu-2', -45.4446, 177.5991, '3 Jan 2019', 'Von Kármán crater · first far-side landing'],
  ['change', 'Chang’e 5', 43.0576, -51.9161, '1 Dec 2020', 'Mons Rümker · sample return'],
  ['change', 'Chang’e 6', -41.6385, -153.9852, '1 Jun 2024', 'Apollo basin · first far-side sample return'],
  ['chandrayaan', 'Chandrayaan-3 (Vikram)', -69.373, 32.319, '23 Aug 2023', 'Near the south pole · Pragyan rover'],
  ['slim', 'SLIM', -13.316, 25.251, '19 Jan 2024', 'Near Shioli crater · pin-point landing'],
  ['commercial', 'IM-1 Odysseus', -80.13, 1.44, '22 Feb 2024', 'Malapert A, south polar region · Intuitive Machines'],
  ['commercial', 'Blue Ghost 1', 18.5622, 61.8103, '2 Mar 2025', 'Mare Crisium (Mons Latreille) · Firefly Aerospace'],
  ['commercial', 'IM-2 Athena', -84.79, 29.20, '6 Mar 2025', 'Mons Mouton plateau, south pole · Intuitive Machines'],
].map(([g, name, lat, lon, date, note]) => ({ g, name, lat, lon, date, note, p: P(lat, lon) }));
const siteOn = Object.fromEntries(Object.keys(SITE_GROUPS).map(k => [k, true]));
let siteHot = null; // screen positions of drawn sites, for hover
let labelHits = []; // feature label boxes drawn on the globe, for clicking
function drawSites(placed) {
  siteHot = [];
  if (!$('#optSites').checked) return;
  lg.textAlign = 'left'; lg.textBaseline = 'middle';
  for (const s of SITES) {
    if (!siteOn[s.g] || !facing(s.p, 0.005)) continue;
    if ($('#optSitesInside').checked && !siteInImages(s)) continue;
    const q = screenOf(s.p), col = SITE_GROUPS[s.g].color;
    // flag marker
    lg.strokeStyle = 'rgba(3,6,12,.9)'; lg.lineWidth = 4;
    lg.beginPath(); lg.moveTo(q.x, q.y); lg.lineTo(q.x, q.y - 16); lg.stroke();
    lg.strokeStyle = col; lg.lineWidth = 1.6;
    lg.beginPath(); lg.moveTo(q.x, q.y); lg.lineTo(q.x, q.y - 16); lg.stroke();
    lg.fillStyle = col; lg.beginPath(); lg.moveTo(q.x, q.y - 16); lg.lineTo(q.x + 9, q.y - 12.5); lg.lineTo(q.x, q.y - 9); lg.closePath(); lg.fill();
    lg.beginPath(); lg.arc(q.x, q.y, 2.6, 0, 7); lg.fill(); lg.strokeStyle = 'rgba(3,6,12,.9)'; lg.lineWidth = 1; lg.stroke();
    siteHot.push({ s, x: q.x, y: q.y - 8 });
    const font = '600 12px "Space Grotesk"'; lg.font = font;
    const tw = lg.measureText(s.name).width, bx = [q.x + 11, q.y - 21, q.x + 19 + tw, q.y - 4];
    placed.push([q.x - 4, q.y - 18, q.x + 10, q.y + 4]);
    if (placed.some(b => !(bx[2] < b[0] || bx[0] > b[2] || bx[3] < b[1] || bx[1] > b[3]))) continue;
    placed.push(bx);
    lg.fillStyle = 'rgba(8,14,26,.78)'; lg.beginPath(); lg.roundRect(bx[0], bx[1], bx[2] - bx[0], bx[3] - bx[1], 5); lg.fill();
    lg.fillStyle = col; lg.fillText(s.name, q.x + 15, q.y - 12.5);
  }
  lg.textAlign = 'center';
}
function siteAt(x, y) {
  if (!siteHot) return null; let best = null, bd = 14;
  for (const h of siteHot) { const d = Math.hypot(h.x - x, h.y - y); if (d < bd) { bd = d; best = h.s; } }
  return best;
}
function buildSiteUI() {
  const chips = $('#siteChips');
  for (const [k, g] of Object.entries(SITE_GROUPS)) {
    const c = document.createElement('span'); c.className = 'chip'; c.innerHTML = `<i style="background:${g.color}"></i>${g.name}`;
    c.onclick = () => { siteOn[k] = !siteOn[k]; c.classList.toggle('off', !siteOn[k]); dirty = true; };
    chips.appendChild(c);
  }
  const list = $('#siteList');
  list.innerHTML = Object.entries(SITE_GROUPS).map(([k, g]) =>
    `<div class="sgroup"><b style="color:${g.color}">${g.name}</b>` +
    SITES.filter(s => s.g === k).map(s => `<button class="site" data-n="${esc(s.name)}" title="${esc(s.note)}">${esc(s.name)} <span>${s.date}</span></button>`).join('') + '</div>').join('');
  list.querySelectorAll('.site').forEach(b => b.onclick = () => {
    const s = SITES.find(x => x.name === b.dataset.n); if (!s) return;
    if (!$('#optSites').checked) { $('#optSites').checked = true; }
    siteOn[s.g] = true; $('#siteChips').children[Object.keys(SITE_GROUPS).indexOf(s.g)].classList.remove('off');
    flyTo(new THREE.Vector3(...s.p), Math.min(fitDist, 1.35)); toast(`${s.name} – ${s.date} – ${s.note}`);
  });
  $('#optSites').onchange = $('#optSitesInside').onchange = () => dirty = true;
}

// ---------------------------------------------------------------- pointer readout + double-click fly
const ray = new THREE.Raycaster(), mouse = new THREE.Vector2();
function hitSphere(ev) {
  mouse.set(ev.clientX / innerWidth * 2 - 1, -(ev.clientY / innerHeight) * 2 + 1);
  ray.setFromCamera(mouse, camera);
  const o = ray.ray.origin, d = ray.ray.direction, b = o.dot(d), c = o.lengthSq() - 1, disc = b * b - c;
  if (disc < 0) return null;
  return o.clone().addScaledVector(d, -b - Math.sqrt(disc));
}
canvas.addEventListener('pointermove', ev => {
  const p = hitSphere(ev); const r = $('#readout');
  if (!p) { r.innerHTML = ''; return; }
  canvas.title = '';
  const lat = Math.asin(p.y) / RAD, lon = Math.atan2(p.x, p.z) / RAD;
  let best = null;
  for (const f of FEATS) {
    if (f.d <= 0 || !typeOn[f.t]) continue;
    const ang = Math.acos(Math.min(1, f.p[0] * p.x + f.p[1] * p.y + f.p[2] * p.z)) * MOON_KM;
    if (ang < f.d / 2 && (!best || f.d < best.d)) best = f;
  }
  const st = siteAt(ev.clientX, ev.clientY);
  r.innerHTML = `${Math.abs(lat).toFixed(2)}° ${lat >= 0 ? 'N' : 'S'}, ${Math.abs(lon).toFixed(2)}° ${lon >= 0 ? 'E' : 'W'}` +
    (st ? ` · <b style="color:${SITE_GROUPS[st.g].color}">${esc(st.name)}</b> · ${st.date} · ${esc(st.note)}`
        : best ? ` · <b>${esc(best.name)}</b> (${best.d.toFixed(0)} km)` : '');
});
canvas.addEventListener('dblclick', ev => {
  const p = hitSphere(ev); if (!p) return;
  const d = camera.position.length(); flyTo(p, Math.max(1.05, 1 + (d - 1) * 0.45));
});

// ---------------------------------------------------------------- adjust on the globe (drag / rotate / resize)
const adj = { L: null, drag: null, h: null };
function startAdjust(L) {
  if (adj.L) endAdjust();
  if (!L.placed) {
    // not placed yet: drop it at the centre of the current view, upright, sized to the view
    const cn = camera.position.clone().normalize();
    const earth = { lat: Math.asin(cn.y) / RAD, lon: Math.atan2(cn.x, cn.z) / RAD };
    const span = Math.min(1.2, Math.max(0.02, (camera.position.length() - 1) / (fitDist - 1) * 1.1));
    const k = span / Math.max(L.gw, L.gh);
    L.handAdjusted = true;
    applyPlacement(L, [k, 0, -k * L.gw / 2, 0, -k, k * L.gh / 2], earth, false, 'placed by hand');
  }
  adj.L = L; L.el.classList.add('active'); L.el.querySelector('[data-a=move]').classList.add('on');
  $('#adjName').textContent = L.name; $('#adjustBar').classList.add('open'); dirty = true;
}
function endAdjust() {
  const L = adj.L; adj.L = null; adj.drag = null; adj.h = null; controls.enabled = true; canvas.style.cursor = '';
  if (L) { L.el.classList.remove('active'); L.el.querySelector('[data-a=move]').classList.remove('on'); }
  $('#adjustBar').classList.remove('open'); dirty = true;
}
function rotBasis(L, q) {
  for (const k of ['a', 'u', 'e']) { const v = new THREE.Vector3(...L.B[k]).applyQuaternion(q); L.B[k] = [v.x, v.y, v.z]; }
}
function adjChanged(L) { L.handAdjusted = true; L.manual = false; refreshLayer(L); }
function adjRotate(L, ang) { // radians, counter-clockwise as seen on screen
  const c = new THREE.Vector3(...imgToSphere(L, L.gw / 2, L.gh / 2)).normalize();
  rotBasis(L, new THREE.Quaternion().setFromAxisAngle(c, ang * (view.mirror ? -1 : 1))); adjChanged(L);
}
function adjScale(L, k) {
  const T = L.T, cx = L.gw / 2, cy = L.gh / 2, Xc = T[0] * cx + T[1] * cy + T[2], Yc = T[3] * cx + T[4] * cy + T[5];
  L.T = [k * T[0], k * T[1], Xc + k * (T[2] - Xc), k * T[3], k * T[4], Yc + k * (T[5] - Yc)]; adjChanged(L);
}
function adjMirror(L) {
  const T = L.T, w = L.gw; L.T = [-T[0], T[1], T[0] * w + T[2], -T[3], T[4], T[3] * w + T[5]]; L.mirror = !L.mirror; L.warp = null; adjChanged(L);
}
function handleAt(x, y) {
  const H = adj.h; if (!H) return null;
  if (H.knob && Math.hypot(x - H.knob.x, y - H.knob.y) < 13) return 'rotate';
  if (H.corners.some(q => Math.abs(x - q.x) < 10 && Math.abs(y - q.y) < 10)) return 'scale';
  return null;
}
function centerScreen(L) { return screenOf(imgToSphere(L, L.gw / 2, L.gh / 2)); }
canvas.addEventListener('pointerdown', ev => {
  const L = adj.L; if (!L || ev.button !== 0) return;
  const hm = handleAt(ev.clientX, ev.clientY);
  const p = hitSphere(ev);
  let mode = hm;
  if (!mode) {
    if (!p) return;
    const ip = sphereToImg(L, [p.x, p.y, p.z]);
    if (!ip || ip[0] < 0 || ip[1] < 0 || ip[0] > L.gw || ip[1] > L.gh) return; // outside the image: normal globe rotation
    mode = ev.shiftKey ? 'rotate' : (ev.ctrlKey || ev.metaKey || ev.altKey) ? 'scale' : 'move';
  }
  ev.stopImmediatePropagation(); ev.preventDefault();
  controls.enabled = false; canvas.setPointerCapture(ev.pointerId);
  const c = centerScreen(L);
  adj.drag = { mode, last: p ? p.clone().normalize() : null, ang: Math.atan2(ev.clientY - c.y, ev.clientX - c.x), r: Math.hypot(ev.clientX - c.x, ev.clientY - c.y) };
  canvas.style.cursor = mode === 'move' ? 'grabbing' : mode === 'rotate' ? 'alias' : 'nwse-resize';
}, true);
canvas.addEventListener('pointermove', ev => {
  const L = adj.L, d = adj.drag; if (!L) return;
  if (!d) { // hover feedback
    const hm = handleAt(ev.clientX, ev.clientY);
    let cur = hm === 'rotate' ? 'grab' : hm === 'scale' ? 'nwse-resize' : '';
    if (!cur) { const p = hitSphere(ev); const ip = p && sphereToImg(L, [p.x, p.y, p.z]); if (ip && ip[0] >= 0 && ip[1] >= 0 && ip[0] <= L.gw && ip[1] <= L.gh) cur = 'move'; }
    canvas.style.cursor = cur; return;
  }
  if (d.mode === 'move') {
    const p = hitSphere(ev); if (!p) return; p.normalize();
    if (!d.last) { d.last = p; return; }
    rotBasis(L, new THREE.Quaternion().setFromUnitVectors(d.last, p)); d.last = p; adjChanged(L);
  } else {
    const c = centerScreen(L), ang = Math.atan2(ev.clientY - c.y, ev.clientX - c.x), r = Math.hypot(ev.clientX - c.x, ev.clientY - c.y);
    if (d.mode === 'rotate') { let da = ang - d.ang; if (da > Math.PI) da -= 2 * Math.PI; if (da < -Math.PI) da += 2 * Math.PI; adjRotate(L, -da); }
    else if (d.r > 4 && r > 4) adjScale(L, r / d.r);
    d.ang = ang; d.r = r;
  }
});
addEventListener('pointerup', () => { if (adj.drag) { adj.drag = null; controls.enabled = true; canvas.style.cursor = ''; } });
canvas.addEventListener('wheel', ev => {
  const L = adj.L; if (!L || !(ev.ctrlKey || ev.metaKey || ev.altKey || ev.shiftKey)) return;
  const p = hitSphere(ev); if (!p) return;
  ev.stopImmediatePropagation(); ev.preventDefault();
  if (ev.shiftKey) adjRotate(L, -Math.sign(ev.deltaY || ev.deltaX) * RAD);
  else adjScale(L, Math.exp(-ev.deltaY * 0.002));
}, { capture: true, passive: false });
document.querySelectorAll('#adjustBar [data-j]').forEach(b => b.onclick = () => {
  const L = adj.L; if (!L) return; const j = b.dataset.j;
  if (j === 'rl') adjRotate(L, 2 * RAD); if (j === 'rr') adjRotate(L, -2 * RAD);
  if (j === 'sm') adjScale(L, 1 / 1.04); if (j === 'sp') adjScale(L, 1.04);
  if (j === 'mir') adjMirror(L);
  if (j === 'reset') {
    if (L.auto) { L.handAdjusted = false; L.manual = false; applyPlacement(L, L.auto.T, L.auto.earth, L.auto.mirror, L.auto.note, L.auto.B, L.auto.warp); }
    else toast('No automatic placement to go back to');
  }
  if (j === 'snap') runFine(L);
  if (j === 'done') endAdjust();
});
function drawAdjustOutline() {
  const L = adj.L; if (!L) return;
  const pts = [], N = 24;
  for (let i = 0; i < 4 * N; i++) {
    const t = (i % N) / N, side = Math.floor(i / N);
    const [x, y] = side === 0 ? [t * L.gw, 0] : side === 1 ? [L.gw, t * L.gh] : side === 2 ? [(1 - t) * L.gw, L.gh] : [0, (1 - t) * L.gh];
    const p = imgToSphere(L, x, y); pts.push(facing(p, -0.02) ? screenOf(p) : null);
  }
  lg.save(); lg.setLineDash([7, 5]); lg.lineWidth = 1.6; lg.strokeStyle = 'rgba(255,191,94,.95)';
  lg.beginPath(); let pen = false;
  for (const q of [...pts, pts[0]]) { if (!q) { pen = false; continue; } pen ? lg.lineTo(q.x, q.y) : lg.moveTo(q.x, q.y); pen = true; }
  lg.stroke(); lg.setLineDash([]);
  const c = centerScreen(L);
  lg.fillStyle = 'rgba(255,191,94,.95)'; lg.beginPath(); lg.arc(c.x, c.y, 4, 0, 7); lg.fill();
  // handles: resize squares in the corners, rotation knob on a stalk above the top edge
  const H = { corners: [], knob: null, c };
  for (const [x, y] of [[0, 0], [L.gw, 0], [L.gw, L.gh], [0, L.gh]]) {
    const p = imgToSphere(L, x, y); if (!facing(p, -0.02)) continue;
    const q = screenOf(p); H.corners.push(q);
    lg.fillStyle = '#0b1222'; lg.strokeStyle = '#ffbf5e'; lg.lineWidth = 2;
    lg.beginPath(); lg.rect(q.x - 6, q.y - 6, 12, 12); lg.fill(); lg.stroke();
  }
  const tp = imgToSphere(L, L.gw / 2, 0);
  if (facing(tp, -0.02)) {
    const t = screenOf(tp);
    let dx = t.x - c.x, dy = t.y - c.y; const len = Math.hypot(dx, dy) || 1; dx /= len; dy /= len;
    const k = { x: t.x + dx * 34, y: t.y + dy * 34 };
    lg.strokeStyle = '#ffbf5e'; lg.lineWidth = 2; lg.beginPath(); lg.moveTo(t.x, t.y); lg.lineTo(k.x, k.y); lg.stroke();
    lg.fillStyle = '#0b1222'; lg.beginPath(); lg.arc(k.x, k.y, 9, 0, 7); lg.fill(); lg.stroke();
    // little circular arrow inside the knob
    lg.lineWidth = 1.5; lg.beginPath(); lg.arc(k.x, k.y, 4.5, -0.3, Math.PI * 1.35); lg.stroke();
    const ax = k.x + 4.5 * Math.cos(-0.3), ay = k.y + 4.5 * Math.sin(-0.3);
    lg.beginPath(); lg.moveTo(ax - 2.5, ay - 2.5); lg.lineTo(ax, ay); lg.lineTo(ax + 1, ay - 3.2); lg.stroke();
    H.knob = k;
  }
  adj.h = H;
  lg.restore();
}

// ---------------------------------------------------------------- diagnostics
function grayCanvas(t, quad) {
  const c = document.createElement('canvas'); c.width = t.w; c.height = t.h; const g = c.getContext('2d');
  const id = g.createImageData(t.w, t.h);
  for (let i = 0; i < t.w * t.h; i++) { const v = t.data[i]; id.data[4 * i] = id.data[4 * i + 1] = id.data[4 * i + 2] = v; id.data[4 * i + 3] = 255; }
  g.putImageData(id, 0, 0);
  if (quad) { g.strokeStyle = '#ffbf5e'; g.lineWidth = 2; g.beginPath(); quad.forEach(([x, y], i) => i ? g.lineTo(x * t.w, y * t.h) : g.moveTo(x * t.w, y * t.h)); g.closePath(); g.stroke(); }
  return c;
}
function diagReport(L) {
  const r = L.lastRes, eph = L.time != null && window.Ephem ? window.Ephem.compute(new Date(L.time)) : null;
  let gl = '?'; try { gl = renderer.capabilities.maxTextureSize; } catch (e) { /* */ }
  const lines = [
    'The Lunar Image Inspector – diagnostics report',
    `Generated: ${new Date().toISOString()}`,
    '', '== Environment',
    `Browser: ${navigator.userAgent}`,
    `CPU cores: ${navigator.hardwareConcurrency || '?'} · device memory: ${navigator.deviceMemory ? navigator.deviceMemory + ' GB' : '?'} · parallel analyses: ${POOL} · WebGL max texture: ${gl}`,
    `Page: ${location.protocol}//${location.host} · WebAssembly: ${typeof WebAssembly === 'object'} · OffscreenCanvas: ${typeof OffscreenCanvas !== 'undefined'}`,
    `Engine: ${$('#engineMsg').textContent} · page build ${BUILD} · worker build ${engineInfo ? engineInfo.build : '?'}`,
    `Reference data: ${engineInfo ? JSON.stringify(engineInfo) : 'not reported (engine not ready)'}`,
    `  (expected: dem 1800x1440, demMin -5872, demMax 9176, demMean -843, demAtTycho -2800, albMean ≈0.59)`,
    '', '== Image',
    `File: ${L.name} · ${L.W}×${L.H} px (analysed at ${L.gw}×${L.gh}, display gain ${L.gain.toFixed(2)})`,
    `Time (UTC): ${L.time == null ? 'none' : fmtUTC(L.time)} · source: ${L.timeSrc || '—'}`,
    eph ? `Ephemeris: sub-Earth lat ${eph.earth.lat.toFixed(2)} lon ${eph.earth.lon.toFixed(2)} · sub-solar lat ${eph.sun.lat.toFixed(2)} lon ${eph.sun.lon.toFixed(2)} · colongitude ${eph.colongitude.toFixed(1)}° · illuminated ${(eph.illum * 100).toFixed(0)}%` : 'Ephemeris: — (no time, lighting is searched)',
    `Status: ${L.el.querySelector('.status').firstChild.textContent} · runs finished: ${L.runs || 0}${L.t0 ? ' · running for ' + Math.round((performance.now() - L.t0) / 1000) + ' s' : ''}${jobs.some(j => j.id === L.id) ? ' · waiting in queue' : ''}`,
    L.placed ? `Placement: ${L.handAdjusted ? 'adjusted by hand' : L.manual ? 'manual (crater points)' : 'automatic'} · ${L.mirror ? 'mirrored' : 'not mirrored'} · ${L.kmPerPx.toFixed(2)} km/px · ${L.covered.length} features` : 'Placement: not placed',
  ];
  if (r) {
    lines.push('', '== Last automatic run');
    lines.push(`Result: ${r.ok ? 'OK' : 'FAILED'}${r.error ? ' (' + r.error + ')' : ''} · method ${r.method || '—'} · ${r.ms ? (r.ms / 1000).toFixed(1) + ' s' : ''}`);
    if (r.libFit) lines.push(`Libration fit: sub-Earth lat ${r.libFit.lat}° lon ${r.libFit.lon}° (start ${r.libFit.from.lat.toFixed(2)}, ${r.libFit.from.lon.toFixed(2)}) · position error ${r.libFit.rmsStartKm} km → ${r.libFit.rmsKm} km rms over ${r.libFit.n} features`);
    if (r.fine) lines.push('Fine alignment: ' + r.fine.map(s => s.pass ? `pass ${s.pass}: ${s.used}/${s.measured} spots, mean shift ${s.meanShiftPx} px` : '').filter(Boolean).join(' · ') + (r.fineError ? ' · error: ' + r.fineError : ''));
    if (r.warp) lines.push(r.warp.fine ? `Correction mesh (fine alignment): ${r.warp.w}×${r.warp.h} grid · max offset ${r.warp.maxOff.toFixed(1)} px` : `Residual mesh: ${r.warp.w}×${r.warp.h} grid · max offset ${r.warp.maxOff.toFixed(1)} px · rms ${r.warp.rmsBefore.toFixed(2)} → ${r.warp.rmsAfter.toFixed(2)} px`);
    else if (r.ok) lines.push('Residual mesh: not needed (no systematic distortion found)');
    if (r.ok) lines.push(`Best match: ${r.inliers} matched features (next best orientation ${r.second}) · image correlation ${r.ncc != null ? r.ncc.toFixed(3) : '—'} · ${r.mirror ? 'mirrored' : 'not mirrored'}`);
    const log = r.log || [], tries = log.filter(e => e.k === 'try'), refs = log.filter(e => e.k === 'ref');
    lines.push(`Reference renders: ${refs.length} · match attempts: ${tries.length} (accept rule: ≥25 matches & 2× the other orientation & correlation > 0.3, or ≥10 matches & correlation ≥ 0.5)`);
    const top = [...tries].sort((a, b) => (b.inl - b.second) - (a.inl - a.second) || b.ncc - a.ncc).slice(0, 15);
    lines.push('Best attempts:  colong  ref  imgpx  imgfeat  matches  other  correl  mirrored  accepted');
    for (const t of top) lines.push(`                ${String(t.col).padStart(6)}  ${String(t.refSize).padStart(4)}  ${String(Math.round(t.L)).padStart(5)}  ${String(t.imgFeats).padStart(7)}  ${String(t.inl).padStart(7)}  ${String(t.second).padStart(5)}  ${t.ncc.toFixed(2).padStart(6)}  ${t.mirror ? 'yes' : 'no '}       ${t.ok ? 'yes' : 'no'}`);
  } else lines.push('', '== Last automatic run', L.t0 ? 'Still running.' : 'No finished run yet.');
  return lines.join('\n');
}
function openDiag(L) {
  const r = L.lastRes;
  $('#diagTitle').textContent = 'Diagnostics – ' + L.name;
  const pics = $('#diagPics'); pics.innerHTML = '';
  const add = (title, el) => { const f = document.createElement('figure'); f.appendChild(el); const c = document.createElement('figcaption'); c.textContent = title; f.appendChild(c); pics.appendChild(f); };
  const ic = document.createElement('canvas'), k = Math.min(1, 360 / Math.max(L.texCanvas.width, L.texCanvas.height));
  ic.width = Math.round(L.texCanvas.width * k); ic.height = Math.round(L.texCanvas.height * k); ic.getContext('2d').drawImage(L.texCanvas, 0, 0, ic.width, ic.height);
  add('Your image', ic);
  if (r && r.thumbs) {
    add(`Rendered reference (colongitude ${r.thumbs.col}°) – ${r.ok ? 'matched area' : 'best (rejected) guess'}`, grayCanvas(r.thumbs.disc, r.thumbs.quad));
    if (r.thumbs.crop) add(r.ok ? 'Reference seen the way your image is (should look like it)' : 'Reference at the best (rejected) guess, in your image’s frame', grayCanvas(r.thumbs.crop));
  }
  $('#diagText').value = diagReport(L);
  $('#diag').classList.add('open');
}
$('#diagClose').onclick = () => $('#diag').classList.remove('open');
$('#diagCopy').onclick = async () => {
  const t = $('#diagText'); t.select();
  try { await navigator.clipboard.writeText(t.value); toast('Report copied – paste it into the chat'); }
  catch (e) { try { document.execCommand('copy'); toast('Report copied – paste it into the chat'); } catch (e2) { toast('Select the text and copy it with Ctrl/⌘+C'); } }
};
$('#diagRerun').onclick = () => { const L = layers.find(l => $('#diagTitle').textContent.endsWith(l.name)); $('#diag').classList.remove('open'); if (L) { L.manual = false; L.handAdjusted = false; runRegistration(L); } };

// ---------------------------------------------------------------- PNG metadata (tEXt + eXIf chunks)
const APP_NAME = `The Lunar Image Inspector v${APP_VERSION}`, APP_BY = 'Rudi Bjørn Rasmussen', APP_URL = 'https://astronet.dk/lunar-image-inspector/';
const CRC_T = (() => { const t = new Uint32Array(256); for (let n = 0; n < 256; n++) { let c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xEDB88320 ^ (c >>> 1) : c >>> 1; t[n] = c >>> 0; } return t; })();
function crc32(bytes) { let c = 0xFFFFFFFF; for (let i = 0; i < bytes.length; i++) c = CRC_T[(c ^ bytes[i]) & 0xFF] ^ (c >>> 8); return (c ^ 0xFFFFFFFF) >>> 0; }
function pngChunk(type, data) {
  const out = new Uint8Array(12 + data.length), dv = new DataView(out.buffer);
  dv.setUint32(0, data.length); for (let i = 0; i < 4; i++) out[4 + i] = type.charCodeAt(i);
  out.set(data, 8); dv.setUint32(8 + data.length, crc32(out.subarray(4, 8 + data.length))); return out;
}
const latin1 = s => Uint8Array.from(s, ch => { const c = ch.charCodeAt(0); return c < 256 ? c : 63; });
function tEXt(key, text) { const k = latin1(key), t = latin1(text), d = new Uint8Array(k.length + 1 + t.length); d.set(k); d.set(t, k.length + 1); return pngChunk('tEXt', d); }
// minimal big-endian EXIF/TIFF block with ASCII tags (UTF-8 text, as most tools read it)
function exifBlock(tags) {
  // ASCII tags carry UTF-8 text; tags 0x9C9x (Windows "XP" tags) carry UCS-2 so Windows Explorer shows æøå correctly
  const enc = new TextEncoder(), ucs2 = s => { const b = new Uint8Array(s.length * 2 + 2); for (let i = 0; i < s.length; i++) { const c = s.charCodeAt(i); b[2 * i] = c & 255; b[2 * i + 1] = c >> 8; } return b; };
  const entries = tags.map(([tag, s]) => [tag, tag >= 0x9C9B && tag <= 0x9C9F ? ucs2(s) : enc.encode(s + '\0')]).sort((a, b) => a[0] - b[0]);
  const ifdSize = 2 + entries.length * 12 + 4; let dataOff = 8 + ifdSize;
  const total = dataOff + entries.reduce((a, e) => a + (e[1].length > 4 ? e[1].length + (e[1].length & 1) : 0), 0);
  const b = new Uint8Array(total), dv = new DataView(b.buffer);
  b[0] = 0x4D; b[1] = 0x4D; dv.setUint16(2, 42); dv.setUint32(4, 8); dv.setUint16(8, entries.length);
  entries.forEach(([tag, v], i) => {
    const o = 10 + i * 12; dv.setUint16(o, tag); dv.setUint16(o + 2, tag >= 0x9C9B && tag <= 0x9C9F ? 1 : 2); dv.setUint32(o + 4, v.length);
    if (v.length <= 4) b.set(v, o + 8); else { dv.setUint32(o + 8, dataOff); b.set(v, dataOff); dataOff += v.length + (v.length & 1); }
  });
  dv.setUint32(10 + entries.length * 12, 0);
  return b;
}
async function withPngMeta(blob, info) {
  try {
    const src = new Uint8Array(await blob.arrayBuffer());
    // find IEND (last 12 bytes in a normal PNG)
    let iend = src.length - 12;
    if (String.fromCharCode(...src.subarray(iend + 4, iend + 8)) !== 'IEND') return blob;
    const desc = `${info || 'Lunar image'} - annotated with ${APP_NAME} by ${APP_BY} - ${APP_URL}`;
    const chunks = [
      tEXt('Software', `${APP_NAME} by ${APP_BY}`), tEXt('Source', APP_URL), tEXt('Description', desc), tEXt('Comment', `${APP_NAME} by ${APP_BY} - ${APP_URL}`),
      pngChunk('eXIf', exifBlock([[0x010E, desc], [0x0131, `${APP_NAME} by ${APP_BY} - ${APP_URL}`], [0x9C9C, desc], [0x9C9F, `${APP_NAME} by ${APP_BY}`]])),
    ];
    return new Blob([src.subarray(0, iend), ...chunks, src.subarray(iend)], { type: 'image/png' });
  } catch (e) { return blob; }
}

// ---------------------------------------------------------------- PNG export
function inImage(L, p) {
  const q = sphereToImg(L, p); if (!q) return null;
  if (q[0] < 0 || q[1] < 0 || q[0] >= L.gw || q[1] >= L.gh) return null;
  const mx = Math.floor(q[0] / L.gw * L.mask.w), my = Math.floor(q[1] / L.gh * L.mask.h);
  return L.mask.data[my * L.mask.w + mx] ? q : null;
}
function siteInImages(s) { return layers.some(L => L.visible && L.placed && inImage(L, s.p)); }
function exportStamp() { const d = new Date(); return d.toISOString().slice(0, 16).replace(/[-:T]/g, ''); }
function footer(g, W, y, H, lines) {
  g.fillStyle = '#0a101d'; g.fillRect(0, y, W, H);
  g.fillStyle = '#ffbf5e'; g.fillRect(0, y, W, Math.max(2, H * 0.04));
  const fs = Math.round(H * 0.24);
  g.textAlign = 'left'; g.textBaseline = 'middle';
  g.font = `600 ${fs}px "Space Grotesk", sans-serif`; g.fillStyle = '#e8edf6'; g.fillText(lines[0], fs, y + H * 0.34);
  g.font = `${Math.round(fs * 0.72)}px "Space Grotesk", sans-serif`; g.fillStyle = '#8a96ab'; g.fillText(lines[1], fs, y + H * 0.7);
  g.textAlign = 'right'; g.font = `italic ${Math.round(fs * 0.85)}px "Cormorant Garamond", serif`; g.fillStyle = '#ffbf5e';
  g.fillText(`${APP_NAME} · by ${APP_BY} · astronet.dk/lunar-image-inspector`, W - fs, y + H * 0.34);
  g.font = `${Math.round(fs * 0.6)}px "Space Grotesk", sans-serif`; g.fillStyle = '#6b7790';
  g.fillText('Names: IAU/USGS Gazetteer · Data: NASA LRO (LROC: GSFC/ASU, LOLA: GSFC/MIT) · Landing sites: LROC & mission data', W - fs, y + H * 0.7);
}
// The user's own image at full analysis resolution, with outlines and names drawn in image coordinates
function exportImage(L) {
  if (!L.placed) { toast('Place the image first'); return; }
  const c = annotate(L, false, null, exportLabelScale(L)); // just the image with its annotations – no caption strip
  c.toBlob(async b => showExport(b && await withPngMeta(b, `${L.name}${L.time != null ? ', ' + fmtUTC(L.time) + ' UTC' : ''}`), L.name.replace(/\.[^.]+$/, '') + '_annotated.png'), 'image/png');
}
// The image at full resolution with grid, landing sites, names and outlines drawn on it (label settings from the panel)
// Label scale for an export, so it shows the same names as the screen does: image pixels per screen pixel in the 2D view,
// or where the image sits on the globe. Never finer than 1 (text at least 13 px) nor coarser than the old default.
function exportLabelScale(L) {
  const W = L.texCanvas.width, k = W / L.gw, def = Math.max(1, W / 1400);
  let u = null;
  if (V2.L === L) u = 1 / V2.s;
  else {
    const a = screenOf(imgToSphere(L, L.gw / 2, L.gh / 2)), b = screenOf(imgToSphere(L, L.gw / 2 + 50, L.gh / 2)), c2 = screenOf(imgToSphere(L, L.gw / 2, L.gh / 2 + 50));
    if (a && b && c2) { const d = Math.max(Math.hypot(b.x - a.x, b.y - a.y), Math.hypot(c2.x - a.x, c2.y - a.y)); if (d > 0.5) u = 50 * k / d; }
  }
  return u == null || !isFinite(u) ? def : Math.max(1, Math.min(def, u));
}
function annotate(L, withFooter, view, uExport) {
  const src = L.texCanvas, W = src.width, H = src.height, k = W / L.gw; // texture px per analysis px
  // view: draw only the overlays onto view.ctx, sized for the screen (2D view); otherwise a new canvas at image resolution
  const FH = withFooter ? Math.round(Math.max(56, W * 0.05)) : 0;
  let c = null, g, u;
  if (view) { g = view.ctx; g.setTransform(view.s * view.d, 0, 0, view.s * view.d, view.x * view.d, view.y * view.d); u = 1 / view.s; g.beginPath(); g.rect(0, 0, W, H); g.clip(); }
  else { c = document.createElement('canvas'); c.width = W; c.height = H + FH; g = c.getContext('2d'); g.drawImage(src, 0, 0); u = uExport || Math.max(1, W / 1400); }
  const placed = [], ptsOf = (pts) => pts.map(p => { const q = sphereToImg(L, p); return q && q[0] > -50 && q[1] > -50 && q[0] < L.gw + 50 && q[1] < L.gh + 50 ? [q[0] * k, q[1] * k] : null; });
  const poly = (pp, col, w, dash) => { g.strokeStyle = col; g.lineWidth = w; g.setLineDash(dash || []); g.beginPath(); let pen = false; for (const q of pp) { if (!q) { pen = false; continue; } pen ? g.lineTo(q[0], q[1]) : g.moveTo(q[0], q[1]); pen = true; } g.stroke(); g.setLineDash([]); };
  let hitF = null;
  const text = (t, x, y, col, size, weight, italic) => {
    g.font = `${italic ? 'italic ' : ''}${weight || 600} ${size}px "Space Grotesk", sans-serif`;
    const tw = g.measureText(t).width, box = [x - tw / 2 - 3 * u, y - size / 2 - 2 * u, x + tw / 2 + 3 * u, y + size / 2 + 2 * u];
    if (placed.some(b => !(box[2] < b[0] || box[0] > b[2] || box[3] < b[1] || box[1] > b[3]))) return false;
    placed.push(box); if (view && hitF) view.hits.push({ box, f: hitF }); g.textAlign = 'center'; g.textBaseline = 'middle'; g.lineJoin = 'round';
    g.strokeStyle = 'rgba(0,0,0,.85)'; g.lineWidth = Math.max(2.5 * u, size / 4); g.strokeText(t, x, y); g.fillStyle = col; g.fillText(t, x, y); return true;
  };
  // latitude / longitude grid
  if ($('#optGrid').checked) {
    const span = L.kmPerPx * L.W / 1737.4 / RAD * (view ? Math.min(1, view.vw / view.s / W) : 1), step = span > 40 ? 10 : span > 12 ? 5 : span > 5 ? 2 : 1;
    for (let lat = -90 + step; lat < 90; lat += step) { const pp = []; for (let lon = -180; lon <= 180; lon += step / 10) pp.push(P(lat, lon)); poly(ptsOf(pp), 'rgba(127,208,255,.45)', u); }
    for (let lon = -180; lon < 180; lon += step) { const pp = []; for (let lat = -90; lat <= 90; lat += step / 10) pp.push(P(lat, lon)); poly(ptsOf(pp), 'rgba(127,208,255,.45)', u); }
    for (let lat = -90 + step; lat < 90; lat += step) for (let lon = -180; lon < 180; lon += step) {
      const q = inImage(L, P(lat, lon)); if (!q) continue;
      text(`${Math.abs(lat)}°${lat > 0 ? 'N' : lat < 0 ? 'S' : ''} ${Math.abs(lon)}°${lon > 0 ? 'E' : lon < 0 ? 'W' : ''}`, q[0] * k, q[1] * k - 8 * u, 'rgba(170,220,255,.95)', 10 * u, 500);
    }
  }
  // landing sites
  if ($('#optSites').checked) for (const s of SITES) {
    if (!siteOn[s.g]) continue; const q = inImage(L, s.p); if (!q) continue;
    const x = q[0] * k, y = q[1] * k, col = SITE_GROUPS[s.g].color;
    g.strokeStyle = '#000'; g.lineWidth = 4 * u; g.beginPath(); g.moveTo(x, y); g.lineTo(x, y - 22 * u); g.stroke();
    g.strokeStyle = col; g.lineWidth = 2 * u; g.beginPath(); g.moveTo(x, y); g.lineTo(x, y - 22 * u); g.stroke();
    g.fillStyle = col; g.beginPath(); g.moveTo(x, y - 22 * u); g.lineTo(x + 13 * u, y - 17 * u); g.lineTo(x, y - 12 * u); g.fill();
    placed.push([x - 4 * u, y - 24 * u, x + 14 * u, y + 3 * u]);
    g.font = `600 ${13 * u}px "Space Grotesk"`; const tw = g.measureText(s.name).width;
    text(s.name, x + 18 * u + tw / 2, y - 17 * u, col, 13 * u);
  }
  // named features, largest first, as many as fit
  const minPx = (46 - +$('#optDensity').value * 0.42) * u, rings = $('#optRings').checked;
  for (const i of L.covered) {
    const f = FEATS[i]; if (!typeOn[f.t]) continue;
    const q = inImage(L, f.p); if (!q) continue;
    const dpx = f.d / (L.kmPerPx * L.W / W);
    if (dpx < (f.t === 's' ? minPx * 1.6 : f.t === 'm' ? minPx * 0.6 : minPx)) continue;
    const big = f.t === 'm', dps = dpx / u, size = (big ? Math.min(17, 11 + dps / 60) : Math.min(15, 10.5 + dps / 90)) * u; // same sizes as on the globe
    const x = q[0] * k, y = q[1] * k, label = big ? f.name.toUpperCase() : f.name;
    hitF = f; const ok = text(label, x, y, TYPES[f.t].color, size, f.t === 's' ? 400 : 600, big); hitF = null;
    if (!ok) continue;
    if (rings && (f.t === 'c' || f.t === 's') && dpx / u > 12) {
      const east = [Math.cos(f.lon * RAD), 0, -Math.sin(f.lon * RAD)], pv = f.p, north = [pv[1] * east[2] - pv[2] * east[1], pv[2] * east[0] - pv[0] * east[2], pv[0] * east[1] - pv[1] * east[0]];
      const rho = f.d / 2 / MOON_KM, cr = Math.cos(rho), sr = Math.sin(rho), pp = [];
      for (let t = 0; t <= 48; t++) { const a = t / 48 * 2 * Math.PI; pp.push([0, 1, 2].map(j => pv[j] * cr + sr * (Math.cos(a) * east[j] + Math.sin(a) * north[j]))); }
      g.globalAlpha = 0.7; poly(ptsOf(pp), TYPES[f.t].color, 1.2 * u); g.globalAlpha = 1;
    }
  }
  if (withFooter && !view) footer(g, W, H, FH, [L.name, `${L.time != null ? fmtUTC(L.time) + ' UTC · ' : ''}${L.mirror ? 'mirrored · ' : ''}${L.kmPerPx.toFixed(2)} km/px · ${L.covered.length} named features in view`]);
  return c;
}
// The current field of view (what you see left of the panel), re-rendered at high resolution
async function exportView() {
  const scale = +$('#fovScale').value, refMode = $('#fovRef').value, withLabels = $('#fovLabels').checked;
  $('#fovOpts').classList.remove('open');
  const pw = panelWidth(), cssW = Math.max(200, innerWidth - pw), cssH = innerHeight;
  const maxDim = Math.min(16384, renderer.capabilities.maxTextureSize || 8192);
  const s = Math.max(1, Math.min(scale, maxDim / innerWidth, maxDim / innerHeight, Math.sqrt(60e6 / (innerWidth * innerHeight))));
  const refWas = refSphere ? { vis: refSphere.visible, op: refSphere.material.uniforms.op.value } : null;
  if (refMode !== 'screen') {
    if (refMode === 'full' && !refSphere) { await toggleRef(true); }
    if (refSphere) { refSphere.visible = refMode === 'full'; refSphere.material.uniforms.op.value = 1; }
  }
  toast('Rendering the export…');
  await new Promise(r => setTimeout(r, 30));
  const W = Math.round(innerWidth * s), H = Math.round(innerHeight * s), cw = Math.round(cssW * s);
  const oldPR = renderer.getPixelRatio(); renderer.setPixelRatio(s); renderer.setSize(innerWidth, innerHeight, false);
  lc.width = W; lc.height = H; updateProj();
  renderer.render(scene, camera);
  const FH = Math.round(Math.max(60, cw * 0.035)), c = document.createElement('canvas'); c.width = cw; c.height = H + FH;
  const g = c.getContext('2d'); g.fillStyle = '#05070c'; g.fillRect(0, 0, cw, H);
  g.drawImage(canvas, 0, 0, cw, H, 0, 0, cw, H);
  if (withLabels) { drawLabels(s); g.drawImage(lc, 0, 0, cw, H, 0, 0, cw, H); }
  const cn = camera.position.clone().normalize();
  const lat = Math.asin(cn.y) / RAD, lon = Math.atan2(cn.x, cn.z) / RAD;
  footer(g, cw, H, FH, [layers.filter(l => l.placed && l.visible).map(l => l.name).join(', ') || 'Lunar globe',
    `View centre ${Math.abs(lat).toFixed(1)}° ${lat >= 0 ? 'N' : 'S'}, ${Math.abs(lon).toFixed(1)}° ${lon >= 0 ? 'E' : 'W'} · ${view.southUp ? 'south up' : 'north up'}${view.mirror ? ', mirrored' : ''} · reference map ${refMode === 'none' ? 'off' : refMode === 'full' ? 'full brightness' : 'as on screen'} · exported ${new Date().toISOString().slice(0, 16).replace('T', ' ')} UTC`]);
  if (refSphere && refWas) { refSphere.visible = refWas.vis; refSphere.material.uniforms.op.value = refWas.op; }
  else if (refSphere && !refWas) { refSphere.visible = $('#optRef').checked; refSphere.material.uniforms.op.value = refOpacity(); }
  renderer.setPixelRatio(oldPR); resize(); dirty = true;
  c.toBlob(async b => showExport(b && await withPngMeta(b, 'View of the Moon'), `lunar-view_${exportStamp()}.png`), 'image/png');
}
let exportURL = null, exportBlob = null, exportName = '', dlNS = null;
// inside claude.ai the page saves files through the platform's downloads capability; elsewhere a normal download link is used
(async () => { try { if (window.claude && window.claude.use) dlNS = await window.claude.use('downloads'); } catch (e) { dlNS = null; } })();
async function saveExport() {
  if (dlNS) {
    try { await dlNS.save({ filename: exportName, data: exportBlob }); toast('Saved ' + exportName); }
    catch (e) { if (e && e.code !== 'declined') toast('Could not save: ' + (e.message || e.code || e) + ' – right-click the picture and choose “Save image as…”'); }
  } else { try { $('#expLink').click(); } catch (e) { /* right-click → Save image as */ } }
}
function showExport(blob, name) {
  if (!blob) { toast('Export failed'); return; }
  if (exportURL) URL.revokeObjectURL(exportURL);
  exportURL = URL.createObjectURL(blob); exportBlob = blob; exportName = name;
  $('#expImg').src = exportURL; $('#expLink').href = exportURL; $('#expLink').download = name; $('#expName').textContent = `${name} · ${(blob.size / 1e6).toFixed(1)} MB`;
  $('#export').classList.add('open');
}
$('#expSave').onclick = saveExport;
$('#expClose').onclick = () => $('#export').classList.remove('open');
$('#exportView').onclick = () => { $('#fovRef').value = $('#optRef').checked ? 'full' : 'none'; $('#fovOpts').classList.add('open'); };
$('#fovGo').onclick = exportView;
$('#fovCancel').onclick = () => $('#fovOpts').classList.remove('open');

// ---------------------------------------------------------------- manual alignment
const AL = { L: null, pts: [], pending: null, view: { s: 1, x: 0, y: 0 }, img: null };
const ac = $('#alignCanvas'), ag = ac.getContext('2d');
function openAlign(L) {
  AL.L = L; AL.pts = []; AL.pending = null; AL.img = L.texCanvas;
  $('#alignTitle').textContent = 'Align manually – ' + L.name;
  $('#modal').classList.add('open'); $('#pending').hidden = true; $('#alignMsg').textContent = ''; $('#mirSel').value = 'auto';
  requestAnimationFrame(() => { fitAlign(); renderPairs(); drawAlign(); });
}
function fitAlign() {
  const r = ac.getBoundingClientRect(); ac.width = r.width * devicePixelRatio; ac.height = r.height * devicePixelRatio;
  const s = Math.min(r.width / AL.img.width, r.height / AL.img.height);
  AL.view = { s, x: (r.width - AL.img.width * s) / 2, y: (r.height - AL.img.height * s) / 2 };
}
function drawAlign() {
  const dpr = devicePixelRatio, V = AL.view; ag.setTransform(dpr, 0, 0, dpr, 0, 0);
  ag.fillStyle = '#000'; ag.fillRect(0, 0, ac.width, ac.height);
  ag.drawImage(AL.img, V.x, V.y, AL.img.width * V.s, AL.img.height * V.s);
  const k = AL.img.width / AL.L.gw; // gray px -> tex px
  const mark = (p, col, label) => {
    const x = V.x + p.x * k * V.s, y = V.y + p.y * k * V.s;
    ag.strokeStyle = col; ag.lineWidth = 2; ag.beginPath(); ag.arc(x, y, 9, 0, 7); ag.stroke();
    ag.beginPath(); ag.moveTo(x - 14, y); ag.lineTo(x - 5, y); ag.moveTo(x + 5, y); ag.lineTo(x + 14, y); ag.moveTo(x, y - 14); ag.lineTo(x, y - 5); ag.moveTo(x, y + 5); ag.lineTo(x, y + 14); ag.stroke();
    if (label) { ag.font = '600 13px "Space Grotesk"'; ag.lineWidth = 3.5; ag.strokeStyle = '#000'; ag.strokeText(label, x + 13, y - 11); ag.fillStyle = col; ag.fillText(label, x + 13, y - 11); }
  };
  AL.pts.forEach((p, i) => mark(p, '#ffbf5e', `${i + 1}. ${p.name}`));
  if (AL.pending) mark(AL.pending, '#7fd0ff', '?');
}
let panState = null;
ac.addEventListener('pointerdown', ev => { panState = { x: ev.clientX, y: ev.clientY, vx: AL.view.x, vy: AL.view.y, moved: false }; ac.setPointerCapture(ev.pointerId); });
ac.addEventListener('pointermove', ev => {
  if (!panState) return; const dx = ev.clientX - panState.x, dy = ev.clientY - panState.y;
  if (Math.hypot(dx, dy) > 4) panState.moved = true;
  if (panState.moved) { AL.view.x = panState.vx + dx; AL.view.y = panState.vy + dy; drawAlign(); }
});
ac.addEventListener('pointerup', ev => {
  const st = panState; panState = null; if (!st || st.moved) return;
  const r = ac.getBoundingClientRect(), k = AL.img.width / AL.L.gw;
  const x = (ev.clientX - r.left - AL.view.x) / AL.view.s / k, y = (ev.clientY - r.top - AL.view.y) / AL.view.s / k;
  if (x < 0 || y < 0 || x > AL.L.gw || y > AL.L.gh) return;
  AL.pending = { x, y }; $('#pending').hidden = false; $('#pendingName').value = ''; $('#pendingName').focus(); drawAlign();
});
ac.addEventListener('wheel', ev => {
  ev.preventDefault(); const r = ac.getBoundingClientRect(), mx = ev.clientX - r.left, my = ev.clientY - r.top;
  const f = Math.exp(-ev.deltaY * 0.0015), V = AL.view;
  V.x = mx - (mx - V.x) * f; V.y = my - (my - V.y) * f; V.s *= f; drawAlign();
}, { passive: false });
function addPending() {
  const nm = $('#pendingName').value.trim(); if (!AL.pending || !nm) return;
  const f = FEATS.find(f => f.name.toLowerCase() === nm.toLowerCase());
  if (!f) { msg(`Unknown feature “${nm}”. Pick a name from the list.`, true); return; }
  AL.pts.push({ ...AL.pending, name: f.name, f }); AL.pending = null; $('#pending').hidden = true; msg(''); renderPairs(); drawAlign();
}
$('#pendingAdd').onclick = addPending;
$('#pendingName').addEventListener('keydown', e => { if (e.key === 'Enter') addPending(); if (e.key === 'Escape') { AL.pending = null; $('#pending').hidden = true; drawAlign(); } });
function renderPairs() {
  $('#pairs').innerHTML = AL.pts.map((p, i) => `<li>${esc(p.name)} <span style="color:var(--faint)">(${p.x.toFixed(0)}, ${p.y.toFixed(0)})</span><button class="btn" data-i="${i}">✕</button></li>`).join('');
  $('#pairs').querySelectorAll('button').forEach(b => b.onclick = () => { AL.pts.splice(+b.dataset.i, 1); renderPairs(); drawAlign(); });
}
function msg(t, bad) { $('#alignMsg').textContent = t; $('#alignMsg').className = bad ? 'bad' : ''; }
$('#alignClear').onclick = () => { AL.pts = []; renderPairs(); drawAlign(); };
$('#alignClose').onclick = () => $('#modal').classList.remove('open');
$('#alignApply').onclick = () => {
  const L = AL.L, mode = $('#mirSel').value, n = AL.pts.length;
  if (n < 2 || (mode === 'auto' && n < 3)) { msg(mode === 'auto' ? 'Add at least 3 points, or choose mirroring and add 2.' : 'Add at least 2 points.', true); return; }
  const earth = L.time != null ? window.Ephem.compute(new Date(L.time)).earth : (L.earth || { lat: 0, lon: 0 });
  const B = basis(earth);
  const src = [], dst = [];
  for (const p of AL.pts) {
    const q = p.f.p, Z = q[0] * B.e[0] + q[1] * B.e[1] + q[2] * B.e[2];
    if (Z < 0) { msg(`${p.name} is on the far side of the Moon.`, true); return; }
    src.push([p.x, p.y]); dst.push([q[0] * B.a[0] + q[1] * B.a[1] + q[2] * B.a[2], q[0] * B.u[0] + q[1] * B.u[1] + q[2] * B.u[2]]);
  }
  const fits = [];
  if (mode !== 'yes') fits.push({ mirror: false, ...fitSim(src, dst, true) });   // normal image: reflection between (x,y↓) and (X,Y↑)
  if (mode !== 'no') fits.push({ mirror: true, ...fitSim(src, dst, false) });
  fits.sort((a, b) => a.rms - b.rms);
  const best = fits[0];
  const kmRms = best.rms * MOON_KM;
  L.manual = true; L.handAdjusted = false; if (adj.L === L) endAdjust();
  applyPlacement(L, best.T, earth, best.mirror, `manual, ${n} points, fit error ${kmRms.toFixed(1)} km`);
  $('#modal').classList.remove('open'); focusLayer(L);
};
function fitSim(src, dst, reflect) {
  // proper:  X = a x - b y + c, Y = b x + a y + d ; reflect: X = a x + b y + c, Y = b x - a y + d
  let mx = 0, my = 0, mX = 0, mY = 0; const n = src.length;
  for (let i = 0; i < n; i++) { mx += src[i][0]; my += src[i][1]; mX += dst[i][0]; mY += dst[i][1]; }
  mx /= n; my /= n; mX /= n; mY /= n;
  let sa = 0, sb = 0, ss = 0;
  for (let i = 0; i < n; i++) {
    const x = src[i][0] - mx, y = (src[i][1] - my) * (reflect ? -1 : 1), X = dst[i][0] - mX, Y = dst[i][1] - mY;
    sa += x * X + y * Y; sb += x * Y - y * X; ss += x * x + y * y;
  }
  const a = sa / ss, b = sb / ss;
  // in terms of y' = ±y
  const sgn = reflect ? -1 : 1;
  const T = [a, -b * sgn, 0, b, a * sgn, 0];
  T[2] = mX - (T[0] * mx + T[1] * my); T[5] = mY - (T[3] * mx + T[4] * my);
  let e = 0; for (let i = 0; i < n; i++) { const X = T[0] * src[i][0] + T[1] * src[i][1] + T[2], Y = T[3] * src[i][0] + T[4] * src[i][1] + T[5]; e += (X - dst[i][0]) ** 2 + (Y - dst[i][1]) ** 2; }
  return { T, rms: Math.sqrt(e / n) };
}

// ---------------------------------------------------------------- drag & drop, buttons
let dragDepth = 0;
addEventListener('dragenter', e => { if ([...e.dataTransfer.types].includes('Files')) { dragDepth++; document.body.classList.add('dragging'); e.preventDefault(); } });
addEventListener('dragleave', () => { if (--dragDepth <= 0) { dragDepth = 0; document.body.classList.remove('dragging'); } });
addEventListener('dragover', e => e.preventDefault());
addEventListener('drop', e => { e.preventDefault(); dragDepth = 0; document.body.classList.remove('dragging'); if (e.dataTransfer.files.length) addFiles([...e.dataTransfer.files]); });
$('#file').onchange = e => { addFiles([...e.target.files]); e.target.value = ''; };
$('#dropHint .inner').onclick = e => { if (!e.target.closest('.x')) $('#file').click(); };
$('#dropHintClose').onclick = e => { e.stopPropagation(); $('#dropHint').classList.add('faded'); };
// the hint fades away after 4 s in any case (dragging a file over the page shows it again)
let hintTimer = null;
function armHintFade() { clearTimeout(hintTimer); $('#dropHint').classList.remove('faded'); hintTimer = setTimeout(() => $('#dropHint').classList.add('faded'), 4000); }
armHintFade();
$('#addBtn').onclick = () => $('#file').click();
$('#collapseBtn').onclick = () => { $('#panel').classList.toggle('collapsed'); resize(); if (V2.L) draw2D(); };
$('#resetView').onclick = () => flyTo(new THREE.Vector3(0, 0, 1), fitDist);
$('#optInside').onchange = $('#optRings').onchange = $('#optDensity').oninput = () => dirty = true;
$('#optRef').onchange = e => toggleRef(e.target.checked);
$('#optRefOp').oninput = () => { if (!$('#optRef').checked) { $('#optRef').checked = true; toggleRef(true); } else if (refSphere) { refSphere.material.uniforms.op.value = refOpacity(); dirty = true; } };
$('#optGrid').onchange = $('#optPoles').onchange = () => dirty = true;
document.querySelectorAll('#orient button').forEach(b => b.onclick = () => {
  view.southUp = b.dataset.v === 'south';
  document.querySelectorAll('#orient button').forEach(x => x.classList.toggle('on', x === b));
  applyView();
});
$('#optMirror').onchange = e => { view.mirror = e.target.checked; applyView(); };
$('#infoBtn').onclick = () => $('#info').classList.add('open');
$('#infoClose').onclick = () => $('#info').classList.remove('open');
$('#info').onclick = e => { if (e.target.id === 'info') $('#info').classList.remove('open'); };
addEventListener('keydown', e => { if (e.key === 'Escape') { $('#info').classList.remove('open'); $('#diag').classList.remove('open'); $('#export').classList.remove('open'); $('#fovOpts').classList.remove('open'); } });
for (const [k, t] of Object.entries(TYPES)) {
  const c = document.createElement('span'); c.className = 'chip'; c.innerHTML = `<i style="background:${t.color}"></i>${t.name}`;
  c.onclick = () => { typeOn[k] = !typeOn[k]; c.classList.toggle('off', !typeOn[k]); dirty = true; };
  $('#chips').appendChild(c);
}
// ---------------------------------------------------------------- 2D view of one image with annotations
const V2 = { L: null, src: null, s: 1, x: 0, y: 0, labels: true, hits: [], ptrs: new Map(), pinch: null, deb: null };
const v2c = $('#v2canvas'), v2g = v2c.getContext('2d');
function open2D(L) {
  if (!L.placed) { toast('Place the image first – the 2D view needs to know where the image is'); return; }
  V2.L = L; $('#v2name').textContent = L.name;
  $('#v2info').textContent = `${L.time != null ? fmtUTC(L.time) + ' UTC · ' : ''}${L.mirror ? 'mirrored · ' : ''}${L.kmPerPx.toFixed(2)} km/px`;
  place2D(); $('#view2d').classList.add('open'); sync2DButtons(); $('#v2labels').checked = V2.labels;
  render2D(); fit2D();
}
function sync2DButtons() {
  for (const L of layers) { const b = L.el.querySelector('[data-a="2d"]'); const on = V2.L === L;
    b.textContent = on ? '3D' : '2D'; b.classList.toggle('on', on);
    b.title = on ? 'Back to the 3D globe' : '2D view: the image itself with names and outlines – zoom, pan and export as PNG'; }
}
function close2D() { $('#view2d').classList.remove('open'); V2.L = null; V2.src = null; V2.labT = null; sync2DButtons(); $('#v2read').innerHTML = ''; }
function render2D() { if (V2.L) { V2.src = V2.L.texCanvas; V2.labT = null; draw2D(); } }
// overlays are drawn crisp at screen resolution; while zooming/panning the last overlay is stretched, then redrawn
function labels2D() {
  V2.labTimer = null; if (!V2.L) return;
  const d = devicePixelRatio || 1, lab = V2.lab || (V2.lab = document.createElement('canvas'));
  lab.width = v2c.width; lab.height = v2c.height; const ctx = lab.getContext('2d');
  V2.hits = [];
  if (V2.labels) annotate(V2.L, false, { ctx, s: V2.s, x: V2.x, y: V2.y, d, vw: v2c.width / d, hits: V2.hits });
  V2.labT = { s: V2.s, x: V2.x, y: V2.y, w: lab.width, h: lab.height }; draw2D(true);
}
function place2D() { const pw = panelWidth(); $('#view2d').style.paddingRight = pw + 'px'; $('#v2help').style.right = (pw + 16) + 'px'; }
function size2D() {
  const r = v2c.getBoundingClientRect(), d = devicePixelRatio || 1;
  if (v2c.width !== Math.round(r.width * d) || v2c.height !== Math.round(r.height * d)) { v2c.width = Math.round(r.width * d); v2c.height = Math.round(r.height * d); }
  return r;
}
function fit2D() {
  if (!V2.src) return; const r = size2D(), W = V2.src.width, H = V2.src.height;
  V2.s = Math.min(r.width / W, r.height / H) * 0.96; V2.x = (r.width - W * V2.s) / 2; V2.y = (r.height - H * V2.s) / 2; draw2D();
}
function zoom2D(f, cx, cy) {
  const r = v2c.getBoundingClientRect(); if (cx == null) { cx = r.width / 2; cy = r.height / 2; }
  const s = Math.max(0.02, Math.min(16, V2.s * f)); f = s / V2.s;
  V2.x = cx - (cx - V2.x) * f; V2.y = cy - (cy - V2.y) * f; V2.s = s; draw2D();
}
function draw2D(fresh) {
  if (!V2.src) return; place2D(); size2D(); const d = devicePixelRatio || 1;
  v2g.setTransform(1, 0, 0, 1, 0, 0); v2g.fillStyle = '#05070c'; v2g.fillRect(0, 0, v2c.width, v2c.height);
  v2g.setTransform(V2.s * d, 0, 0, V2.s * d, V2.x * d, V2.y * d);
  v2g.imageSmoothingEnabled = V2.s < 2; v2g.imageSmoothingQuality = 'high';
  v2g.drawImage(V2.src, 0, 0);
  const T = V2.labT;
  if (T && V2.labels) { const f = V2.s / T.s; v2g.setTransform(f, 0, 0, f, d * (V2.x - T.x * f), d * (V2.y - T.y * f)); v2g.imageSmoothingEnabled = true; v2g.drawImage(V2.lab, 0, 0); }
  v2g.setTransform(d, 0, 0, d, 0, 0); draw2DOverlay();
  $('#v2zoom').textContent = Math.round(V2.s * 100) + '%';
  if (!fresh && (!T || T.s !== V2.s || T.x !== V2.x || T.y !== V2.y || T.w !== v2c.width || T.h !== v2c.height)) { clearTimeout(V2.labTimer); V2.labTimer = setTimeout(labels2D, T ? 110 : 0); }
}
// 2D view: sphere point <-> screen position
function v2Screen(p) { const L = V2.L, q = sphereToImg(L, p); if (!q) return null; const k = L.texCanvas.width / L.gw; return [V2.x + q[0] * k * V2.s, V2.y + q[1] * k * V2.s]; }
function v2Sphere(sx, sy) {
  const L = V2.L, r = v2c.getBoundingClientRect(), k = L.texCanvas.width / L.gw;
  const x = (sx - r.left - V2.x) / V2.s / k, y = (sy - r.top - V2.y) / V2.s / k; let xx = x, yy = y;
  if (L.warp) { const o = warpAt(L, x, y); xx -= o[0]; yy -= o[1]; }
  const T = L.T, X = T[0] * xx + T[1] * yy + T[2], Y = T[3] * xx + T[4] * yy + T[5];
  if (X * X + Y * Y >= 1) return null;
  return imgToSphere(L, x, y);
}
function circlePts(f, n) {
  const east = [Math.cos(f.lon * RAD), 0, -Math.sin(f.lon * RAD)], pv = f.p, north = [pv[1] * east[2] - pv[2] * east[1], pv[2] * east[0] - pv[0] * east[2], pv[0] * east[1] - pv[1] * east[0]];
  const rho = f.d / 2 / MOON_KM, cr = Math.cos(rho), sr = Math.sin(rho), pp = [];
  for (let t = 0; t <= n; t++) { const a = t / n * 2 * Math.PI; pp.push([0, 1, 2].map(j => pv[j] * cr + sr * (Math.cos(a) * east[j] + Math.sin(a) * north[j]))); }
  return pp;
}
function draw2DOverlay() {
  const g = v2g, f = FI.f, line = (pts, w, col, dash) => { g.strokeStyle = col; g.lineWidth = w; g.setLineDash(dash || []); g.beginPath(); let pen = false; for (const p of pts) { const q = v2Screen(p); if (!q) { pen = false; continue; } pen ? g.lineTo(q[0], q[1]) : g.moveTo(q[0], q[1]); pen = true; } g.stroke(); g.setLineDash([]); };
  if (f && (f.t === 'c' || f.t === 's') && f.d > 0) { const pp = circlePts(f, 64); line(pp, 4.5, 'rgba(0,0,0,.6)', [7, 5]); line(pp, 2.2, '#ffbf5e', [7, 5]); }
  if (f) { const q = v2Screen(f.p); if (q) { g.strokeStyle = 'rgba(0,0,0,.7)'; g.lineWidth = 4.5; g.beginPath(); g.arc(q[0], q[1], 6, 0, 7); g.stroke(); g.strokeStyle = '#ffbf5e'; g.lineWidth = 2; g.beginPath(); g.arc(q[0], q[1], 6, 0, 7); g.stroke(); } }
  if (MS.on && MS.pts.length) {
    const [a, b] = MS.pts; g.lineCap = 'round';
    if (b) { const pts = arcPts(a, b, Math.max(8, Math.ceil(gcKm(a, b) / 5))); line(pts, 5, 'rgba(0,0,0,.7)'); line(pts, 2.2, '#ffbf5e'); }
    for (const p of MS.pts) { const q = v2Screen(p); if (!q) continue; g.fillStyle = '#05070c'; g.strokeStyle = '#ffbf5e'; g.lineWidth = 2.5; g.beginPath(); g.arc(q[0], q[1], 6, 0, 7); g.fill(); g.stroke(); }
    if (b) {
      const m = arcPts(a, b, 2)[1], n = Math.hypot(...m), q = v2Screen(m.map(v => v / n));
      if (q) { const t = fmtDist(gcKm(a, b)); g.font = '700 14px "Space Grotesk"'; const tw = g.measureText(t).width;
        g.fillStyle = 'rgba(5,7,12,.88)'; g.strokeStyle = '#ffbf5e'; g.lineWidth = 1.2; g.beginPath(); g.roundRect(q[0] - tw / 2 - 8, q[1] - 30, tw + 16, 22, 7); g.fill(); g.stroke();
        g.fillStyle = '#ffbf5e'; g.textAlign = 'center'; g.textBaseline = 'middle'; g.fillText(t, q[0], q[1] - 19); }
    }
  }
}
function v2HandleAt(x, y) { if (!MS.on) return -1; const r = v2c.getBoundingClientRect(); for (let i = 0; i < MS.pts.length; i++) { const q = v2Screen(MS.pts[i]); if (q && Math.hypot(q[0] + r.left - x, q[1] + r.top - y) < 12) return i; } return -1; }
function v2Click(ev) {
  if (MS.on) { const p = v2Sphere(ev.clientX, ev.clientY); if (p) addMeasurePoint(p); return; }
  const r = v2c.getBoundingClientRect(), T = V2.labT;
  if (T && V2.labels && V2.hits) {
    const ix = (ev.clientX - r.left - T.x) / T.s, iy = (ev.clientY - r.top - T.y) / T.s, m = 2 / T.s;
    const h = V2.hits.find(h => ix >= h.box[0] - m && ix <= h.box[2] + m && iy >= h.box[1] - m && iy <= h.box[3] + m);
    if (h) { showFeature(h.f); return; }
  }
  const p = v2Sphere(ev.clientX, ev.clientY), f = p && featureAtP(p);
  if (f) showFeature(f); else closeFeature();
}
function read2D(ev) {
  const L = V2.L; if (!L) return; const r = v2c.getBoundingClientRect(), el = $('#v2read');
  const k = L.texCanvas.width / L.gw, ix = (ev.clientX - r.left - V2.x) / V2.s, iy = (ev.clientY - r.top - V2.y) / V2.s;
  if (ix < 0 || iy < 0 || ix > L.texCanvas.width || iy > L.texCanvas.height) { el.innerHTML = ''; return; }
  const x = ix / k, y = iy / k, T = L.T; let xx = x, yy = y;
  if (L.warp) { const o = warpAt(L, x, y); xx -= o[0]; yy -= o[1]; }
  const X = T[0] * xx + T[1] * yy + T[2], Y = T[3] * xx + T[4] * yy + T[5];
  if (X * X + Y * Y >= 1) { el.innerHTML = 'off the Moon'; return; }
  const p = imgToSphere(L, x, y), lat = Math.asin(p[1]) / RAD, lon = Math.atan2(p[0], p[2]) / RAD;
  let best = null;
  for (const f of FEATS) {
    if (f.d <= 0 || !typeOn[f.t]) continue;
    const ang = Math.acos(Math.min(1, f.p[0] * p[0] + f.p[1] * p[1] + f.p[2] * p[2])) * MOON_KM;
    if (ang < f.d / 2 && (!best || f.d < best.d)) best = f;
  }
  el.innerHTML = `${Math.abs(lat).toFixed(2)}° ${lat >= 0 ? 'N' : 'S'}, ${Math.abs(lon).toFixed(2)}° ${lon >= 0 ? 'E' : 'W'}` + (best ? ` · <b>${esc(best.name)}</b> (${best.d.toFixed(0)} km)` : '');
}
v2c.addEventListener('wheel', ev => { ev.preventDefault(); const r = v2c.getBoundingClientRect(); zoom2D(Math.exp(-ev.deltaY * (ev.deltaMode ? 0.05 : 0.0015)), ev.clientX - r.left, ev.clientY - r.top); }, { passive: false });
v2c.addEventListener('pointerdown', ev => {
  v2c.setPointerCapture(ev.pointerId);
  const hi = v2HandleAt(ev.clientX, ev.clientY);
  if (hi >= 0) { V2.mdrag = { i: hi, id: ev.pointerId }; return; }
  V2.ptrs.set(ev.pointerId, [ev.clientX, ev.clientY]); V2.pinch = null; v2c.classList.add('grab');
  V2.down = { x: ev.clientX, y: ev.clientY, t: performance.now(), n: V2.ptrs.size };
});
v2c.addEventListener('pointermove', ev => {
  read2D(ev);
  if (V2.mdrag && V2.mdrag.id === ev.pointerId) { const p = v2Sphere(ev.clientX, ev.clientY); if (p) { MS.pts[V2.mdrag.i] = p; measureUI(); dirty = true; draw2D(); } return; }
  if (MS.on && !V2.ptrs.size) v2c.style.cursor = v2HandleAt(ev.clientX, ev.clientY) >= 0 ? 'grab' : 'crosshair'; else if (!MS.on) v2c.style.cursor = '';
  const prev = V2.ptrs.get(ev.pointerId); if (!prev) return;
  if (V2.ptrs.size === 1) { V2.x += ev.clientX - prev[0]; V2.y += ev.clientY - prev[1]; V2.ptrs.set(ev.pointerId, [ev.clientX, ev.clientY]); draw2D(); return; }
  V2.ptrs.set(ev.pointerId, [ev.clientX, ev.clientY]);
  const [a, b] = [...V2.ptrs.values()], r = v2c.getBoundingClientRect();
  const dist = Math.hypot(a[0] - b[0], a[1] - b[1]), cx = (a[0] + b[0]) / 2 - r.left, cy = (a[1] + b[1]) / 2 - r.top;
  if (V2.pinch) { V2.x += cx - V2.pinch.cx; V2.y += cy - V2.pinch.cy; zoom2D(dist / V2.pinch.d, cx, cy); }
  V2.pinch = { d: dist, cx, cy };
});
const v2up = ev => {
  if (V2.mdrag && V2.mdrag.id === ev.pointerId) { V2.mdrag = null; return; }
  const dn = V2.down; V2.down = null;
  V2.ptrs.delete(ev.pointerId); V2.pinch = null; if (!V2.ptrs.size) v2c.classList.remove('grab');
  if (ev.type === 'pointerup' && dn && dn.n === 1 && Math.hypot(ev.clientX - dn.x, ev.clientY - dn.y) < 5 && performance.now() - dn.t < 600) v2Click(ev);
};
v2c.addEventListener('pointerup', v2up); v2c.addEventListener('pointercancel', v2up);
v2c.addEventListener('pointerleave', () => { if (!V2.ptrs.size) $('#v2read').innerHTML = ''; });
v2c.addEventListener('dblclick', ev => { const r = v2c.getBoundingClientRect(); zoom2D(V2.s < 0.99 ? 1 / V2.s : 2, ev.clientX - r.left, ev.clientY - r.top); });
$('#v2fit').onclick = fit2D;
$('#v2one').onclick = () => zoom2D(1 / V2.s);
$('#v2in').onclick = () => zoom2D(1.4); $('#v2out').onclick = () => zoom2D(1 / 1.4);
$('#v2labels').onchange = e => { V2.labels = e.target.checked; V2.labT = null; draw2D(); };
$('#v2png').onclick = () => V2.L && exportImage(V2.L);
$('#v2close').onclick = close2D;
addEventListener('resize', () => V2.L && draw2D());
addEventListener('keydown', e => {
  if (!V2.L || $('#export').classList.contains('open') || e.target.matches('input[type=text],input[type=datetime-local],textarea')) return;
  if (e.key === 'Escape') close2D();
  else if (e.key === '+' || e.key === '=') zoom2D(1.4);
  else if (e.key === '-') zoom2D(1 / 1.4);
  else if (e.key === '0') fit2D();
}, true);
// label settings changed in the panel while the 2D view is open: redraw the annotations
['change', 'input'].forEach(t => $('#panel').addEventListener(t, () => { if (!V2.L) return; clearTimeout(V2.deb); V2.deb = setTimeout(render2D, 200); }));
// ---------------------------------------------------------------- feature info popup
const FI = { f: null, req: 0 };
const TYPE_ONE = { c: 'Crater', s: 'Satellite crater', m: 'Mare / lake / bay', n: 'Mountain', r: 'Rille, valley or ridge', o: 'Other feature' };
function kmMi(km, dec) { return `${km.toFixed(dec == null ? (km < 10 ? 1 : 0) : dec)} km (${(km * 0.621371).toFixed(dec == null ? (km < 16 ? 1 : 0) : dec)} mi)`; }
function fmtLL(lat, lon) { return `${Math.abs(lat).toFixed(2)}° ${lat >= 0 ? 'N' : 'S'}, ${Math.abs(lon).toFixed(2)}° ${lon >= 0 ? 'E' : 'W'}`; }
function parentOf(f) {
  if (f.t !== 's') return null;
  const m = f.name.match(/^(.*\S)\s+[A-Z]{1,2}$/); if (!m) return null;
  return FEATS.find(g => g.name === m[1]) || { name: m[1] };
}
function featureKind(f) {
  const n = f.name;
  if (f.t === 'm') return /^Oceanus/.test(n) ? 'Ocean (mare)' : /^Mare/.test(n) ? 'Sea (mare)' : /^Lacus/.test(n) ? 'Lake (lacus)' : /^Sinus/.test(n) ? 'Bay (sinus)' : /^Palus/.test(n) ? 'Marsh (palus)' : TYPE_ONE.m;
  if (f.t === 'n') return /^Montes/.test(n) ? 'Mountain range (montes)' : /^Mons/.test(n) ? 'Mountain (mons)' : /^Promontorium/.test(n) ? 'Cape (promontorium)' : /^Dors/.test(n) ? 'Wrinkle ridge' : TYPE_ONE.n;
  if (f.t === 'r') return /^Rimae/.test(n) ? 'Rilles (rimae)' : /^Rima/.test(n) ? 'Rille (rima)' : /^Vall/.test(n) ? 'Valley (vallis)' : /^Dorsa/.test(n) ? 'Wrinkle ridges (dorsa)' : /^Dorsum/.test(n) ? 'Wrinkle ridge (dorsum)' : /^Rup/.test(n) ? 'Scarp (rupes)' : /^Catena/.test(n) ? 'Crater chain (catena)' : TYPE_ONE.r;
  if (f.t === 'o') return /^Catena/.test(n) ? 'Crater chain (catena)' : /^Terra/.test(n) ? 'Highland (terra)' : /^Statio/.test(n) ? 'Landing site name (statio)' : /^Planitia/.test(n) ? 'Plain (planitia)' : TYPE_ONE.o;
  return TYPE_ONE[f.t] || 'Feature';
}
// elevation model (LOLA, 16 px/degree, 112.5° W–112.5° E): same file the analysis engine loads, so normally from the cache
let DEMI = null;
function demLoad() {
  if (DEMI) return DEMI;
  DEMI = (async () => {
    const r = await fetch('data/dem_hi.png?v=' + BUILD); const bm = await createImageBitmap(await r.blob(), { colorSpaceConversion: 'none', premultiplyAlpha: 'none' });
    const c = document.createElement('canvas'); c.width = bm.width; c.height = bm.height; const g = c.getContext('2d', { willReadFrequently: true });
    g.drawImage(bm, 0, 0); const d = g.getImageData(0, 0, bm.width, bm.height).data, H = new Float32Array(bm.width * bm.height);
    for (let i = 0; i < H.length; i++) H[i] = d[4 * i] * 256 + d[4 * i + 1] - 20000;
    return { H, W: bm.width, Hh: bm.height, lon0: -112.5, lon1: 112.5 };
  })().catch(e => { DEMI = null; throw e; });
  return DEMI;
}
function elev(M, lat, lon) {
  const ppd = M.W / (M.lon1 - M.lon0), x = (lon - M.lon0) * ppd - 0.5, y = (90 - lat) * ppd - 0.5;
  if (x < 0 || y < 0 || x > M.W - 2 || y > M.Hh - 2) return NaN;
  const i = Math.floor(x), j = Math.floor(y), fx = x - i, fy = y - j, o = j * M.W + i, H = M.H;
  return (H[o] * (1 - fx) + H[o + 1] * fx) * (1 - fy) + (H[o + M.W] * (1 - fx) + H[o + M.W + 1] * fx) * fy;
}
function dest(lat, lon, km, az) { // point km away along azimuth az (radians, from north)
  const d = km / MOON_KM, la = lat * RAD, lo = lon * RAD;
  const la2 = Math.asin(Math.sin(la) * Math.cos(d) + Math.cos(la) * Math.sin(d) * Math.cos(az));
  const lo2 = lo + Math.atan2(Math.sin(az) * Math.sin(d) * Math.cos(la), Math.cos(d) - Math.sin(la) * Math.sin(la2));
  return [la2 / RAD, ((lo2 / RAD + 540) % 360) - 180];
}
// crater depth (rim crest to lowest floor point) and mountain height, estimated from the elevation model
function reliefOf(M, f) {
  const R = f.d / 2, kmpx = 2 * Math.PI * MOON_KM / 360 / 16;
  if (!(R > 0) || f.d < 4 * kmpx) return { small: true };
  const NA = 72, prof = (a, r0, r1, n) => { const out = []; for (let k = 0; k <= n; k++) { const q = dest(f.lat, f.lon, R * (r0 + (r1 - r0) * k / n), a); out.push(elev(M, q[0], q[1])); } return out; };
  const med = a => { const b = a.filter(Number.isFinite).sort((x, y) => x - y); return b.length ? b[b.length >> 1] : NaN; };
  if (f.t === 'c' || f.t === 's') {
    const rims = [], outs = [], inner = [];
    for (let k = 0; k < NA; k++) {
      const a = k / NA * 2 * Math.PI;
      const rim = prof(a, 0.75, 1.25, 20).filter(Number.isFinite); if (rim.length) rims.push(Math.max(...rim));
      for (const v of prof(a, 0, 0.7, 14)) if (Number.isFinite(v)) inner.push(v);
      outs.push(med(prof(a, 1.6, 2.2, 6)));
    }
    if (rims.length < NA * 0.8 || !inner.length) return null;
    inner.sort((x, y) => x - y);
    // floor: a low percentile of the inner floor, so small craters on the floor don't count as the bottom
    const floor = inner[Math.floor(inner.length * 0.05)], rim = med(rims), out = med(outs);
    return { depth: (rim - floor) / 1000, rimUp: Number.isFinite(out) ? (rim - out) / 1000 : null };
  }
  if (f.t === 'n') {
    let peak = -Infinity; const base = [];
    for (let k = 0; k < NA; k++) { const a = k / NA * 2 * Math.PI; for (const v of prof(a, 0, 1, 10)) if (Number.isFinite(v)) peak = Math.max(peak, v); for (const v of prof(a, 1.1, 2, 8)) if (Number.isFinite(v)) base.push(v); }
    base.sort((x, y) => x - y); const b = base.length ? base[Math.floor(base.length * 0.2)] : NaN; // the surrounding plain, not neighbouring peaks
    return Number.isFinite(peak) && Number.isFinite(b) ? { height: (peak - b) / 1000 } : null;
  }
  return null;
}
// short description from Wikipedia (CC BY-SA), fetched from your browser when you open the popup
const WIKI = new Map();
async function wikiFor(name, t) {
  const key = name + '|' + t; if (WIKI.has(key)) return WIKI.get(key);
  const cands = t === 'c' ? [`${name} (lunar crater)`, `${name} (crater)`, name] : [name, `${name} (Moon)`];
  const pr = (async () => {
    for (const c of cands) {
      try {
        const ctl = new AbortController(), tm = setTimeout(() => ctl.abort(), 7000);
        const r = await fetch('https://en.wikipedia.org/api/rest_v1/page/summary/' + encodeURIComponent(c.replace(/ /g, '_')), { signal: ctl.signal });
        clearTimeout(tm); if (!r.ok) continue;
        const j = await r.json();
        if (j.type === 'disambiguation' || !j.extract || !/moon|lunar|selen/i.test(j.extract + ' ' + (j.description || ''))) continue;
        return { extract: j.extract, url: j.content_urls && j.content_urls.desktop && j.content_urls.desktop.page, title: j.title };
      } catch (e) { if (e.name !== 'AbortError' && /Failed to fetch|NetworkError|blocked/i.test(String(e))) return { offline: true }; }
    }
    return null;
  })();
  WIKI.set(key, pr); return pr;
}
function showFeature(f, site) {
  const el = $('#featInfo'), req = ++FI.req; FI.f = f; FI.site = site || null; dirty = true;
  if (V2.L) draw2D();
  if (site) {
    el.innerHTML = `<button class="x" title="Close (Esc)">✕</button><div class="fk" style="color:${SITE_GROUPS[site.g].color}">Landing site · ${esc(SITE_GROUPS[site.g].name)}</div>
      <h3>${esc(site.name)}</h3><div class="fr"><span>Landed</span><b>${esc(site.date)}</b></div><div class="fr"><span>Position</span><b>${fmtLL(site.lat, site.lon)}</b></div>
      <p class="fn">${esc(site.note)}</p><div class="fbtns"><button class="btn" data-fi="fly">Fly there</button></div>`;
  } else {
    const par = parentOf(f), wname = par ? par.name : f.name, wt = par ? 'c' : f.t;
    // The Moon Wiki answers a missing page with a server error, so only link the kinds of features it has pages for
    // (named craters – satellite craters go to their parent – maria and mountains)
    const moonWiki = wt === 'c' || f.t === 'm' || f.t === 'n';
    const links = `<a href="https://en.wikipedia.org/w/index.php?search=${encodeURIComponent(wname + (wt === 'c' ? ' crater moon' : ' moon'))}" target="_blank" rel="noopener" data-fl="wiki">Wikipedia</a>` +
      (moonWiki ? ` · <a href="https://the-moon.us/wiki/${encodeURIComponent(wname.replace(/ /g, '_'))}" target="_blank" rel="noopener">The Moon Wiki</a>` : '');
    el.innerHTML = `<button class="x" title="Close (Esc)">✕</button><div class="fk" style="color:${TYPES[f.t].color}">${esc(featureKind(f))}${par ? ` of <a href="#" data-fi="parent">${esc(par.name)}</a>` : ''}</div>
      <h3>${esc(f.name)}</h3>
      <div class="fr"><span>Position</span><b>${fmtLL(f.lat, f.lon)}</b></div>
      ${f.d > 0 ? `<div class="fr"><span>${f.t === 'c' || f.t === 's' ? 'Diameter' : 'Size'}</span><b>${kmMi(f.d)}</b></div>` : ''}
      <div class="fr" id="fiRelief" hidden></div><div class="fr" id="fiRelief2" hidden></div>
      <div class="fw" id="fiWiki"><span class="muted">Looking up a description…</span></div>
      <div class="fl">${links}</div>
      <div class="fbtns"><button class="btn" data-fi="fly">Fly there</button><button class="btn" data-fi="measure" title="Start a ruler at this feature">📏 Measure from here</button></div>`;
    // relief from the elevation model
    if ((f.t === 'c' || f.t === 's' || f.t === 'n') && f.d > 0) {
      const r1 = $('#fiRelief'), r2 = $('#fiRelief2');
      if (Math.abs(f.lon) > 110) { r1.hidden = false; r1.innerHTML = `<span>${f.t === 'n' ? 'Height' : 'Depth'}</span><b class="muted">outside the elevation data (far side)</b>`; }
      else {
        r1.hidden = false; r1.innerHTML = `<span>${f.t === 'n' ? 'Height' : 'Depth'}</span><b class="muted">measuring…</b>`;
        demLoad().then(M => {
          if (req !== FI.req) return; const R = reliefOf(M, f);
          if (!R) { r1.hidden = true; return; }
          if (R.small) { r1.innerHTML = `<span>${f.t === 'n' ? 'Height' : 'Depth'}</span><b class="muted">too small for the elevation data</b>`; return; }
          if (R.depth != null) {
            const ft = v => Math.round(v * 3280.84 / 100) * 100;
            r1.innerHTML = `<span>Depth</span><b>≈ ${R.depth.toFixed(R.depth < 1 ? 2 : 1)} km <small>(${ft(R.depth).toLocaleString('en-GB')} ft) · 1 : ${Math.round(f.d / Math.max(0.01, R.depth))} of the diameter</small></b>`;
            if (R.rimUp != null && R.rimUp > 0.05) { r2.hidden = false; r2.innerHTML = `<span>Rim</span><b>≈ ${R.rimUp.toFixed(1)} km above the surroundings</b>`; }
          } else if (R.height != null) r1.innerHTML = `<span>Height</span><b>≈ ${R.height.toFixed(1)} km <small>(${Math.round(R.height * 32.8084) * 100} ft) above the surroundings</small></b>`;
          (r2.hidden ? r1 : r2).insertAdjacentHTML('afterend', '<div class="src2">Depth and heights estimated from NASA LOLA elevation data (16 px/°, ≈ 1.9 km/px)</div>');
        }).catch(() => { if (req === FI.req) r1.innerHTML = '<span>Depth</span><b class="muted">elevation data not available</b>'; });
      }
    }
    wikiFor(wname, wt).then(w => {
      if (req !== FI.req) return; const box = $('#fiWiki');
      if (!w) { box.innerHTML = '<span class="muted">No Wikipedia article found for this feature.</span>'; return; }
      if (w.offline) { box.innerHTML = '<span class="muted">Description unavailable (no connection to Wikipedia).</span>'; return; }
      let t = w.extract; if (t.length > 620) t = t.slice(0, 600).replace(/\s+\S*$/, '') + '…';
      box.innerHTML = `${par ? `<div class="muted" style="margin-bottom:4px">About ${esc(par.name)}:</div>` : ''}${esc(t)}<div class="src">From Wikipedia (CC BY-SA 4.0)</div>`;
      if (w.url) { const a = el.querySelector('[data-fl="wiki"]'); if (a) a.href = w.url; }
    });
  }
  el.classList.add('open');
}
function closeFeature() { $('#featInfo').classList.remove('open'); FI.f = null; FI.site = null; FI.req++; dirty = true; if (V2.L) draw2D(); }
$('#featInfo').addEventListener('click', e => {
  if (e.target.closest('.x')) { closeFeature(); return; }
  const b = e.target.closest('[data-fi]'); if (!b) return; e.preventDefault();
  const a = b.dataset.fi, f = FI.f, st = FI.site;
  if (a === 'parent') { const par = parentOf(f); if (par && par.p) showFeature(par); }
  if (a === 'fly') { const p = st ? st.p : f.p; if (V2.L) close2D(); const d = st ? 1.12 : Math.max(1.04, Math.min(fitDist, 1 + f.d / MOON_KM * 3.2)); flyTo(new THREE.Vector3(...p), d); }
  if (a === 'measure') { setMeasure(true); MS.pts = [f.p.slice()]; MS.drag = null; measureUI(); dirty = true; if (V2.L) draw2D(); }
});
function drawSelected() {
  const f = FI.f; if (!f || V2.L) return;
  if (!facing(f.p, 0)) return;
  if (f.d > 0 && (f.t === 'c' || f.t === 's')) { lg.save(); lg.setLineDash([6, 4]); lg.lineWidth = 2.2; drawRing(f, '#ffbf5e'); lg.restore(); }
  const q = screenOf(f.p); lg.strokeStyle = '#ffbf5e'; lg.lineWidth = 2; lg.beginPath(); lg.arc(q.x, q.y, 5, 0, 7); lg.stroke();
}
// feature under a point on the sphere: the smallest one whose outline contains it
function featureAtP(p) {
  let best = null;
  for (const f of FEATS) {
    if (!(f.d > 0) || !typeOn[f.t]) continue;
    const ang = Math.acos(Math.min(1, f.p[0] * p[0] + f.p[1] * p[1] + f.p[2] * p[2])) * MOON_KM;
    if (ang < f.d / 2 && (!best || f.d < best.d)) best = f;
  }
  return best;
}
// a click (not a drag) on the globe: a label, a landing site, or the feature under the pointer
const clk = { x: 0, y: 0, t: 0, on: false };
canvas.addEventListener('pointerdown', ev => { clk.x = ev.clientX; clk.y = ev.clientY; clk.t = performance.now(); clk.on = ev.button === 0; });
canvas.addEventListener('pointerup', ev => {
  if (!clk.on || Math.hypot(ev.clientX - clk.x, ev.clientY - clk.y) > 5 || performance.now() - clk.t > 600) return;
  clk.on = false;
  if (adj.L || $('#alignModal') && $('#alignModal').classList.contains('open')) return;
  if (MS.on) { measureClickGlobe(ev); return; }
  const x = ev.clientX, y = ev.clientY;
  const lh = labelHits.find(h => x >= h.box[0] - 2 && x <= h.box[2] + 2 && y >= h.box[1] - 2 && y <= h.box[3] + 2);
  if (lh) { showFeature(lh.f); return; }
  const st = siteAt(x, y); if (st) { showFeature(null, st); return; }
  const p = hitSphere(ev); if (!p) { closeFeature(); return; }
  const f = featureAtP([p.x, p.y, p.z]); if (f) showFeature(f); else closeFeature();
});

// ---------------------------------------------------------------- search
const SR = { items: [], sel: 0 };
const fold = t => t.normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().replace(/[’']/g, '');
function runSearch() {
  const q = fold($('#search').value.trim()), box = $('#searchRes');
  if (!q) { box.classList.remove('open'); SR.items = []; return; }
  const hits = [];
  for (const s of SITES) { const n = fold(s.name); const k = n.startsWith(q) ? 0 : n.includes(q) ? 2 : -1; if (k >= 0) hits.push({ k, site: s, name: s.name }); }
  for (const f of FEATS) { const n = fold(f.name); const k = n.startsWith(q) ? (f.t === 's' ? 1 : 0) : n.includes(' ' + q) ? 2 : n.includes(q) ? 3 : -1; if (k >= 0) hits.push({ k, f, name: f.name }); }
  hits.sort((a, b) => a.k - b.k || (b.f ? b.f.d : 50) - (a.f ? a.f.d : 50) || a.name.localeCompare(b.name));
  SR.items = hits.slice(0, 12); SR.sel = 0;
  box.innerHTML = SR.items.length ? SR.items.map((h, i) => `<div class="sr${i === 0 ? ' on' : ''}" data-i="${i}"><b style="color:${h.site ? SITE_GROUPS[h.site.g].color : TYPES[h.f.t].color}">●</b> ${esc(h.name)}<span>${h.site ? 'landing site · ' + esc(h.site.date) : esc(featureKind(h.f)) + (h.f.d > 0 ? ' · ' + h.f.d.toFixed(h.f.d < 10 ? 1 : 0) + ' km' : '')}</span></div>`).join('')
    : '<div class="none">No feature by that name</div>';
  box.classList.add('open');
}
function pickSearch(i) {
  const h = SR.items[i]; if (!h) return;
  $('#searchRes').classList.remove('open'); $('#search').blur();
  if (V2.L) close2D();
  const p = h.site ? h.site.p : h.f.p, d = h.site ? 1.12 : Math.max(1.04, Math.min(fitDist, 1 + h.f.d / MOON_KM * 3.2));
  flyTo(new THREE.Vector3(...p), d);
  if (h.site) showFeature(null, h.site); else showFeature(h.f);
}
$('#search').addEventListener('input', runSearch);
$('#search').addEventListener('focus', () => { if ($('#search').value.trim()) runSearch(); });
$('#search').addEventListener('keydown', e => {
  const n = SR.items.length;
  if (e.key === 'ArrowDown' || e.key === 'ArrowUp') { e.preventDefault(); if (!n) return; SR.sel = (SR.sel + (e.key === 'ArrowDown' ? 1 : n - 1)) % n; $('#searchRes').querySelectorAll('.sr').forEach((d, i) => d.classList.toggle('on', i === SR.sel)); }
  else if (e.key === 'Enter') { e.preventDefault(); pickSearch(SR.sel); }
  else if (e.key === 'Escape') { $('#searchRes').classList.remove('open'); $('#search').blur(); }
});
$('#searchRes').addEventListener('pointerdown', e => { const d = e.target.closest('.sr'); if (d) { e.preventDefault(); pickSearch(+d.dataset.i); } });
$('#search').addEventListener('blur', () => setTimeout(() => $('#searchRes').classList.remove('open'), 150));

// ---------------------------------------------------------------- ruler
const MS = { on: false, pts: [], unit: 'km', drag: null };
try { MS.unit = localStorage.getItem('lii-unit') === 'mi' ? 'mi' : 'km'; } catch (e) {}
function gcKm(a, b) { return Math.acos(Math.max(-1, Math.min(1, a[0] * b[0] + a[1] * b[1] + a[2] * b[2]))) * MOON_KM; }
function fmtDist(km) { const v = MS.unit === 'mi' ? km * 0.621371 : km; return `${v < 10 ? v.toFixed(2) : v < 100 ? v.toFixed(1) : Math.round(v).toLocaleString('en-GB')} ${MS.unit}`; }
function arcPts(a, b, n) { // points along the great circle from a to b
  const ang = Math.acos(Math.max(-1, Math.min(1, a[0] * b[0] + a[1] * b[1] + a[2] * b[2]))), out = [];
  for (let i = 0; i <= n; i++) {
    const t = i / n; if (ang < 1e-9) { out.push(a); continue; }
    const s1 = Math.sin((1 - t) * ang) / Math.sin(ang), s2 = Math.sin(t * ang) / Math.sin(ang);
    out.push([0, 1, 2].map(k => a[k] * s1 + b[k] * s2));
  }
  return out;
}
function setMeasure(on) {
  MS.on = on; $('#measureBtn').classList.toggle('on', on); $('#v2measure').classList.toggle('on', on); document.body.classList.toggle('measuring', on);
  if (!on) { MS.pts = []; MS.drag = null; }
  measureUI(); dirty = true; if (V2.L) draw2D();
}
function measureUI() {
  const bar = $('#measureBar'); bar.classList.toggle('open', MS.on);
  const [a, b] = MS.pts;
  $('#msVal').innerHTML = !a ? 'Click a start point' : !b ? 'Click the end point' : `<b>${fmtDist(gcKm(a, b))}</b>`;
  $('#msSub').textContent = a && b ? `${fmtLL(Math.asin(a[1]) / RAD, Math.atan2(a[0], a[2]) / RAD)} → ${fmtLL(Math.asin(b[1]) / RAD, Math.atan2(b[0], b[2]) / RAD)} · along the surface` : 'on the globe or in the 2D view · drag the end points to adjust';
  bar.querySelectorAll('[data-u]').forEach(x => x.classList.toggle('on', x.dataset.u === MS.unit));
}
function addMeasurePoint(p) {
  if (MS.pts.length >= 2) MS.pts = [p]; else MS.pts.push(p);
  measureUI(); dirty = true; if (V2.L) draw2D();
}
function measureClickGlobe(ev) { const p = hitSphere(ev); if (p) addMeasurePoint([p.x, p.y, p.z].map(v => v / Math.hypot(p.x, p.y, p.z))); }
function drawMeasure(placed) {
  if (!MS.on || V2.L || !MS.pts.length) return;
  const [a, b] = MS.pts, cn = camera.position.clone().normalize(), hz = 1 / camera.position.length();
  const vis = p => p[0] * cn.x + p[1] * cn.y + p[2] * cn.z > hz;
  lg.save(); lg.lineCap = 'round';
  if (b) {
    const pts = arcPts(a, b, Math.max(8, Math.ceil(gcKm(a, b) / 10)));
    for (const [w, col] of [[5, 'rgba(0,0,0,.7)'], [2.2, '#ffbf5e']]) {
      lg.strokeStyle = col; lg.lineWidth = w; lg.beginPath(); let pen = false;
      for (const p of pts) { if (!vis(p)) { pen = false; continue; } const q = screenOf(p); pen ? lg.lineTo(q.x, q.y) : lg.moveTo(q.x, q.y); pen = true; }
      lg.stroke();
    }
  }
  for (const p of MS.pts) if (vis(p)) { const q = screenOf(p); lg.fillStyle = '#05070c'; lg.strokeStyle = '#ffbf5e'; lg.lineWidth = 2.5; lg.beginPath(); lg.arc(q.x, q.y, 6, 0, 7); lg.fill(); lg.stroke(); }
  if (b) {
    const m = arcPts(a, b, 2)[1], n = Math.hypot(...m), mm = m.map(v => v / n);
    if (vis(mm)) {
      const q = screenOf(mm), t = fmtDist(gcKm(a, b)); lg.font = '700 14px "Space Grotesk"'; const tw = lg.measureText(t).width;
      const bx = [q.x - tw / 2 - 8, q.y - 30, q.x + tw / 2 + 8, q.y - 8];
      lg.fillStyle = 'rgba(5,7,12,.88)'; lg.strokeStyle = '#ffbf5e'; lg.lineWidth = 1.2; lg.beginPath(); lg.roundRect(bx[0], bx[1], bx[2] - bx[0], bx[3] - bx[1], 7); lg.fill(); lg.stroke();
      lg.fillStyle = '#ffbf5e'; lg.textAlign = 'center'; lg.textBaseline = 'middle'; lg.fillText(t, q.x, q.y - 19); placed.push(bx);
    }
  }
  lg.restore();
}
function measureHandleAt(x, y) { // index of a ruler end point near a screen point on the globe
  if (!MS.on || V2.L) return -1;
  for (let i = 0; i < MS.pts.length; i++) { if (!facing(MS.pts[i], 0)) continue; const q = screenOf(MS.pts[i]); if (Math.hypot(q.x - x, q.y - y) < 12) return i; }
  return -1;
}
canvas.addEventListener('pointerdown', ev => {
  const i = measureHandleAt(ev.clientX, ev.clientY); if (i < 0 || ev.button !== 0) return;
  ev.stopImmediatePropagation(); ev.preventDefault(); controls.enabled = false; canvas.setPointerCapture(ev.pointerId); MS.drag = { i, id: ev.pointerId }; clk.on = false;
}, true);
canvas.addEventListener('pointermove', ev => {
  if (!MS.drag || MS.drag.id !== ev.pointerId) { if (MS.on && !V2.L) canvas.style.cursor = measureHandleAt(ev.clientX, ev.clientY) >= 0 ? 'grab' : 'crosshair'; return; }
  const p = hitSphere(ev); if (!p) return; MS.pts[MS.drag.i] = [p.x, p.y, p.z].map(v => v / Math.hypot(p.x, p.y, p.z)); measureUI(); dirty = true;
}, true);
const msUp = ev => { if (MS.drag && MS.drag.id === ev.pointerId) { MS.drag = null; controls.enabled = true; ev.stopImmediatePropagation(); } };
canvas.addEventListener('pointerup', msUp, true); canvas.addEventListener('pointercancel', msUp, true);
$('#measureBtn').onclick = () => setMeasure(!MS.on);
// collapsible toolbar on the title row (remembered)
function setToolbar(open) {
  $('.brand').classList.toggle('tb-collapsed', !open); const t = $('#tbToggle');
  t.textContent = open ? '‹' : '›'; t.title = open ? 'Hide the toolbar' : 'Show the toolbar (Reset view, About, Measure, Search)'; t.setAttribute('aria-expanded', open);
  try { localStorage.setItem('lii-toolbar', open ? '1' : '0'); } catch (e) {}
}
$('#tbToggle').onclick = () => setToolbar($('.brand').classList.contains('tb-collapsed'));
try { setToolbar(localStorage.getItem('lii-toolbar') !== '0'); } catch (e) { setToolbar(true); }
$('#v2measure').onclick = () => setMeasure(!MS.on);
$('#msClose').onclick = () => setMeasure(false);
$('#msClear').onclick = () => { MS.pts = []; measureUI(); dirty = true; if (V2.L) draw2D(); };
$('#measureBar').querySelectorAll('[data-u]').forEach(b => b.onclick = () => { MS.unit = b.dataset.u; try { localStorage.setItem('lii-unit', MS.unit); } catch (e) {} measureUI(); dirty = true; if (V2.L) draw2D(); });
addEventListener('keydown', e => {
  if (e.target.matches('input,textarea')) return;
  if (e.key === 'Escape') { if (MS.on) setMeasure(false); else if (FI.f || FI.site) closeFeature(); }
  if ((e.key === 'm' || e.key === 'M') && !e.ctrlKey && !e.metaKey && !e.altKey) setMeasure(!MS.on);
  if (e.key === '/') { e.preventDefault(); setToolbar(true); $('#search').focus(); }
});
let toastT; function toast(t) { const el = $('#toast'); el.textContent = t; el.classList.add('show'); clearTimeout(toastT); toastT = setTimeout(() => el.classList.remove('show'), 4200); }

// ---------------------------------------------------------------- boot
(async () => {
  const s = document.createElement('script'); s.src = 'js/ephem.js?v=' + BUILD; document.head.appendChild(s);
  await new Promise(r => (s.onload = r));
  window.Ephem = Ephem; // eslint-disable-line no-undef
  const raw = await (await fetch('data/features.json')).json();
  FEATS = raw.map(([name, lat, lon, d, t]) => ({ name, lat, lon, d, t, p: P(lat, lon) })).sort((a, b) => b.d - a.d);
  $('#featList').innerHTML = FEATS.filter(f => f.t !== 's').map(f => `<option value="${esc(f.name)}">`).join('') +
    FEATS.filter(f => f.t === 's').map(f => `<option value="${esc(f.name)}">`).join('');
  for (const L of layers) if (L.placed) computeCoverage(L);
  dirty = true;
})();
buildSiteUI();
// ---------------------------------------------------------------- remembered settings (this browser only, localStorage – no cookies)
const SETTINGS_KEY = 'lunar-image-inspector-settings';
const SET_IDS = ['optInside', 'optRings', 'optDensity', 'optRef', 'optRefOp', 'optSites', 'optSitesInside', 'optGrid', 'optPoles', 'optMirror'];
const DEFAULTS = { inputs: Object.fromEntries(SET_IDS.map(id => [id, $('#' + id).type === 'checkbox' ? $('#' + id).checked : $('#' + id).value])),
  typeOn: { ...typeOn }, siteOn: { ...siteOn }, southUp: false };
function currentSettings() {
  return { inputs: Object.fromEntries(SET_IDS.map(id => [id, $('#' + id).type === 'checkbox' ? $('#' + id).checked : $('#' + id).value])), typeOn: { ...typeOn }, siteOn: { ...siteOn }, southUp: view.southUp };
}
function saveSettings() { try { localStorage.setItem(SETTINGS_KEY, JSON.stringify(currentSettings())); } catch (e) { /* storage unavailable */ } }
function applySettings(st) {
  for (const id of SET_IDS) if (st.inputs && id in st.inputs) { const el = $('#' + id); if (el.type === 'checkbox') el.checked = !!st.inputs[id]; else el.value = st.inputs[id]; }
  Object.assign(typeOn, st.typeOn || {}); Object.assign(siteOn, st.siteOn || {});
  [...$('#chips').children].forEach((c, i) => c.classList.toggle('off', !typeOn[Object.keys(TYPES)[i]]));
  [...$('#siteChips').children].forEach((c, i) => c.classList.toggle('off', !siteOn[Object.keys(SITE_GROUPS)[i]]));
  view.southUp = !!st.southUp; view.mirror = $('#optMirror').checked;
  document.querySelectorAll('#orient button').forEach(x => x.classList.toggle('on', (x.dataset.v === 'south') === view.southUp));
  applyView(); toggleRef($('#optRef').checked); dirty = true;
}
try { const st = JSON.parse(localStorage.getItem(SETTINGS_KEY) || 'null'); if (st) applySettings(st); else if ($('#optRef').checked) toggleRef(true); }
catch (e) { if ($('#optRef').checked) toggleRef(true); }
$('#panel').addEventListener('change', () => setTimeout(saveSettings, 0));
$('#panel').addEventListener('input', () => setTimeout(saveSettings, 0));
$('#panel').addEventListener('click', e => { if (e.target.closest('.chip, #orient button')) setTimeout(saveSettings, 0); });
$('#clearSettings').onclick = () => {
  try { localStorage.removeItem(SETTINGS_KEY); localStorage.removeItem('lii-toolbar'); localStorage.removeItem('lii-unit'); } catch (e) { /* */ }
  applySettings(DEFAULTS); toast('Settings cleared – back to the defaults');
};
if (innerWidth <= 900) $('#panel').classList.add('collapsed');
resize();
document.fonts && document.fonts.ready.then(() => (dirty = true));

let lastSig = '';
function loop(now) {
  stepFly(now);
  controls.update();
  const sig = camera.matrixWorld.elements.map(v => v.toFixed(5)).join(',');
  if (sig !== lastSig) { lastSig = sig; dirty = true; placeDropHint(); }
  if (dirty) { renderer.render(scene, camera); drawLabels(); dirty = false; }
  requestAnimationFrame(loop);
}
requestAnimationFrame(loop);
window.__app = { layers, camera, addFiles, FEATS: () => FEATS, openAlign, AL, adj };
