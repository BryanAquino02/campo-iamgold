import express from 'express';
import { neon } from '@neondatabase/serverless';
import { randomUUID } from 'node:crypto';
import { maestros } from '../lib/maestros.js';
import { usuarios } from '../lib/usuarios.js';
import { firmar, verificar, hashPin } from '../lib/auth.js';

let conexion;
const sql = (strings, ...valores) => (conexion ??= neon(process.env.DATABASE_URL))(strings, ...valores);

const app = express();
app.use(express.json({ limit: '2mb' }));

// Quién puede registrar en cada tabla
const PERMISOS_SYNC = {
  salidas: ['supervisor'],
  respuestas: ['supervisor'],
  reportes: ['supervisor'],
  preusos: ['supervisor', 'trabajador'],
  novedades: ['supervisor', 'trabajador'],
  acciones: ['supervisor', 'ingsst'],
};

const requiere = (...roles) => (req, res, next) => {
  const u = verificar(req.headers.authorization?.replace('Bearer ', ''));
  if (!u) return res.status(401).json({ error: 'Sesión no válida' });
  if (roles.length && !roles.includes(u.rol)) return res.status(403).json({ error: 'Sin permiso' });
  req.usuario = u;
  next();
};

app.post('/api/login', (req, res) => {
  const { dni, pin } = req.body || {};
  const u = usuarios.find((x) => x.dni === String(dni ?? '').trim());
  if (!u || u.pinHash !== hashPin(String(pin ?? ''))) return res.status(401).json({ error: 'DNI o PIN incorrecto' });
  const exp = Date.now() + 30 * 864e5;
  const usuario = { id: u.id, nombre: u.nombre, rol: u.rol, trabajadorId: u.trabajadorId };
  res.json({ token: firmar({ ...usuario, exp }), usuario, exp });
});

// El trabajador solo recibe su propia ficha (más vehículos y check list para el pre-uso)
app.get('/api/maestros', requiere(), (req, res) => {
  const { rol, trabajadorId } = req.usuario;
  if (rol === 'supervisor') return res.json(maestros);
  res.json({ ...maestros, trabajadores: maestros.trabajadores.filter((t) => t.id === trabajadorId) });
});

app.put('/api/sync/:tabla/:id', requiere(), async (req, res) => {
  const { tabla, id } = req.params;
  const roles = PERMISOS_SYNC[tabla];
  if (!roles) return res.status(400).json({ error: 'tabla desconocida' });
  if (!roles.includes(req.usuario.rol)) return res.status(403).json({ error: 'Sin permiso' });

  const duenio = tabla === 'preusos' ? req.body.conductorId : tabla === 'novedades' ? req.body.trabajadorId : null;
  if (duenio !== null && duenio !== req.usuario.trabajadorId)
    return res.status(403).json({ error: 'Solo puedes registrar reportes a tu nombre' });

  if (tabla === 'acciones' && req.body.tipo === 'CERRADA' && req.usuario.rol !== 'ingsst')
    return res.status(403).json({ error: 'Solo el Ing. SST cierra acciones' });

  const datos = JSON.stringify({ ...req.body, registradoPor: req.usuario.id });
  if (tabla === 'salidas') {
    await sql`insert into registros (id, tabla, datos) values (${id}, ${tabla}, ${datos}::jsonb)
              on conflict (id) do update set datos = excluded.datos, hora_servidor = now()`;
  } else {
    await sql`insert into registros (id, tabla, datos) values (${id}, ${tabla}, ${datos}::jsonb)
              on conflict (id) do nothing`;
  }
  res.json({ ok: true });
});

// Pre-usos de las últimas 24 h, para que el supervisor los vea al armar la salida
app.get('/api/preusos', requiere('supervisor'), async (_, res) => {
  const filas = await sql`select datos from registros
                          where tabla = 'preusos' and hora_servidor > now() - interval '24 hours'`;
  res.json(filas.map((f) => f.datos));
});

// Reportes de los trabajadores (la lista no incluye la foto; se pide aparte)
const LECTORES = ['supervisor', 'consultor', 'ingsst', 'consulta'];

