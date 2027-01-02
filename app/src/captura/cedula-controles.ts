// Controles del frente de la cédula: que el acercamiento muestre solo la firma y una segunda búsqueda del rostro.
// Nacieron de dos casos de producción (T-CYF6, 2026-12-15):
//  1. En el «acercamiento a la firma» la persona encuadró la cédula COMPLETA: se tomó como firma el pelo de la foto o
//     el nombre impreso. Ahora se exige que el marco muestre de cerca solo la firma.
//  2. En una cédula con la foto clara el detector no encontró el rostro. Si la primera búsqueda falla, se busca de
//     nuevo con más contraste y umbral bajo, y cada candidato se confirma en el recorte con puntos del rostro.
import type { cardEdges, faceCrop } from './medidas';
import type { Imagen } from './motores';

type Bordes = typeof cardEdges;
type Recorte = typeof faceCrop;
interface Rostro { score: number; box: { x: number; y: number; width: number; height: number } }
/** El rostro de la cédula, con lo que se guarda y se compara. */
export interface RostroCedula { desc: number[]; score: number; box: { x: number; y: number; w: number; h: number }; faces: number; jpeg: string; saturation: number; respaldo?: boolean }

// borde lateral «visto»: tramo continuo en al menos esta fracción del alto (mismo criterio que la cédula completa)
let BORDE_MIN = 0.45;
// foto del titular en el acercamiento: rostro de al menos esta fracción del alto de la foto.
// En un acercamiento real a la firma no hay rostro (o queda solo un pedazo de la foto en el borde).
let ROSTRO_ALTO_MIN = 0.18;
let ROSTRO_PUNTAJE_MIN = 0.45;

let TXT_LEJOS = 'Acerca más el teléfono: solo tu firma debe llenar el marco';
let TXT_FOTO = 'Eso es la cédula completa: acerca el teléfono solo a tu firma (bajo «Firma del titular»)';

// ── 1a. en vivo: ¿se ven los dos bordes laterales de la tarjeta dentro del marco de la firma? ──
// La firma ocupa menos de la mitad del ancho de la cédula: si la tarjeta cabe entera a lo ancho, la firma
// queda chica y la parte de abajo de la cédula suele salir cortada.
export function firmaLejos(gray: Imagen | null, cardEdges: Bordes): string | null {
  if (!gray) return null;
  try {
    let e = cardEdges(gray);
    if (e && e.cov && e.cov.left >= BORDE_MIN && e.cov.right >= BORDE_MIN) return TXT_LEJOS;
  } catch (err) {}
  return null;
}

// ── 1b. en la foto tomada: los mismos bordes (a mayor resolución que en vivo) y la foto del titular ──
// El análisis en vivo puede quedar justo en el umbral; la foto se revisa otra vez antes de aceptarla.
let cv: HTMLCanvasElement | null = null;
function reducir(src: HTMLCanvasElement, max: number): HTMLCanvasElement {
  let k = Math.min(1, max / Math.max(src.width, src.height));
  if (!cv) cv = document.createElement('canvas');
  cv.width = Math.max(8, Math.round(src.width * k)); cv.height = Math.max(8, Math.round(src.height * k));
  cv.getContext('2d', { willReadFrequently: true })!.drawImage(src, 0, 0, cv.width, cv.height);
  return cv;
}
function grisDe(c: HTMLCanvasElement): Imagen {   // mismo formato que E.fromRGBA(…, 'lum'): { w, h, data } con valores 0..1
  let px = c.getContext('2d', { willReadFrequently: true })!.getImageData(0, 0, c.width, c.height).data, n = c.width * c.height, out = new Float32Array(n);
  for (let i = 0, j = 0; i < n; i++, j += 4) out[i] = (0.299 * px[j] + 0.587 * px[j + 1] + 0.114 * px[j + 2]) / 255;
  return { w: c.width, h: c.height, data: out };
}
export function revisarAcercamiento(canvas: HTMLCanvasElement | null, cardEdges: Bordes): Promise<string | null> {
  if (!canvas) return Promise.resolve(null);
  let lejos: string | null = null;
  try { lejos = firmaLejos(grisDe(reducir(canvas, 480)), cardEdges); } catch (err) {}
  if (lejos) return Promise.resolve(lejos);
  let fa = window.faceapi;
  if (!fa || !fa.nets || !fa.nets.tinyFaceDetector || !fa.nets.tinyFaceDetector.isLoaded) return Promise.resolve(null);
  let c = reducir(canvas, 640);
  return fa.detectAllFaces(c, new fa.TinyFaceDetectorOptions({ inputSize: 320, scoreThreshold: ROSTRO_PUNTAJE_MIN }))
    .then(function (ds: Rostro[]) {
      for (let i = 0; i < ds.length; i++) if (ds[i].box.height / c.height >= ROSTRO_ALTO_MIN) return TXT_FOTO;
      return null;
    })
    .catch(function () { return null; });   // sin detector no se bloquea: queda la confirmación de la persona
}

