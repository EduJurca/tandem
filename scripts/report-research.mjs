// report-research.mjs — un reporte de investigación (`"type": "research"`): qué datos lleva y qué se exige.
// Cada punto es una pregunta con su respuesta, y cada frase de la respuesta lleva al lado su fuente: [@clave].
// Lo pinta report-research-page.mjs. No sale a internet: de los enlaces sólo lee lo que dejó `tandem-report refs`.

import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';

// `answered` no lleva etiqueta: cualquier «contestada» o «con respuesta» se lee como que ya contestó la persona.
export const CONCLUSIONS = { pending: 'Sin investigar', answered: '', reserved: 'Con reservas', disputed: 'En disputa', unanswered: 'Sin respuesta' };
export const PROOFS = ['quote', 'data', 'measure'];
export const READS = { whole: 'leída entera', part: 'leída en parte', abstract: 'leído solo el resumen' };
export const SUMMARY_KEYS = { asks: 'La pregunta', finding: 'Lo que sale', unverified: 'Sin comprobar', proposal: 'Propuesta', your_turn: 'Te toca' };
const CERTAINTY_KEYS = ['answers_it', 'against_open', 'read_and_holds', 'only_interested_or_old', 'independent_or_origin'];
const OPTION_KEYS = ['title', 'gain', 'cost', 'risk'];
export const MAX_SUMMARY_WORDS = 120;
export const ANSWERED = ['answered', 'reserved', 'disputed'];
export const REF_ID_RE = /^[A-Za-z0-9][A-Za-z0-9._-]{0,99}$/;  // da nombre a un fichero de sources/
const ITEM_ID_RE = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;
const CITE_RE = /\[@([^\]\s]+)\]/g;

const isStr = (v) => typeof v === 'string' && v.trim() !== '';
const isObj = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);
const listOf = (v) => (Array.isArray(v) ? v : []);
export const isResearch = (report) => isObj(report) && report.type === 'research';
export const citesOf = (text) => [...new Set([...String(text ?? '').matchAll(CITE_RE)].map((m) => m[1]))];

export const summaryWords = (summary) => Object.values(isObj(summary) ? summary : {}).join(' ').split(/\s+/).filter(Boolean).length;

// La huella de lo que comprueba `refs`: si cambian el enlace o la frase, ese resultado deja de valer.
export const quoteMark = (ref) => {
  const q = isObj(ref.custom?.quote) ? ref.custom.quote : {};
  return createHash('sha256').update(JSON.stringify([ref.URL ?? null, q.exact ?? null, q.prefix ?? null, q.suffix ?? null])).digest('hex').slice(0, 16);
};

// La captura que deja `tandem-report captures`. Lleva la huella: con otra frase u otro enlace es otra.
export const captureName = (ref) => `captures/${ref.id}.${quoteMark(ref)}.png`;

// El nivel sale de cinco preguntas de sí o no, en este orden; nadie lo escribe a mano. null: falta alguna.
export function certaintyLevel(c) {
  if (!isObj(c) || CERTAINTY_KEYS.some((k) => typeof c[k] !== 'boolean')) return null;
  if (!c.answers_it || c.against_open) return 'baja';
  if (!c.read_and_holds || c.only_interested_or_old) return 'media';
  return c.independent_or_origin ? 'alta' : 'media';
}

// Lo que se contesta en la página: el visto bueno de cada respuesta y la decisión final. «Está bien» acepta la
// conclusión y nada más. Lleva la huella de lo que se tenía delante: si después cambia la respuesta, su certeza,
// lo que va en contra o una fuente suya, hay que mirarla otra vez.
export const verdictId = (item) => `rev-${item.id}`;
export const verdictQuestion = (title) => `¿Te vale la respuesta a «${title}»?`;
export const hasAnswer = (item) => isStr(item.finding) && item.conclusion !== undefined && item.conclusion !== 'pending';
export function verdictMark(report, item) {
  const against = listOf(item.against);
  const ids = new Set([...citesOf(item.finding), ...against.map((a) => a?.ref)]);
  const sources = listOf(report.references).filter((r) => isObj(r) && ids.has(r.id)).map((r) => [r.id, quoteMark(r), r.custom?.how ?? null, r.custom?.result ?? null]);
  return createHash('sha256').update(JSON.stringify([item.title, item.conclusion, item.finding, item.certainty ?? null, against, item.unverified ?? null, sources])).digest('hex').slice(0, 16);
}
// Se lee al guardar, sin exigir que el reporte entero valide.
export function researchQuestions(report, reviewOptions) {
  const out = new Map();
  for (const item of listOf(report.items)) {
    if (isObj(item) && isStr(item.id) && isStr(item.title) && hasAnswer(item)) out.set(verdictId(item), { text: verdictQuestion(item.title), options: reviewOptions, mark: verdictMark(report, item) });
  }
  const p = report.proposals;
  if (isObj(p) && isStr(p.id) && isStr(p.text) && listOf(p.options).length && p.options.every((o) => isStr(o?.title))) out.set(p.id, { text: p.text, options: p.options.map((o) => o.title) });
  return out;
}

