// Haberes: interfaz. Todo se guarda en este teléfono.
import {
  pesos, numero, horas, leerMonto, claveDia, hhmm, local, desdeLocal, msDeClave, DIA_MS,
  ym, ymDeMs, sumarMeses, partesYm, nombreMes, fechaCorta, DIAS, DIAS_CORTO, escaparHtml as e, nuevoId, round2
} from './util.js';
import { CATEGORIAS, categoriaDe, preparar, liquidar, aguinaldo, cobroDelMes, periodoDe } from './calc.js';
import { expandirIcs, textosDeArchivo } from './ics.js';
import { leerReciboPdf } from './recibo.js';
import { pistasRecibo } from './pistas.js';
import { iniciarIntro, sonidoInicio } from './intro.js';
import {
  cargar, guardar, estadoInicial, respaldo, leerRespaldo, linkCompartir, leerCompartido, aplicarCompartido,
  ESTADOS_DEUDA, reglasDefecto
} from './store.js';

const VERSION = '1.6.1';
let estado = cargar();
iniciarIntro(((estado.config || {}).personal || {}).sonidoInicio !== false);
let ctx = null;
const vista = document.getElementById('vista');
const dialogo = document.getElementById('dialogo');
const inputArchivo = document.getElementById('archivo');
const mesHoy = ymDeMs(Date.now());
const ui = { tab: 'inicio', mes: mesHoy, periodo: mesHoy };
let ultimoIcs = null;      // eventos del último .ics leído, para volver a clasificar
let promptInstalar = null;

// ---------- utilidades de interfaz ----------
function guardarTodo() {
  if (!guardar(estado)) toast('No se pudo guardar en este teléfono (¿navegación privada?).');
}
function toast(texto) {
  const t = document.createElement('div');
  t.className = 'toast'; t.textContent = texto;
  document.body.appendChild(t);
  setTimeout(() => t.remove(), 2800);
}
function abrirDialogo(html, alAbrir) {
  dialogo.innerHTML = html;
  if (typeof dialogo.showModal === 'function') dialogo.showModal(); else dialogo.setAttribute('open', '');
  requestAnimationFrame(() => { dialogo.scrollTop = 0; });
  dialogo.querySelectorAll('[data-cerrar]').forEach(b => b.addEventListener('click', cerrarDialogo));
  if (alAbrir) alAbrir(dialogo);
}
function cerrarDialogo() { if (dialogo.open) dialogo.close(); else dialogo.removeAttribute('open'); }
dialogo.addEventListener('click', ev => { if (ev.target === dialogo) cerrarDialogo(); });

function diaLargo(clave) {
  const [y, m, d] = clave.split('-').map(Number);
  return DIAS[new Date(Date.UTC(y, m - 1, d)).getUTCDay()] + ' ' + d + '/' + m;
}
function mesCorto(p) {
  const [y, m] = partesYm(p);
  return nombreMes(p, false).slice(0, 3) + '-' + String(y).slice(2);
}
function obtener(ruta) {
  return ruta.split('.').reduce((o, k) => (o == null ? undefined : o[k]), estado);
}
function poner(ruta, valor) {
  const ks = ruta.split('.');
  let o = estado;
  for (let i = 0; i < ks.length - 1; i++) {
    if (o[ks[i]] == null || typeof o[ks[i]] !== 'object') o[ks[i]] = {};
    o = o[ks[i]];
  }
  o[ks[ks.length - 1]] = valor;
}

/** Campo enlazado a una ruta del estado. tipo: texto | monto | num | pct | fecha | mes | bool | select */
function campo(etiqueta, ruta, tipo = 'texto', extra = {}) {
  const v = obtener(ruta);
  const id = 'c_' + ruta.replace(/[^\w]/g, '_');
  if (tipo === 'bool') {
    return `<label class="check"><input type="checkbox" id="${id}" data-bind="${e(ruta)}" data-tipo="bool" ${v ? 'checked' : ''}><span>${etiqueta}</span></label>`;
  }
  let valor = v ?? '';
  let attrs = '';
  if (tipo === 'monto') { valor = v === '' || v == null ? '' : numero(v); attrs = 'inputmode="decimal" class="monto"'; }
  else if (tipo === 'num') { valor = v === '' || v == null ? '' : String(v).replace('.', ','); attrs = 'inputmode="decimal"'; }
  else if (tipo === 'pct') { valor = v === '' || v == null ? '' : String(round2(v * 100 * 10000) / 10000).replace('.', ','); attrs = 'inputmode="decimal"'; }
  const tipoHtml = tipo === 'fecha' ? 'date' : tipo === 'mes' ? 'month' : 'text';
  if (tipo === 'select') {
    return `<label class="campo"><span>${etiqueta}</span><select id="${id}" data-bind="${e(ruta)}" data-tipo="texto">${extra.opciones.map(([val, txt]) => `<option value="${e(val)}" ${String(v) === String(val) ? 'selected' : ''}>${e(txt)}</option>`).join('')}</select></label>`;
  }
  return `<label class="campo"><span>${etiqueta}</span><input id="${id}" type="${tipoHtml}" ${attrs} data-bind="${e(ruta)}" data-tipo="${tipo}" value="${e(valor)}" placeholder="${e(extra.placeholder || '')}" autocomplete="off"></label>`;
}

vista.addEventListener('change', ev => {
  const el = ev.target;
  if (!el.dataset || !el.dataset.bind) return;
  const tipo = el.dataset.tipo;
  let v;
  if (tipo === 'bool') v = el.checked;
  else if (tipo === 'monto') v = el.value.trim() === '' ? '' : leerMonto(el.value);
  else if (tipo === 'num') v = el.value.trim() === '' ? '' : leerMonto(el.value);
  else if (tipo === 'pct') v = el.value.trim() === '' ? 0 : round2((leerMonto(el.value) || 0) * 10000) / 1000000;
  else v = el.value;
  if (v === null) { toast('No entendí el número.'); render(); return; }
  poner(el.dataset.bind, v);
  guardarTodo();
  renderSiNoEdita();
});

// Si la persona pasó a otro campo, se redibuja recién cuando sale de los campos (así no se pierde lo que escribe).
let pendiente = false;
function editando() {
  const a = document.activeElement;
  return a && vista.contains(a) && /^(INPUT|SELECT|TEXTAREA)$/.test(a.tagName) && a.dataset.bind;
}
function renderSiNoEdita() {
  setTimeout(() => {
    if (editando()) { pendiente = true; return; }
    pendiente = false;
    render();
  }, 0);
}
vista.addEventListener('focusout', () => { if (pendiente) renderSiNoEdita(); });

// ---------- navegación ----------
document.querySelectorAll('.pestanas button').forEach(b => b.addEventListener('click', () => {
  ui.tab = b.dataset.tab;
  render();
  window.scrollTo(0, 0);
}));
vista.addEventListener('click', ev => {
  const b = ev.target.closest('[data-accion]');
  if (!b) return;
  const fn = ACCIONES[b.dataset.accion];
  if (fn) fn(b.dataset, b);
});

function render() {
  const foco = document.activeElement && document.activeElement.id;
  const abiertos = ui.tab === ui.tabAnterior
    ? [...vista.querySelectorAll('details.seccion')].map(d => d.open) : null;
  ui.tabAnterior = ui.tab;
  ctx = preparar(estado);
  document.querySelectorAll('.pestanas button').forEach(b => {
    if (b.dataset.tab === ui.tab) b.setAttribute('aria-current', 'page'); else b.removeAttribute('aria-current');
  });
  const titulos = { inicio: 'Cobro del mes', turnos: 'Turnos', detalle: 'Detalle del recibo', deben: 'Lo que me deben', ajustes: 'Ajustes' };
  document.getElementById('titulo').textContent = titulos[ui.tab];
  vista.innerHTML = ({ inicio: vInicio, turnos: vTurnos, detalle: vDetalle, deben: vDeben, ajustes: vAjustes })[ui.tab]();
  if (abiertos) vista.querySelectorAll('details.seccion').forEach((d, i) => { if (i < abiertos.length) d.open = abiertos[i]; });
  if (foco) { const el = document.getElementById(foco); if (el && el !== document.body) el.focus({ preventScroll: true }); }
}

function navMes(valor, accion, subtitulo) {
  return `<div class="mesnav">
    <button class="redondo" data-accion="${accion}" data-d="-1" aria-label="Mes anterior">‹</button>
    <div class="mes">${e(nombreMes(valor))}<small>${subtitulo}</small></div>
    <button class="redondo" data-accion="${accion}" data-d="1" aria-label="Mes siguiente">›</button>
  </div>`;
}

function faltaConfigurar() {
  if (estado.config.escala.length) return '';
  return `<section class="tarjeta">
    <h2>Para empezar</h2>
    <p>Cargá la escala salarial (básico y módulo de pasiva) en <b>Ajustes</b>, o abrí el link que te pase un compañero con la escala ya cargada.</p>
    <p class="nota">Después importá tus turnos desde Google Calendar (pestaña Turnos).</p>
    <div class="botones"><button class="boton primario" data-accion="ir" data-tab="ajustes">Ir a Ajustes</button></div>
  </section>`;
}

// ---------- Cobro del mes ----------
function estadoCobro(c) {
  const margen = Number(estado.config.reglas.margen) || 0;
  if (c.cobradoSueldo === null && (!c.ag || c.cobradoAg === null)) {
    return { clase: 'falta', texto: 'Cuando cobres, anotá acá el neto del recibo.' };
  }
  const difSueldo = c.cobradoSueldo === null ? null : round2(c.cobradoSueldo - c.sueldo);
  const palabra = d => Math.abs(d) <= margen ? 'bien' : d > 0 ? 'de más' : 'de menos';
  if (c.ag && c.cobradoAg === null) {
    return { clase: 'falta', texto: 'Falta cobrar el aguinaldo (vence el ' + fechaCorta(c.ag.vence).slice(0, 5) + ').' + (difSueldo !== null ? ' Sueldo: ' + palabra(difSueldo) + '.' : '') };
  }
  if (c.cobradoSueldo === null) return { clase: 'falta', texto: 'Falta anotar el neto del recibo de sueldo.' };
  const d = c.diferencia;
  if (Math.abs(d) <= margen) return { clase: 'bien', texto: 'Te pagaron bien' };
  if (d > 0) return { clase: 'mas', texto: 'Te pagaron de más: ' + pesos(d) };
  return { clase: 'mal', texto: 'Te pagaron de menos: ' + pesos(-d), dif: d };
}

