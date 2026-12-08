// Lector de archivos .ics (exportados de Google Calendar) con eventos repetidos (RRULE).
import { DIA_MS } from './util.js';

const ZONA_DEFECTO = 'America/Argentina/Buenos_Aires';

/** Separa el archivo en eventos VEVENT con sus propiedades. */
export function leerIcs(texto) {
  const lineas = texto.replace(/\r\n?/g, '\n').replace(/\n[ \t]/g, '').split('\n');
  const eventos = [];
  let ev = null;
  for (const linea of lineas) {
    if (linea === 'BEGIN:VEVENT') { ev = { exdates: [] }; continue; }
    if (linea === 'END:VEVENT') { if (ev) eventos.push(ev); ev = null; continue; }
    if (!ev) continue;
    const dp = buscarDosPuntos(linea);
    if (dp < 0) continue;
    const cab = linea.slice(0, dp), valor = linea.slice(dp + 1);
    const [nombre, ...ps] = cab.split(';');
    const params = {};
    for (const p of ps) { const i = p.indexOf('='); if (i > 0) params[p.slice(0, i).toUpperCase()] = p.slice(i + 1).replace(/^"|"$/g, ''); }
    switch (nombre.toUpperCase()) {
      case 'UID': ev.uid = valor; break;
      case 'SUMMARY': ev.titulo = desescapar(valor); break;
      case 'DTSTART': ev.ini = { valor, params }; break;
      case 'DTEND': ev.fin = { valor, params }; break;
      case 'DURATION': ev.duracion = valor; break;
      case 'RRULE': ev.rrule = valor; break;
      case 'EXDATE': valor.split(',').forEach(v => ev.exdates.push({ valor: v, params })); break;
      case 'RECURRENCE-ID': ev.recId = { valor, params }; break;
      case 'STATUS': ev.estado = valor.toUpperCase(); break;
    }
  }
  return eventos;
}

function buscarDosPuntos(linea) {
  // los parámetros pueden tener ":" entre comillas
  let comillas = false;
  for (let i = 0; i < linea.length; i++) {
    if (linea[i] === '"') comillas = !comillas;
    else if (linea[i] === ':' && !comillas) return i;
  }
  return -1;
}

function desescapar(s) {
  return s.replace(/\\n/gi, ' ').replace(/\\([,;\\])/g, '$1').trim();
}

// ---------- fechas ----------
const cacheFmt = {};
/** Minutos que la zona horaria está adelantada respecto de UTC en ese instante (Argentina: -180). */
function offsetZona(zona, ms) {
  try {
    const f = cacheFmt[zona] || (cacheFmt[zona] = new Intl.DateTimeFormat('en-US', {
      timeZone: zona, hourCycle: 'h23', year: 'numeric', month: '2-digit', day: '2-digit',
      hour: '2-digit', minute: '2-digit', second: '2-digit'
    }));
    const p = {};
    for (const x of f.formatToParts(new Date(ms))) p[x.type] = x.value;
    const comoUtc = Date.UTC(+p.year, +p.month - 1, +p.day, +p.hour % 24, +p.minute, +p.second);
    return Math.round((comoUtc - ms) / 60000);
  } catch (e) {
    return -180;
  }
}

/** "Hora de pared" (guardada como Date.UTC) -> instante real en ms. */
function aInstante(pared, zona) {
  let off = offsetZona(zona, pared);
  let t = pared - off * 60000;
  const off2 = offsetZona(zona, t);
  if (off2 !== off) t = pared - off2 * 60000;
  return t;
}

/** Lee una fecha del .ics: devuelve la hora de pared, la zona y si es de todo el día. */
function leerFecha(f, zonaDefecto) {
  if (!f) return null;
  const v = f.valor.trim();
  const m = v.match(/^(\d{4})(\d{2})(\d{2})(?:T(\d{2})(\d{2})(\d{2})?(Z)?)?$/);
  if (!m) return null;
  const pared = Date.UTC(+m[1], +m[2] - 1, +m[3], +(m[4] || 0), +(m[5] || 0), +(m[6] || 0));
  const todoElDia = !m[4] || f.params.VALUE === 'DATE';
  if (m[7]) return { pared, zona: 'UTC', todoElDia: false };
  return { pared, zona: todoElDia ? zonaDefecto : (f.params.TZID || zonaDefecto), todoElDia };
}

