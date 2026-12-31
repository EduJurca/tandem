// report-server.mjs — sirve un reporte y guarda las respuestas a sus preguntas.
//
// Las capturas llevan datos de personas, así que el servidor es estrecho a propósito:
//   - sólo escucha en 127.0.0.1;
//   - TODA petición (también las páginas y las capturas) debe venir de la propia página: Host
//     127.0.0.1/localhost con su puerto, y Origin o Sec-Fetch-Site que no sean de otra web. Sin eso,
//     una web ajena podría leerlas apuntando un nombre suyo a 127.0.0.1 (DNS rebinding);
//   - sólo sirve las cuatro páginas de site/ y las imágenes de captures/. Ni report.json, ni
//     answers.json, ni listados de carpetas.
//
//   GET    /api/state             la huella de cada página y cuándo cambiaron las respuestas (para ponerse al día)
//   GET    /api/answers           { answers: { <id>: {...} }, outdated: { <id>: {...} } }: en outdated, los vistos
//                                 buenos a algo que ha cambiado después
//   POST   /api/answers           guarda { id, option (1..n o null), text }; con { question, option_text, mark }, lo
//                                 que enseñaba la página: si ya no es lo que dicen los datos, 409 y no se guarda
//   DELETE /api/answers?id=<id>   quita la respuesta
//   GET    /api/messages          { messages: [...] }: las notas a los agentes (report-messages.mjs)
//   POST   /api/messages          guarda { agent: { id, what } | line: { n, text }, text }
//   DELETE /api/messages?id=<id>  quita una nota que aún no se ha pasado; con &hide=1, aparta de la
//                                 vista una que ya se pasó

