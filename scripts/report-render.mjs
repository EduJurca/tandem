// report-render.mjs — las cuatro páginas del reporte (Inicio, Plan de hoy, Tareas, Resumen) a
// partir del modelo ya validado. Cada página lleva dentro sus estilos y su guion: se abre sola.
// Todo el texto que viene de los datos pasa por esc().

import { createHash } from 'node:crypto';
import { mkdirSync, readFileSync, renameSync, statSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { chmodSync } from 'node:fs';
import { KINDS, REVIEW_OPTIONS, STATUSES, STATUS_CHIP, STEP_STATES, isPending, reviewId, reviewMark, reviewQuestion, sourcesOf, stateOf, todayShot } from './report-model.mjs';
import { isResearch } from './report-research.mjs';
import { researchPages } from './report-research-page.mjs';

const ASSETS = join(dirname(fileURLToPath(import.meta.url)), 'report-assets');
const CSS = readFileSync(join(ASSETS, 'report.css'), 'utf8');
const JS = readFileSync(join(ASSETS, 'report.js'), 'utf8');

// Clave de la página, fichero y rótulo en la barra.
export const SECTIONS = [
  ['index', 'index.html', 'Inicio'],
  ['plan', 'plan.html', 'Plan de hoy'],
  ['now', 'now.html', 'Tareas'],
  ['items', 'items.html', 'Resumen'],
];

// Los de una investigación: usan dos de esos ficheros.
const RESEARCH_SECTIONS = [['index', 'index.html', 'Inicio'], ['items', 'items.html', 'Bibliografía']];

const ESCAPES = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#x27;' };
export const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ESCAPES[c]);
const pad = (n) => String(n).padStart(2, '0');
const hasN = (n) => n !== undefined && n !== null && n !== '';

// Captura ampliable; la fecha del fichero en la dirección para no ver una vieja de la caché.
export function shot(dir, rel, alt, { cls = '', caption = '' } = {}) {
  let version = 0;
  try { version = Math.floor(statSync(join(dir, rel)).mtimeMs / 1000); } catch { /* validada antes: si se fue, sale rota */ }
  return `<figure class="shot${cls ? ` ${cls}` : ''}"><button type="button" class="zoom" aria-label="Ampliar la captura">`
    + `<img loading="lazy" alt="${esc(alt)}" src="${esc(rel)}?v=${version}"></button>`
    + (caption ? `<figcaption>${esc(caption)}</figcaption>` : '') + '</figure>';
}

// Ninguna opción viene marcada; la primera es la recomendada y lo dice. Lo ya contestado lo pone
// el guion de la página, que lo lee del servidor.
export function questionForm(id, q, dir) {
  const options = q.options.map((text, i) => `<label class="opt"><input type="radio" name="opt-${esc(id)}" value="${i + 1}" data-text="${esc(text)}">`
    + `<span>${esc(text)}${i === 0 ? ' <span class="rec">(recomendada)</span>' : ''}</span></label>`).join('');
  return `<form class="q" data-id="${esc(id)}" data-asked="${esc(q.text)}" autocomplete="off"><p class="q-label">Pregunta</p>`
    + (q.context ? `<p class="q-context">${esc(q.context)}</p>` : '')
    + (q.image ? shot(dir, q.image, 'Lo que se pregunta, en la pantalla') : '')
    + `<p class="q-text" id="q_${esc(id)}">${esc(q.text)}</p>`
    + `<fieldset aria-labelledby="q_${esc(id)}">${options}</fieldset>`
    + '<p class="q-lost" hidden></p>'
    + '<label class="q-note"><span>Matiz u otra respuesta</span><textarea name="text" rows="2" maxlength="4000"></textarea></label>'
    + '<div class="q-foot"><button type="submit">Guardar</button>'
    + '<button type="button" class="remove" hidden>Quitar la respuesta</button>'
    + '<button type="button" class="edit" hidden>Ver la pregunta entera o cambiar la respuesta</button>'
    + '<span class="q-state" role="status"></span></div></form>';
}

function clarification(c) {
  const d = new Date(c.date);
  const day = `${pad(d.getDate())}/${pad(d.getMonth() + 1)} a las ${pad(d.getHours())}:${pad(d.getMinutes())}`;
  return `<details class="clar" open><summary class="clar-label">Aclaración · ${day}</summary>${c.text.map((p) => `<p>${esc(p)}</p>`).join('')}</details>`;
}

// La tarea tal como llegó: sus palabras y la captura que traía.
function quote(item, dir, open) {
  const sourceShot = (rel) => shot(dir, rel, 'Captura que acompaña a la tarea en la fuente', { cls: 'src' });
  // En el orden del documento: los párrafos y, entre ellos, las capturas que venían ahí.
  const parts = (item.task.quote || []).map((p) => {
    if (typeof p === 'string') return `<p>${esc(p)}</p>`;
    return p.image ? sourceShot(p.image) : `<p${p.reply ? ' class="reply"' : ''}>${esc(p.text)}</p>`;
  });
  const own = item.capture?.source;
  for (const rel of own === undefined ? [] : Array.isArray(own) ? own : [own]) parts.push(sourceShot(rel));
  const from = item.task.source;
  if (from) parts.unshift(`<p class="from">Sacado de <b>${esc(from.document)}</b>${from.place ? ` · ${esc(from.place)}` : ''}</p>`);
  if (!parts.length) return '';
  return `<details class="quote"${open ? ' open' : ''}><summary>Lo que dice la fuente, tal cual</summary><div class="quote-body">${parts.join('')}</div></details>`;
}

// La verificación contra el código: qué se leyó y qué se encontró, o que no se leyó.
function checkRows(item) {
  if (item.kind === 'unchecked') return '<div><dt>Verificado en el código</dt><dd class="unverified">Sin verificar: no se ha leído el código.</dd></div>';
  if (!item.check) return '';
  const files = (item.check.files || []).map((f) => `<code>${esc(f)}</code>`).join(', ');
  return `<div><dt>Verificado en el código</dt><dd>${item.check.found ? `${esc(item.check.found)} ` : ''}<span class="files">${files}</span></dd></div>`;
}

