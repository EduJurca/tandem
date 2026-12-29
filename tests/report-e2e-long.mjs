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
    return evaluate(`(() => { const s = document.querySelector('section[data-part="${part}"]'), b = s.querySelector('.more'); return [...s.querySelectorAll('${rows}')].filter((r) => r.offsetHeight > 0).length + '|' + (b ? b.textContent : ''); })()`);
  };
  ok('long: «Decidido» shows ten and a button', await rowsOf('decided', 'li') === '10|Ver 6 más');
  await evaluate(`document.querySelector('section[data-part="decided"] .more').click()`);
  ok('long: the button shows them all, and goes back', await evaluate(`[...document.querySelectorAll('section[data-part="decided"] li')].every((r) => r.hidden || r.offsetHeight > 0) && document.querySelector('section[data-part="decided"] .more').textContent === 'Ver sólo los 10 primeros'`));
  ok('long: «Hecho» too; two over, or what is in progress, come whole', await rowsOf('done', 'tbody tr') === '10|Ver 4 más' && await rowsOf('parked', 'li') === '12|' && await rowsOf('in-progress', 'li[data-line]') === '14|');
  ok(`no page error in all of it${problems.length ? `: ${problems.join(' | ')}` : ''}`, problems.length === 0);
}, { prepare: longReport });
