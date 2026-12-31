// report-model.mjs — qué ES un reporte: se lee de disco, se valida y se le ponen los valores por defecto.
//
// Un reporte es una carpeta (por defecto <data dir>/reports/<nombre>, 0700 como el resto de los datos):
//   report.json   los puntos. Todos siguen el mismo patrón: la TAREA (qué se pide, con las palabras
//                 de quien lo pide), su CAPTURA relacionada (la pantalla de la que habla) y, cuando
//                 se pudo leer el código, la VERIFICACIÓN contra él (qué se leyó y qué se encontró).
//   today.json    opcional: lo que se trata hoy (bloqueo, plan, puntos para decidir...).
//   captures/     captures/<id>.png es cómo está hoy el punto; el resto se nombra en los datos.
//   answers.json  lo escribe el servidor cuando la persona contesta una pregunta en la página.
//   site/         las páginas generadas.
//
// Las reglas de validate() son los requisitos mínimos de un reporte: si cambian, cambia la skill.

import { createHash } from 'node:crypto';
import { existsSync, readFileSync, readdirSync, statSync } from 'node:fs';
import { basename, isAbsolute, join, resolve, sep } from 'node:path';
import { dataDir } from './paths.mjs';
import { localIso } from './report-messages.mjs';
import { isResearch, researchQuestions, validateResearch } from './report-research.mjs';

// kind = qué concluyó la verificación contra el código (o que no la hubo).
export const KINDS = {
  missing: 'Falta',
  partial: 'A medias',
  claimed: 'Se da por hecho',
  decide: 'Hay que decidir',
  unchecked: 'Sin verificar',
};
// Estos tres afirman algo sobre el código: exigen decir qué se leyó (check.files).
export const CHECKED_KINDS = ['missing', 'partial', 'claimed'];
export const STATUSES = { open: 'Abiertas', closed: 'Cerradas o a la espera', deferred: 'Aplazadas', other: 'Las lleva otro' };
export const STATUS_CHIP = { closed: 'Cerrada', deferred: 'Aplazada', other: 'La lleva otro' };
export const STEP_STATES = { done: 'Hecho', doing: 'En marcha', todo: 'Pendiente' };

// Las pestañas de «Tareas» se abren por su nombre en la dirección: un punto no puede llamarse igual.
export const NOW_PART_KEYS = ['decide', 'review', 'in-progress', 'decided', 'parked', 'done'];
// Lo terminado espera el visto bueno de la persona. Su respuesta se guarda como otra más, con este id.
export const REVIEW_OPTIONS = ['Está bien', 'Hay que cambiar algo'];
export const reviewId = (r) => r.id || `rev-${r.item}`;
export const reviewQuestion = (title) => `¿Está bien cómo quedó «${title}»?`;
export const ID_RE = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;
export const IMAGE_RE = /\.(png|jpe?g|webp|gif)$/i;
const SAFE_PATH_RE = /^captures\/[A-Za-z0-9._/-]+$/;
const LOCAL_ISO_RE = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(:\d{2})?$/;
const TODAY_SHOT_EXTS = ['png', 'jpg', 'jpeg', 'webp'];

const isStr = (v) => typeof v === 'string' && v.trim() !== '';
const isObj = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);
const isStrList = (v) => Array.isArray(v) && v.every(isStr);
// Un trozo de la fuente, en su orden: texto (la petición), { text, reply: true } (lo que contestó el
// equipo) o { image } (una captura que venía ahí, entre los párrafos).
const isQuoteLine = (v) => isStr(v) || (isObj(v) && (
  (isStr(v.text) && v.image === undefined && (v.reply === undefined || typeof v.reply === 'boolean'))
  || (isStr(v.image) && v.text === undefined && v.reply === undefined)));

// Las capturas que traía la tarea en la fuente: las que van entre los párrafos y las de capture.source
// (una o varias).
export function sourcesOf(item) {
  const own = item.capture?.source;
  const inQuote = (Array.isArray(item.task?.quote) ? item.task.quote : []).filter((q) => isObj(q) && isStr(q.image)).map((q) => q.image);
  return [...inQuote, ...(own === undefined ? [] : Array.isArray(own) ? own : [own])];
}

