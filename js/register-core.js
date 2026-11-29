// Registration core: renders a reference view of the Moon (LROC albedo + LOLA relief, lit for the
// observation time) and matches the user's image to it with ORB features + RANSAC similarity.
// Works in a Web Worker (self.RegCore) and in Node (module.exports).
(function (root) {
  const RAD = Math.PI / 180, RM = 1737400;
  const D = { prof: typeof process !== 'undefined' && process.env && process.env.PROF,}; // reference data

  function setData(d) { Object.assign(D, d); D.shadeCache = new Map(); D.refCache = new Map(); }

  function P(lat, lon) {
    const la = lat * RAD, lo = lon * RAD;
    return [Math.cos(la) * Math.sin(lo), Math.sin(la), Math.cos(la) * Math.cos(lo)];
  }
  const cross = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
  const norm = a => { const l = Math.hypot(a[0], a[1], a[2]); return [a[0] / l, a[1] / l, a[2] / l]; };
  // View basis for an Earth observer: a = image right (lunar east side), u = image up (lunar north side), e = toward Earth
  function basis(earth) {
    const e = P(earth.lat, earth.lon), a = norm(cross([0, 1, 0], e)), u = cross(e, a);
    return { a, u, e };
  }

  function bilinear(img, W, H, x, y, wrapX) {
    let x0 = Math.floor(x), y0 = Math.floor(y); const fx = x - x0, fy = y - y0;
    if (y0 < 0) y0 = 0; if (y0 > H - 2) y0 = H - 2;
    let x1 = x0 + 1;
    if (wrapX) { x0 = ((x0 % W) + W) % W; x1 = ((x1 % W) + W) % W; }
    else { if (x0 < 0) { x0 = 0; x1 = 0; } if (x1 > W - 1) { x1 = W - 1; if (x0 > W - 1) x0 = W - 1; } }
    const r0 = y0 * W, r1 = r0 + W;
    return (img[r0 + x0] * (1 - fx) + img[r0 + x1] * fx) * (1 - fy) + (img[r1 + x0] * (1 - fx) + img[r1 + x1] * fx) * fy;
  }

  // Illumination factor (incidence cosine incl. relief and cast shadows) on the DEM grid.
  // elevation source: the standard 8 px/deg map, or the 16 px/deg map once it is loaded ("hi")
  function demSrc(hi) { return hi && D.hi ? { dem: D.hi.dem, W: D.hi.dW, H: D.hi.dH, lon0: D.hi.lon0, lon1: D.hi.lon1 } : { dem: D.dem, W: D.dW, H: D.dH, lon0: D.dLon0, lon1: D.dLon1 }; }
  function shadeMap(sun, step, hi, band) {
    hi = !!(hi && D.hi);
    const key = sun.lat.toFixed(2) + ',' + sun.lon.toFixed(2) + ',' + step + (hi ? ',hi' : '') + (band ? ',' + band.join(',') : '');
    if (D.shadeCache.has(key)) return D.shadeCache.get(key);
    const S0 = demSrc(hi), Wf = S0.W, Hf = S0.H, W = Math.floor(Wf / step), H = Math.floor(Hf / step);
    const dem = step === 1 ? S0.dem : downsample(S0.dem, Wf, Hf, step);
    const out = new Float32Array(W * H);
    const s = P(sun.lat, sun.lon);
    const dLonDeg = (S0.lon1 - S0.lon0) / W, dLatDeg = 180 / H;
    const dy = RM * dLatDeg * RAD;
    for (let i = 0; i < H; i++) {
      const lat = 90 - (i + 0.5) * dLatDeg, cl = Math.cos(lat * RAD), sl = Math.sin(lat * RAD);
      const dx = Math.max(RM * cl * dLonDeg * RAD, 1);
      for (let j = 0; j < W; j++) {
        const lon = S0.lon0 + (j + 0.5) * dLonDeg;
        if (band && (lon < band[0] - 5 || lon > band[1] + 5)) continue;
        const clo = Math.cos(lon * RAD), slo = Math.sin(lon * RAD);
        const p0 = cl * slo, p1 = sl, p2 = cl * clo;
        const e0 = clo, e2 = -slo;                              // east
        const n0 = -sl * slo, n1 = cl, n2 = -sl * clo;          // north
        const idx = i * W + j;
        const jl = j > 0 ? j - 1 : j, jr = j < W - 1 ? j + 1 : j, iu = i > 0 ? i - 1 : i, id = i < H - 1 ? i + 1 : i;
        const gx = (dem[i * W + jr] - dem[i * W + jl]) / ((jr - jl) * dx || 1);
        const gy = (dem[iu * W + j] - dem[id * W + j]) / ((id - iu) * dy || 1);
        let m0 = p0 - gx * e0 - gy * n0, m1 = p1 - gy * n1, m2 = p2 - gx * e2 - gy * n2;
        const ml = Math.hypot(m0, m1, m2); m0 /= ml; m1 /= ml; m2 /= ml;
        let mu0 = m0 * s[0] + m1 * s[1] + m2 * s[2];
        const mu0s = p0 * s[0] + p1 * s[1] + p2 * s[2];
        if (mu0s < -0.03 || mu0 <= 0) { out[idx] = 0; continue; }
        const se = e0 * s[0] + e2 * s[2], sn = n0 * s[0] + n1 * s[1] + n2 * s[2];
        const hz = Math.hypot(se, sn) + 1e-9, tanEl = mu0s / hz;
        if (tanEl < 0.3) { // cast shadow test, march toward the sun
          const h0 = dem[idx], ux = se / hz * (dy / dx), uy = -sn / hz;
          const maxK = Math.min(120, Math.ceil(21000 / Math.max(tanEl, 0.004) / dy));
          for (let k = 1; k <= maxK; k++) {
            const dist = k * dy, hk = bilinear(dem, W, H, j + ux * k, i + uy * k, false);
            if (hk - dist * dist / (2 * RM) > h0 + dist * tanEl) { mu0 = 0; break; }
          }
        }
        out[idx] = mu0;
      }
    }
    const res = { data: out, W, H };
    if (D.shadeCache.size > 6) D.shadeCache.clear();
    D.shadeCache.set(key, res);
    return res;
  }
  function downsample(src, W, H, f) {
    const w = Math.floor(W / f), h = Math.floor(H / f), o = new Float32Array(w * h);
    for (let i = 0; i < h; i++) for (let j = 0; j < w; j++) {
      let s = 0; for (let a = 0; a < f; a++) for (let b = 0; b < f; b++) s += src[(i * f + a) * W + j * f + b];
      o[i * w + j] = s / (f * f);
    }
    return o;
  }

  // Orthographic Earth view of the Moon, lunar north up, east to the right. Returns Uint8 gray.
  function renderRef(earth, sun, size, step, hi, band) {
    hi = !!(hi && D.hi);
    const sh = shadeMap(sun, step, hi, band);
    const { a, u, e } = basis(earth), r = size / 2;
    const out = new Float32Array(size * size), vals = [];
    for (let y = 0; y < size; y++) {
      const Y = (r - y - 0.5) / r;
      for (let x = 0; x < size; x++) {
        const X = (x + 0.5 - r) / r, rr = X * X + Y * Y;
        if (rr >= 1) continue;
        const Z = Math.sqrt(1 - rr);
        const p0 = X * a[0] + Y * u[0] + Z * e[0], p1 = X * a[1] + Y * u[1] + Z * e[1], p2 = X * a[2] + Y * u[2] + Z * e[2];
        const lat = Math.asin(Math.max(-1, Math.min(1, p1))) / RAD, lon = Math.atan2(p0, p2) / RAD;
        let fade = 1;
        if (band) { fade = Math.min(1, (lon - band[0]) / 4 + 1, (band[1] - lon) / 4 + 1); if (fade <= 0) continue; }
        const alb = hi && lon > D.hi.lon0 + 0.2 && lon < D.hi.lon1 - 0.2 ? bilinear(D.hi.alb, D.hi.aW, D.hi.aH, (lon - D.hi.lon0) / (D.hi.lon1 - D.hi.lon0) * D.hi.aW - 0.5, (90 - lat) / 180 * D.hi.aH - 0.5, false) / 255
          : bilinear(D.albedo, D.aW, D.aH, (lon + 180) / 360 * D.aW - 0.5, (90 - lat) / 180 * D.aH - 0.5, true);
        let mu0 = 0;
        if (lon > D.dLon0 + 0.5 && lon < D.dLon1 - 0.5)
          mu0 = bilinear(sh.data, sh.W, sh.H, (lon - D.dLon0) / (D.dLon1 - D.dLon0) * sh.W - 0.5, (90 - lat) / 180 * sh.H - 0.5, false);
        const v = alb * (2 * mu0 / (mu0 + Z + 1e-6)) * fade;
        out[y * size + x] = v;
        if (v > 0 && ((x + y) & 7) === 0) vals.push(v);
      }
    }
    vals.sort((p, q) => p - q);
    const top = vals.length ? vals[Math.floor(vals.length * 0.995)] : 1;
    const g = new Uint8Array(size * size);
    for (let i = 0; i < g.length; i++) g[i] = Math.min(255, out[i] / top * 255);
    return g;
  }

  // ---------- OpenCV helpers ----------
  // feature detector: 'orb' (fast, binary) or 'sift' (slower, more robust to processing and lighting differences)
  const hasSIFT = cv => !!(cv && cv.SIFT);
  function orb(cv, gray, w, h, nfeat, kind) {
    const m = cv.matFromArray(h, w, cv.CV_8UC1, gray), c = new cv.Mat();
    const clahe = new cv.CLAHE(2.0, new cv.Size(8, 8)); clahe.apply(m, c); clahe.delete();
    const det = kind === 'sift' ? new cv.SIFT(nfeat || 4000) : new cv.ORB(nfeat || 5000), kp = new cv.KeyPointVector(), des = new cv.Mat(), noMask = new cv.Mat();
    det.detectAndCompute(c, noMask, kp, des);
    const pts = new Float32Array(kp.size() * 2);
    for (let i = 0; i < kp.size(); i++) { const k = kp.get(i); pts[2 * i] = k.pt.x; pts[2 * i + 1] = k.pt.y; }
    m.delete(); c.delete(); det.delete(); kp.delete(); noMask.delete();
    return { pts, des, kind: kind || 'orb' };
  }
  function matchPts(cv, A, B) {
    const out = { src: [], dst: [] };
    if (A.des.rows < 2 || B.des.rows < 2) return out;
    const sift = A.kind === 'sift', bf = new cv.BFMatcher(sift ? cv.NORM_L2 : cv.NORM_HAMMING, false), mv = new cv.DMatchVectorVector(), ratio = sift ? 0.8 : 0.85;
    bf.knnMatch(A.des, B.des, mv, 2);
    for (let i = 0; i < mv.size(); i++) {
      const v = mv.get(i); if (v.size() < 2) { v.delete(); continue; }
      const m = v.get(0), n = v.get(1);
      if (m.distance < ratio * n.distance) {
        out.src.push(A.pts[2 * m.queryIdx], A.pts[2 * m.queryIdx + 1]);
        out.dst.push(B.pts[2 * m.trainIdx], B.pts[2 * m.trainIdx + 1]);
      }
      v.delete();
    }
    bf.delete(); mv.delete();
    return out;
  }
  // RANSAC similarity  dst = [a -b; b a] src + t
  function ransacSim(src, dst, thr, iters) {
    const n = src.length / 2; if (n < 6) return null;
    let best = null, bestN = 0, seed = 12345;
    const rnd = () => (seed = (seed * 1103515245 + 12345) & 0x7fffffff) / 0x7fffffff;
    const thr2 = thr * thr;
    for (let it = 0; it < iters; it++) {
      const i = Math.floor(rnd() * n), j = Math.floor(rnd() * n); if (i === j) continue;
      const M = sim2(src[2 * i], src[2 * i + 1], src[2 * j], src[2 * j + 1], dst[2 * i], dst[2 * i + 1], dst[2 * j], dst[2 * j + 1]);
      if (!M) continue;
      let c = 0;
      for (let k = 0; k < n; k++) {
        const x = src[2 * k], y = src[2 * k + 1], ex = M[0] * x - M[1] * y + M[2] - dst[2 * k], ey = M[1] * x + M[0] * y + M[3] - dst[2 * k + 1];
        if (ex * ex + ey * ey < thr2) c++;
      }
      if (c > bestN) { bestN = c; best = M; }
    }
    if (!best) return null;
    // least squares refinement on inliers (two rounds)
    for (let round = 0; round < 2; round++) {
      let sx = 0, sy = 0, tx = 0, ty = 0, cnt = 0; const inl = [];
      for (let k = 0; k < n; k++) {
        const x = src[2 * k], y = src[2 * k + 1], ex = best[0] * x - best[1] * y + best[2] - dst[2 * k], ey = best[1] * x + best[0] * y + best[3] - dst[2 * k + 1];
        if (ex * ex + ey * ey < thr2) { inl.push(k); sx += x; sy += y; tx += dst[2 * k]; ty += dst[2 * k + 1]; cnt++; }
      }
      if (cnt < 3) break;
      sx /= cnt; sy /= cnt; tx /= cnt; ty /= cnt;
      let a1 = 0, b1 = 0, d = 0;
      for (const k of inl) {
        const x = src[2 * k] - sx, y = src[2 * k + 1] - sy, u = dst[2 * k] - tx, v = dst[2 * k + 1] - ty;
        a1 += x * u + y * v; b1 += x * v - y * u; d += x * x + y * y;
      }
      const a = a1 / d, b = b1 / d;
      best = [a, b, tx - (a * sx - b * sy), ty - (b * sx + a * sy)]; bestN = cnt;
    }
    return { M: best, inliers: bestN, total: n };
  }
  function sim2(x1, y1, x2, y2, u1, v1, u2, v2) {
    const dx = x2 - x1, dy = y2 - y1, du = u2 - u1, dv = v2 - v1, d = dx * dx + dy * dy;
    if (d < 25) return null;
    const a = (dx * du + dy * dv) / d, b = (dx * dv - dy * du) / d;
    return [a, b, u1 - (a * x1 - b * y1), v1 - (b * x1 + a * y1)];
  }
  function resizeGray(cv, gray, w, h, nw, nh) {
    const m = cv.matFromArray(h, w, cv.CV_8UC1, gray), o = new cv.Mat();
    cv.resize(m, o, new cv.Size(nw, nh), 0, 0, nw < w ? cv.INTER_AREA : cv.INTER_LINEAR);
    const out = new Uint8Array(o.data); m.delete(); o.delete(); return out;
  }
  function flipX(g, w, h) { const o = new Uint8Array(w * h); for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) o[y * w + x] = g[y * w + w - 1 - x]; return o; }

  function getRef(cv, earth, sun, size, step, hi) {
    hi = !!(hi && D.hi);
    const key = [earth.lat, earth.lon, sun.lat, sun.lon].map(v => v.toFixed(2)).join(',') + ',' + size + (hi ? ',hi' : '');
    if (D.refCache.has(key)) return D.refCache.get(key);
    const g = renderRef(earth, sun, size, step, hi);
    const f = orb(cv, g, size, size, size > 1500 ? 6000 : 2500);
    const r = { gray: g, size, feat: f, feats: { orb: f }, earth, sun, nfeat: f.pts.length / 2 };
    if (D.log) D.log.push({ k: 'ref', size, sunLat: +sun.lat.toFixed(2), sunLon: +sun.lon.toFixed(2), col: +(((90 - sun.lon) % 360 + 360) % 360).toFixed(1), feats: r.nfeat, t: Date.now() - D.t0 });
    for (const [k, v] of D.refCache) { if (D.refCache.size >= 3) { for (const kk in v.feats) v.feats[kk].des.delete(); D.refCache.delete(k); } }
    D.refCache.set(key, r);
    return r;
  }

  // Close-ups near the terminator, time unknown: render only a band of longitudes next to the terminator
  // (where such an image must lie) at high resolution, and find SIFT features only there. ~4x cheaper per lighting.
  function terminatorBand(sun) {
    const T = sun.lon > 0 ? sun.lon - 90 : sun.lon + 90, sg = sun.lon > T ? 1 : -1;
    const a = T - 12 * sg, b = T + 45 * sg;
    return [Math.max(-89, Math.min(a, b)), Math.min(89, Math.max(a, b))];
  }
  function getBandRef(cv, sun, size, step, earth) {
    earth = earth || { lat: 0, lon: 0 }; const band = terminatorBand(sun), t0 = Date.now();
    const g = renderRef(earth, sun, size, step || 1, true, band), r = size / 2, t1 = Date.now();
    // bounding columns of the band on the disc
    let x0 = size, x1 = 0;
    for (let y = 0; y < size; y += 4) for (let x = 0; x < size; x++) if (g[y * size + x]) { if (x < x0) x0 = x; if (x > x1) x1 = x; }
    x0 = Math.max(0, x0 - 8); x1 = Math.min(size, x1 + 9);
    const w = Math.max(16, x1 - x0), crop = new Uint8Array(w * size);
    for (let y = 0; y < size; y++) crop.set(g.subarray(y * size + x0, y * size + x0 + w), y * w);
    const f = orb(cv, crop, w, size, 5000, 'sift');
    for (let i = 0; i < f.pts.length; i += 2) f.pts[i] += x0;
    if (D.prof) console.log("bandref render", t1 - t0, "sift", Date.now() - t1, "w", w);
    const ref = { gray: g, size, feats: { sift: f }, feat: f, earth, sun, nfeat: f.pts.length / 2, band };
    if (D.log) D.log.push({ k: 'ref', size, band, sunLon: +sun.lon.toFixed(2), col: +(((90 - sun.lon) % 360 + 360) % 360).toFixed(1), feats: ref.nfeat, t: Date.now() - D.t0 });
    return ref;
  }
  function freeRef(ref) { for (const k in ref.feats) ref.feats[k].des.delete(); }
  // Image features at a given long-side size (normal + mirrored), cached per registration
  function refFeat(cv, ref, kind) {
    if (!ref.feats[kind]) ref.feats[kind] = orb(cv, ref.gray, ref.size, ref.size, kind === 'sift' ? (ref.size > 1500 ? 6000 : 3000) : 6000, kind);
    return ref.feats[kind];
  }
  function imgFeat(cv, IMG, L, nf, kind) {
    nf = nf || 4000; kind = kind || 'orb'; const key = L + '/' + nf + '/' + kind;
    if (IMG.cache[key]) return IMG.cache[key];
    const s = L / Math.max(IMG.w, IMG.h), nw = Math.max(8, Math.round(IMG.w * s)), nh = Math.max(8, Math.round(IMG.h * s));
    const g = resizeGray(cv, IMG.gray, IMG.w, IMG.h, nw, nh), gm = flipX(g, nw, nh);
    const r = { L, s, nw, nh, g: [g, gm], f: [orb(cv, g, nw, nh, nf, kind), orb(cv, gm, nw, nh, nf, kind)] };
    IMG.cache[key] = r; return r;
  }
  function freeImg(IMG) { for (const k in IMG.cache) IMG.cache[k].f.forEach(f => f.des.delete()); IMG.cache = {}; }
  // normalized cross-correlation between the (small) image and the reference under similarity M
  function ncc(g, nw, nh, M, ref) {
    const [a, b, tx, ty] = M, S = ref.size; let n = 0, sa = 0, sb = 0, saa = 0, sbb = 0, sab = 0;
    const st = Math.max(1, Math.round(Math.sqrt(nw * nh / 40000)));
    for (let y = 0; y < nh; y += st) for (let x = 0; x < nw; x += st) {
      const xr = a * x - b * y + tx, yr = b * x + a * y + ty;
      if (xr < 0 || yr < 0 || xr > S - 2 || yr > S - 2) continue;
      const x0 = xr | 0, y0 = yr | 0, fx = xr - x0, fy = yr - y0, i = y0 * S + x0, R = ref.gray;
      const v = (R[i] * (1 - fx) + R[i + 1] * fx) * (1 - fy) + (R[i + S] * (1 - fx) + R[i + S + 1] * fx) * fy;
      const u = g[y * nw + x];
      n++; sa += u; sb += v; saa += u * u; sbb += v * v; sab += u * v;
    }
    if (n < 200) return 0;
    const cov = sab / n - sa * sb / n / n, va = saa / n - (sa / n) ** 2, vb = sbb / n - (sb / n) ** 2;
    return cov / Math.sqrt(Math.max(va * vb, 1e-9));
  }
  function matchOne(cv, IMG, L, ref, nf, kind) {
    kind = kind || 'orb';
    const F = imgFeat(cv, IMG, L, nf, kind), res = [], RF = refFeat(cv, ref, kind);
    for (const mir of [0, 1]) {
      const mp = matchPts(cv, F.f[mir], RF);
      const r = ransacSim(mp.src, mp.dst, ref.size / 340, 3000);
      res.push(r ? { ...r, mirror: !!mir, mp } : { inliers: 0, mirror: !!mir });
    }
    res.sort((p, q) => q.inliers - p.inliers);
    const best = { ...res[0], second: res[1].inliers, s: F.s, nw: F.nw, nh: F.nh, L, nf, kind, ncc: 0 };
    if (best.M) {
      const sc = Math.hypot(best.M[0], best.M[1]);
      // footprint of the image in the reference must be plausible (not a speck, not larger than ~3 discs)
      const foot = sc * Math.max(F.nw, F.nh) / ref.size;
      if (foot < 0.03 || foot > 3) best.inliers = Math.min(best.inliers, 5);
      else best.ncc = ncc(F.g[best.mirror ? 1 : 0], F.nw, F.nh, best.M, ref);
    }
    best.score = best.inliers * Math.max(0.05, best.ncc) - best.second;
    best.ref = ref;
    if (!D.best || best.score > D.best.score) D.best = best;
    if (D.log) D.log.push({ k: 'try', det: kind, col: +(((90 - ref.sun.lon) % 360 + 360) % 360).toFixed(1), refSize: ref.size, L, imgFeats: F.f[0].pts.length / 2, inl: best.inliers, second: best.second, ncc: +best.ncc.toFixed(3), mirror: best.mirror, ok: accepted(best), t: Date.now() - D.t0 });
    return best;
  }
  function strong(b) { return accepted(b) && ((b.ncc > 0.6 && b.inliers >= 20) || (b.inliers >= 80 && b.inliers > 5 * b.second)); }
  function accepted(b) {
    if (!b || !b.M) return false;
    return (b.inliers >= 25 && b.inliers > 2 * b.second && b.ncc > 0.3) || (b.inliers >= 10 && b.inliers >= 2 * b.second && b.ncc >= 0.5)
      || (b.inliers >= 8 && b.inliers >= 2.5 * b.second && b.ncc >= 0.8); // few matches, but the whole picture lines up very well
  }

  // Compose: full-res image px (x,y) -> normalized disc coords (X,Y) of the Earth view. Returns [t00,t01,t02,t10,t11,t12]
  function toDiscTransform(best, size) {
    const s = best.s, nw = best.nw, M = best.M, r = size / 2;
    // full -> small: xs = s*x (+ mirror: nw-1-xs), ys = s*y
    const fx = best.mirror ? -s : s, cx = best.mirror ? nw - 1 : 0;
    // ref px: xr = a*xs - b*ys + tx ; yr = b*xs + a*ys + ty
    const [a, b, tx, ty] = M;
    const xr = [a * fx, -b * s, a * cx + tx], yr = [b * fx, a * s, b * cx + ty];
    // X = (xr + 0.5 - r)/r ; Y = (r - yr - 0.5)/r
    return [xr[0] / r, xr[1] / r, (xr[2] + 0.5 - r) / r, -yr[0] / r, -yr[1] / r, (r - yr[2] - 0.5) / r];
  }

  function register(cv, gray, w, h, eph, progress, hints) {
    const IMG = { gray, w, h, cache: {} };
    D.log = []; D.t0 = Date.now(); D.best = null;
    try {
      const r = registerInner(cv, IMG, eph, progress, hints);
      r.log = D.log; r.thumbs = thumbs(r.okBest || D.best, IMG);
      delete r.okBest; return r;
    } finally { freeImg(IMG); D.log = null; }
  }
  // small pictures for the diagnostics view: the rendered reference disc and the region the image was matched to
  function shrink(src, W, H, x0, y0, cw, ch, max) {
    const s = Math.min(1, max / Math.max(cw, ch)), w = Math.max(1, Math.round(cw * s)), h = Math.max(1, Math.round(ch * s)), o = new Uint8Array(w * h);
    for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
      const sx = Math.min(W - 1, Math.max(0, Math.floor(x0 + (x + 0.5) / s))), sy = Math.min(H - 1, Math.max(0, Math.floor(y0 + (y + 0.5) / s)));
      o[y * w + x] = src[sy * W + sx];
    }
    return { data: o, w, h };
  }
  function thumbs(b, IMG) {
    if (!b || !b.ref) return null;
    const ref = b.ref, S = ref.size, out = { disc: shrink(ref.gray, S, S, 0, 0, S, S, 320), col: +(((90 - ref.sun.lon) % 360 + 360) % 360).toFixed(1) };
    if (b.M) {
      const [a, bb, tx, ty] = b.M, pts = [[0, 0], [b.nw, 0], [b.nw, b.nh], [0, b.nh]].map(([x, y]) => [a * x - bb * y + tx, bb * x + a * y + ty]);
      out.quad = pts.map(([x, y]) => [x / S, y / S]);
      let x0 = Math.min(...pts.map(p => p[0])), x1 = Math.max(...pts.map(p => p[0])), y0 = Math.min(...pts.map(p => p[1])), y1 = Math.max(...pts.map(p => p[1]));
      const m = 0.15 * Math.max(x1 - x0, y1 - y0); x0 -= m; y0 -= m; x1 += m; y1 += m;
      if (x1 - x0 > 4 && x1 - x0 < 3 * S) {
        // the reference resampled into the image's own frame (same orientation, mirroring and crop as the photo)
        const k = Math.min(1, 360 / Math.max(b.nw, b.nh)), w = Math.max(1, Math.round(b.nw * k)), h = Math.max(1, Math.round(b.nh * k)), o = new Uint8Array(w * h);
        for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
          const xs = (x + 0.5) / k, ys = (y + 0.5) / k, xr = a * xs - bb * ys + tx, yr = bb * xs + a * ys + ty;
          o[y * w + x] = xr >= 0 && yr >= 0 && xr < S && yr < S ? ref.gray[(yr | 0) * S + (xr | 0)] : 0;
        }
        out.crop = { data: b.mirror ? flipX(o, w, h) : o, w, h };
      }
    }
    return out;
  }
  // ORB first (fast); if that fails and SIFT is available, SIFT on the same high-resolution reference
  function tryLighting(cv, IMG, earth, sun, sides, progress, label) {
    const ref = getRef(cv, earth, sun, 2048, 1, true);
    let best = null;
    for (const L of sides) {
      progress && progress(`${label}: matching features (${L} px)…`);
      const b = matchOne(cv, IMG, L, ref);
      if (!best || b.score > best.score) best = b;
      if (accepted(b) && b.ncc > 0.45) return best;
    }
    if (!accepted(best) && hasSIFT(cv)) {
      for (const L of sides) {
        progress && progress(`${label}: matching SIFT features (${L} px)…`);
        const b = matchOne(cv, IMG, L, ref, 4000, 'sift');
        if (b.score > best.score || (accepted(b) && !accepted(best))) best = b;
        if (accepted(b) && b.ncc > 0.45) break;
      }
    }
    return best;
  }
  // Last resort for close-ups without a time: most of them show relief near the terminator. For each lighting, render
  // only the band of longitudes next to the terminator and match SIFT features there (coarse pass, then a finer one).
  function terminatorSearch(cv, IMG, earth, sunLat, progress) {
    if (!hasSIFT(cv) || !D.hi) return null;
    const big = Math.max(IMG.w, IMG.h);
    const passes = [{ size: 1024, dc: 10, L: Math.min(big, 360) }, { size: 1536, dc: 8, L: Math.min(big, 480) }];
    for (let pi = 0; pi < passes.length; pi++) {
      const ps = passes[pi], cols = [];
      for (let c = 0; c < 360; c += ps.dc) if (c < 250 || c > 290) cols.push(c); // skip the days around new moon
      let best = null;
      for (let k = 0; k < cols.length; k++) {
        const c = cols[k];
        progress && progress(`Close-up search near the terminator${pi ? ' (finer)' : ''}: colongitude ${c}° (${Math.round(100 * k / cols.length)}%)`);
        const ref = getBandRef(cv, { lat: sunLat, lon: 90 - c }, ps.size, 2, earth);
        if (ref.nfeat < 50) { freeRef(ref); continue; }
        const b = matchOne(cv, IMG, ps.L, ref, 4000, 'sift');
        if (accepted(b) && (!best || b.score > best.score)) { if (best) freeRef(best.ref); best = b; best.c = c; }
        else freeRef(ref);
        if (best && best.inliers >= 15 && best.ncc >= 0.8 && best.inliers >= 4 * best.second) break;
      }
      if (!best) continue;
      // refine the lighting at full resolution
      let top = null;
      for (const d of [0, -ps.dc / 2, ps.dc / 2]) {
        const sun = { lat: sunLat, lon: 90 - (best.c + d) };
        progress && progress(`Refining at colongitude ${(((best.c + d) % 360) + 360) % 360}°…`);
        const ref = getBandRef(cv, sun, 2048, 1, earth);
        for (const L of [Math.min(big, 560), Math.min(big, 420)]) {
          const b = matchOne(cv, IMG, L, ref, 4000, 'sift');
          if (accepted(b) && (!top || b.score > top.b.score)) { if (top && top.b.ref !== ref) freeRef(top.b.ref); top = { b, sun }; }
        }
        if (!top || top.b.ref !== ref) freeRef(ref);
        if (top && top.b.inliers >= 20 && top.b.ncc >= 0.85 && top.b.inliers >= 5 * top.b.second) break;
      }
      if (top) return top;
      return { b: best, sun: { lat: sunLat, lon: 90 - best.c } };
    }
    return null;
  }
  function registerInner(cv, IMG, eph, progress, hints) {
    const SIZE = 2048, big = Math.max(IMG.w, IMG.h);
    const sides = [1100, 700, 1700, 420, 2400, 260].filter(L => L <= big * 2.2);
    let best = null;
    if (!eph && hints && hints.length) {
      // no time, but other images (probably from the same night) are placed: try their lighting first
      const seen = [], expanded = [];
      for (const h of hints) for (const d of [0, -3, 3]) expanded.push({ earth: h.earth, sun: { lat: h.sun.lat, lon: h.sun.lon + d } });
      for (const h of expanded) {
        if (seen.some(q => Math.abs(q.sun.lon - h.sun.lon) < 2 && Math.abs(q.sun.lat - h.sun.lat) < 1)) continue;
        seen.push(h);
        const b = tryLighting(cv, IMG, h.earth, h.sun, sides, progress, 'Lighting from your other images');
        if (accepted(b)) return finishRefined(cv, IMG, b, h.earth, h.sun, `lighting of another placed image${b.kind === 'sift' ? ' (SIFT)' : ''}`, null, progress);
      }
    }
    if (eph) {
      progress && progress('Rendering the Moon for the observation time…');
      const ref = getRef(cv, eph.earth, eph.sun, SIZE, 1, true);
      for (const L of sides) {
        progress && progress(`Matching features (${L} px)…`);
        const b = matchOne(cv, IMG, L, ref);
        if (!best || b.score > best.score) best = b;
        if (accepted(b) && b.ncc > 0.45) break;
      }
      if (!accepted(best) && hasSIFT(cv)) {
        for (const L of sides) {
          progress && progress(`Matching with SIFT features (${L} px)…`);
          const b = matchOne(cv, IMG, L, ref, 4000, 'sift');
          if (b.score > best.score || (accepted(b) && !accepted(best))) best = b;
          if (accepted(b) && b.ncc > 0.45) break;
        }
      }
      if (accepted(best)) return finishRefined(cv, IMG, best, eph.earth, eph.sun, best.kind === 'sift' ? 'timestamp (SIFT)' : 'timestamp', eph, progress);
      progress && progress('Timestamp lighting did not match – searching other lighting…');
    }
    // Unknown (or wrong) time: sweep the Sun around the Moon, then refine at full resolution.
    const earth = eph ? eph.earth : { lat: 0, lon: 0 }, sunLat = eph ? eph.sun.lat : 0;
    const sw = [280, 560].filter(L => L <= big * 2.2);
    let bc = null;
    for (let c = 0; c < 360; c += 5) {
      progress && progress(`Searching lighting: colongitude ${c}° (${Math.round(c / 3.6)}%)`);
      const ref = getRef(cv, earth, { lat: sunLat, lon: 90 - c }, 1024, 2);
      for (const L of sw) {
        const b = matchOne(cv, IMG, L, ref, 1500);
        if (!bc || b.score > bc.b.score) bc = { b, c };
      }
      if (strong(bc.b)) break;
    }
    const L0 = bc && bc.b.M ? bc.b.L : 0, fin = [];
    for (const dc of (bc && bc.b.M ? [0, -3, 3] : [])) {
      const c = bc.c + dc, sun = { lat: sunLat, lon: 90 - c };
      progress && progress(`Refining at colongitude ${((c % 360) + 360) % 360}°…`);
      const ref = getRef(cv, earth, sun, SIZE, 1, true);
      for (const L of [L0 * 2, L0 * 1.4, L0 * 2.8].map(Math.round).filter(L => L <= big * 2.2 && L >= 120)) {
        const b = matchOne(cv, IMG, L, ref);
        fin.push({ b, sun, c });
        if (strong(b)) break;
      }
      if (fin.some(f => strong(f.b))) break;
    }
    fin.sort((p, q) => q.b.score - p.b.score);
    const f = fin.find(f => accepted(f.b));
    if (f) return finishRefined(cv, IMG, f.b, earth, f.sun, eph ? 'lighting search (timestamp lighting off)' : 'lighting search', null, progress);
    if (bc && accepted(bc.b)) {
      const ref = getRef(cv, earth, { lat: sunLat, lon: 90 - bc.c }, 1024, 2);
      return finishRefined(cv, IMG, bc.b, earth, { lat: sunLat, lon: 90 - bc.c }, 'lighting search (coarse)', null, progress);
    }
    const tb = terminatorSearch(cv, IMG, earth, sunLat, progress);
    if (tb) return finishRefined(cv, IMG, tb.b, earth, tb.sun, 'terminator search (SIFT)', null, progress);
    return { ok: false, inliers: fin.length ? fin[0].b.inliers : 0, earth };
  }
  // ---------- pose refinement: libration + similarity from the matched features, then a smooth residual mesh ----------
  // Every inlier pair links a pixel of the image to a 3-D point on the Moon. We search the sub-Earth point (libration)
  // that, together with a similarity transform, explains those pairs best; then we model what is left over
  // (optics, seeing, small rendering errors) with a coarse, smooth displacement mesh.
  function pairsOf(b, loose) {
    const ref = b.ref, S = ref.size, r = S / 2, B0 = basis(ref.earth), thr2 = (S / 340 * (loose || 1)) ** 2;
    const [a, bb, tx, ty] = b.M, out = [];
    if (!b.mp) return out;
    const { src, dst } = b.mp;
    for (let k = 0; k < src.length / 2; k++) {
      const xs = src[2 * k], ys = src[2 * k + 1], xr = dst[2 * k], yr = dst[2 * k + 1];
      const ex = a * xs - bb * ys + tx - xr, ey = bb * xs + a * ys + ty - yr;
      if (ex * ex + ey * ey > thr2) continue;
      const X = (xr + 0.5 - r) / r, Y = (r - yr - 0.5) / r, rr = X * X + Y * Y;
      if (rr > 0.995) continue;
      const Z = Math.sqrt(1 - rr);
      const p = [0, 1, 2].map(i => X * B0.a[i] + Y * B0.u[i] + Z * B0.e[i]);
      out.push({ x: (b.mirror ? b.nw - 1 - xs : xs) / b.s, y: ys / b.s, p });
    }
    return out;
  }
  // least-squares similarity (x,y) -> (X,Y); reflect = true for a normal (not mirrored) photo (image y points down)
  function fitSimXY(pts, XY, reflect) {
    const n = pts.length, sg = reflect ? -1 : 1; let mx = 0, my = 0, mX = 0, mY = 0;
    for (let i = 0; i < n; i++) { mx += pts[i].x; my += pts[i].y; mX += XY[2 * i]; mY += XY[2 * i + 1]; }
    mx /= n; my /= n; mX /= n; mY /= n;
    let sa = 0, sb = 0, ss = 0;
    for (let i = 0; i < n; i++) {
      const x = pts[i].x - mx, y = (pts[i].y - my) * sg, X = XY[2 * i] - mX, Y = XY[2 * i + 1] - mY;
      sa += x * X + y * Y; sb += x * Y - y * X; ss += x * x + y * y;
    }
    const a = sa / ss, b = sb / ss, T = [a, -b * sg, 0, b, a * sg, 0];
    T[2] = mX - (T[0] * mx + T[1] * my); T[5] = mY - (T[3] * mx + T[4] * my);
    let e = 0;
    for (let i = 0; i < n; i++) { const X = T[0] * pts[i].x + T[1] * pts[i].y + T[2] - XY[2 * i], Y = T[3] * pts[i].x + T[4] * pts[i].y + T[5] - XY[2 * i + 1]; e += X * X + Y * Y; }
    return { T, rms: Math.sqrt(e / n) };
  }
  function evalEarth(pts, earth, mirror) {
    const B = basis(earth), XY = new Float64Array(pts.length * 2), use = [];
    let k = 0;
    for (const q of pts) {
      if (q.p[0] * B.e[0] + q.p[1] * B.e[1] + q.p[2] * B.e[2] < 0.03) continue;
      XY[2 * k] = q.p[0] * B.a[0] + q.p[1] * B.a[1] + q.p[2] * B.a[2]; XY[2 * k + 1] = q.p[0] * B.u[0] + q.p[1] * B.u[1] + q.p[2] * B.u[2];
      use.push(q); k++;
    }
    if (use.length < 8) return null;
    const f = fitSimXY(use, XY, !mirror);
    return { ...f, earth, n: use.length, XY: XY.subarray(0, 2 * k), use };
  }
  function searchEarth(pts, e0, range, mirror) {
    // cost = rms, slightly penalised for leaving the starting point (keeps close-ups, where libration is barely visible, stable)
    const cost = r => r.rms * (1 + 0.0015 * ((r.earth.lat - e0.lat) ** 2 + (r.earth.lon - e0.lon) ** 2));
    let best = evalEarth(pts, e0, mirror); if (!best) return null;
    for (const [rg, st] of [[range, range / 8], [range / 8, range / 40]]) {
      const c = best.earth;
      for (let dl = -rg; dl <= rg + 1e-9; dl += st) for (let dn = -rg; dn <= rg + 1e-9; dn += st) {
        const e = { lat: c.lat + dl, lon: c.lon + dn };
        if (Math.abs(e.lat - e0.lat) > range || Math.abs(e.lon - e0.lon) > range) continue;
        const r = evalEarth(pts, e, mirror); if (r && cost(r) < cost(best)) best = r;
      }
    }
    return best;
  }
  // smooth residual mesh in image space: offset (px) = where a point really is − where the global model puts it
  function residualMesh(fit, pts, w, h) {
    const T = fit.T, det = T[0] * T[4] - T[1] * T[3], B = basis(fit.earth);
    const ia = T[4] / det, ib = -T[1] / det, ic = -T[3] / det, id = T[0] / det;
    const res = [];
    for (const q of pts) {
      if (q.p[0] * B.e[0] + q.p[1] * B.e[1] + q.p[2] * B.e[2] < 0.03) continue;
      const X = q.p[0] * B.a[0] + q.p[1] * B.a[1] + q.p[2] * B.a[2] - T[2], Y = q.p[0] * B.u[0] + q.p[1] * B.u[1] + q.p[2] * B.u[2] - T[5];
      const px = ia * X + ib * Y, py = ic * X + id * Y;
      res.push({ x: q.x, y: q.y, dx: q.x - px, dy: q.y - py });
    }
    if (res.length < 40) return null;
    // keep residuals that agree with their neighbours (wrong matches point in random directions)
    const rad2 = (0.12 * Math.max(w, h)) ** 2;
    const good = res.filter(r => {
      const nb = res.filter(o => o !== r && (o.x - r.x) ** 2 + (o.y - r.y) ** 2 < rad2);
      if (nb.length < 4) return false;
      const mx = nb.map(o => o.dx).sort((a, b) => a - b)[nb.length >> 1], my = nb.map(o => o.dy).sort((a, b) => a - b)[nb.length >> 1];
      return Math.hypot(r.dx - mx, r.dy - my) < Math.max(4, 0.25 * Math.hypot(mx, my) + 4);
    });
    if (good.length < 40) return null;
    const G = 14, gw = w >= h ? G : Math.max(4, Math.round(G * w / h)), gh = w >= h ? Math.max(4, Math.round(G * h / w)) : G;
    const data = new Float32Array(gw * gh * 2), cw = w / (gw - 1), ch = h / (gh - 1), sig2 = 2 * (1.3 * Math.max(cw, ch)) ** 2;
    for (let j = 0; j < gh; j++) for (let i = 0; i < gw; i++) {
      const cx = i * cw, cy = j * ch; let sx = 0, sy = 0, sw = 0.6; // prior weight pulls empty areas to zero
      for (const r of good) { const wt = Math.exp(-((r.x - cx) ** 2 + (r.y - cy) ** 2) / sig2); sx += wt * r.dx; sy += wt * r.dy; sw += wt; }
      data[2 * (j * gw + i)] = sx / sw; data[2 * (j * gw + i) + 1] = sy / sw;
    }
    // how much does it help? (rms in px before / after)
    const at = (x, y) => {
      const fx = Math.max(0, Math.min(gw - 1.001, x / cw)), fy = Math.max(0, Math.min(gh - 1.001, y / ch)), i = fx | 0, j = fy | 0, u = fx - i, v = fy - j;
      const g = (ii, jj, c) => data[2 * (jj * gw + ii) + c];
      return [0, 1].map(c => (g(i, j, c) * (1 - u) + g(i + 1, j, c) * u) * (1 - v) + (g(i, j + 1, c) * (1 - u) + g(i + 1, j + 1, c) * u) * v);
    };
    let e0 = 0, e1 = 0;
    for (const r of good) { const o = at(r.x, r.y); e0 += r.dx * r.dx + r.dy * r.dy; e1 += (r.dx - o[0]) ** 2 + (r.dy - o[1]) ** 2; }
    let mx = 0; for (let i = 0; i < data.length; i++) mx = Math.max(mx, Math.abs(data[i]));
    return { w: gw, h: gh, data, rmsBefore: Math.sqrt(e0 / good.length), rmsAfter: Math.sqrt(e1 / good.length), maxOff: mx, n: good.length };
  }
  function finishRefined(cv, IMG, b, earth0, sun, method, eph, progress) {
    const range = eph ? 1.5 : 8; // with a timestamp only topocentric parallax / clock errors remain
    let pts = pairsOf(b), fit = pts.length >= 12 && !D.noRefine ? searchEarth(pts, earth0, range, b.mirror) : null;
    const fit0 = pts.length >= 12 ? evalEarth(pts, earth0, b.mirror) : null;
    let used = b;
    if (fit && !eph && Math.hypot(fit.earth.lat - earth0.lat, fit.earth.lon - earth0.lon) > 0.8) {
      // the libration differs noticeably: render the Moon as seen with that libration and match again
      progress && progress('Refining libration…');
      const ref2 = b.ref.band ? getBandRef(cv, sun, b.ref.size, 1, fit.earth) : getRef(cv, fit.earth, sun, b.ref.size, b.ref.size > 1500 ? 1 : 2, b.ref.size > 1500 || b.kind === 'sift');
      const b2 = matchOne(cv, IMG, b.L, ref2, b.nf, b.kind);
      if (accepted(b2)) {
        const pts2 = pairsOf(b2), fit2 = pts2.length >= 12 ? searchEarth(pts2, fit.earth, 2, b2.mirror) : null;
        if (fit2 && fit2.n >= fit.n * 0.8) { fit = fit2; used = b2; }
      }
    }
    const r = finish(used, used.ref.size, used.ref.earth, sun, method);
    if (fit) {
      r.T = fit.T; r.earth = fit.earth; r.libFit = { lat: +fit.earth.lat.toFixed(2), lon: +fit.earth.lon.toFixed(2), rmsKm: +(fit.rms * 1737.4).toFixed(2), rmsStartKm: fit0 ? +(fit0.rms * 1737.4).toFixed(2) : null, n: fit.n, from: earth0 };
      const loose = pairsOf(used, 4);
      const mesh = residualMesh(fit, loose.length > 3000 ? loose.filter((_, i) => i % Math.ceil(loose.length / 3000) === 0) : loose, IMG.w, IMG.h);
      if (D.dbg) D.dbg.mesh = mesh, D.dbg.loose = loose, D.dbg.fit = fit;
      if (mesh && mesh.rmsAfter < mesh.rmsBefore * 0.95 && mesh.maxOff >= 2) r.warp = mesh;
      r.kmPerPx = Math.sqrt(Math.abs(fit.T[0] * fit.T[4] - fit.T[1] * fit.T[3])) * 1737.4;
      if (D.log) D.log.push({ k: 'pose', lat: r.libFit.lat, lon: r.libFit.lon, rmsKm: r.libFit.rmsKm, n: fit.n, mesh: mesh ? { before: +mesh.rmsBefore.toFixed(2), after: +mesh.rmsAfter.toFixed(2), max: +mesh.maxOff.toFixed(1), used: !!r.warp } : null });
    }
    return r;
  }
  // ---------- fine alignment: dense local matching against a high-resolution rendering in the image's own frame ----------
  function setHiData(h) { D.hi = h; }
  function hiSample(img, W, H, lat, lon) {
    const x = (lon - D.hi.lon0) / (D.hi.lon1 - D.hi.lon0) * W - 0.5, y = (90 - lat) / 180 * H - 0.5;
    return bilinear(img, W, H, x, y, false);
  }
  function warpAtR(warp, gw, gh, x, y) {
    if (!warp) return [0, 0];
    const cw = gw / (warp.w - 1), ch = gh / (warp.h - 1);
    const fx = Math.max(0, Math.min(warp.w - 1.001, x / cw)), fy = Math.max(0, Math.min(warp.h - 1.001, y / ch)), i = fx | 0, j = fy | 0, u = fx - i, v = fy - j;
    const g = (ii, jj, c) => warp.data[2 * (jj * warp.w + ii) + c];
    return [0, 1].map(c => (g(i, j, c) * (1 - u) + g(i + 1, j, c) * u) * (1 - v) + (g(i, j + 1, c) * (1 - u) + g(i + 1, j + 1, c) * u) * v);
  }
  // Render the Moon (LROC albedo + LOLA 16 px/deg relief and shadows) exactly as the current placement says the image sees it
  function renderImageFrame(r, gw, gh, k, sun) {
    const w = Math.round(gw * k), h = Math.round(gh * k), out = new Float32Array(w * h), vals = [];
    const T = r.T, B = r.B || basis(r.earth), s = P(sun.lat, sun.lon), H = D.hi;
    const dLat = 180 / H.dH, dLon = (H.lon1 - H.lon0) / H.dW, dy = RM * dLat * RAD;
    for (let j = 0; j < h; j++) for (let i = 0; i < w; i++) {
      let x = (i + 0.5) / k, y = (j + 0.5) / k;
      const o = warpAtR(r.warp, gw, gh, x, y); x -= o[0]; y -= o[1];
      const X = T[0] * x + T[1] * y + T[2], Y = T[3] * x + T[4] * y + T[5], rr = X * X + Y * Y;
      if (rr >= 1) continue;
      const Z = Math.sqrt(1 - rr);
      const p0 = X * B.a[0] + Y * B.u[0] + Z * B.e[0], p1 = X * B.a[1] + Y * B.u[1] + Z * B.e[1], p2 = X * B.a[2] + Y * B.u[2] + Z * B.e[2];
      const lat = Math.asin(Math.max(-1, Math.min(1, p1))) / RAD, lon = Math.atan2(p0, p2) / RAD;
      if (lon < H.lon0 + 1 || lon > H.lon1 - 1) continue;
      const cl = Math.max(0.02, Math.cos(lat * RAD)), slo = Math.sin(lon * RAD), clo = Math.cos(lon * RAD), sl = Math.sin(lat * RAD);
      const hC = hiSample(H.dem, H.dW, H.dH, lat, lon);
      const dLo = dLon / cl > 3 ? 3 : dLon / cl;
      const gx = (hiSample(H.dem, H.dW, H.dH, lat, lon + dLo) - hiSample(H.dem, H.dW, H.dH, lat, lon - dLo)) / (2 * RM * cl * dLo * RAD);
      const gy = (hiSample(H.dem, H.dW, H.dH, lat + dLat, lon) - hiSample(H.dem, H.dW, H.dH, lat - dLat, lon)) / (2 * dy);
      const e0 = clo, e2 = -slo, n0 = -sl * slo, n1 = cl, n2 = -sl * clo;
      let m0 = p0 - gx * e0 - gy * n0, m1 = p1 - gy * n1, m2 = p2 - gx * e2 - gy * n2;
      const ml = Math.hypot(m0, m1, m2); m0 /= ml; m1 /= ml; m2 /= ml;
      let mu0 = m0 * s[0] + m1 * s[1] + m2 * s[2];
      const mu0s = p0 * s[0] + p1 * s[1] + p2 * s[2];
      if (mu0s < -0.03 || mu0 <= 0) mu0 = 0;
      else {
        const se = e0 * s[0] + e2 * s[2], sn = n0 * s[0] + n1 * s[1] + n2 * s[2], hz = Math.hypot(se, sn) + 1e-9, tanEl = mu0s / hz;
        if (tanEl < 0.3) {
          const maxK = Math.min(160, Math.ceil(21000 / Math.max(tanEl, 0.004) / dy));
          for (let kk = 1; kk <= maxK; kk++) {
            const dist = kk * dy, la2 = lat + sn / hz * kk * dLat, lo2 = lon + se / hz * kk * dLat / cl;
            if (lo2 < H.lon0 || lo2 > H.lon1 || la2 > 89.9 || la2 < -89.9) break;
            if (hiSample(H.dem, H.dW, H.dH, la2, lo2) - dist * dist / (2 * RM) > hC + dist * tanEl) { mu0 = 0; break; }
          }
        }
      }
      const alb = hiSample(H.alb, H.aW, H.aH, lat, lon) / 255;
      const v = alb * (2 * mu0 / (mu0 + Z + 1e-6));
      out[j * w + i] = v; if (v > 0 && ((i + j) & 7) === 0) vals.push(v);
    }
    vals.sort((a, b) => a - b);
    const hi = vals.length ? vals[Math.floor(vals.length * 0.995)] : 1, g = new Uint8Array(w * h);
    for (let q = 0; q < g.length; q++) g[q] = Math.min(255, out[q] / hi * 255);
    return { g, w, h };
  }
  // least squares for v ≈ A·c (A rows [x, y, 1])
  function solve3(A, v) {
    const M = [[0, 0, 0], [0, 0, 0], [0, 0, 0]], b = [0, 0, 0];
    for (let k = 0; k < A.length; k++) for (let i = 0; i < 3; i++) { b[i] += A[k][i] * v[k]; for (let j = 0; j < 3; j++) M[i][j] += A[k][i] * A[k][j]; }
    const det = m => m[0][0] * (m[1][1] * m[2][2] - m[1][2] * m[2][1]) - m[0][1] * (m[1][0] * m[2][2] - m[1][2] * m[2][0]) + m[0][2] * (m[1][0] * m[2][1] - m[1][1] * m[2][0]);
    const D0 = det(M); if (Math.abs(D0) < 1e-9) return null;
    return [0, 1, 2].map(c => det(M.map((row, i) => row.map((x, j) => j === c ? b[i] : x))) / D0);
  }
  function claheMat(cv, g, w, h, blur) {
    const m = cv.matFromArray(h, w, cv.CV_8UC1, g), c = new cv.Mat(), cl = new cv.CLAHE(2.0, new cv.Size(8, 8));
    if (blur) cv.GaussianBlur(m, m, new cv.Size(0, 0), blur, blur, cv.BORDER_REPLICATE);
    cl.apply(m, c); cl.delete(); m.delete(); return c;
  }
  function fineAlign(cv, gray, gw, gh, r, sun, progress) {
    if (!D.hi || !r.ok) return null;
    const k = Math.min(1, 1400 / Math.max(gw, gh));
    const sw = Math.round(gw * k), sh = Math.round(gh * k);
    const small = resizeGray(cv, gray, gw, gh, sw, sh), imgM = claheMat(cv, small, sw, sh);
    const passes = [{ R: r.snap ? 48 : 28, P: r.snap ? 80 : 64, G: 18 }, { R: 12, P: 48, G: 24 }, { R: 6, P: 40, G: 32 }, { R: 4, P: 36, G: 32 }];
    const stats = [];
    for (let pi = 0; pi < passes.length; pi++) {
      const { R, P: Pz, G } = passes[pi];
      progress && progress(`Fine alignment ${pi + 1}/${passes.length}…`);
      const ren = renderImageFrame(r, gw, gh, k, sun), refM = claheMat(cv, ren.g, sw, sh, 1.2);
      const gwN = gw >= gh ? G : Math.max(4, Math.round(G * gw / gh)), ghN = gw >= gh ? Math.max(4, Math.round(G * gh / gw)) : G;
      const cw = gw / (gwN - 1), ch = gh / (ghN - 1);
      const d = new Float32Array(gwN * ghN * 2), ok = new Uint8Array(gwN * ghN), score = new Float32Array(gwN * ghN);
      const half = Pz >> 1, res = new cv.Mat();
      for (let j = 0; j < ghN; j++) for (let i = 0; i < gwN; i++) {
        const cx = Math.round(i * cw * k), cy = Math.round(j * ch * k);
        const x0 = cx - half, y0 = cy - half;
        if (x0 - R < 0 || y0 - R < 0 || x0 + Pz + R > sw || y0 + Pz + R > sh) continue;
        // skip empty / dark patches (sky, field stop, unlit side) and patches the rendering does not cover
        let sI = 0, sR = 0, s2 = 0, n = 0;
        for (let yy = y0; yy < y0 + Pz; yy += 4) for (let xx = x0; xx < x0 + Pz; xx += 4) { const v = small[yy * sw + xx]; sI += v; s2 += v * v; sR += ren.g[yy * sw + xx] > 0 ? 1 : 0; n++; }
        const mean = sI / n, sd = Math.sqrt(Math.max(0, s2 / n - mean * mean));
        if (mean < 18 || sd < 6 || sR < n * 0.8) continue;
        const tpl = imgM.roi(new cv.Rect(x0, y0, Pz, Pz)), win = refM.roi(new cv.Rect(x0 - R, y0 - R, Pz + 2 * R, Pz + 2 * R));
        cv.matchTemplate(win, tpl, res, cv.TM_CCOEFF_NORMED);
        const mm = cv.minMaxLoc(res);
        tpl.delete(); win.delete();
        const pk = mm.maxVal; if (pk < 0.35) continue;
        let px = mm.maxLoc.x, py = mm.maxLoc.y;
        if (px <= 0 || py <= 0 || px >= 2 * R || py >= 2 * R) continue; // peak at the border of the search: not trustworthy
        // sub-pixel refinement (parabola through neighbours)
        const at = (x, y) => res.floatAt(y, x);
        const fxp = (at(px - 1, py) - at(px + 1, py)) / (2 * (at(px - 1, py) - 2 * at(px, py) + at(px + 1, py)) || 1);
        const fyp = (at(px, py - 1) - at(px, py + 1)) / (2 * (at(px, py - 1) - 2 * at(px, py) + at(px, py + 1)) || 1);
        const dx = (px - R + Math.max(-0.5, Math.min(0.5, fxp))) / k, dy2 = (py - R + Math.max(-0.5, Math.min(0.5, fyp))) / k;
        const q = j * gwN + i; d[2 * q] = dx; d[2 * q + 1] = dy2; ok[q] = 1; score[q] = pk;
      }
      res.delete(); refM.delete();
      // robust: drop vectors that disagree with their neighbours
      const keep = new Uint8Array(ok);
      for (let j = 0; j < ghN; j++) for (let i = 0; i < gwN; i++) {
        const q = j * gwN + i; if (!ok[q]) continue;
        const nx = [], ny = [];
        for (let b = -2; b <= 2; b++) for (let a = -2; a <= 2; a++) {
          const ii = i + a, jj = j + b; if ((a || b) && ii >= 0 && jj >= 0 && ii < gwN && jj < ghN && ok[jj * gwN + ii]) { nx.push(d[2 * (jj * gwN + ii)]); ny.push(d[2 * (jj * gwN + ii) + 1]); }
        }
        if (nx.length < 2) { if (score[q] < 0.6) keep[q] = 0; continue; }
        nx.sort((a, b) => a - b); ny.sort((a, b) => a - b);
        const mx = nx[nx.length >> 1], my = ny[ny.length >> 1];
        if (Math.hypot(d[2 * q] - mx, d[2 * q + 1] - my) > Math.max(1.5 / k, 0.35 * Math.hypot(mx, my) + 1 / k)) keep[q] = 0;
      }
      // the large-scale part of the shifts (offset, rotation, scale, shear) goes into the transform itself,
      // only what is left over goes into the mesh
      {
        const A = [], bx = [], by = [];
        for (let j = 0; j < ghN; j++) for (let i = 0; i < gwN; i++) { const q = j * gwN + i; if (keep[q]) { A.push([i * cw, j * ch, 1]); bx.push(d[2 * q]); by.push(d[2 * q + 1]); } }
        if (A.length >= 8) {
          let cx, cy;
          if (A.length >= 20) { cx = solve3(A, bx); cy = solve3(A, by); }
          else { // few points: similarity only (shift, rotation, scale) – d = [s -t; t s]·x + b - x
            let mx = 0, my = 0, mdx = 0, mdy = 0; const n = A.length;
            for (let k2 = 0; k2 < n; k2++) { mx += A[k2][0]; my += A[k2][1]; mdx += bx[k2]; mdy += by[k2]; }
            mx /= n; my /= n; mdx /= n; mdy /= n;
            let sa = 0, sb = 0, ss = 0;
            for (let k2 = 0; k2 < n; k2++) { const x = A[k2][0] - mx, y = A[k2][1] - my, u = x + bx[k2] - mdx, v = y + by[k2] - mdy; sa += x * u + y * v; sb += x * v - y * u; ss += x * x + y * y; }
            const sc = sa / ss, st = sb / ss;
            cx = [sc - 1, -st, 0]; cy = [st, sc - 1, 0];
            cx[2] = mx + mdx - (sc * mx - st * my); cy[2] = my + mdy - (st * mx + sc * my);
          }
          if (cx && cy) {
            const T = r.T, G = [1 + cx[0], cx[1], cx[2], cy[0], 1 + cy[1], cy[2]];
            r.T = [T[0] * G[0] + T[1] * G[3], T[0] * G[1] + T[1] * G[4], T[0] * G[2] + T[1] * G[5] + T[2],
                   T[3] * G[0] + T[4] * G[3], T[3] * G[1] + T[4] * G[4], T[3] * G[2] + T[4] * G[5] + T[5]];
            for (let j = 0; j < ghN; j++) for (let i = 0; i < gwN; i++) {
              const q = j * gwN + i, x = i * cw, y = j * ch;
              d[2 * q] -= cx[0] * x + cx[1] * y + cx[2]; d[2 * q + 1] -= cy[0] * x + cy[1] * y + cy[2];
            }
          }
        }
      }
      // smooth, fill gaps (pulled towards "no change"), and fold into the warp:  w'(x) = w(x) - d(x)
      const sig2 = 2 * 1.2 * 1.2, nw = new Float32Array(gwN * ghN * 2);
      let used = 0, sumShift = 0;
      for (let j = 0; j < ghN; j++) for (let i = 0; i < gwN; i++) {
        let sx = 0, sy = 0, swt = 0.25;
        for (let b = -3; b <= 3; b++) for (let a = -3; a <= 3; a++) {
          const ii = i + a, jj = j + b; if (ii < 0 || jj < 0 || ii >= gwN || jj >= ghN) continue;
          const q = jj * gwN + ii; if (!keep[q]) continue;
          const wt = Math.exp(-(a * a + b * b) / sig2) * score[q];
          sx += wt * d[2 * q]; sy += wt * d[2 * q + 1]; swt += wt;
        }
        const q = j * gwN + i, wOld = warpAtR(r.warp, gw, gh, i * cw, j * ch);
        nw[2 * q] = wOld[0] - sx / swt; nw[2 * q + 1] = wOld[1] - sy / swt;
      }
      for (let q = 0; q < gwN * ghN; q++) if (keep[q]) { used++; sumShift += Math.hypot(d[2 * q], d[2 * q + 1]); }
      stats.push({ pass: pi + 1, nodes: gwN * ghN, measured: ok.reduce((a, b) => a + b, 0), used, meanShiftPx: used ? +(sumShift / used).toFixed(2) : 0 });
      if (used < 6) continue;
      let mx = 0; for (let q = 0; q < nw.length; q++) mx = Math.max(mx, Math.abs(nw[q]));
      r.warp = { w: gwN, h: ghN, data: nw, maxOff: mx, rmsBefore: r.warp ? r.warp.rmsBefore : 0, rmsAfter: r.warp ? r.warp.rmsAfter : 0, n: used, fine: true };
    }
    imgM.delete();
    if (D.log) D.log.push({ k: 'fine', stats });
    r.fine = stats;
    return stats;
  }
  function finish(best, size, earth, sun, method) {
    const T = toDiscTransform(best, size);
    const scale = Math.hypot(T[0], T[3]); // disc radii per image px
    const det = T[0] * T[4] - T[1] * T[3];
    let rot = Math.atan2(T[3], T[0]) / RAD; // rotation of image x-axis in disc frame
    return { ok: true, T, earth, sun, mirror: best.mirror, inliers: best.inliers, second: best.second, ncc: best.ncc, method, kmPerPx: scale * 1737.4, rot, okBest: best };
  }

  const api = { setData, setHiData, fineAlign, register, renderRef, basis, P, getRef, _matchOne: matchOne, _accepted: accepted, _getBandRef: getBandRef, _freeRef: freeRef };
  if (typeof module !== 'undefined' && module.exports) module.exports = api; else root.RegCore = api;
})(typeof self !== 'undefined' ? self : this);
