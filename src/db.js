import Dexie from 'dexie';

export const db = new Dexie('sst_campo');
db.version(4).stores({
  acciones: 'id, accionId, salidaId',
  maestros: 'k',
  salidas: 'id, estado',
  respuestas: 'id, salidaId',
  reportes: 'id, salidaId',
  preusos: 'id, vehiculoId, conductorId',
  novedades: 'id, trabajadorId',
  outbox: '++seq',
});

export const uuid = () => crypto.randomUUID();
export const ahora = () => new Date().toISOString();

// ---------- Sesión (queda guardada en el celular para trabajar sin señal) ----------
export function leerSesion() {
  try {
    const s = JSON.parse(localStorage.getItem('sesion'));
    return s && s.exp > Date.now() ? s : null;
  } catch {
    return null;
  }
}
export const guardarSesion = (s) => localStorage.setItem('sesion', JSON.stringify(s));
export const borrarSesion = () => localStorage.removeItem('sesion');

export function api(ruta, opciones = {}) {
  const s = leerSesion();
  return fetch(ruta, {
    ...opciones,
    headers: {
      'Content-Type': 'application/json',
      ...(s ? { Authorization: `Bearer ${s.token}` } : {}),
      ...opciones.headers,
    },
  });
}

export async function descargarMaestros() {
  const r = await api('/api/maestros');
  if (!r.ok) throw new Error(`El servidor respondió ${r.status}`);
  await db.maestros.put({ k: 'm', data: await r.json(), fecha: ahora() });
}

export async function descargarPreusos() {
  const r = await api('/api/preusos');
  if (!r.ok) throw new Error(`El servidor respondió ${r.status}`);
  await db.preusos.bulkPut(await r.json());
}

export async function descargarNovedades() {
  const r = await api('/api/novedades');
  if (!r.ok) throw new Error(`El servidor respondió ${r.status}`);
  await db.novedades.bulkPut(await r.json());
}

// ---------- Guardado local + cola de envío ----------
export async function guardar(tabla, registro) {
  await db.transaction('rw', db.table(tabla), db.outbox, async () => {
    await db.table(tabla).put(registro);
    await db.outbox.add({ tabla, id: registro.id });
  });
}

let enCurso = false;
export async function sincronizar() {
  if (enCurso || !navigator.onLine || !leerSesion()) return;
  enCurso = true;
  try {
    for (const item of await db.outbox.orderBy('seq').toArray()) {
      const registro = await db.table(item.tabla).get(item.id);
      const r = await api(`/api/sync/${item.tabla}/${item.id}`, { method: 'PUT', body: JSON.stringify(registro) });
      if (!r.ok) break; // se reintenta en el próximo ciclo, respetando el orden
      await db.outbox.delete(item.seq);
    }
  } catch {
    // sin red: se reintenta después
  } finally {
    enCurso = false;
  }
}

window.addEventListener('online', sincronizar);
document.addEventListener('visibilitychange', () => document.visibilityState === 'visible' && sincronizar());
setInterval(sincronizar, 30000);

export async function descargarMisSalidas() {
  const r = await api('/api/mis-salidas');
  if (!r.ok) throw new Error(`El servidor respondió ${r.status}`);
  const { salidas, reportes } = await r.json();
  const pendientes = new Set((await db.outbox.toArray()).map((o) => o.id));
  const vigentes = new Set(salidas.map((s) => s.id));
  await db.transaction('rw', db.salidas, db.reportes, async () => {
    await db.salidas.bulkPut(salidas.filter((s) => !pendientes.has(s.id)));
    await db.reportes.bulkPut(reportes.filter((x) => !pendientes.has(x.id)));
    // Si se cerró desde otro dispositivo, aquí también se cierra
    await db.salidas.where('estado').equals('EN_CAMPO')
      .filter((s) => !vigentes.has(s.id) && !pendientes.has(s.id))
      .modify({ estado: 'CERRADA' });
  });
}
