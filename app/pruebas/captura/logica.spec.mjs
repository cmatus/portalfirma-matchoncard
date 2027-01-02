import { readFileSync } from 'node:fs';
import { expect, test } from '@playwright/test';

// Las decisiones de la captura (src/captura/), tal como las usa la página: el archivo ya compilado.
const cargar = () => { const w = {}; new Function('window', readFileSync(new URL('../../public/captura/logica.js', import.meta.url), 'utf8'))(w); return w; };
const { MOCLogica: L, MOCRitmo: R, MOCHuella: H, MOCEstado: E } = cargar();
const ok = { text: 'Coincide', level: 'ok' }, mal = { text: 'No coincide', level: 'bad' }, duda = { text: 'No concluyente', level: 'warn' };

test('regla de decisión: 2 de 3 factores', () => {
  const nivel = (...v) => L.veredictoGlobal(...v).level;
  expect(nivel(ok, ok, ok)).toBe('ok');
  for (const malo of [mal, duda, null]) for (const v of [[malo, ok, ok], [ok, malo, ok], [ok, ok, malo]]) expect(nivel(...v)).toBe('warn');
  for (const v of [[ok, mal, mal], [mal, ok, duda], [null, null, ok], [null, null, null], [mal, mal, mal]]) expect(nivel(...v)).toBe('bad');
  expect(L.veredictoGlobal(ok, mal, ok).note).toBe('Dos de tres factores coinciden con la cédula; el rostro no coincide.');
  expect(L.veredictoGlobal(null, ok, ok).note).toBe('Dos de tres factores coinciden con la cédula; la huella no se pudo confirmar.');
  expect(L.veredictoGlobal(mal, mal, null).note).toBe('Se necesitan al menos 2 de 3 factores correctos; la huella, el rostro y la firma no se confirmaron.');
});

test('umbrales de la huella y del rostro', () => {
  const foto = (P) => L.verdictOf({ P, method: 'foto', fragments: 1, inside: 9 });
  expect([0.99, 0.9899, 0.9, 0.8999, 0.2, 0.1999].map((P) => foto(P).text)).toEqual(['Coincide', 'Coincidencia probable', 'Coincidencia probable', 'No concluyente', 'No concluyente', 'No coincide']);
  expect(foto(0.99).level).toBe('ok'); expect(foto(0.9899).level).toBe('warn');
  for (const J of [null, { P: 1, method: 'bloque', inside: 3, fragments: 9 }, { P: 1, method: 'fotogramas', inside: 9, fragments: 2 }, { P: 1, method: 'foto', inside: 9, fragments: 0 }]) expect(L.verdictOf(J)).toEqual({ text: 'Muestra insuficiente', level: 'warn' });
  expect([0.52, 0.521, 0.58, 0.581, 0.64, 0.641, null].map((d) => L.faceVerdict(d).level)).toEqual(['ok', 'warn', 'warn', 'warn', 'warn', 'bad', 'warn']);
});

test('lectura de la cédula: RUN, nombre y cruce con el reverso', () => {
  expect(['11111111', '12345678', '6', '20'].map(L.runDV)).toEqual(['1', '5', 'K', '5']);
  const f = L.parseFront('APELLIDOS\nPRUEBA\nSINTÉTICA\nNOMBRES\nPersona Inventada\nNACIONALIDAD\nCHILENA\nRUN 12.345.678-5');
  expect(f).toMatchObject({ surnames: 'PRUEBA SINTETICA', names: 'PERSONA INVENTADA', run: '12345678-5', runValid: true });
  expect(L.parseFront('RUN 12.345.678-9').runValid).toBe(false);
  const m = L.parseMRZ('INCHL1234567890<<<<<<<<<<<<<<<\n9001011M3001011CHL12345678<5<<1\nPRUEBA<SINTETICA<<PERSONA<INVENTADA');
  expect(m).toMatchObject({ surnames: 'PRUEBA SINTETICA', names: 'PERSONA INVENTADA', run: '12345678-5' });
  expect(L.cruzar(f, m).check).toEqual({ nameRatio: 1, nameMatch: true, runMatch: true });
  // sin etiquetas en el frente, el nombre se completa con la MRZ aunque una letra se haya leído mal
  expect(L.cruzar(L.parseFront('PRUEBA SINTETLCA\nPERSONA INVENTADA'), m).front).toMatchObject({ surnames: 'PRUEBA SINTETICA', names: 'PERSONA INVENTADA' });
  expect(L.cruzar(L.parseFront('OTRA GENTE DISTINTA\nRUN 11.111.111-1'), m).check).toEqual({ nameRatio: 0, nameMatch: false, runMatch: false });
});

