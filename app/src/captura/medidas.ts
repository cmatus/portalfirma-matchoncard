// Mediciones sobre las imágenes de la cámara: si un cuadro sirve, si hay una cédula, el rostro y los ojos.
import { type Medidas, type Piel, movimientoMax } from './huella-ritmo';
import type { Caja, Imagen, Plantilla } from './motores';

// ───────── cámara: ¿el cuadro sirve? ─────────
/** Aviso para la persona, su color y si el cuadro sirve. */
export type Aviso = [texto: string, clase: string, sirve: boolean];
export function docGate(a: { brightness: number; edges: number; sharpness: number; motion: number }, motionMax?: number): Aviso {
  if (a.brightness < 0.15) return ['Falta luz: busca un lugar más iluminado', 'warn', false];
  if (a.edges < 0.03 || a.sharpness < 0.012) return ['Encuadra la cédula y enfoca', '', false];
  if (a.motion > (motionMax || 0.025)) return ['Mantén la cédula quieta', 'warn', false];
  return ['', 'ok', true];
}
/** Surco más fino que se acepta en la foto del pulgar, en píxeles del video. */
export const PERIODO_MIN = 4.5;
// foto decisiva: mismos criterios que el prototipo (doc/foto-huella.html)
export function gatePhoto(a: Medidas & { motion: number }, periodVideo: number, across: number, skin: Piel, tickMs: number): Aviso {
  if (a.brightness < 0.08) return ['Necesitas más luz', 'warn', false];
  if (skin === false) return ['Apunta a la yema del pulgar', 'warn', false];
  if (a.coverage < 0.3) return ['Pon la yema del pulgar dentro del óvalo', '', false];
  if (!a.period) return ['Acerca el dedo: todavía no se ven los surcos', 'warn', false];
  if (periodVideo < PERIODO_MIN) return ['Acerca más el dedo: los surcos se ven muy finos', 'warn', false];
  if (across < 12) return ['Aleja un poco el dedo', 'warn', false];
  if (a.motion > movimientoMax(tickMs)) return ['Quieto…', 'warn', false];
  if (a.cohMean < 0.36) return ['Enfocando… mantén la distancia', 'warn', false];
  return ['Muy bien, no te muevas…', 'ok', true];
}
/** ¿El color promedio parece piel? */
export const isSkin = ([r, g, b]: ArrayLike<number> & Iterable<number>): boolean => r > 40 && r >= g && (r - b) / (r + 1) > 0.1;
/** Color promedio del centro de una imagen RGBA (para distinguir piel de papel o plástico). */
export function colorCentro(px: Uint8ClampedArray, w: number, h: number): [number, number, number] {
  let r = 0, g = 0, b = 0, n = 0;
  for (let y = h >> 2; y < h - (h >> 2); y += 3) for (let x = w >> 2; x < w - (w >> 2); x += 3) { const i = 4 * (y * w + x); r += px[i]; g += px[i + 1]; b += px[i + 2]; n++; }
  return [r / n, g / n, b / n];
}
/** Deja solo el óvalo: lo de afuera queda en gris medio. Modifica la imagen que recibe. */
export function soloOvalo(gray: Imagen): Imagen {
  let mean = 0; for (const v of gray.data) mean += v; mean /= gray.data.length;
  for (let y = 0; y < gray.h; y++) for (let x = 0; x < gray.w; x++) { const u = x / gray.w - 0.5, v = y / gray.h - 0.5; if (u * u + v * v > 0.25) gray.data[y * gray.w + x] = mean; }
  return gray;
}
/** Parecido entre dos miniaturas (correlación, -1 a 1). */
export function thumbNcc(a: ArrayLike<number>, b: ArrayLike<number>): number {
  let ma = 0, mb = 0; const n = a.length; for (let i = 0; i < n; i++) { ma += a[i]; mb += b[i]; } ma /= n; mb /= n;
  let sab = 0, saa = 0, sbb = 0; for (let i = 0; i < n; i++) { const x = a[i] - ma, y = b[i] - mb; sab += x * y; saa += x * x; sbb += y * y; }
  return sab / Math.sqrt(saa * sbb + 1e-9);
}
// Bordes de la tarjeta: una cédula dentro del marco deja líneas rectas y largas cerca de los 4 lados.
// Una mesa, una pared o una mano casi nunca. Devuelve cuántos lados se ven (0–4).
export function cardEdges(gray: Imagen) {
  // Un borde de tarjeta es un escalón de brillo CONTINUO y del mismo signo a lo largo de un lado.
  // El texto, los teclados o las texturas dan escalones cortos que cambian de signo: no califican.
  const { w, h, data } = gray, T = 0.045, at = (x: number, y: number) => data[Math.max(0, Math.min(h - 1, y)) * w + Math.max(0, Math.min(w - 1, x))];
  const run = (n: number, sgnAt: (k: number) => number) => { // tramo continuo más largo del mismo signo (tolera huecos de 2 muestras)
    let best = 0, cur = 0, gap = 0, sg = 0;
    for (let k = 0; k < n; k++) { const s = sgnAt(k);
      if (s && (s === sg || cur === 0)) { sg = s; cur += 1 + gap; gap = 0; } else if (!s && cur && gap < 2) gap++; else { cur = s ? 1 : 0; sg = s; gap = 0; }
      if (cur > best) best = cur; }
    return best / n; };
  const horiz = (y0: number, y1: number) => { let best = 0; const xs: number[] = []; for (let x = Math.round(w * 0.06); x < w * 0.94; x += 2) xs.push(x);
    for (let y = Math.max(3, y0); y <= Math.min(h - 4, y1); y++) best = Math.max(best, run(xs.length, (k) => { const x = xs[k];
      let m = 0; for (let d = -2; d <= 2; d++) { const v = at(x, y + d + 2) - at(x, y + d - 2); if (Math.abs(v) > Math.abs(m)) m = v; } return m > T ? 1 : m < -T ? -1 : 0; }));
    return best; };
  const vert = (x0: number, x1: number) => { let best = 0; const ys: number[] = []; for (let y = Math.round(h * 0.06); y < h * 0.94; y += 2) ys.push(y);
    for (let x = Math.max(3, x0); x <= Math.min(w - 4, x1); x++) best = Math.max(best, run(ys.length, (k) => { const y = ys[k];
      let m = 0; for (let d = -2; d <= 2; d++) { const v = at(x + d + 2, y) - at(x + d - 2, y); if (Math.abs(v) > Math.abs(m)) m = v; } return m > T ? 1 : m < -T ? -1 : 0; }));
    return best; };
  const cov = { top: horiz(0, Math.round(h * 0.24)), bottom: horiz(Math.round(h * 0.76), h), left: vert(0, Math.round(w * 0.18)), right: vert(Math.round(w * 0.82), w) };
  const sides = Object.values(cov).filter((v) => v >= 0.45).length;
  return { sides, cov };
}

