# CHANGELOG

Historial de cambios por aplicación y servicio. Versionado semántico (MAJOR.MINOR.PATCH) independiente por servicio.
Las versiones vigentes están en [VERSION.md](./VERSION.md).

---

## [2027-01-02] Captura: el estado en un solo lugar (paso 4 de 8) — WillyQuispeH
**Rama:** `refactor/captura-estado`
**Servicios:** `app` 1.3.3 → 1.3.4

### app — v1.3.4 (PATCH)
**Fecha:** 2027-01-02
**Descripción:** Qué guarda la captura, con qué valores parte y qué paso sigue pasan a un módulo con tipos. Antes estaba repetido en varias partes de la página. Para la persona no cambia nada.

Archivos modificados:
- captura
  - `app/src/captura/estado.ts` [NUEVO]: tipos del estado, valores iniciales, paso siguiente, a dónde vuelve cada botón y nombre de cada paso en la telemetría.
  - `app/src/captura/pagina.ts` [ACTUALIZADO]: lo entrega a la página como `MOCEstado`.
  - `app/src/captura/telemetria.ts` [ACTUALIZADO]: toma de ahí el nombre del paso.
- legacy
  - `app/legacy/validacion_3_pasos.html` [ACTUALIZADO]: usa el módulo; se quitan datos que nadie leía (`busy`, `resume`, `card-busy`).
- tests
  - `app/pruebas/captura/navegacion.spec.mjs` [NUEVO]: botón «volver» en cada paso y primera prueba del laboratorio (tomar el frente).
  - `app/pruebas/captura/logica.spec.mjs` [ACTUALIZADO]: reglas del estado.

---

## [2027-01-02] Captura: la foto subida del pulgar vuelve a funcionar — WillyQuispeH
**Rama:** `fix/captura-foto-subida-pulgar`
**Servicios:** `app` 1.3.2 → 1.3.3

### app — v1.3.3 (PATCH)
**Fecha:** 2027-01-02
**Descripción:** En «Sin cámara en vivo», comparar una foto subida del pulgar fallaba siempre: pedía una operación que el motor no tiene. Ahora se compara igual que la foto de la cámara. La opción queda solo en `/demo`: en los links se oculta, porque una foto de la galería no prueba que el dedo esté presente.

Archivos modificados:
- captura
  - `app/src/captura/foto-subida.ts` [NUEVO]: `compararPulgarSubido`, con los mismos filtros y umbral que la cámara.
  - `app/src/captura/medidas.ts` [ACTUALIZADO]: `colorCentro` y `soloOvalo`, que estaban en la página.
  - `app/src/captura/motores.ts`, `app/src/captura/pagina.ts` [ACTUALIZADO]: conexión del módulo nuevo.
- legacy
  - `app/legacy/validacion_3_pasos.html` [ACTUALIZADO]: usa el módulo; en los links se oculta «Sin cámara en vivo» y el error de la cámara ya no la sugiere.
- tests
  - `app/pruebas/captura/foto-subida.spec.mjs` [NUEVO]: titular, otra persona, sin dedo y opción oculta en los links.
  - `app/pruebas/captura/recorridos.spec.mjs`, `app/pruebas/captura/navegador.js` [ACTUALIZADO]: la prueba «sin dedo» espera a que el video muestre la escena nueva.

---

## [2027-01-02] Captura: la lógica en TypeScript (paso 3 de 8) — WillyQuispeH
**Rama:** `refactor/captura-logica-typescript`
**Servicios:** `app` 1.3.1 → 1.3.2

### app — v1.3.2 (PATCH)
**Fecha:** 2027-01-02
**Descripción:** La lógica de la captura pasa a TypeScript en `src/captura/`, en módulos que después usarán los componentes de Next. Mismos umbrales, textos y resultados.

Archivos modificados:
- captura
  - `app/src/captura/veredictos.ts` [NUEVO]: veredicto de la huella, del rostro y regla de 2 de 3 factores.
  - `app/src/captura/cedula-texto.ts` [NUEVO]: nombre y RUN desde el OCR, MRZ y cruce del frente con el reverso.
  - `app/src/captura/medidas.ts` [NUEVO]: si un cuadro sirve, bordes de la tarjeta, recorte del rostro y ojos.
  - `app/src/captura/evidencia.ts` [NUEVO]: hashes, manifiesto y cifrado de la evidencia.
  - `app/src/captura/motores.ts` [NUEVO]: tipos de FPEngine y SigEngine. Los motores no cambian.
  - `app/public/captura/cedula-firma.js` → `app/src/captura/cedula-firma.ts`, `cedula-controles.ts`, `firma-hoja.ts` [RENOMBRADO]: separado en ubicar la firma, controles del frente y hoja para confirmarla.
  - `app/public/captura/huella-motor.js` → `app/src/captura/huella-manejador.ts`, `huella-motor.ts`, `huella-worker.ts` [RENOMBRADO]: separado en análisis, conexión y worker. Se quitan las operaciones `scan*`, que ya nadie usaba.
  - `app/public/captura/telemetria.js` → `app/src/captura/telemetria.ts` [RENOMBRADO]
  - `app/public/captura/huella-ritmo.js` → `app/src/captura/huella-ritmo.ts` [RENOMBRADO]
  - `app/public/captura/huella-filtro.js` → `app/src/captura/huella-filtro.ts` [RENOMBRADO]
  - `app/src/captura/pagina.ts` [NUEVO]: puente con la página HTML; se borra junto con ella.
- legacy
  - `app/legacy/validacion_3_pasos.html` [ACTUALIZADO]: usa los módulos compilados. Baja de 3.389 a 3.220 líneas.
- scripts
  - `app/scripts/compilar-captura.mjs` [NUEVO]: compila `src/captura/` a `logica.js`, `telemetria.js` y `huella-worker.js` antes de `dev` y `build`.
- config
  - `app/package.json`, `app/yarn.lock` [ACTUALIZADO]: `esbuild` (solo para compilar), `captura:preparar` y `captura:observar`.
  - `app/next.config.ts` [ACTUALIZADO]: la CSP del worker apunta a `huella-worker.js`.
  - `app/.gitignore` [ACTUALIZADO]: se ignoran los tres archivos generados.