export function reportsRoot() {
  return join(dataDir(), 'reports');
}

// Un nombre suelto es un reporte del data dir; lo que parezca una ruta se toma como ruta.
export function resolveDir(nameOrPath) {
  if (!isStr(nameOrPath)) throw new Error('missing the report: a name or a folder');
  if (nameOrPath.includes('/') || nameOrPath.includes(sep) || nameOrPath.startsWith('.')) return resolve(nameOrPath);
  if (!ID_RE.test(nameOrPath)) throw new Error(`"${nameOrPath}" is not a valid report name (lowercase letters, digits and hyphens)`);
  return join(reportsRoot(), nameOrPath);
}

export function readJson(file) {
  let text;
  try { text = readFileSync(file, 'utf8'); } catch (e) { throw new Error(`cannot be read (${e.code || e.message})`); }
  try { return JSON.parse(text); } catch (e) { throw new Error(`is not valid JSON (${e.message})`); }
}

// captures/... dentro del reporte, sin salir de él, y que sea una imagen.
export function safeCapture(dir, rel) {
  if (!isStr(rel) || !SAFE_PATH_RE.test(rel) || rel.split('/').includes('..') || !IMAGE_RE.test(rel)) return null;
  const root = join(dir, 'captures');
  const full = resolve(dir, rel);
  return full.startsWith(root + sep) ? full : null;
}

// Cómo está hoy el punto: captures/<id>.<ext>, se encuentra por el nombre.
export function todayShot(dir, id) {
  for (const ext of TODAY_SHOT_EXTS) {
    const rel = `captures/${id}.${ext}`;
    if (existsSync(join(dir, rel))) return rel;
  }
  return null;
}

// 'resolved' cuando no queda nada; si no, en qué está el punto.
export function stateOf(item) {
  if (item.resolved && !item.resolved.remaining) return 'resolved';
  return item.status || 'open';
}

export const isPending = (item) => !item.resolved || !!item.resolved.remaining;

class Issues {
  constructor() { this.errors = []; this.warnings = []; }
  err(where, msg) { this.errors.push(`${where}: ${msg}`); }
  warn(where, msg) { this.warnings.push(`${where}: ${msg}`); }
}

function unknownKeys(obj, keys, where, issues) {
  for (const k of Object.keys(obj)) if (!keys.includes(k)) issues.warn(where, `unknown key "${k}" (ignored)`);
}

function checkImage(dir, rel, where, issues) {
  const full = safeCapture(dir, rel);
  if (!full) issues.err(where, `"${rel}" must be an image under captures/ (letters, digits, . _ - /)`);
  else if (!existsSync(full)) issues.err(where, `${rel} does not exist`);
}

function checkQuestion(q, where, dir, issues, { contextKey = true } = {}) {
  if (!isObj(q)) { issues.err(where, 'must be an object with text and options'); return; }
  unknownKeys(q, contextKey ? ['context', 'text', 'options', 'image'] : ['text', 'options', 'image'], where, issues);
  if (!isStr(q.text)) issues.err(where, 'text is required');
  if (!isStrList(q.options) || q.options.length < 2 || q.options.length > 4) {
    issues.err(where, 'options: 2 to 4 answers, the recommended one first');
  } else if (new Set(q.options).size !== q.options.length) {
    issues.err(where, 'options: two answers have the same text');
  }
  if (q.context !== undefined && !isStr(q.context)) issues.err(where, 'context must be text');
  if (q.image !== undefined) checkImage(dir, q.image, `${where}.image`, issues);
}

// Una hora puesta a ojo puede no haber llegado: la página diría «Te contesto · 12:33» a las 12:28, y una
// aclaración así haría volver la pregunta aunque ya se hubiera contestado después.
function checkNotFuture(date, where, issues) {
  if (isStr(date) && LOCAL_ISO_RE.test(date) && date > issues.now.slice(0, date.length)) {
    issues.warn(where, `date ${date} has not come yet (it is ${issues.now.slice(0, 16)}): take it from the clock, not by hand`);
  }
}

