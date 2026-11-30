export const VISTAS = {
  trabajador: ['estado'],
  supervisor: ['campo', 'estado'],
  consultor: ['base'],
  ingsst: ['base', 'campo'],
  consulta: ['base'],
};

const ACCIONES = {
  consultor: ['marcarReporte'],
  ingsst: ['marcarReporte'],
};

export const puede = (rol, accion) => !!ACCIONES[rol]?.includes(accion);

export const ETIQUETAS = {
  estado: 'Mi estado', campo: 'Campo', base: 'Base',
  trabajador: 'Trabajador', supervisor: 'Supervisor de campo', consultor: 'Consultor SST',
  ingsst: 'Ing. SST', consulta: 'Consulta',
};
