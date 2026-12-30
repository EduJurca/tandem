#!/usr/bin/env node
// report-e2e.mjs — el reporte de ejemplo en un Chrome de verdad: las cuatro páginas cargan sin errores,
// se contesta y se quita una respuesta, las pestañas y los filtros filtran, y la página se rehace sola al
// cambiar los datos. Los agentes y los comentarios, en report-e2e-agents.mjs; un reporte largo, en
// report-e2e-long.mjs.
// Uso: node tests/report-e2e.mjs   (REPORT_E2E_SHOTS=<carpeta> guarda una captura de cada página.)

import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { ROOT, sleep, testInBrowser, until } from './report-browser.mjs';

const SHOTS = process.env.REPORT_E2E_SHOTS || '';
if (SHOTS) mkdirSync(SHOTS, { recursive: true });

await testInBrowser('report e2e', async ({ ok, url, dir, report, reportFile, todayFile, call, evaluate, go, screenshot, problems, loads }) => {
  for (const page of ['index', 'plan', 'now', 'items']) {
    problems.length = 0;
    await go(`${url}${page}.html`);
    ok(`${page}.html loads without errors${problems.length ? `: ${problems.join(' | ')}` : ''}`, problems.length === 0);
    ok(`${page}.html has the menu with its section marked`, await evaluate(`document.querySelector('.menu a[aria-current=page]')?.getAttribute('href')`) === `${page}.html`);
    if (SHOTS) await screenshot(join(SHOTS, `${page}.png`));
  }

  // Resumen: tarjetas, captura de hoy, verificación y pregunta.
  await go(`${url}items.html`);
  const at = () => evaluate(`(() => { const top = Math.round(document.querySelector('#list').getBoundingClientRect().top - document.querySelector('.menu').offsetHeight); return top > 0 ? 'summary' : top === 0 ? 'list' : 'inside'; })()`);
  ok('items: it opens on the summary, with what is open ready below, and nothing in the address', await at() === 'summary' && await evaluate(`document.querySelector('[data-view][aria-current]').dataset.view + location.search`) === 'open' && await evaluate(`document.querySelector('.summary').getBoundingClientRect().bottom < innerHeight`));
  await go(`${url}items.html?view=all`);
  ok('items: with a tab in the address it opens on the list', await at() === 'list');
  ok('items: five pending cards and one resolved box', await evaluate(`document.querySelectorAll('.card').length + '/' + document.querySelectorAll('.resolved').length`) === '5/1');
  ok('items: the card with a capture shows it', await evaluate(`!!document.querySelector('#fac-01 .shot.today img') && document.querySelector('#fac-01 .shot.today img').naturalWidth > 0`));
  const layout = (id, below) => evaluate(`(() => { const box = document.querySelector('${id}'), r = (n) => n.getBoundingClientRect(), cols = [...box.querySelectorAll('dl > div')].map(r), b = r(box); return cols.length === 3 && cols.every((c) => c.top === cols[0].top) && cols[2].right > b.right - 30 && [...box.querySelectorAll('${below}')].every((s) => r(s).top >= Math.max(...cols.map((c) => c.bottom))); })()`);
  ok('items: the three facts of a card go on top across the width, and its capture under them', await layout('#fac-01', '.shot'));
  ok('items: a resolved box is laid out the same, with before and after under it', await layout('#r_fac-02', '.before-after'));
  ok('items: the check against the code is on the card', await evaluate(`document.querySelector('#fac-01 dl').textContent.includes('Verificado en el código') && document.querySelector('#fac-01 .files').textContent.includes('Invoices.vue')`));
  ok('items: an unchecked item says so', await evaluate(`document.querySelector('#lab-01 dd.unverified') !== null`));
  ok('items: before the answer, 0 of 1', await evaluate(`document.querySelector('.progress [data-answered]').textContent`) === 'Falta 1 por contestar');

  await evaluate(`(() => { const f = document.querySelector('#fis-01 form.q'); f.querySelector('input[value="2"]').click(); f.querySelector('textarea').value = 'de momento'; f.requestSubmit(); })()`);
  await until(() => evaluate(`document.querySelector('#fis-01').classList.contains('is-answered')`), 'the answer to be saved');
  const saved = JSON.parse(readFileSync(join(dir, 'answers.json'), 'utf8')).answers['fis-01'];
  ok('items: the answer is written to answers.json', saved && saved.option === 2 && saved.option_text === 'No: se queda como está' && saved.text === 'de momento');
  ok('items: the answered question collapses and counts', await evaluate(`document.querySelector('#fis-01 form.q').classList.contains('collapsed') && document.querySelector('.progress').hidden`));

  // Pestañas y filtros.
  const shown = () => evaluate(`[...document.querySelectorAll('.card:not([hidden]), .resolved:not([hidden])')].map((c) => c.id).join()`);
  const pick = (name, value) => evaluate(`(() => { const s = document.querySelector('select[data-filter="${name}"]'); s.value = '${value}'; s.dispatchEvent(new Event('change')); })()`);
  const tab = (view) => evaluate(`document.querySelector('[data-view="${view}"]').click()`);
  const optionsOf = (name) => evaluate(`[...document.querySelector('select[data-filter="${name}"]').options].slice(1).map((o) => o.textContent).join('|')`);
  const search = () => evaluate(`location.search + location.hash`);
  ok('items: the arrow of a select is drawn with room on both sides', await evaluate(`(() => { const s = getComputedStyle(document.querySelector('select[data-filter="group"]')); return s.appearance === 'none' && parseFloat(s.paddingRight) >= 30 && s.backgroundImage.startsWith('url(') && s.backgroundPositionX.includes('11px'); })()`));
  ok('items: a tab at zero is not shown: nothing waits, nothing to review, nothing deferred', await evaluate(`['unanswered', 'review', 'deferred'].every((v) => document.querySelector('[data-view="' + v + '"]').hidden) && document.querySelector('[data-view="open"]').offsetHeight > 0`));
  await tab('closed');
  ok('items: a tab leaves the cards in that status, and goes in the address', await shown() === 'cfg-01' && await search() === '?view=closed');
  await tab('resolved');
  ok('items: «Resueltos» shows the boxes, the ones in part apart, and has no kind to choose', await shown() === 'r_fac-02' && await evaluate(`document.querySelector('#resolved .group h3').textContent.trim() === 'Resueltos en parte · 1' && document.querySelector('select[data-filter="kind"]').hidden`));
  await tab('open');
  ok('items: the numbers of the selects are those of the tab, and what has none is not offered', await optionsOf('group') === 'Facturación (2)|Fiscal y contabilidad (1)' && await optionsOf('kind') === 'Falta (1)|A medias (1)|Hay que decidir (1)');
  ok('items: with no filter there is no count: the tab already says it', await evaluate(`document.querySelector('#count').textContent`) === '');
  await pick('group', 'Facturación');
  ok('items: a filter counts what it leaves, and the other select follows it', await shown() === 'fac-01,fac-02' && await evaluate(`document.querySelector('#count').textContent`) === '2 de 3' && await optionsOf('kind') === 'Falta (1)|A medias (1)');
  await pick('kind', 'partial');
  ok('items: a tab, a group and a kind combine; what is filtered shows as chips', await shown() === 'fac-02' && await evaluate(`[...document.querySelectorAll('#active .chip')].map((c) => c.textContent).join()`) === 'Facturación ×,A medias ×');
  await tab('all');
  ok('items: changing tab keeps the group and drops the kind', await shown() === 'fac-01,fac-02,r_fac-02' && await evaluate(`document.querySelector('#count').textContent`) === '2 de 5' && new URLSearchParams(await evaluate(`location.search`)).get('group') === 'Facturación');
  const beforeTabReload = loads();
  await evaluate(`location.reload()`).catch(() => {});
  await until(() => loads() > beforeTabReload, 'the page to load again');
  await sleep(300);
  ok('items: the tab and the group are still there after a reload', await shown() === 'fac-01,fac-02,r_fac-02' && await evaluate(`document.querySelector('select[data-filter="group"]').value`) === 'Facturación');
  await evaluate(`document.querySelector('#active .chip').click()`);
  ok('items: the chip removes its filter', (await shown()).split(',').length === 6);
  await evaluate(`(() => { const s = document.getElementById('search'); s.value = 'FACTURACION'; s.dispatchEvent(new Event('input')); })()`);
  ok('items: the search ignores case and accents', await shown() === 'fac-01,fac-02,r_fac-02');
  await evaluate(`(() => { const s = document.getElementById('search'); s.value = 'nada de nada'; s.dispatchEvent(new Event('input')); })()`);
  ok('items: with nothing left it says so', await shown() === '' && await evaluate(`document.querySelector('#nothing').offsetHeight > 0`));
  await evaluate(`document.querySelector('#clear').click()`);
  ok('items: "Quitar filtros" stays on the tab', (await shown()).split(',').length === 6 && await search() === '?view=all' && await evaluate(`document.querySelector('#clear').hidden`));
  // Un enlace a una caja de otra pestaña la abre.
  await go(`${url}items.html`);
  await evaluate(`location.hash = '#cfg-01'`);
  await until(() => evaluate(`!document.querySelector('#cfg-01').hidden`), 'a link to a card of another tab to open it');
  ok('items: a link to a card, from the summary, opens the tab of its status', await search() === '?view=closed#cfg-01' && await shown() === 'cfg-01');
  await tab('open');
  await evaluate(`document.querySelector('#fac-02 .done-note a').click()`);
  await until(() => evaluate(`!document.querySelector('#r_fac-02').hidden`), 'a link inside a card to open the tab it leads to');
  ok('items: "Ver antes y ahora" lands on its box', await search() === '?view=resolved#r_fac-02' && await evaluate(`(() => { const r = document.querySelector('#r_fac-02').getBoundingClientRect(); return r.top >= 0 && r.top < innerHeight; })()`));
  // Los números de la tabla del resumen bajan a la lista, sin recargar.
  await go(`${url}items.html`);
  const loadsBefore = loads();
  await evaluate(`document.querySelector('.summary a[href*="view=closed"][href*="group="]').click()`);
  await until(async () => await at() === 'list', 'a number of the table to go down to the list');
  ok('items: a number of the table sets its status and group and goes down to the list, without loading', await shown() === 'cfg-01' && await evaluate(`document.querySelector('select[data-filter="group"]').value`) === 'Configuración' && loads() === loadsBefore);
  // La rueda: del resumen se salta a la lista y de la lista al resumen, sin quedarse en medio.
  const wheel = async (deltaY) => {
    await call('Input.dispatchMouseEvent', { type: 'mouseWheel', x: 600, y: 500, deltaX: 0, deltaY });
    let last = -1;
    await until(async () => { await sleep(250); const y = await evaluate(`scrollY`); const still = y === last; last = y; return still; }, 'the scroll to settle');
  };
  ok('items: with one card, the list still fills the window: no summary in sight', await evaluate(`document.querySelector('#overview').getBoundingClientRect().bottom <= document.querySelector('.menu').offsetHeight`));
  await wheel(-120);
  ok('items: a short turn of the wheel up from the list goes back to the summary', await at() === 'summary' && await evaluate(`scrollY`) === 0);
  await wheel(120);
  ok('items: and a short one down goes to the list', await at() === 'list');
  await evaluate(`document.querySelector('#go-unanswered') && window.scrollTo(0, 0)`);
  await evaluate(`document.querySelector('.summary tbody th a').click()`);
  await until(async () => await at() === 'list', 'the name of a group to go down to the list');
  ok('items: the name of a group leads to everything in it', await shown() === 'fac-01,fac-02,r_fac-02');
  // Dentro de la lista se baja con normalidad, y abrir una tarjeta no mueve la página.
  await wheel(300);
  const inside = await evaluate(`scrollY`);
  ok('items: inside the list the wheel moves as it always does', await at() === 'inside');
  await evaluate(`document.querySelector('#r_fac-02 .top').click()`);
  await sleep(300);
  ok('items: folding a card does not move the page', Math.abs(await evaluate(`scrollY`) - inside) < 2);
  await evaluate(`document.querySelector('#r_fac-02 .top').click()`);
  await go(`${url}items.html?view=all`);

  await evaluate(`(() => { const f = document.querySelector('#fis-01 form.q'); f.querySelector('.edit').click(); f.querySelector('.remove').click(); })()`);
  await until(() => evaluate(`!document.querySelector('#fis-01').classList.contains('is-answered')`), 'the answer to be removed');
  ok('items: removing the answer empties answers.json', !JSON.parse(readFileSync(join(dir, 'answers.json'), 'utf8')).answers['fis-01']);

  // En «Todo», cada sección con su cabecera en banda y cuántas hay a la vista; con un grupo elegido, sin su subtítulo.
  ok('items: each section has its band, with how many are in sight', await evaluate(`[...document.querySelectorAll('main > section.sec:not([hidden])')].every((sec) => { const head = sec.querySelector('.sec-head'); return getComputedStyle(head).position === 'sticky' && sec.querySelector('[data-sec-n]').textContent === '· ' + sec.querySelectorAll('.card:not([hidden]),.resolved:not([hidden]):not(.partly)').length && head.getBoundingClientRect().left === 0 && head.offsetWidth === document.documentElement.clientWidth; })`));
  ok('items: white page, grey boxes; the selects and the search are equally tall', await evaluate(`(() => { const bg = (s) => getComputedStyle(document.querySelector(s)).backgroundColor, h = (s) => document.querySelector(s).offsetHeight; return bg('body') === 'rgb(255, 255, 255)' && bg('.card') === 'rgb(243, 244, 246)' && bg('.resolved') === 'rgb(243, 244, 246)' && h('.filters select') === 34 && h('#search') === 34; })()`));
  await evaluate(`(() => { const s = document.querySelector('select[data-filter="group"]'); s.value = s.options[1].value; s.dispatchEvent(new Event('change', { bubbles: true })); })()`);
  ok('items: with one group chosen, its subtitle is not repeated', await evaluate(`[...document.querySelectorAll('.group:not([hidden]) h3')].every((h) => h.hidden || h.hasAttribute('data-keep')) && document.querySelectorAll('.group:not([hidden])').length > 0`));
  await evaluate(`document.querySelector('#clear').click()`);
  ok('items: without the filter the group subtitles are back', await evaluate(`[...document.querySelectorAll('.group:not([hidden]) h3')].every((h) => !h.hidden)`));
  await tab('open');
  ok('items: in a tab there are no bands: the title is the tab, and a group says when it is to decide', await evaluate(`[...document.querySelectorAll('.sec-head')].every((h) => h.offsetHeight === 0) && document.querySelector('#decide .grp-head').innerText.toLowerCase().includes('hay que decidir')`));
  await tab('all');
  // Plegar: la tarjeta se queda en una línea, se recuerda al recargar y un enlace a ella la despliega.
  await evaluate(`document.querySelector('#cfg-01 .top').click()`);
  ok('items: a folded card is one line', await evaluate(`(() => { const c = document.querySelector('#cfg-01'); return c.classList.contains('folded') && c.querySelector('.body').offsetHeight === 0 && c.offsetHeight < 50 && c.offsetWidth > 1200; })()`));
  ok('items: the folded line keeps what identifies the card', await evaluate(`(() => { const c = document.querySelector('#cfg-01'); return ['.kind', 'h4', '.grp', '.id'].every((s) => c.querySelector(s).offsetHeight > 0); })()`));
  await go(`${url}items.html?view=all`);
  ok('items: the fold is remembered on reload', await evaluate(`document.querySelector('#cfg-01').classList.contains('folded')`));
  await evaluate(`location.hash = '#cfg-01'`);
  await until(() => evaluate(`!document.querySelector('#cfg-01').classList.contains('folded')`), 'a link to a folded card to unfold it');
  ok('items: a link to a folded card unfolds it', true);
  await tab('all');
  await evaluate(`document.querySelector('#fold-all').click()`);
  ok('items: fold all, every card one line (with a capture or a question too)', await evaluate(`[...document.querySelectorAll('.card')].every((c) => c.classList.contains('folded') && c.offsetHeight < 50)`));
  ok('items: fold all folds the resolved ones too, one line each', await evaluate(`[...document.querySelectorAll('.resolved')].every((c) => c.classList.contains('folded') && c.offsetHeight < 50)`));
  await evaluate(`document.querySelector('#unfold-all').click()`);
  ok('items: unfold all', await evaluate(`document.querySelectorAll('.folded').length`) === 0);
  // Un resuelto también se pliega: una línea con su estado, su título y su id; un enlace a él lo despliega.
  const fullHeight = await evaluate(`document.querySelector('#r_fac-02').offsetHeight`);
  await evaluate(`document.querySelector('#r_fac-02 .top').click()`);
  ok('items: a folded resolved box is one line and keeps what identifies it', await evaluate(`(() => { const c = document.querySelector('#r_fac-02'); return c.classList.contains('folded') && c.offsetHeight < 50 && c.querySelector('.body').offsetHeight === 0 && ['.res-state', 'h4', '.grp', '.id'].every((s) => c.querySelector(s).offsetHeight > 0); })()`) && fullHeight > 150);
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
  for (const id of pendingIds) await evaluate(`fetch('api/answers', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ id: ${JSON.stringify(id)}, question: document.querySelector('form[data-id="${id}"]').dataset.asked, text: 'vale' }) }).then((r) => r.ok)`);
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

  // A lo ancho de un portátil y más estrecho: Inicio sin huecos y ninguna página se sale por la derecha.
  const size = (width) => call('Emulation.setDeviceMetricsOverride', { width, height: 800, deviceScaleFactor: 1, mobile: false });
  await size(1288);
  await go(`${url}index.html`);
  ok('index at 1288: on top two halves, to answer and to review, equally tall; under them the other three in one row', await evaluate(`(() => { const r = (s) => document.querySelector(s).getBoundingClientRect(); const a = r('.p-answers'), v = r('.p-review'), p = r('.p-plan'), g = r('.p-running'), c = r('.p-counts'), home = r('.home'); return a.top === v.top && a.height === v.height && Math.abs(a.width - v.width) < 1 && a.left === home.left && Math.abs(v.right - home.right) < 1 && a.bottom < p.top && p.top === g.top && g.top === c.top && p.height === g.height && g.height === c.height && Math.abs(c.right - home.right) < 1; })()`));
  ok('index: on the top line the link shares the line of the title, at the right', await evaluate(`(() => { const box = document.querySelector('.p-answers'), b = box.getBoundingClientRect(), h = box.querySelector('h2').getBoundingClientRect(), a = [...box.querySelectorAll('a.go')].find((n) => !n.hidden).getBoundingClientRect(), mid = (a.top + a.bottom) / 2; return mid > h.top && mid < h.bottom && b.right - a.right < 24 && a.left > b.left + b.width / 2; })()`));
  ok('index: the link of each panel sits at its bottom', await evaluate(`[...document.querySelectorAll('.p-plan>.go, .p-running>.go, .p-counts>.go')].every((a) => Math.abs(a.getBoundingClientRect().bottom - document.querySelector('.p-plan .go').getBoundingClientRect().bottom) < 1)`));
  await size(900);
  ok('index at 900: the plan on the left, the other two stacked on its right', await evaluate(`(() => { const r = (s) => document.querySelector(s).getBoundingClientRect(); const p = r('.p-plan'), g = r('.p-running'), c = r('.p-counts'); return g.left > p.right && c.left === g.left && c.top > g.bottom && Math.abs(c.bottom - p.bottom) < 1; })()`));
  await size(400);
  ok('index at 400: one under the other', await evaluate(`(() => { const r = (s) => document.querySelector(s).getBoundingClientRect(); return r('.p-review').top > r('.p-answers').bottom && r('.p-running').top > r('.p-plan').bottom && r('.p-counts').top > r('.p-running').bottom; })()`));
  for (const width of [1288, 760, 400]) {
    await size(width);
    const wide = [];
    for (const name of ['index.html', 'plan.html', 'now.html', 'items.html', 'items.html?view=all']) {
      await go(`${url}${name}`);
      if (await evaluate(`document.documentElement.scrollWidth > innerWidth`)) wide.push(name);
    }
    ok(`at ${width}: no page is wider than the window`, wide.length === 0);
    if (width === 760) {
      ok('items at 760: the filters share one row', await evaluate(`(() => { const t = [...document.querySelectorAll('.filters .tools > *')].map((n) => n.getBoundingClientRect()); return t.every((b) => b.top === t[0].top); })()`));
      await go(`${url}items.html`);
      ok('items at 760: no header of the table runs over the next', await evaluate(`[...document.querySelectorAll('.summary thead th')].every((th) => th.scrollWidth <= th.clientWidth)`));
    }
  }
  await call('Emulation.setDeviceMetricsOverride', { width: 1400, height: 900, deviceScaleFactor: 1, mobile: false });
  await go(`${url}now.html#in-progress`);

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
  ok('index: "Ver lo que está en marcha" lands on the "En marcha" tab', true);

  // Al día sola: cambia el dato, la página se rehace y recarga.
  await go(`${url}items.html`);
  report.title = 'Pendientes con otro título';
  writeFileSync(reportFile, JSON.stringify(report, null, 2));
  await until(() => evaluate(`document.querySelector('h1').textContent === 'Pendientes con otro título'`), 'the page to reload with the new title', 10000);
  ok('items: the page reloads by itself when the data changes', true);

  // Datos rotos: la página lo dice y se queda como estaba.
  writeFileSync(reportFile, '{');
  await until(() => evaluate(`!document.getElementById('data-error').hidden`), 'the data error to show', 10000);
  ok('items: broken data shows a notice and keeps the page', await evaluate(`document.querySelector('h1').textContent === 'Pendientes con otro título'`));
});
