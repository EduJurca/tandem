// file-lock.mjs — turnos entre procesos para leer un fichero, cambiarlo y reescribirlo. Sin turnos, dos
// que lo hagan a la vez parten de lo mismo y el último borra lo del otro sin que nadie se entere.
//
// El turno es <fichero>.lock, creado con `wx` (falla si ya existe) y con una marca de quien lo tiene. Quien
// muere con el turno cogido no lo suelta: el que espera se lo quita si ve la MISMA marca todo `staleMs`. No se
// mira si su proceso vive: desde un contenedor o un sandbox los números de proceso son otros. Quitarlo es
// también cosa de uno solo (<fichero>.lock.break); si no, dos a la vez podrían quitar el turno del siguiente.
//
// Todo es síncrono: el turno dura lo que leer y escribir un fichero pequeño.

import { randomBytes } from 'node:crypto';
import { readFileSync, rmSync, writeFileSync } from 'node:fs';

export class LockError extends Error {}

const pause = (ms) => { Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms); };
const holder = (path) => { try { return readFileSync(path, 'utf8'); } catch (e) { if (e.code === 'ENOENT') return null; throw e; } };

function create(path, mark) {
  try { writeFileSync(path, mark, { flag: 'wx', mode: 0o600 }); return true; } catch (e) { if (e.code === 'EEXIST') return false; throw e; }
}

// Quita el turno abandonado, si sigue siendo el que se vio.
function breakLock(lock, seen) {
  const guard = `${lock}.break`;
  if (!create(guard, '')) return;
  try { if (holder(lock) === seen) rmSync(lock, { force: true }); } finally { rmSync(guard, { force: true }); }
}

// Llama a `work(check)` con el turno de `file` cogido y devuelve lo que devuelva. `check()` va justo antes de
// escribir: falla si entretanto le han quitado el turno (el proceso se quedó parado más de `staleMs`).
export function withFileLock(file, work, { staleMs = 3000, limitMs = 10000 } = {}) {
  const lock = `${file}.lock`;
  const mark = `${process.pid}-${randomBytes(8).toString('hex')}`;
  const start = performance.now();
  let seen = null;
  let since = start;
  while (!create(lock, mark)) {
    const now = performance.now();
    const current = holder(lock);
    if (current !== seen) { seen = current; since = now; }
    else if (current !== null && now - since >= staleMs) breakLock(lock, seen);
    if (now - start >= limitMs) throw new LockError(`${lock} is still held after ${Math.round(limitMs / 1000)} s`);
    pause(2 + Math.random() * 6);
  }
  try {
    return work(() => { if (holder(lock) !== mark) throw new LockError(`${lock} was taken over by another process`); });
  } finally {
    if (holder(lock) === mark) rmSync(lock, { force: true });
  }
}
