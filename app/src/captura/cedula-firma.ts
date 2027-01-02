// Ubica y recorta la firma en la foto de la cédula. No usa la pantalla: recibe medidas y una función que entrega los píxeles.
import type { Binaria, Caja, Pieza } from './motores';

/** Píxeles RGBA de una parte de la foto. */
type Region = (x: number, y: number, w: number, h: number) => Uint8ClampedArray;
/** Dónde leyó el OCR «FIRMA DEL TITULAR». */
export interface Rotulo { x0: number; y0: number; x1: number; y1: number }
export type Hallada = Caja & { zone: string };
interface Agrupar { tallMin: number; needTall?: boolean; dropTopText?: boolean; gapX?: number; gapY?: number; dilate?: number }

/** Calidad mínima del recorte para darlo por bueno («Firma detectada»). */
export const CALIDAD_MIN = 40;

const se = () => window.SigEngine;   // se carga después que este archivo
// ¿la firma quedó completa? (no toca los bordes, tamaño suficiente). Sirve para el análisis en vivo
// (imagen chica, cada ~¼ s) y para verificar la foto final a mayor resolución.
export function analizarFirma(rgba: Uint8ClampedArray, w: number, h: number, radius?: number) {
  const ex = se().extractReference(rgba, w, h, { keepBorder: true, radius });
  const cl = clusterSig(ex.bin, w, h, { tallMin: h * 0.2, needTall: true, dropTopText: true, gapX: 0.12, gapY: 0.15 });
  if (!cl) return { ok: false, state: 'none', msg: 'Acerca el teléfono a tu firma y encuádrala en el marco', bin: ex.bin };
  const mx = w * 0.02, my = h * 0.03, left = cl.tx0 <= mx || cl.cut.some((q) => q.x0 <= 1), right = cl.tx1 >= w - mx || cl.cut.some((q) => q.x1 >= w - 2);   // solo trazos de la firma cuentan como «cortados»
  const sc = { x0: cl.x0 / w, x1: cl.x1 / w, y0: cl.y0 / h, y1: cl.y1 / h }, r = { ok: false, sc, cl, bin: ex.bin, quality: ex.quality, left, right };
  if (left && right) return { ...r, state: 'both', msg: 'Aleja un poco el teléfono: la firma no cabe completa' };
  if (left) return { ...r, state: 'left', msg: 'Se corta a la izquierda: mueve el teléfono hacia la izquierda ←' };
  if (right) return { ...r, state: 'right', msg: 'Se corta a la derecha: mueve el teléfono hacia la derecha →' };
  if (cl.ty0 <= my || cl.ty1 >= h - my) return { ...r, state: 'vert', msg: cl.ty0 <= my ? 'Sube un poco el teléfono: se corta arriba ↑' : 'Baja un poco el teléfono: se corta abajo ↓' };
  if ((cl.x1 - cl.x0) < w * 0.22) return { ...r, state: 'small', msg: 'Acerca un poco más el teléfono a la firma' };
  if (ex.quality < 40) return { ...r, state: 'blur', msg: 'Los trazos no se ven nítidos: evita reflejos y enfoca' };
  return { ...r, ok: true, state: 'ok', msg: 'Firma completa ✓ mantén quieto' };
}
// ── ubicar la firma en el frente ──
// 1) Zona: bajo el rótulo «FIRMA DEL TITULAR» leído por OCR (cuando se encuentra); si no, la zona
//    habitual de la cédula chilena (a la derecha de la foto, franja inferior) o la recordada en este teléfono.
// 2) Dentro de la zona se extrae el trazo fino y oscuro y se agrupan las piezas alrededor de los trazos
//    altos de la firma; así el recuadro queda alargado, del tamaño real de la firma.
// mem: posición recordada en este teléfono (localStorage, la pasa la página) o null
// inferior: borde de abajo de la tarjeta (px) cuando la tarjeta no llega al borde de la foto (bordeInferior)
export function zonaFirma(W: number, H: number, faceBox: Caja | null, anchor: Rotulo | null, mem: Caja | null, inferior?: number | null): Caja & { from: string } {
  if (anchor) return { x: Math.max(0, anchor.x0 - 0.04 * W), y: Math.min(H - 10, anchor.y1 + 0.004 * H), w: Math.min(W - Math.max(0, anchor.x0 - 0.04 * W), 0.64 * W), h: Math.min(H - anchor.y1 - 0.004 * H, 0.3 * H), from: 'ocr' };
  if (mem) { const x = Math.max(0, (mem.x - mem.w * 0.2) * W), y = Math.max(0, (mem.y - mem.h * 0.3) * H); return { x, y, w: Math.min(W - x, mem.w * 1.4 * W), h: Math.min(H - y, mem.h * 1.6 * H), from: 'memoria' }; }
  const x0 = Math.max(0.3 * W, faceBox ? faceBox.x + faceBox.w * 1.25 : 0);
  // la tarjeta quedó más arriba (se ve la mesa abajo): la franja de la firma se mide desde su borde inferior.
  // Alto de la tarjeta estimado por el ancho (85,6 × 54 mm): el marco de la cédula la encuadra a lo ancho.
  if (inferior) { const y1 = inferior - 0.01 * H, y0 = Math.max(0, inferior - 0.28 * W * 54 / 85.6); return { x: x0, y: y0, w: 0.96 * W - x0, h: y1 - y0, from: 'diseño-borde' }; }
  const y0 = 0.7 * H;
  return { x: x0, y: y0, w: 0.96 * W - x0, h: 0.995 * H - y0, from: 'diseño' };
}
// Borde inferior de la tarjeta: fila donde, a lo ancho, se pasa de claro (tarjeta) a oscuro (mesa).
// Solo cuenta si la tarjeta no llega al borde de la foto; sobre una mesa clara no se encuentra y queda la zona de siempre.
function bordeInferior(region: Region, W: number, H: number): number | null {
  const ys = Math.round(0.55 * H), h = H - ys, px = region(0, ys, W, h), lum = (x: number, y: number) => { const i = 4 * (y * W + x); return 0.299 * px[i] + 0.587 * px[i + 1] + 0.114 * px[i + 2]; };
  let best = 0, by = -1;
  for (let y = 4; y < h - 4; y++) {
    let n = 0, hit = 0;
    for (let x = Math.round(0.1 * W); x < 0.9 * W; x += 3) { n++; if (lum(x, y - 4) - lum(x, y + 4) > 25) hit++; }
    if (hit / n > best) { best = hit / n; by = y; }
  }
  const y = ys + by;
  return best >= 0.5 && y < 0.97 * H ? y : null;
}
// region(x, y, w, h) → RGBA (Uint8ClampedArray) de esa parte del frente: en la página, getImageData del lienzo
// Primero se busca donde el diseño de la cédula pone la firma. La posición recordada depende de cómo se encuadró
// la vez anterior (una vez llevó al borde de la mesa): solo se prueba si no se encontró nada, y si el recorte es bueno.
export function ubicarFirma(region: Region, W: number, H: number, faceBox: Caja | null, anchor: Rotulo | null, mem: Caja | null): Hallada | null {
  const b = buscarFirma(region, W, H, faceBox, anchor, null);
  if (b || anchor || !mem) return b;
  const m = buscarFirma(region, W, H, faceBox, null, mem); if (!m) return null;
  const x = Math.round(m.x), y = Math.round(m.y), w = Math.min(W - x, Math.round(m.w)), h = Math.min(H - y, Math.round(m.h)), r = firmaReferencia(region(x, y, w, h), w, h);
  return r.d && r.ex.quality >= CALIDAD_MIN ? m : null;
}
function buscarFirma(region: Region, W: number, H: number, faceBox: Caja | null, anchor: Rotulo | null, mem: Caja | null): Hallada | null {
  const Z = zonaFirma(W, H, faceBox, anchor, mem, anchor || mem ? null : bordeInferior(region, W, H)), zx = Math.round(Z.x), zy = Math.round(Z.y), zw = Math.round(Z.w), zh = Math.round(Z.h);
  if (zw < 40 || zh < 20) return null;
  const px = region(zx, zy, zw, zh), ex = se().extractReference(px, zw, zh, { keepBorder: true });
  const cl = clusterSig(ex.bin, zw, zh, { tallMin: Math.max(zh * 0.22, 0.05 * H), dropTopText: Z.from !== 'ocr' });
  if (!cl) return null;
  const pw = (cl.x1 - cl.x0) * 0.04 + 6, ph = (cl.y1 - cl.y0) * 0.08 + 6;
  const bx = Math.max(zx, zx + cl.x0 - pw), by = Math.max(zy, zy + cl.y0 - ph);
  return { x: bx, y: by, w: Math.min(zx + zw, zx + cl.x1 + pw) - bx, h: Math.min(zy + zh, zy + cl.y1 + ph) - by, zone: Z.from };
}
// Agrupa las piezas de tinta alrededor de los trazos altos de la firma. Devuelve la caja del grupo y
// las piezas grandes que quedaron fuera tocando un borde (señal de firma cortada).
function clusterSig(bin: Binaria, zw: number, zh: number, o: Agrupar) {
  // se engrosa el trazo para unir tramos cortados (menos en imágenes chicas, para no unir la firma con el texto vecino)
  const { lab, comps } = se().components(se().dilate(bin, o.dilate || (zw < 700 ? 1 : 2)));
  const text = textRows(comps, zw, zh, bin);
  const cand = comps.filter((c) => {
    if (text.has(c.id)) return false;                                              // letras impresas de la cédula
    const ch = c.y1 - c.y0 + 1, cw = c.x1 - c.x0 + 1;
    if (c.n < 20) return false;
    if (c.y0 > zh * 0.88 && ch < zh * 0.08) return false;                         // borde inferior / dibujo del fondo
    if (o.dropTopText && c.y1 < zh * 0.14 && ch < zh * 0.12) return false;        // renglón de texto de arriba
    if (cw > zw * 0.95) return false;
    return true;
  });
  if (!cand.length) return null;
  // grosor de trazo de cada pieza (tinta / esqueleto): la firma es un trazo fino y parejo; los bordes de la
  // foto, el pelo o letras impresas en negrita dan piezas más gruesas y se descartan
  const sk = se().thin(bin), ink = new Map<number, number>(), skl = new Map<number, number>();
  for (let i = 0; i < bin.data.length; i++) if (bin.data[i]) { const l = lab[i]; ink.set(l, (ink.get(l) || 0) + 1); if (sk.data[i]) skl.set(l, (skl.get(l) || 0) + 1); }
  const sw = (c: Pieza) => (ink.get(c.id) || 0) / Math.max(1, skl.get(c.id) || 0);
  let tall = cand.filter((c) => c.y1 - c.y0 + 1 >= o.tallMin);
  if (tall.length) {
    const ws = tall.map(sw).sort((a, b) => a - b), ref = ws[0] * 0.5 + ws[Math.floor(ws.length / 2)] * 0.5, lim = Math.max(ref * 1.8, ref + 2);
    for (let k = cand.length - 1; k >= 0; k--) if (sw(cand[k]) > lim && cand[k].n > 40) cand.splice(k, 1);
    tall = tall.filter((c) => cand.includes(c));
  }
  if (o.needTall && !tall.length) return null;
  if (!cand.length) return null;
  const seed = (tall.length ? tall : cand).slice().sort((a, b) => b.n - a.n)[0];
  let x0 = seed.x0, y0 = seed.y0, x1 = seed.x1, y1 = seed.y1;
  const gx = zw * (o.gapX || 0.1), gy = zh * (o.gapY || 0.12), inCl = new Set([seed]);
  // franja vertical de la firma (trazos altos): los renglones de texto de más arriba o abajo no se suman
  const T = tall.length ? tall : [seed], bandTop = Math.min(...T.map((c) => c.y0)) - zh * 0.14, bandBot = Math.max(...T.map((c) => c.y1)) + zh * 0.14;
  for (let grow = true; grow;) { grow = false;
    for (const c of cand) { if (inCl.has(c)) continue;
      const cyc = (c.y0 + c.y1) / 2; if (cyc < bandTop || cyc > bandBot) continue;
      const small = c.y1 - c.y0 + 1 < o.tallMin * 0.5;
      if (small && (c.x0 > x1 + zw * 0.05 || c.x1 < x0 - zw * 0.05 || c.y0 > y1 + zh * 0.1 || c.y1 < y0 - zh * 0.12)) continue;
      // renglón de texto impreso (letras unidas: pieza plana y ancha) por encima de los trazos altos: no es firma
      if (c.y1 - c.y0 < zh * 0.1 && c.x1 - c.x0 > zw * 0.12 && cyc < bandTop + zh * 0.14) continue;
      // piezas pegadas al borde del marco (restos de la foto, del RUN, del fondo): solo se suman si casi tocan la firma
      const edge = c.x0 <= 1 || c.x1 >= zw - 2, gxx = edge ? zw * 0.035 : gx;
      if (c.x0 > x1 + gxx || c.x1 < x0 - gxx || c.y0 > y1 + gy || c.y1 < y0 - gy) continue;
      inCl.add(c); x0 = Math.min(x0, c.x0); y0 = Math.min(y0, c.y0); x1 = Math.max(x1, c.x1); y1 = Math.max(y1, c.y1); grow = true; } }
  const cut: Pieza[] = [];   // (una pieza separada en el borde no se considera parte de la firma)
  let ty0 = zh, ty1 = 0, tx0 = zw, tx1 = 0; for (const c of inCl) { if (c.y1 - c.y0 + 1 >= o.tallMin * 0.8) { ty0 = Math.min(ty0, c.y0); ty1 = Math.max(ty1, c.y1); } if (c.y1 - c.y0 + 1 >= o.tallMin * 0.5 || c.x1 - c.x0 + 1 >= zw * 0.08) { tx0 = Math.min(tx0, c.x0); tx1 = Math.max(tx1, c.x1); } }
  return { x0, y0, x1, y1, ty0, ty1, tx0, tx1, n: inCl.size, cut, lab, ids: new Set([...inCl].map((c) => c.id)), text: text.size };
}
// Renglones de texto impreso: 3 o más piezas bajas, de alto parecido y alineadas en una línea
// (nombres, fechas, RUN, rótulos). La firma son pocos trazos altos y curvos, no renglones.
function textRows(comps: Pieza[], zw: number, zh: number, bin: Binaria): Set<number> {
  const out = new Set<number>();
  // palabras o números sueltos (letras unidas en una pieza): pieza baja y ancha con muchos tramos por fila.
  // Un trazo horizontal de la firma es un solo tramo continuo.
  for (const c of comps) {
    const ch = c.y1 - c.y0 + 1, cw = c.x1 - c.x0 + 1; if (ch < zh * 0.025 || ch > zh * 0.17 || cw < ch * 1.5) continue;
    let best = 0;
    for (const f of [0.35, 0.5, 0.65]) { const y = Math.round(c.y0 + f * (ch - 1)); let runs = 0, prev = 0;
      for (let x = c.x0; x <= c.x1; x++) { const v = bin.data[y * bin.w + x]; if (v && !prev) runs++; prev = v; } best = Math.max(best, runs); }
    if (best >= 5) out.add(c.id);
  }
  const sm = comps.filter((c) => { const ch = c.y1 - c.y0 + 1; return c.n >= 6 && ch >= zh * 0.025 && ch <= zh * 0.17; });
  sm.sort((a, b) => (a.y0 + a.y1) - (b.y0 + b.y1));
  const used = new Set<Pieza>();
  for (const c of sm) {
    if (used.has(c)) continue;
    const ch = c.y1 - c.y0 + 1, cy = (c.y0 + c.y1) / 2;
    const row = sm.filter((d) => { const dh = d.y1 - d.y0 + 1; return !used.has(d) && Math.abs((d.y0 + d.y1) / 2 - cy) <= ch * 0.45 && dh / ch < 1.8 && ch / dh < 1.8; });
    if (row.length < 3) continue;
    // piezas consecutivas cercanas (como letras o palabras de un mismo renglón)
    row.sort((a, b) => a.x0 - b.x0); let run = [row[0]];
    const flush = () => { if (run.length >= 3 && run[run.length - 1].x1 - run[0].x0 > zw * 0.1) for (const d of run) { out.add(d.id); used.add(d); } };
    for (let i = 1; i < row.length; i++) { if (row[i].x0 - run[run.length - 1].x1 <= ch * 2.2) run.push(row[i]); else { flush(); run = [row[i]]; } }
    flush();
  }
  return out;
}
// deja en la imagen solo las piezas del grupo de la firma
function keepCluster(bin: Binaria, cl: { ids: Set<number>; lab: Int32Array }): Binaria {
  const out = { w: bin.w, h: bin.h, data: new Uint8Array(bin.w * bin.h) };
  for (let i = 0; i < out.data.length; i++) if (bin.data[i] && cl.ids.has(cl.lab[i])) out.data[i] = 1;
  return out;
}
// recorte de la firma → referencia para comparar (lo que hacía buildSigRef antes de dibujar las miniaturas)
export function firmaReferencia(px: Uint8ClampedArray, w: number, h: number) {
  const ex = se().extractReference(px, w, h, { keepBorder: true });
  // solo los trazos de la firma: fuera letras impresas y restos del fondo que hayan quedado en el recuadro
  try { const cl = clusterSig(ex.bin, w, h, { tallMin: h * 0.2, dropTopText: true, gapX: 0.12, gapY: 0.15 }); if (cl) ex.bin = keepCluster(ex.bin, cl); } catch (e) {}
  let d: unknown = null; try { d = se().describe(ex.bin); } catch (e) { d = null; }
  return { ex, d };
}
