// Firma desde la foto del frente, sin acercamiento: la hoja donde la persona confirma o ajusta el recuadro.
// Dibuja en la hoja de la página actual; al pasar a componentes de Next esto será un componente.
import { CALIDAD_MIN } from './cedula-firma';
import type { Caja } from './motores';

/** «toque»: la persona empezó a tocar. «persona»: soltó tras mover. false: lo puso la página. */
type Quien = 'toque' | 'persona' | false;
type Referencia = { quality: number };
interface Opciones<R extends Referencia = any> {
  foto: HTMLCanvasElement;
  listo: Promise<Caja | null>;
  inicial(): Caja;
  probar(caja: Caja): R | null;
  si(caja: Caja, ajustado: boolean, referencia: R): void;
  rehacer(): void;
}

// Medido en producción (13 validaciones, 10–15 dic): el recorte automático del frente salió bien en 13 de 13;
// el acercamiento, en 9 de 13. Ya no se pide foto de cerca: se muestra lo encontrado en la foto del frente y la
// persona puede mover o agrandar el recuadro sobre esa misma foto.
// Encendido en /demo y en los links reales desde 2026-12-16 (probado en teléfono por el usuario). El laboratorio
// (?prueba=1) sigue con el acercamiento. Para volver al flujo anterior en los links: FIRMA_FRENTE_EN_LINKS = false.
const FIRMA_FRENTE_EN_LINKS = true;
const ESPERA_MAX_MS = 10000;     // si el rostro y la firma tardan más (motor facial lento), se muestra la zona habitual
export function firmaDelFrente(): boolean {
  if (new URLSearchParams(location.search).get('prueba') === '1') return false;   // laboratorio: sus puntos esperan el acercamiento
  return FIRMA_FRENTE_EN_LINKS || !document.documentElement.classList.contains('real');
}

