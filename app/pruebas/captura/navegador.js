/*
 * Se inyecta en la página ANTES de la captura (addInitScript). Reemplaza la cámara por un lienzo con imágenes
 * dibujadas por código: cédula, huella, pulgar y rostro inventados. No hay ningún dato de una persona real.
 * La prueba cambia lo que «ve» la cámara con window.__camara.ver(escena).
 */
(() => {
  // el video tiene la misma proporción que la pantalla de la prueba: 1 px de pantalla = K px de video
  const K = 2, VW = 412, VH = 915, W = VW * K, H = VH * K;
  Math.random = azar(7);   // el orden de la prueba de vida y lo demás salen siempre iguales

  function azar(a) { return () => { a |= 0; a = (a + 0x6D2B79F5) | 0; let t = Math.imul(a ^ (a >>> 15), 1 | a); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; }; }

  // ───────── huella: crestas = cos(fase); cada espiral de fase (±atan2) crea una minucia ─────────
  // u, v: -1..1 dentro de la yema (v hacia abajo). Devuelve 0..1 (1 = cresta).
  function huella(semilla) {
    const r = azar(semilla), n = 46, M = [];
    while (M.length < n) { const x = r() * 1.8 - 0.9, y = r() * 1.8 - 0.9; if (x * x + y * y < 0.8 && x * x + y * y > 0.02) M.push([x, y * 1.25, r() < 0.5 ? 1 : -1]); }
    // forma general propia de cada semilla: sin esto todas serían el mismo remolino y el motor las encuentra parecidas
    const cx = r() * 0.7 - 0.35, cy = r() * 1.1 - 0.55, giro = r() * 1.8 - 0.9, arriba = 0.15 + r() * 1.1, abajo = 0.05 + r() * 0.9, f = 12 + r() * 4;
    return (u, v) => {
      const y0 = v * 1.25, a = u - cx - giro * (y0 - cy), b = y0 - cy, d = Math.sqrt(a * a + (b < 0 ? arriba : abajo) * b * b + 0.002);
      let fase = 2 * Math.PI * f * d;
      for (const [x, y, s] of M) fase += s * Math.atan2(y0 - y, u - x);
      return 0.5 + 0.5 * Math.cos(fase);
    };
  }
  // pinta la huella en (x, y, w, h). tinta: impresa en la cédula; si no, dedo visto por la cámara (reflejado y con crestas claras)
  function pintarHuella(g, sem, x, y, w, h, tinta) {
    const F = huella(sem), id = g.getImageData(x, y, w, h), d = id.data, ruido = azar(sem + 99);
    for (let j = 0; j < h; j++) for (let i = 0; i < w; i++) {
      const u = (i / w) * 2 - 1, v = (j / h) * 2 - 1, rr = u * u + v * v; if (rr > 1) continue;
      const k = 4 * (j * w + i), c = F(tinta ? u : -u, v), z = (ruido() - 0.5) * 10;
      if (tinta) { const t = 225 - 170 * c * Math.min(1, (1 - rr) * 6) + z; d[k] = d[k + 1] = d[k + 2] = t; }
      else { const t = 0.72 + 0.28 * c; d[k] = 214 * t + z; d[k + 1] = 150 * t + z; d[k + 2] = 118 * t + z; }
    }
    g.putImageData(id, x, y);
  }

  // ───────── cédula ─────────
  // firma: puntos 0..1 que también usa la prueba para firmar en la almohadilla
  const FIRMA = [[
    [0.02, 0.62], [0.07, 0.3], [0.12, 0.08], [0.16, 0.2], [0.13, 0.55], [0.1, 0.85], [0.16, 0.72], [0.23, 0.5], [0.28, 0.42], [0.27, 0.62], [0.32, 0.66], [0.38, 0.42],
    [0.41, 0.6], [0.46, 0.64], [0.5, 0.4], [0.54, 0.1], [0.57, 0.05], [0.56, 0.35], [0.55, 0.68], [0.6, 0.6], [0.65, 0.44], [0.68, 0.62], [0.74, 0.6], [0.82, 0.46], [0.9, 0.5], [0.98, 0.36],
  ], [[0.2, 0.92], [0.4, 0.86], [0.62, 0.88], [0.85, 0.8]]];
  function curva(P, n = 8) {   // Catmull-Rom: trazo suave
    const o = []; for (let i = 0; i < P.length - 1; i++) { const a = P[Math.max(0, i - 1)], b = P[i], c = P[i + 1], d = P[Math.min(P.length - 1, i + 2)];
      for (let k = 0; k < n; k++) { const t = k / n, q = (m) => 0.5 * (2 * b[m] + (c[m] - a[m]) * t + (2 * a[m] - 5 * b[m] + 4 * c[m] - d[m]) * t * t + (3 * b[m] - a[m] - 3 * c[m] + d[m]) * t * t * t); o.push([q(0), q(1)]); } }
    o.push(P[P.length - 1]); return o;
  }
  const trazos = () => FIRMA.map((s) => curva(s));
  const MARCO = { x: VW * 0.05 * K, w: VW * 0.9 * K }; MARCO.h = MARCO.w * 54 / 85.6; MARCO.y = VH * 0.42 * K - MARCO.h / 2;
  const T = { x: MARCO.x + MARCO.w * 0.025, y: MARCO.y + MARCO.h * 0.035, w: MARCO.w * 0.95, h: MARCO.h * 0.93 };   // la tarjeta, un poco dentro del marco
  const FOTO = { x: 0.06, y: 0.27, w: 0.24, h: 0.52 };   // foto del titular, relativa al marco
  function fondo(g, c) { g.fillStyle = c; g.fillRect(0, 0, W, H); }
  function tarjeta(g, c) { fondo(g, '#3a3a3e'); g.fillStyle = c; g.fillRect(T.x, T.y, T.w, T.h); }
  const enT = (x, y) => [T.x + T.w * x, T.y + T.h * y];
  function texto(g, s, x, y, px) { g.fillStyle = '#2b3038'; g.font = `600 ${px * K / 3}px Arial`; g.fillText(s, ...enT(x, y)); }
  function cara(g, x, y, w, h, piel, pelo) {
    g.fillStyle = pelo; g.beginPath(); g.ellipse(x + w / 2, y + h * 0.42, w * 0.5, h * 0.42, 0, 0, 7); g.fill();
    g.fillStyle = piel; g.beginPath(); g.ellipse(x + w / 2, y + h * 0.52, w * 0.4, h * 0.42, 0, 0, 7); g.fill();
    g.fillStyle = pelo; for (const s of [0.34, 0.66]) { g.beginPath(); g.ellipse(x + w * s, y + h * 0.46, w * 0.06, h * 0.025, 0, 0, 7); g.fill(); }
    g.fillRect(x + w * 0.38, y + h * 0.74, w * 0.24, h * 0.02);
  }
  const ESCENAS = {
    nada: (g) => fondo(g, '#55555a'),
    frente: (g) => {
      tarjeta(g, '#d7e2e6');
      texto(g, 'CEDULA DE PRUEBA', 0.34, 0.12, 38); texto(g, 'APELLIDOS', 0.34, 0.22, 18); texto(g, 'PRUEBA SINTETICA', 0.34, 0.3, 32); texto(g, 'NOMBRES', 0.34, 0.38, 18); texto(g, 'PERSONA INVENTADA', 0.34, 0.46, 32);
      const f = { x: MARCO.x + MARCO.w * FOTO.x, y: MARCO.y + MARCO.h * FOTO.y, w: MARCO.w * FOTO.w, h: MARCO.h * FOTO.h };
      g.fillStyle = '#b9bcc0'; g.fillRect(f.x, f.y, f.w, f.h); cara(g, f.x + f.w * 0.12, f.y + f.h * 0.08, f.w * 0.76, f.h * 0.86, '#8f8f8f', '#333');
      const [sx, sy] = enT(0.42, 0.7), sw = T.w * 0.4, sh = T.h * 0.21;
      g.strokeStyle = '#15171c'; g.lineWidth = 5 * K / 3; g.lineCap = g.lineJoin = 'round';
      for (const s of trazos()) { g.beginPath(); s.forEach(([x, y], i) => g[i ? 'lineTo' : 'moveTo'](sx + x * sw, sy + y * sh)); g.stroke(); }
    },
    reverso: (g, o) => {
      tarjeta(g, '#c3cfc6'); const h = Math.round(T.h * 0.5); const [x, y] = enT(0.05, 0.08);
      g.fillStyle = '#e1e1e1'; g.fillRect(x, y, h * 0.84, h); pintarHuella(g, o.cedula, Math.round(x + 8), Math.round(y + 8), Math.round(h * 0.84 - 16), h - 16, true);
      texto(g, 'REVERSO DE PRUEBA', 0.45, 0.2, 34); texto(g, 'NO ES UN DOCUMENTO', 0.45, 0.34, 28);
      g.fillStyle = '#23262b'; g.font = `700 ${40 * K / 3}px "Courier New"`; ['INCHLA000000000000<<<<<<<<<', '0000000F0000000CHL<<<<<<<<0', 'PRUEBA<SINTETICA<<PERSONA<<'].forEach((l, i) => g.fillText(l, ...enT(0.05, 0.72 + i * 0.1)));
    },
    huella: (g, o) => { fondo(g, '#e1e1e1'); const w = Math.round(VW * 0.62 * K * 0.86), h = Math.round(w * 1.22); pintarHuella(g, o.cedula, Math.round((W - w) / 2), Math.round(VH * 0.42 * K - h / 2), w, h, true); },
    // el óvalo se ubica según el alto del panel de abajo: la prueba dice dónde quedó
    pulgar: (g, o) => { fondo(g, '#1b1a1c'); const w = Math.round((o.ancho || VW * 0.6) * K), h = Math.round(w * 1.3); pintarHuella(g, o.dedo, Math.round((W - w) / 2), Math.round((o.cy || VH * 0.42) * K - h / 2), w, h, false); },
    selfie: (g) => { fondo(g, '#7d93a8'); const rx = Math.min(VW * 0.36, VH * 0.22) * K, w = rx * 1.7, h = w * 1.3; cara(g, (W - w) / 2, VH * 0.4 * K - h * 0.52, w, h, '#d8a07c', '#4a2f22'); },
  };

  const lienzo = document.createElement('canvas'); lienzo.width = W; lienzo.height = H;
  const g = lienzo.getContext('2d', { willReadFrequently: true });
  let base = null, escena = 'nada';
  function ver(nombre, o = {}) {
    escena = nombre; ESCENAS[nombre](g, o); base = g.getImageData(0, 0, 2, 2);
  }
  // un lienzo quieto no emite cuadros: se vuelve a escribir una esquina
  setInterval(() => { if (base) g.putImageData(base, 0, 0); }, 66);
  ver('nada');
  const abiertas = [];
  window.__camara = { ver, foto: () => lienzo.toDataURL('image/jpeg', 0.95), escena: () => escena, trazos, FOTO, abiertas, activas: () => abiertas.filter((s) => s.active).length };
  Object.defineProperty(navigator, 'mediaDevices', { configurable: true, value: {
    getUserMedia: async () => { const s = lienzo.captureStream(15); abiertas.push(s); return s; },
    enumerateDevices: async () => [],
  } });

  // ───────── motor facial simulado: contesta según la escena y lo que la pantalla pide ─────────
  const caja = (x, y, width, height) => ({ x, y, width, height, area: width * height });
  function cajas(src, chico) {
    if (escena === 'frente') { const cw = chico ? 0.6 : 1; return [{ score: 0.93, box: caja(src.width * FOTO.x / cw, src.height * FOTO.y, src.width * FOTO.w / cw, src.height * FOTO.h) }]; }
    if (escena === 'selfie') { const w = src.width * 0.6; return [{ score: 0.97, box: caja((src.width - w) / 2, src.height * 0.385 - w / 2, w, w) }]; }
    return [];
  }
  let vuelta = 0;
  function puntos(b) {
    const pide = document.querySelector('#msg')?.textContent || ''; vuelta++;
    const cerrado = /parpadea|abre los ojos/i.test(pide) && vuelta % 3 === 0, giro = /Gira/.test(pide) ? 0.35 : 0;
    const P = Array.from({ length: 68 }, () => ({ x: b.x + b.width / 2, y: b.y + b.height * 0.8 }));
    const ojo = (i, cx) => { const w = b.width * 0.09, h = w * (cerrado ? 0.1 : 0.34), cy = b.y + b.height * 0.4;
      [[-w, 0], [-w / 2, -h], [w / 2, -h], [w, 0], [w / 2, h], [-w / 2, h]].forEach(([dx, dy], k) => { P[i + k] = { x: cx + dx, y: cy + dy }; }); };
    ojo(36, b.x + b.width * 0.3); ojo(42, b.x + b.width * 0.7);
    P[30] = { x: b.x + b.width * (0.5 + 0.4 * giro), y: b.y + b.height * 0.6 };
    return P;
  }
  const red = { loadFromUri: async () => {} };
  window.__faceapi = {
    tf: { setBackend: async () => true, ready: async () => {} },
    nets: { tinyFaceDetector: red, ssdMobilenetv1: red, faceLandmark68Net: red, faceRecognitionNet: red },
    SsdMobilenetv1Options: class {}, TinyFaceDetectorOptions: class { constructor() { this.chico = true; } },
    detectAllFaces: async (src, o) => cajas(src, o.chico),
    detectSingleFace: (src, o) => ({ withFaceLandmarks: () => {
      const d = cajas(src, false)[0];
      const r = !o.chico ? Promise.resolve({}) : Promise.resolve(d && { detection: d, landmarks: { positions: puntos(d.box) } });
      // distancia entre la cédula y la selfie: 0,45 (bajo el umbral de 0,52)
      r.withFaceDescriptor = async () => { const v = new Float32Array(128); if (escena === 'selfie') v[0] = 0.45; return { descriptor: v }; };
      return r;
    } }),
  };
  // lector de texto simulado
  window.__Tesseract = { createWorker: async () => { let mrz = false; return {
    setParameters: async (p) => { mrz = !!p.tessedit_char_whitelist; },
    recognize: async () => ({ data: { text: mrz ? 'INCHLA000000000000<<<<<<<<<\n12345678<5<<<<<<<<<<<<<<<<<\nPRUEBA<SINTETICA<<PERSONA<INVENTADA<<<' : 'APELLIDOS\nPRUEBA SINTETICA\nNOMBRES\nPERSONA INVENTADA\nRUN 12.345.678-5' } }),
  }; } };
})();