function vInicio() {
  const p = ui.mes;
  const c = cobroDelMes(ctx, p);
  const per = c.periodo;
  let h = faltaConfigurar();
  h += navMes(p, 'mes', 'Lo que entra en tu cuenta este mes');
  if (c.total === null) {
    h += `<section class="tarjeta"><p class="vacio">No hay escala cargada para el período ${e(nombreMes(per))}.</p></section>`;
    return h;
  }
  h += `<section class="tarjeta total">
    <div class="rotulo">Deberías cobrar</div>
    <div class="monto">${pesos(c.total)}</div>
    <div class="sub">${c.fechaPago ? 'Sueldo hasta el ' + diaLargo(c.fechaPago) + ' (' + (estado.config.reglas.diaHabilPago || 4) + '.º día hábil)' : ''}</div>
  </section>`;
  h += `<section class="tarjeta"><table class="filas">
    <tr><td>Sueldo de ${e(nombreMes(per, false))} <span class="nota">(neto)</span></td><td>${pesos(c.sueldo)}</td></tr>
    ${c.ag ? `<tr><td>Aguinaldo <span class="nota">(vence el ${fechaCorta(c.ag.vence).slice(0, 5)})</span></td><td>${pesos(c.ag.neto)}</td></tr>` : ''}
    <tr class="fuerte"><td>Total</td><td>${pesos(c.total)}</td></tr>
    ${c.transporte ? `<tr class="gris"><td>Transporte que todavía te deben</td><td>${pesos(c.transporte)}</td></tr>` : ''}
  </table>
  <div class="botones"><button class="boton chico" data-accion="ir" data-tab="detalle" data-periodo="${per}">Ver el detalle del sueldo de ${e(nombreMes(per, false))}</button></div>
  </section>`;

  const est = estadoCobro(c);
  h += `<section class="tarjeta"><h2>Lo que cobraste</h2>
    <button class="boton ancho" data-accion="leerRecibo">Leer el recibo (PDF)</button>
    ${campo('Neto del recibo de sueldo de ' + nombreMes(per, false), 'periodos.' + per + '.netoRecibo', 'monto', { placeholder: '0,00' })}
    ${campo('Pagos fuera del recibo (si hubo)', 'periodos.' + per + '.fuera', 'monto', { placeholder: '0,00' })}
    ${c.ag ? campo('Aguinaldo neto cobrado', 'periodos.' + p + '.aguinaldoCobrado', 'monto', { placeholder: '0,00' }) : ''}
    <div class="estado ${est.clase}">${e(est.texto)}</div>
    ${est.dif ? `<div class="botones"><button class="boton" data-accion="deudaDesdeDif" data-periodo="${per}" data-monto="${-est.dif}">Anotar en «Lo que me deben»</button></div>` : ''}
  </section>`;

  // Estimado de lo que entra el mes que viene (sueldo de este período + aguinaldo si toca)
  const l = liquidar(ctx, p);
  const prox = sumarMeses(p, 1);
  const cp = cobroDelMes(ctx, prox);
  if (!l.sinEscala && cp.total !== null) {
    const n = l.eventos.filter(x => ['BASICO', 'EXTRA', 'ACTIVACION'].includes(x.ev.cat)).length;
    const corte = Number(estado.config.reglas.diaCorte) || 0;
    const finHoras = corte ? p + '-' + String(corte).padStart(2, '0') : p + '-' + String(new Date(Date.UTC(...partesYm(p), 0)).getUTCDate()).padStart(2, '0');
    const cerrado = claveDia(Date.now()) > finHoras;
    h += `<section class="tarjeta"><h2>El mes que viene: ${e(nombreMes(prox, false))}</h2>
      <p class="nota">Estimado${cp.fechaPago ? ', sueldo hasta el ' + e(diaLargo(cp.fechaPago)) : ''}.</p>
      <table class="filas">
        <tr><td>Sueldo de ${e(nombreMes(p, false))} <span class="nota">(neto, ${n} ${n === 1 ? 'guardia' : 'guardias'})</span></td><td>${pesos(cp.sueldo)}</td></tr>
        ${cp.ag ? `<tr><td>Aguinaldo <span class="nota">(vence el ${fechaCorta(cp.ag.vence).slice(0, 5)})</span></td><td>${pesos(cp.ag.neto)}</td></tr>` : ''}
        <tr class="fuerte"><td>Total estimado</td><td>${pesos(cp.total)}</td></tr>
      </table>
      <p class="nota">${cerrado ? 'Las horas de este sueldo ya cerraron el ' + e(fechaCorta(finHoras).slice(0, 5)) + '.' : 'Cuentan las horas hasta el ' + e(fechaCorta(finHoras).slice(0, 5)) + ': si hacés más guardias, sube.'} Lo de después se cobra un mes más tarde.</p>
      <div class="botones"><button class="boton chico" data-accion="ir" data-tab="detalle" data-periodo="${p}">Ver el detalle</button></div>
    </section>`;
  }
  return h;
}

// ---------- Turnos ----------
function textoEvento(ev) {
  const ini = claveDia(ev.ini);
  if (ev.todoElDia || ['PASIVA', 'FERIADO', 'VACACIONES'].includes(ev.cat) && hhmm(ev.ini) === '00:00' && hhmm(ev.fin) === '00:00') {
    const dias = Math.max(1, Math.round((ev.fin - ev.ini) / DIA_MS));
    return diaLargo(ini) + (dias > 1 ? ' (' + dias + ' días)' : '');
  }
  const fin = claveDia(ev.fin);
  return diaLargo(ini) + ' ' + hhmm(ev.ini) + ' a ' + (fin !== ini ? DIAS_CORTO[local(ev.fin).getUTCDay()] + ' ' : '') + hhmm(ev.fin);
}

function vTurnos() {
  const p = ui.periodo;
  const r = estado.config.reglas;
  const corte = r.diaCorte && (!r.corteDesde || p + '-01' > r.corteDesde);
  const [y, m] = partesYm(p);
  const ant = sumarMeses(p, -1);
  const sub = corte ? `Del 16/${String(partesYm(ant)[1]).padStart(2, '0')} al ${r.diaCorte}/${String(m).padStart(2, '0')} · se cobra en ${nombreMes(sumarMeses(p, 1), false)}` : 'Se cobra en ' + nombreMes(sumarMeses(p, 1), false);
  let h = navMes(p, 'periodo', sub);
  h += `<div class="botones">
    <button class="boton primario" data-accion="importar">Importar de Google Calendar</button>
    <button class="boton" data-accion="nuevoTurno">+ Agregar turno</button>
  </div>`;
  const lista = (ctx.porPeriodo[p] || []).slice().sort((a, b) => a.ev.ini - b.ev.ini);
  h += '<section class="tarjeta">';
  if (!lista.length) h += `<p class="vacio">No hay turnos en este período.</p>`;
  for (const { ev, q } of lista) {
    const cat = CATEGORIAS[ev.cat] || { nombre: ev.cat, color: '#888' };
    const det = ev.cat === 'TRANSPORTE' ? pesos(ev.monto) : q.detalle;
    h += `<div class="evento">
      <span class="punto" style="background:${cat.color}"></span>
      <div class="info"><div class="t">${e(cat.nombre)}</div>
        <div class="d">${e(textoEvento(ev))}${det ? ' · ' + e(det) : ''}</div>
        ${ev.titulo && ev.origen === 'manual' && ev.titulo !== cat.nombre ? `<div class="d">${e(ev.titulo)}</div>` : ''}
      </div>
      <button class="x" data-accion="borrarTurno" data-id="${e(ev.id)}" aria-label="Borrar">×</button>
    </div>`;
  }
  h += '</section>';
  const l = liquidar(ctx, p);
  const c = l.cant;
  const chips = [
    [c.pasiva, 'días de pasiva'], [c.lv, 'hs extra lun-vie'], [c.sabMan, 'hs extra sáb mañana'], [c.sabTar, 'hs extra sáb tarde'],
    [c.dom, 'hs extra domingo'], [c.fer, 'hs extra feriado'], [c.diasFer, 'días de básica en feriado'], [c.noc, 'hs nocturnas'], [c.colecta, 'hs colecta'],
  ].filter(x => x[0]);
  if (chips.length) h += `<section class="tarjeta"><h2>Total del período</h2><div class="chips">${chips.map(x => `<span class="chip">${horas(x[0])} ${x[1]}</span>`).join('')}</div></section>`;
  const nIcs = estado.eventos.filter(x => x.origen === 'ics').length;
  h += `<p class="nota">${nIcs ? 'Turnos importados del calendario: ' + nIcs + (estado.ui.ultimaImportacion ? ' (última vez: ' + e(estado.ui.ultimaImportacion) + ')' : '') + '. ' : ''}Al volver a importar se reemplazan los del calendario; los agregados a mano quedan.</p>`;
  return h;
}

