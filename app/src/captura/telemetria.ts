// Telemetría de la captura: registra los pasos que hace cada persona en /demo, el laboratorio y los links.
// En qué paso está, cuánto tarda, cuántos intentos, si la cámara funcionó, el resultado de cada factor, el dispositivo
// y dónde abandona. Sirve para saber si las fotos se logran bien y en qué equipos falla.
//
// NUNCA envía imágenes, el RUN, nombres, plantillas de huella ni la URL (lleva el token del enlace). Solo números,
// estados y textos de la interfaz.
//
// Se compila aparte (public/captura/telemetria.js) y se carga primero, para registrar también los errores de los demás
// scripts. Cuando la captura pase a componentes, cada uno llamará a evento() y el «adaptador legacy» se borra.
type Datos = Record<string, any>;
interface Evento { tipo: string; paso: string | null; en: string; t_ms: number; datos: Datos | null }
/** Lo que entrega la página legacy para leer su estado. */
interface Fuentes { estado(): unknown; api?(): unknown; perfil?(): unknown }
type Marca = { brand: string; version: string };
/** Datos del equipo que solo entrega Chrome. */
type Navegador = Navigator & { connection?: Datos; deviceMemory?: number; userAgentData?: { platform?: string; getHighEntropyValues?(claves: string[]): Promise<Datos> } };

let ENDPOINT = '/v1/telemetria';
let LOTE_MAX = 40;             // eventos por envío (la API acepta hasta 50)
let CADA_MS = 5000;            // envío periódico
let TOPE_EVENTOS = 900;        // por sesión: evita que un teléfono trabado inunde la base
let TOPE_INDICACIONES = 200;   // los textos de guía cambian seguido mientras se escanea el dedo

let t0 = Date.now();
let sesionId = uuid();
let visitante = (function () {
  try {
    let v = localStorage.getItem('moc.tel.visitante');
    if (!v || !/^[0-9a-f-]{36}$/.test(v)) { v = uuid(); localStorage.setItem('moc.tel.visitante', v); }
    return v;
  } catch (e) { return null; }
})();
let modo = /\/captura\/[A-Za-z0-9_-]{30,64}\/?$/.test(location.pathname) ? 'firma'
  : new URLSearchParams(location.search).get('prueba') === '1' ? 'laboratorio' : 'demo';

let cola: Evento[] = [], total = 0, indicaciones = 0, sesionCaptura: string | null = null, enviando = false, cerrada = false;

function uuid(): string {
  if (crypto.randomUUID) return crypto.randomUUID();
  let b = crypto.getRandomValues(new Uint8Array(16)); b[6] = (b[6] & 15) | 64; b[8] = (b[8] & 63) | 128;
  let h = Array.from(b, function (x) { return (x + 256).toString(16).slice(1); }).join('');
  return h.slice(0, 8) + '-' + h.slice(8, 12) + '-' + h.slice(12, 16) + '-' + h.slice(16, 20) + '-' + h.slice(20);
}
let txt = function (s: unknown, n?: number) { return s == null ? null : String(s).replace(/\s+/g, ' ').trim().slice(0, n || 160); };
let num = function (x: unknown, d?: number) { return typeof x === 'number' && isFinite(x) ? +x.toFixed(d == null ? 4 : d) : null; };

function evento(tipo: string, datos?: Datos | null, paso?: string | null) {
  if (cerrada || total >= TOPE_EVENTOS) return;
  total++;
  cola.push({ tipo: String(tipo).slice(0, 40), paso: paso || pasoActual || null, en: new Date().toISOString(), t_ms: Date.now() - t0, datos: datos || null });
  if (cola.length >= LOTE_MAX) enviar(false);
}

function cuerpo(lote: Evento[]): string {
  return JSON.stringify({ sesion_id: sesionId, visitante: visitante, modo: modo, sesion_captura: sesionCaptura, eventos: lote });
}
function enviar(alSalir: boolean) {
  if (!cola.length || (enviando && !alSalir)) return;
  let lote = cola.splice(0, LOTE_MAX);
  if (alSalir) {
    // al cerrar la pestaña: sendBeacon sobrevive a la descarga de la página
    let ok = false;
    try { ok = navigator.sendBeacon && navigator.sendBeacon(ENDPOINT, new Blob([cuerpo(lote)], { type: 'application/json' })); } catch (e) {}
    if (!ok) try { fetch(ENDPOINT, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: cuerpo(lote), keepalive: true }); } catch (e) {}
    if (cola.length) enviar(true);
    return;
  }
  enviando = true;
  fetch(ENDPOINT, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: cuerpo(lote), keepalive: true })
    .then(function (r) { if (r.status >= 500 || r.status === 429) cola = lote.concat(cola); })   // se reintenta en el próximo envío
    .catch(function () { cola = lote.concat(cola); })
    .then(function () { enviando = false; });
}
setInterval(function () { enviar(false); }, CADA_MS);

