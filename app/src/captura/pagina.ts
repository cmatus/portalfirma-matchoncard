// Puente con legacy/validacion_3_pasos.html: scripts/compilar-captura.mjs arma con esto public/captura/logica.js.
// Los componentes de Next importan los módulos directo. Este archivo se borra junto con la página.
import * as cedulaTexto from './cedula-texto';
import * as huellaFiltro from './huella-filtro';
import * as huellaRitmo from './huella-ritmo';
import * as veredictos from './veredictos';

Object.assign(window, {
  MOCLogica: Object.freeze({ ...veredictos, ...cedulaTexto }),
  MOCHuella: huellaFiltro,
  MOCRitmo: huellaRitmo,
});