// ---------- Detalle del recibo ----------
function vDetalle() {
  const p = ui.periodo;
  const l = liquidar(ctx, p);
  let h = faltaConfigurar();
  h += navMes(p, 'periodo', 'Se cobra en ' + nombreMes(sumarMeses(p, 1)));
  if (l.sinEscala) return h + `<section class="tarjeta"><p class="vacio">No hay escala cargada para este período.</p></section>`;
  const f = estado.config.reglas.factores;
  const r = estado.config.reglas;
  const c = l.cant;
  const x = v => String(v).replace('.', ',');
  const fila = (txt, monto, det) => monto ? `<tr><td>${txt}${det ? `<div class="nota">${det}</div>` : ''}</td><td>${pesos(monto)}</td></tr>` : '';
  const vh = ' hs × ' + pesos(l.vh) + ' × ';
  const modulo = Number((l.escala || {}).moduloPasiva) || 0;
  h += `<section class="tarjeta"><h2>Haberes</h2><table class="filas">
    ${fila('Sueldo básico', l.h.basico)}
    ${fila('Antigüedad', l.h.antiguedad, l.anios + ' años × ' + x(round2(r.antiguedadPct * 100)) + '% del básico')}
    ${fila('Título', l.h.titulo)}
    ${fila('Ajuste / retroactivo', l.h.ajuste)}
    ${fila('Convenio-5', l.h.convenio, 'Básico / 5')}
    ${fila('Guardia pasiva', l.h.pasiva, (l.regimenNuevo ? '' : 'Módulo fijo ' + pesos(modulo) + ' + ') + horas(c.pasiva) + ' días × ' + pesos(modulo) + ' / 7')}
    ${fila('Extras lunes a viernes', l.h.lv, horas(c.lv) + vh + x(f.lv))}
    ${fila('Extras sábado antes de las ' + r.sabCorte, l.h.sabMan, horas(c.sabMan) + vh + x(f.sabMan))}
    ${fila('Extras sábado desde las ' + r.sabCorte, l.h.sabTar, horas(c.sabTar) + vh + x(f.sabTar))}
    ${fila('Extras domingo', l.h.dom, horas(c.dom) + vh + x(f.dom))}
    ${fila('Extras en feriado', l.h.fer, horas(c.fer) + vh + x(f.fer))}
    ${fila('Guardia básica en feriado', l.h.basFer, horas(c.diasFer) + (c.diasFer === 1 ? ' día' : ' días') + ' × (básico + antigüedad + título) / ' + (Number(r.divisorFeriado) || 25))}
    ${fila('Plus nocturno', l.h.noc, horas(c.noc) + vh + x(round2(r.nocturnoPct * 100)) + '%')}
    ${fila('Colecta', l.h.colecta, horas(c.colecta) + vh + x(f.colecta))}
    <tr class="fuerte"><td>Total remunerativo</td><td>${pesos(l.rem)}</td></tr>
    <tr class="neg"><td>Descuentos de ley (${x(round2(r.descuentosPct * 100))}%)</td><td>${pesos(l.desc)}</td></tr>
    ${fila('Suma fija no remunerativa', l.sumaFija)}
    ${fila('Vales', l.vales)}
    ${fila('Ajuste no remunerativo', l.ajusteNoRem)}
    <tr class="fuerte grande"><td>Neto calculado</td><td>${pesos(l.neto)}</td></tr>
  </table>
  <p class="nota">Valor hora: ${pesos(l.vh)} = (básico ${pesos(l.h.basico)} + antigüedad ${pesos(l.h.antiguedad)} + título ${pesos(l.h.titulo)}) / ${r.divisor}.</p>
  </section>`;

  h += `<section class="tarjeta"><h2>Control contra el recibo</h2>
    <button class="boton ancho" data-accion="leerRecibo">Leer el recibo (PDF)</button>
    ${campo('Neto del recibo', 'periodos.' + p + '.netoRecibo', 'monto', { placeholder: '0,00' })}
    ${campo('Pagos fuera del recibo', 'periodos.' + p + '.fuera', 'monto', { placeholder: '0,00' })}
    ${l.diferencia !== null ? `<div class="estado ${Math.abs(l.diferencia) <= (Number(r.margen) || 0) ? 'bien' : l.diferencia > 0 ? 'mas' : 'mal'}">Diferencia (cobrado − calculado): ${pesos(l.diferencia)}</div>` : ''}
  </section>`;
  const rec = ((estado.periodos || {})[p] || {}).recibo;
  if (rec) {
    h += `<details class="seccion"><summary>Recibo del hospital (leído del PDF)</summary><div class="cuerpo">
      <p class="nota">Debajo de cada concepto: pistas de dónde puede salir (cuentas posibles, no reglas). Lo marcado <span class="chip nuevo">Nuevo</span> no estaba el mes anterior.</p>
      ${tablaRecibo(rec, pistasDe(rec, l))}
      <p class="nota">Leído de «${e(rec.archivo || 'recibo.pdf')}»${rec.fechaPago ? ' · pagado el ' + e(fechaCorta(rec.fechaPago)) : ''}.</p>
    </div></details>`;
  }

  h += `<section class="tarjeta"><h2>¿Algo no te cierra?</h2>
    <p class="nota">Arma un resumen de este mes (turnos, cálculo, recibo y pistas, sin tu nombre ni legajo) para preguntarle a ${e(nombreIa())}.</p>
    <button class="boton primario ancho" data-accion="consultarIa">Preguntarle a la IA</button>
  </section>`;

  const ag = aguinaldo(ctx, p);
  if (ag) {
    h += `<section class="tarjeta"><h2>Aguinaldo (se cobra en ${e(nombreMes(p, false))}, vence el ${fechaCorta(ag.vence).slice(0, 5)})</h2><table class="filas">
      <tr><td>Sueldo más alto ya cobrado${ag.mejorP ? ` <span class="nota">(${e(nombreMes(ag.mejorP, false))}, ${ag.fuente === 'recibo' ? 'del recibo' : 'calculado por la app'})</span>` : ''}</td><td>${pesos(ag.mejor)}</td></tr>
      <tr class="gris"><td>Días trabajados en el semestre</td><td>${ag.dias} de ${ag.diasSem}</td></tr>
      <tr><td>Aguinaldo bruto</td><td>${pesos(ag.bruto)}</td></tr>
      <tr class="neg"><td>Descuentos</td><td>${pesos(ag.desc)}</td></tr>
      <tr class="fuerte"><td>Aguinaldo neto</td><td>${pesos(ag.neto)}</td></tr>
    </table>
    ${campo('Aguinaldo neto cobrado', 'periodos.' + p + '.aguinaldoCobrado', 'monto', { placeholder: '0,00' })}
    ${ag.diferencia !== null ? `<div class="estado ${Math.abs(ag.diferencia) <= (Number(r.margen) || 0) ? 'bien' : ag.diferencia > 0 ? 'mas' : 'mal'}">Diferencia: ${pesos(ag.diferencia)}</div>` : ''}
    </section>`;
  }

  const ruta = 'periodos.' + p;
  h += `<details class="seccion"><summary>Correcciones de este período</summary><div class="cuerpo">
    <p class="nota">Para lo que no está en el calendario: un retroactivo, un pago que no sale de los turnos, o horas que cargaste a mano. Las horas se suman a las del calendario.</p>
    <div class="dos">${campo('Ajuste remunerativo ($)', ruta + '.ajusteRem', 'monto')}${campo('Ajuste no remunerativo ($)', ruta + '.ajusteNoRem', 'monto')}</div>
    ${estado.config.personal.convenio5 ? campo('Convenio-5 de este mes, si no es Básico / 5 ($)', ruta + '.convenio5', 'monto') : ''}
    <h3>Horas o días a sumar</h3>
    <div class="dos">
      ${campo('Días de pasiva', ruta + '.cantidades.pasiva', 'num')}
      ${campo('Hs extra lun-vie', ruta + '.cantidades.lv', 'num')}
      ${campo('Hs extra sáb antes de las ' + r.sabCorte, ruta + '.cantidades.sabMan', 'num')}
      ${campo('Hs extra sáb desde las ' + r.sabCorte, ruta + '.cantidades.sabTar', 'num')}
      ${campo('Hs extra domingo', ruta + '.cantidades.dom', 'num')}
      ${campo('Hs extra feriado', ruta + '.cantidades.fer', 'num')}
      ${campo('Días de básica en feriado', ruta + '.cantidades.diasFer', 'num')}
      ${campo('Hs nocturnas', ruta + '.cantidades.noc', 'num')}
      ${campo('Hs colecta', ruta + '.cantidades.colecta', 'num')}
    </div>
  </div></details>`;
  return h;
}

// ---------- Lo que me deben ----------
function mensajeReclamo() {
  const per = estado.config.personal;
  const items = estado.deudas.filter(d => d.estado === 'A reclamar');
  if (!items.length) return '';
  const total = round2(items.reduce((s, d) => s + (Number(d.monto) || 0), 0));
  const lineas = items.map(d => `• Recibo ${mesCorto(d.recibo)}: ${d.concepto}${d.detalle ? ' (' + d.detalle + ')' : ''}: *${pesos(d.monto)}* brutos`);
  return (per.saludo || 'Hola, disculpe las molestias.') + '\n\n' +
    'Revisando mis recibos de sueldo encontré algunas diferencias en las horas extra. Le paso el detalle de lo que me faltaría cobrar:\n\n' +
    lineas.join('\n') + '\n\n' +
    '*Total: ' + pesos(total) + ' brutos*\n\n' +
    'Los recargos corresponden según la Ley de Contrato de Trabajo, art. 201 (50% en días comunes; 100% sábados después de las 13 hs, domingos y feriados).\n\n' +
    '¿Podría revisar las horas que se informaron y, si corresponde, elevarlo a Recursos Humanos? Si es posible, me gustaría que se deposite este mes.\n\n' +
    'Muchas gracias.' + (per.firma ? '\n' + per.firma : '');
}

function vDeben() {
  const ds = estado.deudas.slice().sort((a, b) => (a.recibo < b.recibo ? 1 : -1));
  const tot = {};
  for (const s of ESTADOS_DEUDA) tot[s] = 0;
  for (const d of ds) tot[d.estado] = round2((tot[d.estado] || 0) + (Number(d.monto) || 0));
  let h = `<section class="tarjeta"><h2>Resumen (montos brutos)</h2><table class="filas">
    ${ESTADOS_DEUDA.map(s => `<tr><td><span class="etq ${s.replace(' ', '-')}">${s}</span></td><td>${pesos(tot[s])}</td></tr>`).join('')}
  </table><p class="nota">«Anotado»: te corresponde pero por ahora no lo reclamás. Solo «A reclamar» va en el mensaje.</p></section>`;
  h += `<div class="botones"><button class="boton primario" data-accion="nuevaDeuda">+ Agregar lo que te deben</button>${ds.length ? '<button class="boton peligro" data-accion="borrarDeudas">Borrar toda la lista</button>' : ''}</div>`;
  h += '<section class="tarjeta">';
  if (!ds.length) h += '<p class="vacio">Nada anotado. Cuando el recibo no coincide con lo que hiciste, anotalo acá.</p>';
  for (const d of ds) {
    h += `<div class="deuda" data-accion="editarDeuda" data-id="${e(d.id)}">
      <div class="info"><div><b>${e(d.concepto)}</b></div>
        <div class="nota">Recibo ${e(nombreMes(d.recibo))}${d.detalle ? ' · ' + e(d.detalle) : ''}</div>
        <span class="etq ${e(d.estado.replace(' ', '-'))}">${e(d.estado)}</span>
      </div>
      <div class="m">${pesos(d.monto)}</div>
    </div>`;
  }
  h += '</section>';
  const msg = mensajeReclamo();
  if (msg) {
    h += `<section class="tarjeta"><h2>Mensaje para reclamar</h2>
      <p class="nota">Se arma solo con lo que está «A reclamar». Podés cambiar el texto antes de mandarlo. El saludo y la firma se configuran en Ajustes.</p>
      <textarea id="mensaje" rows="14">${e(msg)}</textarea>
      <div class="botones">
        <button class="boton wa" data-accion="whatsapp">Enviar por WhatsApp</button>
        <button class="boton" data-accion="copiarMensaje">Copiar</button>
      </div></section>`;
  }
  return h;
}

