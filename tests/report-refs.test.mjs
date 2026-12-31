#!/usr/bin/env node
// report-refs.test.mjs — `tandem-report refs`: cuándo una frase está en una página (quote-search), qué enlaces
// se abren y cuáles no, y lo que deja escrito (report-refs). Sin internet: las páginas las sirve la prueba.
// Uso: node tests/report-refs.test.mjs

import { cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:http';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { gzipSync } from 'node:zlib';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const TMP = mkdtempSync(join(tmpdir(), 'tandem-refs-test-'));
process.env.TANDEM_DATA_DIR = join(TMP, 'data');

const { findQuote, htmlToText, normalize, normalizeMap, quoteSpans, readings } = await import('../scripts/quote-search.mjs');
const { checkReferences, isPublicAddress, printReferences, readReferences } = await import('../scripts/report-refs.mjs');
const { quoteMark } = await import('../scripts/report-research.mjs');
const { createReportServer } = await import('../scripts/report-server.mjs');
const { main } = await import('../scripts/report.mjs');

let pass = 0; let fail = 0;
function ok(desc, cond) {
  if (cond) { pass++; process.stdout.write(`  ✓ ${desc}\n`); }
  else { fail++; process.stdout.write(`  ✗ ${desc}\n`); }
}
const skillText = () => readFileSync(join(ROOT, 'skills', 'report', 'SKILL.md'), 'utf8');
const inHtml = (html, exact, more = {}) => findQuote(readings(html, 'html'), { exact, ...more });
const has = (html, exact) => inHtml(html, exact).found;

process.stdout.write('a phrase is found when it is the same one\n');
ok('spaces, line breaks, quotes and dashes do not count', has('<p>He said “up to\n  8,000&nbsp;rows” — it’s 3–5 a day</p>', 'He said "up to 8,000 rows" - it\'s 3-5 a day'));
ok('a tag inside a word does not split it; a block does', has('<p>re<b>fus</b>es</p><p>next</p>', 'refuses') && !has('<p>ref</p><p>uses</p>', 'refuses'));
ok('entities, accents written in two pieces and joined letters', has('<p>informaci&oacute;n &#x201C;&#241;&#8221; e\u0301xito ofi\u00adcial \ufb01n</p>', 'información "ñ" éxito oficial fin'));
ok('capitals, accents, figures and signs do count', !has('<p>May cause harm, está</p>', 'may cause harm') && !has('<p>está claro</p>', 'esta claro') && !has('<p>grew by 13%</p>', 'grew by 18%') && !has('<p>grew by +3%</p>', 'grew by -3%'));
ok('scripts, styles and comments are not read as text', !has('<script>var a = "one two three"</script><p>x</p>', 'one two three') || inHtml('<script>var a = "one two three"</script><p>x</p>', 'one two three').in === 'source');
ok('what only is in the source of the page is found, and says so', inHtml('<script>{"lines":["if coverage \\u003e= 0.8:"]}</script><p>x</p>', 'if coverage >= 0.8:').in === 'source');

process.stdout.write('where each letter comes from, to mark it\n');
{
  const samples = ['  He said “up to\n 8,000\u00a0rows”… — it’s 3–5  ', 'e\u0301xito o\ufb01\u00adcial x\u00b2 10\u207b\u2076 H\u2082O', '\ufeff a \u200b b\u0007c \ud83d\ude00 d', '', ' \n ', skillText()];
  ok('the text is the same as when it is levelled, whatever it has', samples.every((s) => normalizeMap(s).text === normalize(s)));
  const cut = (raw, exact, more) => quoteSpans(raw, { exact, ...more })?.map(([a, b]) => raw.slice(a, b)).join('|');
  ok('and it gives back the original pieces', cut('He said “up to\n  8,000\u00a0rows”, no more', '"up to 8,000 rows"') === '“up to\n  8,000\u00a0rows”' && cut('un e\u0301xito o\ufb01cial más', 'éxito oficial') === 'e\u0301xito o\ufb01cial' && cut('one two three four', 'one […] three') === 'one|three');
  ok('with several, the one after the prefix; and none if it is not the same', quoteSpans('a cat. the cat', { exact: 'cat', prefix: 'the ' })[0][0] === 11 && quoteSpans('up to 8,000 rows', { exact: 'up to 9,000 rows' }) === null);
}

process.stdout.write('a phrase does not start or end half-way through a word or a number\n');
ok('"5 %" is not in "15 %", nor "rows" in "arrows"', !has('<p>about 15 % of them</p>', '5 % of them') && !has('<p>arrows here</p>', 'rows here'));
ok('nor "$425" in "$425,000", nor "$425,000." in "$425,000.14", nor "1.5" in "11.5"', !has('<p>cost $425,000 more</p>', 'cost $425') && !has('<p>cost $425,000.14 more</p>', 'cost $425,000.') && !has('<p>of 11.5 m</p>', '1.5 m'));
ok('nor "5 degrees" in "-5 degrees"; in "3-5 degrees" it is', !has('<p>at -5 degrees</p>', '5 degrees') && has('<p>between 3-5 degrees</p>', '3-5 degrees'));
ok('an exponent is not one more figure: 10⁶ is not 106', !has('<p>10<sup>6</sup> cells</p>', '106 cells') && !has('<p>10<sup>6</sup> cells</p>', '10') && has('<p>10<sup>6</sup> cells</p>', '10⁶ cells') && has('<p>10⁶ cells</p>', '10^6 cells'));
ok('nor in a formula', !has('<math><msup><mn>10</mn><mn>6</mn></msup></math> cells', '106 cells') && has('<math><msup><mn>10</mn><mn>6</mn></msup></math> cells', '10⁶ cells'));

process.stdout.write('what a page adds in the middle\n');
ok('the number of a note is read or skipped', has('<p>is safe<sup><a href="#n">12</a></sup> for all</p>', 'is safe for all') && has('<p>is safe<sup><a href="#n">[1]</a></sup> for all</p>', 'is safe[1] for all'));
ok('a formula written in TeX', inHtml('<p>We find $3$--$13\\%$ of URLs</p>', 'We find 3–13% of URLs').in === 'math');
ok('a price is not a formula', !has('<p>from $5 to $6 a month \\o</p>', 'from 5 to 6 a month'));
ok('the copy that a formula carries for other programs is not read twice', has('<math><semantics><mn>3</mn><annotation encoding="x">\\text{3}</annotation></semantics></math>% of URLs', '3% of URLs'));

process.stdout.write('a phrase with «[…]»\n');
const long = '<p>One two three. Four five six. Seven eight nine.</p>';
ok('its pieces are there and in order', has(long, 'One two three. […] Seven eight') && has(long, 'One two three. [...] Seven eight') && !has(long, 'Seven eight […] One two three'));
ok('all of them', !has(long, 'One two three. […] ten eleven'));

process.stdout.write('one that only looks like it\n');
const near = inHtml('<p>Intro words. The drug is not recommended for children under six years of age. The end.</p>', 'The drug is recommended for children under six years of age.');
ok('never counts as found, and is shown', near.found === false && /is not recommended/.test(near.similar.text) && near.similar.likeness > 0.9);
ok('when nothing looks like it, nothing is shown', inHtml('<p>Completely different content about gardens and trees in spring.</p>', 'The drug is recommended for children under six').similar === null);
const twice = '<p>In mice, the dose was safe for all. In humans, the dose was safe for all.</p>';
ok('with several, the one after the prefix', inHtml(twice, 'the dose was safe', { prefix: 'In humans, ' }).before.endsWith('In humans, ') && inHtml(twice, 'the dose was safe').before.endsWith('In mice, '));

process.stdout.write('pages made badly, or on purpose\n');
const start = performance.now();
for (const evil of ['<a "'.repeat(200000), '<sup>'.repeat(200000), '<'.repeat(400000), '<a b="'.repeat(200000), '<!--'.repeat(200000), '<script>'.repeat(100000), `${'<sup>'.repeat(150000)}</sup>`, '<math><msup>'.repeat(100000), '$a'.repeat(200000), '&#'.repeat(200000)]) readings(evil, 'html').forEach((r) => normalize(r.text));
ok('are read without getting stuck', performance.now() - start < 8000);
ok('a ">" inside a value does not close the tag; a loose quote does not swallow the page', htmlToText('<p title="a > b">yes</p>').trim() === 'yes' && htmlToText('<p it\'s>yes</p><i>it\'s</i>').includes('yes'));
ok('what moves the cursor of a terminal is taken out', !/[\u0000-\u001f\u007f-\u009f\u202a-\u202e]/.test(normalize('a\u001b[2Jb\u0007c\u202ed')));

process.stdout.write('which addresses are opened\n');
ok('only the public ones', ['8.8.8.8', '2606:4700::1111'].every(isPublicAddress)
  && !['127.0.0.1', '10.1.2.3', '172.20.0.1', '192.168.1.1', '169.254.169.254', '100.64.0.1', '0.0.0.0', '224.0.0.1', '255.255.255.255', '::1', '::', 'fe80::1', 'fd00::1', '::ffff:127.0.0.1', '64:ff9b::7f00:1', '2002:7f00:1::', '2001:db8::1', 'x'].some(isPublicAddress));

// El servidor de las páginas de prueba: en 127.0.0.1, que sólo se abre porque la prueba lo permite.
const PAGE = `<!doctype html><title>t</title><p>${'Some words of a page that is long enough to be read as one. '.repeat(8)}</p><p>The server refuses to fulfill the request.</p>`;
const hits = {};
const site = createServer((req, res) => {
  hits[req.url] = (hits[req.url] || 0) + 1;
  hits.agent = req.headers['user-agent'];
  const html = (status, body, headers = {}) => { res.writeHead(status, { 'content-type': 'text/html; charset=utf-8', ...headers }); res.end(body); };
  const to = (location) => { res.writeHead(302, { location }); res.end(); };
  if (req.url === '/page') html(200, PAGE);
  else if (req.url === '/gzip') html(200, gzipSync(PAGE), { 'content-encoding': 'gzip' });
  else if (req.url === '/latin1') { res.writeHead(200, { 'content-type': 'text/html' }); res.end(Buffer.from(`<meta charset="iso-8859-1">${PAGE}<p>La niña comió</p>`, 'latin1')); }
  else if (req.url === '/moved') to('/page');
  else if (req.url === '/loop') to('/loop');
  else if (req.url === '/to-private') to('http://169.254.169.254/latest/meta-data/');
  else if (req.url === '/to-local-name') to(`http://localhost:${site.address().port}/secret`);
  else if (req.url === '/to-file') to('file:///etc/passwd');
  else if (req.url === '/gone') html(404, PAGE);
  else if (req.url === '/blocked') html(403, PAGE);
  else if (req.url === '/challenge') html(200, PAGE, { 'cf-mitigated': 'challenge' });
  else if (req.url === '/empty') html(200, '<div id="root"></div><noscript>Enable JavaScript</noscript>');
  else if (req.url === '/busy') html(hits['/busy'] > 1 ? 200 : 503, PAGE);
  else if (req.url === '/bomb') html(200, gzipSync(Buffer.alloc(40 * 1024 * 1024, 'a ')), { 'content-encoding': 'gzip' });
  else if (req.url === '/slow') { res.writeHead(200, { 'content-type': 'text/html' }); res.write('<p>'); }
  else if (req.url === '/pdf') { res.writeHead(200, { 'content-type': 'application/pdf' }); res.end('%PDF-1.4\nThe inter-\nnational server refuses to fulfill the request.\n'); }
  else if (req.url === '/image') { res.writeHead(200, { 'content-type': 'image/png' }); res.end('x'); }
  else html(200, PAGE);
});
await new Promise((r) => { site.listen(0, '127.0.0.1', r); });
const base = `http://127.0.0.1:${site.address().port}`;
const QUOTE = 'The server refuses to fulfill the request.';
const ref = (id, URL, exact = QUOTE, custom = {}) => ({ id, type: 'webpage', title: id, URL, custom: { proof: 'quote', quote: { exact }, ...custom } });
let folders = 0;
async function run(refs, options = {}) {
  const dir = join(TMP, `r${folders++}`);
  mkdirSync(dir);
  const file = join(dir, 'refs.json');
  writeFileSync(file, JSON.stringify(refs));
  const result = await checkReferences(file, { allowed: (a) => a === '127.0.0.1', timeoutMs: 1500, retryMs: 5, pauseMs: 0, ...options });
  return { ...result, dir, of: (id) => result.references[id] };
}

process.stdout.write('the result of each reference\n');
{
  // Un pdftotext de mentira, que devuelve lo que le llega: aquí no se prueba poppler, sino lo que se hace con ello.
  const bin = join(TMP, 'bin');
  mkdirSync(bin);
  writeFileSync(join(bin, 'pdftotext'), '#!/bin/sh\nexec /bin/cat\n', { mode: 0o755 });
  const path = process.env.PATH;
  process.env.PATH = bin;
  const r = await run([
    ref('page', `${base}/page`), ref('again', `${base}/page#part`), ref('gzip', `${base}/gzip`), ref('latin1', `${base}/latin1`, 'La niña comió'), ref('moved', `${base}/moved`),
    ref('changed', `${base}/page`, 'The server agrees to fulfill the request.'), ref('gone', `${base}/gone`), ref('blocked', `${base}/blocked`), ref('challenge', `${base}/challenge`),
    ref('empty', `${base}/empty`), ref('busy', `${base}/busy`), ref('bomb', `${base}/bomb`), ref('slow', `${base}/slow`), ref('loop', `${base}/loop`), ref('image', `${base}/image`),
    ref('pdf', `${base}/pdf`, 'The international server refuses to fulfill the request.'), ref('short', `${base}/page`, 'refuses to'),
    ref('data', `${base}/page`, undefined, { proof: 'data', quote: undefined, result: '3' }), ref('data-gone', `${base}/gone`, undefined, { proof: 'data', quote: undefined }),
    { id: 'measure', type: 'document', title: 'm', custom: { proof: 'measure', how: 'x', result: 'y' } }, { id: 'no-address', type: 'book', title: 'b', custom: { proof: 'quote', quote: { exact: 'x y z' } } },
  ]);
  const is = (result, ...ids) => ids.every((id) => r.of(id).result === result);
  ok('found: also compressed, in another encoding, after a redirect and in a PDF', is('found', 'page', 'again', 'gzip', 'latin1', 'moved', 'pdf') && r.of('moved').final_url === `${base}/page`);
  ok('a phrase with one word changed: not_found, showing the one on the page', is('not_found', 'changed') && /refuses to fulfill/.test(r.of('changed').similar.text));
  ok('a page that is no longer there: not_found, with its code', is('not_found', 'gone') && r.of('gone').http === 404);
  ok('blocked, a check against robots, almost no text, not text: unknown, even with a 200', is('unknown', 'blocked', 'challenge', 'empty', 'image') && r.of('empty').http === 200);
  ok('too big once unpacked, too slow, or going round in circles: unknown, and it goes on', is('unknown', 'bomb', 'slow', 'loop'));
  ok('a busy site is tried twice', is('found', 'busy') && hits['/busy'] === 2);
  ok('a phrase of two words is found with a warning', is('found', 'short') && /short/.test(r.of('short').why));
  ok('a figure or an own measure has nothing to search, but its link is opened', is('nothing_to_search', 'data', 'data-gone', 'measure') && r.of('data').http === 200 && r.of('data-gone').http === 404);
  ok('a phrase without an address: unknown', is('unknown', 'no-address'));
  ok('each page is asked for once', hits['/page'] === 2);  // la propia y la de /moved
  ok('it says what program it is, and nothing of the person', /tandem-report refs/.test(hits.agent));

  process.env.PATH = join(TMP, 'nowhere');
  const bare = await run([ref('pdf', `${base}/pdf`)]);
  process.env.PATH = path;
  ok('without pdftotext, a PDF is unknown and it says why', bare.of('pdf').result === 'unknown' && /pdftotext/.test(bare.of('pdf').why));

  process.stdout.write('what it leaves written\n');
  const file = JSON.parse(readFileSync(join(r.dir, 'refs-check.json'), 'utf8'));
  ok('refs-check.json, with the date, and nothing half-written', /^\d{4}-\d\d-\d\dT/.test(file.checked_at) && Object.keys(file.references).length === 21 && readdirSync(r.dir).sort().join() === 'refs-check.json,refs.json,sources');
  ok('the text of each page that could be read, and only those', /refuses to fulfill/.test(readFileSync(join(r.dir, r.of('page').source), 'utf8')) && !existsSync(join(r.dir, 'sources', 'blocked.txt')));
  const a = ref('a', 'https://example.org/', 'one two');
  ok('the mark of a phrase changes with the phrase and with the link, and not with its title', quoteMark(a) !== quoteMark(ref('a', 'https://example.org/', 'one three')) && quoteMark(a) !== quoteMark(ref('a', 'https://example.org/2', 'one two')) && quoteMark(a) === quoteMark({ ...a, title: 'z' }));
  const lines = [];
  printReferences({ ...r }, readReferences(join(r.dir, 'refs.json')), (l) => lines.push(l));
  ok('on screen, a line for each and the two phrases when one is similar', lines.some((l) => /^found +page$/.test(l)) && lines.some((l) => /cited: «The server agrees/.test(l)) && lines.some((l) => /page: +«.*refuses/.test(l)) && lines.some((l) => /^checked: 21 references/.test(l)));

  writeFileSync(join(r.dir, 'sources', 'gone-later.txt'), 'de otro día');
  writeFileSync(join(r.dir, 'refs.json'), JSON.stringify([ref('gone-later', `${base}/blocked`)]));
  await checkReferences(join(r.dir, 'refs.json'), { allowed: (x) => x === '127.0.0.1', retryMs: 5 });
  ok('when a page cannot be read today, the text kept another day stays', readFileSync(join(r.dir, 'sources', 'gone-later.txt'), 'utf8') === 'de otro día');
}

process.stdout.write('what is never opened\n');
{
  hits['/secret'] = 0;
  const r = await run([ref('jump-ip', `${base}/to-private`), ref('jump-file', `${base}/to-file`), ref('file', 'file:///etc/passwd'), ref('user', 'http://a:b@example.org/'), ref('bad', 'http://')]);
  ok('a jump to a private address or to a file, other protocols, or a password in the address', Object.values(r.references).every((x) => x.result === 'unknown') && /public/.test(r.of('jump-ip').why) && /http and https/.test(r.of('jump-file').why) && /password/.test(r.of('user').why));
  const strict = await run([ref('ip', `${base}/secret`), ref('name', `http://localhost:${site.address().port}/secret`), ref('number', `http://2130706433:${site.address().port}/secret`), ref('v6', `http://[::ffff:7f00:1]:${site.address().port}/secret`)], { allowed: isPublicAddress });
  ok('this computer, by its number, its name or written another way', Object.values(strict.references).every((x) => x.result === 'unknown' && /public/.test(x.why)) && hits['/secret'] === 0);
  const jump = await run([ref('jump-name', `${base}/to-local-name`)], { allowed: (() => { let n = 0; return () => n++ === 0; })() });
  ok('nor through a jump to a name that leads here', jump.of('jump-name').result === 'unknown' && hits['/secret'] === 0);
}

process.stdout.write('the data and the command\n');
{
  const bad = (data) => { const f = join(TMP, 'bad.json'); writeFileSync(f, JSON.stringify(data)); try { readReferences(f); return ''; } catch (e) { return e.message; } };
  ok('an id that would leave the folder, a repeated one or no references: an error', /id is required/.test(bad([{ id: '../x' }])) && /id is required/.test(bad([{ id: '.x' }])) && /repeated/.test(bad([{ id: 'A' }, { id: 'a' }])) && /no references/.test(bad([])) && /no references/.test(bad({ items: [] })));
  ok('a list, or an object with "references"', bad([{ id: 'a' }]) === '' && bad({ references: [{ id: 'a' }] }) === '');
  const dir = join(TMP, 'data', 'reports', 'mine');
  cpSync(join(ROOT, 'examples', 'report'), dir, { recursive: true });
  const report = JSON.parse(readFileSync(join(dir, 'report.json'), 'utf8'));
  writeFileSync(join(dir, 'report.json'), JSON.stringify({ ...report, references: [{ id: 'm1', type: 'document', title: 'm', custom: { proof: 'measure' } }] }));
  const out = [];
  ok('tandem-report refs takes a report by its name', await main(['refs', 'mine'], (l) => out.push(l)) === 0 && out.some((l) => /1 nothing_to_search/.test(l)) && existsSync(join(dir, 'refs-check.json')));
  ok('or a file', await main(['refs', join(dir, 'report.json')], () => {}) === 0);
  writeFileSync(join(dir, 'report.json'), JSON.stringify(report));
  mkdirSync(join(dir, 'sources'), { recursive: true });
  writeFileSync(join(dir, 'sources', 'x.txt'), 'texto ajeno');
  const server = createReportServer(dir, { port: 0 });
  const started = await server.listen();
  const at = typeof started === 'string' ? started : started?.url ?? `http://127.0.0.1:${started?.port ?? server.address().port}/`;
  const codes = await Promise.all(['now.html', 'sources/x.txt', 'refs-check.json', 'captures/../sources/x.txt', 'captures/%2e%2e/sources/x.txt'].map(async (p) => (await fetch(new URL(p, at))).status));
  ok('the server of the report does not give out the texts nor refs-check.json', codes[0] === 200 && codes.slice(1).every((c) => c === 404));
  await server.close?.();
}

site.closeAllConnections();
site.close();
rmSync(TMP, { recursive: true, force: true });
process.stdout.write(`\nreport refs: ${pass} ok, ${fail} failures\n`);
process.exit(fail ? 1 : 0);
