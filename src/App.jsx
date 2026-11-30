import { useEffect, useState } from 'react';
import { useLiveQuery } from 'dexie-react-hooks';
import { db, guardar, uuid, ahora, sincronizar } from './db';
import { bloqueos } from './reglas';

const H3 = 3 * 3600e3;
const fmt = (iso) => (iso ? new Date(iso).toLocaleString('es-PE', { dateStyle: 'short', timeStyle: 'short' }) : '—');
const hhmm = (ms) => { const m = Math.floor(ms / 60000); return `${Math.floor(m / 60)} h ${String(m % 60).padStart(2, '0')} min`; };

function obtenerGPS() {
  return new Promise((res) => {
    if (!navigator.geolocation) return res(null);
    navigator.geolocation.getCurrentPosition(
      (p) => res({ lat: p.coords.latitude, lng: p.coords.longitude, precision: p.coords.accuracy }),
      () => res(null),
      { timeout: 8000, maximumAge: 60000 },
    );
  });
}

// Alarmas cada 3 h en el calendario del celular: suenan sin señal y con la app cerrada
function descargarICS(salida) {
  const f = (t) => new Date(t).toISOString().replace(/[-:]/g, '').split('.')[0] + 'Z';
  const ini = new Date(salida.horaInicio).getTime();
  const fin = salida.retornoPrevisto ? new Date(salida.retornoPrevisto).getTime() : ini + 12 * 3600e3;
  let eventos = '';
  for (let t = ini + H3, n = 1; t <= fin; t += H3, n++) {
    eventos += `BEGIN:VEVENT\r\nUID:${salida.id}-${n}\r\nDTSTAMP:${f(Date.now())}\r\nDTSTART:${f(t)}\r\nSUMMARY:Reporte de comunicación SST\r\nBEGIN:VALARM\r\nACTION:DISPLAY\r\nDESCRIPTION:Toca reportar a la base\r\nTRIGGER:PT0M\r\nEND:VALARM\r\nEND:VEVENT\r\n`;
  }
  const ics = `BEGIN:VCALENDAR\r\nVERSION:2.0\r\nPRODID:-//SST Campo//ES\r\n${eventos}END:VCALENDAR`;
  const a = document.createElement('a');
  a.href = URL.createObjectURL(new Blob([ics], { type: 'text/calendar' }));
  a.download = 'reportes-sst.ics';
  a.click();
}

export default function App() {
  const [vista, setVista] = useState('campo');
  return (
    <main>
      <nav>
        <button onClick={() => setVista('campo')} disabled={vista === 'campo'}>Campo</button>
        <button onClick={() => setVista('base')} disabled={vista === 'base'}>Base</button>
        <SyncBadge />
      </nav>
      {vista === 'campo' ? <Campo /> : <Base />}
    </main>
  );
}

function SyncBadge() {
  const pendientes = useLiveQuery(() => db.outbox.count(), [], 0);
  const [online, setOnline] = useState(navigator.onLine);
  useEffect(() => {
    const on = () => setOnline(true);
    const off = () => setOnline(false);
    window.addEventListener('online', on);
    window.addEventListener('offline', off);
    return () => { window.removeEventListener('online', on); window.removeEventListener('offline', off); };
  }, []);
  return (
    <span className="badge">
      {online ? 'En línea' : 'Sin conexión'} · {pendientes ? `${pendientes} pendientes` : 'todo sincronizado'}
    </span>
  );
}

function Campo() {
  const maestros = useLiveQuery(() => db.maestros.get('m'), []);
  const activa = useLiveQuery(() => db.salidas.where('estado').equals('EN_CAMPO').first(), []);

  async function descargar() {
    try {
      const data = await (await fetch('/api/maestros')).json();
      await db.maestros.put({ k: 'm', data, fecha: ahora() });
    } catch {
      alert('Sin conexión: preparar la salida necesita señal.');
    }
  }

  if (activa) return <EnCampo salida={activa} m={maestros?.data} />;
  return (
    <section>
      <p>
        Datos descargados: {maestros ? fmt(maestros.fecha) : 'nunca'}{' '}
        <button onClick={descargar}>Preparar salida (descargar)</button>
      </p>
      {maestros && <NuevaSalida m={maestros.data} />}
    </section>
  );
}

