import { OTRA_PERSONA, RUTAS, TITULAR, expect, test } from './entorno.mjs';

// «Sin cámara en vivo»: comparar con fotos subidas. Solo en /demo.
const foto = async (page, escena, o) => ({ name: 'foto.jpg', mimeType: 'image/jpeg', buffer: Buffer.from((await page.evaluate(([e, x]) => { window.__camara.ver(e, x); return window.__camara.foto(); }, [escena, o])).split(',')[1], 'base64') });
const pulgar = (page, dedo) => foto(page, 'pulgar', { dedo, ancho: 380, cy: 457 });
async function subirCedula(page) {
  await page.goto(RUTAS.demo); await page.locator('#consent').check();
  await page.locator('#fbCard').setInputFiles(await foto(page, 'huella', { cedula: TITULAR }));
  await expect(page.locator('#homeWarn')).toContainText('Cédula lista', { timeout: 30_000 });
}

for (const [quien, dedo, texto] of [['titular', TITULAR, 'Coincide'], ['otra persona', OTRA_PERSONA, 'No coincide']]) test(`foto subida del pulgar: ${quien}`, async ({ captura }) => {
  const { page } = captura, consola = []; page.on('console', (m) => { if (m.type() === 'error') consola.push(m.text()); });
  await subirCedula(page);
  await page.locator('#fbFinger').setInputFiles(await pulgar(page, dedo));
  await expect(page.locator('#verdict')).toHaveText(texto, { timeout: 30_000 });
  await expect(page.locator('#sumVerdict')).toHaveText('No validada');   // la huella sola no alcanza: faltan rostro y firma
  expect(consola).toEqual([]);
});

test('foto subida sin dedo: avisa y no compara', async ({ captura }) => {
  const { page } = captura; await subirCedula(page);
  await page.locator('#fbFinger').setInputFiles(await foto(page, 'nada'));
  await expect(page.locator('#homeWarn')).toContainText('No vemos tu pulgar en la foto');
  await expect(page.locator('#result')).toBeHidden();
});

test('en los links no se ofrece subir fotos', async ({ captura }) => {
  const { page } = captura; await page.goto(RUTAS.link);
  await expect(page.locator('#homeWarn')).toContainText('Hola, Persona');
  await expect(page.getByText('Sin cámara en vivo')).toBeHidden();
  // tampoco se sugiere si falla la cámara
  await page.evaluate(() => { navigator.mediaDevices.getUserMedia = async () => { throw new DOMException('no', 'NotAllowedError'); }; });
  await page.locator('#consent').check(); await page.locator('#start').click();
  await expect(page.locator('#homeWarn')).toContainText('No se dio permiso para usar la cámara');
  await expect(page.locator('#homeWarn')).not.toContainText('usar fotos');
});
