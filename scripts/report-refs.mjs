// report-refs.mjs — `tandem-report refs`: abre el enlace de cada referencia y busca en él la frase citada.
//
// Avisa; no quita ninguna referencia. Cuatro resultados:
//   found              la frase está, igual. Falta que alguien mire si sostiene lo que se dice
//   not_found          la página se leyó y la frase no está (si hay una parecida, la enseña), o ya no existe (404, 410)
//   unknown            no se pudo leer: bloqueo, contraseña, sin respuesta, un PDF sin pdftotext, casi sin texto
//   nothing_to_search  es un dato o una medida: no hay frase que buscar
//
// La lista de enlaces la ha escrito una IA que ha leído webs ajenas. Por eso sólo se abren http y https en
// direcciones públicas, y se mira en cada salto: la dirección que se comprueba es la misma a la que se conecta
// (`lookup`), así que un nombre que cambie de dirección entre medias no cuela. No se manda nada de la persona.

import { spawn } from 'node:child_process';
import { createHash } from 'node:crypto';
import { lookup as dnsLookup } from 'node:dns';
import { mkdirSync, renameSync, writeFileSync } from 'node:fs';
import http from 'node:http';
import https from 'node:https';
import { BlockList, isIP } from 'node:net';
import { dirname, join } from 'node:path';
import { createBrotliDecompress, createGunzip, createInflate } from 'node:zlib';
import { readJson } from './report-model.mjs';
import { localIso } from './report-messages.mjs';
import { findQuote, normalize, readings, wordCount } from './quote-search.mjs';

export const RESULTS = ['found', 'not_found', 'unknown', 'nothing_to_search'];
const REF_ID_RE = /^[A-Za-z0-9][A-Za-z0-9._-]{0,99}$/;  // da nombre a un fichero
const USER_AGENT = 'Mozilla/5.0 (compatible; tandem-report refs)';
const MAX_BYTES = 25 * 1024 * 1024;
const MAX_HOPS = 8;
const FAR = 1500;  // caracteres entre dos trozos de una cita con «[…]»: puede que no hablen de lo mismo
const FEW_WORDS = 40;  // con menos no hay página que leer: un aviso, un control contra robots o un hueco que llena JavaScript
const isStr = (v) => typeof v === 'string' && v.trim() !== '';
const isObj = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);

const PRIVATE_V4 = new BlockList();
for (const [net, bits] of [['0.0.0.0', 8], ['10.0.0.0', 8], ['100.64.0.0', 10], ['127.0.0.0', 8], ['169.254.0.0', 16], ['172.16.0.0', 12], ['192.0.0.0', 24], ['192.0.2.0', 24],
  ['192.88.99.0', 24], ['192.168.0.0', 16], ['198.18.0.0', 15], ['198.51.100.0', 24], ['203.0.113.0', 24], ['224.0.0.0', 4], ['240.0.0.0', 4]]) PRIVATE_V4.addSubnet(net, bits, 'ipv4');
// De IPv6 sólo lo público (2000::/3), sin los rangos que llevan dentro una dirección IPv4 o son de ejemplo.
const PUBLIC_V6 = new BlockList();
PUBLIC_V6.addSubnet('2000::', 3, 'ipv6');
const TUNNEL_V6 = new BlockList();
for (const [net, bits] of [['2001::', 32], ['2001:db8::', 32], ['2002::', 16]]) TUNNEL_V6.addSubnet(net, bits, 'ipv6');
export function isPublicAddress(address) {
  const family = isIP(address);
  if (family === 4) return !PRIVATE_V4.check(address, 'ipv4');
  return family === 6 && PUBLIC_V6.check(address, 'ipv6') && !TUNNEL_V6.check(address, 'ipv6');
}

class PageError extends Error {}
const NOT_PUBLIC = 'the address is not on the public internet, so it is not opened';

function publicLookup(allowed) {
  return (host, options, done) => dnsLookup(host, { ...options, all: true }, (e, list) => {
    if (e) { done(e); return; }
    const good = list.filter((a) => allowed(a.address));
    if (!good.length) done(new PageError(NOT_PUBLIC));
    else if (options.all) done(null, good);
    else done(null, good[0].address, good[0].family);
  });
}

