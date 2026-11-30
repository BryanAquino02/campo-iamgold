import { hashPin } from './auth.js';

// SOLO DEMO: PIN 1234 para todos. En producción los PIN se guardan cifrados en la base, nunca en el código.
const demo = hashPin('1234');

export const usuarios = [
  { id: 'u1', dni: '45678912', nombre: 'Ana Quispe', rol: 'supervisor', trabajadorId: 't1', pinHash: demo },
  { id: 'u2', dni: '41234567', nombre: 'Rosa Díaz', rol: 'trabajador', trabajadorId: 't3', pinHash: demo },
  { id: 'u3', dni: '42345678', nombre: 'Luis Cabrera', rol: 'trabajador', trabajadorId: 't2', pinHash: demo },
  { id: 'u4', dni: '43456789', nombre: 'Consultor SST', rol: 'consultor', pinHash: demo },
  { id: 'u5', dni: '44567890', nombre: 'Ing. SST', rol: 'ingsst', pinHash: demo },
  { id: 'u6', dni: '46789012', nombre: 'Gerencia Exploración', rol: 'consulta', pinHash: demo },
];
