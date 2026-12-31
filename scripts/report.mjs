#!/usr/bin/env node
// report.mjs — tandem-report: crea, valida, genera y sirve reportes (ver skills/report/SKILL.md).

import { copyFileSync, existsSync, mkdirSync, writeFileSync } from 'node:fs';
import { dirname, extname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { isMain } from './is-main.mjs';
import { ensureDataDir } from './paths.mjs';
import { ID_RE, IMAGE_RE, coverage, listReports, loadReport, readJson, readQuestions, reportsRoot, resolveDir, staleOf } from './report-model.mjs';
import { readMessages, updateMessage } from './report-messages.mjs';
import { checkReferences, printReferences, readReferences } from './report-refs.mjs';
import { captureQuotes } from './report-captures.mjs';
import { MISSING, close, closeState, judge, toJudge } from './report-close.mjs';
import { checkedReferences, isResearch } from './report-research.mjs';
import { DEFAULT_PORT, build, createReportServer, readAnswers } from './report-server.mjs';

const USAGE = `tandem-report <command> [report] [options]

  init <name> [--title <text>]       create <data dir>/reports/<name> with an empty report.json
  check <report>                     validate the data and show how much of the pattern each item has
  build <report>                     validate, then write the pages to site/
  serve <report> [--port <n>]        build, serve on 127.0.0.1 (default ${DEFAULT_PORT}) and rebuild when the data changes
  shot <report> <id> <image> [--after]
                                     file an image as the item's capture (captures/<id>.png);
                                     --after: as one of its "now" captures once resolved
  answers <report>                   print what has been answered, and what has not, as JSON
  messages <report> [--all] [--wait] print, as JSON, the notes written on the page for the working agents that
                                     wait to be passed on (--all: every note; --wait: stay until one waits)
  message <report> <id> [--status delivered|done] [--reply <text>]
                                     mark a note as passed on to its agent or done, and answer it
  refs <report | file.json>          open the link of each reference and look for its quoted phrase:
                                     found, not_found, unknown or nothing_to_search (refs-check.json)
  captures <report> [--again]        research: open the page of each quoted phrase in a separate browser, mark the
                                     phrase and file its capture (--again: also those that have one)
  judge <report>                     research: print, as JSON, the claims whose source is still to be judged
  judge <report> <question> <reference> holds|partly|no [--opened] --why <text>
                                     research: does that source hold the answer? (--opened: the page itself was
                                     opened, not only the passage)
  close <report>                     research: close it, or say what is missing and leave it open
  mark-script                        print the path of the script that marks a screen before its capture
  list                               the reports in the data dir
  path <name>                        print a report's folder

<report> is a name (a folder under <data dir>/reports) or a path to a report folder.`;

class UsageError extends Error {}

function parseArgs(argv) {
  const flags = {};
  const rest = [];
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === '--after' || a === '--all' || a === '--wait' || a === '--opened' || a === '--again') flags[a.slice(2)] = true;
    else if (a === '--title' || a === '--port' || a === '--status' || a === '--reply' || a === '--why') {
      if (argv[i + 1] === undefined) throw new UsageError(`${a} needs a value`);
      flags[a.slice(2)] = argv[++i];
    } else if (a.startsWith('--')) throw new UsageError(`unknown option ${a}`);
    else rest.push(a);
  }
  return { flags, rest };
}

function printIssues(result, out) {
  for (const e of result.errors) out(`error: ${e}`);
  for (const w of result.warnings) out(`warning: ${w}`);
}

function init(name, flags, out) {
  if (!name || !ID_RE.test(name)) throw new UsageError('init needs a name: lowercase letters, digits and hyphens');
  ensureDataDir();
  const dir = join(reportsRoot(), name);
  if (existsSync(join(dir, 'report.json'))) throw new Error(`${dir} already has a report.json`);
  mkdirSync(join(dir, 'captures'), { recursive: true, mode: 0o700 });
  const skeleton = { title: flags.title || name, source: { name: '' }, groups: ['General'], items: [] };
  writeFileSync(join(dir, 'report.json'), `${JSON.stringify(skeleton, null, 2)}\n`, { mode: 0o600 });
  out(`report:${dir}`);
  out('next: fill source.name, groups and items in report.json, then `tandem-report check`');
  return 0;
}

