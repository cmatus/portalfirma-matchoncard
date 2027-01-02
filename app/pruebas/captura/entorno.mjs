import { createDecipheriv, createHash, randomBytes } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:http';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { test as base, expect } from '@playwright/test';
import JSZip from 'jszip';

// Piezas comunes: página con cámara, motores externos y API simulados. Nada sale a Internet ni toca la API real.
const AQUI = dirname(fileURLToPath(import.meta.url));
const PUERTO_BUCKET = 4792;   // uno por proceso; la CSP de prueba solo autoriza estos (playwright.config.mjs)
export const TOKEN = 'prueba'.repeat(6);
export const RUTAS = { demo: process.env.RUTA_DEMO || '/demo', link: process.env.RUTA_LINK || `/captura/${TOKEN}` };
export const sha256 = (b) => createHash('sha256').update(b).digest('hex');
const js = (body) => ({ contentType: 'text/javascript', body });

// bucket de mentira: el navegador sube el archivo cifrado por HTTP de verdad (Playwright no entrega los cuerpos Blob)
function bucket() {
  const recibidos = [];
  const srv = createServer((req, res) => {
    const cors = { 'Access-Control-Allow-Origin': '*', 'Access-Control-Allow-Methods': 'PUT', 'Access-Control-Allow-Headers': '*' };
    if (req.method !== 'PUT') { res.writeHead(204, cors).end(); return; }
    const p = []; req.on('data', (d) => p.push(d)).on('end', () => { recibidos.push(Buffer.concat(p)); res.writeHead(200, cors).end(); });
  });
  return new Promise((ok) => srv.listen(Number(process.env.TEST_PARALLEL_INDEX || 0) + PUERTO_BUCKET, '127.0.0.1', () => ok({ recibidos, url: `http://127.0.0.1:${srv.address().port}/evidencia`, cerrar: () => { srv.closeAllConnections(); srv.close(); } })));
}

export const test = base.extend({
  captura: async ({ page, baseURL }, usar) => {
    const b = await bucket(), clave = randomBytes(32), llamadas = [], eventos = [], externas = [], errores = [];
    const api = { iniciar: null, resultado: { estado: 'aprobada', mensaje: 'Validación enviada. Gracias.' } };   // la prueba puede cambiar la respuesta
    page.on('pageerror', (e) => errores.push(e.message));
    await page.addInitScript({ path: join(AQUI, 'navegador.js') });
    // la CSP de la página: cualquier bloqueo cuenta como error
    await page.exposeFunction('__bloqueo', (t) => errores.push(t));
    await page.addInitScript(() => document.addEventListener('securitypolicyviolation', (e) => window.__bloqueo(`CSP: ${e.violatedDirective} bloqueó ${e.blockedURI}`)));
    // nada sale a otro sitio (salvo el bucket de mentira): se corta y se anota
    await page.route((u) => u.origin !== new URL(baseURL).origin && u.origin !== new URL(b.url).origin && /^https?:$/.test(u.protocol), (r) => { externas.push(r.request().url()); return r.abort(); });
    await page.route('**/librerias/**/face-api.js', (r) => r.fulfill(js('window.faceapi = window.__faceapi;')));
    await page.route('**/librerias/**/tesseract.min.js', (r) => r.fulfill(js('window.Tesseract = window.__Tesseract;')));
    await page.route('**/v1/**', async (r) => {
      const ruta = new URL(r.request().url()).pathname, cuerpo = r.request().postDataJSON();
      if (ruta === '/v1/telemetria') { eventos.push(...cuerpo.eventos); return r.fulfill({ status: 204 }); }
      llamadas.push({ ruta, cuerpo, sesion: r.request().headers().authorization || null });
      const json = (status, j) => r.fulfill({ status, json: j });
      if (ruta.endsWith('/iniciar')) return api.iniciar ? json(...api.iniciar) : json(201, { sesion: 'sesion-de-prueba', clave: clave.toString('base64'), expira_en: new Date(Date.now() + 24e5).toISOString(), validacion_id: 'v-1', nombre: 'Persona',
        config: { retencion_dias: 1825, responsable: 'Empresa de Prueba', contacto: 'datos@ejemplo.cl' } });
      if (ruta.endsWith('/consentimiento')) return json(201, { ok: true });
      if (ruta.endsWith('/subida')) return json(201, { url: b.url, cabeceras: { 'Content-Type': 'application/octet-stream' } });
      if (ruta.endsWith('/resultado')) return json(201, api.resultado);
      return json(404, { message: 'ruta no simulada: ' + ruta });
    });
    await usar({ page, api, clave, llamadas, eventos, externas, errores, recibidos: b.recibidos, ver: (e, o) => page.evaluate(([x, y]) => window.__camara.ver(x, y), [e, o]) });
    b.cerrar();
    expect(errores, 'errores de JavaScript en la página').toEqual([]);
    expect(externas, 'solicitudes a sitios no previstos').toEqual([]);
  },
});
export { expect };