function checkClarification(c, where, issues) {
  if (!isObj(c)) { issues.err(where, 'must be an object with date and text'); return; }
  unknownKeys(c, ['date', 'text'], where, issues);
  if (!isStr(c.date) || !LOCAL_ISO_RE.test(c.date) || Number.isNaN(new Date(c.date).getTime())) {
    issues.err(where, 'date must be local time as YYYY-MM-DDTHH:MM');
  }
  checkNotFuture(c.date, where, issues);
  if (!isStrList(c.text) || !c.text.length) issues.err(where, 'text: one or more paragraphs');
}

function checkItem(item, i, report, dir, seen, issues) {
  const where = `items[${i}]${isObj(item) && isStr(item.id) ? ` (${item.id})` : ''}`;
  if (!isObj(item)) { issues.err(where, 'must be an object'); return; }
  unknownKeys(item, ['id', 'group', 'title', 'kind', 'task', 'capture', 'check', 'question', 'clarification', 'status', 'note', 'resolved'], where, issues);

  if (!isStr(item.id) || !ID_RE.test(item.id)) issues.err(where, 'id: lowercase letters, digits and hyphens (fac-01)');
  else if (seen.has(item.id)) issues.err(where, 'id is repeated');
  else if (NOW_PART_KEYS.includes(item.id)) issues.err(where, `id "${item.id}" is the name of a tab of the page: use another`);
  else seen.add(item.id);
  if (!isStr(item.title)) issues.err(where, 'title is required');
  if (!Array.isArray(report.groups) || !report.groups.includes(item.group)) issues.err(where, `group "${item.group}" is not in groups`);
  if (!Object.hasOwn(KINDS, item.kind)) issues.err(where, `kind must be one of: ${Object.keys(KINDS).join(', ')}`);

  // 1. La tarea.
  if (!isObj(item.task)) issues.err(where, 'task is required: what is asked and what has to change');
  else {
    unknownKeys(item.task, ['asks', 'change', 'ref', 'n', 'quote', 'source'], `${where}.task`, issues);
    // De qué documento salió la tarea y de qué parte, para poder enseñárselo a otra persona.
    if (item.task.source !== undefined) {
      const from = item.task.source;
      if (!isObj(from) || !isStr(from.document) || (from.place !== undefined && !isStr(from.place))) issues.err(where, 'task.source needs document (its name) and, if known, place (where in it)');
      else unknownKeys(from, ['document', 'place'], `${where}.task.source`, issues);
    }
    if (!isStr(item.task.asks)) issues.err(where, 'task.asks is required: what is asked, in the requester\'s terms');
    if (!isStr(item.task.change)) issues.err(where, 'task.change is required: what has to change, or what stays open');
    if (item.task.ref !== undefined && !isStr(item.task.ref)) issues.err(where, 'task.ref must be text');
    if (item.task.n !== undefined && !isStr(item.task.n) && !Number.isInteger(item.task.n)) issues.err(where, 'task.n must be a number or text');
    if (item.task.quote !== undefined && !(Array.isArray(item.task.quote) && item.task.quote.every(isQuoteLine))) {
      issues.err(where, 'task.quote: a list of paragraphs as written in the source; a reply to the request is { "text": "...", "reply": true }, a capture in its place { "image": "captures/..." }');
    } else if (item.task.quote !== undefined) {
      item.task.quote.forEach((line, n) => { if (isObj(line) && line.image !== undefined) checkImage(dir, line.image, `${where}.task.quote[${n}].image`, issues); });
    }
  }

  // 2. La captura relacionada.
  if (item.capture !== undefined) {
    if (!isObj(item.capture)) issues.err(where, 'capture must be an object');
    else {
      unknownKeys(item.capture, ['screen', 'route', 'steps', 'mark', 'source'], `${where}.capture`, issues);
      for (const k of ['screen', 'route', 'steps', 'mark']) {
        if (item.capture[k] !== undefined && !isStr(item.capture[k])) issues.err(where, `capture.${k} must be text`);
      }
      // Una captura de la fuente o varias.
      if (Array.isArray(item.capture.source)) item.capture.source.forEach((rel, n) => checkImage(dir, rel, `${where}.capture.source[${n}]`, issues));
      else if (item.capture.source !== undefined) checkImage(dir, item.capture.source, `${where}.capture.source`, issues);
    }
  }

  // 3. La verificación leyendo el código, cuando se pudo.
  if (CHECKED_KINDS.includes(item.kind)) {
    if (!isObj(item.check) || !isStrList(item.check.files) || !item.check.files.length) {
      issues.err(where, `kind "${item.kind}" says something about the code: name what was read in check.files (or use "unchecked")`);
    }
  } else if (item.kind === 'unchecked' && item.check !== undefined) {
    issues.err(where, 'kind "unchecked" cannot carry a check: either the code was read or it was not');
  }
  if (isObj(item.check)) {
    unknownKeys(item.check, ['files', 'found'], `${where}.check`, issues);
    if (item.check.files !== undefined && !isStrList(item.check.files)) issues.err(where, 'check.files: a list of files');
    if (item.check.found !== undefined && !isStr(item.check.found)) issues.err(where, 'check.found must be text');
  } else if (item.check !== undefined) issues.err(where, 'check must be an object');

  if (item.question !== undefined) checkQuestion(item.question, `${where}.question`, dir, issues);
  if (item.clarification !== undefined) {
    if (item.question === undefined) issues.err(where, 'a clarification goes with a question');
    checkClarification(item.clarification, `${where}.clarification`, issues);
  }
  if (item.status !== undefined && !Object.hasOwn(STATUSES, item.status)) issues.err(where, `status must be one of: ${Object.keys(STATUSES).join(', ')}`);
  if (item.note !== undefined && !isStr(item.note)) issues.err(where, 'note must be text');
  if (item.kind === 'decide' && item.question === undefined && !isStr(item.note)) {
    issues.err(where, 'kind "decide" needs a question, or a note with what was decided');
  }

  if (item.resolved !== undefined) {
    const r = item.resolved;
    if (!isObj(r)) { issues.err(where, 'resolved must be an object'); return; }
    unknownKeys(r, ['date', 'done', 'checked', 'captures', 'remaining'], `${where}.resolved`, issues);
    if (!isStr(r.date)) issues.err(where, 'resolved.date is required');
    if (!isStr(r.done)) issues.err(where, 'resolved.done is required: what was done');
    if (!isStr(r.checked)) issues.err(where, 'resolved.checked is required: how it was verified');
    if (!Array.isArray(r.captures)) issues.err(where, 'resolved.captures: a list (empty when there is no screen to show)');
    else r.captures.forEach((rel, n) => checkImage(dir, rel, `${where}.resolved.captures[${n}]`, issues));
    if (r.remaining !== undefined && !isStr(r.remaining)) issues.err(where, 'resolved.remaining must be text');
    // Resuelto del todo sale de los pendientes, y su pregunta con él.
    if (!r.remaining && item.question !== undefined) {
      issues.err(where, 'it is resolved and still has a question: add resolved.remaining (resolved in part) or drop the question');
    }
  }
}

