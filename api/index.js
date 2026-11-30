import express from 'express';
import { neon } from '@neondatabase/serverless';
import { randomUUID } from 'node:crypto';
import { maestros } from '../lib/maestros.js';

const sql = neon(process.env.DATABASE_URL);
const app = express();
app.use(express.json({ limit: '1mb' }));
const TABLAS = ['salidas', 'respuestas', 'reportes'];

app.get('/api/maestros', (_, res) => res.json(maestros));

// Recibe la cola de envío. Idempotente: reenviar el mismo id no duplica nada.
app.put('/api/sync/:tabla/:id', async (req, res) => {
  const { tabla, id } = req.params;
  if (!TABLAS.includes(tabla)) return res.status(400).json({ error: 'tabla desconocida' });
  const datos = JSON.stringify(req.body);
  if (tabla === 'salidas') {
    // la salida cambia de estado (EN_CAMPO -> CERRADA)
    await sql`insert into registros (id, tabla, datos) values (${id}, ${tabla}, ${datos}::jsonb)
              on conflict (id) do update set datos = excluded.datos, hora_servidor = now()`;
  } else {
    // respuestas y reportes no se modifican: los duplicados se ignoran
    await sql`insert into registros (id, tabla, datos) values (${id}, ${tabla}, ${datos}::jsonb)
              on conflict (id) do nothing`;
  }
  res.json({ ok: true });
});

// La base registra un reporte recibido por radio o satelital
app.post('/api/base/reporte', async (req, res) => {
  const id = randomUUID();
  const reporte = { id, salidaId: req.body.salidaId, medio: req.body.medio, contacto: true, origen: 'base', hora: new Date().toISOString() };
  await sql`insert into registros (id, tabla, datos) values (${id}, 'reportes', ${JSON.stringify(reporte)}::jsonb)`;
  res.json({ ok: true });
});

// Tablero de la base: el vencimiento del reporte se calcula aquí, no en el celular
app.get('/api/base', async (_, res) => {
  const filas = await sql`select tabla, datos from registros where tabla in ('salidas', 'reportes')`;
  const salidas = filas.filter((f) => f.tabla === 'salidas').map((f) => f.datos);
  const reportes = filas.filter((f) => f.tabla === 'reportes').map((f) => f.datos);
  const ahora = Date.now();
  res.json(salidas.map((s) => {
    const contactos = reportes.filter((r) => r.salidaId === s.id && r.contacto).map((r) => r.hora).sort();
    const ultimoReporte = contactos.at(-1) ?? s.horaInicio;
    const vencido = s.estado === 'EN_CAMPO' && ahora > new Date(ultimoReporte).getTime() + 3 * 3600e3;
    const conductor = maestros.trabajadores.find((t) => t.id === s.conductorId)?.nombre;
    return { ...s, conductor, ultimoReporte, vencido };
  }));
});

export default app;
