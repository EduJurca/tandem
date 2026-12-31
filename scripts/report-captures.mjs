// report-captures.mjs — `tandem-report captures`: la captura de cada frase citada, marcada en su página.
//
// Abre varias páginas a la vez en un Chrome propio, sin ventana y con un perfil vacío que se borra al acabar: ni
// el navegador compartido ni las sesiones de nadie. Los enlaces los ha escrito una IA que ha leído webs ajenas,
// así que ese Chrome sale por un proxy de aquí que sólo deja pasar a direcciones públicas, también lo que pida
// la propia página.
//
// Sólo hay captura si la frase es LA MISMA (quote-search.mjs), está a la vista y se ha marcado. La imagen es
// captures/<fuente>.<huella>.png: si cambian la frase o el enlace cambia la huella, y la vieja deja de usarse.

import { spawn } from 'node:child_process';
import { accessSync, constants, existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, realpathSync, renameSync, rmSync, statSync, writeFileSync } from 'node:fs';
import http from 'node:http';
import net from 'node:net';
import { homedir, tmpdir } from 'node:os';
import { delimiter, join } from 'node:path';
import { browserWsUrl, connect } from './cdp.mjs';
import { INLINE, SKIPPED, quoteSpans, wordCount } from './quote-search.mjs';
import { captureName, quoteMark } from './report-research.mjs';
import { isPublicAddress, publicLookup, safeUrl } from './report-refs.mjs';

const WIDTH = 1000;
const HEIGHT = 600;
const MAX_HEIGHT = 1400;
const AT_ONCE = 5;
const PAGE_MS = 30000;   // lo más que se espera por una página
const PATIENCE_MS = 5000;  // ya cargada y sin la frase: lo que se le da por si la pinta después
const FEW_WORDS = 40;
const FORM_TEXT = ['textarea', 'select'];  // su texto no se puede marcar; GitHub repite así, escondido, el código que enseña
const sleep = (ms) => new Promise((r) => { setTimeout(r, ms); });
const isStr = (v) => typeof v === 'string' && v.trim() !== '';

// El mismo orden que lib.sh: lo que diga TANDEM_CHROME_BIN y, si no, el que haya.
export function findChrome() {
  if (process.env.TANDEM_CHROME_BIN) return process.env.TANDEM_CHROME_BIN;
  const mac = ['/Applications/Google Chrome.app/Contents/MacOS/Google Chrome', '/Applications/Chromium.app/Contents/MacOS/Chromium'];
  const names = ['google-chrome', 'google-chrome-stable', 'chromium', 'chromium-browser', 'chrome', 'brave-browser'];
  const inPath = names.flatMap((n) => (process.env.PATH || '').split(delimiter).filter(Boolean).map((d) => join(d, n)));
  return [...mac, ...inPath, '/snap/bin/chromium'].find((c) => { try { accessSync(c, constants.X_OK); return statSync(c).isFile(); } catch { return false; } }) || null;
}

// Un Chromium de snap no puede escribir en /tmp ni en carpetas ocultas: sólo en la suya.
function profileBase(bin) {
  let snap = bin.startsWith('/snap/');
  try { snap ||= /(?:^|\/)snap$/.test(realpathSync(bin)) || (statSync(bin).size < 10000 && readFileSync(bin, 'utf8').includes('/snap/bin/')); } catch { /* se queda en el normal */ }
  const own = join(homedir(), 'snap', 'chromium', 'common');
  return snap && existsSync(own) ? own : tmpdir();
}