app.get('/api/novedades', requiere(...LECTORES), async (_, res) => {
  const filas = await sql`select datos - 'foto' as datos, ((datos->>'foto') is not null) as tiene_foto from registros
                          where tabla = 'novedades' and hora_servidor > now() - interval '24 hours'`;
  res.json(filas.map((f) => ({ ...f.datos, tieneFoto: f.tiene_foto })));
});

app.get('/api/novedades/:id/foto', requiere(...LECTORES), async (req, res) => {
  const [f] = await sql`select datos->>'foto' as foto from registros where id = ${req.params.id} and tabla = 'novedades'`;
  res.json({ foto: f?.foto ?? null });
});

app.post('/api/base/reporte', requiere('consultor', 'ingsst'), async (req, res) => {
  const id = randomUUID();
  const reporte = {
    id, salidaId: req.body.salidaId, medio: req.body.medio, contacto: true, origen: 'base',
    hora: new Date().toISOString(), registradoPor: req.usuario.id,
  };
  await sql`insert into registros (id, tabla, datos) values (${id}, 'reportes', ${JSON.stringify(reporte)}::jsonb)`;
  res.json({ ok: true });
});

app.get('/api/base', requiere('consultor', 'ingsst', 'consulta'), async (req, res) => {
  const filas = await sql`select tabla, datos from registros where tabla in ('salidas', 'reportes')`;
  const salidas = filas.filter((f) => f.tabla === 'salidas').map((f) => f.datos);
  const reportes = filas.filter((f) => f.tabla === 'reportes').map((f) => f.datos);
  const ahora = Date.now();
  res.json(salidas.map((s) => {
    const contactos = reportes.filter((r) => r.salidaId === s.id && r.contacto).map((r) => r.hora).sort();
    const ultimoReporte = contactos.at(-1) ?? s.horaInicio;
    const vencido = s.estado === 'EN_CAMPO' && ahora > new Date(ultimoReporte).getTime() + 3 * 3600e3;
    const conductor = req.usuario.rol === 'consulta' ? '—' : maestros.trabajadores.find((t) => t.id === s.conductorId)?.nombre;
    return { ...s, conductor, ultimoReporte, vencido };
  }));
});

// Salidas en curso del supervisor (para continuar desde otro dispositivo)
app.get('/api/mis-salidas', requiere('supervisor'), async (req, res) => {
  const filas = await sql`select datos from registros
                          where tabla = 'salidas' and datos->>'estado' = 'EN_CAMPO' and datos->>'registradoPor' = ${req.usuario.id}`;
  const salidas = filas.map((f) => f.datos);
  const ids = new Set(salidas.map((s) => s.id));
  const todos = await sql`select datos from registros where tabla = 'reportes'`;
  const reportes = todos.map((f) => f.datos).filter((r) => ids.has(r.salidaId));
  res.json({ salidas, reportes });
});

// Acciones correctivas (Parte B): cada cambio es un registro nuevo, nada se edita ni se borra
const LECTORES_ACC = ['supervisor', 'consultor', 'ingsst', 'consulta'];

app.get('/api/acciones', requiere(...LECTORES_ACC), async (_, res) => {
  const filas = await sql`select datos - 'foto' as datos, ((datos->>'foto') is not null) as tiene_foto from registros
                          where tabla = 'acciones' order by hora_servidor desc limit 1000`;
  res.json(filas.map((f) => ({ ...f.datos, tieneFoto: f.tiene_foto })));
});

app.get('/api/acciones/:id/foto', requiere(...LECTORES_ACC), async (req, res) => {
  const [f] = await sql`select datos->>'foto' as foto from registros where id = ${req.params.id} and tabla = 'acciones'`;
  res.json({ foto: f?.foto ?? null });
});


// Detalle de una salida para revisión (Consultor SST, Ing. SST y Consulta)
const vigenteHoy = (f) => !!f && f >= new Date().toISOString().slice(0, 10);
function faltasDe(t, conduce) {
  const f = [];
  if (!vigenteHoy(t.sctr)) f.push('SCTR');
  if (!vigenteHoy(t.aptitud)) f.push('Aptitud médica');
  if (!vigenteHoy(t.induccion)) f.push('Inducción');
  if (conduce) {
    if (!vigenteHoy(t.licenciaMTC)) f.push('Licencia MTC');
    if (!vigenteHoy(t.licenciaInterna)) f.push('Licencia Interna');
  }
  return f;
}