import { createReadStream, existsSync, readFileSync, renameSync, statSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:http';
import { extname, join, resolve, sep } from 'node:path';
import { workingAgents } from './report-agents.mjs';
import { NoteError, addMessage, localIso, readMessages, removeMessage } from './report-messages.mjs';
import { IMAGE_RE, REVIEW_OPTIONS, capturesSignature, loadReport, projectsOf, readQuestions, staleOf } from './report-model.mjs';
import { BUILD_RE, SECTIONS, renderSite, writeSite } from './report-render.mjs';

export const DEFAULT_PORT = 8799;
const MAX_BODY = 20_000;
const MAX_TEXT = 4_000;
const MIME = { '.html': 'text/html; charset=utf-8', '.png': 'image/png', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.webp': 'image/webp', '.gif': 'image/gif' };
const PAGE_FILES = new Map(SECTIONS.map(([key, file]) => [`/${file}`, key]));
const HEADERS = { 'Cache-Control': 'no-cache', 'X-Content-Type-Options': 'nosniff', 'Referrer-Policy': 'no-referrer', 'X-Frame-Options': 'DENY' };
const NOTE = 'Answers to the report\'s questions, written by tandem-report when «Guardar» is pressed on the page. '
  + 'option = position of the chosen answer (1 = the first, the recommended one; null = text only); '
  + 'option_text = that answer as it was worded when it was chosen; '
  + 'mark = fingerprint of the finished work a go-ahead was given to.';

class Rejection extends Error {
  constructor(status, message) { super(message); this.status = status; }
}

export { localIso };

const mtime = (file) => { try { return statSync(file, { bigint: true }).mtimeNs.toString(); } catch { return ''; } };

// Valida y escribe site/. Devuelve los errores (vacío = páginas al día).
export function build(dir) {
  const loaded = loadReport(dir);
  if (loaded.errors.length) return { errors: loaded.errors, warnings: loaded.warnings, written: [] };
  return { errors: [], warnings: loaded.warnings, written: writeSite(dir, renderSite(loaded)), loaded };
}

export function readAnswers(dir) {
  const file = join(dir, 'answers.json');
  if (!existsSync(file)) return {};
  try {
    const { answers } = JSON.parse(readFileSync(file, 'utf8'));
    if (answers === null || typeof answers !== 'object' || Array.isArray(answers)) throw new Error('shape');
    return answers;
  } catch {
    // Roto: se rechaza, no se pisa.
    throw new Rejection(500, 'answers.json no se puede leer. No se ha tocado: arréglalo o apártalo antes de guardar.');
  }
}

function writeAnswers(dir, answers) {
  const file = join(dir, 'answers.json');
  const tmp = `${file}.tmp`;
  writeFileSync(tmp, `${JSON.stringify({ note: NOTE, answers }, null, 1)}\n`, { mode: 0o600 });
  renameSync(tmp, file);
}

// Las respuestas para la página. Un visto bueno a algo que ha cambiado después no cuenta como dado: va aparte.
function answersForPage(dir) {
  const answers = { ...readAnswers(dir) };
  const outdated = {};
  let questions = new Map();
  try { questions = readQuestions(dir); } catch { /* datos rotos: se enseñan como están y /api/state lo dice */ }
  for (const [id, q] of questions) {
    if (q.mark && answers[id]?.option_text === REVIEW_OPTIONS[0] && staleOf(answers[id], q)) { outdated[id] = answers[id]; delete answers[id]; }
  }
  return { answers, outdated };
}

// Compara un texto con el que enseñaba la página. El navegador rehace los saltos de línea: no cuentan.
const squash = (s) => s.replace(/\s+/g, ' ').trim();
const sameText = (seen, now) => typeof seen === 'string' && typeof now === 'string' && squash(seen) === squash(now);

// Las preguntas y sus opciones se leen en cada guardado: cambiar una no pide reiniciar. Por eso la página
// dice también qué enseñaba: con sólo la posición se guardaría la opción que haya ahí ahora, que puede ser
// otra.
export function saveAnswer(dir, input) {
  if (input === null || typeof input !== 'object' || Array.isArray(input)) throw new Rejection(400, 'La respuesta no tiene el formato esperado.');
  let questions;
  try { questions = readQuestions(dir); } catch (e) {
    throw new Rejection(500, `Los datos del reporte no se pueden leer (${e.message}). No se ha guardado nada.`);
  }
  const question = typeof input.id === 'string' ? questions.get(input.id) : undefined;
  if (!question) throw new Rejection(404, 'Ese punto no tiene pregunta.');
  const { option } = input;
  if (option !== null && option !== undefined && (!Number.isInteger(option) || option < 1)) throw new Rejection(400, 'Esa opción no existe en la pregunta.');
  const raw = input.text ?? '';
  if (typeof raw !== 'string' || raw.length > MAX_TEXT) throw new Rejection(400, `El texto no puede pasar de ${MAX_TEXT} caracteres.`);
  const text = raw.trim();
  if (!option && !text) throw new Rejection(400, 'Marca una opción o escribe algo antes de guardar.');
  if (!sameText(input.question, question.text) || (option && !sameText(input.option_text, question.options[option - 1]))) {
    throw new Rejection(409, 'La pregunta ha cambiado mientras la tenías abierta. No se ha guardado nada: mira los cambios y vuelve a guardar.');
  }
  if (question.mark && input.mark !== question.mark) {
    throw new Rejection(409, 'Lo hecho ha cambiado mientras lo tenías abierto. No se ha guardado nada: mira los cambios y vuelve a contestar.');
  }
  const answer = {
    id: input.id,
    question: question.text,
    option: option || null,
    option_text: option ? question.options[option - 1] : null,
    text,
    date: localIso(),
    ...(question.mark && { mark: question.mark }),
  };
  const answers = readAnswers(dir);
  answers[input.id] = answer;
  writeAnswers(dir, answers);
  return answer;
}

export function removeAnswer(dir, id) {
  const answers = readAnswers(dir);
  if (Object.hasOwn(answers, id)) { delete answers[id]; writeAnswers(dir, answers); }
}

// Sólo se atiende a la propia página: ni otro nombre de máquina ni otra web.
function fromThisSite(req, port) {
  const hosts = [`127.0.0.1:${port}`, `localhost:${port}`];
  if (!hosts.includes(req.headers.host)) return false;
  const { origin } = req.headers;
  return origin === undefined || hosts.some((h) => origin === `http://${h}`);
}

// Lo que pide otra web (una imagen incrustada, un fetch) se rechaza. Abrir una página desde un
// enlace de fuera sí se deja: es una navegación, y la web del enlace no puede leer lo que llega.
function fromOtherSite(req, isPage) {
  const site = req.headers['sec-fetch-site'];
  if (site === undefined || site === 'same-origin' || site === 'none') return false;
  return !(isPage && req.headers['sec-fetch-mode'] === 'navigate' && req.headers['sec-fetch-dest'] === 'document');
}

function readBody(req) {
  return new Promise((done, fail) => {
    if ((req.headers['content-type'] || '').split(';')[0].trim() !== 'application/json') { fail(new Rejection(415, 'Se espera JSON.')); return; }
    const chunks = [];
    let size = 0;
    req.on('data', (chunk) => {
      size += chunk.length;
      // Demasiado largo: se contesta ya y el resto se deja pasar sin guardarlo (cortar la conexión
      // dejaría a la página sin saber por qué).
      if (size > MAX_BODY) { chunks.length = 0; fail(new Rejection(413, 'La respuesta es demasiado larga.')); return; }
      chunks.push(chunk);
    });
    req.on('end', () => {
      if (size > MAX_BODY) return;
      try { done(JSON.parse(Buffer.concat(chunks).toString('utf8'))); } catch { fail(new Rejection(400, 'El cuerpo no es JSON.')); }
    });
    req.on('error', () => fail(new Rejection(400, 'No se ha podido leer la petición.')));
  });
}

// createReportServer(dir).listen() → { port, url }. Vigila los datos y las capturas y rehace las
// páginas cuando cambian; con un error en los datos deja las páginas como estaban y lo dice en /api/state.
export function createReportServer(dir, { port = DEFAULT_PORT, watchMs = 1000, log = () => {} } = {}) {
  const site = join(dir, 'site');
  const captures = join(dir, 'captures');
  let lastError = '';
  let projects = [];
  let agents = { at: 0, list: [] };
  let signature = null;
  let timer = null;
  let boundPort = port;

  // Las respuestas también: un punto que se vuelve a preguntar enseña lo que se contestó.
  const dataSignature = () => [mtime(join(dir, 'report.json')), mtime(join(dir, 'today.json')), mtime(join(dir, 'answers.json')), mtime(join(dir, 'refs-check.json')), mtime(join(dir, 'close.json')), capturesSignature(dir)].join('#');
  function rebuild() {
    let result;
    try { result = build(dir); } catch (e) { result = { errors: [e.message], written: [] }; }
    lastError = result.errors.join(' · ');
    if (result.loaded) projects = projectsOf(result.loaded.report);
    if (lastError) log(`report has errors, pages left as they were: ${lastError}`);
    else if (result.written.length) log(`rebuilt: ${result.written.join(', ')}`);
    return result;
  }
  function watch() {
    const now = dataSignature();
    if (now !== signature) { signature = now; rebuild(); }
  }

  function json(res, status, value) {
    const body = JSON.stringify(value);
    res.writeHead(status, { ...HEADERS, 'Content-Type': 'application/json; charset=utf-8', 'Content-Length': Buffer.byteLength(body) });
    res.end(body);
  }

  function sendFile(req, res, file) {
    let stat;
    try { stat = statSync(file); } catch { stat = null; }
    if (!stat || !stat.isFile()) { json(res, 404, { error: 'No existe.' }); return; }
    res.writeHead(200, { ...HEADERS, 'Content-Type': MIME[extname(file).toLowerCase()], 'Content-Length': stat.size });
    if (req.method === 'HEAD') { res.end(); return; }
    createReadStream(file).on('error', () => res.destroy()).pipe(res);
  }

  // Cada página abierta pregunta cada 2 s: los agentes se miran como mucho una vez por segundo.
  function workingNow() {
    if (Date.now() - agents.at > 1000) {
      let list = [];
      try { list = workingAgents(projects); } catch { /* los ficheros de Claude Code no son una API */ }
      agents = { at: Date.now(), list };
    }
    return agents.list;
  }

  // La huella de cada página escrita. Se lee del fichero, y sólo cuando cambia: con los datos rotos se
  // sirven las que hubiera de antes.
  const builds = new Map();
  function buildOf(file) {
    const at = mtime(file);
    if (builds.get(file)?.at !== at) {
      let build = '';
      try { build = readFileSync(file, 'utf8').match(BUILD_RE)?.[1] || ''; } catch { /* aún no existe */ }
      builds.set(file, { at, build });
    }
    return builds.get(file).build;
  }

  function state() {
    const pages = {};
    for (const [key, file] of SECTIONS) pages[key] = buildOf(join(site, file));
    return { pages, answers: mtime(join(dir, 'answers.json')), messages: mtime(join(dir, 'messages.json')), error: lastError, agents: workingNow() };
  }

  async function handle(req, res) {
    if (!fromThisSite(req, boundPort)) { json(res, 403, { error: 'Sólo se atiende desde la propia página.' }); return; }
    const url = new URL(req.url, 'http://127.0.0.1');
    let path;
    try { path = decodeURIComponent(url.pathname); } catch { json(res, 400, { error: 'Dirección mal formada.' }); return; }
    const read = req.method === 'GET' || req.method === 'HEAD';
    const page = path === '/' ? '/index.html' : path;
    if (fromOtherSite(req, read && PAGE_FILES.has(page))) { json(res, 403, { error: 'Sólo se atiende desde la propia página.' }); return; }

    if (path === '/api/state' && read) { json(res, 200, state()); return; }
    if (path === '/api/answers') {
      if (read) { json(res, 200, answersForPage(dir)); return; }
      if (req.method === 'POST') { json(res, 200, { answer: saveAnswer(dir, await readBody(req)) }); return; }
      if (req.method === 'DELETE') {
        const id = url.searchParams.get('id');
        if (!id) throw new Rejection(400, 'Falta el id del punto.');
        removeAnswer(dir, id);
        json(res, 200, { removed: id });
        return;
      }
      json(res, 405, { error: 'Método no admitido.' });
      return;
    }
    if (path === '/api/messages') {
      if (read) { json(res, 200, { messages: readMessages(dir) }); return; }
      if (req.method === 'POST') { json(res, 200, { message: addMessage(dir, await readBody(req)) }); return; }
      if (req.method === 'DELETE') {
        const id = url.searchParams.get('id');
        if (!id) throw new Rejection(400, 'Falta el id de la nota.');
        removeMessage(dir, id, { hide: url.searchParams.get('hide') === '1' });
        json(res, 200, { removed: id });
        return;
      }
      json(res, 405, { error: 'Método no admitido.' });
      return;
    }
    if (!read) { json(res, 405, { error: 'Método no admitido.' }); return; }
    if (PAGE_FILES.has(page)) { sendFile(req, res, join(site, page.slice(1))); return; }
    if (path.startsWith('/captures/') && IMAGE_RE.test(path)) {
      const file = resolve(dir, `.${path}`);
      if (file.startsWith(captures + sep)) { sendFile(req, res, file); return; }
    }
    json(res, 404, { error: 'No existe.' });
  }

  const server = createServer((req, res) => {
    handle(req, res).catch((e) => {
      if (res.headersSent) { res.destroy(); return; }
      if (e instanceof Rejection || e instanceof NoteError) json(res, e.status, { error: e.message });
      else { log(`error: ${e.stack || e.message}`); json(res, 500, { error: 'Error del servidor.' }); }
    });
  });

  return {
    server,
    rebuild,
    listen() {
      signature = dataSignature();
      const first = rebuild();
      return new Promise((done, fail) => {
        server.once('error', fail);
        server.listen(port, '127.0.0.1', () => {
          boundPort = server.address().port;
          if (watchMs > 0) { timer = setInterval(watch, watchMs); timer.unref(); }
          done({ port: boundPort, url: `http://127.0.0.1:${boundPort}/`, errors: first.errors });
        });
      });
    },
    close() {
      if (timer) clearInterval(timer);
      return new Promise((done) => { server.close(() => done()); server.closeAllConnections?.(); });
    },
  };
}
