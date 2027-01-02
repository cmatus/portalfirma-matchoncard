// Compila la lógica de la captura (src/captura/, TypeScript) a public/captura/, para la página legacy.
// Con --observar queda recompilando mientras se edita.
import { fileURLToPath } from 'node:url';
import { build, context } from 'esbuild';

const opciones = {
  absWorkingDir: fileURLToPath(new URL('..', import.meta.url)),
  entryPoints: { logica: 'src/captura/pagina.ts', telemetria: 'src/captura/telemetria.ts', 'huella-worker': 'src/captura/huella-worker.ts' },
  outdir: 'public/captura',
  bundle: true, format: 'iife', target: 'es2020', charset: 'utf8', logLevel: 'warning',   // es2020: lo mismo que ya exige la página
  banner: { js: '// Generado desde src/captura/ por scripts/compilar-captura.mjs: no editar.' },
};
if (process.argv.includes('--observar')) await (await context(opciones)).watch(); else await build(opciones);
