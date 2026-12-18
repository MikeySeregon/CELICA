import { supabase } from './supabase.js';
import { fechaLocalISO, esLineaCamion } from './utils.js';

const fmtMoneda = new Intl.NumberFormat('es-HN', { style: 'currency', currency: 'HNL' });
const { jsPDF } = window.jspdf; // ya lo hacías correctamente en generarPDF()

// Datos de ejemplo (puedes reemplazar con consultas reales)
let clientes = [];
let camiones = [];
let servicios = [];
let preciosServicios = [];
let direcciones = [];
let choiceDireccion = null;
let preciosPorCamion = {}; // cache precios por id_camion

const params = new URLSearchParams(window.location.search);
const idCotizacion = params.get('id');
const modo = params.get('modo');

// Cotización inicial
let cotizacion = {
	id_cotizacion: null,
	fecha: fechaLocalISO(),
	estado: 7, // Parcial
	id_camion: null,
	camion: '',
	cliente: { id_cliente: null, nombre: '', direccion: '', dni: null, rtn: null, es_nuevo: false },
	lineas: [], // kept for backward compatibility (legacy single-cam usage)
	camiones: [], // nuevo: lista de camiones con sus lineas
	totales: { subtotal: 0, isv: 0, total: 0 }
};

async function cargarCotizacionExistente(id){
	const { data: cab, error } = await supabase
		.from('cotizaciones')
		.select('*')
		.eq('id_cotizacion', id)
		.single();

	if (error) throw error;

	cotizacion.id_cotizacion = cab.id_cotizacion;
	cotizacion.fecha = cab.fecha_cotizacion;
	cotizacion.estado = Number(cab.id_estado);
	cotizacion.id_camion = cab.id_camion;
	cotizacion.camion = cab.camion || '';

	document.getElementById('fechaCotizacion').value = cab.fecha_cotizacion;

	// Solo cargar precios si tenemos un id_camion válido
	if (cab.id_camion) {
		await cargarPreciosCamion(cab.id_camion);
	}

	/*cotizacion.lineas = [];*/

	const clienteBD = clientes.find(c => c.nombre_legal === cab.cliente);

	if (clienteBD) {
		choiceCliente.setChoiceByValue(String(clienteBD.dni));

		cotizacion.cliente = {
			id_cliente: clienteBD.dni,
			nombre: clienteBD.nombre_legal,
			direccion: cab.direccion,
			dni: clienteBD.dni,
			rtn: clienteBD.rtn,
			es_nuevo: false
		};

		document.getElementById('inputDNI').value = clienteBD.dni;
		document.getElementById('inputRTN').value = clienteBD.rtn;
	} else {
		// Cliente manual
		cotizacion.cliente = {
			id_cliente: null,
			nombre: cab.cliente,
			direccion: cotizacion.cliente.direccion,
			dni: '',
			rtn: '',
			es_nuevo: true
		};
	}

	// intentar cargar camiones asociados a la cotización
	const { data: camRows } = await supabase
		.from('cotizacion_camiones')
		.select('*')
		.eq('id_cotizacion', id)
		.order('orden', { ascending: true });

	if (camRows && camRows.length) {
		cotizacion.camiones = [];
		for (const cr of camRows) {
			const camObj = {
				id: cr.id,
				id_camion: cr.id_camion,
				camion: cr.camion,
				orden: cr.orden,
				lineas: []
			};

			const { data: detalles = [] } = await supabase
				.from('cotizacion_detalle')
				.select('*')
				.eq('id_cotizacion_camion', cr.id);

			camObj.lineas = (detalles || []).map(d => ({
				id_linea: crypto.randomUUID(),
				id: d.id,
				id_servicio: d.id_servicio,
				descripcion: d.descripcion_servicio,
				codigo: d.codigo,
				precio_unitario: d.precio_unitario,
				cantidad: cantidadEnPantalla(d),
				total_linea: d.total_linea,
				es_camion: esLineaCamion(d),
				es_tipo5: d.id_servicio === 0, // Línea especial de tipo 5
				es_serv_porcentaje: d.id_servicio === 100 || d.id_servicio === 101,
				modo: d.id_servicio === 100 ? 'porcentaje' : (d.id_servicio === 101 ? 'cantidad' : null)
			}));

			// Marcar si este camión es la sección especial (id_camion === 0 es la sección especial)
			if (cr.id_camion === 0) {
				camObj.es_serv_porcentaje = true;
			}

			// Nota: Ya no se crea la línea de camión en el frontend,
			// se mantiene en BD para retrocompatibilidad pero no se renderiza

			cotizacion.camiones.push(camObj);
			
			// Cargar precios para este camión
			await cargarPreciosCamion(cr.id_camion);
		}

		// compatibilidad: setear primer camión como seleccionado global
		if (cotizacion.camiones.length) {
			cotizacion.id_camion = cotizacion.camiones[0].id_camion;
			cotizacion.camion = cotizacion.camiones[0].camion;
		}

		// cargar líneas especiales (sin id_cotizacion_camion)
		const { data: especialesBD = [] } = await supabase
			.from('cotizacion_detalle')
			.select('*')
			.eq('id_cotizacion', id)
			.is('id_cotizacion_camion', null)
			.in('id_servicio', [100, 101]);

		if (especialesBD && especialesBD.length > 0) {
			// si existe sección especial, cargar sus líneas
			let especialSection = cotizacion.camiones.find(c => c.es_serv_porcentaje);
			if (!especialSection) {
				// crear sección especial si no existe
				especialSection = {
					id: null,
					id_camion: 0,
					camion: 'Porcentaje de servicio',
					orden: null,
					es_serv_porcentaje: true,
					lineas: []
				};
				cotizacion.camiones.push(especialSection);
			}

			especialSection.lineas = especialesBD.map(d => ({
				id_linea: crypto.randomUUID(),
				id: d.id,
				id_servicio: d.id_servicio,
				descripcion: d.descripcion_servicio,
				precio_unitario: d.precio_unitario,
				cantidad: cantidadEnPantalla(d),
				total_linea: d.total_linea,
				es_camion: false,
				es_serv_porcentaje: true,
				modo: d.id_servicio === 100 ? 'porcentaje' : 'cantidad'
			}));
		}

	} else {
		// fallback: cargar detalle antiguo (compatibilidad)
		const { data: det } = await supabase
			.from('cotizacion_detalle')
			.select('*')
			.eq('id_cotizacion', id)
			.not('id_servicio', 'is', null);

		cotizacion.lineas = (det || []).map(d => ({
			id_linea: crypto.randomUUID(),
			id: d.id,
			id_servicio: d.id_servicio,
			descripcion: d.descripcion_servicio,
			codigo: d.codigo,
			precio_unitario: d.precio_unitario,
			cantidad: d.cantidad,
			total_linea: d.total_linea,
			es_camion: d.id_servicio === null,
			es_tipo5: d.id_servicio === 0 // Línea especial de tipo 5
		}));

		// Nota: Ya no se crea la línea de camión en el frontend,
		// se mantiene en BD para retrocompatibilidad pero no se renderiza
	}
	
	recalcularTotales();
	
	// Si hay camiones cargados, usar renderCamionesUI; si no, usar actualizarTabla (legacy)
	if (cotizacion.camiones && cotizacion.camiones.length) {
		renderCamionesUI();
	} else {
		actualizarTabla();
	}
	
	if (cotizacion.estado === 6) {
		document.querySelectorAll('button, input, select')
			.forEach(el => el.disabled = true);
	}
}

// Choices.js
let choiceCliente = new Choices('#selectCliente', {searchEnabled:true, removeItemButton:true, itemSelectText: ''});
let choiceCamion = new Choices('#selectCamion', {searchEnabled:true, itemSelectText: ''});

function initDropdowns() {
	choiceCliente.setChoices(clientes.map(c => ({ value: c.dni, label: c.nombre_legal })), 'value', 'label', false);
	choiceCamion.setChoices(camiones.map(c => ({ value: c.id_camion, label: c.camion })), 'value', 'label', false);
}

async function initDropdownsEditar() {
	// Inicializar clientes
	choiceCliente.setChoices(
		clientes.map(c => ({ value: c.dni, label: c.nombre_legal })),
		'value',
		'label',
		false
	);

	// Seleccionar cliente de la cotización
	if (cotizacion.cliente && cotizacion.cliente.dni) {
		choiceCliente.setChoiceByValue(String(cotizacion.cliente.dni));
		document.getElementById('inputClienteNombre').value = cotizacion.cliente.nombre;
		choiceDireccion.setChoiceByValue(cotizacion.cliente.direccion);
		document.getElementById('inputDNI').value = cotizacion.cliente.dni;
		document.getElementById('inputRTN').value = cotizacion.cliente.rtn;
	}

	// Inicializar camiones
	let opcionesCamiones = camiones.map(c => ({ value: c.id_camion, label: c.camion }));

	if (cotizacion.id_camion && !camiones.some(c => c.id_camion === cotizacion.id_camion)) {
		opcionesCamiones.push({
			value: cotizacion.id_camion,
			label: `Camión ${cotizacion.id_camion} (inactivo)`
		});
	}

	if (choiceCamion) choiceCamion.destroy();

	const selectCamionElem = document.getElementById('selectCamion');
	selectCamionElem.innerHTML = '';
	opcionesCamiones.forEach(op => {
		const option = document.createElement('option');
		option.value = op.value;
		option.text = op.label;
		selectCamionElem.add(option);
	});
	selectCamionElem.disabled = !esEditable();

	choiceCamion = new Choices(selectCamionElem, { searchEnabled: true, itemSelectText: '' });

	if (cotizacion.id_camion) {
		choiceCamion.setChoiceByValue(String(cotizacion.id_camion));

		if (esEditable()) {
			// Cotización aún Parcial: el selector se deja activo para poder
			// agregar camiones de otro tipo con "Agregar camión".
			// "Cambiar camión" sigue disponible para reiniciar todo si se prefiere.
			document.getElementById('btnCambiarCamion').style.display = 'inline-block';
		} else {
			// Cotización ya no editable (emitida/anulada): selector bloqueado
			choiceCamion.disable();
		}
	}
}

