// Puente con legacy/validacion_3_pasos.html: scripts/compilar-captura.mjs arma con esto public/captura/logica.js.
// Los componentes de Next importan los módulos directo. Este archivo se borra junto con la página.
import * as cedulaControles from './cedula-controles';
import * as cedulaFirma from './cedula-firma';
import * as cedulaTexto from './cedula-texto';
import * as estado from './estado';
import * as evidencia from './evidencia';
import * as firmaHoja from './firma-hoja';
import { compararPulgarSubido } from './foto-subida';
import * as huellaFiltro from './huella-filtro';
import { conectar } from './huella-motor';
import * as huellaRitmo from './huella-ritmo';
import * as medidas from './medidas';
import * as veredictos from './veredictos';

Object.assign(window, {
  MOCLogica: Object.freeze({ ...veredictos, ...cedulaTexto, ...medidas, ...evidencia, compararPulgarSubido }),
  MOCCedula: Object.freeze({ ...cedulaControles, ...cedulaFirma, ...firmaHoja }),
  MOCMotor: Object.freeze({ conectar }),
  MOCEstado: estado,
  MOCHuella: huellaFiltro,
  MOCRitmo: huellaRitmo,
});