// ── recuadro ajustable sobre una foto ya tomada (sirve igual para la huella) ──
// cv: <canvas> visible · foto: canvas con la foto completa · caja: {x,y,w,h} en px de la foto
// Arrastrar dentro mueve; arrastrar una esquina cambia el tamaño. alCambiar(caja, quien): quien = 'toque' (empezó a tocar, caja null),
// 'persona' (soltó tras mover) o false (la página puso la caja).
export function editorRecuadro(cv: HTMLCanvasElement, foto: HTMLCanvasElement, caja: Caja, alCambiar?: (caja: Caja | null, quien: Quien) => void) {
  // V: la parte de la foto que se muestra (zoom). Por defecto, la foto entera; enfocar(V) acerca la vista.
  let W = foto.width, H = foto.height, V = { x: 0, y: 0, w: W, h: H }, sc = 1, b: Caja = null!, arr: { modo: string; p0: { x: number; y: number }; b0: Caja } | null = null, activo = true;
  let g = cv.getContext('2d')!;
  function recortarCaja(c: Caja): Caja {   // dentro de la vista y con tamaño mínimo
    let mw = Math.min(V.w, W * 0.05), mh = Math.min(V.h, H * 0.05);
    let w = Math.max(mw, Math.min(V.w, c.w)), h = Math.max(mh, Math.min(V.h, c.h));
    return { x: Math.max(V.x, Math.min(V.x + V.w - w, c.x)), y: Math.max(V.y, Math.min(V.y + V.h - h, c.y)), w: w, h: h };
  }
  function medir() { sc = 900 / V.w; cv.width = 900; cv.height = Math.max(1, Math.round(V.h * sc)); }
  function dibujar() {
    g.drawImage(foto, V.x, V.y, V.w, V.h, 0, 0, cv.width, cv.height);
    if (!activo) return;   // mientras se busca: solo la foto
    let x = (b.x - V.x) * sc, y = (b.y - V.y) * sc, w = b.w * sc, h = b.h * sc, k = cv.width / Math.max(1, cv.getBoundingClientRect().width || cv.width);
    g.fillStyle = 'rgba(0,0,0,.45)';   // fuera del recuadro, oscurecido
    g.fillRect(0, 0, cv.width, y); g.fillRect(0, y + h, cv.width, cv.height - y - h); g.fillRect(0, y, x, h); g.fillRect(x + w, y, cv.width - x - w, h);
    g.lineWidth = 3 * k; g.strokeStyle = '#3FD49A'; g.strokeRect(x, y, w, h);
    g.fillStyle = '#3FD49A'; g.strokeStyle = '#fff'; g.lineWidth = 2 * k;
    [[x, y], [x + w, y], [x, y + h], [x + w, y + h]].forEach(function (p) { g.beginPath(); g.arc(p[0], p[1], 10 * k, 0, 6.2832); g.fill(); g.stroke(); });
  }
  function punto(e: PointerEvent) { let r = cv.getBoundingClientRect(); return { x: V.x + (e.clientX - r.left) / r.width * V.w, y: V.y + (e.clientY - r.top) / r.height * V.h, k: V.w / r.width }; }
  cv.style.touchAction = 'none';
  cv.onpointerdown = function (e) {
    if (!activo) return; e.preventDefault();
    if (alCambiar) alCambiar(null, 'toque');   // la persona tomó el control: el ajuste automático ya no lo mueve
    let p = punto(e), radio = 32 * p.k, esq = null as { k: string; d: number } | null;   // ~32 px de pantalla alrededor de cada esquina
    ([['nw', b.x, b.y], ['ne', b.x + b.w, b.y], ['sw', b.x, b.y + b.h], ['se', b.x + b.w, b.y + b.h]] as [string, number, number][]).forEach(function (c) {
      let d = Math.hypot(p.x - c[1], p.y - c[2]); if (d < radio && (!esq || d < esq.d)) esq = { k: c[0], d: d };
    });
    let dentro = p.x >= b.x && p.x <= b.x + b.w && p.y >= b.y && p.y <= b.y + b.h;
    if (!esq && !dentro) { b = recortarCaja({ x: p.x - b.w / 2, y: p.y - b.h / 2, w: b.w, h: b.h }); dibujar(); }   // toque fuera: lleva el recuadro ahí
    arr = { modo: esq ? esq.k : 'mover', p0: p, b0: { x: b.x, y: b.y, w: b.w, h: b.h } };
    try { cv.setPointerCapture(e.pointerId); } catch (er) {}
  };
  cv.onpointermove = function (e) {
    if (!arr) return;
    let p = punto(e), dx = p.x - arr.p0.x, dy = p.y - arr.p0.y, o = arr.b0, x0 = o.x, y0 = o.y, x1 = o.x + o.w, y1 = o.y + o.h, m = arr.modo;
    let mw = Math.min(V.w, W * 0.05), mh = Math.min(V.h, H * 0.05);
    if (m === 'mover') { b = recortarCaja({ x: o.x + dx, y: o.y + dy, w: o.w, h: o.h }); dibujar(); return; }
    if (m.indexOf('w') >= 0) x0 = Math.max(V.x, Math.min(x1 - mw, x0 + dx)); else x1 = Math.min(V.x + V.w, Math.max(x0 + mw, x1 + dx));
    if (m.indexOf('n') >= 0) y0 = Math.max(V.y, Math.min(y1 - mh, y0 + dy)); else y1 = Math.min(V.y + V.h, Math.max(y0 + mh, y1 + dy));
    b = { x: x0, y: y0, w: x1 - x0, h: y1 - y0 }; dibujar();
  };
  cv.onpointerup = cv.onpointercancel = function () { if (!arr) return; arr = null; if (alCambiar) alCambiar(api.caja(), 'persona'); };
  let api = {
    caja: function (): Caja { return { x: Math.round(b.x), y: Math.round(b.y), w: Math.round(b.w), h: Math.round(b.h) }; },
    poner: function (c: Caja) { b = recortarCaja(c); dibujar(); if (alCambiar) alCambiar(api.caja(), false); },
    activar: function (si: boolean) { activo = !!si; dibujar(); },
    // acercar la vista a una zona de la foto (px de la foto); null = foto entera
    enfocar: function (z: Caja | null) {
      V = z ? { x: Math.max(0, z.x), y: Math.max(0, z.y), w: Math.min(W - Math.max(0, z.x), z.w), h: Math.min(H - Math.max(0, z.y), z.h) } : { x: 0, y: 0, w: W, h: H };
      medir(); b = recortarCaja(b); dibujar();
    }
  };
  medir(); b = recortarCaja(caja); dibujar();
  return api;
}
// zona ampliada alrededor de la firma para ajustarla: ~1,8 × el ancho del recuadro (mín. 55 % de la cédula) y
// ~2,6 × su alto, sin salir de la foto. La firma está siempre en la parte de abajo: no hace falta la cédula entera.
function zonaAjuste(c: Caja, W: number, H: number): Caja {
  if (c.y + c.h / 2 < H * 0.45) return { x: 0, y: 0, w: W, h: H };   // recuadro arriba (no es la firma): la foto entera para buscarla
  let w = Math.min(W, Math.max(c.w * 1.8, W * 0.55)), h = Math.min(H, Math.max(c.h * 2.6, w * 0.38));
  let x = Math.max(0, Math.min(W - w, c.x + c.w / 2 - w / 2)), y = Math.max(0, Math.min(H - h, c.y + c.h / 2 - h / 2));
  return { x: x, y: y, w: w, h: h };
}
// vista ampliada del recorte (en la cédula completa la firma se ve chica)
function dibujarRecorte(zc: HTMLCanvasElement, foto: HTMLCanvasElement, c: Caja) {
  let bw = Math.max(1, c.w), bh = Math.max(1, c.h), zw = 640, zh = Math.max(60, Math.min(280, Math.round(zw * bh / bw)));
  zc.width = zw; zc.height = zh; let z = zc.getContext('2d')!; z.fillStyle = '#f4f4f4'; z.fillRect(0, 0, zw, zh);
  let k = Math.min(zw / bw, zh / bh), dw = bw * k, dh = bh * k; z.drawImage(foto, c.x, c.y, bw, bh, (zw - dw) / 2, (zh - dh) / 2, dw, dh);
}