function NuevaSalida({ m }) {
  const [equipo, setEquipo] = useState([]);
  const [conductorId, setConductor] = useState('');
  const [vehiculoId, setVehiculo] = useState('');
  const [ruta, setRuta] = useState('');
  const [retorno, setRetorno] = useState('');
  const [resp, setResp] = useState({});

  const b = bloqueos({ m, equipo, conductorId, vehiculoId, resp });
  if (!ruta.trim()) b.push('Indica la ruta');
  if (!retorno) b.push('Indica la hora prevista de retorno');

  const marcar = (id, cambios) => setResp((r) => ({ ...r, [id]: { ...r[id], ...cambios } }));
  const toggle = (id) => setEquipo((e) => (e.includes(id) ? e.filter((x) => x !== id) : [...e, id]));

  async function iniciar() {
    const gps = await obtenerGPS();
    const salidaId = uuid();
    for (const c of m.controles) {
      await guardar('respuestas', { id: uuid(), salidaId, controlId: c.id, ...resp[c.id], hora: ahora(), gps });
    }
    await guardar('salidas', {
      id: salidaId, estado: 'EN_CAMPO', equipo, conductorId, vehiculoId, ruta,
      retornoPrevisto: new Date(retorno).toISOString(), horaInicio: ahora(), gps,
    });
    sincronizar();
  }

  return (
    <>
      <h2>Nueva salida</h2>
      <h3>Equipo</h3>
      {m.trabajadores.map((t) => (
        <label key={t.id} className="fila">
          <input type="checkbox" checked={equipo.includes(t.id)} onChange={() => toggle(t.id)} /> {t.nombre} · {t.empresa}
        </label>
      ))}
      <select value={conductorId} onChange={(e) => setConductor(e.target.value)}>
        <option value="">Conductor…</option>
        {m.trabajadores.map((t) => <option key={t.id} value={t.id}>{t.nombre}</option>)}
      </select>
      <select value={vehiculoId} onChange={(e) => setVehiculo(e.target.value)}>
        <option value="">Vehículo…</option>
        {m.vehiculos.map((v) => <option key={v.id} value={v.id}>{v.placa}</option>)}
      </select>
      <input placeholder="Ruta" value={ruta} onChange={(e) => setRuta(e.target.value)} />
      <label>
        Retorno previsto <input type="datetime-local" value={retorno} onChange={(e) => setRetorno(e.target.value)} />
      </label>

      {['Conducción de vehículos', 'Trabajo remoto'].map((f) => (
        <div key={f}>
          <h3>{f}</h3>
          {m.controles.filter((c) => c.formulario === f).map((c) => (
            <div key={c.id} className="control">
              <p>{c.texto}</p>
              {[['CONFORMA', 'Conforma'], ['NO_CONFORMA', 'No conforma'], ['NA', 'N/A']].map(([v, l]) => (
                <button key={v} className={resp[c.id]?.valor === v ? 'sel' : ''} onClick={() => marcar(c.id, { valor: v })}>{l}</button>
              ))}
              {resp[c.id]?.valor === 'NA' && (
                <input placeholder="Motivo del N/A" value={resp[c.id].motivo || ''} onChange={(e) => marcar(c.id, { motivo: e.target.value })} />
              )}
            </div>
          ))}
        </div>
      ))}

      {b.length ? <ul className="bloqueo">{b.map((x) => <li key={x}>{x}</li>)}</ul> : <p className="ok">Todo conforme</p>}
      <button className="primario" disabled={b.length > 0} onClick={iniciar}>Iniciar salida</button>
    </>
  );
}

