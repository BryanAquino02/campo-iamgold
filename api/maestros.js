// Fechas relativas a hoy para que los datos de prueba no caduquen
const d = (dias) => new Date(Date.now() + dias * 864e5).toISOString().slice(0, 10);

export const maestros = {
  trabajadores: [
    { id: 't1', nombre: 'Ana Quispe', empresa: 'IAMGOLD', sctr: d(200), aptitud: d(200), induccion: d(200), licenciaMTC: d(500), licenciaInterna: d(60), primerosAuxilios: d(120) },
    { id: 't2', nombre: 'Luis Cabrera', empresa: 'Contratista Andes SAC', sctr: d(200), aptitud: d(200), induccion: d(200), licenciaMTC: d(300), licenciaInterna: d(-10) },
    { id: 't3', nombre: 'Rosa Díaz', empresa: 'IAMGOLD', sctr: d(200), aptitud: d(90), induccion: d(200) },
    { id: 't4', nombre: 'Jorge Ramos', empresa: 'Contratista Andes SAC', sctr: d(-5), aptitud: d(200), induccion: d(200) },
  ],
  vehiculos: [
    { id: 'v1', placa: 'ABC-123', soat: d(150) },
    { id: 'v2', placa: 'XYZ-789', soat: d(-3) },
  ],
  // Versión resumida. Aquí se cargan los 36 controles reales de ambos formularios.
  controles: [
    { id: 'c1', formulario: 'Conducción de vehículos', texto: 'Vehículo inspeccionado con el check list de pre-uso (SST-F-005)' },
    { id: 'c2', formulario: 'Conducción de vehículos', texto: 'Cinturón de seguridad disponible y funcionando para todos' },
    { id: 'c3', formulario: 'Conducción de vehículos', texto: 'El conductor lleva su licencia y está autorizado para este vehículo' },
    { id: 'c4', formulario: 'Conducción de vehículos', texto: 'Celular solo en manos libres; nadie fuma en el vehículo' },
    { id: 'r1', formulario: 'Trabajo remoto', texto: 'Plan de respuesta a emergencias creado y verificado' },
    { id: 'r2', formulario: 'Trabajo remoto', texto: 'Botiquín, equipo de supervivencia, agua y ropa extra a bordo' },
    { id: 'r3', formulario: 'Trabajo remoto', texto: 'Comunicación y respaldo probados, baterías cargadas' },
    { id: 'r4', formulario: 'Trabajo remoto', texto: 'EPP y ropa para clima cambiante' },
  ],
  planEmergencia: 'Consultor SST: 999 000 111\nBase Lima: 01 000 2222\nCentro de salud más cercano: (completar)\nRadio: canal 3',
};
