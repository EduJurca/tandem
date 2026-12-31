#!/usr/bin/env node
// report-e2e-captures.mjs — `tandem-report captures` en un Chrome de verdad, con páginas de aquí: qué se marca,
// qué no lleva captura y por dónde no se deja salir. Uso: node tests/report-e2e-captures.mjs

import { mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import http from 'node:http';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { inflateSync } from 'node:zlib';
import { captureQuotes, findChrome } from '../scripts/report-captures.mjs';
import { captureName } from '../scripts/report-research.mjs';

if (!findChrome()) { process.stdout.write('report e2e, captures: no Chrome found (set TANDEM_CHROME_BIN): skipped\n'); process.exit(0); }
let pass = 0; let fail = 0;
const ok = (desc, cond) => { if (cond) pass++; else fail++; process.stdout.write(`  ${cond ? '✓' : '✗'} ${desc}\n`); };

// Los puntos de una imagen PNG de 8 bits, y cuántos son del amarillo de la marca.
function pixels(file) {
  const png = readFileSync(file);
  const width = png.readUInt32BE(16); const height = png.readUInt32BE(20); const bpp = png[25] === 6 ? 4 : 3;
  const idat = [];
  for (let at = 8; at < png.length;) { const n = png.readUInt32BE(at); if (png.toString('latin1', at + 4, at + 8) === 'IDAT') idat.push(png.subarray(at + 8, at + 8 + n)); at += n + 12; }
  const raw = inflateSync(Buffer.concat(idat)); const row = width * bpp; const out = Buffer.alloc(row * height);
  for (let y = 0; y < height; y++) for (let x = 0; x < row; x++) {
    const type = raw[y * (row + 1)]; const v = raw[y * (row + 1) + 1 + x];
    const a = x >= bpp ? out[y * row + x - bpp] : 0; const b = y ? out[(y - 1) * row + x] : 0; const c = x >= bpp && y ? out[(y - 1) * row + x - bpp] : 0;
    const p = a + b - c; const [pa, pb, pc] = [Math.abs(p - a), Math.abs(p - b), Math.abs(p - c)];
    out[y * row + x] = (v + [0, a, b, (a + b) >> 1, pa <= pb && pa <= pc ? a : pb <= pc ? b : c][type]) & 255;
  }
  const count = ([r, g, b]) => { let n = 0; for (let i = 0; i < out.length; i += bpp) if (out[i] === r && out[i + 1] === g && out[i + 2] === b) n++; return n; };
  return { width, height, yellow: count([255, 225, 77]), red: count([255, 0, 0]) };
}

const PHRASE = 'the limit is up to 8,000 rows per sheet';
const far = '<p style="height:3000px">filler text before</p>';
const PAGES = {
  '/plain': `${far}<p>Known: ${PHRASE}, no more.</p>${far}`,
  '/tags': `${far}<p>the <b>limit</b> is <a href="#">up&nbsp;to</a> <span>8,000</span><br>rows per sheet</p>${far}`,
  '/banner': `${far}<p>${PHRASE}</p>${far}<div style="position:fixed;inset:0;background:#f00">Accept cookies</div>`,
  '/clear': `<div style="position:relative">${far}<p>${PHRASE}</p>${far}<textarea style="position:absolute;inset:0;background:transparent;color:transparent">${PHRASE}</textarea></div>`,
  '/details': `${far}<details><summary>More</summary><p>${PHRASE}</p></details>${far}`,
  '/box': `<div style="height:300px;overflow:auto">${far}<p>${PHRASE}</p>${far}</div>`,
  '/late': '<div id="x">Loading</div><script>setTimeout(() => { document.getElementById("x").textContent = "' + PHRASE + '"; }, 1200)</script>',
  '/notes': `<p>the limit is up to 8,000 rows<sup><a href="#1">[1]</a></sup> per sheet</p>`,
  '/power': `${'<p>the limit is 10<sup>6</sup> rows and 1.10 more</p>'.repeat(12)}`,
  '/other': `<p>the limit is not up to 8,000 rows per sheet</p>`.repeat(20),
  '/hidden': `<p>${'nothing to see here '.repeat(20)}</p><p style="display:none">${PHRASE}</p>`,
  '/empty': '<p>Checking your browser</p>',
  '/reach': `<p>${PHRASE}</p><img src="http://[::1]:PORT/secret"><script>fetch('http://[::1]:PORT/secret', { mode: 'no-cors' })</script>`,
};
const asked = [];
const answer = (req, res) => {
  asked.push(`${req.headers.host} ${req.url}`);
  if (req.url === '/away') { res.writeHead(302, { location: `http://[::1]:${web.address().port}/plain` }).end(); return; }
  const body = PAGES[req.url];
  res.writeHead(body ? 200 : 404, { 'content-type': 'text/html; charset=utf-8' }).end(`<!doctype html><title>x</title><body>${(body || 'not here').replaceAll('PORT', web.address().port)}`);
};
const web = http.createServer(answer);
await new Promise((r) => { web.listen(0, '127.0.0.1', r); });
// El mismo sitio en ::1 hace de red privada. Donde no haya IPv6 no escucha nadie, y tampoco puede llegarle nada.
const inside = http.createServer(answer);
await new Promise((r) => { inside.once('error', r); inside.listen(web.address().port, '::1', r); });
const base = `http://127.0.0.1:${web.address().port}`;
const ref = (id, path, exact = PHRASE, more = {}) => ({ id, URL: base + path, custom: { proof: 'quote', quote: { exact, ...more } } });
const dir = mkdtempSync(join(tmpdir(), 'tandem-captures-test-'));
// Sólo esta dirección hace de pública.
const options = { allowed: (address) => address === '127.0.0.1', patienceMs: 1800 };
const imageOf = (r) => { try { return pixels(join(dir, captureName(r))); } catch { return null; } };

process.stdout.write('[report e2e, captures]\n');
try {
  const good = ['plain', 'tags', 'banner', 'clear', 'details', 'box', 'late', 'notes', 'reach'].map((n) => ref(n, `/${n}`));
  const elided = ref('elided', '/plain', 'the limit […] per sheet');
  const bad = [ref('other', '/other'), ref('hidden', '/hidden'), ref('empty', '/empty'), ref('power', '/power', 'the limit is 10'), ref('away', '/away'), ref('gone', '/gone'),
    { ...ref('file', ''), URL: 'file:///etc/hostname' }, { ...ref('private', ''), URL: `http://[::1]:${web.address().port}/plain` }, { ...ref('none', ''), URL: undefined }];
  const data = { id: 'data', URL: `${base}/plain`, custom: { proof: 'data', result: '3' } };
  const started = Date.now();
  const first = await captureQuotes(dir, [...good, elided, ...bad, data], options);
  const seconds = (Date.now() - started) / 1000;

  const shown = Object.fromEntries(good.map((r) => [r.id, imageOf(r)]));
  const marked = (id) => shown[id]?.yellow > 800;
  ok('the phrase is marked and in sight, however far down it is', marked('plain') && shown.plain.width === 1000);
  ok('also when it goes through several tags and a line break', marked('tags'));
  ok('a notice that covers it is put aside; a see-through layer is not taken for one', marked('banner') && shown.banner.red === 0 && marked('clear'));
  ok('inside a closed fold or a box with its own scroll, it is brought into sight', marked('details') && marked('box'));
  ok('painted later by JavaScript, it is waited for', marked('late'));
  ok('a call to a note in the middle does not get in the way', marked('notes'));
  ok('the pieces of a quote with […] are marked, and not what goes between them', imageOf(elided)?.yellow > 300 && imageOf(elided).yellow < shown.plain.yellow);
  const why = Object.fromEntries(first.missing.map((m) => [m.id, m.why]));
  ok('one that merely looks like it, one that is hidden or half a number have no capture', ['other', 'hidden', 'power'].every((id) => /not on the page as it is seen/.test(why[id])));
  ok('an almost empty page says so', /almost empty/.test(why.empty) && /almost empty/.test(why.gone));
  ok('only public addresses are opened: neither a file, nor a private one, nor by redirection', /only http/.test(why.file) && /not on the public/.test(why.private) && why.away !== undefined && /no address/.test(why.none));
  ok('nor what the page itself asks for: it never gets there', !asked.some((a) => a.startsWith('[::1]')) && marked('reach'));
  ok('what is not a phrase is not even opened, and nothing else is written', !('data' in why) && readdirSync(join(dir, 'captures')).length === good.length + 1);

  asked.length = 0;
  const second = await captureQuotes(dir, [good[0]], options);
  ok('what has its capture is not opened again', second.kept.join() === 'plain' && asked.length === 0);
  const changed = ref('plain', '/plain', 'up to 8,000 rows');
  await captureQuotes(dir, [changed], options);
  ok('if the phrase changes, there is a new capture and the old one goes away', imageOf(changed)?.yellow > 300 && imageOf(good[0]) === null && imageOf(good[1]) !== null);
  mkdirSync(join(dir, 'captures'), { recursive: true });
  writeFileSync(join(dir, 'captures', 'by-hand.png'), 'x');
  const byHand = ref('tags', '/tags'); byHand.custom.capture = 'captures/by-hand.png';
  ok('one taken by hand is respected', (await captureQuotes(dir, [byHand], options)).kept.join() === 'tags' && readFileSync(join(dir, 'captures', 'by-hand.png'), 'utf8') === 'x');
  process.stdout.write(`    ${good.length + 1 + 6} pages in ${seconds.toFixed(1)} s\n`);
} catch (e) {
  ok(`no error: ${e.stack}`, false);
} finally {
  for (const s of [web, inside]) { s.closeAllConnections(); s.close(); }
  rmSync(dir, { recursive: true, force: true });
}
process.stdout.write(`\nreport e2e, captures: ${pass} ok, ${fail} failures\n`);
process.exit(fail ? 1 : 0);
