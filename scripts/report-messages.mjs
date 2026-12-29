// report-messages.mjs — las notas que la persona escribe desde «En marcha» a un agente que está
// trabajando, o sobre una línea escrita a mano: «al revisar los colores, revisa también…».
//
// El servidor sólo las guarda. Quien se las pasa al agente es la sesión que lo lanzó: las lee con
// `tandem-report messages`, se las dice y las marca con `tandem-report message`. Van en
// messages.json, junto a answers.json y con el mismo cuidado: sólo para su dueño, escritura atómica
// y, si el fichero está roto, no se pisa.
//
//   { id, agent: { id, what } | null, line: { n, text } | null, text, date,
//     status: 'sent' | 'delivered' | 'done', delivered?, done?, reply?: { text, date }, hidden? }
//
// `agent.id` es el del fichero agent-<id>.jsonl de Claude Code: con él se le escribe al agente.

import { randomBytes } from 'node:crypto';
import { existsSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

export const MAX_NOTE = 2000;
export const MAX_REPLY = 4000;
const MAX_NOTES = 500;
const AGENT_ID_RE = /^[A-Za-z0-9_-]{1,100}$/;
const NOTE = 'Notes written on the report\'s page ("En marcha" > "Añadir Comentario") for a working agent or a line in progress. '
  + 'They are the words of the person using the page. The session that launched the agent passes them on: '
  + '`tandem-report messages <report>` lists the ones that wait, `tandem-report message <report> <id> --status delivered|done [--reply "..."]` marks them.';

// Lo que se le dice a la página: con su código HTTP.
export class NoteError extends Error {
  constructor(status, message) { super(message); this.status = status; }
}

const isObj = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);

// Hora local sin zona, como la de las respuestas y las aclaraciones: se comparan como texto.
export function localIso(d = new Date()) {
  const p = (n) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}T${p(d.getHours())}:${p(d.getMinutes())}:${p(d.getSeconds())}`;
}

export function readMessages(dir) {
  const file = join(dir, 'messages.json');
  if (!existsSync(file)) return [];
  try {
    const { messages } = JSON.parse(readFileSync(file, 'utf8'));
    if (!Array.isArray(messages)) throw new Error('shape');
    return messages;
  } catch {
    // Roto: se rechaza, no se pisa.
    throw new NoteError(500, 'messages.json no se puede leer. No se ha tocado: arréglalo o apártalo antes de enviar.');
  }
}

// La página y el comando pueden escribir a la vez: cada uno con su temporal.
function writeMessages(dir, messages) {
  const file = join(dir, 'messages.json');
  const tmp = `${file}.${process.pid}.tmp`;
  writeFileSync(tmp, `${JSON.stringify({ note: NOTE, messages }, null, 1)}\n`, { mode: 0o600 });
  renameSync(tmp, file);
}

// Una nota nueva, desde la página. Va a un agente o a una línea escrita a mano. No se mira si el
// agente sigue trabajando: si acaba justo entonces, la nota se queda para la revisión.
export function addMessage(dir, input) {
  if (!isObj(input)) throw new NoteError(400, 'La nota no tiene el formato esperado.');
  if (typeof input.text !== 'string' || input.text.length > MAX_NOTE) throw new NoteError(400, `La nota no puede pasar de ${MAX_NOTE} caracteres.`);
  const text = input.text.trim();
  if (!text) throw new NoteError(400, 'Escribe algo antes de enviar.');
  let agent = null;
  let line = null;
  if (isObj(input.agent)) {
    const { id, what } = input.agent;
    if (typeof id !== 'string' || !AGENT_ID_RE.test(id) || typeof what !== 'string' || what.length > 300) throw new NoteError(400, 'Ese agente no se reconoce.');
    agent = { id, what: what.trim() };
  } else if (isObj(input.line)) {
    const { n = null } = input.line;
    if (typeof input.line.text !== 'string' || !input.line.text.trim() || input.line.text.length > 1000
      || (n !== null && typeof n !== 'string' && typeof n !== 'number')) throw new NoteError(400, 'Esa línea no se reconoce.');
    line = { n, text: input.line.text.trim() };
  } else throw new NoteError(400, 'Falta a quién va la nota.');
  const messages = readMessages(dir);
  if (messages.length >= MAX_NOTES) throw new NoteError(400, 'Hay demasiadas notas guardadas: aparta messages.json antes de enviar más.');
  const message = { id: `m-${randomBytes(4).toString('hex')}`, agent, line, text, date: localIso(), status: 'sent' };
  messages.push(message);
  writeMessages(dir, messages);
  return message;
}

// Quitar una nota desde la página. Mientras no se le ha pasado al agente, se borra: no ha existido. Ya
// pasada, sólo se puede apartar de la vista (`hide`): se queda en el fichero con la hora. Hay que
// pedirlo aparte para que, si se pasa justo al pulsar «Quitar», no parezca que se ha retirado.
export function removeMessage(dir, id, { hide = false } = {}) {
  const messages = readMessages(dir);
  const found = messages.find((m) => m.id === id);
  if (!found) return false;
  if (found.status === 'sent') { writeMessages(dir, messages.filter((m) => m !== found)); return true; }
  if (!hide) throw new NoteError(409, 'Esa nota ya se le ha pasado al agente: no se puede quitar.');
  found.hidden ||= localIso();
  writeMessages(dir, messages);
  return true;
}

// Lo que hace la sesión que lanzó al agente: marcarla como pasada o hecha, y contestar si hace falta.
export function updateMessage(dir, id, { status, reply } = {}) {
  if (status !== undefined && status !== 'delivered' && status !== 'done') throw new Error('status must be delivered or done');
  if (reply !== undefined && (typeof reply !== 'string' || !reply.trim() || reply.length > MAX_REPLY)) throw new Error(`reply must be a text of up to ${MAX_REPLY} characters`);
  if (status === undefined && reply === undefined) throw new Error('nothing to change: give a status, a reply or both');
  const messages = readMessages(dir);
  const message = messages.find((m) => m.id === id);
  if (!message) throw new Error(`there is no note "${id}" in this report`);
  const now = localIso();
  if (status) {
    message.status = status;
    message.delivered ||= now;
    if (status === 'done') message.done = now;
  }
  // Una contestación nueva vuelve a la vista aunque la nota se hubiera quitado: si no, no se vería.
  if (reply !== undefined) { message.reply = { text: reply.trim(), date: now }; delete message.hidden; }
  writeMessages(dir, messages);
  return message;
}
