export const hoy = () => new Date().toISOString().slice(0, 10);
export const diasHasta = (f) => Math.ceil((new Date(f) - new Date(hoy())) / 864e5);
const vigente = (f) => !!f && f >= hoy();

export function faltasTrabajador(t, conduce) {
  const f = [];
  if (!vigente(t.sctr)) f.push('SCTR');
  if (!vigente(t.aptitud)) f.push('Aptitud médica');
  if (!vigente(t.induccion)) f.push('Inducción');
  if (conduce) {
    if (!vigente(t.licenciaMTC)) f.push('Licencia MTC');
    if (!vigente(t.licenciaInterna)) f.push('Licencia Interna');
  }
  return f;
}

export function bloqueos({ m, equipo, conductorId, vehiculoId, resp, preuso }) {
  const b = [];
  const miembros = m.trabajadores.filter((t) => equipo.includes(t.id));

  if (!miembros.length) b.push('Selecciona el equipo');
  if (!conductorId) b.push('Selecciona el conductor');
  else if (!equipo.includes(conductorId)) b.push('El conductor debe ser parte del equipo');

  const vehiculo = m.vehiculos.find((v) => v.id === vehiculoId);
  if (!vehiculo) b.push('Selecciona el vehículo');
  else if (!vigente(vehiculo.soat)) b.push(`Vehículo ${vehiculo.placa}: SOAT vencido`);

  if (vehiculo && conductorId) {
    if (!preuso) b.push('Pre-uso del vehículo: esperando al conductor');
    else if (preuso.resultado !== 'APTO') b.push(`Pre-uso NO APTO: ${preuso.fallasCriticas.join(', ')}`);
  }

  for (const t of miembros) {
    const f = faltasTrabajador(t, t.id === conductorId);
    if (f.length) b.push(`${t.nombre}: ${f.join(', ')} vencido o faltante`);
  }
  if (miembros.length && !miembros.some((t) => vigente(t.primerosAuxilios)))
    b.push('Nadie del equipo tiene primeros auxilios y RCP vigentes');

  const sinResponder = m.controles.filter((c) => !resp[c.id]?.valor).length;
  if (sinResponder) b.push(`Faltan responder ${sinResponder} controles`);
  for (const c of m.controles) {
    const r = resp[c.id];
    if (r?.valor === 'NO_CONFORMA') b.push(`No conforma, corregir antes de salir: ${c.texto}`);
    if (r?.valor === 'NA' && !r.motivo?.trim()) b.push(`N/A sin motivo: ${c.texto}`);
  }
  return b;
}