// id → lo que salió al comprobarla, sólo si la frase y el enlace siguen siendo los mismos.
export function checkedReferences(dir, report) {
  let rows;
  try { rows = JSON.parse(readFileSync(join(dir, 'refs-check.json'), 'utf8')).references; } catch { return new Map(); }
  return new Map(report.references.filter((r) => isObj(rows) && Object.hasOwn(rows, r.id) && rows[r.id]?.mark === quoteMark(r)).map((r) => [r.id, rows[r.id]]));
}

export function validateResearch(report, issues, { checkImage, unknownKeys, statuses }) {
  const need = (cond, where, text) => { if (!cond) issues.err(where, text); };
  const text = (obj, keys, where) => { for (const k of keys) need(obj[k] === undefined || typeof obj[k] === 'string', where, `${k} must be text`); };
  unknownKeys(report, ['type', 'title', 'intro', 'project', 'groups', 'summary', 'references', 'items', 'proposals'], 'report.json', issues);
  need(isStr(report.title), 'report.json', 'title is required');
  text(report, ['intro'], 'report.json');

  if (report.summary !== undefined) {
    if (!isObj(report.summary)) issues.err('summary', 'must be an object');
    else {
      unknownKeys(report.summary, Object.keys(SUMMARY_KEYS), 'summary', issues);
      text(report.summary, Object.keys(SUMMARY_KEYS), 'summary');
      const words = summaryWords(report.summary);
      if (words > MAX_SUMMARY_WORDS) issues.warn('summary', `it has ${words} words, over ${MAX_SUMMARY_WORDS}`);
    }
  }

  need(report.references === undefined || Array.isArray(report.references), 'report.json', 'references must be a list');
  const refs = new Set();
  listOf(report.references).forEach((ref, i) => {
    const w = `references[${i}]`;
    if (!isObj(ref) || !isStr(ref.id) || !REF_ID_RE.test(ref.id)) { issues.err(w, 'id is required: letters, digits, ".", "_" and "-"'); return; }
    need(![...refs].some((id) => id.toLowerCase() === ref.id.toLowerCase()), w, `the id "${ref.id}" is repeated`);
    refs.add(ref.id);
    const where = `reference ${ref.id}`;
    need(isStr(ref.title), where, 'title is required');
    let url = null;
    if (ref.URL !== undefined) { try { url = new URL(ref.URL); } catch { /* lo dice la línea de abajo */ } need(url && /^https?:$/.test(url.protocol), where, 'URL must be an http or https address'); }
    need(ref.author === undefined || (Array.isArray(ref.author) && ref.author.every(isObj)), where, 'author must be a list of { "literal": "…" }');
    const c = ref.custom;
    if (!isObj(c)) { issues.err(where, 'custom is required, with its "proof"'); return; }
    need(PROOFS.includes(c.proof), where, `proof must be one of: ${PROOFS.join(', ')}`);
    need(c.read === undefined || Object.hasOwn(READS, c.read), where, `read must be one of: ${Object.keys(READS).join(', ')}`);
    text(c, ['how', 'result', 'control'], where);
    need(c.quote === undefined || (isObj(c.quote) && ['exact', 'prefix', 'suffix', 'where'].every((k) => c.quote[k] === undefined || typeof c.quote[k] === 'string')), where, 'quote must be { "exact": "…", "prefix", "suffix", "where" }');
    if (c.capture !== undefined) checkImage(c.capture, where);
    if (c.proof === 'quote' && !isStr(c.quote?.exact)) issues.warn(where, 'it says "quote" but brings no phrase');
    if (url && !isObj(ref.accessed)) issues.warn(where, 'the date it was read (accessed) is missing');
  });

  const groups = listOf(report.groups);
  need(groups.length > 0 && groups.every(isStr) && new Set(groups).size === groups.length, 'report.json', 'groups: a list of names, none repeated');
  if (!Array.isArray(report.items) || !report.items.length) { issues.err('report.json', 'items: a report has at least one question'); return; }
  const cited = new Set();
  const known = (id, where) => { cited.add(id); need(refs.has(id), where, `[@${id}] is not one of the references`); };
  const seen = new Set();
  report.items.forEach((item, i) => {
    if (!isObj(item) || !isStr(item.id) || !ITEM_ID_RE.test(item.id)) { issues.err(`items[${i}]`, 'id is required: lowercase letters, digits and hyphens'); return; }
    const w = item.id;
    need(!seen.has(item.id), w, 'the id is repeated');
    seen.add(item.id);
    unknownKeys(item, ['id', 'group', 'title', 'status', 'conclusion', 'known', 'finding', 'certainty', 'against', 'searched_against', 'unverified'], w, issues);
    need(isStr(item.title), w, 'title is required: the question');
    need(groups.includes(item.group), w, `group: "${item.group}" is not in "groups"`);
    need(item.conclusion === undefined || Object.hasOwn(CONCLUSIONS, item.conclusion), w, `conclusion must be one of: ${Object.keys(CONCLUSIONS).join(', ')}`);
    need(item.status === undefined || statuses.includes(item.status), w, `status must be one of: ${statuses.join(', ')}`);
    text(item, ['known', 'finding', 'searched_against'], w);
    need(item.unverified === undefined || (Array.isArray(item.unverified) && item.unverified.every(isStr)), w, 'unverified must be a list of texts');
    need(item.certainty === undefined || isObj(item.certainty), w, 'certainty must be an object');
    citesOf(item.finding).forEach((id) => known(id, w));
    need(item.against === undefined || Array.isArray(item.against), w, 'against must be a list');
    listOf(item.against).forEach((a, n) => {
      if (!isObj(a) || !isStr(a.says)) { issues.err(`${w}.against[${n}]`, 'says is required'); return; }
      text(a, ['explained'], `${w}.against[${n}]`);
      if (a.ref !== undefined) known(a.ref, `${w}.against[${n}]`);
      if (!isStr(a.explained) && item.conclusion !== 'disputed') issues.warn(w, 'something against it is not explained, and the conclusion is not "disputed"');
    });
    if (ANSWERED.includes(item.conclusion)) {
      need(isStr(item.finding), w, `it says "${item.conclusion}" but has no finding`);
      if (!citesOf(item.finding).length) issues.warn(w, 'the answer cites no source');
      if (!certaintyLevel(item.certainty) || !isStr(item.certainty?.why)) issues.warn(w, 'certainty: the five questions and "why" are not complete');
      if (!isStr(item.searched_against)) issues.warn(w, 'searched_against is missing: what was looked for against the answer');
    }
  });
  for (const id of refs) if (!cited.has(id)) issues.warn(`reference ${id}`, 'no answer cites it');

  const p = report.proposals;
  if (p === undefined) return;
  if (!isObj(p) || !isStr(p.text)) { issues.err('proposals', 'text is required: what is to be decided'); return; }
  need(isStr(p.id) && ITEM_ID_RE.test(p.id) && !p.id.startsWith('rev-') && !seen.has(p.id), 'proposals', 'id is required: lowercase letters, digits and hyphens, not that of a question');
  text(p, ['change_mind'], 'proposals');
  need(new Set(listOf(p.options).map((o) => o?.title)).size === listOf(p.options).length, 'proposals', 'options: two have the same title');
  need(Array.isArray(p.options) && p.options.length >= 2 && p.options.length <= 4, 'proposals', 'options: from two to four');
  listOf(p.options).forEach((o, i) => {
    const w = `proposals.options[${i}]`;
    if (!isObj(o)) { issues.err(w, 'must be an object'); return; }
    for (const k of OPTION_KEYS) need(isStr(o[k]), w, `${k} is required`);
    need(o.items === undefined || (Array.isArray(o.items) && o.items.every((id) => seen.has(id))), w, 'items: the ids of the questions it rests on');
  });
}
