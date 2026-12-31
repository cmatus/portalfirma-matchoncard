import 'server-only';
import { createHash } from 'node:crypto';
import { readFile, stat } from 'node:fs/promises';
import { join } from 'node:path';
import { config } from './config';

// La página de captura se sirve TAL CUAL desde legacy/. Carga sus estilos, los motores (FPEngine, SigEngine) y
// los módulos ya separados desde public/captura/. La fase 2 la pasará a componentes sin tocar los motores.

// ruta estática: así Next la incluye en el build standalone
const RUTA = join(process.cwd(), 'legacy', 'validacion_3_pasos.html');
let cache: { mtime: number; html: string; csp: string } | null = null;

// Solo corren scripts de este sitio y los escritos en la propia página, reconocidos por su hash (sin 'unsafe-inline').
//  - wasm-unsafe-eval: el lector de texto (Tesseract) es WebAssembly. No habilita eval() de JavaScript.
//  - blob: en worker-src: el worker de la huella se arma en la página.
//  - style-src 'unsafe-inline': la página usa atributos style; se quita al pasarla a componentes.
function politica(html: string): string {
  const hashes = [...html.matchAll(/<script>([\s\S]*?)<\/script>/g)].map(([, codigo]) => `'sha256-${createHash('sha256').update(codigo).digest('base64')}'`);
  return [
    "default-src 'none'",
    `script-src 'self' 'wasm-unsafe-eval' ${hashes.join(' ')}`,
    "worker-src 'self' blob:",
    `connect-src 'self' ${config.origenSubida}`,
    "img-src 'self' data: blob:",
    "media-src 'self' blob:",
    "font-src 'self'",
    "style-src 'self' 'unsafe-inline'",
    "base-uri 'none'",
    "form-action 'none'",
    "object-src 'none'",
  ].join('; ');
}

async function pagina() {
  const m = (await stat(RUTA)).mtimeMs;
  if (!cache || cache.mtime !== m) {
    const html = (await readFile(RUTA, 'utf8')).replace(/\r\n/g, '\n');   // el navegador calcula el hash con saltos \n
    cache = { mtime: m, html, csp: politica(html) };
  }
  return cache;
}

export async function paginaCaptura(conToken: boolean): Promise<Response> {
  const { html, csp } = await pagina();
  return new Response(html, {
    headers: {
      'Content-Security-Policy': csp,
      'Content-Type': 'text/html; charset=utf-8',
      'Cache-Control': conToken ? 'no-store' : 'no-cache',
      'Strict-Transport-Security': 'max-age=31536000; includeSubDomains',
      'X-Content-Type-Options': 'nosniff',
      // con token: la URL no debe salir hacia ningún otro sitio
      'Referrer-Policy': conToken ? 'no-referrer' : 'strict-origin-when-cross-origin',
      ...(conToken ? { 'Permissions-Policy': 'camera=(self), microphone=(), geolocation=()' } : {}),
    },
  });
}