// ---------- Ajustes ----------
function vAjustes() {
  const c = estado.config;
  const r = 'config.reglas';
  let h = '';
  h += `<details class="seccion" ${!c.escala.length ? 'open' : ''}><summary>Escala salarial</summary><div class="cuerpo">
    <p class="nota">Una fila por cada aumento: desde qué mes rige y los valores. Los meses siguientes usan la última fila cargada.</p>`;
  c.escala.forEach((f, i) => {
    const b = 'config.escala.' + i;
    h += `<div class="tarjeta" style="margin:10px 0;padding:12px">
      <div class="dos">${campo('Desde (mes)', b + '.desde', 'mes')}${campo('Sueldo básico', b + '.basico', 'monto')}</div>
      <div class="dos">${campo('Módulo pasiva (7 días)', b + '.moduloPasiva', 'monto')}${campo('Adicional título', b + '.titulo', 'monto')}</div>
      <div class="dos">${campo('Suma fija no remunerativa', b + '.sumaFija', 'monto')}${campo('Vales', b + '.vales', 'monto')}</div>
      <button class="boton chico peligro" data-accion="borrarEscala" data-i="${i}">Borrar esta fila</button>
    </div>`;
  });
  h += `<button class="boton" data-accion="nuevaEscala">+ Agregar aumento</button></div></details>`;

  h += `<details class="seccion"><summary>Mis datos</summary><div class="cuerpo">
    ${campo('Antigüedad reconocida desde', 'config.personal.antiguedadDesde', 'fecha')}
    ${campo('Fecha de ingreso (para el aguinaldo)', 'config.personal.ingreso', 'fecha')}
    ${campo('Cobro Convenio-5 (Básico / 5 todos los meses)', 'config.personal.convenio5', 'bool')}
    ${campo('Cobro adicional por título', 'config.personal.titulo', 'bool')}
    ${campo('Tomar turnos del calendario desde (vacío = 3 meses atrás)', 'config.personal.importarDesde', 'fecha')}
    <h3>Mensaje de reclamo</h3>
    ${campo('Saludo', 'config.personal.saludo', 'texto', { placeholder: 'Hola, disculpe las molestias.' })}
    ${campo('Firma (tu nombre)', 'config.personal.firma', 'texto')}
    <h3>Aguinaldo</h3>
    ${campo('Remanente remunerativo que suma al aguinaldo (% del básico)', 'config.personal.remanentePct', 'pct')}
    <p class="nota">Dejalo en 0 salvo que tu recibo tenga un concepto remunerativo fijo además del básico. Se guarda solo en tu teléfono.</p>
  </div></details>`;

  h += `<details class="seccion"><summary>Reglas de pago</summary><div class="cuerpo">
    <p class="nota">Ya vienen con las reglas del convenio y la Ley de Contrato de Trabajo. Cambialas solo si el hospital paga distinto.</p>
    <div class="dos">${campo('Divisor del valor hora', r + '.divisor', 'num')}${campo('Antigüedad por año (%)', r + '.antiguedadPct', 'pct')}</div>
    <div class="dos">${campo('Recargo nocturno (%)', r + '.nocturnoPct', 'pct')}${campo('Descuentos de ley (%)', r + '.descuentosPct', 'pct')}</div>
    <div class="dos">${campo('Nocturno desde (hora)', r + '.nocIni', 'num')}${campo('Nocturno hasta (hora)', r + '.nocFin', 'num')}</div>
    <h3>Factores de las horas</h3>
    <div class="dos">
      ${campo('Extra lunes a viernes', r + '.factores.lv', 'num')}
      ${campo('Extra sábado antes del corte', r + '.factores.sabMan', 'num')}
      ${campo('Extra sábado después del corte', r + '.factores.sabTar', 'num')}
      ${campo('Extra domingo', r + '.factores.dom', 'num')}
      ${campo('Extra en feriado', r + '.factores.fer', 'num')}
      ${campo('Guardia básica en feriado: 1 día = sueldo fijo ÷', r + '.divisorFeriado', 'num', { placeholder: '25' })}
      ${campo('Colecta', r + '.factores.colecta', 'num')}
      ${campo('Hora de corte del sábado', r + '.sabCorte', 'num')}
    </div>
    <h3>Fechas</h3>
    <div class="dos">${campo('Día de corte del mes', r + '.diaCorte', 'num')}${campo('Día hábil de pago', r + '.diaHabilPago', 'num')}</div>
    ${campo('El corte rige desde (vacío = siempre)', r + '.corteDesde', 'fecha')}
    ${campo('Pasivas sin módulo fijo desde (vacío = siempre)', r + '.regimenNuevoPasivas', 'fecha')}
    <div class="dos">${campo('Mínimo de horas por activación', r + '.minLlamado', 'num')}${campo('Margen para «te pagaron bien» ($)', r + '.margen', 'monto')}</div>
    ${campo('Base del aguinaldo', r + '.aguinaldoBase', 'select', { opciones: [['B', 'Mes más alto ya cobrado, todo lo remunerativo (como el hospital)'], ['A', 'Solo lo fijo (básico, antigüedad, título)']] })}
    <button class="boton chico" data-accion="reglasDefecto">Volver a las reglas de fábrica</button>
  </div></details>`;

  h += `<details class="seccion"><summary>Feriados (${c.feriados.length})</summary><div class="cuerpo">
    <p class="nota">Los puentes turísticos no se pagan como feriado: no los agregues. También podés marcar un día como feriado con un evento [FERIADO] en el calendario.</p>
    ${c.feriados.slice().sort((a, b) => a.fecha < b.fecha ? -1 : 1).map(f => `<div class="evento"><div class="info"><div class="t">${e(diaLargo(f.fecha))}/${f.fecha.slice(2, 4)}</div><div class="d">${e(f.nombre)}</div></div><button class="x" data-accion="borrarFeriado" data-f="${e(f.fecha)}" aria-label="Borrar">×</button></div>`).join('')}
    <button class="boton" data-accion="nuevoFeriado">+ Agregar feriado</button>
  </div></details>`;

  h += `<details class="seccion"><summary>Cómo leo tu calendario</summary><div class="cuerpo">
    <p>Cada turno tiene que tener una etiqueta en el título:</p>
    <div class="chips">${Object.keys(CATEGORIAS).map(k => `<span class="chip">[${k}]</span>`).join('')}</div>
    <p class="nota">Ejemplo: «[BASICO] Guardia 24hs», «[EXTRA] Guardia 12hs», «[PASIVA]» (todo el día), «[TRANSPORTE] 68753».</p>
    <h3>Palabras propias</h3>
    <p class="nota">Si tus eventos no tienen etiqueta, decime qué palabra usan. Ej.: «Guardia HMI» → Guardia básica.</p>
    ${c.alias.map((a, i) => `<div class="evento"><div class="info"><div class="t">«${e(a.texto)}»</div><div class="d">${e((CATEGORIAS[a.cat] || {}).nombre || a.cat)}</div></div><button class="x" data-accion="borrarAlias" data-i="${i}" aria-label="Borrar">×</button></div>`).join('')}
    <button class="boton" data-accion="nuevoAlias">+ Agregar palabra</button>
  </div></details>`;

  h += `<details class="seccion"><summary>Exportar el calendario de Google (.ics)</summary><div class="cuerpo nota">
    <p><b>En la computadora:</b> entrá a calendar.google.com → ⚙ Configuración → <b>Importar y exportar</b> → <b>Exportar</b>. Se descarga un .zip: elegilo tal cual en «Importar de Google Calendar».</p>
    <p><b>Solo un calendario:</b> Configuración → en «Configuración de mis calendarios» tocá el calendario → <b>Exportar calendario</b>.</p>
    <p><b>Desde el celular:</b> la app de Google Calendar no exporta. Abrí calendar.google.com en Chrome o Safari, pedí la <b>versión para computadoras</b> y seguí los pasos de arriba. El archivo queda en Descargas.</p>
    <p>Cada vez que cambien tus turnos, exportá de nuevo e importá: se reemplazan los turnos del calendario.</p>
  </div></details>`;

  h += `<details class="seccion"><summary>Preguntarle a una IA</summary><div class="cuerpo">
    <p class="nota">En la pestaña Recibo, «Preguntarle a la IA» copia un resumen del mes y abre el chat que elijas acá. Se usa con tu cuenta gratis: la app no paga ni guarda nada en ningún servidor.</p>
    ${campo('¿Dónde preguntás?', 'config.personal.ia', 'select', { opciones: Object.entries(IAS).map(([k, v]) => [k, v.etiqueta]) })}
    ${(c.personal.ia === 'propio') ? campo('Link de tu chat (copialo de la barra del navegador o con «Compartir»)', 'config.personal.iaLink', 'texto', { placeholder: 'https://…' }) : ''}
  </div></details>`;

  h += `<details class="seccion"><summary>Compartir con compañeros</summary><div class="cuerpo">
    <p class="nota">Arma un link con la escala, las reglas, los feriados y las palabras. No lleva tus turnos, tus cobros ni tus datos personales.</p>
    <button class="boton primario ancho" data-accion="compartirLink">Compartir la escala por link</button>
  </div></details>`;

  h += `<details class="seccion"><summary>Copia de seguridad</summary><div class="cuerpo">
    <p class="nota">Tus datos están solo en este teléfono. Si cambiás de teléfono o borrás el navegador, se pierden: guardá una copia de vez en cuando (por ejemplo en Drive).</p>
    <div class="botones">
      <button class="boton" data-accion="exportar">Guardar copia</button>
      <button class="boton" data-accion="restaurar">Restaurar copia</button>
    </div>
    <div class="botones"><button class="boton peligro" data-accion="borrarTodo">Borrar todos mis datos</button></div>
  </div></details>`;

  h += `<details class="seccion"><summary>Instalar en el teléfono</summary><div class="cuerpo nota">
    ${promptInstalar ? '<button class="boton primario ancho" data-accion="instalar">Instalar Haberes</button>' : ''}
    <p><b>Android (Chrome):</b> menú ⋮ → <b>Instalar app</b> o «Agregar a la pantalla principal».</p>
    <p><b>iPhone (Safari):</b> botón Compartir → <b>Agregar a inicio</b>.</p>
    <p>Las actualizaciones llegan solas: cuando haya una versión nueva vas a ver un aviso arriba.</p>
  </div></details>`;
  if (c.personal.sonidoInicio === undefined) c.personal.sonidoInicio = true;
  h += `<details class="seccion"><summary>Al abrir la app</summary><div class="cuerpo">
    <p class="nota">Al abrir Haberes aparece el logo con la flecha que sube y suena un tono corto.</p>
    ${campo('Sonido al abrir la app', 'config.personal.sonidoInicio', 'bool')}
    <button class="boton chico" data-accion="probarSonido">Probar el sonido</button>
    <p class="nota">Si no lo escuchás, revisá el volumen multimedia del teléfono. Abierta en Chrome como página (sin instalar), el navegador puede no dejarla sonar al abrir.</p>
  </div></details>`;
  h += `<p class="nota" style="text-align:center">Haberes ${VERSION} · Tus datos no salen de este teléfono.</p>`;
  return h;
}

