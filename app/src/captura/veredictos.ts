// Qué se decide con cada puntaje. Los umbrales no se cambian sin acuerdo: definen quién queda validado.
export type Nivel = 'ok' | 'warn' | 'bad';
export interface Veredicto { text: string; level: Nivel }
/** Lo que se usa de la comparación de la huella (sesión del motor, huella-motor.js). */
export interface Cotejo { P: number; method?: string; inside: number; fragments: number }

// ───────── huella ─────────
export function verdictOf(J: Cotejo | null | undefined): Veredicto {
  if (!J || (J.method === 'bloque' ? J.inside < 4 : J.fragments < (J.method === 'foto' ? 1 : 3))) return { text: 'Muestra insuficiente', level: 'warn' };
  if (J.P >= 0.99) return { text: 'Coincide', level: 'ok' };
  if (J.P >= 0.9) return { text: 'Coincidencia probable', level: 'warn' };
  if (J.P >= 0.2) return { text: 'No concluyente', level: 'warn' };
  return { text: 'No coincide', level: 'bad' };
}
/** Hoja que se muestra después de la foto del pulgar: [nivel, título, explicación]. */
export function cmpVerdict(P: number): [Nivel, string, string] {
  if (P >= 0.99) return ['ok', 'Coincide', 'La foto del pulgar coincide con la huella de tu cédula.'];
  if (P >= 0.9) return ['ok', 'Coincidencia probable', 'Hay buena evidencia de que es el mismo dedo, pero no alcanza el umbral de 99 %.'];
  if (P >= 0.2) return ['warn', 'No concluyente', 'La evidencia no alcanza para decidir. Prueba otra foto más nítida, con la punta del dedo hacia arriba.'];
  return ['bad', 'No coincide', 'Las crestas del pulgar no calzan con las de tu cédula. Revisa que sea el pulgar derecho.'];
}
/** Probabilidad como porcentaje con coma decimal, sin el signo. */
export const pct = (P: number): string => (P >= 0.999 ? '>99,9' : P <= 0.001 ? '<0,1' : (Math.round(P * 1000) / 10).toString().replace('.', ','));

// ───────── rostro ─────────
/** Distancias euclidianas entre descriptores. Recalibrado con casos reales (genuinos 0,48). */
export const FACE_T = Object.freeze({ match: 0.52, probable: 0.58, unclear: 0.64, tooClose: 0.2 });
export const faceP = (d: number): number => 1 / (1 + Math.exp((d - 0.6) / 0.045));
export function faceVerdict(d: number | null | undefined): Veredicto {
  if (d == null) return { text: 'Sin rostro', level: 'warn' };
  if (d <= FACE_T.match) return { text: 'Coincide', level: 'ok' };
  if (d <= FACE_T.probable) return { text: 'Coincidencia probable', level: 'warn' };
  if (d <= FACE_T.unclear) return { text: 'No concluyente', level: 'warn' };
  return { text: 'No coincide', level: 'bad' };
}

// ───────── los tres factores ─────────
export interface Global extends Veredicto { note: string; finger: Veredicto | null; face: Veredicto | null; sig: Veredicto | null }
/** Lo que no se hizo cuenta como «sin confirmar». */
export const levelOf = (v: Veredicto | null | undefined): Nivel => (v ? v.level : 'warn');
/** Regla: se exigen al menos 2 de 3 factores correctos (huella, rostro, firma). El servidor aplica la misma. */
export function veredictoGlobal(finger: Veredicto | null, face: Veredicto | null, sig: Veredicto | null): Global {
  const factores = [{ nombre: 'la huella', nivel: levelOf(finger) }, { nombre: 'el rostro', nivel: levelOf(face) }, { nombre: 'la firma', nivel: levelOf(sig) }];
  const falla = factores.filter((f) => f.nivel !== 'ok'), [primera] = falla;
  let o: Veredicto & { note: string };
  if (!primera) o = { text: 'Identidad validada', level: 'ok', note: 'Los tres factores coinciden con la cédula.' };
  else if (falla.length === 1) o = { text: 'Validada con observación', level: 'warn', note: `Dos de tres factores coinciden con la cédula; ${primera.nombre} ${primera.nivel === 'bad' ? 'no coincide' : 'no se pudo confirmar'}.` };
  else o = { text: 'No validada', level: 'bad', note: `Se necesitan al menos 2 de 3 factores correctos; ${falla.map((f) => f.nombre).join(', ').replace(/, ([^,]*)$/, ' y $1')} no se confirmaron.` };
  return { ...o, finger, face, sig };
}
