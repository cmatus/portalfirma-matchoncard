// Tipos de los motores (public/captura/motores/, JavaScript que no se modifica sin acuerdo). Solo lo que usa la captura.
export interface Caja { x: number; y: number; w: number; h: number }
/** Imagen en gris, valores 0..1. */
export interface Imagen { w: number; h: number; data: Float32Array }
/** Blanco y negro: 1 = tinta. */
export interface Binaria { w: number; h: number; data: Uint8Array }
type Mascara = Binaria & { s: number };
/** Transformación de la huella en vivo a la de la cédula. */
export interface Transformacion { s: number; rot: number; c: number; sn: number; tx: number; ty: number }

// ───────── FPEngine: huella ─────────
export interface Plantilla {
  w: number; h: number; scale: number; quality: number; areaPx: number; pattern: string; invert: boolean;
  minutiae: { x: number; y: number; t: number; type: string }[];
  singular: { x: number; y: number; type: string }[];
  maskSmall: Mascara;
  images: { enh: Imagen; mask: Uint8Array; skel: Uint8Array; bin: Uint8Array };
}
export interface Fragmento { tpl: Plantilla; T: Transformacion }
export interface Conjunto {
  P: number; logit: number; evidence: number; mirror: boolean; polarity: number; rotationDeg: number;
  fragments: number; inside: number; positive: number; coverage: number; covGrid: Mascara | null;
  alternatives: { mirror: boolean; evidence: number; rotationDeg: number; positive: number; inside: number }[];
  per: { llr: number; outside: boolean; feat?: unknown; T: Transformacion | null }[];
}
export interface Cuadro { coverage: number; cohMean: number; period: number; sharpness: number; brightness: number; thumb: Float32Array }
export interface Escaneo { add(t: Plantilla | null): { accepted: boolean; patches: number }; fragments(): Fragmento[] }
interface OpcionesAnalisis { mirror?: boolean; invert?: boolean; roi?: Binaria; maskCoh?: number; maskStd?: number; maskPer?: number }
interface OpcionesCotejo { scales?: number[]; tile?: number; peaks?: number; rotRange?: number }
export interface FPEngine {
  version: string;
  fromRGBA(rgba: Uint8ClampedArray, w: number, h: number, canal: 'g' | 'gb' | 'lum'): Imagen;
  locateFingerprint(g: Imagen): { box: Caja | null; score: number; candidates: { period: number }[] };
  cropPrint(g: Imagen): { gray: Imagen; roi: Binaria; box: Caja; fill: number } | null;
  analyze(g: Imagen, o: OpcionesAnalisis): Plantilla;
  assessFrame(g: Imagen): Cuadro;
  crop(g: Imagen, x: number, y: number, w: number, h: number): Imagen;
  resize(g: Imagen, w: number, h: number): Imagen;
  createScan(): Escaneo;
  jointVerify(card: Plantilla, f: Fragmento[], o: OpcionesCotejo): Conjunto;
  tileFragments(f: Fragmento[], lado: number): Fragmento[];
  match(card: Plantilla, t: Plantilla, o: { trials: number }): unknown;
}

// ───────── SigEngine: firma ─────────
/** Pieza de tinta conectada. */
export interface Pieza { id: number; n: number; x0: number; y0: number; x1: number; y1: number }
export interface Trazos { bin: Binaria; strokeW: number; inkRatio: number; quality: number; threshold: number }
export interface SigEngine {
  version: string;
  extractReference(rgba: Uint8ClampedArray, w: number, h: number, o: { keepBorder?: boolean; radius?: number }): Trazos;
  components(b: Binaria): { lab: Int32Array; comps: Pieza[] };
  dilate(b: Binaria, r: number): Binaria;
  thin(b: Binaria): Binaria;
  describe(b: Binaria): unknown;
}

declare global {
  interface Window {
    FPEngine: FPEngine;
    SigEngine: SigEngine;
    faceapi?: any;   // face-api se carga bajo demanda y no trae tipos para usarla como script
  }
}
