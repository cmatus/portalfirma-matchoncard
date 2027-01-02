// Worker de la huella: carga FPEngine y responde { id, type, p } con { id, ok, out } o { id, ok: false, err }.
// Se compila a public/captura/huella-worker.js. Su CSP está en next.config.ts: no tiene acceso a la red.
import type { FPEngine } from './motores';
import { makeHandler } from './huella-manejador';

const yo = self as unknown as { FPEngine: FPEngine; importScripts(ruta: string): void; postMessage(m: unknown): void; onmessage: ((ev: MessageEvent) => void) | null };
yo.importScripts('/captura/motores/fpengine.js');
const handle = makeHandler(yo.FPEngine);
yo.onmessage = (ev) => {
  const { id, type, p } = ev.data;
  try { yo.postMessage({ id, ok: true, out: handle(type, p) }); } catch (e) { yo.postMessage({ id, ok: false, err: (e as Error).message }); }
};