// ───────── dispositivo ─────────
function dispositivo(): Datos {
  let n = navigator as Navegador, s = screen, c = n.connection || {};
  let ua = n.userAgent, ipad = n.platform === 'MacIntel' && n.maxTouchPoints > 1;
  let movil = /Android|iPhone|iPad|iPod|Mobile/i.test(ua) || ipad;
  let d: Datos = {
    ua: txt(ua, 400),
    tipo: /iPad|Tablet/i.test(ua) || ipad || (/Android/i.test(ua) && !/Mobile/i.test(ua)) ? 'tablet' : movil ? 'movil' : 'escritorio',
    escritorio_qr: document.documentElement.classList.contains('pc'),
    pantalla: [s.width, s.height], ventana: [innerWidth, innerHeight], dpr: num(devicePixelRatio, 2),
    tactil: n.maxTouchPoints || 0, nucleos: n.hardwareConcurrency || null, memoria_gb: n.deviceMemory || null,
    red: c.effectiveType ? { tipo: c.effectiveType, mbps: c.downlink, rtt: c.rtt, ahorro: !!c.saveData } : null,
    idioma: n.language, zona: (function () { try { return Intl.DateTimeFormat().resolvedOptions().timeZone; } catch (e) { return null; } })(),
    https: isSecureContext, camara_api: !!(n.mediaDevices && n.mediaDevices.getUserMedia),
    app_instalada: matchMedia('(display-mode: standalone)').matches,
    origen: document.referrer ? (function () { try { return new URL(document.referrer).hostname; } catch (e) { return null; } })() : null,
  };
  return d;
}
function inicio() {
  let d = dispositivo();
  // Chrome/Android entrega el modelo y la versión exacta del sistema solo si se piden
  let uad = (navigator as Navegador).userAgentData;
  if (uad && uad.getHighEntropyValues) {
    uad.getHighEntropyValues(['model', 'platformVersion', 'fullVersionList']).then(function (h: any) {
      d.modelo = h.model || null; d.so_version = h.platformVersion || null; d.plataforma = uad.platform || null;
      d.navegadores = (h.fullVersionList || []).filter(function (b: Marca) { return !/Not.?A.?Brand/i.test(b.brand); }).map(function (b: Marca) { return b.brand + ' ' + b.version; }).slice(0, 4);
    }).catch(function () {}).then(function () { evento('sesion_inicio', d, 'inicio'); enviar(false); });
  } else { evento('sesion_inicio', d, 'inicio'); enviar(false); }
}

