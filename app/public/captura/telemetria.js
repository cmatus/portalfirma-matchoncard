/*
 * Telemetría de la captura (MatchOnCard).
 *
 * Registra los pasos que hace cada persona en /demo, /demo?prueba=1 (laboratorio) y /captura/<token> (firma):
 * en qué paso está, cuánto tarda, cuántos intentos, si la cámara funcionó, el resultado de cada factor,
 * el dispositivo y dónde abandona. Sirve para saber si las fotos se logran bien y en qué equipos falla.
 *
 * NUNCA envía imágenes, el RUN, nombres, plantillas de huella ni la URL (lleva el token del enlace).
 * Solo números, estados y textos de la interfaz.
 *
 * Está aparte de legacy/validacion_3_pasos.html a propósito: esa página no debe seguir creciendo.
 * Cuando la captura pase a componentes, cada componente llamará directo a MOCTelemetria.evento(...)
 * y el «adaptador legacy» de más abajo (que lee el estado S de la página) se borra.
 *
 * API pública (window.MOCTelemetria, congelado):
 *   evento(tipo, datos?)         registra un evento propio
 *   conectarLegacy({ estado, api, perfil })   lo llama la página legacy una sola vez
 */
(function () {
  'use strict';
  if (window.MOCTelemetria) return;

  var ENDPOINT = '/v1/telemetria';
  var LOTE_MAX = 40;             // eventos por envío (la API acepta hasta 50)
  var CADA_MS = 5000;            // envío periódico
  var TOPE_EVENTOS = 900;        // por sesión: evita que un teléfono trabado inunde la base
  var TOPE_INDICACIONES = 200;   // los textos de guía cambian seguido mientras se escanea el dedo

  var t0 = Date.now();
  var sesionId = uuid();
  var visitante = (function () {
    try {
      var v = localStorage.getItem('moc.tel.visitante');
      if (!v || !/^[0-9a-f-]{36}$/.test(v)) { v = uuid(); localStorage.setItem('moc.tel.visitante', v); }
      return v;
    } catch (e) { return null; }
  })();
  var modo = /\/captura\/[A-Za-z0-9_-]{30,64}\/?$/.test(location.pathname) ? 'firma'
    : new URLSearchParams(location.search).get('prueba') === '1' ? 'laboratorio' : 'demo';

  var cola = [], total = 0, indicaciones = 0, sesionCaptura = null, enviando = false, cerrada = false;

  function uuid() {
    if (crypto.randomUUID) return crypto.randomUUID();
    var b = crypto.getRandomValues(new Uint8Array(16)); b[6] = (b[6] & 15) | 64; b[8] = (b[8] & 63) | 128;
    var h = Array.prototype.map.call(b, function (x) { return (x + 256).toString(16).slice(1); }).join('');
    return h.slice(0, 8) + '-' + h.slice(8, 12) + '-' + h.slice(12, 16) + '-' + h.slice(16, 20) + '-' + h.slice(20);
  }
  var txt = function (s, n) { return s == null ? null : String(s).replace(/\s+/g, ' ').trim().slice(0, n || 160); };
  var num = function (x, d) { return typeof x === 'number' && isFinite(x) ? +x.toFixed(d == null ? 4 : d) : null; };

  function evento(tipo, datos, paso) {
    if (cerrada || total >= TOPE_EVENTOS) return;
    total++;
    cola.push({ tipo: String(tipo).slice(0, 40), paso: paso || pasoActual || null, en: new Date().toISOString(), t_ms: Date.now() - t0, datos: datos || null });
    if (cola.length >= LOTE_MAX) enviar(false);
  }

  function cuerpo(lote) {
    return JSON.stringify({ sesion_id: sesionId, visitante: visitante, modo: modo, sesion_captura: sesionCaptura, eventos: lote });
  }
  function enviar(alSalir) {
    if (!cola.length || (enviando && !alSalir)) return;
    var lote = cola.splice(0, LOTE_MAX);
    if (alSalir) {
      // al cerrar la pestaña: sendBeacon sobrevive a la descarga de la página
      var ok = false;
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
  function dispositivo() {
    var n = navigator, s = screen, c = n.connection || {};
    var ua = n.userAgent, ipad = n.platform === 'MacIntel' && n.maxTouchPoints > 1;
    var movil = /Android|iPhone|iPad|iPod|Mobile/i.test(ua) || ipad;
    var d = {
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
    var d = dispositivo();
    // Chrome/Android entrega el modelo y la versión exacta del sistema solo si se piden
    var uad = navigator.userAgentData;
    if (uad && uad.getHighEntropyValues) {
      uad.getHighEntropyValues(['model', 'platformVersion', 'fullVersionList']).then(function (h) {
        d.modelo = h.model || null; d.so_version = h.platformVersion || null; d.plataforma = uad.platform || null;
        d.navegadores = (h.fullVersionList || []).filter(function (b) { return !/Not.?A.?Brand/i.test(b.brand); }).map(function (b) { return b.brand + ' ' + b.version; }).slice(0, 4);
      }).catch(function () {}).then(function () { evento('sesion_inicio', d, 'inicio'); enviar(false); });
    } else { evento('sesion_inicio', d, 'inicio'); enviar(false); }
  }

  // ───────── ciclo de vida de la página ─────────
  var ocultaDesde = 0;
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
    var r = e.reason; evento('error_promesa', { mensaje: txt(r && (r.message || r.name) || r, 200), nombre: r && r.name || null });
  });

  // ───────── interacción con la página (por DOM, sin tocar la página) ─────────
  document.addEventListener('change', function (e) {
    var el = e.target; if (!el || !el.id) return;
    if (el.id === 'consent') evento('consentimiento', { aceptado: !!el.checked });
    else if (el.id === 'fbCard' || el.id === 'fbFinger') evento('respaldo_foto', { cual: el.id === 'fbCard' ? 'cedula' : 'pulgar', con_archivo: !!(el.files && el.files.length) });
  }, true);
  document.addEventListener('click', function (e) {
    var b = e.target && e.target.closest && e.target.closest('button, a.btn');
    if (!b) return;
    // solo botones con id (los de la interfaz) o los de repetir/enviar; nunca el texto de un enlace externo
    var id = b.id || (b.closest('.yo .ph') ? 'repetir_' + b.dataset.k : null);
    if (!id && /^(Repetir|Enviar|Reintentar)/.test((b.textContent || '').trim())) id = txt(b.textContent, 40);
    if (id) evento('boton', { id: id });
  }, true);

  // ───────── adaptador legacy: lee el estado de validacion_3_pasos.html ─────────
  // Se borra cuando la captura pase a componentes (cada uno llamará a evento()).
  var L = null, pasoActual = 'inicio', pasoDesde = Date.now(), visto = {};
  var FASES_CEDULA = { front: 'cedula_frente', sig: 'cedula_firma', back: 'cedula_reverso', close: 'cedula_huella' };
  function pasoDe(S) {
    var m = S.mode || 'home';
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
  function cambio(clave, valor) { if (visto[clave] === valor) return false; visto[clave] = valor; return true; }
  // visible = ni él ni un contenedor tiene [hidden] (offsetParent no sirve: la cámara usa position:fixed)
  function textoDe(sel) { var el = document.querySelector(sel); return el && !el.closest('[hidden]') ? txt(el.textContent, 200) : null; }

  function revisar() {
    var S; try { S = L.estado(); } catch (e) { return; }
    if (!S) return;
    // paso
    var p = pasoDe(S);
    if (p !== pasoActual) {
      var antes = pasoActual, ms = Date.now() - pasoDesde;
      pasoActual = p; pasoDesde = Date.now();
      evento('paso', { desde: antes, ms_en_anterior: ms, subestado: txt(S.mode, 30), laboratorio: S.prueba ? txt(S.prueba.punto, 20) : undefined }, p);
    }
    // cámara: cada pista nueva (trasera/frontal)
    if (S.track && cambio('track', S.track)) {
      var st = {}, cap = {};
      try { st = S.track.getSettings() || {}; } catch (e) {}
      try { cap = S.track.getCapabilities ? S.track.getCapabilities() || {} : {}; } catch (e) {}
      evento('camara', { lado: st.facingMode || null, ancho: st.width || null, alto: st.height || null, fps: num(st.frameRate, 1), zoom: num(st.zoom, 2),
        linterna: !!cap.torch, enfoque: cap.focusMode ? cap.focusMode.join(',') : null, zoom_max: cap.zoom ? num(cap.zoom.max, 2) : null });
    }
    var D = S.doc || {};
    if (D.front && cambio('front', D.front)) evento('cedula_frente', { nitidez: num(D.front.sharp), nitidez_foto: num(D.front.shotSharp), ancho: D.front.w, alto: D.front.h });
    if (D.sigFront && cambio('sigFront', D.sigFront)) {   // firma desde la foto del frente (cedula-firma.js)
      var SF = D.sigFront, TT = SF.tiempos || {};
      evento('cedula_firma_frente', { hallada: !!SF.hallada, ajustado: !!SF.ajustado, calidad: SF.calidad != null ? SF.calidad : null,
        ms_rafaga: TT.rafaga != null ? TT.rafaga : null, ms_rostro: TT.rostro != null ? TT.rostro : null, ms_firma: TT.firma != null ? TT.firma : null, ms_analisis: TT.analisis != null ? TT.analisis : null });
    }
    if (D.back && cambio('back', D.back)) evento('cedula_reverso', { ancho: D.back.w, alto: D.back.h, nitidez_foto: num(D.back.shotSharp), movida: !!D.back.movida });
    if (D.close && cambio('close', D.close)) {
      var c = S.card || {};
      evento('cedula_huella', { intentos: D.close.tries || null, desde_reverso: !!D.close.fromBack, calidad: c.quality != null ? c.quality : null,
        puntos: c.minutiae ? c.minutiae.length : null, patron: txt(c.pattern, 30), debil: !!D.weakPrint });
    }
    if (D.ocr && D.ocr.status !== 'pendiente' && cambio('ocr', D.ocr.status)) evento('lectura_cedula', { estado: txt(D.ocr.status, 30), run_leido: !!((D.ocr.front && D.ocr.front.run) || (D.ocr.mrz && D.ocr.mrz.run)) });
    // pulgar
    if (S.best && cambio('best', S.best)) {
      var B = S.best, J = B.joint || {}, F = S.fp || {};
      evento('pulgar_resultado', { omitido: !!B.skipped, motivo: txt(B.motivo, 40), probabilidad: B.skipped ? null : num(J.P),
        fotogramas: J.fragments != null ? J.fragments : null, coinciden: J.agree != null ? J.agree : null,
        revisados: F.tried != null ? F.tried : B.tried || null, aceptados: F.patches != null ? F.patches : null, rechazos: F.rejects != null ? F.rejects : null,
        ms: F.t0 ? Math.round(performance.now() - F.t0) : null, cobertura: num(B.coverage, 3) });
    }
    // rostro
    var R = S.face && S.face.result;
    if (R && cambio('face', R)) {
      evento('rostro_resultado', { probabilidad: num(R.P), distancia: num(R.distance, 3), prueba_de_vida: !!(R.liveness && R.liveness.ok),
        desafios: R.liveness && R.liveness.challenges ? R.liveness.challenges.join(',') : null, fotos: R.selfies ? R.selfies.length : null,
        alertas: R.flags ? R.flags.length : 0, rostros_cedula: R.cardFaces != null ? R.cardFaces : null, nivel: R.verdict ? R.verdict.level : null });
    }
    // firma
    var G = S.sig && S.sig.result;
    if (G && cambio('sig', G)) evento('firma_resultado', { parecido: G.match != null ? G.match : null, nivel: G.verdict ? G.verdict.level : null, intentos: S.sig.tries ? S.sig.tries.length : null, fuente: txt(S.sig.source, 20) });
    // resultado global
    var O = S.overall;
    if (O && cambio('overall', O)) evento('resultado', { nivel: O.level, texto: txt(O.text, 60), huella: O.finger ? O.finger.level : null, rostro: O.face ? O.face.level : null, firma: O.sig ? O.sig.level : null, ms_total: Date.now() - t0 });
    // conexión con el servidor (solo /captura/<token>)
    var A = null; try { A = L.api && L.api(); } catch (e) {}
    if (A) {
      if (A.sesion && sesionCaptura !== A.sesion) { sesionCaptura = A.sesion; evento('servidor_conectado', {}); }
      if (cambio('enviado', !!A.enviado) && A.enviado) { evento('envio_ok', { estado: txt(A.estado, 30), ms_total: Date.now() - t0 }); enviar(false); }
    }
    // perfil del dispositivo que eligió la página (resolución, zoom)
    var P = null; try { P = L.perfil && L.perfil(); } catch (e) {}
    if (P && cambio('perfil', P.id + '|' + P.model)) evento('perfil', { id: txt(P.id, 30), nombre: txt(P.name, 40), modelo: txt(P.model, 60), forzado: !!P.forced });
    // mensajes de error en pantalla y textos de guía
    var aviso = textoDe('#homeWarn.bad') || textoDe('#apiBox .notice.bad');
    if (aviso && cambio('aviso', aviso)) evento('aviso_error', { texto: aviso });
    var fin = textoDe('#finalTitle');
    if (fin && cambio('final', fin)) evento('pantalla_final', { titulo: fin, texto: textoDe('#finalText') });
    var guia = textoDe('#msg');
    if (guia && cambio('msg', guia) && indicaciones < TOPE_INDICACIONES) { indicaciones++; evento('indicacion', { texto: txt(guia, 120) }); }
  }

  function conectarLegacy(fuentes) {
    if (L || !fuentes || typeof fuentes.estado !== 'function') return;
    L = fuentes;
    setInterval(revisar, 300);
  }

  window.MOCTelemetria = Object.freeze({ evento: function (t, d) { evento(t, d); }, conectarLegacy: conectarLegacy, sesion: sesionId });
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', inicio); else inicio();
})();