// ---------------- Eventos ----------------
document.addEventListener('DOMContentLoaded', async () => {
	document.getElementById('fechaCotizacion').value = cotizacion.fecha;

	await cargarDatos();
	/*initDropdowns();*/
	initDropdownDirecciones();
	if (modo === 'editar' && idCotizacion) {
		await cargarCotizacionExistente(idCotizacion);
		await initDropdownsEditar();
		await initDropdownDirecciones(cotizacion.cliente.direccion || '');
	} else {
		initDropdowns(); // modo nuevo
	}

	// render inicial (al inicio puede no haber camiones)
	renderCamionesUI();

	// botón global (legacy) informa al usuario que use el botón dentro de cada camión
	/*document.getElementById('btnAgregarLinea').addEventListener('click', function(){
		alert('Use el botón "+ Agregar servicio" dentro de la tarjeta del camión correspondiente.');
	});*/

	// botón para agregar camión
	document.getElementById('btnAgregarCamion').addEventListener('click', agregarCamionSeleccionado);
	document.getElementById('btnCambiarCamion').addEventListener('click', cambiarCamion);
	document.getElementById('btnAgregarPorcentajeServicio')?.addEventListener('click', agregarServicioPorcentaje);
	document.getElementById('btnClienteManual').addEventListener('click', clienteManual);
	document.getElementById('btnGuardar').addEventListener('click', () => guardarParcial(cotizacion));
	document.getElementById('btnEmitir').addEventListener('click', () => emitirCotizacion(cotizacion));
	document.getElementById('btnAnular').addEventListener('click', anularCotizacion);
	document.getElementById('selectCamion').addEventListener('change', seleccionarCamion);
	document.getElementById('selectCliente').addEventListener('change', seleccionarCliente);
	document.getElementById('fechaCotizacion').addEventListener('change', cambiarFecha);
});

// ---------------- Funciones ----------------
async function cargarDatos() {
	const hoy = fechaLocalISO();

	const [{ data: c }, { data: cam }, { data: s }, { data: p }, { data: d }, { data: tipos }] = await Promise.all([
		supabase.from('clientes').select('*').eq('estado', 1),
		supabase.from('camiones').select('*, tipos_camion(id_tipo, tipo)').eq('estado', 1),
		supabase.from('servicios').select('*').eq('estado', 1),
		supabase.from('precios_servicio')
			.select('*')
			.eq('estado', 1)
			.lte('fecha_inicio', hoy)
			.gte('fecha_fin', hoy),
		supabase.from('direcciones').select('*').eq('estado', 1),
		supabase.from('tipos_camion').select('*').eq('estado', 1)
	]);

	clientes = c || [];
	camiones = cam || [];
	servicios = s || [];
	preciosServicios = p || [];
	direcciones = d || [];
}

async function cargarPreciosCamion(id_camion) {
	const hoy = fechaLocalISO();

	const { data, error } = await supabase
		.from('precios_servicio')
		.select('*')
		.eq('id_camion', id_camion)
		.eq('estado', 1)
		.lte('fecha_inicio', hoy)
		.gte('fecha_fin', hoy);

	preciosPorCamion[id_camion] = error ? [] : data || [];

	// mantener compatibilidad con variables previas cuando corresponda
	if (!preciosServicios || preciosServicios.length === 0) {
		preciosServicios = preciosPorCamion[id_camion];
	}

	return preciosPorCamion[id_camion];
}

function obtenerPrecioServicio(id_camion, id_servicio) {

	const precios = preciosPorCamion[id_camion] || preciosServicios || [];
	const p = precios.find(x => x.id_servicio === id_servicio && (x.id_camion === undefined || x.id_camion === id_camion));
	return p ? p.precio : 0;
}

function obtenerServiciosDisponibles(id_camion, id_linea) {
	if (!id_camion) return [];

	// Preferir precios específicos del camión; fallback a precios globales
	const precios = preciosPorCamion[id_camion] || preciosServicios || [];

	return precios
		.map(p => {
			const s = servicios.find(x => x.id_servicio === p.id_servicio);
			return s ? { ...s, precio: p.precio, codigo: p.codigo } : null;
		})
		.filter(Boolean)
		.filter(s => {
			// Buscar el camión (instancia) que contiene la línea actual
			const camContenedor = cotizacion.camiones.find(cam => (cam.lineas || []).some(l => l.id_linea === id_linea));

			if (camContenedor) {
				// Evitar duplicados solo dentro de ese mismo camión (instancia)
				return !(camContenedor.lineas || []).some(l => l.id_servicio === s.id_servicio && l.id_linea !== id_linea);
			}

			// Si no se encuentra la línea dentro de camiones (caso legacy), mantener comportamiento previo:
			// evitar duplicados dentro de camiones del mismo modelo (id_camion)
			return !cotizacion.camiones.some(cam => cam.id_camion === id_camion && (cam.lineas || []).some(l => l.id_servicio === s.id_servicio && l.id_linea !== id_linea));
		});
}

async function seleccionarCamion(e) {
	if (modo === 'editar' && !esEditable())
	{
		e.target.value = cotizacion.id_camion;
		return;
	}
	const id = parseInt(e.target.value);
	if (Number.isNaN(id)) return;

	// Solo precargamos los precios del camión resaltado en el dropdown.
	// El camión se agrega a la cotización únicamente al presionar "Agregar camión"
	// (ver agregarCamionSeleccionado), lo que permite elegir y agregar varios
	// tipos distintos sin bloquear el selector.
	await cargarPreciosCamion(id);
}

function getSelectedText(select) {
	return select.options[select.selectedIndex]?.text || '';
}

function obtenerTipoCamion(id_camion) {
	const camion = camiones.find(c => c.id_camion === id_camion);
	return camion && camion.tipos_camion ? camion.tipos_camion.id_tipo : null;
}

function esTipoCinco(id_camion) {
	return obtenerTipoCamion(id_camion) === 5;
}

function tieneCamioTipo5() {
	return cotizacion.camiones.some(c => esTipoCinco(c.id_camion));
}

function puedoAgregarCamion(id_camion) {
	// Si el camión a agregar es tipo 5, no puede haber otros camiones
	if (esTipoCinco(id_camion) && cotizacion.camiones.length > 0) {
		return false;
	}
	// Si ya hay un tipo 5, no puedo agregar más camiones
	if (tieneCamioTipo5()) {
		return false;
	}
	return true;
}

function contarLineasTotales(){
	// El límite de 12 líneas es la suma de:
	//   - los camiones reales que se guardan en cotizacion_camiones (excluye la sección
	//     especial "Porcentaje de servicio", que nunca se guarda en cotizacion_camiones)
	//   - las líneas de servicio que se guardan en cotizacion_detalle (excluye las líneas
	//     con es_camion: true, que son el remanente legacy con id_servicio null y no
	//     cuentan como línea de contenido)
	const numCamiones = cotizacion.camiones.filter(c => !c.es_serv_porcentaje).length;
	const numLineas = cotizacion.camiones.reduce((acc, c) => acc + (c.lineas?.filter(l => !l.es_camion).length || 0), 0);
	return numCamiones + numLineas;
}

function validarLimiteLineas(mostrarAlerta = true){
	const total = contarLineasTotales();
	if (total > 12) {
		if (mostrarAlerta) {
			Swal.fire({
				icon: 'warning',
				title: 'Límite de líneas excedido',
				text: `Esta cotización tiene ${total} líneas entre camiones y servicios. El máximo permitido es 12. Elimine líneas o camiones antes de continuar.`
			});
		}
		return false;
	}
	return true;
}

function agregarCamionSeleccionado(){
	const sel = document.getElementById('selectCamion');
	const id_camion = Number(sel.value);
	if (Number.isNaN(id_camion)) {
		Swal.fire({ icon: 'warning', title: 'Seleccione un camión' });
		return;
	}

	console.log('select value:', sel.value);
	console.log('cotizacion.id_camion:', cotizacion.id_camion);

	// Validar restricciones del tipo 5
	if (!puedoAgregarCamion(id_camion)) {
		if (esTipoCinco(id_camion)) {
			Swal.fire({ icon: 'warning', title: 'No permitido', text: 'No se puede agregar un servicio general si ya hay camiones seleccionados.' });
		} else {
			Swal.fire({ icon: 'warning', title: 'No permitido', text: 'No se pueden agregar camiones cuando hay un servicio general.' });
		}
		return;
	}

	if (contarLineasTotales() + 1 > 12) { Swal.fire({ icon: 'warning', title: 'Límite alcanzado', text: 'Máximo 12 líneas por cotización.' }); return; }

	const camionObj = {
		id: null,
		id_camion: id_camion,
		camion: getSelectedText(sel),
		orden: siguienteOrden(),
		lineas: []
	};

	cotizacion.camiones.push(camionObj);
	if (!cotizacion.id_camion) {
		cotizacion.id_camion = id_camion;
		cotizacion.camion = camionObj.camion;
	}

	cargarPreciosCamion(id_camion).then(()=>{
		recalcularTotales();
		renderCamionesUI();
	});
}