function check(dir, out) {
  const loaded = loadReport(dir);
  out(`report:${dir}`);
  printIssues(loaded, out);
  if (loaded.errors.length) return 1;
  if (isResearch(loaded.report)) {
    const { items, references } = loaded.report;
    out(`ok: ${items.length} questions (${items.filter((it) => (it.conclusion || 'pending') === 'pending').length} pending) · ${references.length} references · ${checkedReferences(dir, loaded.report).size} checked with refs`);
    const { state, at, missing } = closeState(dir, loaded.report);
    out(state === 'closed' ? `closed: ${at}` : `${state === 'changed' ? `changed since it was closed (${at})` : 'not closed'}: ${missing.length ? `${missing.length} things missing, \`tandem-report close\` says which` : 'nothing missing, `tandem-report close` closes it'}`);
    return 0;
  }
  const c = coverage(loaded);
  out(`ok: ${c.items} items (${c.pending} pending, ${c.resolved} resolved, ${c.resolvedPartly} of them in part)`);
  out(`pattern: ${c.withTodayShot}/${c.items} with today's capture · ${c.checked}/${c.items} checked against the code · ${c.questions} questions`);
  if (c.unchecked.length) out(`unchecked: ${c.unchecked.join(', ')}`);
  if (c.noShot.length) out(`no capture yet: ${c.noShot.join(', ')}`);
  return 0;
}

function buildCommand(dir, out) {
  const result = build(dir);
  out(`report:${dir}`);
  printIssues(result, out);
  if (result.errors.length) return 1;
  out(result.written.length ? `written: ${result.written.map((f) => `site/${f}`).join(', ')}` : 'site/ is up to date');
  return 0;
}

async function serve(dir, flags, out) {
  const port = flags.port === undefined ? DEFAULT_PORT : Number(flags.port);
  if (!Number.isInteger(port) || port < 0 || port > 65535) throw new UsageError('--port must be a number');
  const server = createReportServer(dir, { port, log: (line) => out(line) });
  let started;
  try { started = await server.listen(); } catch (e) {
    if (e.code === 'EADDRINUSE') throw new Error(`port ${port} is in use: this report may already be served. Try --port <n>`);
    throw e;
  }
  for (const e of started.errors) out(`error: ${e}`);
  out(`serving:${started.url}`);
  out(`report:${dir}`);
  const stop = () => { server.close().then(() => process.exit(0)); };
  process.on('SIGINT', stop);
  process.on('SIGTERM', stop);
  return null;  // sigue en marcha
}

// Deja una imagen como la captura del punto. La de hoy se encuentra por el nombre; las de «ahora»
// de un resuelto se nombran en resolved.captures, así que se dice cuál poner.
function shot(dir, id, image, flags, out) {
  if (!id || !image) throw new UsageError('shot needs: <report> <id> <image>');
  const items = readJson(join(dir, 'report.json')).items;
  if (!Array.isArray(items) || !items.some((it) => it && it.id === id)) throw new Error(`"${id}" is not an item of this report`);
  if (!IMAGE_RE.test(image) || !existsSync(image)) throw new Error(`${image} is not an image file (png, jpg, webp, gif)`);
  const ext = extname(image).toLowerCase();
  mkdirSync(join(dir, 'captures'), { recursive: true, mode: 0o700 });
  let rel = `captures/${id}${ext}`;
  if (flags.after) {
    let n = 1;
    while (existsSync(join(dir, `captures/${id}.after-${n}${ext}`))) n++;
    rel = `captures/${id}.after-${n}${ext}`;
  }
  copyFileSync(image, join(dir, rel));
  out(`capture:${join(dir, rel)}`);
  if (flags.after) out(`add "${rel}" to resolved.captures of ${id}`);
  return 0;
}

// Lo contestado y lo que falta. `stale` avisa de una respuesta dada a una pregunta que ya no es la misma, o de
// un visto bueno a algo que ha cambiado después.
function answers(dir, out) {
  const questions = readQuestions(dir);
  const saved = readAnswers(dir);
  const answered = [];
  const unanswered = [];
  for (const [id, q] of questions) {
    const a = saved[id];
    if (!a) { unanswered.push({ id, question: q.text }); continue; }
    answered.push({ id, question: q.text, option: a.option, option_text: a.option_text, text: a.text, date: a.date, stale: staleOf(a, q) });
  }
  const orphans = Object.keys(saved).filter((id) => !questions.has(id));
  out(JSON.stringify({ dir, answered, unanswered, orphans }, null, 2));
  return 0;
}

// Las notas para los agentes que esperan a que se las pasen. Con --wait no vuelve hasta que hay una:
// lanzado en segundo plano, avisa a la sesión sin tener que ir mirando.
async function messages(dir, flags, out) {
  const waits = (m) => m.status === 'sent';
  let list = readMessages(dir);
  while (flags.wait && !list.some(waits)) {
    await new Promise((r) => setTimeout(r, 1000));
    list = readMessages(dir);
  }
  out(JSON.stringify({ dir, messages: flags.all ? list : list.filter(waits) }, null, 2));
  return 0;
}

function message(dir, id, flags, out) {
  if (!id || (flags.status === undefined && flags.reply === undefined)) throw new UsageError('message needs: <report> <id> and --status delivered|done, --reply <text> or both');
  if (flags.status !== undefined && flags.status !== 'delivered' && flags.status !== 'done') throw new UsageError('--status must be delivered or done');
  out(JSON.stringify(updateMessage(dir, id, { status: flags.status, reply: flags.reply }), null, 2));
  return 0;
}

async function refs(target, out) {
  const file = target?.endsWith('.json') ? resolve(target) : join(resolveDir(target), 'report.json');
  const list = readReferences(file);
  printReferences(await checkReferences(file), list, out);
  return 0;
}

// Lo que necesitan judge y close: una investigación sin errores.
function research(dir, out) {
  const loaded = loadReport(dir);
  if (loaded.errors.length) { printIssues({ errors: loaded.errors, warnings: [] }, out); return null; }
  if (!isResearch(loaded.report)) throw new Error('this is not a research report ("type": "research")');
  return loaded.report;
}

async function captures(dir, flags, out) {
  const report = research(dir, out);
  if (!report) return 1;
  const { captured, kept, missing } = await captureQuotes(dir, report.references, { again: flags.again, onDone: (id, what, why) => { if (what !== 'kept') out(`${what === 'captured' ? 'captured' : 'missing '}  ${id}${why ? ` — ${why}` : ''}`); } });
  out(`captures: ${captured.length} taken · ${kept.length} already there · ${missing.length} missing${missing.length ? ': take them by hand with tandem\'s browser and name them in custom.capture, or leave them without' : ''}`);
  return 0;
}

function judgeCommand(dir, [item, ref, verdict], flags, out) {
  if (item === undefined) {
    const report = research(dir, out);
    if (report) out(JSON.stringify({ dir, to_judge: toJudge(dir, report) }, null, 2));
    return report ? 0 : 1;
  }
  if (!ref || !verdict || flags.why === undefined) throw new UsageError('judge needs: <report> <question> <reference> holds|partly|no --why <text>');
  const report = research(dir, out);
  if (!report) return 1;
  const row = judge(dir, report, item, ref, verdict, { opened: flags.opened, why: flags.why });
  out(`judged: ${item} [@${ref}] ${row.verdict}${row.opened ? ', page opened' : ''}`);
  return 0;
}

function closeCommand(dir, out) {
  const report = research(dir, out);
  if (!report) return 1;
  const { state, at, missing, justNow } = close(dir, report);
  if (state === 'closed') { out(`closed: ${at}${justNow ? '' : ' (nothing has changed since)'}`); return 0; }
  for (const m of missing) out(`missing: ${[m.item, m.ref && `[@${m.ref}]`].filter(Boolean).join(' ') || 'summary'}: ${MISSING[m.kind].en}`);
  out(`not closed: ${missing.length} ${missing.length === 1 ? 'thing' : 'things'} missing`);
  return 1;
}

export async function main(argv, out = (line) => process.stdout.write(`${line}\n`)) {
  const [command, ...args] = argv;
  if (!command || command === 'help' || command === '--help' || command === '-h') { out(USAGE); return command ? 0 : 2; }
  const { flags, rest } = parseArgs(args);
  switch (command) {
    case 'init': return init(rest[0], flags, out);
    case 'check': return check(resolveDir(rest[0]), out);
    case 'build': return buildCommand(resolveDir(rest[0]), out);
    case 'serve': return serve(resolveDir(rest[0]), flags, out);
    case 'shot': return shot(resolveDir(rest[0]), rest[1], rest[2], flags, out);
    case 'answers': return answers(resolveDir(rest[0]), out);
    case 'messages': return messages(resolveDir(rest[0]), flags, out);
    case 'message': return message(resolveDir(rest[0]), rest[1], flags, out);
    case 'refs': return refs(rest[0], out);
    case 'captures': return captures(resolveDir(rest[0]), flags, out);
    case 'judge': return judgeCommand(resolveDir(rest[0]), rest.slice(1), flags, out);
    case 'close': return closeCommand(resolveDir(rest[0]), out);
    case 'path': out(resolveDir(rest[0])); return 0;
    case 'mark-script': out(join(dirname(fileURLToPath(import.meta.url)), 'report-assets', 'mark.js')); return 0;
    case 'list': {
      const reports = listReports();
      if (!reports.length) out('report: none yet. Create the first one with `tandem-report init <name>`.');
      for (const r of reports) out(`${r.name}\t${r.title}\t${r.dir}`);
      return 0;
    }
    default: throw new UsageError(`unknown command "${command}"`);
  }
}

if (isMain(import.meta.url)) {
  // Con la salida cortada (`| head`) no hay a quién escribir: se acaba sin ruido.
  process.stdout.on('error', (e) => { if (e.code === 'EPIPE') process.exit(0); else throw e; });
  main(process.argv.slice(2)).then((code) => { if (code !== null) process.exitCode = code; }, (e) => {
    process.stderr.write(`tandem-report: ${e.message}\n`);
    if (e instanceof UsageError) process.stderr.write(`\n${USAGE}\n`);
    process.exitCode = e instanceof UsageError ? 2 : 1;
  });
}
