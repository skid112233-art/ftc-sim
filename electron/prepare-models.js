// =============================================================================
//  electron/prepare-models.js
//  Shrinks the Onshape exports into fast "-lite" copies the sim can load:
//    public/models/chassis.glb → public/models/chassis-lite.glb
//    public/models/field.glb   → public/models/field-lite.glb
//  Your original files are never changed. A lite copy is rebuilt only when
//  it is missing or older than its original (e.g. after a new CAD export).
//
//  Runs automatically when the Mac app starts. You can also run it by hand:
//    npm run models
// =============================================================================
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { Logger, NodeIO, getBounds } from '@gltf-transform/core';
import { ALL_EXTENSIONS } from '@gltf-transform/extensions';
import { dedup, meshopt, prune, simplify, weld } from '@gltf-transform/functions';
import { MeshoptEncoder, MeshoptSimplifier } from 'meshoptimizer';
import draco3d from 'draco3dgltf';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

// Bump this whenever the pipeline changes so existing lite models get rebuilt.
const PIPELINE_VERSION = 2;

// Tune here if the lite robot looks too blocky (raise ratio / lower mergedErrorM)
// or runs slowly (the opposite).
const TURRET_AXIS = [-0.225, 0.13, 0.010]; // center of the turntable bearing in Sparky_Jr.glb

export const JOBS = [
  {
    name: 'Robot',
    src: 'public/models/Sparky_Jr.glb', // your robot (was chassis.glb)
    out: 'public/models/chassis-lite.glb',
    ratio: 0.04,          // pass 1, per part: keep ~4% of the triangles
    error: 0.012,         //   max error as a fraction of each part's size
    mergedRatio: 0.35,    // pass 2, after merging by color
    mergedErrorM: 0.0012, //   max error in meters (1.2 mm)
    // Sparky Jr is a turret bot: the shooter (housing, flywheels, their motor) sits on a
    // goBILDA turntable bearing centered at TURRET_AXIS (CAD meters, Y up). Those parts go
    // in their own "TURRET" node whose origin is the axis, so the sim can spin it.
    splitNode: (name, b) => {
      const cx = (b.min[0] + b.max[0]) / 2, cz = (b.min[2] + b.max[2]) / 2;
      const onTurret = b.min[1] >= 0.145 && Math.hypot(cx - TURRET_AXIS[0], cz - TURRET_AXIS[2]) < 0.12;
      return onTurret ? 'TURRET' : 'CHASSIS';
    },
    pivots: { TURRET: TURRET_AXIS },
    version: 5,
  },
  {
    name: 'Field',
    src: 'public/models/field.glb',
    out: 'public/models/field-lite.glb',
    ratio: 0.35,
    error: 0.001,
    mergedRatio: 0.2,
    mergedErrorM: 0.0015, // 1.5 mm
    // CAD game pieces → replaced by physics pieces; HIVE baskets → their own model (they tip)
    dropNodes: /am-?5851|am-?5852|pollen|nectar|Cell \((Audience|Scoring)\)/i,
    version: 3,
  },
  {
    // The two HIVE seesaws (both baskets each), split out of the field so the sim can tip them.
    name: 'HIVE baskets',
    src: 'public/models/field.glb',
    out: 'public/models/hive-lite.glb',
    ratio: 0.35,
    error: 0.001,
    mergedRatio: 0.3,
    mergedErrorM: 0.001,
    keepNodes: /Cell \((Audience|Scoring)\)/i,
    splitBy: (ownerName) => (/blue/i.test(ownerName) ? 'HIVE_BLUE' : 'HIVE_RED'),
    version: 3,
  },
];

// Any OTHER .glb you drop into public/models (e.g. "Polaris.glb" for a CPU robot)
// gets its own lite copy too: "Polaris.glb" → "polaris-lite.glb".
// Lighter budget than your robot, because up to three CPU robots are drawn at once.
const RESERVED = /^(chassis|sparky_jr|field|depollinator)\.glb$|-lite\.glb$/i;
export const liteNameFor = (file) =>
  file.replace(/\.glb$/i, '').trim().toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '') + '-lite.glb';