function validateReport(report, dir, issues) {
  if (!isObj(report)) { issues.err('report.json', 'must be an object'); return; }
  // De un reporte a otro sólo cambian los grupos. Los tipos, los estados y las vistas son los mismos
  // en todos: intentar definirlos en los datos es un error, no una clave que se ignora.
  for (const k of ['kinds', 'statuses', 'views', 'filters', 'tags']) {
    if (report[k] !== undefined) issues.err('report.json', `"${k}" cannot be set by a report: kinds, statuses and views are the same in every report; only "groups" is the report's own`);
  }
  unknownKeys(report, ['title', 'intro', 'source', 'project', 'groups', 'items', 'kinds', 'statuses', 'views', 'filters', 'tags'], 'report.json', issues);
  if (report.project !== undefined && !projectsOf(report).length) {
    issues.err('report.json', 'project: the absolute path of the project the report is about (or a list of them)');
  }
  if (!isStr(report.title)) issues.err('report.json', 'title is required');
  if (report.intro !== undefined && !isStr(report.intro)) issues.err('report.json', 'intro must be text');
  if (report.source !== undefined) {
    if (!isObj(report.source) || !isStr(report.source.name)) issues.err('report.json', 'source needs a name (what the items come from)');
    else {
      unknownKeys(report.source, ['name', 'kind', 'date'], 'source', issues);
      for (const k of ['kind', 'date']) if (report.source[k] !== undefined && !isStr(report.source[k])) issues.err('source', `${k} must be text`);
    }
  }
  if (!isStrList(report.groups) || !report.groups.length) issues.err('report.json', 'groups: one or more names');
  else if (new Set(report.groups).size !== report.groups.length) issues.err('report.json', 'groups: a name is repeated');
  if (!Array.isArray(report.items) || !report.items.length) { issues.err('report.json', 'items: a report has at least one item'); return; }
  const seen = new Set();
  report.items.forEach((item, i) => checkItem(item, i, report, dir, seen, issues));
}

