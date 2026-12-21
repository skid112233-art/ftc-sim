// =============================================================================
//  electron/main.js — the native macOS app shell for the FTC BIOBUZZ simulator
//
//  What it does:
//   1. On launch, shrinks public/models/*.glb into fast "-lite" copies if they
//      are missing or out of date (one-time, ~1 minute; originals untouched).
//   2. Serves the built simulator + models from a private local server
//      (127.0.0.1 only — nothing is reachable from the network).
//   3. Opens it in a native window with a raised memory limit and the GPU
//      blocklist disabled, so big CAD assemblies have room to load.
// =============================================================================
import { app, BrowserWindow, utilityProcess, dialog } from 'electron';
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const PROJECT = path.resolve(HERE, '..');

// Packaged .app → everything lives inside the bundle. Dev → the project folder.
const DIST_DIR = app.isPackaged ? path.join(app.getAppPath(), 'dist-app') : path.join(PROJECT, 'dist-app');
const STATIC_DIRS = app.isPackaged
  ? [DIST_DIR, process.resourcesPath]           // resources/models/*.glb
  : [DIST_DIR, path.join(PROJECT, 'public')];   // public/models/*.glb

// More headroom for large CAD + always use the GPU.
app.commandLine.appendSwitch('js-flags', '--max-old-space-size=8192');
app.commandLine.appendSwitch('ignore-gpu-blocklist');
// Linux: a downloaded .tar.gz can't keep Chromium's setuid sandbox helper, and many
// distros block the user-namespace sandbox — without this the app wouldn't start.
// (The app only ever loads its own local page.)
if (process.platform === 'linux') app.commandLine.appendSwitch('no-sandbox');
app.setName('FTC BIOBUZZ Sim');

// ----------------------------------------------------------------------------
//  Tiny static file server (supports HEAD + Content-Length for the loaders)
// ----------------------------------------------------------------------------
const MIME = {
  '.html': 'text/html; charset=utf-8', '.js': 'text/javascript', '.mjs': 'text/javascript',
  '.css': 'text/css', '.json': 'application/json', '.svg': 'image/svg+xml', '.png': 'image/png',
  '.jpg': 'image/jpeg', '.wasm': 'application/wasm', '.glb': 'model/gltf-binary', '.gltf': 'model/gltf+json',
  '.bin': 'application/octet-stream', '.ico': 'image/x-icon',
};

function resolveFile(urlPath) {
  let rel = decodeURIComponent(urlPath.split('?')[0]);
  if (rel === '/' || rel === '') rel = '/index.html';
  for (const dir of STATIC_DIRS) {
    const file = path.resolve(dir, '.' + rel);
    if (!file.startsWith(path.resolve(dir) + path.sep)) continue; // no ../ escapes
    if (fs.existsSync(file) && fs.statSync(file).isFile()) return file;
  }
  return null;
}

function startServer() {
  const server = http.createServer((req, res) => {
    const file = resolveFile(req.url || '/');
    if (!file) {
      res.writeHead(404, { 'Content-Type': 'text/plain' });
      res.end('Not found');
      return;
    }
    const { size } = fs.statSync(file);
    res.writeHead(200, {
      'Content-Type': MIME[path.extname(file).toLowerCase()] || 'application/octet-stream',
      'Content-Length': size,
      'Cache-Control': 'no-cache',
    });
    if (req.method === 'HEAD') { res.end(); return; }
    fs.createReadStream(file).pipe(res);
  });
  // A fixed port keeps the page's address the same every launch, so saved settings
  // (like your LINEUP choice) are remembered. If it's taken, any free port works.
  const FIXED_PORT = 47311;
  return new Promise((resolve) => {
    const done = () => resolve(`http://127.0.0.1:${server.address().port}/`);
    server.once('error', () => server.listen(0, '127.0.0.1', done));
    server.listen(FIXED_PORT, '127.0.0.1', done);
  });
}

