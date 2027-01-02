import { expect, test } from '@playwright/test';
import { RUTAS } from './entorno.mjs';

// Las librerías DE VERDAD (sin simular), cargadas como lo hace la página y con su CSP: que funcionen y que nada salga del sitio.
test('rostro, lectura de texto, PDF, ZIP y QR funcionan desde este sitio', async ({ page, baseURL }) => {
  const fuera = [], bloqueos = [];
  page.on('request', (r) => { const u = new URL(r.url()); if (/^https?:$/.test(u.protocol) && u.origin !== baseURL) fuera.push(r.url()); });
  page.on('console', (m) => { if (/Content Security Policy/i.test(m.text())) bloqueos.push(m.text()); });
  await page.goto(RUTAS.demo);
  const r = await page.evaluate(async () => {
    const L = '/captura/librerias/', cargar = (s) => new Promise((ok, no) => { const e = document.createElement('script'); e.src = L + s; e.onload = ok; e.onerror = () => no(new Error('no cargó ' + s)); document.head.appendChild(e); });
    const lienzo = (w, h) => { const c = document.createElement('canvas'); c.width = w; c.height = h; const g = c.getContext('2d'); g.fillStyle = '#fff'; g.fillRect(0, 0, w, h); return [c, g]; };
    const rostro = async () => {
      await cargar('face-api-1.7.15/face-api.js'); const fa = window.faceapi, M = L + 'face-api-1.7.15/';
      try { await fa.tf.setBackend('webgl'); } catch (e) {} await fa.tf.ready();
      await Promise.all(['tinyFaceDetector', 'ssdMobilenetv1', 'faceLandmark68Net', 'faceRecognitionNet'].map((n) => fa.nets[n].loadFromUri(M)));
      const [c] = lienzo(200, 200);
      return { caras: (await fa.detectAllFaces(c, new fa.TinyFaceDetectorOptions({ inputSize: 160 }))).length, descriptor: (await fa.nets.faceRecognitionNet.computeFaceDescriptor(c)).length };
    };
    const texto = async () => {
      await cargar('tesseract-5.1.1/tesseract.min.js'); const T = L + 'tesseract-5.1.1/';
      const w = await window.Tesseract.createWorker('spa', 1, { workerPath: T + 'worker.min.js', corePath: T + 'core', langPath: location.origin + T + 'idioma', workerBlobURL: false });
      const [c, g] = lienzo(700, 120); g.fillStyle = '#000'; g.font = '600 56px Arial'; g.fillText('PRUEBA SINTETICA', 40, 80);
      const t = (await w.recognize(c)).data.text.trim(); await w.terminate(); return t;
    };
    const resto = async () => {
      await Promise.all([cargar('jspdf-2.5.1/jspdf.umd.min.js'), cargar('jszip-3.10.1/jszip.min.js'), cargar('qrcode-1.4.4/qrcode.js')]);
      const d = new window.jspdf.jsPDF({ unit: 'mm', format: 'a4' }); d.text('prueba', 10, 10); const [c] = lienzo(20, 20); d.addImage(c.toDataURL('image/jpeg'), 'JPEG', 10, 20, 10, 10);
      const z = new window.JSZip(); z.file('a.txt', 'a'); const q = window.qrcode(0, 'M'); q.addData('https://ejemplo.cl'); q.make();
      return { pdf: d.output('blob').size > 500, zip: (await z.generateAsync({ type: 'blob' })).size > 50, qr: /<svg/.test(q.createSvgTag({ cellSize: 6, margin: 0, scalable: true })) };
    };
    const [ro, te, re] = await Promise.all([rostro(), texto(), resto()]);
    await document.fonts.load('600 16px "IBM Plex Sans"'); await document.fonts.load('400 16px "IBM Plex Mono"');
    return { ...ro, texto: te, ...re, fuentes: [...document.fonts].filter((f) => f.status === 'loaded').map((f) => f.family.replace(/"/g, '')).sort() };
  });
  expect(r).toMatchObject({ caras: 0, descriptor: 128, texto: 'PRUEBA SINTETICA', pdf: true, zip: true, qr: true });
  expect(new Set(r.fuentes)).toEqual(new Set(['IBM Plex Mono', 'IBM Plex Sans']));
  expect(fuera).toEqual([]); expect(bloqueos).toEqual([]);
});
