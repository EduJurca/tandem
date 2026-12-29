#!/usr/bin/env node
// report-e2e.mjs — el reporte en un Chrome de verdad (headless, perfil temporal, sin tocar el de
// tandem): las cuatro páginas cargan sin errores, se contesta y se quita una respuesta, los filtros
// filtran y la página se rehace sola al cambiar los datos.
// Uso: node tests/report-e2e.mjs   (TANDEM_CHROME_BIN / TANDEM_CHROME_ARGS como el resto de e2e;
// REPORT_E2E_SHOTS=<carpeta> guarda una captura de cada página.)

import { spawn } from 'node:child_process';
import { cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { browserWsUrl, connect } from '../scripts/cdp.mjs';
import { localIso, readMessages, updateMessage } from '../scripts/report-messages.mjs';
import { createReportServer } from '../scripts/report-server.mjs';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const SHOTS = process.env.REPORT_E2E_SHOTS || '';
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

let pass = 0; let fail = 0;
function ok(desc, cond) {
  if (cond) { pass++; process.stdout.write(`  ✓ ${desc}\n`); }
  else { fail++; process.stdout.write(`  ✗ ${desc}\n`); }
}

function chromeBin() {
  if (process.env.TANDEM_CHROME_BIN) return process.env.TANDEM_CHROME_BIN;
  const candidates = [
    '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
    '/Applications/Chromium.app/Contents/MacOS/Chromium',
    '/usr/bin/google-chrome', '/usr/bin/google-chrome-stable', '/usr/bin/chromium', '/usr/bin/chromium-browser',
  ];
  return candidates.find((c) => existsSync(c)) || null;
}

async function until(fn, what, ms = 8000) {
  const end = Date.now() + ms;
  for (;;) {
    const v = await fn();
    if (v) return v;
    if (Date.now() > end) throw new Error(`timeout waiting for: ${what}`);
    await sleep(100);
  }
}

const bin = chromeBin();
if (!bin) { process.stdout.write('report-e2e: no Chrome found (set TANDEM_CHROME_BIN): skipped\n'); process.exit(0); }

const tmp = mkdtempSync(join(tmpdir(), 'tandem-report-e2e-'));
const dir = join(tmp, 'report');
cpSync(join(ROOT, 'examples', 'report'), dir, { recursive: true });
mkdirSync(join(dir, 'captures'));
if (SHOTS) mkdirSync(SHOTS, { recursive: true });

const extra = (process.env.TANDEM_CHROME_ARGS || '--headless=new').split(/\s+/).filter(Boolean);
const chrome = spawn(bin, [...extra, '--remote-debugging-port=0', `--user-data-dir=${join(tmp, 'profile')}`,
  '--no-first-run', '--no-default-browser-check', '--disable-gpu', 'about:blank'], { stdio: 'ignore' });
let server = null;
let cdp = null;

try {
  const portFile = join(tmp, 'profile', 'DevToolsActivePort');
  await until(() => existsSync(portFile) && readFileSync(portFile, 'utf8').includes('\n'), 'Chrome to open its debugging port', 20000);
  const cdpPort = Number(readFileSync(portFile, 'utf8').split('\n')[0]);
  cdp = await connect(await browserWsUrl(cdpPort));
  const { targetId } = await cdp.call('Target.createTarget', { url: 'about:blank' });
  const { sessionId } = await cdp.call('Target.attachToTarget', { targetId, flatten: true });
  const call = (method, params = {}) => cdp.call(method, params, sessionId);
  const problems = [];
  cdp.on('Runtime.exceptionThrown', (p) => problems.push(p.exceptionDetails?.exception?.description || p.exceptionDetails?.text || 'exception'));
  cdp.on('Log.entryAdded', (p) => { if (p.entry.level === 'error') problems.push(`${p.entry.text} ${p.entry.url || ''}`); });
  let loaded = 0;
  cdp.on('Page.loadEventFired', () => { loaded++; });
  await call('Page.enable'); await call('Runtime.enable'); await call('Log.enable');
  await call('Emulation.setDeviceMetricsOverride', { width: 1400, height: 900, deviceScaleFactor: 1, mobile: false });

  const evaluate = async (expression) => {
    const r = await call('Runtime.evaluate', { expression, awaitPromise: true, returnByValue: true });
    if (r.exceptionDetails) throw new Error(r.exceptionDetails.exception?.description || r.exceptionDetails.text);
    return r.result.value;
  };
  const go = async (url) => {
    const before = loaded;
    await call('Page.navigate', { url });
    await until(() => loaded > before, `load of ${url}`);
    await sleep(400);  // la primera lectura de respuestas
  };
  const screenshot = async (file) => {
    const { cssContentSize: size } = await call('Page.getLayoutMetrics');
    const { data } = await call('Page.captureScreenshot', {
      format: 'png', captureBeyondViewport: true, clip: { x: 0, y: 0, width: size.width, height: Math.min(size.height, 6000), scale: 1 },
    });
    writeFileSync(file, Buffer.from(data, 'base64'));
  };

  // Una «pantalla» de mentira para las capturas del reporte.
  await go(`data:text/html,${encodeURIComponent('<body style="margin:0;font:28px system-ui;background:#dfe7f1"><div style="padding:60px">Pantalla de ejemplo<br><input style="font:inherit;margin-top:20px" value="Facturas"></div></body>')}`);
  await call('Emulation.setDeviceMetricsOverride', { width: 900, height: 420, deviceScaleFactor: 1, mobile: false });
  await screenshot(join(dir, 'captures', 'fac-01.png'));
  await screenshot(join(dir, 'captures', 'fac-02.after-1.png'));
  await call('Emulation.setDeviceMetricsOverride', { width: 1400, height: 900, deviceScaleFactor: 1, mobile: false });
  const reportFile = join(dir, 'report.json');
  const report = JSON.parse(readFileSync(reportFile, 'utf8'));
  report.items.find((it) => it.id === 'fac-02').resolved.captures = ['captures/fac-02.after-1.png'];
  writeFileSync(reportFile, JSON.stringify(report, null, 2));

  server = createReportServer(dir, { port: 0, watchMs: 200 });
  const { url, errors } = await server.listen();
  process.stdout.write('[report e2e]\n');
  ok('the example report builds with its captures', errors.length === 0);

  for (const page of ['index', 'plan', 'now', 'items']) {
    problems.length = 0;
    await go(`${url}${page}.html`);
    ok(`${page}.html loads without errors${problems.length ? `: ${problems.join(' | ')}` : ''}`, problems.length === 0);
    ok(`${page}.html has the menu with its section marked`, await evaluate(`document.querySelector('.menu a[aria-current=page]')?.getAttribute('href')`) === `${page}.html`);
    if (SHOTS) await screenshot(join(SHOTS, `${page}.png`));
  }

  // Pendientes: tarjetas, captura de hoy, verificación y pregunta.
  ok('items: five pending cards and one resolved box', await evaluate(`document.querySelectorAll('.card').length + '/' + document.querySelectorAll('.resolved').length`) === '5/1');
  ok('items: the card with a capture shows it', await evaluate(`!!document.querySelector('#fac-01.has-shot .shot.today img') && document.querySelector('#fac-01 .shot.today img').naturalWidth > 0`));
  ok('items: the check against the code is on the card', await evaluate(`document.querySelector('#fac-01 dl').textContent.includes('Verificado en el código') && document.querySelector('#fac-01 .files').textContent.includes('Invoices.vue')`));
  ok('items: an unchecked item says so', await evaluate(`document.querySelector('#lab-01 dd.unverified') !== null`));
  ok('items: before the answer, 0 of 1', await evaluate(`document.querySelector('.progress [data-answered]').textContent`) === 'Falta 1 por contestar');

  await evaluate(`(() => { const f = document.querySelector('#fis-01 form.q'); f.querySelector('input[value="2"]').click(); f.querySelector('textarea').value = 'de momento'; f.requestSubmit(); })()`);
  await until(() => evaluate(`document.querySelector('#fis-01').classList.contains('is-answered')`), 'the answer to be saved');
  const saved = JSON.parse(readFileSync(join(dir, 'answers.json'), 'utf8')).answers['fis-01'];
  ok('items: the answer is written to answers.json', saved && saved.option === 2 && saved.option_text === 'No: se queda como está' && saved.text === 'de momento');
  ok('items: the answered question collapses and counts', await evaluate(`document.querySelector('#fis-01 form.q').classList.contains('collapsed') && document.querySelector('.progress').hidden`));

  // Vistas y filtros.
  const shown = () => evaluate(`[...document.querySelectorAll('.card:not([hidden])')].map((c) => c.id).join()`);
  const pick = (name, value) => evaluate(`(() => { const s = document.querySelector('select[data-filter="${name}"]'); s.value = '${value}'; s.dispatchEvent(new Event('change')); })()`);
  ok('items: the views bar is in sight, with its numbers', await evaluate(`(() => { const v = document.querySelector('[data-view="open"]'); return v.offsetHeight > 0 && v.textContent.trim() === 'Abiertas 3'; })()`));
  ok('items: the arrow of a select is drawn with room on both sides', await evaluate(`(() => { const s = getComputedStyle(document.querySelector('select[data-filter="group"]')); return s.appearance === 'none' && parseFloat(s.paddingRight) >= 30 && s.backgroundImage.startsWith('url(') && s.backgroundPositionX.includes('11px'); })()`));
  ok('items: a view at zero is not shown', await evaluate(`document.querySelector('[data-view="review"]').hidden && !document.querySelector('[data-view="answered"]').hidden`));
  await evaluate(`document.querySelector('[data-view="answered"]').click()`);
  ok('items: the "answered" view leaves the answered card', await shown() === 'fis-01');
  await evaluate(`document.querySelector('[data-view="no-shot"]').click()`);
  ok('items: the "no capture" view leaves those without one', await shown() === 'fac-02,lab-01,cfg-01,fis-01');
  await pick('kind', 'claimed');
  ok('items: a view and a filter combine', await shown() === 'cfg-01');
  ok('items: what is filtered shows as a chip', await evaluate(`document.querySelector('#active .chip').textContent`) === 'Se da por hecho ×');
  await evaluate(`document.querySelector('#active .chip').click()`);
  ok('items: the chip removes its filter', await shown() === 'fac-02,lab-01,cfg-01,fis-01');
  await evaluate(`document.querySelector('#clear').click()`);
  ok('items: "Quitar filtros" goes back to everything', await evaluate(`document.querySelectorAll('.card:not([hidden])').length`) === 5 && await evaluate(`document.querySelector('[data-view="all"]').getAttribute('aria-pressed')`) === 'true');
  await evaluate(`(() => { const s = document.getElementById('search'); s.value = 'FACTURACION'; s.dispatchEvent(new Event('input')); })()`);
  ok('items: the search ignores case and accents', await shown() === 'fac-01,fac-02');
  await evaluate(`document.querySelector('#clear').click()`);
  await evaluate(`document.querySelector('.summary .cell[data-cell-group="Configuración"][data-cell-state="closed"]').click()`);
  ok('items: a number of the summary table filters by its group and state', await shown() === 'cfg-01' && await evaluate(`document.querySelector('select[data-filter="status"]').value`) === 'closed');
  await evaluate(`document.querySelector('.summary th .cell[data-cell-group="Facturación"]').click()`);
  ok('items: a group of the summary table filters by it', await shown() === 'fac-01,fac-02');
  await evaluate(`document.querySelector('#clear').click()`);

  await evaluate(`(() => { const f = document.querySelector('#fis-01 form.q'); f.querySelector('.edit').click(); f.querySelector('.remove').click(); })()`);
  await until(() => evaluate(`!document.querySelector('#fis-01').classList.contains('is-answered')`), 'the answer to be removed');
  ok('items: removing the answer empties answers.json', !JSON.parse(readFileSync(join(dir, 'answers.json'), 'utf8')).answers['fis-01']);

  // Las secciones: cada una con su cabecera en banda y cuántas hay a la vista; con un grupo elegido, sin su subtítulo.
  ok('items: each section has its band, with how many are in sight', await evaluate(`[...document.querySelectorAll('main > section.sec:not([hidden])')].every((sec) => { const head = sec.querySelector('.sec-head'); return getComputedStyle(head).position === 'sticky' && sec.querySelector('[data-sec-n]').textContent === '· ' + sec.querySelectorAll('.card:not([hidden]),.resolved:not([hidden])').length && head.getBoundingClientRect().left === 0 && head.offsetWidth === document.documentElement.clientWidth; })`));
  ok('items: white page, grey boxes; views and selects are equally tall', await evaluate(`(() => { const bg = (s) => getComputedStyle(document.querySelector(s)).backgroundColor, h = (s) => document.querySelector(s).offsetHeight; return bg('body') === 'rgb(255, 255, 255)' && bg('.card') === 'rgb(243, 244, 246)' && bg('.resolved') === 'rgb(243, 244, 246)' && h('.filters [data-view]') === 34 && h('.filters select') === 34 && h('#search') === 34; })()`));
  ok('items: the number of a group in the filter counts what the filter shows', await evaluate(`[...document.querySelector('select[data-filter="group"]').options].slice(1).every((o) => o.textContent === o.value + ' (' + (document.querySelectorAll('.card[data-group="' + o.value + '"], .resolved:not(.partly)[data-group="' + o.value + '"]').length) + ')')`));
  await evaluate(`(() => { const s = document.querySelector('select[data-filter="group"]'); s.value = s.options[1].value; s.dispatchEvent(new Event('change', { bubbles: true })); })()`);
  ok('items: with one group chosen, its subtitle is not repeated', await evaluate(`[...document.querySelectorAll('.group:not([hidden]) h3')].every((h) => h.hidden) && document.querySelectorAll('.group:not([hidden])').length > 0`));
  await evaluate(`document.querySelector('#clear').click()`);
  ok('items: without the filter the group subtitles are back', await evaluate(`[...document.querySelectorAll('.group:not([hidden]) h3')].every((h) => !h.hidden)`));
  // Plegar: la tarjeta se queda en una línea, se recuerda al recargar y un enlace a ella la despliega.
  await evaluate(`document.querySelector('#cfg-01 .top').click()`);
  ok('items: a folded card is one line', await evaluate(`(() => { const c = document.querySelector('#cfg-01'); return c.classList.contains('folded') && c.querySelector('.body').offsetHeight === 0 && c.offsetHeight < 50 && c.offsetWidth > 1200; })()`));
  ok('items: the folded line keeps what identifies the card', await evaluate(`(() => { const c = document.querySelector('#cfg-01'); return ['.kind', 'h4', '.grp', '.id'].every((s) => c.querySelector(s).offsetHeight > 0); })()`));
  await go(`${url}items.html`);
  ok('items: the fold is remembered on reload', await evaluate(`document.querySelector('#cfg-01').classList.contains('folded')`));
  await evaluate(`location.hash = '#cfg-01'`);
  await until(() => evaluate(`!document.querySelector('#cfg-01').classList.contains('folded')`), 'a link to a folded card to unfold it');
  ok('items: a link to a folded card unfolds it', true);
  await evaluate(`document.querySelector('#fold-all').click()`);
  ok('items: fold all, every card one line (with a capture or a question too)', await evaluate(`[...document.querySelectorAll('.card')].every((c) => c.classList.contains('folded') && c.offsetHeight < 50)`));
  ok('items: fold all folds the resolved ones too, one line each', await evaluate(`[...document.querySelectorAll('.resolved')].every((c) => c.classList.contains('folded') && c.offsetHeight < 50)`));
  await evaluate(`document.querySelector('#unfold-all').click()`);
  ok('items: unfold all', await evaluate(`document.querySelectorAll('.folded').length`) === 0);
  // Un resuelto también se pliega: una línea con su estado, su título y su id; un enlace a él lo despliega.
  const fullHeight = await evaluate(`document.querySelector('#r_fac-02').offsetHeight`);
  await evaluate(`document.querySelector('#r_fac-02 .top').click()`);
  ok('items: a folded resolved box is one line and keeps what identifies it', await evaluate(`(() => { const c = document.querySelector('#r_fac-02'); return c.classList.contains('folded') && c.offsetHeight < 50 && c.querySelector('.before-after').offsetHeight === 0 && ['.res-state', 'h4', '.grp', '.id'].every((s) => c.querySelector(s).offsetHeight > 0); })()`) && fullHeight > 150);
  await evaluate(`location.hash = '#r_fac-02'`);
  await until(() => evaluate(`!document.querySelector('#r_fac-02').classList.contains('folded')`), 'a link to a folded resolved box to unfold it');
  ok('items: a link to a folded resolved box unfolds it', await evaluate(`document.querySelector('#r_fac-02').offsetHeight`) === fullHeight);
  ok('items: a card without a capture uses the whole width', await evaluate(`document.querySelector('#cfg-01').offsetWidth > 1200 && document.querySelector('#cfg-01 dl').offsetWidth > 1000`));

  await evaluate(`document.querySelector('#fac-01 .zoom').click()`);
  ok('items: a capture opens in the viewer', await evaluate(`document.getElementById('viewer').open`));
  await evaluate(`document.getElementById('viewer').click()`);

  // Tareas: contestar baja el número de la barra.
  await go(`${url}now.html`);
  ok('now: three questions wait: two points and the one of a card', await evaluate(`document.querySelector('.menu .badge').textContent`) === '3' && await evaluate(`document.querySelector('[data-tab="decide"] span').textContent`) === '3');
  await evaluate(`(() => { const f = document.querySelector('#t-subir form.q'); f.querySelector('input[value="1"]').click(); f.requestSubmit(); })()`);
  await until(() => evaluate(`document.querySelector('#t-subir').classList.contains('is-answered')`), 'the point to be answered');
  ok('now: the badge goes down to two', await evaluate(`document.querySelector('.menu .badge').textContent`) === '2');
  // La pregunta de una tarjeta se contesta también aquí, y vale para su tarjeta.
  await evaluate(`(() => { const f = document.querySelector('#fis-01 form.q'); f.querySelector('input[value="1"]').click(); f.requestSubmit(); })()`);
  await until(() => evaluate(`document.querySelector('#fis-01').classList.contains('is-answered')`), 'the card\'s question to be answered from Tareas');
  ok('now: the question of a card is answered here', JSON.parse(readFileSync(join(dir, 'answers.json'), 'utf8')).answers['fis-01'].option === 1 && await evaluate(`document.querySelector('.menu .badge').textContent`) === '1');
  ok('now: answered here, it stays in sight until the page is loaded again', await evaluate(`!document.querySelector('#fis-01').hidden`));
  await go(`${url}now.html`);
  await until(() => evaluate(`document.querySelector('#fis-01').hidden`), 'the answered question of a card to leave Tareas');
  ok('now: an answered question of a card is not listed, and the tab counts what waits', await evaluate(`!document.querySelector('#t-sufijo').hidden && document.querySelector('[data-tab="decide"] span').textContent === document.querySelector('.menu .badge').textContent`));
  // Un punto de hoy ya contestado sale de «Para decidir» y espera en «Decidido», con lo que se dijo.
  ok('now: an answered point of today leaves «Para decidir» too', await evaluate(`document.querySelector('#t-subir').hidden`));
  ok('now: and waits in «Decidido», on top, with what was said', await evaluate(`(() => { const li = document.querySelector('[data-answered-waiting] li'); return !li.closest('ul').hidden && li.dataset.waiting === 't-subir' && li.querySelector('.waiting-tag').textContent === 'Contestado, a la espera de que lo coja la sesión' && /^Dijiste, el \\d\\d\\/\\d\\d a las \\d+:\\d\\d: /.test(li.querySelector('.you-said').textContent) && document.querySelector('[data-tab="decided"] span').textContent === String(Number(document.querySelector('[data-tab="decided"] span').dataset.lines) + 1); })()`));
  await evaluate(`location.hash = '#decided'`);
  await evaluate(`document.querySelector('[data-answered-waiting] .change').click()`);
  await until(() => evaluate(`!document.querySelector('#t-subir').hidden && !document.querySelector('section[data-part="decide"]').hidden`), '«Cambiar la respuesta» to bring the point back');
  ok('now: «Cambiar la respuesta» brings the point back to «Para decidir» with its form', await evaluate(`!!document.querySelector('#t-subir form.q input:checked')`));
  await go(`${url}items.html`);
  ok('items: and its card shows it answered', await evaluate(`document.querySelector('#fis-01').classList.contains('is-answered') && document.querySelector('.progress').hidden`));
  await evaluate(`(() => { const f = document.querySelector('#fis-01 form.q'); f.querySelector('.edit').click(); f.querySelector('.remove').click(); })()`);
  await until(() => evaluate(`!document.querySelector('#fis-01').classList.contains('is-answered')`), 'the answer to be removed again');
  await go(`${url}now.html`);
  ok('now: the answered point stays whole', await evaluate(`!document.querySelector('#t-subir form.q').classList.contains('collapsed')`));
  await go(`${url}index.html`);
  ok('index: only the unanswered questions are listed, the card\'s too', await evaluate(`[...document.querySelectorAll('[data-question]:not([hidden])')].map((l) => l.dataset.question).join()`) === 't-sufijo,fis-01');

  // Volver a preguntar: lo nuevo va marcado hasta que se contesta la pregunta nueva.
  const todayFile = join(dir, 'today.json');
  const today = JSON.parse(readFileSync(todayFile, 'utf8'));
  today.points.push({ id: 't-subir-2', group: 'Las ramas', title: 'Subir lo hecho, otra vez', now: 'Todo en local.', proposal: 'Subir sólo el front.',
    question: { text: '¿Subo el front?', options: ['Sí', 'No'] }, thread: [{ answer: 't-subir', reply: 'El back se queda; subo sólo el front.', date: '2027-01-02T09:40' }] });
  today.points = today.points.filter((p) => p.id !== 't-subir');
  writeFileSync(todayFile, JSON.stringify(today, null, 2));
  await go(`${url}now.html`);
  await until(() => evaluate(`!!document.querySelector('#t-subir-2 .thread')`), 'the page with the thread', 10000);
  ok('now: asked again shows what was said and the reply marked new', await evaluate(`(() => { const p = document.querySelector('#t-subir-2'); return p.querySelector('.thread .you').textContent.includes('Sí') && [...p.querySelectorAll('.new-mark')].map((n) => n.textContent + ':' + n.hidden).join() === 'Te he contestado:false,Nuevo:false'; })()`));
  await evaluate(`(() => { const f = document.querySelector('#t-subir-2 form.q'); f.querySelector('input[value="1"]').click(); f.requestSubmit(); })()`);
  await until(() => evaluate(`document.querySelector('#t-subir-2').classList.contains('is-answered')`), 'the new question to be answered');
  ok('now: answering the new question takes the marks away', await evaluate(`[...document.querySelectorAll('#t-subir-2 .new-mark')].every((n) => n.hidden)`));

  // Con todo contestado: Tareas abre «En marcha» y el inicio lleva a lo que está en marcha.
  const pendingIds = await evaluate(`document.querySelector('.menu').dataset.questions.split(' ').filter(Boolean)`);
  // (sin la aclaración posterior del ejemplo, que haría volver un punto «por revisar»)
  for (const p of today.points) delete p.clarification;
  writeFileSync(todayFile, JSON.stringify(today, null, 2));
  for (const id of pendingIds) await evaluate(`fetch('api/answers', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ id: ${JSON.stringify(id)}, text: 'vale' }) }).then((r) => r.ok)`);
  // (las peticiones salen de la página sin esperar: se espera a verlas guardadas)
  await until(() => { const saved = JSON.parse(readFileSync(join(dir, 'answers.json'), 'utf8')).answers; return pendingIds.every((id) => saved[id]); }, 'every question to be answered');
  await go(`${url}now.html`);
  await until(() => evaluate(`!document.querySelector('section[data-part="in-progress"]').hidden`), 'Tareas to open on «En marcha» when nothing waits');
  ok('now: with nothing to answer, Tareas opens on «En marcha»', await evaluate(`document.querySelector('[data-tab="in-progress"]').getAttribute('aria-current') === 'true' && document.querySelector('[data-tab="decide"] span').textContent === '0'`));
  await evaluate(`location.hash = '#decide'`);
  await until(() => evaluate(`!document.querySelector('section[data-part="decide"]').hidden`), 'the «Para decidir» tab');
  ok('now: «Para decidir» says there is nothing to decide', await evaluate(`!document.querySelector('[data-nothing-to-decide]').hidden && !document.querySelector('section[data-part="decide"] .point:not([hidden])')`));
  await go(`${url}index.html`);
  ok('index: with nothing to answer the top line is one line: title, text and link on it, the link at the right, the same air above and below', await evaluate(`(() => { const box = document.querySelector('.p-answers'), b = box.getBoundingClientRect(), r = (s) => [...box.querySelectorAll(s)].find((n) => !n.hidden).getBoundingClientRect(); const h = r('h2'), p = r('p'), a = r('a.go'); return Math.abs(a.bottom - p.bottom) <= 2 && Math.abs(a.top - p.top) <= 2 && Math.abs((h.top - b.top) - (b.bottom - h.bottom)) <= 3 && b.right - a.right < 24 && a.left > b.left + b.width / 2 && b.height < 70; })()`));
  ok('index: with nothing to answer, the link goes to what is in progress', await evaluate(`document.querySelector('[data-go-answer]').hidden && !document.querySelector('[data-go-running]').hidden && !document.querySelector('[data-all-answered]').hidden`));
  for (const id of pendingIds) await evaluate(`fetch('api/answers?id=' + encodeURIComponent(${JSON.stringify(id)}), { method: 'DELETE' }).then((r) => r.ok)`);
  await until(() => { const saved = JSON.parse(readFileSync(join(dir, 'answers.json'), 'utf8')).answers; return pendingIds.every((id) => !saved[id]); }, 'those answers to be removed again');

  // Marcar una pantalla antes de capturarla: recuadro y texto, y se quita.
  await go(`${url}index.html`);
  await evaluate(readFileSync(join(ROOT, 'scripts', 'report-assets', 'mark.js'), 'utf8'));
  const lost = await evaluate(`tandemMark([{ sel: 'h1', text: 'Cambia: el título' }, { sel: '.panel', text: 'Falta: un botón', missing: true }, { sel: '#no-such' }])`);
  ok('mark: a box and a text per mark, and what was not found comes back', lost.join() === '#no-such' && await evaluate(`document.querySelectorAll('[data-tandem-mark]').length`) === 4);
  ok('mark: solid for what exists, dashed for what is missing', await evaluate(`(() => { const m = [...document.querySelectorAll('[data-tandem-mark]')]; return m[0].style.borderStyle === 'solid' && m[2].style.borderStyle === 'dashed' && m[1].textContent === 'Cambia: el título'; })()`));
  ok('mark: the text stays on screen', await evaluate(`[...document.querySelectorAll('[data-tandem-mark]')].every((m) => { const r = m.getBoundingClientRect(); return r.left >= 0 && r.right <= innerWidth; })`));
  await evaluate(`tandemMark([{ sel: '.panel', text: 'Ahora: dentro', inside: true }])`);
  ok('mark: with inside, the text goes inside the box, top right', await evaluate(`(() => { const [box, label] = [...document.querySelectorAll('[data-tandem-mark]')].map((m) => m.getBoundingClientRect()); return label.top >= box.top && label.bottom <= box.bottom && label.right <= box.right && label.left > box.left + box.width / 2; })()`));
  await evaluate(`tandemMark([])`);
  ok('mark: an empty list removes them', await evaluate(`document.querySelectorAll('[data-tandem-mark]').length`) === 0);

  // Los agentes que están trabajando en el proyecto del reporte salen solos en «En marcha» y se quitan al acabar.
  const project = join(tmp, 'proyecto');
  process.env.CLAUDE_CONFIG_DIR = join(tmp, 'claude');
  const subagents = join(tmp, 'claude', 'projects', project.replace(/[^A-Za-z0-9]/g, '-'), 'sesion', 'subagents');
  mkdirSync(subagents, { recursive: true });
  writeFileSync(join(subagents, 'agent-x1.meta.json'), JSON.stringify({ description: 'Capturar las pantallas' }));
  writeFileSync(join(subagents, 'agent-x1.jsonl'), `${JSON.stringify({ type: 'attachment', timestamp: new Date(Date.now() - 40 * 60000).toISOString() })}\n${JSON.stringify({ type: 'user', timestamp: new Date(Date.now() - 3 * 60000).toISOString() })}\n`);
  report.project = project;
  writeFileSync(reportFile, JSON.stringify(report, null, 2));
  await go(`${url}index.html`);
  await until(() => evaluate(`document.querySelector('.panel [data-agents] li')?.textContent`), 'the working agent to show on the index', 10000);
  ok('index: a working agent shows with what it does and how long', /^Agente:Capturar las pantallas · lleva [34] min$/.test(await evaluate(`document.querySelector('.panel [data-agents] li').textContent`)));
  await go(`${url}now.html#in-progress`);
  const running = `section[data-part="in-progress"]`;
  await until(() => evaluate(`!document.querySelector('${running} [data-agents]').hidden`), 'the working agent to show in Tareas', 10000);
  ok('now: the agent has its own box: what, when it started, how long, last sign', /^Capturar las pantallasEmpezó a las \d+:\d\d · lleva [34] min · última señal hace \d+ (s|min)$/.test(await evaluate(`(() => { const li = document.querySelector('${running} [data-agents] li'); return li.querySelector('b').textContent + li.querySelector('.when').textContent; })()`)));
  ok('now: the box reads as a box: its name in bold, its own font', await evaluate(`(() => { const b = getComputedStyle(document.querySelector('${running} [data-agents] li b')); return Number(b.fontWeight) >= 700 && !/mono/i.test(b.fontFamily) && b.display === 'block'; })()`));
  ok('now: the tab counts the live agents too', await evaluate(`document.querySelector('[data-tab="in-progress"] span').textContent`) === '2');
  // Escribirle a un agente. Lo que se está escribiendo aguanta una recarga; enviada, sale con su estado.
  const box = `${running} [data-agents] li`;
  const type = (text) => evaluate(`(() => { const li = document.querySelector('${box}'); if (!li.querySelector('.say').hidden) li.querySelector('.say').click(); const a = li.querySelector('textarea'); a.value = ${JSON.stringify(text)}; a.dispatchEvent(new Event('input', { bubbles: true })); })()`);
  ok('now: every agent, and every line by hand, has its «Añadir Comentario»', await evaluate(`document.querySelector('${box} .say').textContent === 'Añadir Comentario' && document.querySelectorAll('${running} li[data-line] .say').length === 1 && document.querySelector('${box} form.say-box').hidden`));
  ok('now: «Añadir Comentario» sits at the right of its row: dark, rectangular, in bold, with its icon', await evaluate(`(() => { const li = document.querySelector('${box}'), b = li.querySelector('.say'), r = b.getBoundingClientRect(), l = li.getBoundingClientRect(), s = getComputedStyle(b), icon = getComputedStyle(b, '::before'); return l.right - r.right < 24 && r.left > l.left + l.width / 2 && Number(s.fontWeight) >= 700 && s.backgroundColor === 'rgb(17, 17, 17)' && s.color === 'rgb(255, 255, 255)' && s.borderRadius === '6px' && icon.width === '16px' && r.top - l.top >= 8 && l.bottom - r.bottom >= 8; })()`));
  ok('now: a row of one line keeps the button off its edges', await evaluate(`(() => { const li = document.querySelector('${running} li[data-line]'), r = li.querySelector('.say').getBoundingClientRect(), l = li.getBoundingClientRect(); return r.top - l.top >= 8 && l.bottom - r.bottom >= 8; })()`));
  await type('Revisa también los bordes');
  ok('now: the box to write in is plain: no yellow background, no bold text', await evaluate(`(() => { const f = document.querySelector('${box} form.say-box'), s = getComputedStyle(f); return s.backgroundColor === 'rgba(0, 0, 0, 0)' && Number(getComputedStyle(f.querySelector('textarea')).fontWeight) === 400 && f.querySelector('.say') === null && document.querySelector('${box} .say').hidden; })()`));
  const reloads = loaded;
  await evaluate(`location.reload()`).catch(() => {});
  await until(() => loaded > reloads, 'the page to load again');
  await until(() => evaluate(`document.querySelector('${box} textarea')?.value === 'Revisa también los bordes'`).catch(() => false), 'the note being written to come back after a reload', 10000);
  ok('now: what was being written to an agent survives a reload, with its box open', await evaluate(`!document.querySelector('${box} form.say-box').hidden`));
  await evaluate(`document.querySelector('${box} form.say-box').requestSubmit()`);
  await until(() => evaluate(`!!document.querySelector('${box} .note-line')`), 'the note to be sent');
  const [stored] = readMessages(dir);
  ok('now: the note is saved for that agent, by the id of its file', stored.agent.id === 'x1' && stored.agent.what === 'Capturar las pantallas' && stored.text === 'Revisa también los bordes' && stored.status === 'sent');
  ok('now: sent, it shows under the agent as not read yet, and the box closes', await evaluate(`(() => { const li = document.querySelector('${box}'); return /^Enviado a las \\d+:\\d\\d, sin leerQuitar$/.test(li.querySelector('.note-status').textContent) && li.querySelector('form.say-box').hidden && li.querySelector('textarea').value === ''; })()`));
  updateMessage(dir, stored.id, { status: 'delivered', reply: 'Lo miro al acabar la tabla.' });
  await until(() => evaluate(`/^Pasado al agente a las/.test(document.querySelector('${box} .note-status').textContent)`), 'the note to show as passed on', 10000);
  ok('now: passed on, it says when, shows the reply and can no longer be removed', await evaluate(`(() => { const n = document.querySelector('${box} .note-line'); return /^Contestación a las \\d+:\\d\\d: Lo miro al acabar la tabla\\.$/.test(n.querySelector('.note-reply').textContent) && !n.querySelector('.unsend'); })()`));
  // El agente acaba con una nota sin pasar y otra a medio escribir: nada se pierde.
  await type('Y los colores del pie');
  await evaluate(`document.querySelector('${box} form.say-box').requestSubmit()`);
  await until(() => evaluate(`document.querySelectorAll('${box} .note-line').length === 2`), 'the second note to be sent');
  await type('a medias');
  writeFileSync(join(subagents, 'agent-x1.meta.json'), JSON.stringify({ description: 'Capturar las pantallas', finished: true }));
  await until(() => evaluate(`document.querySelector('${box}').classList.contains('ended')`), 'the finished agent to keep its box while a note is being written', 10000);
  ok('now: an agent that ends while you write keeps its box and what you wrote', await evaluate(`document.querySelector('${box} textarea').value === 'a medias' && /^Ha terminado/.test(document.querySelector('${box} .when').textContent)`));
  await evaluate(`document.querySelector('${box} .cancel').click()`);
  await until(() => evaluate(`!document.querySelector('${running} [data-review]').hidden`), 'the note that was not passed on to wait for the review', 10000);
  ok('now: a note the agent never got stays under «Para la revisión», and counts', await evaluate(`(() => { const r = document.querySelector('${running} [data-review]'); return r.querySelector('li b').textContent === 'Capturar las pantallas' && r.querySelector('.note-text').textContent === 'Y los colores del pie' && r.querySelectorAll('li').length === 1 && document.querySelector('[data-tab="in-progress"] span').textContent === '2'; })()`));
  const kept = `${running} [data-answered-notes]`;
  ok('now: the note that was passed on stays with its reply under «Tus comentarios», and does not count', await evaluate(`(() => { const k = document.querySelector('${kept}'); return !k.hidden && k.querySelectorAll('li').length === 1 && k.querySelector('li b').textContent === 'Capturar las pantallas' && k.querySelector('.note-text').textContent === 'Revisa también los bordes' && k.querySelector('.note-reply').textContent.endsWith('Lo miro al acabar la tabla.') && getComputedStyle(k.querySelector('.note-reply')).whiteSpace.startsWith('pre-line'); })()`));
  // La última arriba, y se quedan por antiguas que sean hasta que la persona las quita.
  const notesFile = join(dir, 'messages.json');
  const stamp = (hours) => localIso(new Date(Date.now() - hours * 3600000));
  const withOld = JSON.parse(readFileSync(notesFile, 'utf8'));
  const old = (id, hours) => ({ id, agent: { id: 'x0', what: `Hace ${hours} h` }, line: null, text: 'x', date: stamp(hours), status: 'done', delivered: stamp(hours), done: stamp(hours) });
  withOld.messages.unshift(old('m-00000001', 25), old('m-00000002', 23));
  writeFileSync(notesFile, JSON.stringify(withOld));
  await until(() => evaluate(`document.querySelectorAll('${kept} li').length === 3`), 'the older notes to show', 10000);
  ok('now: «Tus comentarios» keeps them however old, the latest on top', await evaluate(`[...document.querySelectorAll('${kept} li b')].map((b) => b.textContent).join('|')`) === 'Capturar las pantallas|Hace 23 h|Hace 25 h');
  await evaluate(`document.querySelectorAll('${kept} li')[2].querySelector('.dismiss').click()`);
  await until(() => evaluate(`document.querySelectorAll('${kept} li').length === 2`), 'the removed comment to go');
  ok('now: «Quitar» takes a comment out of sight, not out of the file', !!readMessages(dir).find((m) => m.id === 'm-00000001').hidden && await evaluate(`!document.querySelector('${kept}').textContent.includes('Hace 25 h')`));
  const beforeReload = loaded;
  await evaluate(`location.reload()`).catch(() => {});
  await until(() => loaded > beforeReload, 'the page to load again');
  await until(() => evaluate(`document.querySelectorAll('${kept} li').length === 2`).catch(() => false), 'the comments to come back after a reload', 10000);
  ok('now: and it does not come back on reload', await evaluate(`!document.querySelector('${kept}').textContent.includes('Hace 25 h')`));
  withOld.messages = withOld.messages.filter((m) => !m.id.startsWith('m-0000000'));
  writeFileSync(notesFile, JSON.stringify(withOld));
  await until(() => evaluate(`document.querySelectorAll('${kept} li').length === 1`), 'the older notes to go', 10000);
  await evaluate(`document.querySelector('${running} [data-review] .unsend').click()`);
  await until(() => evaluate(`document.querySelector('${running} [data-review]').hidden`), 'the removed note to go away');
  ok('now: removing it takes it out of the file too', readMessages(dir).length === 1);
  await until(() => evaluate(`document.querySelector('${running} [data-agents]').hidden`), 'the finished agent to go away', 10000);
  ok('now: the agent goes away when it finishes, and the count with it', await evaluate(`document.querySelector('[data-tab="in-progress"] span').textContent`) === '1');

  // A lo ancho de un portátil y más estrecho: Inicio sin huecos y ninguna página se sale por la derecha.
  const size = (width) => call('Emulation.setDeviceMetricsOverride', { width, height: 800, deviceScaleFactor: 1, mobile: false });
  const cameFrom = await evaluate(`location.href`);
  await size(1288);
  await go(`${url}index.html`);
  ok('index at 1288: what waits on top across the width, the other three in one row, equally tall', await evaluate(`(() => { const r = (s) => document.querySelector(s).getBoundingClientRect(); const a = r('.p-answers'), p = r('.p-plan'), g = r('.p-running'), c = r('.p-counts'), home = r('.home'); return Math.abs(a.width - home.width) < 1 && p.top === g.top && g.top === c.top && p.height === g.height && g.height === c.height && a.bottom < p.top && Math.abs(c.right - home.right) < 1; })()`));
  ok('index: on the top line the link shares the line of the title, at the right', await evaluate(`(() => { const box = document.querySelector('.p-answers'), b = box.getBoundingClientRect(), h = box.querySelector('h2').getBoundingClientRect(), a = [...box.querySelectorAll('a.go')].find((n) => !n.hidden).getBoundingClientRect(), mid = (a.top + a.bottom) / 2; return mid > h.top && mid < h.bottom && b.right - a.right < 24 && a.left > b.left + b.width / 2; })()`));
  ok('index: the link of each panel sits at its bottom', await evaluate(`[...document.querySelectorAll('.p-plan .go, .p-running .go, .p-counts .go')].every((a) => Math.abs(a.getBoundingClientRect().bottom - document.querySelector('.p-plan .go').getBoundingClientRect().bottom) < 1)`));
  await size(900);
  ok('index at 900: the plan on the left, the other two stacked on its right', await evaluate(`(() => { const r = (s) => document.querySelector(s).getBoundingClientRect(); const p = r('.p-plan'), g = r('.p-running'), c = r('.p-counts'); return g.left > p.right && c.left === g.left && c.top > g.bottom && Math.abs(c.bottom - p.bottom) < 1; })()`));
  await size(400);
  ok('index at 400: one under the other', await evaluate(`(() => { const r = (s) => document.querySelector(s).getBoundingClientRect(); return r('.p-running').top > r('.p-plan').bottom && r('.p-counts').top > r('.p-running').bottom; })()`));
  for (const width of [1288, 760, 400]) {
    await size(width);
    const wide = [];
    for (const name of ['index', 'plan', 'now', 'items']) {
      await go(`${url}${name}.html`);
      if (await evaluate(`document.documentElement.scrollWidth > innerWidth`)) wide.push(name);
    }
    ok(`at ${width}: no page is wider than the window`, wide.length === 0);
    if (width === 760) ok('items at 760: the filters share one row, and no header of the summary runs over the next', await evaluate(`(() => { const t = [...document.querySelectorAll('.filters .tools > *')].map((n) => n.getBoundingClientRect()); const h = [...document.querySelectorAll('.summary thead th')]; return t.every((b) => b.top === t[0].top) && h.every((th) => th.scrollWidth <= th.clientWidth); })()`));
  }
  await call('Emulation.setDeviceMetricsOverride', { width: 1400, height: 900, deviceScaleFactor: 1, mobile: false });
  await go(cameFrom);

  // Tareas en pestañas: una parte cada vez, por la dirección; atrás funciona.
  const visibleParts = () => evaluate(`[...document.querySelectorAll('section[data-part]:not([hidden])')].map((s) => s.dataset.part).join()`);
  ok('now: only the part named in the address shows', await visibleParts() === 'in-progress' && await evaluate(`document.querySelector('.tabs [aria-current]').dataset.tab`) === 'in-progress');
  await evaluate(`document.querySelector('[data-tab="parked"]').click()`);
  await until(async () => await visibleParts() === 'parked', 'the tab to change');
  await evaluate(`history.back()`);
  await until(async () => await visibleParts() === 'in-progress', 'back to bring the previous tab');
  ok('now: a tab opens its part and back returns to the one before', true);
  await go(`${url}now.html`);
  ok('now: with nothing in the address, "Para decidir"', await visibleParts() === 'decide');
  await evaluate(`location.hash = '#in-progress'`);
  await until(async () => await visibleParts() === 'in-progress', 'the address to open its tab');
  await evaluate(`location.hash = '#t-sufijo'`);
  await until(async () => await visibleParts() === 'decide', 'a link to a point to open its tab');
  ok('now: a link to a point opens the tab that holds it', true);
  await go(`${url}index.html`);
  await evaluate(`document.querySelector('.panel a[href="now.html#in-progress"]').click()`);
  await until(async () => (await evaluate(`document.documentElement.dataset.page`)) === 'now' && await visibleParts() === 'in-progress', 'the index link to land on its tab');
  ok('index: "Ver cómo va cada uno" lands on the "En marcha" tab', true);

  // Al día sola: cambia el dato, la página se rehace y recarga.
  await go(`${url}items.html`);
  report.title = 'Pendientes con otro título';
  writeFileSync(reportFile, JSON.stringify(report, null, 2));
  await until(() => evaluate(`document.querySelector('h1').textContent === 'Pendientes con otro título'`), 'the page to reload with the new title', 10000);
  ok('items: the page reloads by itself when the data changes', true);

  // Un reporte largo: diez por apartado y el resto detrás de un botón; plegadas de entrada.
  const full = { ...report, title: 'Reporte largo', groups: ['Uno', 'Dos'], items: [] };
  const many = (prefix, n, extra) => { for (let i = 1; i <= n; i++) full.items.push({ id: `${prefix}-${String(i).padStart(2, '0')}`, group: i <= 10 ? 'Uno' : 'Dos', title: `Punto ${prefix} ${i}`, kind: 'missing', task: { asks: 'a', change: 'b' }, check: { files: ['x.js'], found: 'c' }, ...extra }); };
  many('pte', 23, {}); many('dec', 12, { kind: 'decide', check: undefined, note: 'n' });
  many('res', 14, { resolved: { date: '02/01/2027', done: 'd', checked: 'e', captures: [] } });
  // (sin lo de hoy, que nombra tarjetas del ejemplo)
  const keptToday = readFileSync(todayFile, 'utf8');
  rmSync(todayFile);
  writeFileSync(reportFile, JSON.stringify(full, null, 2));
  await until(() => evaluate(`document.querySelector('h1').textContent === 'Reporte largo'`), 'the long report to load', 10000);
  const inSight = (sec) => evaluate(`[...document.querySelectorAll('#${sec} .card, #${sec} .resolved')].filter((c) => c.offsetHeight > 0).length`);
  const moreText = (sec) => evaluate(`(() => { const b = document.querySelector('#${sec} .more'); return b.hidden ? '' : b.textContent; })()`);
  const choose = (name, value) => evaluate(`(() => { const s = document.querySelector('select[data-filter="${name}"]'); s.value = '${value}'; s.dispatchEvent(new Event('change', { bubbles: true })); })()`);
  ok('long: ten per section and a button with the rest; one or two over are shown', await inSight('changes') === 10 && await moreText('changes') === 'Ver 13 más' && await inSight('decide') === 12 && await moreText('decide') === '' && await inSight('resolved') === 10 && await moreText('resolved') === 'Ver 4 más');
  ok('long: the section and the bar say how many there are, not how many are in sight', await evaluate(`document.querySelector('#changes [data-sec-n]').textContent`) === '· 23' && await evaluate(`document.querySelector('#count').textContent`) === '35 pendientes y 14 resueltos.');
  ok('long: a group with all its cards behind the button waits with them', await evaluate(`[...document.querySelectorAll('#changes .group')].map((g) => g.offsetHeight > 0).join()`) === 'true,false');
  ok('long: they come folded', await evaluate(`[...document.querySelectorAll('.card, .resolved')].every((c) => c.classList.contains('folded'))`));
  await evaluate(`document.querySelector('#changes .more').click()`);
  ok('long: the button shows the rest, and offers to go back', await inSight('changes') === 23 && await moreText('changes') === 'Ver sólo las 10 primeras');
  await choose('kind', 'missing');
  ok('long: a kind leaves the resolved ones out, its number says the same, and the filter starts again from ten', await inSight('resolved') === 0 && await inSight('changes') === 10
    && await evaluate(`document.querySelector('select[data-filter="kind"] option[value="missing"]').textContent`) === 'Falta (23)' && await evaluate(`document.querySelector('#count').textContent`) === '23 de 35 pendientes.');
  await evaluate(`document.querySelector('[data-view="resolved"]').click()`);
  ok('long: «Resueltos» drops the kind, which means nothing there', await evaluate(`document.querySelector('select[data-filter="kind"]').value`) === '' && await inSight('resolved') === 10 && await inSight('changes') === 0 && await evaluate(`document.querySelector('#count').textContent`) === '14 resueltos.');
  await choose('kind', 'missing');
  ok('long: choosing a kind from «Resueltos» goes back to everything', await evaluate(`document.querySelector('[data-view="all"]').getAttribute('aria-pressed')`) === 'true' && await inSight('changes') === 10);
  await evaluate(`document.querySelector('#clear').click(); location.hash = '#pte-23'`);
  await until(() => evaluate(`document.querySelector('#pte-23').offsetHeight > 50`), 'a link to a card behind the button to show it');
  ok('long: a link to a card behind the button opens its section and unfolds the card', await inSight('changes') === 23 && await evaluate(`(() => { const r = document.querySelector('#pte-23').getBoundingClientRect(); return r.top >= 0 && r.top < innerHeight; })()`));
  await evaluate(`document.querySelector('#pte-02 .top').click()`);
  await go(`${url}items.html`);
  ok('long: only what was unfolded by hand is remembered, not what a link opened', await evaluate(`!document.querySelector('#pte-02').classList.contains('folded') && document.querySelector('#pte-23').classList.contains('folded') && document.querySelector('#pte-01').classList.contains('folded')`));
  // En «Tareas», lo mismo en las listas que crecen; una lista corta sale entera y sin botón.
  const lineOf = (n) => ({ n, text: `Línea ${n}` });
  writeFileSync(todayFile, JSON.stringify({ decided: Array.from({ length: 16 }, (_, i) => lineOf(i + 1)), parked: Array.from({ length: 12 }, (_, i) => lineOf(i + 1)), in_progress: Array.from({ length: 14 }, (_, i) => lineOf(i + 1)) }));
  await until(async () => { await sleep(200); return readFileSync(join(dir, 'site', 'now.html'), 'utf8').includes('Línea 16'); }, 'the long lists to be written', 10000);
  const rowsOf = async (part, rows) => {
    await go(`${url}now.html?${part}#${part}`);
    return evaluate(`(() => { const s = document.querySelector('section[data-part="${part}"]'), b = s.querySelector('.more'); return [...s.querySelectorAll('${rows}')].filter((r) => r.offsetHeight > 0).length + '|' + (b ? b.textContent : ''); })()`);
  };
  ok('long: «Decidido» shows ten and a button', await rowsOf('decided', 'li') === '10|Ver 6 más');
  await evaluate(`document.querySelector('section[data-part="decided"] .more').click()`);
  ok('long: the button shows them all, and goes back', await evaluate(`[...document.querySelectorAll('section[data-part="decided"] li')].every((r) => r.hidden || r.offsetHeight > 0) && document.querySelector('section[data-part="decided"] .more').textContent === 'Ver sólo los 10 primeros'`));
  ok('long: «Hecho» too; two over, or what is in progress, come whole', await rowsOf('done', 'tbody tr') === '10|Ver 4 más' && await rowsOf('parked', 'li') === '12|' && await rowsOf('in-progress', 'li[data-line]') === '14|');
  await go(`${url}items.html`);
  writeFileSync(reportFile, JSON.stringify(report, null, 2));
  writeFileSync(todayFile, keptToday);
  await until(() => evaluate(`document.querySelector('h1').textContent === 'Pendientes con otro título'`), 'the example to come back', 10000);

  // Datos rotos: la página lo dice y se queda como estaba.
  writeFileSync(reportFile, '{');
  await until(() => evaluate(`!document.getElementById('data-error').hidden`), 'the data error to show', 10000);
  ok('items: broken data shows a notice and keeps the page', await evaluate(`document.querySelector('h1').textContent === 'Pendientes con otro título'`));
} catch (e) {
  fail++;
  process.stdout.write(`  ✗ ${e.stack || e.message}\n`);
} finally {
  if (cdp) cdp.close();
  if (server) await server.close();
  chrome.kill();
  await sleep(300);
  rmSync(tmp, { recursive: true, force: true, maxRetries: 5 });
}

process.stdout.write(`\nreport e2e: ${pass} ok, ${fail} failures\n`);
process.exit(fail ? 1 : 0);
