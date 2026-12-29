// report-browser.mjs — un reporte en un Chrome de verdad (headless, perfil temporal, sin tocar el de
// tandem) para las pruebas report-e2e*.mjs. Cada una abre el suyo, con su carpeta y su puerto, así que
// pueden correr a la vez.
// TANDEM_CHROME_BIN / TANDEM_CHROME_ARGS como el resto de e2e.

import { spawn } from 'node:child_process';
import { cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { browserWsUrl, connect } from '../scripts/cdp.mjs';
import { createReportServer } from '../scripts/report-server.mjs';

export const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
export const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

function chromeBin() {
  if (process.env.TANDEM_CHROME_BIN) return process.env.TANDEM_CHROME_BIN;
  const candidates = [
    '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
    '/Applications/Chromium.app/Contents/MacOS/Chromium',
    '/usr/bin/google-chrome', '/usr/bin/google-chrome-stable', '/usr/bin/chromium', '/usr/bin/chromium-browser',
  ];
  return candidates.find((c) => existsSync(c)) || null;
}

export async function until(fn, what, ms = 8000) {
  const end = Date.now() + ms;
  for (;;) {
    const v = await fn();
    if (v) return v;
    if (Date.now() > end) throw new Error(`timeout waiting for: ${what}`);
    await sleep(100);
  }
}

// Copia el ejemplo, deja que `prepare` lo cambie, lo sirve y pasa las pruebas de `run`. Acaba el proceso.
export async function testInBrowser(name, run, { prepare = () => {} } = {}) {
  const bin = chromeBin();
  if (!bin) { process.stdout.write(`${name}: no Chrome found (set TANDEM_CHROME_BIN): skipped\n`); process.exit(0); }
  let pass = 0; let fail = 0;
  const ok = (desc, cond) => {
    if (cond) { pass++; process.stdout.write(`  ✓ ${desc}\n`); } else { fail++; process.stdout.write(`  ✗ ${desc}\n`); }
  };

  const tmp = mkdtempSync(join(tmpdir(), 'tandem-report-e2e-'));
  const dir = join(tmp, 'report');
  cpSync(join(ROOT, 'examples', 'report'), dir, { recursive: true });
  mkdirSync(join(dir, 'captures'));

  const extra = (process.env.TANDEM_CHROME_ARGS || '--headless=new').split(/\s+/).filter(Boolean);
  const chrome = spawn(bin, [...extra, '--remote-debugging-port=0', `--user-data-dir=${join(tmp, 'profile')}`,
    '--no-first-run', '--no-default-browser-check', '--disable-gpu', 'about:blank'], { stdio: 'ignore' });
  let server = null;
  let cdp = null;

  try {
    const portFile = join(tmp, 'profile', 'DevToolsActivePort');
    await until(() => existsSync(portFile) && readFileSync(portFile, 'utf8').includes('\n'), 'Chrome to open its debugging port', 20000);
    const cdpPort = Number(readFileSync(portFile, 'utf8').split('\n')[0]);
    cdp = await connect(await browserWsUrl(cdpPort));
    const { targetId } = await cdp.call('Target.createTarget', { url: 'about:blank' });
    const { sessionId } = await cdp.call('Target.attachToTarget', { targetId, flatten: true });
    const call = (method, params = {}) => cdp.call(method, params, sessionId);
    const problems = [];
    cdp.on('Runtime.exceptionThrown', (p) => problems.push(p.exceptionDetails?.exception?.description || p.exceptionDetails?.text || 'exception'));
    cdp.on('Log.entryAdded', (p) => { if (p.entry.level === 'error') problems.push(`${p.entry.text} ${p.entry.url || ''}`); });
    let loaded = 0;
    cdp.on('Page.loadEventFired', () => { loaded++; });
    await call('Page.enable'); await call('Runtime.enable'); await call('Log.enable');
    await call('Emulation.setDeviceMetricsOverride', { width: 1400, height: 900, deviceScaleFactor: 1, mobile: false });

    const evaluate = async (expression) => {
      const r = await call('Runtime.evaluate', { expression, awaitPromise: true, returnByValue: true });
      if (r.exceptionDetails) throw new Error(r.exceptionDetails.exception?.description || r.exceptionDetails.text);
      return r.result.value;
    };
    const go = async (url) => {
      const before = loaded;
      await call('Page.navigate', { url });
      await until(() => loaded > before, `load of ${url}`);
      await sleep(400);  // la primera lectura de respuestas
    };
    const screenshot = async (file) => {
      const { cssContentSize: size } = await call('Page.getLayoutMetrics');
      const { data } = await call('Page.captureScreenshot', {
        format: 'png', captureBeyondViewport: true, clip: { x: 0, y: 0, width: size.width, height: Math.min(size.height, 6000), scale: 1 },
      });
      writeFileSync(file, Buffer.from(data, 'base64'));
    };

    // Una «pantalla» de mentira para las capturas del reporte.
    await go(`data:text/html,${encodeURIComponent('<body style="margin:0;font:28px system-ui;background:#dfe7f1"><div style="padding:60px">Pantalla de ejemplo<br><input style="font:inherit;margin-top:20px" value="Facturas"></div></body>')}`);
    await call('Emulation.setDeviceMetricsOverride', { width: 900, height: 420, deviceScaleFactor: 1, mobile: false });
    await screenshot(join(dir, 'captures', 'fac-01.png'));
    await screenshot(join(dir, 'captures', 'fac-02.after-1.png'));
    await call('Emulation.setDeviceMetricsOverride', { width: 1400, height: 900, deviceScaleFactor: 1, mobile: false });
    const reportFile = join(dir, 'report.json');
    const report = JSON.parse(readFileSync(reportFile, 'utf8'));
    report.items.find((it) => it.id === 'fac-02').resolved.captures = ['captures/fac-02.after-1.png'];
    writeFileSync(reportFile, JSON.stringify(report, null, 2));

    const todayFile = join(dir, 'today.json');
    await prepare({ report, reportFile, todayFile });

    server = createReportServer(dir, { port: 0, watchMs: 200 });
    const { url, errors } = await server.listen();
    process.stdout.write(`[${name}]\n`);
    ok('the report builds', errors.length === 0);
    await run({ ok, url, dir, tmp, report, reportFile, todayFile, call, evaluate, go, screenshot, problems, loads: () => loaded });
  } catch (e) {
    fail++;
    process.stdout.write(`  ✗ ${e.stack || e.message}\n`);
  } finally {
    if (cdp) cdp.close();
    if (server) await server.close();
    chrome.kill();
    await sleep(300);
    rmSync(tmp, { recursive: true, force: true, maxRetries: 5 });
  }

  process.stdout.write(`\n${name}: ${pass} ok, ${fail} failures\n`);
  process.exit(fail ? 1 : 0);
}