test('huella: teléfonos lentos y fotos que no se comparan', () => {
  const yema = { coverage: 0.4, brightness: 0.5, period: 9, cohMean: 0.5 };
  expect([R.cuadrosListos(100, 4), R.cuadrosListos(570, 4)]).toEqual([4, 2]);
  expect([R.fotoDirecta(yema, true), R.fotoDirecta(yema, false), R.conviene(570, 15), R.conviene(100, 60)]).toEqual([true, false, true, false]);
  expect([H.sinDedo(yema, true), H.sinDedo(yema, false), H.sinDedo(null, true), H.sinZonas({ inside: 0 }), H.sinZonas({ inside: 1 })]).toEqual([false, true, true, true, false]);
  expect(H.textoRechazo('otro motivo').titulo).toBe('No se pudieron leer los surcos');
});

test('cámara: cuándo un cuadro sirve y si hay una tarjeta en el marco', async () => {
  const bueno = { brightness: 0.5, edges: 0.1, sharpness: 0.05, motion: 0.01 };
  expect([L.docGate(bueno), L.docGate({ ...bueno, brightness: 0.1 }), L.docGate({ ...bueno, motion: 0.03 }), L.docGate({ ...bueno, motion: 0.03 }, 0.035)].map((r) => r[2])).toEqual([true, false, false, true]);
  const pulgar = { coverage: 0.6, brightness: 0.5, period: 9, cohMean: 0.5, motion: 0.06 };
  expect([L.gatePhoto(pulgar, 6, 20, true, 100), L.gatePhoto(pulgar, 6, 20, true, 570), L.gatePhoto(pulgar, 4.4, 20, true, 570), L.gatePhoto(pulgar, 6, 20, false, 570)].map((r) => r[2])).toEqual([false, true, false, false]);
  expect([L.isSkin([200, 150, 120]), L.isSkin([120, 150, 200])]).toEqual([true, false]);
  const w = 240, h = 150, imagen = (f) => ({ w, h, data: Float32Array.from({ length: w * h }, (_, i) => f(i % w, Math.floor(i / w))) });
  expect(L.cardEdges(imagen((x, y) => (x > 15 && x < 225 && y > 12 && y < 138 ? 0.8 : 0.2))).sides).toBe(4);
  expect(L.cardEdges(imagen(() => 0.5)).sides).toBe(0);
  expect(await L.sha256('abc')).toBe('ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad');
});

test('estado: qué paso sigue y a dónde vuelve cada botón', () => {
  const S = E.estadoNuevo(), sigue = () => E.pasoSiguiente(S), orden = [sigue()];
  S.best = {}; orden.push(sigue()); S.face.result = {}; orden.push(sigue()); S.sig.result = {}; orden.push(sigue());
  expect(orden).toEqual(['pulgar', 'rostro', 'firma', 'resultado']);
  expect(E.salidaDeFirma(S)).toBe('resultado');
  S.face.result = null; expect([sigue(), E.salidaDeFirma(S)]).toEqual(['rostro', 'inicio']);   // repetir solo el rostro no pide lo demás
  const volver = (mode, card = {}) => E.pasoAnterior({ mode, card });
  expect(['card', 'finger', 'finger-pause', 'face-wait', 'face', 'face-done'].map((m) => volver(m))).toEqual(['inicio', 'cedula', 'inicio', 'pulgar', 'pulgar', 'pulgar']);
  expect(volver('finger', null)).toBe('inicio');
  expect([E.pasoSiguiente({ ...S, prueba: {} }), E.pasoAnterior({ mode: 'finger', card: {}, prueba: {} }), E.salidaDeFirma({ ...S, prueba: {} })]).toEqual(Array(3).fill('laboratorio'));
});

test('estado: cada validación parte limpia, y seguir sin huella no la aprueba', () => {
  const a = E.estadoNuevo(), b = E.estadoNuevo();
  a.sig.tries.push(1); a.doc.ocr.status = 'listo'; a.attempts.push(1);
  expect([b.sig.tries, b.doc.ocr.status, b.attempts, b.mode]).toEqual([[], 'pendiente', [], 'home']);
  expect([E.rostroEnCurso({}, 0.49).order, E.rostroEnCurso({}, 0.5).order]).toEqual([['blink', 'turn'], ['turn', 'blink']]);
  const O = E.pulgarOmitido('omitida_por_usuario', 3);
  expect([L.veredictoGlobal(O.verdict, ok, ok).level, L.veredictoGlobal(O.verdict, ok, mal).level]).toEqual(['warn', 'bad']);
});