// ---------- consultas a una IA ----------
const IAS = {
  gemini: { nombre: 'Gemini', etiqueta: 'Gemini (Google)', url: 'https://gemini.google.com/app' },
  chatgpt: { nombre: 'ChatGPT', etiqueta: 'ChatGPT', url: 'https://chatgpt.com/' },
  claude: { nombre: 'Claude', etiqueta: 'Claude', url: 'https://claude.ai/new' },
  propio: { nombre: 'tu chat', etiqueta: 'Un chat mío (pego el link)', url: '' },
};
function iaElegida() {
  const per = estado.config.personal;
  const k = IAS[per.ia] ? per.ia : 'gemini';
  const url = k === 'propio' ? String(per.iaLink || '').trim() : IAS[k].url;
  return { k, nombre: IAS[k].nombre, url: /^https:\/\//.test(url) ? url : '' };
}
function nombreIa() { return iaElegida().nombre; }

const ETIQ_Q = {
  pasiva: 'días de pasiva', lv: 'hs extra lun-vie', sabMan: 'hs extra sáb mañana', sabTar: 'hs extra sáb tarde', dom: 'hs extra domingo',
  fer: 'hs extra feriado', diasFer: 'días de básica en feriado', noc: 'hs nocturnas', colecta: 'hs colecta',
};
const textoQ = q => Object.entries(ETIQ_Q).filter(([k]) => q[k]).map(([k, t]) => horas(q[k]) + ' ' + (k === 'pasiva' && q[k] === 1 ? 'día de pasiva' : t)).join(', ');

/** Resumen del mes en texto, para pegar en un chat. No lleva nombre, legajo ni CUIL. */
function textoConsulta(p, pregunta) {
  const l = liquidar(ctx, p);
  const r = estado.config.reglas, f = r.factores;
  const per = (estado.periodos || {})[p] || {};
  const x = v => String(v).replace('.', ',');
  const L = [];
  L.push('Uso la app Haberes para controlar mi sueldo de un hospital (Argentina). Te paso los datos de ' + nombreMes(p) + ', que se cobran en ' + nombreMes(sumarMeses(p, 1)) + '.');
  L.push('Ayudame a entender de dónde sale cada valor y por qué no coincide con lo que calculé. Mostrame las cuentas paso a paso. No inventes reglas: si algo no se puede deducir con estos datos, decímelo y preguntame. Usá números en formato argentino.');
  L.push('', 'MI PREGUNTA: ' + (pregunta || '¿De dónde salen los conceptos del recibo y por qué hay diferencia con lo que calculé?'));
  if (l.sinEscala) { L.push('', '(No hay escala cargada para este mes.)'); return L.join('\n'); }
  L.push('', 'REGLAS QUE USA LA APP');
  L.push('- Valor hora = (básico + antigüedad + título) / ' + r.divisor + ' = ' + pesos(l.vh) + '.');
  L.push('- Antigüedad: ' + x(round2(r.antiguedadPct * 100)) + '% del básico por año (' + l.anios + ' años).');
  L.push('- Horas extra: lun-vie ×' + x(f.lv) + '; sábado antes de las ' + r.sabCorte + ' ×' + x(f.sabMan) + '; sábado desde las ' + r.sabCorte + ' ×' + x(f.sabTar)
    + '; domingo ×' + x(f.dom) + '; feriado ×' + x(f.fer) + '; colecta ×' + x(f.colecta)
    + '; nocturno (' + r.nocIni + ' a ' + r.nocFin + ' hs) +' + x(round2(r.nocturnoPct * 100)) + '%.');
  L.push('- Guardia básica (no extra) que cae en feriado: se paga 1 día = (básico + antigüedad + título) / ' + (Number(r.divisorFeriado) || 25) + ', sin importar las horas.');
  L.push('- Guardia pasiva: ' + (l.regimenNuevo ? '' : 'módulo fijo + ') + 'módulo / 7 por día (módulo ' + pesos(Number((l.escala || {}).moduloPasiva) || 0) + ').');
  if (r.diaCorte) L.push('- Las horas de un mes van del día ' + (Number(r.diaCorte) + 1) + ' del mes anterior al ' + r.diaCorte + ' de este mes.');
  L.push('- Descuentos de ley: ' + x(round2(r.descuentosPct * 100)) + '% de lo remunerativo.');
  L.push('- Aguinaldo: ' + (r.aguinaldoBase === 'B' ? 'mitad del mes más alto ya cobrado del semestre (todo lo remunerativo; del recibo si está cargado)' : 'mitad del mejor sueldo fijo del semestre') + ', proporcional a los días trabajados, menos ' + x(round2(r.descuentosPct * 100)) + '%.');
  const fer = estado.config.feriados.filter(fe => fe.fecha.slice(0, 7) === p || fe.fecha.slice(0, 7) === sumarMeses(p, -1)).sort((a, b) => a.fecha < b.fecha ? -1 : 1);
  if (fer.length) L.push('- Feriados: ' + fer.map(fe => fechaCorta(fe.fecha).slice(0, 5) + ' ' + fe.nombre).join('; ') + '.');

  L.push('', 'TURNOS QUE CUENTAN PARA ESTE MES');
  if (!l.eventos.length) L.push('(ninguno cargado)');
  for (const { ev, q } of l.eventos.slice().sort((a, b) => a.ev.ini - b.ev.ini)) {
    const t = textoQ(q);
    L.push('- ' + textoEvento(ev) + ' · ' + ((CATEGORIAS[ev.cat] || {}).nombre || ev.cat) + (t ? ' → ' + t : ''));
  }
  const cq = per.cantidades || {};
  if (Object.values(cq).some(v => Number(v))) L.push('- Cargado a mano: ' + textoQ(Object.fromEntries(Object.entries(cq).map(([k, v]) => [k, Number(v) || 0]))));

  L.push('', 'CÁLCULO DE LA APP');
  const nom = { basico: 'Sueldo básico', antiguedad: 'Antigüedad', titulo: 'Título', ajuste: 'Ajuste remunerativo', convenio: 'Convenio-5', pasiva: 'Guardia pasiva',
    lv: 'Extras lun-vie', sabMan: 'Extras sáb mañana', sabTar: 'Extras sáb tarde', dom: 'Extras domingo', fer: 'Extras feriado', basFer: 'Básica en feriado', noc: 'Plus nocturno', colecta: 'Colecta' };
  for (const [k, v] of Object.entries(l.h)) if (v) L.push('- ' + nom[k] + (ETIQ_Q[k] && l.cant[k] ? ' (' + horas(l.cant[k]) + ' ' + ETIQ_Q[k] + ')' : '') + ': ' + pesos(v));
  L.push('- Total remunerativo: ' + pesos(l.rem), '- Descuentos: ' + pesos(l.desc));
  if (l.sumaFija) L.push('- Suma fija no remunerativa: ' + pesos(l.sumaFija));
  if (l.vales) L.push('- Vales: ' + pesos(l.vales));
  if (l.ajusteNoRem) L.push('- Ajuste no remunerativo: ' + pesos(l.ajusteNoRem));
  L.push('- NETO CALCULADO: ' + pesos(l.neto));

  const prevP = sumarMeses(p, -1);
  const conceptos = rec => rec.conceptos.map(c => '- ' + c.codigo + ' ' + c.nombre + (c.unidad ? ' (' + c.unidad + ')' : '') + ': ' + pesos(c.monto));
  if (per.recibo) {
    const pi = pistasDe(per.recibo, l);
    L.push('', 'RECIBO DEL HOSPITAL (' + nombreMes(p) + (per.recibo.fechaPago ? ', pagado el ' + fechaCorta(per.recibo.fechaPago) : '') + ')');
    L.push(...conceptos(per.recibo));
    if (per.recibo.remunerativo !== null) L.push('- Remunerativo: ' + pesos(per.recibo.remunerativo));
    if (per.recibo.noRemunerativo !== null) L.push('- No remunerativo: ' + pesos(per.recibo.noRemunerativo));
    L.push('- NETO DEL RECIBO: ' + pesos(per.recibo.neto));
    const lineas = per.recibo.conceptos.filter(c => (pi.porCodigo[c.codigo] || []).length || pi.nuevos.has(c.codigo))
      .map(c => '- ' + c.nombre + ': ' + (pi.nuevos.has(c.codigo) ? 'NUEVO, no estaba en el recibo de ' + nombreMes(prevP, false) + '. ' : '') + (pi.porCodigo[c.codigo] || []).join(' '));
    if (lineas.length || pi.generales.length) L.push('', 'PISTAS QUE DEDUJO LA APP (cuentas posibles, no confirmadas)', ...lineas, ...pi.generales.map(t => '- ' + t));
  } else if (l.cobrado !== null) {
    L.push('', 'NETO DEL RECIBO (cargado a mano): ' + pesos(Number(per.netoRecibo) || 0));
  }
  if (Number(per.fuera)) L.push('Pagos fuera del recibo: ' + pesos(Number(per.fuera)));
  if (l.diferencia !== null) L.push('DIFERENCIA (cobrado − calculado): ' + pesos(l.diferencia));
  const prev = ((estado.periodos || {})[prevP] || {}).recibo;
  if (prev) L.push('', 'RECIBO DEL MES ANTERIOR (' + nombreMes(prevP) + ')', ...conceptos(prev), '- Neto: ' + pesos(prev.neto));
  const deudas = (estado.deudas || []).filter(d => d.recibo === p);
  if (deudas.length) L.push('', 'LO QUE YA ANOTÉ QUE ME DEBEN DE ESTE RECIBO', ...deudas.map(d => '- ' + d.concepto + ': ' + pesos(Number(d.monto) || 0) + ' (' + d.estado + ')'));
  return L.join('\n');
}

async function copiarTexto(texto) {
  try { await navigator.clipboard.writeText(texto); return true; } catch (err) { return false; }
}

function dialogoIa(p) {
  const ia = iaElegida();
  const sinLink = !ia.url;
  abrirDialogo(`<div class="cab">Preguntarle a ${e(ia.nombre)}</div><div class="cuerpo">
    <label class="campo"><span>¿Qué querés saber? (opcional)</span><textarea id="iaPregunta" rows="3" placeholder="Ej.: ¿De dónde sale el Adic. Temporal Variable? ¿Por qué me pagaron menos horas?"></textarea></label>
    <p class="nota">Se copia un resumen de ${e(nombreMes(p))}: turnos, cálculo de la app, recibo y pistas. No lleva tu nombre, legajo ni CUIL. Después, en el chat, mantené apretado y tocá <b>Pegar</b>.</p>
    ${sinLink ? '<div class="estado falta">Falta el link de tu chat: cargalo en Ajustes → Preguntarle a una IA.</div>' : ''}
    <details><summary class="nota">Ver el resumen</summary><pre class="resumen" id="iaTexto"></pre></details>
    <div class="botones"><button class="boton" id="iaCompartir">Compartir…</button>${sinLink ? '' : `<button class="boton primario" id="iaAbrir">Copiar y abrir ${e(ia.nombre)}</button>`}</div>
    <div class="botones"><button class="boton" data-cerrar>Cancelar</button></div>
  </div>`, dlg => {
    const preg = dlg.querySelector('#iaPregunta');
    const pre = dlg.querySelector('#iaTexto');
    const texto = () => textoConsulta(p, preg.value.trim());
    pre.textContent = texto();
    preg.addEventListener('input', () => { pre.textContent = texto(); });
    const abrir = dlg.querySelector('#iaAbrir');
    if (abrir) abrir.addEventListener('click', async () => {
      const ok = await copiarTexto(texto());
      if (!ok) { dlg.querySelector('details').open = true; toast('No pude copiar: seleccioná el resumen y copialo a mano.'); return; }
      window.open(ia.url, '_blank', 'noopener');
      cerrarDialogo();
      toast('Resumen copiado: pegalo en el chat.');
    });
    dlg.querySelector('#iaCompartir').addEventListener('click', async () => {
      const t = texto();
      if (navigator.share) {
        try { await navigator.share({ text: t }); cerrarDialogo(); return; } catch (err) { if (err.name === 'AbortError') return; }
      }
      if (await copiarTexto(t)) { cerrarDialogo(); toast('Resumen copiado.'); }
      else { dlg.querySelector('details').open = true; toast('Seleccioná el resumen y copialo a mano.'); }
    });
  });
}

// ---------- acciones ----------
const ACCIONES = {
  consultarIa() { dialogoIa(ui.periodo); },
  probarSonido() { sonidoInicio(false); },
  borrarDeudas() {
    if (!confirm('¿Borrar todo lo anotado en «Me deben»? No se puede deshacer.')) return;
    estado.deudas = []; guardarTodo(); render(); toast('Lista borrada.');
  },
  ir(d) {
    ui.tab = d.tab;
    if (d.periodo) ui.periodo = d.periodo;
    render(); window.scrollTo(0, 0);
  },
  mes(d) { ui.mes = sumarMeses(ui.mes, Number(d.d)); render(); },
  periodo(d) { ui.periodo = sumarMeses(ui.periodo, Number(d.d)); render(); },

  importar() {
    inputArchivo.accept = '.ics,.zip,text/calendar,application/zip';
    inputArchivo.multiple = true;
    inputArchivo.onchange = async () => {
      const archivos = [...inputArchivo.files];
      inputArchivo.value = '';
      if (!archivos.length) return;
      try {
        const textos = [];
        for (const a of archivos) textos.push(...await textosDeArchivo(a));
        const desdeClave = estado.config.personal.importarDesde || sumarMeses(mesHoy, -3) + '-01';
        const desde = msDeClave(desdeClave);
        const hasta = msDeClave(sumarMeses(mesHoy, 16) + '-01');
        const vistos = new Set();
        ultimoIcs = [];
        for (const t of textos) {
          for (const ev of expandirIcs(t, desde, hasta)) {
            const k = ev.uid + '|' + ev.ini;
            if (vistos.has(k)) continue;
            vistos.add(k);
            if (ev.ini < desde) continue;
            ultimoIcs.push(ev);
          }
        }
        const nuevos = ultimoIcs.filter(ev => categoriaDe(ev.titulo, estado.config.alias)).length;
        const actuales = estado.eventos.filter(x => x.origen === 'ics').length;
        if (actuales && nuevos < actuales * 0.8) preguntarModo(desdeClave, nuevos, actuales);
        else aplicarIcs(desdeClave, false, 'reemplazar');
      } catch (err) {
        abrirDialogo(`<div class="cab">No pude leer el archivo</div><div class="cuerpo"><p>${e(err.message || err)}</p><div class="botones"><button class="boton" data-cerrar>Cerrar</button></div></div>`);
      }
    };
    inputArchivo.click();
  },

  nuevoTurno() { dialogoTurno(); },
  borrarTurno(d) {
    const ev = estado.eventos.find(x => x.id === d.id);
    if (!ev) return;
    const txt = ev.origen === 'ics' ? '¿Borrar este turno? Si sigue en el calendario, vuelve a aparecer la próxima vez que importes.' : '¿Borrar este turno?';
    if (!confirm(txt)) return;
    estado.eventos = estado.eventos.filter(x => x.id !== d.id);
    guardarTodo(); render();
  },

  nuevaDeuda() { dialogoDeuda(null); },
  editarDeuda(d) { dialogoDeuda(estado.deudas.find(x => x.id === d.id)); },
  deudaDesdeDif(d) {
    const neto = Number(d.monto);
    const bruto = round2(neto / (1 - (Number(estado.config.reglas.descuentosPct) || 0)));
    dialogoDeuda(null, { recibo: d.periodo, concepto: 'Diferencia en el recibo', monto: bruto, detalle: 'neto que faltó: ' + pesos(neto) });
  },
  whatsapp() {
    const t = document.getElementById('mensaje').value;
    window.open('https://wa.me/?text=' + encodeURIComponent(t), '_blank');
  },
  async copiarMensaje() {
    const t = document.getElementById('mensaje');
    try { await navigator.clipboard.writeText(t.value); toast('Mensaje copiado.'); }
    catch (err) { t.select(); document.execCommand('copy'); toast('Mensaje copiado.'); }
  },

  nuevaEscala() {
    const ult = estado.config.escala[estado.config.escala.length - 1];
    estado.config.escala.push(ult ? { ...ult, desde: sumarMeses(ult.desde || mesHoy, 1) } : { desde: mesHoy, basico: '', moduloPasiva: '', titulo: '', sumaFija: '', vales: '' });
    guardarTodo(); render();
  },
  borrarEscala(d) {
    if (!confirm('¿Borrar esta fila de la escala?')) return;
    estado.config.escala.splice(Number(d.i), 1);
    guardarTodo(); render();
  },
  reglasDefecto() {
    if (!confirm('¿Volver a las reglas de fábrica? Se pierden los cambios que hiciste en las reglas.')) return;
    estado.config.reglas = reglasDefecto();
    guardarTodo(); render();
  },
  nuevoFeriado() {
    abrirDialogo(`<div class="cab">Agregar feriado</div><div class="cuerpo">
      <label class="campo"><span>Fecha</span><input type="date" id="fFecha"></label>
      <label class="campo"><span>Motivo</span><input type="text" id="fNombre"></label>
      <div class="botones"><button class="boton" data-cerrar>Cancelar</button><button class="boton primario" id="fOk">Agregar</button></div></div>`, dlg => {
      dlg.querySelector('#fOk').addEventListener('click', () => {
        const fecha = dlg.querySelector('#fFecha').value;
        if (!fecha) return;
        estado.config.feriados = estado.config.feriados.filter(f => f.fecha !== fecha);
        estado.config.feriados.push({ fecha, nombre: dlg.querySelector('#fNombre').value.trim() || 'Feriado' });
        guardarTodo(); cerrarDialogo(); render();
      });
    });
  },
  borrarFeriado(d) {
    estado.config.feriados = estado.config.feriados.filter(f => f.fecha !== d.f);
    guardarTodo(); render();
  },
  nuevoAlias() {
    abrirDialogo(`<div class="cab">Palabra del calendario</div><div class="cuerpo">
      <label class="campo"><span>Si el título del evento contiene…</span><input type="text" id="aTexto" placeholder="Guardia HMI"></label>
      <label class="campo"><span>…es</span><select id="aCat">${opcionesCat()}</select></label>
      <div class="botones"><button class="boton" data-cerrar>Cancelar</button><button class="boton primario" id="aOk">Agregar</button></div></div>`, dlg => {
      dlg.querySelector('#aOk').addEventListener('click', () => {
        const texto = dlg.querySelector('#aTexto').value.trim();
        if (!texto) return;
        estado.config.alias.push({ texto, cat: dlg.querySelector('#aCat').value });
        reclasificar();
        guardarTodo(); cerrarDialogo(); render();
      });
    });
  },
  borrarAlias(d) {
    estado.config.alias.splice(Number(d.i), 1);
    guardarTodo(); render();
  },
  async compartirLink() {
    const url = linkCompartir(estado, location.href);
    const texto = 'Te paso la escala para la app Haberes (calcula el sueldo con las guardias). Abrí el link:';
    if (navigator.share) {
      try { await navigator.share({ title: 'Haberes', text: texto, url }); return; } catch (err) { if (err.name === 'AbortError') return; }
    }
    try { await navigator.clipboard.writeText(texto + '\n' + url); toast('Link copiado: pegalo en WhatsApp.'); }
    catch (err) { prompt('Copiá este link:', url); }
  },
  exportar() {
    const hoy = claveDia(Date.now());
    compartirArchivo('haberes-copia-' + hoy + '.json', respaldo(estado), 'application/json');
  },
  restaurar() {
    inputArchivo.accept = '.json,application/json';
    inputArchivo.multiple = false;
    inputArchivo.onchange = async () => {
      const a = inputArchivo.files[0];
      inputArchivo.value = '';
      if (!a) return;
      try {
        const nuevo = leerRespaldo(await a.text());
        if (!confirm('¿Reemplazar todos los datos de este teléfono por los de la copia?')) return;
        estado = nuevo; guardarTodo(); render(); toast('Copia restaurada.');
      } catch (err) { alert(err.message || 'No pude leer la copia.'); }
    };
    inputArchivo.click();
  },
  borrarTodo() {
    if (!confirm('¿Borrar todos tus datos de este teléfono? No se puede deshacer.')) return;
    estado = estadoInicial(); guardarTodo(); render();
  },
  leerRecibo() {
    inputArchivo.accept = 'application/pdf,.pdf';
    inputArchivo.multiple = false;
    inputArchivo.onchange = async () => {
      const a = inputArchivo.files[0];
      inputArchivo.value = '';
      if (!a) return;
      toast('Leyendo el recibo…');
      try {
        dialogoRecibo(await leerReciboPdf(a), a.name);
      } catch (err) {
        abrirDialogo(`<div class="cab">No pude leer el recibo</div><div class="cuerpo"><p>${e(err.message || err)}</p>
          <p class="nota">Podés cargar el neto a mano en «Lo que cobraste».</p>
          <div class="botones"><button class="boton" data-cerrar>Cerrar</button></div></div>`);
      }
    };
    inputArchivo.click();
  },
  async instalar() {
    if (!promptInstalar) return;
    promptInstalar.prompt();
    await promptInstalar.userChoice;
    promptInstalar = null; render();
  },
};

/** Pistas del recibo comparando con el recibo del mes anterior y con el cálculo de la app. */
function pistasDe(rec, l) {
  const prevP = sumarMeses(rec.periodo, -1);
  const previo = ((estado.periodos || {})[prevP] || {}).recibo || null;
  return pistasRecibo(rec, previo, l && !l.sinEscala ? l : null, nombreMes(prevP, false));
}

function tablaRecibo(rec, pistas) {
  const pc = pistas ? pistas.porCodigo : {};
  return `<table class="filas">
    ${rec.conceptos.map(c => {
      const ps = pc[c.codigo] || [];
      return `<tr class="${c.monto < 0 ? 'neg' : ''}${ps.length ? ' con-pista' : ''}"><td>${e(c.nombre)}${c.unidad ? ` <span class="nota">(${e(c.unidad)})</span>` : ''}${pistas && pistas.nuevos.has(c.codigo) ? ' <span class="chip nuevo">Nuevo</span>' : ''}</td><td>${pesos(c.monto)}</td></tr>`
        + (ps.length ? `<tr class="pistas-fila"><td colspan="2">${ps.map(t => `<div class="nota pista">${e(t)}</div>`).join('')}</td></tr>` : '');
    }).join('')}
    ${rec.remunerativo !== null ? `<tr class="gris"><td>Remunerativo</td><td>${pesos(rec.remunerativo)}</td></tr>` : ''}
    ${rec.noRemunerativo !== null ? `<tr class="gris"><td>No remunerativo</td><td>${pesos(rec.noRemunerativo)}</td></tr>` : ''}
    ${rec.descuentos !== null ? `<tr class="gris"><td>Descuentos</td><td>${pesos(-Math.abs(rec.descuentos))}</td></tr>` : ''}
    <tr class="fuerte grande"><td>Sueldo neto</td><td>${pesos(rec.neto)}</td></tr>
  </table>
  ${pistas && pistas.generales.length ? `<ul class="nota pistas">${pistas.generales.map(t => `<li>${e(t)}</li>`).join('')}</ul>` : ''}`;
}

/** Muestra lo leído del PDF y, si la persona confirma, lo guarda en el período. */
function dialogoRecibo(r, nombreArchivo) {
  const p = r.periodo;
  const soloAguinaldo = r.esAguinaldo && !r.tieneBasico;
  const per = estado.periodos[p] || {};
  const anterior = soloAguinaldo ? per.aguinaldoCobrado : per.netoRecibo;
  let comparacion = '';
  const pistas = pistasDe(r, liquidar(ctx, p));
  if (soloAguinaldo) {
    const ag = aguinaldo(ctx, p);
    if (ag) comparacion = `<tr><td>Aguinaldo calculado por la app</td><td>${pesos(ag.neto)}</td></tr><tr class="fuerte"><td>Diferencia</td><td>${pesos(r.neto - ag.neto)}</td></tr>`;
  } else {
    const l = liquidar(ctx, p);
    if (!l.sinEscala) {
      const fuera = Number(per.fuera) || 0;
      comparacion = `<tr><td>Neto calculado por la app</td><td>${pesos(l.neto)}</td></tr>
        ${fuera ? `<tr class="gris"><td>Pagos fuera del recibo (ya cargados)</td><td>${pesos(fuera)}</td></tr>` : ''}
        <tr class="fuerte"><td>Diferencia (cobrado − calculado)</td><td>${pesos(round2(r.neto + fuera - l.neto))}</td></tr>`;
    }
  }
  abrirDialogo(`<div class="cab">${soloAguinaldo ? 'Recibo de aguinaldo' : 'Recibo de sueldo'} de ${e(nombreMes(p))}</div><div class="cuerpo">
    ${r.fechaPago ? `<p class="nota">Pagado el ${e(fechaCorta(r.fechaPago))}${r.descripcion ? ' · ' + e(r.descripcion) : ''}.</p>` : ''}
    ${!r.cierra ? '<div class="estado falta">Los conceptos no suman el neto: revisá que el PDF sea el recibo completo.</div>' : ''}
    ${r.esAguinaldo && r.tieneBasico ? '<div class="estado falta">Este recibo trae el aguinaldo junto con el sueldo. Lo cargo todo como neto del sueldo: avisame si pasa, así lo separamos.</div>' : ''}
    ${tablaRecibo(r, pistas)}
    ${comparacion ? `<h3>Comparación</h3><table class="filas">${comparacion}</table>` : ''}
    ${anterior !== undefined && anterior !== '' && anterior !== null && Number(anterior) !== r.neto ? `<p class="nota">Reemplaza el neto que tenías cargado: ${pesos(Number(anterior))}.</p>` : ''}
    <div class="botones"><button class="boton" data-cerrar>Cancelar</button><button class="boton primario" id="rOk">Guardar</button></div>
  </div>`, dlg => {
    dlg.querySelector('#rOk').addEventListener('click', () => {
      const dest = estado.periodos[p] = estado.periodos[p] || {};
      const guardado = { ...r, archivo: nombreArchivo };
      if (soloAguinaldo) { dest.aguinaldoCobrado = r.neto; dest.reciboAguinaldo = guardado; }
      else { dest.netoRecibo = r.neto; dest.recibo = guardado; }
      guardarTodo();
      cerrarDialogo();
      ui.tab = 'detalle'; ui.periodo = p;
      render(); window.scrollTo(0, 0);
      toast('Recibo de ' + nombreMes(p) + ' guardado.');
    });
  });
}

function opcionesCat(sel) {
  return Object.entries(CATEGORIAS).map(([k, v]) => `<option value="${k}" ${k === sel ? 'selected' : ''}>${e(v.nombre)}</option>`).join('');
}

async function compartirArchivo(nombre, texto, tipo) {
  const archivo = new File([texto], nombre, { type: tipo });
  if (navigator.canShare && navigator.canShare({ files: [archivo] })) {
    try { await navigator.share({ files: [archivo], title: nombre }); return; } catch (err) { if (err.name === 'AbortError') return; }
  }
  const a = document.createElement('a');
  a.href = URL.createObjectURL(archivo); a.download = nombre;
  document.body.appendChild(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(a.href), 5000);
}

// ---------- importar el calendario ----------
function eventoDeIcs(ev, cat) {
  const o = { id: 'ics:' + ev.uid + ':' + ev.ini, origen: 'ics', titulo: ev.titulo, cat, ini: ev.ini, fin: ev.fin, todoElDia: ev.todoElDia };
  if (cat === 'TRANSPORTE') o.monto = leerMonto(ev.titulo.replace(/\[[^\]]*\]/g, '')) || 0;
  return o;
}

