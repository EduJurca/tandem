// report-research-page.mjs — las dos páginas de una investigación: Inicio (resumen, preguntas con su respuesta
// y opciones) y Bibliografía. Cada cita es un número que abre su fuente: la frase y, si la hay, su captura.
// Todo lo que viene de los datos pasa por esc(): las frases son texto de webs ajenas.

import { existsSync } from 'node:fs';
import { join } from 'node:path';
import { MISSING, VERDICTS, closeState } from './report-close.mjs';
import { REVIEW_OPTIONS, STATUS_CHIP } from './report-model.mjs';
import { esc, questionForm, shot } from './report-render.mjs';
import { CONCLUSIONS, READS, SUMMARY_KEYS, captureName, certaintyLevel, checkedReferences, citesOf, hasAnswer, verdictId, verdictMark, verdictQuestion } from './report-research.mjs';

const CHIP = { pending: 'neutral', reserved: 'partial', disputed: 'missing', unanswered: 'neutral' };
const RESULT = { found: ['ok', 'La frase está en la página'], not_found: ['missing', 'La frase no aparece en la página'], unknown: ['partial', 'No se pudo comprobar'] };
const chip = (cls, text) => `<span class="rs-chip rs-${cls}">${esc(text)}</span>`;
const plural = (n, one, many) => `${n} ${n === 1 ? one : many}`;

// El número de cada fuente, por orden de aparición; detrás, las que nadie cita.
function numbers(report) {
  const order = new Set();
  for (const item of report.items) { citesOf(item.finding).forEach((id) => order.add(id)); (item.against || []).forEach((a) => a.ref && order.add(a.ref)); }
  report.references.forEach((r) => order.add(r.id));
  return new Map([...order].map((id, i) => [id, i + 1]));
}
const cite = (n, id) => `<button type="button" class="rs-cite" data-source="${esc(id)}" aria-label="Ver la fuente ${n.get(id)}">${n.get(id)}</button>`;

// Párrafos y listas («- », «1. »), con sus citas.
function rich(text, n) {
  const out = [];
  let list = null;
  const close = () => { if (list) out.push(`</${list}>`); list = null; };
  for (const line of String(text ?? '').split('\n').map((l) => l.trim()).filter(Boolean)) {
    const m = /^(?:(-)|\d+\.)\s+(.*)$/.exec(line);
    const kind = m ? (m[1] ? 'ul' : 'ol') : null;
    if (list !== kind) close();
    if (kind && !list) { out.push(`<${kind}>`); list = kind; }
    out.push(m ? `<li>${esc(m[2])}</li>` : `<p>${esc(line)}</p>`);
  }
  close();
  // El punto o la coma de detrás van pegados al número: si no, se quedan solos al empezar la línea siguiente.
  return out.join('').replace(/\s?\[@([^\]\s]+)\]([.,;:)]?)/g, (all, id, mark) => (n.has(id) ? ` <span class="rs-together">${cite(n, id)}${mark}</span>` : all));
}

const dateOf = (d) => { const p = d?.['date-parts']?.[0]; return Array.isArray(p) ? p.map((x) => String(x).padStart(2, '0')).reverse().join('/') : ''; };
const authorsOf = (ref) => (ref.author || []).map((a) => a.literal || [a.given, a.family].filter(Boolean).join(' ')).filter(Boolean).join(', ');

// Con la frase al final del enlace el navegador salta a ella y la marca, si la encuentra. De una larga, el principio y el final.
function linkTo(ref) {
  const phrase = (ref.custom.quote?.exact || '').split(/\[\s*(?:…|\.\.\.)\s*\]/)[0].trim();
  if (!phrase) return ref.URL;
  const words = phrase.split(/\s+/);
  const part = (list) => encodeURIComponent(list.join(' ')).replace(/-/g, '%2D');
  return `${ref.URL}${ref.URL.includes('#') ? '' : '#'}:~:text=${words.length > 12 ? `${part(words.slice(0, 5))},${part(words.slice(-5))}` : part(words)}`;
}

// Qué ha dicho quien miró si la fuente sostiene la respuesta. Con varias preguntas, de cuál se habla.
function judgements(ref, uses, judged) {
  return uses.map((item) => [item, judged(item, ref)]).filter(([, row]) => row)
    .map(([item, row]) => `<p><strong>${VERDICTS[row.verdict]}${uses.length > 1 ? ` a «${esc(item.title)}»` : ''}:</strong> ${esc(row.why)}${row.opened ? ' <span class="source">Se abrió la página.</span>' : ''}</p>`).join('');
}

