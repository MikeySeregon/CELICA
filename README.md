# CELICA

**C**álculo **E**ficiente de **L**ogística **I**ntegral y **C**ostos **A**utomáticos.

Aplicación web para armar, emitir y dar seguimiento a cotizaciones de servicios sobre camiones. Cada camión tiene su propia lista de precios con vigencia; una cotización puede incluir varios camiones con sus servicios, calcula subtotal, ISV (15 %) y total en Lempiras (HNL), y genera un PDF con logo, datos de la empresa y firma.

## Índice

1. [Arquitectura](#1-arquitectura)
2. [Puesta en marcha](#2-puesta-en-marcha)
3. [Estructura del proyecto](#3-estructura-del-proyecto)
4. [Autenticación y navegación](#4-autenticación-y-navegación)
5. [Catálogos](#5-catálogos)
6. [Precios por servicio](#6-precios-por-servicio)
7. [Cotizaciones](#7-cotizaciones)
8. [Historial y dashboard](#8-historial-y-dashboard)
9. [Modelo de datos](#9-modelo-de-datos)
10. [Dependencias externas](#10-dependencias-externas)
11. [Limitaciones conocidas](#11-limitaciones-conocidas)

---

## 1. Arquitectura

```
Navegador (HTML + JS ES modules)  ──supabase-js──►  Supabase
  public/*.html                                     ├─ Auth (correo + contraseña)
  assets/js/*.js                                    └─ PostgreSQL vía PostgREST
```

- **Sin backend propio ni paso de build.** Son archivos estáticos: cada página HTML carga su módulo JS, que consulta y escribe directamente en Supabase con `@supabase/supabase-js`.
- **Toda la lógica de negocio vive en el navegador**: cálculo de totales, validaciones, sincronización de detalle, generación de PDF y de Excel.
- **La protección de los datos depende de las políticas RLS de Supabase.** La URL y la clave *publishable* están en [assets/js/supabase.js](assets/js/supabase.js). Esa clave es pública por diseño; las políticas RLS no están versionadas en este repositorio.
- Las librerías de UI (Bootstrap, DataTables, Choices.js, SweetAlert2, jsPDF, SheetJS, Chart.js) se cargan desde CDN.

## 2. Puesta en marcha

### Requisitos

- Un servidor HTTP estático. Los módulos ES no funcionan abriendo el HTML con `file://`.
- Conexión a internet (CDNs y Supabase).
- Un proyecto Supabase con el esquema descrito en [Modelo de datos](#9-modelo-de-datos).

### Pasos

1. Copiar el proyecto a `C:\xampp\htdocs\CELICA` (u otra raíz web).
2. Iniciar Apache desde XAMPP y abrir `http://localhost/CELICA/`.
   Alternativa sin XAMPP: `python -m http.server 8000` en la raíz del proyecto y abrir `http://localhost:8000/`.
3. Si se usa otro proyecto Supabase, cambiar `SUPABASE_URL` y `SUPABASE_KEY` en [assets/js/supabase.js](assets/js/supabase.js).
4. Datos mínimos en la base:
   - `estados` con los ids **5, 6, 7 y 8** (ver [Ciclo de vida](#ciclo-de-vida)).
   - Una fila en `datos` con **`id = 1`** (dirección, correo, teléfono y RTN de la empresa). Sin ella, el PDF no se genera.
   - Usuarios creados en Supabase → *Authentication → Users*. La pantalla de registro no está enlazada desde el login.
5. Para la recuperación de contraseña, agregar la URL de `public/reset-password.html` (por ejemplo `http://localhost/CELICA/public/reset-password.html`) en Supabase → *Authentication → URL Configuration → Redirect URLs*. Si no está en esa lista, Supabase redirige el enlace del correo a la *Site URL*.
6. Las imágenes del PDF son [assets/img/logo.png](assets/img/logo.png) y [assets/img/Firma.png](assets/img/Firma.png). Para cambiarlas basta con reemplazar esos archivos.

## 3. Estructura del proyecto

```
index.html                     Redirige a dashboard o login según haya sesión
public/
  login.html                   Inicio de sesión
  register.html                Registro (no enlazado)
  reset-password.html          Nueva contraseña (destino del enlace de recuperación)
  dashboard.html               KPIs, gráfico, últimas cotizaciones, catálogo Excel
  cotizaciones.html            Crear / editar / emitir una cotización
  cotizaciones_historial.html  Listado, filtros, aprobar, anular, PDF
  camiones.html, tipos_camion.html
  categorias.html, servicios.html, precio_servicio.html
  clientes.html, direcciones.html
assets/
  js/supabase.js               Cliente Supabase + componentes <mi-header> y <mi-footer>
  js/auth.js, register.js      Login (y solicitud de recuperación) y registro
  js/reset-password.js         Cambio de contraseña desde el enlace de recuperación
  js/guard.js                  Redirige a login si no hay sesión
  js/utils.js                  Fecha local y selección del precio vigente
  js/<página>.js               Un módulo por página
  css/styles.css               Estilos propios (tarjetas, KPIs, z-index de Choices.js)
  img/                         logo.png, Firma.png, favicon.ico
MIGRACION_MULTIPLES_CAMIONES.md  SQL e historia del paso a varios camiones por cotización
```

## 4. Autenticación y navegación

- [index.html](index.html) consulta `supabase.auth.getSession()` y redirige a `public/dashboard.html` o `public/login.html`.
- [auth.js](assets/js/auth.js) inicia sesión con `signInWithPassword` y redirige al dashboard.
- El menú superior es el componente `<mi-header>`, definido en [supabase.js](assets/js/supabase.js). Cada página que lo usa incluye un pequeño script en línea que conecta el botón **Salir** con `supabase.auth.signOut()`.
- [guard.js](assets/js/guard.js) redirige a login cuando no hay sesión. Lo incluyen todas las páginas internas (todas salvo login, registro y cambio de contraseña).
- **Recuperar contraseña**: en el login, *¿Olvidaste tu contraseña?* toma el correo escrito y llama a `resetPasswordForEmail`. El enlace del correo abre [reset-password.html](public/reset-password.html), que muestra el formulario solo si el enlace trae una sesión válida, cambia la contraseña con `updateUser`, cierra la sesión y vuelve al login. La URL debe estar permitida en Supabase (ver [Puesta en marcha](#2-puesta-en-marcha)).

Menú: Inicio · Cotizaciones (Nueva / Historial) · Camiones (Listado / Tipos) · Servicios (Categorías / Listado / Precios) · Clientes · Direcciones.

## 5. Catálogos

Las pantallas de catálogo siguen el mismo patrón:

- Un formulario superior sirve para dar de alta y para editar. **Editar** carga el registro en el formulario y hace scroll hasta él; **Cancelar** lo limpia.
- Al cargar, se trae la tabla completa a una caché en memoria. El filtro *Todos / Activos / Inactivos* se aplica en el cliente y la tabla se pinta con DataTables (búsqueda, paginación, modo responsive, textos en español).
- **No hay borrado físico.** `estado = 1` es activo y `estado = 2` es inactivo. Desactivar pide confirmación; activar no. Los registros inactivos no se ofrecen en cotizaciones ni en precios.
- Los mensajes usan SweetAlert2. El error `23505` de Postgres (violación de unicidad) se traduce a un mensaje entendible.

| Pantalla | Tabla | Campos | Reglas propias |
|---|---|---|---|
| Tipos de camión | `tipos_camion` | tipo, descripción | Aviso no bloqueante si ya existe un tipo activo con el mismo nombre. El tipo con **id 5** es el de *servicio general* (ver §7). |
| Camiones | `camiones` | nombre, tipo | Solo se ofrecen tipos activos. Aviso no bloqueante por nombre duplicado. Filtro adicional por tipo. |
| Categorías | `categorias` | código, nombre, descripción | Código alfanumérico de hasta 10 caracteres, guardado en mayúsculas y único entre activas. |
| Servicios | `servicios` | nombre, código, categoría (opcional), descripción | Código en mayúsculas, único entre activos. Filtro por categoría. Carga masiva por Excel. |
| Clientes | `clientes` | DNI, nombre legal, nombre comercial, RTN, dirección, teléfono, email | El DNI es la clave: obligatorio, único y no editable al modificar. |
| Direcciones | `direcciones` | dirección | También se crean solas cuando una cotización usa una dirección nueva. |

### Carga masiva de servicios

En [servicios.js](assets/js/servicios.js), el botón *Carga masiva por plantilla* abre un modal con dos acciones:

1. **Descargar plantilla** (`plantilla_servicios.xlsx`). Trae una hoja *Info* con instrucciones y la lista de categorías activas, y una hoja *Servicios* con las columnas `Servicio | Código | Código de categoría | Descripción`.
2. **Procesar archivo.** Cada fila se busca por nombre de servicio (sin distinguir mayúsculas ni espacios en los extremos):
   - si el servicio existe, se actualizan su código, categoría y descripción;
   - si no existe, se crea;
   - las filas sin nombre se omiten, y si un nombre se repite en el archivo solo cuenta la primera aparición;
   - un código de categoría desconocido deja el servicio sin categoría y genera una advertencia.

   Al final se muestra un resumen con los registros nuevos, actualizados, omitidos, las advertencias y los errores.

## 6. Precios por servicio

Pantalla [precio_servicio.html](public/precio_servicio.html) / [precio_servicio.js](assets/js/precio_servicio.js). Los precios son **por combinación camión + servicio** y tienen fechas de vigencia.

**Asignar un precio**

1. Elegir un camión. Se listan sus precios, con filtro por estado.
2. Elegir un servicio. El código se **sugiere** con el formato `<código servicio>-<código categoría>-<id camión con 2 dígitos>`, por ejemplo `ACT3-COR-05`. La sugerencia no reemplaza un código que el usuario ya haya escrito.
3. Ingresar precio, fecha de inicio y fecha de fin (la de inicio no puede ser posterior a la de fin). Al guardar se inserta con `estado = 1`.

**Reglas**

- Un mismo camión + servicio puede tener **varios precios activos siempre que sus rangos de fechas no se solapen**, por ejemplo el actual y uno programado para el año siguiente. El guardado rechaza un rango que se cruce con otro precio activo del mismo par.
- El código del precio debe ser único entre los precios activos. Un precio futuro del mismo servicio necesita por eso un código distinto al del precio actual, salvo que se cambie esa restricción en la base.
- **Modificar** copia el precio al formulario y **desactiva el original en ese momento**, para liberar su código. Al guardar se crea un precio nuevo.
- Las cotizaciones solo ven precios con `estado = 1` y `fecha_inicio ≤ hoy ≤ fecha_fin`, donde "hoy" es la fecha local del navegador. Un precio vencido no se desactiva: simplemente deja de aparecer.

**Carga masiva por camión** (requiere un camión seleccionado)

- **Descargar plantilla** (`plantilla_precios_<camión>.xlsx`): hoja *Info* con el camión y la fecha de generación, y hoja *Precios* con `ID Servicio | Servicio | Código | Precio | Fecha Inicio | Fecha Fin`. Incluye todos los servicios activos, con los precios ya rellenados. Si un servicio tiene varios precios activos, se usa el vigente hoy o, si ninguno lo está, el de inicio más reciente.
- **Procesar archivo.** Las filas sin precio se omiten. Cada fila necesita ID de servicio, un precio ≥ 0, código y fechas válidas. Las fechas pueden venir como fecha de Excel, número serial, `YYYY-MM-DD`, `DD/MM/YYYY` o `DD-MM-YYYY`. Según los precios activos que tenga ese camión + servicio:
  - ninguno: se **inserta** un precio nuevo;
  - uno: se **actualiza** ese precio;
  - varios: se actualiza el único cuyo rango se solape con las fechas de la fila; si no hay exactamente uno, la fila se omite con un error.

## 7. Cotizaciones

Pantalla [cotizaciones.html](public/cotizaciones.html) / [cotizaciones.js](assets/js/cotizaciones.js), el módulo central.

- `cotizaciones.html` abre una cotización nueva.
- `cotizaciones.html?id=<id>&modo=editar` carga una existente. Solo es editable en estado **Parcial (7)**; si está **Anulada (6)**, todos los controles quedan deshabilitados.

### Armado

**Cliente.** Hay dos maneras de indicarlo:

- elegir un cliente activo, lo que rellena nombre, dirección, DNI y RTN;
- pulsar **Cliente manual** y escribir los datos.

El selector de dirección acepta valores nuevos.

**Fecha.** Por defecto es la fecha local de hoy y se puede cambiar. La fecha elegida es la que se guarda y la que sale en el PDF. Si se borra el campo, vuelve al valor anterior.

**Camiones.** Se elige un camión y se pulsa **Agregar camión**. Cada camión aparece en su propia tarjeta, con nombre editable (es el que sale en el PDF) y botón **+ Agregar servicio**. Se puede agregar el mismo modelo más de una vez.

**Servicios de un camión.** El desplegable solo muestra los servicios con precio vigente hoy para ese camión, sin repetir los que ya estén en la misma tarjeta. Al elegir uno se rellenan código, descripción y precio unitario. Descripción, cantidad y precio se pueden ajustar a mano.

**Camión de servicio general (tipo 5).** Un camión cuyo `tipos_camion.id_tipo = 5` es **exclusivo**: no puede convivir con otros camiones en la misma cotización. Sus líneas no usan el catálogo de servicios: se guardan con `id_servicio = 0`, el código fijo `ACT21-COR-VARIOS` y descripción, cantidad y precio libres.

**Porcentaje de servicio.** Es una sección especial, una por cotización, con una sola línea que funciona en uno de dos modos:

- *Porcentaje* (`id_servicio = 100`): un porcentaje entero sobre el subtotal de las líneas normales;
- *Cantidad* (`id_servicio = 101`): un monto fijo que se suma al subtotal.

El botón *Eliminar* de la línea y el de *Eliminar sección* quitan la sección completa. Al guardar, sus líneas también se borran de la base.

**Cambiar camión.** Solo aparece al editar una cotización parcial. Vacía todos los camiones y sus líneas.

**Límite de 12 líneas por cotización.** Cuenta cada camión (su encabezado en el PDF), cada servicio y la línea de porcentaje. El límite coincide con las 12 filas por página del PDF.

### Cálculo de totales

Lo hace `recalcularTotales()`. Todos los montos se redondean a 2 decimales.

```
total_linea   = cantidad × precio_unitario                 (líneas normales y de tipo 5)
base          = Σ total_linea de líneas normales y de tipo 5 (incluye las líneas NULL con montos)
porcentaje    = base × pct / 100                          (id 100; precio_unitario guarda la base)
monto fijo    = monto ingresado                           (id 101)
subtotal      = base + porcentaje / monto fijo
ISV           = subtotal × 0.15
total         = subtotal + ISV
```

### Guardar parcial

`guardarParcial()` hace lo siguiente, en orden:

1. **Cliente.** Si hay DNI y ese cliente no existe, lo crea (`asegurarClienteParcial`).
2. **Dirección.** Si es nueva, la agrega al catálogo `direcciones` (`asegurarDireccion`).
3. **Cabecera.** Inserta (la primera vez, con `id_estado = 7`) o actualiza `cotizaciones`. El nombre del cliente y la dirección se guardan como **texto copiado**, además de `id_cliente`.
4. **Detalle.** `guardarDetallePorCamiones()` sincroniza contra lo que hay en la base:
   - borra los camiones que ya no están en pantalla, junto con su detalle;
   - por cada camión, inserta o actualiza su fila en `cotizacion_camiones`, y luego borra, actualiza o inserta sus filas de `cotizacion_detalle`;
   - para compatibilidad hacia atrás, mantiene en cada camión una *línea-camión* en `cotizacion_detalle` (`id_servicio = NULL` y montos en cero), que deja fuera del borrado de líneas;
   - sincroniza las líneas 100/101, guardadas en `cotizacion_detalle` con `id_cotizacion_camion = NULL`; si la sección se quitó, las borra.

Cada operación revisa el error que devuelve Supabase. Ante el primer fallo, el guardado se detiene, muestra *"No se pudo guardar la cotización"* con el código y el mensaje del error, y `guardarParcial()` devuelve `false`.

Si al guardar la dirección ya existe en el catálogo con otras mayúsculas, el índice único `direcciones_lower_idx` sobre `lower(direccion)` rechaza la inserción (23505). `asegurarDireccion` ignora ese error y el guardado continúa.

Los guardados se encadenan: uno espera a que termine el anterior. Antes, dos guardados a la vez (doble clic, o *Guardar* y luego *Emitir*) insertaban dos veces el mismo camión nuevo y duplicaban sus líneas.

### Generar cotización (emitir)

1. Comprueba que la cotización esté en estado 7 y dentro del límite de líneas.
2. Si el cliente es manual, exige nombre y DNI, verifica que el DNI no exista y crea el cliente.
3. Guarda (igual que *Guardar parcial*). **Si el guardado falla, la cotización no se emite** y sigue en estado Parcial.
4. Pasa la cotización a **`id_estado = 5` (Emitida)**, descarga el PDF y redirige al historial.

### PDF

Se genera con jsPDF + autoTable, en tamaño carta, y se descarga como `Cotizacion_<id>.pdf`. Contenido:

- Logo centrado y los datos de la empresa (tabla `datos`, `id = 1`).
- Un recuadro con cliente, RTN, dirección y fecha.
- El título **COTIZACIÓN #CT-000123**: el id con prefijo `CT-` y relleno a 6 dígitos.
- Una tabla `Código | Descripción | Cant. | Valor C/U | Valor Total`. Cada camión aparece como fila en negrita centrada seguida de sus servicios; la línea de porcentaje muestra solo su total.
- Subtotal, 15 % ISV y total; el total en letras (*"Son: … L xx/100"*) y la imagen de la firma.

### Ciclo de vida

```mermaid
stateDiagram-v2
    state "Parcial (7)" as P
    state "Emitida (5)" as E
    state "Aprobada (8)" as A
    state "Anulada (6)" as N
    [*] --> P: Guardar parcial
    P --> P: Guardar parcial
    P --> E: Generar cotización (+PDF)
    P --> N: Anular
    E --> A: Aprobar
    E --> N: Anular
```

| Acción | Desde estado | Dónde |
|---|---|---|
| Editar | Parcial | Historial; dashboard (últimas parciales) |
| Generar cotización | Parcial | Pantalla de cotización |
| Aprobar | Emitida | Historial; dashboard (últimas emitidas) |
| Anular | Parcial o Emitida | Pantalla de cotización (parcial ya guardada); historial (emitidas); dashboard (ambas tablas) |
| PDF | Emitida o Aprobada | Historial |
| Ver detalle | Cualquiera | Historial; dashboard |

Aprobar y anular piden confirmación y son definitivos.

## 8. Historial y dashboard

### Historial ([cotizaciones_historial.js](assets/js/cotizaciones_historial.js))

- Lista todas las cotizaciones, de la fecha más reciente a la más antigua, en una DataTable con el código `CT-xxxxxx`, cliente, fecha, estado y total.
- Se puede filtrar por estado con botones o con el parámetro `?estado=N`, que usan los enlaces de los KPIs del dashboard.
- **Ver** abre un modal con el detalle agrupado por camión. **PDF** reconstruye la cotización desde la base de datos y vuelve a generar el documento.
- Lee cotizaciones del formato anterior, con un solo camión y sin `cotizacion_camiones`, tanto para ver como para el PDF.

### Dashboard ([dashboard.js](assets/js/dashboard.js))

- **KPIs**: cantidad de cotizaciones emitidas, aprobadas, parciales y anuladas, con la variación del mes actual frente al anterior según `fecha_cotizacion`. Subir es verde en emitidas y aprobadas, rojo en anuladas y neutro en parciales. Cada KPI enlaza al historial filtrado por ese estado.
- **Últimas 5 emitidas** (Ver / Aprobar / Anular) y **últimas 5 parciales** (Ver / Editar / Anular).
- **Gráfico mensual** (Chart.js), con dos modos: cantidad de cotizaciones o ingresos. Los ingresos suman solo las cotizaciones aprobadas.
- **Actividad reciente**: las 8 últimas cotizaciones según `fecha_actualizacion`.
- **Descargar catálogo de precios** (`catalogo_precios_<fecha>.xlsx`): una hoja por camión activo con todos los servicios activos, su categoría, el código y el precio (`-` si no tiene). Con varios precios activos se muestra el vigente hoy, igual que en la plantilla de precios.

## 9. Modelo de datos

El esquema no está versionado en el repositorio. Esta sección se reconstruyó a partir del DDL parcial que había antes en este README y de las consultas del código. Lo marcado con **\*** solo se deduce del código, así que conviene confirmarlo en Supabase (por ejemplo con `supabase db dump --schema-only`) y versionarlo.

```mermaid
erDiagram
    tipos_camion ||--o{ camiones : id_tipo
    categorias ||--o{ servicios : id_categoria
    camiones ||--o{ precios_servicio : id_camion
    servicios ||--o{ precios_servicio : id_servicio
    clientes ||--o{ cotizaciones : id_cliente
    estados ||--o{ cotizaciones : id_estado
    cotizaciones ||--o{ cotizacion_camiones : id_cotizacion
    camiones ||--o{ cotizacion_camiones : id_camion
    cotizaciones ||--o{ cotizacion_detalle : id_cotizacion
    cotizacion_camiones ||--o{ cotizacion_detalle : id_cotizacion_camion
```

| Tabla | Columnas | Notas |
|---|---|---|
| `tipos_camion` | `id_tipo`, `tipo`, `descripcion`, `estado` (def. 1) | `id_tipo = 5` = servicio general |
| `camiones` | `id_camion`, `id_tipo` → tipos_camion, `camion`, `estado` (def. 1) | |
| `categorias`\* | `id_categoria`, `codigo`, `nombre`, `descripcion`, `estado` | `codigo` único entre activas |
| `servicios` | `id_servicio`, `servicio`, `codigo`\*, `id_categoria`\* → categorias, `descripcion`, `estado` (def. 1) | `codigo` único entre activos |
| `precios_servicio` | `id_precio`, `id_camion` → camiones, `id_servicio` → servicios, `codigo`\*, `precio` (real), `fecha_inicio`, `fecha_fin`, `estado` | `codigo` único entre activos |
| `clientes`\* | `dni` (PK, texto), `nombre_legal`, `nombre_comercial`, `rtn`, `direccion`, `telefono`, `email`, `estado` | |
| `direcciones` | `id`, `direccion`, `estado` | índice único sobre `lower(direccion)` |
| `datos` | `id`, `nombre`, `direccion`, `correo`, `telefono`, `rtn` | el PDF usa `id = 1` |
| `estados` | `id_estado`, `tipo`, `nombre` | cotizaciones: 5 Emitida, 6 Anulada, 7 Parcial, 8 Aprobada |
| `cotizaciones` | `id_cotizacion`, `fecha_creacion` (def. now()), `fecha_cotizacion`, `fecha_actualizacion`\*, `id_estado` → estados, `id_cliente` → clientes.dni, `cliente`, `direccion`, `id_direccion` → direcciones (la app no lo llena), `subtotal`, `isv`, `total` (real), `id_camion`\*, `camion`\* | `id_camion` y `camion` son del formato anterior (un camión por cotización) |
| `cotizacion_camiones` | `id`, `id_cotizacion` → cotizaciones, `id_camion` → camiones, `camion` (nombre mostrado), `orden` | una fila por camión agregado |
| `cotizacion_detalle`\* | `id`, `id_cotizacion`, `id_cotizacion_camion` → cotizacion_camiones, `id_servicio` → servicios, `codigo`, `descripcion_servicio`, `cantidad` (bigint), `precio_unitario`, `total_linea` | ver valores especiales abajo |

**Valores especiales de `cotizacion_detalle.id_servicio`**

| Valor | Significado | `id_cotizacion_camion` |
|---|---|---|
| `NULL`, montos en cero | Línea-camión de compatibilidad (no se muestra en pantalla) | id del camión |
| `NULL`, con montos | Servicio escrito a mano, sin elegir uno del catálogo; cuenta como línea normal | id del camión |
| `0` | Línea libre de un camión tipo 5 | id del camión |
| `100` | Porcentaje de servicio (`cantidad` = %, `precio_unitario` = base) | `NULL` |
| `101` | Monto fijo de servicio (`cantidad` = 1, `precio_unitario` = `total_linea` = monto) | `NULL` |
| otro | Servicio del catálogo | id del camión |

**Líneas `NULL`.** Una línea de servicio nueva empieza con `id_servicio = NULL`. Si se llena a mano sin elegir un servicio del catálogo, se guarda así, con sus montos. Solo es línea-camión si cantidad, precio y total están en cero (`esLineaCamion` en [utils.js](assets/js/utils.js)). Hasta el 2026-12-18, la aplicación trataba toda línea `NULL` como línea-camión: no la mostraba ni la sumaba, y al volver a guardar la cotización la borraba y recalculaba el subtotal sin ella. Ese día había 94 líneas `NULL` con montos en 35 cotizaciones (ids 17 a 113, creadas del 2026-02-13 al 2026-06-30), y el subtotal guardado de esas cotizaciones las incluye. También había 45 camiones con más de una línea `NULL`. Las líneas que se borraron al reeditar una cotización no se pueden recuperar desde la base.

**Línea 101.** `cantidad` es `bigint` y no admite centavos, así que el monto se guarda en `precio_unitario` y `total_linea`. Las líneas guardadas antes tienen `cantidad` = monto, así que el monto se lee siempre de `total_linea`.

`cotizacion_detalle.id_servicio` tiene una FK hacia `servicios` (`cotizacion_detalle_id_servicio_fkey`). Por eso los ids reservados existen en `servicios`: 0 (*Camión*, estado 2), 100 y 101 (*Porcentaje de servicio*, estado 5). La secuencia de `servicios` iba en 169 el 2026-12-18, así que un servicio nuevo no choca con ellos.

Los índices de `cotizacion_camiones` están en [MIGRACION_MULTIPLES_CAMIONES.md](MIGRACION_MULTIPLES_CAMIONES.md). Ese documento también propone la restricción de orden único `uk_cotcamion_cot_ord`, pero no está aplicada en la base (2026-12-18): hay cotizaciones con el mismo `orden` repetido.

## 10. Dependencias externas

Todas se cargan por CDN; no hay `package.json`.

| Librería | Versión | Uso |
|---|---|---|
| @supabase/supabase-js | sin fijar (`+esm`) | Auth y acceso a datos |
| Bootstrap / Bootstrap Icons | 5.3.3 CSS, 5.3.2 JS / 1.11.3 | Maquetación, modales, menús |
| jQuery + DataTables + Responsive | 3.7.1 / 1.13.8 / 2.5.0 | Tablas de listados |
| Choices.js | sin fijar | Selectores con búsqueda |
| SweetAlert2 | 11 | Confirmaciones y avisos |
| jsPDF + jspdf-autotable | 2.5.1 / 3.5.28–3.5.29 | PDF de cotización |
| SheetJS (xlsx) | 0.18.5 | Plantillas y catálogo Excel |
| Chart.js | sin fijar | Gráfico del dashboard |
| Google Fonts (Inter) | — | Tipografía |

## 11. Limitaciones conocidas

Estos puntos salen del análisis del código y siguen pendientes.

### Funcionales

1. **"Modificar" desactiva el precio original apenas se carga en el formulario** ([precio_servicio.js:575](assets/js/precio_servicio.js#L575)). Si no se guarda el nuevo, el servicio se queda sin precio activo para ese camión.
2. **No se pueden editar cotizaciones del formato anterior** (sin filas en `cotizacion_camiones`). Esa rama llama a `actualizarTabla()`, que busca `#tablaLineas`, una tabla que ya no existe en el HTML ([cotizaciones.js:844](assets/js/cotizaciones.js#L844)). Además, `recalcularTotales()` ignora `cotizacion.lineas`. Ver esas cotizaciones y generar su PDF sí funciona.
3. **Al editar, el cliente se identifica por nombre.** Se compara `nombre_legal` con el texto `cotizaciones.cliente` en lugar de usar `id_cliente` ([cotizaciones.js:57](assets/js/cotizaciones.js#L57)), lo que falla si el cliente cambió de nombre o hay dos clientes con el mismo.
4. **El PDF del historial falla si la cotización no tiene `id_cliente`**, porque accede a `cab.clientes.rtn` cuando `clientes` es `null` ([cotizaciones_historial.js:397](assets/js/cotizaciones_historial.js#L397)).
5. **El total en letras solo funciona por debajo de 1 000 000.** `numeroALetras` no contempla montos mayores.
6. **El guardado no es transaccional.** Los errores ya se detectan y detienen el guardado, pero las peticiones que se completaron antes del fallo no se deshacen. Una función RPC en Postgres haría el guardado atómico.

### Seguridad y autenticación

- **`guard.js` redirige sin bloquear la carga.** El resto de los módulos de la página arrancan en paralelo, así que sin sesión pueden lanzar consultas (o mostrar un error) antes de la redirección. La protección real de los datos sigue dependiendo de RLS.
- **`register.html` no está enlazado, pero sigue accesible.** Si los registros están habilitados en Supabase, cualquiera puede crear una cuenta.
- **Riesgo de XSS almacenado.** Nombres y descripciones se insertan en `innerHTML` sin escapar, así que un dato malicioso se ejecutaría en el navegador de otros usuarios. Además, las comillas rompen los atributos `data-*`.

### Mantenibilidad

- **Hay lógica duplicada.** `verDetalle`, `aprobarCotizacion` y `anularCotizacion` están repetidas en `dashboard.js` y `cotizaciones_historial.js`. `generarPDF`, `numeroALetras` y `generarCodigo` están repetidas en `cotizaciones.js` y `cotizaciones_historial.js`, y ya divergen: la versión del historial tiene comentado el `addPage` ([cotizaciones_historial.js:730-733](assets/js/cotizaciones_historial.js#L730-L733)).
- **Hay constantes "mágicas" repartidas por el código**: los estados 5 a 8, el tipo de camión 5, los `id_servicio` 0, 100 y 101, la tasa de ISV 0.15 y el límite de 12 líneas.
- **`redondeoBancario` no hace redondeo bancario**: es `Math.round(x * 100) / 100`.
- **Los montos se guardan como `real`** (float4, unos 7 dígitos significativos). `numeric(12,2)` evitaría errores de precisión.
- **Varias dependencias no tienen versión fijada** (supabase-js, Chart.js y Choices.js), y no hay esquema SQL versionado, pruebas ni build.
