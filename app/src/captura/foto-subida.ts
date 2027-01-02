// Respaldo sin cámara en vivo: comparar una foto del pulgar subida por la persona. Solo en /demo.
// En los links no se ofrece: una foto de la galería no prueba que el dedo esté presente.
// Se revisa y se compara igual que la foto que toma la cámara: mismo canal, óvalo, filtros y umbral.
import { sinDedo, sinZonas, textoRechazo } from './huella-filtro';
import type { Final } from './huella-manejador';
import type { conectar } from './huella-motor';
import { colorCentro, isSkin, soloOvalo } from './medidas';
import type { FPEngine } from './motores';

const PROPORCION = 1.32;   // alto / ancho del óvalo de la cámara
const LADO_COTEJO = 720, LADO_REVISION = 220;

function abrir(archivo: Blob): Promise<HTMLImageElement> {
  return new Promise((res, rej) => {
    const u = URL.createObjectURL(archivo), im = new Image();
    im.onload = () => { URL.revokeObjectURL(u); res(im); };
    im.onerror = () => { URL.revokeObjectURL(u); rej(new Error('No se pudo abrir la imagen.')); };
    im.src = u;
  });
}
/** La parte central de la foto, con la forma del óvalo, reducida a `lado` píxeles de alto. */
function recortar(im: HTMLImageElement, lado: number): ImageData {
  const W = im.naturalWidth, H = im.naturalHeight, w = Math.min(W, H / PROPORCION), h = w * PROPORCION, k = Math.min(1, lado / h);
  const c = document.createElement('canvas'); c.width = Math.max(8, Math.round(w * k)); c.height = Math.max(8, Math.round(h * k));
  const g = c.getContext('2d', { willReadFrequently: true })!; g.drawImage(im, (W - w) / 2, (H - h) / 2, w, h, 0, 0, c.width, c.height);
  return g.getImageData(0, 0, c.width, c.height);
}

/** Compara la foto con la cédula ya cargada en el motor. Si la foto no sirve, falla con el texto para la persona. */
export async function compararPulgarSubido(E: FPEngine, call: ReturnType<typeof conectar>['call'], archivo: Blob, slow: boolean): Promise<Final> {
  const im = await abrir(archivo), rechazar = (motivo?: string) => { const m = textoRechazo(motivo); return new Error(`${m.titulo}. ${m.texto}`); };
  const v = recortar(im, LADO_REVISION);
  if (sinDedo(E.assessFrame(E.fromRGBA(v.data, v.width, v.height, 'g')), isSkin(colorCentro(v.data, v.width, v.height)))) throw rechazar('sin dedo');
  const c = recortar(im, LADO_COTEJO), gray = soloOvalo(E.fromRGBA(c.data, c.width, c.height, 'gb'));
  await call('frameStart', { photo: true });
  const r = await call('frameAdd', { gray, invert: true, slow, photo: true });
  if (!r.accepted) throw rechazar(r.reason);
  if (sinZonas(r.session)) throw rechazar('sin zonas comparables');
  return call('frameFinish', {});
}
