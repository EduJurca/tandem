#!/usr/bin/env node
// report.test.mjs — los reportes sin navegador: los requisitos mínimos (report-model), las páginas
// (report-render), lo que el servidor sirve y a quién (report-server) y el CLI (report.mjs).
// Sin dependencias: mini-runner. Uso: node tests/report.test.mjs

import { execFileSync, spawn } from 'node:child_process';
import { cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { request } from 'node:http';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const TMP = mkdtempSync(join(tmpdir(), 'tandem-report-test-'));
process.env.TANDEM_DATA_DIR = join(TMP, 'data');  // antes de cargar los módulos: el CLI escribe ahí

const { loadReport, readQuestions, reviewMark, validate } = await import('../scripts/report-model.mjs');
const { workingAgents, sessionsDirOf } = await import('../scripts/report-agents.mjs');
const { renderSite, writeSite } = await import('../scripts/report-render.mjs');
const { createReportServer } = await import('../scripts/report-server.mjs');
const { addMessage, readMessages, removeMessage, updateMessage } = await import('../scripts/report-messages.mjs');
const { main } = await import('../scripts/report.mjs');

let pass = 0; let fail = 0;
function ok(desc, cond) {
  if (cond) { pass++; process.stdout.write(`  ✓ ${desc}\n`); }
  else { fail++; process.stdout.write(`  ✗ ${desc}\n`); }
}

// PNG de 1×1: lo justo para que exista una captura.
const PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==', 'base64');
const example = () => JSON.parse(readFileSync(join(ROOT, 'examples', 'report', 'report.json'), 'utf8'));
const exampleToday = () => JSON.parse(readFileSync(join(ROOT, 'examples', 'report', 'today.json'), 'utf8'));
function freshDir(name) {
  const dir = join(TMP, name);
  cpSync(join(ROOT, 'examples', 'report'), dir, { recursive: true });
  mkdirSync(join(dir, 'captures'), { recursive: true });
  return dir;
}
const minimal = (over = {}) => ({
  title: 'T', groups: ['G'],
  items: [{ id: 'a-1', group: 'G', title: 'Uno', kind: 'unchecked', task: { asks: 'pide', change: 'cambia' }, ...over }],
});
const errorsOf = (report, today = null, dir = TMP) => validate(report, today, dir).errors;
const has = (errors, text) => errors.some((e) => e.includes(text));

// ----- los requisitos mínimos -----
process.stdout.write('[report model]\n');
{
  const dir = freshDir('model');
  const loaded = loadReport(dir);
  ok('the example report is valid, with no warnings', loaded.errors.length === 0 && loaded.warnings.length === 0);
  ok('defaults: status open, step todo', loaded.report.items[0].status === 'open' && loaded.today.plan.steps[2].status === 'todo');

  ok('the minimum: title, groups and one item with its task', errorsOf(minimal()).length === 0);
  ok('no title, no groups, no items → three errors', errorsOf({}).length === 3);
  ok('an empty list of items is not a report', has(errorsOf({ title: 'T', groups: ['G'], items: [] }), 'at least one item'));
  ok('an item without task.asks is rejected', has(errorsOf(minimal({ task: { change: 'x' } })), 'task.asks'));
  ok('a group that is not declared is rejected', has(errorsOf(minimal({ group: 'Otro' })), 'not in groups'));
  ok('a bad id is rejected', has(errorsOf(minimal({ id: 'Fac 01' })), 'id:'));
  const twice = minimal(); twice.items.push({ ...twice.items[0] });
  ok('a repeated id is rejected', has(errorsOf(twice), 'repeated'));

  // La verificación: quien afirma algo del código dice qué leyó.
  ok('"missing" without check.files is rejected', has(errorsOf(minimal({ kind: 'missing' })), 'check.files'));
  ok('"missing" with the files read is valid', errorsOf(minimal({ kind: 'missing', check: { files: ['a.vue'] } })).length === 0);
  ok('"unchecked" cannot carry a check', has(errorsOf(minimal({ check: { files: ['a.vue'] } })), 'cannot carry a check'));
  ok('"decide" needs a question or a note', has(errorsOf(minimal({ kind: 'decide' })), 'needs a question'));
  ok('"decide" with a note is valid', errorsOf(minimal({ kind: 'decide', note: 'Decidido: no.' })).length === 0);
  ok('a report cannot define its own kinds, statuses or views: only its groups', ['kinds', 'statuses', 'views', 'filters', 'tags'].every((k) => has(errorsOf({ ...example(), [k]: ['x'] }), `"${k}" cannot be set by a report`)));
  ok('an item cannot be named like a tab of the page', has(errorsOf(minimal({ id: 'done' })), 'name of a tab'));
  ok('an unknown kind names the valid ones', has(errorsOf(minimal({ kind: 'falta' })), 'missing, partial'));

  const q = (options) => minimal({ kind: 'decide', question: { text: '¿?', options } });
  ok('a question with one option is rejected', has(errorsOf(q(['Sí'])), '2 to 4'));
  ok('a question with five options is rejected', has(errorsOf(q(['1', '2', '3', '4', '5'])), '2 to 4'));
  ok('two options with the same text are rejected', has(errorsOf(q(['Sí', 'Sí'])), 'same text'));
  const from = (source) => minimal({ task: { asks: 'a', change: 'b', source } });
  ok('a task can say its document and the place in it', errorsOf(from({ document: 'Revisión.docx', place: 'apartado 3' })).length === 0 && errorsOf(from({ document: 'Revisión.docx' })).length === 0);
  ok('without the document it is an error', has(errorsOf(from({ place: 'apartado 3' })), 'task.source needs document') && has(errorsOf(from('Revisión.docx')), 'task.source needs document'));
  ok('a clarification needs its question', has(errorsOf(minimal({ clarification: { date: '2027-01-01T10:00', text: ['x'] } })), 'goes with a question'));

  ok('status "open" written out is valid', errorsOf(minimal({ status: 'open' })).length === 0);
  ok('an unknown status names the valid ones', has(errorsOf(minimal({ status: 'pausada' })), 'open, closed'));
  const done = { date: '01/01/2027', done: 'hecho', checked: 'visto', captures: [] };
  ok('resolved needs how it was verified', has(errorsOf(minimal({ resolved: { ...done, checked: '' } })), 'resolved.checked'));
  ok('fully resolved with a question still open is rejected', has(errorsOf({ ...q(['Sí', 'No']), items: [{ ...q(['Sí', 'No']).items[0], resolved: done }] }), 'still has a question'));

  ok('a capture outside captures/ is rejected', has(errorsOf(minimal({ capture: { source: '../secret.png' } })), 'under captures/'));
  ok('a capture that climbs out is rejected', has(errorsOf(minimal({ capture: { source: 'captures/../../x.png' } })), 'under captures/'));
  ok('a capture that does not exist is rejected', has(errorsOf(minimal({ capture: { source: 'captures/no.png' } }), null, dir), 'does not exist'));
  const typo = validate(minimal({ titel: 'x' }), null, TMP);
  ok('an unknown key is a warning, not an error', typo.errors.length === 0 && typo.warnings.some((w) => w.includes('titel')));

  ok('today.json with only a plan is valid', errorsOf(minimal(), { plan: { steps: [{ title: 'Paso' }] } }).length === 0);
  ok('an unknown step status is rejected', has(errorsOf(minimal(), { plan: { steps: [{ title: 'Paso', status: 'en marcha' }] } }), 'done, doing, todo'));
  ok('a quoted paragraph can be marked as the team\'s reply', errorsOf(minimal({ task: { asks: 'a', change: 'b', quote: ['pide', { text: 'hecho', reply: true }] } })).length === 0);
  ok('a quoted paragraph without text is rejected', has(errorsOf(minimal({ task: { asks: 'a', change: 'b', quote: [{ reply: true }] } })), 'task.quote'));
  const tab = exampleToday(); tab.points[1].id = 'done';
  ok('a point cannot be named like a tab of the page', has(errorsOf(example(), tab), 'name of a tab'));
  const lost = exampleToday(); lost.points[0].item = 'nope';
  ok('a point can only show an item of the report', has(errorsOf(example(), lost), 'not an item of the report'));
  const clash = exampleToday(); clash.points[0].id = 'fac-01';
  ok('a point cannot take the id of an item', has(errorsOf(example(), clash), 'share one space'));
  const ghost = exampleToday(); ghost.points[0].resolved = ['fac-01'];
  ok('a point can only link to items that are resolved', has(errorsOf(example(), ghost), 'not a resolved item'));

  // Volver a preguntar: la vuelta nombra la pregunta contestada, que tiene que estar guardada.
  const again = exampleToday();
  again.points[1] = { ...again.points[1], id: 't-subir-2', thread: [{ answer: 't-subir', reply: 'Subo sólo el front.', date: '2027-01-02T09:40' }] };
  const savedOnce = { 't-subir': { id: 't-subir', question: '¿Subo?', option: 2, option_text: 'Todavía no', text: 'el back no', date: '2027-01-02T09:35:00' } };
  const unsaved = validate(example(), again, TMP);
  ok('a round whose answer is no longer saved is a warning, not an error', unsaved.errors.length === 0 && unsaved.warnings.some((w) => w.includes('no saved answer for "t-subir"')) && validate(example(), again, TMP, savedOnce, '2027-01-02T09:40:10').warnings.length === 0);
  const early = validate(example(), again, TMP, savedOnce, '2027-01-02T09:35:00');
  ok('a time that has not come yet is a warning that names its question, and only that', early.errors.length === 0 && early.warnings.length === 1 && early.warnings[0].includes('t-subir-2') && early.warnings[0].includes('2027-01-02T09:40'));
  const late = exampleToday(); late.points[0].clarification.date = '2027-01-02T09:40';
  ok('the same for a clarification, which would bring back an answered question', validate(example(), late, TMP, {}, '2027-01-02T09:35:00').warnings.some((w) => w.includes('t-sufijo') && w.includes('has not come yet')));
  const sameId = exampleToday(); sameId.points[1].thread = [{ answer: 't-subir', reply: 'x' }];
  ok('the question asked again needs a new id', has(validate(example(), sameId, TMP, savedOnce).errors, 'needs a new id'));
  const doing = exampleToday(); doing.in_progress = [{ text: 'x', item: 'nope' }];
  ok('a task in progress can only name an item of the report', has(errorsOf(example(), doing), 'today.in_progress[0]') && has(errorsOf(example(), doing), '"nope" is not an item'));
  // Lo terminado espera el visto bueno.
  const review = (...list) => ({ ...exampleToday(), review: list });
  ok('what waits for the go-ahead is a resolved item, once', errorsOf(example(), review({ item: 'fac-02', where: 'Sin subir' })).length === 0
    && has(errorsOf(example(), review({ item: 'fac-01' })), '"fac-01" is not a resolved item') && has(errorsOf(example(), review({ item: 'fac-02' }, { item: 'fac-02', id: 'rev-otra' })), 'already in the list'));
  ok('its id cannot be the one of a point, and asked again it needs a new one', has(errorsOf(example(), review({ item: 'fac-02', id: 't-subir' })), 'id "t-subir" is repeated')
    && has(errorsOf(example(), review({ item: 'fac-02', thread: [{ answer: 'rev-fac-02', reply: 'Cambiado.' }] })), 'needs a new id'));
  const said = exampleToday(); said.decided[0].answer = 'nope';
  ok('a decided line quoting an answer that is not saved is a warning', validate(example(), said, TMP).errors.length === 0 && validate(example(), said, TMP).warnings.some((w) => w.includes('no saved answer for "nope"')));
  // Varias capturas de la fuente, y capturas entre los párrafos.
  writeFileSync(join(dir, 'captures', 's1.png'), PNG); writeFileSync(join(dir, 'captures', 's2.png'), PNG);
  ok('capture.source can be a list', validate(minimal({ capture: { source: ['captures/s1.png', 'captures/s2.png'] } }), null, dir).errors.length === 0);
  ok('each capture of the list must exist', has(validate(minimal({ capture: { source: ['captures/s1.png', 'captures/no.png'] } }), null, dir).errors, 'capture.source[1]'));
  ok('a capture can sit between the paragraphs of the quote', validate(minimal({ task: { asks: 'a', change: 'b', quote: ['uno', { image: 'captures/s1.png' }, 'dos'] } }), null, dir).errors.length === 0);
  ok('a capture in the quote must exist too', has(validate(minimal({ task: { asks: 'a', change: 'b', quote: [{ image: 'captures/no.png' }] } }), null, dir).errors, 'quote[0].image'));

  writeFileSync(join(dir, 'report.json'), '{');
  const broken = loadReport(dir);
  ok('broken JSON is an error with the file name, not a crash', broken.errors.length === 1 && broken.errors[0].startsWith('report.json: is not valid JSON'));
}

// ----- los agentes en marcha -----
process.stdout.write('[report agents]\n');
const PROJECT = join(TMP, 'el proyecto');
const AGENTS_ENV = { CLAUDE_CONFIG_DIR: join(TMP, 'claude') };
{
  const now = Date.parse('2027-01-01T10:10:00Z');
  const subagents = join(sessionsDirOf(PROJECT, AGENTS_ENV), 'sesion-1', 'subagents');
  mkdirSync(subagents, { recursive: true });
  const agent = (id, meta, ...lines) => {
    const log = lines.length ? lines : [{ type: 'user', timestamp: '2027-01-01T10:00:00Z', message: 'el encargo entero' }];
    writeFileSync(join(subagents, `agent-${id}.meta.json`), JSON.stringify(meta));
    writeFileSync(join(subagents, `agent-${id}.jsonl`), `${log.map((l) => JSON.stringify(l)).join('\n')}\n{"otra":"línea"}\n`);
  };
  // El registro empieza con lo heredado de la conversación que lo lanzó, con la hora de ella.
  agent('a1', { description: 'Revisar las remesas' },
    { type: 'attachment', timestamp: '2027-01-01T09:00:00Z' }, { type: 'attachment', timestamp: '2027-01-01T09:00:00Z' },
    { type: 'user', timestamp: '2027-01-01T10:05:00Z' }, { type: 'assistant', timestamp: '2027-01-01T10:06:00Z' });
  agent('a2', { description: 'Capturar las pantallas' });
  agent('a3', { description: 'Ya terminó', finished: true });
  agent('a4', {});
  writeFileSync(join(subagents, 'agent-a5.meta.json'), '{ a medio escribir');
  const found = workingAgents([PROJECT], { env: AGENTS_ENV, now: Date.now() });
  ok('the project folder maps to its sessions folder', sessionsDirOf('/Users/x/Mi proyecto', AGENTS_ENV).endsWith('-Users-x-Mi-proyecto'));
  ok('working agents are listed oldest first, with their description', found.map((a) => a.what).join('|') === 'Capturar las pantallas|Agente sin descripción|Revisar las remesas');
  ok('each one carries the id of its file, to write to it', found.map((a) => a.id).join() === 'a2,a4,a1');
  ok('each one says since when, and its last sign of life', found[0].since === '2027-01-01T10:00:00Z' && !Number.isNaN(Date.parse(found[0].last)));
  ok('since when is its own task, not what it inherited from the session that launched it', found[2].since === '2027-01-01T10:05:00Z');
  ok('only the description comes out, not what was asked', !JSON.stringify(found).includes('encargo'));
  ok('a finished agent and a half-written file are left out', !found.some((a) => a.what === 'Ya terminó') && found.length === 3);
  ok('an agent silent for more than 15 minutes is left out', workingAgents([PROJECT], { env: AGENTS_ENV, now: Date.now() + 16 * 60 * 1000 }).length === 0);
  ok('a project without sessions, or a path that is not absolute, gives none', workingAgents([join(TMP, 'otro'), 'relativa'], { env: AGENTS_ENV, now }).length === 0);
  ok('project must be an absolute path', has(errorsOf({ ...minimal(), project: 'relativa/ruta' }), 'project:') && errorsOf({ ...minimal(), project: [PROJECT] }).length === 0);
}

// ----- las páginas -----
process.stdout.write('[report render]\n');
{
  const dir = freshDir('render');
  writeFileSync(join(dir, 'captures', 'fac-01.png'), PNG);
  const report = example();
  report.items[0].title = '<script>alert(1)</script>';
  report.title = 'Título con "comillas" & <b>';
  writeFileSync(join(dir, 'report.json'), JSON.stringify(report));
  const pages = renderSite(loadReport(dir));
  ok('four pages', Object.keys(pages).join() === 'index.html,plan.html,now.html,items.html');
  ok('text from the data is escaped', !pages['items.html'].includes('<script>alert(1)') && pages['items.html'].includes('&lt;script&gt;alert(1)'));
  ok('the title is escaped in <title> and <h1>', pages['items.html'].includes('<h1>Título con &quot;comillas&quot; &amp; &lt;b&gt;</h1>'));
  ok('the item with captures/<id>.png shows it', /id="fac-01"[^>]*>/.test(pages['items.html']) && /<article class="card" id="fac-01"[\s\S]*?<\/dl>[\s\S]*?<figure class="shot today">[\s\S]*?<\/article>/.test(pages['items.html']));
  ok('a card with nothing beside it is laid out across the width', /class="card" id="cfg-01"/.test(pages['items.html']));
  ok('every card can be folded: a button, and what identifies it on top', (pages['items.html'].match(/<div class="top"><button type="button" class="fold" aria-expanded="true" aria-label="Plegar o desplegar la tarjeta"/g) || []).length === 5);
  ok('where a task was taken from opens what the source says', /<div class="quote-body"><p class="from">Sacado de <b>Revisión de ejemplo\.docx<\/b> · apartado «Facturas»<\/p>/.test(pages['items.html']));
  ok('what is left to do comes first and the resolved ones last', ['id="changes"', 'id="decide"', 'id="resolved"'].map((k) => pages['items.html'].indexOf(`<section ${k}`)).every((at, i, all) => at > 0 && (i === 0 || at > all[i - 1])));
  // El resumen va encima de la lista, y cada número de su tabla lleva a su estado y su grupo.
  ok('the summary is above the list on the items page, and it is not on the index', /<section class="screen" id="overview">[\s\S]*<table class="summary">[\s\S]*<\/section>\n<div class="screen" id="list">\n<nav class="filters"/.test(pages['items.html']) && !pages['index.html'].includes('<table class="summary">') && pages['index.html'].includes('<h2>Resumen</h2>') && pages['index.html'].includes('href="items.html">Ver el resumen →</a>'));
  ok('its numbers lead to that status and that group, and its totals to the status', pages['items.html'].includes('href="items.html?view=closed&amp;group=Configuraci%C3%B3n"') && pages['items.html'].includes('href="items.html?view=closed"') && pages['items.html'].includes('href="items.html?view=all"'));
  const tab = (key) => pages['items.html'].match(new RegExp(`<button type="button" data-view="${key}"( hidden)?>([^<]*) <span[^>]*>(\\d+)</span>(?:<small>([^<]*)</small>)?`))?.slice(1).join('|');
  ok('a tab per status with the numbers of the table; what is resolved in part counts where it is left', tab('open') === '|Abiertas|3|' && tab('closed') === '|Cerradas o a la espera|1|' && tab('deferred') === ' hidden|Aplazadas|0|' && tab('resolved') === '|Resueltos|0|+1 en parte' && tab('all') === '|Todo|5|');
  ok('the counts are labels that lead to their tab, on the index and on the summary; what has none is not said', ['index.html', 'items.html'].every((name) => pages[name].includes('<p class="chips"><a class="tally c-open" href="items.html?view=open">3 abiertas</a><a class="tally c-closed" href="items.html?view=closed">1 cerrada o a la espera</a><a class="tally c-other" href="items.html?view=other">1 la lleva otro</a></p>')));
  ok('the agents go in «En marcha», under the tasks and with their own title', /<section data-part="in-progress" hidden>[\s\S]*data-line=[\s\S]*<h3>Agentes trabajando ahora<\/h3>[\s\S]*data-agents="boxes"[\s\S]*<section data-part="decided"/.test(pages['now.html']) && !pages['index.html'].includes('agents.html'));
  ok('the plan leads to the tasks and the tasks to the summary', pages['plan.html'].includes('<a class="next" href="now.html">Ver las tareas →</a>') && pages['now.html'].includes('<a class="next" href="items.html">Ver el resumen →</a>'));
  ok('every resolved box can be folded too', (pages['items.html'].match(/<article class="resolved[^>]*><div class="top"><button type="button" class="fold"/g) || []).length === (pages['items.html'].match(/<article class="resolved/g) || []).length && pages['items.html'].includes('<article class="resolved'));
  ok('every card carries the check against the code or says there was none',
    pages['items.html'].includes('La tabla sólo busca por texto') && pages['items.html'].includes('Sin verificar: no se ha leído el código.'));
  ok('the pages carry no reference to the data files', !/report\.json|answers\.json/.test(pages['items.html'].replace(/<script>[\s\S]*<\/script>/, '')));
  ok('the team\'s reply is labelled apart from the request', pages['items.html'].includes('<p class="reply">Respuesta de ejemplo: pendiente.</p>'));
  ok('the name on the bar leads to the index', pages['plan.html'].includes('<a class="brand" href="index.html"'));
  writeFileSync(join(dir, 'captures', 'fac-02.png'), PNG);
  const linked = renderSite(loadReport(dir))['now.html'];
  ok('a point shows its item: the source, the screen before with its date, the link to the card',
    /id="t-sufijo"[\s\S]*Lo que dice la fuente, tal cual[\s\S]*La pantalla antes del cambio \(\d\d\/\d\d\/\d{4}\)[\s\S]*items\.html#fac-02[\s\S]*id="t-subir"/.test(linked));
  rmSync(join(dir, 'captures', 'fac-02.png'));
  ok('Tareas goes in tabs, one part at a time', (linked.match(/<section data-part="[a-z-]+" hidden>/g) || []).length === 5 && linked.includes('<a href="#in-progress" data-tab="in-progress">En marcha <span data-running-count data-lines="1">1</span></a>'));
  ok('the index links straight to the tab', pages['index.html'].includes('href="now.html#in-progress"') && pages['index.html'].includes('href="now.html#decide"'));
  // Un punto que se vuelve a preguntar, con dos vueltas, y lo decidido con lo que se dijo.
  const talk = exampleToday();
  talk.points[1] = { ...talk.points[1], id: 't-subir-3', thread: [{ answer: 't-subir', reply: 'Subo sólo el front.' }, { answer: 't-subir-2', reply: 'Vale: <espero> al back.', date: '2027-01-02T10:05' }] };
  talk.decided = [{ n: 3, text: 'Primero.' }, { n: 4, text: 'Último.', answer: 't-subir' }];
  writeFileSync(join(dir, 'today.json'), JSON.stringify(talk));
  writeFileSync(join(dir, 'answers.json'), JSON.stringify({ answers: {
    't-subir': { id: 't-subir', question: '¿Subo?', option: 2, option_text: 'Todavía no', text: 'el back no', date: '2027-01-02T09:35:00' },
    't-subir-2': { id: 't-subir-2', question: '¿Subo?', option: null, option_text: null, text: '¿y el back?', date: '2027-01-02T10:00:00' } } }));
  talk.in_progress = [{ n: 1, text: 'Una', item: 'fac-01' }, ...[2, 3, 4, 5, 6, 7].map((n) => ({ n, text: `Tarea ${n}` }))];
  writeFileSync(join(dir, 'today.json'), JSON.stringify(talk));
  writeFileSync(join(dir, 'today.json'), JSON.stringify({ ...talk, review: [{ item: 'fac-02', where: 'Sin <subir>' }] }));
  const waiting = renderSite(loadReport(dir));
  ok('finished work goes in «Por revisar», folded, with what was done and its two answers', /<section data-part="review" hidden>[\s\S]*<article class="to-review folded" id="rev-fac-02">[\s\S]*Sin &lt;subir&gt;[\s\S]*Qué se ha hecho[\s\S]*data-option="1">Está bien<[\s\S]*data-option="2">Hay que cambiar algo</.test(waiting['now.html']));
  ok('and not in «Hecho»; the index says how many wait, and they are not questions', !/<section data-part="done" hidden>[\s\S]*#r_fac-02/.test(waiting['now.html']) && waiting['index.html'].includes('Por revisar: <span data-reviews="rev-fac-02">1</span>') && /data-nothing-left>Nada por revisar\.<\/p>/.test(pages['index.html']) && !waiting['index.html'].match(/data-questions="([^"]*)"/)[1].includes('rev-'));
  // Con contestación: se lee sin abrir la tarea, y el inicio la nombra.
  writeFileSync(join(dir, 'today.json'), JSON.stringify({ ...talk, review: [{ item: 'fac-02', id: 'rev-fac-02-2', thread: [{ answer: 'rev-fac-02', reply: 'Ya va en gris.' }] }] }));
  const replied = renderSite(loadReport(dir));
  ok('a reply on finished work is outside what folds, and the index names it', /<article class="to-review folded" id="rev-fac-02-2">[\s\S]*?Te he contestado[\s\S]*?<\/h4><\/div><div class="thread">[\s\S]*?Ya va en gris\.[\s\S]*?<div class="body">/.test(replied['now.html'])
    && /<li data-reviewed="rev-fac-02-2"><a href="now\.html#rev-fac-02-2">[^<]+<\/a><span class="new-mark">Te he contestado<\/span><\/li>/.test(replied['index.html']));
  writeFileSync(join(dir, 'today.json'), JSON.stringify(talk));
  const threaded = renderSite(loadReport(dir));
  ok('a task in progress leads to what was asked', threaded['now.html'].includes('Una <a class="asks" href="items.html#fac-01">Ver qué piden</a></li>'));
  ok('the index shows five tasks at most and says how many more', threaded['index.html'].includes('nº 5: Tarea 5</li></ul><p class="rest">y 2 más</p>'));
  ok('asked again: the last round in sight, what they said and the reply marked new',
    /<div class="thread"><details><summary>Lo hablado antes \(1\)<\/summary>[\s\S]*Todavía no · «el back no»[\s\S]*<\/details><div class="you"><p class="who">Tú · 02\/01 a las 10:00<\/p><p>«¿y el back\?»<\/p><\/div><div class="me"><p class="who">Te contesto · 02\/01 a las 10:05<span class="new-mark">Nuevo<\/span><\/p><p>Vale: &lt;espero&gt; al back\.<\/p>/.test(threaded['now.html']));
  ok('asked again: the point and its line on the index are tagged', threaded['now.html'].includes('<span class="new-mark">Te he contestado</span></header>') && threaded['index.html'].includes('</a><span class="new-mark">Te he contestado</span></li>'));
  ok('decided: the latest on top, with what was said and when', /Último\.<span class="you-said">Dijiste, el 02\/01 a las 9:35: Todavía no · «el back no»<\/span><\/li><li><b>nº 3<\/b>Primero\./.test(threaded['now.html']));
  writeFileSync(join(dir, 'today.json'), JSON.stringify(exampleToday()));
  rmSync(join(dir, 'answers.json'));
  // Datos de un reporte real: varias capturas de la fuente, en su orden, y una cita cuya respuesta se quitó.
  for (const name of ['s1.png', 's2.png', 's3.png']) writeFileSync(join(dir, 'captures', name), PNG);
  const real = example();
  real.items[0].task.quote = ['Primer párrafo.', { image: 'captures/s1.png' }, 'Segundo párrafo.'];
  real.items[0].capture = { ...real.items[0].capture, source: ['captures/s2.png', 'captures/s3.png'], steps: 'Entrar por el menú.', mark: 'La cabecera de la tabla.' };
  writeFileSync(join(dir, 'report.json'), JSON.stringify(real));
  const cut = exampleToday();
  cut.points[1] = { ...cut.points[1], id: 't-subir-2', thread: [{ answer: 't-subir', reply: 'Subo sólo el front.' }] };
  cut.decided = [{ n: 3, text: 'Decidido.', answer: 't-subir' }];
  writeFileSync(join(dir, 'today.json'), JSON.stringify(cut));
  const loadedReal = loadReport(dir);
  const realPages = renderSite(loadedReal);
  ok('several source captures show, the one in the quote in its place', /Primer párrafo\.<\/p><figure class="shot src">[\s\S]*?captures\/s1\.png[\s\S]*?<p>Segundo párrafo\.<\/p><figure class="shot src">[\s\S]*?captures\/s2\.png[\s\S]*?captures\/s3\.png/.test(realPages['items.html']));
  ok('how to get to the screen and what to look at are on the card', realPages['items.html'].includes('<b>Cómo llegar:</b> Entrar por el menú.') && realPages['items.html'].includes('<b>Qué mirar:</b> La cabecera de la tabla.'));
  ok('a quoted answer that was removed does not stop the report', loadedReal.errors.length === 0 && loadedReal.warnings.length === 2
    && realPages['now.html'].includes('<div class="thread"><div class="me">') && realPages['now.html'].includes('Decidido.</li>'));
  writeFileSync(join(dir, 'report.json'), JSON.stringify(report));
  writeFileSync(join(dir, 'today.json'), JSON.stringify(exampleToday()));
  ok('in progress: each line by hand can take a note, and unsent notes have a place', pages['now.html'].includes('<li data-line="') && pages['now.html'].includes('<div class="notes-review" data-review hidden><h3>Para la revisión</h3>') && pages['now.html'].includes('<div class="notes-review" data-answered-notes hidden><h3>Tus comentarios</h3>'));
  ok('the page is called Tareas on the bar, its title and its heading, and its file is still now.html', pages['now.html'].includes('<h1>Tareas</h1>') && /<title>Tareas · /.test(pages['now.html']) && /<a href="now\.html"[^>]*>Tareas/.test(pages['index.html']) && !Object.values(pages).some((html) => html.replace(/<(script|style)>[\s\S]*?<\/\1>/g, '').includes('Tratando')));
  ok('first write: four files', writeSite(dir, pages).length === 4);
  ok('site/ and its pages are for their owner only', process.platform === 'win32' || ((statSync(join(dir, 'site')).mode & 0o777) === 0o700 && (statSync(join(dir, 'site', 'index.html')).mode & 0o777) === 0o600));
  ok('second write: nothing changes', writeSite(dir, pages).length === 0);

  rmSync(join(dir, 'today.json'));
  const alone = renderSite(loadReport(dir));
  ok('without today.json the four pages are still there', Object.keys(alone).length === 4 && alone['plan.html'].includes('Sin plan por ahora.'));
  ok('without points, the question of a card still counts on the bar and on the index', alone['index.html'].includes('data-unanswered title="Preguntas sin contestar">1<') && alone['index.html'].includes('<li data-question="fis-01"><a href="now.html#fis-01">'));
  ok('the question of a card is in Tareas too, with the same id', /<section data-part="decide">\s*<article class="point" id="fis-01" data-from-item>[\s\S]*<form class="q" data-id="fis-01"/.test(alone['now.html']) && alone['now.html'].includes('<a href="#decide" data-tab="decide">Para decidir <span data-unanswered>1</span></a>'));
  ok('and the page can say there is nothing left once it is answered', alone['now.html'].includes('<p class="empty-state" data-nothing-to-decide hidden>Nada por decidir ahora.</p>') && pages['now.html'].includes('<p class="empty-state" data-nothing-to-decide hidden>'));
  ok('Decidido has a place for what was answered and not picked up yet, and its tab can count it', pages['now.html'].includes('<ul class="plain-list waiting-session" data-answered-waiting hidden></ul>') && /data-tab="decided">Decidido <span data-decided-count data-lines="\d+">/.test(pages['now.html']));
  ok('the index sends to answer only when something waits', pages['index.html'].includes('data-go-answer>Contestar en Tareas →</a><a class="go" href="now.html#in-progress" data-go-running hidden>'));
  const noQuestions = example(); noQuestions.items = noQuestions.items.filter((it) => !it.question);
  writeFileSync(join(dir, 'report.json'), JSON.stringify(noQuestions));
  ok('with no question anywhere the badge is hidden', renderSite(loadReport(dir))['index.html'].includes('data-unanswered title="Preguntas sin contestar" hidden>0<'));
  ok('and the index sends to what is in progress, not to answer', renderSite(loadReport(dir))['index.html'].includes('data-go-answer hidden>Contestar en Tareas →</a><a class="go" href="now.html#in-progress" data-go-running>Ver lo que está en marcha →</a>'));
}

// ----- el servidor -----
process.stdout.write('[report server]\n');
{
  const dir = freshDir('server');
  writeFileSync(join(dir, 'captures', 'fac-01.png'), PNG);
  writeFileSync(join(dir, 'captures', 'notes.txt'), 'no es una imagen');
  const server = createReportServer(dir, { port: 0, watchMs: 0 });
  const { port, errors } = await server.listen();
  const here = `127.0.0.1:${port}`;
  // http.request y no fetch: hay que poder mentir en Host, y pedir rutas sin normalizar.
  const call = (path, { method = 'GET', headers = {}, body } = {}) => new Promise((done, failed) => {
    const req = request({ host: '127.0.0.1', port, path, method, headers: { Host: here, ...headers } }, (res) => {
      const chunks = [];
      res.on('data', (c) => chunks.push(c));
      res.on('end', () => {
        const text = Buffer.concat(chunks).toString('utf8');
        let data = null;
        try { data = JSON.parse(text); } catch { /* no es JSON */ }
        done({ status: res.statusCode, type: res.headers['content-type'] || '', text, data });
      });
    });
    req.on('error', failed);
    if (body !== undefined) req.write(body);
    req.end();
  });
  const post = (payload, headers = { 'Content-Type': 'application/json' }) => call('/api/answers', { method: 'POST', headers, body: JSON.stringify(payload) });
  // Lo que manda la página: además de la respuesta, la pregunta y la opción que enseñaba.
  const shown = (id, option) => { const q = readQuestions(dir).get(id); return { question: q.text, option_text: option ? q.options[option - 1] : null, mark: q.mark }; };
  const reply = (payload) => post({ ...shown(payload.id, payload.option), ...payload });

  ok('it builds on start', errors.length === 0 && existsSync(join(dir, 'site', 'items.html')));
  ok('/ is the index', (await call('/')).text.includes('data-page="index"'));
  ok('the four pages are served', (await Promise.all(['index', 'plan', 'now', 'items'].map((p) => call(`/${p}.html`)))).every((r) => r.status === 200 && r.type.startsWith('text/html')));
  ok('a capture is served as an image', (await call('/captures/fac-01.png')).type === 'image/png');

  // Sólo las páginas y las imágenes: los datos no salen como ficheros.
  for (const path of ['/report.json', '/today.json', '/answers.json', '/site/', '/site/index.html', '/captures/', '/captures/notes.txt',
    '/captures/../report.json', '/captures/%2e%2e/report.json', '/captures/..%2Freport.json', '/captures/%2e%2e/captures/%2e%2e/site/index.html.png', '/.git/config']) {
    ok(`${path} is not served`, (await call(path)).status === 404);
  }

  // A quién se atiende.
  const evil = { Host: `evil.example:${port}` };
  ok('another Host gets no page', (await call('/items.html', { headers: evil })).status === 403);
  ok('another Host gets no capture', (await call('/captures/fac-01.png', { headers: evil })).status === 403);
  ok('another Host gets no answers', (await call('/api/answers', { headers: evil })).status === 403);
  ok('localhost is the page too', (await call('/items.html', { headers: { Host: `localhost:${port}` } })).status === 200);
  ok('another Origin is rejected', (await call('/api/answers', { headers: { Origin: 'http://evil.example' } })).status === 403);
  ok('a capture embedded by another site is rejected', (await call('/captures/fac-01.png', { headers: { 'Sec-Fetch-Site': 'cross-site', 'Sec-Fetch-Mode': 'no-cors', 'Sec-Fetch-Dest': 'image' } })).status === 403);
  ok('a page framed by another site is rejected', (await call('/items.html', { headers: { 'Sec-Fetch-Site': 'cross-site', 'Sec-Fetch-Mode': 'navigate', 'Sec-Fetch-Dest': 'iframe' } })).status === 403);
  ok('a page opened from a link elsewhere is served', (await call('/items.html', { headers: { 'Sec-Fetch-Site': 'cross-site', 'Sec-Fetch-Mode': 'navigate', 'Sec-Fetch-Dest': 'document' } })).status === 200);
  ok('a page cannot be written to', (await call('/items.html', { method: 'POST' })).status === 405);

  // Respuestas.
  const saved = await reply({ id: 'fis-01', option: 1, text: '  con matiz ' });
  ok('a valid answer is saved with the wording of the moment', saved.status === 200 && saved.data.answer.option_text === 'Sí: como el dibujo' && saved.data.answer.text === 'con matiz' && saved.data.answer.question === '¿Se pone la línea del haber al revés?');
  ok('a point of today.json can be answered too', (await reply({ id: 't-subir', option: 2 })).data.answer.option_text === 'Todavía no');
  writeFileSync(join(dir, 'today.json'), JSON.stringify({ ...exampleToday(), review: [{ item: 'fac-02' }] }));
  const verdict = await reply({ id: 'rev-fac-02', option: 1 });
  ok('the go-ahead is saved like any other answer', verdict.status === 200 && verdict.data.answer.option_text === 'Está bien' && verdict.data.answer.question.startsWith('¿Está bien cómo quedó «'));
  // El visto bueno es para lo que se tenía delante: si cambia después, vuelve a estar por revisar.
  const mark = (change = () => {}) => { const r = example(); const it = r.items.find((x) => x.id === 'fac-02'); change(it, r); writeFileSync(join(dir, 'report.json'), JSON.stringify(r)); return reviewMark(dir, it); };
  const onPage = async () => { const { answers, outdated } = (await call('/api/answers')).data; return answers['rev-fac-02'] ? 'given' : outdated['rev-fac-02'] ? 'outdated' : 'none'; };
  const cliStale = async () => { let out = ''; await main(['answers', dir], (line) => { out += line; }); return JSON.parse(out).answered.find((a) => a.id === 'rev-fac-02').stale; };
  ok('the go-ahead keeps the fingerprint of what was shown, and stands while nothing changes', verdict.data.answer.mark === mark() && await onPage() === 'given' && await cliStale() === null);
  for (const [what, change] of [['what was done', (it) => { it.resolved.done += ' Y otra cosa.'; }], ['how it was checked', (it) => { it.resolved.checked = 'A ojo.'; }],
    ['what remains', (it) => { delete it.resolved.remaining; }], ['the captures', (it) => { it.resolved.captures = ['captures/fac-01.png']; }]]) {
    mark(change);
    ok(`after the go-ahead changes ${what}: it no longer stands, on the page or in answers`, await onPage() === 'outdated' && await cliStale() === 'content-changed');
  }
  const withShot = (it) => { it.resolved.captures = ['captures/fac-02.after-1.png']; };
  writeFileSync(join(dir, 'captures', 'fac-02.after-1.png'), PNG);
  const first = mark(withShot);
  writeFileSync(join(dir, 'captures', 'fac-02.after-1.png'), Buffer.concat([PNG, Buffer.from('otra')]));
  ok('a capture taken again under the same name is another one', mark(withShot) !== first);
  ok('something else in the item does not count', mark((it) => { it.note = 'Una nota.'; it.status = 'deferred'; }) === mark());
  mark((it) => { it.resolved.done = 'Otra cosa.'; });
  const late = await post({ id: 'rev-fac-02', option: 1, question: verdict.data.answer.question, option_text: 'Está bien', mark: verdict.data.answer.mark });
  ok('a go-ahead from a page that shows the work as it was → 409', late.status === 409 && late.data.error.includes('ha cambiado') && await onPage() === 'outdated');
  ok('looked at again, it stands', (await reply({ id: 'rev-fac-02', option: 1 })).status === 200 && await onPage() === 'given' && await cliStale() === null);
  await reply({ id: 'rev-fac-02', option: 2, text: 'el borde' });
  mark();
  ok('a change asked for is not undone by making it', await onPage() === 'given' && await cliStale() === null);
  const old = JSON.parse(readFileSync(join(dir, 'answers.json'), 'utf8'));
  old.answers['rev-fac-02'] = { ...verdict.data.answer, mark: undefined };
  writeFileSync(join(dir, 'answers.json'), JSON.stringify(old));
  mark((it) => { it.resolved.done = 'Otra cosa.'; });
  ok('a go-ahead from before there were fingerprints stands as it did', await onPage() === 'given' && await cliStale() === null);
  mark();
  rmSync(join(dir, 'captures', 'fac-02.after-1.png'));
  await call('/api/answers?id=rev-fac-02', { method: 'DELETE' });
  writeFileSync(join(dir, 'today.json'), JSON.stringify(exampleToday()));
  ok('text alone is an answer', (await reply({ id: 't-sufijo', text: 'depende' })).data.answer.option === null);
  ok('an option that is not a position → 400', (await reply({ id: 'fis-01', option: '1' })).status === 400 && (await reply({ id: 'fis-01', option: 0 })).status === 400);
  ok('neither option nor text → 400', (await reply({ id: 'fis-01', text: '   ' })).status === 400);
  // Los datos cambian con la página abierta: se guarda lo que la persona tenía delante, o nada.
  const before = readFileSync(join(dir, 'answers.json'), 'utf8');
  const turned = example();
  const asked = turned.items.find((it) => it.id === 'fis-01').question;
  const seen = shown('fis-01', 1);
  const changeTo = (change) => { Object.assign(asked, change); writeFileSync(join(dir, 'report.json'), JSON.stringify(turned)); };
  const refusedAs = async (payload) => { const r = await post({ id: 'fis-01', ...payload }); return r.status === 409 && r.data.error.includes('ha cambiado') && readFileSync(join(dir, 'answers.json'), 'utf8') === before; };
  changeTo({ options: [...asked.options].reverse() });
  ok('the options turned round since the page was opened → 409, and nothing is written', await refusedAs({ ...seen, option: 1 }));
  ok('the wording the person saw, in its new place, is saved', (await post({ id: 'fis-01', ...seen, option: 2 })).data.answer.option_text === seen.option_text);
  writeFileSync(join(dir, 'answers.json'), before);
  changeTo({ options: [seen.option_text] .concat('Otra') });
  ok('an option that is no longer there → 409', await refusedAs({ ...seen, option: 3, option_text: 'La tercera' }));
  changeTo({ text: '¿Se quita la línea del haber?' });
  ok('another question with the same option → 409', await refusedAs({ ...seen, option: 1 }));
  ok('text alone for another question → 409', await refusedAs({ question: seen.question, text: 'depende' }));
  ok('without saying what the page showed → 409', await refusedAs({ option: 1 }) && await refusedAs({ text: 'depende' }));
  changeTo({ text: 'Con  dos espacios\r\ny un salto' });
  ok('spaces and line breaks do not count as a change: the browser rewrites them', (await post({ id: 'fis-01', option: 1, option_text: seen.option_text, question: 'Con dos espacios\ny un salto' })).status === 200);
  writeFileSync(join(dir, 'answers.json'), before);
  writeFileSync(join(dir, 'report.json'), JSON.stringify(example()));
  ok('an item without a question → 404', (await post({ id: 'fac-01', option: 1 })).status === 404);
  ok('not JSON → 415', (await post({ id: 'fis-01', option: 1 }, { 'Content-Type': 'text/plain' })).status === 415);
  ok('too long → 413 or 400', [400, 413].includes((await post({ id: 'fis-01', text: 'x'.repeat(30000) })).status));
  ok('answers are listed', Object.keys((await call('/api/answers')).data.answers).sort().join() === 'fis-01,t-subir,t-sufijo');
  ok('an answer is removed', (await call('/api/answers?id=t-subir', { method: 'DELETE' })).data.removed === 't-subir' && !(await call('/api/answers')).data.answers['t-subir']);

  // Notas a los agentes: la página las guarda, y sólo quita las que aún no se han pasado.
  const note = (payload, headers = { 'Content-Type': 'application/json' }) => call('/api/messages', { method: 'POST', headers, body: JSON.stringify(payload) });
  ok('state: no notes yet', (await call('/api/state')).data.messages === '' && (await call('/api/messages')).data.messages.length === 0);
  const sent = await note({ agent: { id: 'a1', what: 'Revisar las remesas' }, text: '  Revisa también los bordes. ' });
  ok('a note to an agent is saved as sent, with its id and the time', sent.status === 200 && /^m-[0-9a-f]{8}$/.test(sent.data.message.id) && sent.data.message.status === 'sent'
    && sent.data.message.text === 'Revisa también los bordes.' && sent.data.message.agent.id === 'a1' && sent.data.message.line === null && /^\d{4}-\d\d-\d\dT/.test(sent.data.message.date));
  const onLine = await note({ line: { n: 3, text: 'Subiendo el front' }, text: 'Espera al back.' });
  ok('a note can go to a line written by hand', onLine.data.message.line.text === 'Subiendo el front' && onLine.data.message.agent === null);
  ok('a note without text, without a target or with a strange agent id → 400', (await note({ agent: { id: 'a1', what: 'x' }, text: '  ' })).status === 400
    && (await note({ text: 'hola' })).status === 400 && (await note({ agent: { id: '../../x', what: 'x' }, text: 'hola' })).status === 400);
  ok('a note that is too long → 400 or 413', [400, 413].includes((await note({ agent: { id: 'a1', what: 'x' }, text: 'x'.repeat(2001) })).status));
  ok('another Host or Origin cannot read or write notes', (await call('/api/messages', { headers: evil })).status === 403
    && (await note({ agent: { id: 'a1', what: 'x' }, text: 'hola' }, { 'Content-Type': 'application/json', Origin: 'http://evil.example' })).status === 403);
  ok('messages.json is for its owner only and is not served', process.platform === 'win32' || (statSync(join(dir, 'messages.json')).mode & 0o777) === 0o600);
  ok('/messages.json is not served', (await call('/messages.json')).status === 404);
  ok('state: the notes changed', (await call('/api/state')).data.messages !== '');
  const passed = updateMessage(dir, sent.data.message.id, { status: 'delivered', reply: ' Hecho así. ' });
  ok('the session marks it as passed on and replies', passed.status === 'delivered' && passed.reply.text === 'Hecho así.' && /^\d{4}/.test(passed.delivered)
    && (await call('/api/messages')).data.messages[0].status === 'delivered');
  ok('done keeps when it was passed on', (() => { const m = updateMessage(dir, sent.data.message.id, { status: 'done' }); return m.status === 'done' && m.delivered === passed.delivered && !!m.done && m.reply.text === 'Hecho así.'; })());
  ok('a note already passed on cannot be removed from the page', (await call(`/api/messages?id=${sent.data.message.id}`, { method: 'DELETE' })).status === 409);
  ok('with hide=1 it goes out of sight and stays in the file, with the time', (await call(`/api/messages?hide=1&id=${sent.data.message.id}`, { method: 'DELETE' })).status === 200
    && /^\d{4}-\d\d-\d\dT/.test(readMessages(dir).find((m) => m.id === sent.data.message.id).hidden));
  ok('a new reply brings it back', updateMessage(dir, sent.data.message.id, { reply: 'Hecho así.' }).hidden === undefined && readMessages(dir).find((m) => m.id === sent.data.message.id).hidden === undefined);
  ok('a note still waiting can be removed', (await call(`/api/messages?id=${onLine.data.message.id}`, { method: 'DELETE' })).status === 200 && readMessages(dir).length === 1 && removeMessage(dir, 'nope') === false);
  let refusedUpdate = '';
  try { updateMessage(dir, 'nope', { status: 'done' }); } catch (e) { refusedUpdate = e.message; }
  ok('marking a note that does not exist says so', refusedUpdate.includes('no note "nope"'));
  writeFileSync(join(dir, 'messages.json'), 'roto');
  ok('a broken messages.json is not overwritten', (await note({ agent: { id: 'a1', what: 'x' }, text: 'hola' })).status === 500 && readFileSync(join(dir, 'messages.json'), 'utf8') === 'roto');
  rmSync(join(dir, 'messages.json'));
  ok('addMessage works without the server too', addMessage(dir, { agent: { id: 'a2', what: 'Capturar' }, text: 'x' }).status === 'sent');

  // Sin proyecto no hay agentes; con él, salen en el estado que piden las páginas.
  ok('state: no project, no agents', (await call('/api/state')).data.agents.length === 0);
  process.env.CLAUDE_CONFIG_DIR = AGENTS_ENV.CLAUDE_CONFIG_DIR;
  writeFileSync(join(dir, 'report.json'), JSON.stringify({ ...example(), project: PROJECT }));
  server.rebuild();
  await new Promise((r) => setTimeout(r, 1100));
  ok('state: the agents working in the report\'s project', (await call('/api/state')).data.agents.map((a) => a.what).join('|') === 'Capturar las pantallas|Agente sin descripción|Revisar las remesas');
  delete process.env.CLAUDE_CONFIG_DIR;
  const state = (await call('/api/state')).data;
  const stamp = async (page) => (await call(`/${page}.html`)).text.match(/data-build="([0-9a-f]{16})"/)?.[1];
  ok('state: each page is known by the stamp it carries, so a page can tell that it is old', (await Promise.all(Object.keys(state.pages).map(async (page) => await stamp(page) === state.pages[page]))).every(Boolean));
  const oldStamp = state.pages.items;
  writeFileSync(join(dir, 'report.json'), JSON.stringify({ ...example(), project: PROJECT, intro: 'Otra introducción.' }));
  server.rebuild();
  ok('state: another content, another stamp; the same content, the same', (await call('/api/state')).data.pages.items !== oldStamp && (await call('/api/state')).data.pages.items === await stamp('items'));
  ok('state: the four pages, the answers and no error', Object.keys(state.pages).join() === 'index,plan,now,items' && state.answers !== '' && state.error === '');

  // Datos rotos: se dice, no se corta la conexión y no se pisa nada.
  const good = readFileSync(join(dir, 'report.json'), 'utf8');
  writeFileSync(join(dir, 'report.json'), '{');
  const refused = await post({ id: 'fis-01', option: 2 });
  ok('saving with a broken report.json → 500 with a message', refused.status === 500 && refused.data.error.includes('no se pueden leer'));
  server.rebuild();
  ok('state carries the error and the pages stay', (await call('/api/state')).data.error.includes('report.json') && (await call('/items.html')).status === 200);
  writeFileSync(join(dir, 'report.json'), good);
  server.rebuild();
  ok('fixed data clears the error', (await call('/api/state')).data.error === '');
  writeFileSync(join(dir, 'answers.json'), 'roto');
  ok('a broken answers.json is not overwritten', (await reply({ id: 'fis-01', option: 2 })).status === 500 && readFileSync(join(dir, 'answers.json'), 'utf8') === 'roto');
  await server.close();
}

// ----- los colores: todo texto se lee sobre su fondo (contraste 4,5 o más) -----
{
  const css = readFileSync(join(ROOT, 'scripts', 'report-assets', 'report.css'), 'utf8');
  const color = (name) => css.match(new RegExp(`--${name}:(#[0-9a-f]{6})`))[1];
  const light = (hex) => { const [r, g, b] = [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16) / 255).map((v) => (v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4)); return 0.2126 * r + 0.7152 * g + 0.0722 * b; };
  const contrast = (a, b) => { const [x, y] = [light(color(a)), light(color(b))].sort((m, n) => n - m); return (x + 0.05) / (y + 0.05); };
  const pairs = [...['missing', 'partial', 'claimed', 'decide', 'ok', 'neutral'].map((k) => [`${k}-fg`, `${k}-bg`]),
    ...['ink', 'muted', 'ok-fg', 'decide-fg', 'partial-fg'].flatMap((k) => [[k, 'box'], [k, 'bg']]), ['muted', 'brand-bg']];
  const weak = pairs.filter(([a, b]) => contrast(a, b) < 4.5).map(([a, b]) => `${a}/${b} ${contrast(a, b).toFixed(2)}`);
  ok(`every text colour reads on its background${weak.length ? `: ${weak.join(', ')}` : ''}`, weak.length === 0);
}

// ----- el CLI -----
process.stdout.write('[report cli]\n');
{
  const run = async (...argv) => { const out = []; let code; try { code = await main(argv, (l) => out.push(l)); } catch (e) { code = 1; out.push(`threw: ${e.message}`); } return { code, out: out.join('\n') }; };
  const made = await run('init', 'prueba', '--title', 'Una prueba');
  const dir = join(TMP, 'data', 'reports', 'prueba');
  ok('init creates the folder in the data dir', made.code === 0 && existsSync(join(dir, 'report.json')) && existsSync(join(dir, 'captures')));
  ok('init twice refuses', (await run('init', 'prueba')).out.includes('already has a report.json'));
  const empty = await run('check', 'prueba');
  ok('the skeleton is not a report yet', empty.code === 1 && empty.out.includes('at least one item'));
  ok('list shows it', (await run('list')).out.includes('prueba\tUna prueba'));
  ok('path prints the folder', (await run('path', 'prueba')).out === dir);

  writeFileSync(join(dir, 'report.json'), JSON.stringify(example()));
  const checked = await run('check', 'prueba');
  ok('check: ok, and what the pattern still lacks', checked.code === 0 && checked.out.includes('unchecked: lab-01') && checked.out.includes('no capture yet: fac-01'));
  const image = join(TMP, 'pantalla.png');
  writeFileSync(image, PNG);
  ok('shot files the capture of the item', (await run('shot', 'prueba', 'fac-01', image)).code === 0 && existsSync(join(dir, 'captures', 'fac-01.png')));
  ok('shot --after names the file to list', (await run('shot', 'prueba', 'fac-02', image, '--after')).out.includes('captures/fac-02.after-1.png'));
  ok('shot refuses an id that is not an item', (await run('shot', 'prueba', 'nope', image)).out.includes('not an item'));
  ok('check sees the new capture', !(await run('check', 'prueba')).out.includes('fac-01,'));
  const built = await run('build', 'prueba');
  ok('build writes site/', built.code === 0 && existsSync(join(dir, 'site', 'index.html')));
  const answers = JSON.parse((await run('answers', 'prueba')).out);
  ok('answers: nothing answered, one question waiting', answers.answered.length === 0 && answers.unanswered.map((u) => u.id).join() === 'fis-01');
  ok('a path works as well as a name', (await run('check', dir)).code === 0);
  ok('mark-script prints the script that marks a screen', existsSync((await run('mark-script')).out) && (await run('mark-script')).out.endsWith('mark.js'));
  // Las notas para los agentes: las que esperan, marcarlas y contestar.
  const first = addMessage(dir, { agent: { id: 'a1', what: 'Revisar las remesas' }, text: 'Mira también los bordes.' });
  const waitingNotes = JSON.parse((await run('messages', 'prueba')).out);
  ok('messages prints the notes that wait, with the agent\'s id', waitingNotes.messages.length === 1 && waitingNotes.messages[0].agent.id === 'a1' && waitingNotes.messages[0].text === 'Mira también los bordes.');
  ok('messages --wait returns at once when one waits', JSON.parse((await run('messages', 'prueba', '--wait')).out).messages.length === 1);
  const marked = await run('message', 'prueba', first.id, '--status', 'delivered', '--reply', 'Lo miro al acabar la tabla.');
  ok('message marks it and replies', marked.code === 0 && JSON.parse(marked.out).status === 'delivered' && JSON.parse(marked.out).reply.text === 'Lo miro al acabar la tabla.');
  ok('once passed on it no longer waits, and --all still shows it', JSON.parse((await run('messages', 'prueba')).out).messages.length === 0 && JSON.parse((await run('messages', 'prueba', '--all')).out).messages.length === 1);
  let usage = '';
  try { await main(['message', 'prueba', first.id, '--status', 'read']); } catch (e) { usage = e.message; }
  ok('message refuses a status that is not one', usage.includes('delivered or done'));
  ok('message refuses an id that is not a note', (await run('message', 'prueba', 'm-nope', '--status', 'done')).out.includes('no note "m-nope"'));
  ok('an unknown command fails', (await run('nope')).code === 1);
  // Con la salida cortada no revienta (EPIPE): `tandem-report answers … | head -1`.
  if (process.platform !== 'win32') {
    let piped = '';
    try { piped = execFileSync('sh', ['-c', `node "${join(ROOT, 'scripts', 'report.mjs')}" answers "${dir}" 2>&1 | head -1`], { encoding: 'utf8', env: process.env }); } catch (e) { piped = `failed: ${e.message}`; }
    ok('a cut output does not crash the command', piped.trim() === '{');
  }
}

// ── Las notas, con varios escribiendo a la vez ─────────────────────────────────
{
  const locks = (dir) => readdirSync(dir).filter((f) => /\.(lock|break|tmp)$/.test(f));
  // Cinco procesos: cuatro añaden 40 notas cada uno mientras otro marca 40 que ya estaban.
  const crowd = async (dir) => {
    const marks = Array.from({ length: 40 }, (_, i) => ({ id: `m-${i}`, agent: { id: 'a1', what: 'x' }, line: null, text: `${i}`, date: '2027-01-01T10:00:00', status: 'sent' }));
    writeFileSync(join(dir, 'messages.json'), JSON.stringify({ messages: marks }));
    const code = `const { addMessage, updateMessage } = await import(process.argv[1]); const [, , dir, who] = process.argv;
      for (let i = 0; i < 40; i++) { if (who === 'mark') updateMessage(dir, 'm-' + i, { status: 'done' }); else addMessage(dir, { agent: { id: 'a1', what: 'x' }, text: who + ' ' + i }); }`;
    const codes = await Promise.all(['a', 'b', 'c', 'd', 'mark'].map((who) => new Promise((done) => {
      spawn(process.execPath, ['--input-type=module', '-e', code, new URL('../scripts/report-messages.mjs', import.meta.url).href, dir, who], { stdio: ['ignore', 'ignore', 'inherit'] }).on('exit', done);
    })));
    const now = readMessages(dir);
    return { failed: codes.filter(Boolean).length, added: new Set(now.filter((m) => /^[a-d] /.test(m.text)).map((m) => m.text)).size, marked: now.filter((m) => m.status === 'done').length };
  };
  const [together, abandoned] = ['notas-a-la-vez', 'notas-turno-abandonado'].map(freshDir);
  // El de un proceso que murió con el turno cogido.
  writeFileSync(join(abandoned, 'messages.json.lock'), '1-de-otro');
  const [a, b] = await Promise.all([crowd(together), crowd(abandoned)]);
  ok('five processes writing notes at once: none is lost, nor any mark', a.failed === 0 && a.added === 160 && a.marked === 40);
  ok('the same when one died holding the turn: it is released, and still none is lost', b.failed === 0 && b.added === 160 && b.marked === 40);
  ok('nothing of the turns is left behind', locks(together).length === 0 && locks(abandoned).length === 0);

  const { LockError, withFileLock } = await import('../scripts/file-lock.mjs').catch(() => ({}));
  const file = join(TMP, 'turnos.json');
  const refused = (fn) => { try { fn(); return false; } catch (e) { return e instanceof LockError; } };
  ok('an error while holding the turn releases it', (() => { try { withFileLock(file, () => { throw new Error('x'); }); } catch { /* el de dentro */ } return !existsSync(`${file}.lock`); })());
  ok('who lost the turn cannot write, and does not release the one of another', refused(() => withFileLock(file, (check) => { writeFileSync(`${file}.lock`, 'otro'); check(); }))
    && readFileSync(`${file}.lock`, 'utf8') === 'otro');
  let worked = false;
  ok('while another holds it, it waits and in the end says so, without writing', refused(() => withFileLock(file, () => { worked = true; }, { staleMs: 5000, limitMs: 60 })) && !worked && existsSync(`${file}.lock`));
  ok('the same mark for too long is an abandoned turn', withFileLock(file, () => 'hecho', { staleMs: 40, limitMs: 2000 }) === 'hecho' && !existsSync(`${file}.lock`));
}

rmSync(TMP, { recursive: true, force: true });
process.stdout.write(`\nreport: ${pass} ok, ${fail} failures\n`);
process.exit(fail ? 1 : 0);