function agregarServicioPorcentaje(){
	if (contarLineasTotales() + 1 > 12) { Swal.fire({ icon: 'warning', title: 'Límite alcanzado', text: 'Máximo 12 líneas por cotización.' }); return; }
	// Solo permitir una sección especial
	if (cotizacion.camiones.some(c => c.es_serv_porcentaje)) { Swal.fire({ icon: 'warning', title: 'No permitido', text: 'Ya existe una sección de "Porcentaje de servicio".' }); return; }

	const camObj = {
		id: null,
		id_camion: 0, // usar 0 para identificar la sección especial (no puede ser null)
		camion: 'Porcentaje de servicio',
		orden: siguienteOrden(),
		lineas: [
			{
				id_linea: crypto.randomUUID(),
				id: null,
				id_servicio: 101, // por defecto modo cantidad
				descripcion: 'Porcentaje de servicio',
				precio_unitario: 0,
				cantidad: 0,
				total_linea: 0,
				es_camion: false,
				es_serv_porcentaje: true,
				modo: 'cantidad' // 'cantidad' o 'porcentaje'
			}
		],
		es_serv_porcentaje: true
	};

	cotizacion.camiones.push(camObj);
	recalcularTotales();
	renderCamionesUI();
}

function cambiarModoServicioEspecial(camIdx, id_linea, modo) {
	const cam = cotizacion.camiones[camIdx];
	if (!cam) return;
	const linea = cam.lineas.find(l => l.id_linea === id_linea);
	if (!linea) return;
	linea.modo = modo;
	linea.id_servicio = modo === 'porcentaje' ? 100 : 101;
	// reset values sensibly
	if (modo === 'porcentaje') {
		linea.cantidad = parseInt(linea.cantidad) || 0; // porcentaje value (integer)
		linea.precio_unitario = linea.precio_unitario || 0;
	} else {
		// cantidad mode: cantidad representa un monto (decimal) to add directly to subtotal
		linea.cantidad = parseFloat(linea.cantidad) || 0;
		linea.precio_unitario = 0;
		linea.total_linea = redondeoBancario(linea.cantidad || 0);
	}
	recalcularTotales();
	renderCamionesUI();
}

// Uno más que el mayor orden actual. Con length + 1 se repetía el orden de un camión
// ya guardado cuando había huecos, y el orden de los camiones quedaba ambiguo.
function siguienteOrden() {
	return Math.max(0, ...cotizacion.camiones.map(c => c.orden || 0)) + 1;
}

// En pantalla, la línea 101 (monto fijo) usa `cantidad` como monto. En la base `cantidad`
// es bigint y no admite centavos, así que se guarda como 1 × precio_unitario = monto
// (ver montosLineaEspecial). Al cargar, el monto se lee de total_linea, que también
// sirve para las líneas guardadas antes con cantidad = monto.
function cantidadEnPantalla(d) {
	return d.id_servicio === 101 ? (Number(d.total_linea) || 0) : d.cantidad;
}

// cantidad, precio_unitario y total_linea con que se guarda la línea 100/101
function montosLineaEspecial(l) {
	if (l.modo === 'porcentaje' || l.id_servicio === 100) {
		// cantidad = porcentaje (entero), precio_unitario = base calculada en recalcularTotales
		return { cantidad: parseInt(l.cantidad) || 0, precio_unitario: l.precio_unitario || 0, total_linea: l.total_linea || 0 };
	}
	return { cantidad: 1, precio_unitario: l.total_linea || 0, total_linea: l.total_linea || 0 };
}

function agregarLineaServicioEnCamion(idx_camion){
	// Usar siempre el índice para evitar problemas con camiones duplicados
	const cam = typeof idx_camion === 'number' ? cotizacion.camiones[idx_camion] : null;
	if (!cam) return;
	if (contarLineasTotales() + 1 > 12) { Swal.fire({ icon: 'warning', title: 'Límite alcanzado', text: 'Máximo 12 líneas por cotización.' }); return; }
	
	// Verificar si es tipo 5 para crear línea especial o normal
	const esTipo5 = esTipoCinco(cam.id_camion);
	
	cam.lineas.push({
		id_linea: crypto.randomUUID(),
		id: null,
		id_servicio: esTipo5 ? 0 : null, // 0 para tipo 5, null para líneas normales
		descripcion: '',
		codigo: esTipo5 ? 'ACT21-COR-00' : null, // Código fijo de Cortinas para líneas tipo 5
		precio_unitario: 0,
		cantidad: 1,
		total_linea: 0,
		es_camion: false,
		es_tipo5: esTipo5 // flag para distinguir estas líneas especiales
	});
	recalcularTotales();
	renderCamionesUI();
}

async function eliminarCamionPorIndex(idx){
	const esSeccionEspecial = cotizacion.camiones[idx]?.es_serv_porcentaje;
	const confirmar = await Swal.fire({
		title: esSeccionEspecial ? '¿Eliminar porcentaje de servicio?' : '¿Eliminar camión?',
		text: esSeccionEspecial ? 'Se quitará el porcentaje de servicio de esta cotización.' : 'Se eliminará este camión y todas sus líneas de servicio.',
		icon: 'warning',
		showCancelButton: true,
		confirmButtonText: 'Sí, eliminar',
		cancelButtonText: 'Cancelar',
		confirmButtonColor: '#dc3545'
	});
	if (!confirmar.isConfirmed) return;
	cotizacion.camiones.splice(idx,1);
	cotizacion.camiones.forEach((c,i)=>c.orden = i+1);
	if (cotizacion.camiones.length) {
		cotizacion.id_camion = cotizacion.camiones[0].id_camion;
		cotizacion.camion = cotizacion.camiones[0].camion;
	} else {
		cotizacion.id_camion = null;
		cotizacion.camion = '';
	}
	recalcularTotales();
	renderCamionesUI();
}