- tests
  - `app/pruebas/captura/logica.spec.mjs` [NUEVO]: regla de 2 de 3, umbrales, RUN, MRZ, teléfonos lentos y controles de la cámara.
  - `app/pruebas/captura/motor.spec.mjs` [ACTUALIZADO]: nueva ruta del worker.

### Repositorio / infraestructura (sin versión)
- `DESARROLLO.md` [ACTUALIZADO]: dónde está la lógica de la captura y cómo se compila.

---

## [2027-01-02] Captura: el motor de la huella en su propio archivo (paso 2 de 8) — WillyQuispeH
**Rama:** `refactor/captura-worker-huella`
**Servicios:** `app` 1.3.0 → 1.3.1

### app — v1.3.1 (PATCH)
**Fecha:** 2027-01-02
**Descripción:** El worker que analiza la huella sale de la página a un archivo propio. El código del análisis se movió sin cambios: mismos puntajes y umbral.

Archivos modificados:
- public
  - `app/public/captura/huella-motor.js` [NUEVO]: `makeHandler` (movido tal cual), el worker y `MOCMotor.conectar()`, que entrega `call` y `callAparte`. Si el navegador no permite workers, el análisis corre en la página, igual que antes.
- legacy
  - `app/legacy/validacion_3_pasos.html` [ACTUALIZADO]: carga `huella-motor.js` y usa `MOCMotor`. Baja de 3.672 a 3.389 líneas.
- utils
  - `app/src/utils/captura.ts` [ACTUALIZADO]: la CSP ya no permite workers `blob:`.
- config
  - `app/next.config.ts` [ACTUALIZADO]: CSP propia para el worker, que no hereda la de la página: solo carga el motor y no tiene acceso a la red.
- tests
  - `app/pruebas/captura/motor.spec.mjs` [NUEVO]: el worker y el respaldo en la página dan el mismo resultado.
  - `app/pruebas/captura/entrada.spec.mjs` [ACTUALIZADO]: revisa que la CSP no permita workers `blob:`.

### Repositorio / infraestructura (sin versión)
- `DESARROLLO.md` [ACTUALIZADO]: dónde está el worker de la huella.

---

## [2026-12-30] Captura: librerías propias y política de seguridad (CSP) — WillyQuispeH
**Rama:** `feature/captura-librerias-propias-csp`
**Servicios:** `app` 1.2.3 → 1.3.0

### app — v1.3.0 (MINOR)
**Fecha:** 2026-12-30
**Descripción:** La captura (`/demo` y `/captura/<token>`) deja de cargar código desde CDN externas y limita qué scripts corren y a dónde se envían datos. Las versiones de las librerías y los puntajes no cambian.

Archivos modificados:
- scripts
  - `app/scripts/copiar-librerias-captura.mjs` [NUEVO]: copia face-api, Tesseract, jsPDF, JSZip, el generador de QR y las fuentes a `public/captura/librerias/` antes de compilar. Falla si la página pide un archivo que no se copió.
- legacy
  - `app/legacy/validacion_3_pasos.html` [ACTUALIZADO]: las librerías se piden a `/captura/librerias/…`; se quitan los enlaces a Google Fonts.
- public
  - `app/public/captura/captura.css` [ACTUALIZADO]: `@font-face` de IBM Plex desde este sitio.
- utils
  - `app/src/utils/captura.ts` [ACTUALIZADO]: cabecera `Content-Security-Policy`. Los scripts de la página se autorizan por su hash, sin `unsafe-inline`.
  - `app/src/utils/config.ts` [ACTUALIZADO]: `origenSubida` (`CAPTURA_ORIGEN_SUBIDA`), destino permitido para subir la evidencia. Por defecto, Cloudflare R2.
- config
  - `app/next.config.ts` [ACTUALIZADO]: caché de un año para `/captura/librerias/`, que lleva la versión en la ruta.
  - `app/package.json`, `app/yarn.lock` [ACTUALIZADO]: las librerías pasan a ser dependencias con versión fija; `predev` y `prebuild` las copian.
  - `app/.gitignore` [ACTUALIZADO]: se ignora `public/captura/librerias`.
  - `app/playwright.config.mjs` [ACTUALIZADO]: autoriza el bucket simulado en la CSP de prueba.
- tests
  - `app/pruebas/captura/librerias.spec.mjs` [NUEVO]: las librerías reales funcionan con la CSP y nada sale del sitio.
  - `app/pruebas/captura/entorno.mjs`, `app/pruebas/captura/entrada.spec.mjs` [ACTUALIZADO]: cualquier bloqueo de la CSP hace fallar la prueba; se revisa la cabecera.

### Repositorio / infraestructura (sin versión)
- `DESARROLLO.md` [ACTUALIZADO]: librerías de la captura y `CAPTURA_ORIGEN_SUBIDA`.

---

## [2026-12-30] Captura: la huella en teléfonos Android lentos — WillyQuispeH
**Rama:** `fix/captura-huella-android-lento`
**Servicios:** `app` 1.2.2 → 1.2.3 · `app-admin` 1.4.0 → 1.4.1

### app — v1.2.3 (PATCH)
**Fecha:** 2026-12-30
**Descripción:** En Android lentos la captura de la huella quedaba detenida cerca de un minuto, «Capturar ahora» no respondía y se llegaba a «Continuar sin huella» sin haber tomado ninguna foto del pulgar.

Archivos modificados:
- public
  - `app/public/captura/huella-ritmo.js` [NUEVO]: reglas para teléfonos lentos (cuadros que se piden, foto directa, reverso movido) y `medidor` para la telemetría.
  - `app/public/captura/telemetria.js` [ACTUALIZADO]: `cedula_reverso` trae `nitidez_foto` y `movida`.
