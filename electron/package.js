// =============================================================================
//  electron/package.js — builds the desktop app for macOS, Windows or Linux
//
//    npm run package                      → this computer's OS + CPU
//    npm run package -- --platform=win32 --arch=x64
//    npm run package -- --platform=linux --arch=x64
//    npm run package -- --platform=darwin --arch=arm64   (or x64 for Intel Macs)
//
//  The app folder is written to release/<name>-<platform>-<arch>/.
//  (GitHub Actions runs this on all three OSes and zips the results — see
//  .github/workflows/release.yml.)
//
//  1. Makes sure the lightweight "-lite" CAD models are up to date (only if the
//     big source CAD files are present — the repo ships the lite copies)
//  2. Builds the simulator (dist-app/)
//  3. Stages only what the app needs (lite models, depollinator, Draco decoder)
//  4. Packages a native app with Electron (+ ad-hoc signs it on macOS)
// =============================================================================
import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { packager } from '@electron/packager';
import { build } from 'vite';
import { prepareModels } from './prepare-models.js';

export const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
export const APP_NAME = 'FTC BIOBUZZ Sim';
const STAGE = path.join(ROOT, 'app-build');
const OUT = path.join(ROOT, 'release');

/** Build the app for one platform/arch. Returns the path of the packaged app folder. */
export async function buildApp({ platform = process.platform, arch = process.arch } = {}) {
  console.log(`① Preparing lightweight CAD models…`);
  await prepareModels({ root: ROOT });

  console.log('② Building the simulator…');
  process.env.ELECTRON_BUILD = '1';
  await build({ root: ROOT, configFile: path.join(ROOT, 'vite.config.js'), logLevel: 'warn' });

  console.log('③ Staging app resources…');
  fs.rmSync(STAGE, { recursive: true, force: true });
  const models = path.join(STAGE, 'models');
  fs.mkdirSync(models, { recursive: true });
  // every "-lite" model (your robot, the field, the HIVEs, CPU robots) + the depollinator
  const liteModels = fs.readdirSync(path.join(ROOT, 'public/models')).filter((f) => f.endsWith('-lite.glb'));
  if (!liteModels.length) throw new Error('No "-lite" models in public/models — run `npm run models` with the source CAD first.');
  for (const f of [...liteModels, 'depollinator.glb']) {
    const src = path.join(ROOT, 'public/models', f);
    if (fs.existsSync(src)) fs.copyFileSync(src, path.join(models, f));
    else console.warn(`   (skipping missing ${f})`);
  }
  fs.cpSync(path.join(ROOT, 'public/draco'), path.join(STAGE, 'draco'), { recursive: true });
  fs.copyFileSync(path.join(ROOT, 'public/favicon.svg'), path.join(STAGE, 'favicon.svg'));

  console.log(`④ Packaging for ${platform}-${arch}…`);
  const icons = { darwin: 'icon.icns', win32: 'icon.ico', linux: 'icon.png' };
  const icon = path.join(ROOT, 'electron', icons[platform] || '');
  const [appDir] = await packager({
    dir: ROOT,
    name: APP_NAME,
    executableName: platform === 'linux' ? 'ftc-biobuzz-sim' : APP_NAME,
    platform,
    arch,
    out: OUT,
    overwrite: true,
    asar: true,
    appBundleId: 'io.github.ftcsim.biobuzz',
    appCategoryType: 'public.app-category.games',
    icon: icons[platform] && fs.existsSync(icon) ? icon : undefined,
    win32metadata: { CompanyName: 'FTC BIOBUZZ Sim', ProductName: APP_NAME, FileDescription: APP_NAME },
    extraResource: [models, path.join(STAGE, 'draco'), path.join(STAGE, 'favicon.svg')],
    // Only dist-app/ + electron/ + package.json go inside the app (never the source CAD)
    ignore: [/^\/public/, /^\/src/, /^\/release/, /^\/app-build/, /^\/dist($|\/)/, /^\/\.vscode/, /^\/\.github/,
      /^\/index\.html$/, /^\/vite\.config\.js$/, /^\/README\.md$/, /^\/docs/],
    prune: true,
  });

  if (platform === 'darwin' && process.platform === 'darwin') {
    console.log('⑤ Signing (ad-hoc)…');
    // Apple Silicon refuses to run unsigned apps; an ad-hoc signature is enough to run.
    execFileSync('codesign', ['--force', '--deep', '--sign', '-', path.join(appDir, `${APP_NAME}.app`)], { stdio: 'inherit' });
  }
  console.log(`\n✅ Built: ${appDir}`);
  return appDir;
}

// CLI: node electron/package.js [--platform=…] [--arch=…]
if (import.meta.url === pathToFileURL(process.argv[1]).href) {
  const arg = (k) => process.argv.find((a) => a.startsWith(`--${k}=`))?.split('=')[1];
  await buildApp({ platform: arg('platform'), arch: arg('arch') });
}
