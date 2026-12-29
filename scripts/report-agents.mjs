// report-agents.mjs — los agentes de Claude Code que están trabajando ahora en el proyecto del reporte:
// qué hace cada uno y desde cuándo. Para «En marcha», que los enseña y los quita solos.
//
// Claude Code deja por agente <sesión>/subagents/agent-<id>.meta.json (con `description`, y
// `finished` al acabar) y su registro .jsonl. Esos ficheros NO son una API (igual que en
// session-titles.mjs): si una versión los cambia, la lista sale vacía y nada se rompe.
// Sólo sale la descripción corta: ni el encargo ni lo que el agente contesta.

import { closeSync, openSync, readFileSync, readSync, readdirSync, statSync } from 'node:fs';
import { isAbsolute, join } from 'node:path';
import { projectsDir } from './session-titles.mjs';

// Sin terminar y este tiempo sin escribir nada: es de una sesión que se cortó.
export const SILENT_MS = 15 * 60 * 1000;

// La carpeta de sesiones de un proyecto: su ruta con todo lo que no es letra o número hecho guion.
export function sessionsDirOf(project, env = process.env) {
  return join(projectsDir(env), project.replace(/[^A-Za-z0-9]/g, '-'));
}

// Desde cuándo trabaja: la hora de su encargo, la primera línea `type: "user"` del registro. El
// registro puede empezar con líneas `attachment` heredadas de la conversación que lo lanza, con la
// hora de ella: contarlas daba minutos de más. Sólo se mira el principio del fichero.
const HEAD_BYTES = 1024 * 1024;
function startedAt(file) {
  const fd = openSync(file, 'r');
  let text;
  try {
    const buffer = Buffer.alloc(HEAD_BYTES);
    text = buffer.toString('utf8', 0, readSync(fd, buffer, 0, buffer.length, 0));
  } finally { closeSync(fd); }
  let any = '';
  for (const line of text.split('\n')) {
    let entry;
    try { entry = JSON.parse(line); } catch { continue; }
    if (typeof entry?.timestamp !== 'string') continue;
    if (entry.type === 'user') return entry.timestamp;
    any ||= entry.timestamp;
  }
  return any;
}

// [{ id, what, since, last }] por orden de llegada (`id`: el de su fichero agent-<id>, con el que se le
// puede escribir; `last`: la última vez que escribió en su registro). `projects`: rutas absolutas de
// los proyectos del reporte.
export function workingAgents(projects, { env = process.env, now = Date.now() } = {}) {
  const out = [];
  for (const project of projects) {
    if (typeof project !== 'string' || !isAbsolute(project)) continue;
    const root = sessionsDirOf(project, env);
    let sessions = [];
    try { sessions = readdirSync(root, { withFileTypes: true }).filter((d) => d.isDirectory()); } catch { continue; }
    for (const session of sessions) {
      const dir = join(root, session.name, 'subagents');
      let metas = [];
      try { metas = readdirSync(dir).filter((f) => /^agent-.+\.meta\.json$/.test(f)); } catch { continue; }
      for (const name of metas) {
        const log = join(dir, name.replace(/\.meta\.json$/, '.jsonl'));
        try {
          const lastWrite = statSync(log).mtimeMs;
          if (now - lastWrite > SILENT_MS) continue;
          const meta = JSON.parse(readFileSync(join(dir, name), 'utf8'));
          if (meta.finished) continue;
          out.push({ id: name.slice('agent-'.length, -'.meta.json'.length), what: typeof meta.description === 'string' && meta.description.trim() ? meta.description.trim() : 'Agente sin descripción', since: startedAt(log), last: new Date(lastWrite).toISOString() });
        } catch { /* a medio escribir: sale en la vuelta siguiente */ }
      }
    }
  }
  return out.sort((a, b) => (a.since < b.since ? -1 : a.since > b.since ? 1 : 0));
}
