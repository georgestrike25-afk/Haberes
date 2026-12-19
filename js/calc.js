// Motor de cálculo: las mismas reglas que la planilla de Google Sheets.
// Ninguna regla está fija acá: todos los valores salen de la configuración de cada persona.
import {
  round2, local, claveDia, msDeClave, DIA_MS, ym, ymDeMs, sumarMeses, partesYm, ultimoDia, normalizar
} from './util.js';

export const CATEGORIAS = {
  BASICO: { nombre: 'Guardia básica', color: '#2E6BD8' },
  EXTRA: { nombre: 'Guardia extra', color: '#D9480F' },
  ACTIVACION: { nombre: 'Activación (llamado en pasiva)', color: '#C2255C' },
  PASIVA: { nombre: 'Guardia pasiva', color: '#6741D9' },
  COLECTA: { nombre: 'Colecta', color: '#2B8A3E' },
  'CONVENIO-5': { nombre: 'Convenio-5', color: '#5C677D' },
  FERIADO: { nombre: 'Feriado', color: '#E67700' },
  VACACIONES: { nombre: 'Vacaciones', color: '#0B7285' },
  TRANSPORTE: { nombre: 'Transporte a cobrar', color: '#795548' },
};

/** Categoría de un evento según la etiqueta del título ([BASICO], [EXTRA]...) o las palabras configuradas. */
export function categoriaDe(titulo, alias = []) {
  const t = normalizar(titulo);
  for (const c of Object.keys(CATEGORIAS)) if (t.includes('[' + c + ']')) return c;
  for (const a of alias) {
    if (a && a.texto && a.cat && t.includes(normalizar(a.texto))) return a.cat;
  }
  return null;
}

/** Días feriados: los de la lista más los días marcados [FERIADO] en el calendario. */
export function diasFeriados(cfg, eventos) {
  const s = new Set((cfg.feriados || []).map(f => f.fecha));
  for (const ev of eventos) {
    if (ev.cat !== 'FERIADO') continue;
    for (let t = ev.ini; t < Math.max(ev.fin, ev.ini + 1); t += DIA_MS) s.add(claveDia(t));
  }
  return s;
}

function diasConExtra(eventos) {
  const s = new Set();
  for (const ev of eventos) if (ev.cat === 'EXTRA') s.add(claveDia(ev.ini));
  return s;
}

/** Período (mes de liquidación) de un evento: lo del día 16 en adelante pasa al mes siguiente. */
export function periodoDe(ev, r) {
  const dia = claveDia(ev.ini);
  const regimenNuevo = !r.regimenNuevoPasivas || dia >= r.regimenNuevoPasivas;
  const aplicaCorte = ev.cat !== 'PASIVA' || regimenNuevo;
  const p = ymDeMs(ev.ini);
  if (aplicaCorte && (!r.corteDesde || dia >= r.corteDesde) && local(ev.ini).getUTCDate() > r.diaCorte) {
    return sumarMeses(p, 1);
  }
  return p;
}

const PASO_MIN = 15;
const vacio = () => ({ pasiva: 0, lv: 0, sabMan: 0, sabTar: 0, dom: 0, fer: 0, basFer: 0, diasFer: 0, noc: 0, colecta: 0 });

