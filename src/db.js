import Dexie from 'dexie';

export const db = new Dexie('sst_campo');
db.version(1).stores({
  maestros: 'k',
  salidas: 'id, estado',
  respuestas: 'id, salidaId',
  reportes: 'id, salidaId',
  outbox: '++seq',
});

export const uuid = () => crypto.randomUUID();
export const ahora = () => new Date().toISOString();

// Guarda localmente y deja el registro en la cola, en una sola transacción
export async function guardar(tabla, registro) {
  await db.transaction('rw', db.table(tabla), db.outbox, async () => {
    await db.table(tabla).put(registro);
    await db.outbox.add({ tabla, id: registro.id });
  });
}

let enCurso = false;
export async function sincronizar() {
  if (enCurso || !navigator.onLine) return;
  enCurso = true;
  try {
    for (const item of await db.outbox.orderBy('seq').toArray()) {
      const registro = await db.table(item.tabla).get(item.id);
      const r = await fetch(`/api/sync/${item.tabla}/${item.id}`, {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(registro),
      });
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