function safeUrl(text, allowed) {
  let url;
  try { url = new URL(text); } catch { throw new PageError('the address is not valid'); }
  if (url.protocol !== 'http:' && url.protocol !== 'https:') throw new PageError('only http and https are opened');
  if (url.username || url.password) throw new PageError('the address carries a user name or a password');
  const host = url.hostname.replace(/^\[|\]$/g, '');
  if (isIP(host) && !allowed(host)) throw new PageError(NOT_PUBLIC);  // con una IP escrita no se llama a lookup
  return url;
}

const UNZIP = { gzip: createGunzip, 'x-gzip': createGunzip, br: createBrotliDecompress, deflate: createInflate };
function request(url, { allowed, signal }) {
  return new Promise((done, failed) => {
    const req = (url.protocol === 'https:' ? https : http).get(url, {
      lookup: publicLookup(allowed), signal, agent: false,
      headers: { 'user-agent': USER_AGENT, accept: '*/*', 'accept-language': 'en,es;q=0.8', 'accept-encoding': 'gzip, deflate, br' },
    }, (res) => {
      const redirect = res.statusCode >= 300 && res.statusCode < 400 && res.headers.location;
      if (redirect) { res.destroy(); done({ status: res.statusCode, location: res.headers.location, headers: res.headers }); return; }
      const unzip = UNZIP[String(res.headers['content-encoding'] || '').trim().toLowerCase()];
      const body = unzip ? res.pipe(unzip()) : res;
      const chunks = [];
      let size = 0;
      const stop = (e) => { res.destroy(); failed(e); };
      res.on('error', stop);
      // Se cuenta ya descomprimido: unos pocos kB pueden hincharse hasta llenar la memoria.
      body.on('data', (c) => { size += c.length; if (size > MAX_BYTES) stop(new PageError(`the page is over ${MAX_BYTES / 1024 / 1024} MB`)); else chunks.push(c); });
      body.on('error', stop);
      body.on('end', () => done({ status: res.statusCode, headers: res.headers, body: Buffer.concat(chunks) }));
    });
    req.on('error', failed);
  });
}

const REASONS = { ENOTFOUND: 'the domain does not answer to that name', EAI_AGAIN: 'the name could not be looked up', ECONNREFUSED: 'the site refused the connection', ECONNRESET: 'the site cut the connection' };
const reasonOf = (e) => (e instanceof PageError ? e.message : e.name === 'AbortError' || e.name === 'TimeoutError' ? 'no answer in time' : REASONS[e.code] || `could not be opened (${e.code || e.message})`);

async function openOnce(text, { allowed, timeoutMs }) {
  const signal = AbortSignal.timeout(timeoutMs);
  let url = safeUrl(text, allowed);
  for (let hop = 0; hop <= MAX_HOPS; hop++) {
    const res = await request(url, { allowed, signal });
    if (!res.location) return { ...res, url: url.href };
    let next;
    try { next = new URL(res.location, url).href; } catch { throw new PageError('it redirects to an address that is not valid'); }
    url = safeUrl(next, allowed);
  }
  throw new PageError('it redirects too many times');
}

const wait = (ms) => new Promise((r) => { setTimeout(r, ms); });
const worthRetrying = (status) => status === 429 || status >= 500;
async function open(url, options) {
  let last;
  for (let turn = 0; turn < 2; turn++) {
    if (turn) await wait(options.retryMs);
    try {
      last = await openOnce(url, options);
      if (!worthRetrying(last.status)) return last;
    } catch (e) {
      if (e instanceof PageError) return { error: reasonOf(e) };
      last = { error: reasonOf(e) };
      if (e.name === 'AbortError' || e.name === 'TimeoutError') return last;  // ya se ha esperado bastante
    }
  }
  return last;
}

