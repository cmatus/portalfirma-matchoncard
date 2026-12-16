/*
 * SigEngine — cotejo de firma manuscrita (JS puro, sin dependencias).
 *
 * Problema: la firma de referencia está impresa en la cédula (imagen estática, trazo fino, fondo
 * con líneas de seguridad) y la firma de prueba se dibuja con el dedo en la pantalla (trazo grueso,
 * menos control, otro tamaño y proporción). Comparar píxeles no sirve. El motor compara lo que
 * una persona conserva aunque cambie el instrumento:
 *
 *   1. Canonización: ambas firmas se recortan a su tinta, se endereza la línea base, se llevan a
 *      64 px de alto y se esqueletizan; luego se redibujan con un grosor único. Así desaparecen
 *      el grosor del trazo, el tamaño y la resolución.
 *   2. Rasgos (cada uno con tolerancia pensada para la firma con dedo):
 *        · forma global      proporción ancho/alto (tolerancia amplia)
 *        · perfil superior e inferior (envolventes) comparados con DTW (tolera estiramientos)
 *        · proyección vertical de tinta (ritmo de letras/trazos) con DTW
 *        · histograma de direcciones del trazo (estilo, inclinación)
 *        · distribución de tinta en una grilla 3×9 (dónde está el peso de la firma)
 *        · inclinación dominante (slant)
 *        · correspondencia de trazos: distancia de chaflán simétrica y truncada tras buscar la
 *          mejor deformación afín (escala X, cizalle, rotación, desplazamiento)
 *   3. Puntaje 0–100 ponderado. Con varias repeticiones se mide además la consistencia propia
 *      (cuánto se parece la persona a sí misma) y se juzga la referencia contra esa variabilidad.
 *
 * Imagen binaria: { w, h, data: Uint8Array } con 1 = tinta.
 */
