cat > /tmp/parche2.mjs <<'EOF'
import fs from 'node:fs';

let s = fs.readFileSync('src/App.jsx', 'utf8');

function cambiar(nombre, ancla, nuevo, { antes = false, marca } = {}) {
  if (s.includes(marca)) return console.log(`= ya aplicado: ${nombre}`);
  if (!s.includes(ancla)) {
    console.error(`X No encontré el punto de inserción: ${nombre}\n  Busqué: ${ancla}`);
    process.exit(1);
  }
  s = s.replace(ancla, () => (antes ? nuevo + ancla : ancla + nuevo));
  console.log(`+ aplicado: ${nombre}`);
}

cambiar('función enviarBien',
  'async function enviar() {\n    setEnviando(true);',
  `async function enviarBien() {
    setEnviando(true);
    const gps = await obtenerGPS();
    await guardar('novedades', {
      id: uuid(), trabajadorId: usuario.trabajadorId, trabajador: usuario.nombre,
      tipo: 'BIEN', tipoEtiqueta: 'Estoy bien (contacto OK)', urgente: false, descripcion: '', foto: null, hora: ahora(), gps,
    });
    setEnviando(false);
    sincronizar();
  }

  `,
  { antes: true, marca: 'async function enviarBien()' });

cambiar('botón Estoy bien',
  '{TIPOS.map(([v, l]) => (',
  `<button className="primario" disabled={enviando} onClick={enviarBien}>✅ Estoy bien (contacto OK)</button>
      <p>Para avisar de un problema, elige una opción:</p>
      `,
  { antes: true, marca: 'onClick={enviarBien}' });

cambiar('resumen por persona',
  '<h3>Reportes del equipo</h3>',
  `<h3>Último "estoy bien" por persona</h3>
      <ul>
        {salida.equipo.map((id) => {
          const nombre = m?.trabajadores.find((t) => t.id === id)?.nombre ?? id;
          const ult = novedades.find((n) => n.trabajadorId === id && n.tipo === 'BIEN');
          return <li key={id}>{nombre}: {ult ? fmt(ult.hora) : 'sin reportes'}</li>;
        })}
      </ul>
      `,
  { antes: true, marca: 'Último "estoy bien" por persona' });

fs.writeFileSync('src/App.jsx', s);
EOF

node /tmp/parche2.mjs
git diff --stat