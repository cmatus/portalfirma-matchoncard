import { readFileSync } from 'node:fs';
import { RUTAS, expect, sha256, test } from './entorno.mjs';

// Lo que pasa antes de abrir la cámara, y lo que no puede cambiar sin acuerdo.
test('link ya usado: pantalla de cierre, sin botones para seguir', async ({ captura }) => {
  const { page, api } = captura;
  api.iniciar = [410, { message: 'Esta validación ya se completó.' }];
  await page.goto(RUTAS.link);
  await expect(page.locator('#finalTitle')).toHaveText('Esta validación ya se completó');
  await expect(page.locator('#start')).toBeHidden();
});

test('link: si el servidor falla, avisa y no deja empezar', async ({ captura }) => {
  const { page, api } = captura;
  api.iniciar = [500, { message: 'falla de prueba' }];
  await page.goto(RUTAS.link);
  await expect(page.locator('#homeWarn')).toContainText('No pudimos conectar con el servidor');
  await page.locator('#consent').check();
  await expect(page.locator('#start')).toBeDisabled();
});

test.describe('en un computador', () => {
  test.use({ isMobile: false, hasTouch: false, viewport: { width: 1280, height: 800 }, userAgent: 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/140.0.0.0 Safari/537.36' });
  test('muestra el QR y no gasta el link hasta «continuar aquí»', async ({ captura }) => {
    const { page, llamadas } = captura;
    await page.goto(RUTAS.link);
    await expect(page.locator('#deskQr svg')).toBeVisible();
    expect(llamadas).toEqual([]);
    await page.locator('#deskHere').click();
    await expect(page.locator('#homeWarn')).toContainText('Hola, Persona');
    expect(llamadas.map((l) => l.ruta)).toEqual(['/v1/captura/iniciar']);
  });
});

test('cabeceras del link y token con formato inválido', async ({ request }) => {
  const h = (await request.get(RUTAS.link)).headers();
  expect(h['cache-control']).toContain('no-store');
  expect(h['referrer-policy']).toBe('no-referrer');
  expect(h['x-content-type-options']).toBe('nosniff');
  expect(h['permissions-policy']).toContain('camera=(self)');
  const csp = h['content-security-policy'];
  expect(csp).toContain("default-src 'none'");
  expect(csp.match(/script-src [^;]*/)[0]).not.toMatch(/unsafe-inline|'unsafe-eval'|https?:/);
  expect(csp).not.toMatch(/worker-src [^;]*blob:/);
  expect((await request.get(RUTAS.link + '!')).status()).toBe(404);
});

test('los motores de huella y firma no cambiaron', async () => {
  // Si esto falla, FPEngine o SigEngine se modificaron: requiere acuerdo previo (DESARROLLO.md).
  const leer = (n) => readFileSync(new URL(`../../public/captura/motores/${n}.js`, import.meta.url), 'utf8').replace(/\r\n/g, '\n');
  expect({ fpengine: sha256(leer('fpengine')), sigengine: sha256(leer('sigengine')) }).toEqual({ fpengine: 'fffaa70aa04d4f22b071d9169922e55f4a92e6b70d128d9912e9a2180264bafb', sigengine: 'b47268fc1b5bf080391599100a91e95df7d4d3faa236a5346d8eb09eafc52596' });
});