- legacy
  - `app/legacy/validacion_3_pasos.html` [ACTUALIZADO]:
    - `buscarEnReverso`: la huella se busca en la foto del reverso solo si el acercamiento cuesta, y en un worker propio (`callAparte`) que no detiene la captura.
    - `liveLocate`: una búsqueda a la vez, y no se repite si tarda más de 1,2 s.
    - «Capturar ahora»: si el motor está ocupado, el toque se guarda y se atiende al liberarse. Evento nuevo `captura_en_espera`.
    - Pulgar: con cuadros de más de 250 ms se piden 2 seguidos en vez de 4, y si no se logran se toma la foto igual (a los 15 s en teléfonos lentos, a los 45 s en el resto). El umbral de 99 % no cambia.
    - Si el color no parece piel no se dispara sola: se recuerda tocar «Capturar ahora».
    - Reverso movido con «Capturar ahora»: se avisa una vez y se pide repetir; la segunda foto se acepta.
    - Evento nuevo `pulgar_diagnostico` (solo números) cuando no sale la huella. Un Android que resultó lento pasa al perfil «ajustado» para el próximo intento.

### app-admin — v1.4.1 (PATCH)
**Fecha:** 2026-12-30
**Descripción:** Nombres de los dos eventos nuevos de telemetría.

Archivos modificados:
- components
  - `app-admin/src/components/functional/Telemetria/textos.ts` [ACTUALIZADO]: `captura_en_espera` y `pulgar_diagnostico`.

### Repositorio / infraestructura (sin versión)
- `DESARROLLO.md` [ACTUALIZADO]: se agrega `huella-ritmo.js` a la lista de módulos de la captura.

---

## [2026-12-28] Captura: firma sin posición recordada mala, filtro de fotos de huella y aviso de intentos posteriores al aprobar a mano — WillyQuispeH
**Rama:** `fix/captura-firma-huella-aviso`
**Servicios:** `api` 1.3.0 → 1.4.0 · `app` 1.2.1 → 1.2.2 · `app-admin` 1.3.0 → 1.4.0

### api — v1.4.0 (MINOR)
**Fecha:** 2026-12-28
**Descripción:** El detalle de una validación que se puede aprobar a mano informa si la persona tiene intentos más nuevos de la misma firma.

Archivos modificados:
- controllers
  - `api/src/controllers/adminValidaciones.ts` [ACTUALIZADO]: `aprobacion_manual` trae el campo nuevo `intentos_posteriores` (`{ total, ultimo_en }` o `null`).
- models
  - `api/src/models/documentos.ts` [ACTUALIZADO]: `intentosPosteriores(firmanteId)`.
- queries
  - `api/src/queries/documentos.ts` [ACTUALIZADO]: `INTENTOS_POSTERIORES`, documentos más nuevos del mismo cliente, con la misma `referencia` y la misma persona.

### app — v1.2.2 (PATCH)
**Fecha:** 2026-12-28
**Descripción:** La captura ya no toma otra parte de la foto como firma por una posición recordada, y no decide con fotos de huella que no sirven.

Archivos modificados:
- public
  - `app/public/captura/cedula-firma.js` [ACTUALIZADO]:
    - `ubicarFirma` busca primero donde el diseño de la cédula pone la firma. La posición recordada solo se prueba si no se encontró nada y si el recorte tiene calidad 40 o más.
    - `confirmarFirmaFrente`: con calidad menor a 40 no se acepta el recuadro automático; la persona debe ajustarlo o volver a tomar la foto. Si ya lo ajustó, se avisa una vez y puede seguir.
  - `app/public/captura/huella-filtro.js` [NUEVO]: `sinDedo`, `sinZonas` y `textoRechazo`, para rechazar fotos del pulgar que no se pueden comparar.
- legacy
  - `app/legacy/validacion_3_pasos.html` [ACTUALIZADO]:
    - «Capturar ahora» con una huella de cédula débil (menos de 55 de calidad o 20 puntos) muestra el aviso de huella poco clara en vez de aceptarla en silencio.
    - Una foto sin dedo no se compara, y una sin zonas comparables muestra «No se pudo comparar» en vez de «No coincide».
    - La posición de la firma se recuerda solo si el recorte es bueno, con una clave nueva (`v3p.sigPos2`) que descarta las guardadas antes.

### app-admin — v1.4.0 (MINOR)
**Fecha:** 2026-12-28
**Descripción:** Aviso antes de «Validar y firmar» cuando la persona tiene intentos más nuevos de la misma firma.

Archivos modificados:
- components
  - `app-admin/src/components/functional/Validaciones/DetalleValidacion.tsx` [ACTUALIZADO]: bloque «Antes de validar y firmar» y el mismo aviso en el diálogo de confirmación.
- store
  - `app-admin/src/store/interfaces/validacion.interface.ts` [ACTUALIZADO]: `intentos_posteriores` en `aprobacion_manual`.

### Repositorio / infraestructura (sin versión)
- `DESARROLLO.md` [ACTUALIZADO]: se agrega `huella-filtro.js` a la lista de módulos de la captura.

---

## [2026-12-10] Herramientas de soporte en el admin (buscador, ficha por RUT, casos por atender, notas, rol soporte y guía) y correo contacto@matchoncard.cl — WillyQuispeH
**Rama:** `feature/admin-soporte`
**Servicios:** `api` 1.2.0 → 1.3.0 · `app` 1.2.0 → 1.2.1 · `app-admin` 1.2.0 → 1.3.0

### api — v1.3.0 (MINOR)
**Fecha:** 2026-12-10
**Descripción:** Endpoints de soporte para app-admin (`/admin/api/soporte/*`), notas internas, link nuevo para validaciones que no terminaron, webhooks en el detalle de la validación y el rol `soporte`.

Archivos modificados:
- migrations
  - `api/sql/schema.sql` [ACTUALIZADO]:
    - Tabla `notas_soporte` (cliente, validación o documento, ticket, texto, autor) con índices por validación y por documento.
    - Índice `firmantes_rut_idx` sobre `firmantes (rut_hash)` para la ficha de la persona.
- controllers
  - `api/src/controllers/adminSoporte.ts` [NUEVO]:
    - `POST soporte/buscar` y `POST soporte/persona` (por POST: el RUT o el nombre no quedan en la URL ni en los logs del proxy).
    - `GET soporte/atencion`, `GET soporte/validaciones/:id/recorrido`, `POST soporte/validaciones/:id/enlace`, `GET` y `POST soporte/notas`.
  - `api/src/controllers/adminValidaciones.ts` [ACTUALIZADO]:
    - El detalle trae `url_confirmacion`, `url_retorno` y los `webhooks` de la validación.
    - `NoSoporteGuard` en crear, aprobar, evidencia, operación (imágenes), informe y borrar.
  - `api/src/controllers/adminDocumentos.ts` [ACTUALIZADO]: `NoSoporteGuard` en crear y cancelar.
  - `api/src/controllers/adminWebhooks.ts` [ACTUALIZADO]: `NoSoporteGuard` en descartar (reintentar sigue permitido).
