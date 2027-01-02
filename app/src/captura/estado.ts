// Estado de la captura: qué se guarda, con qué valores parte y qué paso sigue. No toca la pantalla ni la cámara.
import type { Caja, Plantilla } from './motores';
import type { Global, Veredicto } from './veredictos';

/** Dónde está la persona. Con guion: una pausa o espera dentro del paso. */
export type Modo = 'home' | 'starting' | 'card-wait' | 'card' | 'card-weak' | 'card-done'
  | 'finger-wait' | 'finger-intro' | 'finger' | 'finger-pause' | 'finger-done'
  | 'face-wait' | 'face' | 'face-done' | 'sig' | 'result' | 'final' | 'lab';
export type Fase = 'front' | 'sig' | 'back' | 'close';
/** Lo que aún arma la página, sin tipo propio: se precisa al pasar cada paso a componentes. */
type Suelto = Record<string, unknown>;

// ───────── datos de la validación ─────────
export interface Documento {
  front: Suelto | null; back: Suelto | null; close: Suelto | null;
  ocr: { front: Suelto | null; mrz: Suelto | null; check: Suelto | null; status: string };
  frontCanvas?: HTMLCanvasElement | null; sigClose?: Suelto | null; sigFront?: Suelto; weakPrint?: { quality: number; minutiae: number; variant: string };
}
export interface Rostro { card: Suelto | null; result: (Suelto & { verdict?: Veredicto }) | null; status: string }
export interface Firma {
  box: Caja | null; boxAuto: boolean; ref: Suelto | null; refInfo: Suelto | null; tries: Suelto[];
  result: (Suelto & { verdict?: Veredicto }) | null; status: string;
}
export interface Crudo { started: string; closeups: unknown[]; fragments: unknown[]; ua: string; video?: MediaTrackSettings }
export interface Pulgar { joint: { P: number } & Suelto; tpl: Plantilla | null; skipped?: boolean; motivo?: string; verdict?: Veredicto }

export const documentoNuevo = (): Documento => ({ front: null, back: null, close: null, ocr: { front: null, mrz: null, check: null, status: 'pendiente' } });
export const rostroNuevo = (): Rostro => ({ card: null, result: null, status: 'pendiente' });
export const firmaNueva = (): Firma => ({ box: null, boxAuto: false, ref: null, refInfo: null, tries: [], result: null, status: 'pendiente' });
export const crudoNuevo = (): Crudo => ({ started: new Date().toISOString(), closeups: [], fragments: [], ua: navigator.userAgent });

// ───────── avance de cada paso, mientras la cámara está abierta ─────────
export const cedulaEnCurso = () => ({ phase: 'front' as Fase, last: 0, busy: false, stable: 0, prev: null, box: null, boxV: null, best: null, tries: 0, t0: performance.now() });
/** photo: una foto decide; sin él, el recorrido por fragmentos (solo laboratorio). */
export const pulgarEnCurso = <M>(photo: boolean, medidor: M) => ({
  lastAssess: 0, lastFilter: 0, lastCap: 0, thumb: null, marks: null, busy: false, state: null, t0: performance.now(),
  cov: 0, patches: 0, tried: 0, rejects: 0, preview: null, interim: null, flashBad: 0, photo, ready: 0, shotAt: 0, medidor,
});
/** Los desafíos salen en orden al azar: así no sirve un video grabado. */
export const rostroEnCurso = <F>(fa: F, azar = Math.random()) => ({
  fa, last: 0, busy: false, phase: 'center', stable: 0, order: azar < 0.5 ? ['blink', 'turn'] : ['turn', 'blink'], done: [], shots: [],
  ear0: 0, blinkLow: false, turned: false, t0: performance.now(), pts: null, yawSeen: 0, evts: [], eyes: null, eyeHist: [], closedAt: 0, mouthOpen: false,
});
/** La persona siguió sin huella: cuenta como factor sin confirmar. */
export const pulgarOmitido = (motivo: string, tried = 0, fragments = 0) => ({
  skipped: true, motivo, tried, tpl: null, match: null, mosaic: null,
  joint: { P: 0, agree: 0, fragments, positive: 0, inside: 0, evidence: 0, coverage: 0, mirror: false, polarity: 1, rotationDeg: 0, alternatives: [], per: [], outlines: [] },
  verdict: { text: 'No capturada', level: 'warn' } as Veredicto,
});