function duracionMs(d) {
  const m = String(d || '').match(/^([+-])?P(?:(\d+)W)?(?:(\d+)D)?(?:T(?:(\d+)H)?(?:(\d+)M)?(?:(\d+)S)?)?$/);
  if (!m) return 0;
  const ms = ((+m[2] || 0) * 7 + (+m[3] || 0)) * DIA_MS + (+m[4] || 0) * 3600000 + (+m[5] || 0) * 60000 + (+m[6] || 0) * 1000;
  return m[1] === '-' ? -ms : ms;
}

// ---------- repeticiones ----------
const DIAS_RR = { SU: 0, MO: 1, TU: 2, WE: 3, TH: 4, FR: 5, SA: 6 };

function leerRrule(s) {
  const r = {};
  for (const p of s.split(';')) { const [k, v] = p.split('='); if (k) r[k.toUpperCase()] = v; }
  return {
    freq: r.FREQ,
    intervalo: Math.max(1, parseInt(r.INTERVAL || '1', 10)),
    cuenta: r.COUNT ? parseInt(r.COUNT, 10) : null,
    hasta: r.UNTIL || null,
    porDia: r.BYDAY ? r.BYDAY.split(',').map(x => { const m = x.match(/^([+-]?\d+)?([A-Z]{2})$/); return m ? { n: m[1] ? +m[1] : 0, d: DIAS_RR[m[2]] } : null; }).filter(Boolean) : null,
    porDiaMes: r.BYMONTHDAY ? r.BYMONTHDAY.split(',').map(Number) : null,
    porMes: r.BYMONTH ? r.BYMONTH.split(',').map(Number) : null,
    inicioSemana: DIAS_RR[r.WKST || 'MO'],
  };
}

const diasDelMes = (y, m) => new Date(Date.UTC(y, m + 1, 0)).getUTCDate();

/** Días (como Date.UTC a las 00:00) de un mes que cumplen BYDAY / BYMONTHDAY. */
function diasEnMes(y, m, rr, diaBase) {
  const n = diasDelMes(y, m);
  let dias = [];
  if (rr.porDiaMes) {
    dias = rr.porDiaMes.map(d => d > 0 ? d : n + d + 1).filter(d => d >= 1 && d <= n);
  } else if (rr.porDia) {
    for (const { n: ord, d } of rr.porDia) {
      const todos = [];
      for (let k = 1; k <= n; k++) if (new Date(Date.UTC(y, m, k)).getUTCDay() === d) todos.push(k);
      if (!ord) dias.push(...todos);
      else { const k = ord > 0 ? todos[ord - 1] : todos[todos.length + ord]; if (k) dias.push(k); }
    }
  } else if (diaBase <= n) dias = [diaBase];
  return [...new Set(dias)].sort((a, b) => a - b).map(d => Date.UTC(y, m, d));
}

