#!/usr/bin/env node
// report-e2e-answers.mjs — contestar mientras los datos cambian, en un Chrome de verdad: lo que se guarda es
// lo que la persona tenía delante, y lo que estaba escribiendo no se pierde al ver los cambios.
// Uso: node tests/report-e2e-answers.mjs

import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { testInBrowser, until } from './report-browser.mjs';

await testInBrowser('report e2e, answers', async ({ ok, url, dir, report, reportFile, todayFile, evaluate, go, loads }) => {
  const answers = () => (existsSync(join(dir, 'answers.json')) ? JSON.parse(readFileSync(join(dir, 'answers.json'), 'utf8')).answers : {});
  const question = report.items.find((it) => it.id === 'fis-01').question;
  const [yes, no] = question.options;
  const write = (options, text = question.text) => {
    Object.assign(question, { options, text });
    writeFileSync(reportFile, JSON.stringify(report, null, 2));
  };
  const state = (id) => evaluate(`document.querySelector('form[data-id="${id}"] .q-state').textContent`);
  const form = (id) => evaluate(`(() => { const f = document.querySelector('form[data-id="${id}"]'), m = f.querySelector('input:checked'); return { chosen: m ? m.dataset.text : null, text: f.querySelector('textarea').value, open: f.offsetHeight > 0 && f.querySelector('textarea').offsetHeight > 0 }; })()`);
  const answer = (id, option, text) => evaluate(`(() => { const f = document.querySelector('form[data-id="${id}"]'); ${option ? `f.querySelector('input[value="${option}"]').click();` : ''} f.querySelector('textarea').value = ${JSON.stringify(text)}; f.dispatchEvent(new Event('input')); })()`);
  const send = (id) => evaluate(`document.querySelector('form[data-id="${id}"]').requestSubmit()`);
  const notice = () => until(() => evaluate(`!!document.querySelector('.live-notice')`), 'the notice that the page has changed', 10000);
  const seeChanges = async () => {
    const before = loads();
    await evaluate(`document.querySelector('.live-notice').click()`);
    await until(() => loads() > before, 'the page to load again');
    await until(() => evaluate(`!document.querySelector('.live-notice') && document.readyState === 'complete'`), 'the page to be ready');
  };

  // Las opciones se dan la vuelta con la página abierta y una marcada.
  await go(`${url}now.html#fis-01`);
  await answer('fis-01', 1, 'con matiz');
  write([no, yes]);
  await notice();
  await send('fis-01');
  await until(async () => /ha cambiado/.test(await state('fis-01')), 'the page to say that the question has changed');
  ok('options turned round while the page was open: nothing is saved, and what was written stays', !answers()['fis-01'] && (await form('fis-01')).text === 'con matiz' && (await form('fis-01')).chosen === yes);
  ok('the notice leaves room under the last question: it can be scrolled clear of it', await evaluate(`(() => { scrollTo(0, document.documentElement.scrollHeight); const last = [...document.querySelectorAll('.q-foot')].filter((f) => f.offsetHeight > 0).pop(); return last.getBoundingClientRect().bottom <= document.querySelector('.live-notice').getBoundingClientRect().top; })()`));
  await seeChanges();
  await until(async () => (await form('fis-01')).text === 'con matiz', 'what was being written to come back');
  ok('seeing the changes keeps the option by its wording and the text, not saved yet', (await form('fis-01')).chosen === yes && await state('fis-01') === 'Cambios sin guardar.' && await evaluate(`document.querySelector('form[data-id="fis-01"] input:checked').value`) === '2');
  await send('fis-01');
  await until(() => answers()['fis-01'], 'the answer to be saved');
  ok('and then it is saved with the wording that was chosen', answers()['fis-01'].option_text === yes && answers()['fis-01'].option === 2 && answers()['fis-01'].text === 'con matiz');

  // Otra pregunta con las mismas opciones: la marca no se da por buena.
  await go(`${url}now.html?again#fis-01`);
  await evaluate(`document.querySelector('form[data-id="fis-01"] .remove').click()`);
  await until(async () => await state('fis-01') === 'Respuesta quitada.', 'the answer to be removed');
  await answer('fis-01', 1, 'lo de antes');
  write([no, yes], '¿Se quita la línea del haber?');
  await notice();
  await send('fis-01');
  await until(async () => /ha cambiado/.test(await state('fis-01')), 'the page to say that the question has changed');
  ok('another question with the same options is not answered with the old one', !answers()['fis-01']);
  await seeChanges();
  await until(async () => (await form('fis-01')).text === 'lo de antes', 'the text to come back');
  ok('its option has to be marked again, and the page says so', (await form('fis-01')).chosen === null && /marca otra vez/i.test(await state('fis-01')));

  // Cambiar una respuesta ya guardada: al recargar sigue abierta con lo que se estaba escribiendo.
  await answer('fis-01', 1, 'primera');
  await send('fis-01');
  await until(() => answers()['fis-01'], 'the answer to be saved');
  await go(`${url}items.html?view=all#fis-01`);
  await evaluate(`document.querySelector('form[data-id="fis-01"] .edit').click()`);
  await answer('fis-01', null, 'segunda');
  report.intro = 'Otra introducción.';
  write(question.options, question.text);
  await notice();
  await seeChanges();
  await until(async () => (await form('fis-01')).text === 'segunda', 'the change to come back');
  ok('a saved answer being changed comes back open, with the change', (await form('fis-01')).open && await state('fis-01') === 'Cambios sin guardar.' && answers()['fis-01'].text === 'primera');

  // La pregunta desaparece: lo escrito se enseña, no se tira.
  await go(`${url}now.html?gone#t-sufijo`);
  await answer('t-sufijo', null, 'esto no se pierde');
  const today = JSON.parse(readFileSync(todayFile, 'utf8'));
  writeFileSync(todayFile, JSON.stringify({ ...today, points: today.points.filter((p) => p.id !== 't-sufijo') }));
  await notice();
  const before = loads();
  await evaluate(`document.querySelector('.live-notice').click()`);
  await until(() => loads() > before, 'the page to load again');
  await until(() => evaluate(`(document.querySelector('.live-notice')?.textContent || '').includes('«esto no se pierde»')`), 'what was written for a question that is gone to be shown');
  ok('a question that is gone: the page shows what was written for it', true);

  // «Por revisar»: igual.
  writeFileSync(todayFile, JSON.stringify({ review: [{ item: 'fac-02' }] }));
  await until(() => readFileSync(join(dir, 'site', 'now.html'), 'utf8').includes('id="rev-fac-02"'), 'the work to review to be written', 10000);
  await go(`${url}now.html?review#rev-fac-02`);
  await evaluate(`(() => { const b = document.querySelector('#rev-fac-02'); b.classList.contains('folded') && b.querySelector('.top').click(); b.querySelector('.no').click(); b.querySelector('textarea').value = 'el borde'; })()`);
  report.items.find((it) => it.id === 'fac-02').title = 'Otro título';
  write(question.options, question.text);
  await notice();
  await send('rev-fac-02');
  await until(async () => /ha cambiado/.test(await state('rev-fac-02')), 'the page to say that the review has changed');
  ok('review: what it asked about has changed, so nothing is saved', !answers()['rev-fac-02']);
  await seeChanges();
  await until(async () => (await form('rev-fac-02')).text === 'el borde', 'what has to change to come back');
  ok('review: what was being written comes back open', (await form('rev-fac-02')).open);
  await send('rev-fac-02');
  await until(() => answers()['rev-fac-02'], 'the review to be saved');
  ok('review: and it is saved', answers()['rev-fac-02'].option_text === 'Hay que cambiar algo' && answers()['rev-fac-02'].text === 'el borde');

  // El visto bueno deja de valer si después cambia lo hecho.
  const inReview = () => evaluate(`(() => { const b = document.querySelector('#rev-fac-02'); return { listed: b.offsetHeight > 0, changed: b.querySelector('.changed-mark').offsetHeight > 0, count: document.querySelector('[data-tab="review"] span').textContent, says: b.querySelector('.q-state').textContent }; })()`);
  await go(`${url}now.html?verdict#rev-fac-02`);
  await evaluate(`document.querySelector('#rev-fac-02 .yes').click()`);
  await until(() => answers()['rev-fac-02'].option === 1, 'the go-ahead to be saved');
  await until(async () => !(await inReview()).listed, 'the approved work to leave the list');
  ok('review: «Está bien» leaves the list, with nothing marked as changed', (await inReview()).count === '0' && !(await inReview()).changed);
  report.items.find((it) => it.id === 'fac-02').resolved.done = 'Ahora hace otra cosa.';
  write(question.options, question.text);
  await until(async () => (await inReview()).changed, 'the work that has changed to come back', 10000);
  const again = await inReview();
  ok('review: what was done changes, and it comes back marked, saying when it was approved', again.listed && again.count === '1' && /^Dijiste «Está bien» el .* pero ha cambiado después/.test(again.says));
  await go(`${url}index.html`);
  ok('index: it counts as waiting again', await evaluate(`document.querySelector('[data-reviews]').textContent`) === '1');
  await go(`${url}now.html?verdict-again#rev-fac-02`);
  await evaluate(`document.querySelector('#rev-fac-02 .yes').click()`);
  await until(async () => (await inReview()).count === '0', 'the new go-ahead to be saved');
  ok('review: approved again, it stands', !(await inReview()).changed && answers()['rev-fac-02'].option === 1);
});