const CEDULA = 11;   // semilla de la huella impresa en la cédula
export const TITULAR = CEDULA, OTRA_PERSONA = 78;
const largo = { timeout: 30_000 };

// ───────── pasos, como los hace una persona: solo mira la pantalla y toca botones ─────────
export async function comenzar({ page, ver }) {
  await ver('frente', { cedula: CEDULA });
  await page.locator('#consent').check(); await page.locator('#start').click();
}
export async function cedula({ page, ver }) {
  await page.getByRole('button', { name: 'Sí, es mi firma' }).click(largo);
  await ver('reverso', { cedula: CEDULA });
  await expect(page.locator('#camTitle')).toHaveText('Huella de la cédula', largo);
  await ver('huella', { cedula: CEDULA });
  await expect(page.locator('#camTitle')).toHaveText('Foto de tu pulgar', largo);
}
export async function pulgar({ page, ver }, dedo) {
  await expect(page.locator('#manual')).toBeVisible(largo);
  // dónde queda el óvalo: entre la barra de arriba y el panel de abajo
  const o = await page.evaluate(() => { const a = document.querySelector('#cam .top').getBoundingClientRect().bottom + 8, b = document.querySelector('#camBottom').getBoundingClientRect().top - 8, h = b - a;
    return { cy: a + h / 2, ancho: Math.min(innerWidth * 0.62, innerHeight * 0.34, h * 0.94 / 1.32) }; });
  await ver('pulgar', { dedo, ...o });
  await expect(page.locator('#shotGo')).toBeVisible(largo);
  const texto = await page.locator('#sheet .pill').textContent();
  await page.locator('#shotGo').click();
  return texto;
}
export async function rostro({ page, ver }) {
  await expect(page.locator('#camTitle')).toHaveText('Rostro', largo);
  await ver('selfie');
  await expect(page.locator('#sigPad')).toBeVisible(largo);
}
export async function firmar({ page }) {
  const trazos = await page.evaluate(() => window.__camara.trazos());
  for (let n = 0; n < 2; n++) {
    await expect(page.locator('#sigCount')).toHaveText(`Firma ${n + 1} de 2`);
    const c = await page.locator('#sigPad').boundingBox(), w = c.width * (0.8 - n * 0.04), h = Math.min(c.height * 0.7, w * 0.33), x0 = c.x + (c.width - w) / 2, y0 = c.y + (c.height - h) / 2;
    for (const s of trazos) { await page.mouse.move(x0 + s[0][0] * w, y0 + s[0][1] * h); await page.mouse.down(); for (const [x, y] of s) await page.mouse.move(x0 + x * w, y0 + y * h); await page.mouse.up(); }
    await page.locator('#sigOk').click();
  }
}

// ───────── evidencia ─────────
export async function abrirEvidencia(cifrado, clave) {
  expect(cifrado.subarray(0, 4).toString()).toBe('V3P1');
  const d = createDecipheriv('aes-256-gcm', clave, cifrado.subarray(4, 16)); d.setAAD(cifrado.subarray(0, 4)); d.setAuthTag(cifrado.subarray(-16));
  const plano = Buffer.concat([d.update(cifrado.subarray(16, -16)), d.final()]), zip = await JSZip.loadAsync(plano);
  return { plano, zip, archivos: Object.values(zip.files).filter((f) => !f.dir).map((f) => f.name).sort(), datos: JSON.parse(await zip.file('datos.json').async('string')) };
}

// ───────── comparación con la referencia guardada ─────────
// Los números admiten una holgura (la cámara simulada no entrega el cuadro exacto en el mismo instante); los textos, ninguna.
export function comparar(nombre, valor, holgura = {}) {
  const ruta = join(AQUI, 'referencia', nombre + '.json');
  if (process.env.ACTUALIZAR_REFERENCIA === '1') { mkdirSync(dirname(ruta), { recursive: true }); writeFileSync(ruta, JSON.stringify(valor, null, 2) + '\n'); return; }
  expect(existsSync(ruta), `falta ${nombre}.json: genera la referencia con «yarn prueba:captura:referencia»`).toBe(true);
  const ref = JSON.parse(readFileSync(ruta, 'utf8')), fallas = [];
  (function ver(a, b, p, h) {
    if (typeof a === 'number' && typeof b === 'number') { if (Math.abs(a - b) > (h ?? 0)) fallas.push(`${p}: ${a} → ${b} (holgura ${h ?? 0})`); return; }
    if (a && b && typeof a === 'object' && typeof b === 'object') { for (const k of new Set([...Object.keys(a), ...Object.keys(b)])) ver(a[k], b[k], p ? `${p}.${k}` : k, holgura[p ? `${p}.${k}` : k] ?? holgura[k] ?? h); return; }
    if (a !== b) fallas.push(`${p}: ${JSON.stringify(a)} → ${JSON.stringify(b)}`);
  })(ref, JSON.parse(JSON.stringify(valor)), '', undefined);
  expect(fallas, `diferencias con la referencia «${nombre}»`).toEqual([]);
}