- models
  - `api/src/models/soporte.ts` [NUEVO] `SoporteService`:
    - `buscar`: un RUT válido devuelve `tipo: 'rut'`; un UUID busca validación, documento o firmante; el texto busca por nombre, referencia o `documento_id` (ILIKE con comodines escapados). Queda `soporte.busqueda` en auditoría, sin el texto buscado.
    - `persona`: validaciones y firmas de documentos por `rut_hash` del cliente elegido; registra `titular.consultado`.
    - `atencion`: validaciones abiertas hace más de 2 h, rechazos de los últimos 7 días, firmantes pendientes (primero los que fallaron al firmar) y webhooks fallidos del cliente.
    - `recorrido`: sesiones de telemetría de la validación con los eventos útiles para soporte.
    - `nuevoEnlace`:
      - De un firmante: se reemite por el documento (`DocumentosService.reenviar`, validación nueva).
      - Suelta y sin terminar (`creada`, `en_captura` o `consentida` con la sesión vencida, `expirada`): se reabre la misma validación con token, vencimiento y DEK nuevos, y se borra la subida a medias.
      - Queda `validacion.enlace_reemitido` en auditoría.
    - `notas` y `agregarNota`: la auditoría (`soporte.nota_agregada`) guarda el ticket, no el texto.
  - `api/src/models/adminWebhooks.ts` [ACTUALIZADO]: `deValidacion` y `fallidosDeCliente`.
  - `api/src/models/validaciones.ts` [ACTUALIZADO]: al suprimir una validación (solicitud o retención) se borran también sus notas de soporte.
- queries
  - `api/src/queries/soporte.ts` [NUEVO]: consultas del buscador, la ficha, los casos por atender, el recorrido, la reapertura (`REABRIR_VALIDACION`) y las notas.
  - `api/src/queries/admin.ts` [ACTUALIZADO]: `WEBHOOKS_DE_VALIDACION`, `URLS_DE_VALIDACION` y `WEBHOOKS_FALLIDOS_DE_CLIENTE`.
- middlewares
  - `api/src/middlewares/adminAuth.ts` [ACTUALIZADO]: `NoSoporteGuard` (403 «Tu rol (soporte) no permite esta acción»).
- config
  - `api/src/app.ts` [ACTUALIZADO]: registra `AdminSoporteController`, `SoporteService` y `NoSoporteGuard`.
  - `api/src/data/soporte.ts` [NUEVO]: umbrales (2 h, 7 días), límites y eventos del recorrido.
  - `api/src/data/panel.ts`, `api/src/interfaces/auth.ts`, `api/src/schemas/admin.ts` [ACTUALIZADO]: rol `soporte` en `ROLES_ADMIN` y `RolAdmin`.
  - `api/src/schemas/soporte.ts` [NUEVO]: `BuscarDto`, `PersonaDto`, `NotasDto`, `NuevaNotaDto`.
- scripts
  - `api/src/scripts/crear-admin.ts` [ACTUALIZADO]: acepta `--rol=soporte`.

### app — v1.2.1 (PATCH)
**Fecha:** 2026-12-10
**Descripción:** El correo de contacto del sitio pasa a ser contacto@matchoncard.cl.

Archivos modificados:
- components
  - `app/src/components/layout/SiteFooter.tsx` [ACTUALIZADO]: el pie muestra contacto@matchoncard.cl (antes comercial@matchoncard.cl).
  - `app/src/components/functional/Integracion/Documentacion.tsx` [ACTUALIZADO]: los avisos para pedir credenciales y otros límites apuntan a contacto@matchoncard.cl.

### app-admin — v1.3.0 (MINOR)
**Fecha:** 2026-12-10
**Descripción:** Herramientas de soporte: buscador único, ficha de la persona, casos por atender, motivos explicados, resumen para copiar, recorrido y errores de captura, link nuevo, notas con ticket, webhooks con «Reintentar», rol soporte y guía de problemas frecuentes.

Archivos modificados:
- pages
  - `app-admin/src/app/atencion/page.tsx`, `app-admin/src/app/persona/page.tsx`, `app-admin/src/app/ayuda/page.tsx` [NUEVO]: Por atender, Ficha de la persona y Guía.
