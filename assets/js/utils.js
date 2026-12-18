// Fecha (YYYY-MM-DD) en la zona horaria del navegador.
// No usar toISOString(): devuelve la fecha UTC y en Honduras (UTC-6) adelanta un día desde las 18:00.
export function fechaLocalISO(fecha = new Date()) {
	const y = fecha.getFullYear();
	const m = String(fecha.getMonth() + 1).padStart(2, '0');
	const d = String(fecha.getDate()).padStart(2, '0');
	return `${y}-${m}-${d}`;
}

// Una fila de cotizacion_detalle con id_servicio NULL es la "línea-camión" de
// compatibilidad solo si no lleva montos. Si tiene cantidad, precio o total es un
// servicio escrito a mano (se agregó sin elegir uno del catálogo) y es parte de la cotización.
export function esLineaCamion(d) {
	return d.id_servicio == null && !Number(d.cantidad) && !Number(d.precio_unitario) && !Number(d.total_linea);
}

// Indexa precios activos por la clave indicada. Si una clave tiene varios precios
// (mismo camión+servicio con rangos de fechas distintos), se queda con el vigente hoy
// o, si ninguno lo está, con el de fecha de inicio más reciente.
export function indexarPreciosVigentes(precios, clave) {
	const hoy = fechaLocalISO();
	const esVigente = p => p.fecha_inicio <= hoy && p.fecha_fin >= hoy;
	const mapa = {};

	(precios || []).forEach(p => {
		const k = clave(p);
		const actual = mapa[k];
		if (!actual || (!esVigente(actual) && (esVigente(p) || p.fecha_inicio > actual.fecha_inicio))) {
			mapa[k] = p;
		}
	});

	return mapa;
}
