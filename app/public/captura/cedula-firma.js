/*
 * Cédula: controles del rostro y de la firma del frente (MatchOnCard).
 *
 * Nació de dos casos de producción (tarea T-CYF6, 2026-12-15):
 *  1. En el «acercamiento a la firma» la persona encuadró la cédula COMPLETA: la firma quedaba cortada abajo
 *     y el detector de trazos tomó como firma el pelo de la foto o el nombre impreso. La captura lo aceptó y
 *     la persona lo confirmó. Ahora se exige que el marco muestre de cerca solo la firma:
 *       - en vivo: si se ven los dos bordes laterales de la tarjeta, está demasiado lejos;
 *       - en la foto: si aparece la foto del titular (un rostro grande), no es un acercamiento a la firma.
 *  2. En una cédula con la foto clara, el detector de rostros dio 0,50 sobre la cédula completa (el umbral es
 *     0,35) y en el teléfono quedó por debajo: «Sin rostro». Si la primera búsqueda falla, se busca de nuevo
 *     con más contraste y umbral bajo, y cada candidato se confirma en el recorte con puntos del rostro.
 *
 * Está aparte de legacy/validacion_3_pasos.html a propósito: esa página no debe seguir creciendo.
 * Cuando la captura pase a componentes, el componente de la cédula llama a estas funciones directo.
 *
 * API pública (window.MOCCedula, congelado):
 *   firmaLejos(gray, cardEdges)           texto de guía si el marco de la firma muestra la tarjeta entera; si no, null
 *   revisarAcercamiento(canvas, cardEdges) Promise<texto|null>: texto si la foto del acercamiento muestra la tarjeta entera o la foto del titular
 *   rostroRespaldo(canvas, faceCrop)      Promise<rostro|null>: segunda búsqueda del rostro de la cédula (mismo formato que faceFrom)
 *   zonaFirma(W, H, caraBox, ancla, mem)  dónde buscar la firma en el frente (rótulo OCR, posición recordada o diseño)
 *   ubicarFirma(region, W, H, caraBox, ancla, mem)  recuadro de la firma en el frente o null
 *   agruparFirma / renglonesTexto / soloGrupo        piezas de tinta de la firma (sin texto impreso)
 *   analizarFirma(rgba, w, h, radio)      ¿la firma del acercamiento está completa? (estado y mensaje de guía)
 *   firmaReferencia(rgba, w, h)           { ex, d }: trazos limpios y descriptor de SigEngine para comparar
 *   firmaDelFrente()                      ¿la firma se toma de la foto del frente (sin acercamiento)? hoy: solo /demo
 *   confirmarFirmaFrente(hoja, { foto, listo, inicial, probar, si, rehacer })  hoja con la foto del frente y el recuadro ajustable
 *   editorRecuadro(cv, foto, caja, alCambiar)   recuadro para mover y agrandar sobre una foto ya tomada (firma y, después, huella)
 */