function card(item, dir) {
  const { id } = item;
  const q = item.question;
  const partly = item.resolved?.remaining ? item.resolved : null;
  const today = todayShot(dir, id);
  // Arriba, lo que identifica a la tarjeta: es lo único que queda a la vista cuando se pliega.
  const tags = [
    // «Hay que decidir» sólo mientras falta decidir: en una tarjeta cerrada o aplazada engañaría, y
    // ya contestada la quita la página.
    item.kind === 'decide' && item.status !== 'open' ? '' : `<span class="kind k-${item.kind}">${esc(KINDS[item.kind])}</span>`,
    item.status !== 'open' ? `<span class="status status-${item.status}">${esc(STATUS_CHIP[item.status])}</span>` : '',
    partly ? '<span class="res-state partly">Resuelto en parte</span>' : '',
    q ? '<span class="answered" hidden>Contestada</span>' : '',
    item.clarification ? '<span class="review" hidden>Aclarada después de tu respuesta</span>' : '',
  ].join('');
  const meta = `<span class="grp">${esc(item.group)}</span>`
    + (item.task.ref ? `<span class="ref">${esc(item.task.ref)}</span>` : '') + `<span class="id">${esc(id)}</span>`;
  // Siempre igual: arriba, a lo ancho, lo pedido, lo que hay que cambiar y la verificación; luego lo que
  // haya que leer o contestar; y debajo de todo, la captura.
  const facts = `<dl><div><dt>Qué pide</dt><dd>${esc(item.task.asks)}</dd></div>`
    + `<div><dt>${item.kind === 'decide' ? 'Qué queda abierto' : 'Qué hay que cambiar'}</dt><dd>${esc(item.task.change)}</dd></div>${checkRows(item)}</dl>`
    + (partly ? `<p class="done-note">Ya hecho el ${esc(partly.date)}: ${esc(partly.done)} <a href="#r_${esc(id)}">Ver antes y ahora</a></p>` : '')
    + (item.note ? `<p class="note">${esc(item.note)}</p>` : '');
  const source = quote(item, dir, !!q);  // abierto donde hay que contestar: la pregunta se lee con la fuente delante
  const ask = (item.clarification ? clarification(item.clarification) : '') + (q ? questionForm(id, q, dir) : '');
  const talk = source && ask ? `<div class="talk"><div>${source}</div><div>${ask}</div></div>` : source + ask;
  const shots = today ? shot(dir, today, `Así está hoy: ${item.title}`, { cls: 'today', caption: 'Así está hoy · se amplía al pulsarla' })
    : sourcesOf(item).length ? '' : '<p class="no-shot">Sin captura todavía</p>';
  const foot = [
    item.capture?.screen ? `<span><b>Pantalla:</b> ${esc(item.capture.screen)}</span>` : '',
    item.capture?.route ? `<span><b>Dirección:</b> <code>${esc(item.capture.route)}</code></span>` : '',
    item.capture?.steps ? `<span><b>Cómo llegar:</b> ${esc(item.capture.steps)}</span>` : '',
    item.capture?.mark ? `<span><b>Qué mirar:</b> ${esc(item.capture.mark)}</span>` : '',
  ].join('');
  return `<article class="card" id="${esc(id)}" data-group="${esc(item.group)}" data-kind="${item.kind}" data-status="${item.status}"`
    + `${q ? ' data-q' : ''}${item.clarification ? ` data-clarified="${esc(item.clarification.date)}"` : ''}>`
    + '<div class="top"><button type="button" class="fold" aria-expanded="true" aria-label="Plegar o desplegar la tarjeta"></button>'
    + `<header class="head"><span class="tags">${tags}</span><span class="meta">${meta}</span></header><h4>${esc(item.title)}</h4></div>`
    + `<div class="body">${facts}${talk}${shots}</div>`
    + (foot ? `<footer class="foot">${foot}</footer>` : '') + '</article>';
}

// Lo hecho en un punto: lo pedido, lo hecho, cómo se comprobó, lo que queda y la pantalla de antes y la de
// ahora. Con el mismo reparto que las tarjetas. Sale en su caja del Resumen y en «Por revisar».
function resolvedBody(item, dir, left) {
  const r = item.resolved;
  const today = todayShot(dir, item.id);
  let before = '<p class="no-shot">Sin captura de antes</p>';
  if (today) before = shot(dir, today, `Antes: ${item.title}`);
  else if (sourcesOf(item).length) before = shot(dir, sourcesOf(item)[0], `Antes (captura de la fuente): ${item.title}`);
  const n = r.captures.length;
  const after = r.captures.map((rel, i) => shot(dir, rel, `Ahora${n > 1 ? ` (${i + 1} de ${n})` : ''}: ${item.title}`)).join('')
    || '<p class="no-shot">Sin captura: no hay pantalla donde verlo.</p>';
  return `<dl><div><dt>Qué pedía</dt><dd>${esc(item.task.asks)}</dd></div><div><dt>Qué se ha hecho</dt><dd>${esc(r.done)}</dd></div>`
    + `<div><dt>Comprobado</dt><dd>${esc(r.checked)}</dd></div></dl>`
    + (r.remaining ? `<p class="note">Queda: ${esc(r.remaining)}${left}</p>` : '')
    + quote(item, dir, false)
    + `<div class="before-after"><div class="col"><p class="col-label">Antes</p>${before}</div>`
    + `<div class="col"><p class="col-label">Ahora</p>${after}</div></div>`;
}

