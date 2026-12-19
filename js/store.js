// Datos guardados solo en este teléfono (localStorage). Nada se manda a ningún servidor.
const CLAVE = 'haberes.v1';

export const ESTADOS_DEUDA = ['A reclamar', 'Reclamado', 'Anotado', 'Cobrado'];

export const FERIADOS_DEFECTO = [
  ['2026-10-12', 'Diversidad Cultural'], ['2026-11-09', 'Feriado nacional (visita del Papa)'],
  ['2026-11-10', 'Feriado Córdoba (visita del Papa)'], ['2026-11-23', 'Soberanía Nacional (trasladado)'],
  ['2026-12-08', 'Inmaculada Concepción'], ['2026-12-25', 'Navidad'],
  ['2027-01-01', 'Año Nuevo'], ['2027-02-08', 'Carnaval'], ['2027-02-09', 'Carnaval'],
  ['2027-03-24', 'Memoria por la Verdad y la Justicia'], ['2027-03-26', 'Viernes Santo'],
  ['2027-04-02', 'Malvinas'], ['2027-05-01', 'Día del Trabajador'], ['2027-05-25', 'Revolución de Mayo'],
  ['2027-06-20', 'Belgrano'], ['2027-06-21', 'Güemes (trasladado del 17)'], ['2027-07-09', 'Independencia'],
  ['2027-08-16', 'San Martín (trasladado)'], ['2027-10-11', 'Diversidad Cultural (trasladado)'],
  ['2027-11-20', 'Soberanía Nacional'], ['2027-12-08', 'Inmaculada Concepción'], ['2027-12-25', 'Navidad'],
].map(([fecha, nombre]) => ({ fecha, nombre }));

export function reglasDefecto() {
  return {
    divisor: 144,            // valor hora = (básico + antigüedad + título) / 144
    divisorFeriado: 25,      // guardia básica en feriado: 1 día = (básico + antigüedad + título) / 25
    antiguedadPct: 0.02,     // 2% por año
    nocturnoPct: 0.15,       // horas nocturnas +15%
    nocIni: 21, nocFin: 6,
    sabCorte: 13,            // sábado: antes de las 13 al 50%, después al 100%
    diaCorte: 15,            // lo hecho del 16 al 31 se cobra el mes siguiente
    corteDesde: '',          // vacío = siempre
    regimenNuevoPasivas: '', // vacío = cada día de pasiva se paga Módulo / 7, sin módulo fijo
    minLlamado: 0,           // horas mínimas por activación (0 = horas reales)
    descuentosPct: 0.18,     // jubilación 11% + PAMI 3% + obra social 3% + aporte solidario 1%
    factores: { lv: 1.5, sabMan: 1.5, sabTar: 2, dom: 2, fer: 2, basFer: 2, colecta: 1.5 },
    aguinaldoBase: 'B',      // B = mes más alto ya cobrado, todo lo remunerativo (como liquida el hospital)
    aguinaldoV: 2,
    diaHabilPago: 4,
    margen: 2000,
  };
}

export function estadoInicial() {
  return {
    version: 1,
    config: {
      personal: {
        firma: '', saludo: 'Hola, disculpe las molestias.',
        antiguedadDesde: '', ingreso: '', convenio5: false, titulo: false,
      },
      escala: [],
      reglas: reglasDefecto(),
      feriados: FERIADOS_DEFECTO.map(f => ({ ...f })),
      alias: [],
    },
    eventos: [],
    periodos: {},
    deudas: [],
    ui: {},
  };
}

function completar(e) {
  const base = estadoInicial();
  const s = { ...base, ...e };
  s.config = { ...base.config, ...(e.config || {}) };
  s.config.personal = { ...base.config.personal, ...((e.config || {}).personal || {}) };
  s.config.reglas = { ...base.config.reglas, ...((e.config || {}).reglas || {}) };
  s.config.reglas.factores = { ...base.config.reglas.factores, ...(((e.config || {}).reglas || {}).factores || {}) };
  // 1.6.0: el aguinaldo pasa a calcularse con el mes más alto ya cobrado, todo lo remunerativo
  if ((Number(((e.config || {}).reglas || {}).aguinaldoV) || 1) < 2) { s.config.reglas.aguinaldoBase = 'B'; s.config.reglas.aguinaldoV = 2; }
  for (const k of ['eventos', 'deudas']) if (!Array.isArray(s[k])) s[k] = [];
  if (!s.periodos || typeof s.periodos !== 'object') s.periodos = {};
  if (!s.ui) s.ui = {};
  return s;
}

export function cargar() {
  try {
    const t = localStorage.getItem(CLAVE);
    if (t) return completar(JSON.parse(t));
  } catch (e) { /* sin almacenamiento: se usa el estado inicial */ }
  return estadoInicial();
}

export function guardar(estado) {
  try {
    localStorage.setItem(CLAVE, JSON.stringify(estado));
    return true;
  } catch (e) {
    return false;
  }
}

/** Copia de seguridad completa (para pasar a otro teléfono). */
export function respaldo(estado) {
  return JSON.stringify({ app: 'haberes', ...estado }, null, 1);
}
export function leerRespaldo(texto) {
  const e = JSON.parse(texto);
  if (!e || e.app !== 'haberes' || !e.config) throw new Error('El archivo no es una copia de seguridad de Haberes.');
  delete e.app;
  return completar(e);
}

// ---------- compartir escala y reglas con compañeros (sin datos personales) ----------
function aBase64Url(texto) {
  const bytes = new TextEncoder().encode(texto);
  let bin = '';
  bytes.forEach(b => { bin += String.fromCharCode(b); });
  return btoa(bin).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}
function deBase64Url(s) {
  const bin = atob(s.replace(/-/g, '+').replace(/_/g, '/'));
  return new TextDecoder().decode(Uint8Array.from(bin, c => c.charCodeAt(0)));
}

/** Link con la escala, las reglas, los feriados y las palabras: va después del "#", así no llega a ningún servidor. */
export function linkCompartir(estado, base) {
  const { escala, reglas, feriados, alias } = estado.config;
  const datos = { v: 1, escala, reglas, feriados, alias };
  return base.split('#')[0] + '#compartido=' + aBase64Url(JSON.stringify(datos));
}
export function leerCompartido(hash) {
  const m = String(hash || '').match(/compartido=([A-Za-z0-9_-]+)/);
  if (!m) return null;
  const d = JSON.parse(deBase64Url(m[1]));
  if (!d || d.v !== 1) return null;
  return d;
}
export function aplicarCompartido(estado, d) {
  const c = estado.config;
  if (Array.isArray(d.escala)) c.escala = d.escala;
  if (d.reglas) c.reglas = { ...reglasDefecto(), ...d.reglas, factores: { ...reglasDefecto().factores, ...(d.reglas.factores || {}) } };
  if (d.reglas && (Number(d.reglas.aguinaldoV) || 1) < 2) { c.reglas.aguinaldoBase = 'B'; c.reglas.aguinaldoV = 2; }
  if (Array.isArray(d.feriados)) c.feriados = d.feriados;
  if (Array.isArray(d.alias)) c.alias = d.alias;
}
