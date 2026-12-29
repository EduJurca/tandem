#!/usr/bin/env node
// report-e2e-long.mjs — un reporte largo (49 puntos inventados) en un Chrome de verdad: de diez en diez,
// plegado de entrada, y los enlaces y filtros que tienen que sacar a la luz lo que está escondido.
// Uso: node tests/report-e2e-long.mjs

import { readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { sleep, testInBrowser, until } from './report-browser.mjs';

function longReport({ report, reportFile, todayFile }) {
  const full = { ...report, title: 'Reporte largo', groups: ['Uno', 'Dos'], items: [] };
  const many = (prefix, n, extra) => { for (let i = 1; i <= n; i++) full.items.push({ id: `${prefix}-${String(i).padStart(2, '0')}`, group: i <= 10 ? 'Uno' : 'Dos', title: `Punto ${prefix} ${i}`, kind: 'missing', task: { asks: 'a', change: 'b' }, check: { files: ['x.js'], found: 'c' }, ...extra }); };
  many('pte', 23, {}); many('dec', 12, { kind: 'decide', check: undefined, note: 'n' });
  many('res', 14, { resolved: { date: '02/01/2027', done: 'd', checked: 'e', captures: [] } });
  writeFileSync(reportFile, JSON.stringify(full, null, 2));
  rmSync(todayFile);  // nombra puntos del ejemplo
}

await testInBrowser('report e2e, long', async ({ ok, url, dir, todayFile, evaluate, go, problems }) => {
  await go(`${url}items.html`);
  const inSight = (sec) => evaluate(`[...document.querySelectorAll('#${sec} .card, #${sec} .resolved')].filter((c) => c.offsetHeight > 0).length`);
  const moreText = (sec) => evaluate(`(() => { const b = document.querySelector('#${sec} .more'); return b.hidden ? '' : b.textContent; })()`);
  const choose = (name, value) => evaluate(`(() => { const s = document.querySelector('select[data-filter="${name}"]'); s.value = '${value}'; s.dispatchEvent(new Event('change', { bubbles: true })); })()`);
  const search = () => evaluate(`location.search + location.hash`);
  await evaluate(`document.querySelector('[data-view="open"]').click()`);
  ok('long: in a tab, ten per section and no bands', await inSight('changes') === 10 && await inSight('decide') === 12 && await inSight('resolved') === 0 && await evaluate(`document.querySelector('.sec-head').offsetHeight`) === 0);
  await evaluate(`document.querySelector('[data-view="all"]').click()`);
  ok('long: ten per section and a button with the rest; one or two over are shown', await inSight('changes') === 10 && await moreText('changes') === 'Ver 13 más' && await inSight('decide') === 12 && await moreText('decide') === '' && await inSight('resolved') === 10 && await moreText('resolved') === 'Ver 4 más');
  ok('long: the section and the tab say how many there are, not how many are in sight', await evaluate(`document.querySelector('#changes [data-sec-n]').textContent`) === '· 23' && await evaluate(`document.querySelector('[data-view="all"] span').textContent`) === '49');
  ok('long: a group with all its cards behind the button waits with them', await evaluate(`[...document.querySelectorAll('#changes .group')].map((g) => g.offsetHeight > 0).join()`) === 'true,false');
  ok('long: they come folded', await evaluate(`[...document.querySelectorAll('.card, .resolved')].every((c) => c.classList.contains('folded'))`));
  await evaluate(`document.querySelector('#changes .more').click()`);
  ok('long: the button shows the rest, and offers to go back', await inSight('changes') === 23 && await moreText('changes') === 'Ver sólo las 10 primeras');
  await choose('kind', 'missing');
  ok('long: a kind leaves the resolved ones out, its number says the same, and the filter starts again from ten', await inSight('resolved') === 0 && await inSight('changes') === 10
    && await evaluate(`document.querySelector('select[data-filter="kind"] option[value="missing"]').textContent`) === 'Falta (23)' && await evaluate(`document.querySelector('#count').textContent`) === '23 de 49');
  await evaluate(`document.querySelector('[data-view="resolved"]').click()`);
  ok('long: another tab drops the kind', await evaluate(`document.querySelector('select[data-filter="kind"]').hidden && document.querySelector('#count').textContent === ''`) && await inSight('resolved') === 10 && await inSight('changes') === 0);
  await evaluate(`window.scrollTo(0, document.querySelector('#list').offsetTop + 500)`);
  await evaluate(`document.querySelector('[data-view="open"]').click()`);
  ok('long: a tab opened from below shows from its start', await evaluate(`(() => { const r = document.querySelector('.card:not([hidden])').getBoundingClientRect(), n = document.querySelector('.filters').getBoundingClientRect(); return r.top >= n.bottom && r.top - n.bottom < 120; })()`));
  await evaluate(`document.querySelector('[data-view="resolved"]').click()`);
  await evaluate(`location.hash = '#pte-23'`);
  await until(() => evaluate(`document.querySelector('#pte-23').offsetHeight > 50`), 'a link to a card behind the button to show it');
  ok('long: a link to a card behind the button of another tab opens the tab and the section, and unfolds the card', await search() === '?view=open#pte-23' && await inSight('changes') === 23 && await evaluate(`(() => { const r = document.querySelector('#pte-23').getBoundingClientRect(); return r.top >= 0 && r.top < innerHeight; })()`));
  await evaluate(`document.querySelector('#pte-02 .top').click()`);
  await go(`${url}items.html`);
  ok('long: only what was unfolded by hand is remembered, not what a link opened', await evaluate(`!document.querySelector('#pte-02').classList.contains('folded') && document.querySelector('#pte-23').classList.contains('folded') && document.querySelector('#pte-01').classList.contains('folded')`));
  // En «Tareas», lo mismo en las listas que crecen; una lista corta sale entera y sin botón.
  const lineOf = (n) => ({ n, text: `Línea ${n}` });
  writeFileSync(todayFile, JSON.stringify({ decided: Array.from({ length: 16 }, (_, i) => lineOf(i + 1)), parked: Array.from({ length: 12 }, (_, i) => lineOf(i + 1)), in_progress: Array.from({ length: 14 }, (_, i) => lineOf(i + 1)) }));
  await until(async () => { await sleep(200); return readFileSync(join(dir, 'site', 'now.html'), 'utf8').includes('Línea 16'); }, 'the long lists to be written', 10000);
  const rowsOf = async (part, rows) => {
    await go(`${url}now.html?${part}#${part}`);
    return evaluate(`(() => { const s = document.querySelector('section[data-part="${part}"]'), b = s.querySelector('.more'); return [...s.querySelectorAll('${rows}')].filter((r) => r.offsetHeight > 0).length + '|' + (b && !b.hidden ? b.textContent : ''); })()`);
  };
  ok('long: «Decidido» shows ten and a button', await rowsOf('decided', 'li') === '10|Ver 6 más');
  await evaluate(`document.querySelector('section[data-part="decided"] .more').click()`);
  ok('long: the button shows them all, and goes back', await evaluate(`[...document.querySelectorAll('section[data-part="decided"] li')].every((r) => r.hidden || r.offsetHeight > 0) && document.querySelector('section[data-part="decided"] .more').textContent === 'Ver sólo los 10 primeros'`));
  ok('long: «Hecho» too; two over, or what is in progress, come whole', await rowsOf('done', 'tbody tr') === '10|Ver 4 más' && await rowsOf('parked', 'li') === '12|' && await rowsOf('in-progress', 'li[data-line]') === '14|');
  // Lo terminado, por revisar: trece, de diez en diez.
  const review = Array.from({ length: 13 }, (_, i) => ({ item: `res-${String(i + 1).padStart(2, '0')}`, where: 'Sin subir' }));
  writeFileSync(todayFile, JSON.stringify({ review, in_progress: [lineOf(1)] }));
  await until(async () => { await sleep(200); return readFileSync(join(dir, 'site', 'now.html'), 'utf8').includes('id="rev-res-13"'); }, 'the work to review to be written', 10000);
  await go(`${url}index.html`);
  ok('review: the index says how many wait, and the bar does not count them as questions', await evaluate(`(() => { const p = document.querySelector('[data-review-panel]'); return !p.querySelector('.go').hidden && p.querySelector('[data-nothing-left]').hidden && p.querySelector('h2').textContent === 'Por revisar: 13' && document.querySelector('.menu [data-unanswered]').hidden; })()`));
  await go(`${url}now.html`);
  const answersNow = () => JSON.parse(readFileSync(join(dir, 'answers.json'), 'utf8')).answers;
  const reviewCount = () => evaluate(`document.querySelector('[data-tab="review"] span').textContent`);
  const visible = () => evaluate(`[...document.querySelectorAll('.to-review')].filter((b) => b.offsetHeight > 0).length`);
  await until(() => evaluate(`!document.querySelector('section[data-part="review"]').hidden`), 'Tareas to open on what waits for the go-ahead');
  ok('review: with nothing to answer Tareas opens there: one line each, ten and a button', await visible() === 10 && await reviewCount() === '13' && await evaluate(`[...document.querySelectorAll('.to-review')].slice(0, 10).every((b) => b.offsetHeight < 50) && document.querySelector('section[data-part="review"] .more').textContent === 'Ver 3 más'`));
  await evaluate(`document.querySelector('#rev-res-01 .top').click()`);
  ok('review: opened, what was done and the two answers', await evaluate(`(() => { const b = document.querySelector('#rev-res-01'); return b.querySelectorAll('dl > div').length === 3 && b.querySelector('.before-after').offsetHeight > 0 && b.querySelector('.yes').offsetHeight > 0; })()`));
  await evaluate(`document.querySelector('#rev-res-01 .yes').click()`);
  await until(() => evaluate(`document.querySelector('#rev-res-01').classList.contains('is-answered')`), 'the go-ahead to be saved');
  ok('review: «Está bien» is saved at once, takes it off the list and lowers the number; the next one comes up', answersNow()['rev-res-01'].option_text === 'Está bien' && await evaluate(`document.querySelector('#rev-res-01').hidden && document.querySelector('#rev-res-12').offsetHeight > 0`) && await reviewCount() === '12');
  await evaluate(`(() => { const b = document.querySelector('#rev-res-02'); b.querySelector('.top').click(); b.querySelector('.no').click(); b.querySelector('form').requestSubmit(); })()`);
  ok('review: «Hay que cambiar algo» asks what', await evaluate(`document.querySelector('#rev-res-02 .q-state').textContent`) === 'Escribe qué hay que cambiar.' && !answersNow()['rev-res-02']);
  // Lo que se está escribiendo no se pierde si la página cambia mientras.
  await evaluate(`document.querySelector('#rev-res-02 textarea').value = 'el color del borde'`);
  writeFileSync(todayFile, JSON.stringify({ review, in_progress: [lineOf(1), lineOf(2)] }));
  await until(() => evaluate(`!!document.querySelector('.live-notice')`), 'the notice that the page has changed', 10000);
  ok('review: what is being written is not lost when the data changes', await evaluate(`document.querySelector('#rev-res-02 textarea').value`) === 'el color del borde');
  await evaluate(`document.querySelector('#rev-res-02 form').requestSubmit()`);
  await until(() => evaluate(`document.querySelector('#rev-res-02').classList.contains('is-answered')`), 'the change asked for to be saved');
  ok('review: what has to change stays in sight, folded, until the page is loaded again', await evaluate(`(() => { const b = document.querySelector('#rev-res-02'); return !b.hidden && b.classList.contains('folded'); })()`));
  await go(`${url}now.html?again#decided`);
  ok('review: answered, it waits in «Decidido» with what was said, and is no longer in the list', answersNow()['rev-res-02'].text === 'el color del borde' && await evaluate(`[...document.querySelectorAll('[data-answered-waiting] li')].map((li) => li.dataset.waiting + ':' + /Está bien|«el color del borde»/.test(li.querySelector('.you-said').textContent)).join()`) === 'rev-res-01:true,rev-res-02:true' && await evaluate(`document.querySelector('#rev-res-01').hidden`));
  await evaluate(`document.querySelector('[data-waiting="rev-res-01"] .change').click()`);
  await until(() => evaluate(`document.querySelector('#rev-res-01').offsetHeight > 50`), '«Cambiar la respuesta» to open it again');
  await evaluate(`document.querySelector('#rev-res-01 .remove').click()`);
  await until(async () => await reviewCount() === '12', 'the answer to be removed');
  ok('review: the answer can be changed or removed', !answersNow()['rev-res-01']);
  await go(`${url}now.html?last#rev-res-13`);
  ok('review: a link to one behind the button shows it open', await evaluate(`(() => { const b = document.querySelector('#rev-res-13'), r = b.getBoundingClientRect(); return b.offsetHeight > 50 && r.top >= 0 && r.top < innerHeight; })()`));
  // Pidió un cambio: vuelve la primera, con lo que dijo y la contestación a la vista sin abrirla.
  const back = review.map((r) => (r.item === 'res-02' ? { ...r, id: 'rev-res-02-2', thread: [{ answer: 'rev-res-02', reply: 'Ya va en gris.' }] } : r));
  writeFileSync(todayFile, JSON.stringify({ review: back, in_progress: [lineOf(1)] }));
  await until(async () => { await sleep(200); return readFileSync(join(dir, 'site', 'now.html'), 'utf8').includes('id="rev-res-02-2"'); }, 'the reply to be written', 10000);
  await go(`${url}now.html?reply#review`);
  ok('review: with a reply it comes back first, and both are read with it folded', await evaluate(`(() => { const b = document.querySelector('.to-review'), t = b.querySelector('.thread'); return b.id === 'rev-res-02-2' && b.classList.contains('folded') && t.offsetHeight > 0 && t.textContent.includes('«el color del borde»') && t.textContent.includes('Ya va en gris.') && b.querySelector('.body').offsetHeight === 0; })()`));
  await go(`${url}index.html`);
  const halves = () => evaluate(`(() => { const r = (s) => document.querySelector(s).getBoundingClientRect(); return { list: r('.p-review ul').height > 0, level: Math.abs(r('.p-answers h2').top - r('.p-review h2').top) < 1 }; })()`);
  const named = await halves();
  ok('index: it names what has a reply, and the titles of the two halves stay level', named.list && named.level);
  await go(`${url}now.html?ok#review`);
  await evaluate(`(() => { const b = document.querySelector('#rev-res-02-2'); b.querySelector('.top').click(); b.querySelector('.yes').click(); })()`);
  await until(() => evaluate(`document.querySelector('#rev-res-02-2').hidden`), 'the go-ahead to the change');
  await go(`${url}index.html`);
  ok('index: once it is right it is no longer named', !(await halves()).list);
  ok(`no page error in all of it${problems.length ? `: ${problems.join(' | ')}` : ''}`, problems.length === 0);
}, { prepare: longReport });