// Caja de un arreglo hecho.
function resolvedBox(item, dir) {
  const { id } = item;
  const r = item.resolved;
  const partly = !!r.remaining;
  return `<article class="resolved${partly ? ' partly' : ''}" id="r_${esc(id)}" data-group="${esc(item.group)}" data-kind="${item.kind}">`
    // Como las tarjetas: arriba lo que lo identifica, y se pliega a una línea.
    + '<div class="top"><button type="button" class="fold" aria-expanded="true" aria-label="Plegar o desplegar el resuelto"></button>'
    + `<header class="head"><span class="tags"><span class="res-state">${partly ? 'Resuelto en parte' : 'Resuelto'}</span></span>`
    + `<span class="meta"><span class="grp">${esc(item.group)}</span>`
    + (item.task.ref ? `<span class="ref">${esc(item.task.ref)}</span>` : '') + `<span class="id">${esc(id)}</span></span></header>`
    + `<h4>${esc(item.title)}</h4></div>`
    + `<div class="body">${resolvedBody(item, dir, ` <a href="#${esc(id)}">Sigue entre las pendientes</a>`)}</div>`
    + `<p class="foot">Resuelto el ${esc(r.date)}</p></article>`;
}

function countBy(list, key) {
  const out = new Map();
  for (const x of list) { const k = key(x); out.set(k, (out.get(k) || 0) + 1); }
  return out;
}

// Por grupo, en qué está cada punto: resuelto, abierto, cerrado o a la espera, aplazado o de otro. Cada
// número es un enlace a la pestaña de ese estado con ese grupo elegido.
function summaryTable(report) {
  const columns = [['resolved', 'Resueltos'], ...Object.entries(STATUSES)];
  const count = countBy(report.items, (it) => `${it.group}\n${stateOf(it)}`);
  const at = (group, key) => count.get(`${group}\n${key}`) || 0;
  const link = (view, group, text, title) => `<a class="cell" href="items.html?${esc(new URLSearchParams({ view, ...(group ? { group } : {}) }).toString())}" title="${esc(title)}">${esc(text)}</a>`;
  const head = columns.map(([k, label]) => `<th scope="col" class="c-${k}">${esc(label)}</th>`).join('');
  const rows = report.groups.map((g) => {
    const cells = columns.map(([k, label]) => `<td class="c-${k}">${at(g, k) ? link(k, g, at(g, k), `Ver ${label.toLowerCase()} de ${g}`) : '·'}</td>`).join('');
    const total = columns.reduce((sum, [k]) => sum + at(g, k), 0);
    return `<tr><th scope="row">${total ? link('all', g, g, `Ver todo lo de ${g}`) : esc(g)}</th>${cells}<td class="tot">${total}</td></tr>`;
  }).join('');
  const foot = columns.map(([k, label]) => {
    const n = report.groups.reduce((sum, g) => sum + at(g, k), 0);
    return `<td class="tot c-${k}">${n ? link(k, '', n, `Ver ${label.toLowerCase()}`) : n}</td>`;
  }).join('');
  return '<div class="table-wrap"><table class="summary">'
    + `<thead><tr><th scope="col">Grupo</th>${head}<th scope="col">Total</th></tr></thead><tbody>${rows}</tbody>`
    + `<tfoot><tr><th scope="row">Total</th>${foot}<td class="tot">${link('all', '', report.items.length, 'Ver todo')}</td></tr></tfoot></table></div>`;
}

// Cuántos puntos hay en cada estado, en etiquetas que llevan a su pestaña: en Inicio y en el Resumen.
function countChips(report) {
  const by = countBy(report.items, stateOf);
  const words = { resolved: ['resuelta', 'resueltas'], open: ['abierta', 'abiertas'], closed: ['cerrada o a la espera', 'cerradas o a la espera'],
    deferred: ['aplazada', 'aplazadas'], other: ['la lleva otro', 'las lleva otro'] };
  return `<p class="chips">${Object.entries(words).filter(([k]) => by.get(k)).map(([k, [one, many]]) => `<a class="tally c-${k}" href="items.html?view=${k}">${by.get(k)} ${by.get(k) === 1 ? one : many}</a>`).join('')}</p>`;
}

// Una pestaña del «Resumen», con cuántas tiene. Las que están a cero no salen; las que dependen de las
// respuestas las pone al día el guion de la página.
function viewTab(key, label, n, { attr = '', also = 0 } = {}) {
  return `<button type="button" data-view="${key}"${n + also === 0 ? ' hidden' : ''}>${esc(label)} <span${attr}>${n}</span>${also ? `<small>+${also} en parte</small>` : ''}</button>`;
}

// Los números de cada opción los pone la página: cambian con la pestaña y con los demás filtros.
function filterSelect(name, label, options) {
  return `<select data-filter="${name}" aria-label="${esc(label)}"><option value="">${esc(label)}</option>`
    + `${options.map(([value, text]) => `<option value="${esc(value)}">${esc(text)}</option>`).join('')}</select>`;
}

// `note`: lo que en una pestaña distingue a este grupo del mismo grupo de otra sección (en «Todo» ya lo
// dice la banda de la sección).
function groupSection(title, items, dir, note = '') {
  if (!items.length) return '';
  return `<section class="group"><h3 class="grp-head">${esc(title)}${note ? `<span class="in-tab">: ${esc(note)}</span>` : ''} <span class="n" data-n></span></h3><div class="grid">${items.map((it) => card(it, dir)).join('\n')}</div></section>`;
}

// La cabecera de una sección del «Resumen»: una banda con el título, cuántas hay a la vista (lo pone
// la página) y qué son. Va pegada a sus tarjetas y se queda fija mientras se baja por ellas.
const sectionHead = (title, text) => `<header class="sec-head"><h2>${esc(title)} <span class="n" data-sec-n></span></h2><p>${esc(text)}</p></header>`;

function sourceLine(source) {
  if (!source) return '';
  const extra = [source.kind, source.date].filter(Boolean).map(esc).join(' · ');
  return `<p class="source">Fuente: ${esc(source.name)}${extra ? ` (${extra})` : ''}</p>`;
}

