/*
 * Huella en teléfonos lentos (MatchOnCard).
 *
 * Nació de un caso de producción (2026-12-30, Android con cuadros de ~570 ms): exigir 4 cuadros buenos seguidos
 * eran más de 2 s sin moverse, y se llegaba a «Continuar sin huella» sin haber tomado ninguna foto del pulgar.
 * No cambia el cotejo ni el umbral: solo cuándo se toma la foto y qué se registra si no se logra.
 *
 * API pública (window.MOCRitmo, congelado):
 *   lento(tickMs)                       true si cada cuadro cuesta demasiado
 *   cuadrosListos(tickMs, normal)       cuadros buenos seguidos que se piden antes de la foto
 *   movimientoMax(tickMs)               movimiento tolerado entre dos cuadros (más separados si el teléfono es lento)
 *   fotoDirecta(medidas, piel)          true si hay una yema a la vista y vale la pena tomar la foto igual
 *   conviene(tickMs, segundos)          true si ya toca intentar la foto directa sin esperar el tope de tiempo
 *   pistaManual(medidas, piel, seg)     texto que recuerda «Capturar ahora» cuando el color no parece piel, o null
 *   reversoMovido(foto, pico, frente)   true si la foto del reverso salió bastante más borrosa de lo esperado
 *   medidor()                           { sumar(medidas, piel, rgb, tickMs), resumen() } para la telemetría (solo números)
 */
(function (raiz) {
  'use strict';
  var LENTO_MS = 250, ESPERA_LENTO_S = 15, ESPERA_PISTA_S = 10;
  var COBERTURA_MIN = 0.3, LUZ_MIN = 0.08;      // los mismos de la captura automática (gatePhoto)
  var PICO_MIN = 0.6, FRENTE_MIN = 0.55;        // los mismos de la captura automática del reverso (BACK.shotMin, FOCUS.backVsFront)

  function lento(ms) { return ms > LENTO_MS; }
  function cuadrosListos(ms, normal) { return lento(ms) ? Math.min(2, normal) : normal; }
  function movimientoMax(ms) { return lento(ms) ? 0.08 : 0.05; }
  // con color que no parece piel no se dispara sola: ahí decide la persona con «Capturar ahora»
  function fotoDirecta(a, piel) { return !!a && piel !== false && a.coverage >= COBERTURA_MIN && a.brightness >= LUZ_MIN && a.period > 0; }
  function conviene(ms, seg) { return lento(ms) && seg >= ESPERA_LENTO_S; }
  function pistaManual(a, piel, seg) {
    return piel === false && a && a.coverage >= COBERTURA_MIN && seg >= ESPERA_PISTA_S ? 'Si tu pulgar ya llena el óvalo, toca «Capturar ahora»' : null;
  }
  function reversoMovido(foto, pico, frente) { return !!((pico && foto < pico * PICO_MIN) || (frente && foto < frente * FRENTE_MIN)); }

  function medidor() {
    var n = 0, sinPiel = 0, conYema = 0, yemaSinPiel = 0, cob = 0, nit = 0, mov = 0, ms = 0, color = null;
    return {
      sumar: function (a, piel, rgb, tickMs) {
        n++; ms = tickMs || ms; mov += a.motion || 0;
        cob = Math.max(cob, a.coverage || 0); nit = Math.max(nit, a.cohMean || 0);
        if (piel === false) sinPiel++;
        if (a.coverage >= COBERTURA_MIN) { conYema++; if (piel === false) { yemaSinPiel++; color = rgb; } }
      },
      // yema_sin_piel alto = el filtro de color descarta dedos; con_yema bajo = el dedo no estaba en el óvalo
      resumen: function () {
        return { cuadros: n, sin_piel: sinPiel, con_yema: conYema, yema_sin_piel: yemaSinPiel, cobertura_max: +cob.toFixed(2), nitidez_max: +nit.toFixed(2),
          movimiento: n ? +(mov / n).toFixed(3) : null, ms_cuadro: Math.round(ms), color: color ? color.map(Math.round) : null };
      }
    };
  }

  var api = Object.freeze({ lento: lento, cuadrosListos: cuadrosListos, movimientoMax: movimientoMax, fotoDirecta: fotoDirecta, conviene: conviene,
    pistaManual: pistaManual, reversoMovido: reversoMovido, medidor: medidor });
  raiz.MOCRitmo = api;
  if (typeof module !== 'undefined' && module.exports) module.exports = api;   // pruebas en node
})(typeof window !== 'undefined' ? window : globalThis);