function checkLines(list, where, issues, keys) {
  if (list === undefined) return;
  if (!Array.isArray(list)) { issues.err(where, 'must be a list'); return; }
  list.forEach((line, i) => {
    const w = `${where}[${i}]`;
    if (!isObj(line) || !isStr(line.text)) { issues.err(w, 'text is required'); return; }
    unknownKeys(line, keys, w, issues);
  });
}

// Lo contestado hasta ahora, por id. Sin fichero o roto, nada: aquí sólo se consulta.
export function savedAnswers(dir) {
  try {
    const { answers } = readJson(join(dir, 'answers.json'));
    return isObj(answers) ? answers : {};
  } catch { return {}; }
}

// Lo que se vuelve a preguntar: cada vuelta, la pregunta que contestó y lo que se le responde.
function checkThread(thread, id, w, issues, answers) {
  if (thread === undefined) return;
  if (!Array.isArray(thread)) { issues.err(w, 'thread must be a list'); return; }
  thread.forEach((round, n) => {
    const tw = `${w}.thread[${n}]`;
    if (!isObj(round) || !isStr(round.answer) || !isStr(round.reply)) { issues.err(tw, 'needs answer (the id of the question that was answered) and reply'); return; }
    unknownKeys(round, ['answer', 'reply', 'date'], tw, issues);
    if (round.answer === id) issues.err(tw, 'the question asked again needs a new id: with the same one it would show as answered');
    // Sin la respuesta guardada (se quitó): la vuelta se pinta sin la cita. No para el reporte.
    else if (!isObj(answers[round.answer])) issues.warn(tw, `there is no saved answer for "${round.answer}": shown without what was said`);
    if (round.date !== undefined && (!isStr(round.date) || !LOCAL_ISO_RE.test(round.date))) issues.err(tw, 'date must be local time as YYYY-MM-DDTHH:MM');
    checkNotFuture(round.date, tw, issues);
  });
}

// Lo terminado que espera el visto bueno: puntos resueltos, cada uno una vez.
function checkReview(list, items, points, issues, answers) {
  if (list === undefined) return;
  if (!Array.isArray(list)) { issues.err('today.review', 'must be a list'); return; }
  const seen = new Set();
  const ids = new Set();
  list.forEach((r, i) => {
    const w = `today.review[${i}]${isObj(r) && isStr(r.item) ? ` (${r.item})` : ''}`;
    if (!isObj(r) || !isStr(r.item)) { issues.err(w, 'item is required: the id of a resolved item'); return; }
    unknownKeys(r, ['item', 'where', 'id', 'thread'], w, issues);
    if (!items.get(r.item)?.resolved) issues.err(w, `"${r.item}" is not a resolved item of the report`);
    if (seen.has(r.item)) issues.err(w, 'the item is already in the list');
    seen.add(r.item);
    if (r.where !== undefined && !isStr(r.where)) issues.err(w, 'where must be text: where the change is meanwhile');
    if (r.id !== undefined && (!isStr(r.id) || !ID_RE.test(r.id))) { issues.err(w, 'id: lowercase letters, digits and hyphens'); return; }
    const id = reviewId(r);
    if (ids.has(id) || items.has(id) || points.has(id)) issues.err(w, `id "${id}" is repeated (points, items and reviews share one space)`);
    ids.add(id);
    checkThread(r.thread, id, w, issues, answers);
  });
}