function itemsPage({ dir, report }) {
  const { items, groups } = report;
  const pending = items.filter(isPending);
  const resolved = items.filter((it) => it.resolved);
  const partly = resolved.filter((it) => it.resolved.remaining).length;
  const withQuestion = pending.filter((it) => it.question).length;
  const byStatus = countBy(pending, (it) => it.status);
  const has = (key, value) => (it) => it[key] === value;
  const changes = pending.filter((it) => it.kind !== 'decide');
  const decide = pending.filter((it) => it.kind === 'decide');
  const inGroups = (list, note) => groups.map((g) => groupSection(g, list.filter((it) => it.group === g), dir, note)).join('');

  let resolvedSection = '';
  if (resolved.length) {
    let sub = `${resolved.length - partly} del todo`;
    if (partly) sub += ` y ${partly} en parte: ${partly === 1 ? 'esa sigue' : 'esas siguen'} también entre las pendientes, con lo que queda`;
    sub += '. Cada caja enseña cómo estaba y cómo se ve ahora.';
    resolvedSection = `<section id="resolved" class="sec">${sectionHead('Resueltos', sub)}`
      // Los resueltos en parte van aparte: cuentan en la pestaña de lo que les queda, no en ésta.
      + `<div class="resolved-list">${resolved.filter((it) => !it.resolved.remaining).map((it) => resolvedBox(it, dir)).join('\n')}</div>`
      + (partly ? `<section class="group"><h3 class="grp-head" data-keep>Resueltos en parte <span class="n" data-n></span></h3><div class="resolved-list">${resolved.filter((it) => it.resolved.remaining).map((it) => resolvedBox(it, dir)).join('\n')}</div></section>` : '')
      + '</section>';
  }
  // Una pestaña por estado, como las columnas de la tabla del resumen.
  const views = viewTab('unanswered', 'Por contestar', withQuestion, { attr: ' data-q-count="unanswered"' })
    + viewTab('review', 'Aclaradas por revisar', 0, { attr: ' data-q-count="review"' })
    + Object.entries(STATUSES).map(([k, label]) => viewTab(k, label, byStatus.get(k) || 0)).join('')
    + viewTab('resolved', 'Resueltos', resolved.length - partly, { also: partly })
    + viewTab('all', 'Todo', items.length);
  const selects = filterSelect('group', 'Grupo', groups.filter((g) => items.some(has('group', g))).map((g) => [g, g]))
    + filterSelect('kind', 'Tipo', Object.entries(KINDS).filter(([k]) => pending.some(has('kind', k))));
  const withShot = items.filter((it) => todayShot(dir, it.id)).length;

  // Dos pantallas: arriba el resumen y debajo la lista, con sus pestañas. Al bajar se salta de una a otra.
  return `<section class="screen" id="overview"><div class="wrap">
<header class="page-head">
<h1>${esc(report.title)}</h1>
${sourceLine(report.source)}
<div class="progress" data-missing-box${withQuestion ? '' : ' hidden'}>
<strong data-answered>${withQuestion === 1 ? 'Falta 1 por contestar' : `Faltan ${withQuestion} por contestar`}</strong>
<button type="button" id="go-unanswered">Ver las que faltan</button>
</div>
<p class="no-server" id="no-server" hidden>Las respuestas no se pueden guardar: la página se ha abierto sin su servidor.</p>
</header>
${report.intro ? `<p class="lead">${esc(report.intro)}</p>` : ''}
${summaryTable(report)}
${countChips(report)}
<button type="button" class="more" id="go-list">Ver el detalle ↓</button>
</div></section>
<div class="screen" id="list">
<nav class="filters" aria-label="Pestañas y filtros"><div class="wrap">
<div class="tabs">${views}</div>
<div class="row"><span class="tools">${selects}<input type="search" id="search" placeholder="Buscar…" aria-label="Buscar en las tarjetas"></span><span class="active" id="active"></span><button type="button" id="clear" hidden>Quitar filtros</button><p id="count" aria-live="polite"></p><span class="folds"><button type="button" id="fold-all">Plegar todas</button><button type="button" id="unfold-all">Desplegar todas</button></span></div>
</div></nav>
<main class="wrap">
<section id="changes" class="sec">
${sectionHead('Lo que hay que cambiar', '«Falta»: no está en el código. «A medias»: está una parte. «Se da por hecho»: la fuente dice que está y no lo está del todo. «Sin verificar»: no se ha podido leer el código.')}
${inGroups(changes)}
</section>
<section id="decide" class="sec">
${sectionHead('Hay que decidir', 'Lo que espera una respuesta antes de poder hacerse. Cada una lleva su pregunta para contestar aquí mismo, o lo que ya se decidió.')}
${inGroups(decide, 'hay que decidir')}
</section>
${resolvedSection}
<p class="empty-state" id="nothing" hidden>Nada con estos filtros.</p>
<footer class="page-foot">
<p>${items.length} ${items.length === 1 ? 'punto' : 'puntos'}: ${pending.length} ${pending.length === 1 ? 'pendiente' : 'pendientes'} y ${resolved.length} ${resolved.length === 1 ? 'resuelto' : 'resueltos'} (${partly} en parte) · ${withShot} con captura de hoy.</p>
</footer>
</main>
</div>`;
}

function blocker(today) {
  return today.blocker ? `<div class="blocker"><b>${esc(today.blocker.title)}</b>${esc(today.blocker.text)}</div>` : '';
}

const stepState = (s) => `<span class="step-state ${s.status}">${STEP_STATES[s.status]}</span>`;

// Las preguntas que van dentro de una tarjeta pendiente. También son algo para decidir: salen en
// «Tareas» y cuentan en el inicio y en la barra, igual que los puntos de hoy.
const itemQuestions = (report) => report.items.filter((it) => isPending(it) && it.question);