function source(ref, dir, checked, n, tag, said) {
  const c = ref.custom;
  const q = c.quote;
  const row = checked.get(ref.id);
  const capture = c.capture || (existsSync(join(dir, captureName(ref))) ? captureName(ref) : null);
  const result = c.proof === 'quote' ? (row && RESULT[row.result]) || ['neutral', 'Frase sin comprobar'] : null;
  const meta = [c.proof === 'measure' ? 'Prueba propia' : authorsOf(ref), dateOf(ref.issued), READS[c.read], c.interested ? 'parte interesada' : '', ref.accessed ? `consultada el ${dateOf(ref.accessed)}` : ''].filter(Boolean).join(' · ');
  return `<${tag} class="rs-source-title"><span class="rs-n">${n.get(ref.id)}</span> ${esc(ref.title)}</${tag}><p class="source">${esc(meta)}</p>`
    + (result ? chip(...result) : '')
    + (q?.exact ? `<blockquote>${q.prefix ? `…${esc(q.prefix)}` : ''}<mark>${esc(q.exact)}</mark>${q.suffix ? `${esc(q.suffix)}…` : ''}</blockquote>` : '')
    + (row?.result === 'not_found' && row.similar?.text ? `<p><strong>En la página hay una parecida:</strong> «${esc(row.similar.text)}»</p>` : '')
    + (q?.where ? `<p class="source">Dónde: ${esc(q.where)}</p>` : '')
    + (c.how ? `<p><strong>Qué se hizo:</strong> ${esc(c.how)}</p>` : '') + (c.result ? `<p><strong>Qué salió:</strong> ${esc(c.result)}</p>` : '') + said
    + (ref.URL ? `<p><a href="${esc(linkTo(ref))}" target="_blank" rel="noopener noreferrer">Abrir la página</a>${q?.exact ? ' <span class="source">Si no marca la frase, búscala en ella.</span>' : ''}</p>` : '')
    + (capture ? shot(dir, capture, `Captura de ${ref.title}`) : '');
}

// De dónde sale la respuesta, contado por el programa y no por quien la escribe.
function howChecked(item, refs, checked, judged) {
  const used = citesOf(item.finding).map((id) => refs.get(id)).filter(Boolean);
  const count = (f) => used.filter(f).length;
  const quotes = used.filter((r) => r.custom.proof === 'quote');
  const found = quotes.filter((r) => checked.get(r.id)?.result === 'found').length;
  const said = used.map((r) => judged(item, r)?.verdict);
  const holds = said.filter((v) => v === 'holds').length;
  const partly = said.filter((v) => v === 'partly').length;
  return [plural(used.length, 'fuente', 'fuentes') + ':',
    [quotes.length && `${plural(quotes.length, 'frase citada', 'frases citadas')} (${found} ${found === 1 ? 'encontrada' : 'encontradas'} en su página)`,
      count((r) => r.custom.proof === 'data') && plural(count((r) => r.custom.proof === 'data'), 'dato', 'datos'),
      count((r) => r.custom.proof === 'measure') && plural(count((r) => r.custom.proof === 'measure'), 'prueba propia', 'pruebas propias')].filter(Boolean).join(', ')].join(' ')
    + (said.some(Boolean) ? `. ${[plural(holds, 'sostiene', 'sostienen') + ' la respuesta', partly && `${partly} solo en parte`].filter(Boolean).join(' y ')}` : '');
}

// El mismo formulario del visto bueno de «Tareas», dentro de la tarjeta: aquí ni se pliega ni se va al contestar.
function verdict(report, item) {
  const id = verdictId(item);
  return `<div class="to-review rs-verdict" id="box-${esc(id)}"><div class="top"><span class="answered" hidden></span><span class="changed-mark" hidden>Ha cambiado</span></div>`
    + `<form class="verdict" data-id="${esc(id)}" data-asked="${esc(verdictQuestion(item.title))}" data-mark="${verdictMark(report, item)}" autocomplete="off"><p class="verdict-ask">¿Te vale esta respuesta?</p>`
    + `<div class="verdict-row"><button type="button" class="yes" data-option="1">${REVIEW_OPTIONS[0]}</button><button type="button" class="no" data-option="2">${REVIEW_OPTIONS[1]}</button>`
    + '<button type="button" class="remove" hidden>Quitar la respuesta</button><span class="q-state" role="status"></span></div>'
    + '<div class="why" hidden><label><span>Qué hay que cambiar</span><textarea rows="2" maxlength="4000"></textarea></label><button type="submit">Enviar</button></div></form></div>';
}

