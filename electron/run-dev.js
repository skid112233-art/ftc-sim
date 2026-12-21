// `npm run app` — build the simulator for the desktop app and open it (works on macOS, Windows and Linux).
import path from 'node:path';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { build } from 'vite';
import electron from 'electron';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
process.env.ELECTRON_BUILD = '1';
await build({ root: ROOT, configFile: path.join(ROOT, 'vite.config.js'), logLevel: 'warn' });
spawn(electron, ['.'], { cwd: ROOT, stdio: 'inherit' }).on('exit', (code) => process.exit(code ?? 0));