/** Fechas de inicio (hora de pared) de un evento repetido, hasta el límite. */
function repeticiones(inicioPared, rrule, limitePared, hastaInstante) {
  const rr = leerRrule(rrule);
  const ini = new Date(inicioPared);
  const hora = inicioPared - Date.UTC(ini.getUTCFullYear(), ini.getUTCMonth(), ini.getUTCDate());
  const salida = [];
  let total = 0;
  const agregar = diaUtc => {
    const t = diaUtc + hora;
    if (t < inicioPared) return true;
    if (rr.cuenta !== null && total >= rr.cuenta) return false;
    if (hastaInstante !== null && hastaInstante(t)) return false;
    if (t > limitePared) return false;
    total++;
    salida.push(t);
    return true;
  };
  const MAX = 4000;
  let sigue = true;
  if (rr.freq === 'DAILY') {
    for (let k = 0; sigue && k < MAX * rr.intervalo; k += rr.intervalo) {
      const d = Date.UTC(ini.getUTCFullYear(), ini.getUTCMonth(), ini.getUTCDate() + k);
      const dd = new Date(d);
      if (rr.porMes && !rr.porMes.includes(dd.getUTCMonth() + 1)) { if (d + hora > limitePared) break; continue; }
      if (rr.porDia && !rr.porDia.some(x => x.d === dd.getUTCDay())) { if (d + hora > limitePared) break; continue; }
      sigue = agregar(d);
    }
  } else if (rr.freq === 'WEEKLY') {
    const dias = rr.porDia ? rr.porDia.map(x => x.d) : [ini.getUTCDay()];
    const desplaz = (ini.getUTCDay() - rr.inicioSemana + 7) % 7;
    const lunes = Date.UTC(ini.getUTCFullYear(), ini.getUTCMonth(), ini.getUTCDate() - desplaz);
    const orden = dias.map(d => (d - rr.inicioSemana + 7) % 7).sort((a, b) => a - b);
    for (let w = 0; sigue && w < MAX; w += rr.intervalo) {
      for (const o of orden) {
        sigue = agregar(lunes + (w * 7 + o) * DIA_MS);
        if (!sigue) break;
      }
    }
  } else if (rr.freq === 'MONTHLY') {
    for (let k = 0; sigue && k < MAX; k += rr.intervalo) {
      const y = ini.getUTCFullYear() + Math.floor((ini.getUTCMonth() + k) / 12);
      const m = (ini.getUTCMonth() + k) % 12;
      if (Date.UTC(y, m, 1) > limitePared) break;
      if (rr.porMes && !rr.porMes.includes(m + 1)) continue;
      for (const d of diasEnMes(y, m, rr, ini.getUTCDate())) { sigue = agregar(d); if (!sigue) break; }
    }
  } else if (rr.freq === 'YEARLY') {
    for (let k = 0; sigue && k < 200; k += rr.intervalo) {
      const y = ini.getUTCFullYear() + k;
      if (Date.UTC(y, 0, 1) > limitePared) break;
      const meses = rr.porMes ? rr.porMes.map(x => x - 1) : [ini.getUTCMonth()];
      for (const m of meses) {
        const r2 = rr.porMes || rr.porDiaMes || rr.porDia ? rr : { ...rr, porDia: null, porDiaMes: null };
        for (const d of diasEnMes(y, m, r2, ini.getUTCDate())) { sigue = agregar(d); if (!sigue) break; }
        if (!sigue) break;
      }
    }
  } else {
    agregar(Date.UTC(ini.getUTCFullYear(), ini.getUTCMonth(), ini.getUTCDate()));
  }
  return salida;
}

/**
 * Convierte el .ics en una lista de eventos simples { uid, titulo, ini, fin, todoElDia } (ms reales),
 * repitiendo los eventos periódicos entre "desde" y "hasta" (ms).
 */