/** Separa las horas de un evento por tipo (igual que la función clasificar_ de la planilla). */
export function clasificar(ev, r, feriados, extras) {
  const q = vacio();
  let fin = ev.fin;
  const horasEv = (ev.fin - ev.ini) / 3600000;
  const dia = claveDia(ev.ini);
  q.periodo = periodoDe(ev, r);
  q.detalle = '';
  if (ev.cat === 'PASIVA') {
    const dias = Math.max(1, Math.round(horasEv / 24));
    const regimenNuevo = !r.regimenNuevoPasivas || dia >= r.regimenNuevoPasivas;
    if (regimenNuevo) {
      q.pasiva = dias;
      q.detalle = dias + (dias === 1 ? ' día' : ' días') + ' de pasiva';
    } else {
      let extra = 0;
      for (let i = 0; i < dias; i++) if (extras.has(claveDia(ev.ini + i * DIA_MS))) extra++;
      q.pasiva = extra;
      q.detalle = dias + ' día(s) de pasiva' + (extra ? ', ' + extra + ' extra' : ', dentro del módulo');
    }
    return q;
  }
  if (ev.cat === 'COLECTA') {
    q.colecta = round2(horasEv);
    q.detalle = q.colecta + ' hs de colecta';
    return q;
  }
  if (!['BASICO', 'EXTRA', 'ACTIVACION'].includes(ev.cat)) return q;

  let minimo = false;
  if (ev.cat === 'ACTIVACION' && r.minLlamado > 0 && horasEv < r.minLlamado) {
    fin = ev.ini + r.minLlamado * 3600000;
    minimo = true;
  }
  const paso = PASO_MIN / 60;
  for (let t = ev.ini; t < fin; t += PASO_MIN * 60000) {
    const l = local(t);
    const h = l.getUTCHours() + l.getUTCMinutes() / 60;
    const wd = l.getUTCDay();
    const esFer = feriados.has(claveDia(t));
    if (h >= r.nocIni || h < r.nocFin) q.noc += paso;
    if (ev.cat === 'BASICO') {
      if (esFer) q.basFer += paso;
    } else if (esFer) q.fer += paso;
    else if (wd === 0) q.dom += paso;
    else if (wd === 6) { if (h < r.sabCorte) q.sabMan += paso; else q.sabTar += paso; }
    else q.lv += paso;
  }
  for (const k of ['noc', 'basFer', 'fer', 'dom', 'sabMan', 'sabTar', 'lv']) q[k] = round2(q[k]);
  // Guardia básica que toca un feriado: el hospital paga 1 día = (básico + antigüedad + título) / 25, sin importar las horas.
  if (ev.cat === 'BASICO' && q.basFer > 0) q.diasFer = 1;
  const partes = [];
  if (ev.cat !== 'BASICO') {
    if (q.lv) partes.push(q.lv + ' hs lun-vie');
    if (q.sabMan) partes.push(q.sabMan + ' hs sáb antes de las ' + r.sabCorte);
    if (q.sabTar) partes.push(q.sabTar + ' hs sáb desde las ' + r.sabCorte);
    if (q.dom) partes.push(q.dom + ' hs domingo');
    if (q.fer) partes.push(q.fer + ' hs feriado');
  } else if (q.basFer) partes.push(q.basFer + ' hs en feriado (se paga 1 día)');
  if (q.noc) partes.push(q.noc + ' nocturnas');
  q.detalle = round2(horasEv) + ' hs' + (minimo ? ' (mínimo ' + r.minLlamado + ' hs)' : '') +
    (partes.length ? ': ' + partes.join(', ') : '');
  return q;
}

/** Fila de la escala vigente para el período (la última con "desde" <= período). */
export function escalaDe(cfg, p) {
  const filas = (cfg.escala || []).filter(f => f.desde && f.desde <= p).sort((a, b) => a.desde < b.desde ? -1 : 1);
  return filas.length ? filas[filas.length - 1] : null;
}

/** Años de antigüedad cumplidos al primer día del período. */
export function aniosAntiguedad(desde, p) {
  if (!desde) return 0;
  const [y0, m0, d0] = desde.split('-').map(Number);
  const [y, m] = partesYm(p);
  let a = y - y0;
  if (m < m0 || (m === m0 && 1 < d0)) a--;
  return Math.max(0, a);
}

/** Todo lo calculable de un estado: clasifica los eventos una sola vez. */
export function preparar(estado) {
  const cfg = estado.config;
  const r = cfg.reglas;
  const eventos = (estado.eventos || []).filter(e => e.cat);
  const feriados = diasFeriados(cfg, eventos);
  const extras = diasConExtra(eventos);
  const porPeriodo = {};
  const clasificados = eventos.map(ev => {
    const q = clasificar(ev, r, feriados, extras);
    (porPeriodo[q.periodo] = porPeriodo[q.periodo] || []).push({ ev, q });
    return { ev, q };
  });
  return { estado, cfg, r, feriados, porPeriodo, clasificados, cache: {} };
}

const CLAVES_Q = Object.keys(vacio());