// ───────── huella impresa en la cédula ─────────
export const printScore = (t: Plantilla | null): number => (t ? t.quality * Math.min(1, t.minutiae.length / 40) : -1);
export function gammaImg(g: Imagen, gm: number): Imagen { const o = new Float32Array(g.data.length); for (let i = 0; i < o.length; i++) o[i] = Math.pow(Math.min(1, Math.max(0, g.data[i])), gm); return { w: g.w, h: g.h, data: o }; }
export function stretchImg(g: Imagen, box?: Caja | null): Imagen {
  const x0 = Math.max(0, Math.round(box ? box.x : 0)), y0 = Math.max(0, Math.round(box ? box.y : 0)), x1 = Math.min(g.w, Math.round(box ? box.x + box.w : g.w)), y1 = Math.min(g.h, Math.round(box ? box.y + box.h : g.h));
  const v: number[] = []; for (let y = y0; y < y1; y += 2) for (let x = x0; x < x1; x += 2) v.push(g.data[y * g.w + x]);
  v.sort((a, b) => a - b); const lo = v[Math.floor(v.length * 0.02)] || 0, hi = v[Math.floor(v.length * 0.98)] || 1, k = 1 / Math.max(0.05, hi - lo);
  const o = new Float32Array(g.data.length); for (let i = 0; i < o.length; i++) o[i] = Math.min(1, Math.max(0, (g.data[i] - lo) * k)); return { w: g.w, h: g.h, data: o };
}