// Por aquí sale todo lo que pide ese Chrome. La dirección que se comprueba es la misma a la que se conecta.
export async function publicProxy(allowed = isPublicAddress) {
  const open = new Set();
  const keep = (s) => { open.add(s); s.on('close', () => open.delete(s)); s.on('error', () => s.destroy()); return s; };
  const server = http.createServer((req, res) => {
    let url;
    try { url = safeUrl(req.url, allowed); } catch { res.writeHead(403).end(); return; }
    const { 'proxy-connection': _, ...headers } = req.headers;
    const up = http.request(url, { method: req.method, headers: { ...headers, host: url.host }, lookup: publicLookup(allowed), agent: false }, (r) => { res.writeHead(r.statusCode, r.headers); r.pipe(res); });
    up.on('error', () => { if (res.headersSent) res.destroy(); else res.writeHead(502).end(); });
    req.pipe(up);
  });
  server.on('connection', keep);
  server.on('connect', (req, socket, head) => {
    let url;
    try { url = safeUrl(`https://${req.url}`, allowed); } catch { socket.end('HTTP/1.1 403 Forbidden\r\n\r\n'); return; }
    const up = keep(net.connect({ host: url.hostname.replace(/^\[|\]$/g, ''), port: Number(url.port) || 443, lookup: publicLookup(allowed) }));
    up.on('connect', () => { socket.write('HTTP/1.1 200 OK\r\n\r\n'); if (head.length) up.write(head); up.pipe(socket); socket.pipe(up); });
    up.on('close', () => socket.destroy());
    socket.on('close', () => up.destroy());
  });
  await new Promise((done, failed) => { server.once('error', failed); server.listen(0, '127.0.0.1', done); });
  return { port: server.address().port, close: () => { for (const s of open) s.destroy(); server.close(); } };
}

async function startChrome(proxyPort) {
  const bin = findChrome();
  if (!bin) throw new Error('no Chrome or Chromium found: install one, or set TANDEM_CHROME_BIN');
  const tmp = mkdtempSync(join(profileBase(bin), 'tandem-captures-'));
  const profile = join(tmp, 'profile');
  const extra = (process.env.TANDEM_CHROME_ARGS || '--headless=new').split(/\s+/).filter(Boolean);
  const chrome = spawn(bin, [...extra, '--remote-debugging-port=0', `--user-data-dir=${profile}`, `--proxy-server=http://127.0.0.1:${proxyPort}`, '--proxy-bypass-list=<-loopback>',
    '--force-webrtc-ip-handling-policy=disable_non_proxied_udp', '--no-first-run', '--no-default-browser-check', '--disable-sync', '--disable-extensions', '--disable-gpu', '--mute-audio',
    '--disable-background-timer-throttling', '--disable-backgrounding-occluded-windows', '--disable-renderer-backgrounding', 'about:blank'], { stdio: 'ignore' });
  let gone = null;
  const exited = new Promise((r) => { chrome.on('error', (e) => { gone = e.message; r(); }); chrome.on('exit', (code) => { gone ??= `code ${code}`; r(); }); });
  let cdp = null;
  const stop = async () => {
    await cdp?.call('Browser.close').catch(() => { /* se mata abajo */ });
    cdp?.close();
    await Promise.race([exited, sleep(3000)]);
    if (gone === null) { chrome.kill('SIGKILL'); await Promise.race([exited, sleep(3000)]); }
    try { rmSync(tmp, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 }); } catch { /* algún proceso suyo aún escribe: queda en la carpeta temporal */ }
  };
  try {
    const portFile = join(profile, 'DevToolsActivePort');
    for (const end = Date.now() + 20000; !(existsSync(portFile) && readFileSync(portFile, 'utf8').includes('\n'));) {
      if (gone !== null) throw new Error(`Chrome did not start (${gone})`);
      if (Date.now() > end) throw new Error('Chrome did not start in 20 s');
      await sleep(80);
    }
    cdp = await connect(await browserWsUrl(Number(readFileSync(portFile, 'utf8').split('\n')[0])), { timeoutMs: 20000 });
    await cdp.call('Browser.setDownloadBehavior', { behavior: 'deny' }).catch(() => { /* un Chrome que no lo conoce */ });
    return { cdp, stop };
  } catch (e) { await stop(); throw e; }
}

// ----- Lo que corre dentro de la página, en un mundo aparte del de sus guiones -----

