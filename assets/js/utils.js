// Fecha (YYYY-MM-DD) en la zona horaria del navegador.
// No usar toISOString(): devuelve la fecha UTC y en Honduras (UTC-6) adelanta un día desde las 18:00.
export function fechaLocalISO(fecha = new Date()) {
	const y = fecha.getFullYear();
	const m = String(fecha.getMonth() + 1).padStart(2, '0');
	const d = String(fecha.getDate()).padStart(2, '0');
	return `${y}-${m}-${d}`;
}