// Lo que lleva contestación, primero.
const repliedFirst = (review) => [...review.filter((r) => r.thread?.length), ...review.filter((r) => !r.thread?.length)];

// Los ids del visto bueno de lo terminado: con ellos la página sabe cuántos faltan por mirar.
const reviewIds = (today) => ` data-reviews="${esc(today.review.map(reviewId).join(' '))}"`;

// Lo del día de un vistazo: el bloqueo, lo que falta por contestar, el plan, lo que está en marcha y las cuentas.
function homePage({ report, today }) {
  const { steps } = today.plan;
  const done = steps.filter((s) => s.status === 'done').length;
  const waiting = today.points.length + itemQuestions(report).length;
  const questions = today.points.map((p) => `<li data-question="${esc(p.id)}"><a href="now.html#${esc(p.id)}">${esc(p.title)}</a>${p.thread?.length ? REPLIED : ''}</li>`).join('')
    + itemQuestions(report).map((it) => `<li data-question="${esc(it.id)}"><a href="now.html#${esc(it.id)}">${esc(it.title)}</a></li>`).join('');
  const stepList = steps.map((s) => `<li>${esc(s.title)}${stepState(s)}</li>`).join('');
  // De lo que hay por revisar, lo que lleva contestación se nombra: la persona la está esperando.
  const titles = new Map(report.items.map((it) => [it.id, it.title]));
  const replies = today.review.filter((r) => r.thread?.length).map((r) => `<li data-reviewed="${esc(reviewId(r))}"><a href="now.html#${esc(reviewId(r))}">${esc(titles.get(r.item))}</a>${REPLIED}</li>`).join('');
  // Las tareas en marcha, cinco como mucho: es un vistazo.
  const doing = today.in_progress.slice(0, 5).map((a) => `<li>${hasN(a.n) ? `nº ${esc(a.n)}: ` : ''}${esc(a.short || a.text)}</li>`).join('');
  const rest = today.in_progress.length - 5;
  return `<main class="wrap">
<header class="page-head"><h1>Inicio</h1><p class="lead">Cómo va el día, de un vistazo.</p></header>
${blocker(today)}
<div class="home">
<div class="halves"><section class="panel p-line p-answers"><h2>Esperan tu respuesta: <span data-unanswered>${waiting}</span></h2>
<ul data-question-list${waiting ? '' : ' hidden'}>${questions}</ul><p data-all-answered${waiting ? ' hidden' : ''}>Todo contestado.</p><a class="go" href="now.html#decide" data-go-answer${waiting ? '' : ' hidden'}>Contestar en Tareas →</a><a class="go" href="now.html#in-progress" data-go-running${waiting ? ' hidden' : ''}>Ver lo que está en marcha →</a></section>
<section class="panel p-line p-review" data-review-panel><h2>Por revisar: <span${reviewIds(today)}>${today.review.length}</span></h2><p data-nothing-left${today.review.length ? ' hidden' : ''}>Nada por revisar.</p><a class="go" href="now.html#review"${today.review.length ? '' : ' hidden'}>Revisar lo hecho →</a>${replies ? `<ul>${replies}</ul>` : ''}</section></div>
<section class="panel p-plan"><h2>${esc(today.plan.title)}: ${done} de ${steps.length} pasos hechos</h2>
${stepList ? `<ul>${stepList}</ul>` : '<p>Sin plan por ahora.</p>'}<a class="go" href="plan.html">Ver el plan →</a></section>
<section class="panel p-running"><h2>En marcha</h2>${doing ? `<ul>${doing}</ul>${rest > 0 ? `<p class="rest">y ${rest} más</p>` : ''}` : '<p>Nada ahora mismo.</p>'}
<div data-agents-box hidden><h3>Agentes trabajando ahora</h3><ul data-agents></ul></div>
<a class="go" href="now.html#in-progress">Ver lo que está en marcha →</a></section>
<section class="panel p-counts"><h2>Resumen</h2>
${countChips(report)}
<a class="go" href="items.html">Ver el resumen →</a></section>
</div>
</main>`;
}

// El título de una página y, a su derecha, el paso siguiente.
const withNext = (title, href, next) => `<div class="with-next"><h1>${esc(title)}</h1><a class="next" href="${href}">${esc(next)} →</a></div>`;

function planPage({ today }) {
  const steps = today.plan.steps.map((s) => `<li class="${s.status}"><p class="step">${esc(s.title)}${stepState(s)}</p>`
    + (s.text ? `<p>${esc(s.text)}</p>` : '')
    + (s.detail ? `<ul>${s.detail.map((d) => `<li>${esc(d)}</li>`).join('')}</ul>` : '') + '</li>').join('');
  return `<main class="wrap">
<header class="page-head">${withNext(today.plan.title, 'now.html', 'Ver las tareas')}</header>
${blocker(today)}
${steps ? `<section class="plan"><ol>${steps}</ol></section>` : '<p class="empty-state">Sin plan por ahora.</p>'}
</main>`;
}

// El punto del reporte del que sale una pregunta de hoy: lo que dice la fuente, cómo estaba la
// pantalla (con la fecha de la captura) y el enlace a su tarjeta.
function pointItem(item, dir) {
  if (!item) return '';
  const rel = todayShot(dir, item.id);
  let figure = '';
  if (rel) {
    const d = statSync(join(dir, rel)).mtime;
    figure = `<figure class="shot"><figcaption>La pantalla antes del cambio (${pad(d.getDate())}/${pad(d.getMonth() + 1)}/${d.getFullYear()})</figcaption>`
      + '<button type="button" class="zoom" aria-label="Ampliar la captura">'
      + `<img loading="lazy" alt="Captura de la pantalla antes del cambio" src="${esc(rel)}?v=${Math.floor(d.getTime() / 1000)}"></button></figure>`;
  }
  return `${quote(item, dir, true)}${figure}<p class="see"><a href="items.html#${esc(item.id)}">Verlo en el Resumen →</a></p>`;
}