- components
  - `app-admin/src/components/functional/Soporte/Buscador.tsx` [NUEVO]:
    - Arriba de todas las pantallas.
    - Un RUT abre la ficha; con un solo resultado abre el caso; con varios muestra la lista.
  - `app-admin/src/components/functional/Soporte/FichaPersona.tsx` [NUEVO]: validaciones y firmas de la persona con su estado; se recarga al cambiar de cliente (el RUT solo vive en memoria).
  - `app-admin/src/components/functional/Soporte/Atencion.tsx` [NUEVO]: 4 grupos de casos (sin terminar, rechazos, firmantes pendientes, webhooks fallidos), se refresca cada 30 s.
  - `app-admin/src/components/functional/Soporte/Recorrido.tsx` [NUEVO]:
    - Etapas a las que llegó la persona, veces que abrió el link, tiempo, dispositivo y sesiones.
    - «Problemas que tuvo»: cámara bloqueada, navegador sin cámara, link vencido, conexión, computador, errores de página.
    - Tras un link nuevo, las etapas cuentan desde ahí.
  - `app-admin/src/components/functional/Soporte/MotivosExplicados.tsx` [NUEVO]: cada motivo en palabras simples, con la respuesta sugerida y un botón para copiarla.
  - `app-admin/src/components/functional/Soporte/NotasSoporte.tsx` [NUEVO]: notas internas con número de ticket (validación y documento).
  - `app-admin/src/components/functional/Soporte/CopiarResumen.tsx` [NUEVO]: copia el resumen del caso (sin notas internas).
  - `app-admin/src/components/functional/Soporte/Guia.tsx` [NUEVO]: 10 problemas frecuentes, cómo se ven y qué hacer, y qué puede hacer cada rol.
  - `app-admin/src/components/functional/Webhooks/ListaWebhooks.tsx` [NUEVO]: lista de avisos con «Reintentar» en los pendientes y fallidos (espera 3 s y refresca). La usan el detalle del documento y el de la validación.
  - `app-admin/src/components/functional/Validaciones/DetalleValidacion.tsx` [ACTUALIZADO]:
    - Agrega «Copiar resumen», «Link nuevo» (abre el diálogo del link y, si es de un firmante, la validación nueva), «Por qué quedó así», recorrido, webhooks y notas.
    - Para el rol soporte se ocultan los 3 factores, el informe, la evidencia, la aprobación y el borrado.
  - `app-admin/src/components/functional/Documentos/DetalleDocumento.tsx` [ACTUALIZADO]:
    - Agrega «Copiar resumen», `ListaWebhooks` y notas.
    - «Cancelar documento» se oculta para el rol soporte.
  - `app-admin/src/components/functional/Shell/AdminShell.tsx` [ACTUALIZADO]: sección «Soporte» en el menú (Por atender, Ficha de la persona, Guía) y el buscador arriba.
  - `app-admin/src/components/functional/Validaciones/Validaciones.tsx`, `app-admin/src/components/functional/Documentos/Documentos.tsx`, `app-admin/src/components/functional/Webhooks/DetalleWebhook.tsx` [ACTUALIZADO]: sin «+ Nueva validación», «+ Nuevo documento» ni «Descartar» para el rol soporte.
  - `app-admin/src/components/functional/Usuarios/FormUsuario.tsx`, `app-admin/src/components/functional/Usuarios/Usuarios.tsx` [ACTUALIZADO]: rol soporte al crear y selector de rol en cada usuario (en vez de alternar entre dos).
  - `app-admin/src/components/functional/Telemetria/TelemetriaDeValidacion.tsx` [ELIMINADO]: lo reemplaza el recorrido.
- store
  - `app-admin/src/store/zustand/soporte.store.ts`, `app-admin/src/store/services/soporte.service.ts`, `app-admin/src/store/hooks/useSoporte.hook.ts`, `app-admin/src/store/interfaces/soporte.interface.ts` [NUEVO].
  - `app-admin/src/store/zustand/validacion.store.ts` [ACTUALIZADO]: el rol soporte no abre la evidencia (operación) al ver el detalle.
  - `app-admin/src/store/zustand/telemetria.store.ts`, `app-admin/src/store/hooks/useTelemetria.hook.ts` [ACTUALIZADO]: se quita `telemetriaDeValidacion` (ya no se usa).
  - `app-admin/src/store/interfaces/auth.interface.ts`, `app-admin/src/store/interfaces/validacion.interface.ts` [ACTUALIZADO]: rol `soporte`; webhooks y URLs en el detalle de la validación.
- utils
  - `app-admin/src/utils/soporte.ts` [NUEVO]: `puedeOperar`, `AYUDA_MOTIVOS`, `armarRecorrido`, `problemasDeCaptura` y los resúmenes del caso.

### Repositorio / infraestructura (sin versión)
- `DESARROLLO.md` [ACTUALIZADO]: app-admin con herramientas de soporte y rol soporte; `crear-admin` acepta `--rol=soporte`.

---

## [2026-12-10] Telemetría de la captura (demo, laboratorio y firma) y correo comercial — WillyQuispeH
**Rama:** `feature/telemetria-captura`
**Servicios:** `api` 1.1.0 → 1.2.0 · `app` 1.1.0 → 1.2.0 · `app-admin` 1.1.1 → 1.2.0

### app — v1.2.0 (MINOR)
**Fecha:** 2026-12-10
**Descripción:** La captura registra cada paso que hace la persona (en `/demo`, `/demo?prueba=1` y `/captura/<token>`) para saber si se logran bien las fotos, en qué dispositivos falla y dónde abandonan. Nunca envía imágenes, RUN, nombres ni la URL con el token. El contacto público pasa a `comercial@matchoncard.cl`.

Archivos modificados:
- public
  - `app/public/captura/telemetria.js` [NUEVO]:
    - `window.MOCTelemetria` (congelado): `evento(tipo, datos)` y `conectarLegacy({ estado, api, perfil })`.
    - Sesión anónima por página (`sesion_id`) y `visitante` en `localStorage` (`moc.tel.visitante`) para contar intentos del mismo navegador.
    - Dispositivo al abrir (`sesion_inicio`): tipo móvil/tablet/escritorio, pantalla, DPR, memoria, núcleos, red, idioma, zona horaria y, en Chrome/Android, modelo y versión del sistema (`userAgentData`).
    - Adaptador legacy: cada 300 ms lee el estado `S` de la página y registra `paso` (con el tiempo en el anterior), `camara` (resolución, fps, linterna, enfoque), `cedula_frente`/`cedula_reverso`/`cedula_huella` (nitidez, intentos, calidad, huella débil), `lectura_cedula` (solo si se leyó el RUN, no el valor), `pulgar_resultado`, `rostro_resultado`, `firma_resultado`, `resultado`, `servidor_conectado`, `envio_ok`, `perfil`, `aviso_error`, `pantalla_final` e `indicacion` (textos de guía, máx. 200).
    - Por DOM: consentimiento, botones con id, fotos de respaldo; además `pagina_oculta`/`pagina_visible`, `salida`, `error_js` y `error_promesa`.
    - Envío por lotes a `POST /v1/telemetria` cada 5 s; al salir de la pestaña con `sendBeacon` (respaldo `fetch` con `keepalive`). Tope de 900 eventos por sesión.
    - En los links de firma envía la sesión de captura para que la API asocie la validación.
- legacy
  - `app/legacy/validacion_3_pasos.html` [ACTUALIZADO]:
    - Solo 3 líneas: carga `/captura/telemetria.js` y llama `MOCTelemetria.conectarLegacy(...)` (solo lectura). La lógica queda fuera para no seguir haciendo crecer la página antes de pasarla a componentes.
