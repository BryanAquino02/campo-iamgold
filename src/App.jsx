import { useEffect, useState } from 'react';
import { useLiveQuery } from 'dexie-react-hooks';
import { db, guardar, uuid, ahora, sincronizar, api, leerSesion, guardarSesion, borrarSesion, descargarMaestros, descargarPreusos } from './db';
import { bloqueos, faltasTrabajador, diasHasta } from './reglas';
import { VISTAS, ETIQUETAS, puede } from './permisos';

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
  const [sesion, setSesion] = useState(leerSesion);
  const [vista, setVista] = useState(null);

  if (!sesion) return <Login onLogin={setSesion} />;

  const { usuario } = sesion;
  const vistas = VISTAS[usuario.rol] || [];
  const actual = vistas.includes(vista) ? vista : vistas[0];

  async function salir() {
    const pendientes = await db.outbox.count();
    if (pendientes) {
      alert(`Hay ${pendientes} registros sin sincronizar. Conéctate y espera a que se envíen antes de cerrar sesión.`);
      return;
    }
    await db.maestros.clear();
    borrarSesion();
    setSesion(null);
  }

  return (
    <main>
      <nav>
        {vistas.map((v) => (
          <button key={v} onClick={() => setVista(v)} disabled={v === actual}>{ETIQUETAS[v]}</button>
        ))}
        <SyncBadge />
      </nav>
      <p>
        {usuario.nombre} · {ETIQUETAS[usuario.rol]} <button onClick={salir}>Cerrar sesión</button>
      </p>
      {actual === 'estado' && <MiEstado usuario={usuario} />}
      {actual === 'campo' && <Campo />}
      {actual === 'base' && <Base usuario={usuario} />}
      {actual === 'preuso' && <PreUso usuario={usuario} />}
    </main>
  );
}