(function (raiz) {
  'use strict';
  if (raiz.MOCCedula) return;

  // borde lateral «visto»: tramo continuo en al menos esta fracción del alto (mismo criterio que la cédula completa)
  var BORDE_MIN = 0.45;
  // foto del titular en el acercamiento: rostro de al menos esta fracción del alto de la foto.
  // En un acercamiento real a la firma no hay rostro (o queda solo un pedazo de la foto en el borde).
  var ROSTRO_ALTO_MIN = 0.18;
  var ROSTRO_PUNTAJE_MIN = 0.45;

  var TXT_LEJOS = 'Acerca más el teléfono: solo tu firma debe llenar el marco';
  var TXT_FOTO = 'Eso es la cédula completa: acerca el teléfono solo a tu firma (bajo «Firma del titular»)';

  // ── 1a. en vivo: ¿se ven los dos bordes laterales de la tarjeta dentro del marco de la firma? ──
  // La firma ocupa menos de la mitad del ancho de la cédula: si la tarjeta cabe entera a lo ancho, la firma
  // queda chica y la parte de abajo de la cédula suele salir cortada.
  function firmaLejos(gray, cardEdges) {
    if (!gray || typeof cardEdges !== 'function') return null;
    try {
      var e = cardEdges(gray);
      if (e && e.cov && e.cov.left >= BORDE_MIN && e.cov.right >= BORDE_MIN) return TXT_LEJOS;
    } catch (err) {}
    return null;
  }

  // ── 1b. en la foto tomada: los mismos bordes (a mayor resolución que en vivo) y la foto del titular ──
  // El análisis en vivo puede quedar justo en el umbral; la foto se revisa otra vez antes de aceptarla.
  var cv = null;
  function reducir(src, max) {
    var k = Math.min(1, max / Math.max(src.width, src.height));
    if (!cv) cv = document.createElement('canvas');
    cv.width = Math.max(8, Math.round(src.width * k)); cv.height = Math.max(8, Math.round(src.height * k));
    cv.getContext('2d', { willReadFrequently: true }).drawImage(src, 0, 0, cv.width, cv.height);
    return cv;
  }
  function grisDe(c) {   // mismo formato que E.fromRGBA(…, 'lum'): { w, h, data } con valores 0..1
    var px = c.getContext('2d', { willReadFrequently: true }).getImageData(0, 0, c.width, c.height).data, n = c.width * c.height, out = new Float32Array(n);
    for (var i = 0, j = 0; i < n; i++, j += 4) out[i] = (0.299 * px[j] + 0.587 * px[j + 1] + 0.114 * px[j + 2]) / 255;
    return { w: c.width, h: c.height, data: out };
  }
  function revisarAcercamiento(canvas, cardEdges) {
    if (!canvas) return Promise.resolve(null);
    var lejos = null;
    try { lejos = firmaLejos(grisDe(reducir(canvas, 480)), cardEdges); } catch (err) {}
    if (lejos) return Promise.resolve(lejos);
    var fa = raiz.faceapi;
    if (!fa || !fa.nets || !fa.nets.tinyFaceDetector || !fa.nets.tinyFaceDetector.isLoaded) return Promise.resolve(null);
    var c = reducir(canvas, 640);
    return fa.detectAllFaces(c, new fa.TinyFaceDetectorOptions({ inputSize: 320, scoreThreshold: ROSTRO_PUNTAJE_MIN }))
      .then(function (ds) {
        for (var i = 0; i < ds.length; i++) if (ds[i].box.height / c.height >= ROSTRO_ALTO_MIN) return TXT_FOTO;
        return null;
      })
      .catch(function () { return null; });   // sin detector no se bloquea: queda la confirmación de la persona
  }

  // ── 2. segunda búsqueda del rostro de la cédula ──
  // Contraste como en la detección en vivo (cardPresence): ayuda con fotos claras o lavadas.
  function contrastado(src, k, brillo) {
    var c = document.createElement('canvas'); c.width = src.width; c.height = src.height;
    var g = c.getContext('2d'); g.drawImage(src, 0, 0);
    var id = g.getImageData(0, 0, c.width, c.height), d = id.data, off = 128 * brillo - 128 * k;
    for (var i = 0; i < d.length; i += 4) {
      d[i] = clamp(d[i] * k + off); d[i + 1] = clamp(d[i + 1] * k + off); d[i + 2] = clamp(d[i + 2] * k + off);
    }
    g.putImageData(id, 0, 0); return c;
  }
  function clamp(v) { return v < 0 ? 0 : v > 255 ? 255 : v; }

  function rostroRespaldo(canvas, faceCrop) {
    var fa = raiz.faceapi;
    if (!canvas || !fa || typeof faceCrop !== 'function' || !fa.nets.ssdMobilenetv1.isLoaded) return Promise.resolve(null);
    var W = canvas.width, H = canvas.height;
    return fa.detectAllFaces(contrastado(canvas, 1.35, 0.95), new fa.SsdMobilenetv1Options({ minConfidence: 0.15 }))
      .then(function (todos) {
        // la foto del titular: mitad izquierda y del tamaño de una foto de carné (no la foto fantasma chica)
        var cand = todos.filter(function (d) {
          var b = d.box; return b.x + b.width / 2 < 0.6 * W && b.height > 0.2 * H && b.height < 0.85 * H;
        }).sort(function (a, b) { return b.score - a.score; }).slice(0, 3);
        var i = 0;
        function siguiente() {
          if (i >= cand.length) return null;
          var det = cand[i++], fc = faceCrop(canvas, det.box, 300);
          // confirmación: en el recorte debe haber un rostro claro, con sus puntos y su descriptor
          return fa.detectSingleFace(fc.canvas, new fa.SsdMobilenetv1Options({ minConfidence: 0.5 })).withFaceLandmarks().withFaceDescriptor()
            .then(function (r) {
              if (!r) return siguiente();
              return { desc: Array.from(r.descriptor), score: +det.score.toFixed(3), box: { x: det.box.x, y: det.box.y, w: det.box.width, h: det.box.height },
                faces: todos.length, jpeg: fc.canvas.toDataURL('image/jpeg', 0.9), saturation: fc.saturation, respaldo: true };
            });
        }
        return siguiente();
      })
      .catch(function () { return null; });
  }

  // ═════════ ubicar y recortar la firma de la cédula (movido desde validacion_3_pasos.html, etapa B) ═════════
  // Mismo código que tenía la página; solo cambian las entradas: en vez del lienzo recibe medidas y una
  // función que entrega los píxeles, para poder correrlo en node sobre capturas de referencia.
  const se = () => raiz.SigEngine || (typeof require === 'function' ? require('./motores/sigengine.js') : null);
  // ¿la firma quedó completa? (no toca los bordes, tamaño suficiente). Sirve para el análisis en vivo
  // (imagen chica, cada ~¼ s) y para verificar la foto final a mayor resolución.
  function sigAnalyze(rgba, w, h, radius) {
    const ex = se().extractReference(rgba, w, h, { keepBorder: true, radius });
    const cl = clusterSig(ex.bin, w, h, { tallMin: h * 0.2, needTall: true, dropTopText: true, gapX: 0.12, gapY: 0.15 });
    if (!cl) return { ok: false, state: 'none', msg: 'Acerca el teléfono a tu firma y encuádrala en el marco', bin: ex.bin };
    const mx = w * 0.02, my = h * 0.03, left = cl.tx0 <= mx || cl.cut.some((q) => q.x0 <= 1), right = cl.tx1 >= w - mx || cl.cut.some((q) => q.x1 >= w - 2);   // solo trazos de la firma cuentan como «cortados»
    const sc = { x0: cl.x0 / w, x1: cl.x1 / w, y0: cl.y0 / h, y1: cl.y1 / h }, r = { ok: false, sc, cl, bin: ex.bin, quality: ex.quality, left, right };
    if (left && right) return { ...r, state: 'both', msg: 'Aleja un poco el teléfono: la firma no cabe completa' };
    if (left) return { ...r, state: 'left', msg: 'Se corta a la izquierda: mueve el teléfono hacia la izquierda ←' };
    if (right) return { ...r, state: 'right', msg: 'Se corta a la derecha: mueve el teléfono hacia la derecha →' };
    if (cl.ty0 <= my || cl.ty1 >= h - my) return { ...r, state: 'vert', msg: cl.ty0 <= my ? 'Sube un poco el teléfono: se corta arriba ↑' : 'Baja un poco el teléfono: se corta abajo ↓' };
    if ((cl.x1 - cl.x0) < w * 0.22) return { ...r, state: 'small', msg: 'Acerca un poco más el teléfono a la firma' };
    if (ex.quality < 40) return { ...r, state: 'blur', msg: 'Los trazos no se ven nítidos: evita reflejos y enfoca' };
    return { ...r, ok: true, state: 'ok', msg: 'Firma completa ✓ mantén quieto' };
  }
  // ── ubicar la firma en el frente ──
  // 1) Zona: bajo el rótulo «FIRMA DEL TITULAR» leído por OCR (cuando se encuentra); si no, la zona
  //    habitual de la cédula chilena (a la derecha de la foto, franja inferior) o la recordada en este teléfono.
  // 2) Dentro de la zona se extrae el trazo fino y oscuro y se agrupan las piezas alrededor de los trazos
  //    altos de la firma; así el recuadro queda alargado, del tamaño real de la firma.
  // mem: posición recordada en este teléfono (localStorage, la pasa la página) o null
  // inferior: borde de abajo de la tarjeta (px) cuando la tarjeta no llega al borde de la foto (bordeInferior)
  function sigZone(W, H, faceBox, anchor, mem, inferior) {
    if (anchor) return { x: Math.max(0, anchor.x0 - 0.04 * W), y: Math.min(H - 10, anchor.y1 + 0.004 * H), w: Math.min(W - Math.max(0, anchor.x0 - 0.04 * W), 0.64 * W), h: Math.min(H - anchor.y1 - 0.004 * H, 0.3 * H), from: 'ocr' };
    if (mem) { const x = Math.max(0, (mem.x - mem.w * 0.2) * W), y = Math.max(0, (mem.y - mem.h * 0.3) * H); return { x, y, w: Math.min(W - x, mem.w * 1.4 * W), h: Math.min(H - y, mem.h * 1.6 * H), from: 'memoria' }; }
    const x0 = Math.max(0.3 * W, faceBox ? faceBox.x + faceBox.w * 1.25 : 0);
    // la tarjeta quedó más arriba (se ve la mesa abajo): la franja de la firma se mide desde su borde inferior.
    // Alto de la tarjeta estimado por el ancho (85,6 × 54 mm): el marco de la cédula la encuadra a lo ancho.
    if (inferior) { const y1 = inferior - 0.01 * H, y0 = Math.max(0, inferior - 0.28 * W * 54 / 85.6); return { x: x0, y: y0, w: 0.96 * W - x0, h: y1 - y0, from: 'diseño-borde' }; }
    const y0 = 0.7 * H;
    return { x: x0, y: y0, w: 0.96 * W - x0, h: 0.995 * H - y0, from: 'diseño' };
  }
  // Borde inferior de la tarjeta: fila donde, a lo ancho, se pasa de claro (tarjeta) a oscuro (mesa).
  // Solo cuenta si la tarjeta no llega al borde de la foto; sobre una mesa clara no se encuentra y queda la zona de siempre.
  function bordeInferior(region, W, H) {
    const ys = Math.round(0.55 * H), h = H - ys, px = region(0, ys, W, h), lum = (x, y) => { const i = 4 * (y * W + x); return 0.299 * px[i] + 0.587 * px[i + 1] + 0.114 * px[i + 2]; };
    let best = 0, by = -1;
    for (let y = 4; y < h - 4; y++) {
      let n = 0, hit = 0;
      for (let x = Math.round(0.1 * W); x < 0.9 * W; x += 3) { n++; if (lum(x, y - 4) - lum(x, y + 4) > 25) hit++; }
      if (hit / n > best) { best = hit / n; by = y; }
    }
    const y = ys + by;
    return best >= 0.5 && y < 0.97 * H ? y : null;
  }
  // region(x, y, w, h) → RGBA (Uint8ClampedArray) de esa parte del frente: en la página, getImageData del lienzo
  // Primero se busca donde el diseño de la cédula pone la firma. La posición recordada depende de cómo se encuadró
  // la vez anterior (una vez llevó al borde de la mesa): solo se prueba si no se encontró nada, y si el recorte es bueno.
  function locateSignature(region, W, H, faceBox, anchor, mem) {
    const b = buscarFirma(region, W, H, faceBox, anchor, null);
    if (b || anchor || !mem) return b;
    const m = buscarFirma(region, W, H, faceBox, null, mem); if (!m) return null;
    const x = Math.round(m.x), y = Math.round(m.y), w = Math.min(W - x, Math.round(m.w)), h = Math.min(H - y, Math.round(m.h)), r = firmaReferencia(region(x, y, w, h), w, h);
    return r.d && r.ex.quality >= CALIDAD_MIN ? m : null;
  }
  function buscarFirma(region, W, H, faceBox, anchor, mem) {
    const Z = sigZone(W, H, faceBox, anchor, mem, anchor || mem ? null : bordeInferior(region, W, H)), zx = Math.round(Z.x), zy = Math.round(Z.y), zw = Math.round(Z.w), zh = Math.round(Z.h);
    if (zw < 40 || zh < 20) return null;
    const px = region(zx, zy, zw, zh), ex = se().extractReference(px, zw, zh, { keepBorder: true });
    const cl = clusterSig(ex.bin, zw, zh, { tallMin: Math.max(zh * 0.22, 0.05 * H), dropTopText: Z.from !== 'ocr' });
    if (!cl) return null;
    const pw = (cl.x1 - cl.x0) * 0.04 + 6, ph = (cl.y1 - cl.y0) * 0.08 + 6;
    const bx = Math.max(zx, zx + cl.x0 - pw), by = Math.max(zy, zy + cl.y0 - ph);
    return { x: bx, y: by, w: Math.min(zx + zw, zx + cl.x1 + pw) - bx, h: Math.min(zy + zh, zy + cl.y1 + ph) - by, zone: Z.from };
  }
  // Agrupa las piezas de tinta alrededor de los trazos altos de la firma. Devuelve la caja del grupo y
  // las piezas grandes que quedaron fuera tocando un borde (señal de firma cortada).
  function clusterSig(bin, zw, zh, o) {
    // se engrosa el trazo para unir tramos cortados (menos en imágenes chicas, para no unir la firma con el texto vecino)
    const { lab, comps } = se().components(se().dilate(bin, o.dilate || (zw < 700 ? 1 : 2)));
    const text = textRows(comps, zw, zh, bin);
    const cand = comps.filter((c) => {
      if (text.has(c.id)) return false;                                              // letras impresas de la cédula
      const ch = c.y1 - c.y0 + 1, cw = c.x1 - c.x0 + 1;
      if (c.n < 20) return false;
      if (c.y0 > zh * 0.88 && ch < zh * 0.08) return false;                         // borde inferior / dibujo del fondo
      if (o.dropTopText && c.y1 < zh * 0.14 && ch < zh * 0.12) return false;        // renglón de texto de arriba
      if (cw > zw * 0.95) return false;
      return true;
    });
    if (!cand.length) return null;
    // grosor de trazo de cada pieza (tinta / esqueleto): la firma es un trazo fino y parejo; los bordes de la
    // foto, el pelo o letras impresas en negrita dan piezas más gruesas y se descartan
    const sk = se().thin(bin), ink = new Map(), skl = new Map();
    for (let i = 0; i < bin.data.length; i++) if (bin.data[i]) { const l = lab[i]; ink.set(l, (ink.get(l) || 0) + 1); if (sk.data[i]) skl.set(l, (skl.get(l) || 0) + 1); }
    const sw = (c) => (ink.get(c.id) || 0) / Math.max(1, skl.get(c.id) || 0);
    let tall = cand.filter((c) => c.y1 - c.y0 + 1 >= o.tallMin);
    if (tall.length) {
      const ws = tall.map(sw).sort((a, b) => a - b), ref = ws[0] * 0.5 + ws[Math.floor(ws.length / 2)] * 0.5, lim = Math.max(ref * 1.8, ref + 2);
      for (let k = cand.length - 1; k >= 0; k--) if (sw(cand[k]) > lim && cand[k].n > 40) cand.splice(k, 1);
      tall = tall.filter((c) => cand.includes(c));
    }
    if (o.needTall && !tall.length) return null;
    if (!cand.length) return null;
    const seed = (tall.length ? tall : cand).slice().sort((a, b) => b.n - a.n)[0];
    let x0 = seed.x0, y0 = seed.y0, x1 = seed.x1, y1 = seed.y1;
    const gx = zw * (o.gapX || 0.1), gy = zh * (o.gapY || 0.12), inCl = new Set([seed]);
    // franja vertical de la firma (trazos altos): los renglones de texto de más arriba o abajo no se suman
    const T = tall.length ? tall : [seed], bandTop = Math.min(...T.map((c) => c.y0)) - zh * 0.14, bandBot = Math.max(...T.map((c) => c.y1)) + zh * 0.14;
    for (let grow = true; grow;) { grow = false;
      for (const c of cand) { if (inCl.has(c)) continue;
        const cyc = (c.y0 + c.y1) / 2; if (cyc < bandTop || cyc > bandBot) continue;
        const small = c.y1 - c.y0 + 1 < o.tallMin * 0.5;
        if (small && (c.x0 > x1 + zw * 0.05 || c.x1 < x0 - zw * 0.05 || c.y0 > y1 + zh * 0.1 || c.y1 < y0 - zh * 0.12)) continue;
        // renglón de texto impreso (letras unidas: pieza plana y ancha) por encima de los trazos altos: no es firma
        if (c.y1 - c.y0 < zh * 0.1 && c.x1 - c.x0 > zw * 0.12 && cyc < bandTop + zh * 0.14) continue;
        // piezas pegadas al borde del marco (restos de la foto, del RUN, del fondo): solo se suman si casi tocan la firma
        const edge = c.x0 <= 1 || c.x1 >= zw - 2, gxx = edge ? zw * 0.035 : gx;
        if (c.x0 > x1 + gxx || c.x1 < x0 - gxx || c.y0 > y1 + gy || c.y1 < y0 - gy) continue;
        inCl.add(c); x0 = Math.min(x0, c.x0); y0 = Math.min(y0, c.y0); x1 = Math.max(x1, c.x1); y1 = Math.max(y1, c.y1); grow = true; } }
    const cut = [];   // (una pieza separada en el borde no se considera parte de la firma)
    let ty0 = zh, ty1 = 0, tx0 = zw, tx1 = 0; for (const c of inCl) { if (c.y1 - c.y0 + 1 >= o.tallMin * 0.8) { ty0 = Math.min(ty0, c.y0); ty1 = Math.max(ty1, c.y1); } if (c.y1 - c.y0 + 1 >= o.tallMin * 0.5 || c.x1 - c.x0 + 1 >= zw * 0.08) { tx0 = Math.min(tx0, c.x0); tx1 = Math.max(tx1, c.x1); } }
    return { x0, y0, x1, y1, ty0, ty1, tx0, tx1, n: inCl.size, cut, lab, ids: new Set([...inCl].map((c) => c.id)), text: text.size };
  }
  // Renglones de texto impreso: 3 o más piezas bajas, de alto parecido y alineadas en una línea
  // (nombres, fechas, RUN, rótulos). La firma son pocos trazos altos y curvos, no renglones.
  function textRows(comps, zw, zh, bin) {
    const out = new Set();
    // palabras o números sueltos (letras unidas en una pieza): pieza baja y ancha con muchos tramos por fila.
    // Un trazo horizontal de la firma es un solo tramo continuo.
    for (const c of comps) {
      const ch = c.y1 - c.y0 + 1, cw = c.x1 - c.x0 + 1; if (ch < zh * 0.025 || ch > zh * 0.17 || cw < ch * 1.5) continue;
      let best = 0;
      for (const f of [0.35, 0.5, 0.65]) { const y = Math.round(c.y0 + f * (ch - 1)); let runs = 0, prev = 0;
        for (let x = c.x0; x <= c.x1; x++) { const v = bin.data[y * bin.w + x]; if (v && !prev) runs++; prev = v; } best = Math.max(best, runs); }
      if (best >= 5) out.add(c.id);
    }
    const sm = comps.filter((c) => { const ch = c.y1 - c.y0 + 1; return c.n >= 6 && ch >= zh * 0.025 && ch <= zh * 0.17; });
    sm.sort((a, b) => (a.y0 + a.y1) - (b.y0 + b.y1));
    const used = new Set();
    for (const c of sm) {
      if (used.has(c)) continue;
      const ch = c.y1 - c.y0 + 1, cy = (c.y0 + c.y1) / 2;
      const row = sm.filter((d) => { const dh = d.y1 - d.y0 + 1; return !used.has(d) && Math.abs((d.y0 + d.y1) / 2 - cy) <= ch * 0.45 && dh / ch < 1.8 && ch / dh < 1.8; });
      if (row.length < 3) continue;
      // piezas consecutivas cercanas (como letras o palabras de un mismo renglón)
      row.sort((a, b) => a.x0 - b.x0); let run = [row[0]];
      const flush = () => { if (run.length >= 3 && run[run.length - 1].x1 - run[0].x0 > zw * 0.1) for (const d of run) { out.add(d.id); used.add(d); } };
      for (let i = 1; i < row.length; i++) { if (row[i].x0 - run[run.length - 1].x1 <= ch * 2.2) run.push(row[i]); else { flush(); run = [row[i]]; } }
      flush();
    }
    return out;
  }
  // deja en la imagen solo las piezas del grupo de la firma
  function keepCluster(bin, cl) {
    const out = { w: bin.w, h: bin.h, data: new Uint8Array(bin.w * bin.h) };
    for (let i = 0; i < out.data.length; i++) if (bin.data[i] && cl.ids.has(cl.lab[i])) out.data[i] = 1;
    return out;
  }
  // recorte de la firma → referencia para comparar (lo que hacía buildSigRef antes de dibujar las miniaturas)
  function firmaReferencia(px, w, h) {
    const ex = se().extractReference(px, w, h, { keepBorder: true });
    // solo los trazos de la firma: fuera letras impresas y restos del fondo que hayan quedado en el recuadro
    try { const cl = clusterSig(ex.bin, w, h, { tallMin: h * 0.2, dropTopText: true, gapX: 0.12, gapY: 0.15 }); if (cl) ex.bin = keepCluster(ex.bin, cl); } catch (e) {}
    let d = null; try { d = se().describe(ex.bin); } catch (e) { d = null; }
    return { ex, d };
  }

  // ═════════ firma desde la foto del frente (sin acercamiento) ═════════
  // Medido en producción (13 validaciones, 10–15 dic): el recorte automático del frente salió bien en 13 de 13;
  // el acercamiento, en 9 de 13. Ya no se pide foto de cerca: se muestra lo encontrado en la foto del frente y la
  // persona puede mover o agrandar el recuadro sobre esa misma foto.
  // Encendido en /demo y en los links reales desde 2026-12-16 (probado en teléfono por el usuario). El laboratorio
  // (?prueba=1) sigue con el acercamiento. Para volver al flujo anterior en los links: FIRMA_FRENTE_EN_LINKS = false.
  var FIRMA_FRENTE_EN_LINKS = true;
  var CALIDAD_MIN = 40;          // la misma que usa la página para «Firma detectada»
  var ESPERA_MAX_MS = 10000;     // si el rostro y la firma tardan más (motor facial lento), se muestra la zona habitual
  function firmaDelFrente() {
    if (typeof document === 'undefined' || typeof location === 'undefined') return false;
    if (new URLSearchParams(location.search).get('prueba') === '1') return false;   // laboratorio: sus puntos esperan el acercamiento
    return FIRMA_FRENTE_EN_LINKS || !document.documentElement.classList.contains('real');
  }

  // ── recuadro ajustable sobre una foto ya tomada (sirve igual para la huella) ──
  // cv: <canvas> visible · foto: canvas con la foto completa · caja: {x,y,w,h} en px de la foto
  // Arrastrar dentro mueve; arrastrar una esquina cambia el tamaño. alCambiar(caja, quien): quien = 'toque' (empezó a tocar, caja null),
  // 'persona' (soltó tras mover) o false (la página puso la caja).
  function editorRecuadro(cv, foto, caja, alCambiar) {
    // V: la parte de la foto que se muestra (zoom). Por defecto, la foto entera; enfocar(V) acerca la vista.
    var W = foto.width, H = foto.height, V = { x: 0, y: 0, w: W, h: H }, sc = 1, b = null, arr = null, activo = true;
    var g = cv.getContext('2d');
    function recortarCaja(c) {   // dentro de la vista y con tamaño mínimo
      var mw = Math.min(V.w, W * 0.05), mh = Math.min(V.h, H * 0.05);
      var w = Math.max(mw, Math.min(V.w, c.w)), h = Math.max(mh, Math.min(V.h, c.h));
      return { x: Math.max(V.x, Math.min(V.x + V.w - w, c.x)), y: Math.max(V.y, Math.min(V.y + V.h - h, c.y)), w: w, h: h };
    }
    function medir() { sc = 900 / V.w; cv.width = 900; cv.height = Math.max(1, Math.round(V.h * sc)); }
    function dibujar() {
      g.drawImage(foto, V.x, V.y, V.w, V.h, 0, 0, cv.width, cv.height);
      if (!activo) return;   // mientras se busca: solo la foto
      var x = (b.x - V.x) * sc, y = (b.y - V.y) * sc, w = b.w * sc, h = b.h * sc, k = cv.width / Math.max(1, cv.getBoundingClientRect().width || cv.width);
      g.fillStyle = 'rgba(0,0,0,.45)';   // fuera del recuadro, oscurecido
      g.fillRect(0, 0, cv.width, y); g.fillRect(0, y + h, cv.width, cv.height - y - h); g.fillRect(0, y, x, h); g.fillRect(x + w, y, cv.width - x - w, h);
      g.lineWidth = 3 * k; g.strokeStyle = '#3FD49A'; g.strokeRect(x, y, w, h);
      g.fillStyle = '#3FD49A'; g.strokeStyle = '#fff'; g.lineWidth = 2 * k;
      [[x, y], [x + w, y], [x, y + h], [x + w, y + h]].forEach(function (p) { g.beginPath(); g.arc(p[0], p[1], 10 * k, 0, 6.2832); g.fill(); g.stroke(); });
    }
    function punto(e) { var r = cv.getBoundingClientRect(); return { x: V.x + (e.clientX - r.left) / r.width * V.w, y: V.y + (e.clientY - r.top) / r.height * V.h, k: V.w / r.width }; }
    cv.style.touchAction = 'none';
    cv.onpointerdown = function (e) {
      if (!activo) return; e.preventDefault();
      if (alCambiar) alCambiar(null, 'toque');   // la persona tomó el control: el ajuste automático ya no lo mueve
      var p = punto(e), radio = 32 * p.k, esq = null;   // ~32 px de pantalla alrededor de cada esquina
      [['nw', b.x, b.y], ['ne', b.x + b.w, b.y], ['sw', b.x, b.y + b.h], ['se', b.x + b.w, b.y + b.h]].forEach(function (c) {
        var d = Math.hypot(p.x - c[1], p.y - c[2]); if (d < radio && (!esq || d < esq.d)) esq = { k: c[0], d: d };
      });
      var dentro = p.x >= b.x && p.x <= b.x + b.w && p.y >= b.y && p.y <= b.y + b.h;
      if (!esq && !dentro) { b = recortarCaja({ x: p.x - b.w / 2, y: p.y - b.h / 2, w: b.w, h: b.h }); dibujar(); }   // toque fuera: lleva el recuadro ahí
      arr = { modo: esq ? esq.k : 'mover', p0: p, b0: { x: b.x, y: b.y, w: b.w, h: b.h } };
      try { cv.setPointerCapture(e.pointerId); } catch (er) {}
    };
    cv.onpointermove = function (e) {
      if (!arr) return;
      var p = punto(e), dx = p.x - arr.p0.x, dy = p.y - arr.p0.y, o = arr.b0, x0 = o.x, y0 = o.y, x1 = o.x + o.w, y1 = o.y + o.h, m = arr.modo;
      var mw = Math.min(V.w, W * 0.05), mh = Math.min(V.h, H * 0.05);
      if (m === 'mover') { b = recortarCaja({ x: o.x + dx, y: o.y + dy, w: o.w, h: o.h }); dibujar(); return; }
      if (m.indexOf('w') >= 0) x0 = Math.max(V.x, Math.min(x1 - mw, x0 + dx)); else x1 = Math.min(V.x + V.w, Math.max(x0 + mw, x1 + dx));
      if (m.indexOf('n') >= 0) y0 = Math.max(V.y, Math.min(y1 - mh, y0 + dy)); else y1 = Math.min(V.y + V.h, Math.max(y0 + mh, y1 + dy));
      b = { x: x0, y: y0, w: x1 - x0, h: y1 - y0 }; dibujar();
    };
    cv.onpointerup = cv.onpointercancel = function () { if (!arr) return; arr = null; if (alCambiar) alCambiar(api.caja(), 'persona'); };
    var api = {
      caja: function () { return { x: Math.round(b.x), y: Math.round(b.y), w: Math.round(b.w), h: Math.round(b.h) }; },
      poner: function (c) { b = recortarCaja(c); dibujar(); if (alCambiar) alCambiar(api.caja(), false); },
      activar: function (si) { activo = !!si; dibujar(); },
      // acercar la vista a una zona de la foto (px de la foto); null = foto entera
      enfocar: function (z) {
        V = z ? { x: Math.max(0, z.x), y: Math.max(0, z.y), w: Math.min(W - Math.max(0, z.x), z.w), h: Math.min(H - Math.max(0, z.y), z.h) } : { x: 0, y: 0, w: W, h: H };
        medir(); b = recortarCaja(b); dibujar();
      }
    };
    medir(); b = recortarCaja(caja); dibujar();
    return api;
  }
  // zona ampliada alrededor de la firma para ajustarla: ~1,8 × el ancho del recuadro (mín. 55 % de la cédula) y
  // ~2,6 × su alto, sin salir de la foto. La firma está siempre en la parte de abajo: no hace falta la cédula entera.
  function zonaAjuste(c, W, H) {
    if (c.y + c.h / 2 < H * 0.45) return { x: 0, y: 0, w: W, h: H };   // recuadro arriba (no es la firma): la foto entera para buscarla
    var w = Math.min(W, Math.max(c.w * 1.8, W * 0.55)), h = Math.min(H, Math.max(c.h * 2.6, w * 0.38));
    var x = Math.max(0, Math.min(W - w, c.x + c.w / 2 - w / 2)), y = Math.max(0, Math.min(H - h, c.y + c.h / 2 - h / 2));
    return { x: x, y: y, w: w, h: h };
  }
  // vista ampliada del recorte (en la cédula completa la firma se ve chica)
  function dibujarRecorte(zc, foto, c) {
    var bw = Math.max(1, c.w), bh = Math.max(1, c.h), zw = 640, zh = Math.max(60, Math.min(280, Math.round(zw * bh / bw)));
    zc.width = zw; zc.height = zh; var z = zc.getContext('2d'); z.fillStyle = '#f4f4f4'; z.fillRect(0, 0, zw, zh);
    var k = Math.min(zw / bw, zh / bh), dw = bw * k, dh = bh * k; z.drawImage(foto, c.x, c.y, bw, bh, (zw - dw) / 2, (zh - dh) / 2, dw, dh);
  }

  // hoja de la firma del frente: la foto ya tomada aparece al instante con «Buscando tu firma…»; cuando la página
  // la ubica, se muestra el recuadro para confirmar o ajustar. Sin acercamiento.
  //   o.foto: canvas del frente · o.listo: Promise<caja|null> · o.inicial(): caja de la zona habitual
  //   o.probar(caja) → refInfo|null (arma la referencia con esa caja) · o.si(caja, ajustado, refInfo) · o.rehacer()
  // Devuelve { sugerir(caja) }: la página puede mejorar el recuadro (rótulo OCR) mientras la persona no lo haya tocado.
  function confirmarFirmaFrente(hoja, o) {
    // dos vistas, sin scroll y con los botones siempre a mano:
    //  «resumen»: la firma encontrada en grande + [Ajustar] [Sí, es mi firma]
    //  «ajustar»: la foto del frente con el recuadro para mover/agrandar + [Volver a tomar] [Listo]
    var listo = false, tocado = false, avisoDebil = false, ed = null, fin = false, vistaAct = 'espera';
    hoja.hidden = false;
    hoja.innerHTML = '<b id="sfTit">Frente listo ✓</b>' +
      '<p class="muted" id="sfTxt" style="font-size:14px;margin:0">Buscando tu firma en la foto…</p>' +
      '<div class="sigedit" id="sfFoto"><canvas id="sfCv" aria-label="Foto del frente de tu cédula"></canvas>' +
      '<div class="sigedit-espera" id="sfEspera"><span class="busy">Buscando tu firma…</span></div></div>' +
      '<div class="sigzoom sigzoom-grande" id="sfZoomBox" hidden><canvas id="sfZoom" aria-label="Tu firma"></canvas></div>' +
      '<p class="sigedit-aviso" id="sfAviso" hidden></p>' +
      '<div class="row" id="sfBtns" hidden><button class="btn" id="sfIzq"></button><button class="btn primary" id="sfDer"></button></div>';
    var q = function (s) { return hoja.querySelector(s); }, zc = q('#sfZoom');
    ed = editorRecuadro(q('#sfCv'), o.foto, o.inicial(), function (c, quien) { if (quien) { tocado = true; avisoDebil = false; q('#sfAviso').hidden = true; } if (c) dibujarRecorte(zc, o.foto, c); });
    ed.activar(false);
    function aviso(t) { var a = q('#sfAviso'); a.hidden = !t; a.textContent = t || ''; }
    function vista(v, texto) {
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
    function mostrar(caja) {
      if (listo || fin) return; listo = true; clearTimeout(t);
      ed.poner(caja || o.inicial()); ed.activar(true);
      if (caja) vista('resumen'); else vista('ajustar', 'No encontramos tu firma. Arrastra el recuadro sobre ella y agrándalo desde las esquinas.');
    }
    var t = setTimeout(function () { mostrar(null); }, ESPERA_MAX_MS);
    Promise.resolve(o.listo).catch(function () { return null; }).then(function (c) { mostrar(c || null); });
    function confirmar() {
      var c = ed.caja(), ri = o.probar(c);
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
    return { sugerir: function (c) { if (c && listo && !tocado && !fin) { ed.poner(c); if (vistaAct === 'resumen') dibujarRecorte(zc, o.foto, ed.caja()); } } };
  }

  var api = Object.freeze({ firmaDelFrente: firmaDelFrente, confirmarFirmaFrente: confirmarFirmaFrente, editorRecuadro: editorRecuadro, zonaAjuste: zonaAjuste, firmaLejos: firmaLejos, revisarAcercamiento: revisarAcercamiento, rostroRespaldo: rostroRespaldo,
    zonaFirma: sigZone, ubicarFirma: locateSignature, bordeInferior: bordeInferior, agruparFirma: clusterSig, renglonesTexto: textRows, soloGrupo: keepCluster,
    analizarFirma: sigAnalyze, firmaReferencia: firmaReferencia,
    _umbrales: Object.freeze({ BORDE_MIN: BORDE_MIN, ROSTRO_ALTO_MIN: ROSTRO_ALTO_MIN, ROSTRO_PUNTAJE_MIN: ROSTRO_PUNTAJE_MIN }) });
  raiz.MOCCedula = api;
  if (typeof module !== 'undefined' && module.exports) module.exports = api;   // pruebas en node
})(typeof window !== 'undefined' ? window : globalThis);