// ── 2. segunda búsqueda del rostro de la cédula ──
// Contraste como en la detección en vivo (cardPresence): ayuda con fotos claras o lavadas.
function contrastado(src: HTMLCanvasElement, k: number, brillo: number): HTMLCanvasElement {
  let c = document.createElement('canvas'); c.width = src.width; c.height = src.height;
  let g = c.getContext('2d')!; g.drawImage(src, 0, 0);
  let id = g.getImageData(0, 0, c.width, c.height), d = id.data, off = 128 * brillo - 128 * k;
  for (let i = 0; i < d.length; i += 4) {
    d[i] = clamp(d[i] * k + off); d[i + 1] = clamp(d[i + 1] * k + off); d[i + 2] = clamp(d[i + 2] * k + off);
  }
  g.putImageData(id, 0, 0); return c;
}
function clamp(v: number): number { return v < 0 ? 0 : v > 255 ? 255 : v; }

export function rostroRespaldo(canvas: HTMLCanvasElement | null, faceCrop: Recorte): Promise<RostroCedula | null> {
  let fa = window.faceapi;
  if (!canvas || !fa || !fa.nets.ssdMobilenetv1.isLoaded) return Promise.resolve(null);
  let W = canvas.width, H = canvas.height;
  return fa.detectAllFaces(contrastado(canvas, 1.35, 0.95), new fa.SsdMobilenetv1Options({ minConfidence: 0.15 }))
    .then(function (todos: Rostro[]) {
      // la foto del titular: mitad izquierda y del tamaño de una foto de carné (no la foto fantasma chica)
      let cand = todos.filter(function (d) {
        let b = d.box; return b.x + b.width / 2 < 0.6 * W && b.height > 0.2 * H && b.height < 0.85 * H;
      }).sort(function (a, b) { return b.score - a.score; }).slice(0, 3);
      let i = 0;
      function siguiente(): RostroCedula | null | Promise<RostroCedula | null> {
        if (i >= cand.length) return null;
        let det = cand[i++], fc = faceCrop(canvas!, det.box, 300);
        // confirmación: en el recorte debe haber un rostro claro, con sus puntos y su descriptor
        return fa.detectSingleFace(fc.canvas, new fa.SsdMobilenetv1Options({ minConfidence: 0.5 })).withFaceLandmarks().withFaceDescriptor()
          .then(function (r: { descriptor: Float32Array } | undefined) {
            if (!r) return siguiente();
            return { desc: Array.from(r.descriptor), score: +det.score.toFixed(3), box: { x: det.box.x, y: det.box.y, w: det.box.width, h: det.box.height },
              faces: todos.length, jpeg: fc.canvas.toDataURL('image/jpeg', 0.9), saturation: fc.saturation, respaldo: true };
          });
      }
      return siguiente();
    })
    .catch(function () { return null; });
}