function decodeBody(body, type) {
  const head = body.subarray(0, 2048).toString('latin1');
  const label = /charset\s*=\s*["']?([\w-]+)/i.exec(type)?.[1] || /<meta[^>]{0,200}charset\s*=\s*["']?\s*([\w-]+)/i.exec(head)?.[1] || 'utf-8';
  try { return new TextDecoder(label).decode(body); } catch { return new TextDecoder().decode(body); }
}

function pdfToText(body) {
  return new Promise((done, failed) => {
    const child = spawn('pdftotext', ['-enc', 'UTF-8', '-', '-'], { stdio: ['pipe', 'pipe', 'ignore'], timeout: 30000 });
    const chunks = [];
    let size = 0;
    child.on('error', (e) => failed(new PageError(e.code === 'ENOENT' ? 'it is a PDF, and pdftotext (poppler) is not installed' : 'it is a PDF that could not be read')));
    child.stdin.on('error', () => { /* se cerró antes de leerlo todo: lo dice su código de salida */ });
    child.stdout.on('data', (c) => { size += c.length; if (size > MAX_BYTES) child.kill(); else chunks.push(c); });
    child.on('close', (code) => { if (code === 0) done(Buffer.concat(chunks).toString('utf8')); else failed(new PageError('it is a PDF that could not be read')); });
    child.stdin.end(body);
  });
}

// La página leída: { status, url, readings } o { status, url, result, why } si no hay texto en que buscar.
async function readPage(address, options) {
  const res = await open(address, options);
  if (res.error) return { result: 'unknown', why: res.error };
  const base = { status: res.status, ...(res.url !== address ? { url: res.url } : {}) };
  if (res.status === 404 || res.status === 410) return { ...base, result: 'not_found', why: `the page is not there (HTTP ${res.status})` };
  if (res.status < 200 || res.status > 299) return { ...base, result: 'unknown', why: `the site did not give the page (HTTP ${res.status})` };
  if (res.headers['cf-mitigated'] === 'challenge') return { ...base, result: 'unknown', why: 'the site asked for a check against robots' };
  const type = String(res.headers['content-type'] || '').toLowerCase();
  if (res.body.subarray(0, 1024).includes('%PDF-')) {
    try { return { ...base, readings: readings(await pdfToText(res.body), 'pdf') }; } catch (e) { return { ...base, result: 'unknown', why: e.message }; }
  }
  if (type && !/^text\/|json|xml|javascript|ecmascript|yaml/.test(type)) return { ...base, result: 'unknown', why: `it is not text (${type.split(';')[0].slice(0, 60)})` };
  const text = decodeBody(res.body, type);
  return { ...base, readings: readings(text, /html/.test(type) || /<(?:!doctype html|html|body)\b/i.test(text.slice(0, 4096)) ? 'html' : 'text') };
}

// La huella de lo que se comprobó: si cambian el enlace o la frase, ese resultado deja de valer.
export const quoteMark = (ref) => {
  const q = isObj(ref.custom?.quote) ? ref.custom.quote : {};
  return createHash('sha256').update(JSON.stringify([ref.URL ?? null, q.exact ?? null, q.prefix ?? null, q.suffix ?? null])).digest('hex').slice(0, 16);
};

const kindOf = (ref) => ref.custom?.proof ?? (isStr(ref.custom?.quote?.exact) ? 'quote' : 'data');

function judge(ref, page) {
  const link = page ? { ...(page.status ? { http: page.status } : {}), ...(page.url ? { final_url: page.url } : {}) } : {};
  if (kindOf(ref) !== 'quote') return { result: 'nothing_to_search', ...link, ...(page?.why ? { why: page.why } : {}) };
  const quote = ref.custom.quote;
  if (!isStr(quote?.exact)) return { result: 'nothing_to_search', ...link, why: 'it says "quote" but brings no phrase' };
  if (!page) return { result: 'unknown', why: 'it has no address (URL)' };
  if (page.result) return { result: page.result, ...link, why: page.why };
  const { found, similar, ...where } = findQuote(page.readings, quote);
  if (found) {
    const doubt = wordCount(quote.exact) < 3 ? 'a very short phrase: it may be there by chance' : where.gap > FAR ? `its pieces are far apart (${where.gap} characters)` : null;
    return { result: 'found', ...link, ...where, ...(doubt ? { why: doubt } : {}) };
  }
  if (wordCount(page.readings[0].text) < FEW_WORDS) return { result: 'unknown', ...link, why: 'the page came with almost no text' };
  return { result: 'not_found', ...link, why: similar ? 'there is a similar one: compare them' : 'the phrase is not on the page', ...(similar ? { similar } : {}) };
}

export function readReferences(file) {
  let data;
  try { data = readJson(file); } catch (e) { throw new Error(`${file} ${e.message}`); }
  const list = Array.isArray(data) ? data : data?.references;
  if (!Array.isArray(list) || !list.length) throw new Error(`${file} has no references: a list, or an object with "references"`);
  const seen = new Set();
  list.forEach((ref, i) => {
    if (!isObj(ref) || !isStr(ref.id) || !REF_ID_RE.test(ref.id)) throw new Error(`references[${i}]: id is required: letters, digits, ".", "_" and "-"`);
    // Sin mirar mayúsculas: su texto va a sources/<id>.txt, y hay discos que no las distinguen.
    if (seen.has(ref.id.toLowerCase())) throw new Error(`references[${i}]: the id "${ref.id}" is repeated`);
    seen.add(ref.id.toLowerCase());
  });
  return list;
}

// Varios sitios a la vez; de cada sitio, una página detrás de otra, y cada página una sola vez.
async function readAll(addresses, options) {
  const pages = new Map();
  const bySite = new Map();
  for (const address of new Set(addresses)) {
    let site = address;
    try { site = new URL(address).host; } catch { /* lo dirá al abrirla */ }
    bySite.set(site, [...(bySite.get(site) || []), address]);
  }
  const queue = [...bySite.values()];
  await Promise.all(Array.from({ length: Math.min(8, queue.length) }, async () => {
    for (let site = queue.shift(); site; site = queue.shift()) {
      for (const [i, address] of site.entries()) {
        if (i) await wait(options.pauseMs);
        pages.set(address, await readPage(address, options));
      }
    }
  }));
  return pages;
}

function writeJson(file, data) {
  const tmp = `${file}.${process.pid}.tmp`;
  writeFileSync(tmp, `${JSON.stringify(data, null, 2)}\n`, { mode: 0o600 });
  renameSync(tmp, file);
}

// Comprueba las referencias de `file` y deja al lado refs-check.json y el texto de cada página en sources/.
// `allowed` sólo lo cambian las pruebas, que sirven sus páginas en 127.0.0.1: desde la línea de órdenes no se puede.
export async function checkReferences(file, { allowed = isPublicAddress, timeoutMs = 25000, retryMs = 2500, pauseMs = 400 } = {}) {
  const refs = readReferences(file);
  const addressOf = (ref) => (isStr(ref.URL) ? ref.URL.trim().replace(/#.*$/s, '') : null);
  const pages = await readAll(refs.map(addressOf).filter(Boolean), { allowed, timeoutMs, retryMs, pauseMs });
  const dir = dirname(file);
  const sources = join(dir, 'sources');
  const references = {};
  for (const ref of refs) {
    const page = pages.get(addressOf(ref));
    const row = { ...judge(ref, page), mark: quoteMark(ref) };
    // Si hoy no se ha podido leer, el texto guardado otro día se queda como estaba.
    if (page?.readings) {
      mkdirSync(sources, { recursive: true, mode: 0o700 });
      writeFileSync(join(sources, `${ref.id}.txt`), `${ref.URL}\n${localIso()}\n\n${page.readings[0].text.split('\n').map(normalize).filter(Boolean).join('\n')}\n`, { mode: 0o600 });
      row.source = `sources/${ref.id}.txt`;
    }
    references[ref.id] = row;
  }
  const result = { checked_at: localIso(), references };
  const written = join(dir, 'refs-check.json');
  writeJson(written, result);
  return { ...result, written };
}

// Una línea por referencia y, si no se encontró, las dos frases. Lo de la página es texto ajeno: va entre «» y limpio.
export function printReferences(result, refs, out) {
  const byId = new Map(refs.map((r) => [r.id, r]));
  const width = Math.max(...RESULTS.map((r) => r.length));
  for (const [id, row] of Object.entries(result.references)) {
    out(`${row.result.padEnd(width)}  ${id}${row.why ? ` — ${row.why}` : ''}${row.in && row.in !== 'text' ? ` (in: ${row.in})` : ''}`);
    if (row.final_url && row.result !== 'found') out(`${' '.repeat(width)}    it went to: ${row.final_url.slice(0, 300)}`);
    if (row.similar) {
      out(`${' '.repeat(width)}    cited: «${normalize(byId.get(id).custom.quote.exact).slice(0, 400)}»`);
      out(`${' '.repeat(width)}    page:  «${row.similar.text.slice(0, 400)}»`);
    }
  }
  const count = (r) => Object.values(result.references).filter((x) => x.result === r).length;
  out(`checked: ${refs.length} references · ${RESULTS.map((r) => `${count(r)} ${r}`).join(' · ')}`);
  out(`written: ${result.written}`);
}
