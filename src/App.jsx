import { useEffect, useState } from 'react';
import { useLiveQuery } from 'dexie-react-hooks';
import { db, guardar, uuid, ahora, sincronizar, api, leerSesion, guardarSesion, borrarSesion, descargarMaestros, descargarPreusos, descargarNovedades, descargarMisSalidas } from './db';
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
      { enableHighAccuracy: true, timeout: 15000, maximumAge: 0 },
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
      {actual === 'acciones' && <Acciones usuario={usuario} />}
      {actual === 'preuso' && <PreUso usuario={usuario} />}
      {actual === 'reportar' && <Reportar usuario={usuario} />}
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

  // Trae del servidor la salida en curso (por si se inició en otro dispositivo) y los reportes de la base
  useEffect(() => {
    const traer = () => descargarMisSalidas().catch(() => {});
    traer();
    const i = setInterval(traer, 15000);
    return () => clearInterval(i);
  }, []);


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
  const [borradorId] = useState(() => uuid());
  const [nc, setNc] = useState({});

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
  for (const [cid, v] of Object.entries(nc)) {
    if (v.critico && !v.evidencia) b.push(`Registra la acción y su evidencia: ${m.controles.find((x) => x.id === cid)?.texto}`);
  }

  const marcar = (id, cambios) => {
    if (cambios.valor && resp[id]?.valor === cambios.valor) return;
    setResp((r) => ({ ...r, [id]: { ...r[id], ...cambios } }));
    if (!cambios.valor) return;
    const ctrl = m.controles.find((x) => x.id === id);
    if (cambios.valor === 'NO_CONFORMA') {
      // El resultado original se guarda al instante: no se pierde aunque luego se corrija
      const respuestaId = uuid();
      guardar('respuestas', { id: respuestaId, salidaId: borradorId, controlId: id, valor: 'NO_CONFORMA', hora: ahora() }).then(sincronizar);
      setNc((s) => ({ ...s, [id]: { respuestaId, critico: !!ctrl?.critico, accionId: null, evidencia: false } }));
    } else if (cambios.valor === 'CONFORMA' && nc[id]?.critico && nc[id]?.evidencia) {
      // Nueva verificación tras corregir: queda enlazada al resultado original
      guardar('respuestas', {
        id: uuid(), salidaId: borradorId, controlId: id, valor: 'CONFORMA', tipo: 'REVERIFICACION',
        reverificaA: nc[id].respuestaId, accionId: nc[id].accionId, hora: ahora(),
      }).then(sincronizar);
    }
  };
  const toggle = (id) => setEquipo((e) => (e.includes(id) ? e.filter((x) => x !== id) : [...e, id]));

  async function iniciar() {
    const gps = await obtenerGPS();
    const salidaId = borradorId;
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
              {nc[c.id] && (
                <AccionControl
                  m={m} c={c} item={nc[c.id]} valor={resp[c.id]?.valor} salidaId={borradorId}
                  onCambio={(patch) => {
                    setNc((s) => ({ ...s, [c.id]: { ...s[c.id], ...patch } }));
                    // Registrar la evidencia no levanta el bloqueo: hay que volver a verificar el control
                    if (patch.evidencia && nc[c.id]?.critico) setResp((r) => { const { [c.id]: _quitado, ...resto } = r; return resto; });
                  }}
                />
              )}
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

  useEffect(() => {
    const traer = () => descargarNovedades().catch(() => {});
    traer();
    const i = setInterval(traer, 10000);
    return () => clearInterval(i);
  }, []);

  const novedades = useLiveQuery(async () => {
    const l = await db.novedades.toArray();
    return l
      .filter((n) => salida.equipo.includes(n.trabajadorId) && n.hora >= salida.horaInicio)
      .sort((a, b) => b.hora.localeCompare(a.hora));
  }, [salida.id], []);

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
      {novedades.some((n) => n.urgente) && (
        <p className="alerta">⚠ Hay reportes urgentes del equipo. Revisa abajo y comunícate de inmediato.</p>
      )}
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
      <h3>Último contacto por persona</h3>
      <ul>
        {salida.equipo.map((id) => {
          const nombre = m?.trabajadores.find((t) => t.id === id)?.nombre ?? id;
          const ult = novedades.find((n) => n.trabajadorId === id && n.tipo === 'BIEN');
          return <li key={id}>{nombre}: {ult ? fmt(ult.hora) : 'sin reportes'}</li>;
        })}
      </ul>
      <h3>Reportes del equipo</h3>
      <Novedades lista={novedades} />
      <button onClick={cerrar}>Retorno: cerrar salida</button>
    </section>
  );
}

