// Utilidades: números en formato argentino y fechas en hora de Argentina (UTC-3 todo el año).

export const AR_OFFSET_MS = -3 * 3600 * 1000;
export const DIA_MS = 86400000;

const pad = n => (n < 10 ? '0' : '') + n;

export const round2 = x => Math.round((x + Number.EPSILON) * 100) / 100;

const FMT = new Intl.NumberFormat('es-AR', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const FMT_H = new Intl.NumberFormat('es-AR', { maximumFractionDigits: 2 });

/** $ 1.234.567,89 (formato argentino). */
export function pesos(x) {
  if (x === null || x === undefined || x === '' || isNaN(x)) return '-';
  return (x < 0 ? '-$ ' : '$ ') + FMT.format(Math.abs(x));
}
export const numero = x => FMT.format(x || 0);
export const horas = x => FMT_H.format(x || 0);

/** Lee un monto escrito como 68753, 68.753, 68753,5, 1.252.889,09 o 1252889.09. */
export function leerMonto(texto) {
  if (typeof texto === 'number') return texto;
  const s = String(texto || '').trim().replace(/[$\s]/g, '');
  if (!s) return null;
  const neg = s.startsWith('-') || s.startsWith('(');
  const t = s.replace(/[^\d.,]/g, '');
  if (!t) return null;
  const ult = Math.max(t.lastIndexOf(','), t.lastIndexOf('.'));
  let v;
  if (ult >= 0 && t.length - ult - 1 <= 2 && !(t[ult] === '.' && t.split('.').length > 2)) {
    // el último separador es decimal salvo que sea un punto de miles (ej. 1.252.889)
    const dec = t.slice(ult + 1);
    if (t[ult] === '.' && dec.length === 3) v = Number(t.replace(/[.,]/g, ''));
    else v = Number(t.slice(0, ult).replace(/[.,]/g, '') + '.' + dec);
  } else {
    v = Number(t.replace(/[.,]/g, ''));
  }
  return isNaN(v) ? null : (neg ? -v : v);
}

/** Fecha local de Argentina: usar los métodos getUTC* del resultado. */
export const local = ms => new Date(ms + AR_OFFSET_MS);
export const desdeLocal = (y, m, d, h = 0, mi = 0) => Date.UTC(y, m - 1, d, h, mi) - AR_OFFSET_MS;

/** 'YYYY-MM-DD' del día (hora argentina) en que cae el instante. */
export function claveDia(ms) {
  const l = local(ms);
  return l.getUTCFullYear() + '-' + pad(l.getUTCMonth() + 1) + '-' + pad(l.getUTCDate());
}
export function hhmm(ms) {
  const l = local(ms);
  return pad(l.getUTCHours()) + ':' + pad(l.getUTCMinutes());
}
/** 'YYYY-MM-DD' -> ms de las 00:00 de Argentina. */
export function msDeClave(clave) {
  const [y, m, d] = clave.split('-').map(Number);
  return desdeLocal(y, m, d);
}

export const MESES = ['enero', 'febrero', 'marzo', 'abril', 'mayo', 'junio', 'julio', 'agosto',
  'septiembre', 'octubre', 'noviembre', 'diciembre'];
export const DIAS = ['domingo', 'lunes', 'martes', 'miércoles', 'jueves', 'viernes', 'sábado'];
export const DIAS_CORTO = ['dom', 'lun', 'mar', 'mié', 'jue', 'vie', 'sáb'];

/** Meses como 'YYYY-MM'. */
export const ym = (y, m) => y + '-' + pad(m);
export const partesYm = s => s.split('-').map(Number);
export function sumarMeses(s, n) {
  const [y, m] = partesYm(s);
  const t = y * 12 + (m - 1) + n;
  return ym(Math.floor(t / 12), (t % 12) + 1);
}
export function ymDeMs(ms) {
  const l = local(ms);
  return ym(l.getUTCFullYear(), l.getUTCMonth() + 1);
}
export function nombreMes(s, conAnio = true) {
  const [y, m] = partesYm(s);
  return MESES[m - 1] + (conAnio ? ' ' + y : '');
}
export function ultimoDia(s) {
  const [y, m] = partesYm(s);
  return new Date(Date.UTC(y, m, 0)).getUTCDate();
}
export function fechaCorta(clave) {
  const [y, m, d] = clave.split('-');
  return d + '/' + m + '/' + y;
}
export function hoyClave() { return claveDia(Date.now()); }

/** Quita acentos y pasa a mayúsculas, para comparar textos. */
export const normalizar = s => String(s || '').toUpperCase().normalize('NFD').replace(/[̀-ͯ]/g, '');

export function escaparHtml(s) {
  return String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
}

export function nuevoId() {
  return Date.now().toString(36) + Math.random().toString(36).slice(2, 8);
}
