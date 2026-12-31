import { defineConfig } from '@playwright/test';

// Pruebas de la captura con cámara simulada. Usan un `next start` propio (puerto 4791): antes, `yarn build`.
const PUERTO = 4791;
export default defineConfig({
  testDir: './pruebas',
  fullyParallel: true,
  outputDir: './.pruebas',
  workers: process.env.CI ? 1 : 4,   // más en paralelo ocupa la CPU y cambia los tiempos de la captura
  timeout: 150_000,
  reporter: [['list']],
  use: {
    baseURL: `http://localhost:${PUERTO}`,
    viewport: { width: 412, height: 915 },
    isMobile: true, hasTouch: true, locale: 'es-CL', timezoneId: 'America/Santiago',
    userAgent: 'Mozilla/5.0 (Linux; Android 14; Telefono de prueba) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/140.0.0.0 Mobile Safari/537.36',
    screenshot: 'only-on-failure',   // sin trazas: grabarlas ocupa la CPU y atrasa la captura (para depurar: --trace on)
  },
  webServer: { command: `node node_modules/next/dist/bin/next start -p ${PUERTO}`, url: `http://localhost:${PUERTO}/demo`, reuseExistingServer: false, timeout: 15_000,
    env: { CAPTURA_ORIGEN_SUBIDA: [0, 1, 2, 3].map((i) => `http://127.0.0.1:${4792 + i}`).join(' ') } },
});
