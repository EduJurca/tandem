// report-close.mjs — cerrar una investigación: `tandem-report judge` apunta si cada fuente sostiene la respuesta
// y `tandem-report close` no deja cerrar mientras quede algo a medias. Las páginas no se paran por esto: enseñan
// arriba qué falta.
//
// Todo va en close.json, aparte de refs-check.json, que `refs` escribe entero cada vez. Lo pueden cambiar varios
// agentes a la vez: por turnos, y si el fichero está roto no se pisa.
//
//   { judgements: { "<pregunta>": { "<fuente>": { verdict, opened, why, date, mark } } }, closed?: { at, mark } }

import { createHash } from 'node:crypto';
import { existsSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { LockError, withFileLock } from './file-lock.mjs';
import { localIso } from './report-messages.mjs';
import { ANSWERED, MAX_SUMMARY_WORDS, certaintyLevel, checkedReferences, citesOf, quoteMark, summaryWords } from './report-research.mjs';

export const VERDICTS = { holds: 'Sostiene la respuesta', partly: 'La sostiene solo en parte', no: 'No la sostiene' };
const NOTE = 'Whether each source holds the answer that cites it (`tandem-report judge`), and when the report was closed (`tandem-report close`).';
const MAX_WHY = 1000;

// Lo que impide cerrar. `en` lo dice el comando, uno a uno; `es`, la página, contado: [uno, varios].
export const MISSING = {
  summary: { en: 'the summary is missing, or some of its lines are', es: ['Falta el resumen, o alguna de sus líneas'] },
  long: { en: `the summary is over ${MAX_SUMMARY_WORDS} words`, es: [`El resumen pasa de ${MAX_SUMMARY_WORDS} palabras`] },
  pending: { en: 'the question has no answer yet (or defer it: "status": "deferred")', es: ['pregunta sin investigar', 'preguntas sin investigar'] },
  uncited: { en: 'the answer cites no source', es: ['respuesta sin ninguna fuente', 'respuestas sin ninguna fuente'] },
  certainty: { en: 'certainty: the five questions and "why" are not complete', es: ['respuesta con la certeza a medias', 'respuestas con la certeza a medias'] },
  against: { en: 'something against it is not explained, and the conclusion is not "disputed"', es: ['respuesta con algo en contra sin explicar', 'respuestas con algo en contra sin explicar'] },
  unsaid: { en: 'searched_against or unverified is missing (unverified can be an empty list, but has to be there)', es: ['respuesta que no dice qué se buscó en contra o qué falta por comprobar', 'respuestas que no dicen qué se buscó en contra o qué falta por comprobar'] },
  partly: { en: 'a source holds it only in part: read_and_holds has to be false', es: ['respuesta con más certeza de la que da una de sus fuentes', 'respuestas con más certeza de la que da una de sus fuentes'] },
  phrase: { en: 'it says "quote" but brings no phrase', es: ['cita sin su frase', 'citas sin su frase'] },
  accessed: { en: 'the date it was read (accessed) is missing', es: ['fuente sin la fecha en que se consultó', 'fuentes sin la fecha en que se consultaron'] },
  unchecked: { en: 'its phrase has not been looked for: run `tandem-report refs`', es: ['frase sin buscar en su página', 'frases sin buscar en su página'] },
  unopened: { en: 'refs could not confirm its phrase: someone has to open the page and say so with `judge … --opened`', es: ['frase que el programa no ha podido confirmar y nadie ha mirado a mano', 'frases que el programa no ha podido confirmar y nadie ha mirado a mano'] },
  unjudged: { en: 'nobody has said whether it holds the answer: `tandem-report judge`', es: ['fuente sin mirar si sostiene la respuesta', 'fuentes sin mirar si sostienen la respuesta'] },
  no: { en: 'it does not hold the answer that cites it', es: ['fuente que no sostiene la respuesta', 'fuentes que no sostienen la respuesta'] },
};

const isStr = (v) => typeof v === 'string' && v.trim() !== '';
const isObj = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);
const hash = (v) => createHash('sha256').update(JSON.stringify(v)).digest('hex').slice(0, 16);
const own = (obj, key) => (isObj(obj) && Object.hasOwn(obj, key) ? obj[key] : undefined);

