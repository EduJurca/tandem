// quote-search.mjs — el texto de una página tal como se lee, y si una frase está en él.
//
// La regla: una frase está si es LA MISMA. Sólo se igualan espacios, comillas, guiones y letras unidas (ﬁ);
// ni mayúsculas, ni tildes, ni cifras, ni signos. Una parecida nunca cuenta como encontrada (puede faltarle un
// «no»): se enseña al lado de la citada y la mira alguien. Por lo mismo no se usa NFKC, que hace de 10⁶ un 106.
//
// Las páginas son texto ajeno y pueden venir mal hechas a propósito: el HTML se recorre una vez, sin
// expresiones que se atasquen.

const LATIN1 = ('nbsp iexcl cent pound curren yen brvbar sect uml copy ordf laquo not shy reg macr deg plusmn sup2 sup3 acute micro para middot cedil sup1 ordm raquo '
  + 'frac14 frac12 frac34 iquest Agrave Aacute Acirc Atilde Auml Aring AElig Ccedil Egrave Eacute Ecirc Euml Igrave Iacute Icirc Iuml ETH Ntilde Ograve Oacute Ocirc '
  + 'Otilde Ouml times Oslash Ugrave Uacute Ucirc Uuml Yacute THORN szlig agrave aacute acirc atilde auml aring aelig ccedil egrave eacute ecirc euml igrave iacute '
  + 'icirc iuml eth ntilde ograve oacute ocirc otilde ouml divide oslash ugrave uacute ucirc uuml yacute thorn yuml').split(' ');
const ENTITIES = new Map([
  ...LATIN1.map((name, i) => [name, String.fromCharCode(160 + i)]),
  ...Object.entries({
    amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", hellip: '…', ndash: '–', mdash: '—', lsquo: '‘', rsquo: '’', sbquo: '‚', ldquo: '“', rdquo: '”', bdquo: '„',
    lsaquo: '‹', rsaquo: '›', bull: '•', trade: '™', euro: '€', minus: '−', le: '≤', ge: '≥', ne: '≠', asymp: '≈', infin: '∞', rarr: '→', larr: '←', uarr: '↑', darr: '↓',
    harr: '↔', thinsp: '\u2009', ensp: '\u2002', emsp: '\u2003', zwj: '\u200d', zwnj: '\u200c', lrm: '\u200e', rlm: '\u200f', OElig: 'Œ', oelig: 'œ', Scaron: 'Š', scaron: 'š',
    alpha: 'α', beta: 'β', gamma: 'γ', delta: 'δ', Delta: 'Δ', epsilon: 'ε', lambda: 'λ', mu: 'μ', pi: 'π', sigma: 'σ', Sigma: 'Σ', chi: 'χ', omega: 'ω', Omega: 'Ω',
  }),
]);
const codePoint = (n) => (n > 0 && n <= 0x10ffff && !(n >= 0xd800 && n <= 0xdfff) ? String.fromCodePoint(n) : '\ufffd');
export const decodeEntities = (text) => text.replace(/&(?:#x([0-9a-f]{1,6})|#(\d{1,7})|([a-z][a-z0-9]{1,8}));/gi, (all, hex, dec, name) => {
  if (hex) return codePoint(parseInt(hex, 16));
  if (dec) return codePoint(Number(dec));
  return ENTITIES.get(name) ?? all;
});

// Lo que se deja fuera entero, y lo que va dentro de una línea: al quitar su etiqueta no queda un espacio.
export const SKIPPED = new Set(['script', 'style', 'noscript', 'template', 'annotation', 'annotation-xml']);
export const INLINE = new Set(('a abbr acronym b bdi bdo big cite code data del dfn em font i ins kbd label mark nobr q rb rp rt ruby s samp small span strike strong sub sup time tt u var wbr '
  + 'math semantics mrow mi mn mo ms mtext mstyle mpadded mphantom msub msup msubsup mover munder munderover mfrac msqrt mroot').split(' '));
