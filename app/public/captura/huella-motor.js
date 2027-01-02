/*
 * Motor de la huella fuera de la página (MatchOnCard): el análisis corre en un worker y no congela la cámara.
 *
 * Este archivo se usa de dos formas:
 *   - como worker: carga FPEngine y responde { id, type, p } con { id, ok, out } o { id, ok: false, err }
 *   - en la página (window.MOCMotor): crea el worker y le envía el trabajo
 * makeHandler se movió tal cual desde legacy/validacion_3_pasos.html: no cambia el cotejo ni el umbral.
 *
 * API pública (window.MOCMotor, congelado):
 *   conectar(FPEngine)   { call(tipo, datos), callAparte(tipo, datos) }, las dos devuelven una promesa
 *     call         usa el worker de siempre, que recuerda la cédula y las tomas; sin workers, trabaja en la página
 *     callAparte   búsqueda larga en un worker propio, que se cierra al terminar: no deja esperando a la captura
 */
(function (raiz) {
  'use strict';
  const RUTA = '/captura/huella-motor.js', FPENGINE = '/captura/motores/fpengine.js';

  function makeHandler(E) {
    let card = null, scan = null, lastInterim = 0;
    const coverage = () => (card ? Math.min(1, scan.summary().area / (card.areaPx * 0.9)) : 0);
    function missing(C, m) {
      // zonas de la huella de la cédula que el mosaico todavía no cubre
      const M = card.maskSmall, T = m.T, reg = { punta: [0, 0], base: [0, 0], costados: [0, 0] };
      for (let y = 0; y < M.h; y++) for (let x = 0; x < M.w; x++) {
        if (!M.data[y * M.w + x]) continue;
        const px = x * M.s, py = y * M.s, X = T.c * px - T.sn * py + T.tx, Y = T.sn * px + T.c * py + T.ty;
        const cm = C.maskSmall, cx = Math.floor(X / cm.s), cy = Math.floor(Y / cm.s);
        const cov = cx >= 0 && cy >= 0 && cx < cm.w && cy < cm.h && cm.data[cy * cm.w + cx] === 1;
        const fy = y / M.h, fx = x / M.w, k = fy < 0.33 ? 'punta' : fy > 0.7 ? 'base' : (fx < 0.25 || fx > 0.75) ? 'costados' : null;
        if (k) { reg[k][0]++; if (!cov) reg[k][1]++; }
      }
      let best = null, bf = 0.35;
      for (const [k, [n, u]] of Object.entries(reg)) if (n && u / n > bf) { bf = u / n; best = k; }
      return best === 'punta' ? 'la punta del dedo' : best === 'base' ? 'la parte baja de la yema' : best === 'costados' ? 'los costados' : null;
    }
    const slimJoint = (J) => J && { P: J.P, logit: J.logit, evidence: J.evidence, mirror: J.mirror, polarity: J.polarity, rotationDeg: J.rotationDeg,
      fragments: J.fragments, inside: J.inside, positive: J.positive, coverage: J.coverage, covGrid: J.covGrid, hint: jointHint(J) };
    function jointHint(J) {
      // zona de la cédula aún sin fragmentos que aporten
      if (!J || !J.covGrid) return null;
      const G = J.covGrid, reg = { punta: [0, 0], base: [0, 0], costados: [0, 0] }, M = card.maskSmall;
      for (let y = 0; y < G.h; y++) for (let x = 0; x < G.w; x++) {
        const px = (J.mirror ? G.w - 1 - x : x) * G.s + G.s / 2, py = y * G.s + G.s / 2;
        const mx = Math.floor(px / M.s), my = Math.floor(py / M.s); if (mx < 0 || my < 0 || mx >= M.w || my >= M.h || !M.data[my * M.w + mx]) continue;
        const fy = y / G.h, fx = x / G.w, k = fy < 0.33 ? 'punta' : fy > 0.7 ? 'base' : (fx < 0.25 || fx > 0.75) ? 'costados' : null;
        if (k) { reg[k][0]++; if (!G.data[y * G.w + x]) reg[k][1]++; }
      }
      let best = null, bf = 0.5; for (const [k, [n, u]] of Object.entries(reg)) if (n && u / n > bf) { bf = u / n; best = k; }
      return best === 'punta' ? 'la punta del dedo' : best === 'base' ? 'la parte baja de la yema' : best === 'costados' ? 'los costados' : null;
    }
    let frames = [], bestFrame = null;
    // ── análisis automático del pulgar (herramienta «Foto de huella»): canal de color, polaridad y máscara ──
    // Se eligen por la calidad de la propia foto del pulgar, sin mirar la cédula. Las primeras tomas prueban
    // todas las opciones; luego la elección queda fija para el resto del escaneo (mismo costo que antes).
    const CHN = { luma: [0.299, 0.587, 0.114], r: [1, 0, 0], g: [0, 1, 0], b: [0, 0, 1] };
    const RELAX = { maskCoh: 0.22, maskStd: 0.05, maskPer: 0.2 };   // máscara permisiva calibrada con pulgares reales
    let auto = null;
    const autoReset = () => { auto = { chanAcc: { luma: 0, r: 0, g: 0, b: 0 }, chanN: 0, chan: null, cfgAcc: {}, cfgN: 0, cfg: null, polAcc: { true: 0, false: 0 }, polN: 0, pol: null }; };
    autoReset();
    function chanGray(rgba, w, h, k) { const o = new Float32Array(w * h); for (let i = 0, j = 0; i < w * h; i++, j += 4) o[i] = (k[0] * rgba[j] + k[1] * rgba[j + 1] + k[2] * rgba[j + 2]) / 255; return { w, h, data: o }; }
    function pickChannel(rgba, w, h) {
      if (auto.chan) return auto.chan;
      const sc = Math.min(1, 420 / Math.max(w, h));
      for (const ch of Object.keys(CHN)) {
        let g = chanGray(rgba, w, h, CHN[ch]); if (sc < 1) g = E.resize(g, w * sc, h * sc);
        let a; try { a = E.assessFrame(g); } catch (e) { a = { coverage: 0, cohMean: 0, period: 0 }; }
        auto.chanAcc[ch] += a.coverage * a.cohMean * (a.period ? 1 : 0.5);
      }
      auto.chanN++;
      const best = Object.keys(auto.chanAcc).sort((a, b) => auto.chanAcc[b] - auto.chanAcc[a])[0];
      if (auto.chanN >= 3) auto.chan = best;
      return best;
    }
    function analyzeSmallAuto(g) {
      // versión reducida (registro entre fotogramas): máscara normal, polaridad automática
      const pols = auto.pol !== null ? [auto.pol] : [true, false]; let best = null;
      for (const inv of pols) { try { const t = E.analyze(g, { mirror: true, invert: inv }); if (!best || t.quality > best.quality) best = t; } catch (e) {} }
      if (best && auto.pol === null) { auto.polAcc[best.invert] += best.quality; if (++auto.polN >= 3) auto.pol = auto.polAcc.true >= auto.polAcc.false; }
      return best;
    }
    function analyzeWideAuto(g) {
      // fotograma amplio: ambas polaridades × máscara normal y permisiva; se queda con la de mayor calidad
      const cfgs = auto.cfg ? [auto.cfg] : [{ inv: true, relax: false }, { inv: true, relax: true }, { inv: false, relax: false }, { inv: false, relax: true }];
      let best = null;
      for (const c of cfgs) { try { const t = E.analyze(g, { mirror: true, invert: c.inv, ...(c.relax ? RELAX : {}) }); if (!best || t.quality > best.t.quality) best = { t, c }; } catch (e) {} }
      if (best && !auto.cfg) {
        const k = best.c.inv + '|' + best.c.relax; auto.cfgAcc[k] = (auto.cfgAcc[k] || 0) + best.t.quality;
        if (++auto.cfgN >= 2) { const [inv, relax] = Object.keys(auto.cfgAcc).sort((a, b) => auto.cfgAcc[b] - auto.cfgAcc[a])[0].split('|'); auto.cfg = { inv: inv === 'true', relax: relax === 'true' }; }
      }
      return best;
    }
    const IDT = { s: 1, rot: 0, c: 1, sn: 0, tx: 0, ty: 0 };
    const FRAME_OPT = { scales: [0.9, 1, 1.1], tile: 72, peaks: 4, rotRange: 1.05 };
    const FRAME_OPT_SLOW = { scales: [0.92, 1.05], tile: 72, peaks: 3, rotRange: 0.9 };   // teléfonos más lentos
    let mosaicJ = null, photoMode = false;
    function session() {
      const a = frameSession(), m = mosaicJ && mosaicJ.fragments >= 4 ? { P: mosaicJ.P, logit: mosaicJ.logit, evidence: mosaicJ.evidence, mirror: mosaicJ.mirror, polarity: mosaicJ.polarity,
        rotationDeg: mosaicJ.rotationDeg, fragments: frames.length, agree: mosaicJ.positive, strong: mosaicJ.positive, inside: mosaicJ.inside, positive: mosaicJ.positive,
        coverage: mosaicJ.coverage, covGrid: mosaicJ.covGrid, method: 'bloque' } : null;
      if (!a && !m) return null;
      // se usa el método con más evidencia, descontando que se probaron dos
      const best = !m || (a && a.logit >= m.logit) ? a : m, logit = best.logit - Math.log(a && m ? 2 : 1);
      return { ...best, logit: +logit.toFixed(2), P: +(1 / (1 + Math.exp(-logit))).toFixed(4) };
    }
    function frameSession() {
      // probabilidad por fotogramas: mejor fotograma, corregido por cuántos se evaluaron, más un aporte
      // por cada fotograma adicional que concuerde (mismo espejo y rotación similar) con evidencia fuerte
      const W = frames.filter((f) => f.wide); if (!W.length) return null;
      // foto decisiva: decide la última foto, sola (como el prototipo doc/foto-huella.html)
      const b = photoMode ? W[W.length - 1] : W.reduce((a, f) => (f.logit > a.logit ? f : a));
      const agree = photoMode ? [b] : W.filter((f) => f.mirror === b.mirror && Math.abs(((f.rot - b.rot + 540) % 360) - 180) <= 30 && f.logit >= 3);
      const logit = photoMode ? b.logit : b.logit - Math.log(W.length) + 0.8 * Math.min(5, Math.max(0, agree.length - 1));
      const P = 1 / (1 + Math.exp(-logit));
      const G = b.covGrid, cov = G ? new Uint8Array(G.data.length) : null;
      if (G) for (const f of agree) if (f.covGrid && f.covGrid.data.length === cov.length) for (let k = 0; k < cov.length; k++) cov[k] |= f.covGrid.data[k];
      let cc = 0; if (cov) for (const v of cov) cc += v;
      const cells = G ? b.coverage > 0 ? (G.data.reduce((a, v) => a + v, 0) / b.coverage) : 0 : 0;
      return { P: +P.toFixed(4), logit: +logit.toFixed(2), evidence: b.evidence, mirror: b.mirror, polarity: b.polarity, rotationDeg: b.rot,
        fragments: frames.length, agree: agree.length, strong: frames.filter((f) => f.logit >= 3).length, inside: b.inside, positive: b.positive,
        coverage: cells ? +Math.min(1, cc / cells).toFixed(3) : b.coverage, covGrid: G ? { ...G, data: cov } : null, method: photoMode ? 'foto' : 'fotogramas' };
    }
    return function handle(type, p) {
      if (type === 'locate') {
        const r = E.locateFingerprint(p.gray);
        return { box: r.box, score: r.score, period: r.candidates[0] ? r.candidates[0].period : 0 };
      }
      if (type === 'locateMulti') {
        // imagen completa + mitades a mayor resolución (crestas finas en huellas pequeñas)
        const g = p.gray, tries = [{ x: 0, y: 0, w: g.w, h: g.h }, { x: 0, y: 0, w: g.w * 0.55, h: g.h }, { x: g.w * 0.45, y: 0, w: g.w * 0.55, h: g.h },
          { x: 0, y: 0, w: g.w * 0.4, h: g.h * 0.7 }, { x: g.w * 0.3, y: 0, w: g.w * 0.4, h: g.h * 0.7 }, { x: g.w * 0.6, y: 0, w: g.w * 0.4, h: g.h * 0.7 }];
        let best = { box: null, score: 0 };
        for (const t of tries) {
          let sub = t.x || t.w < g.w ? E.crop(g, t.x, t.y, t.w, t.h) : g, k = 1;
          // con cámaras de menor resolución las crestas impresas quedan muy finas: se amplía el recorte
          if (sub.w < 700) { k = 2; sub = E.resize(sub, sub.w * 2, sub.h * 2); }
          const r = E.locateFingerprint(sub);
          if (r.box && r.score > best.score) best = { score: r.score, box: { x: r.box.x / k + t.x, y: r.box.y / k + t.y, w: r.box.w / k, h: r.box.h / k } };
        }
        return best;
      }
      if (type === 'card') {
        // 1) silueta de tinta de la huella impresa (evita las líneas de seguridad del fondo)
        const region = p.region ? E.crop(p.gray, p.region.x, p.region.y, p.region.w, p.region.h) : p.gray;
        const P = E.cropPrint(region);
        if (P && P.fill > 0.45 && P.box.w * P.box.h > region.w * region.h * 0.04) {
          const t = E.analyze(P.gray, { roi: P.roi });
          if (t.quality >= 35 && t.minutiae.length >= 12) {
            const ox = p.region ? p.region.x : 0, oy = p.region ? p.region.y : 0;
            card = t; return { tpl: t, box: { x: P.box.x + ox, y: P.box.y + oy, w: P.box.w, h: P.box.h }, score: 1, method: 'silueta' };
          }
        }
        // 2) respaldo: localizador por textura
        const r = E.locateFingerprint(p.gray), h = p.hint;
        const near = r.box && h && Math.abs(r.box.x + r.box.w / 2 - h.x - h.w / 2) < h.w * 0.5 && Math.abs(r.box.y + r.box.h / 2 - h.y - h.h / 2) < h.h * 0.5;
        const b = near || (r.box && !h) ? r.box : h;
        if (!b) throw new Error('No se encontró la huella en la cédula.');
        const t = E.analyze(E.crop(p.gray, b.x, b.y, b.w, b.h), {});
        card = t; return { tpl: t, box: b, score: r.score };
      }
      if (type === 'setCard') { card = p.tpl; return { ok: true }; }
      // ── cotejo por fotogramas: cada fotograma nítido del pulgar se compara por teselas con la cédula ──
      if (type === 'frameStart') { frames = []; bestFrame = null; scan = E.createScan(); lastInterim = 0; mosaicJ = null; photoMode = !!p.photo; autoReset(); return { ok: true }; }
      if (type === 'frameAdd') {
        const autoMode = p.invert === 'auto';
        if (p.rgba) {
          // el cuadro llega en color: se elige el canal que mejor muestra los surcos
          const ch = pickChannel(p.rgba, p.w, p.h), gray = chanGray(p.rgba, p.w, p.h, CHN[ch]);
          let mean = 0; for (const v of gray.data) mean += v; mean /= gray.data.length;
          for (let y = 0; y < gray.h; y++) for (let x = 0; x < gray.w; x++) { const u = x / gray.w - 0.5, v = y / gray.h - 0.5; if (u * u + v * v > 0.25) gray.data[y * gray.w + x] = mean; }
          p = { ...p, rgba: null, chan: ch, gray, graySmall: E.resize(gray, p.dimS * gray.w / p.dim, p.dimS * gray.h / p.dim) };
        }
        // a) versión reducida (surco ≈ 12 px) para registrar los fotogramas entre sí (bloque)
        let ts = null;
        if (p.photo) { /* la foto decisiva no se registra en bloque */ }
        else if (autoMode) ts = analyzeSmallAuto(p.graySmall);
        else try { ts = E.analyze(p.graySmall, { mirror: true, invert: p.invert }); } catch (e) {}
        // b) un fotograma que abarca buena parte del dedo se compara solo, a resolución completa;
        //    los parciales (acercamiento a una zona) se registran entre sí y se ubican en bloque
        const wideGuess = p.photo || (ts && ts.areaPx >= 0.45 * card.areaPx);   // la foto decisiva siempre se compara completa
        let blockAccepted = false;
        if (!wideGuess) try {
          const sa = scan.add(ts); blockAccepted = sa.accepted;
          if (sa.accepted && sa.patches >= 4 && sa.patches - lastInterim >= 3) { lastInterim = sa.patches; mosaicJ = E.jointVerify(card, scan.fragments(), { peaks: 4, scales: [0.9, 1, 1.1] }); }
        } catch (e) {}
        let t = null;
        let cfg = null;
        if (wideGuess && autoMode) { const b = analyzeWideAuto(p.gray); if (b) { t = b.t; cfg = b.c; } }
        else if (wideGuess) { try { t = E.analyze(p.gray, { mirror: true, invert: p.invert, maskCoh: 0.22, maskStd: 0.05, maskPer: 0.2 }); } catch (e) {} }
        if (!t) t = ts;
        if (!t || t.quality < 50 || t.minutiae.length < 8) return { accepted: blockAccepted, reason: blockAccepted ? 'bloque' : 'fotograma pobre', session: session() };
        const wide = !!wideGuess && t !== ts;
        const J = wide ? E.jointVerify(card, [{ tpl: t, T: IDT }], p.slow ? FRAME_OPT_SLOW : FRAME_OPT) : { P: 0, logit: -9, evidence: 0, mirror: false, polarity: 1, rotationDeg: 0, positive: 0, inside: 0, coverage: 0, covGrid: null, alternatives: [], per: [] };
        const fr = { wide, i: frames.length, quality: t.quality, P: J.P, logit: J.logit, evidence: J.evidence, mirror: J.mirror, polarity: J.polarity, rot: J.rotationDeg,
          positive: J.positive, inside: J.inside, coverage: J.coverage, covGrid: J.covGrid, alternatives: J.alternatives,
          analisis: { canal: p.chan || 'gb', crestasClaras: t.invert, mascara: cfg ? (cfg.relax ? 'permisiva' : 'normal') : wide ? 'permisiva' : 'normal' } };
        frames.push(fr);
        if (photoMode || !bestFrame || fr.logit > bestFrame.fr.logit || (!bestFrame.fr.wide && t.quality > bestFrame.tpl.quality)) bestFrame = { fr, tpl: t, J };
        const ridge = (() => { try {
          const k = Math.max(1, Math.ceil(Math.max(t.w, t.h) / 150)), w = Math.ceil(t.w / k), h = Math.ceil(t.h / k), d = new Uint8Array(w * h), sk = t.images.skel, mk = t.images.mask;
          for (let y = 0; y < t.h; y++) for (let x = 0; x < t.w; x++) { const i = y * t.w + x, o = ((y / k) | 0) * w + ((x / k) | 0); if (sk[i]) d[o] = 2; else if (mk[i] && !d[o]) d[o] = 1; }
          return { w, h, data: d };
        } catch (e) { return null; } })();
        // foto decisiva: surcos binarizados en blanco y negro (crestas negras), para mostrar a la persona
        const bw = p.photo ? (() => { try {
          const k = Math.max(1, Math.ceil(Math.max(t.w, t.h) / 200)), w = Math.ceil(t.w / k), h = Math.ceil(t.h / k), d = new Uint8Array(w * h), bn = t.images.bin, mk = t.images.mask;
          for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
            let on = 0, n = 0, m = 0;
            for (let yy = y * k; yy < Math.min(t.h, y * k + k); yy++) for (let xx = x * k; xx < Math.min(t.w, x * k + k); xx++) { const i = yy * t.w + xx; n++; if (mk[i]) { m++; if (bn[i]) on++; } }
            d[y * w + x] = m * 2 < n ? 255 : Math.round(255 * (1 - on / m));
          }
          return { w, h, data: d };
        } catch (e) { return null; } })() : null;
        return { accepted: true, reason: 'evaluado', frame: { ...fr, covGrid: undefined }, session: session(), ridge, bw, pts: t.minutiae.map((m) => ({ x: m.x / t.scale, y: m.y / t.scale })) };
      }
      if (type === 'frameFinish') {
        if (!bestFrame) throw new Error('No hubo fotogramas nítidos suficientes.');
        try { const fr = scan.fragments(); if (fr.length >= 4 && fr.length - lastInterim > 0) mosaicJ = E.jointVerify(card, fr, { peaks: 6, scales: [0.9, 1, 1.1] }); } catch (e) {}
        if (!bestFrame) throw new Error('No hubo fotogramas nítidos suficientes.');
        const S0 = session(), t = bestFrame.tpl;
        const outlines = [];
        let J = bestFrame.J;
        if (S0.method === 'bloque') {
          J = mosaicJ; const fr = scan.fragments();
          fr.forEach((f, j) => { const q = J.per[j]; if (!q || !q.T) return; const tt = f.tpl, pts = [];
            for (let k = 0; k < 24; k++) { const a = (k / 24) * Math.PI * 2, x = tt.w / 2 + Math.cos(a) * tt.w * 0.42, y = tt.h / 2 + Math.sin(a) * tt.h * 0.42; pts.push([q.T.c * x - q.T.sn * y + q.T.tx, q.T.sn * x + q.T.c * y + q.T.ty]); }
            outlines.push({ llr: q.llr, pts }); });
        } else {
          // contornos de las teselas del mejor fotograma, en coords de la cédula
          const tiles = E.tileFragments([{ tpl: t, T: IDT }], FRAME_OPT.tile);
          J.per.forEach((q, j) => { if (!q || !q.T || !tiles[j]) return; const tl = tiles[j].tpl, c = [[0, 0], [tl.w, 0], [tl.w, tl.h], [0, tl.h]];
            outlines.push({ llr: q.llr, pts: c.map(([x, y]) => [q.T.c * x - q.T.sn * y + q.T.tx, q.T.sn * x + q.T.c * y + q.T.ty]) }); });
        }
        let ref = null; try { ref = E.match(card, t, { trials: 4 }); } catch (e) {}
        const enh = t.images.enh, mk = t.images.mask, md = new Float32Array(enh.data.length);
        for (let i = 0; i < md.length; i++) md[i] = mk[i] ? enh.data[i] : 0.5;
        return { joint: { ...S0, outlines, alternatives: J.alternatives, per: J.per.map((q) => ({ llr: q.llr, outside: q.outside, feat: q.feat })) },
          tpl: t, match: ref, mosaic: { w: t.w, h: t.h, data: md } };
      }
      if (type === 'scanStart') { scan = E.createScan(); lastInterim = 0; return { ok: true }; }
      if (type === 'scanAdd') {
        let t = null; try { t = E.analyze(p.gray, { mirror: true, invert: p.invert }); } catch (e) { t = null; }
        const s = scan.add(t), out = { ...s, coverage: coverage() };
        delete out.T;
        if (s.accepted) {
          const im = scan.image(150); out.preview = { w: im.img.w, h: im.img.h, data: im.img.data };
          out.pts = t.minutiae.map((m) => ({ x: m.x / t.scale, y: m.y / t.scale }));
          // cotejo conjunto de los fragmentos nítidos contra la cédula (sin fundir imágenes)
          if (card && s.patches >= 4 && s.patches - lastInterim >= 3) {
            lastInterim = s.patches;
            try { const J = E.jointVerify(card, scan.fragments(), { peaks: 4 }); out.joint = slimJoint(J); } catch (e) {}
          }
        }
        return out;
      }
      if (type === 'scanFinish') {
        const frags = scan.fragments(); if (!frags.length) throw new Error('Todavía no hay fragmentos suficientes.');
        const J = E.jointVerify(card, frags, { peaks: 6 });
        // referencia: el cotejo anterior sobre la huella armada (solo informativo)
        let ref = null, C = null; try { C = scan.template(); ref = E.match(card, C, { trials: 4 }); } catch (e) {}
        const im = scan.image(420);
        // contorno de cada fragmento en coordenadas de la cédula (para dibujarlo en el informe)
        const outlines = frags.map((f, j) => { const p = J.per[j]; if (!p || !p.T) return null; const t = f.tpl, pts = [];
          for (let k = 0; k < 24; k++) { const a = (k / 24) * Math.PI * 2, x = t.w / 2 + Math.cos(a) * t.w * 0.42, y = t.h / 2 + Math.sin(a) * t.h * 0.42; pts.push([p.T.c * x - p.T.sn * y + p.T.tx, p.T.sn * x + p.T.c * y + p.T.ty]); }
          return { llr: p.llr, pts }; });
        return { joint: { ...slimJoint(J), per: J.per.map((p) => ({ llr: p.llr, outside: p.outside, feat: p.feat })), alternatives: J.alternatives, outlines },
          tpl: C, match: ref, mosaic: im ? { w: im.img.w, h: im.img.h, data: im.img.data } : null, coverage: coverage() };
      }
      throw new Error('Operación desconocida: ' + type);
    };
  }

  // ───────── dentro del worker ─────────
  if (typeof raiz.importScripts === 'function') {
    raiz.importScripts(FPENGINE);
    const handle = makeHandler(raiz.FPEngine);
    raiz.onmessage = (ev) => {
      const { id, type, p } = ev.data;
      try { raiz.postMessage({ id, ok: true, out: handle(type, p) }); } catch (e) { raiz.postMessage({ id, ok: false, err: e.message }); }
    };
    return;
  }

  // ───────── en la página ─────────
  function conectar(E) {
    let worker = null, rid = 0; const pending = new Map();
    const localHandle = makeHandler(E);   // respaldo si el navegador no permite workers
    try {
      worker = new Worker(RUTA);
      worker.onmessage = (ev) => { const r = pending.get(ev.data.id); if (!r) return; pending.delete(ev.data.id); ev.data.ok ? r.res(ev.data.out) : r.rej(new Error(ev.data.err)); };
      // si el worker no arranca (p. ej. no pudo cargar el motor), lo pendiente se resuelve en la página
      worker.onerror = () => { worker = null; for (const [id, r] of pending) { pending.delete(id); call(r.type, r.p).then(r.res, r.rej); } };
    } catch (e) { worker = null; }
    function call(type, p) {
      if (worker) return new Promise((res, rej) => { const id = ++rid; pending.set(id, { res, rej, type, p }); worker.postMessage({ id, type, p }); });
      return new Promise((res, rej) => setTimeout(() => { try { res(localHandle(type, p)); } catch (e) { rej(e); } }, 0));
    }
    function callAparte(type, p) {
      return new Promise((res, rej) => {
        if (!worker) return rej(new Error('Sin workers'));
        const w = new Worker(RUTA), fin = (f, v) => { w.terminate(); f(v); };
        w.onmessage = (ev) => (ev.data.ok ? fin(res, ev.data.out) : fin(rej, new Error(ev.data.err)));
        w.onerror = () => fin(rej, new Error('No se pudo iniciar la búsqueda'));
        w.postMessage({ id: 1, type, p });
      });
    }
    return Object.freeze({ call, callAparte });
  }
  raiz.MOCMotor = Object.freeze({ conectar });
})(self);