function read(dir) {
  const file = join(dir, 'close.json');
  if (!existsSync(file)) return { judgements: {} };
  let data;
  try { data = JSON.parse(readFileSync(file, 'utf8')); } catch { data = null; }
  if (!isObj(data) || !isObj(data.judgements)) throw new Error('close.json cannot be read. It has not been touched: fix it or move it away');
  return data;
}
// La página no se para por un fichero roto: es como si no se hubiera mirado nada.
const readOrNothing = (dir) => { try { return read(dir); } catch { return { judgements: {} }; } };

function change(dir, edit) {
  const file = join(dir, 'close.json');
  try {
    return withFileLock(file, (check) => {
      const data = read(dir);
      const result = edit(data);
      const tmp = `${file}.${process.pid}.tmp`;
      writeFileSync(tmp, `${JSON.stringify({ note: NOTE, judgements: data.judgements, ...(data.closed ? { closed: data.closed } : {}) }, null, 1)}\n`, { mode: 0o600 });
      try { check(); } catch (e) { rmSync(tmp, { force: true }); throw e; }
      renameSync(tmp, file);
      return result;
    });
  } catch (e) {
    if (e instanceof LockError) throw new Error('another program is using close.json and nothing has been saved. Try again; if it goes on, remove close.json.lock and close.json.lock.break from the report\'s folder');
    throw e;
  }
}

const sourcesOf = (item) => [...new Set([...citesOf(item.finding), ...(item.against || []).map((a) => a.ref).filter(Boolean)])];

// Lo que se afirma con una fuente: los párrafos que la citan. Un punto de una lista va con la línea que la presenta
// («Dónde falla:»), que puede darle la vuelta. Y lo que se dice de ella en contra.
function claimsOf(item, refId) {
  const out = [];
  let intro = null;
  for (const line of String(item.finding ?? '').split('\n').map((l) => l.trim()).filter(Boolean)) {
    const inList = /^(?:-|\d+\.)\s/.test(line);
    if (!inList) intro = line;
    if (citesOf(line).includes(refId)) out.push(inList && intro ? `${intro}\n${line}` : line);
  }
  return [...out, ...(item.against || []).filter((a) => a.ref === refId).map((a) => a.says)];
}

// Un juicio vale para la afirmación y la frase que se tenían delante. Si cambia una de las dos hay que repetirlo; si
// cambia otra parte de la respuesta, no: corregir una frase no obliga a mirar otra vez todas las fuentes.
const judgementMark = (item, ref) => hash([quoteMark(ref), ref.custom.how ?? null, ref.custom.result ?? null, item.title, claimsOf(item, ref.id)]);
function judgementOf(saved, item, ref) {
  const row = own(own(saved.judgements, item.id), ref.id);
  return isObj(row) && Object.hasOwn(VERDICTS, row.verdict) && row.mark === judgementMark(item, ref) ? row : null;
}

export function judge(dir, report, itemId, refId, verdict, { opened = false, why } = {}) {
  const item = report.items.find((it) => it.id === itemId);
  if (!item) throw new Error(`"${itemId}" is not a question of this report`);
  if (!sourcesOf(item).includes(refId)) throw new Error(`${itemId} does not cite [@${refId}]`);
  if (!Object.hasOwn(VERDICTS, verdict)) throw new Error(`say one of: ${Object.keys(VERDICTS).join(', ')}`);
  if (!isStr(why) || why.length > MAX_WHY) throw new Error(`--why is required: a text of up to ${MAX_WHY} characters`);
  const row = { verdict, opened: opened === true, why: why.trim(), date: localIso(), mark: judgementMark(item, report.references.find((r) => r.id === refId)) };
  return change(dir, (data) => {
    data.judgements[itemId] = { ...own(data.judgements, itemId), [refId]: row };
    return row;
  });
}