// ───────── el estado completo ─────────
export interface Estado {
  mode: Modo; looping?: boolean; ending?: boolean;
  stream: MediaStream | null; track: MediaStreamTrack | null;
  /** Huella de la cédula con la que se compara el pulgar. */
  card: Plantilla | null;
  best: Pulgar | null; attempts: Pulgar[]; overall?: Global | null;
  doc: Documento; face: Rostro; sig: Firma; raw?: Crudo;
  cp?: ReturnType<typeof cedulaEnCurso>; fp?: ReturnType<typeof pulgarEnCurso> | null; fc?: ReturnType<typeof rostroEnCurso> | null;
  consent?: { at: string; version: string; text: string; finalidad: string } | null;
  /** Solo en el laboratorio: el punto que se está probando. */
  prueba?: ({ punto: string } & Suelto) | null;
}
export const estadoNuevo = (): Estado => ({ mode: 'home', stream: null, track: null, card: null, attempts: [], best: null, doc: documentoNuevo(), face: rostroNuevo(), sig: firmaNueva() });

// ───────── qué sigue ─────────
type Avance = { best: unknown; face: { result: unknown }; sig: { result: unknown }; prueba?: unknown };
/** Después de un paso: lo primero que falte. También sirve cuando se repite uno solo desde el resultado. */
export function pasoSiguiente(S: Avance): 'laboratorio' | 'pulgar' | 'rostro' | 'firma' | 'resultado' {
  if (S.prueba) return 'laboratorio';
  if (!S.best) return 'pulgar';
  if (!S.face.result) return 'rostro';
  return S.sig.result ? 'resultado' : 'firma';
}
/** Botón «volver» de la cámara. Sin la cédula lista no hay paso anterior. */
export function pasoAnterior(S: { mode: Modo; card: unknown; prueba?: unknown }): 'laboratorio' | 'cedula' | 'pulgar' | 'inicio' {
  if (S.prueba) return 'laboratorio';
  if (S.card && S.mode === 'finger') return 'cedula';
  if (S.card && (S.mode === 'face' || S.mode === 'face-done' || S.mode === 'face-wait')) return 'pulgar';
  return 'inicio';
}
/** Botón «volver» de la firma. */
export const salidaDeFirma = (S: Avance): 'laboratorio' | 'resultado' | 'inicio' =>
  S.prueba ? 'laboratorio' : S.best && S.face.result && S.sig.result ? 'resultado' : 'inicio';
/** El ciclo de dibujo se detiene en las pantallas sin cámara. */
export const usaCamara = (m: Modo): boolean => !['home', 'result', 'final', 'sig', 'lab'].includes(m);

/** Nombre del paso en la telemetría. Cambiarlo corta la comparación con los datos ya guardados. */
const FASES: Record<Fase, string> = { front: 'cedula_frente', sig: 'cedula_firma', back: 'cedula_reverso', close: 'cedula_huella' };
export function nombrePaso(S: { mode?: Modo; cp?: { phase: Fase } | null }): string {
  const m = S.mode || 'home';
  switch (m) {
    case 'home': return 'inicio';
    case 'starting': return 'iniciando_camara';
    case 'card-done': return 'cedula_lista';
    case 'card': case 'card-wait': case 'card-weak': return (S.cp && FASES[S.cp.phase]) || 'cedula_frente';
    case 'finger-done': return 'pulgar_procesando';
    case 'finger': case 'finger-wait': case 'finger-intro': case 'finger-pause': return 'pulgar';
    case 'face': case 'face-wait': case 'face-done': return 'rostro';
    case 'sig': return 'firma';
    case 'result': return 'resultado';
    case 'final': return 'final';
    case 'lab': return 'laboratorio';
  }
}
