import { spawnSync } from 'node:child_process';
// Vuelve a guardar los resultados de referencia. Solo cuando un cambio de comportamiento es intencional.
process.exit(spawnSync('npx playwright test recorridos', { shell: true, stdio: 'inherit', env: { ...process.env, ACTUALIZAR_REFERENCIA: '1' } }).status ?? 1);