// ───────── ciclo de vida de la página ─────────
let ocultaDesde = 0;
document.addEventListener('visibilitychange', function () {
  if (document.hidden) { ocultaDesde = Date.now(); evento('pagina_oculta'); enviar(true); }
  else if (ocultaDesde) { evento('pagina_visible', { ms_oculta: Date.now() - ocultaDesde }); ocultaDesde = 0; }
});
addEventListener('pagehide', function () { evento('salida', { ultimo_paso: pasoActual, ms_total: Date.now() - t0 }); enviar(true); });
addEventListener('error', function (e) {
  // errores de scripts de otros dominios llegan sin detalle ("Script error.")
  evento('error_js', { mensaje: txt(e.message, 200), archivo: txt((e.filename || '').replace(location.origin, '').replace(/\/captura\/[^/?#]+/, '/captura/…'), 120), linea: e.lineno || null, columna: e.colno || null });
});
addEventListener('unhandledrejection', function (e) {
  let r = e.reason; evento('error_promesa', { mensaje: txt(r && (r.message || r.name) || r, 200), nombre: r && r.name || null });
});

// ───────── interacción con la página (por DOM, sin tocar la página) ─────────
document.addEventListener('change', function (e) {
  let el = e.target as HTMLInputElement | null; if (!el || !el.id) return;
  if (el.id === 'consent') evento('consentimiento', { aceptado: !!el.checked });
  else if (el.id === 'fbCard' || el.id === 'fbFinger') evento('respaldo_foto', { cual: el.id === 'fbCard' ? 'cedula' : 'pulgar', con_archivo: !!(el.files && el.files.length) });
}, true);
document.addEventListener('click', function (e) {
  let o = e.target as Element | null, b = o && o.closest && o.closest<HTMLElement>('button, a.btn');
  if (!b) return;
  // solo botones con id (los de la interfaz) o los de repetir/enviar; nunca el texto de un enlace externo
  let id = b.id || (b.closest('.yo .ph') ? 'repetir_' + b.dataset.k : null);
  if (!id && /^(Repetir|Enviar|Reintentar)/.test((b.textContent || '').trim())) id = txt(b.textContent, 40);
  if (id) evento('boton', { id: id });
}, true);

// ───────── adaptador legacy: lee el estado de validacion_3_pasos.html ─────────
// Se borra cuando la captura pase a componentes (cada uno llamará a evento()).
let L: Fuentes | null = null, pasoActual: string | null = 'inicio', pasoDesde = Date.now(), visto: Datos = {};
let FASES_CEDULA: Record<string, string> = { front: 'cedula_frente', sig: 'cedula_firma', back: 'cedula_reverso', close: 'cedula_huella' };
function pasoDe(S: any) {
  let m = S.mode || 'home';
  if (m === 'home') return 'inicio';
  if (m === 'starting') return 'iniciando_camara';
  if (m === 'card-done') return 'cedula_lista';
  if (m === 'card' || m.indexOf('card-') === 0) return FASES_CEDULA[S.cp && S.cp.phase] || 'cedula_frente';
  if (m.indexOf('finger') === 0) return m === 'finger-done' ? 'pulgar_procesando' : 'pulgar';
  if (m.indexOf('face') === 0) return 'rostro';
  if (m === 'sig') return 'firma';
  if (m === 'result') return 'resultado';
  if (m === 'final') return 'final';
  if (m === 'lab') return 'laboratorio';
  return txt(m, 30);
}
function cambio(clave: string, valor: unknown): boolean { if (visto[clave] === valor) return false; visto[clave] = valor; return true; }
// visible = ni él ni un contenedor tiene [hidden] (offsetParent no sirve: la cámara usa position:fixed)
function textoDe(sel: string) { let el = document.querySelector(sel); return el && !el.closest('[hidden]') ? txt(el.textContent, 200) : null; }

function revisar() {
  let S: any; try { S = L!.estado(); } catch (e) { return; }
  if (!S) return;
  // paso
  let p = pasoDe(S);
  if (p !== pasoActual) {
    let antes = pasoActual, ms = Date.now() - pasoDesde;
    pasoActual = p; pasoDesde = Date.now();
    evento('paso', { desde: antes, ms_en_anterior: ms, subestado: txt(S.mode, 30), laboratorio: S.prueba ? txt(S.prueba.punto, 20) : undefined }, p);
  }
  // cámara: cada pista nueva (trasera/frontal)
  if (S.track && cambio('track', S.track)) {
    let st: any = {}, cap: any = {};
    try { st = S.track.getSettings() || {}; } catch (e) {}
    try { cap = S.track.getCapabilities ? S.track.getCapabilities() || {} : {}; } catch (e) {}
    evento('camara', { lado: st.facingMode || null, ancho: st.width || null, alto: st.height || null, fps: num(st.frameRate, 1), zoom: num(st.zoom, 2),
      linterna: !!cap.torch, enfoque: cap.focusMode ? cap.focusMode.join(',') : null, zoom_max: cap.zoom ? num(cap.zoom.max, 2) : null });
  }
  let D = S.doc || {};
  if (D.front && cambio('front', D.front)) evento('cedula_frente', { nitidez: num(D.front.sharp), nitidez_foto: num(D.front.shotSharp), ancho: D.front.w, alto: D.front.h });
  if (D.sigFront && cambio('sigFront', D.sigFront)) {   // firma desde la foto del frente (cedula-firma.js)
    let SF = D.sigFront, TT = SF.tiempos || {};
    evento('cedula_firma_frente', { hallada: !!SF.hallada, ajustado: !!SF.ajustado, calidad: SF.calidad != null ? SF.calidad : null,
      ms_rafaga: TT.rafaga != null ? TT.rafaga : null, ms_rostro: TT.rostro != null ? TT.rostro : null, ms_firma: TT.firma != null ? TT.firma : null, ms_analisis: TT.analisis != null ? TT.analisis : null });
  }
  if (D.back && cambio('back', D.back)) evento('cedula_reverso', { ancho: D.back.w, alto: D.back.h, nitidez_foto: num(D.back.shotSharp), movida: !!D.back.movida });
  if (D.close && cambio('close', D.close)) {
    let c = S.card || {};
    evento('cedula_huella', { intentos: D.close.tries || null, desde_reverso: !!D.close.fromBack, calidad: c.quality != null ? c.quality : null,
      puntos: c.minutiae ? c.minutiae.length : null, patron: txt(c.pattern, 30), debil: !!D.weakPrint });
  }
  if (D.ocr && D.ocr.status !== 'pendiente' && cambio('ocr', D.ocr.status)) evento('lectura_cedula', { estado: txt(D.ocr.status, 30), run_leido: !!((D.ocr.front && D.ocr.front.run) || (D.ocr.mrz && D.ocr.mrz.run)) });
  // pulgar
  if (S.best && cambio('best', S.best)) {
    let B = S.best, J = B.joint || {}, F = S.fp || {};
    evento('pulgar_resultado', { omitido: !!B.skipped, motivo: txt(B.motivo, 40), probabilidad: B.skipped ? null : num(J.P),
      fotogramas: J.fragments != null ? J.fragments : null, coinciden: J.agree != null ? J.agree : null,
      revisados: F.tried != null ? F.tried : B.tried || null, aceptados: F.patches != null ? F.patches : null, rechazos: F.rejects != null ? F.rejects : null,
      ms: F.t0 ? Math.round(performance.now() - F.t0) : null, cobertura: num(B.coverage, 3) });
  }
  // rostro
  let R = S.face && S.face.result;
  if (R && cambio('face', R)) {
    evento('rostro_resultado', { probabilidad: num(R.P), distancia: num(R.distance, 3), prueba_de_vida: !!(R.liveness && R.liveness.ok),
      desafios: R.liveness && R.liveness.challenges ? R.liveness.challenges.join(',') : null, fotos: R.selfies ? R.selfies.length : null,
      alertas: R.flags ? R.flags.length : 0, rostros_cedula: R.cardFaces != null ? R.cardFaces : null, nivel: R.verdict ? R.verdict.level : null });
  }
  // firma
  let G = S.sig && S.sig.result;
  if (G && cambio('sig', G)) evento('firma_resultado', { parecido: G.match != null ? G.match : null, nivel: G.verdict ? G.verdict.level : null, intentos: S.sig.tries ? S.sig.tries.length : null, fuente: txt(S.sig.source, 20) });
  // resultado global
  let O = S.overall;
  if (O && cambio('overall', O)) evento('resultado', { nivel: O.level, texto: txt(O.text, 60), huella: O.finger ? O.finger.level : null, rostro: O.face ? O.face.level : null, firma: O.sig ? O.sig.level : null, ms_total: Date.now() - t0 });
  // conexión con el servidor (solo /captura/<token>)
  let A: any = null; try { A = L!.api && L!.api(); } catch (e) {}
  if (A) {
    if (A.sesion && sesionCaptura !== A.sesion) { sesionCaptura = A.sesion; evento('servidor_conectado', {}); }
    if (cambio('enviado', !!A.enviado) && A.enviado) { evento('envio_ok', { estado: txt(A.estado, 30), ms_total: Date.now() - t0 }); enviar(false); }
  }
  // perfil del dispositivo que eligió la página (resolución, zoom)
  let P: any = null; try { P = L!.perfil && L!.perfil(); } catch (e) {}
  if (P && cambio('perfil', P.id + '|' + P.model)) evento('perfil', { id: txt(P.id, 30), nombre: txt(P.name, 40), modelo: txt(P.model, 60), forzado: !!P.forced });
  // mensajes de error en pantalla y textos de guía
  let aviso = textoDe('#homeWarn.bad') || textoDe('#apiBox .notice.bad');
  if (aviso && cambio('aviso', aviso)) evento('aviso_error', { texto: aviso });
  let fin = textoDe('#finalTitle');
  if (fin && cambio('final', fin)) evento('pantalla_final', { titulo: fin, texto: textoDe('#finalText') });
  let guia = textoDe('#msg');
  if (guia && cambio('msg', guia) && indicaciones < TOPE_INDICACIONES) { indicaciones++; evento('indicacion', { texto: txt(guia, 120) }); }
}

function conectarLegacy(fuentes: Fuentes) {
  if (L || !fuentes || typeof fuentes.estado !== 'function') return;
  L = fuentes;
  setInterval(revisar, 300);
}

Object.assign(window, { MOCTelemetria: Object.freeze({ evento: function (t: string, d?: Datos) { evento(t, d); }, conectarLegacy: conectarLegacy, sesion: sesionId }) });
if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', inicio); else inicio();

export {};
