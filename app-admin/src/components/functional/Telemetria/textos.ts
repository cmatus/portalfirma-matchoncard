// Nombres legibles de lo que registra public/captura/telemetria.js (en "app")

export const PASOS: Record<string, string> = {
  inicio: 'Inicio (consentimiento)',
  iniciando_camara: 'Abriendo la cámara',
  cedula_frente: 'Cédula · frente',
  cedula_firma: 'Cédula · firma',
  cedula_reverso: 'Cédula · reverso',
  cedula_huella: 'Cédula · huella',
  cedula_lista: 'Cédula lista',
  pulgar: 'Pulgar',
  pulgar_procesando: 'Pulgar · procesando',
  rostro: 'Rostro',
  firma: 'Firma',
  resultado: 'Resultado',
  final: 'Pantalla final',
  laboratorio: 'Laboratorio',
};

export const EVENTOS: Record<string, string> = {
  sesion_inicio: 'Abrió la página',
  paso: 'Pasó a',
  camara: 'Cámara abierta',
  consentimiento: 'Consentimiento',
  boton: 'Tocó',
  cedula_frente: 'Foto del frente',
  cedula_reverso: 'Foto del reverso',
  cedula_huella: 'Huella de la cédula',
  lectura_cedula: 'Lectura de la cédula',
  captura_en_espera: '«Capturar ahora» atendido tras esperar',
  pulgar_diagnostico: 'Por qué no salió el pulgar',
  pulgar_resultado: 'Resultado del pulgar',
  rostro_resultado: 'Resultado del rostro',
  firma_resultado: 'Resultado de la firma',
  resultado: 'Resultado global',
  servidor_conectado: 'Conectado al servidor',
  envio_ok: 'Evidencia enviada',
  pantalla_final: 'Pantalla final',
  perfil: 'Perfil del dispositivo',
  aviso_error: 'Aviso de error',
  error_js: 'Error de la página',
  error_promesa: 'Error de la página',
  indicacion: 'Indicación',
  pagina_oculta: 'Salió de la pestaña',
  pagina_visible: 'Volvió a la pestaña',
  salida: 'Cerró la página',
  respaldo_foto: 'Usó fotos de respaldo',
};

export const MODOS: [string, string][] = [['', 'Todos'], ['firma', 'Firma (link real)'], ['demo', 'Demo'], ['laboratorio', 'Laboratorio']];
export const TIPOS: [string, string][] = [['', 'Todos'], ['movil', 'Móvil'], ['tablet', 'Tablet'], ['escritorio', 'Escritorio']];
export const RESULTADOS: [string, string][] = [['', 'Todos'], ['ok', 'Validada'], ['warn', 'Con observación'], ['bad', 'No validada'], ['sin', 'Sin resultado']];
export const NIVEL: Record<string, string> = { ok: 'Validada', warn: 'Con observación', bad: 'No validada' };
export const MODO: Record<string, string> = { firma: 'Firma', demo: 'Demo', laboratorio: 'Laboratorio' };
export const TIPO: Record<string, string> = { movil: 'Móvil', tablet: 'Tablet', escritorio: 'Escritorio' };

export const paso = (p: string | null | undefined) => (p ? PASOS[p] || p : '—');
export const duracion = (ms: number | null | undefined) => {
  if (ms == null) return '—';
  const s = Math.round(ms / 1000);
  return s < 60 ? `${s} s` : `${Math.floor(s / 60)} min ${String(s % 60).padStart(2, '0')} s`;
};
export const porc = (n: number, total: number) => (total ? `${Math.round((n / total) * 100)}%` : '—');