/** Liquidación de un período (lo que tendría que decir el recibo de ese mes). */
export function liquidar(ctx, p) {
  if (ctx.cache[p]) return ctx.cache[p];
  const { cfg, r } = ctx;
  const per = cfg.personal;
  const esc = escalaDe(cfg, p);
  const aj = (ctx.estado.periodos || {})[p] || {};
  const cant = vacio();
  for (const { q } of ctx.porPeriodo[p] || []) for (const k of CLAVES_Q) cant[k] += q[k];
  for (const k of CLAVES_Q) cant[k] = round2(cant[k] + (Number((aj.cantidades || {})[k]) || 0));

  const res = { periodo: p, escala: esc, cant, eventos: ctx.porPeriodo[p] || [] };
  if (!esc) { res.sinEscala = true; ctx.cache[p] = res; return res; }

  const bas = Number(esc.basico) || 0;
  const mod = Number(esc.moduloPasiva) || 0;
  const tit = per.titulo ? (Number(esc.titulo) || 0) : 0;
  const anios = aniosAntiguedad(per.antiguedadDesde, p);
  const antp = anios * r.antiguedadPct;
  const vh = round2((bas * (1 + antp) + tit) / r.divisor);
  const regimenNuevo = !r.regimenNuevoPasivas || p >= r.regimenNuevoPasivas.slice(0, 7);
  const f = r.factores;

  const h = {
    basico: bas,
    antiguedad: round2(bas * antp),
    titulo: tit,
    ajuste: Number(aj.ajusteRem) || 0,
    convenio: per.convenio5 ? (aj.convenio5 !== undefined && aj.convenio5 !== null && aj.convenio5 !== '' ? Number(aj.convenio5) : round2(bas / 5)) : 0,
    pasiva: (regimenNuevo ? 0 : mod) + round2(mod / 7 * cant.pasiva),
    lv: round2(cant.lv * vh * f.lv),
    sabMan: round2(cant.sabMan * vh * f.sabMan),
    sabTar: round2(cant.sabTar * vh * f.sabTar),
    dom: round2(cant.dom * vh * f.dom),
    fer: round2(cant.fer * vh * f.fer),
    basFer: round2(cant.diasFer * (bas + round2(bas * antp) + tit) / (Number(r.divisorFeriado) || 25)),
    noc: round2(cant.noc * vh * r.nocturnoPct),
    colecta: round2(cant.colecta * vh * f.colecta),
  };
  const variables = round2(h.convenio + h.pasiva + h.lv + h.sabMan + h.sabTar + h.dom + h.fer + h.basFer + h.noc + h.colecta);
  const rem = round2(h.basico + h.antiguedad + h.titulo + h.ajuste + variables);
  const desc = -round2(rem * r.descuentosPct);
  const noRem = round2((Number(esc.sumaFija) || 0) + (Number(esc.vales) || 0) + (Number(aj.ajusteNoRem) || 0));
  const neto = round2(rem + desc + noRem);
  const baseA = round2(h.basico + h.antiguedad + h.titulo + h.ajuste + round2(bas * (Number(per.remanentePct) || 0)));
  Object.assign(res, {
    anios, antp, vh, h, variables, rem, desc, noRem, neto,
    sumaFija: Number(esc.sumaFija) || 0, vales: Number(esc.vales) || 0, ajusteNoRem: Number(aj.ajusteNoRem) || 0,
    baseAguinaldo: r.aguinaldoBase === 'B' ? rem : baseA,
    regimenNuevo,
  });
  // Control contra el recibo
  const cob = (aj.netoRecibo ?? '') === '' && (aj.fuera ?? '') === '' ? null : (Number(aj.netoRecibo) || 0) + (Number(aj.fuera) || 0);
  res.cobrado = cob;
  res.diferencia = cob === null ? null : round2(cob - neto);
  ctx.cache[p] = res;
  return res;
}

/** Remunerativo del recibo sobre el que se hacen los aportes (jubilación / 11%); si no está, el total remunerativo. */
export function baseDelRecibo(rec) {
  if (!rec) return null;
  const jub = (rec.conceptos || []).find(c => /JUBILACI/i.test(c.nombre) && c.monto < 0);
  if (jub) return round2(-jub.monto / 0.11);
  return rec.remunerativo ?? null;
}

