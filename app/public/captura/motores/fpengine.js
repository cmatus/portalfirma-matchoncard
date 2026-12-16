/*
 * FPEngine — motor de validación biométrica de huella dactilar (JS puro, sin dependencias).
 *
 * Etapas:
 *   1. locateFingerprint(): busca la huella impresa en la foto de una cédula por textura
 *      (coherencia del tensor de estructura + energía + curvatura del campo de orientación).
 *   2. analyze(): normaliza la escala de crestas a un período fijo (≈9 px, equivalente a 500 dpi),
 *      estima campo de orientación y frecuencia, segmenta, aplica banco de filtros Gabor,
 *      binariza, adelgaza, poda espolones, extrae minucias (terminaciones y bifurcaciones)
 *      y puntos singulares (núcleo / delta, índice de Poincaré).
 *   3. match(): alineación invariante a rotación, traslación y escala moderada, usando
 *      descriptores locales de vecindad + consolidación global + refinamiento Procrustes,
 *      con línea base de azar para medir cuán significativo es el resultado.
 *
 * Todas las imágenes internas son { w, h, data: Float32Array } con valores ~[0,1].
 */
(function (root) {
  'use strict';

  const PI = Math.PI, TAU = 2 * Math.PI;
  const TARGET_PERIOD = 9;

  // ───────────────────────── utilidades básicas ─────────────────────────
  const clamp = (v, a, b) => (v < a ? a : v > b ? b : v);
  const Img = (w, h, data) => ({ w, h, data: data || new Float32Array(w * h) });
  const modPi = (a) => { a %= PI; return a < 0 ? a + PI : a; };
  const angDiffPi = (a, b) => { let d = Math.abs(a - b) % PI; return d > PI / 2 ? PI - d : d; };

  function fromRGBA(rgba, w, h, channel) {
    const out = new Float32Array(w * h);
    for (let i = 0, j = 0; i < w * h; i++, j += 4) {
      if (channel === 'g') out[i] = rgba[j + 1] / 255;
      else if (channel === 'gb') out[i] = (0.6 * rgba[j + 1] + 0.4 * rgba[j + 2]) / 255;
      else out[i] = (0.299 * rgba[j] + 0.587 * rgba[j + 1] + 0.114 * rgba[j + 2]) / 255;
    }
    return Img(w, h, out);
  }

  function boxBlurArr(src, w, h, r) {
    if (r < 1) return Float32Array.from(src);
    const tmp = new Float32Array(w * h), out = new Float32Array(w * h), n = 2 * r + 1;
    for (let y = 0; y < h; y++) {
      const row = y * w; let acc = 0;
      for (let x = -r; x <= r; x++) acc += src[row + clamp(x, 0, w - 1)];
      for (let x = 0; x < w; x++) {
        tmp[row + x] = acc / n;
        acc += src[row + Math.min(x + r + 1, w - 1)] - src[row + Math.max(x - r, 0)];
      }
    }
    for (let x = 0; x < w; x++) {
      let acc = 0;
      for (let y = -r; y <= r; y++) acc += tmp[clamp(y, 0, h - 1) * w + x];
      for (let y = 0; y < h; y++) {
        out[y * w + x] = acc / n;
        acc += tmp[Math.min(y + r + 1, h - 1) * w + x] - tmp[Math.max(y - r, 0) * w + x];
      }
    }
    return out;
  }

  // Aproximación gaussiana con 3 pasadas de caja.
  function gaussArr(src, w, h, sigma) {
    if (sigma < 0.5) return Float32Array.from(src);
    const r = Math.max(1, Math.round((Math.sqrt(4 * sigma * sigma + 1) - 1) / 2));
    return boxBlurArr(boxBlurArr(boxBlurArr(src, w, h, r), w, h, r), w, h, r);
  }
  const gauss = (img, s) => Img(img.w, img.h, gaussArr(img.data, img.w, img.h, s));

  function resize(img, nw, nh) {
    nw = Math.max(1, Math.round(nw)); nh = Math.max(1, Math.round(nh));
    const sx = img.w / nw, sy = img.h / nh, s = Math.max(sx, sy);
    const src = s > 1.3 ? gauss(img, 0.45 * s) : img;
    const out = new Float32Array(nw * nh), d = src.data, W = src.w, H = src.h;
    for (let y = 0; y < nh; y++) {
      const fy = clamp((y + 0.5) * sy - 0.5, 0, H - 1), y0 = Math.floor(fy), y1 = Math.min(y0 + 1, H - 1), wy = fy - y0;
      for (let x = 0; x < nw; x++) {
        const fx = clamp((x + 0.5) * sx - 0.5, 0, W - 1), x0 = Math.floor(fx), x1 = Math.min(x0 + 1, W - 1), wx = fx - x0;
        out[y * nw + x] = (d[y0 * W + x0] * (1 - wx) + d[y0 * W + x1] * wx) * (1 - wy) +
                          (d[y1 * W + x0] * (1 - wx) + d[y1 * W + x1] * wx) * wy;
      }
    }
    return Img(nw, nh, out);
  }

  function crop(img, x, y, w, h) {
    x = Math.round(clamp(x, 0, img.w - 1)); y = Math.round(clamp(y, 0, img.h - 1));
    w = Math.round(clamp(w, 1, img.w - x)); h = Math.round(clamp(h, 1, img.h - y));
    const out = new Float32Array(w * h);
    for (let j = 0; j < h; j++) out.set(img.data.subarray((y + j) * img.w + x, (y + j) * img.w + x + w), j * w);
    return Img(w, h, out);
  }

  function flipH(img) {
    const out = new Float32Array(img.w * img.h);
    for (let y = 0; y < img.h; y++) for (let x = 0; x < img.w; x++) out[y * img.w + x] = img.data[y * img.w + img.w - 1 - x];
    return Img(img.w, img.h, out);
  }

  function invert(img) { const o = new Float32Array(img.data.length); for (let i = 0; i < o.length; i++) o[i] = 1 - img.data[i]; return Img(img.w, img.h, o); }

  // (x - media local) / desviación local  →  elimina iluminación y normaliza contraste.
  function localNormalize(img, rMean, rStd) {
    const { w, h, data } = img;
    const mean = gaussArr(data, w, h, rMean);
    const hp = new Float32Array(w * h), sq = new Float32Array(w * h);
    for (let i = 0; i < w * h; i++) { hp[i] = data[i] - mean[i]; sq[i] = hp[i] * hp[i]; }
    const v = gaussArr(sq, w, h, rStd || rMean);
    let gstd = 0; for (let i = 0; i < w * h; i++) gstd += Math.max(0, v[i]); gstd = Math.sqrt(gstd / (w * h)) + 1e-6;
    const out = new Float32Array(w * h), std = new Float32Array(w * h);
    for (let i = 0; i < w * h; i++) { std[i] = Math.sqrt(Math.max(0, v[i])); out[i] = hp[i] / (std[i] + 0.15 * gstd); }
    return { img: Img(w, h, out), std, gstd };
  }

  // Imagen para mostrar (0..1) a partir de una normalizada.
  function toDisplay(img, gain) {
    const o = new Float32Array(img.data.length), g = gain || 0.25;
    for (let i = 0; i < o.length; i++) o[i] = clamp(0.5 + g * img.data[i], 0, 1);
    return Img(img.w, img.h, o);
  }

  // ───────────────────────── campo de orientación ─────────────────────────
  function gradients(img) {
    const { w, h, data: d } = img, gx = new Float32Array(w * h), gy = new Float32Array(w * h);
    for (let y = 1; y < h - 1; y++) for (let x = 1; x < w - 1; x++) {
      const i = y * w + x;
      gx[i] = (d[i - w + 1] + 2 * d[i + 1] + d[i + w + 1] - d[i - w - 1] - 2 * d[i - 1] - d[i + w - 1]) / 8;
      gy[i] = (d[i + w - 1] + 2 * d[i + w] + d[i + w + 1] - d[i - w - 1] - 2 * d[i - w] - d[i - w + 1]) / 8;
    }
    return { gx, gy };
  }

  // Devuelve θ (dirección de cresta, [0,π)), coherencia [0,1] y energía de gradiente.
  function orientationField(img, sigma) {
    const { w, h } = img, n = w * h, { gx, gy } = gradients(img);
    let a = new Float32Array(n), b = new Float32Array(n), c = new Float32Array(n);
    for (let i = 0; i < n; i++) { a[i] = gx[i] * gx[i] - gy[i] * gy[i]; b[i] = 2 * gx[i] * gy[i]; c[i] = gx[i] * gx[i] + gy[i] * gy[i]; }
    a = gaussArr(a, w, h, sigma); b = gaussArr(b, w, h, sigma); c = gaussArr(c, w, h, sigma);
    const theta = new Float32Array(n), coh = new Float32Array(n);
    for (let i = 0; i < n; i++) {
      theta[i] = modPi(0.5 * Math.atan2(b[i], a[i]) + PI / 2);
      coh[i] = c[i] > 1e-9 ? Math.sqrt(a[i] * a[i] + b[i] * b[i]) / c[i] : 0;
    }
    return { theta, coh, energy: c };
  }

  function smoothOrientation(theta, weight, w, h, sigma) {
    const n = w * h; let cs = new Float32Array(n), sn = new Float32Array(n);
    for (let i = 0; i < n; i++) { const wt = weight ? weight[i] : 1; cs[i] = Math.cos(2 * theta[i]) * wt; sn[i] = Math.sin(2 * theta[i]) * wt; }
    cs = gaussArr(cs, w, h, sigma); sn = gaussArr(sn, w, h, sigma);
    const out = new Float32Array(n), mag = new Float32Array(n);
    for (let i = 0; i < n; i++) { out[i] = modPi(0.5 * Math.atan2(sn[i], cs[i])); mag[i] = Math.hypot(cs[i], sn[i]); }
    return { theta: out, mag };
  }

  // ───────────────────────── frecuencia de crestas ─────────────────────────
  function sampleBilinear(d, w, h, x, y) {
    if (x < 0 || y < 0 || x > w - 1 || y > h - 1) return NaN;
    const x0 = Math.floor(x), y0 = Math.floor(y), x1 = Math.min(x0 + 1, w - 1), y1 = Math.min(y0 + 1, h - 1), fx = x - x0, fy = y - y0;
    return (d[y0 * w + x0] * (1 - fx) + d[y0 * w + x1] * fx) * (1 - fy) + (d[y1 * w + x0] * (1 - fx) + d[y1 * w + x1] * fx) * fy;
  }

  // Firma perpendicular a las crestas + autocorrelación → período en píxeles (o 0 si no es fiable).
  function periodAt(img, cx, cy, theta, L, T, pmin, pmax) {
    const { w, h, data } = img, tx = Math.cos(theta), ty = Math.sin(theta), nx = -ty, ny = tx;
    const sig = new Float32Array(2 * L); let valid = 0;
    for (let k = -L; k < L; k++) {
      let acc = 0, cnt = 0;
      for (let m = -T; m <= T; m += 2) {
        const v = sampleBilinear(data, w, h, cx + k * nx + m * tx, cy + k * ny + m * ty);
        if (!Number.isNaN(v)) { acc += v; cnt++; }
      }
      if (cnt) { sig[k + L] = acc / cnt; valid++; }
    }
    if (valid < 2 * L * 0.9) return 0;
    let mean = 0; for (let i = 0; i < 2 * L; i++) mean += sig[i]; mean /= 2 * L;
    for (let i = 0; i < 2 * L; i++) sig[i] -= mean;
    const maxLag = Math.min(Math.floor(pmax) + 2, 2 * L - 4), ac = new Float32Array(maxLag + 2);
    for (let lag = 0; lag <= maxLag + 1; lag++) { let s = 0; for (let i = 0; i + lag < 2 * L; i++) s += sig[i] * sig[i + lag]; ac[lag] = s / (2 * L - lag); }
    if (ac[0] <= 1e-9) return 0;
    for (let lag = Math.max(2, Math.floor(pmin)); lag <= maxLag; lag++) {
      if (ac[lag] > ac[lag - 1] && ac[lag] >= ac[lag + 1] && ac[lag] > 0.15 * ac[0]) {
        // debe haber un mínimo negativo antes (oscilación real)
        let mn = Infinity; for (let q = 1; q < lag; q++) mn = Math.min(mn, ac[q]);
        if (mn > -0.1 * ac[0]) return 0;
        const y0 = ac[lag - 1], y1 = ac[lag], y2 = ac[lag + 1], den = y0 - 2 * y1 + y2;
        const p = lag + (Math.abs(den) > 1e-12 ? 0.5 * (y0 - y2) / den : 0);
        return p >= pmin && p <= pmax ? p : 0;
      }
    }
    return 0;
  }

  function median(arr) { if (!arr.length) return 0; const a = Array.from(arr).sort((x, y) => x - y); return a[a.length >> 1]; }

  function estimateGlobalPeriod(norm, theta, coh, mask) {
    const { w, h } = norm, minDim = Math.min(w, h);
    const L = Math.round(clamp(minDim / 7, 14, 40)), step = Math.max(6, Math.round(L / 2)), vals = [];
    for (let y = L; y < h - L; y += step) for (let x = L; x < w - L; x += step) {
      const i = y * w + x;
      if (coh[i] < 0.35 || (mask && !mask[i])) continue;
      const p = periodAt(norm, x, y, theta[i], L, Math.round(L / 3), 2.5, L / 1.4);
      if (p) vals.push(p);
    }
    return { period: median(vals), samples: vals.length };
  }

  // ───────────────────────── morfología / componentes ─────────────────────────
  function labelComponents(bin, w, h) {
    const lab = new Int32Array(w * h), sizes = [0], stack = new Int32Array(w * h);
    let next = 1;
    for (let i = 0; i < w * h; i++) {
      if (!bin[i] || lab[i]) continue;
      let sp = 0, size = 0; stack[sp++] = i; lab[i] = next;
      while (sp) {
        const p = stack[--sp]; size++;
        const x = p % w, y = (p / w) | 0;
        if (x > 0 && bin[p - 1] && !lab[p - 1]) { lab[p - 1] = next; stack[sp++] = p - 1; }
        if (x < w - 1 && bin[p + 1] && !lab[p + 1]) { lab[p + 1] = next; stack[sp++] = p + 1; }
        if (y > 0 && bin[p - w] && !lab[p - w]) { lab[p - w] = next; stack[sp++] = p - w; }
        if (y < h - 1 && bin[p + w] && !lab[p + w]) { lab[p + w] = next; stack[sp++] = p + w; }
      }
      sizes.push(size); next++;
    }
    return { lab, sizes };
  }

  function removeSmall(bin, w, h, minSize) {
    const { lab, sizes } = labelComponents(bin, w, h);
    for (let i = 0; i < w * h; i++) if (bin[i] && sizes[lab[i]] < minSize) bin[i] = 0;
  }

  function largestComponentFilled(bin, w, h) {
    const { lab, sizes } = labelComponents(bin, w, h);
    let best = 0; for (let k = 1; k < sizes.length; k++) if (sizes[k] > sizes[best] || best === 0) best = k;
    const out = new Uint8Array(w * h);
    if (!best) return out;
    for (let i = 0; i < w * h; i++) out[i] = lab[i] === best ? 1 : 0;
    // rellenar agujeros: fondo que no toca el borde
    const inv = new Uint8Array(w * h); for (let i = 0; i < w * h; i++) inv[i] = out[i] ? 0 : 1;
    const bl = labelComponents(inv, w, h), touches = new Uint8Array(bl.sizes.length);
    for (let x = 0; x < w; x++) { touches[bl.lab[x]] = 1; touches[bl.lab[(h - 1) * w + x]] = 1; }
    for (let y = 0; y < h; y++) { touches[bl.lab[y * w]] = 1; touches[bl.lab[y * w + w - 1]] = 1; }
    for (let i = 0; i < w * h; i++) if (inv[i] && !touches[bl.lab[i]]) out[i] = 1;
    return out;
  }

  function erodeByBlur(mask, w, h, sigma, thr) {
    const f = new Float32Array(w * h); for (let i = 0; i < w * h; i++) f[i] = mask[i];
    const b = gaussArr(f, w, h, sigma), out = new Uint8Array(w * h);
    for (let i = 0; i < w * h; i++) out[i] = b[i] >= thr ? 1 : 0;
    return out;
  }

  // Adelgazamiento Zhang–Suen.
  function thin(bin, w, h) {
    const img = Uint8Array.from(bin);
    for (let x = 0; x < w; x++) { img[x] = 0; img[(h - 1) * w + x] = 0; }
    for (let y = 0; y < h; y++) { img[y * w] = 0; img[y * w + w - 1] = 0; }
    const del = [];
    let changed = true;
    while (changed) {
      changed = false;
      for (let pass = 0; pass < 2; pass++) {
        del.length = 0;
        for (let y = 1; y < h - 1; y++) for (let x = 1; x < w - 1; x++) {
          const i = y * w + x; if (!img[i]) continue;
          const p2 = img[i - w], p3 = img[i - w + 1], p4 = img[i + 1], p5 = img[i + w + 1],
                p6 = img[i + w], p7 = img[i + w - 1], p8 = img[i - 1], p9 = img[i - w - 1];
          const B = p2 + p3 + p4 + p5 + p6 + p7 + p8 + p9;
          if (B < 2 || B > 6) continue;
          const A = (!p2 && p3) + (!p3 && p4) + (!p4 && p5) + (!p5 && p6) + (!p6 && p7) + (!p7 && p8) + (!p8 && p9) + (!p9 && p2);
          if (A !== 1) continue;
          if (pass === 0 ? (p2 * p4 * p6 || p4 * p6 * p8) : (p2 * p4 * p8 || p2 * p6 * p8)) continue;
          del.push(i);
        }
        if (del.length) { changed = true; for (const i of del) img[i] = 0; }
      }
    }
    return img;
  }

  const NB = (w) => [-w, -w + 1, 1, w + 1, w, w - 1, -1, -w - 1]; // orden circular
  function neighborCount(sk, i, nb) { let c = 0; for (let k = 0; k < 8; k++) c += sk[i + nb[k]] ? 1 : 0; return c; }
  function crossingNumber(sk, i, nb) { let s = 0; for (let k = 0; k < 8; k++) s += Math.abs((sk[i + nb[k]] ? 1 : 0) - (sk[i + nb[(k + 1) & 7]] ? 1 : 0)); return s / 2; }

  // Poda de espolones cortos y segmentos aislados.
  function prune(sk, w, h, maxLen) {
    const nb = NB(w);
    for (let iter = 0; iter < 2; iter++) {
      const ends = [];
      for (let y = 1; y < h - 1; y++) for (let x = 1; x < w - 1; x++) { const i = y * w + x; if (sk[i] && neighborCount(sk, i, nb) === 1) ends.push(i); }
      for (const e of ends) {
        if (!sk[e]) continue;
        const path = [e], seen = new Set([e]); let cur = e, reason = 'long';
        while (path.length <= maxLen) {
          let nxt = -1, cnt = 0;
          for (let k = 0; k < 8; k++) { const q = cur + nb[k]; if (sk[q] && !seen.has(q)) { cnt++; nxt = q; } }
          if (cnt === 0) { reason = 'isolated'; break; }
          if (cnt > 1 || neighborCount(sk, nxt, nb) >= 3) { reason = 'junction'; break; }
          path.push(nxt); seen.add(nxt); cur = nxt;
        }
        if (reason === 'junction' || reason === 'isolated') for (const p of path) sk[p] = 0;
      }
    }
    return sk;
  }

  // ───────────────────────── banco de filtros Gabor ─────────────────────────
  const NORI = 16, PERIODS = [6.5, 7.5, 8.5, 9.5, 10.5, 11.5, 12.5];
  let gaborBank = null;
  function getGaborBank() {
    if (gaborBank) return gaborBank;
    gaborBank = PERIODS.map((p) => {
      const sigma = 0.46 * p, R = Math.ceil(2.6 * sigma), size = 2 * R + 1;
      return Array.from({ length: NORI }, (_, o) => {
        const th = (o * PI) / NORI, nx = -Math.sin(th), ny = Math.cos(th), k = new Float32Array(size * size);
        let sum = 0, cnt = 0;
        for (let y = -R; y <= R; y++) for (let x = -R; x <= R; x++) {
          const u = x * nx + y * ny, v = x * Math.cos(th) + y * Math.sin(th);
          const g = Math.exp(-(u * u) / (2 * sigma * sigma) - (v * v) / (2 * (1.15 * sigma) ** 2)) * Math.cos((TAU * u) / p);
          k[(y + R) * size + (x + R)] = g; sum += g; cnt++;
        }
        const m = sum / cnt; let norm = 0;
        for (let i = 0; i < k.length; i++) { k[i] -= m; norm += Math.abs(k[i]); }
        for (let i = 0; i < k.length; i++) k[i] /= norm / 2;
        return { R, size, k };
      });
    });
    return gaborBank;
  }

  function gaborEnhance(norm, theta, periodMap, mask) {
    const { w, h, data } = norm, bank = getGaborBank(), out = new Float32Array(w * h);
    for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
      const i = y * w + x; if (!mask[i]) continue;
      const pv = periodMap[i], tv = theta[i];
      const pi = pv > 0 ? clamp(Math.round(pv - 6.5), 0, PERIODS.length - 1) : 3;
      const kk = bank[pi][(tv >= 0 ? Math.round((tv / PI) * NORI) : 0) % NORI], R = kk.R, size = kk.size, k = kk.k;
      let s = 0;
      if (x >= R && y >= R && x < w - R && y < h - R) {
        for (let dy = -R, ki = 0; dy <= R; dy++) { const row = (y + dy) * w + x - R; for (let dx = 0; dx < size; dx++, ki++) s += k[ki] * data[row + dx]; }
      } else {
        for (let dy = -R, ki = 0; dy <= R; dy++) for (let dx = -R; dx <= R; dx++, ki++) s += k[ki] * data[clamp(y + dy, 0, h - 1) * w + clamp(x + dx, 0, w - 1)];
      }
      out[i] = s;
    }
    return Img(w, h, out);
  }

  // ───────────────────────── puntos singulares ─────────────────────────
  function singularPoints(theta, mask, w, h) {
    const sm = smoothOrientation(theta, null, w, h, 10).theta;
    const step = 6, rad = 3, ring = [];
    const npts = 16; for (let k = 0; k < npts; k++) { const a = (k / npts) * TAU; ring.push([Math.round(rad * step * Math.cos(a)), Math.round(rad * step * Math.sin(a))]); }
    const cands = [];
    for (let y = rad * step + 2; y < h - rad * step - 2; y += step / 2) for (let x = rad * step + 2; x < w - rad * step - 2; x += step / 2) {
      let ok = true;
      for (const [dx, dy] of ring) if (!mask[(y + dy) * w + x + dx]) { ok = false; break; }
      if (!ok) continue;
      let sum = 0;
      for (let k = 0; k < npts; k++) {
        const a = sm[(y + ring[k][1]) * w + x + ring[k][0]], b = sm[(y + ring[(k + 1) % npts][1]) * w + x + ring[(k + 1) % npts][0]];
        let d = b - a; if (d > PI / 2) d -= PI; else if (d < -PI / 2) d += PI; sum += d;
      }
      const idx = sum / TAU;
      if (Math.abs(idx - 0.5) < 0.15) cands.push({ x, y, type: 'core' });
      else if (Math.abs(idx + 0.5) < 0.15) cands.push({ x, y, type: 'delta' });
    }
    const clusters = [];
    for (const c of cands) {
      const cl = clusters.find((q) => q.type === c.type && Math.hypot(q.sx / q.n - c.x, q.sy / q.n - c.y) < 28);
      if (cl) { cl.sx += c.x; cl.sy += c.y; cl.n++; } else clusters.push({ type: c.type, sx: c.x, sy: c.y, n: 1 });
    }
    return clusters.filter((c) => c.n >= 2).map((c) => ({ type: c.type, x: c.sx / c.n, y: c.sy / c.n, support: c.n }));
  }

  function patternClass(sp) {
    const cores = sp.filter((s) => s.type === 'core').length, deltas = sp.filter((s) => s.type === 'delta').length;
    if (cores >= 2 || deltas >= 2) return 'Verticilo (whorl)';
    if (cores === 1) return 'Presilla (loop)';
    if (cores === 0 && deltas === 0) return 'Arco / sin determinar';
    return 'Indeterminado';
  }

  // ───────────────────────── análisis completo ─────────────────────────
  /**
   * @param {Img} gray  recorte en escala de grises (0..1), crestas oscuras idealmente
   * @param {object} opts { invert:boolean, mirror:boolean, onProgress(fn) }
   */
  function analyze(gray, opts) {
    opts = opts || {};
    const t0 = Date.now();
    let src = gray;
    if (opts.mirror) src = flipH(src);
    if (opts.invert) src = invert(src);

    // 1) escala de trabajo inicial y período global
    let pre = src; const maxPre = 520;
    const s0 = Math.min(1, maxPre / Math.max(src.w, src.h));
    if (s0 < 1) pre = resize(src, src.w * s0, src.h * s0);
    const r0 = clamp(Math.min(pre.w, pre.h) / 25, 4, 14);
    const n0 = localNormalize(pre, r0, r0).img;
    const of0 = orientationField(n0, clamp(r0 * 0.6, 2, 6));
    let est = estimateGlobalPeriod(n0, of0.theta, of0.coh, null);
    if (!est.period) {
      // reintento a mayor resolución cuando las crestas son muy finas
      const alt = Math.min(1, 900 / Math.max(src.w, src.h));
      if (alt > s0 + 0.05) {
        pre = resize(src, src.w * alt, src.h * alt);
        const n1 = localNormalize(pre, 5, 5).img, of1 = orientationField(n1, 2.5);
        est = estimateGlobalPeriod(n1, of1.theta, of1.coh, null);
        if (est.period) est.period *= s0 / alt; // expresado en la escala s0
      }
    }
    if (!est.period) throw new Error('No se detectan crestas regulares en la imagen. Acerca más la cámara, mejora el foco o la iluminación.');
    const periodSrc = est.period / s0;                      // período en píxeles de la imagen original
    let scale = TARGET_PERIOD / periodSrc;                   // original → plantilla
    const maxDim = 640;
    if (Math.max(src.w, src.h) * scale > maxDim) scale = maxDim / Math.max(src.w, src.h);
    const W = Math.round(src.w * scale), H = Math.round(src.h * scale);
    const img = resize(src, W, H);

    // 2) normalización, orientación, máscara
    const nrm = localNormalize(img, 10, 12), norm = nrm.img;
    const of = orientationField(norm, 5);
    const sm = smoothOrientation(of.theta, of.coh, W, H, 7);
    let cohS = gaussArr(of.coh, W, H, 6);
    const stdS = gaussArr(nrm.std, W, H, 6);
    const stdSorted = Array.from(stdS).sort((a, b) => a - b), p90 = stdSorted[Math.floor(stdSorted.length * 0.9)] || 1;
    let m0 = new Uint8Array(W * H);
    const mCoh = opts.maskCoh ?? 0.32, mStd = opts.maskStd ?? 0.28;
    for (let i = 0; i < W * H; i++) m0[i] = cohS[i] > mCoh && stdS[i] > mStd * p90 ? 1 : 0;
    m0 = erodeByBlur(m0, W, H, 6, 0.5);
    if (opts.roi) {
      // región de interés (p. ej. la silueta de tinta de la huella impresa), en coords del recorte original
      const R0 = opts.roi, sx = R0.w / W, sy = R0.h / H;
      for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
        const rx = Math.min(R0.w - 1, (opts.mirror ? W - 1 - x : x) * sx | 0), ry = Math.min(R0.h - 1, y * sy | 0);
        if (!R0.data[ry * R0.w + rx]) m0[y * W + x] = 0;
      }
    }
    const mask0 = largestComponentFilled(m0, W, H);

    // 3) mapa de período local
    const step = 12, gw = Math.ceil(W / step), gh = Math.ceil(H / step), grid = new Float32Array(gw * gh), gwt = new Float32Array(gw * gh);
    for (let gy = 0; gy < gh; gy++) for (let gx = 0; gx < gw; gx++) {
      const x = Math.min(W - 1, gx * step + step / 2), y = Math.min(H - 1, gy * step + step / 2), i = y * W + x;
      if (!mask0[i]) continue;
      const p = periodAt(norm, x, y, sm.theta[i], 20, 7, 5, 14.5);
      if (p) { grid[gy * gw + gx] = p; gwt[gy * gw + gx] = 1; }
    }
    const gS = gaussArr(grid, gw, gh, 1.5), wS = gaussArr(gwt, gw, gh, 1.5);
    const periodMap = new Float32Array(W * H);
    let m1 = new Uint8Array(W * H);
    for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
      const g = Math.min(gh - 1, (y / step) | 0) * gw + Math.min(gw - 1, (x / step) | 0);
      periodMap[y * W + x] = wS[g] > 0.05 ? gS[g] / wS[g] : TARGET_PERIOD;
      m1[y * W + x] = mask0[y * W + x] && wS[g] > (opts.maskPer ?? 0.45) ? 1 : 0;   // sólo zonas con crestas periódicas
    }
    m1 = erodeByBlur(m1, W, H, 5, 0.5);
    const mask = largestComponentFilled(m1, W, H);
    const inner = erodeByBlur(mask, W, H, 8, 0.97);

    // 4) Gabor + binarización
    const enh = gaborEnhance(norm, sm.theta, periodMap, mask);
    const bin = new Uint8Array(W * H);
    for (let i = 0; i < W * H; i++) bin[i] = mask[i] && enh.data[i] < 0 ? 1 : 0; // cresta = respuesta negativa (oscura)
    removeSmall(bin, W, H, 24);
    const valley = new Uint8Array(W * H); for (let i = 0; i < W * H; i++) valley[i] = mask[i] && !bin[i] ? 1 : 0;
    removeSmall(valley, W, H, 24);
    for (let i = 0; i < W * H; i++) if (mask[i] && !valley[i]) bin[i] = 1;

    // 5) esqueleto y minucias
    const sk = prune(thin(bin, W, H), W, H, 10);
    const nb = NB(W), raw = [];
    for (let y = 2; y < H - 2; y++) for (let x = 2; x < W - 2; x++) {
      const i = y * W + x; if (!sk[i] || !inner[i]) continue;
      const cn = crossingNumber(sk, i, nb);
      if (cn === 1) raw.push({ x, y, type: 'ending' });
      else if (cn >= 3) raw.push({ x, y, type: 'bifurcation' });
    }
    // fusionar bifurcaciones contiguas
    const merged = [];
    for (const m of raw) {
      const q = m.type === 'bifurcation' && merged.find((z) => z.type === 'bifurcation' && Math.hypot(z.x - m.x, z.y - m.y) < 3.5);
      if (q) { q.x = (q.x + m.x) / 2; q.y = (q.y + m.y) / 2; } else merged.push({ ...m });
    }
    // eliminar falsas minucias (crestas rotas, puentes, espolones)
    const kill = new Uint8Array(merged.length);
    for (let a = 0; a < merged.length; a++) for (let b = a + 1; b < merged.length; b++) {
      const A = merged[a], B = merged[b], d = Math.hypot(A.x - B.x, A.y - B.y);
      const lim = A.type === 'ending' && B.type === 'ending' ? 10 : 7.5;
      if (d < lim) { kill[a] = 1; kill[b] = 1; }
    }
    const minutiae = [];
    merged.forEach((m, k) => {
      if (kill[k]) return;
      const i = Math.round(m.y) * W + Math.round(m.x);
      const c = cohS[i];
      minutiae.push({ x: m.x, y: m.y, t: sm.theta[i], type: m.type, q: +c.toFixed(3) });
    });

    // 6) puntos singulares y calidad
    const singular = singularPoints(of.theta, inner, W, H);
    let area = 0, cohSum = 0; for (let i = 0; i < W * H; i++) if (mask[i]) { area++; cohSum += cohS[i]; }
    const cohMean = area ? cohSum / area : 0;
    const areaRidges = area / (TARGET_PERIOD * TARGET_PERIOD);          // área en "celdas de cresta"
    const qCoh = clamp((cohMean - 0.3) / 0.4, 0, 1), qArea = clamp(areaRidges / 420, 0, 1), qMin = clamp(minutiae.length / 30, 0, 1);
    const quality = Math.round(100 * Math.pow(qCoh, 0.5) * Math.pow(qArea, 0.35) * Math.pow(qMin, 0.35));

    // máscara reducida para pruebas de solapamiento
    const ms = 4, mw = Math.ceil(W / ms), mh = Math.ceil(H / ms), maskSmall = new Uint8Array(mw * mh);
    for (let y = 0; y < H; y += ms) for (let x = 0; x < W; x += ms) maskSmall[(y / ms) * mw + x / ms] = mask[y * W + x];

    const os = 8, ow = Math.ceil(W / os), oh = Math.ceil(H / os), orient = new Float32Array(ow * oh);
    for (let y = 0; y < oh; y++) for (let x = 0; x < ow; x++) orient[y * ow + x] = sm.theta[Math.min(H - 1, y * os + 4) * W + Math.min(W - 1, x * os + 4)];

    return {
      version: 1, orient: { w: ow, h: oh, s: os, data: orient },
      w: W, h: H, scale, periodSrc: +periodSrc.toFixed(2), mirror: !!opts.mirror, invert: !!opts.invert,
      minutiae, singular, pattern: patternClass(singular),
      quality, cohMean: +cohMean.toFixed(3), areaPx: area,
      maskSmall: { w: mw, h: mh, s: ms, data: maskSmall },
      ms: Date.now() - t0,
      images: { norm: toDisplay(norm, 0.22), enh: toDisplay(enh, 0.9), bin, skel: sk, mask, gray: img },
    };
  }

  // ───────────────────────── localizar huella en la cédula ─────────────────────────
  /**
   * Busca la región con textura de crestas en la foto de una cédula.
   * Devuelve { box:{x,y,w,h} en coords de la imagen original, score, candidates[] , heat }.
   */
  /**
   * Silueta de la huella IMPRESA: zona de tinta oscura y densa sobre la cédula clara. Las líneas de
   * seguridad del fondo son finas y dejan el promedio local claro, así que no forman silueta.
   */
  function locatePrintBlob(gray) {
    const s = Math.min(1, 700 / Math.max(gray.w, gray.h)), img = s < 1 ? resize(gray, gray.w * s, gray.h * s) : gray, { w, h } = img;
    const m = gaussArr(img.data, w, h, Math.max(3, Math.min(w, h) / 45));
    // umbral de Otsu sobre el promedio local
    const hist = new Float64Array(256); for (const v of m) hist[Math.max(0, Math.min(255, (v * 255) | 0))]++;
    let tot = w * h, sum = 0; for (let i = 0; i < 256; i++) sum += i * hist[i];
    let sB = 0, wB = 0, best = 0, thr = 128;
    for (let i = 0; i < 256; i++) { wB += hist[i]; if (!wB) continue; const wF = tot - wB; if (!wF) break; sB += i * hist[i]; const mB = sB / wB, mF = (sum - sB) / wF, v = wB * wF * (mB - mF) ** 2; if (v > best) { best = v; thr = i; } }
    const bin = new Uint8Array(w * h); for (let i = 0; i < w * h; i++) bin[i] = m[i] * 255 < thr ? 1 : 0;
    const { lab, sizes } = labelComponents(bin, w, h);
    // la mancha oscura más grande que no toque demasiado el borde
    let bk = 0, bs = 0;
    for (let k = 1; k < sizes.length; k++) if (sizes[k] > bs) { bs = sizes[k]; bk = k; }
    if (!bk || bs < w * h * 0.01) return null;
    let x0 = w, y0 = h, x1 = 0, y1 = 0; const mask = new Uint8Array(w * h);
    for (let i = 0; i < w * h; i++) if (lab[i] === bk) { mask[i] = 1; const x = i % w, y = (i / w) | 0; if (x < x0) x0 = x; if (y < y0) y0 = y; if (x > x1) x1 = x; if (y > y1) y1 = y; }
    const filled = largestComponentFilled(mask, w, h), dil = erodeByBlur(filled, w, h, Math.max(2, Math.min(w, h) / 80), 0.05);
    const box = { x: x0 / s, y: y0 / s, w: (x1 - x0 + 1) / s, h: (y1 - y0 + 1) / s };
    return { box, fill: bs / ((x1 - x0 + 1) * (y1 - y0 + 1)), area: bs / (w * h), mask: { w, h, s, data: dil } };
  }
  /** Recorta la silueta de la huella impresa y devuelve { gray, roi } listos para analyze(). */
  function cropPrint(gray, pad) {
    const B = locatePrintBlob(gray); if (!B) return null;
    const p = pad == null ? 0.06 : pad, b = B.box, x = Math.max(0, b.x - b.w * p), y = Math.max(0, b.y - b.h * p);
    const w = Math.min(gray.w - x, b.w * (1 + 2 * p)), h = Math.min(gray.h - y, b.h * (1 + 2 * p));
    const g = crop(gray, x, y, w, h), M = B.mask, rw = g.w, rh = g.h, roi = new Uint8Array(rw * rh);
    for (let yy = 0; yy < rh; yy++) for (let xx = 0; xx < rw; xx++) { const mx = Math.min(M.w - 1, ((x + xx) * M.s) | 0), my = Math.min(M.h - 1, ((y + yy) * M.s) | 0); roi[yy * rw + xx] = M.data[my * M.w + mx]; }
    return { gray: g, roi: { w: rw, h: rh, data: roi }, box: { x, y, w: g.w, h: g.h }, fill: B.fill };
  }
  function locateFingerprint(gray) {
    const maxDim = 1100, s = Math.min(1, maxDim / Math.max(gray.w, gray.h));
    const img = s < 1 ? resize(gray, gray.w * s, gray.h * s) : gray, { w, h } = img;
    // contraste absoluto local (no normalizado) para descartar zonas planas
    const mean = gaussArr(img.data, w, h, 3), hp = new Float32Array(w * h);
    for (let i = 0; i < w * h; i++) hp[i] = img.data[i] - mean[i];
    const hi = Img(w, h, gaussArr(hp, w, h, 0.7));
    const sq = new Float32Array(w * h); for (let i = 0; i < w * h; i++) sq[i] = hi.data[i] * hi.data[i];
    const loc = gaussArr(sq, w, h, 6);
    const sortedE = Array.from(loc).sort((a, b) => a - b), eRef = sortedE[Math.floor(sortedE.length * 0.9)] + 1e-9;
    const of = orientationField(hi, 3.5);
    const B = 12, bw = Math.floor(w / B), bh = Math.floor(h / B);
    const score = new Float32Array(bw * bh), cth = new Float32Array(bw * bh), sth = new Float32Array(bw * bh), per = new Float32Array(bw * bh);
    for (let by = 0; by < bh; by++) for (let bx = 0; bx < bw; bx++) {
      let c = 0, e = 0, cs = 0, sn = 0, n = 0;
      for (let y = by * B; y < by * B + B; y += 2) for (let x = bx * B; x < bx * B + B; x += 2) {
        const i = y * w + x; c += of.coh[i]; e += loc[i]; cs += Math.cos(2 * of.theta[i]); sn += Math.sin(2 * of.theta[i]); n++;
      }
      c /= n; e /= n;
      const k = by * bw + bx;
      score[k] = clamp((c - 0.25) / 0.5, 0, 1) * clamp(Math.sqrt(Math.max(0, e) / eRef) / 0.6, 0, 1);
      cth[k] = cs / n; sth[k] = sn / n;
      if (score[k] > 0.12) {
        // periodicidad: una huella muestra crestas paralelas con período regular
        const cx = bx * B + B / 2, cy = by * B + B / 2, th = modPi(0.5 * Math.atan2(sth[k], cth[k]));
        const p = periodAt(hi, cx, cy, th, 11, 4, 2.2, 9.5);
        per[k] = p;
        if (!p) score[k] *= 0.2;
      }
    }
    const sS = gaussArr(score, bw, bh, 1.2);
    let mx = 0; for (const v of sS) mx = Math.max(mx, v);
    if (mx < 0.05) return { box: null, score: 0, candidates: [] };
    // varios umbrales: una zona muy contrastada (texto grueso, MRZ) no debe ocultar la huella
    const cands = [];
    for (const thr of [0.45, 0.3, 0.2]) {
    const bin = new Uint8Array(bw * bh); for (let i = 0; i < bw * bh; i++) bin[i] = sS[i] > thr * mx ? 1 : 0;
    const { lab, sizes } = labelComponents(bin, bw, bh);
    for (let k = 1; k < sizes.length; k++) {
      if (sizes[k] < 6) continue;
      let x0 = bw, y0 = bh, x1 = 0, y1 = 0, ss = 0, cs = 0, sn = 0, n = 0; const pv = [];
      for (let by = 0; by < bh; by++) for (let bx = 0; bx < bw; bx++) {
        const i = by * bw + bx; if (lab[i] !== k) continue;
        x0 = Math.min(x0, bx); y0 = Math.min(y0, by); x1 = Math.max(x1, bx); y1 = Math.max(y1, by);
        ss += sS[i]; cs += cth[i]; sn += sth[i]; n++;
        if (per[i]) pv.push(per[i]);
      }
      const pm = pv.reduce((a, b) => a + b, 0) / (pv.length || 1);
      const pcv = pv.length > 2 ? Math.sqrt(pv.reduce((a, b) => a + (b - pm) ** 2, 0) / pv.length) / pm : 1;
      const periodic = clamp(pv.length / n / 0.6, 0, 1) * clamp((0.4 - pcv) / 0.25, 0.05, 1);
      const bwid = x1 - x0 + 1, bhei = y1 - y0 + 1, fill = n / (bwid * bhei), aspect = Math.min(bwid, bhei) / Math.max(bwid, bhei);
      const uniform = Math.hypot(cs, sn) / n;       // ≈1: orientación constante (código de barras, líneas)
      const curvature = clamp((0.92 - uniform) / 0.5, 0.1, 1);
      const shape = clamp(aspect / 0.55, 0.2, 1) * clamp(fill / 0.5, 0.3, 1);
      const sizeF = clamp(n / 40, 0.2, 1);
      cands.push({
        score: (ss / n) * curvature * shape * sizeF * periodic,
        period: +(pm / s).toFixed(2), periodCv: +pcv.toFixed(2),
        box: { x: (x0 * B) / s, y: (y0 * B) / s, w: (bwid * B) / s, h: (bhei * B) / s },
        uniform: +uniform.toFixed(2), aspect: +aspect.toFixed(2),
      });
    }
    }
    cands.sort((a, b) => b.score - a.score);
    const pad = (b) => {
      const px = b.w * 0.08, py = b.h * 0.08;
      const x = clamp(b.x - px, 0, gray.w), y = clamp(b.y - py, 0, gray.h);
      return { x, y, w: Math.min(gray.w - x, b.w + 2 * px), h: Math.min(gray.h - y, b.h + 2 * py) };
    };
    cands.forEach((c) => (c.box = pad(c.box)));
    return { box: cands[0] ? cands[0].box : null, score: cands[0] ? +cands[0].score.toFixed(3) : 0, candidates: cands.slice(0, 5) };
  }

  // ───────────────────────── evaluación de encuadre en vivo ─────────────────────────
  /**
   * Evalúa un cuadro pequeño (≈200 px) del círculo guía para decidir si la yema está bien
   * posicionada: cobertura de crestas, coherencia, período (distancia), nitidez y brillo.
   * Devuelve también una miniatura 24×24 para medir movimiento entre cuadros.
   */
  function assessFrame(gray) {
    const { w, h, data } = gray, n = w * h;
    const cx = w / 2, cy = h / 2, R = Math.min(w, h) / 2 * 0.9;
    const circ = new Uint8Array(n); let inC = 0, mean = 0;
    for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
      const i = y * w + x; if ((x - cx) ** 2 + (y - cy) ** 2 <= R * R) { circ[i] = 1; inC++; mean += data[i]; }
    }
    mean /= inC || 1;
    const r = Math.max(3, w / 45);
    const nrm = localNormalize(gray, r, r * 1.3), of = orientationField(nrm.img, Math.max(2, w / 70));
    const coh = gaussArr(of.coh, w, h, Math.max(2, w / 35));
    // contraste local del original: descarta zonas planas donde el ruido parece textura
    const stdS = gaussArr(nrm.std, w, h, Math.max(2, w / 35)), sv = [];
    for (let i = 0; i < n; i++) if (circ[i]) sv.push(stdS[i]);
    sv.sort((a, b) => a - b);
    const p90 = sv[Math.floor(sv.length * 0.9)] || 0, stdMin = Math.max(0.35 * p90, 0.006);
    let good = 0, cohSum = 0;
    for (let i = 0; i < n; i++) if (circ[i]) { const ok = stdS[i] > stdMin; cohSum += ok ? coh[i] : 0; if (ok && coh[i] > 0.45) good++; }
    const coverage = good / (inC || 1), cohMean = cohSum / (inC || 1);
    const period = estimateGlobalPeriod(nrm.img, of.theta, of.coh, circ).period;
    // nitidez: energía de gradiente del original relativa al brillo
    const { gx, gy } = gradients(gray); let ge = 0;
    for (let i = 0; i < n; i++) if (circ[i]) ge += gx[i] * gx[i] + gy[i] * gy[i];
    const sharpness = Math.sqrt(ge / (inC || 1)) / (mean + 0.05);
    const thumb = resize(gray, 24, 24).data;
    return { coverage: +coverage.toFixed(3), cohMean: +cohMean.toFixed(3), period: +period.toFixed(2), sharpness: +sharpness.toFixed(4), brightness: +mean.toFixed(3), thumb };
  }
  /**
   * Evalúa un cuadro del marco de la cédula: nitidez (laplaciano), densidad de bordes (texto,
   * foto, huella), brillo y fracción de píxeles saturados (reflejo del flash o de la lámina).
   */
  function assessDocument(gray) {
    const { w, h, data } = gray; let mean = 0, sat = 0, lap = 0, edges = 0, n = 0;
    for (let i = 0; i < w * h; i++) { mean += data[i]; if (data[i] > 0.99) sat++; }
    mean /= w * h;
    for (let y = 1; y < h - 1; y++) for (let x = 1; x < w - 1; x++) {
      const i = y * w + x, l = 4 * data[i] - data[i - 1] - data[i + 1] - data[i - w] - data[i + w];
      lap += Math.abs(l); const gx = data[i + 1] - data[i - 1], gy = data[i + w] - data[i - w];
      if (gx * gx + gy * gy > 0.01) edges++; n++;
    }
    return { brightness: +mean.toFixed(3), glare: +(sat / (w * h)).toFixed(4), sharpness: +(lap / n / (mean + 0.05)).toFixed(4),
      edges: +(edges / n).toFixed(4), thumb: resize(gray, 24, 24).data };
  }
  /**
   * Reflejo dentro de un rectángulo: píxeles saturados cuyo entorno es claramente más oscuro
   * (un brillo especular sobre la lámina). Un fondo blanco parejo no cuenta como reflejo.
   */
  function glareIn(gray, box) {
    // escala fina (~1 cresta): toda la zona quemada; escala gruesa: el entorno es más oscuro
    const m = Math.min(gray.w, gray.h), fine = gaussArr(gray.data, gray.w, gray.h, Math.max(2.5, m / 70)), wide = gaussArr(gray.data, gray.w, gray.h, Math.max(8, m / 10));
    let s = 0, n = 0; const x0 = Math.max(0, box.x | 0), y0 = Math.max(0, box.y | 0), x1 = Math.min(gray.w, (box.x + box.w) | 0), y1 = Math.min(gray.h, (box.y + box.h) | 0);
    // solo el interior de la huella (elipse al 70 %): los márgenes blancos del recuadro no cuentan
    const cx = (x0 + x1) / 2, cy = (y0 + y1) / 2, rx = (x1 - x0) * 0.35, ry = (y1 - y0) * 0.35;
    for (let y = y0; y < y1; y++) for (let x = x0; x < x1; x++) {
      if (((x - cx) / rx) ** 2 + ((y - cy) / ry) ** 2 > 1) continue;
      const i = y * gray.w + x; n++; if (fine[i] > 0.965 && wide[i] < 0.88) s++;
    }
    return n ? s / n : 0;
  }
  function motionBetween(a, b) { if (!a || !b) return 1; let s = 0; for (let i = 0; i < a.length; i++) s += Math.abs(a[i] - b[i]); return s / a.length; }

  // Filtro de surcos para vista previa (pantalla 2): normalización local + realce.
  function ridgeFilter(gray, strength) {
    const r = clamp(Math.min(gray.w, gray.h) / 60, 2, 12);
    const n = localNormalize(gray, r, r * 1.3).img;
    return toDisplay(n, 0.18 * (strength || 1));
  }

  // ───────────────────────── comparación (match) ─────────────────────────
  const DESC_R = 75, DESC_K = 8;
  function descriptors(ms) {
    return ms.map((m, i) => {
      const nb = [];
      for (let j = 0; j < ms.length; j++) {
        if (j === i) continue;
        const dx = ms[j].x - m.x, dy = ms[j].y - m.y, d = Math.hypot(dx, dy);
        if (d > 5 && d < DESC_R) nb.push({ d, a: modPi(Math.atan2(dy, dx) - m.t), b: modPi(ms[j].t - m.t) });
      }
      nb.sort((p, q) => p.d - q.d);
      return nb.slice(0, DESC_K);
    });
  }

  function descSim(A, B, s) {
    if (!A.length || !B.length) return 0;
    const used = new Uint8Array(B.length); let cnt = 0;
    for (const a of A) {
      let best = -1, bc = Infinity;
      for (let j = 0; j < B.length; j++) {
        if (used[j]) continue;
        const b = B[j], dd = Math.abs(a.d * s - b.d);
        if (dd > 5 + 0.12 * b.d) continue;
        const da = angDiffPi(a.a, b.a), db = angDiffPi(a.b, b.b);
        if (da > 0.32 || db > 0.38) continue;
        const cost = dd / 8 + da + db;
        if (cost < bc) { bc = cost; best = j; }
      }
      if (best >= 0) { used[best] = 1; cnt++; }
    }
    return (cnt * cnt) / (A.length * B.length);
  }

  function makeT(s, rot, tx, ty) { return { s, rot, c: s * Math.cos(rot), sn: s * Math.sin(rot), tx, ty }; }
  const applyT = (T, x, y) => [T.c * x - T.sn * y + T.tx, T.sn * x + T.c * y + T.ty];

  function pairUp(A, B, T, tolD, tolA) {
    const cand = [];
    const ta = A.map((m) => { const [x, y] = applyT(T, m.x, m.y); return { x, y, t: modPi(m.t + T.rot) }; });
    for (let i = 0; i < ta.length; i++) for (let j = 0; j < B.length; j++) {
      const dx = ta[i].x - B[j].x, dy = ta[i].y - B[j].y; if (Math.abs(dx) > tolD || Math.abs(dy) > tolD) continue;
      const d = Math.hypot(dx, dy); if (d > tolD) continue;
      if (angDiffPi(ta[i].t, B[j].t) > tolA) continue;
      cand.push([d, i, j]);
    }
    cand.sort((p, q) => p[0] - q[0]);
    const ua = new Uint8Array(A.length), ub = new Uint8Array(B.length), pairs = [];
    for (const [d, i, j] of cand) if (!ua[i] && !ub[j]) { ua[i] = 1; ub[j] = 1; pairs.push({ i, j, d }); }
    return pairs;
  }

  function procrustes(A, B, pairs) {
    let pxm = 0, pym = 0, qxm = 0, qym = 0; const n = pairs.length;
    for (const p of pairs) { pxm += A[p.i].x; pym += A[p.i].y; qxm += B[p.j].x; qym += B[p.j].y; }
    pxm /= n; pym /= n; qxm /= n; qym /= n;
    let a = 0, b = 0, nn = 0;
    for (const p of pairs) {
      const px = A[p.i].x - pxm, py = A[p.i].y - pym, qx = B[p.j].x - qxm, qy = B[p.j].y - qym;
      a += px * qx + py * qy; b += px * qy - py * qx; nn += px * px + py * py;
    }
    const rot = Math.atan2(b, a), s = clamp(Math.hypot(a, b) / (nn || 1), 0.8, 1.25);
    const c = s * Math.cos(rot), sn = s * Math.sin(rot);
    return makeT(s, rot, qxm - (c * pxm - sn * pym), qym - (sn * pxm + c * pym));
  }

  function inMask(M, x, y) {
    const mx = Math.floor(x / M.s), my = Math.floor(y / M.s);
    return mx >= 0 && my >= 0 && mx < M.w && my < M.h && M.data[my * M.w + mx] === 1;
  }

  const TOL_D = 14, TOL_A = 0.42, VERIFY_SIM = 0.2;
  function coreMatch(A, B, opts) {
    opts = opts || {};
    const mA = A.minutiae, mB = B.minutiae;
    if (mA.length < 4 || mB.length < 4) return { n: 0, raw: 0, pairs: [], T: makeT(1, 0, 0, 0) };
    const dA = opts.dA || descriptors(mA), dB = descriptors(mB);
    const cand = [], nBm = mB.length, simM = new Float32Array(mA.length * nBm);
    for (let i = 0; i < mA.length; i++) for (let j = 0; j < nBm; j++) {
      const sim = descSim(dA[i], dB[j], 1);
      simM[i * nBm + j] = sim;
      if (sim > 0.12) cand.push([sim, i, j]);
    }
    // un par es "verificado" si además de coincidir en posición/ángulo comparte estructura de vecindad
    const verify = (pairs) => { let v = 0; for (const p of pairs) { p.sim = simM[p.i * nBm + p.j]; p.ok = p.sim >= VERIFY_SIM; if (p.ok) v++; } return v; };
    cand.sort((p, q) => q[0] - p[0]);
    const top = cand.slice(0, opts.maxCand || 70), scales = [0.88, 0.94, 1, 1.06, 1.13];
    let best = { n: -1, raw: -1, pairs: [], T: makeT(1, 0, 0, 0) };
    for (const [, i, j] of top) for (const extra of [0, PI]) {
      const rot = mB[j].t - mA[i].t + extra;
      for (const s of scales) {
        const c = s * Math.cos(rot), sn = s * Math.sin(rot);
        const T = makeT(s, rot, mB[j].x - (c * mA[i].x - sn * mA[i].y), mB[j].y - (sn * mA[i].x + c * mA[i].y));
        const pairs = pairUp(mA, mB, T, TOL_D, TOL_A), v = verify(pairs);
        if (v > best.n || (v === best.n && pairs.length > best.raw)) best = { n: v, raw: pairs.length, pairs, T };
      }
    }
    // refinamiento con los pares verificados
    for (let it = 0; it < 3 && best.n >= 3; it++) {
      const T = procrustes(mA, mB, best.pairs.filter((p) => p.ok)), pairs = pairUp(mA, mB, T, TOL_D, TOL_A), v = verify(pairs);
      if (v >= best.n) best = { n: v, raw: pairs.length, pairs, T }; else break;
    }
    return best;
  }

  function mulberry32(a) { return function () { a |= 0; a = (a + 0x6D2B79F5) | 0; let t = Math.imul(a ^ (a >>> 15), 1 | a); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; }; }

  function randomLike(B, rnd) {
    const pts = [], M = B.maskSmall; let guard = 0;
    while (pts.length < B.minutiae.length && guard++ < 20000) {
      const x = rnd() * B.w, y = rnd() * B.h;
      if (!inMask(M, x, y)) continue;
      if (pts.some((p) => Math.hypot(p.x - x, p.y - y) < 9)) continue;
      const O = B.orient, t = O ? O.data[Math.min(O.h - 1, (y / O.s) | 0) * O.w + Math.min(O.w - 1, (x / O.s) | 0)] + (rnd() - 0.5) * 0.3 : rnd() * PI;
      pts.push({ x, y, t: modPi(t), type: 'ending' });
    }
    return { ...B, minutiae: pts };
  }

  /**
   * Compara plantilla A (cédula) con B (dedo). Devuelve similitud %, pares y diagnóstico.
   */
  function match(A, B, opts) {
    opts = opts || {};
    const t0 = Date.now();
    const dA = descriptors(A.minutiae);
    const best = coreMatch(A, B, { dA });
    const T = best.T;
    // minucias en la zona común
    const inv = (() => { const s = T.s, c = Math.cos(-T.rot) / s, sn = Math.sin(-T.rot) / s; return { c, sn, tx: -(c * T.tx - sn * T.ty), ty: -(sn * T.tx + c * T.ty) }; })();
    let nAov = 0, nBov = 0;
    for (const m of A.minutiae) { const [x, y] = applyT(T, m.x, m.y); if (inMask(B.maskSmall, x, y)) nAov++; }
    for (const m of B.minutiae) { const x = inv.c * m.x - inv.sn * m.y + inv.tx, y = inv.sn * m.x + inv.c * m.y + inv.ty; if (inMask(A.maskSmall, x, y)) nBov++; }
    nAov = Math.max(nAov, best.n, 1); nBov = Math.max(nBov, best.n, 1);
    const n = Math.max(0, best.n);
    const overlapRatio = 2 * n / (nAov + nBov);

    // línea base de azar: mismas condiciones con minucias aleatorias dentro de la máscara de B
    const rnd = mulberry32(12345), trials = opts.trials || 6, rn = [];
    for (let k = 0; k < trials; k++) rn.push(Math.max(0, coreMatch(A, randomLike(B, rnd), { dA, maxCand: 40 }).n));
    const mu = rn.reduce((a, b) => a + b, 0) / trials;
    const sd = Math.sqrt(rn.reduce((a, b) => a + (b - mu) ** 2, 0) / trials) || 1;
    const z = (n - mu) / Math.max(sd, 1);

    // similitud %: fracción de minucias comunes emparejadas, descontando lo que explicaría el azar
    const muRatio = 2 * mu / (nAov + nBov);
    const adj = clamp((overlapRatio - muRatio) / Math.max(1e-6, 1 - muRatio), 0, 1);
    const similarity = Math.round(100 * adj);

    // núcleos
    let coreAgree = null;
    const cA = A.singular.find((s) => s.type === 'core'), cB = B.singular.find((s) => s.type === 'core');
    if (cA && cB) { const [x, y] = applyT(T, cA.x, cA.y); coreAgree = Math.hypot(x - cB.x, y - cB.y) < 30; }

    let verdict, level;
    if (n >= 10 && z >= 4 && similarity >= 40) { verdict = 'Coincide'; level = 'ok'; }
    else if (n >= 7 && z >= 2.5 && similarity >= 25) { verdict = 'Coincidencia dudosa'; level = 'warn'; }
    else { verdict = 'No coincide'; level = 'bad'; }
    if (Math.min(A.minutiae.length, B.minutiae.length) < 12) { verdict = 'Muestra insuficiente'; level = 'warn'; }

    return {
      similarity, verdict, level, matched: n, rawPairs: best.raw, nA: A.minutiae.length, nB: B.minutiae.length, nAov, nBov,
      overlapRatio: +overlapRatio.toFixed(3), chance: +mu.toFixed(1), chanceSd: +sd.toFixed(1), z: +z.toFixed(2),
      transform: { scale: +T.s.toFixed(3), rotationDeg: +((T.rot * 180) / PI).toFixed(1), tx: +T.tx.toFixed(1), ty: +T.ty.toFixed(1) },
      T, pairs: best.pairs, coreAgree, ms: Date.now() - t0,
    };
  }

  // ───────────────────────── escáner por barrido (mosaico de fragmentos) ─────────────────────────
  /**
   * Arma una huella completa a partir de fragmentos (plantillas de analyze()) tomados mientras la
   * cámara recorre el dedo. Todas las plantillas están en la misma escala (período de cresta 9 px),
   * así que ubicar un fragmento es buscar rotación + traslación:
   *   1. hipótesis a partir de las minucias (fragmento vs minucias del mosaico) y de la última posición;
   *   2. cada hipótesis se refina y se puntúa por correlación normalizada (NCC) entre la imagen
   *      realzada del fragmento y la del mosaico en la zona común;
   *   3. si la NCC supera el umbral, se funde el fragmento (promedio de imágenes realzadas).
   * template() re-analiza el mosaico completo y devuelve una plantilla compatible con match().
   */
  function createScan(opts) {
    opts = opts || {};
    const N = opts.size || 1024, NCC_MIN = opts.nccMin || 0.5;
    let st = null;
    const reset = () => {
      st = { sum: new Float32Array(N * N), wt: new Float32Array(N * N), mins: [], acc: [], patches: 0,
        tried: st ? st.tried : 0, fails: st ? st.fails : 0, streak: 0, restarts: st ? st.restarts + 1 : -1, lastT: null, area: 0 };
    };
    reset(); st.restarts = 0;

    // muestras del fragmento: valores realzados centrados, solo dentro de su máscara
    function samples(t, step) {
      const e = t.images.enh.data, m = t.images.mask, xs = [], ys = [], vs = [];
      for (let y = 0; y < t.h; y += step) for (let x = 0; x < t.w; x += step) { const i = y * t.w + x; if (m[i]) { xs.push(x); ys.push(y); vs.push(e[i] - 0.5); } }
      return { xs, ys, vs, n: xs.length };
    }
    function ncc(P, T) {
      let sab = 0, saa = 0, sbb = 0, n = 0;
      for (let k = 0; k < P.n; k++) {
        const X = T.c * P.xs[k] - T.sn * P.ys[k] + T.tx, Y = T.sn * P.xs[k] + T.c * P.ys[k] + T.ty;
        const xi = X | 0, yi = Y | 0; if (xi < 0 || yi < 0 || xi >= N - 1 || yi >= N - 1) continue;
        const i = yi * N + xi, w = st.wt[i]; if (w < 0.5) continue;
        const b = st.sum[i] / w, a = P.vs[k];
        sab += a * b; saa += a * a; sbb += b * b; n++;
      }
      return { r: n > 20 ? sab / Math.sqrt(saa * sbb + 1e-9) : -1, overlap: n / (P.n || 1) };
    }
    // búsqueda local alrededor de una hipótesis (traslación y rotación)
    function refine(P, T0, span, step, t) {
      let best = { ...ncc(P, T0), T: T0 };
      for (const ds of (span > 4 ? [0.95, 1, 1.05] : [1])) for (const dr of [-0.07, 0, 0.07]) {
        const Ts = ds === 1 ? T0 : centerScale(T0, t, ds), Tr = dr ? centerRot(Ts, t, dr) : Ts;
        for (let dy = -span; dy <= span; dy += step) for (let dx = -span; dx <= span; dx += step) {
          const T = makeT(Tr.s, Tr.rot, Tr.tx + dx, Tr.ty + dy), r = ncc(P, T);
          if (r.r > best.r) best = { ...r, T };
        }
      }
      return best;
    }
    function centerScale(T, t, ds) {
      const cx = t.w / 2, cy = t.h / 2, [X, Y] = applyT(T, cx, cy), sc = clamp(T.s * ds, 0.75, 1.35), c = sc * Math.cos(T.rot), sn = sc * Math.sin(T.rot);
      return makeT(sc, T.rot, X - (c * cx - sn * cy), Y - (sn * cx + c * cy));
    }
    function centerRot(T, t, drot) {
      // rota T alrededor del centro del fragmento
      const cx = t.w / 2, cy = t.h / 2, [X, Y] = applyT(T, cx, cy), rot = T.rot + drot, c = T.s * Math.cos(rot), sn = T.s * Math.sin(rot);
      return makeT(T.s, rot, X - (c * cx - sn * cy), Y - (sn * cx + c * cy));
    }

    function merge(t, T) {
      const e = t.images.enh.data, m = t.images.mask;
      // peso decreciente hacia el borde del fragmento para fundir sin costuras
      const cx = t.w / 2, cy = t.h / 2, R = Math.min(t.w, t.h) / 2;
      for (let y = 0; y < t.h; y++) for (let x = 0; x < t.w; x++) {
        const i = y * t.w + x; if (!m[i]) continue;
        const [X, Y] = applyT(T, x, y), xi = Math.round(X), yi = Math.round(Y);
        if (xi < 0 || yi < 0 || xi >= N || yi >= N) continue;
        const w = clamp(1.15 - Math.hypot(x - cx, y - cy) / R, 0.15, 1), k = yi * N + xi;
        if (!st.wt[k]) st.area++;
        st.sum[k] += w * (e[i] - 0.5); st.wt[k] += w;
      }
      for (const mm of t.minutiae) {
        const [X, Y] = applyT(T, mm.x, mm.y), th = modPi(mm.t + T.rot);
        if (!st.mins.some((c) => Math.hypot(c.x - X, c.y - Y) < 8)) st.mins.push({ x: X, y: Y, t: th, type: mm.type });
      }
      st.patches++; st.lastT = T; st.acc.push({ tpl: t, T });
    }

    function summary(accepted, reason, extra) {
      return { accepted, reason, patches: st.patches, tried: st.tried, fails: st.fails, area: st.area, restarts: st.restarts, ...(extra || {}) };
    }

    function hypotheses(t) {
      const hyps = [];
      if (st.lastT) hyps.push({ T: st.lastT, span: 72, step: 4 });
      const mA = t.minutiae, mB = st.mins;
      if (mA.length >= 3 && mB.length >= 3) {
        const dA = descriptors(mA), dB = descriptors(mB), cand = [];
        for (let i = 0; i < mA.length; i++) for (let j = 0; j < mB.length; j++) { const s = descSim(dA[i], dB[j], 1); if (s > 0.1) cand.push([s, i, j]); }
        cand.sort((p, q) => q[0] - p[0]);
        const found = [];
        for (const [, i, j] of cand.slice(0, 60)) for (const extra of [0, PI]) {
          const rot = mB[j].t - mA[i].t + extra, c = Math.cos(rot), sn = Math.sin(rot);
          const T = makeT(1, rot, mB[j].x - (c * mA[i].x - sn * mA[i].y), mB[j].y - (sn * mA[i].x + c * mA[i].y));
          const n = pairUp(mA, mB, T, TOL_D, TOL_A).length;
          if (n >= 3) found.push({ n, T });
        }
        found.sort((p, q) => q.n - p.n);
        for (const f of found) {
          if (hyps.length >= 14) break;
          if (hyps.some((h) => Math.hypot(h.T.tx - f.T.tx, h.T.ty - f.T.ty) < 10 && angDiffPi(h.T.rot, f.T.rot) < 0.1)) continue;
          hyps.push({ T: f.T, span: 8, step: 2 });
        }
      }
      return hyps;
    }

    function add(t) {
      st.tried++;
      if (!t || !t.images || t.minutiae.length < 3 || t.areaPx < 6000) { st.fails++; st.streak++; return summary(false, 'fragmento pobre'); }
      if (!st.patches) { merge(t, makeT(1, 0, N / 2 - t.w / 2, N / 2 - t.h / 2)); st.streak = 0; return summary(true, 'inicio', { r: 1 }); }
      const P = samples(t, 3);
      let best = { r: -1 };
      for (const h of hypotheses(t)) {
        let b = refine(P, h.T, h.span, h.step, t);
        b = refine(P, b.T, h.step > 2 ? 3 : 1, 1, t);
        // pequeñas rotaciones alrededor del centro
        for (const dr of [-0.12, 0.12]) { const r2 = ncc(P, centerRot(b.T, t, dr)); if (r2.r > b.r) b = { ...r2, T: centerRot(b.T, t, dr) }; }
        if (b.r > best.r) best = b;
      }
      const ok = best.r >= NCC_MIN && best.overlap >= 0.3;
      if (ok) {
        const Pf = samples(t, 2), fin = refine(Pf, best.T, 1, 1, t);
        merge(t, fin.T); st.streak = 0; return summary(true, 'ubicado', { r: +fin.r.toFixed(3), overlap: +fin.overlap.toFixed(2) });
      }
      st.fails++; st.streak++;
      if (st.patches <= 2 && st.streak >= 5) { reset(); merge(t, makeT(1, 0, N / 2 - t.w / 2, N / 2 - t.h / 2)); return summary(true, 'reinicio', { r: best.r }); }
      return summary(false, best.overlap < 0.2 && best.r > NCC_MIN ? 'sin zona común' : 'sin ubicar', { r: +(best.r || 0).toFixed(3), overlap: +(best.overlap || 0).toFixed(2) });
    }

    // Imagen del mosaico (0..1, crestas oscuras) recortada al área escaneada.
    function image(maxDim) {
      let x0 = N, y0 = N, x1 = -1, y1 = -1;
      for (let y = 0; y < N; y += 2) for (let x = 0; x < N; x += 2) if (st.wt[y * N + x] > 0) { if (x < x0) x0 = x; if (y < y0) y0 = y; if (x > x1) x1 = x; if (y > y1) y1 = y; }
      if (x1 < 0) return null;
      x0 = Math.max(0, x0 - 12); y0 = Math.max(0, y0 - 12); x1 = Math.min(N - 1, x1 + 12); y1 = Math.min(N - 1, y1 + 12);
      const W = x1 - x0 + 1, H = y1 - y0 + 1, out = new Float32Array(W * H), cov = new Uint8Array(W * H);
      for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
        const k = (y + y0) * N + x + x0, w = st.wt[k];
        out[y * W + x] = w > 0 ? clamp(0.5 + 1.1 * st.sum[k] / w, 0, 1) : 0.5; cov[y * W + x] = w > 0 ? 1 : 0;
      }
      let img = Img(W, H, out);
      if (maxDim && Math.max(W, H) > maxDim) img = resize(img, W * maxDim / Math.max(W, H), H * maxDim / Math.max(W, H));
      return { img, cov: maxDim ? null : cov, x0, y0 };
    }

    function template() {
      const im = image(); if (!im) return null;
      const t = analyze(im.img, {});
      t.composite = true; t.patches = st.patches; t.scanArea = st.area;
      return t;
    }

    return { add, template, image, fragments: () => st.acc, summary: () => summary(true, 'estado') };
  }

  // ───────────────────────── cotejo por fragmentos con evidencia acumulada ─────────────────────────
  /**
   * Cada fragmento nítido del pulgar se ubica directamente sobre la huella de la cédula (sin mosaico).
   *  1. Búsqueda gruesa por campo de orientación: rotación (12°), traslación (8 px), con y sin espejo.
   *     La dirección de los surcos es lo que mejor sobrevive a la impresión de baja resolución.
   *  2. Refinamiento fino por correlación de surcos (NCC) entre imágenes realzadas, en ambas polaridades.
   *  3. Rasgos del mejor calce: acuerdo de orientación, NCC, minucias coincidentes, núcleo.
   *     Un modelo logístico los convierte en razón de verosimilitud (LLR: mismo dedo vs. otro).
   *  4. La sesión suma la evidencia de los fragmentos que concuerdan en espejo, polaridad y rotación.
   *     Un dedo ajeno produce calces casuales dispersos que no suman.
   */
  const VERIFY_MODEL = { b: -4.2, ori: 3.0, ncc: 6.0, nmin: 0.35, core: 0.8, cap: 3.0, floor: -0.25, rotTol: 0.44 };

  function cardIndex(card) {
    if (card._vidx) return card._vidx;
    const O = card.orient, n = O.w * O.h, c2 = new Float32Array(n), s2 = new Float32Array(n), ok = new Uint8Array(n);
    for (let y = 0; y < O.h; y++) for (let x = 0; x < O.w; x++) {
      const k = y * O.w + x, px = x * O.s + O.s / 2, py = y * O.s + O.s / 2;
      ok[k] = inMask(card.maskSmall, px, py) ? 1 : 0; c2[k] = Math.cos(2 * O.data[k]); s2[k] = Math.sin(2 * O.data[k]);
    }
    const e = card.images.enh.data, m = card.images.mask, ev = new Float32Array(e.length);
    for (let i = 0; i < e.length; i++) ev[i] = m[i] ? e[i] - 0.5 : NaN;
    let cells = 0; for (let k = 0; k < n; k++) cells += ok[k];
    card._vidx = { O, c2, s2, ok, ev, cells, desc: descriptors(card.minutiae), core: (card.singular || []).find((s) => s.type === 'core') };
    return card._vidx;
  }

  function fragIndex(f) {
    const O = f.orient, cx = f.w / 2, cy = f.h / 2, cells = [];
    for (let y = 0; y < O.h; y++) for (let x = 0; x < O.w; x++) {
      const px = x * O.s + O.s / 2, py = y * O.s + O.s / 2;
      if (inMask(f.maskSmall, px, py)) cells.push([px - cx, py - cy, O.data[y * O.w + x]]);
    }
    // submuestreo para la búsqueda gruesa
    const stepC = Math.max(1, Math.floor(cells.length / 140)), coarse = cells.filter((_, i) => i % stepC === 0);
    const e = f.images.enh.data, m = f.images.mask, xs = [], ys = [], vs = [];
    for (let y = 1; y < f.h; y += 3) for (let x = 1; x < f.w; x += 3) { const i = y * f.w + x; if (m[i]) { xs.push(x - cx); ys.push(y - cy); vs.push(e[i] - 0.5); } }
    return { cells, coarse, xs, ys, vs, cx, cy };
  }

  // acuerdo de orientación de un conjunto de celdas bajo (rot, tx, ty); devuelve [acuerdo medio, fracción dentro]
  function oriScore(C, cells, rot, tx, ty) {
    const cr = Math.cos(rot), sr = Math.sin(rot), O = C.O; let a = 0, n = 0;
    for (const [x, y, th] of cells) {
      const X = cr * x - sr * y + tx, Y = sr * x + cr * y + ty, gx = (X / O.s) | 0, gy = (Y / O.s) | 0;
      if (X < 0 || Y < 0 || gx >= O.w || gy >= O.h) continue;
      const k = gy * O.w + gx; if (!C.ok[k]) continue;
      const t2 = 2 * (th + rot); a += Math.cos(t2) * C.c2[k] + Math.sin(t2) * C.s2[k]; n++;
    }
    return [n ? a / n : -1, n / cells.length];
  }

  function nccAt(card, C, F, rot, tx, ty) {
    const cr = Math.cos(rot), sr = Math.sin(rot), W = card.w, H = card.h, ev = C.ev;
    let sab = 0, saa = 0, sbb = 0, n = 0;
    for (let k = 0; k < F.xs.length; k++) {
      const X = (cr * F.xs[k] - sr * F.ys[k] + tx) | 0, Y = (sr * F.xs[k] + cr * F.ys[k] + ty) | 0;
      if (X < 0 || Y < 0 || X >= W || Y >= H) continue;
      const b = ev[Y * W + X]; if (b !== b) continue;
      const a = F.vs[k]; sab += a * b; saa += a * a; sbb += b * b; n++;
    }
    return { r: n > 40 ? sab / Math.sqrt(saa * sbb + 1e-9) : 0, n };
  }

  /** Ubica un fragmento sobre la cédula. Devuelve hasta `keep` calces con sus rasgos y LLR. */
  function placeFragment(card, frag, opts) {
    opts = opts || {};
    const C = cardIndex(card), out = [];
    for (const mir of [false, true]) {
      const f = mir ? mirrorTemplate(frag) : frag, F = fragIndex(f);
      if (F.cells.length < 12) continue;
      // 1) búsqueda gruesa
      const peaks = [], O = C.O;
      for (let ri = 0; ri < 30; ri++) {
        const rot = (ri / 30) * TAU;
        for (let gy = 0; gy < O.h; gy++) for (let gx = 0; gx < O.w; gx++) {
          if (!C.ok[gy * O.w + gx]) continue;
          const tx = gx * O.s + O.s / 2, ty = gy * O.s + O.s / 2, [a, fr] = oriScore(C, F.coarse, rot, tx, ty);
          if (fr < 0.6) continue;
          const sc = a * Math.sqrt(fr);
          if (peaks.length < 10 || sc > peaks[peaks.length - 1].sc) {
            const dup = peaks.findIndex((p) => Math.hypot(p.tx - tx, p.ty - ty) < 20 && Math.abs(Math.atan2(Math.sin(p.rot - rot), Math.cos(p.rot - rot))) < 0.4);
            if (dup >= 0) { if (sc > peaks[dup].sc) peaks[dup] = { sc, rot, tx, ty }; }
            else peaks.push({ sc, rot, tx, ty });
            peaks.sort((p, q) => q.sc - p.sc); if (peaks.length > 10) peaks.pop();
          }
        }
      }
      // 2) refinamiento por correlación de surcos (ambas polaridades)
      for (const pk of peaks.slice(0, opts.peaks || 6)) {
        let best = { r: 0, rot: pk.rot, tx: pk.tx, ty: pk.ty };
        for (let dr = -0.16; dr <= 0.161; dr += 0.08) for (let dy = -8; dy <= 8; dy += 2) for (let dx = -8; dx <= 8; dx += 2) {
          const q = nccAt(card, C, F, pk.rot + dr, pk.tx + dx, pk.ty + dy);
          if (Math.abs(q.r) > Math.abs(best.r)) best = { r: q.r, rot: pk.rot + dr, tx: pk.tx + dx, ty: pk.ty + dy };
        }
        for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) {
          const q = nccAt(card, C, F, best.rot, best.tx + dx, best.ty + dy);
          if (Math.abs(q.r) > Math.abs(best.r)) best = { r: q.r, rot: best.rot, tx: best.tx + dx, ty: best.ty + dy };
        }
        const [ori, frac] = oriScore(C, F.cells, best.rot, best.tx, best.ty);
        // 3) minucias bajo la transformación (fragmento → cédula)
        const cr = Math.cos(best.rot), sr = Math.sin(best.rot);
        const T = makeT(1, best.rot, best.tx - (cr * F.cx - sr * F.cy), best.ty - (sr * F.cx + cr * F.cy));
        const pairs = pairUp(f.minutiae, card.minutiae, T, 12, 0.45);
        let core = 0;
        const fc = (f.singular || []).find((s) => s.type === 'core');
        if (fc && C.core) { const [X, Y] = applyT(T, fc.x, fc.y); core = Math.hypot(X - C.core.x, Y - C.core.y) < 28 ? 1 : -0.5; }
        const feat = { ori: +ori.toFixed(3), ncc: +Math.abs(best.r).toFixed(3), pol: best.r >= 0 ? 1 : -1, nmin: pairs.length, frac: +frac.toFixed(2), core };
        const M = VERIFY_MODEL;
        const z = M.b + M.ori * Math.max(0, feat.ori) + M.ncc * feat.ncc + M.nmin * Math.min(8, feat.nmin) + M.core * core;
        out.push({ mirror: mir, pol: feat.pol, rot: modTau(best.rot), cx: best.tx, cy: best.ty, T, feat, llr: +Math.max(-M.cap, Math.min(M.cap, z)).toFixed(3),
          radius: Math.sqrt(F.cells.length) * O.s / 2 });
      }
    }
    out.sort((p, q) => q.llr - p.llr);
    return out.slice(0, opts.keep || 8);
  }
  const modTau = (a) => { a %= TAU; return a < 0 ? a + TAU : a; };
  const angDist = (a, b) => Math.abs(Math.atan2(Math.sin(a - b), Math.cos(a - b)));

  /**
   * Sesión de verificación: acumula fragmentos y entrega la probabilidad de que el dedo sea
   * el de la cédula, la hipótesis ganadora (espejo, polaridad, rotación) y la cobertura sobre la cédula.
   */
  function createVerifier(card, opts) {
    opts = opts || {};
    const M = VERIFY_MODEL, frags = [];
    function evaluate() {
      const keys = [];
      for (const f of frags) for (const p of f.places) if (p.llr > 0) keys.push({ mirror: p.mirror, pol: p.pol, rot: p.rot });
      let best = { total: frags.length * M.floor, key: null, used: [] };
      for (const k of keys) {
        let total = 0; const used = [];
        frags.forEach((f, i) => {
          let bl = M.floor, bp = null;
          for (const p of f.places) if (p.mirror === k.mirror && p.pol === k.pol && angDist(p.rot, k.rot) < M.rotTol && p.llr > bl) { bl = p.llr; bp = p; }
          total += bl; if (bp) used.push({ i, p: bp });
        });
        if (total > best.total) best = { total, key: k, used };
      }
      // corrección por probar varias hipótesis (espejo × polaridad × rotación ≈ 2·2·(2π/rotTol))
      const nh = Math.max(1, Math.min(keys.length, 4 * Math.round(TAU / M.rotTol)));
      const logit = best.total - Math.log(nh);
      const P = 1 / (1 + Math.exp(-logit));
      // cobertura: celdas de la cédula cubiertas por fragmentos ubicados con evidencia positiva
      const C = cardIndex(card), O = C.O, cov = new Uint8Array(O.w * O.h);
      for (const u of best.used) if (u.p.llr > 0) {
        const r = u.p.radius;
        for (let gy = 0; gy < O.h; gy++) for (let gx = 0; gx < O.w; gx++) {
          const px = gx * O.s + O.s / 2, py = gy * O.s + O.s / 2;
          if (C.ok[gy * O.w + gx] && Math.hypot(px - u.p.cx, py - u.p.cy) < r) cov[gy * O.w + gx] = 1;
        }
      }
      let cc = 0; for (let k = 0; k < cov.length; k++) cc += cov[k];
      const placed = best.used.filter((u) => u.p.llr > 0).length;
      return { P: +P.toFixed(4), logit: +logit.toFixed(2), evidence: +best.total.toFixed(2), hypothesis: best.key, fragments: frags.length, placed,
        coverage: C.cells ? +(cc / C.cells).toFixed(3) : 0, covGrid: { w: O.w, h: O.h, s: O.s, data: cov },
        placements: best.used.map((u) => ({ i: u.i, cx: u.p.cx, cy: u.p.cy, rot: u.p.rot, r: u.p.radius, llr: u.p.llr, feat: u.p.feat })) };
    }
    return {
      add(frag) {
        if (!frag || !frag.orient || frag.minutiae.length < 2) { frags.push({ places: [] }); return { ...evaluate(), last: null }; }
        const places = placeFragment(card, frag, opts);
        frags.push({ places });
        return { ...evaluate(), last: places[0] || null };
      },
      evaluate,
      get count() { return frags.length; },
    };
  }

  // ───────────────────────── cotejo conjunto: fragmentos nítidos ubicados en bloque ─────────────────────────
  /**
   * Los fragmentos se registran entre sí (misma cámara, muy confiable) para conocer su posición relativa,
   * pero NO se funden en una imagen. Luego se busca una única transformación G (espejo, rotación,
   * traslación) que lleve la constelación de fragmentos sobre la huella de la cédula:
   *   - candidatos de G por el campo de orientación de toda la zona escaneada;
   *   - cada fragmento se evalúa en su pose predicha G∘Tj con un pequeño ajuste local (absorbe la
   *     deformación del dedo sin presionar) usando SUS propios puntos clave y surcos, sin mezclarlos;
   *   - cada fragmento aporta una razón de verosimilitud (LLR); la evidencia total es la suma.
   */
  // pesos calibrados (regresión logística) con cédulas de distinta calidad de impresión y dedos propios/ajenos
  const JOINT_MODEL = { b: -4.771, ori: 3.745, ncc: 1.413, nccHi: 7.109, nmin: 0.133, cap: 2.5, minFrac: 0.4 };

  function composeT(A, B) { // A∘B : primero B, luego A
    const c = A.c * B.c - A.sn * B.sn, sn = A.sn * B.c + A.c * B.sn;
    return { s: A.s * B.s, rot: A.rot + B.rot, c, sn, tx: A.c * B.tx - A.sn * B.ty + A.tx, ty: A.sn * B.tx + A.c * B.ty + A.ty };
  }

  function fragCells(t) {
    const O = t.orient, cells = [];
    for (let y = 0; y < O.h; y++) for (let x = 0; x < O.w; x++) {
      const px = x * O.s + O.s / 2, py = y * O.s + O.s / 2;
      if (inMask(t.maskSmall, px, py)) cells.push([px, py, O.data[y * O.w + x]]);
    }
    return cells;
  }
  // acuerdo de orientación de celdas (en coords del fragmento) bajo una transformación completa T
  function oriScoreT(C, cells, T) {
    const O = C.O; let a = 0, n = 0;
    for (const [x, y, th] of cells) {
      const X = T.c * x - T.sn * y + T.tx, Y = T.sn * x + T.c * y + T.ty, gx = (X / O.s) | 0, gy = (Y / O.s) | 0;
      if (X < 0 || Y < 0 || gx >= O.w || gy >= O.h) continue;
      const k = gy * O.w + gx; if (!C.ok[k]) continue;
      const t2 = 2 * (th + T.rot); a += Math.cos(t2) * C.c2[k] + Math.sin(t2) * C.s2[k]; n++;
    }
    return [n ? a / n : -1, cells.length ? n / cells.length : 0];
  }
  function nccT(card, C, t, T, step) {
    const e = t.images.enh.data, m = t.images.mask, W = card.w, H = card.h; let sab = 0, saa = 0, sbb = 0, n = 0;
    for (let y = 1; y < t.h; y += step) for (let x = 1; x < t.w; x += step) {
      const i = y * t.w + x; if (!m[i]) continue;
      const X = (T.c * x - T.sn * y + T.tx) | 0, Y = (T.sn * x + T.c * y + T.ty) | 0;
      if (X < 0 || Y < 0 || X >= W || Y >= H) continue;
      const b = C.ev[Y * W + X]; if (b !== b) continue;
      const a = e[i] - 0.5; sab += a * b; saa += a * a; sbb += b * b; n++;
    }
    return n > 40 ? sab / Math.sqrt(saa * sbb + 1e-9) : 0;
  }
  function aroundCenter(T, cx, cy, dr, dx, dy) {
    const [X, Y] = applyT(T, cx, cy), rot = T.rot + dr, c = T.s * Math.cos(rot), sn = T.s * Math.sin(rot);
    return { s: T.s, rot, c, sn, tx: X + dx - (c * cx - sn * cy), ty: Y + dy - (sn * cx + c * cy) };
  }

  // evalúa un fragmento en su pose predicha con ajuste local; devuelve rasgos y LLR
  function scoreFragmentAt(card, C, fr, P) {
    const t = fr.tpl, cx = t.w / 2, cy = t.h / 2;
    let best = { a: -2, T: P, frac: 0 };
    for (const dr of [-0.1, 0, 0.1]) for (let dy = -12; dy <= 12; dy += 4) for (let dx = -12; dx <= 12; dx += 4) {
      const T = aroundCenter(P, cx, cy, dr, dx, dy), [a, frac] = oriScoreT(C, fr.cells, T);
      if (frac >= JOINT_MODEL.minFrac && a > best.a) best = { a, T, frac };
    }
    if (best.a < -1) return { llr: 0, outside: true };
    // ajuste fino de fase de surcos por correlación
    // fase de surcos: búsqueda local (±6 px, ±4,6°) guardando el mejor calce positivo y el mejor negativo
    const bestPos = { q: -2, T: best.T }, bestNeg = { q: 2, T: best.T };
    for (const dr of [-0.08, -0.04, 0, 0.04, 0.08]) for (let dy = -6; dy <= 6; dy += 2) for (let dx = -6; dx <= 6; dx += 2) {
      const T = aroundCenter(best.T, cx, cy, dr, dx, dy), q = nccT(card, C, t, T, 4);
      if (q > bestPos.q) { bestPos.q = q; bestPos.T = T; } if (q < bestNeg.q) { bestNeg.q = q; bestNeg.T = T; }
    }
    for (const B of [bestPos, bestNeg]) {
      const T0 = B.T, sg = B === bestPos ? 1 : -1; let bq = sg * nccT(card, C, t, T0, 2);
      for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) { const T = aroundCenter(T0, cx, cy, 0, dx, dy), q = sg * nccT(card, C, t, T, 2); if (q > bq) { bq = q; B.T = T; } }
      B.q = sg * bq;
    }
    const usePos = bestPos.q >= -bestNeg.q, bT = usePos ? bestPos.T : bestNeg.T, bn = usePos ? bestPos.q : bestNeg.q;
    const nmin = pairUp(t.minutiae, card.minutiae, bT, 12, 0.45).length;
    const feat = { ori: +best.a.toFixed(3), ncc: +Math.abs(bn).toFixed(3), pol: bn >= 0 ? 1 : -1, nmin, frac: +best.frac.toFixed(2) };
    // correlación alta de fase de surcos es muy rara por azar: término extra sobre 0,35
    const M = JOINT_MODEL, zOf = (nc) => { const z = M.b + M.ori * Math.max(0, feat.ori) + M.ncc * nc + M.nccHi * Math.max(0, nc - 0.35) + M.nmin * Math.min(8, nmin); return +Math.max(-M.cap, Math.min(M.cap, z)).toFixed(3); };
    // la polaridad debe ser la misma en todos los fragmentos: se guarda el aporte para cada signo
    const llrPos = zOf(Math.max(0, bestPos.q)), llrNeg = zOf(Math.max(0, -bestNeg.q));
    return { llr: Math.max(llrPos, llrNeg), llrPos, llrNeg, feat, T: bT };
  }

  /**
   * frags: [{ tpl, T }] con T = pose del fragmento en el marco común del escaneo (de createScan).
   * Devuelve la mejor hipótesis con evidencia total, probabilidad y aporte de cada fragmento.
   */
  // Divide cada fragmento en teselas (≈ 12 crestas) con su pose exacta: cada tesela se ajusta por su
  // cuenta en la cédula, lo que absorbe la deformación del dedo sin presionar.
  function tileFragments(frags, size) {
    const out = [];
    for (const f of frags) {
      const t = f.tpl, O = t.orient, M = t.maskSmall;
      for (let y0 = 0; y0 < t.h; y0 += size) for (let x0 = 0; x0 < t.w; x0 += size) {
        const w = Math.min(size, t.w - x0), h = Math.min(size, t.h - y0); if (w < size * 0.6 || h < size * 0.6) continue;
        const mask = new Uint8Array(w * h), enh = new Float32Array(w * h); let n = 0;
        for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) { const i = (y0 + y) * t.w + x0 + x; mask[y * w + x] = t.images.mask[i]; enh[y * w + x] = t.images.enh.data[i]; n += t.images.mask[i]; }
        if (n < w * h * 0.45) continue;
        const ox = x0 / O.s | 0, oy = y0 / O.s | 0, ow = Math.ceil(w / O.s), oh = Math.ceil(h / O.s), od = new Float32Array(ow * oh);
        for (let y = 0; y < oh; y++) for (let x = 0; x < ow; x++) od[y * ow + x] = O.data[Math.min(O.h - 1, oy + y) * O.w + Math.min(O.w - 1, ox + x)];
        const mx0 = x0 / M.s | 0, my0 = y0 / M.s | 0, mw = Math.ceil(w / M.s), mh = Math.ceil(h / M.s), md = new Uint8Array(mw * mh);
        for (let y = 0; y < mh; y++) for (let x = 0; x < mw; x++) md[y * mw + x] = M.data[Math.min(M.h - 1, my0 + y) * M.w + Math.min(M.w - 1, mx0 + x)];
        const tile = { w, h, images: { enh: Img(w, h, enh), mask }, orient: { w: ow, h: oh, s: O.s, data: od }, maskSmall: { w: mw, h: mh, s: M.s, data: md },
          minutiae: t.minutiae.filter((m) => m.x >= x0 && m.y >= y0 && m.x < x0 + w && m.y < y0 + h).map((m) => ({ ...m, x: m.x - x0, y: m.y - y0 })) };
        out.push({ tpl: tile, T: composeT(f.T, makeT(1, 0, x0, y0)), parent: f });
      }
    }
    return out;
  }

  function jointVerify(card, frags, opts) {
    opts = opts || {};
    if (!frags.length) return null;
    if (opts.tile) frags = tileFragments(frags, opts.tile);
    if (!frags.length) return null;
    frags.forEach((f) => { if (!f.cells) f.cells = fragCells(f.tpl); });
    const variants = [{ mirror: false, card }, { mirror: true, card: card._mirror || (card._mirror = mirrorTemplate(card)) }];
    // constelación: celdas de orientación de todos los fragmentos en el marco común (sin fundir imágenes)
    const cons = [];
    for (const f of frags) for (const [x, y, th] of f.cells) { const [X, Y] = applyT(f.T, x, y); cons.push([X, Y, th + f.T.rot]); }
    let mx = 0, my = 0; for (const c of cons) { mx += c[0]; my += c[1]; } mx /= cons.length; my /= cons.length;
    const stepC = Math.max(1, Math.floor(cons.length / 260)), coarse = cons.filter((_, i) => i % stepC === 0).map(([x, y, th]) => [x - mx, y - my, th]);
    const results = [];
    for (const V of variants) {
      const C = cardIndex(V.card), O = C.O, peaks = [];
      // escala: el dedo presionado (cédula) y sin presionar (foto) no tienen exactamente el mismo espaciado
      for (const sc0 of opts.scales || [1]) {
        const cs = coarse.map(([x, y, th]) => [x * sc0, y * sc0, th]);
        // rango de rotación: completo por defecto, o ±rotRange (la persona suele tener el dedo y la cédula en posición similar)
        const rotList = opts.rotRange ? Array.from({ length: Math.round((2 * opts.rotRange) / 0.1745) + 1 }, (_, i) => -opts.rotRange + i * 0.1745) : Array.from({ length: 36 }, (_, i) => (i / 36) * TAU);
        for (const rot of rotList) {
          for (let gy = 0; gy < O.h; gy++) for (let gx = 0; gx < O.w; gx++) {
            if (!C.ok[gy * O.w + gx]) continue;
            const tx = gx * O.s + O.s / 2, ty = gy * O.s + O.s / 2, [a, fr] = oriScore(C, cs, rot, tx, ty);
            if (fr < 0.35) continue;
            const sc = a * Math.pow(fr, 0.35);
            if (peaks.length < 8 || sc > peaks[peaks.length - 1].sc) {
              const dup = peaks.findIndex((p) => Math.hypot(p.tx - tx, p.ty - ty) < 24 && angDist(p.rot, rot) < 0.35 && Math.abs(p.s - sc0) < 0.05);
              if (dup >= 0) { if (sc > peaks[dup].sc) peaks[dup] = { sc, rot, tx, ty, s: sc0 }; } else peaks.push({ sc, rot, tx, ty, s: sc0 });
              peaks.sort((p, q) => q.sc - p.sc); if (peaks.length > 8) peaks.pop();
            }
          }
        }
      }
      for (const pk of peaks.slice(0, opts.peaks || 5)) {
        const cr = pk.s * Math.cos(pk.rot), sr = pk.s * Math.sin(pk.rot);
        const G = makeT(pk.s, pk.rot, pk.tx - (cr * mx - sr * my), pk.ty - (sr * mx + cr * my));
        const per = frags.map((f) => scoreFragmentAt(V.card, C, f, composeT(G, f.T)));
        const inside = per.filter((p) => !p.outside);
        for (const pol of [1, -1]) {
          const k = pol > 0 ? 'llrPos' : 'llrNeg', evidence = inside.reduce((s, p) => s + p[k], 0);
          const perPol = per.map((p) => (p.outside ? p : { ...p, llr: p[k] }));
          results.push({ mirror: V.mirror, pol, G, coarse: +pk.sc.toFixed(3), evidence: +evidence.toFixed(2), per: perPol, inside: inside.length,
            positive: inside.filter((p) => p[k] > 0).length, card: V.card });
        }
      }
    }
    results.sort((a, b) => b.evidence - a.evidence);
    if (!results.length) return { P: 0, logit: -9, evidence: 0, mirror: false, rotationDeg: 0, fragments: frags.length, inside: 0, positive: 0, coverage: 0, covGrid: null, per: [], alternatives: [] };
    const best = results[0];
    const logit = best.evidence - Math.log(results.length);   // corrección por hipótesis probadas
    const P = 1 / (1 + Math.exp(-logit));
    // cobertura sobre la huella de la cédula (celdas tocadas por fragmentos con aporte positivo)
    const C = cardIndex(best.card), O = C.O, cov = new Uint8Array(O.w * O.h);
    best.per.forEach((p, j) => {
      if (p.outside || p.llr <= 0) return;
      for (const [x, y] of frags[j].cells) { const X = p.T.c * x - p.T.sn * y + p.T.tx, Y = p.T.sn * x + p.T.c * y + p.T.ty, gx = (X / O.s) | 0, gy = (Y / O.s) | 0;
        if (gx >= 0 && gy >= 0 && gx < O.w && gy < O.h && C.ok[gy * O.w + gx]) cov[gy * O.w + gx] = 1; }
    });
    let cc = 0; for (const v of cov) cc += v;
    return { P: +P.toFixed(4), logit: +logit.toFixed(2), evidence: best.evidence, mirror: best.mirror, polarity: best.pol, rotationDeg: +((best.G.rot * 180) / PI).toFixed(1),
      fragments: frags.length, inside: best.inside, positive: best.positive, coverage: C.cells ? +(cc / C.cells).toFixed(3) : 0,
      covGrid: { w: O.w, h: O.h, s: O.s, data: cov },
      per: best.per.map((p) => ({ llr: p.llr, outside: !!p.outside, feat: p.feat, T: p.T ? { c: p.T.c, sn: p.T.sn, tx: p.T.tx, ty: p.T.ty, rot: p.T.rot } : null })),
      alternatives: results.slice(0, 6).map((r) => ({ mirror: r.mirror, evidence: r.evidence, rotationDeg: +((r.G.rot * 180) / PI).toFixed(1), positive: r.positive, inside: r.inside })) };
  }

  /** Plantilla reflejada horizontalmente (minucias, máscaras, orientación e imágenes). */
  function mirrorTemplate(t) {
    const W = t.w, flipArr = (a, w, h) => { const o = new a.constructor(a.length); for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) o[y * w + x] = a[y * w + w - 1 - x]; return o; };
    const ms = t.maskSmall, O = t.orient, im = t.images || {};
    const { _vidx, _mirror, ...base } = t;
    const out = { ...base, mirrored: !t.mirrored,
      minutiae: t.minutiae.map((m) => ({ ...m, x: W - 1 - m.x, t: modPi(PI - m.t) })),
      singular: (t.singular || []).map((s) => ({ ...s, x: W - 1 - s.x })),
      maskSmall: { ...ms, data: flipArr(ms.data, ms.w, ms.h) },
      orient: O ? { ...O, data: flipArr(O.data, O.w, O.h).map((v) => modPi(PI - v)) } : O,
      images: {} };
    for (const k of Object.keys(im)) { const v = im[k]; out.images[k] = v && v.data ? Img(v.w, v.h, flipArr(v.data, v.w, v.h)) : v && v.length === t.w * t.h ? flipArr(v, t.w, t.h) : v; }
    return out;
  }

  function exportTemplate(t) {
    return { version: t.version, w: t.w, h: t.h, periodSrc: t.periodSrc, quality: t.quality, pattern: t.pattern,
      minutiae: t.minutiae.map((m) => ({ x: +m.x.toFixed(1), y: +m.y.toFixed(1), t: +m.t.toFixed(3), type: m.type })),
      singular: t.singular.map((s) => ({ type: s.type, x: +s.x.toFixed(1), y: +s.y.toFixed(1) })) };
  }

  const API = { version: '1.6.0', createScan, createVerifier, tileFragments, locatePrintBlob, cropPrint, placeFragment, VERIFY_MODEL, jointVerify, JOINT_MODEL, TARGET_PERIOD, fromRGBA, resize, crop, flipH, invert, gauss, localNormalize, ridgeFilter,
    orientationField, locateFingerprint, analyze, mirrorTemplate, assessFrame, assessDocument, glareIn, motionBetween, match, exportTemplate, _internal: { periodAt, descriptors, descSim, thin, prune } };
  if (typeof module !== 'undefined' && module.exports) module.exports = API; else root.FPEngine = API;
})(typeof self !== 'undefined' ? self : this);