// Per-file overrides for very detailed CPU robots (keeps the frame rate up with 4 robots).
const BOT_OVERRIDES = {
  'BIOBUZZ DT ROBOT.glb': { ratio: 0.04, error: 0.03, mergedRatio: 0.08, mergedErrorM: 0.006, version: 4 },
};

function botJobs(root) {
  const dir = path.join(root, 'public/models');
  let files = [];
  try { files = fs.readdirSync(dir).filter((f) => /\.glb$/i.test(f) && !RESERVED.test(f)); } catch {}
  return files.map((f) => ({
    name: `CPU robot "${f.replace(/\.glb$/i, '')}"`,
    src: `public/models/${f}`,
    out: `public/models/${liteNameFor(f)}`,
    ratio: 0.2,
    error: 0.01,
    mergedRatio: 0.35,
    mergedErrorM: 0.0015,
    ...BOT_OVERRIDES[f],
  }));
}

const allJobs = (root) => [...JOBS, ...botJobs(root)];

const MB = (b) => `${(b / 1048576).toFixed(0)} MB`;

const stampFile = (root) => path.join(root, 'public/models/.lite-version.json');
function readStamp(root) {
  try { return JSON.parse(fs.readFileSync(stampFile(root), 'utf8')); } catch { return {}; }
}

function needsBuild(job, root) {
  const src = path.join(root, job.src);
  const out = path.join(root, job.out);
  if (!fs.existsSync(src)) return false;
  if (!fs.existsSync(out)) return true;
  if (readStamp(root)[job.out] !== (job.version ?? PIPELINE_VERSION)) return true;
  return fs.statSync(out).mtimeMs < fs.statSync(src).mtimeMs;
}

// -----------------------------------------------------------------------------
//  mergeByMaterial — the big speed-up.
//  Onshape exports every CAD face as its own primitive (tens of thousands of
//  draw calls). This bakes every part's world transform into its vertices and
//  merges all triangles that share a material into ONE mesh (≈ 1 draw call per
//  color), then simplifies each merged mesh to a fixed accuracy in meters.
// -----------------------------------------------------------------------------
function mat4MulVec(m, x, y, z, w) {
  return [m[0] * x + m[4] * y + m[8] * z + m[12] * w, m[1] * x + m[5] * y + m[9] * z + m[13] * w, m[2] * x + m[6] * y + m[10] * z + m[14] * w];
}

function normalMatrix(m) { // inverse-transpose of the upper 3x3 (column-major)
  const a = m[0], b = m[1], c = m[2], d = m[4], e = m[5], f = m[6], g = m[8], h = m[9], i = m[10];
  const A = e * i - f * h, B = -(d * i - f * g), C = d * h - e * g;
  const det = a * A + b * B + c * C || 1;
  // rows of the inverse-transpose
  return [
    A / det, B / det, C / det,
    -(b * i - c * h) / det, (a * i - c * g) / det, -(a * h - b * g) / det,
    (b * f - c * e) / det, -(a * f - c * d) / det, (a * e - b * d) / det,
  ];
}