/** Aguinaldo que se paga en el mes p (junio o diciembre); null en los otros meses. */
export function aguinaldo(ctx, p) {
  const [y, m] = partesYm(p);
  if (m !== 6 && m !== 12) return null;
  const { cfg, r } = ctx;
  const ini = ym(y, m === 6 ? 1 : 7);
  const ingreso = cfg.personal.ingreso || '';
  const desdeP = ingreso && ingreso.slice(0, 7) > ini ? ingreso.slice(0, 7) : ini;
  // Solo cuentan los meses ya cobrados: el sueldo del mes del aguinaldo se cobra después.
  // Si el recibo de ese mes está cargado, se usa lo que dice el recibo.
  let mejor = 0, mejorP = null, fuente = '';
  for (let q = desdeP; q < p; q = sumarMeses(q, 1)) {
    const l = liquidar(ctx, q);
    if (l.sinEscala) continue;
    const delRecibo = r.aguinaldoBase === 'B' ? baseDelRecibo(((ctx.estado.periodos || {})[q] || {}).recibo) : null;
    const b = delRecibo ?? l.baseAguinaldo;
    if (b > mejor) { mejor = b; mejorP = q; fuente = delRecibo !== null ? 'recibo' : 'app'; }
  }
  const finMs = msDeClave(p + '-' + String(ultimoDia(p)).padStart(2, '0'));
  const iniMs = msDeClave(ini + '-01');
  const ingMs = ingreso ? msDeClave(ingreso) : iniMs;
  const dias = Math.max(0, Math.round((finMs - Math.max(iniMs, ingMs)) / DIA_MS) + 1);
  const diasSem = Math.round((finMs - iniMs) / DIA_MS) + 1;
  const bruto = round2(mejor * 0.5 * Math.min(1, dias / diasSem));
  const desc = -round2(bruto * r.descuentosPct);
  const aj = (ctx.estado.periodos || {})[p] || {};
  const cobrado = (aj.aguinaldoCobrado ?? '') === '' ? null : Number(aj.aguinaldoCobrado);
  const neto = round2(bruto + desc);
  return {
    mejor, mejorP, fuente, dias, diasSem, bruto, desc, neto, cobrado,
    diferencia: cobrado === null ? null : round2(cobrado - neto),
    vence: p + (m === 6 ? '-30' : '-18'),
  };
}

/** Día hábil n del mes (sin sábados, domingos ni feriados). */
export function diaHabil(ctx, p, n) {
  const [y, m] = partesYm(p);
  let c = 0;
  for (let d = 1; d <= ultimoDia(p); d++) {
    const clave = ym(y, m) + '-' + String(d).padStart(2, '0');
    const wd = new Date(Date.UTC(y, m - 1, d)).getUTCDay();
    if (wd === 0 || wd === 6 || ctx.feriados.has(clave)) continue;
    if (++c === n) return clave;
  }
  return null;
}

/** Lo que entra en la cuenta en el mes p: el sueldo del período anterior más el aguinaldo (junio y diciembre). */
export function cobroDelMes(ctx, p) {
  const per = sumarMeses(p, -1);
  const liq = liquidar(ctx, per);
  const ag = aguinaldo(ctx, p);
  const sueldo = liq.sinEscala ? null : liq.neto;
  const transporte = (ctx.estado.eventos || [])
    .filter(e => e.cat === 'TRANSPORTE' && ymDeMs(e.ini) <= p)
    .reduce((s, e) => s + (Number(e.monto) || 0), 0);
  const total = sueldo === null ? null : round2(sueldo + (ag ? ag.neto : 0));
  const cobradoSueldo = liq.cobrado;
  const cobradoAg = ag ? ag.cobrado : null;
  let diferencia = null;
  if (cobradoSueldo !== null || cobradoAg !== null) {
    diferencia = round2((cobradoSueldo ?? 0) + (cobradoAg ?? 0) - (cobradoSueldo !== null ? sueldo : 0) - (cobradoAg !== null ? ag.neto : 0));
  }
  return {
    mes: p, periodo: per, liq, ag, sueldo, total, transporte,
    fechaPago: diaHabil(ctx, p, ctx.r.diaHabilPago || 4),
    cobradoSueldo, cobradoAg, diferencia,
  };
}
