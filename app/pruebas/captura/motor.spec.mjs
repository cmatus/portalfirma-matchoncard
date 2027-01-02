import { RUTAS, expect, test } from './entorno.mjs';

// El motor de la huella (public/captura/huella-motor.js): en el worker y, si el navegador no lo permite, en la página.
const usarMotor = (page) => page.evaluate(async () => {
  // surcos en círculos sobre fondo liso: alcanza para que el localizador encuentre algo
  const w = 420, h = 420, data = new Float32Array(w * h).fill(0.8);
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) { const r = Math.hypot(x - 210, y - 230); if (r < 130) data[y * w + x] = 0.5 + 0.4 * Math.sin(r * 2 * Math.PI / 9); }
  const m = window.MOCMotor.conectar(window.FPEngine), gray = { w, h, data }, error = (p) => p.then(() => null, (e) => e.message);
  return { huella: await m.call('locate', { gray }), desconocida: await error(m.call('otra', {})),
    aparte: await m.callAparte('locate', { gray }).catch((e) => e.message) };
});

test('motor de la huella: el worker y el respaldo en la página dan lo mismo', async ({ captura, context }) => {
  const { page } = captura;
  const cabeceras = (await page.request.get('/captura/huella-motor.js')).headers();
  expect(cabeceras['content-security-policy']).toBe("default-src 'none'; script-src 'self'");
  await page.goto(RUTAS.demo);
  await expect.poll(() => page.workers().map((w) => new URL(w.url()).pathname)).toContain('/captura/huella-motor.js');
  const worker = await usarMotor(page);
  expect(worker.huella.box).not.toBeNull();
  expect(worker.aparte).toEqual(worker.huella);
  expect(worker.desconocida).toBe('Operación desconocida: otra');

  // el worker no se puede crear, o se crea y no carga
  for (const roto of ['window.Worker = class { constructor() { throw new Error("sin workers"); } };', 'window.Worker = class extends Worker { constructor() { super("/captura/no-existe.js"); } };']) {
    const otra = await context.newPage(); await otra.addInitScript(roto); await otra.goto(RUTAS.demo);
    const respaldo = await usarMotor(otra); await otra.close();
    expect(respaldo).toEqual({ ...worker, aparte: 'Sin workers' });
  }
});