function renderCamionesUI(){
	const container = document.getElementById('camionesContainer');
	container.innerHTML = '';
	container.style.overflow = 'visible';
	container.style.position = 'relative';

	cotizacion.camiones.forEach((cam, idx) => {
		const card = document.createElement('div');
		card.className = 'card mb-3';
		card.style.overflow = 'visible';
		card.style.position = 'relative';
		let cardBodyHtml = '';
			if (cam.es_serv_porcentaje) {
			cardBodyHtml = `
			<div class="card-body" style="overflow: visible; position: relative;">
				<div class="d-flex justify-content-between mb-2">
					<h5>Porcentaje de servicio</h5>
					<div>
						<button class="btn btn-sm btn-danger" data-idx="${idx}" onclick="eliminarCamionPorIndex(${idx})">Eliminar sección</button>
					</div>
				</div>
				<div class="mb-2 d-flex gap-2">
					<select class="form-select" onchange="(function(e){ cambiarModoServicioEspecial(${idx}, '${cam.lineas[0].id_linea}', e.target.value); })(event)">
						<option value="cantidad" ${cam.lineas[0].modo==='cantidad' ? 'selected' : ''}>Cantidad</option>
						<option value="porcentaje" ${cam.lineas[0].modo==='porcentaje' ? 'selected' : ''}>Porcentaje</option>
					</select>
				</div>
				<div class="table-responsive" style="overflow: visible !important; position: relative;">
					<table class="table table-bordered lineas-table" style="position: relative;">
						<thead class="table-light">
							<tr><th>#</th><th>Código</th><th>Servicio</th><th>Descripción</th><th>Cantidad / %</th><th>Precio</th><th>Total</th><th>Acciones</th></tr>
						</thead>
						<tbody id="cam_${idx}_body">
						</tbody>
					</table>
				</div>
			</div>
			`;
		} else {
			cardBodyHtml = `
			<div class="card-body" style="overflow: visible; position: relative;">
				<div class="d-flex justify-content-between mb-2">
					<h5>Camión ${cam.orden}</h5>
					<div>
						<button class="btn btn-sm btn-danger" data-idx="${idx}" onclick="eliminarCamionPorIndex(${idx})">Eliminar camión</button>
					</div>
				</div>
				<div class="mb-2">
					<input type="text" class="form-control" value="${cam.camion}" onchange="(function(e){ cotizacion.camiones[${idx}].camion = e.target.value; renderCamionesUI(); })(event)">
				</div>
				<div class="mb-2">
					<button class="btn btn-sm btn-success" onclick="agregarLineaServicioEnCamion(${idx})">+ Agregar servicio</button>
				</div>
				<div class="table-responsive" style="overflow: visible !important; position: relative;">
					<table class="table table-bordered lineas-table" style="position: relative;">
						<thead class="table-light">
							<tr><th>#</th><th>Código</th><th>Servicio</th><th>Descripción</th><th>Cantidad</th><th>Precio</th><th>Total</th><th>Acciones</th></tr>
						</thead>
						<tbody id="cam_${idx}_body">
						</tbody>
					</table>
				</div>
			</div>
			`;
		}

		card.innerHTML = cardBodyHtml;
		container.appendChild(card);

		const tbody = document.getElementById(`cam_${idx}_body`);
		tbody.innerHTML = '';
		let numFila = 1;
		cam.lineas.forEach((l, i) => {
			// No renderizar líneas de camión (es_camion: true)
			if (l.es_camion) return;
			
			const tr = document.createElement('tr');
			
			// Verificar si es línea especial de tipo 5 o servicio especial (porcentaje/cantidad)
			if (l.es_serv_porcentaje) {
				// Línea especial de porcentaje/cantidad: descripción fija + modo específico
				tr.innerHTML = `
					<td>${numFila}</td>
					<td></td>
					<td><em>Especial</em></td>
					<td>Porcentaje de servicio</td>
					<td>${l.modo === 'porcentaje' ? `<input type="input" class="form-control" value="${l.cantidad || 0}" onchange="(function(e){ const linea = cotizacion.camiones[${idx}].lineas.find(ll => ll.id_linea === '${l.id_linea}'); if(linea) { linea.cantidad = parseInt(e.target.value)||0; linea.precio_unitario = 0; recalcularTotales(); renderCamionesUI(); } })(event)">` : `<input type="input" class="form-control" value="${l.cantidad || 0}" onchange="(function(e){ const linea = cotizacion.camiones[${idx}].lineas.find(ll => ll.id_linea === '${l.id_linea}'); if(linea) { linea.cantidad = parseFloat(e.target.value)||0; linea.total_linea = redondeoBancario(linea.cantidad||0); recalcularTotales(); renderCamionesUI(); } })(event)">`}</td>
					<td></td>
					<td>${fmtMoneda.format(l.total_linea||0)}</td>
					<td><button class="btn btn-sm btn-danger" onclick="eliminarCamionPorIndex(${idx})">Eliminar</button></td>
				`;
			} else if (l.es_tipo5 || l.id_servicio === 0) {
				// Línea especial: sin dropdown, solo descripción, cantidad y precio
				tr.innerHTML = `
					<td>${numFila}</td>
					<td>${l.codigo ?? ''}</td>
					<td><em>Sin servicio</em></td>
					<td><input type="text" class="form-control" value="${l.descripcion}" data-linea-id="${l.id_linea}" onchange="(function(e){ const linea = cotizacion.camiones[${idx}].lineas.find(ll => ll.id_linea === '${l.id_linea}'); if(linea) linea.descripcion = e.target.value; })(event)"></td>
					<td><input type="number" class="form-control" value="${l.cantidad}" min="1" onchange="(function(e){ const linea = cotizacion.camiones[${idx}].lineas.find(ll => ll.id_linea === '${l.id_linea}'); if(linea) { linea.cantidad = parseInt(e.target.value)||0; linea.total_linea = redondeoBancario((parseInt(e.target.value)||0) * (linea.precio_unitario||0)); renderCamionesUI(); recalcularTotales(); } })(event)"></td>
					<td><input type="number" class="form-control" value="${l.precio_unitario}" step="0.01" onchange="(function(e){ const linea = cotizacion.camiones[${idx}].lineas.find(ll => ll.id_linea === '${l.id_linea}'); if(linea) { linea.precio_unitario = parseFloat(e.target.value)||0; linea.total_linea = redondeoBancario((linea.cantidad||0)*(parseFloat(e.target.value)||0)); renderCamionesUI(); recalcularTotales(); } })(event)"></td>
					<td>${fmtMoneda.format(l.total_linea||0)}</td>
					<td><button class="btn btn-sm btn-danger" onclick="(function(){ const idx_lin = cotizacion.camiones[${idx}].lineas.findIndex(ll => ll.id_linea === '${l.id_linea}'); if(idx_lin >= 0) cotizacion.camiones[${idx}].lineas.splice(idx_lin,1); renderCamionesUI(); recalcularTotales(); })()">Eliminar</button></td>
				`;
			} else {
				// Línea normal con dropdown de servicio
				tr.innerHTML = `
					<td>${numFila}</td>
					<td>${l.codigo ?? ''}</td>
					<td>${generarDropdownServicio(cam.id_camion, l.id_linea, l.id_servicio)}</td>
					<td><input type="text" class="form-control" value="${l.descripcion}" data-linea-id="${l.id_linea}" onchange="(function(e){ const linea = cotizacion.camiones[${idx}].lineas.find(ll => ll.id_linea === '${l.id_linea}'); if(linea) linea.descripcion = e.target.value; })(event)"></td>
					<td><input type="number" class="form-control" value="${l.cantidad}" min="1" onchange="(function(e){ const linea = cotizacion.camiones[${idx}].lineas.find(ll => ll.id_linea === '${l.id_linea}'); if(linea) { linea.cantidad = parseInt(e.target.value)||0; linea.total_linea = redondeoBancario((parseInt(e.target.value)||0) * (linea.precio_unitario||0)); renderCamionesUI(); recalcularTotales(); } })(event)"></td>
					<td><input type="number" class="form-control" value="${l.precio_unitario}" step="0.01" onchange="(function(e){ const linea = cotizacion.camiones[${idx}].lineas.find(ll => ll.id_linea === '${l.id_linea}'); if(linea) { linea.precio_unitario = parseFloat(e.target.value)||0; linea.total_linea = redondeoBancario((linea.cantidad||0)*(parseFloat(e.target.value)||0)); renderCamionesUI(); recalcularTotales(); } })(event)"></td>
					<td>${fmtMoneda.format(l.total_linea||0)}</td>
					<td><button class="btn btn-sm btn-danger" onclick="(function(){ const idx_lin = cotizacion.camiones[${idx}].lineas.findIndex(ll => ll.id_linea === '${l.id_linea}'); if(idx_lin >= 0) cotizacion.camiones[${idx}].lineas.splice(idx_lin,1); renderCamionesUI(); recalcularTotales(); })()">Eliminar</button></td>
				`;
			}
			tbody.appendChild(tr);
			numFila++;
		});
	});

	// Attach event listeners to selects inside each camión table
	cotizacion.camiones.forEach((cam, camIdx) => {
		cam.lineas.forEach((l, lineIdx) => {
			if (!l.es_camion) {
				const sel = document.getElementById(`servicio_${l.id_linea}`);
				if (sel) {
					if (sel.choicesInstance) sel.choicesInstance.destroy();
					const choices = new Choices(sel, { 
						searchEnabled: true, 
						placeholder: true, 
						placeholderValue: 'Seleccione una opción', 
						removeItemButton: false, 
						shouldSort: false,
						maxItemCount: 1,
						itemSelectText: ''
					});
					sel.choicesInstance = choices;
					// El z-index solo se eleva mientras el dropdown está abierto, para que
					// no le gane siempre al de la tarjeta siguiente por estar más abajo en el DOM
					const choicesContainer = sel.closest('.choices');
					if (choicesContainer) {
						choicesContainer.style.position = 'relative';
						choicesContainer.style.zIndex = '1';
					}
					sel.addEventListener('showDropdown', () => {
						if (choicesContainer) choicesContainer.style.zIndex = '3000';
					});
					sel.addEventListener('hideDropdown', () => {
						if (choicesContainer) choicesContainer.style.zIndex = '1';
					});
					sel.addEventListener('change', function(e){ cambiarServicioEnCamion(e, camIdx, l.id_linea); });
				}
			}
		});
	});

	// actualizar display de totales
	document.getElementById('subtotal').innerText = fmtMoneda.format(cotizacion.totales.subtotal);
	document.getElementById('isv').innerText = fmtMoneda.format(cotizacion.totales.isv);
	document.getElementById('total').innerText = fmtMoneda.format(cotizacion.totales.total);
}

function clienteManual() {
	cotizacion.cliente.es_nuevo = true;
	document.getElementById('inputClienteNombre').value = '';
	document.getElementById('selectDireccion').value = '';
	document.getElementById('inputDNI').value = '';
	document.getElementById('inputRTN').value = '';
	document.getElementById('selectCliente').disabled = true;
}

function seleccionarCliente(event) {
	const dni = event.target.value;
	const c = clientes.find(x => String(x.dni) === String(dni));
	if (c) {
		cotizacion.cliente = {
			id_cliente: c.dni,
			nombre: c.nombre_legal,
			direccion: c.direccion,
			dni: c.dni,
			rtn: c.rtn,
			es_nuevo: false
		};
		document.getElementById('inputClienteNombre').value = c.nombre_legal;
		choiceDireccion.setChoiceByValue(c.direccion);
		document.getElementById('inputDNI').value = c.dni;
		document.getElementById('inputRTN').value = c.rtn;
	}
}

function cambiarFecha(event) {
	// No se permite dejar la cotización sin fecha: si se borra, se restaura la anterior
	if (event.target.value) {
		cotizacion.fecha = event.target.value;
	} else {
		event.target.value = cotizacion.fecha;
	}
}

