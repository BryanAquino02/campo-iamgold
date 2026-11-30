export const VISTAS = {
  trabajador: ['estado', 'preuso', 'reportar'],
  supervisor: ['campo', 'preuso', 'estado'],
  consultor: ['base'],
  ingsst: ['base'],
  consulta: ['base'],
};

const ACCIONES = {
  consultor: ['marcarReporte'],
  ingsst: ['marcarReporte'],
};

export const puede = (rol, accion) => !!ACCIONES[rol]?.includes(accion);

export const ETIQUETAS = {
  estado: 'Mi estado', campo: 'Campo', base: 'Base', preuso: 'Pre-uso', reportar: 'Reportar',
  trabajador: 'Trabajador', supervisor: 'Supervisor de campo', consultor: 'Consultor SST',
  ingsst: 'Ing. SST', consulta: 'Consulta',
};