function mergeByMaterial(doc, { dropNodes, keepNodes, splitBy, splitNode, pivots = {}, mergedRatio, mergedErrorM, log }) {
  const root = doc.getRoot();
  const scene = root.getDefaultScene() || root.listScenes()[0];

  // nodes under a dropped ancestor are skipped
  const dropped = new Set();
  if (dropNodes) {
    scene.traverse((n) => {
      if (dropped.has(n) || dropNodes.test(n.getName())) n.traverse((c) => dropped.add(c));
    });
  }

  // keepNodes: only nodes under a matching ancestor (remember which one, for splitBy)
  const owner = new Map();
  if (keepNodes) {
    scene.traverse((n) => {
      if (!owner.has(n) && keepNodes.test(n.getName())) n.traverse((c) => owner.set(c, n.getName()));
    });
  }

  // splitNode: decide per top-level part (the assembly's direct children) from its name
  // and world bounds, e.g. which parts ride on a turret.
  const partSplit = new Map();
  if (splitNode) {
    let tops = scene.listChildren();
    if (tops.length === 1 && tops[0].listChildren().length) tops = tops[0].listChildren(); // one assembly root
    const counts = {};
    for (const top of tops) {
      let b; try { b = getBounds(top); } catch { continue; }
      if (!isFinite(b.min[0])) continue;
      const sp = splitNode(top.getName() || '', b);
      counts[sp] = (counts[sp] || 0) + 1;
      top.traverse((c) => partSplit.set(c, sp));
    }
    log(`   parts per group: ${Object.entries(counts).map(([k, v]) => `${k} ${v}`).join(', ')}`);
  }

  // pass 1: count, so we can allocate typed arrays once
  const groups = new Map(); // split|material → { split, mat, verts, tris, parts: [] }
  scene.traverse((node) => {
    const mesh = node.getMesh();
    if (!mesh || dropped.has(node)) return;
    if (keepNodes && !owner.has(node)) return;
    const split = splitNode ? (partSplit.get(node) || 'CHASSIS') : splitBy ? splitBy(owner.get(node) || '') : 'merged';
    const world = node.getWorldMatrix();
    for (const prim of mesh.listPrimitives()) {
      if (prim.getMode() !== 4) continue; // triangles only
      const pos = prim.getAttribute('POSITION');
      if (!pos) continue;
      const mat = prim.getMaterial();
      const key = splitBy || splitNode ? `${split}|${root.listMaterials().indexOf(mat)}` : mat; // one mesh per color (per split)
      if (!groups.has(key)) groups.set(key, { split, mat, verts: 0, tris: 0, parts: [] });
      const g = groups.get(key);
      const idx = prim.getIndices();
      g.parts.push({ prim, world });
      g.verts += pos.getCount();
      g.tris += (idx ? idx.getCount() : pos.getCount()) / 3;
    }
  });

  // pass 2: fill merged buffers, simplify, build one primitive per material
  const buffer = root.listBuffers()[0] || doc.createBuffer();
  const meshes = new Map(); // split → mesh
  let inTris = 0, outTris = 0;
  const el = [];
  for (const g of groups.values()) {
    const mat = g.mat;
    if (!meshes.has(g.split)) meshes.set(g.split, doc.createMesh(g.split));
    const newMesh = meshes.get(g.split);
    const P = new Float32Array(g.verts * 3);
    const N = new Float32Array(g.verts * 3);
    const I = new Uint32Array(g.tris * 3);
    let v = 0, t = 0;
    for (const { prim, world } of g.parts) {
      const pos = prim.getAttribute('POSITION');
      const nrm = prim.getAttribute('NORMAL');
      const idx = prim.getIndices();
      const nm = normalMatrix(world);
      const base = v;
      for (let k = 0; k < pos.getCount(); k++, v++) {
        pos.getElement(k, el);
        const [x, y, z] = mat4MulVec(world, el[0], el[1], el[2], 1);
        const pv = pivots[g.split] || [0, 0, 0]; // a pivoting group is stored relative to its pivot
        P[v * 3] = x - pv[0]; P[v * 3 + 1] = y - pv[1]; P[v * 3 + 2] = z - pv[2];
        if (nrm) {
          nrm.getElement(k, el);
          let nx = nm[0] * el[0] + nm[1] * el[1] + nm[2] * el[2];
          let ny = nm[3] * el[0] + nm[4] * el[1] + nm[5] * el[2];
          let nz = nm[6] * el[0] + nm[7] * el[1] + nm[8] * el[2];
          const len = Math.hypot(nx, ny, nz) || 1;
          N[v * 3] = nx / len; N[v * 3 + 1] = ny / len; N[v * 3 + 2] = nz / len;
        } else {
          N[v * 3 + 1] = 1;
        }
      }
      if (idx) for (let k = 0; k < idx.getCount(); k++) I[t++] = base + idx.getScalar(k);
      else for (let k = 0; k < pos.getCount(); k++) I[t++] = base + k;
    }
    inTris += t / 3;

    // simplify the merged mesh to an absolute accuracy (meters)
    const target = Math.max(3, Math.floor((t * mergedRatio) / 3) * 3);
    const [simp] = MeshoptSimplifier.simplify(I.subarray(0, t), P, 3, target, mergedErrorM, ['ErrorAbsolute']);
    // compact: keep only the vertices still used
    const remap = new Int32Array(v).fill(-1);
    let nv = 0;
    for (const i of simp) if (remap[i] < 0) remap[i] = nv++;
    const P2 = new Float32Array(nv * 3), N2 = new Float32Array(nv * 3), I2 = new Uint32Array(simp.length);
    for (let i = 0; i < v; i++) {
      const r = remap[i];
      if (r < 0) continue;
      P2.set(P.subarray(i * 3, i * 3 + 3), r * 3);
      N2.set(N.subarray(i * 3, i * 3 + 3), r * 3);
    }
    for (let k = 0; k < simp.length; k++) I2[k] = remap[simp[k]];
    outTris += simp.length / 3;

    const prim = doc.createPrimitive()
      .setAttribute('POSITION', doc.createAccessor().setType('VEC3').setArray(P2).setBuffer(buffer))
      .setAttribute('NORMAL', doc.createAccessor().setType('VEC3').setArray(N2).setBuffer(buffer))
      .setIndices(doc.createAccessor().setType('SCALAR').setArray(I2).setBuffer(buffer))
      .setMaterial(mat);
    newMesh.addPrimitive(prim);
  }

  // replace the whole scene with one node per split holding the merged mesh
  for (const child of scene.listChildren()) child.dispose();
  for (const [name, mesh] of meshes) scene.addChild(doc.createNode(name).setMesh(mesh).setTranslation(pivots[name] || [0, 0, 0]));
  log(`   merged into ${groups.size} draw calls · ${Math.round(inTris / 1000)}k → ${Math.round(outTris / 1000)}k triangles`);
}