// El texto a la vista, con los nodos de los que sale. Como htmlToText: entre bloques hay un espacio, un
// exponente lleva «^» y las llamadas a notas se apuntan, para poder leer sin ellas.
function collect(skipped, inline) {
  const skip = [...skipped].join(',');
  const isInline = new Set(inline);
  const nodes = []; const starts = []; const notes = []; const parts = [];
  let length = 0; let block = null; let sup = null; let note = null; let last = null; let seen = false;
  const push = (s) => { parts.push(s); length += s.length; };
  const blockOf = (el) => { while (el.parentElement && isInline.has(el.localName)) el = el.parentElement; return el; };
  const walker = document.createTreeWalker(document.body || document.documentElement, NodeFilter.SHOW_TEXT | NodeFilter.SHOW_ELEMENT);
  for (let n = walker.nextNode(); n; n = walker.nextNode()) {
    if (n.nodeType === 1) { if (n.localName === 'br') push('\n'); continue; }
    const el = n.parentElement;
    if (el !== last) {
      last = el;
      seen = !el.closest(skip) && (el.checkVisibility({ opacityProperty: true, visibilityProperty: true }) || !!el.closest('details:not([open])'));
    }
    if (!seen || !n.data) continue;
    const s = el.closest('sup') || (el.closest('msup') && el.closest('msup').children[1]?.contains(el) ? el.closest('msup').children[1] : null);
    if (s !== sup) {
      if (note !== null) { notes.push([note, length]); note = null; }
      sup = s;
      if (s && s.localName === 'sup' && (s.querySelector('a') || s.closest('a') || /^\s*\[/.test(s.textContent))) note = length;
      if (s && (s.localName !== 'sup' || /^[+\-−–]?\d/.test(s.textContent.trim()))) push('^');
    }
    const b = blockOf(el);
    if (b !== block) { block = b; if (!s) push('\n'); }
    starts.push(length); nodes.push(n); push(n.data);
  }
  if (note !== null) notes.push([note, length]);
  globalThis.tandemText = { nodes, starts };
  return { text: parts.join(''), notes, state: document.readyState, type: document.contentType };
}

// Marca los trozos, los trae al centro y aparta lo que los tape (avisos, barras fijas). No toca nada más.
function mark(spans) {
  const { nodes, starts } = globalThis.tandemText;
  const ranges = [];
  for (const [from, to] of spans) {
    let i = 0;
    for (let lo = 0, hi = starts.length - 1; lo <= hi;) { const mid = (lo + hi) >> 1; if (starts[mid] <= from) { i = mid; lo = mid + 1; } else hi = mid - 1; }
    for (; i < nodes.length && starts[i] < to; i++) {
      const a = Math.max(0, from - starts[i]); const b = Math.min(nodes[i].length, to - starts[i]);
      if (a >= b || !nodes[i].isConnected) continue;
      const r = document.createRange();
      r.setStart(nodes[i], a); r.setEnd(nodes[i], b);
      ranges.push(r);
    }
  }
  if (!ranges.length) return { why: 'the page changed while it was being captured' };
  for (const r of ranges) for (let d = r.startContainer.parentElement.closest('details:not([open])'); d; d = d.parentElement?.closest('details:not([open])')) d.open = true;
  const sheet = new CSSStyleSheet();
  sheet.replaceSync('::highlight(tandem-quote){background-color:#ffe14d;color:#111}*{scroll-behavior:auto!important}');
  document.adoptedStyleSheets = [...document.adoptedStyleSheets, sheet];
  CSS.highlights.set('tandem-quote', new Highlight(...ranges));

  const boxes = () => ranges.flatMap((r) => [...r.getClientRects()]).filter((r) => r.width > 0 && r.height > 0);
  const union = (list) => ({ left: Math.min(...list.map((r) => r.left)), right: Math.max(...list.map((r) => r.right)), top: Math.min(...list.map((r) => r.top)), bottom: Math.max(...list.map((r) => r.bottom)) });
  const bring = (box, left, top, width, height, by) => {
    const u = union(boxes());
    const tall = u.bottom - u.top > height;
    by(u.left < left || u.right > left + width ? u.left - left - 40 : 0, tall ? u.top - top - 20 : (u.top + u.bottom) / 2 - top - height / 2);
  };
  if (!boxes().length) return { why: 'the phrase is on the page but not in sight' };
  for (let el = ranges[0].startContainer.parentElement; el && el !== document.body && el !== document.documentElement; el = el.parentElement) {
    if (el.scrollHeight <= el.clientHeight + 1 && el.scrollWidth <= el.clientWidth + 1) continue;
    if (!/auto|scroll|hidden/.test(getComputedStyle(el).overflow)) continue;
    const r = el.getBoundingClientRect();
    bring(null, r.left, r.top, el.clientWidth, Math.min(el.clientHeight, innerHeight), (x, y) => el.scrollBy(x, y));
  }
  bring(null, 0, 0, innerWidth, innerHeight, (x, y) => window.scrollBy(x, y));

  const own = (el) => ranges.some((r) => el.contains(r.startContainer) || r.startContainer.parentElement.contains(el));
  // Una capa sin fondo deja ver lo de debajo: GitHub pone una sobre el código, para seleccionarlo.
  const clear = (el) => { const c = getComputedStyle(el); return /^(?:transparent|rgba\(.*, 0\))$/.test(c.backgroundColor) && c.backgroundImage === 'none' && !/^(?:img|video|canvas|iframe|object|embed|svg|path)$/.test(el.localName); };
  const over = () => {
    const list = boxes().filter((r) => r.top >= 0 && r.bottom <= innerHeight && r.left < innerWidth && r.right > 0);
    let covered = 0;
    for (const r of list) {
      for (let turn = 0; turn < 8; turn++) {
        const stack = document.elementsFromPoint((Math.max(r.left, 0) + Math.min(r.right, innerWidth)) / 2, (r.top + r.bottom) / 2);
        const top = stack.find((el) => own(el) || !clear(el));
        if (!top || own(top)) break;
        let layer = top;
        while (layer && !/fixed|sticky/.test(getComputedStyle(layer).position)) layer = layer.parentElement;
        if (!layer || own(layer) || layer === document.body) { covered++; break; }
        layer.style.setProperty('visibility', 'hidden', 'important');
        for (const c of layer.querySelectorAll('*')) if (getComputedStyle(c).visibility === 'visible') c.style.setProperty('visibility', 'hidden', 'important');
      }
    }
    return { inSight: list.length - covered, all: boxes().length };
  };
  const u = union(boxes());
  return { ...over(), height: Math.ceil(u.bottom - u.top) };
}

// ----- Una página -----

const withoutNotes = ({ text, notes }) => { let out = ''; let at = 0; for (const [a, b] of notes) { out += text.slice(at, a) + '\u200b'.repeat(b - a); at = b; } return out + text.slice(at); };

async function capturePage(cdp, ref, { patienceMs }) {
  const { targetId } = await cdp.call('Target.createTarget', { url: 'about:blank' });
  try {
    const { sessionId } = await cdp.call('Target.attachToTarget', { targetId, flatten: true });
    const call = (method, params = {}) => cdp.call(method, params, sessionId);
    const size = (height) => call('Emulation.setDeviceMetricsOverride', { width: WIDTH, height, deviceScaleFactor: 1, mobile: false });
    await call('Page.enable');
    await size(HEIGHT);
    const inPage = async (fn, args, contextId) => {
      const r = await call('Runtime.evaluate', { expression: `(${fn})(${args.map((a) => JSON.stringify(a)).join(',')})`, contextId, returnByValue: true });
      if (r.exceptionDetails) throw new Error(r.exceptionDetails.exception?.description?.split('\n')[0] || r.exceptionDetails.text);
      return r.result.value;
    };
    const { frameTree } = await call('Page.getFrameTree');
    const look = async () => {
      const { executionContextId } = await call('Page.createIsolatedWorld', { frameId: frameTree.frame.id, worldName: 'tandem' });
      const page = await inPage(collect, [[...SKIPPED, ...FORM_TEXT], [...INLINE]], executionContextId);
      const spans = quoteSpans(page.text, ref.custom.quote) || (page.notes.length ? quoteSpans(withoutNotes(page), ref.custom.quote) : null);
      return { ...page, spans, context: executionContextId };
    };

    const { errorText } = await call('Page.navigate', { url: ref.URL });
    if (errorText) return { why: `the page did not open (${errorText})` };
    let page = null;
    let loadedAt = 0;
    for (;;) {
      try { page = await look(); } catch { page = null; }  // la página se está cambiando por otra
      if (page?.spans) break;
      if (page?.type === 'application/pdf') return { why: 'it is a PDF: take it by hand' };
      if (page?.state === 'complete') loadedAt ||= Date.now();
      if (loadedAt && Date.now() - loadedAt > patienceMs) return { why: wordCount(page?.text ?? '') < FEW_WORDS ? 'the page came almost empty, or asked for a check against robots' : 'the phrase is not on the page as it is seen' };
      await sleep(250);
    }
    // Está: se le deja un momento para acabar de pintarse, y se marca sobre lo que haya entonces.
    for (const end = Date.now() + 2500; page?.state !== 'complete' && Date.now() < end;) { await sleep(200); page = await look().catch(() => null); }
    await call('Page.stopLoading');
    await sleep(300);
    for (let turn = 0; turn < 3; turn++) {
      page = await look().catch(() => null);
      if (!page?.spans) { await sleep(400); continue; }
      let seen = await inPage(mark, [page.spans], page.context);
      if (seen.why) return seen;
      if (seen.height > HEIGHT - 120) { await size(Math.min(MAX_HEIGHT, seen.height + 160)); await sleep(150); seen = await inPage(mark, [page.spans], page.context); }
      await sleep(150);
      const again = await inPage(mark, [page.spans], page.context);  // si algo se ha movido, vuelve al sitio
      if (!again.inSight) { await sleep(400); continue; }
      const { data } = await call('Page.captureScreenshot', { format: 'png' });
      return { image: Buffer.from(data, 'base64') };
    }
    return { why: 'the phrase is on the page, but something covers it or it could not be brought into sight' };
  } finally { await cdp.call('Target.closeTarget', { targetId }).catch(() => { /* ya no está */ }); }
}

const limit = (promise, ms) => { let t; return Promise.race([promise, new Promise((r) => { t = setTimeout(() => r({ why: 'it took too long' }), ms); })]).finally(() => clearTimeout(t)); };

// { captured, kept, missing: [{ id, why }] }. Lo que ya tiene su captura no se repite, salvo con `again`.
export async function captureQuotes(dir, references, { again = false, allowed = isPublicAddress, patienceMs = PATIENCE_MS, onDone = () => {} } = {}) {
  const result = { captured: [], kept: [], missing: [] };
  const done = (id, what, why) => { if (what === 'missing') result.missing.push({ id, why }); else result[what].push(id); onDone(id, what, why); };
  const todo = [];
  for (const ref of references) {
    if (ref.custom.proof !== 'quote' || !isStr(ref.custom.quote?.exact)) continue;
    const has = ref.custom.capture ?? captureName(ref);
    if (!again && existsSync(join(dir, has))) { done(ref.id, 'kept'); continue; }
    try { if (!isStr(ref.URL)) throw new Error('it has no address (URL)'); safeUrl(ref.URL, allowed); todo.push(ref); } catch (e) { done(ref.id, 'missing', e.message); }
  }
  if (!todo.length) return result;
  const folder = join(dir, 'captures');
  mkdirSync(folder, { recursive: true, mode: 0o700 });
  const proxy = await publicProxy(allowed);
  let browser = null;
  try {
    browser = await startChrome(proxy.port);
    await Promise.all(Array.from({ length: Math.min(AT_ONCE, todo.length) }, async () => {
      for (let ref = todo.shift(); ref; ref = todo.shift()) {
        const { image, why } = await limit(capturePage(browser.cdp, ref, { patienceMs }).catch((e) => ({ why: e.message })), PAGE_MS);
        if (!image) { done(ref.id, 'missing', why); continue; }
        const file = join(dir, captureName(ref));
        writeFileSync(`${file}.tmp`, image, { mode: 0o600 });
        renameSync(`${file}.tmp`, file);
        // Las que hizo esta orden para una frase o un enlace anteriores ya no sirven.
        for (const old of readdirSync(folder)) if (old.startsWith(`${ref.id}.`) && /^[0-9a-f]{16}\.png$/.test(old.slice(ref.id.length + 1)) && !old.includes(quoteMark(ref))) rmSync(join(folder, old));
        done(ref.id, 'captured');
      }
    }));
  } finally { await browser?.stop(); proxy.close(); }
  return result;
}
