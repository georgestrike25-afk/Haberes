// Pistas para entender un recibo: qué es nuevo, qué cambió y de dónde puede salir cada monto.
// Son deducciones aritméticas: se muestran como "posibles" y nunca cambian el cálculo.
import { pesos, round2 } from './util.js';

const PCT = new Intl.NumberFormat('es-AR', { maximumFractionDigits: 2 });
const pct = x => PCT.format(round2(x * 100)) + '%';
const num = s => Number(String(s).replace(',', '.'));

const NOMBRES_APP = {
  basico: 'Sueldo básico', antiguedad: 'Antigüedad', titulo: 'Título', ajuste: 'Ajuste / retroactivo',
  convenio: 'Convenio-5', pasiva: 'Guardia pasiva', lv: 'Extras lunes a viernes', sabMan: 'Extras sábado a la mañana',
  sabTar: 'Extras sábado a la tarde', dom: 'Extras domingo', fer: 'Extras en feriado', basFer: 'Guardia básica en feriado',
  noc: 'Plus nocturno', colecta: 'Colecta',
};

/** Combinación de conceptos (la de menos conceptos) que suma `objetivo` con tolerancia `tol`. */
function buscarSuma(conceptos, objetivo, tol) {
  const n = conceptos.length;
  if (!n || n > 20) return null;
  let mejor = null, empates = 0;
  for (let m = 1; m < (1 << n); m++) {
    let s = 0, k = 0;
    for (let i = 0; i < n; i++) if (m & (1 << i)) { s += conceptos[i].monto; k++; }
    if (Math.abs(s - objetivo) <= tol) {
      if (!mejor || k < mejor.k) { mejor = { m, k }; empates = 0; }
      else if (k === mejor.k) empates++;
    }
  }
  if (!mejor) return null;
  return { conceptos: conceptos.filter((_, i) => mejor.m & (1 << i)), dudosa: empates > 0 };
}

/** Divisores de jornada habituales para pasar de sueldo mensual a valor hora. */
const DIVISORES = [144, 150, 156, 160, 168, 173, 176, 180, 192, 200, 208, 220, 240];

/** Busca una combinación de conceptos y un divisor habitual que den exactamente el valor hora. Solo si hay una única. */
function origenValorHora(vh, conceptos) {
  const n = conceptos.length;
  if (!n || n > 14) return null;
  const halladas = [];
  for (let m = 1; m < (1 << n); m++) {
    let s = 0;
    for (let i = 0; i < n; i++) if (m & (1 << i)) s += conceptos[i].monto;
    s = round2(s);
    for (const d of DIVISORES) if (round2(s / d) === vh) halladas.push({ m, d, s });
  }
  if (halladas.length !== 1) return null;
  const h = halladas[0];
  return { conceptos: conceptos.filter((_, i) => h.m & (1 << i)), divisor: h.d, suma: h.s };
}

const sinGravado = s => s.replace(/\b(gravad[oa]|exent[oa])\b/ig, '').replace(/\s+/g, ' ').trim().toLowerCase();

/**
 * rec: recibo leído del PDF. previo: recibo del mes anterior (o null). l: liquidación de la app (o null).
 * Devuelve { porCodigo: {codigo: [texto]}, nuevos: Set(codigo), generales: [texto] }.
 */
