// Lector del recibo de sueldo en PDF. Todo pasa dentro del teléfono: el PDF no se manda a ningún lado.
// Está hecho para el formato de recibo del hospital (columnas COD. / CONCEPTO / UNIDAD / MONTO).
import { leerMonto } from './util.js';

const RE_MONTO = /^-?\d{1,3}(?:\.\d{3})*,\d{2}$/;
let pdfjs = null;

async function cargarPdfjs() {
  if (!pdfjs) {
    pdfjs = await import('./vendor/pdf.min.mjs');
    pdfjs.GlobalWorkerOptions.workerSrc = new URL('./vendor/pdf.worker.min.mjs', import.meta.url).href;
  }
  return pdfjs;
}

/** Lee el PDF (File o Uint8Array) y devuelve los datos del recibo, o lanza un error explicado. */
export async function leerReciboPdf(archivo, lib) {
  const p = lib || await cargarPdfjs();
  const datos = archivo instanceof Uint8Array ? archivo : new Uint8Array(await archivo.arrayBuffer());
  let doc;
  try {
    doc = await p.getDocument({ data: datos, isEvalSupported: false }).promise;
  } catch (e) {
    throw new Error('No pude abrir el PDF. ¿Es el recibo original (no una foto ni una captura)?');
  }
  for (let n = 1; n <= Math.min(doc.numPages, 3); n++) {
    const pagina = await doc.getPage(n);
    const tc = await pagina.getTextContent();
    const items = tc.items
      .map(it => ({ s: String(it.str || '').trim(), x: it.transform[4], y: it.transform[5] }))
      .filter(it => it.s);
    const r = parsearItems(items);
    if (r) return r;
  }
  throw new Error('No encontré los conceptos del recibo. Este lector está hecho para el formato de recibo del hospital.');
}

const normal = s => s.toUpperCase().normalize('NFD').replace(/[̀-ͯ]/g, '');
const buscar = (items, re) => items.find(it => re.test(normal(it.s)));
/** El ítem más cercano en la misma fila (tolerancia en y) que cumple la condición. */
function enFila(items, y, cond, tol = 4) {
  let mejor = null;
  for (const it of items) {
    const d = Math.abs(it.y - y);
    if (d <= tol && cond(it) && (!mejor || d < mejor.d)) mejor = { ...it, d };
  }
  return mejor;
}

/** Arma el recibo a partir de los textos con su posición en la página. */
export function parsearItems(items) {
  const bruto = buscar(items, /^SUELDO BRUTO$/);
  const neto = buscar(items, /^SUELDO NETO:?$/);
  const comp = buscar(items, /^COMPOSICION LABORAL/);
  const cabPer = buscar(items, /^PERIODO ABONADO$/);
  if (!bruto || !neto || !cabPer) return null;
  const xMonto = Math.max(...items.filter(it => RE_MONTO.test(it.s)).map(it => it.x)) - 80;

  // Período, descripción y fecha de pago: la fila de abajo de los títulos
  const filaCab = items.filter(it => it.y < cabPer.y - 5 && it.y > cabPer.y - 30);
  const per = filaCab.find(it => /^\d{2}\/\d{4}$/.test(it.s));
  const fecha = filaCab.find(it => /^\d{2}\/\d{2}\/\d{4}$/.test(it.s));
  const cabDesc = buscar(items, /^DESCRIPCION DEL PAGO$/);
  const desc = cabDesc ? filaCab.filter(it => !/^\d{2}\/\d{4}$/.test(it.s) && !/^\d{2}\/\d{2}\/\d{4}$/.test(it.s))
    .sort((a, b) => Math.abs(a.x - cabDesc.x) - Math.abs(b.x - cabDesc.x))[0] : null;
  if (!per) return null;

  // Conceptos: entre "SUELDO BRUTO" y "COMPOSICIÓN LABORAL" (o "SUELDO NETO")
  const yFin = comp ? comp.y : neto.y;
  const codigos = items.filter(it => /^\d{3,5}$/.test(it.s) && it.x < bruto.x - 150 && it.y < bruto.y - 20 && it.y > yFin + 3)
    .sort((a, b) => b.y - a.y);
  const conceptos = [];
  for (const c of codigos) {
    const nom = enFila(items, c.y, it => it.x > c.x + 10 && it.x < xMonto - 150 && /[A-Za-z]/.test(it.s), 3);
    const mon = enFila(items, c.y, it => it.x >= xMonto && RE_MONTO.test(it.s));
    if (!nom || !mon) continue;
    const uni = enFila(items, c.y, it => it.x > nom.x + 150 && it.x < xMonto - 60 && /^\d+(?:[.,]\d+)?$/.test(it.s), 4);
    conceptos.push({ codigo: c.s, nombre: nom.s, unidad: uni ? uni.s : '', monto: leerMonto(mon.s) });
  }
  const netoM = enFila(items, neto.y, it => it.x >= xMonto && RE_MONTO.test(it.s), 4);
  if (!conceptos.length || !netoM) return null;
  const tras = (re) => {
    const et = buscar(items, re);
    if (!et) return null;
    const v = items.filter(it => Math.abs(it.y - et.y) <= 3 && it.x > et.x && RE_MONTO.test(it.s)).sort((a, b) => a.x - b.x)[0];
    return v ? leerMonto(v.s) : null;
  };
  const [mm, aaaa] = per.s.split('/');
  const r = {
    periodo: aaaa + '-' + mm,
    descripcion: desc ? desc.s : '',
    fechaPago: fecha ? fecha.s.split('/').reverse().join('-') : '',
    conceptos,
    neto: leerMonto(netoM.s),
    remunerativo: tras(/^REMUNERATIVO:$/),
    noRemunerativo: tras(/^NO REMUNERATIVO:$/),
    descuentos: tras(/^DESCUENTOS:$/),
  };
  const suma = Math.round(conceptos.reduce((s, c) => s + c.monto, 0) * 100) / 100;
  r.cierra = Math.abs(suma - r.neto) < 0.05;
  r.tieneBasico = conceptos.some(c => c.codigo === '100');
  r.esAguinaldo = conceptos.some(c => /S\.?\s?A\.?\s?C\b|AGUINALDO/i.test(c.nombre)) || /S\.?A\.?C|AGUINALDO/i.test(r.descripcion);
  return r;
}