function validateToday(today, report, dir, issues, answers) {
  if (!isObj(today)) { issues.err('today.json', 'must be an object'); return; }
  unknownKeys(today, ['blocker', 'plan', 'points', 'review', 'in_progress', 'decided', 'parked', 'done'], 'today.json', issues);
  if (today.blocker !== undefined && (!isObj(today.blocker) || !isStr(today.blocker.title) || !isStr(today.blocker.text))) {
    issues.err('today.blocker', 'needs title and text');
  }
  if (today.plan !== undefined) {
    if (!isObj(today.plan) || !Array.isArray(today.plan.steps)) issues.err('today.plan', 'needs steps (a list)');
    else {
      if (today.plan.title !== undefined && !isStr(today.plan.title)) issues.err('today.plan', 'title must be text');
      today.plan.steps.forEach((step, i) => {
        const w = `today.plan.steps[${i}]`;
        if (!isObj(step) || !isStr(step.title)) { issues.err(w, 'title is required'); return; }
        unknownKeys(step, ['title', 'text', 'detail', 'status'], w, issues);
        if (step.status !== undefined && !Object.hasOwn(STEP_STATES, step.status)) issues.err(w, `status must be one of: ${Object.keys(STEP_STATES).join(', ')}`);
        if (step.detail !== undefined && !isStrList(step.detail)) issues.err(w, 'detail: a list of lines');
        if (step.text !== undefined && !isStr(step.text)) issues.err(w, 'text must be text');
      });
    }
  }
  const items = new Map((Array.isArray(report?.items) ? report.items : []).filter(isObj).map((it) => [it.id, it]));
  if (today.points !== undefined) {
    if (!Array.isArray(today.points)) issues.err('today.points', 'must be a list');
    else {
      const seen = new Set();
      today.points.forEach((p, i) => {
        const w = `today.points[${i}]${isObj(p) && isStr(p.id) ? ` (${p.id})` : ''}`;
        if (!isObj(p)) { issues.err(w, 'must be an object'); return; }
        unknownKeys(p, ['id', 'n', 'group', 'title', 'now', 'proposal', 'question', 'clarification', 'resolved', 'item', 'thread'], w, issues);
        if (p.item !== undefined && !items.has(p.item)) issues.err(w, `item: "${p.item}" is not an item of the report`);
        if (!isStr(p.id) || !ID_RE.test(p.id)) issues.err(w, 'id: lowercase letters, digits and hyphens');
        else if (seen.has(p.id) || items.has(p.id)) issues.err(w, 'id is repeated (points and items share one space)');
        else if (NOW_PART_KEYS.includes(p.id)) issues.err(w, `id "${p.id}" is the name of a tab of the page: use another`);
        else seen.add(p.id);
        for (const k of ['group', 'title', 'now', 'proposal']) if (!isStr(p[k])) issues.err(w, `${k} is required`);
        if (p.question === undefined) issues.err(w, 'question is required: a point is something to decide');
        else checkQuestion(p.question, `${w}.question`, dir, issues, { contextKey: false });
        if (p.clarification !== undefined) checkClarification(p.clarification, `${w}.clarification`, issues);
        checkThread(p.thread, p.id, w, issues, answers);
        if (p.resolved !== undefined) {
          if (!isStrList(p.resolved)) issues.err(w, 'resolved: a list of item ids');
          else for (const id of p.resolved) if (!items.get(id)?.resolved) issues.err(w, `resolved: "${id}" is not a resolved item`);
        }
      });
    }
  }
  checkReview(today.review, items, new Set((Array.isArray(today.points) ? today.points : []).filter(isObj).map((p) => p.id)), issues, answers);
  checkLines(today.in_progress, 'today.in_progress', issues, ['n', 'text', 'short', 'item']);
  // El punto del reporte que se está haciendo, para enlazar a lo que pide.
  (Array.isArray(today.in_progress) ? today.in_progress : []).forEach((line, i) => {
    if (isObj(line) && line.item !== undefined && !items.has(line.item)) issues.err(`today.in_progress[${i}]`, `item: "${line.item}" is not an item of the report`);
  });
  checkLines(today.decided, 'today.decided', issues, ['n', 'text', 'answer']);
  (Array.isArray(today.decided) ? today.decided : []).forEach((line, i) => {
    if (isObj(line) && line.answer !== undefined && !isObj(answers[line.answer])) issues.warn(`today.decided[${i}]`, `there is no saved answer for "${line.answer}": shown without what was said`);
  });
  checkLines(today.parked, 'today.parked', issues, ['n', 'text']);
  if (today.done !== undefined && (!isObj(today.done) || !isStr(today.done.title))) issues.err('today.done', 'needs a title');
}

