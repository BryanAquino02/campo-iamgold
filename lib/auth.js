import { createHmac, createHash, timingSafeEqual } from 'node:crypto';

const SECRETO = process.env.SESSION_SECRET || 'cambiar-en-produccion';

export const hashPin = (pin) => createHash('sha256').update(`sst:${pin}`).digest('hex');

export function firmar(payload) {
  const cuerpo = Buffer.from(JSON.stringify(payload)).toString('base64url');
  const firma = createHmac('sha256', SECRETO).update(cuerpo).digest('base64url');
  return `${cuerpo}.${firma}`;
}

export function verificar(token) {
  const [cuerpo, firma] = (token || '').split('.');
  if (!cuerpo || !firma) return null;
  const esperada = createHmac('sha256', SECRETO).update(cuerpo).digest('base64url');
  if (firma.length !== esperada.length || !timingSafeEqual(Buffer.from(firma), Buffer.from(esperada))) return null;
  const p = JSON.parse(Buffer.from(cuerpo, 'base64url').toString());
  return p.exp > Date.now() ? p : null;
}
