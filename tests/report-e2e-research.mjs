#!/usr/bin/env node
// report-e2e-research.mjs — una investigación en un Chrome de verdad: los números que abren su fuente, el visto
// bueno, la decisión y el aviso de lo que falta para cerrar. Uso: node tests/report-e2e-research.mjs

import { existsSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { main } from '../scripts/report.mjs';
import { quoteMark } from '../scripts/report-research.mjs';
import { ROOT, testInBrowser, until } from './report-browser.mjs';

const skill = readFileSync(join(ROOT, 'skills', 'report', 'SKILL.md'), 'utf8');
const research = JSON.parse(skill.split('## A research report')[1].match(/```json\n([\s\S]*?)```/)[1]);
research.references[0].custom.capture = 'captures/fac-01.png';

await testInBrowser('report e2e, research', async ({ ok, url, dir, reportFile, todayFile, evaluate, go, call, problems }) => {
  const answers = () => (existsSync(join(dir, 'answers.json')) ? JSON.parse(readFileSync(join(dir, 'answers.json'), 'utf8')).answers : {});
  const write = () => writeFileSync(reportFile, JSON.stringify(research, null, 2));
  const text = (sel) => evaluate(`document.querySelector(${JSON.stringify(sel)})?.innerText ?? ''`);
  const click = (sel) => evaluate(`document.querySelector(${JSON.stringify(sel)}).click()`);
  const run = (...args) => main(args, () => {});
  rmSync(todayFile, { force: true });
  write();
  writeFileSync(join(dir, 'refs-check.json'), JSON.stringify({ references: { 'fab-2026': { result: 'found', mark: quoteMark(research.references[0]) } } }));
  await until(async () => { try { return /id="source-fab-2026"/.test(await (await fetch(url)).text()); } catch { return false; } }, 'the research pages to be built');
  await go(url);

  await click('.rs-cite[data-source="fab-2026"]');
  ok('a number opens its source, with the phrase marked and the capture loaded', await until(() => evaluate(`(() => { const d = document.querySelector('dialog[open]'), i = d?.querySelector('img'); return d?.id === 'source-fab-2026' && d.querySelector('mark').textContent === 'up to 8,000 rows' && i.complete && i.naturalWidth > 0; })()`), 'the source to open'));
  await evaluate(`document.querySelector('dialog[open]').dispatchEvent(new MouseEvent('click', { bubbles: true }))`);
  ok('a click outside closes it', !(await evaluate(`!!document.querySelector('dialog[open]')`)));

  ok('not closed: the page says what is missing', /Sin cerrar/.test(await text('.rs-state')) && /2 fuentes sin mirar/.test(await text('.rs-state')));
  const chips = () => text('#p-01 .rs-chips');
  ok('before the person answers, the card says that their go-ahead is missing, and nothing that reads as answered', /Falta tu visto bueno/.test(await chips()) && !/contestad|respuesta|revisad/i.test(await chips()));
  ok('a link leads to the answer still to review', await evaluate(`(() => { const a = document.querySelector('[data-next-review]'); return !a.hidden && !!document.querySelector(a.getAttribute('href')).closest('#p-01'); })()`));
  await click('#p-01 .yes');
  await until(() => answers()['rev-p-01']?.option_text === 'Está bien', 'the go-ahead to be saved');
  ok('"Está bien" is saved, stays in sight and leaves nothing to review', await until(() => evaluate(`document.querySelector('main [data-reviews]').textContent === '0' && document.querySelector('#p-01 .verdict').offsetHeight > 0 && document.querySelector('[data-next-review]').hidden`), 'the count to go down'));
  ok('and once given, the card says so', /Le has dado el visto bueno/.test(await chips()) && !/Falta/.test(await chips()));
  await evaluate(`(() => { const f = document.querySelector('#dec-1 form'); f.querySelectorAll('input[type=radio]')[1].click(); f.requestSubmit(); })()`);
  await until(() => answers()['dec-1']?.option_text === 'Buscar otra', 'the choice to be saved');
  ok('the option chosen is saved, and the count of the menu goes away', await until(() => evaluate(`document.querySelector('.menu [data-unanswered]').hidden`), 'the count of the menu to go away'));

  const again = async (what, check) => { await until(async () => { await go(url); return check(); }, what, 15000); return true; };
  for (const ref of ['fab-2026', 'prueba-1']) await run('judge', dir, 'p-01', ref, 'holds', '--why', 'Lo dice igual.');
  ok('judged: nothing is missing, and the card counts it', await again('the judgements to show', async () => /No falta nada/.test(await text('.rs-state')) && /2 sostienen la respuesta/.test(await text('#p-01'))));
  await run('close', dir);
  ok('closed: it says when', await again('the closing to show', async () => /^Cerrada el \d\d\/\d\d\/\d{4}/.test(await text('.rs-state'))));
  research.items[0].finding = 'Hasta 9.000, sí [@fab-2026].\nCon 10.000 tarda unos 40 segundos [@prueba-1].';
  write();
  ok('changed afterwards: it says so, and the go-ahead is asked again', await again('the change to show', async () => /Ha cambiado/.test(await text('.rs-state')) && /ha cambiado después/.test(await text('#p-01 .q-state')) && /Falta tu visto bueno/.test(await chips())));

  await call('Emulation.setDeviceMetricsOverride', { width: 390, height: 800, deviceScaleFactor: 1, mobile: false });
  const fits = [];
  for (const page of ['', 'items.html']) { await go(`${url}${page}`); fits.push(await evaluate(`document.documentElement.scrollWidth <= innerWidth`)); }
  ok('on a phone nothing sticks out, on either page', fits.every(Boolean));
  ok('no errors in the console', problems.length === 0);
  if (problems.length) process.stdout.write(`    ${problems.slice(0, 3).join('\n    ')}\n`);
});