// Una respuesta tal cual: la opción marcada y, entre comillas, lo que escribió.
const said = (a) => [a.option_text, a.text ? `«${a.text}»` : ''].filter(Boolean).join(' · ');
function shortWhen(iso) {
  const d = new Date(iso);
  return `${pad(d.getDate())}/${pad(d.getMonth() + 1)} a las ${d.getHours()}:${pad(d.getMinutes())}`;
}
// En un punto que se ha vuelto a preguntar; el guion de la página lo quita al contestarlo.
const REPLIED = '<span class="new-mark">Te he contestado</span>';

// Lo hablado de un punto que se ha vuelto a preguntar: la última vuelta a la vista (lo que dijo la
// persona y, debajo, lo que se le contesta, marcado como nuevo) y las anteriores plegadas.
function thread(p, answers) {
  const rounds = (p.thread || []).map((round, i, all) => {
    // Si la respuesta citada ya no está guardada, la vuelta sale sin ella.
    const a = answers[round.answer];
    return (a ? `<div class="you"><p class="who">Tú · ${shortWhen(a.date)}</p><p>${esc(said(a))}</p></div>` : '')
      + `<div class="me"><p class="who">Te contesto${round.date ? ` · ${shortWhen(round.date)}` : ''}${i === all.length - 1 ? '<span class="new-mark">Nuevo</span>' : ''}</p><p>${esc(round.reply)}</p></div>`;
  });
  if (!rounds.length) return '';
  const before = rounds.length > 1 ? `<details><summary>Lo hablado antes (${rounds.length - 1})</summary><div>${rounds.slice(0, -1).join('')}</div></details>` : '';
  return `<div class="thread">${before}${rounds[rounds.length - 1]}</div>`;
}

function point(p, dir, items, answers) {
  const see = (p.resolved || []).map((id) => `<p class="see"><a href="items.html#r_${esc(id)}">Ver cómo quedó, antes y ahora (${esc(id)}) →</a></p>`).join('');
  // La propuesta va dentro de la pregunta; a la izquierda, lo que hay hoy.
  return `<article class="point" id="${esc(p.id)}"${p.clarification ? ` data-clarified="${esc(p.clarification.date)}"` : ''}>`
    + `<header class="head"><span class="grp">${esc(p.group)}</span>${hasN(p.n) ? `<span class="n-src">nº ${esc(p.n)}</span>` : ''}`
    + '<span class="answered" hidden>Contestada</span>'
    + (p.clarification ? '<span class="review" hidden>Aclarada después de tu respuesta</span>' : '') + (p.thread?.length ? REPLIED : '') + '</header>'
    + `<h4>${esc(p.title)}</h4>${thread(p, answers)}`
    + `<div><dl class="txt"><dt>Cómo está</dt><dd>${esc(p.now)}</dd></dl>${p.clarification ? clarification(p.clarification) : ''}`
    + `${pointItem(items.get(p.item), dir)}${see}</div>`
    + `${questionForm(p.id, { ...p.question, context: p.proposal }, dir)}</article>`;
}

// La pregunta de una tarjeta, en «Tareas»: lo que pide, su fuente y su captura, y la misma pregunta
// (mismo id: contestarla aquí o en su tarjeta es lo mismo). Como los puntos de hoy, sólo mientras
// espera respuesta: ya contestada, el guion de la página la quita de «Para decidir». Un punto de hoy
// pasa entonces a «Decidido» como contestado; ésta (`data-from-item`) se queda en su tarjeta.
function itemPoint(item, dir) {
  return `<article class="point" id="${esc(item.id)}" data-from-item${item.clarification ? ` data-clarified="${esc(item.clarification.date)}"` : ''}>`
    + `<header class="head"><span class="grp">${esc(item.group)}</span><span class="kind k-${item.kind}">${esc(KINDS[item.kind])}</span>`
    + (hasN(item.task.n) ? `<span class="n-src">nº ${esc(item.task.n)}</span>` : '')
    + '<span class="answered" hidden>Contestada</span>'
    + (item.clarification ? '<span class="review" hidden>Aclarada después de tu respuesta</span>' : '') + '</header>'
    + `<h4>${esc(item.title)}</h4>`
    + `<div><dl class="txt"><dt>Qué pide</dt><dd>${esc(item.task.asks)}</dd>`
    + `<dt>${item.kind === 'decide' ? 'Qué queda abierto' : 'Qué hay que cambiar'}</dt><dd>${esc(item.task.change)}</dd></dl>`
    + `${item.clarification ? clarification(item.clarification) : ''}${pointItem(item, dir)}</div>`
    + `${questionForm(item.id, item.question, dir)}</article>`;
}

const lines = (list) => (list.length
  ? `<ul class="plain-list">${list.map((a) => `<li>${hasN(a.n) ? `<b>nº ${esc(a.n)}</b>` : ''}${esc(a.text)}</li>`).join('')}</ul>`
  : '<p class="empty-state">Nada.</p>');

// Los comentarios cuyo destinatario (un agente o una tarea) ya no está en marcha: los contestados y los
// que no llegaron a pasarse.
const NOTES_BOXES = `<div class="notes-review" data-answered-notes hidden><h3>Tus comentarios</h3><p class="sub">Lo que escribiste sobre algo que ya ha terminado, con su contestación. Se queda aquí hasta que lo quites. Lo último, arriba.</p><ul class="plain-list agents"></ul></div>
<div class="notes-review" data-review hidden><h3>Para la revisión</h3><p class="sub">Comentarios que no llegaron a pasarse: quien los iba a recibir terminó antes.</p><ul class="plain-list agents"></ul></div>`;