// [{ kind, item?, ref? }]: qué falta para poder cerrar, en el orden en que se lee el reporte.
function missingFor(dir, report, saved) {
  const out = [];
  const checked = checkedReferences(dir, report);
  const refs = new Map(report.references.map((r) => [r.id, r]));
  const lines = ['asks', 'finding', 'unverified', ...(report.proposals ? ['proposal', 'your_turn'] : [])];
  if (!lines.every((k) => isStr(report.summary?.[k]))) out.push({ kind: 'summary' });
  if (summaryWords(report.summary) > MAX_SUMMARY_WORDS) out.push({ kind: 'long' });
  const seen = new Set();
  for (const item of report.items) {
    const add = (kind, ref) => out.push({ kind, item: item.id, ...(ref ? { ref } : {}) });
    const conclusion = item.conclusion || 'pending';
    if (conclusion === 'pending') { if (item.status !== 'deferred') add('pending'); continue; }
    const answered = ANSWERED.includes(conclusion);
    const cited = citesOf(item.finding);
    if (answered) {
      if (!cited.length) add('uncited');
      if (!certaintyLevel(item.certainty) || !isStr(item.certainty?.why)) add('certainty');
    }
    if (conclusion !== 'disputed' && (item.against || []).some((a) => !isStr(a.explained))) add('against');
    if (!Array.isArray(item.unverified) || (answered && !isStr(item.searched_against))) add('unsaid');
    let partly = false;
    for (const id of sourcesOf(item)) {
      const ref = refs.get(id);
      const row = judgementOf(saved, item, ref);
      const result = checked.get(id)?.result;
      if (!seen.has(id)) {
        seen.add(id);
        if (ref.custom.proof === 'quote' && !isStr(ref.custom.quote?.exact)) add('phrase', id);
        else if (ref.custom.proof === 'quote' && !result) add('unchecked', id);
        if (ref.URL && !isObj(ref.accessed)) add('accessed', id);
      }
      if (['not_found', 'unknown'].includes(result) && !row?.opened) add('unopened', id);
      else if (cited.includes(id) && !row) add('unjudged', id);
      if (cited.includes(id) && row?.verdict === 'no') add('no', id);
      if (cited.includes(id) && row?.verdict === 'partly') partly = true;
    }
    if (partly && item.certainty?.read_and_holds === true) add('partly');
  }
  return out;
}

// Lo que falta por juzgar, para dárselo a otro agente: la afirmación y el pasaje, sin lo que se espera.
export function toJudge(dir, report) {
  const checked = checkedReferences(dir, report);
  return missingFor(dir, report, readOrNothing(dir)).filter((m) => m.kind === 'unjudged' || m.kind === 'unopened').map((m) => {
    const item = report.items.find((it) => it.id === m.item);
    const { title, URL: url, custom: c } = report.references.find((r) => r.id === m.ref);
    const row = checked.get(m.ref);
    return { question: m.item, question_text: item.title, reference: m.ref, claim: claimsOf(item, m.ref), source: title, ...(url ? { url } : {}), proof: c.proof,
      ...(c.quote ? { passage: c.quote } : {}), ...(c.how ? { how: c.how } : {}), ...(c.result ? { result: c.result } : {}),
      ...(row?.source ? { page_text: join(dir, row.source) } : {}), ...(m.kind === 'unopened' ? { refs: row.result, open_the_page: true } : {}) };
  });
}

// { state: 'open' | 'closed' | 'changed', at?, missing, judged(item, ref) }
export function closeState(dir, report) {
  const saved = readOrNothing(dir);
  const missing = missingFor(dir, report, saved);
  const judged = (item, ref) => judgementOf(saved, item, ref);
  if (!isStr(saved.closed?.at)) return { state: 'open', missing, judged };
  return { state: saved.closed.mark === hash(report) && !missing.length ? 'closed' : 'changed', at: saved.closed.at, missing, judged };
}

// Cierra si no falta nada. Volver a cerrar lo que no ha cambiado no toca la fecha.
export function close(dir, report) {
  read(dir);  // roto: que se diga, en vez de contar todo como sin mirar
  const now = closeState(dir, report);
  if (now.missing.length || now.state === 'closed') return now;
  const closed = { at: localIso(), mark: hash(report) };
  change(dir, (data) => { data.closed = closed; });
  return { ...now, state: 'closed', at: closed.at, justNow: true };
}
