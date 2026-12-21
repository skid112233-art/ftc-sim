// =============================================================================
//  electron/package-mac.js — builds "FTC BIOBUZZ Sim.app" and installs it on THIS Mac
//
//    npm run package:mac
//
//  Builds the app (see package.js), then copies it into /Applications (or
//  ~/Applications if that isn't writable). Re-run after you export new CAD.
// =============================================================================
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { buildApp, APP_NAME } from './package.js';

if (process.platform !== 'darwin') {
  console.error('package:mac installs into /Applications, so it only runs on a Mac. Use `npm run package` instead.');
  process.exit(1);
}
const appDir = await buildApp({ platform: 'darwin', arch: process.arch });
const builtApp = path.join(appDir, `${APP_NAME}.app`);

console.log('⑥ Installing…');
let dest = '/Applications';
try { fs.accessSync(dest, fs.constants.W_OK); } catch {
  dest = path.join(os.homedir(), 'Applications');
  fs.mkdirSync(dest, { recursive: true });
}
const target = path.join(dest, `${APP_NAME}.app`);
fs.rmSync(target, { recursive: true, force: true });
execFileSync('ditto', [builtApp, target], { stdio: 'inherit' }); // ditto preserves the macOS bundle exactly
console.log(`\n✅ Installed: ${target}\n   Open it from Launchpad, Spotlight (⌘ Space → "FTC BIOBUZZ"), or Finder → Applications.`);