function actualizarTabla() {
	const tbody = document.querySelector('#tablaLineas tbody');
	tbody.innerHTML = '';

	cotizacion.lineas.forEach((l, i) => {
		const tr = document.createElement('tr');

		if (l.es_camion) {
			tr.innerHTML = `
				<td>${i+1}</td>
				<td>${l.nombre_servicio}</td>
				<td><input type="text" class="form-control" value="${cotizacion.camion || l.descripcion}" ${!esEditable() ? 'readonly' : ''} onchange="editarCamion(event)"></td>
				<td>-</td>
				<td>-</td>
				<td>-</td>
				<td></td>
			`;
		} else {
			tr.innerHTML = `
				<td>${i+1}</td>
				<td>${generarDropdownServicio(cotizacion.id_camion, l.id_linea, l.id_servicio)}</td>
				<td><input type="text" class="form-control" value="${l.descripcion}" ${!esEditable() ? 'readonly' : ''} data-id="${l.id_linea}" onchange="editarDescripcion(event)"></td>
				<td><input type="number" class="form-control" value="${l.cantidad || 1}" min="1" ${!esEditable() ? 'readonly' : ''} data-id="${l.id_linea}" onchange="editarCantidad(event)"></td>
				<td><input type="number" class="form-control" value="${l.precio_unitario || 0}" min="0" step="0.01" ${!esEditable() ? 'readonly' : ''} data-id="${l.id_linea}" onchange="editarPrecio(event)"></td>
				<td>${fmtMoneda.format(l.total_linea)}</td>
				<td>${esEditable() ? `<button class="btn btn-danger btn-sm" onclick="eliminarLinea('${l.id_linea}')">Eliminar</button>` : ''}</td>
			`;
		}

		tbody.appendChild(tr);
	});

	cotizacion.lineas.forEach(l => {
		if (!l.es_camion && esEditable()) {
			const select = document.getElementById(`servicio_${l.id_linea}`);
			if (select) {
				if (select.choicesInstance) select.choicesInstance.destroy();

				const choices = new Choices(select, {
					searchEnabled: true,
					placeholder: true,
					placeholderValue: 'Seleccione una opción',
					removeItemButton: false,
					shouldSort: false,
					maxItemCount: 1,
					itemSelectText: ''
				});

				select.choicesInstance = choices;
				// El z-index solo se eleva mientras el dropdown está abierto
				const choicesContainer = select.closest('.choices');
				if (choicesContainer) {
					choicesContainer.style.position = 'relative';
					choicesContainer.style.zIndex = '1';
				}
				select.addEventListener('showDropdown', () => {
					if (choicesContainer) choicesContainer.style.zIndex = '3000';
				});
				select.addEventListener('hideDropdown', () => {
					if (choicesContainer) choicesContainer.style.zIndex = '1';
				});

				select.addEventListener('change', cambiarServicioLinea);
			}
		}
	});

	// Totales
	document.getElementById('subtotal').innerText = fmtMoneda.format(cotizacion.totales.subtotal);
	document.getElementById('isv').innerText = fmtMoneda.format(cotizacion.totales.isv);
	document.getElementById('total').innerText = fmtMoneda.format(cotizacion.totales.total);
}

function generarDropdownServicio(id_camion, id_linea, id_servicio_seleccionado) {
	const disponibles = obtenerServiciosDisponibles(id_camion, id_linea);
	const select = document.createElement('select');
	select.className = 'form-select';
	select.id = `servicio_${id_linea}`;
	select.dataset.id = id_linea;

	const placeholder = document.createElement('option');
	placeholder.value = '';
	placeholder.text = 'Seleccione una opción';
	placeholder.disabled = true;
	placeholder.selected = true;
	select.appendChild(placeholder);

	disponibles.forEach(s => {
		const option = document.createElement('option');
		option.value = s.id_servicio;
		option.text = s.codigo ? `${s.codigo} — ${s.servicio}` : s.servicio;
		if (s.id_servicio === id_servicio_seleccionado) option.selected = true;
		select.appendChild(option);
	});

	if (
		id_servicio_seleccionado &&
		!disponibles.some(s => s.id_servicio === id_servicio_seleccionado)
		) {
		const s = servicios.find(x => x.id_servicio === id_servicio_seleccionado);
		if (s) {
			disponibles.unshift(s);
		}
	}


	return select.outerHTML;
}

function cambiarServicioLinea(event) {
	const id_linea = event.target.dataset.id;
	const id_servicio = parseInt(event.target.value);
	const linea = cotizacion.lineas.find(l => l.id_linea === id_linea);
	if (!linea) return;

	const servicio = servicios.find(s => s.id_servicio === id_servicio);
	const precioObj = preciosServicios.find(p => p.id_servicio === id_servicio && p.id_camion === cotizacion.id_camion);

	if (!servicio || !precioObj) return;

	linea.id_servicio = id_servicio;
	linea.nombre_servicio = servicio.servicio;
	linea.descripcion = servicio.descripcion || servicio.servicio;
	linea.precio_unitario = precioObj.precio || 0;
	linea.total_linea = redondeoBancario(linea.precio_unitario * (linea.cantidad || 1));

	recalcularTotales();
	actualizarTabla(); // actualiza todos los selects para evitar duplicados
}

function sincronizarClienteManual() {
	cotizacion.cliente.nombre = document.getElementById('inputClienteNombre').value.trim();
	cotizacion.cliente.direccion = choiceDireccion.getValue(true)?.trim() || '';
	cotizacion.cliente.dni = document.getElementById('inputDNI').value.trim();
	cotizacion.cliente.rtn = document.getElementById('inputRTN').value.trim();
}

async function validarDNINoDuplicado(dni) {
	if (!dni) return true;

	const { data, error } = await supabase
		.from('clientes')
		.select('dni')
		.eq('dni', dni)
		.limit(1);

	if (error) {
		console.error(error);
		throw new Error('Error validando DNI');
	}

	return data.length === 0; // true = no existe
}

function determinarTipoCliente() {
	const dniInput = document.getElementById('inputDNI').value.trim();
	cotizacion.cliente.es_nuevo = !!dniInput && !cotizacion.cliente.id_cliente;
}

window.editarDescripcion = (e) => {
	const id = e.target.dataset.id;
	const l = cotizacion.lineas.find(x => x.id_linea === id);
	l.descripcion = e.target.value;
};

window.editarCantidad = (e) => {
	const id = e.target.dataset.id;
	const l = cotizacion.lineas.find(x => x.id_linea === id);
	l.cantidad = parseInt(e.target.value) || 0;
	l.total_linea = redondeoBancario(l.cantidad * (l.precio_unitario || 0));
	recalcularTotales();
	actualizarTabla();
};

window.editarPrecio = (e) => {
	const id = e.target.dataset.id;
	const l = cotizacion.lineas.find(x => x.id_linea === id);
	l.precio_unitario = parseFloat(e.target.value) || 0;
	l.total_linea = redondeoBancario(l.cantidad * l.precio_unitario);
	recalcularTotales();
	actualizarTabla();
};

window.eliminarLinea = (id) => {
	cotizacion.lineas = cotizacion.lineas.filter(x => x.id_linea !== id);
	recalcularTotales();
	actualizarTabla();
};

function recalcularTotales() {
	// Calcular subtotal base excluyendo líneas especiales (porcentaje y cantidad)
	let baseSubtotal = 0;
	const todasLineas = (cotizacion.camiones || []).flatMap(cam => cam.lineas || []);

	todasLineas.forEach(l => {
		const isEspecial = l.es_serv_porcentaje || l.id_servicio === 100 || l.id_servicio === 101;
		if (!l.es_camion && !isEspecial) {
			baseSubtotal += (l.total_linea || 0);
		}
	});

	baseSubtotal = redondeoBancario(baseSubtotal);

	// Recalcular líneas de porcentaje (si existen)
	todasLineas.forEach(l => {
		const isPorc = l.es_serv_porcentaje && l.modo === 'porcentaje' || l.id_servicio === 100;
		if (isPorc) {
			const pct = parseInt(l.cantidad) || 0; // cantidad almacena el porcentaje (entero)
			l.precio_unitario = baseSubtotal; // según especificación
			l.total_linea = redondeoBancario(baseSubtotal * (pct / 100));
		} else if (l.es_serv_porcentaje && l.modo === 'cantidad') {
			// En modo 'cantidad' la cantidad representa un monto a sumar directamente al subtotal
			l.total_linea = redondeoBancario(l.cantidad || 0);
		}
	});

	// Ahora subtotal final = baseSubtotal (con líneas normales) + líneas especiales de cantidad y porcentaje
	let subtotalEspeciales = 0;
	todasLineas.forEach(l => {
		const isPorc = l.es_serv_porcentaje && l.modo === 'porcentaje' || l.id_servicio === 100;
		const esCantidad = l.es_serv_porcentaje && l.modo === 'cantidad' || l.id_servicio === 101;
		if (!l.es_camion && (isPorc || esCantidad)) {
			subtotalEspeciales += (l.total_linea || 0);
		}
	});
	let subtotal = redondeoBancario(baseSubtotal + subtotalEspeciales);
	const isv = redondeoBancario(subtotal * 0.15);

	cotizacion.totales = {
		subtotal,
		isv,
		total: redondeoBancario(subtotal + isv)
	};
}

function redondeoBancario(valor){
	return Math.round(valor*100)/100;
}

function esEditable(){
	return cotizacion.estado===7;
}

// ---------------- Guardado ----------------
// Los guardados se encadenan. Si dos corrían a la vez (doble clic, o Guardar y luego
// Emitir), ambos insertaban el mismo camión nuevo y duplicaban sus líneas (cotización 134).
let guardadoEnCurso = Promise.resolve();
function guardarParcial(cot, opts = {}){
	const guardado = guardadoEnCurso.then(() => guardarParcialAhora(cot, opts));
	guardadoEnCurso = guardado.catch(() => {});
	return guardado;
}

