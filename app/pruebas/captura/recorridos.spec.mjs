import { OTRA_PERSONA, RUTAS, TITULAR, abrirEvidencia, cedula, comenzar, comparar, expect, firmar, pulgar, rostro, sha256, test } from './entorno.mjs';

// Recorridos completos por la pantalla. Lo que se envía se compara con pruebas/captura/referencia/.
const FINAL = { timeout: 20_000 };
const HOLGURA = { probabilidad: 0.01, evidencia: 3, positivos: 3, dentro: 3, cobertura: 0.1, rotacion: 3, parecido: 4, consistencia: 4, relativo: 0.1, calidad: 5, minucias: 4, umbral: 6, grosor: 0.6, x: 12, y: 12, w: 24, h: 24, puntos: 6 };
const redondo = (c) => c && Object.fromEntries(['x', 'y', 'w', 'h'].map((k) => [k, Math.round(c[k])]));

// lo que no depende de la hora ni del equipo
async function resumenDelEnvio({ llamadas, recibidos, clave }) {
  const R = llamadas.at(-1).cuerpo, { plano, zip, archivos, datos: d } = await abrirEvidencia(recibidos[0], clave);
  expect(R.evidencia_sha256).toBe(sha256(plano));
  expect(R.bytes_cifrados).toBe(recibidos[0].length);
  // cada archivo coincide con su línea del manifiesto, y el manifiesto con el hash enviado
  const lineas = (await zip.file('SHA256SUMS.txt').async('string')).trim();
  expect(sha256(lineas)).toBe(R.manifiesto_sha256);
  for (const l of lineas.split('\n')) { const [h, nombre] = l.split('  '); expect(sha256(await zip.file(nombre).async('nodebuffer')), nombre).toBe(h); }
  expect(lineas.split('\n')).toHaveLength(archivos.length - 1);
  const { duracion_ms, ...resultado } = R.resultado; expect(duracion_ms).toBeGreaterThan(0);
  const c = d.cedula.plantilla, r = d.resultado, f = d.firma;
  return { archivos, claves: Object.keys(d).sort(), resultado,
    cedula: { calidad: c.quality, minucias: c.minutiae.length, patron: c.pattern, acercamientos: d.cedula.acercamientos.length, reversoMovido: d.cedula.reverso.movida }, ocr: { frente: d.ocr.frente, mrz: d.ocr.mrz, verificacion: d.ocr.verificacion },
    huella: r.omitida ? r : { probabilidad: r.probabilidad, veredicto: r.veredicto, evidencia: r.evidencia, fragmentos: r.fragmentos, dentro: r.dentro, positivos: r.positivos, cobertura: r.cobertura, espejo: r.espejo, rotacion: r.rotacion },
    rostro: { distancia: d.rostro.distancia, probabilidad: d.rostro.probabilidad, veredicto: d.rostro.veredicto, vida: d.rostro.pruebaDeVida.ok, pasos: d.rostro.pruebaDeVida.eventos.map((e) => e.tipo), alertas: d.rostro.alertas },
    firma: { recuadro: redondo(f.referencia.recuadro), calidad: f.referencia.calidad, umbral: f.referencia.umbral, grosor: f.referencia.grosor, parecido: f.parecido, consistencia: f.consistencia, relativo: f.relativo, veredicto: f.veredicto } };
}
const rutas = (l) => l.map((x) => x.ruta.split('/').pop());

test('link: identidad validada, se cifra y se envía sola', async ({ captura }) => {
  const { page, llamadas } = captura;
  captura.api.resultado.url_retorno = 'https://cliente.ejemplo.cl/listo?estado=aprobada';
  await page.goto(RUTAS.link + '?perfil=android');
  await expect(page.locator('#homeWarn')).toContainText('Hola, Persona');
  await expect(page.locator('#start')).toBeDisabled();   // sin autorización no se empieza
  await comenzar(captura); await cedula(captura);
  expect(await pulgar(captura, TITULAR)).toBe('Coincide');
  await rostro(captura); await firmar(captura);
  await expect(page.locator('#finalTitle')).toHaveText('Tu validación fue enviada', FINAL);
  await expect(page.locator('#finalBack')).toHaveAttribute('href', captura.api.resultado.url_retorno);
  expect(await page.evaluate(() => window.__camara.activas()), 'la cámara queda apagada').toBe(0);

  expect(rutas(llamadas)).toEqual(['iniciar', 'consentimiento', 'subida', 'resultado']);
  expect(llamadas[0].cuerpo).toEqual({ token: RUTAS.link.split('/').pop() });
  expect(llamadas.slice(1).every((l) => l.sesion === 'Bearer sesion-de-prueba')).toBe(true);
  expect(llamadas[1].cuerpo.version).toBe('2026-09-3p');
  comparar('link-titular', { consentimiento: llamadas[1].cuerpo.texto, ...await resumenDelEnvio(captura) }, HOLGURA);
});