function Login({ onLogin }) {
  const [dni, setDni] = useState('');
  const [pin, setPin] = useState('');
  const [error, setError] = useState('');

  async function entrar(e) {
    e.preventDefault();
    setError('');
    try {
      const r = await fetch('/api/login', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ dni, pin }),
      });
      if (!r.ok) throw new Error(r.status === 401 ? 'DNI o PIN incorrecto' : `Error ${r.status}`);
      const s = await r.json();
      guardarSesion(s);
      onLogin(s);
      sincronizar();
    } catch (err) {
      setError(navigator.onLine ? err.message : 'Para iniciar sesión se necesita señal. Luego la sesión funciona sin conexión.');
    }
  }

  return (
    <form onSubmit={entrar}>
      <h2>Ingresar</h2>
      <input placeholder="DNI" inputMode="numeric" value={dni} onChange={(e) => setDni(e.target.value)} />
      <input placeholder="PIN" type="password" inputMode="numeric" value={pin} onChange={(e) => setPin(e.target.value)} />
      <button className="primario">Entrar</button>
      {error && <p className="bloqueo">{error}</p>}
    </form>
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

function MiEstado({ usuario }) {
  const maestros = useLiveQuery(() => db.maestros.get('m'), []);
  useEffect(() => { descargarMaestros().catch(() => {}); }, []); // sin señal usa lo guardado

  const t = maestros?.data.trabajadores.find((x) => x.id === usuario.trabajadorId);
  if (!t) return <p>{maestros ? 'Tu usuario no tiene una ficha de trabajador asociada.' : 'Conéctate una vez para descargar tu ficha.'}</p>;

  const faltas = faltasTrabajador(t, !!t.licenciaMTC);
  const requisitos = [
    ['SCTR', t.sctr], ['Aptitud médica', t.aptitud], ['Inducción', t.induccion],
    ['Licencia MTC', t.licenciaMTC], ['Licencia Interna', t.licenciaInterna], ['Primeros auxilios y RCP', t.primerosAuxilios],
  ].filter(([, f]) => f);

  return (
    <section>
      <h2>{t.nombre}</h2>
      <p className={faltas.length ? 'reloj alerta' : 'reloj ok'}>{faltas.length ? 'NO HABILITADO' : 'HABILITADO'}</p>
      {faltas.length > 0 && <p className="bloqueo">Falta o vencido: {faltas.join(', ')}</p>}
      <table>
        <thead><tr><th>Requisito</th><th>Vence</th><th>Estado</th></tr></thead>
        <tbody>
          {requisitos.map(([nombre, f]) => {
            const dias = diasHasta(f);
            return (
              <tr key={nombre} className={dias < 0 ? 'fila-alerta' : ''}>
                <td>{nombre}</td>
                <td>{f}</td>
                <td>{dias < 0 ? 'Vencido' : dias <= 30 ? `Vence en ${dias} días` : 'Vigente'}</td>
              </tr>
            );
          })}
        </tbody>
      </table>
    </section>
  );
}

function Campo() {
  const maestros = useLiveQuery(() => db.maestros.get('m'), []);
  const activa = useLiveQuery(() => db.salidas.where('estado').equals('EN_CAMPO').first(), []);

  async function descargar() {
    try {
      await descargarMaestros();
    } catch (e) {
      alert(navigator.onLine ? `No se pudo descargar: ${e.message}` : 'Sin conexión: preparar la salida necesita señal.');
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

const VIGENCIA_PREUSO = 12 * 3600e3;

function NuevaSalida({ m }) {
  const [equipo, setEquipo] = useState([]);
  const [conductorId, setConductor] = useState('');
  const [vehiculoId, setVehiculo] = useState('');
  const [ruta, setRuta] = useState('');
  const [retorno, setRetorno] = useState('');
  const [resp, setResp] = useState({});

  // Trae los pre-usos del servidor cada 10 s mientras haya señal
  useEffect(() => {
    const traer = () => descargarPreusos().catch(() => {});
    traer();
    const i = setInterval(traer, 10000);
    return () => clearInterval(i);
  }, []);

  // Último pre-uso válido (12 h) de ese conductor para ese vehículo
  const preuso = useLiveQuery(async () => {
    if (!vehiculoId || !conductorId) return null;
    const lista = await db.preusos.where('vehiculoId').equals(vehiculoId).toArray();
    return lista
      .filter((p) => p.conductorId === conductorId && Date.now() - new Date(p.hora).getTime() < VIGENCIA_PREUSO)
      .sort((a, b) => a.hora.localeCompare(b.hora))
      .at(-1) ?? null;
  }, [vehiculoId, conductorId], null);

  const b = bloqueos({ m, equipo, conductorId, vehiculoId, resp, preuso });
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
      id: salidaId, estado: 'EN_CAMPO', equipo, conductorId, vehiculoId, preusoId: preuso.id, ruta,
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

      {vehiculoId && conductorId && (
        <p className={!preuso ? '' : preuso.resultado === 'APTO' ? 'ok' : 'bloqueo'}>
          {!preuso
            ? '⏳ Pre-uso: esperando al conductor…'
            : `${preuso.resultado === 'APTO' ? '✅ Pre-uso APTO' : '⛔ Pre-uso NO APTO'} · ${preuso.conductor} · ${fmt(preuso.hora)}${preuso.observaciones ? ` · ${preuso.observaciones}` : ''}`}
        </p>
      )}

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

function Base({ usuario }) {
  const [lista, setLista] = useState(null);
  const [error, setError] = useState('');
  const puedeMarcar = puede(usuario.rol, 'marcarReporte');

  const cargar = () =>
    api('/api/base')
      .then((r) => { if (!r.ok) throw new Error(`El servidor respondió ${r.status}`); return r.json(); })
      .then((l) => { setLista(l); setError(''); })
      .catch((e) => setError(navigator.onLine ? e.message : 'El panel de base necesita conexión.'));

  useEffect(() => {
    cargar();
    const i = setInterval(cargar, 30000);
    return () => clearInterval(i);
  }, []);

  async function recibido(salidaId) {
    const medio = prompt('Medio por el que llegó el reporte (Radio, Satelital, Celular)', 'Radio');
    if (!medio) return;
    await api('/api/base/reporte', { method: 'POST', body: JSON.stringify({ salidaId, medio }) });
    cargar();
  }

  if (error) return <p className="bloqueo">{error}</p>;
  if (!lista) return <p>Cargando…</p>;
  const activas = lista.filter((s) => s.estado === 'EN_CAMPO');

  return (
    <section>
      <h2>Salidas en campo</h2>
      {!activas.length && <p>No hay salidas activas.</p>}
      <table>
        <thead>
          <tr><th>Ruta</th><th>Conductor</th><th>Último contacto</th><th>Estado</th>{puedeMarcar && <th></th>}</tr>
        </thead>
        <tbody>
          {activas.map((s) => (
            <tr key={s.id} className={s.vencido ? 'fila-alerta' : ''}>
              <td>{s.ruta}</td>
              <td>{s.conductor}</td>
              <td>{fmt(s.ultimoReporte)}</td>
              <td>{s.vencido ? 'Sin reporte: activar protocolo' : 'En plazo'}</td>
              {puedeMarcar && <td><button onClick={() => recibido(s.id)}>Reporte recibido</button></td>}
            </tr>
          ))}
        </tbody>
      </table>
    </section>
  );
}
function PreUso({ usuario }) {
  const maestros = useLiveQuery(() => db.maestros.get('m'), []);
  useEffect(() => { descargarMaestros().catch(() => {}); }, []);
  const [vehiculoId, setVehiculo] = useState('');
  const [items, setItems] = useState({});
  const [obs, setObs] = useState('');
  const recientes = useLiveQuery(
    () => db.preusos.where('conductorId').equals(usuario.trabajadorId ?? '').reverse().sortBy('hora'),
    [usuario.trabajadorId], [],
  );

  const m = maestros?.data;
  if (!m?.preuso) return <p>Conéctate para descargar el check list de pre-uso.</p>;
  const t = m.trabajadores.find((x) => x.id === usuario.trabajadorId);
  if (!t) return <p>Tu usuario no tiene una ficha de trabajador asociada.</p>;
  const faltas = faltasTrabajador(t, true);
  if (faltas.length) return <p className="bloqueo">No estás habilitado para conducir: {faltas.join(', ')} vencido o faltante.</p>;

  const pendientes = m.preuso.filter((i) => !items[i.id]).length;
  const fallas = m.preuso.filter((i) => items[i.id] === 'FALLA');
  const criticas = fallas.filter((i) => i.critico);
  const conNA = m.preuso.some((i) => items[i.id] === 'NA');
  const faltaObs = (fallas.length > 0 || conNA) && !obs.trim();
  const listo = vehiculoId && !pendientes && !faltaObs;
  const grupos = [...new Set(m.preuso.map((i) => i.grupo))];

  async function enviar() {
    const gps = await obtenerGPS();
    const v = m.vehiculos.find((x) => x.id === vehiculoId);
    await guardar('preusos', {
      id: uuid(), formato: 'SST-F-005 (simulado)', vehiculoId, placa: v.placa,
      conductorId: t.id, conductor: t.nombre, hora: ahora(), items, observaciones: obs.trim(),
      resultado: criticas.length ? 'NO_APTO' : 'APTO', fallasCriticas: criticas.map((i) => i.texto), gps,
    });
    setItems({});
    setObs('');
    setVehiculo('');
    sincronizar();
    alert(criticas.length ? 'Pre-uso enviado: vehículo NO APTO. Comunícalo de inmediato al supervisor.' : 'Pre-uso enviado: vehículo APTO.');
  }

  return (
    <section>
      <h2>Pre-uso del vehículo</h2>
      <p>Formato SST-F-005 (simulado para pruebas)</p>
      <select value={vehiculoId} onChange={(e) => setVehiculo(e.target.value)}>
        <option value="">Vehículo…</option>
        {m.vehiculos.map((v) => <option key={v.id} value={v.id}>{v.placa}</option>)}
      </select>

      {grupos.map((g) => (
        <div key={g}>
          <h3>{g}</h3>
          {m.preuso.filter((i) => i.grupo === g).map((i) => (
            <div key={i.id} className="control">
              <p>{i.texto}{i.critico && <strong> · crítico</strong>}</p>
              {[['OK', 'OK'], ['FALLA', 'Falla'], ['NA', 'N/A']].map(([v, l]) => (
                <button key={v} className={items[i.id] === v ? 'sel' : ''} onClick={() => setItems((s) => ({ ...s, [i.id]: v }))}>{l}</button>
              ))}
            </div>
          ))}
        </div>
      ))}

      <textarea
        placeholder="Observaciones (obligatorias si hay fallas o N/A)"
        value={obs}
        onChange={(e) => setObs(e.target.value)}
        rows={3}
        style={{ width: '100%', fontSize: 16 }}
      />
      {criticas.length > 0 && (
        <p className="bloqueo">Falla en ítem crítico: el vehículo quedará NO APTO y la salida se bloqueará.</p>
      )}
      {pendientes > 0 && <p>Faltan {pendientes} ítems.</p>}
      {faltaObs && <p className="bloqueo">Escribe una observación sobre las fallas o N/A.</p>}
      <button className="primario" disabled={!listo} onClick={enviar}>Enviar pre-uso</button>

      <h3>Mis pre-usos recientes</h3>
      <ul>
        {recientes.slice(0, 5).map((p) => (
          <li key={p.id}>{fmt(p.hora)} · {p.placa} · {p.resultado === 'APTO' ? 'APTO' : 'NO APTO'}</li>
        ))}
      </ul>
    </section>
  );
}
