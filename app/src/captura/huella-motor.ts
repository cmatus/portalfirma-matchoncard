// El análisis de la huella corre en un worker (huella-worker.ts), así no congela la cámara.
import type { Caja, FPEngine, Imagen, Plantilla } from './motores';
import { type Cuadro, type Final, makeHandler } from './huella-manejador';

const RUTA = '/captura/huella-worker.js';

/** Trabajos que acepta el motor: lo que recibe y lo que devuelve. */
export interface Trabajos {
  locate: [{ gray: Imagen }, { box: Caja | null; score: number; period: number }];
  locateMulti: [{ gray: Imagen }, { box: Caja | null; score: number }];
  card: [{ gray: Imagen; region?: Caja; hint?: Caja | null }, { tpl: Plantilla; box: Caja; score: number; method?: string }];
  setCard: [{ tpl: Plantilla }, { ok: true }];
  frameStart: [{ photo: boolean }, { ok: true }];
  frameAdd: [Record<string, unknown>, Cuadro];
  frameFinish: [Record<string, never>, Final];
}
type Tipo = keyof Trabajos;
type Respuesta = { id: number; ok: true; out: any } | { id: number; ok: false; err: string };
interface Pendiente { type: Tipo; p: any; res(v: any): void; rej(e: Error): void }

export function conectar(E: FPEngine) {
  let worker: Worker | null = null, rid = 0; const pending = new Map<number, Pendiente>();
  const localHandle = makeHandler(E);   // respaldo si el navegador no permite workers
  try {
    worker = new Worker(RUTA);
    worker.onmessage = (ev: MessageEvent<Respuesta>) => { const r = pending.get(ev.data.id); if (!r) return; pending.delete(ev.data.id); if (ev.data.ok) r.res(ev.data.out); else r.rej(new Error(ev.data.err)); };
    // si el worker no arranca (p. ej. no pudo cargar el motor), lo pendiente se resuelve en la página
    worker.onerror = () => { worker = null; for (const [id, r] of pending) { pending.delete(id); call(r.type, r.p).then(r.res, r.rej); } };
  } catch (e) { worker = null; }

  /** Usa el worker de siempre, que recuerda la cédula y las tomas; sin workers, trabaja en la página. */
  function call<K extends Tipo>(type: K, p: Trabajos[K][0]): Promise<Trabajos[K][1]> {
    const w = worker;
    if (w) return new Promise((res, rej) => { const id = ++rid; pending.set(id, { res, rej, type, p }); w.postMessage({ id, type, p }); });
    return new Promise((res, rej) => setTimeout(() => { try { res(localHandle(type, p) as Trabajos[K][1]); } catch (e) { rej(e); } }, 0));
  }
  /** Búsqueda larga en un worker propio, que se cierra al terminar: en el de siempre dejaría esperando a la captura. */
  function callAparte<K extends Tipo>(type: K, p: Trabajos[K][0]): Promise<Trabajos[K][1]> {
    return new Promise((res, rej) => {
      if (!worker) return rej(new Error('Sin workers'));
      const w = new Worker(RUTA);
      w.onmessage = (ev: MessageEvent<Respuesta>) => { w.terminate(); if (ev.data.ok) res(ev.data.out); else rej(new Error(ev.data.err)); };
      w.onerror = () => { w.terminate(); rej(new Error('No se pudo iniciar la búsqueda')); };
      w.postMessage({ id: 1, type, p });
    });
  }
  return Object.freeze({ call, callAparte });
}