// ───────── rostro ─────────
/** Distancia euclidiana entre dos descriptores. */
export const dist = (a: ArrayLike<number>, b: ArrayLike<number>): number => { let s = 0; for (let i = 0; i < a.length; i++) s += (a[i] - b[i]) ** 2; return Math.sqrt(s); };
// recorte del rostro en gris con contraste estirado: la foto de la cédula es monocroma,
// así la selfie se compara en el mismo dominio
export function faceCrop(src: HTMLCanvasElement, box: { x: number; y: number; width: number; height: number }, size?: number) {
  const m = 0.5, x = box.x - box.width * m, y = box.y - box.height * m * 1.1, w = box.width * (1 + 2 * m), h = box.height * (1 + 2 * m);
  const c = document.createElement('canvas'), k = (size || 300) / w; c.width = Math.round(w * k); c.height = Math.round(h * k);
  const g = c.getContext('2d')!; g.fillStyle = '#808080'; g.fillRect(0, 0, c.width, c.height); g.drawImage(src, x, y, w, h, 0, 0, c.width, c.height);
  const id = g.getImageData(0, 0, c.width, c.height), d = id.data, hist = new Uint32Array(256); let sat = 0;
  for (let i = 0; i < d.length; i += 4) { const mx = Math.max(d[i], d[i + 1], d[i + 2]), mn = Math.min(d[i], d[i + 1], d[i + 2]); sat += mx ? (mx - mn) / mx : 0;
    const v = Math.round(0.299 * d[i] + 0.587 * d[i + 1] + 0.114 * d[i + 2]); d[i] = v; hist[v]++; }
  const n = d.length / 4; let acc = 0, lo = 0, hi = 255; for (let v = 0; v < 256; v++) { acc += hist[v]; if (acc < n * 0.01) lo = v; if (acc < n * 0.99) hi = v; }
  const kk = 255 / Math.max(20, hi - lo); for (let i = 0; i < d.length; i += 4) { const v = Math.max(0, Math.min(255, (d[i] - lo) * kk)); d[i] = d[i + 1] = d[i + 2] = v; }
  g.putImageData(id, 0, 0); return { canvas: c, saturation: +(sat / n).toFixed(3) };
}
export interface Punto { x: number; y: number }
export const dd = (a: Punto, b: Punto): number => Math.hypot(a.x - b.x, a.y - b.y);
/** Apertura del ojo que empieza en el punto i. */
export function earOf(pts: Punto[], i: number): number { const p = pts.slice(i, i + 6); return (dd(p[1], p[5]) + dd(p[2], p[4])) / (2 * dd(p[0], p[3]) + 1e-6); }
/** Recuadros de los dos ojos. */
export function eyeBoxesOf(pts: Punto[]): Caja[] {
  return [36, 42].map((i) => { const p = pts.slice(i, i + 6); let cx = 0, cy = 0; for (const q of p) { cx += q.x / 6; cy += q.y / 6; }
    const w = dd(p[0], p[3]) * 1.35, h = w * 0.55; return { x: cx - w / 2, y: cy - h / 2, w, h }; });
}
/** Contraste de un ojo (RGBA): abierto = iris oscuro y blanco, contraste alto; cerrado = párpado, contraste bajo. */
export function contrasteOjo(d: Uint8ClampedArray): number {
  const n = d.length / 4, L = new Float32Array(n); let m = 0;
  for (let i = 0; i < n; i++) { L[i] = 0.299 * d[4 * i] + 0.587 * d[4 * i + 1] + 0.114 * d[4 * i + 2]; m += L[i]; } m /= n;
  // fracción de píxeles claramente oscuros (iris/pupila) + desviación estándar relativa
  let v = 0, dark = 0; for (let i = 0; i < n; i++) { v += (L[i] - m) ** 2; if (L[i] < m * 0.72) dark++; }
  return 0.5 * (Math.sqrt(v / n) / (m + 8)) + 0.5 * (dark / n);
}
