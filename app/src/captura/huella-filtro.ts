// Qué fotos del pulgar no se comparan con la cédula.
// Nació de un caso de producción (2026-12-23): con «Capturar ahora» se aceptó una foto sin dedo, y la foto que decidió
// no tenía ninguna zona comparable con la cédula; igual se mostró «No coincide».
// No cambia el cotejo ni el umbral: solo evita decidir con una foto que no sirve y dice por qué repetirla.
import type { Medidas, Piel } from './huella-ritmo';

const COBERTURA_MIN = 0.3;            // la misma que exige la captura automática (gatePhoto) para ver la yema en el óvalo
const COBERTURA_MIN_SIN_PIEL = 0.5;   // si el color no parece piel (luz fría, linterna muy fuerte) se piden más surcos a la vista

/** true si en la foto no hay una yema (medidas = FPEngine.assessFrame de la foto). */
export const sinDedo = (a: Pick<Medidas, 'coverage'> | null | undefined, piel: Piel): boolean => !a || !(a.coverage >= (piel === false ? COBERTURA_MIN_SIN_PIEL : COBERTURA_MIN));
/** true si ninguna zona de la foto cayó sobre la huella de la cédula. */
export const sinZonas = (J: { inside: number } | null | undefined): boolean => !!J && !(J.inside > 0);

const TEXTOS: Record<string, { titulo: string; texto: string }> = {
  'sin dedo': { titulo: 'No vemos tu pulgar en la foto', texto: 'Pon la yema del pulgar derecho dentro del óvalo, que lo llene, y toma la foto otra vez.' },
  'sin zonas comparables': { titulo: 'No se pudo comparar', texto: 'La foto muestra una parte muy chica del pulgar. Aleja un poco el dedo o baja el zoom para que se vea la yema completa.' },
};
const GENERAL = { titulo: 'No se pudieron leer los surcos', texto: 'Prueba acercando más el dedo, con la luz encendida y sin mover el teléfono.' };
/** Qué decirle a la persona según el motivo. */
export const textoRechazo = (motivo?: string) => (motivo && TEXTOS[motivo]) || GENERAL;