- components
  - `app/src/components/functional/Integracion/Documentacion.tsx`, `app/src/components/layout/SiteFooter.tsx` [ACTUALIZADO]:
    - Correo de contacto `jgomez@portalfirma.cl` → `comercial@matchoncard.cl`.

### api — v1.2.0 (MINOR)
**Fecha:** 2026-12-10
**Descripción:** Recepción y consulta de la telemetría de la captura, con borrado automático a los 180 días.

Archivos modificados:
- migrations
  - `api/sql/schema.sql` [ACTUALIZADO]:
    - Tablas `telemetria_sesiones` (modo, validación, dispositivo, sistema, navegador, modelo, último paso, resultado, enviada, errores, `ip_hash`) y `telemetria_eventos` (tipo, paso, `t_ms`, `datos` jsonb) con sus índices. Requiere `yarn migrar`.
- controllers
  - `api/src/controllers/telemetria.ts` [NUEVO]:
    - `POST /v1/telemetria` público (202, máx. 90 por minuto por IP).
    - `GET /admin/api/telemetria/resumen`, `/sesiones` y `/sesiones/:id` con `AdminGuard`.
- models
  - `api/src/models/telemetria.ts` [NUEVO]:
    - `TelemetriaService.registrar`: upsert de la sesión + inserción en lote; la hora del teléfono se corrige si se aleja más de un día; `datos` > 4000 caracteres se truncan; tope de 1000 eventos por sesión.
    - La validación se obtiene verificando el JWT de la sesión de captura (no se confía en un id enviado por el teléfono). La IP se guarda como HMAC.
    - `leerUa`: sistema operativo, navegador y modelo desde el user-agent.
    - `resumen`: totales, embudo por paso con tiempo mediano y p90, abandonos por último paso (sin actividad ≥ 45 min), calidad por factor, grupos por tipo/sistema/navegador/modelo/modo, errores frecuentes y sesiones por día.
    - `purgar` (cron diario 03:40): borra sesiones de más de 180 días.
  - `api/src/queries/telemetria.ts` [NUEVO]: consultas SQL de registro y del panel.
- schemas
  - `api/src/schemas/telemetria.ts` [NUEVO]: `TelemetriaDto` (hasta 50 eventos por lote, `tipo` en minúsculas), `FiltroTelemetriaDto`, `ListaTelemetriaDto`.
- config
  - `api/src/data/telemetria.ts` [NUEVO]: modos, tipos de dispositivo, retención, topes y orden de los pasos.
  - `api/src/app.ts` [ACTUALIZADO]: registra `TelemetriaController`, `AdminTelemetriaController` y `TelemetriaService`.

### app-admin — v1.2.0 (MINOR)
**Fecha:** 2026-12-10
**Descripción:** Pantalla Telemetría para ver si las capturas salen bien, por paso y por dispositivo, y la línea de tiempo de cada sesión.

Archivos modificados:
- pages
  - `app-admin/src/app/telemetria/page.tsx` [NUEVO].
- components
  - `app-admin/src/components/functional/Telemetria/Telemetria.tsx` [NUEVO]:
    - Filtros (fechas, modo, dispositivo, resultado, id de validación); cifras (sesiones, llegan al resultado, validadas, abandonan, con errores, tiempo mediano); embudo por paso; dónde abandonan; calidad de las capturas; tabla por tipo/sistema/navegador/modelo/modo; errores frecuentes y lista de sesiones.
    - `?validacion=<id>` filtra y `?sesion=<id>` abre una sesión.
  - `app-admin/src/components/functional/Telemetria/DetalleSesion.tsx` [NUEVO]: datos de la sesión y del dispositivo, y línea de tiempo de eventos (indicaciones ocultas por defecto).
  - `app-admin/src/components/functional/Telemetria/TelemetriaDeValidacion.tsx` [NUEVO]: sesiones del link de una validación, con enlace a cada una.
  - `app-admin/src/components/functional/Telemetria/Barras.tsx` [NUEVO]: barras horizontales de una serie con el número escrito.
  - `app-admin/src/components/functional/Telemetria/textos.ts` [NUEVO]: nombres de pasos y eventos, y formatos.
  - `app-admin/src/components/functional/Validaciones/DetalleValidacion.tsx` [ACTUALIZADO]: sección «Pasos en el teléfono».
  - `app-admin/src/components/functional/Shell/AdminShell.tsx` [ACTUALIZADO]: «Telemetría» en el menú (Operación).
  - `app-admin/src/components/ui/Badge.tsx` [ACTUALIZADO]: tonos `ok`, `warn` y `bad`.
- store
  - `app-admin/src/store/interfaces/telemetria.interface.ts`, `app-admin/src/store/services/telemetria.service.ts`, `app-admin/src/store/zustand/telemetria.store.ts`, `app-admin/src/store/hooks/useTelemetria.hook.ts` [NUEVO].

---

## [2026-12-09] app-admin: fuentes IBM Plex locales (el build de producción fallaba) — WillyQuispeH
**Rama:** `fix/app-admin-fuentes-locales`
**Servicios:** `app-admin` 1.1.0 → 1.1.1

### app-admin — v1.1.1 (PATCH)
**Fecha:** 2026-12-09
**Descripción:** El build de producción fallaba al cargar IBM Plex con `next/font/google` (Google ahora entrega URLs que Turbopack no resuelve: "next/font/google queries have exactly one entry"). Se usan archivos de fuentes del repo, igual que en `app`.

Archivos modificados:
- app
  - `app-admin/src/app/layout.tsx` [ACTUALIZADO]:
    - IBM Plex Sans, Sans Condensed y Mono con `next/font/local` en vez de `next/font/google`; mismas variables CSS (`--font-plex-sans`, `--font-plex-cond`, `--font-plex-mono`) y pesos.
- fonts
  - `app-admin/src/fonts/ibm-plex-sans-latin-var.woff2`, `app-admin/src/fonts/ibm-plex-mono-latin-400.woff2`, `app-admin/src/fonts/ibm-plex-mono-latin-500.woff2` [NUEVO]:
    - Los mismos archivos que usa `app`.
  - `app-admin/src/fonts/ibm-plex-sans-condensed-latin-500.woff2`, `-600.woff2`, `-700.woff2` [NUEVO]:
    - IBM Plex Sans Condensed, subconjunto latino de Google Fonts.