app.get('/api/salidas/:id/detalle', requiere('consultor', 'ingsst', 'consulta'), async (req, res) => {
  const { id } = req.params;
  const sinNombres = req.usuario.rol === 'consulta'; // "registro, no culpa": Consulta ve agregados, sin nombres
  const [fila] = await sql`select datos from registros where id = ${id} and tabla = 'salidas'`;
  if (!fila) return res.status(404).json({ error: 'Salida no encontrada' });
  const s = fila.datos;

  const [filasResp, filasRep, filasPre, filasAcc, filasNov] = await Promise.all([
    sql`select datos from registros where tabla = 'respuestas' and datos->>'salidaId' = ${id}`,
    sql`select datos from registros where tabla = 'reportes' and datos->>'salidaId' = ${id}`,
    sql`select datos from registros where id = ${s.preusoId ?? ''} and tabla = 'preusos'`,
    sql`select datos - 'foto' as datos from registros where tabla = 'acciones' order by hora_servidor limit 2000`,
    sql`select datos - 'foto' as datos from registros where tabla = 'novedades' and datos->>'hora' >= ${s.horaInicio ?? ''} limit 500`,
  ]);

  const equipo = (s.equipo || []).map((tid, i) => {
    const t = maestros.trabajadores.find((x) => x.id === tid);
    const faltas = t ? faltasDe(t, tid === s.conductorId) : ['Sin ficha'];
    return { nombre: sinNombres ? `Persona ${i + 1}` : (t?.nombre ?? tid), conductor: tid === s.conductorId, habilitado: !faltas.length, faltas };
  });

  const v = maestros.vehiculos.find((x) => x.id === s.vehiculoId);
  const vehiculo = v && { placa: v.placa, soatVigente: vigenteHoy(v.soat) };

  const p = filasPre[0]?.datos;
  const preuso = p && {
    resultado: p.resultado, hora: p.hora, placa: p.placa, observaciones: p.observaciones,
    conductor: sinNombres ? null : p.conductor,
    fallas: Object.entries(p.items || {}).filter(([, val]) => val === 'FALLA').map(([k]) => maestros.preuso.find((i) => i.id === k)?.texto ?? k),
  };

  const respuestas = filasResp.map((f) => f.datos);
  const controles = maestros.controles.map((c) => ({
    id: c.id, texto: c.texto, formulario: c.formulario, critico: !!c.critico,
    historial: respuestas.filter((r) => r.controlId === c.id).sort((a, b) => a.hora.localeCompare(b.hora))
      .map((r) => ({ valor: r.valor, motivo: r.motivo, tipo: r.tipo, hora: r.hora })),
  }));

  const reportes = filasRep.map((f) => f.datos).sort((a, b) => a.hora.localeCompare(b.hora))
    .map((r) => ({ hora: r.hora, medio: r.medio, contacto: r.contacto, origen: r.origen }));
  const contactos = reportes.filter((r) => r.contacto).map((r) => r.hora);
  const ultimoContacto = contactos.at(-1) ?? s.horaInicio;
  const vencido = s.estado === 'EN_CAMPO' && Date.now() > new Date(ultimoContacto).getTime() + 3 * 3600e3;

  const todos = filasAcc.map((f) => f.datos);
  const ids = new Set(todos.filter((a) => a.tipo === 'CREADA' && a.salidaId === id).map((a) => a.accionId));
  const acciones = todos.filter((a) => ids.has(a.accionId)).map(({ registradoPor, foto, ...resto }) => resto);

  const novedades = filasNov.map((f) => f.datos)
    .filter((n) => (s.equipo || []).includes(n.trabajadorId) && (!s.horaRetorno || n.hora <= s.horaRetorno))
    .sort((a, b) => a.hora.localeCompare(b.hora))
    .map((n) => ({ hora: n.hora, tipoEtiqueta: n.tipoEtiqueta, urgente: n.urgente, descripcion: n.descripcion, gps: n.gps, trabajador: sinNombres ? null : n.trabajador }));

  res.json({
    salida: { id: s.id, ruta: s.ruta, estado: s.estado, horaInicio: s.horaInicio, horaRetorno: s.horaRetorno, retornoPrevisto: s.retornoPrevisto },
    ultimoContacto, vencido, equipo, vehiculo, preuso, controles, reportes, acciones, novedades,
  });
});


export default app;
