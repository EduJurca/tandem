#!/usr/bin/env node
// report-research.test.mjs — los reportes de investigación sin navegador: qué datos se exigen, de dónde sale la
// certeza y qué enseñan las páginas. Uso: node tests/report-research.test.mjs

import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

const TMP = mkdtempSync(join(tmpdir(), 'tandem-research-test-'));
process.env.TANDEM_DATA_DIR = join(TMP, 'data');
const { loadReport } = await import('../scripts/report-model.mjs');
const { renderSite } = await import('../scripts/report-render.mjs');
const { certaintyLevel, quoteMark } = await import('../scripts/report-research.mjs');
const { createReportServer } = await import('../scripts/report-server.mjs');
const { main } = await import('../scripts/report.mjs');

let pass = 0; let fail = 0;
function ok(desc, cond) {
  if (cond) { pass++; process.stdout.write(`  ✓ ${desc}\n`); }
  else { fail++; process.stdout.write(`  ✗ ${desc}\n`); }
}
const PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==', 'base64');
// El ejemplo de la skill es el que se prueba: si el formato cambia, cambian los dos.
const skill = readFileSync(fileURLToPath(new URL('../skills/report/SKILL.md', import.meta.url)), 'utf8');
const example = () => JSON.parse(skill.split('## A research report')[1].match(/```json\n([\s\S]*?)```/)[1]);
let n = 0;
function write(change = () => {}) {
  const dir = join(TMP, `r${n++}`);
  mkdirSync(join(dir, 'captures'), { recursive: true });
  writeFileSync(join(dir, 'captures', 'fab-2026.png'), PNG);
  const report = example();
  change(report);
  writeFileSync(join(dir, 'report.json'), JSON.stringify(report));
  return dir;
}
const errorsOf = (change) => loadReport(write(change)).errors.join('\n');
const warningsOf = (change) => loadReport(write(change)).warnings.join('\n');
const pages = (change) => renderSite(loadReport(write(change)));

process.stdout.write('the data\n');
ok('the example of the skill is valid, with no warning', errorsOf() === '' && warningsOf() === '');
ok('a citation that leads nowhere, in the answer or against it', /\[@nada\]/.test(errorsOf((r) => { r.items[0].finding += ' [@nada]'; })) && /\[@nada\]/.test(errorsOf((r) => { r.items[0].against[0].ref = 'nada'; })));
ok('values that are not on the list', /conclusion/.test(errorsOf((r) => { r.items[0].conclusion = 'sure'; })) && /proof/.test(errorsOf((r) => { r.references[0].custom.proof = 'x'; })) && /read/.test(errorsOf((r) => { r.references[0].custom.read = 'constructor'; })));
ok('a link that is not http or https', /URL/.test(errorsOf((r) => { r.references[0].URL = 'javascript:alert(1)'; })) && /URL/.test(errorsOf((r) => { r.references[0].URL = 'x'; })));
ok('a repeated key or question, an unknown group, a capture that is not there', /repeated/.test(errorsOf((r) => { r.references[1].id = 'FAB-2026'; })) && /repeated/.test(errorsOf((r) => { r.items.push(r.items[0]); })) && /group/.test(errorsOf((r) => { r.items[0].group = 'x'; })) && /captures/.test(errorsOf((r) => { r.references[0].custom.capture = 'captures/../x.png'; })));
ok('one option, or five', [1, 5].every((k) => /two to four/.test(errorsOf((r) => { r.proposals.options = Array(k).fill(r.proposals.options[1]); }))));
ok('a key that does not exist, and data that is not what it should be, are said without breaking', /unknown key "x"/.test(warningsOf((r) => { r.items[0].x = 1; })) && [{ items: null }, { references: 3 }, { summary: 'x' }, { proposals: [] }, { groups: null }, { items: [null] }, { references: [null] }].every((bad) => errorsOf((r) => Object.assign(r, bad)) !== ''));
ok('warnings: no citation, certainty by halves, something against unexplained, a source nobody cites', /cites no source/.test(warningsOf((r) => { r.items[0].finding = 'Sí.'; })) && /certainty/.test(warningsOf((r) => { delete r.items[0].certainty.why; })) && /not explained/.test(warningsOf((r) => { delete r.items[0].against[0].explained; })) && /no answer cites/.test(warningsOf((r) => { r.references.push({ ...r.references[1], id: 'sola' }); })));
ok('a summary over 120 words', /over 120/.test(warningsOf((r) => { r.summary.asks = 'a '.repeat(130); })));