// Devuelve true solo si todo se guardó; los errores se muestran aquí mismo
async function guardarParcialAhora(cot, opts = {}){
	try{
		if (cot.estado !== 7) return false;

		if (!validarLimiteLineas(!opts.silencioso)) return false;

		sincronizarClienteManual();
		const idCliente = await asegurarClienteParcial();
		const idDireccion = await asegurarDireccion(cot.cliente.direccion);
		recalcularTotales();

		// ---------------- NUEVA ----------------
		if (!cot.id_cotizacion) {
			const { data, error } = await supabase
				.from('cotizaciones')
				.insert({
					fecha_cotizacion: cot.fecha,
					id_estado: 7,
					id_cliente: idCliente || null,
					cliente: cot.cliente.nombre || '',
					direccion: cot.cliente.direccion || '',
					subtotal: cot.totales.subtotal,
					isv: cot.totales.isv,
					total: cot.totales.total
				})
				.select()
				.single();

			if (error) {
				console.error('Error guardando cotización:', error);
				throw error;
			}

			cot.id_cotizacion = data.id_cotizacion;
		}
		// ---------------- EXISTENTE ----------------
		else {
			const { error } = await supabase
				.from('cotizaciones')
				.update({
					fecha_cotizacion: cot.fecha,

					id_cliente: idCliente,
					cliente: cot.cliente.nombre,
					direccion: cot.cliente.direccion,

					subtotal: cot.totales.subtotal,
					isv: cot.totales.isv,
					total: cot.totales.total
				})
				.eq('id_cotizacion', cot.id_cotizacion);

			if (error) throw error;
		}

		// ---------------- DETALLE (por camiones) ----------------
		await guardarDetallePorCamiones(cot.id_cotizacion);

		if (!opts.silencioso) {
			Swal.fire({ toast: true, position: 'top-end', icon: 'success', title: 'Cotización guardada', showConfirmButton: false, timer: 2500 });
		}
		return true;
	} catch(err){
		console.error(err);
		// El detalle técnico permite saber qué falló cuando el usuario reporta el error
		const detalle = [err?.code, err?.message].filter(Boolean).join(': ');
		Swal.fire({ icon: 'error', title: 'Error', text: `No se pudo guardar la cotización.${detalle ? ` Detalle: ${detalle}` : ''}` });
		return false;
	}
}

// Devuelve los datos de una respuesta de Supabase o lanza su error, para que
// guardarParcial lo capture en vez de continuar con un guardado a medias
function verificar({ data, error }) {
	if (error) throw error;
	return data;
}

async function guardarDetallePorCamiones(idCotizacion){
	if (!idCotizacion) return;

	// ---------------- sincronizar cotizacion_camiones ----------------
	const dbCamiones = verificar(await supabase
		.from('cotizacion_camiones')
		.select('*')
		.eq('id_cotizacion', idCotizacion));

	const idsBDCam = (dbCamiones || []).map(c => c.id).filter(Boolean);
	const idsFrontendCam = cotizacion.camiones.map(c => c.id).filter(Boolean);

	// eliminar camiones que están en la BD pero no en el frontend (y sus detalles)
	const camAEliminar = idsBDCam.filter(id => !idsFrontendCam.includes(id));
	if (camAEliminar.length) {
		// eliminar detalles asociados
		verificar(await supabase.from('cotizacion_detalle').delete().in('id_cotizacion_camion', camAEliminar));
		// eliminar camiones
		verificar(await supabase.from('cotizacion_camiones').delete().in('id', camAEliminar));
	}

	// insertar/actualizar camiones frontend (excluir sección especial)
	for (const cam of cotizacion.camiones.filter(c => !c.es_serv_porcentaje)) {
		if (cam.id) {
			// update
			verificar(await supabase.from('cotizacion_camiones').update({ id_camion: cam.id_camion, camion: cam.camion, orden: cam.orden }).eq('id', cam.id));
		} else {
			const { data, error } = await supabase.from('cotizacion_camiones').insert({ id_cotizacion: idCotizacion, id_camion: cam.id_camion, camion: cam.camion, orden: cam.orden }).select();
			if (error) {
				console.error('Error insertando camión:', error);
				throw error;
			}
			if (data && data.length > 0) {
				cam.id = data[0].id;
			} else {
				console.error('No se devolvió ID para el camión insertado');
				throw new Error('No se pudo obtener el ID del camión insertado');
			}
		}

		// ---------------- sincronizar detalle por camión ----------------
		const detallesFrontend = (cam.lineas || []).filter(l => !l.es_camion);

		const detallesBD = verificar(await supabase.from('cotizacion_detalle').select('*').eq('id_cotizacion_camion', cam.id)) || [];
		// La línea-camión no está en pantalla: se excluye para no borrarla en cada guardado
		const idsBD = detallesBD.filter(d => !esLineaCamion(d)).map(d => d.id).filter(Boolean);
		const idsFrontend = detallesFrontend.map(d => d.id).filter(Boolean);

		// eliminar detalles que ya no existen en frontend
		const detallesAEliminar = idsBD.filter(id => !idsFrontend.includes(id));
		if (detallesAEliminar.length) {
			verificar(await supabase.from('cotizacion_detalle').delete().in('id', detallesAEliminar));
		}

		// insertar/actualizar detalles frontend
		for (const l of detallesFrontend) {
			const payload = {
				id_cotizacion: idCotizacion,
				id_servicio: l.id_servicio ?? null, // Mantener 0 para líneas tipo 5, convertir undefined/null a null
				descripcion_servicio: (l.es_serv_porcentaje ? 'Porcentaje de servicio' : l.descripcion),
				codigo: l.codigo ?? null,
				precio_unitario: l.precio_unitario,
				cantidad: l.cantidad,
				total_linea: l.total_linea,
				id_cotizacion_camion: cam.id
			};

			// Ajustes para la línea especial de servicio (porcentaje/cantidad)
			if (l.es_serv_porcentaje) {
				payload.id_servicio = l.modo === 'porcentaje' ? 100 : 101;
				Object.assign(payload, montosLineaEspecial(l));
			}

			if (l.id && idsBD.includes(l.id)) {
				verificar(await supabase.from('cotizacion_detalle').update(payload).eq('id', l.id));
			} else {
				const data = verificar(await supabase.from('cotizacion_detalle').insert(payload).select().single());
				l.id = data.id;
			}
		}

		// asegurar que exista la línea-camión como detalle (opcional, retro-compatibilidad)
		const camionLineBD = detallesBD.find(esLineaCamion);
		if (!camionLineBD) {
			// insertar linea camión con id_servicio = null
			verificar(await supabase.from('cotizacion_detalle').insert({ id_cotizacion: idCotizacion, id_servicio: null, descripcion_servicio: cam.camion || '', precio_unitario: 0, cantidad: 0, total_linea: 0, id_cotizacion_camion: cam.id }));
		} else {
			// actualizar descripcion si cambió
			if (camionLineBD.descripcion_servicio !== (cam.camion || '')) {
				verificar(await supabase.from('cotizacion_detalle').update({ descripcion_servicio: cam.camion || '' }).eq('id', camionLineBD.id));
			}
		}
	}

	// guardar líneas especiales directamente en cotizacion_detalle sin id_cotizacion_camion.
	// Se sincroniza aunque la sección ya no exista, para borrar sus líneas si el usuario la eliminó.
	const especialSection = cotizacion.camiones.find(c => c.es_serv_porcentaje);
	const lineasEspeciales = especialSection ? especialSection.lineas : [];

	// obtener líneas especiales existentes en BD
	const especialesBD = verificar(await supabase
		.from('cotizacion_detalle')
		.select('*')
		.eq('id_cotizacion', idCotizacion)
		.is('id_cotizacion_camion', null)
		.in('id_servicio', [100, 101])) || [];

	const idsBD = especialesBD.map(d => d.id).filter(Boolean);
	const idsFrontend = lineasEspeciales.map(l => l.id).filter(Boolean);

	// eliminar líneas especiales que ya no existen en frontend
	const especialesAEliminar = idsBD.filter(id => !idsFrontend.includes(id));
	if (especialesAEliminar.length) {
		verificar(await supabase.from('cotizacion_detalle').delete().in('id', especialesAEliminar));
	}

	// insertar/actualizar líneas especiales
	for (const linea of lineasEspeciales) {
		const payloadEspecial = {
			id_cotizacion: idCotizacion,
			id_cotizacion_camion: null,
			descripcion_servicio: 'Porcentaje de servicio',
			...montosLineaEspecial(linea),
			id_servicio: linea.id_servicio || 101
		};

		if (linea.id && idsBD.includes(linea.id)) {
			// update
			verificar(await supabase.from('cotizacion_detalle').update(payloadEspecial).eq('id', linea.id));
		} else {
			// insert
			const data = verificar(await supabase.from('cotizacion_detalle').insert(payloadEspecial).select().single());
			linea.id = data.id;
		}
	}
}


// ---------------- Emitir ----------------
async function emitirCotizacion(cot){
	if (cot.estado !== 7) {
		Swal.fire({ icon: 'warning', title: 'No se puede emitir', text: 'Esta cotización no puede ser emitida.' });
		return;
	}
	if (!validarLimiteLineas()) return;
	try{
		if(cot.cliente.es_nuevo){
			cot.cliente.dni = String(cot.cliente.dni).trim();
			sincronizarClienteManual();
			determinarTipoCliente();
			if (!cot.cliente.nombre || !cot.cliente.dni) {
				Swal.fire({ icon: 'warning', title: 'Datos incompletos', text: 'Debe ingresar al menos Nombre y DNI del cliente.' });
				return;
			}

			const dniDisponible = await validarDNINoDuplicado(cot.cliente.dni);
			if (!dniDisponible) {
				Swal.fire({ icon: 'warning', title: 'DNI ya registrado', text: 'El DNI ingresado ya existe. Seleccione el cliente desde la lista.' });
				return;
			}

			const { data, error } = await supabase
			.from('clientes')
			.insert([{
				nombre_legal: cot.cliente.nombre || document.getElementById('inputClienteNombre').value,
				direccion: cot.cliente.direccion || '',
				dni: cot.cliente.dni || document.getElementById('inputDNI').value,
				rtn: cot.cliente.rtn || document.getElementById('inputRTN').value,
				estado: 1
			}])
			.select()
			.single();
			if(error) throw error;

			clientes.push({
				dni: data.dni,
				nombre_legal: data.nombre_legal,
				direccion: data.direccion,
				rtn: data.rtn,
				estado: 1
			});

			choiceCliente.setChoices([{
				value: data.dni,
				label: data.nombre_legal,
				selected: true
			}], 'value', 'label', false);

			cot.cliente = {
				id_cliente: data.dni,
				nombre: data.nombre_legal,
				direccion: data.direccion,
				dni: data.dni,
				rtn: data.rtn,
				es_nuevo: false
			};
		}

		// Si el guardado falla no se emite (guardarParcial ya mostró el error)
		const guardado = await guardarParcial(cot, { silencioso: true });
		if (!guardado) return;

		const { error: updErr } = await supabase.from('cotizaciones')
			.update({id_estado:5})
			.eq('id_cotizacion', cot.id_cotizacion);
		if(updErr) throw updErr;

		await Swal.fire({ icon: 'success', title: 'Cotización emitida', timer: 2000, showConfirmButton: false });
		await generarPDF(cot);
		window.location.href = 'cotizaciones_historial.html';
	} catch(err){
		console.error(err);
		Swal.fire({ icon: 'error', title: 'Error', text: 'No se pudo emitir la cotización.' });
	}
}