export function modelsNeedingBuild(root = ROOT) {
  return allJobs(root).filter((j) => needsBuild(j, root));
}

/** Optimize every model that needs it. log(text) receives progress lines. */
export async function prepareModels({ root = ROOT, log = console.log, force = false } = {}) {
  const jobs = force ? allJobs(root).filter((j) => fs.existsSync(path.join(root, j.src))) : modelsNeedingBuild(root);
  if (!jobs.length) {
    log('Models are up to date.');
    return;
  }
  await MeshoptEncoder.ready;
  await MeshoptSimplifier.ready;
  const io = new NodeIO()
    .setLogger(new Logger(Logger.Verbosity.WARN))
    .registerExtensions(ALL_EXTENSIONS)
    .registerDependencies({
      'draco3d.decoder': await draco3d.createDecoderModule(),
      'meshopt.encoder': MeshoptEncoder,
    });

  for (const job of jobs) {
    const src = path.join(root, job.src);
    const out = path.join(root, job.out);
    const t0 = Date.now();
    log(`${job.name}: reading ${path.basename(src)} (${MB(fs.statSync(src).size)})…`);
    const doc = await io.read(src);

    // Pass 1: simplify each part (keeps memory low), pass 2: merge by color + simplify again.
    log(`${job.name}: simplifying (this can take a minute or two)…`);
    await doc.transform(
      dedup(),
      weld(),
      simplify({ simplifier: MeshoptSimplifier, ratio: job.ratio, error: job.error }),
    );
    log(`${job.name}: merging parts by color…`);
    mergeByMaterial(doc, { ...job, log });
    await doc.transform(prune());

    // Drop the Onshape Draco compression; the lite file uses Meshopt instead.
    for (const ext of doc.getRoot().listExtensionsUsed()) {
      if (ext.extensionName === 'KHR_draco_mesh_compression') ext.dispose();
    }
    await doc.transform(meshopt({ encoder: MeshoptEncoder, level: 'medium' }));

    // Write to a temp file first so a crash never leaves a broken lite model behind.
    const tmp = `${out}.tmp`;
    fs.writeFileSync(tmp, await io.writeBinary(doc));
    fs.renameSync(tmp, out);
    fs.writeFileSync(stampFile(root), JSON.stringify({ ...readStamp(root), [job.out]: job.version ?? PIPELINE_VERSION }, null, 2));
    const secs = ((Date.now() - t0) / 1000).toFixed(0);
    log(`${job.name}: wrote ${path.basename(out)} (${MB(fs.statSync(out).size)}) in ${secs}s ✓`);
  }
}

// ----- Run directly:  node electron/prepare-models.js [--force] -----
const isMain = process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url);
if (isMain) {
  prepareModels({ force: process.argv.includes('--force') }).catch((err) => {
    console.error(err);
    process.exit(1);
  });
}