process.stdout.write('the certainty comes from the five questions\n');
const yes = { answers_it: true, against_open: false, read_and_holds: true, only_interested_or_old: false, independent_or_origin: true };
ok('each one lowers it as it should', certaintyLevel(yes) === 'alta' && certaintyLevel({ ...yes, answers_it: false }) === 'baja' && certaintyLevel({ ...yes, against_open: true }) === 'baja'
  && certaintyLevel({ ...yes, read_and_holds: false }) === 'media' && certaintyLevel({ ...yes, only_interested_or_old: true }) === 'media' && certaintyLevel({ ...yes, independent_or_origin: false }) === 'media');
ok('with one missing there is no level', certaintyLevel({ ...yes, answers_it: undefined }) === null && certaintyLevel(undefined) === null);

process.stdout.write('the pages\n');
{
  const site = pages();
  ok('two: Inicio and Bibliografía, and the menu says so', Object.keys(site).join() === 'index.html,items.html' && /<nav[\s\S]*Bibliografía<\/a>[\s\S]*<\/nav>/.test(site['index.html']) && !/<nav[\s\S]*Tareas[\s\S]*<\/nav>/.test(site['index.html']));
  ok('citations are numbers, by order of appearance, and each opens its source', /data-source="fab-2026"[^>]*>1</.test(site['index.html']) && /data-source="prueba-1"[^>]*>2</.test(site['index.html']) && /id="source-fab-2026"/.test(site['index.html']) && !/\[@/.test(site['index.html'].split('<script>')[0]));
  ok('the link jumps to the phrase', /href="https:\/\/example\.org\/limites#:~:text=up%20to%208%2C000%20rows"/.test(site['items.html']));
  ok('the level and what goes against it are on the card', /Certeza alta/.test(site['index.html']) && /Lo que va en contra/.test(site['index.html']));
  const evil = '<img src=x onerror=alert(1)>"\'';
  const bad = pages((r) => { r.title = evil; r.items[0].finding = `${evil} [@fab-2026]`; r.items[0].against[0].says = evil; Object.assign(r.references[0].custom.quote, { exact: evil, prefix: evil }); r.references[0].title = evil; r.references[0].author = [{ literal: evil }]; r.references[0].URL = 'https://example.org/"onmouseover="x'; r.proposals.options[0].title = evil; });
  ok('what the data brings is text, never HTML', Object.values(bad).every((html) => !/<img src=x/.test(html) && !/"onmouseover="x/.test(html)));
}

process.stdout.write('what `refs` found\n');
{
  const dir = write();
  const ref = example().references[0];
  const save = (row) => writeFileSync(join(dir, 'refs-check.json'), JSON.stringify({ references: { 'fab-2026': row } }));
  const html = () => renderSite(loadReport(dir))['items.html'];
  ok('before running it, the phrase is unchecked', /Frase sin comprobar/.test(html()));
  save({ result: 'found', mark: quoteMark(ref) });
  ok('found', /La frase está en la página/.test(html()));
  save({ result: 'not_found', mark: quoteMark(ref), similar: { text: 'up to 800 rows <b>' } });
  ok('not found, with the similar one beside it', /no aparece/.test(html()) && /up to 800 rows &lt;b&gt;/.test(html()));
  save({ result: 'found', mark: 'de-otra-frase' });
  ok('if the phrase has changed since, it does not count', /Frase sin comprobar/.test(html()));
  writeFileSync(join(dir, 'refs-check.json'), 'roto');
  ok('a broken file is as if there were none', /Frase sin comprobar/.test(html()));
}

process.stdout.write('the command and the server\n');
{
  const dir = write();
  const out = [];
  ok('check counts questions and references', await main(['check', dir], (l) => out.push(l)) === 0 && out.some((l) => /1 questions .*2 references/.test(l)));
  const server = createReportServer(dir, { port: 0 });
  const { url } = await server.listen();
  const code = async (p) => (await fetch(new URL(p, url))).status;
  ok('serves its two pages, and answers that the others do not exist', await code('') === 200 && await code('items.html') === 200 && await code('now.html') === 404);
  ok('the page can ask for its state', (await (await fetch(new URL('api/state', url))).json()).error === '');
  await server.close();
}

rmSync(TMP, { recursive: true, force: true });
process.stdout.write(`\nreport research: ${pass} ok, ${fail} failures\n`);
process.exit(fail ? 1 : 0);