// ---------------- PDF ----------------
async function generarPDF(cot) {
	const { jsPDF } = window.jspdf;
	const doc = new jsPDF('p','mm','letter');
	const margenIzq = 14;
	const margenDer = 14;

	// ---------------- Cargar datos del local ----------------
	const { data, error } = await supabase
		.from('datos')
		.select('*')
		.eq('id', 1)
		.limit(1);

	if (error || !data || data.length === 0) {
		throw new Error('No se encontraron datos del local (tabla datos, id=1)');
	}

	const datosLocal = data[0];

	// ---------------- Logo ----------------
	const img = new Image();
	img.src = '../assets/img/logo.png';
	await new Promise(resolve => img.onload = resolve);

	// Conversión px → mm (170px)
	const logoHeightMm = 30; // 170px ≈ 45mm
	const logoWidthMm = (img.width / img.height) * logoHeightMm;

	// Asegurar que nunca exceda los márgenes
	const maxWidth = doc.internal.pageSize.getWidth() - margenIzq - margenDer;
	const finalLogoWidth = Math.min(logoWidthMm, maxWidth);
	const finalLogoHeight = (finalLogoWidth / logoWidthMm) * logoHeightMm;

	// Centrado horizontal
	const logoX = (doc.internal.pageSize.getWidth() - finalLogoWidth) / 2;

	doc.addImage(
		img,
		'PNG',
		logoX,
		10,
		finalLogoWidth,
		finalLogoHeight
	);

	// ---------------- Datos del local debajo del logo ----------------
	const startY = 10 + logoHeightMm + 5;
	const centerX = doc.internal.pageSize.getWidth()/2;
	doc.setFontSize(11);
	doc.text(datosLocal.direccion || '', centerX, startY, { align: 'center' });
	doc.text(datosLocal.correo || '', centerX, startY + 7, { align: 'center' });
	doc.text(`Cel.: ${datosLocal.telefono || ''}`, centerX, startY + 14, { align: 'center' });
	doc.text(`RTN: ${datosLocal.rtn || ''}`, centerX, startY + 21, { align: 'center' });

	let yActual = startY + 30;

	// ---------------- Mini tabla Cliente / Dirección / Fecha ----------------
	doc.autoTable({
		startY: yActual,
		margin: { left: margenIzq, right: margenDer },
		theme: 'grid',
		tableWidth: 'auto',
		styles: { fontSize: 10, halign: 'left', fillColor: [220,220,220], minCellHeight: 1 },
		body: [
			[`Cliente: ${cot.cliente.nombre} | RTN: ${cot.cliente.rtn}`],
			[`Dirección: ${cot.cliente.direccion}`],
			[`Fecha: ${cot.fecha}`]
		],
		columns: [{ dataKey: 'info' }]
	});

	yActual = doc.lastAutoTable.finalY + 8;

	// ---------------- Encabezado COTIZACIÓN ----------------
	doc.setFontSize(14);
	doc.setFont('helvetica','bold');
	doc.text('COTIZACIÓN #'+generarCodigo(cot.id_cotizacion), centerX, yActual, { align: 'center' });
	yActual += 7;

	// ---------------- Detalle de Cotización ----------------
	// Construir lista ordenada: camión, sus servicios, camión2, sus servicios...
	const lineasTotales = [];
	const orderedCamiones = [
		...(cot.camiones || []).filter(c => !c.es_serv_porcentaje),
		...(cot.camiones || []).filter(c => c.es_serv_porcentaje)
	];

	orderedCamiones.forEach(cam => {
		// No agregar línea de encabezado para la sección especial
		if (!cam.es_serv_porcentaje) {
			// línea camión
			lineasTotales.push({ es_camion: true, descripcion: cam.camion || '', cantidad: 0, precio_unitario: 0, total_linea: 0 });
		}
		// luego sus servicios
		(cam.lineas || []).forEach(l => {
			if (!l.es_camion) lineasTotales.push(l);
		});
	});
	const lineasPorPagina = 13;
	/*const camionesLine = cot.lineas.find(l => l.es_camion);*/

	for(let i=0; i<lineasTotales.length; i+=lineasPorPagina-1){
		const pageLineas = lineasTotales.slice(i, i + lineasPorPagina - 1);
		const body = [];

		pageLineas.forEach(l => {
			if (l.es_camion) {
				body.push([
					{ content: '', styles:{ fontStyle:'bold', halign:'center' } },
					{ content: l.descripcion || '', styles:{ fontStyle:'bold', halign:'center' } },
					{ content: '', styles:{ fontStyle:'bold', halign:'center' } },
					{ content: '', styles:{ fontStyle:'bold', halign:'right' } },
					{ content: '', styles:{ fontStyle:'bold', halign:'right' } }
				]);
			} else {
				// Si es la línea especial (porcentaje o cantidad según especificación), centrar descripción y solo mostrar valor total
				if (l.id_servicio === 100 || l.id_servicio === 101 || l.es_serv_porcentaje) {
					body.push([
						{ content: '', styles:{ halign:'center' } },
						{ content: l.descripcion, styles:{ halign:'center', fontStyle:'bold' } },
						{ content: '', styles:{ halign:'right' } },
						{ content: '', styles:{ halign:'right' } },
						{ content: (l.total_linea||0).toLocaleString(undefined, { minimumFractionDigits:2, maximumFractionDigits:2 }), styles:{ halign:'right' } }
					]);
				} else {
					body.push([
						{ content: l.codigo || '', styles:{ halign:'center' } },
						{ content: l.descripcion, styles:{ halign:'left' } },
						{ content: (l.cantidad || 0).toLocaleString() , styles:{ halign:'right' } },
						{ content: (l.precio_unitario||0).toLocaleString(undefined, { minimumFractionDigits:2, maximumFractionDigits:2 }), styles:{ halign:'right' } },
						{ content: (l.total_linea||0).toLocaleString(undefined, { minimumFractionDigits:2, maximumFractionDigits:2 }), styles:{ halign:'right' } }
					]);
				}
			}
		});

		// Totales solo en la última página
		if(i + (lineasPorPagina-1) >= lineasTotales.length){
			body.push(
				['', '', '', { content: 'Subtotal', styles: { fontStyle: 'bold', halign: 'right' } },
					{ content: cot.totales.subtotal.toLocaleString(undefined,{minimumFractionDigits:2}), styles: { halign: 'right' } }],
				['', '', '', { content: '15% ISV', styles: { fontStyle: 'bold', halign: 'right' } },
					{ content: cot.totales.isv.toLocaleString(undefined,{minimumFractionDigits:2}), styles: { halign: 'right' } }],
				['', '', '', { content: 'Total', styles: { fontStyle: 'bold', halign: 'right' } },
					{ content: cot.totales.total.toLocaleString(undefined,{minimumFractionDigits:2}), styles: { halign: 'right' } }]
			);
		}

		doc.autoTable({
			startY: yActual,
			margin: { left: margenIzq, right: margenDer },
			head: [['Código','Descripción','Cant.','Valor C/U','Valor Total']],
			body: body,
			theme: 'grid',
			styles: { fontSize: 10 },
			headStyles: { fillColor: [220,220,220], halign:'center', minCellHeight: 1 }
		});
		yActual = doc.lastAutoTable.finalY + 5;
		
		if(i + (lineasPorPagina-1) >= lineasTotales.length){
			const totalesY = yActual + 5;

			// Total en letras
			yActual = 240;//totalesY + 25;
			doc.setFont('helvetica','normal');
			let decimalLetras = Math.round((cot.totales.total % 1) * 100);
			doc.text(`Son: ${numeroALetras(cot.totales.total)} L ${decimalLetras.toString().padStart(2, '0')}/100`, centerX, yActual, { align:'center' });

			// Línea de firma
			//yActual += 5;
			/*doc.line(margenIzq+50, yActual, doc.internal.pageSize.getWidth()-margenIzq-50, yActual);
			doc.text('Firma', centerX, yActual + 7, { align:'center' });*/
			
			const firma = new Image();
			firma.src = '../assets/img/Firma.png';
			await new Promise(resolve => firma.onload = resolve);

			// Conversión px → mm (170px)
			const firmaHeightMm = 34; // 161px ≈ 45mm
			const firmaWidthMm = (firma.width / firma.height) * firmaHeightMm;

			// Asegurar que nunca exceda los márgenes
			const maxWidthFirma = doc.internal.pageSize.getWidth() - margenIzq - margenDer;
			const finalFirmaWidth = Math.min(firmaWidthMm, maxWidthFirma);
			const finalFirmaHeight = (finalFirmaWidth / firmaWidthMm) * firmaHeightMm;

			// Centrado horizontal
			const firmaX = (doc.internal.pageSize.getWidth() - finalFirmaWidth) / 2;

			doc.addImage(
				firma,
				'PNG',
				firmaX,
				245,
				finalFirmaWidth,
				finalFirmaHeight
			);
		}

		if(i + (lineasPorPagina-1) < lineasTotales.length){
			doc.addPage();
			yActual = 20; // margen superior para nuevas páginas
		}
	}

	doc.save(`Cotizacion_${cot.id_cotizacion}.pdf`);
}