// Marcas de una llamada a nota: lo de dentro se lee con la frase, o no, según quien la copie.
const NOTE_START = '\ue000';
const NOTE_END = '\ue001';

// El final de una etiqueta que empieza en `from`: unas comillas sólo tapan un «>» si abren un valor.
function tagEnd(html, from, unclosed) {
  let value = false;
  for (let i = from; i < html.length; i++) {
    const c = html[i];
    if (c === '>') return i;
    if (value && (c === '"' || c === "'") && !unclosed.has(c)) {
      const close = html.indexOf(c, i + 1);
      if (close < 0) unclosed.add(c); else i = close;
      value = false;
    } else if (c === '=') value = true;
    else if (!/\s/.test(c)) value = false;
  }
  return -1;
}

// El texto que se lee en una página, con las llamadas a notas marcadas. Un exponente sale con «^».
export function htmlToText(html) {
  const low = html.replace(/[A-Z]+/g, (s) => s.toLowerCase());  // toLowerCase() entero cambia el largo con la «İ»
  const unclosed = new Set();
  const missing = new Set();  // cierres que ya no aparecen más adelante: no se buscan otra vez
  const find = (what, from) => {
    if (missing.has(what)) return -1;
    const at = low.indexOf(what, from);
    if (at < 0) missing.add(what);
    return at;
  };
  const math = [];  // los elementos abiertos dentro de una fórmula, con sus hijos contados
  const out = [];
  let i = 0;
  let noteUntil = -1;
  const text = (from, to) => { if (to > from) out.push(decodeEntities(html.slice(from, to))); };
  while (i < html.length) {
    const open = html.indexOf('<', i);
    if (open < 0) { text(i, html.length); break; }
    text(i, open);
    if (low.startsWith('<!--', open)) {
      const end = find('-->', open + 4);
      if (end < 0) break;
      i = end + 3;
      continue;
    }
    const name = /^<(\/?)([a-z][a-z0-9-]*)/.exec(low.slice(open, open + 40));
    if (!name) {
      if (/^<[!?/]/.test(low.slice(open, open + 2))) { const end = html.indexOf('>', open); if (end < 0) break; i = end + 1; } else { out.push('<'); i = open + 1; }
      continue;
    }
    const [all, closing, tag] = name;
    const end = tagEnd(html, open + all.length, unclosed);
    if (end < 0) break;
    i = end + 1;
    const selfClosed = html[end - 1] === '/';
    if (!closing && SKIPPED.has(tag) && !selfClosed) {
      const close = find(`</${tag}`, i);
      if (close < 0) break;
      i = close;
      continue;
    }
    if (tag === 'math') math.length = 0;
    if (closing) {
      if (math.length && math.at(-1).tag === tag) math.pop();
    } else if (tag === 'math' || math.length) {
      const parent = math.at(-1);
      if (parent) {
        parent.children++;
        if ((parent.tag === 'msup' && parent.children === 2) || (parent.tag === 'msubsup' && parent.children === 3)) out.push('^');
      }
      if (!selfClosed) math.push({ tag, children: 0 });
    }
    if (tag === 'sup' && !closing) {
      const length = low.slice(i, i + 600).indexOf('</sup');  // una llamada a nota es corta: más allá no se mira
      const close = i + length;
      const inside = length < 0 ? '' : html.slice(i, close);
      if (/<a[\s>]|^\s*(?:<[^>]*>)?\s*\[/i.test(inside)) { out.push(NOTE_START); noteUntil = close; }
      if (/^[+\-−–]?\d/.test(inside.replace(/<[^<>]*>/g, '').trim())) out.push('^');
    }
    if (tag === 'sup' && closing && noteUntil === open) { out.push(NOTE_END); noteUntil = -1; }
    if (tag === 'q') out.push('"');
    if (!INLINE.has(tag) && !SKIPPED.has(tag)) out.push(tag === 'br' || tag === 'p' || tag === 'div' || tag === 'li' || tag === 'tr' || /^h[1-6]$/.test(tag) ? '\n' : ' ');
  }
  return out.join('');
}

const SUPERSCRIPT = '⁰¹²³⁴⁵⁶⁷⁸⁹';
const SUBSCRIPT = '₀₁₂₃₄₅₆₇₈₉';
const LIGATURES = { ﬀ: 'ff', ﬁ: 'fi', ﬂ: 'fl', ﬃ: 'ffi', ﬄ: 'ffl' };
// Todo menos juntar los espacios. Fuera también lo que mueve el cursor de una terminal.
const fold = (text) => text.normalize('NFC')
  .replace(/[\u00ad\u200b-\u200f\u202a-\u202e\u2060-\u2069\ufeff]/g, '')
  .replace(/[\u0000-\u0008\u000e-\u001f\u007f-\u009f]/g, ' ')
  .replace(/[“”„‟«»″]/g, '"').replace(/[‘’‚‛′]/g, "'").replace(/[‐‑‒–—―−]/g, '-').replace(/…/g, '...')
  .replace(/[ﬀ-ﬄ]/g, (c) => LIGATURES[c])
  .replace(/[⁰¹²³⁴-⁹]+/g, (s) => `^${[...s].map((c) => SUPERSCRIPT.indexOf(c)).join('')}`)
  .replace(/[₀-₉]/g, (c) => SUBSCRIPT.indexOf(c));
// Las dos partes, la página y la frase, pasan por aquí.
export const normalize = (text) => fold(text).replace(/\s+/g, ' ').trim();

// Lo mismo, sabiendo de qué trozo del original sale cada letra: para marcarla en la página.
export function normalizeMap(raw) {
  const out = []; const from = []; const to = [];
  for (const m of raw.matchAll(/[⁰¹²³⁴-⁹]+|\P{M}\p{M}*|\p{M}+/gu)) {
    const end = m.index + m[0].length;
    for (const c of fold(m[0])) {
      const space = /\s/.test(c);
      if (space && (!out.length || out.at(-1) === ' ')) continue;
      for (let i = 0; i < c.length; i++) { out.push(space ? ' ' : c[i]); from.push(m.index); to.push(end); }
    }
  }
  if (out.at(-1) === ' ') { out.pop(); from.pop(); to.pop(); }
  return { text: out.join(''), from, to };
}

// Fórmulas escritas en TeX, como «$3$--$13\%$». Un $ sólo se quita si es el de una fórmula y no el de un precio.
const untex = (text) => text.replace(/\$([^\s$](?:[^$\n]{0,60}[^\s$])?)\$(?!\d)/g, (all, inside) => (/\s/.test(inside) && !inside.includes('\\') ? all : inside))
  .replace(/\\(?:text|textrm|mathrm)\{([^{}]*)\}/g, '$1').replace(/\\([%$&#_{}])/g, '$1').replace(/\\times\b/g, '×').replace(/\^\{([^{}]*)\}/g, '^$1').replace(/-{2,3}/g, '–');
// El original de una página que trae su contenido en un script: con los escapes de JSON deshechos.
const unescapeJson = (text) => text.replace(/\\u([0-9a-f]{4})/gi, (_, h) => String.fromCharCode(parseInt(h, 16))).replace(/\\[nrt]/g, ' ').replace(/\\(["\\/])/g, '$1');
const joinHyphens = (text) => text.replace(/(\p{L})[-\u2010]\r?\n\s*(\p{Ll})/gu, '$1$2');

// Las lecturas de una página, de la más fiel a la que menos: se busca en ese orden y se dice dónde salió.
export function readings(raw, kind) {
  if (kind === 'pdf') return [{ in: 'text', text: raw }, { in: 'joined-hyphens', text: joinHyphens(raw) }];
  if (kind !== 'html') return [{ in: 'text', text: raw }];
  const marked = htmlToText(raw);
  const text = marked.replace(/[\ue000\ue001]/g, '');
  const list = [{ in: 'text', text }];
  if (marked !== text) list.push({ in: 'without-notes', text: marked.replace(/\ue000[^\ue001]*\ue001/g, '') });
  if (/\\[a-z%$]|\$[^\s$]/i.test(text)) list.push({ in: 'math', text: untex(text) });
  // Aquí quedan las etiquetas: el exponente se marca también, o «10» estaría en «10<sup>6</sup>».
  list.push({ in: 'source', text: unescapeJson(decodeEntities(raw)).replace(/<sup\b[^<>]*>/gi, '^') });
  return list;
}

const WORD = /[\p{L}\p{N}]/u;
const DIGIT = /\d/;
// Una frase no puede empezar ni acabar a mitad de una palabra o de un número: «5 %» no está en «15 %», ni
// «10» en «10^6», ni «$425» en «$425,000».
function wholeWords(text, from, to) {
  const first = text[from]; const last = text[to - 1]; const before = text[from - 1] ?? ''; const after = text[to] ?? '';
  if (WORD.test(first) && WORD.test(before)) return false;
  if (WORD.test(last) && WORD.test(after)) return false;
  if (DIGIT.test(first) && (before === '^' || (/[.,]/.test(before) && DIGIT.test(text[from - 2] ?? '')) || (before === '-' && !/[\p{L}\p{N}%)]/u.test(text[from - 2] ?? '')))) return false;
  if (/[.,]/.test(last) && DIGIT.test(text[to - 2] ?? '') && DIGIT.test(after)) return false;
  if (DIGIT.test(last) && (after === '^' || (/[.,]/.test(after) && DIGIT.test(text[to + 1] ?? '')))) return false;
  return true;
}

function locate(text, piece, from) {
  for (let at = text.indexOf(piece, from); at >= 0; at = text.indexOf(piece, at + 1)) if (wholeWords(text, at, at + piece.length)) return at;
  return -1;
}

const ELISION = /\[\s*(?:…|\.\.\.)\s*\]/;
const piecesOf = (exact) => exact.split(ELISION).map(normalize).filter(Boolean);

// Dónde está la frase, con sus trozos en orden si lleva «[…]». Con varias, la que va detrás de `prefix`.
function place(text, pieces, prefix) {
  const found = [];
  for (let from = 0; found.length < 200;) {
    const start = locate(text, pieces[0], from);
    if (start < 0) break;
    found.push(start);
    from = start + 1;
  }
  const near = prefix ? found.filter((at) => text.slice(Math.max(0, at - prefix.length - 5), at).includes(prefix)) : [];
  for (const start of [...near, ...found]) {
    let end = start + pieces[0].length;
    let gap = 0;
    const spans = [[start, end]];
    const rest = pieces.slice(1).every((p) => { const at = locate(text, p, end); if (at < 0) return false; gap = Math.max(gap, at - end); end = at + p.length; spans.push([at, end]); return true; });
    if (rest) return { start, end, gap, spans };
  }
  return null;
}

// Los trozos del original que hay que marcar, [[desde, hasta], …], o null si la frase no está.
export function quoteSpans(raw, { exact, prefix = '' }) {
  const pieces = piecesOf(exact);
  if (!pieces.length) return null;
  const { text, from, to } = normalizeMap(raw);
  return place(text, pieces, normalize(prefix))?.spans.map(([a, b]) => [from[a], to[b - 1]]) ?? null;
}

const tokens = (text) => [...text.matchAll(/[\p{L}\p{N}]+(?:[.,'][\p{L}\p{N}]+)*|[^\s\p{L}\p{N}]/gu)].map((m) => ({ t: m[0].toLowerCase(), at: m.index, end: m.index + m[0].length }));

function commonLength(a, b) {
  let row = new Uint16Array(b.length + 1);
  for (const x of a) {
    const next = new Uint16Array(b.length + 1);
    for (let j = 0; j < b.length; j++) next[j + 1] = x === b[j] ? row[j] + 1 : Math.max(row[j + 1], next[j]);
    row = next;
  }
  return row[b.length];
}

// El trozo de la página que más se parece, para enseñarlo. `likeness`: palabras y signos en común y en orden, de 0 a 1.
function mostSimilar(text, exact, prefix, suffix) {
  const want = tokens(exact).slice(0, 200);
  const page = tokens(text);
  if (want.length < 3 || !page.length) return null;
  const size = Math.min(want.length, page.length);
  const left = new Map();
  for (const w of want) left.set(w.t, (left.get(w.t) || 0) + 1);
  let shared = 0;
  const add = (t) => { const n = left.get(t); if (n === undefined) return; if (n > 0) shared++; left.set(t, n - 1); };
  const drop = (t) => { const n = left.get(t); if (n === undefined) return; if (n >= 0) shared--; left.set(t, n + 1); };
  let best = [];
  for (let i = 0; i < page.length; i++) {
    add(page[i].t);
    if (i >= size) drop(page[i - size].t);
    if (i < size - 1) continue;
    const start = i - size + 1;
    if (best.length < 8 || shared > best.at(-1).shared) {
      const twin = best.find((b) => Math.abs(b.start - start) < size / 2);
      if (!twin) best.push({ start, shared }); else if (shared > twin.shared) Object.assign(twin, { start, shared });
      best = best.sort((a, b) => b.shared - a.shared).slice(0, 8);
    }
  }
  const words = want.map((w) => w.t);
  // Contando palabras el trozo queda aproximado: se ajusta moviéndolo y alargándolo un poco.
  const fit = (near) => {
    let top = null;
    for (let start = Math.max(0, near - 3); start <= near + 3 && start < page.length; start++) {
      for (let end = start + size; end <= Math.min(page.length, start + size + 3); end++) {
        const likeness = (2 * commonLength(words, page.slice(start, end).map((p) => p.t))) / (words.length + end - start);
        if (!top || likeness > top.likeness) top = { start, end, likeness };
      }
    }
    return top;
  };
  const scored = best.map(({ start }) => fit(start)).filter(Boolean).map(({ start, end, likeness }) => {
    const from = page[start].at;
    const to = page[end - 1].end;
    const placed = (prefix && text.slice(Math.max(0, from - prefix.length - 40), from + 40).includes(prefix)) || (suffix && text.slice(Math.max(0, to - 40), to + suffix.length + 40).includes(suffix));
    return { text: text.slice(from, to), likeness, rank: likeness + (placed ? 0.15 : 0) };
  }).sort((x, y) => y.rank - x.rank)[0];
  return scored && scored.likeness >= 0.6 ? { text: scored.text, likeness: Math.round(scored.likeness * 100) / 100 } : null;
}

const AROUND = 90;
// { found, in, before, text, after, gap } o { found: false, similar }.
export function findQuote(list, { exact, prefix = '', suffix = '' }) {
  const pieces = piecesOf(exact);
  if (!pieces.length) return { found: false, similar: null };
  const [before, after] = [normalize(prefix), normalize(suffix)];
  let main = null;
  for (const reading of list) {
    const text = normalize(reading.text);
    main ??= text;
    const at = place(text, pieces, before);
    if (at) {
      return { found: true, in: reading.in, before: text.slice(Math.max(0, at.start - AROUND), at.start), text: text.slice(at.start, Math.min(at.end, at.start + 600)),
        after: text.slice(at.end, at.end + AROUND), ...(at.gap > 0 ? { gap: at.gap } : {}) };
    }
  }
  return { found: false, similar: mostSimilar(main ?? '', normalize(exact.replace(ELISION, ' ')), before, after) };
}

export const wordCount = (text) => (text.match(/[\p{L}\p{N}]+/gu) || []).length;
