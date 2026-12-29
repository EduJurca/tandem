#!/usr/bin/env node
// report-e2e-agents.mjs — los agentes en marcha y los comentarios que se les dejan, en un Chrome de
// verdad: salen y se quitan solos, y nada de lo que se escribe o se contesta se pierde por el camino.
// Los agentes son simulados (ficheros como los que deja Claude Code). Uso: node tests/report-e2e-agents.mjs

import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { localIso, readMessages, updateMessage } from '../scripts/report-messages.mjs';
import { testInBrowser, until } from './report-browser.mjs';

await testInBrowser('report e2e, agents', async ({ ok, url, dir, tmp, report, reportFile, evaluate, go, loads }) => {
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
  const reloads = loads();
  await evaluate(`location.reload()`).catch(() => {});
  await until(() => loads() > reloads, 'the page to load again');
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
  const beforeReload = loads();
  await evaluate(`location.reload()`).catch(() => {});
  await until(() => loads() > beforeReload, 'the page to load again');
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
});