// ---------------- Función auxiliar para número a letras ----------------
function numeroALetras(num) {
	num = Math.floor(num);

	if (num === 0) return 'CERO';

	const unidades = [
		'', 'UNO', 'DOS', 'TRES', 'CUATRO',
		'CINCO', 'SEIS', 'SIETE', 'OCHO', 'NUEVE'
	];

	const especiales = [
		'DIEZ', 'ONCE', 'DOCE', 'TRECE', 'CATORCE',
		'QUINCE', 'DIECISÉIS', 'DIECISIETE', 'DIECIOCHO', 'DIECINUEVE'
	];

	const decenas = [
		'', '', 'VEINTE', 'TREINTA', 'CUARENTA',
		'CINCUENTA', 'SESENTA', 'SETENTA', 'OCHENTA', 'NOVENTA'
	];

	const centenas = [
		'', 'CIENTO', 'DOSCIENTOS', 'TRESCIENTOS', 'CUATROCIENTOS',
		'QUINIENTOS', 'SEISCIENTOS', 'SETECIENTOS', 'OCHOCIENTOS', 'NOVECIENTOS'
	];

	function convertirMenorDeMil(n) {
		if (n === 0) return '';
		if (n === 100) return 'CIEN';

		let texto = '';

		const c = Math.floor(n / 100);
		const d = Math.floor((n % 100) / 10);
		const u = n % 10;

		if (c > 0) texto += centenas[c] + ' ';

		if (d === 1) {
			texto += especiales[u];
		} else if (d > 1) {
			texto += decenas[d];
			if (u > 0) texto += ' Y ' + unidades[u];
		} else if (u > 0) {
			texto += unidades[u];
		}

		return texto.trim();
	}

	let resultado = '';

	if (num >= 1000) {
		const miles = Math.floor(num / 1000);
		const resto = num % 1000;

		if (miles === 1) {
			resultado = 'MIL';
		} else {
			resultado = convertirMenorDeMil(miles) + ' MIL';
		}

		if (resto > 0) {
			resultado += ' ' + convertirMenorDeMil(resto);
		}
	} else {
		resultado = convertirMenorDeMil(num);
	}

	return resultado.trim();
}

async function anularCotizacion(){
	if (!cotizacion.id_cotizacion) return;

	const confirmar = await Swal.fire({
		title: '¿Anular cotización?',
		text: 'Esta acción no se puede deshacer.',
		icon: 'warning',
		showCancelButton: true,
		confirmButtonText: 'Sí, anular',
		cancelButtonText: 'Cancelar',
		confirmButtonColor: '#dc3545'
	});
	if (!confirmar.isConfirmed) return;

	const { error } = await supabase
		.from('cotizaciones')
		.update({ id_estado: 6 })
		.eq('id_cotizacion', cotizacion.id_cotizacion);

	if (error) {
		Swal.fire({ icon: 'error', title: 'Error', text: 'No se pudo anular la cotización.' });
		return;
	}

	await Swal.fire({ icon: 'success', title: 'Cotización anulada', timer: 2000, showConfirmButton: false });
	window.location.href = 'cotizaciones_historial.html';
}

async function asegurarClienteParcial(){
	sincronizarClienteManual();

	const dni = String(cotizacion.cliente.dni || '').trim();
	if (!dni) return null;

	// ¿Existe?
	const { data: existente } = await supabase
		.from('clientes')
		.select('*')
		.eq('dni', dni)
		.limit(1)
		.maybeSingle();

	if (existente) {
		return existente.dni;
	}

	// Crear cliente parcial
	const { data, error } = await supabase
		.from('clientes')
		.insert({
			dni,
			nombre_legal: cotizacion.cliente.nombre,
			direccion: cotizacion.cliente.direccion,
			rtn: cotizacion.cliente.rtn,
			estado: 1
		})
		.select()
		.single();

	if (error) throw error;

	clientes.push(data); // sincronizar frontend
	return data.dni;
}

function generarCodigo(correlativo) {
  const prefijo = "CT-";
  const correlativoFormateado = correlativo.toString().padStart(6, "0");

  return `${prefijo}${correlativoFormateado}`;
}

window.editarCamion = (e) => {
	cotizacion.camion = e.target.value;
};

function initDropdownDirecciones(valorSeleccionado = null) {
	if (choiceDireccion) choiceDireccion.destroy();

	const select = document.getElementById('selectDireccion');
	select.innerHTML = '';

	direcciones.forEach(d => {
		const opt = document.createElement('option');
		opt.value = d.direccion;
		opt.text = d.direccion;
		select.appendChild(opt);
	});

	// Si la dirección guardada no existe en catálogo, agregarla
	if (
		valorSeleccionado &&
		!direcciones.some(d => d.direccion === valorSeleccionado)
	) {
		const opt = document.createElement('option');
		opt.value = valorSeleccionado;
		opt.text = valorSeleccionado;
		select.appendChild(opt);
	}

	choiceDireccion = new Choices(select, {
		searchEnabled: true,
		removeItemButton: true,
		duplicateItemsAllowed: false,
		addChoices: true,
		addItemText: value => `Agregar "${value}" (presiona Enter para agregar)`,
		shouldSort: false,
		itemSelectText: ''
	});

	if (valorSeleccionado) {
		choiceDireccion.setChoiceByValue(valorSeleccionado);
	}
}

async function asegurarDireccion(direccionTexto) {
	if (!direccionTexto) return null;

	const { data: existente } = await supabase
		.from('direcciones')
		.select('*')
		.eq('direccion', direccionTexto)
		.limit(1)
		.maybeSingle();

	if (existente) return existente.id;

	const { data, error } = await supabase
		.from('direcciones')
		.insert({
			direccion: direccionTexto,
			estado: 1
		})
		.select()
		.single();

	// 23505: la dirección ya existe con otras mayúsculas (el índice único es sobre
	// lower(direccion)). Ya está en el catálogo y su id no se usa al guardar.
	if (error?.code === '23505') return null;
	if (error) throw error;

	direcciones.push(data); // sincroniza frontend
	return data.id;
}

function cambiarServicioEnCamion(event, camIdx, id_linea) {
	const id_servicio = parseInt(event.target.value);
	const cam = cotizacion.camiones[camIdx];
	if (!cam) return;
	const linea = cam.lineas.find(l => l.id_linea === id_linea);
	if (!linea) return;

	const servicio = servicios.find(s => s.id_servicio === id_servicio);
	const precioObj = (preciosPorCamion[cam.id_camion] || []).find(p => p.id_servicio === id_servicio);

	if (!servicio || !precioObj) return;

	linea.id_servicio = id_servicio;
	linea.nombre_servicio = servicio.servicio;
	linea.descripcion = servicio.descripcion || servicio.servicio;
	linea.codigo = precioObj.codigo || '';
	linea.precio_unitario = precioObj.precio || 0;
	linea.total_linea = redondeoBancario(linea.precio_unitario * (linea.cantidad || 1));

	recalcularTotales();
	renderCamionesUI();
}

async function cambiarCamion() {

	if (cotizacion.estado !== 7) return;

	const confirmar = await Swal.fire({
		title: '¿Cambiar el camión?',
		text: 'Se eliminarán todos los camiones y servicios agregados en esta cotización.',
		icon: 'warning',
		showCancelButton: true,
		confirmButtonText: 'Sí, cambiar',
		cancelButtonText: 'Cancelar',
		confirmButtonColor: '#dc3545'
	});

	if (!confirmar.isConfirmed) return;

	cotizacion.camiones = [];
	cotizacion.lineas = [];
	cotizacion.id_camion = null;
	cotizacion.camion = '';

	document.getElementById('selectCamion').disabled = false;

	const selectCamion = document.getElementById('selectCamion');

	if (choiceCamion) {
		choiceCamion.destroy();
	}

	selectCamion.innerHTML = '';

	camiones.forEach(c => {
		const option = document.createElement('option');
		option.value = c.id_camion;
		option.textContent = c.camion;
		selectCamion.appendChild(option);
	});

	choiceCamion = new Choices(selectCamion, {
		searchEnabled: true,
		itemSelectText: ''
	});
	
	choiceCamion.enable();

	recalcularTotales();
	renderCamionesUI();

	document.getElementById('btnCambiarCamion').style.display = 'none';

}

// Exponer algunas funciones al scope global para uso en atributos onclick (modulo)
window.agregarCamionSeleccionado = agregarCamionSeleccionado;
window.agregarLineaServicioEnCamion = agregarLineaServicioEnCamion;
window.eliminarCamionPorIndex = eliminarCamionPorIndex;
window.renderCamionesUI = renderCamionesUI;
window.cambiarServicioEnCamion = cambiarServicioEnCamion;
window.agregarServicioPorcentaje = agregarServicioPorcentaje;
window.cambiarModoServicioEspecial = cambiarModoServicioEspecial;
window.cotizacion = cotizacion;
window.redondeoBancario = redondeoBancario;
window.recalcularTotales = recalcularTotales;
window.contarLineasTotales = contarLineasTotales;
window.cambiarCamion = cambiarCamion;