// Lo terminado que espera el visto bueno: en una línea, y al abrirla lo hecho, el antes y el ahora, y las dos
// respuestas. Lo que se le contesta a la persona se lee sin abrirla: es lo que está esperando.
function reviewItem(r, item, dir, answers) {
  const id = reviewId(r);
  return `<article class="to-review folded" id="${esc(id)}"><div class="top"><button type="button" class="fold" aria-expanded="false" aria-label="Abrir o cerrar lo hecho"></button>`
    + `<header class="head"><span class="tags"><span class="answered" hidden>Contestado</span>${r.thread?.length ? REPLIED : ''}<span class="changed-mark" hidden>Ha cambiado</span></span>`
    + `<span class="meta"><span class="grp">${esc(item.group)}</span>${hasN(item.task.n) ? `<span class="n-src">nº ${esc(item.task.n)}</span>` : ''}${r.where ? `<span class="where">${esc(r.where)}</span>` : ''}</span></header>`
    + `<h4>${esc(item.title)}</h4></div>${thread(r, answers)}`
    + `<div class="body">${resolvedBody(item, dir, '')}`
    + `<form class="verdict" data-id="${esc(id)}" data-asked="${esc(reviewQuestion(item.title))}" data-mark="${reviewMark(dir, item)}" autocomplete="off"><p class="verdict-ask">¿Está bien cómo quedó?</p>`
    + `<div class="verdict-row"><button type="button" class="yes" data-option="1">${REVIEW_OPTIONS[0]}</button><button type="button" class="no" data-option="2">${REVIEW_OPTIONS[1]}</button>`
    + '<button type="button" class="remove" hidden>Quitar la respuesta</button><span class="q-state" role="status"></span></div>'
    + '<div class="why" hidden><label><span>Qué hay que cambiar</span><textarea rows="2" maxlength="4000"></textarea></label><button type="submit">Enviar</button></div></form></div></article>';
}

function nowPage({ dir, report, today, answers }) {
  // Lo que espera el visto bueno aún no está hecho del todo: sale en «Por revisar» y no en «Hecho».
  const inReview = new Set(today.review.map((r) => r.item));
  const resolved = report.items.filter((it) => it.resolved && !inReview.has(it.id));
  const items = new Map(report.items.map((it) => [it.id, it]));
  const rows = resolved.map((it) => `<tr><td>${hasN(it.task.n) ? esc(it.task.n) : '—'}</td><td>${esc(it.group)}</td>`
    + `<td>${esc(it.title)}${it.resolved.remaining ? ` <i>Queda: ${esc(it.resolved.remaining)}</i>` : ''}</td>`
    + `<td><a href="items.html#r_${esc(it.id)}">Ver antes y ahora</a></td></tr>`).join('');
  const table = rows
    ? '<table class="done-table"><thead><tr><th scope="col">Nº</th><th scope="col">Grupo</th><th scope="col">Qué</th><th scope="col"></th></tr></thead>'
      + `<tbody>${rows}</tbody></table>`
    : '<p class="empty-state">Nada todavía.</p>';
  // Lo último decidido, arriba; con `answer` (el id de la pregunta), lo que se contestó y cuándo.
  const decided = today.decided.length
    ? `<ul class="plain-list">${[...today.decided].reverse().map((a) => `<li>${hasN(a.n) ? `<b>nº ${esc(a.n)}</b>` : ''}${esc(a.text)}`
      + (a.answer && answers[a.answer] ? `<span class="you-said">Dijiste, el ${shortWhen(answers[a.answer].date)}: ${esc(said(answers[a.answer]))}</span>` : '') + '</li>').join('')}</ul>`
    : '<p class="empty-state" data-nothing-decided>Nada.</p>';
  // Lo que está en marcha: cada línea se reconoce por su texto, para dejarle comentarios. Con `item`, un
  // enlace a lo que se pide (a su caja, si ya está resuelto del todo).
  const asks = (id) => { const it = items.get(id); return `<a class="asks" href="items.html#${isPending(it) ? '' : 'r_'}${esc(id)}">Ver qué piden</a>`; };
  const running = today.in_progress.length
    ? `<ul class="plain-list">${today.in_progress.map((a) => `<li data-line="${esc(a.text)}"${hasN(a.n) ? ` data-n="${esc(a.n)}"` : ''}>${hasN(a.n) ? `<b>nº ${esc(a.n)}</b>` : ''}${esc(a.text)}${a.item ? ` ${asks(a.item)}` : ''}</li>`).join('')}</ul>`
    : '<p class="empty-state" data-nothing-running>Nada ahora mismo.</p>';
  // El número de «Para decidir» es el de la barra: lo que espera respuesta (lo pone al día la página).
  const counts = { decide: today.points.length + itemQuestions(report).length, review: today.review.length, 'in-progress': today.in_progress.length, decided: today.decided.length, parked: today.parked.length, done: resolved.length };
  return `<main class="wrap">
<header class="page-head">
${withNext('Tareas', 'items.html', 'Ver el resumen')}
<p class="lead">Lo que está abierto ahora mismo, con lo que se propone en cada punto. Se contesta aquí: marca una opción y «Guardar» (la primera es la recomendada). La página se pone al día sola. <strong data-answered></strong></p>
<p class="no-server" id="no-server" hidden>Las respuestas no se pueden guardar: la página se ha abierto sin su servidor.</p>
</header>
${blocker(today)}
<nav class="tabs" aria-label="Partes de Tareas">${NOW_PARTS.map(([key, label]) => `<a href="#${key}" data-tab="${key}">${esc(key === 'done' ? today.done.title : label)} `
    + `<span${key === 'in-progress' ? ` data-running-count data-lines="${today.in_progress.length}"` : key === 'decide' ? ' data-unanswered' : key === 'review' ? reviewIds(today) : key === 'decided' ? ` data-decided-count data-lines="${today.decided.length}"` : ''}>${counts[key]}</span></a>`).join('')}</nav>
<section data-part="decide">
${[...today.points.map((p) => point(p, dir, items, answers)), ...itemQuestions(report).map((it) => itemPoint(it, dir))].join('\n') || '<p class="empty-state">Nada por decidir ahora.</p>'}
${today.points.length || itemQuestions(report).length ? '<p class="empty-state" data-nothing-to-decide hidden>Nada por decidir ahora.</p>' : ''}
</section>
<section data-part="review" hidden><p class="sub">Terminado, a la espera de que lo mires. Nada de esto se sube hasta que digas que está bien.</p>
${repliedFirst(today.review).map((r) => reviewItem(r, items.get(r.item), dir, answers)).join('\n')}
<p class="empty-state" data-nothing-to-review${today.review.length ? ' hidden' : ''}>Nada por revisar ahora.</p></section>
<section data-part="in-progress" hidden><p class="sub">Decidido y haciéndose ahora. Con «Añadir Comentario» dejas una aclaración o un detalle a quien lo lleva.</p>
${running}
<div class="notes-review" data-agents-box hidden><h3>Agentes trabajando ahora</h3><p class="sub">Los ayudantes de Claude que están con ello en este momento. Salen y se quitan solos.</p><ul class="plain-list agents" data-agents="boxes"></ul></div>
${NOTES_BOXES}</section>
<section data-part="decided" hidden><p class="sub">Decidido, sin nada que hacer. Lo último, arriba.</p>
<ul class="plain-list waiting-session" data-answered-waiting hidden></ul>${decided}</section>
<section data-part="parked" hidden><p class="sub">No se toca hasta que se diga.</p>${lines(today.parked)}</section>
<section data-part="done" hidden><p class="sub">${today.done.sub ? `${esc(today.done.sub)} ` : ''}Cada fila lleva a su caja de «Resueltos» en el Resumen, con la pantalla de antes y la de ahora.</p>${table}</section>
</main>`;
}