// Las carpetas de proyecto del reporte (donde trabajan las sesiones de Claude Code): una ruta o varias.
export function projectsOf(report) {
  const list = Array.isArray(report?.project) ? report.project : [report?.project];
  return list.every((p) => isStr(p) && isAbsolute(p)) ? list : [];
}

// Pura: las mismas reglas sobre objetos ya en memoria (dir sólo sirve para buscar las imágenes).
export function validate(report, today, dir, answers = {}, now = localIso()) {
  const issues = new Issues();
  issues.now = now;
  if (isResearch(report)) {
    validateResearch(report, issues, { unknownKeys, statuses: Object.keys(STATUSES), checkImage: (rel, where) => checkImage(dir, rel, where, issues) });
    if (today !== null && today !== undefined) issues.warn('today.json', 'a research report does not use it');
    return { errors: issues.errors, warnings: issues.warnings };
  }
  validateReport(report, dir, issues);
  if (today !== null && today !== undefined) validateToday(today, report, dir, issues, answers);
  return { errors: issues.errors, warnings: issues.warnings };
}

// Lee y valida. Con errores, los datos vuelven tal como se leyeron: no son para pintar.
export function loadReport(dir) {
  const fail = (where, e) => ({ dir, report: null, today: null, answers: {}, errors: [`${where}: ${e.message}`], warnings: [] });
  const file = join(dir, 'report.json');
  if (!existsSync(file)) return fail('report.json', new Error(`not found in ${dir}`));
  let report;
  let today = null;
  try { report = readJson(file); } catch (e) { return fail('report.json', e); }
  const todayFile = join(dir, 'today.json');
  if (existsSync(todayFile)) {
    try { today = readJson(todayFile); } catch (e) { return fail('today.json', e); }
  }
  const answers = savedAnswers(dir);
  const { errors, warnings } = validate(report, today, dir, answers);
  return { dir, report: errors.length ? report : withDefaults(report), today: errors.length ? today : todayWithDefaults(today), answers, errors, warnings };
}

function withDefaults(report) {
  if (isResearch(report)) return { ...report, references: report.references || [] };
  return { ...report, items: report.items.map((item) => ({ ...item, status: item.status || 'open' })) };
}

function todayWithDefaults(today) {
  const t = today || {};
  const plan = t.plan || { steps: [] };
  return {
    present: today !== null,
    blocker: t.blocker || null,
    plan: { title: plan.title || 'Plan de hoy', steps: plan.steps.map((s) => ({ ...s, status: s.status || 'todo' })) },
    points: t.points || [],
    review: t.review || [],
    in_progress: t.in_progress || [],
    decided: t.decided || [],
    parked: t.parked || [],
    done: { title: t.done?.title || 'Hecho', sub: t.done?.sub || '' },
  };
}