const ETQ_VALOR = { CONFORMA: 'Conforma', NO_CONFORMA: 'No conforma', NA: 'N/A' };

function Base({ usuario }) {
  const [lista, setLista] = useState(null);
  const [error, setError] = useState('');
  const [detalleId, setDetalleId] = useState(null);
  const [cerradas, setCerradas] = useState(false);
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

  if (detalleId) return <DetalleSalida id={detalleId} onVolver={() => setDetalleId(null)} />;
  if (error) return <p className="bloqueo">{error}</p>;
  if (!lista) return <p>Cargando…</p>;

  const visibles = lista
    .filter((s) => cerradas || s.estado === 'EN_CAMPO')
    .sort((a, b) => String(b.horaInicio).localeCompare(String(a.horaInicio)));

  return (
    <section>
      <h2>Salidas</h2>
      <label className="fila">
        <input type="checkbox" checked={cerradas} onChange={(e) => setCerradas(e.target.checked)} /> Incluir salidas cerradas
      </label>
      {!visibles.length && <p>No hay salidas para mostrar.</p>}
      <table>
        <thead>
          <tr><th>Ruta</th><th>Conductor</th><th>Inicio</th><th>Último contacto</th><th>Estado</th><th></th></tr>
        </thead>
        <tbody>
          {visibles.map((s) => (
            <tr key={s.id} className={s.vencido ? 'fila-alerta' : ''}>
              <td>{s.ruta}</td>
              <td>{s.conductor}</td>
              <td>{fmt(s.horaInicio)}</td>
              <td>{fmt(s.ultimoReporte)}</td>
              <td>{s.estado === 'CERRADA' ? 'Cerrada' : s.vencido ? 'Sin reporte: activar protocolo' : 'En plazo'}</td>
              <td>
                <button onClick={() => setDetalleId(s.id)}>Ver detalle</button>
                {puedeMarcar && s.estado === 'EN_CAMPO' && <button onClick={() => recibido(s.id)}>Reporte recibido</button>}
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </section>
  );
}

function DetalleSalida({ id, onVolver }) {
  const [d, setD] = useState(null);
  const [error, setError] = useState('');

  useEffect(() => {
    const cargar = () =>
      api(`/api/salidas/${id}/detalle`)
        .then((r) => { if (!r.ok) throw new Error(`El servidor respondió ${r.status}`); return r.json(); })
        .then((x) => { setD(x); setError(''); })
        .catch((e) => setError(navigator.onLine ? e.message : 'El detalle necesita conexión.'));
    cargar();
    const i = setInterval(cargar, 30000);
    return () => clearInterval(i);
  }, [id]);

  if (error) return <section><button onClick={onVolver}>← Volver</button><p className="bloqueo">{error}</p></section>;
  if (!d) return <p>Cargando…</p>;

  // El estado de cada acción sale de sus eventos: nada se edita, cada cambio es un registro nuevo
  const mapa = {};
  for (const e of [...d.acciones].sort((a, b) => a.hora.localeCompare(b.hora))) {
    const a = (mapa[e.accionId] ??= { id: e.accionId });
    if (e.tipo === 'CREADA') a.creada = e;
    if (e.tipo === 'EVIDENCIA') a.evidencia = e;
    if (e.tipo === 'CERRADA') a.cierre = e;
  }
  const acciones = Object.values(mapa).filter((a) => a.creada);

  const historial = (c) =>
    c.historial
      .filter((h, i, l) => i === 0 || h.valor !== l[i - 1].valor || h.tipo === 'REVERIFICACION')
      .map((h) => `${ETQ_VALOR[h.valor] ?? h.valor}${h.motivo ? ` (${h.motivo})` : ''}${h.tipo === 'REVERIFICACION' ? ' · re-verificado' : ''}`)
      .join(' → ');

  const s = d.salida;
  return (
    <section>
      <button onClick={onVolver}>← Volver</button>
      <h2>{s.ruta}</h2>
      <p>
        {s.estado === 'CERRADA' ? 'Cerrada' : 'En campo'} · Inicio: {fmt(s.horaInicio)} · Retorno previsto: {fmt(s.retornoPrevisto)}
        {s.horaRetorno && <> · Retorno: {fmt(s.horaRetorno)}</>}
      </p>
      <p className={d.vencido ? 'alerta' : ''}>
        Último contacto: {fmt(d.ultimoContacto)}{d.vencido ? ' · Sin reporte: activar protocolo' : ''}
      </p>

      <h3>Equipo y vehículo</h3>
      <p><small>La habilitación se calcula con los datos de hoy, no los del momento de la salida.</small></p>
      <table>
        <thead><tr><th>Persona</th><th>Habilitación</th></tr></thead>
        <tbody>
          {d.equipo.map((p, i) => (
            <tr key={i} className={p.habilitado ? '' : 'fila-alerta'}>
              <td>{p.nombre}{p.conductor ? ' (conductor)' : ''}</td>
              <td>{p.habilitado ? 'Habilitado' : `No habilitado: ${p.faltas.join(', ')}`}</td>
            </tr>
          ))}
        </tbody>
      </table>
      <p>Vehículo: {d.vehiculo ? `${d.vehiculo.placa} · SOAT ${d.vehiculo.soatVigente ? 'vigente' : 'vencido'}` : '—'}</p>

      <h3>Pre-uso del vehículo</h3>
      {!d.preuso ? <p>Sin pre-uso vinculado a esta salida.</p> : (
        <p className={d.preuso.resultado === 'APTO' ? 'ok' : 'bloqueo'}>
          {d.preuso.resultado === 'APTO' ? 'APTO' : 'NO APTO'} · {d.preuso.placa} · {fmt(d.preuso.hora)}
          {d.preuso.conductor && <> · {d.preuso.conductor}</>}
          {d.preuso.fallas.length > 0 && <><br />Fallas: {d.preuso.fallas.join('; ')}</>}
          {d.preuso.observaciones && <><br />Observaciones: {d.preuso.observaciones}</>}
        </p>
      )}

      {['Conducción de vehículos', 'Trabajo remoto'].map((f) => (
        <div key={f}>
          <h3>{f}</h3>
          <table>
            <thead><tr><th>Control</th><th>Resultado</th></tr></thead>
            <tbody>
              {d.controles.filter((c) => c.formulario === f).map((c) => (
                <tr key={c.id} className={c.historial.some((h) => h.valor === 'NO_CONFORMA') ? 'fila-alerta' : ''}>
                  <td>{c.texto}{c.critico && <strong> · crítico</strong>}</td>
                  <td>{c.historial.length ? historial(c) : 'Sin registro'}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      ))}

      <h3>Acciones correctivas</h3>
      {!acciones.length ? <p>Sin acciones en esta salida.</p> : (
        <ul>
          {acciones.map((a) => (
            <li key={a.id}>
              <strong>{estadoDe(a)}</strong> · {a.creada.accion} · Responsable: {a.creada.responsable} · Plazo: {a.creada.plazo}
              <br /><small>{a.creada.formulario}: {a.creada.controlTexto}</small>
              {a.evidencia?.nota && <><br /><small>Evidencia: {a.evidencia.nota}</small></>}
              {a.cierre?.nota && <><br /><small>Cierre: {a.cierre.nota}</small></>}
            </li>
          ))}
        </ul>
      )}

      <h3>Reportes de comunicación</h3>
      {!d.reportes.length ? <p>Sin reportes.</p> : (
        <ul>
          {d.reportes.map((r, i) => (
            <li key={i}>{fmt(r.hora)} · {r.medio} · {r.contacto ? 'Contacto OK' : 'Sin contacto'} · {r.origen === 'base' ? 'registrado por la base' : 'registrado en campo'}</li>
          ))}
        </ul>
      )}

      <h3>Reportes del equipo</h3>
      {!d.novedades.length ? <p>Sin reportes del equipo.</p> : (
        <ul>
          {d.novedades.map((n, i) => (
            <li key={i} className={n.urgente ? 'alerta' : ''}>
              {fmt(n.hora)}{n.trabajador && <> · <strong>{n.trabajador}</strong></>} · {n.tipoEtiqueta}
              {n.descripcion && <> — {n.descripcion}</>}
              {n.gps && <> · <a href={`https://maps.google.com/?q=${n.gps.lat},${n.gps.lng}`} target="_blank" rel="noreferrer">ubicación (±{Math.round(n.gps.precision)} m)</a></>}
            </li>
          ))}
        </ul>
      )}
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

function Novedades({ lista }) {
  const [fotos, setFotos] = useState({});
  async function verFoto(id) {
    try {
      const r = await api(`/api/novedades/${id}/foto`);
      const { foto } = await r.json();
      setFotos((f) => ({ ...f, [id]: foto }));
    } catch {
      alert('No se pudo cargar la foto: se necesita señal.');
    }
  }
  if (!lista.length) return <p>Sin reportes del equipo.</p>;
  return (
    <ul>
      {lista.map((n) => (
        <li key={n.id} className={n.urgente ? 'alerta' : ''}>
          {fmt(n.hora)} · <strong>{n.trabajador}</strong> · {n.tipoEtiqueta}
          {n.descripcion && <> — {n.descripcion}</>}
          {n.gps && <> · <a href={`https://maps.google.com/?q=${n.gps.lat},${n.gps.lng}`} target="_blank" rel="noreferrer">ubicación (±{Math.round(n.gps.precision)} m)</a></>}
          {n.tieneFoto && !fotos[n.id] && <> <button onClick={() => verFoto(n.id)}>Ver foto</button></>}
          {fotos[n.id] && <div><img src={fotos[n.id]} alt="Foto del reporte" style={{ maxWidth: '100%' }} /></div>}
        </li>
      ))}
    </ul>
  );
}

const TIPOS = [
  ['AYUDA', 'Necesito ayuda (urgente)', true],
  ['INCIDENTE', 'Incidente o casi accidente', true],
  ['PELIGRO', 'Peligro en la vía o zona de trabajo', false],
  ['FALLA', 'Falla del vehículo o equipo', false],
  ['OTRO', 'Otro', false],
];

// Reduce la foto antes de guardarla para no llenar el celular ni gastar datos
function comprimirFoto(file, max = 1024, calidad = 0.6) {
  return new Promise((res, rej) => {
    const img = new Image();
    img.onload = () => {
      const k = Math.min(1, max / Math.max(img.width, img.height));
      const c = document.createElement('canvas');
      c.width = Math.round(img.width * k);
      c.height = Math.round(img.height * k);
      c.getContext('2d').drawImage(img, 0, 0, c.width, c.height);
      URL.revokeObjectURL(img.src);
      res(c.toDataURL('image/jpeg', calidad));
    };
    img.onerror = rej;
    img.src = URL.createObjectURL(file);
  });
}

function Reportar({ usuario }) {
  const [tipo, setTipo] = useState('');
  const [desc, setDesc] = useState('');
  const [foto, setFoto] = useState(null);
  const [enviando, setEnviando] = useState(false);
  const mios = useLiveQuery(
    () => db.novedades.where('trabajadorId').equals(usuario.trabajadorId ?? '').reverse().sortBy('hora'),
    [usuario.trabajadorId], [],
  );
  const pendientes = useLiveQuery(async () => (await db.outbox.toArray()).map((o) => o.id), [], []);

  if (!usuario.trabajadorId) return <p>Tu usuario no tiene una ficha de trabajador asociada.</p>;

  const def = TIPOS.find((t) => t[0] === tipo);
  const listo = tipo && (tipo === 'AYUDA' || desc.trim()) && !enviando;

  async function elegirFoto(e) {
    const f = e.target.files?.[0];
    if (f) setFoto(await comprimirFoto(f).catch(() => null));
  }

  async function enviarBien() {
    setEnviando(true);
    const gps = await obtenerGPS();
    await guardar('novedades', {
      id: uuid(), trabajadorId: usuario.trabajadorId, trabajador: usuario.nombre,
      tipo: 'BIEN', tipoEtiqueta: 'Reportar contacto', urgente: false, descripcion: '', foto: null, hora: ahora(), gps,
    });
    setEnviando(false);
    sincronizar();
  }

  async function enviar() {
    setEnviando(true);
    const gps = await obtenerGPS();
    await guardar('novedades', {
      id: uuid(), trabajadorId: usuario.trabajadorId, trabajador: usuario.nombre,
      tipo, tipoEtiqueta: def[1], urgente: def[2], descripcion: desc.trim(), foto, hora: ahora(), gps,
    });
    setTipo(''); setDesc(''); setFoto(null); setEnviando(false);
    sincronizar();
  }

  return (
    <section>
      <h2>Reportar al supervisor</h2>
      <p className="alerta">Si hay peligro inmediato, comunícate por radio o teléfono. La app deja el registro, pero no reemplaza la llamada.</p>
      <button className="primario" disabled={enviando} onClick={enviarBien}>✅ Reportar contacto</button>
      <p>Reportar un problema:</p>
      {TIPOS.map(([v, l]) => (
        <button key={v} className={tipo === v ? 'sel' : ''} onClick={() => setTipo(v)}>{l}</button>
      ))}
      <textarea
        placeholder={tipo === 'AYUDA' ? 'Descripción (opcional)' : 'Describe qué pasó y dónde'}
        value={desc}
        onChange={(e) => setDesc(e.target.value)}
        rows={3}
        style={{ width: '100%', fontSize: 16 }}
      />
      <input type="file" accept="image/*" capture="environment" onChange={elegirFoto} />
      {foto && <div><img src={foto} alt="Vista previa" style={{ maxWidth: 200 }} /> <button onClick={() => setFoto(null)}>Quitar</button></div>}
      <button className="primario" disabled={!listo} onClick={enviar}>Enviar reporte</button>

      <h3>Mis reportes</h3>
      <ul>
        {mios.slice(0, 10).map((n) => (
          <li key={n.id}>
            {fmt(n.hora)} · {n.tipoEtiqueta} · {pendientes.includes(n.id) ? 'pendiente de envío (sin señal)' : 'enviado'}
          </li>
        ))}
      </ul>
    </section>
  );
}

function AccionControl({ m, c, item, valor, salidaId, onCambio }) {
  const [accion, setAccion] = useState('');
  const [quien, setQuien] = useState('');
  const [otro, setOtro] = useState('');
  const [plazo, setPlazo] = useState(() => new Date(Date.now() + 7 * 864e5).toISOString().slice(0, 10));
  const [nota, setNota] = useState('');
  const [foto, setFoto] = useState(null);
  const [ocupado, setOcupado] = useState(false);
  const responsable = quien === '__otro' ? otro.trim() : quien;

  if (item.critico) {
    if (item.evidencia && valor === 'CONFORMA')
      return <p className="ok">Verificado de nuevo. El resultado original queda en el historial.</p>;
    if (item.evidencia)
      return <p className="ok">Acción y evidencia registradas. Corrige y verifica de nuevo este control.</p>;
  } else {
    if (valor !== 'NO_CONFORMA') return null;
    if (item.accionId) return <p className="ok">Acción registrada. El seguimiento queda en Acciones.</p>;
  }

  async function crear() {
    setOcupado(true);
    const accionId = uuid();
    await guardar('acciones', {
      id: uuid(), accionId, tipo: 'CREADA', salidaId, controlId: c.id, controlTexto: c.texto, formulario: c.formulario,
      critico: !!item.critico, accion: accion.trim(), responsable,
      plazo: item.critico ? 'Antes de iniciar la salida' : plazo, respuestaId: item.respuestaId, hora: ahora(),
    });
    setOcupado(false);
    sincronizar();
    onCambio({ accionId });
  }

  async function registrarEvidencia() {
    setOcupado(true);
    await guardar('acciones', {
      id: uuid(), accionId: item.accionId, tipo: 'EVIDENCIA', salidaId, controlId: c.id,
      nota: nota.trim(), foto, hora: ahora(),
    });
    setOcupado(false);
    sincronizar();
    onCambio({ evidencia: true });
  }

  async function elegirFoto(e) {
    const f = e.target.files?.[0];
    if (f) setFoto(await comprimirFoto(f).catch(() => null));
  }

  if (item.critico && item.accionId)
    return (
      <div className="control">
        <p className="bloqueo"><strong>Registrar evidencia de la corrección.</strong> Después hay que verificar de nuevo el control.</p>
        <textarea
          placeholder="¿Qué se corrigió y cómo se comprobó?"
          value={nota}
          onChange={(e) => setNota(e.target.value)}
          rows={3}
          style={{ width: '100%', fontSize: 16 }}
        />
        <input type="file" accept="image/*" capture="environment" onChange={elegirFoto} />
        {foto && <div><img src={foto} alt="Vista previa" style={{ maxWidth: 160 }} /> <button onClick={() => setFoto(null)}>Quitar</button></div>}
        <button className="primario" disabled={!nota.trim() || ocupado} onClick={registrarEvidencia}>Registrar evidencia</button>
      </div>
    );

  return (
    <div className="control">
      <p className="bloqueo">
        <strong>{item.critico ? 'Control crítico no conforme: la salida queda bloqueada.' : 'Control no conforme.'}</strong>{' '}
        Parte B: acción correctiva{item.critico ? '' : ' (opcional)'}
      </p>
      <input placeholder="Acción (qué se hará)" value={accion} onChange={(e) => setAccion(e.target.value)} />
      <select value={quien} onChange={(e) => setQuien(e.target.value)}>
        <option value="">Responsable…</option>
        {m.trabajadores.map((t) => <option key={t.id} value={t.nombre}>{t.nombre}</option>)}
        <option value="__otro">Otro…</option>
      </select>
      {quien === '__otro' && <input placeholder="Nombre del responsable" value={otro} onChange={(e) => setOtro(e.target.value)} />}
      {item.critico
        ? <p>Plazo: antes de iniciar la salida</p>
        : <label>Plazo <input type="date" value={plazo} onChange={(e) => setPlazo(e.target.value)} /></label>}
      <button disabled={!accion.trim() || !responsable || ocupado} onClick={crear}>Registrar acción</button>
    </div>
  );
}

const estadoDe = (a) => (a.cierre ? 'Cerrada' : a.evidencia ? 'Con evidencia' : 'Abierta');
const alertaDe = (a) => {
  if (a.cierre || !/^\d{4}-\d{2}-\d{2}$/.test(a.creada.plazo)) return '';
  const d = diasHasta(a.creada.plazo);
  return d < 0 ? 'Vencida' : d <= 2 ? `Vence en ${d} día(s)` : '';
};

function Acciones({ usuario }) {
  const [eventos, setEventos] = useState(null);
  const [error, setError] = useState('');
  const [fotos, setFotos] = useState({});
  const puedeCerrar = usuario.rol === 'ingsst';

  const cargar = () =>
    api('/api/acciones')
      .then((r) => { if (!r.ok) throw new Error(`El servidor respondió ${r.status}`); return r.json(); })
      .then((l) => { setEventos(l); setError(''); })
      .catch((e) => setError(navigator.onLine ? e.message : 'Las acciones necesitan conexión.'));

  useEffect(() => {
    cargar();
    const i = setInterval(cargar, 30000);
    return () => clearInterval(i);
  }, []);

  if (error) return <p className="bloqueo">{error}</p>;
  if (!eventos) return <p>Cargando…</p>;

  // El estado de cada acción sale de sus eventos: nada se edita, cada cambio es un registro nuevo
  const mapa = {};
  for (const e of [...eventos].sort((a, b) => a.hora.localeCompare(b.hora))) {
    const a = (mapa[e.accionId] ??= { id: e.accionId });
    if (e.tipo === 'CREADA') a.creada = e;
    if (e.tipo === 'EVIDENCIA') a.evidencia = e;
    if (e.tipo === 'CERRADA') a.cierre = e;
  }
  const orden = { Abierta: 0, 'Con evidencia': 1, Cerrada: 2 };
  const lista = Object.values(mapa)
    .filter((a) => a.creada)
    .sort((x, y) => orden[estadoDe(x)] - orden[estadoDe(y)] || String(x.creada.plazo).localeCompare(String(y.creada.plazo)));
  const abiertas = lista.filter((a) => !a.cierre).length;

  async function verFoto(id) {
    try {
      const r = await api(`/api/acciones/${id}/foto`);
      const { foto } = await r.json();
      setFotos((f) => ({ ...f, [id]: foto }));
    } catch {
      alert('No se pudo cargar la foto: se necesita señal.');
    }
  }

  async function cerrar(a) {
    const nota = prompt('Nota de cierre (qué se verificó)');
    if (!nota?.trim()) return;
    await guardar('acciones', { id: uuid(), accionId: a.id, tipo: 'CERRADA', nota: nota.trim(), hora: ahora() });
    await sincronizar();
    cargar();
  }

  function exportar() {
    const filas = [
      ['Acción', 'Control', 'Formulario', 'Responsable', 'Plazo', 'Estado', 'Creada', 'Evidencia', 'Cerrada', 'Nota de cierre'],
      ...lista.map((a) => [
        a.creada.accion, a.creada.controlTexto, a.creada.formulario, a.creada.responsable, a.creada.plazo, estadoDe(a),
        fmt(a.creada.hora), a.evidencia?.nota ?? '', a.cierre ? fmt(a.cierre.hora) : '', a.cierre?.nota ?? '',
      ]),
    ];
    const csv = filas.map((f) => f.map((x) => `"${String(x ?? '').replace(/"/g, '""')}"`).join(',')).join('\r\n');
    const link = document.createElement('a');
    link.href = URL.createObjectURL(new Blob(['\ufeff' + csv], { type: 'text/csv;charset=utf-8' }));
    link.download = 'acciones-correctivas.csv';
    link.click();
  }

  return (
    <section>
      <h2>Acciones correctivas</h2>
      <p>Este registro sirve para prevenir, no para culpar a nadie. {abiertas} abiertas de {lista.length}.</p>
      <button onClick={exportar} disabled={!lista.length}>Exportar a CSV (Excel)</button>
      {!lista.length && <p>Todavía no hay acciones.</p>}
      <table>
        <thead>
          <tr><th>Acción</th><th>Responsable</th><th>Plazo</th><th>Estado</th><th></th></tr>
        </thead>
        <tbody>
          {lista.map((a) => (
            <tr key={a.id} className={alertaDe(a) === 'Vencida' ? 'fila-alerta' : ''}>
              <td>
                {a.creada.accion}
                <br /><small>{a.creada.formulario}: {a.creada.controlTexto}</small>
                {a.evidencia?.nota && <><br /><small>Evidencia: {a.evidencia.nota}</small></>}
                {a.cierre?.nota && <><br /><small>Cierre: {a.cierre.nota}</small></>}
                {fotos[a.evidencia?.id] && <div><img src={fotos[a.evidencia.id]} alt="Evidencia" style={{ maxWidth: 160 }} /></div>}
              </td>
              <td>{a.creada.responsable}</td>
              <td>{a.creada.plazo}</td>
              <td>{estadoDe(a)}{alertaDe(a) && <><br /><strong>{alertaDe(a)}</strong></>}</td>
              <td>
                {a.evidencia?.tieneFoto && !fotos[a.evidencia.id] && <button onClick={() => verFoto(a.evidencia.id)}>Ver foto</button>}
                {puedeCerrar && !a.cierre && <button onClick={() => cerrar(a)}>Cerrar</button>}
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </section>
  );
}
