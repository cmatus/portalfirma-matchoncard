// Huella en teléfonos lentos.
// Nació de un caso de producción (2026-12-30, Android con cuadros de ~570 ms): exigir 4 cuadros buenos seguidos eran
// más de 2 s sin moverse, y se llegaba a «Continuar sin huella» sin haber tomado ninguna foto del pulgar.
// No cambia el cotejo ni el umbral: solo cuándo se toma la foto y qué se registra si no se logra.

/** Lo que mide FPEngine.assessFrame en cada cuadro. */
export interface Medidas { coverage: number; brightness: number; period: number; cohMean: number; motion?: number }
/** ¿El color parece piel? null si no se pudo saber. */
export type Piel = boolean | null | undefined;

const LENTO_MS = 250, ESPERA_LENTO_S = 15, ESPERA_PISTA_S = 10;
const COBERTURA_MIN = 0.3, LUZ_MIN = 0.08;   // los mismos de la captura automática (gatePhoto)
const PICO_MIN = 0.6, FRENTE_MIN = 0.55;     // los mismos de la captura automática del reverso (BACK.shotMin, FOCUS.backVsFront)

/** true si cada cuadro cuesta demasiado. */
export const lento = (ms: number): boolean => ms > LENTO_MS;
/** Cuadros buenos seguidos que se piden antes de la foto. */
export const cuadrosListos = (ms: number, normal: number): number => (lento(ms) ? Math.min(2, normal) : normal);
/** Movimiento tolerado entre dos cuadros: más separados si el teléfono es lento. */
export const movimientoMax = (ms: number): number => (lento(ms) ? 0.08 : 0.05);
/** ¿Hay una yema a la vista y vale la pena tomar la foto igual? Si el color no parece piel decide la persona, con «Capturar ahora». */
export const fotoDirecta = (a: Medidas | null | undefined, piel: Piel): boolean => !!a && piel !== false && a.coverage >= COBERTURA_MIN && a.brightness >= LUZ_MIN && a.period > 0;
/** ¿Ya toca intentar la foto directa, sin esperar el tope de tiempo? */
export const conviene = (ms: number, seg: number): boolean => lento(ms) && seg >= ESPERA_LENTO_S;
/** Recuerda «Capturar ahora» cuando el color no parece piel. */
export const pistaManual = (a: Medidas | null | undefined, piel: Piel, seg: number): string | null =>
  piel === false && a && a.coverage >= COBERTURA_MIN && seg >= ESPERA_PISTA_S ? 'Si tu pulgar ya llena el óvalo, toca «Capturar ahora»' : null;
/** ¿La foto del reverso salió bastante más borrosa de lo esperado? */
export const reversoMovido = (foto: number, pico?: number | null, frente?: number | null): boolean => !!((pico && foto < pico * PICO_MIN) || (frente && foto < frente * FRENTE_MIN));

/** Resumen de los cuadros para la telemetría: solo números. */
export function medidor() {
  let n = 0, sinPiel = 0, conYema = 0, yemaSinPiel = 0, cob = 0, nit = 0, mov = 0, ms = 0, color: ArrayLike<number> | null = null;
  return {
    sumar(a: Medidas, piel: Piel, rgb: ArrayLike<number>, tickMs: number) {
      n++; ms = tickMs || ms; mov += a.motion || 0;
      cob = Math.max(cob, a.coverage || 0); nit = Math.max(nit, a.cohMean || 0);
      if (piel === false) sinPiel++;
      if (a.coverage >= COBERTURA_MIN) { conYema++; if (piel === false) { yemaSinPiel++; color = rgb; } }
    },
    // yema_sin_piel alto = el filtro de color descarta dedos; con_yema bajo = el dedo no estaba en el óvalo
    resumen: () => ({ cuadros: n, sin_piel: sinPiel, con_yema: conYema, yema_sin_piel: yemaSinPiel, cobertura_max: +cob.toFixed(2), nitidez_max: +nit.toFixed(2),
      movimiento: n ? +(mov / n).toFixed(3) : null, ms_cuadro: Math.round(ms), color: color ? Array.from(color, Math.round) : null }),
  };
}