// id → { text, options } de cada pregunta que se puede contestar: los puntos pendientes, los de hoy y el
// visto bueno de lo terminado.
// Lee sólo lo que necesita para guardar una respuesta: no exige que el reporte entero valide.
export function readQuestions(dir) {
  const out = new Map();
  const add = (id, q) => { if (isStr(id) && isObj(q) && isStr(q.text) && isStrList(q.options)) out.set(id, { text: q.text, options: q.options, ...(q.mark && { mark: q.mark }) }); };
  const report = readJson(join(dir, 'report.json'));
  if (isResearch(report)) return researchQuestions(report, REVIEW_OPTIONS);
  for (const item of Array.isArray(report?.items) ? report.items : []) if (isObj(item)) add(item.id, item.question);
  const todayFile = join(dir, 'today.json');
  if (existsSync(todayFile)) {
    const today = readJson(todayFile);
    for (const p of Array.isArray(today?.points) ? today.points : []) if (isObj(p)) add(p.id, p.question);
    const items = new Map((Array.isArray(report?.items) ? report.items : []).filter(isObj).map((it) => [it.id, it]));
    for (const r of Array.isArray(today?.review) ? today.review : []) if (isObj(r) && items.has(r.item)) add(reviewId(r), { text: reviewQuestion(items.get(r.item).title), options: REVIEW_OPTIONS, mark: reviewMark(dir, items.get(r.item)) });
  }
  return out;
}

// La huella de lo que se tiene delante al dar el visto bueno: lo hecho, lo comprobado, lo que queda y las
// pantallas de antes y de ahora, por su contenido (una captura rehecha con el mismo nombre es otra).
const digest = (data) => createHash('sha256').update(data).digest('hex');
export function reviewMark(dir, item) {
  const r = isObj(item.resolved) ? item.resolved : {};
  const image = (rel) => { try { return digest(readFileSync(safeCapture(dir, rel))); } catch { return null; } };
  const before = todayShot(dir, item.id) || sourcesOf(item)[0];
  return digest(JSON.stringify([r.done, r.checked, r.remaining ?? null, image(before), (Array.isArray(r.captures) ? r.captures : []).map(image)])).slice(0, 16);
}

// Por qué una respuesta guardada ya no vale para lo que hay ahora, o null. Lo que cambia después de pedir
// un cambio no la invalida: es que se está haciendo. Un visto bueno sin huella es de antes de que la hubiera.
export function staleOf(answer, question) {
  if (answer.option_text !== null && !question.options.includes(answer.option_text)) return 'option-gone';
  if (answer.question !== question.text) return 'question-changed';
  if (question.mark && answer.mark && answer.option === 1 && answer.mark !== question.mark) return 'content-changed';
  return null;
}

// Lo que `check` enseña además de los errores: cuánto del patrón tiene cada punto.
export function coverage(loaded) {
  const items = loaded.report.items;
  const pending = items.filter(isPending);
  const noShot = pending.filter((it) => !todayShot(loaded.dir, it.id) && !sourcesOf(it).length).map((it) => it.id);
  return {
    items: items.length,
    pending: pending.length,
    resolved: items.filter((it) => it.resolved).length,
    resolvedPartly: items.filter((it) => it.resolved?.remaining).length,
    withTodayShot: items.filter((it) => todayShot(loaded.dir, it.id)).length,
    checked: items.filter((it) => isObj(it.check)).length,
    unchecked: items.filter((it) => it.kind === 'unchecked').map((it) => it.id),
    questions: pending.filter((it) => it.question).length + (loaded.today?.points.length || 0),
    noShot,
  };
}

// Cada captura con su fecha: lo que vigila `serve` para saber cuándo rehacer las páginas.
export function capturesSignature(dir) {
  const root = join(dir, 'captures');
  if (!existsSync(root)) return '';
  const out = [];
  for (const entry of readdirSync(root, { recursive: true, withFileTypes: true })) {
    if (!entry.isFile()) continue;
    const full = join(entry.parentPath ?? entry.path, entry.name);
    try { out.push(`${full}:${statSync(full).mtimeMs}`); } catch { /* se fue entre listar y mirar */ }
  }
  return out.sort().join('|');
}

export function listReports() {
  const root = reportsRoot();
  if (!existsSync(root)) return [];
  return readdirSync(root, { withFileTypes: true })
    .filter((d) => d.isDirectory() && existsSync(join(root, d.name, 'report.json')))
    .map((d) => {
      let title = '';
      try { title = readJson(join(root, d.name, 'report.json')).title || ''; } catch { /* roto: se lista igual */ }
      return { name: basename(d.name), dir: join(root, d.name), title };
    });
}