---

## [2026-12-09] Captura más ágil, aprobación manual con firma, webhooks del documento y estampa nueva — WillyQuispeH
**Rama:** `feature/captura-estampa-aprobacion-manual`
**Servicios:** `api` 1.0.0 → 1.1.0 · `app` 1.0.0 → 1.1.0 · `app-admin` 1.0.0 → 1.1.0 · `api-signature` 1.0.0 → 1.0.1 · `api-webhook` 1.0.0 → 1.0.1

### api — v1.1.0 (MINOR)
**Fecha:** 2026-12-09
**Descripción:** Aprobación manual de una validación rechazada que sigue el flujo normal de firma, webhooks en el detalle del documento, URL corta del QR y recuadro de firma por defecto de 150×60.

Archivos modificados:
- controllers
  - `api/src/controllers/adminValidaciones.ts` [ACTUALIZADO]:
    - Nuevo endpoint `POST /admin/api/validaciones/:id/aprobar` (cuerpo `{ motivo }`): aprueba a mano una validación rechazada y sigue el flujo normal (se estampa la firma del documento).
    - `GET /admin/api/validaciones/:id` agrega `aprobacion_manual: { permitida, motivo }` para que app-admin muestre u oculte el botón y diga por qué no se puede.
  - `api/src/controllers/adminDocumentos.ts` [ACTUALIZADO]:
    - `GET /admin/api/documentos/:id` agrega `url_confirmacion`, `url_retorno` y `webhooks` (avisos del documento y de las validaciones de sus firmantes).
- models
  - `api/src/models/documentos.ts` [ACTUALIZADO]:
    - `motivoNoAprobable(v)`: solo permite aprobar si la validación está `rechazada`, es de un firmante, la cédula es del firmante (sin `run_distinto`), la evidencia está íntegra (`integridad = ok`), es la validación vigente del firmante y el firmante y el documento siguen `pendiente`.
    - `aprobarManual(...)`: pasa la validación a `aprobada` (agrega el motivo `aprobacion_manual` y conserva los del rechazo), alarga la retención como una aprobada, audita `validacion.aprobada_manual` (usuario, motivo, estado y motivos anteriores), encola `validacion.finalizada` y llama a `alFinalizarValidacion` (marca al firmante y lanza la firma).
  - `api/src/models/adminWebhooks.ts` [ACTUALIZADO]:
    - `deDocumento(clienteId, documentoId)`: URL de confirmación, URL de retorno y los últimos 100 webhooks del documento con su estado.
  - `api/src/models/firmaPublica.ts` [ACTUALIZADO]:
    - `urlVerificacion` genera la URL corta del QR en mayúsculas: `<PUBLIC_URL>/V/<id en base32, 26 caracteres>`. En modo alfanumérico el QR queda en 29×29 módulos con corrección M (la que permite el ícono al centro).
- queries
  - `api/src/queries/documentos.ts` [ACTUALIZADO]:
    - `APROBAR_MANUAL`: actualiza solo si la validación sigue `rechazada` (evita carreras).
  - `api/src/queries/admin.ts` [ACTUALIZADO]:
    - `WEBHOOKS_DE_DOCUMENTO` y `URLS_DE_DOCUMENTO`, acotadas al cliente.
- schemas
  - `api/src/schemas/validaciones.ts` [ACTUALIZADO]:
    - `AprobarManualDto` (`motivo` de 5 a 300 caracteres, igual que los demás diálogos con motivo).
- data
  - `api/src/data/documentos.ts` [ACTUALIZADO]:
    - Recuadro de firma por defecto: `ANCHO = 150`, `ALTO = 60` (antes 200×70).
- config / scripts (solo desarrollo)
  - `api/src/utils/config.ts` [ACTUALIZADO]:
    - Valores por defecto locales a los puertos 47xx (`PORT` 4760, `PUBLIC_URL` `http://127.0.0.1:4761`). En producción vienen del Dockerfile y `.env.production`.
  - `api/src/scripts/prueba-e2e.ts` [ACTUALIZADO]:
    - Puertos de desarrollo 4761 y receptor 4755.
  - `api/src/scripts/prueba-documentos.ts` [ACTUALIZADO]:
    - Puertos de desarrollo 4761 y receptor 4756.

### app — v1.1.0 (MINOR)
**Fecha:** 2026-12-09
**Descripción:** Captura de la cédula más ágil y confiable, anuncios claros por voz en cada cambio de paso, URL corta del QR y fuentes locales.

Archivos modificados:
- legacy (página de captura)
  - `app/legacy/validacion_3_pasos.html` [ACTUALIZADO]:
    - Frente de la cédula (`FRONT`): 2 chequeos seguidos (antes 4), 60 % de la mejor nitidez (antes 88 %), ráfaga aceptada desde el 60 %, pausa inicial de 1,5 s (antes 2,5 s) y la foto del titular se da por vista 2,5 s (un parpadeo del detector ya no reinicia el conteo).
    - Reverso (`BACK`): 2 chequeos, 60 % de enfoque, 0,8 s tras el giro (antes 1,5 s) y sin tiempo mínimo por fase (antes 2,5 s).
    - Detección de la foto del titular (`cardPresence`): solo la mitad izquierda del marco, al doble de resolución y con más contraste, umbral 0,30. Antes la cara de la cédula quedaba de ~50 px y no se detectaba en fotos claras.
    - Enfoque: se pide enfocar al centro al empezar el frente y el reverso, y `autoRefocus` también actúa cuando no se ven los bordes de la cédula (antes había que apuntar a otro lado y volver). Reenfoque a los 1,5 s y cada 2,5 s.
    - Anuncios de cambio de paso (`anunciar`, `sayPaso`, `uxPaso`): cortan lo que se esté diciendo, suena un acorde de tres notas, vibra dos veces y dicen «Listo, …. Ahora, …: …» en cada transición (frente → firma → reverso → huella de la cédula → pulgar → rostro → firma → resultado). Los mensajes normales esperan a que termine (`UX.holdUntil`).
    - El aviso final «Tu validación fue enviada» ahora se escucha (antes `voice()` lo descartaba fuera de la cámara).
    - Firma con el dedo: 2 firmas en vez de 3 (`SIG_N = 2`, texto del consentimiento actualizado) y área de firma más grande.
    - Firma de la cédula (acercamiento): se toma con el primer cuadro bueno en vez de esperar varios seguidos.
    - Miniaturas de la tira del paso «Tú» con la misma altura.