(function (root) {
  'use strict';
  const CH = 64;                 // alto canónico
  const clamp = (v, a, b) => (v < a ? a : v > b ? b : v);
  const Bin = (w, h, data) => ({ w, h, data: data || new Uint8Array(w * h) });

  // ───────── utilidades ─────────
  function boxBlur(src, w, h, r) {
    const tmp = new Float32Array(w * h), out = new Float32Array(w * h), n = 2 * r + 1;
    for (let y = 0; y < h; y++) { let a = 0; const o = y * w;
      for (let x = -r; x <= r; x++) a += src[o + clamp(x, 0, w - 1)];
      for (let x = 0; x < w; x++) { tmp[o + x] = a / n; a += src[o + Math.min(x + r + 1, w - 1)] - src[o + Math.max(x - r, 0)]; } }
    for (let x = 0; x < w; x++) { let a = 0;
      for (let y = -r; y <= r; y++) a += tmp[clamp(y, 0, h - 1) * w + x];
      for (let y = 0; y < h; y++) { out[y * w + x] = a / n; a += tmp[Math.min(y + r + 1, h - 1) * w + x] - tmp[Math.max(y - r, 0) * w + x]; } }
    return out;
  }
  const blur3 = (s, w, h, r) => boxBlur(boxBlur(boxBlur(s, w, h, r), w, h, r), w, h, r);

  function components(bin) {
    const { w, h, data } = bin, lab = new Int32Array(w * h), comps = [], st = new Int32Array(w * h);
    let id = 0;
    for (let i = 0; i < w * h; i++) {
      if (!data[i] || lab[i]) continue;
      id++; let sp = 0, n = 0, x0 = w, y0 = h, x1 = 0, y1 = 0; st[sp++] = i; lab[i] = id;
      while (sp) { const p = st[--sp], x = p % w, y = (p / w) | 0; n++;
        if (x < x0) x0 = x; if (x > x1) x1 = x; if (y < y0) y0 = y; if (y > y1) y1 = y;
        for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) { const xx = x + dx, yy = y + dy;
          if (xx < 0 || yy < 0 || xx >= w || yy >= h) continue; const q = yy * w + xx; if (data[q] && !lab[q]) { lab[q] = id; st[sp++] = q; } } }
      comps.push({ id, n, x0, y0, x1, y1 });
    }
    return { lab, comps };
  }

  // Otsu sobre valores 0..1
  function otsu(vals) {
    const H = new Float64Array(256); let n = 0;
    for (const v of vals) { H[clamp(Math.round(v * 255), 0, 255)]++; n++; }
    let sum = 0; for (let i = 0; i < 256; i++) sum += i * H[i];
    let sB = 0, wB = 0, best = 0, thr = 128;
    for (let i = 0; i < 256; i++) { wB += H[i]; if (!wB) continue; const wF = n - wB; if (!wF) break; sB += i * H[i];
      const mB = sB / wB, mF = (sum - sB) / wF, v = wB * wF * (mB - mF) * (mB - mF); if (v > best) { best = v; thr = i; } }
    return thr / 255;
  }

  // ───────── 1a. referencia: firma impresa en la cédula ─────────
  // min/max en ventana cuadrada (separable): base de la morfología
  function rankFilter(src, w, h, r, isMax) {
    const tmp = new Float32Array(w * h), out = new Float32Array(w * h), f = isMax ? Math.max : Math.min;
    for (let y = 0; y < h; y++) { const o = y * w; for (let x = 0; x < w; x++) { let m = src[o + x]; for (let k = Math.max(0, x - r); k <= Math.min(w - 1, x + r); k++) m = f(m, src[o + k]); tmp[o + x] = m; } }
    for (let x = 0; x < w; x++) for (let y = 0; y < h; y++) { let m = tmp[y * w + x]; for (let k = Math.max(0, y - r); k <= Math.min(h - 1, y + r); k++) m = f(m, tmp[k * w + x]); out[y * w + x] = m; }
    return out;
  }
  /**
   * rgba: Uint8ClampedArray del recorte (w×h). Devuelve { bin, strokeW, inkRatio, quality }.
   * La firma de la cédula es una línea FINA y OSCURA sobre un fondo con dibujos (montañas, guilloches)
   * que son manchas anchas y suaves. Se usa un "sombrero de copa negro" morfológico: el cierre
   * (máximo y luego mínimo en una ventana de ~3 grosores de trazo) rellena solo las líneas finas; la
   * diferencia con la imagen deja las líneas y borra las manchas. Canal "valor" (máx. R,G,B): la tinta
   * negra es oscura en los tres canales. Se descartan píxeles con color marcado (textos azules impresos).
   * Umbral con histéresis: los tramos débiles se conservan si tocan tramos fuertes (evita cortes).
   */
  function extractReference(rgba, w, h, opts) {
    opts = opts || {};
    const n = w * h, v = new Float32Array(n), chroma = new Float32Array(n);
    for (let i = 0, j = 0; i < n; i++, j += 4) { const mx = Math.max(rgba[j], rgba[j + 1], rgba[j + 2]), mn = Math.min(rgba[j], rgba[j + 1], rgba[j + 2]); v[i] = mx / 255; chroma[i] = (mx - mn) / 255; }
    const r = opts.radius || clamp(Math.round(Math.min(h, w / 3) / 45), 3, 9);
    const clo = rankFilter(rankFilter(v, w, h, r, true), w, h, r, false), th = new Float32Array(n);
    for (let i = 0; i < n; i++) th[i] = Math.max(0, clo[i] - v[i]);
    const ts = blur3(th, w, h, 1);
    const pos = []; for (let i = 0; i < n; i += 2) if (ts[i] > 0.03) pos.push(ts[i]);
    let thr = pos.length > 50 ? otsu(pos) : 0.12; thr = clamp(thr, 0.07, 0.35);
    const weak = Bin(w, h), strong = new Uint8Array(n);
    for (let i = 0; i < n; i++) { const colored = chroma[i] > 0.24 && chroma[i] > 0.45 * v[i]; if (colored) continue; if (ts[i] > thr * 0.6) weak.data[i] = 1; if (ts[i] > thr) strong[i] = 1; }
    const { lab, comps } = components(weak), keep = new Uint8Array(comps.length + 1);
    for (let i = 0; i < n; i++) if (strong[i] && weak.data[i]) keep[lab[i]] = 1;
    const bin = Bin(w, h); for (let i = 0; i < n; i++) if (weak.data[i] && keep[lab[i]]) bin.data[i] = 1;
    const textTop = opts.keepText ? 0 : stripTextBand(bin);
    cleanBinary(bin, { touchBorder: !opts.keepBorder });
    let ink = 0; for (const b of bin.data) ink += b;
    const sk = thin(bin), skl = sk.data.reduce((a, b) => a + b, 0);
    const strokeW = skl ? ink / skl : 0;
    const inkRatio = ink / n;
    // calidad: trazo suficiente pero no un bloque; trazo no demasiado grueso respecto del alto
    const q = clamp(skl / (0.9 * h), 0, 1) * (inkRatio > 0.002 && inkRatio < 0.35 ? 1 : 0.3) * (strokeW < h / 6 ? 1 : 0.5);
    return { bin, strokeW: +strokeW.toFixed(2), inkRatio: +inkRatio.toFixed(4), quality: Math.round(100 * q), threshold: +thr.toFixed(3), radius: r, textTop };
  }


  /**
   * Borra un renglón de texto impreso pegado arriba (p. ej. «FIRMA DEL TITULAR»): franja baja de tinta
   * repartida a lo ancho, seguida de filas casi vacías antes de los trazos de la firma.
   */
  function stripTextBand(bin) {
    const { w, h, data } = bin, P = new Float32Array(h), X0 = new Int32Array(h).fill(w), X1 = new Int32Array(h).fill(-1);
    for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) if (data[y * w + x]) { P[y]++; if (x < X0[y]) X0[y] = x; if (x > X1[y]) X1[y] = x; }
    const lim = Math.round(h * 0.3);
    let y = 0; while (y < lim && P[y] === 0) y++;
    const b0 = y; let sum = 0, x0 = w, x1 = -1, peak = 0;
    // la franja termina cuando la tinta por fila cae bajo ¼ de su máximo
    while (y < lim && P[y] > 0 && !(y - b0 >= 2 && P[y] < peak * 0.25)) { sum += P[y]; peak = Math.max(peak, P[y]); x0 = Math.min(x0, X0[y]); x1 = Math.max(x1, X1[y]); y++; }
    const b1 = y - 1, bh = b1 - b0 + 1; if (bh <= 0 || bh > h * 0.14 || x1 - x0 < w * 0.18) return 0;
    const mean = sum / bh; let gap = 0;
    while (y < h && P[y] < Math.max(mean * 0.15, peak * 0.2)) { gap++; y++; }
    if (gap < Math.max(2, h * 0.015)) return 0;
    // textura de texto: muchas letras = muchos tramos de tinta por fila (una rúbrica tiene 1 o 2)
    let runs = 0; for (let yy = b0; yy <= b1; yy++) { let prev = 0; for (let x = 0; x < w; x++) { const v = data[yy * w + x]; if (v && !prev) runs++; prev = v; } }
    if (runs / bh < 5) return 0;
    for (let yy = 0; yy <= b1 + 1 && yy < h; yy++) for (let x = 0; x < w; x++) data[yy * w + x] = 0;
    return b1 + 2;
  }

  function cleanBinary(bin, opt) {
    const { w, h } = bin, { lab, comps } = components(bin);
    if (!comps.length) return bin;
    const big = Math.max(...comps.map((c) => c.n)), keep = new Uint8Array(comps.length + 1);
    for (const c of comps) {
      let ok = c.n >= Math.max(6, big * 0.02);
      const bw = c.x1 - c.x0 + 1, bh = c.y1 - c.y0 + 1;
      // líneas rectas largas (bordes, renglones impresos): muy delgadas y alargadas
      if (ok && (bw > w * 0.85 && bh < h * 0.04 || bh > h * 0.85 && bw < w * 0.015)) ok = false;
      // manchas que tocan el borde y son pequeñas: restos de texto vecino
      if (ok && opt && opt.touchBorder && (c.x0 === 0 || c.y0 === 0 || c.x1 === w - 1 || c.y1 === h - 1) && c.n < big * 0.25) ok = false;
      keep[c.id] = ok ? 1 : 0;
    }
    for (let i = 0; i < w * h; i++) if (bin.data[i] && !keep[lab[i]]) bin.data[i] = 0;
    return bin;
  }

  // ───────── 1b. prueba: firma dibujada (trazos con tiempo) ─────────
  /** strokes: [[{x,y,t,p}]] en px de pantalla. Devuelve imagen binaria rasterizada. */
  function rasterStrokes(strokes, lineW) {
    let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
    for (const s of strokes) for (const p of s) { x0 = Math.min(x0, p.x); y0 = Math.min(y0, p.y); x1 = Math.max(x1, p.x); y1 = Math.max(y1, p.y); }
    if (!isFinite(x0)) return Bin(1, 1);
    const hh = Math.max(1, y1 - y0), k = 160 / hh, lw = lineW || 3, pad = lw + 2;
    const w = Math.max(8, Math.round((x1 - x0) * k) + 2 * pad), h = Math.round(hh * k) + 2 * pad, b = Bin(w, h), r = lw / 2;
    const dot = (cx, cy) => { for (let y = Math.floor(cy - r); y <= Math.ceil(cy + r); y++) for (let x = Math.floor(cx - r); x <= Math.ceil(cx + r); x++)
      if (x >= 0 && y >= 0 && x < w && y < h && (x - cx) ** 2 + (y - cy) ** 2 <= r * r) b.data[y * w + x] = 1; };
    for (const s of strokes) {
      const P = s.map((p) => [(p.x - x0) * k + pad, (p.y - y0) * k + pad]);
      if (P.length === 1) dot(P[0][0], P[0][1]);
      for (let i = 1; i < P.length; i++) { const [ax, ay] = P[i - 1], [bx, by] = P[i], L = Math.hypot(bx - ax, by - ay), n = Math.max(1, Math.ceil(L / 0.7));
        for (let j = 0; j <= n; j++) dot(ax + (bx - ax) * j / n, ay + (by - ay) * j / n); }
    }
    return b;
  }

  // Dinámica del trazo (solo firma dibujada): queda como evidencia y para consistencia entre repeticiones.
  function dynamics(strokes) {
    const all = strokes.flat(); if (all.length < 2) return null;
    const t0 = all[0].t, t1 = all[all.length - 1].t; let len = 0, pen = 0, press = 0, np = 0;
    for (const s of strokes) { for (let i = 1; i < s.length; i++) { len += Math.hypot(s[i].x - s[i - 1].x, s[i].y - s[i - 1].y); pen += s[i].t - s[i - 1].t; }
      for (const p of s) if (p.p > 0 && p.p !== 0.5) { press += p.p; np++; } }
    let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity; for (const p of all) { x0 = Math.min(x0, p.x); x1 = Math.max(x1, p.x); y0 = Math.min(y0, p.y); y1 = Math.max(y1, p.y); }
    const hgt = Math.max(1, y1 - y0);
    return { strokes: strokes.length, points: all.length, durationMs: Math.round(t1 - t0), penDownMs: Math.round(pen),
      lengthPx: Math.round(len), speed: +(len / hgt / Math.max(0.05, pen / 1000)).toFixed(2), // alturas por segundo
      widthPx: Math.round(x1 - x0), heightPx: Math.round(hgt), pressure: np ? +(press / np).toFixed(3) : null };
  }

  // ───────── 2. canonización ─────────
  function inkBox(bin) {
    const { w, h, data } = bin, xs = [], ys = [];
    for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) if (data[y * w + x]) { xs.push(x); ys.push(y); }
    if (xs.length < 10) return null;
    xs.sort((a, b) => a - b); ys.sort((a, b) => a - b);
    const q = (a, f) => a[Math.min(a.length - 1, Math.max(0, Math.floor(a.length * f)))];
    return { x0: q(xs, 0.005), x1: q(xs, 0.995), y0: q(ys, 0.005), y1: q(ys, 0.995), n: xs.length };
  }
  // ángulo de la línea base por momentos de segundo orden (solo si es claro y moderado)
  function baseAngle(bin) {
    const { w, h, data } = bin; let n = 0, mx = 0, my = 0;
    for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) if (data[y * w + x]) { n++; mx += x; my += y; }
    if (!n) return 0; mx /= n; my /= n; let sxx = 0, syy = 0, sxy = 0;
    for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) if (data[y * w + x]) { const dx = x - mx, dy = y - my; sxx += dx * dx; syy += dy * dy; sxy += dx * dy; }
    const a = 0.5 * Math.atan2(2 * sxy, sxx - syy), ecc = (sxx + syy) ? Math.hypot(sxx - syy, 2 * sxy) / (sxx + syy) : 0;
    return ecc > 0.5 && Math.abs(a) < 0.35 ? a : 0;
  }
  function warp(bin, M, W, H) { // M: destino → origen [a,b,c,d,e,f]: sx=a*x+b*y+c, sy=d*x+e*y+f
    const out = Bin(W, H), { w, h, data } = bin;
    for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
      const sx = Math.round(M[0] * x + M[1] * y + M[2]), sy = Math.round(M[3] * x + M[4] * y + M[5]);
      if (sx >= 0 && sy >= 0 && sx < w && sy < h && data[sy * w + sx]) out.data[y * W + x] = 1;
    }
    return out;
  }
  // reduce con "cualquier tinta" (conserva trazos finos)
  function downsampleAny(bin, W, H, box) {
    const out = Bin(W, H), bw = box.x1 - box.x0 + 1, bh = box.y1 - box.y0 + 1, { w, data } = bin;
    for (let y = box.y0; y <= box.y1; y++) for (let x = box.x0; x <= box.x1; x++) if (data[y * w + x]) {
      const X = Math.min(W - 1, Math.floor((x - box.x0) * W / bw)), Y = Math.min(H - 1, Math.floor((y - box.y0) * H / bh)); out.data[Y * W + X] = 1; }
    return out;
  }
  function dilate(bin, r) {
    const { w, h, data } = bin, out = Bin(w, h);
    for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) if (data[y * w + x])
      for (let dy = -r; dy <= r; dy++) for (let dx = -r; dx <= r; dx++) { const X = x + dx, Y = y + dy; if (X >= 0 && Y >= 0 && X < w && Y < h && dx * dx + dy * dy <= r * r + r) out.data[Y * w + X] = 1; }
    return out;
  }
  // Zhang–Suen
  function thin(bin) {
    const { w, h } = bin, im = Uint8Array.from(bin.data);
    for (let x = 0; x < w; x++) { im[x] = 0; im[(h - 1) * w + x] = 0; } for (let y = 0; y < h; y++) { im[y * w] = 0; im[y * w + w - 1] = 0; }
    let ch = true; const del = [];
    while (ch) { ch = false;
      for (let pass = 0; pass < 2; pass++) { del.length = 0;
        for (let y = 1; y < h - 1; y++) for (let x = 1; x < w - 1; x++) { const i = y * w + x; if (!im[i]) continue;
          const p2 = im[i - w], p3 = im[i - w + 1], p4 = im[i + 1], p5 = im[i + w + 1], p6 = im[i + w], p7 = im[i + w - 1], p8 = im[i - 1], p9 = im[i - w - 1];
          const B = p2 + p3 + p4 + p5 + p6 + p7 + p8 + p9; if (B < 2 || B > 6) continue;
          const A = (!p2 && p3) + (!p3 && p4) + (!p4 && p5) + (!p5 && p6) + (!p6 && p7) + (!p7 && p8) + (!p8 && p9) + (!p9 && p2); if (A !== 1) continue;
          if (pass === 0 ? (p2 * p4 * p6 || p4 * p6 * p8) : (p2 * p4 * p8 || p2 * p6 * p8)) continue; del.push(i); }
        if (del.length) { ch = true; for (const i of del) im[i] = 0; } } }
    return Bin(w, h, im);
  }

  /** Lleva una firma binaria a su forma canónica y calcula sus rasgos. */
  function describe(bin0) {
    let bin = bin0;
    const a = baseAngle(bin);
    if (Math.abs(a) > 0.03) { // enderezar
      const { w, h } = bin, c = Math.cos(a), s = Math.sin(a), cx = w / 2, cy = h / 2;
      bin = warp(bin, [c, -s, cx - c * cx + s * cy, s, c, cy - s * cx - c * cy], w, h);
    }
    const box = inkBox(bin); if (!box) throw new Error('No hay trazo suficiente en la firma.');
    const bw = box.x1 - box.x0 + 1, bh = Math.max(1, box.y1 - box.y0 + 1), aspect = bw / bh;
    const W = Math.round(clamp(CH * aspect, 24, 6 * CH));
    // antes de reducir, un trazo grueso se adelgaza para no rellenar ojos de letras
    const sk0 = thin(bin), small = downsampleAny(sk0, W, CH, box);
    const skel = thin(dilate(small, 1));                       // esqueleto limpio a escala canónica
    const canon = dilate(skel, 1);                             // grosor único
    return { aspect: +aspect.toFixed(3), angle: +a.toFixed(3), w: W, h: CH, skel, canon, feat: features(skel, canon) };
  }

  // ───────── 3. rasgos ─────────
  function resample(arr, n) {
    const out = new Float32Array(n), m = arr.length;
    for (let i = 0; i < n; i++) { const f = (i + 0.5) * m / n - 0.5, a = clamp(Math.floor(f), 0, m - 1), b = Math.min(m - 1, a + 1), t = clamp(f - a, 0, 1); out[i] = arr[a] * (1 - t) + arr[b] * t; }
    return out;
  }
  function features(skel, canon) {
    const { w, h, data } = skel;
    // perfiles
    const colInk = new Float32Array(w), top = new Float32Array(w), bot = new Float32Array(w), has = new Uint8Array(w);
    for (let x = 0; x < w; x++) { let t = -1, b = -1, c = 0; for (let y = 0; y < h; y++) if (data[y * w + x]) { c++; if (t < 0) t = y; b = y; }
      colInk[x] = c; if (t >= 0) { top[x] = t / h; bot[x] = b / h; has[x] = 1; } }
    // rellenar columnas sin tinta interpolando
    const fill = (arr) => { let last = -1; for (let x = 0; x < w; x++) if (has[x]) { if (last < 0) for (let k = 0; k < x; k++) arr[k] = arr[x]; else for (let k = last + 1; k < x; k++) arr[k] = arr[last] + (arr[x] - arr[last]) * (k - last) / (x - last); last = x; }
      if (last >= 0) for (let k = last + 1; k < w; k++) arr[k] = arr[last]; };
    fill(top); fill(bot);
    const cb = boxBlur(colInk, w, 1, 2);
    const N = 64, proj = resample(cb, N), up = resample(top, N), lo = resample(bot, N);
    const pm = Math.max(...proj) || 1; for (let i = 0; i < N; i++) proj[i] /= pm;
    const rowInk = new Float32Array(h); for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) rowInk[y] += data[y * w + x];
    const rs = rowInk.reduce((a, b) => a + b, 0) || 1; const vproj = resample(boxBlur(rowInk, h, 1, 2), 16).map((v) => v * 16 / rs);
    // grilla 3×9
    const GR = 3, GC = 9, grid = new Float32Array(GR * GC); let tot = 0;
    for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) if (data[y * w + x]) { grid[Math.min(GR - 1, (y * GR / h) | 0) * GC + Math.min(GC - 1, (x * GC / w) | 0)]++; tot++; }
    for (let i = 0; i < grid.length; i++) grid[i] /= tot || 1;
    // direcciones: gradiente del trazo canónico suavizado, 16 intervalos en [0, π)
    const f = new Float32Array(w * h); for (let i = 0; i < w * h; i++) f[i] = canon.data[i];
    const g = blur3(f, w, h, 1), dir = new Float32Array(16);
    for (let y = 1; y < h - 1; y++) for (let x = 1; x < w - 1; x++) { const i = y * w + x, gx = g[i + 1] - g[i - 1], gy = g[i + w] - g[i - w], m = Math.hypot(gx, gy); if (m < 0.05) continue;
      let th = Math.atan2(gy, gx) + Math.PI / 2; th = ((th % Math.PI) + Math.PI) % Math.PI; const bf = th / Math.PI * 16, b0 = Math.floor(bf) % 16, t = bf - Math.floor(bf); dir[b0] += m * (1 - t); dir[(b0 + 1) % 16] += m * t; }
    const ds = dir.reduce((a, b) => a + b, 0) || 1; for (let i = 0; i < 16; i++) dir[i] /= ds;
    // inclinación dominante entre 45° y 135° (trazos casi verticales); 90° = vertical
    let sx = 0, sy = 0; for (let i = 0; i < 16; i++) { const th = (i + 0.5) * Math.PI / 16; if (th < Math.PI / 4 || th > 3 * Math.PI / 4) continue; sx += dir[i] * Math.cos(th); sy += dir[i] * Math.sin(th); }
    const slant = +(Math.atan2(sy, sx) * 180 / Math.PI).toFixed(1);
    // topología del esqueleto
    let ends = 0, junc = 0, len = 0;
    for (let y = 1; y < h - 1; y++) for (let x = 1; x < w - 1; x++) { const i = y * w + x; if (!data[i]) continue; len++;
      let n = 0; for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) if ((dx || dy) && data[i + dy * w + dx]) n++;
      if (n === 1) ends++; else if (n >= 3) junc++; }
    const pts = []; for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) if (data[y * w + x]) pts.push(x, y);
    return { proj, up, lo, vproj, grid, dir, slant, ends, junc, len, density: +(len / w).toFixed(3), pts: Int16Array.from(pts), dt: distanceTransform(skel) };
  }

  // transformada de distancia (chaflán 3-4) con margen, en px
  function distanceTransform(bin) {
    const { w, h, data } = bin, P = 24, W = w + 2 * P, H = h + 2 * P, INF = 1e9, d = new Float32Array(W * H).fill(INF);
    for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) if (data[y * w + x]) d[(y + P) * W + x + P] = 0;
    for (let y = 1; y < H; y++) for (let x = 1; x < W - 1; x++) { const i = y * W + x; d[i] = Math.min(d[i], d[i - 1] + 3, d[i - W] + 3, d[i - W - 1] + 4, d[i - W + 1] + 4); }
    for (let y = H - 2; y >= 0; y--) for (let x = W - 2; x >= 1; x--) { const i = y * W + x; d[i] = Math.min(d[i], d[i + 1] + 3, d[i + W] + 3, d[i + W + 1] + 4, d[i + W - 1] + 4); }
    for (let i = 0; i < d.length; i++) d[i] /= 3;
    return { W, H, P, d };
  }

  // ───────── 4. comparación ─────────
  function dtw(a, b, band) {
    const n = a.length, m = b.length, B = Math.max(2, Math.round(band * n)), D = new Float32Array((n + 1) * (m + 1)).fill(Infinity), L = new Int16Array((n + 1) * (m + 1));
    D[0] = 0;
    for (let i = 1; i <= n; i++) for (let j = Math.max(1, i - B); j <= Math.min(m, i + B); j++) {
      const c = Math.abs(a[i - 1] - b[j - 1]), k = i * (m + 1) + j;
      const o = [[D[(i - 1) * (m + 1) + j - 1], L[(i - 1) * (m + 1) + j - 1]], [D[(i - 1) * (m + 1) + j], L[(i - 1) * (m + 1) + j]], [D[i * (m + 1) + j - 1], L[i * (m + 1) + j - 1]]];
      let best = o[0]; if (o[1][0] < best[0]) best = o[1]; if (o[2][0] < best[0]) best = o[2];
      D[k] = best[0] + c; L[k] = best[1] + 1;
    }
    const k = n * (m + 1) + m; return D[k] / Math.max(1, L[k]);
  }
  function hInter(a, b) { let s = 0; for (let i = 0; i < a.length; i++) s += Math.min(a[i], b[i]); return s; }
  function blurGrid(g, R, C) { const o = new Float32Array(g.length);
    for (let r = 0; r < R; r++) for (let c = 0; c < C; c++) { let s = 0, n = 0; for (let dr = -1; dr <= 1; dr++) for (let dc = -1; dc <= 1; dc++) { const rr = r + dr, cc = c + dc; if (rr < 0 || cc < 0 || rr >= R || cc >= C) continue; const wt = dr || dc ? 0.5 : 1; s += g[rr * C + cc] * wt; n += wt; } o[r * C + c] = s / n; }
    const t = o.reduce((a, b) => a + b, 0) || 1; return o.map((v) => v / t); }
  function circBlur(h) { const n = h.length, o = new Float32Array(n); for (let i = 0; i < n; i++) o[i] = 0.25 * h[(i + n - 1) % n] + 0.5 * h[i] + 0.25 * h[(i + 1) % n]; return o; }

  // chaflán truncado de los puntos de A (transformados) sobre el campo de distancia de B
  function chamferDir(ptsA, dtB, M, cap) {
    const { W, H, P, d } = dtB; let s = 0, near = 0, n = 0;
    for (let k = 0; k < ptsA.length; k += 2) { const x = ptsA[k], y = ptsA[k + 1];
      const X = Math.round(M[0] * x + M[1] * y + M[2]) + P, Y = Math.round(M[3] * x + M[4] * y + M[5]) + P;
      const v = X >= 0 && Y >= 0 && X < W && Y < H ? Math.min(cap, d[Y * W + X]) : cap; s += v; if (v <= 2.5) near++; n++; }
    return n ? { mean: s / n, near: near / n } : { mean: cap, near: 0 };
  }
  function invAff(M) { const [a, b, c, d, e, f] = M, det = a * e - b * d; return [e / det, -b / det, (b * f - c * e) / det, -d / det, a / det, (c * d - a * f) / det]; }
  // A → B: se escala A al ancho de B y se prueba una rejilla de deformaciones; luego se refina.
  function alignChamfer(A, B) {
    const cap = 8, kx0 = B.w / A.w, cxA = A.w / 2, cyA = A.h / 2, cxB = B.w / 2, cyB = B.h / 2;
    const mk = (sx, sh, rot, tx, ty) => { const c = Math.cos(rot), s = Math.sin(rot), ax = kx0 * sx;
      // x' = c*(ax*(x-cx) + sh*(y-cy)) - s*(y-cy) + cxB + tx ; y' = s*(ax*(x-cx)+sh*(y-cy)) + c*(y-cy) + cyB + ty
      const a = c * ax, b = c * sh - s, d = s * ax, e = s * sh + c;
      return [a, b, -a * cxA - b * cyA + cxB + tx, d, e, -d * cxA - e * cyA + cyB + ty]; };
    const cost = (M) => { const f = chamferDir(A.feat.pts, B.feat.dt, M, cap), r = chamferDir(B.feat.pts, A.feat.dt, invAff(M), cap);
      return { c: 0.5 * (f.mean + r.mean), near: Math.min(f.near, r.near), f, r }; };
    let best = null;
    for (const sx of [0.85, 0.93, 1, 1.08, 1.17]) for (const sh of [-0.3, -0.15, 0, 0.15, 0.3]) for (const rot of [-0.08, 0, 0.08]) for (const tx of [-6, 0, 6]) for (const ty of [-4, 0, 4]) {
      const p = [sx, sh, rot, tx, ty], M = mk(...p), q = cost(M); if (!best || q.c < best.q.c) best = { p, q, M };
    }
    const step = [0.04, 0.07, 0.03, 2, 2];
    for (let it = 0; it < 3; it++) for (let k = 0; k < 5; k++) for (const sg of [-1, 1]) {
      const p = best.p.slice(); p[k] += sg * step[k] / (it + 1); p[1] = clamp(p[1], -0.45, 0.45); p[0] = clamp(p[0], 0.75, 1.33); const M = mk(...p), q = cost(M); if (q.c < best.q.c) best = { p, q, M };
    }
    return { mean: best.q.c, near: best.q.near, M: best.M, params: { scaleX: +(kx0 * best.p[0]).toFixed(3), shear: +best.p[1].toFixed(3), rotDeg: +(best.p[2] * 180 / Math.PI).toFixed(1), tx: best.p[3], ty: best.p[4] } };
  }

  // Pesos y escalas de cada rasgo (ajustados con firmas sintéticas: dibujo con dedo vs trazo impreso)
  const MODEL = {
    w: { chamfer: 0.30, envelope: 0.20, proj: 0.12, dir: 0.14, grid: 0.10, aspect: 0.07, slant: 0.07 },
    accept: 50, partial: 43,   // calibrado con firmas reales: genuinas 42–58, de otra persona 34–40
    k: { chamfer: 2.6, envelope: 0.075, proj: 0.16, aspect: 0.45, slant: 18 },
  };
  function compare(A, B) {
    const a = A.feat, b = B.feat, K = MODEL.k;
    const al = alignChamfer(A, B);
    const sChamfer = Math.exp(-Math.max(0, al.mean - 1) / K.chamfer);
    const env = 0.5 * (dtw(a.up, b.up, 0.12) + dtw(a.lo, b.lo, 0.12));
    const sEnv = Math.exp(-env / K.envelope);
    const sProj = Math.exp(-dtw(a.proj, b.proj, 0.12) / K.proj);
    const sDir = Math.max(0, (hInter(circBlur(a.dir), circBlur(b.dir)) - 0.5) / 0.5);
    const sGrid = Math.max(0, (hInter(blurGrid(a.grid, 3, 9), blurGrid(b.grid, 3, 9)) - 0.4) / 0.6);
    const sAspect = Math.exp(-Math.abs(Math.log(A.aspect / B.aspect)) / K.aspect);
    const sSlant = Math.exp(-Math.abs(a.slant - b.slant) / K.slant);
    const parts = { chamfer: sChamfer, envelope: sEnv, proj: sProj, dir: sDir, grid: sGrid, aspect: sAspect, slant: sSlant };
    let s = 0; for (const k in MODEL.w) s += MODEL.w[k] * parts[k];
    for (const k in parts) parts[k] = Math.round(parts[k] * 100);
    return { score: Math.round(100 * s), parts, align: al.params, chamferPx: +al.mean.toFixed(2), overlap: Math.round(al.near * 100), M: al.M };
  }

  /**
   * Evaluación completa: referencia (cédula) contra N firmas dibujadas.
   * Devuelve puntajes individuales, consistencia propia y un veredicto.
   */
  function evaluate(ref, tries) {
    const vsRef = tries.map((t) => compare(t, ref));
    const intra = [];
    for (let i = 0; i < tries.length; i++) for (let j = i + 1; j < tries.length; j++) intra.push(compare(tries[i], tries[j]).score);
    const sorted = vsRef.map((r) => r.score).sort((x, y) => y - x);
    const top = sorted.slice(0, Math.min(2, sorted.length)), match = Math.round(top.reduce((a, b) => a + b, 0) / top.length);
    const consistency = intra.length ? Math.round(intra.reduce((a, b) => a + b, 0) / intra.length) : null;
    // relativo: una firma genuina con dedo se parece a la cédula casi tanto como a sí misma
    const relative = consistency ? +(match / consistency).toFixed(2) : null;
    let level, text;
    if (consistency !== null && consistency < 50) { level = 'warn'; text = 'Firma inestable'; }
    else if (match >= MODEL.accept) { level = 'ok'; text = 'Compatible'; }   // la relación con la consistencia propia queda solo como dato
    else if (match >= MODEL.partial) { level = 'warn'; text = 'Parcialmente compatible'; }
    else { level = 'bad'; text = 'No compatible'; }
    const best = vsRef.reduce((a, r, i) => (r.score > vsRef[a].score ? i : a), 0);
    return { match, consistency, relative, verdict: { level, text }, vsRef, intra, best };
  }

  const API = { version: '1.0.0', CH, MODEL, stripTextBand, extractReference, rasterStrokes, dynamics, describe, compare, evaluate, thin, dilate, components, inkBox };
  if (typeof module !== 'undefined' && module.exports) module.exports = API; else root.SigEngine = API;
})(typeof self !== 'undefined' ? self : this);