function reclasificar() {
  for (const ev of estado.eventos) {
    if (ev.origen !== 'ics') continue;
    ev.cat = categoriaDe(ev.titulo, estado.config.alias);
  }
  if (ultimoIcs) aplicarIcs(null, true);
}

/** El archivo trae muchos menos turnos que los cargados (por ejemplo, un solo evento compartido): preguntar. */
function preguntarModo(desdeClave, nuevos, actuales) {
  abrirDialogo(`<div class="cab">¿Reemplazar o agregar?</div><div class="cuerpo">
    <p>El archivo trae <b>${nuevos}</b> ${nuevos === 1 ? 'turno' : 'turnos'} y ya tenés <b>${actuales}</b> cargados del calendario.</p>
    <p class="nota"><b>Agregar:</b> suma los del archivo y deja los que ya tenías (para un evento suelto).<br>
    <b>Reemplazar:</b> borra los del calendario y deja solo los del archivo (para el calendario completo exportado de Google).</p>
    <div class="botones"><button class="boton" id="mReemp">Reemplazar</button><button class="boton primario" id="mAgr">Agregar</button></div></div>`, dlg => {
    dlg.querySelector('#mAgr').addEventListener('click', () => { cerrarDialogo(); aplicarIcs(desdeClave, false, 'agregar'); });
    dlg.querySelector('#mReemp').addEventListener('click', () => { cerrarDialogo(); aplicarIcs(desdeClave, false, 'reemplazar'); });
  });
}