function question(report, item, n, refs, checked, judged) {
  const level = certaintyLevel(item.certainty);
  const conclusion = item.conclusion || 'pending';
  const against = item.against || [];
  const unverified = item.unverified || [];
  return `<article class="rs-card" id="${esc(item.id)}"><div class="rs-chips">${hasAnswer(item) ? `<span class="rs-chip rs-partial" data-your-review="${esc(verdictId(item))}">Falta tu visto bueno</span>` : ''}${CONCLUSIONS[conclusion] ? chip(CHIP[conclusion], CONCLUSIONS[conclusion]) : ''}${level ? chip('neutral', `Certeza ${level}`) : ''}${Object.hasOwn(STATUS_CHIP, item.status) ? chip('neutral', STATUS_CHIP[item.status]) : ''}</div>`
    + `<h3>${esc(item.title)}</h3>${item.finding ? rich(item.finding, n) : '<p class="sub">Todavía no tiene respuesta.</p>'}`
    + (item.finding ? `<p class="source">${esc(howChecked(item, refs, checked, judged))}</p>` : '')
    + (against.length ? `<div class="rs-against"><h4>Lo que va en contra</h4>${against.map((a) => `<div>${rich(a.ref ? `${a.says} [@${a.ref}]` : a.says, n)}${a.explained ? `<p><strong>Por qué no cambia la respuesta:</strong> ${esc(a.explained)}</p>` : '<p><strong>Sin explicar.</strong></p>'}</div>`).join('')}</div>` : '')
    + `<details><summary>Qué falta por comprobar y por qué esa certeza</summary>`
    + (unverified.length ? `<p><strong>Sin comprobar:</strong></p><ul>${unverified.map((u) => `<li>${esc(u)}</li>`).join('')}</ul>` : '<p>Nada apuntado como sin comprobar.</p>')
    + (item.searched_against ? `<p><strong>Qué se buscó en contra:</strong> ${esc(item.searched_against)}</p>` : '')
    + (item.known ? `<p><strong>Lo que se sabía antes:</strong> ${esc(item.known)}</p>` : '')
    + (item.certainty?.why ? `<p><strong>Por qué${level ? ` es ${level}` : ''}:</strong> ${esc(item.certainty.why)}</p>` : '') + `</details>${hasAnswer(item) ? verdict(report, item) : ''}</article>`;
}

function options(p, titles, dir) {
  return `<h2>${esc(p.text)}</h2><div class="rs-options">${p.options.map((o, i) => `<section class="rs-card"><h3>${i + 1}. ${esc(o.title)}${i ? '' : ` ${chip('decide', 'Recomendada')}`}</h3>`
    + `<dl><div><dt>Ganas</dt><dd>${esc(o.gain)}</dd></div><div><dt>Cuesta</dt><dd>${esc(o.cost)}</dd></div><div><dt>Riesgo</dt><dd>${esc(o.risk)}</dd></div></dl>`
    + (o.items?.length ? `<p class="source">Se apoya en: ${o.items.map((id) => `<a href="#${esc(id)}">${esc(titles.get(id))}</a>`).join(' · ')}</p>` : '') + '</section>').join('')}</div>`
    + (p.change_mind ? `<p><strong>Qué haría cambiar de opinión:</strong> ${esc(p.change_mind)}</p>` : '')
    + `<article class="point rs-decision" id="${esc(p.id)}"><span class="answered" hidden>Contestado</span>${questionForm(p.id, { text: p.text, options: p.options.map((o) => o.title) }, dir)}</article>`;
}