// hoja de la firma del frente: la foto ya tomada aparece al instante con «Buscando tu firma…»; cuando la página
// la ubica, se muestra el recuadro para confirmar o ajustar. Sin acercamiento.
//   o.foto: canvas del frente · o.listo: Promise<caja|null> · o.inicial(): caja de la zona habitual
//   o.probar(caja) → refInfo|null (arma la referencia con esa caja) · o.si(caja, ajustado, refInfo) · o.rehacer()
// Devuelve { sugerir(caja) }: la página puede mejorar el recuadro (rótulo OCR) mientras la persona no lo haya tocado.
export function confirmarFirmaFrente(hoja: HTMLElement, o: Opciones) {
  // dos vistas, sin scroll y con los botones siempre a mano:
  //  «resumen»: la firma encontrada en grande + [Ajustar] [Sí, es mi firma]
  //  «ajustar»: la foto del frente con el recuadro para mover/agrandar + [Volver a tomar] [Listo]
  let listo = false, tocado = false, avisoDebil = false, fin = false, vistaAct: 'espera' | 'resumen' | 'ajustar' = 'espera';
  hoja.hidden = false;
  hoja.innerHTML = '<b id="sfTit">Frente listo ✓</b>' +
    '<p class="muted" id="sfTxt" style="font-size:14px;margin:0">Buscando tu firma en la foto…</p>' +
    '<div class="sigedit" id="sfFoto"><canvas id="sfCv" aria-label="Foto del frente de tu cédula"></canvas>' +
    '<div class="sigedit-espera" id="sfEspera"><span class="busy">Buscando tu firma…</span></div></div>' +
    '<div class="sigzoom sigzoom-grande" id="sfZoomBox" hidden><canvas id="sfZoom" aria-label="Tu firma"></canvas></div>' +
    '<p class="sigedit-aviso" id="sfAviso" hidden></p>' +
    '<div class="row" id="sfBtns" hidden><button class="btn" id="sfIzq"></button><button class="btn primary" id="sfDer"></button></div>';
  let q = function <T extends HTMLElement = HTMLElement>(s: string) { return hoja.querySelector<T>(s)!; }, zc = q<HTMLCanvasElement>('#sfZoom');
  const ed = editorRecuadro(q<HTMLCanvasElement>('#sfCv'), o.foto, o.inicial(), function (c, quien) { if (quien) { tocado = true; avisoDebil = false; q('#sfAviso').hidden = true; } if (c) dibujarRecorte(zc, o.foto, c); });
  ed.activar(false);
  function aviso(t: string | null) { let a = q('#sfAviso'); a.hidden = !t; a.textContent = t || ''; }
  function vista(v: 'resumen' | 'ajustar', texto?: string) {
    vistaAct = v; aviso(null);
    q('#sfEspera').hidden = true; q('#sfBtns').hidden = false;
    q('#sfFoto').hidden = v !== 'ajustar'; q('#sfZoomBox').hidden = v !== 'resumen';
    if (v === 'resumen') {
      q('#sfTit').textContent = '¿Esta es tu firma?';
      q('#sfTxt').textContent = texto || 'Revisa que se vea completa. Si falta una parte, toca Ajustar.';
      q('#sfIzq').textContent = 'Ajustar'; q('#sfDer').textContent = 'Sí, es mi firma';
      dibujarRecorte(zc, o.foto, ed.caja());
    } else {
      q('#sfTit').textContent = texto ? '¿Dónde está tu firma?' : 'Ajusta el recuadro';
      q('#sfTxt').textContent = texto || 'Arrastra el recuadro sobre tu firma y agrándalo desde las esquinas.';
      q('#sfIzq').textContent = 'Volver a tomar'; q('#sfDer').textContent = 'Listo';
      ed.enfocar(zonaAjuste(ed.caja(), o.foto.width, o.foto.height)); ed.activar(true);   // zoom a la zona de la firma, no la cédula entera
    }
  }
  function mostrar(caja: Caja | null) {
    if (listo || fin) return; listo = true; clearTimeout(t);
    ed.poner(caja || o.inicial()); ed.activar(true);
    if (caja) vista('resumen'); else vista('ajustar', 'No encontramos tu firma. Arrastra el recuadro sobre ella y agrándalo desde las esquinas.');
  }
  let t = setTimeout(function () { mostrar(null); }, ESPERA_MAX_MS);
  Promise.resolve(o.listo).catch(function () { return null; }).then(function (c) { mostrar(c || null); });
  function confirmar() {
    let c = ed.caja(), ri = o.probar(c);
    if (!ri) { if (vistaAct !== 'ajustar') vista('ajustar'); aviso('No vemos tinta dentro del recuadro: muévelo sobre tu firma.'); return; }
    if (!(ri.quality >= CALIDAD_MIN)) {
      // recorte débil: no se acepta el recuadro automático sin que la persona lo ponga sobre su firma
      if (!tocado) { vista('ajustar'); aviso('Este recorte no se ve como una firma. Mueve el recuadro sobre tu firma, o toca «Volver a tomar».'); return; }
      // ya lo ajustó: puede ser una firma muy tenue. Se avisa una vez y se deja seguir (queda «por confirmar»)
      if (!avisoDebil) { avisoDebil = true; aviso('Se ve poco clara. Toca Ajustar y vuelve a tomar la foto con más luz, o «Sí, es mi firma» para seguir así.'); return; }
    }
    fin = true; hoja.hidden = true; o.si(c, tocado, ri);
  }
  q('#sfIzq').onclick = function () {
    if (vistaAct === 'resumen') vista('ajustar');
    else { fin = true; hoja.hidden = true; o.rehacer(); }
  };
  q('#sfDer').onclick = function () {
    if (vistaAct === 'resumen') { confirmar(); return; }
    // «Listo»: se revisa el recorte y se vuelve al resumen para confirmarlo
    if (!o.probar(ed.caja())) { aviso('No vemos tinta dentro del recuadro: muévelo sobre tu firma.'); return; }
    vista('resumen', 'Así quedó tu firma. ¿Se ve completa?');
  };
  return { sugerir: function (c: Caja | null) { if (c && listo && !tocado && !fin) { ed.poner(c); if (vistaAct === 'resumen') dibujarRecorte(zc, o.foto, ed.caja()); } } };
}