let modoIcs = 'reemplazar';
function aplicarIcs(desdeClave, silencioso, modo) {
  if (modo) modoIcs = modo;
  const alias = estado.config.alias;
  const con = [], sin = {};
  for (const ev of ultimoIcs) {
    const cat = categoriaDe(ev.titulo, alias);
    if (cat) con.push(eventoDeIcs(ev, cat));
    else if (ev.titulo) sin[ev.titulo] = (sin[ev.titulo] || 0) + 1;
  }
  if (modoIcs === 'agregar') {
    const igual = x => estado.eventos.some(y => y.id === x.id || (y.cat === x.cat && y.ini === x.ini && y.fin === x.fin));
    const agregados = con.filter(x => !igual(x));
    estado.eventos = estado.eventos.concat(agregados);
    con.length = 0; con.push(...agregados);
  } else {
    estado.eventos = estado.eventos.filter(x => x.origen !== 'ics').concat(con);
  }
  const ahora = new Date();
  estado.ui.ultimaImportacion = fechaCorta(claveDia(ahora.getTime())) + ' ' + hhmm(ahora.getTime());
  guardarTodo();
  render();
  if (silencioso) return;
  const porCat = {};
  for (const x of con) porCat[x.cat] = (porCat[x.cat] || 0) + 1;
  const sinLista = Object.entries(sin).sort((a, b) => b[1] - a[1]).slice(0, 12);
  abrirDialogo(`<div class="cab">Calendario importado</div><div class="cuerpo">
    <p>${modoIcs === 'agregar' ? 'Agregué' : 'Cargué'} <b>${con.length}</b> ${con.length === 1 ? 'turno' : 'turnos'}${modoIcs === 'agregar' ? '' : ' desde el ' + e(fechaCorta(desdeClave))}.</p>
    <div class="chips">${Object.entries(porCat).map(([k, n]) => `<span class="chip">${n} ${e(CATEGORIAS[k].nombre)}</span>`).join('')}</div>
    ${sinLista.length ? `<h3>Eventos sin etiqueta</h3><p class="nota">Si alguno es un turno, elegí qué es y lo cargo (se acuerda para la próxima).</p>
      ${sinLista.map(([t, n], i) => `<label class="campo"><span>«${e(t)}» (${n})</span><select data-sin="${i}"><option value="">No es un turno</option>${opcionesCat('')}</select></label>`).join('')}` : ''}
    <div class="botones"><button class="boton primario" id="impOk">Listo</button></div></div>`, dlg => {
    dlg.querySelector('#impOk').addEventListener('click', () => {
      let cambios = 0;
      dlg.querySelectorAll('select[data-sin]').forEach(s => {
        if (!s.value) return;
        estado.config.alias.push({ texto: sinLista[Number(s.dataset.sin)][0], cat: s.value });
        cambios++;
      });
      cerrarDialogo();
      if (cambios) { aplicarIcs(desdeClave, true); toast('Listo: ' + cambios + (cambios === 1 ? ' palabra nueva.' : ' palabras nuevas.')); }
    });
  });
}

