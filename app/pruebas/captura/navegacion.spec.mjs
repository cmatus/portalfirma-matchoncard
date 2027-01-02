import { RUTAS, TITULAR, cedula, comenzar, expect, pulgar, test } from './entorno.mjs';

// El botón «volver» y el laboratorio. Los recorridos completos están en recorridos.spec.mjs.
const largo = { timeout: 30_000 };

test('volver: del rostro al pulgar, del pulgar a la cédula y de ahí al inicio', async ({ captura }) => {
  const { page } = captura, titulo = page.locator('#camTitle'), volver = page.locator('#back');
  await page.goto(RUTAS.link + '?perfil=android');
  await comenzar(captura); await cedula(captura); await pulgar(captura, TITULAR);
  await expect(titulo).toHaveText('Rostro', largo); await captura.ver('nada');
  await expect(page.locator('#msg')).toHaveText(/óvalo|cara|rostro/i, largo); await volver.click();
  await expect(titulo).toHaveText('Foto de tu pulgar', largo);
  await expect(page.locator('#msg')).toHaveText(/pulgar|yema|dedo/i, largo); await volver.click();
  await expect(titulo).not.toHaveText('Foto de tu pulgar', largo);
  await expect(page.locator('#phases')).toBeVisible(); await volver.click();
  await expect(page.locator('#home')).toBeVisible(largo);
  expect(await page.evaluate(() => window.__camara.activas()), 'la cámara queda apagada').toBe(0);
});

test('laboratorio: abre, toma el frente y vuelve a la lista', async ({ captura }) => {
  const { page, ver } = captura;
  await page.goto(RUTAS.demo + '?prueba=1&perfil=android');
  await expect(page.locator('#lab')).toBeVisible(largo);
  const probar = page.locator('[data-lab="front"]').first();
  await expect(probar).toBeDisabled();   // sin autorización no se prueba
  await ver('frente', { cedula: TITULAR });
  await page.locator('#labConsent').check(); await probar.click();
  await expect(page.locator('#labRes')).toBeVisible(largo);
  await page.locator('[data-lab="front"]').first().click();
  await expect(page.locator('#cam')).toBeVisible(largo); await page.locator('#back').click();
  await expect(page.locator('#lab')).toBeVisible(largo);
});