// Si está cerrada y, si no, qué falta: cada cosa contada, con sus preguntas o sus fuentes para ir a ella.
const FEW = 10;
const day = (at) => String(at).slice(0, 10).split('-').reverse().join('/');
function closing({ state, at, missing }, titles, n) {
  if (state === 'closed') return `<p class="rs-state">${chip('ok', 'Cerrada')} el ${esc(day(at))}, sin nada a medias.</p>`;
  const head = state === 'changed' ? `${chip('partial', 'Ha cambiado')} desde que se cerró, el ${esc(day(at))}.` : chip('neutral', 'Sin cerrar');
  const kinds = [...new Set(missing.map((m) => m.kind))];
  if (!kinds.length) return `<p class="rs-state">${head} No falta nada para cerrarla.</p>`;
  const line = (kind) => {
    const list = missing.filter((m) => m.kind === kind);
    const [one, many] = MISSING[kind].es;
    const ids = [...new Set(list.map((m) => m.ref || m.item).filter(Boolean))];
    const go = !list[0].item || ids.length > FEW ? '' : list[0].ref ? `: ${ids.map((id) => cite(n, id)).join(' ')}` : `: ${ids.map((id) => `<a href="#${esc(id)}">${esc(titles.get(id))}</a>`).join(' · ')}`;
    return `${many ? plural(ids.length, one, many) : one}${go}`;
  };
  if (kinds.length === 1) return `<p class="rs-state">${head} Antes de cerrarla: ${line(kinds[0])}.</p>`;
  return `<details class="rs-state"><summary>${head} Faltan ${kinds.length} cosas para cerrarla</summary><ul>${kinds.map((k) => `<li>${line(k)}</li>`).join('')}</ul></details>`;
}

// { index, items }: el cuerpo de cada página.
export function researchPages({ dir, report }) {
  const n = numbers(report);
  const refs = new Map(report.references.map((r) => [r.id, r]));
  const checked = checkedReferences(dir, report);
  const state = closeState(dir, report);
  const titles = new Map(report.items.map((it) => [it.id, it.title]));
  const usesOf = (ref) => report.items.filter((it) => citesOf(it.finding).includes(ref.id) || (it.against || []).some((a) => a.ref === ref.id));
  const show = (r, tag) => source(r, dir, checked, n, tag, judgements(r, usesOf(r), state.judged));
  const inOrder = [...n.keys()].map((id) => refs.get(id)).filter(Boolean);
  const summary = Object.entries(SUMMARY_KEYS).filter(([k]) => report.summary?.[k]).map(([k, label]) => `<div><dt>${label}</dt><dd>${esc(report.summary[k])}</dd></div>`).join('');
  const toReview = report.items.filter(hasAnswer).map(verdictId);
  const groups = report.groups.map((g) => [g, report.items.filter((it) => it.group === g)]).filter(([, list]) => list.length);
  return {
    index: `<main class="wrap rs"><header class="page-head"><h1>${esc(report.title)}</h1>${report.intro ? `<p class="lead">${esc(report.intro)}</p>` : ''}</header>`
      + (summary ? `<dl class="rs-summary">${summary}</dl>` : '')
      + closing(state, titles, n)
      + (inOrder.length ? '<p class="sub">Pulsa un número azul para ver su fuente.</p>' : '')
      + (toReview.length ? `<p class="sub">Respuestas por revisar: <strong data-reviews="${esc(toReview.join(' '))}">${toReview.length}</strong> <a data-next-review="${esc(toReview.join(' '))}" href="#box-${esc(toReview[0])}">Ir a la que falta</a></p>` : '')
      + groups.map(([g, list]) => `<h2>${esc(g)}</h2>${list.map((it) => question(report, it, n, refs, checked, state.judged)).join('')}`).join('')
      + (report.proposals ? options(report.proposals, titles, dir) : '')
      + inOrder.map((r) => `<dialog class="rs-dialog" id="source-${esc(r.id)}" aria-label="${esc(`Fuente ${n.get(r.id)}`)}"><form method="dialog"><button class="rs-close" aria-label="Cerrar">×</button></form>${show(r, 'h3')}</dialog>`).join('') + '</main>',
    items: `<main class="wrap rs"><header class="page-head"><h1>Bibliografía</h1><p class="lead">${plural(inOrder.length, 'fuente', 'fuentes')}, en el orden en que se citan.</p></header>`
      + inOrder.map((r) => `<article class="rs-card" id="ref-${esc(r.id)}">${show(r, 'h2')}</article>`).join('') + '</main>',
  };
}