// ----------------------------------------------------------------------------
//  Startup screen while models are prepared
// ----------------------------------------------------------------------------
const SPLASH = `data:text/html;charset=utf-8,${encodeURIComponent(`<!doctype html>
<html><body style="margin:0;height:100vh;display:flex;align-items:center;justify-content:center;
background:#0b0f17;color:#e9edf3;font-family:-apple-system,sans-serif">
<div style="width:560px">
  <div style="font-size:12px;letter-spacing:.2em;color:#93a0b3">FTC BIOBUZZ DRIVER SIMULATOR</div>
  <h1 style="margin:6px 0 4px;font-size:26px">Preparing your CAD models…</h1>
  <div style="color:#93a0b3;font-size:13px">One-time step: making lightweight copies of the robot and field models.
  This takes about a minute and only happens again when you export new CAD.</div>
  <div style="height:6px;background:#263042;border-radius:3px;overflow:hidden;margin:18px 0">
    <div style="height:100%;width:40%;background:#3ba3ff;animation:s 1.2s ease-in-out infinite alternate"></div></div>
  <pre id="log" style="font-size:12px;color:#cfe1ff;white-space:pre-wrap;margin:0"></pre>
</div>
<style>@keyframes s{from{margin-left:0}to{margin-left:60%}}</style>
<script>window.addLine=(t)=>{document.getElementById('log').textContent+=t+'\\n'}</script>
</body></html>`)}`;

async function prepareModelsWithSplash(win) {
  if (app.isPackaged) return; // a packaged .app already ships the lite models
  const { modelsNeedingBuild } = await import('./prepare-models.js');
  if (!modelsNeedingBuild(PROJECT).length) return;

  await win.loadURL(SPLASH);
  const addLine = (t) => win.webContents.executeJavaScript(`addLine(${JSON.stringify(t)})`).catch(() => {});

  await new Promise((resolve) => {
    const child = utilityProcess.fork(path.join(HERE, 'model-worker.js'), [], {
      execArgv: ['--max-old-space-size=12000'],
      serviceName: 'CAD model optimizer',
    });
    child.on('message', (msg) => {
      if (msg.type === 'log') addLine(msg.text);
      if (msg.type === 'done') resolve();
      if (msg.type === 'error') {
        addLine('⚠ ' + msg.text);
        addLine('Continuing with the original models…');
        setTimeout(resolve, 2500);
      }
    });
    child.on('exit', () => resolve());
  });
}

// ----------------------------------------------------------------------------
//  App lifecycle
// ----------------------------------------------------------------------------
async function createWindow() {
  if (!fs.existsSync(path.join(DIST_DIR, 'index.html'))) {
    dialog.showErrorBox('Simulator not built', 'Run "npm run app" (it builds the simulator first).');
    app.quit();
    return;
  }
  const win = new BrowserWindow({
    width: 1600,
    height: 1000,
    minWidth: 1100,
    minHeight: 700,
    backgroundColor: '#0b0f17',
    title: 'FTC BIOBUZZ Sim',
    webPreferences: { contextIsolation: true, sandbox: true, backgroundThrottling: false },
  });
  // Let the page open Switch-style controllers directly (WebHID) so it can put
  // licensed Pro Controllers into full mode — macOS only passes their buttons otherwise.
  const PAD_VENDORS = [0x057e, 0x0e6f, 0x0f0d, 0x20d6]; // Nintendo, PDP, HORI, PowerA
  const ses = win.webContents.session;
  ses.setPermissionCheckHandler(() => true);
  const notXbox = (name) => !/xbox|xinput/i.test(name || ''); // PDP/HORI/PowerA Xbox pads use the normal gamepad path
  ses.setDevicePermissionHandler((d) => d.deviceType === 'hid' && PAD_VENDORS.includes(d.device?.vendorId) && notXbox(d.device?.name));
  ses.on('select-hid-device', (event, details, callback) => {
    event.preventDefault();
    callback(details.deviceList.find((d) => PAD_VENDORS.includes(d.vendorId) && notXbox(d.name))?.deviceId);
  });

  // Controller diagnostics: the page prints "[pad] …" lines; keep them in a log file.
  const logDir = path.join(app.getPath('logs'));
  const padLog = path.join(logDir, 'controller.log');
  try { fs.mkdirSync(logDir, { recursive: true }); fs.writeFileSync(padLog, `started ${new Date().toISOString()}\n`); } catch {}
  win.webContents.on('console-message', (e, _level, legacyMsg) => {
    const msg = typeof e?.message === 'string' ? e.message : legacyMsg;
    if (typeof msg !== 'string' || !msg.startsWith('[pad]')) return;
    try { if (fs.statSync(padLog).size < 4e6) fs.appendFileSync(padLog, msg + '\n'); } catch {}
  });
  await prepareModelsWithSplash(win);
  const url = await startServer();
  await win.loadURL(url);
}

app.whenReady().then(createWindow);
app.on('window-all-closed', () => app.quit());