export function expandirIcs(texto, desde, hasta, zonaDefecto = ZONA_DEFECTO) {
  const vevents = leerIcs(texto);
  const cambios = {};
  for (const v of vevents) if (v.recId && v.uid) (cambios[v.uid] = cambios[v.uid] || []).push(v);
  const salida = [];
  const instante = f => aInstante(f.pared, f.zona);

  const empujar = (v, iniMs, finMs, todoElDia, idExtra) => {
    if (v.estado === 'CANCELLED') return;
    if (finMs <= desde || iniMs >= hasta) return;
    salida.push({ uid: (v.uid || 'sin-uid') + (idExtra ? '#' + idExtra : ''), titulo: v.titulo || '', ini: iniMs, fin: finMs, todoElDia });
  };

  for (const v of vevents) {
    const fi = leerFecha(v.ini, zonaDefecto);
    if (!fi) continue;
    let dur;
    const ff = leerFecha(v.fin, zonaDefecto);
    if (ff) dur = ff.todoElDia ? ff.pared - fi.pared : instante(ff) - instante(fi);
    else if (v.duracion) dur = duracionMs(v.duracion);
    else dur = fi.todoElDia ? DIA_MS : 0;
    const finDe = (paredIni) => fi.todoElDia ? aInstante(paredIni + dur, fi.zona) : aInstante(paredIni, fi.zona) + dur;

    if (v.recId) {
      // una repetición modificada: reemplaza a la original
      const iniMs = aInstante(fi.pared, fi.zona);
      empujar(v, iniMs, finDe(fi.pared), fi.todoElDia, 'r' + recIdClave(v.recId, zonaDefecto));
      continue;
    }
    if (!v.rrule) {
      empujar(v, aInstante(fi.pared, fi.zona), finDe(fi.pared), fi.todoElDia);
      continue;
    }
    const excluidas = new Set(v.exdates.map(x => { const f = leerFecha(x, fi.zona); return f ? instante(f) : null; }));
    for (const c of cambios[v.uid] || []) excluidas.add(recIdInstante(c.recId, fi.zona));
    const rr = leerRrule(v.rrule);
    let hastaFn = null;
    if (rr.hasta) {
      const fu = leerFecha({ valor: rr.hasta, params: {} }, fi.zona);
      if (fu) {
        const lim = fu.todoElDia ? fu.pared + DIA_MS - 1 : instante(fu);
        hastaFn = fu.todoElDia ? (t => t > lim) : (t => aInstante(t, fi.zona) > lim);
      }
    }
    const limitePared = hasta + 2 * DIA_MS - (offsetZona(fi.zona, hasta) * -60000);
    for (const p of repeticiones(fi.pared, v.rrule, limitePared, hastaFn)) {
      const iniMs = aInstante(p, fi.zona);
      if (excluidas.has(iniMs)) continue;
      empujar(v, iniMs, finDe(p), fi.todoElDia, 'r' + iniMs);
    }
  }
  return salida.sort((a, b) => a.ini - b.ini);
}

function recIdInstante(r, zona) {
  const f = leerFecha(r, zona);
  return f ? aInstante(f.pared, f.zona) : null;
}
function recIdClave(r, zona) { return recIdInstante(r, zona); }

// ---------- .zip de Google Calendar ----------
/** Si el archivo es un .zip (exportación de Google Calendar), devuelve el texto de cada .ics adentro. */
export async function textosDeArchivo(archivo) {
  const buf = new Uint8Array(await archivo.arrayBuffer());
  if (buf[0] === 0x50 && buf[1] === 0x4b) return leerZip(buf);
  return [new TextDecoder('utf-8').decode(buf)];
}

async function leerZip(buf) {
  const dv = new DataView(buf.buffer, buf.byteOffset, buf.byteLength);
  // buscar el directorio central desde el final
  let fin = -1;
  for (let i = buf.length - 22; i >= Math.max(0, buf.length - 65557); i--) {
    if (dv.getUint32(i, true) === 0x06054b50) { fin = i; break; }
  }
  if (fin < 0) throw new Error('El .zip está dañado.');
  const cantidad = dv.getUint16(fin + 10, true);
  let p = dv.getUint32(fin + 16, true);
  const textos = [];
  for (let k = 0; k < cantidad; k++) {
    if (dv.getUint32(p, true) !== 0x02014b50) break;
    const metodo = dv.getUint16(p + 10, true);
    const tamComp = dv.getUint32(p + 20, true);
    const lnom = dv.getUint16(p + 28, true), lext = dv.getUint16(p + 30, true), lcom = dv.getUint16(p + 32, true);
    const local = dv.getUint32(p + 42, true);
    const nombre = new TextDecoder().decode(buf.subarray(p + 46, p + 46 + lnom));
    p += 46 + lnom + lext + lcom;
    if (!/\.ics$/i.test(nombre)) continue;
    const ini = local + 30 + dv.getUint16(local + 26, true) + dv.getUint16(local + 28, true);
    const datos = buf.subarray(ini, ini + tamComp);
    let bytes;
    if (metodo === 0) bytes = datos;
    else if (metodo === 8) {
      if (typeof DecompressionStream === 'undefined') throw new Error('Este navegador no abre .zip: descomprimilo y elegí el .ics.');
      const ds = new Blob([datos]).stream().pipeThrough(new DecompressionStream('deflate-raw'));
      bytes = new Uint8Array(await new Response(ds).arrayBuffer());
    } else continue;
    textos.push(new TextDecoder('utf-8').decode(bytes));
  }
  if (!textos.length) throw new Error('El .zip no tiene archivos .ics.');
  return textos;
}