function EnCampo({ salida, m }) {
  const reportes = useLiveQuery(() => db.reportes.where('salidaId').equals(salida.id).sortBy('hora'), [salida.id], []);
  const [medio, setMedio] = useState('Radio');
  const [, setTick] = useState(0);
  useEffect(() => {
    const i = setInterval(() => setTick((x) => x + 1), 1000);
    return () => clearInterval(i);
  }, []);

  const ultimo = reportes.filter((r) => r.contacto).at(-1)?.hora ?? salida.horaInicio;
  const restante = new Date(ultimo).getTime() + H3 - Date.now();
  const ultimoFallido = reportes.length > 0 && !reportes.at(-1).contacto;
  const conductor = m?.trabajadores.find((t) => t.id === salida.conductorId)?.nombre;

  async function reportar(contacto) {
    const gps = await obtenerGPS();
    await guardar('reportes', { id: uuid(), salidaId: salida.id, hora: ahora(), medio, contacto, origen: 'campo', gps });
    sincronizar();
  }

  async function cerrar() {
    if (!confirm('¿Cerrar la salida (retorno)?')) return;
    await guardar('salidas', { ...salida, estado: 'CERRADA', horaRetorno: ahora() });
    sincronizar();
  }

  return (
    <section>
      <h2>En campo · {salida.ruta}</h2>
      <p>Conductor: {conductor} · Retorno previsto: {fmt(salida.retornoPrevisto)}</p>

      <div className={restante < 0 ? 'reloj alerta' : 'reloj'}>
        {restante < 0 ? `Reporte vencido hace ${hhmm(-restante)}` : `Próximo reporte en ${hhmm(restante)}`}
      </div>
      {(restante < 0 || ultimoFallido) && (
        <p className="alerta">Reintenta cada 5 minutos. Si no se restablece el contacto, activa el plan de respuesta a emergencias.</p>
      )}

      <select value={medio} onChange={(e) => setMedio(e.target.value)}>
        {['Radio', 'Satelital', 'Celular / WhatsApp', 'App'].map((x) => <option key={x}>{x}</option>)}
      </select>
      <button className="primario" onClick={() => reportar(true)}>Reporte hecho: contacto OK</button>
      <button onClick={() => reportar(false)}>Sin contacto (intento fallido)</button>
      <button onClick={() => descargarICS(salida)}>Agregar alarmas al calendario</button>

      <details>
        <summary>Plan de emergencia</summary>
        <pre>{m?.planEmergencia}</pre>
      </details>

      <h3>Reportes</h3>
      <ul>
        {reportes.map((r) => <li key={r.id}>{fmt(r.hora)} · {r.medio} · {r.contacto ? 'Contacto OK' : 'Sin contacto'}</li>)}
      </ul>
      <button onClick={cerrar}>Retorno: cerrar salida</button>
    </section>
  );
}

function Base() {
  const [lista, setLista] = useState(null);
  const cargar = () => fetch('/api/base').then((r) => r.json()).then(setLista).catch(() => setLista(null));

  useEffect(() => {
    cargar();
    const i = setInterval(cargar, 30000);
    return () => clearInterval(i);
  }, []);

  async function recibido(salidaId) {
    const medio = prompt('Medio por el que llegó el reporte (Radio, Satelital, Celular)', 'Radio');
    if (!medio) return;
    await fetch('/api/base/reporte', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ salidaId, medio }),
    });
    cargar();
  }

  if (!lista) return <p>El panel de base necesita conexión.</p>;
  const activas = lista.filter((s) => s.estado === 'EN_CAMPO');

  return (
    <section>
      <h2>Salidas en campo</h2>
      {!activas.length && <p>No hay salidas activas.</p>}
      <table>
        <thead>
          <tr><th>Ruta</th><th>Conductor</th><th>Último contacto</th><th>Estado</th><th></th></tr>
        </thead>
        <tbody>
          {activas.map((s) => (
            <tr key={s.id} className={s.vencido ? 'fila-alerta' : ''}>
              <td>{s.ruta}</td>
              <td>{s.conductor}</td>
              <td>{fmt(s.ultimoReporte)}</td>
              <td>{s.vencido ? 'Sin reporte: activar protocolo' : 'En plazo'}</td>
              <td><button onClick={() => recibido(s.id)}>Reporte recibido</button></td>
            </tr>
          ))}
        </tbody>
      </table>
    </section>
  );
}
