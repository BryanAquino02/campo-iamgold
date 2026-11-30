// Fechas relativas a hoy para que los datos de prueba no caduquen
const d = (dias) => new Date(Date.now() + dias * 864e5).toISOString().slice(0, 10);

export const maestros = {
  trabajadores: [
    { id: 't1', nombre: 'Ana Quispe', empresa: 'IAMGOLD', sctr: d(200), aptitud: d(200), induccion: d(200), licenciaMTC: d(500), licenciaInterna: d(60), primerosAuxilios: d(120) },
    { id: 't2', nombre: 'Luis Cabrera', empresa: 'Contratista Andes SAC', sctr: d(200), aptitud: d(200), induccion: d(200), licenciaMTC: d(300), licenciaInterna: d(-10) },
    { id: 't3', nombre: 'Rosa Díaz', empresa: 'IAMGOLD', sctr: d(200), aptitud: d(90), induccion: d(200), licenciaMTC: d(400), licenciaInterna: d(200) },
    { id: 't4', nombre: 'Jorge Ramos', empresa: 'Contratista Andes SAC', sctr: d(-5), aptitud: d(200), induccion: d(200) },
  ],
  vehiculos: [
    { id: 'v1', placa: 'ABC-123', soat: d(150) },
    { id: 'v2', placa: 'XYZ-789', soat: d(-3) },
  ],
  // Versión resumida. Aquí se cargan los controles reales de ambos formularios.
  controles: [
    { id: 'c2', critico: true, formulario: 'Conducción de vehículos', texto: 'Cinturón de seguridad disponible y funcionando para todos' },
    { id: 'c3', critico: true, formulario: 'Conducción de vehículos', texto: 'El conductor lleva su licencia y está autorizado para este vehículo' },
    { id: 'c4', formulario: 'Conducción de vehículos', texto: 'Celular solo en manos libres; nadie fuma en el vehículo' },
    { id: 'r1', critico: true, formulario: 'Trabajo remoto', texto: 'Plan de respuesta a emergencias creado y verificado' },
    { id: 'r2', critico: true, formulario: 'Trabajo remoto', texto: 'Botiquín, equipo de supervivencia, agua y ropa extra a bordo' },
    { id: 'r3', critico: true, formulario: 'Trabajo remoto', texto: 'Comunicación y respaldo probados, baterías cargadas' },
    { id: 'r4', formulario: 'Trabajo remoto', texto: 'EPP y ropa para clima cambiante' },
  ],
  // SST-F-005 SIMULADO solo para pruebas. Reemplazar por el formato real.
  preuso: [
    { id: 'p1', grupo: 'Documentos', texto: 'SOAT vigente', critico: true },
    { id: 'p2', grupo: 'Documentos', texto: 'Revisión técnica vigente', critico: true },
    { id: 'p3', grupo: 'Documentos', texto: 'Tarjeta de propiedad a bordo', critico: false },
    { id: 'p4', grupo: 'Sistemas', texto: 'Frenos de servicio y freno de mano', critico: true },
    { id: 'p5', grupo: 'Sistemas', texto: 'Dirección sin juego excesivo', critico: true },
    { id: 'p6', grupo: 'Sistemas', texto: 'Neumáticos y llanta de repuesto (presión, cocada, cortes)', critico: true },
    { id: 'p7', grupo: 'Sistemas', texto: 'Luces delanteras, posteriores, direccionales y de freno', critico: true },
    { id: 'p8', grupo: 'Sistemas', texto: 'Cinturones de seguridad en todos los asientos', critico: true },
    { id: 'p9', grupo: 'Sistemas', texto: 'Parabrisas sin rajaduras y limpiaparabrisas operativo', critico: false },
    { id: 'p10', grupo: 'Sistemas', texto: 'Espejos, claxon y alarma de retroceso', critico: false },
    { id: 'p11', grupo: 'Sistemas', texto: 'Niveles de aceite, refrigerante y líquido de frenos; sin fugas', critico: false },
    { id: 'p12', grupo: 'Sistemas', texto: 'Tracción 4x4 operativa', critico: false },
    { id: 'p13', grupo: 'Equipo de seguridad', texto: 'Extintor con carga vigente', critico: true },
    { id: 'p14', grupo: 'Equipo de seguridad', texto: 'Botiquín de primeros auxilios', critico: true },
    { id: 'p15', grupo: 'Equipo de seguridad', texto: 'Triángulos o conos, gata, llave de ruedas y cuñas', critico: false },
    { id: 'p16', grupo: 'Equipo de seguridad', texto: 'Eslinga o equipo de remolque', critico: false },
  ],
  planEmergencia: 'Consultor SST: 999 000 111\nBase Lima: 01 000 2222\nCentro de salud más cercano: (completar)\nRadio: canal 3',
};