- routes
  - `app/src/app/v/[c]/route.ts` [NUEVO]:
    - URL corta del QR de la estampa: acepta el id en base32 (26 caracteres) o base64url (22) y redirige (308, relativa) a `/verificar/<id>`.
- config
  - `app/next.config.ts` [ACTUALIZADO]:
    - `rewrites`: `/V/:c` → `/v/:c` (el QR va en mayúsculas).
  - `app/src/app/layout.tsx` [ACTUALIZADO]:
    - IBM Plex Sans y Mono con `next/font/local` en vez de `next/font/google` (en `next dev --turbopack` las URLs de Google no se resolvían).
  - `app/src/fonts/ibm-plex-sans-latin-var.woff2`, `app/src/fonts/ibm-plex-mono-latin-400.woff2`, `app/src/fonts/ibm-plex-mono-latin-500.woff2` [NUEVO]:
    - Subconjunto latino de IBM Plex servido desde el mismo origen.
  - `app/src/utils/config.ts` [ACTUALIZADO]:
    - `API_INTERNAL_URL` por defecto `http://127.0.0.1:4760` (desarrollo).
  - `app/package.json` [ACTUALIZADO]:
    - `dev` y `dev:red` en el puerto 4761.
- components
  - `app/src/components/functional/Integracion/Documentacion.tsx` [ACTUALIZADO]:
    - Recuadro de firma por defecto documentado como 150×60.
- scripts
  - `app/scripts/generar-postman.js` [ACTUALIZADO]:
    - La colección de desarrollo apunta a `localhost:4760` y `localhost:4761`.

### app-admin — v1.1.0 (MINOR)
**Fecha:** 2026-12-09
**Descripción:** Botón «Validar y firmar» para validaciones rechazadas y sección de webhooks en el detalle del documento.

Archivos modificados:
- components
  - `app-admin/src/components/functional/Validaciones/DetalleValidacion.tsx` [ACTUALIZADO]:
    - Botón «Validar y firmar» (solo si `aprobacion_manual.permitida`): diálogo que muestra por qué se rechazó y pide el motivo; si no se puede, se indica el motivo.
  - `app-admin/src/components/functional/Documentos/DetalleDocumento.tsx` [ACTUALIZADO]:
    - Sección «Webhooks»: a qué URL se avisa, la URL de retorno del firmante y cada aviso enviado (evento, URL, estado, intentos, último error).
- store
  - `app-admin/src/store/services/validacion.service.ts` [ACTUALIZADO]:
    - `aprobar(id, motivo)` → `POST /validaciones/:id/aprobar`.
  - `app-admin/src/store/zustand/validacion.store.ts` [ACTUALIZADO]:
    - Acción `validacionAprobar`: aprueba y recarga el detalle y la lista.
  - `app-admin/src/store/hooks/useValidacion.hook.ts` [ACTUALIZADO]:
    - Expone `validacionAprobar`.
  - `app-admin/src/store/interfaces/validacion.interface.ts` [ACTUALIZADO]:
    - `IValidacionDetalle.aprobacion_manual`.
  - `app-admin/src/store/interfaces/documento.interface.ts` [ACTUALIZADO]:
    - `IDocumento.url_confirmacion`, `url_retorno` y `webhooks` (opcionales).
- utils
  - `app-admin/src/utils/textos.ts` [ACTUALIZADO]:
    - Motivo `aprobacion_manual` («Aprobada manualmente por un operador») y recuadro por defecto `CAJA` 150×60.
  - `app-admin/src/utils/config.ts` [ACTUALIZADO]:
    - `API_INTERNAL_URL` por defecto `http://127.0.0.1:4760` (desarrollo).
- config
  - `app-admin/package.json` [ACTUALIZADO]:
    - `dev` y `dev:red` en el puerto 4764.

### api-signature — v1.0.1 (PATCH)
**Fecha:** 2026-12-09
**Descripción:** Estampa rediseñada: 150×60, fondo blanco sin borde, contenido abajo a la izquierda, nombre en mayúsculas en dos líneas y QR más simple con el ícono al centro.

Archivos modificados:
- firmador
  - `api-signature/firmador.py` [ACTUALIZADO]:
    - `PROPORCION_ESTAMPA = 150 / 60` (antes 2,8): el campo de firma se ensancha a esa proporción.
    - Fondo blanco y sin borde; texto y QR apoyados abajo (`_bloque_texto(..., abajo=True)`), margen izquierdo mínimo.
    - Nombre en mayúsculas y en dos líneas (`_lineas_nombre`: nombres arriba, los dos apellidos abajo), del mismo tamaño, en seminegrita (`'semi'` con `_trazo`).
    - Se quita la línea «ID … · /verificar».
    - `_qr`: corrección M y el isotipo de MatchOnCard al centro (`QR_LOGO = 7` módulos, ~6 % del código).
  - `api-signature/nodemon.json` [ACTUALIZADO]:
    - uvicorn de desarrollo en el puerto 4763.

### api-webhook — v1.0.1 (PATCH)
**Fecha:** 2026-12-09
**Descripción:** Puerto de desarrollo por defecto 4762.

Archivos modificados:
- config
  - `api-webhook/src/utils/config.ts` [ACTUALIZADO]:
    - `PORT` por defecto 4762 (en producción lo fija el Dockerfile).

### Repositorio / infraestructura (sin versión)
- `start-dev.ps1` [ACTUALIZADO]: Puertos de desarrollo 4760–4764 y `PUBLIC_URL` `https://<ip>:4761`.
- `DESARROLLO.md` [ACTUALIZADO]: Sección de desarrollo local y red local con los puertos 47xx (incluida la regla del firewall con 4761 y 4764).
- `README.md` [ACTUALIZADO]: Comando de `test:e2e` con `API_URL=http://127.0.0.1:4761`.

---
