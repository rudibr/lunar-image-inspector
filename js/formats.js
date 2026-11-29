// FITS and TIFF support: decodes to an RGBA canvas (auto-stretched for 16/32-bit astro data) plus metadata such as the observation time.
(function (root) {
  function stretch(planes, w, h) {
    // planes: 1 (mono) or 3 (RGB) Float32Arrays. Linear stretch between the 0.05 % and 99.95 % levels of the luminance.
    const n = w * h, lum = new Float32Array(Math.ceil(n / 13));
    for (let i = 0, k = 0; i < n; i += 13, k++) lum[k] = planes.length === 3 ? (planes[0][i] + planes[1][i] + planes[2][i]) / 3 : planes[0][i];
    const s = lum.filter(v => Number.isFinite(v)).sort();
    const lo = s[Math.floor(s.length * 0.0005)] || 0, hi = s[Math.floor(s.length * 0.9995)] || 1, k = 255 / Math.max(hi - lo, 1e-12);
    const c = document.createElement('canvas'); c.width = w; c.height = h;
    const g = c.getContext('2d'), id = g.createImageData(w, h), d = id.data;
    for (let i = 0; i < n; i++) {
      for (let ch = 0; ch < 3; ch++) {
        const v = (planes.length === 3 ? planes[ch][i] : planes[0][i]);
        d[4 * i + ch] = Number.isFinite(v) ? Math.max(0, Math.min(255, (v - lo) * k)) : 0;
      }
      d[4 * i + 3] = 255;
    }
    g.putImageData(id, 0, 0);
    return c;
  }
  // ---------- FITS ----------
  function parseHeader(u8) {
    const hdr = {}; let off = 0, end = false;
    while (!end && off + 2880 <= u8.length) {
      for (let c = 0; c < 36; c++) {
        const card = String.fromCharCode(...u8.subarray(off + c * 80, off + c * 80 + 80));
        const key = card.slice(0, 8).trim();
        if (key === 'END') { end = true; break; }
        if (card[8] !== '=') continue;
        let v = card.slice(10).trim();
        if (v[0] === "'") { const j = v.indexOf("'", 1); v = v.slice(1, j < 0 ? undefined : j).trim(); }
        else { v = v.split('/')[0].trim(); if (v === 'T') v = true; else if (v === 'F') v = false; else if (v !== '' && !isNaN(+v)) v = +v; }
        hdr[key] = v;
      }
      off += 2880;
    }
    return { hdr, dataOff: off };
  }
  // Walks the HDUs and returns the first image: a primary/IMAGE extension array, or a tile-compressed image
  // (fpack / Astroart / PixInsight "compressed FITS": a BINTABLE with ZIMAGE = T, GZIP_1, GZIP_2, RICE_1 or NOCOMPRESS).
  function decodeFITSData(buf) {
    let u8 = new Uint8Array(buf);
    if (u8[0] === 0x1f && u8[1] === 0x8b) { u8 = pako.inflate(u8); buf = u8.buffer; } // whole file gzipped (.fits.gz)
    if (String.fromCharCode(...u8.subarray(0, 6)) !== 'SIMPLE') throw new Error('not a FITS file');
    let off = 0, primary = null;
    for (let hdu = 0; hdu < 20 && off + 2880 <= u8.length; hdu++) {
      const { hdr, dataOff } = parseHeader(u8.subarray(off)), start = off + dataOff;
      if (hdu === 0) primary = hdr;
      const meta = Object.assign({}, primary, hdr);
      const nax = hdr.NAXIS || 0, bp = hdr.BITPIX;
      let size = 0;
      if (nax > 0) { size = Math.abs(bp) / 8; for (let k = 1; k <= nax; k++) size *= hdr['NAXIS' + k] || 0; size += (hdr.PCOUNT || 0) * (hdr.GCOUNT || 1); }
      if (hdr.XTENSION === 'BINTABLE' && hdr.ZIMAGE === true) return decodeTiled(u8, start, hdr, meta);
      if ((hdu === 0 || hdr.XTENSION === 'IMAGE') && nax >= 2 && hdr.NAXIS1 && hdr.NAXIS2) return decodePlain(u8, start, hdr, meta);
      off = start + Math.ceil(size / 2880) * 2880;
    }
    throw new Error('no image found in this FITS file');
  }
  function decodePlain(u8, start, hdr, meta) {
    const bp = hdr.BITPIX, w = hdr.NAXIS1, h = hdr.NAXIS2, np = hdr.NAXIS >= 3 ? (hdr.NAXIS3 || 1) : 1;
    if (![8, 16, 32, -32, -64].includes(bp)) throw new Error(`unsupported FITS image (BITPIX ${bp})`);
    const bz = +hdr.BZERO || 0, bs = hdr.BSCALE != null ? +hdr.BSCALE : 1, bytes = Math.abs(bp) / 8;
    const dv = new DataView(u8.buffer, u8.byteOffset + start), nPl = np >= 3 ? 3 : 1, planes = [];
    for (let p = 0; p < nPl; p++) {
      const out = new Float32Array(w * h), base = p * w * h * bytes;
      for (let i = 0; i < w * h; i++) {
        const o = base + i * bytes; let v;
        if (bp === 8) v = dv.getUint8(o); else if (bp === 16) v = dv.getInt16(o); else if (bp === 32) v = dv.getInt32(o);
        else if (bp === -32) v = dv.getFloat32(o); else v = dv.getFloat64(o);
        out[i] = bz + bs * v;
      }
      planes.push(out);
    }
    return { planes, w, h, hdr: meta };
  }
  const TBYTES = { L: 1, X: 1, B: 1, I: 2, J: 4, K: 8, A: 1, E: 4, D: 8, C: 8, M: 16, P: 8, Q: 16 };
  function decodeTiled(u8, start, hdr, meta) {
    const zbp = hdr.ZBITPIX, w = hdr.ZNAXIS1, h = hdr.ZNAXIS2, nz = hdr.ZNAXIS >= 3 ? (hdr.ZNAXIS3 || 1) : 1;
    const type = String(hdr.ZCMPTYPE || '').toUpperCase();
    if (!w || !h) throw new Error('compressed FITS without image size');
    if (!['GZIP_1', 'GZIP_2', 'RICE_1', 'RICE_ONE', 'NOCOMPRESS'].includes(type))
      throw new Error(`compressed FITS type ${type} is not supported (GZIP and RICE are)`);
    // table columns
    const cols = []; let rowOff = 0;
    for (let k = 1; k <= (hdr.TFIELDS || 0); k++) {
      const f = String(hdr['TFORM' + k]).trim(), m = f.match(/^(\d*)([A-Z])/);
      const rep = m[1] === '' ? 1 : +m[1], code = m[2];
      cols.push({ name: String(hdr['TTYPE' + k] || '').toUpperCase(), off: rowOff, code, sub: (f.match(/^\d*[PQ]([A-Z])/) || [])[1] });
      rowOff += code === 'X' ? Math.ceil(rep / 8) : rep * TBYTES[code];
    }
    const cd = cols.find(c => c.name === 'COMPRESSED_DATA'), cz = cols.find(c => c.name === 'ZZERO'), cs = cols.find(c => c.name === 'ZSCALE');
    if (!cd) throw new Error('compressed FITS without COMPRESSED_DATA column');
    const dv = new DataView(u8.buffer, u8.byteOffset), rowLen = hdr.NAXIS1, nRows = hdr.NAXIS2;
    const heap = start + (hdr.THEAP || rowLen * nRows);
    const t1 = hdr.ZTILE1 || w, t2 = hdr.ZTILE2 || 1, t3 = hdr.ZTILE3 || 1;
    const nt1 = Math.ceil(w / t1), nt2 = Math.ceil(h / t2), nt3 = Math.ceil(nz / t3);
    const zp = {}; for (let k = 1; k <= 9; k++) if (hdr['ZNAME' + k]) zp[String(hdr['ZNAME' + k]).toUpperCase()] = hdr['ZVAL' + k];
    const nPl = nz >= 3 ? 3 : 1, planes = Array.from({ length: nPl }, () => new Float32Array(w * h));
    const bz = +hdr.BZERO || 0, bs = hdr.BSCALE != null ? +hdr.BSCALE : 1;
    const isFloat = zbp < 0;
    for (let r = 0; r < nRows; r++) {
      const ti = r % nt1, tj = Math.floor(r / nt1) % nt2, tk = Math.floor(r / (nt1 * nt2));
      if (tk * t3 >= nPl) break;
      const x0 = ti * t1, y0 = tj * t2, z0 = tk * t3, tw = Math.min(t1, w - x0), th = Math.min(t2, h - y0), td = Math.min(t3, nz - z0), n = tw * th * td;
      const ro = start + r * rowLen + cd.off;
      const cnt = cd.code === 'Q' ? Number(dv.getBigInt64(ro)) : dv.getInt32(ro), dof = cd.code === 'Q' ? Number(dv.getBigInt64(ro + 8)) : dv.getInt32(ro + 4);
      const nb = cnt * (cd.sub ? TBYTES[cd.sub] : 1), raw = u8.subarray(heap + dof, heap + dof + nb);
      let vals; // Float64Array of n decoded values
      if (type === 'RICE_1' || type === 'RICE_ONE') {
        const bytepix = zp.BYTEPIX || (Math.abs(zbp) === 8 ? 1 : Math.abs(zbp) === 16 ? 2 : 4);
        vals = riceDecode(raw, n, zp.BLOCKSIZE || 32, bytepix);
      } else {
        const data = type === 'NOCOMPRESS' ? raw : pako.inflate(raw);
        // integer data stored in the tile may be narrower than ZBITPIX (fpack); infer from the length
        const by = Math.round(data.length / n) || Math.abs(zbp) / 8;
        let d = data;
        if (type === 'GZIP_2' && by > 1) { d = new Uint8Array(n * by); for (let i = 0; i < n; i++) for (let b = 0; b < by; b++) d[i * by + b] = data[b * n + i]; }
        const v = new DataView(d.buffer, d.byteOffset, d.byteLength); vals = new Float64Array(n);
        const fl = isFloat && !cs; // floats stored losslessly
        for (let i = 0; i < n; i++) {
          const o = i * by;
          vals[i] = fl ? (by === 8 ? v.getFloat64(o) : v.getFloat32(o)) : by === 1 ? v.getUint8(o) : by === 2 ? v.getInt16(o) : by === 4 ? v.getInt32(o) : Number(v.getBigInt64(o));
        }
      }
      let sc = bs, ze = bz;
      if (cs) { sc = dv.getFloat64(start + r * rowLen + cs.off); ze = cz ? dv.getFloat64(start + r * rowLen + cz.off) : 0; }
      for (let z = 0; z < td; z++) {
        const pl = planes[z0 + z]; if (!pl) continue;
        for (let y = 0; y < th; y++) for (let x = 0; x < tw; x++) {
          const i = (z * th + y) * tw + x;
          pl[(y0 + y) * w + x0 + x] = cs ? vals[i] * sc + ze : bz + bs * vals[i];
        }
      }
    }
    return { planes, w, h, hdr: meta };
  }
  // Rice decompression (as in CFITSIO's fits_rdecomp), for 1, 2 or 4 bytes per pixel
  const NZ = new Uint8Array(256); for (let b = 1; b < 256; b++) NZ[b] = 32 - Math.clz32(b);
  function riceDecode(c, n, nblock, bytepix) {
    const fsbits = bytepix === 1 ? 3 : bytepix === 2 ? 4 : 5, fsmax = bytepix === 1 ? 6 : bytepix === 2 ? 14 : 25, bbits = 1 << fsbits;
    const mask = bytepix === 4 ? 0xffffffff : (1 << (8 * bytepix)) - 1, out = new Float64Array(n);
    let p = 0, last = 0;
    for (let k = 0; k < bytepix; k++) last = last * 256 + c[p++];
    let b = c[p++], nbits = 8;
    const fix = v => { v = v >>> 0 & mask; if (bytepix === 2) return v >= 0x8000 ? v - 0x10000 : v; if (bytepix === 4) return v | 0; return v; };
    for (let i = 0; i < n; i += nblock) {
      const imax = Math.min(i + nblock, n);
      nbits -= fsbits;
      while (nbits < 0) { b = ((b << 8) | c[p++]) >>> 0; nbits += 8; }
      const fs = (b >>> nbits) - 1;
      b &= (1 << nbits) - 1;
      if (fs < 0) { for (let k = i; k < imax; k++) out[k] = fix(last); }
      else if (fs === fsmax) {
        for (let k = i; k < imax; k++) {
          let k2 = bbits - nbits, diff = k2 >= 32 ? 0 : (b * 2 ** k2);
          for (k2 -= 8; k2 >= 0; k2 -= 8) { b = c[p++]; diff += b * 2 ** k2; }
          if (nbits > 0) { b = c[p++]; diff += b >>> (-k2); b &= (1 << nbits) - 1; } else b = 0;
          diff = diff >>> 0;
          const d = (diff & 1) === 0 ? diff >>> 1 : ~(diff >>> 1);
          last = (last + d) >>> 0 & mask; out[k] = fix(last);
        }
      } else {
        for (let k = i; k < imax; k++) {
          while (b === 0) { nbits += 8; b = c[p++]; }
          const nzero = nbits - NZ[b];
          nbits -= nzero + 1; b ^= 1 << nbits;
          nbits -= fs;
          while (nbits < 0) { b = ((b << 8) | c[p++]) >>> 0; nbits += 8; }
          const diff = ((nzero * 2 ** fs) + (b >>> nbits)) >>> 0;
          b &= (1 << nbits) - 1;
          const d = (diff & 1) === 0 ? diff >>> 1 : ~(diff >>> 1);
          last = (last + d) >>> 0 & mask; out[k] = fix(last);
        }
      }
    }
    return out;
  }
  async function decodeFITS(file) {
    const { planes, w, h, hdr } = decodeFITSData(await file.arrayBuffer());
    // FITS rows normally run bottom-up
    if (String(hdr.ROWORDER || '').toUpperCase() !== 'TOP-DOWN')
      for (const pl of planes) { const row = new Float32Array(w); for (let y = 0; y < h >> 1; y++) { const a = y * w, b = (h - 1 - y) * w; row.set(pl.subarray(a, a + w)); pl.copyWithin(a, b, b + w); pl.set(row, b); } }
    let time = null;
    const dobs = hdr['DATE-OBS'] || hdr['DATE_OBS'];
    if (dobs) {
      let t = String(dobs); if (!t.includes('T') && hdr['TIME-OBS']) t += 'T' + hdr['TIME-OBS'];
      if (t.includes('T')) { const ms = Date.parse(/Z|[+-]\d\d:?\d\d$/.test(t) ? t : t + 'Z'); if (!isNaN(ms)) time = ms; }
    }
    return { canvas: stretch(planes, w, h), time, timeSrc: time != null ? 'FITS header DATE-OBS (UTC)' : null,
      note: hdr.BAYERPAT ? `raw colour sensor data (Bayer ${hdr.BAYERPAT}) shown as mono` : null };
  }
  // ---------- TIFF (via UTIF.js) ----------
  async function decodeTIFF(file) {
    const buf = await file.arrayBuffer(), ifds = UTIF.decode(buf);
    if (!ifds.length) throw new Error('no image in TIFF');
    // largest image in the file (some TIFFs carry a thumbnail first)
    let page = ifds[0]; for (const f of ifds) if ((f.t256 && f.t256[0]) * (f.t257 && f.t257[0]) > (page.t256 && page.t256[0]) * (page.t257 && page.t257[0])) page = f;
    UTIF.decodeImage(buf, page, ifds);
    const w = page.width, h = page.height, bps = page.t258 ? page.t258[0] : 8, spp = page.t277 ? page.t277[0] : 1, fmt = page.t339 ? page.t339[0] : 1;
    const photo = page.t262 ? page.t262[0] : 1, planar = page.t284 ? page.t284[0] : 1;
    let canvas;
    if ((bps === 16 || bps === 32) && (photo === 1 || photo === 2 || photo === 0) && planar === 1) {
      const le = !!page.isLE, dv = new DataView(page.data.buffer, page.data.byteOffset, page.data.byteLength), n = w * h, by = bps / 8;
      const nPl = spp >= 3 ? 3 : 1, planes = Array.from({ length: nPl }, () => new Float32Array(n));
      for (let i = 0; i < n; i++) for (let c = 0; c < nPl; c++) {
        const o = (i * spp + c) * by; let v;
        if (bps === 16) v = dv.getUint16(o, le); else v = fmt === 3 ? dv.getFloat32(o, le) : dv.getUint32(o, le);
        planes[c][i] = photo === 0 ? -v : v;
      }
      canvas = stretch(planes, w, h);
    } else {
      const rgba = UTIF.toRGBA8(page); canvas = document.createElement('canvas'); canvas.width = w; canvas.height = h;
      const g = canvas.getContext('2d'), id = g.createImageData(w, h); id.data.set(rgba); g.putImageData(id, 0, 0);
    }
    let time = null, timeSrc = null;
    const ex = page.exifIFD || (ifds[0] && ifds[0].exifIFD);
    const dt = (ex && ex.t36867 && ex.t36867[0]) || (page.t306 && page.t306[0]) || (ifds[0].t306 && ifds[0].t306[0]);
    const m = dt && String(dt).match(/(\d{4}):(\d\d):(\d\d) (\d\d):(\d\d):(\d\d)/);
    if (m) { time = new Date(+m[1], m[2] - 1, +m[3], +m[4], +m[5], +m[6]).getTime(); timeSrc = 'TIFF date tag, read as your local time and converted to UTC'; }
    return { canvas, time, timeSrc };
  }
  const isFITS = f => /\.(fits?|fts|fz)(\.gz)?$/i.test(f.name);
  const isTIFF = f => /\.tiff?$/i.test(f.name) || f.type === 'image/tiff';
  root.Formats = { decodeFITS, decodeFITSData, decodeTIFF, isFITS, isTIFF };
})(window);