export function pistasRecibo(rec, previo, l, nombreMesPrevio) {
  const porCodigo = {}, nuevos = new Set(), generales = [];
  const agregar = (c, t) => { (porCodigo[c.codigo] = porCodigo[c.codigo] || []).push(t); };
  const conc = rec.conceptos || [];
  const positivos = conc.filter(c => c.monto > 0);
  const basico = conc.find(c => c.codigo === '100') || conc.find(c => /b[aá]sico/i.test(c.nombre));
  const explicado = new Set();

  // 1. Qué es nuevo y qué cambió respecto del mes anterior
  if (previo && previo.conceptos) {
    const antes = new Map(previo.conceptos.map(c => [c.codigo, c]));
    const ahora = new Set(conc.map(c => c.codigo));
    for (const c of conc) {
      const a = antes.get(c.codigo);
      if (!a) { nuevos.add(c.codigo); continue; }
      const dif = round2(c.monto - a.monto);
      if (Math.abs(dif) >= 0.01) {
        agregar(c, 'En ' + nombreMesPrevio + ' fue ' + pesos(a.monto) + ' (' + (dif > 0 ? '+' : '') + pesos(dif)
          + (a.monto ? ', ' + (dif > 0 ? '+' : '') + pct(dif / Math.abs(a.monto)) : '') + ').');
      }
    }
    for (const a of previo.conceptos) {
      if (!ahora.has(a.codigo)) generales.push('Ya no aparece «' + a.nombre + '» (' + pesos(a.monto) + '), que estaba en ' + nombreMesPrevio + '.');
    }
  }

  // 2. Coincide con algo que calcula la app
  if (l && l.h) {
    for (const c of conc) {
      for (const [k, v] of Object.entries(l.h)) {
        if (c.monto > 0 && v > 0 && Math.abs(c.monto - v) <= Math.max(1, v * 0.0001)) {
          agregar(c, 'Coincide con «' + NOMBRES_APP[k] + '» de la app (' + pesos(v) + ').');
          explicado.add(c);
          break;
        }
      }
    }
  }

  // 3. Montos que se compensan: el mismo total con el signo contrario (pasa de una columna a otra)
  for (const c of conc) {
    const opuestos = conc.filter(o => o !== c && Math.sign(o.monto) === -Math.sign(c.monto))
      .map(o => ({ ...o, monto: Math.abs(o.monto) }));
    const s = buscarSuma(opuestos, Math.abs(c.monto), 0.02);
    if (s && s.conceptos.length <= 3) {
      const nombres = s.conceptos.map(o => '«' + o.nombre + '» (código ' + o.codigo + ')').join(' + ');
      agregar(c, (s.conceptos.length > 1 ? 'Es la suma de ' : 'Se anula con ') + nombres + ', con el signo contrario.');
      explicado.add(c);
      if (s.conceptos.length > 1) {
        for (const o of s.conceptos) {
          const orig = conc.find(x => x.codigo === o.codigo);
          agregar(orig, 'Forma parte de «' + c.nombre + '» (código ' + c.codigo + '), que lo devuelve con el signo contrario.');
          explicado.add(orig);
        }
      }
    }
  }

  // 4. Porcentajes: descuentos (11%, 3%...) y la base sobre la que se calculan
  for (const c of conc) {
    const u = num(c.unidad);
    if (!(c.monto < 0 && c.unidad && u > 0 && u <= 50)) continue;
    const base = Math.abs(c.monto) / (u / 100);
    const tol = 0.01 / (u / 100) + 0.05;
    const s = buscarSuma(positivos, base, tol);
    if (s) {
      const suma = round2(s.conceptos.reduce((t, x) => t + x.monto, 0));
      agregar(c, PCT.format(u) + '% de ' + pesos(suma) + ' = ' + s.conceptos.map(x => x.nombre).join(' + ')
        + (s.dudosa ? ' (hay otra combinación posible)' : '') + '.');
    } else {
      agregar(c, PCT.format(u) + '% de ' + pesos(round2(base)) + (rec.remunerativo ? ' (el remunerativo del recibo es ' + pesos(rec.remunerativo) + ')' : '') + '.');
    }
    explicado.add(c);
  }

  // 5. Horas: valor hora que usó el hospital (junta las partes "gravado" y "exento")
  const vistos = new Set();
  for (const c of conc) {
    if (vistos.has(c) || c.monto <= 0 || !/hora|hs\b/i.test(c.nombre) || !(num(c.unidad) > 0)) continue;
    const hs = num(c.unidad);
    const grupo = conc.filter(o => o.monto > 0 && num(o.unidad) === hs && sinGravado(o.nombre) === sinGravado(c.nombre));
    grupo.forEach(o => vistos.add(o));
    const total = round2(grupo.reduce((s, o) => s + o.monto, 0));
    const recargo = c.nombre.match(/(\d+)\s*%/);
    const factor = recargo ? 1 + Number(recargo[1]) / 100 : 1;
    const vh = round2(total / hs / factor);
    const origen = origenValorHora(vh, conc.filter(o => o.monto > 0 && !grupo.includes(o) && !/hora|hs\b/i.test(o.nombre)));
    const cuenta = PCT.format(hs) + ' hs × ' + pesos(vh) + (factor !== 1 ? ' × ' + PCT.format(factor) : '')
      + '. Valor hora que usó el hospital: ' + pesos(vh) + (l && l.vh ? ' (la app usa ' + pesos(l.vh) + ')' : '') + '.'
      + (origen ? ' Posible origen: (' + origen.conceptos.map(o => o.nombre).join(' + ') + ' = ' + pesos(origen.suma) + ') / ' + origen.divisor + ' = ' + pesos(vh) + '.' : '');
    grupo.forEach(o => {
      const otros = grupo.filter(x => x !== o);
      agregar(o, (otros.length ? 'Junto con «' + otros.map(x => x.nombre).join('», «') + '»: ' + pesos(total) + ' = ' : '') + cuenta);
      explicado.add(o);
    });
  }

  // 6. Antigüedad y otros por unidad: porcentaje del básico
  if (basico) {
    for (const c of conc) {
      if (c === basico || explicado.has(c) || c.monto <= 0) continue;
      const r = c.monto / basico.monto;
      const u = num(c.unidad);
      if (c.unidad && Number.isInteger(u) && u > 0 && u <= 60) {
        const cada = r / u;
        if (Math.abs(cada * 400 - Math.round(cada * 400)) < 0.02) {
          agregar(c, pct(r) + ' del básico = ' + u + ' × ' + pct(cada) + '.');
          explicado.add(c);
          continue;
        }
      }
      if (r < 2) agregar(c, 'Equivale al ' + pct(r) + ' del básico' + (l && l.vh ? ' o a ' + PCT.format(round2(c.monto / l.vh)) + ' horas de valor hora de la app' : '') + '.');
    }
  }
  return { porCodigo, nuevos, generales };
}
