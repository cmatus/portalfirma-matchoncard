/*
 * Huella: qué fotos del pulgar no se comparan con la cédula (MatchOnCard).
 *
 * Nació de un caso de producción (2026-12-23): con «Capturar ahora» se aceptó una foto sin dedo, y la foto que
 * decidió no tenía ninguna zona comparable con la cédula; igual se mostró «No coincide».
 * No cambia el cotejo ni el umbral: solo evita decidir con una foto que no sirve y dice por qué repetirla.
 *
 * API pública (window.MOCHuella, congelado):
 *   sinDedo(medidas, piel)   true si en la foto no hay una yema (medidas = FPEngine.assessFrame de la foto)
 *   sinZonas(cotejo)         true si ninguna zona de la foto cayó sobre la huella de la cédula
 *   textoRechazo(motivo)     { titulo, texto } para la hoja de resultado
 */
(function (raiz) {
  'use strict';
  var COBERTURA_MIN = 0.3;            // la misma que exige la captura automática (gatePhoto) para ver la yema en el óvalo
  var COBERTURA_MIN_SIN_PIEL = 0.5;   // si el color no parece piel (luz fría, linterna muy fuerte) se piden más surcos a la vista

  function sinDedo(a, piel) { return !a || !(a.coverage >= (piel === false ? COBERTURA_MIN_SIN_PIEL : COBERTURA_MIN)); }
  function sinZonas(J) { return !!J && !(J.inside > 0); }

  var TEXTOS = {
    'sin dedo': { titulo: 'No vemos tu pulgar en la foto', texto: 'Pon la yema del pulgar derecho dentro del óvalo, que lo llene, y toma la foto otra vez.' },
    'sin zonas comparables': { titulo: 'No se pudo comparar', texto: 'La foto muestra una parte muy chica del pulgar. Aleja un poco el dedo o baja el zoom para que se vea la yema completa.' }
  };
  var GENERAL = { titulo: 'No se pudieron leer los surcos', texto: 'Prueba acercando más el dedo, con la luz encendida y sin mover el teléfono.' };
  function textoRechazo(motivo) { return TEXTOS[motivo] || GENERAL; }

  var api = Object.freeze({ sinDedo: sinDedo, sinZonas: sinZonas, textoRechazo: textoRechazo });
  raiz.MOCHuella = api;
  if (typeof module !== 'undefined' && module.exports) module.exports = api;   // pruebas en node
})(typeof window !== 'undefined' ? window : globalThis);