// «Tareas» va en pestañas, una parte cada vez: su clave (la del enlace, now.html#clave) y su rótulo.
export const NOW_PARTS = [['decide', 'Para decidir'], ['review', 'Por revisar'], ['in-progress', 'En marcha'], ['decided', 'Decidido'], ['parked', 'Aparcado'], ['done', 'Hecho']];

// La barra de arriba, con el apartado actual marcado y cuántas preguntas de hoy faltan por contestar.
function menu(current, today, report) {
  const research = isResearch(report);
  const ids = research ? (report.proposals ? [report.proposals.id] : []) : [...today.points, ...itemQuestions(report)].map((p) => p.id);
  const links = (research ? RESEARCH_SECTIONS : SECTIONS).map(([key, file, label]) => `<a href="${file}"${key === current ? ' aria-current="page"' : ''}>${esc(label)}`
    + (key === (research ? 'index' : 'now') ? `<span class="badge" data-unanswered title="Preguntas sin contestar"${ids.length ? '' : ' hidden'}>${ids.length}</span>` : '')
    + '</a>').join('');
  return `<nav class="menu" aria-label="Apartados" data-questions="${esc(ids.join(' '))}"><div class="wrap"><a class="brand" href="index.html" title="Ir a Inicio">TANDEM REPORTES</a>${links}</div></nav>`;
}

// Cada página lleva la huella de lo que enseña (`data-build`): con ella sabe si el servidor ya tiene otra.
export const BUILD_RE = /^<!DOCTYPE html>\n<html [^>]*data-build="([0-9a-f]+)"/;
function shell(...page) {
  const html = pageHtml(...page);
  return html.replace('data-build=""', `data-build="${createHash('sha256').update(html).digest('hex').slice(0, 16)}"`);
}

function pageHtml(key, title, body, loaded) {
  return `<!DOCTYPE html>
<html lang="es" data-page="${key}" data-build="">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="robots" content="noindex">
<link rel="icon" href="data:,">
<title>${esc(title)} · ${esc(loaded.report.title)}</title>
<style>${CSS}</style>
</head>
<body>
${menu(key, loaded.today, loaded.report)}
<p class="data-error" id="data-error" role="alert" hidden></p>
${body}
<dialog id="viewer" aria-label="Captura ampliada"><img alt=""><p></p></dialog>
<script>${JS}</script>
</body>
</html>
`;
}

// { 'index.html': html, ... } de un reporte SIN errores (loadReport).
export function renderSite(loaded) {
  if (loaded.errors.length) throw new Error('the report has errors: it is not rendered');
  if (isResearch(loaded.report)) {
    const { index, items } = researchPages(loaded);
    return { 'index.html': shell('index', 'Inicio', index, loaded), 'items.html': shell('items', 'Bibliografía', items, loaded) };
  }
  return {
    'index.html': shell('index', 'Inicio', homePage(loaded), loaded),
    'plan.html': shell('plan', loaded.today.plan.title, planPage(loaded), loaded),
    'now.html': shell('now', 'Tareas', nowPage(loaded), loaded),
    'items.html': shell('items', 'Resumen', itemsPage(loaded), loaded),
  };
}

// Escribe site/. Una página que no cambia no se toca: quien la tiene abierta no recarga por nada.
export function writeSite(dir, pages) {
  // Como el resto de los datos: sólo para quien los tiene (las páginas llevan lo contestado).
  const site = join(dir, 'site');
  mkdirSync(site, { recursive: true, mode: 0o700 });
  try { chmodSync(site, 0o700); } catch { /* no es nuestra: se deja */ }
  const written = [];
  for (const [name, html] of Object.entries(pages)) {
    const file = join(site, name);
    let old = null;
    try { old = readFileSync(file, 'utf8'); } catch { /* aún no existe */ }
    if (old === html) continue;
    const tmp = `${file}.tmp`;
    writeFileSync(tmp, html, { mode: 0o600 });
    renameSync(tmp, file);
    written.push(name);
  }
  return written;
}
