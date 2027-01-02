// Copia a public/captura/librerias/ lo que la captura carga en el navegador: el mismo origen, sin CDN externas.
// Va bajo /captura/ porque es lo único que nginx reenvía a Next en api.matchoncard.cl.
// La carpeta lleva la versión: los archivos se guardan un año en caché (next.config.ts). Al subir una versión en
// package.json hay que cambiar también la ruta en la página; si no coinciden, este script falla.
import { copyFileSync, mkdirSync, readFileSync, rmSync } from 'node:fs';
import { createRequire } from 'node:module';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const require = createRequire(import.meta.url);
const app = fileURLToPath(new URL('..', import.meta.url)), destino = join(app, 'public', 'captura', 'librerias');
const paquete = (n, desde = app) => dirname(require.resolve(n + '/package.json', { paths: [desde] }));
const version = (d) => JSON.parse(readFileSync(join(d, 'package.json'), 'utf8')).version;

const face = paquete('@vladmandic/face-api'), tess = paquete('tesseract.js'), core = paquete('tesseract.js-core', tess);
const spa = paquete('@tesseract.js-data/spa'), pdf = paquete('jspdf'), zip = paquete('jszip'), qr = paquete('qrcode-generator');
const modelos = ['tiny_face_detector', 'ssd_mobilenetv1', 'face_landmark_68', 'face_recognition'].flatMap((m) => [`model/${m}_model-weights_manifest.json`, `model/${m}_model.bin`]);
const COPIAS = [
  [face, `face-api-${version(face)}`, ['dist/face-api.js', ...modelos]],
  [tess, `tesseract-${version(tess)}`, ['dist/tesseract.min.js', 'dist/worker.min.js']],
  [core, `tesseract-${version(tess)}/core`, ['tesseract-core-lstm.wasm.js', 'tesseract-core-simd-lstm.wasm.js']],   // con y sin SIMD
  [spa, `tesseract-${version(tess)}/idioma`, ['4.0.0_best_int/spa.traineddata.gz']],   // el modelo que tesseract.js pide por defecto (LSTM)
  [pdf, `jspdf-${version(pdf)}`, ['dist/jspdf.umd.min.js']],
  [zip, `jszip-${version(zip)}`, ['dist/jszip.min.js']],
  [qr, `qrcode-${version(qr)}`, ['qrcode.js']],
  [join(app, 'src'), 'fuentes', ['fonts/ibm-plex-sans-latin-var.woff2', 'fonts/ibm-plex-mono-latin-400.woff2', 'fonts/ibm-plex-mono-latin-500.woff2']],
];
rmSync(destino, { recursive: true, force: true });
const listos = new Set();
for (const [origen, carpeta, archivos] of COPIAS) for (const a of archivos) {
  const nombre = a.split('/').pop(); mkdirSync(join(destino, carpeta), { recursive: true });
  copyFileSync(join(origen, a), join(destino, carpeta, nombre)); listos.add(`/captura/librerias/${carpeta}/${nombre}`); listos.add(`/captura/librerias/${carpeta}/`);
}
// toda ruta que usan la página y sus estilos tiene que existir
for (const f of ['legacy/validacion_3_pasos.html', 'public/captura/captura.css']) for (const [r] of readFileSync(join(app, f), 'utf8').matchAll(/\/captura\/librerias\/[^'"`)\s]+/g))
  if (!listos.has(r) && !listos.has(r + '/')) throw new Error(`${f} pide ${r}, que no se copió: ¿cambió una versión?`);