test('link: el pulgar de otra persona no coincide y no se envía solo', async ({ captura }) => {
  const { page, llamadas } = captura;
  await page.goto(RUTAS.link + '?perfil=android');
  await comenzar(captura); await cedula(captura);
  expect(await pulgar(captura, OTRA_PERSONA)).toBe('No coincide');
  await rostro(captura); await firmar(captura);
  const enviar = page.getByRole('button', { name: 'Enviar validación así' });
  await expect(enviar).toBeVisible(FINAL);
  await expect(page.getByRole('button', { name: 'Repetir huella' }).first()).toBeVisible();
  expect(rutas(llamadas)).toEqual(['iniciar', 'consentimiento']);
  await enviar.click();
  await expect(page.locator('#finalTitle')).toHaveText('Tu validación fue enviada', FINAL);
  comparar('link-otra-persona', await resumenDelEnvio(captura), { ...HOLGURA, evidencia: 6 });
});

test('link: sin dedo no se compara, y se puede seguir sin huella', async ({ captura }) => {
  const { page, ver } = captura;
  await page.goto(RUTAS.link + '?perfil=android');
  await comenzar(captura); await cedula(captura);
  await ver('nada');
  // que el video ya muestre la escena nueva: si no, la ráfaga puede quedarse con un cuadro de la anterior
  await page.waitForFunction(() => { const c = document.createElement('canvas'); c.width = c.height = 1; const g = c.getContext('2d'); g.drawImage(document.querySelector('#video'), 0, 0, 1, 1); const [r, , b] = g.getImageData(0, 0, 1, 1).data; return Math.abs(r - 85) < 6 && Math.abs(b - 90) < 6; });
  await page.locator('#manual').click();
  await expect(page.locator('#sheet')).toContainText('No vemos tu pulgar en la foto', FINAL);
  await page.locator('#shotSkip').click(); await page.locator('#skipGo').click();
  await rostro(captura); await firmar(captura);
  await page.getByRole('button', { name: 'Enviar validación así' }).click(FINAL);
  await expect(page.locator('#finalTitle')).toHaveText('Tu validación fue enviada', FINAL);
  comparar('link-sin-huella', await resumenDelEnvio(captura), HOLGURA);
});

test('demo: mismo recorrido, sin enviar la evidencia', async ({ captura }) => {
  const { page, llamadas, recibidos, eventos } = captura;
  await page.goto(RUTAS.demo + '?perfil=android');
  await comenzar(captura); await cedula(captura); await pulgar(captura, TITULAR); await rostro(captura); await firmar(captura);
  await expect(page.locator('#result')).toBeVisible(FINAL);
  await expect(page.locator('#result')).toContainText('Identidad validada');
  await expect.poll(() => eventos.some((e) => e.tipo === 'resultado'), { timeout: 8000 }).toBe(true);   // la telemetría sale cada 5 s
  expect(llamadas).toEqual([]); expect(recibidos).toEqual([]);
  // telemetría: qué pasos y resultados se registran, y con qué campos (sin tiempos)
  const tipos = ['cedula_frente', 'cedula_firma_frente', 'cedula_reverso', 'cedula_huella', 'lectura_cedula', 'pulgar_resultado', 'rostro_resultado', 'firma_resultado', 'resultado'];
  comparar('demo-telemetria', { pasos: eventos.filter((e) => e.tipo === 'paso').map((e) => e.paso).filter((p) => !['cedula_lista', 'pulgar_procesando', 'iniciando_camara'].includes(p)),
    campos: Object.fromEntries(tipos.map((t) => [t, Object.keys(eventos.find((e) => e.tipo === t)?.datos ?? {}).sort()])) });
  const todo = JSON.stringify(eventos);
  for (const dato of ['data:image', '12345678', 'PRUEBA SINTETICA', 'PERSONA INVENTADA']) expect(todo, 'la telemetría no lleva datos personales').not.toContain(dato);
});