// ---------- diálogo de turno ----------
const HORARIOS = {
  BASICO: ['07:00', '07:00'], EXTRA: ['07:00', '19:00'], ACTIVACION: ['21:00', '23:00'], COLECTA: ['07:00', '13:00'],
  'CONVENIO-5': ['12:00', '19:00'], PASIVA: null, FERIADO: null, VACACIONES: null, TRANSPORTE: null,
};

function dialogoTurno() {
  const hoy = claveDia(Date.now());
  abrirDialogo(`<div class="cab">Agregar turno</div><div class="cuerpo">
    <label class="campo"><span>Tipo</span><select id="tCat">${opcionesCat('BASICO')}</select></label>
    <label class="campo"><span>Fecha</span><input type="date" id="tFecha" value="${hoy}"></label>
    <div class="dos" id="tHoras">
      <label class="campo"><span>Desde</span><input type="time" id="tIni" value="07:00"></label>
      <label class="campo"><span>Hasta</span><input type="time" id="tFin" value="07:00"></label>
    </div>
    <p class="nota" id="tNotaHoras">Si «hasta» es menor o igual que «desde», termina al día siguiente.</p>
    <label class="campo" id="tDiasL" hidden><span>Cantidad de días</span><input type="number" id="tDias" value="1" min="1" inputmode="numeric"></label>
    <label class="campo" id="tMontoL" hidden><span>Monto a cobrar</span><input type="text" id="tMonto" inputmode="decimal" class="monto"></label>
    <label class="campo"><span>Repetir</span><select id="tRep"><option value="0">No se repite</option><option value="7">Cada semana</option><option value="14">Cada 2 semanas</option></select></label>
    <label class="campo" id="tHastaL" hidden><span>Repetir hasta</span><input type="date" id="tHasta"></label>
    <label class="campo"><span>Nota (opcional)</span><input type="text" id="tNota"></label>
    <div class="botones"><button class="boton" data-cerrar>Cancelar</button><button class="boton primario" id="tOk">Agregar</button></div>
  </div>`, dlg => {
    const $ = s => dlg.querySelector(s);
    const ajustar = () => {
      const cat = $('#tCat').value;
      const hs = HORARIOS[cat];
      $('#tHoras').hidden = !hs; $('#tNotaHoras').hidden = !hs;
      $('#tDiasL').hidden = !!hs || cat === 'TRANSPORTE';
      $('#tMontoL').hidden = cat !== 'TRANSPORTE';
      if (hs) { $('#tIni').value = hs[0]; $('#tFin').value = hs[1]; }
    };
    $('#tCat').addEventListener('change', ajustar);
    $('#tRep').addEventListener('change', () => { $('#tHastaL').hidden = $('#tRep').value === '0'; });
    ajustar();
    $('#tOk').addEventListener('click', () => {
      const cat = $('#tCat').value;
      const fecha = $('#tFecha').value;
      if (!fecha) return;
      const rep = Number($('#tRep').value);
      const hastaRep = rep && $('#tHasta').value ? msDeClave($('#tHasta').value) : null;
      if (rep && !hastaRep) { alert('Elegí hasta cuándo se repite.'); return; }
      const [y, m, d] = fecha.split('-').map(Number);
      let ini, fin;
      if (HORARIOS[cat]) {
        const [h1, m1] = $('#tIni').value.split(':').map(Number);
        const [h2, m2] = $('#tFin').value.split(':').map(Number);
        ini = desdeLocal(y, m, d, h1, m1);
        fin = desdeLocal(y, m, d, h2, m2);
        if (fin <= ini) fin += DIA_MS;
      } else {
        ini = desdeLocal(y, m, d);
        fin = ini + Math.max(1, Number($('#tDias').value) || 1) * DIA_MS;
      }
      const nota = $('#tNota').value.trim();
      const monto = cat === 'TRANSPORTE' ? (leerMonto($('#tMonto').value) || 0) : undefined;
      let n = 0;
      for (let k = 0; n < 200; k += rep || 1) {
        const desp = k * DIA_MS;
        if (rep && ini + desp > hastaRep + DIA_MS - 1) break;
        estado.eventos.push({
          id: 'm:' + nuevoId(), origen: 'manual', cat, ini: ini + desp, fin: fin + desp,
          titulo: nota || CATEGORIAS[cat].nombre, todoElDia: !HORARIOS[cat], monto,
        });
        n++;
        if (!rep) break;
      }
      guardarTodo();
      cerrarDialogo();
      ui.periodo = periodoDe({ cat, ini }, estado.config.reglas);
      render();
      toast(n === 1 ? 'Turno agregado.' : n + ' turnos agregados.');
    });
  });
}

// ---------- diálogo de deuda ----------
function dialogoDeuda(d, previo = {}) {
  const v = d || { recibo: previo.recibo || sumarMeses(mesHoy, -1), concepto: previo.concepto || '', detalle: previo.detalle || '', monto: previo.monto ?? '', estado: 'A reclamar' };
  abrirDialogo(`<div class="cab">${d ? 'Editar' : 'Agregar'} lo que te deben</div><div class="cuerpo">
    <label class="campo"><span>Recibo (mes)</span><input type="month" id="dRec" value="${e(v.recibo)}"></label>
    <label class="campo"><span>Concepto</span><input type="text" id="dCon" value="${e(v.concepto)}" placeholder="Ej.: Lunes 2, guardia extra 12 hs al 50%"></label>
    <label class="campo"><span>Detalle (opcional)</span><input type="text" id="dDet" value="${e(v.detalle)}" placeholder="Ej.: 12 hs × valor hora × 1,5"></label>
    <label class="campo"><span>Monto bruto</span><input type="text" id="dMon" inputmode="decimal" class="monto" value="${v.monto === '' ? '' : numero(v.monto)}"></label>
    <label class="campo"><span>Estado</span><select id="dEst">${ESTADOS_DEUDA.map(s => `<option ${s === v.estado ? 'selected' : ''}>${s}</option>`).join('')}</select></label>
    <div class="botones">
      ${d ? '<button class="boton peligro" id="dBorrar">Borrar</button>' : ''}
      <button class="boton" data-cerrar>Cancelar</button><button class="boton primario" id="dOk">Guardar</button>
    </div></div>`, dlg => {
    const $ = s => dlg.querySelector(s);
    $('#dOk').addEventListener('click', () => {
      const monto = leerMonto($('#dMon').value);
      if (!$('#dCon').value.trim() || monto === null || !$('#dRec').value) { alert('Completá el recibo, el concepto y el monto.'); return; }
      const nuevo = { id: d ? d.id : nuevoId(), recibo: $('#dRec').value, concepto: $('#dCon').value.trim(), detalle: $('#dDet').value.trim(), monto, estado: $('#dEst').value };
      if (d) Object.assign(d, nuevo); else estado.deudas.push(nuevo);
      guardarTodo(); cerrarDialogo();
      ui.tab = 'deben'; render();
    });
    if (d) $('#dBorrar').addEventListener('click', () => {
      if (!confirm('¿Borrar?')) return;
      estado.deudas = estado.deudas.filter(x => x.id !== d.id);
      guardarTodo(); cerrarDialogo(); render();
    });
  });
}

// ---------- link compartido, instalación y actualizaciones ----------
function revisarLinkCompartido() {
  let datos = null;
  try { datos = leerCompartido(location.hash); } catch (err) { datos = null; }
  if (!datos) return;
  history.replaceState(null, '', location.pathname + location.search);
  const n = (datos.escala || []).length;
  abrirDialogo(`<div class="cab">Te compartieron la escala</div><div class="cuerpo">
    <p>El link trae ${n} ${n === 1 ? 'fila' : 'filas'} de escala salarial, las reglas de pago, ${(datos.feriados || []).length} feriados y las palabras del calendario.</p>
    <p class="nota">Reemplaza esas partes de tu configuración. Tus turnos, tus cobros y tus datos personales no se tocan.</p>
    <div class="botones"><button class="boton" data-cerrar>No, gracias</button><button class="boton primario" id="cOk">Cargar</button></div></div>`, dlg => {
    dlg.querySelector('#cOk').addEventListener('click', () => {
      aplicarCompartido(estado, datos);
      guardarTodo(); cerrarDialogo();
      ui.tab = 'ajustes'; render();
      toast('Escala cargada. Completá «Mis datos».');
    });
  });
}

window.addEventListener('beforeinstallprompt', ev => { ev.preventDefault(); promptInstalar = ev; if (ui.tab === 'ajustes') render(); });

function avisarActualizacion(reg) {
  const aviso = document.getElementById('aviso');
  aviso.innerHTML = '<span>Hay una versión nueva de la app.</span><button class="boton chico">Actualizar</button>';
  aviso.hidden = false;
  aviso.querySelector('button').addEventListener('click', () => {
    if (reg.waiting) reg.waiting.postMessage('actualizar');
    else location.reload();
  });
}

if ('serviceWorker' in navigator && location.protocol !== 'file:') {
  navigator.serviceWorker.register('sw.js').then(reg => {
    if (reg.waiting && navigator.serviceWorker.controller) avisarActualizacion(reg);
    reg.addEventListener('updatefound', () => {
      const nuevo = reg.installing;
      if (!nuevo) return;
      nuevo.addEventListener('statechange', () => {
        if (nuevo.state === 'installed' && navigator.serviceWorker.controller) avisarActualizacion(reg);
      });
    });
    setInterval(() => reg.update().catch(() => {}), 60 * 60 * 1000);
  }).catch(() => {});
  // Solo se recarga cuando una versión nueva reemplaza a la anterior, no en la primera instalación.
  const habiaVersion = !!navigator.serviceWorker.controller;
  let recargando = false;
  navigator.serviceWorker.addEventListener('controllerchange', () => {
    if (recargando || !habiaVersion) return;
    recargando = true;
    location.reload();
  });
}

render();
revisarLinkCompartido();
window.addEventListener("hashchange", revisarLinkCompartido);
