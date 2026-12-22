// =============================================================================
//  src/main.js
//  3D scene, Onshape CAD loaders, animated robot mechanisms, cameras,
//  broadcast HUD and the main game loop for the FTC BIOBUZZ driver simulator.
// =============================================================================
import * as THREE from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { DRACOLoader } from 'three/addons/loaders/DRACOLoader.js';
import { MeshoptDecoder } from 'three/addons/libs/meshopt_decoder.module.js';
import { RoomEnvironment } from 'three/addons/environments/RoomEnvironment.js';
import { CONFIG, DriverInput, mecanumDrive, smoothFactor, scatterShot, cpuAccuracy } from './controls.js';
import { BioBuzzGame, FIELD, HIVE, otherAlliance } from './gameRules.js';
import { CpuSquad } from './cpuBots.js';
import { ROLES, ROLE_LABEL, loadLineupPrefs, saveLineupPrefs, randomLineup, toRoster, describeLineup } from './lineup.js';
import { collideWithField, separateBodies } from './bodies.js';

// Who's on the field (your alliance, partner, opponents) — the LINEUP panel (L) changes it live.
const lineupPrefs = loadLineupPrefs();
let lineup = lineupPrefs.shuffle ? randomLineup() : lineupPrefs.lineup;
let ALLIANCE = lineup.alliance;
let accUi = null; // 🎯 accuracy sliders (set up further down)
const allianceHex = (al) => (al === 'RED' ? 0xd8232a : 0x1f5fd8);
const allianceMats = []; // your robot's alliance-colored parts (recolored when you switch sides)
function allianceMat(roughness) {
  const m = new THREE.MeshStandardMaterial({ color: allianceHex(ALLIANCE), roughness });
  allianceMats.push(m);
  return m;
}
const H = CONFIG.ROBOT_HALF_SIZE;
const DEG = Math.PI / 180;

// =============================================================================
//  Renderer, scene, lights
// =============================================================================
const renderer = new THREE.WebGLRenderer({ antialias: true, powerPreference: 'high-performance' });
renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
renderer.setSize(window.innerWidth, window.innerHeight);
renderer.shadowMap.enabled = true;
renderer.shadowMap.type = THREE.PCFShadowMap;
renderer.toneMapping = THREE.ACESFilmicToneMapping;
document.getElementById('app').appendChild(renderer.domElement);

const scene = new THREE.Scene();
scene.background = new THREE.Color(0x0b0f17);
const pmrem = new THREE.PMREMGenerator(renderer);
scene.environment = pmrem.fromScene(new RoomEnvironment(), 0.04).texture;
scene.environmentIntensity = 0.55;

scene.add(new THREE.HemisphereLight(0xffffff, 0x303844, 0.9));
const sun = new THREE.DirectionalLight(0xffffff, 2.2);
sun.position.set(2.5, 6, 3);
sun.castShadow = true;
sun.shadow.mapSize.set(2048, 2048);
Object.assign(sun.shadow.camera, { left: -3.5, right: 3.5, top: 3.5, bottom: -3.5, near: 0.5, far: 15 });
sun.shadow.bias = -0.0004;
sun.shadow.normalBias = 0.02;
scene.add(sun);

const camera = new THREE.PerspectiveCamera(55, window.innerWidth / window.innerHeight, 0.02, 80);
window.addEventListener('resize', () => {
  camera.aspect = window.innerWidth / window.innerHeight;
  camera.updateProjectionMatrix();
  renderer.setSize(window.innerWidth, window.innerHeight);
});

// Arena floor around the field
const arena = new THREE.Mesh(new THREE.PlaneGeometry(16, 16), new THREE.MeshStandardMaterial({ color: 0x161b24, roughness: 1 }));
arena.rotation.x = -Math.PI / 2;
arena.position.y = -0.02;
arena.receiveShadow = true;
scene.add(arena);

// =============================================================================
//  Fallback primitives (shown until / unless the CAD loads)
// =============================================================================
function enableShadows(root) {
  root.traverse((o) => {
    if (o.isMesh) { o.castShadow = true; o.receiveShadow = true; }
  });
}

function buildFallbackField() {
  const g = new THREE.Group();
  g.name = 'fallback-field';
  const S = FIELD.HALF * 2;
  const tiles = new THREE.Mesh(new THREE.BoxGeometry(S, 0.015, S), new THREE.MeshStandardMaterial({ color: 0x3b3f47, roughness: 0.95 }));
  tiles.position.y = -0.0075;
  g.add(tiles);
  const grid = new THREE.GridHelper(S, 6, 0x24272d, 0x24272d);
  grid.position.y = 0.001;
  g.add(grid);

  const wallMat = new THREE.MeshStandardMaterial({ color: 0xc8d0d8, transparent: true, opacity: 0.45, roughness: 0.2 });
  for (const [x, z, w, d] of [[0, FIELD.HALF + 0.015, S + 0.06, 0.03], [0, -FIELD.HALF - 0.015, S + 0.06, 0.03], [FIELD.HALF + 0.015, 0, 0.03, S], [-FIELD.HALF - 0.015, 0, 0.03, S]]) {
    const wall = new THREE.Mesh(new THREE.BoxGeometry(w, FIELD.WALL_HEIGHT, d), wallMat);
    wall.position.set(x, FIELD.WALL_HEIGHT / 2, z);
    g.add(wall);
  }
  for (const [al, sx] of [['RED', -1], ['BLUE', 1]]) {
    const stripe = new THREE.Mesh(new THREE.BoxGeometry(0.035, 0.05, S), new THREE.MeshStandardMaterial({ color: al === 'RED' ? 0xd8232a : 0x1f5fd8 }));
    stripe.position.set(sx * (FIELD.HALF + 0.02), FIELD.WALL_HEIGHT - 0.025, 0);
    g.add(stripe);
    const tray = new THREE.Mesh(new THREE.BoxGeometry(0.26, 0.06, 0.4), new THREE.MeshStandardMaterial({ color: 0x555a62 }));
    tray.position.set(sx * 1.95, 0.02, 0);
    g.add(tray);
  }
  const F = FIELD.FRAME;
  const frame = new THREE.Mesh(new THREE.BoxGeometry(F.maxX - F.minX, F.maxY, F.maxZ - F.minZ), new THREE.MeshStandardMaterial({ color: 0x2b2f36, metalness: 0.4, roughness: 0.5 }));
  frame.position.y = F.maxY / 2;
  g.add(frame);
  for (const [al, sx] of [['RED', -1], ['BLUE', 1]]) {
    const [x0, x1] = FIELD.HIVE_BOX_X;
    const hive = new THREE.Mesh(
      new THREE.BoxGeometry(x1 - x0, FIELD.HIVE_SOLID_TOP - F.maxY, FIELD.HIVE_BOX_Z[1] - FIELD.HIVE_BOX_Z[0]),
      new THREE.MeshStandardMaterial({ color: al === 'RED' ? 0xa01c22 : 0x1a4aa8, roughness: 0.4 }),
    );
    hive.position.set(sx * (x0 + x1) / 2, (F.maxY + FIELD.HIVE_SOLID_TOP) / 2, 0);
    g.add(hive);
  }
  const flowerMat = new THREE.MeshStandardMaterial({ color: 0x55c46a, transparent: true, opacity: 0.45, roughness: 0.3 });
  const ringMat = new THREE.MeshStandardMaterial({ color: 0xf2e6c4, roughness: 0.5 });
  const tubeH = FIELD.FLOWER_TOP - FIELD.FLOWER_MIDDLE_RING;
  for (const f of FIELD.FLOWERS) {
    // scoring tube between the middle ring and the top ring
    const tube = new THREE.Mesh(new THREE.CylinderGeometry(FIELD.FLOWER_RADIUS, FIELD.FLOWER_RADIUS, tubeH, 24, 1, true), flowerMat);
    tube.position.set(f.x, FIELD.FLOWER_MIDDLE_RING + tubeH / 2, f.z);
    g.add(tube);
    for (const y of [FIELD.FLOWER_MIDDLE_RING, FIELD.FLOWER_TOP]) {
      const ring = new THREE.Mesh(new THREE.TorusGeometry(FIELD.FLOWER_RADIUS - 0.005, 0.008, 8, 28), ringMat);
      ring.rotation.x = Math.PI / 2;
      ring.position.set(f.x, y, f.z);
      g.add(ring);
    }
    // three posts across the open 3.55" bottom gap
    for (let k = 0; k < 3; k++) {
      const a = (k / 3) * Math.PI * 2;
      const post = new THREE.Mesh(new THREE.CylinderGeometry(0.008, 0.008, FIELD.FLOWER_MIDDLE_RING, 8), ringMat);
      post.position.set(f.x + Math.cos(a) * FIELD.FLOWER_RADIUS, FIELD.FLOWER_MIDDLE_RING / 2, f.z + Math.sin(a) * FIELD.FLOWER_RADIUS);
      g.add(post);
    }
  }
  enableShadows(g);
  return g;
}

function buildFallbackRobot() {
  const g = new THREE.Group();
  g.name = 'fallback-robot';
  const body = new THREE.Mesh(new THREE.BoxGeometry(2 * H - 0.06, 0.08, 2 * H - 0.06), new THREE.MeshStandardMaterial({ color: 0x30343c, metalness: 0.5, roughness: 0.5 }));
  body.position.y = 0.07;
  g.add(body);
  const bumperMat = allianceMat(0.7);
  for (const [x, z, w, d] of [[0, H - 0.03, 2 * H, 0.06], [0, -H + 0.03, 2 * H, 0.06], [-H + 0.03, 0, 0.06, 2 * H - 0.12]]) {
    const b = new THREE.Mesh(new THREE.BoxGeometry(w, 0.1, d), bumperMat);
    b.position.set(x, 0.07, z);
    g.add(b);
  }
  const wheelMat = new THREE.MeshStandardMaterial({ color: 0x111111, roughness: 0.9 });
  for (const sx of [-1, 1]) for (const sz of [-1, 1]) {
    const w = new THREE.Mesh(new THREE.CylinderGeometry(0.048, 0.048, 0.04, 20), wheelMat);
    w.rotation.x = Math.PI / 2;
    w.position.set(sx * (H - 0.09), 0.048, sz * (H - 0.1));
    g.add(w);
  }
  // front arrow so you can tell which way is forward
  const arrow = new THREE.Mesh(new THREE.ConeGeometry(0.04, 0.09, 3), new THREE.MeshStandardMaterial({ color: 0xffffff }));
  arrow.rotation.z = -Math.PI / 2;
  arrow.position.set(H - 0.08, 0.13, 0);
  g.add(arrow);
  enableShadows(g);
  return g;
}

const fallbackField = buildFallbackField();
scene.add(fallbackField);

// Zone overlays (Z key toggles) — LOADING ZONE (park) and GARDEN rectangles
const zonesGroup = new THREE.Group();
for (const al of ['RED', 'BLUE']) {
  const color = al === 'RED' ? 0xff3b3b : 0x3b7bff;
  for (const [name, opacity] of [['loading', 0.18], ['garden', 0.3]]) {
    const r = FIELD.ZONES[al][name];
    const w = r.maxX - r.minX, d = r.maxZ - r.minZ;
    const plane = new THREE.Mesh(new THREE.PlaneGeometry(w, d), new THREE.MeshBasicMaterial({ color, transparent: true, opacity, depthWrite: false }));
    plane.rotation.x = -Math.PI / 2;
    plane.position.set((r.minX + r.maxX) / 2, 0.004, (r.minZ + r.maxZ) / 2);
    const edge = new THREE.LineSegments(new THREE.EdgesGeometry(new THREE.BoxGeometry(w, 0.001, d)), new THREE.LineBasicMaterial({ color }));
    edge.position.copy(plane.position);
    zonesGroup.add(plane, edge);
  }
}
scene.add(zonesGroup);

// Shooting range (CONFIG.TURRET.RANGE_FRACTION). From your driver station the two HIVEs look
// like an "=" sign: yours is the near bar, the other alliance's the far bar. Shots only go in
// while your robot is in the band from the near edge of your HIVE to RANGE_FRACTION of the way
// to the far edge of the other HIVE, on the side your basket's opening faces.
function shotRange(al) {
  const fwd = al === 'RED' ? 1 : -1;            // driver-station "up the field" along x
  const near = -FIELD.HIVE_BOX_X[1], far = FIELD.HIVE_BOX_X[1];
  const lo = near, hi = near + (far - near) * CONFIG.TURRET.RANGE_FRACTION; // in "up the field" metres
  const aim = game.hiveAim(al);
  return { fwd, lo, hi, side: Math.sign(aim.dirZ) || 1 };
}
const inShotRange = (al, x, z) => {
  if (!(CONFIG.TURRET.RANGE_FRACTION > 0)) return true;
  const r = shotRange(al), u = x * r.fwd;
  return u >= r.lo && u <= r.hi && z * r.side > FIELD.FRAME.maxZ;
};
// the band on the floor (Z toggles it with the other zones); follows your alliance / opening side
const rangeZone = new THREE.Group();
{
  const mat = new THREE.MeshBasicMaterial({ color: 0xffd84a, transparent: true, opacity: 0.16, depthWrite: false });
  const plane = new THREE.Mesh(new THREE.PlaneGeometry(1, 1), mat);
  plane.rotation.x = -Math.PI / 2;
  const edge = new THREE.LineSegments(new THREE.EdgesGeometry(new THREE.BoxGeometry(1, 0.001, 1)), new THREE.LineBasicMaterial({ color: 0xffd84a }));
  rangeZone.add(plane, edge);
  zonesGroup.add(rangeZone);
}
let rangeZoneKey = '';
function updateRangeZone() {
  rangeZone.visible = CONFIG.TURRET.ENABLED && CONFIG.TURRET.AUTO_ARC && CONFIG.TURRET.RANGE_FRACTION > 0;
  if (!rangeZone.visible) return;
  const r = shotRange(ALLIANCE), key = `${ALLIANCE}${r.side}${r.hi}`;
  if (key === rangeZoneKey) return;
  rangeZoneKey = key;
  const x0 = Math.min(r.lo * r.fwd, r.hi * r.fwd), x1 = Math.max(r.lo * r.fwd, r.hi * r.fwd);
  const z0 = r.side > 0 ? FIELD.FRAME.maxZ : -FIELD.HALF, z1 = r.side > 0 ? FIELD.HALF : FIELD.FRAME.minZ;
  rangeZone.position.set((x0 + x1) / 2, 0.006, (z0 + z1) / 2);
  rangeZone.scale.set(x1 - x0, 1, z1 - z0);
}

// =============================================================================
//  CPU referee figure: stands at the audience-side wall, watches the play and
//  raises a flag (fouls: the offending alliance's color) or a card (yellow/red).
// =============================================================================
const referee = (() => {
  const g = new THREE.Group();
  g.name = 'cpu-referee';
  g.position.set(0, 0, FIELD.HALF + 0.6);
  const dark = new THREE.MeshStandardMaterial({ color: 0x1b1d22, roughness: 0.8 });
  const skin = new THREE.MeshStandardMaterial({ color: 0xd9a77e, roughness: 0.7 });
  // black & white striped shirt
  const c = document.createElement('canvas'); c.width = 64; c.height = 8;
  const cx = c.getContext('2d');
  for (let i = 0; i < 8; i++) { cx.fillStyle = i % 2 ? '#111' : '#f4f4f4'; cx.fillRect(i * 8, 0, 8, 8); }
  const stripes = new THREE.CanvasTexture(c); stripes.colorSpace = THREE.SRGBColorSpace;
  const shirt = new THREE.MeshStandardMaterial({ map: stripes, roughness: 0.8 });
  const add = (geo, mat, x, y, z, parent = g) => { const m = new THREE.Mesh(geo, mat); m.position.set(x, y, z); m.castShadow = true; parent.add(m); return m; };
  for (const sx of [-1, 1]) add(new THREE.BoxGeometry(0.12, 0.85, 0.14), dark, sx * 0.08, 0.425, 0);       // legs
  add(new THREE.BoxGeometry(0.38, 0.6, 0.2), shirt, 0, 1.15, 0);                                            // torso
  add(new THREE.SphereGeometry(0.11, 20, 14), skin, 0, 1.6, 0);                                             // head
  add(new THREE.CylinderGeometry(0.115, 0.115, 0.05, 20), dark, 0, 1.7, 0);                                 // cap
  add(new THREE.BoxGeometry(0.1, 0.02, 0.12), dark, 0, 1.68, -0.1);                                          // cap brim
  const arm = (sx) => {
    const pivot = new THREE.Group(); pivot.position.set(sx * 0.24, 1.4, 0); g.add(pivot);
    add(new THREE.BoxGeometry(0.09, 0.6, 0.1), shirt, 0, -0.3, 0, pivot);
    add(new THREE.SphereGeometry(0.05, 12, 8), skin, 0, -0.62, 0, pivot);
    return pivot;
  };
  const right = arm(1), left = arm(-1);
  // flag on the right hand, card in the left
  const flagMat = new THREE.MeshStandardMaterial({ color: 0xffd400, roughness: 0.6, side: THREE.DoubleSide });
  const pole = add(new THREE.CylinderGeometry(0.008, 0.008, 0.5, 8), dark, 0, -0.62, 0, right);
  pole.rotation.x = Math.PI / 2; pole.position.z = -0.2;
  const flag = add(new THREE.PlaneGeometry(0.3, 0.2), flagMat, 0, -0.52, -0.3, right);
  flag.rotation.y = Math.PI / 2;
  const cardMat = new THREE.MeshStandardMaterial({ color: 0xffd400, roughness: 0.4, side: THREE.DoubleSide });
  const card = add(new THREE.PlaneGeometry(0.09, 0.13), cardMat, 0, -0.72, -0.02, left);
  card.visible = false;
  // name tag
  const tc = document.createElement('canvas'); tc.width = 256; tc.height = 64;
  const tg = tc.getContext('2d');
  tg.fillStyle = 'rgba(20,20,24,0.85)'; tg.beginPath(); tg.roundRect(4, 8, 248, 48, 14); tg.fill();
  tg.fillStyle = '#fff'; tg.font = 'bold 28px system-ui, sans-serif'; tg.textAlign = 'center'; tg.textBaseline = 'middle';
  tg.fillText('🧑‍⚖️ CPU REF', 128, 33);
  const tex = new THREE.CanvasTexture(tc); tex.colorSpace = THREE.SRGBColorSpace;
  const tag = new THREE.Sprite(new THREE.SpriteMaterial({ map: tex, depthTest: false, transparent: true }));
  tag.scale.set(0.5, 0.125, 1); tag.position.y = 1.95; tag.renderOrder = 10; g.add(tag);
  scene.add(g);

  let flagT = 0, cardT = 0, warnT = 0, t = 0;
  return {
    group: g,
    call({ kind, alliance }) {
      if (kind === 'FOUL') { flagMat.color.setHex(alliance === 'RED' ? 0xe0262d : 0x2a6af0); flagT = 2.5; }
      else if (kind === 'WARNING') { warnT = 1.6; } // verbal warning: just points at the robot, no flag
      else { cardMat.color.setHex(kind === 'RED' ? 0xd00000 : 0xffd400); cardT = 3.5; }
    },
    /** Stand outside the far-right corner of the field as seen from your driver station. */
    place(viewSide) {
      const sx = viewSide === 'LEFT' ? 1 : -1;
      g.position.set(sx * (FIELD.HALF + 0.35), 0, sx * (FIELD.HALF + 0.35));
      g.scale.setScalar(0.55);
    },
    update(dt, watchX, watchZ, on) {
      t += dt;
      flagT = Math.max(0, flagT - dt); cardT = Math.max(0, cardT - dt); warnT = Math.max(0, warnT - dt);
      const k = 1 - Math.exp(-dt / 0.12);
      right.rotation.z += ((flagT > 0 ? 2.7 : warnT > 0 ? 1.5 : 0.12) - right.rotation.z) * k;
      left.rotation.z += ((cardT > 0 ? -2.9 : -0.12) - left.rotation.z) * k;
      flag.rotation.x = flagT > 0 ? Math.sin(t * 14) * 0.35 : 0;
      card.visible = cardT > 0;
      // turn to watch the play (within reason), hands on hips when the CPU ref is off
      const face = (x, z) => Math.atan2(x - g.position.x, z - g.position.z) - Math.PI; // the figure faces -Z
      const wrapA = (a) => Math.atan2(Math.sin(a), Math.cos(a));
      const base = face(0, 0);                                  // looking at the middle of the field
      const off = Math.max(-1.0, Math.min(1.0, wrapA(face(watchX, watchZ) - base)));
      g.rotation.y += wrapA(base + off - g.rotation.y) * k * 0.5;
      tag.material.opacity = on ? 1 : 0.35;
    },
  };
})();

// =============================================================================
//  Robot: robotGroup (pose) → chassisPivot (CAD alignment) + mechanisms
//  Robot local frame: +X = FRONT, +Y = up, +Z = robot's right side.
// =============================================================================
const robotGroup = new THREE.Group();
robotGroup.name = 'robotGroup';
scene.add(robotGroup);

const chassisPivot = new THREE.Group();
robotGroup.add(chassisPivot);
let chassisModel = null;
let turretNode = null; // the CAD turret (housing + flywheels), origin on the turntable axis
const fallbackRobot = buildFallbackRobot();
robotGroup.add(fallbackRobot);

function applyChassisTransform() {
  chassisPivot.rotation.set(0, CONFIG.ROBOT_ROTATION_Y_OFFSET, 0);
  chassisPivot.scale.setScalar(CONFIG.ROBOT_SCALE);
  chassisPivot.position.set(0, 0, 0);
  if (chassisModel && CONFIG.ROBOT_AUTO_CENTER) {
    // measure the CAD in robot-local space (temporarily zero the robot pose)
    const saved = { p: robotGroup.position.clone(), q: robotGroup.quaternion.clone() };
    robotGroup.position.set(0, 0, 0);
    robotGroup.quaternion.identity();
    robotGroup.updateMatrixWorld(true);
    const box = new THREE.Box3().setFromObject(chassisModel, true); // precise: exact vertices, chassis only
    robotGroup.position.copy(saved.p);
    robotGroup.quaternion.copy(saved.q);
    if (!box.isEmpty()) {
      const c = box.getCenter(new THREE.Vector3());
      chassisPivot.position.set(-c.x, -box.min.y, -c.z);
      const size = box.getSize(new THREE.Vector3());
      console.log(`[CAD] Robot size (m): length X ${size.x.toFixed(3)}, height ${size.y.toFixed(3)}, width Z ${size.z.toFixed(3)}`);
    }
  }
  chassisPivot.position.y += CONFIG.ROBOT_Y_OFFSET;
}

// ---------------------------- Mechanism overlays -----------------------------
// To use separately exported CAD for a mechanism later, load it and add it
// to the matching group, e.g.:
//   loader.load('/models/intake.glb',   g => mech.rollerSpin.add(g.scene));
//   loader.load('/models/slide.glb',    g => mech.carriage.add(g.scene));
//   loader.load('/models/launcher.glb', g => mech.wrist.add(g.scene));
// (and hide the primitive meshes you are replacing).
function buildMechanisms() {
  const root = new THREE.Group();
  root.name = 'mechanisms';
  const alu = new THREE.MeshStandardMaterial({ color: 0xbfc6ce, metalness: 0.85, roughness: 0.35 });
  const dark = new THREE.MeshStandardMaterial({ color: 0x23272f, metalness: 0.3, roughness: 0.6 });
  const rubber = new THREE.MeshStandardMaterial({ color: 0x2fa84f, roughness: 0.8 });
  const accent = allianceMat(0.5);

  // ---- Front roller intake ----
  const intake = new THREE.Group();
  intake.position.set(H + 0.02, 0.05, 0);
  const rollerLen = 2 * H - 0.05;
  const rollerSpin = new THREE.Group();
  const roller = new THREE.Mesh(new THREE.CylinderGeometry(0.018, 0.018, rollerLen, 16), dark);
  roller.rotation.x = Math.PI / 2;
  rollerSpin.add(roller);
  for (let k = 0; k < 6; k++) {
    const a = (k / 6) * Math.PI * 2;
    const flap = new THREE.Mesh(new THREE.BoxGeometry(0.035, 0.004, rollerLen - 0.02), rubber);
    flap.position.set(Math.cos(a) * 0.03, Math.sin(a) * 0.03, 0);
    flap.rotation.z = a;
    rollerSpin.add(flap);
  }
  intake.add(rollerSpin);
  for (const sz of [-1, 1]) {
    const plate = new THREE.Mesh(new THREE.BoxGeometry(0.09, 0.07, 0.006), alu);
    plate.position.set(-0.03, 0.005, sz * (rollerLen / 2 + 0.005));
    intake.add(plate);
  }
  root.add(intake);

  // ---- Cascade linear slide (3 stages) ----
  const slide = new THREE.Group();
  slide.position.set(0.0, 0, 0);
  const RAIL_LEN = 0.34;
  const stages = [];
  for (let k = 0; k < 3; k++) {
    const stage = new THREE.Group();
    for (const sz of [-1, 1]) {
      const rail = new THREE.Mesh(new THREE.BoxGeometry(0.022, RAIL_LEN, 0.022), k === 0 ? dark : alu);
      rail.position.set(-0.05 + k * 0.026, RAIL_LEN / 2, sz * (0.105 - k * 0.004));
      stage.add(rail);
    }
    stage.position.y = 0.04;
    slide.add(stage);
    stages.push(stage);
  }
  const carriage = new THREE.Group();
  const plate = new THREE.Mesh(new THREE.BoxGeometry(0.03, 0.06, 0.23), accent);
  plate.position.set(0.035, 0, 0);
  carriage.add(plate);
  slide.add(carriage);

  // ---- Pivoting launcher / wrist (on the carriage) ----
  const wrist = new THREE.Group();
  wrist.position.set(0.05, 0.03, 0);
  const body = new THREE.Mesh(new THREE.BoxGeometry(0.3, 0.035, 0.12), alu);
  body.position.set(0.15, -0.01, 0);
  wrist.add(body);
  const flySpin = new THREE.Group();
  flySpin.position.set(0.23, 0.045, 0);
  const fly = new THREE.Mesh(new THREE.CylinderGeometry(0.04, 0.04, 0.1, 24), dark);
  fly.rotation.x = Math.PI / 2;
  flySpin.add(fly);
  const flyMark = new THREE.Mesh(new THREE.BoxGeometry(0.012, 0.081, 0.101), accent);
  flySpin.add(flyMark);
  wrist.add(flySpin);
  carriage.add(wrist);
  // Turret: the slide + launcher spin about the turntable axis (robot-local x, z).
  const turret = new THREE.Group();
  turret.name = 'turret';
  turret.add(slide);
  root.add(turret);
  // the real exit point on Sparky Jr's turret (used when the turret is on)
  const turretTip = new THREE.Object3D();
  turretTip.position.set(CONFIG.TURRET.TIP.FORWARD_M, CONFIG.TURRET.TIP.HEIGHT_M, 0);
  turret.add(turretTip);

  // ---- Hopper (4-piece bin) ----
  const hopper = new THREE.Mesh(
    new THREE.BoxGeometry(0.2, 0.13, 0.23),
    new THREE.MeshStandardMaterial({ color: 0x99ccff, transparent: true, opacity: 0.16, depthWrite: false }),
  );
  hopper.position.set(-0.12, 0.33, 0);
  const hopperEdges = new THREE.LineSegments(new THREE.EdgesGeometry(hopper.geometry), new THREE.LineBasicMaterial({ color: 0x9fb7d0 }));
  hopper.add(hopperEdges);
  root.add(hopper);

  enableShadows(root);
  hopper.castShadow = false;

  const slots = [
    [-0.17, 0.31, -0.055], [-0.17, 0.31, 0.055], [-0.075, 0.31, -0.055], [-0.075, 0.31, 0.055], [-0.12, 0.4, 0],
  ].map((a) => new THREE.Vector3(...a));

  const TIP = new THREE.Vector3(0.31, 0.0, 0);
  const state = { pitch: CONFIG.LAUNCH_PITCH_DEG * DEG, kick: 0 };

  // Stand-in parts. Hidden once the robot CAD loads (it has its own intake, slide and
  // shooter); the groups stay, so the launch point and aim are unchanged.
  const standIns = [intake, ...stages, plate, body, flySpin, hopper];

  return {
    root, rollerSpin, carriage, wrist, slots, turret,
    /** Put the turret axis at robot-local (x, z) and point it yaw radians from straight ahead (CCW +). */
    setTurret(x, z, yaw) { turret.position.set(x, 0, z); turret.rotation.y = yaw; },
    showStandIns(on) { for (const m of standIns) m.visible = on; },
    update(dt, { slideH, pitchTarget, intakeDir, flywheel }) {
      stages.forEach((s, k) => (s.position.y = 0.04 + (k * slideH) / 2));
      carriage.position.y = 0.32 + slideH;
      state.pitch += (pitchTarget - state.pitch) * smoothFactor(dt, 0.07);
      state.kick = Math.max(0, state.kick - dt * 6);
      // Recoil is visual only (the launcher body slides back). It must NOT tilt the wrist:
      // holding R fires every 0.1 s, and a tilted wrist sent shots 2-4 high.
      wrist.rotation.z = state.pitch;
      body.position.x = 0.15 - state.kick * 0.02;
      rollerSpin.rotation.z -= intakeDir * 30 * dt;
      flySpin.rotation.z -= flywheel * dt;
    },
    kick() { state.kick = 1; },
    tipWorld(out = new THREE.Vector3()) {
      if (CONFIG.TURRET.ENABLED) return turretTip.getWorldPosition(out);
      return wrist.localToWorld(out.copy(TIP));
    },
    dirWorld(out = new THREE.Vector3()) {
      const q = wrist.getWorldQuaternion(new THREE.Quaternion());
      return out.set(1, 0, 0).applyQuaternion(q).normalize();
    },
  };
}
const mech = buildMechanisms();
robotGroup.add(mech.root);

// Trajectory preview (shows where a launch would go)
const TRAJ_N = 48;
const trajGeo = new THREE.BufferGeometry();
trajGeo.setAttribute('position', new THREE.BufferAttribute(new Float32Array(TRAJ_N * 3), 3));
const trajLine = new THREE.Line(trajGeo, new THREE.LineDashedMaterial({ color: 0xfff27a, dashSize: 0.04, gapSize: 0.03, transparent: true, opacity: 0.85 }));
trajLine.frustumCulled = false;
scene.add(trajLine);

// =============================================================================
//  CAD loading (GLTF + Draco + Meshopt)
// =============================================================================
const dracoLoader = new DRACOLoader().setDecoderPath('/draco/');
const gltfLoader = new GLTFLoader().setDRACOLoader(dracoLoader).setMeshoptDecoder(MeshoptDecoder);

const loadingEl = document.getElementById('loading');
const loadRows = { field: document.getElementById('loadField'), robot: document.getElementById('loadRobot') };
const loadDone = { field: false, robot: false };
function setLoad(which, html, done = false) {
  loadRows[which].innerHTML = html;
  if (done) loadDone[which] = true;
  if (loadDone.field && loadDone.robot) setTimeout(() => loadingEl.classList.add('hidden'), 2500);
}

async function probe(url) {
  try {
    const r = await fetch(url, { method: 'HEAD' });
    const type = r.headers.get('content-type') || '';
    if (!r.ok || type.includes('text/html')) return null;
    return { size: Number(r.headers.get('content-length')) || 0 };
  } catch {
    return null;
  }
}

const MB = (b) => (b / 1048576).toFixed(0);

async function loadFirstAvailable(urls, which, label) {
  for (const url of urls) {
    const info = await probe(url);
    if (!info) continue;
    const file = url.split('/').pop();
    const warn = info.size > 250 * 1048576
      ? `<div class="warn">⚠ ${MB(info.size)} MB — this can take minutes or crash the tab. Make a "-lite" copy (see README).</div>`
      : '';
    try {
      const gltf = await gltfLoader.loadAsync(url, (e) => {
        const pct = e.total ? Math.round((e.loaded / e.total) * 100) : null;
        setLoad(which, `${label}: <b>${file}</b> ${pct !== null ? pct + '%' : MB(e.loaded) + ' MB'}${warn}`);
      });
      setLoad(which, `${label}: <b>${file}</b> decoding…${warn}`);
      return { gltf, file };
    } catch (err) {
      console.warn(`[CAD] ${url} failed to load:`, err);
    }
  }
  throw new Error('no loadable file');
}

const PIECE_NAME = /am-?5851|am-?5852|pollen|nectar/i;

async function loadField() {
  try {
    const { gltf, file } = await loadFirstAvailable(CONFIG.FIELD_MODEL_URLS, 'field', 'Field');
    const root = new THREE.Group();
    root.name = 'fieldCAD';
    root.add(gltf.scene);
    root.scale.setScalar(CONFIG.FIELD_SCALE);
    root.position.y = CONFIG.FIELD_Y_OFFSET;
    let hidden = 0;
    gltf.scene.traverse((o) => {
      if (o.isMesh) { o.castShadow = true; o.receiveShadow = true; }
      // The CAD contains static Pollen/Nectar — hide them; physics pieces replace them.
      if (o !== gltf.scene && PIECE_NAME.test(o.name) && o.visible) { o.visible = false; hidden++; }
    });
    scene.add(root);
    scene.remove(fallbackField);
    // the lite field has the HIVE baskets cut out — they come from their own model so they can tip
    if (/-lite/.test(file)) await loadHive(root);
    setLoad('field', `Field: <b>${file}</b> ✓ <span class="dim">(${hidden} CAD game pieces → physics)</span>`, true);
  } catch {
    setLoad('field', 'Field: CAD not found / failed — using simple field', true);
  }
}

// HIVE seesaws: each side's two baskets hinge on the pivot line (along X) and
// swing 60° when the HIVE tips (game.hives[al].angle drives them).
const hiveTilts = {};
async function loadHive(fieldRoot) {
  const url = '/models/hive-lite.glb';
  try {
    if (!(await probe(url))) return;
    const gltf = await gltfLoader.loadAsync(url);
    for (const al of ['BLUE', 'RED']) {
      const node = gltf.scene.getObjectByName(`HIVE_${al}`);
      if (!node) continue;
      const s = al === 'BLUE' ? 1 : -1; // RED = BLUE turned 180°
      const tilt = new THREE.Group();
      tilt.name = `hiveTilt-${al}`;
      tilt.position.set(0, HIVE.PIVOT_Y, s * HIVE.PIVOT_Z);
      const holder = new THREE.Group();
      holder.position.set(0, -HIVE.PIVOT_Y, -s * HIVE.PIVOT_Z);
      enableShadows(node);
      holder.add(node);
      tilt.add(holder);
      fieldRoot.add(tilt);
      hiveTilts[al] = tilt;
    }
  } catch (err) {
    console.warn('[CAD] HIVE baskets failed to load:', err);
  }
}
function updateHiveVisuals() {
  for (const [al, tilt] of Object.entries(hiveTilts)) {
    const a = game.hives[al].angle;
    tilt.rotation.x = al === 'BLUE' ? a : -a; // RED's hinge axis points the other way
  }
}

// Depollinator: loaded from its own CAD file and hinged inside chassisPivot, so it
// shares the chassis' scale / rotation / centering and lines up automatically.
const depolHinge = new THREE.Group();
depolHinge.name = 'depollinatorHinge';
depolHinge.position.set(CONFIG.DEPOLLINATOR_HINGE.x, CONFIG.DEPOLLINATOR_HINGE.y, 0);
let depolAngle = CONFIG.DEPOLLINATOR_STOWED_DEG * DEG;
depolHinge.rotation.z = depolAngle;

async function loadDepollinator() {
  try {
    if (!(await probe(CONFIG.DEPOLLINATOR_URL))) return;
    const gltf = await gltfLoader.loadAsync(CONFIG.DEPOLLINATOR_URL);
    enableShadows(gltf.scene);
    gltf.scene.position.set(-CONFIG.DEPOLLINATOR_HINGE.x, -CONFIG.DEPOLLINATOR_HINGE.y, 0); // hinge → origin
    depolHinge.add(gltf.scene);
    chassisPivot.add(depolHinge);
    setLoad('robot', loadRows.robot.innerHTML + ' <span class="dim">+ depollinator ✓</span>', true);
  } catch (err) {
    console.warn('[CAD] depollinator failed to load:', err);
  }
}

function updateDepollinator(dt, deployed) {
  const target = (deployed ? CONFIG.DEPOLLINATOR_DEPLOYED_DEG : CONFIG.DEPOLLINATOR_STOWED_DEG) * DEG;
  depolAngle += (target - depolAngle) * smoothFactor(dt, CONFIG.DEPOLLINATOR_SWING_TIME);
  depolHinge.rotation.z = depolAngle;
}

async function loadRobot() {
  try {
    const { gltf, file } = await loadFirstAvailable(CONFIG.ROBOT_MODEL_URLS, 'robot', 'Robot');
    chassisModel = gltf.scene;
    turretNode = chassisModel.getObjectByName('TURRET') || null;
    enableShadows(chassisModel);
    chassisPivot.add(chassisModel);
    applyChassisTransform();
    robotGroup.remove(fallbackRobot);
    mech.showStandIns(false); // the CAD already includes the intake, slide and shooter
    setLoad('robot', `Robot: <b>${file}</b> ✓ <span class="dim">(press T to rotate if the front is wrong)</span>`, true);
    await loadDepollinator(); // only with the real chassis (its coordinates match chassis.glb)
  } catch {
    setLoad('robot', 'Robot: CAD not found / failed — using simple robot', true);
  }
}

const mainModelsLoaded = loadField().then(loadRobot); // field first (smaller), then the robot

// CPU robot models: each file is loaded once (after your robot), then cloned per robot.
const cpuModelCache = new Map();
function loadCpuModel(urls) {
  const list = [].concat(urls);
  const key = list.join('|');
  if (!cpuModelCache.has(key)) {
    cpuModelCache.set(key, mainModelsLoaded.then(async () => {
      for (const url of list) {
        if (!(await probe(url))) continue;
        try {
          const gltf = await gltfLoader.loadAsync(url);
          console.log(`[CAD] CPU robot model ${url} ✓`);
          return gltf.scene;
        } catch (err) { console.warn(`[CAD] ${url} failed:`, err); }
      }
      console.warn(`[CAD] no CPU robot model found in ${list.join(', ')} — using a simple placeholder`);
      return null;
    }));
  }
  return cpuModelCache.get(key).then((scene) => (scene ? scene.clone(true) : null));
}

// =============================================================================
//  Game + input
// =============================================================================
const input = new DriverInput();
const robot = {
  x: 0, z: 0, heading: 0,          // heading: CCW radians, 0 = facing away from your driver station
  vf: 0, vs: 0, omega: 0,          // body-frame velocities
  slideH: 0, slideV: 0,
  pitchDeg: CONFIG.LAUNCH_PITCH_DEG,
  turretYaw: 0, turretNudge: 0,      // turret angle from straight ahead (CCW +), manual offset
  trim: 0,                          // auto aim: shorter (−) / longer (+) than the opening (m)
  power: CONFIG.LAUNCH_SPEED,
  cooldown: 0,
  fieldCentric: false,
};
let baseYaw = ALLIANCE === 'RED' ? 0 : Math.PI;
const fwd = new THREE.Vector3(), right = new THREE.Vector3(), worldVel = new THREE.Vector3();
robot.fwd = fwd;     // so `robot` works as a collision body (x, z, fwd, right)
robot.right = right;
const robotState = {
  id: 'player', name: 'You', isPlayer: true,
  pos: new THREE.Vector3(), vel: worldVel, omega: 0, fwd, right,
  halfX: H, halfZ: H, frontExt: 0.04, height: 0.3,
  intakeOn: false, reverseOn: false, inputActive: false, alliance: ALLIANCE,
};

function setRobotPose({ x, z, heading }) {
  robot.turretNudge = 0;
  robot.x = x; robot.z = z; robot.heading = heading;
  robot.vf = robot.vs = robot.omega = 0;
  robot.slideH = robot.slideV = 0;
  syncRobotTransform();
}

let cpu = null;
const game = new BioBuzzGame(scene, {
  alliance: ALLIANCE,
  onToast,
  onResetRobots: () => {
    setRobotPose(FIELD.START_POSES[ALLIANCE][0]);
    cpu?.resetAll();
  },
});
game.addRobot(robotState);
game.onRefCall = (c) => referee.call(c);
cpu = new CpuSquad({ scene, game, playerAlliance: ALLIANCE, roster: toRoster(lineup), loadModel: loadCpuModel });

let cameraMode = 'DRIVER';
// Which side of the field the Driver Station camera looks from: LEFT = -X (RED wall), RIGHT = +X (BLUE wall)
const defaultViewSide = () => (CONFIG.DRIVER_VIEW_SIDE === 'LEFT' || CONFIG.DRIVER_VIEW_SIDE === 'RIGHT'
  ? CONFIG.DRIVER_VIEW_SIDE
  : (ALLIANCE === 'RED' ? 'LEFT' : 'RIGHT'));
let viewSide = defaultViewSide();

function handleActions(inp) {
  if (inp.start) {
    const wasIdle = game.phase === 'IDLE';
    game.startOrReset();
    // a reset (not the AUTO start) in a full match → next match: shuffle the lineup if that's on
    if (game.mode === 'MATCH' && !wasIdle && lineupPrefs.shuffle) applyLineup(randomLineup(), 'New match — random lineup');
  }
  if (inp.toggleLineup) toggleLineupPanel();
  if (inp.toggleDrive) {
    robot.fieldCentric = !robot.fieldCentric;
    onToast({ kind: 'info', text: `Drive mode: ${robot.fieldCentric ? 'FIELD-CENTRIC' : 'ROBOT-CENTRIC'}` });
  }
  if (inp.resetPose) {
    setRobotPose(CONFIG.RESET_POSE);
    onToast({ kind: 'info', text: 'Robot position & heading reset' });
  }
  if (inp.camera) cameraMode = cameraMode === 'DRIVER' ? 'FOLLOW' : 'DRIVER';
  if (inp.swapView) {
    viewSide = viewSide === 'LEFT' ? 'RIGHT' : 'LEFT';
    cameraMode = 'DRIVER';
    onToast({ kind: 'info', text: `Driver view: ${viewSide} side (field-centric forward = away from you)` });
  }
  if (inp.toggleMode) game.toggleMode();
  if (inp.humanPlayer) game.feedHumanPlayer();
  if (inp.toggleZones) zonesGroup.visible = !zonesGroup.visible;
  if (inp.toggleCpu) {
    cpu.setEnabled(!cpu.enabled);
    onToast({ kind: 'info', text: cpu.enabled ? 'CPU robots ON — full 2v2' : 'CPU robots OFF — just you on the field' });
  }
  if (inp.togglePadDebug) hud.padDebug.hidden = !hud.padDebug.hidden;
  if (inp.rotateModel) {
    CONFIG.ROBOT_ROTATION_Y_OFFSET = (CONFIG.ROBOT_ROTATION_Y_OFFSET + Math.PI / 2) % (Math.PI * 2);
    applyChassisTransform();
    const quarter = Math.round(CONFIG.ROBOT_ROTATION_Y_OFFSET / (Math.PI / 2));
    const text = ['0.0', 'Math.PI / 2', 'Math.PI', '3 * Math.PI / 2'][quarter];
    onToast({ kind: 'info', text: `CAD rotation = ${text} → copy into ROBOT_ROTATION_Y_OFFSET in src/controls.js` });
  }
  if (autoArcOn()) {
    const T = CONFIG.TURRET;
    if (inp.powerUp) robot.trim = Math.min(T.TRIM_MAX_M, robot.trim + T.TRIM_STEP_M);
    if (inp.powerDown) robot.trim = Math.max(-T.TRIM_MAX_M, robot.trim - T.TRIM_STEP_M);
  } else {
    if (inp.powerUp) robot.power = Math.min(9, robot.power + 0.25);
    if (inp.powerDown) robot.power = Math.max(2, robot.power - 0.25);
  }
}

// --------------------------- Robot motion -----------------------------------
// -----------------------------------------------------------------------------
//  Turret: auto-aims at your HIVE opening; D-pad ←/→ adds a manual nudge.
//  robot.turretYaw = angle from straight ahead (robot-local, CCW +).
// -----------------------------------------------------------------------------
const wrapPi = (a) => Math.atan2(Math.sin(a), Math.cos(a));
const turretAxis = new THREE.Vector3();
function updateTurret(dt, inp, enabled) {
  const T = CONFIG.TURRET;
  if (!T.ENABLED) { robot.turretYaw = 0; mech.setTurret(0, 0, 0); if (turretNode) turretNode.rotation.y = 0; return; }
  robotGroup.updateMatrixWorld(true);
  // axis in robot-local space (from the CAD turret if loaded; otherwise the robot center)
  if (turretNode) robotGroup.worldToLocal(turretNode.getWorldPosition(turretAxis));
  else turretAxis.set(0, 0, 0);
  if (enabled) {
    const nudge = T.NUDGE_DEG_PER_S * DEG * dt;
    if (inp.turretLeft) robot.turretNudge += nudge;
    if (inp.turretRight) robot.turretNudge -= nudge;
    robot.turretNudge = Math.max(-T.NUDGE_MAX_DEG * DEG, Math.min(T.NUDGE_MAX_DEG * DEG, robot.turretNudge));
  }
  // where the HIVE opening is, seen from the turret axis
  const aim = game.hiveAim(ALLIANCE);
  const axisW = robotGroup.localToWorld(turretAxis.clone());
  const targetYawW = Math.atan2(-(aim.z - axisW.z), aim.x - axisW.x);
  const limit = T.LIMIT_DEG * DEG;
  const want = Math.max(-limit, Math.min(limit, wrapPi(targetYawW - robotGroup.rotation.y) + robot.turretNudge));
  const step = T.SPEED_DEG * DEG * dt;
  robot.turretYaw += Math.max(-step, Math.min(step, want - robot.turretYaw));
  mech.setTurret(turretAxis.x, turretAxis.z, robot.turretYaw);
  // the CAD turret faces CAD +X at rest; the chassis CAD is turned by ROBOT_ROTATION_Y_OFFSET
  if (turretNode) turretNode.rotation.y = robot.turretYaw - CONFIG.ROBOT_ROTATION_Y_OFFSET;
}

// -----------------------------------------------------------------------------
//  Auto aim (turret, fixed hood): the hood is locked at CONFIG.TURRET.HOOD_DEG, so only
//  the flywheel speed changes. Pick the speed that drops the ball into your HIVE opening
//  from the launcher tip; your driving speed is made up for, so the ball still lands while
//  you move. robotState.autoShot = the ball's velocity over the ground (what the
//  trajectory line shows); null-ish autoBlocked = no clean shot from here.
// -----------------------------------------------------------------------------
const autoArcOn = () => CONFIG.TURRET.ENABLED && CONFIG.TURRET.AUTO_ARC;
const AIR_DRAG = 0.05; // the piece physics slows flying balls by e^(-0.05 t) sideways

/** Ground velocity for a ball from p0 at a fixed launch angle (relative to the robot,
 *  which moves at w) to land at (tx, ty, tz) on the way down; null if out of reach. */
function fixedAngleShot(p0, tx, ty, tz, theta, w) {
  const g = 9.81, dx = tx - p0.x, dz = tz - p0.z, dy = ty - p0.y;
  const sin = Math.sin(theta), cos = Math.cos(theta);
  const flight = (s) => { const vy = s * sin, disc = vy * vy - 2 * g * dy; return disc < 0 ? null : (vy + Math.sqrt(disc)) / g; };
  const groundH = (t) => (AIR_DRAG * 1) / (1 - Math.exp(-AIR_DRAG * t)); // × distance = needed ground speed
  // mismatch between the sideways speed we need and what the hood angle gives at speed s
  const miss = (s) => {
    const t = flight(s);
    if (t === null) return null;
    const k = groundH(t);
    return Math.hypot(dx * k - w.x, dz * k - w.z) - s * cos;
  };
  let lo = Math.sqrt(Math.max(0, 2 * g * dy)) / sin + 1e-4, hi = 15;
  const mlo = miss(lo);
  if (mlo === null || mlo < 0) return null;   // too close: even the slowest shot that reaches the height overshoots
  if (miss(hi) > 0) return null;              // too far
  for (let i = 0; i < 40; i++) { const mid = (lo + hi) / 2; if (miss(mid) > 0) lo = mid; else hi = mid; }
  const s = (lo + hi) / 2, t = flight(s), k = groundH(t);
  return new THREE.Vector3(dx * k, s * sin, dz * k);
}

const autoCache = { key: '', v: null, clear: null };
function solveAutoArc() {
  const tip = mech.tipWorld(new THREE.Vector3());
  const aim = game.hiveAim(ALLIANCE);
  const theta = CONFIG.TURRET.HOOD_DEG * DEG;
  // only search again when something that matters changed (the check replays physics)
  const key = [tip.x, tip.y, tip.z, worldVel.x, worldVel.z].map((n) => Math.round(n * 100)).join(',') + `|${robot.trim.toFixed(2)}|${aim.up}|${ALLIANCE}`;
  const outOfRange = !inShotRange(ALLIANCE, robot.x, robot.z);
  if (key + outOfRange !== autoCache.key) {
    autoCache.key = key + outOfRange;
    const solve = (ax, depth) => {
      const tz0 = aim.z - aim.dirZ * depth, tx0 = ax - aim.dirX * depth;
      const dx = tx0 - tip.x, dz = tz0 - tip.z, d = Math.hypot(dx, dz) || 1;
      return fixedAngleShot(tip, tx0 + (dx / d) * robot.trim, aim.y, tz0 + (dz / d) * robot.trim, theta, worldVel);
    };
    let best = solve(aim.x, 0);
    let clear = best && (robot.trim ? true : game.shotClears(ALLIANCE, tip, best));
    if (!clear && !robot.trim) {
      // that would clip a basket lip / the frame (or can't reach): try other spots in the opening
      const lo = Math.min(aim.xMin, aim.xMax) + 0.07, hi = Math.max(aim.xMin, aim.xMax) - 0.07;
      const shifts = [0, 0.08, -0.08, 0.16, -0.16].filter((dx) => aim.x + dx >= lo && aim.x + dx <= hi);
      search: for (const depth of [0, 0.05, -0.04, 0.1]) {
        for (const dx of shifts) {
          const w = solve(aim.x + dx, depth);
          if (w && game.shotClears(ALLIANCE, tip, w)) { best = w; clear = true; break search; }
        }
      }
    }
    if (best && outOfRange) {
      // out of shooting range: the shot comes up long or short and misses the HIVE
      for (const k of [1.18, 0.84, 1.3, 0.72, 1.45]) {
        const w = best.clone(); w.x = (w.x - worldVel.x) * k + worldVel.x; w.z = (w.z - worldVel.z) * k + worldVel.z;
        if (!game.shotClears(ALLIANCE, tip, w)) { best = w; break; }
      }
      clear = false;
    }
    autoCache.v = best;
    autoCache.clear = !!clear;
  }
  robotState.outOfRange = outOfRange;
  updateRangeZone();
  robot.pitchDeg = CONFIG.TURRET.HOOD_DEG;
  if (!autoCache.v) { // out of reach: show a plain 65° shot at the current speed
    robotState.autoShot = null;
    robotState.autoBlocked = true;
    return;
  }
  const v = autoCache.v.clone();
  robotState.autoShot = v;
  robotState.autoBlocked = !autoCache.clear;
  robot.power = v.clone().sub(worldVel).length(); // flywheel speed (relative to the robot)
}

function syncRobotTransform() {
  const yaw = baseYaw + robot.heading;
  fwd.set(Math.cos(yaw), 0, -Math.sin(yaw));
  right.set(Math.sin(yaw), 0, Math.cos(yaw));
  robotGroup.position.set(robot.x, 0, robot.z);
  robotGroup.rotation.set(0, yaw, 0);
  robotState.pos.set(robot.x, 0, robot.z);
}

function updateRobot(dt, inp) {
  const enabled = game.robotEnabled();
  const scale = inp.slow ? CONFIG.SLOW_MODE_SCALE : 1;
  const target = enabled
    ? mecanumDrive(
      { forward: inp.forward * scale, strafe: inp.strafe * scale, turn: inp.turn * scale },
      baseYaw + robot.heading - (viewSide === 'LEFT' ? 0 : Math.PI), // heading relative to the driver's view
      robot.fieldCentric,
    )
    : { vf: 0, vs: 0, omega: 0 };

  // which way the driver is commanding (for the referee's pinning call)
  {
    const yaw = baseYaw + robot.heading;
    const dx = Math.cos(yaw) * target.vf + Math.sin(yaw) * target.vs, dz = -Math.sin(yaw) * target.vf + Math.cos(yaw) * target.vs;
    const l = Math.hypot(dx, dz);
    robotState.driveDir = l > 0.05 ? { x: dx / l, z: dz / l } : null;
  }

  // smooth exponential velocity damping
  const k = smoothFactor(dt, CONFIG.DRIVE_SMOOTHING);
  robot.vf += (target.vf - robot.vf) * k;
  robot.vs += (target.vs - robot.vs) * k;
  robot.omega += (target.omega - robot.omega) * k;

  robot.heading += robot.omega * dt;
  syncRobotTransform();
  worldVel.copy(fwd).multiplyScalar(robot.vf).addScaledVector(right, robot.vs);
  robot.x += worldVel.x * dt;
  robot.z += worldVel.z * dt;

  // perimeter walls, HIVE frame + FLOWERs are solid
  collideWithField(robot);
  syncRobotTransform();

  // ---- Linear slide ----
  const slideTarget = enabled ? ((inp.slideUp ? 1 : 0) - (inp.slideDown ? 1 : 0)) * CONFIG.SLIDE_SPEED : 0;
  robot.slideV += (slideTarget - robot.slideV) * smoothFactor(dt, CONFIG.SLIDE_SMOOTHING);
  robot.slideH += robot.slideV * dt;
  if (robot.slideH <= 0 || robot.slideH >= CONFIG.SLIDE_MAX_HEIGHT) {
    robot.slideH = Math.max(0, Math.min(CONFIG.SLIDE_MAX_HEIGHT, robot.slideH));
    robot.slideV = 0;
  }

  // ---- Wrist / launcher ----
  const dropMode = robot.slideH / CONFIG.SLIDE_MAX_HEIGHT >= CONFIG.DROP_MODE_SLIDE_FRACTION;
  if (CONFIG.TURRET.ENABLED) {
    // fixed hood: D-pad ↑/↓ = shorter / longer (auto aim) — the angle never changes
    robot.pitchDeg = CONFIG.TURRET.HOOD_DEG;
    if (autoArcOn()) {
      const T = CONFIG.TURRET;
      if (inp.wristUp) robot.trim = Math.min(T.TRIM_MAX_M, robot.trim + 0.25 * dt);
      if (inp.wristDown) robot.trim = Math.max(-T.TRIM_MAX_M, robot.trim - 0.25 * dt);
    }
  } else {
    if (inp.wristUp) robot.pitchDeg = Math.min(80, robot.pitchDeg + 45 * dt);
    if (inp.wristDown) robot.pitchDeg = Math.max(5, robot.pitchDeg - 45 * dt);
  }
  if (dropMode || !autoArcOn()) { robotState.autoShot = null; robotState.autoBlocked = false; }
  const pitchTarget = (dropMode ? CONFIG.DROP_PITCH_DEG : robot.pitchDeg) * DEG;

  const intakeOn = enabled && inp.intake;
  const reverseOn = enabled && inp.reverse;
  updateDepollinator(dt, !!robotState.depollinating);
  updateTurret(dt, inp, enabled);
  mech.update(dt, {
    slideH: robot.slideH,
    pitchTarget,
    intakeDir: intakeOn ? 1 : reverseOn ? -1 : 0,
    flywheel: robotState.hopper.length ? (dropMode ? 8 : 40) : 4,
  });
  robotGroup.updateMatrixWorld(true);
  // auto arc: solved here, from where the launcher is right now (after the turret turned)
  if (autoArcOn() && !dropMode) solveAutoArc(); // sets robot.pitchDeg / robot.power / robotState.autoShot

  // Hold R to keep firing: a fresh press fires at once, then one piece per LAUNCH_INTERVAL while held.
  robot.cooldown = inp.launch ? 0 : Math.max(0, robot.cooldown - dt);
  const launchSpeed = dropMode ? CONFIG.DROP_SPEED : robot.power;
  if ((inp.launch || inp.launchHeld) && enabled && robot.cooldown <= 0 && robotState.hopper.length) {
    const tip = mech.tipWorld();
    // 🎯 accuracy slider: random error on your shot (the trajectory line shows the ideal one)
    const base = robotState.autoShot ? robotState.autoShot.clone().sub(worldVel) : mech.dirWorld().multiplyScalar(launchSpeed);
    const v = scatterShot(base, 1 - CONFIG.ACCURACY.PLAYER).add(worldVel);
    game.launchHeld(robotState, tip, v);
    robot.cooldown = CONFIG.LAUNCH_INTERVAL;
    mech.kick();
  }

  Object.assign(robotState, {
    omega: robot.omega,
    intakeOn,
    reverseOn,
    inputActive: inp.driveActive || inp.mechanismActive,
  });
  robotState.dropMode = dropMode;
  robotState.launchSpeed = launchSpeed;
}

// Hopper pieces ride inside the robot
const tmpV = new THREE.Vector3();
function updateHopperVisuals() {
  robotState.hopper.forEach((p, i) => {
    const slot = mech.slots[Math.min(i, mech.slots.length - 1)];
    p.pos.copy(robotGroup.localToWorld(tmpV.copy(slot)));
  });
  // CPU robots carry their pieces inside the robot, stacked over the middle
  for (const b of cpu.bodies()) {
    b.robot.hopper.forEach((p, i) => {
      tmpV.set(-0.06 + (i % 2) * 0.09, 0.25 + Math.floor(i / 2) * 0.08, ((i % 2) - 0.5) * 0.06);
      p.pos.copy(b.group.localToWorld(tmpV));
    });
  }
}

/** Robots can't drive through each other: push overlapping pairs apart. */
/**
 * A defender ramming you off-center twists your robot (and so your aim).
 * n = unit push direction from your robot toward the other one.
 */
function spinFromHit(other, n) {
  if (other.role !== 'defense') return;
  const closing = (other.vx - worldVel.x) * -n.x + (other.vz - worldVel.z) * -n.z; // how hard it's coming in
  if (closing <= 0.05) return;
  // contact point ≈ the middle between the two robots; lever arm from your center
  const rx = (other.x - robot.x) / 2, rz = (other.z - robot.z) / 2;
  const fx = -n.x, fz = -n.z;              // push on your robot
  const torque = rz * fx - rx * fz;        // about +Y (positive = counter-clockwise from above)
  robot.heading += Math.max(-0.03, Math.min(0.03, torque * closing * 0.35));
}

function separateRobots() {
  const bodies = [robot, ...cpu.bodies()];
  if (bodies.length < 2) return;
  for (let pass = 0; pass < 2; pass++) {
    for (let i = 0; i < bodies.length; i++) {
      for (let j = i + 1; j < bodies.length; j++) {
        const n = separateBodies(bodies[i], bodies[j]);
        if (n && pass === 0 && i === 0) spinFromHit(bodies[j], n);
      }
    }
    for (const b of bodies) collideWithField(b);
  }
  syncRobotTransform();
  for (const b of cpu.bodies()) b.sync();
}

function updateTrajectory() {
  trajLine.visible = robotState.hopper.length > 0;
  if (!trajLine.visible) return;
  const p0 = mech.tipWorld(new THREE.Vector3());
  const v0 = robotState.autoShot ? robotState.autoShot.clone()
    : mech.dirWorld(new THREE.Vector3()).multiplyScalar(robotState.launchSpeed).add(worldVel);
  const arr = trajGeo.attributes.position.array;
  let last = p0.clone();
  for (let i = 0; i < TRAJ_N; i++) {
    const t = i * 0.03;
    const x = p0.x + v0.x * t, y = p0.y + v0.y * t - 4.905 * t * t, z = p0.z + v0.z * t;
    if (y > 0) last.set(x, y, z);
    arr[i * 3] = last.x; arr[i * 3 + 1] = last.y; arr[i * 3 + 2] = last.z;
  }
  trajGeo.attributes.position.needsUpdate = true;
  trajLine.computeLineDistances();
}

// =============================================================================
//  Cameras
// =============================================================================
const camLook = new THREE.Vector3();
const camTarget = new THREE.Vector3();
function updateCamera(dt) {
  if (window.sim?.freeCam) return; // debugging: aim `sim.camera` yourself from the console
  if (cameraMode === 'DRIVER') {
    // Elevated Driver Station view from the LEFT or RIGHT side, looking down at 45°
    const sx = viewSide === 'LEFT' ? -1 : 1;
    const pitch = CONFIG.DRIVER_VIEW_PITCH_DEG * DEG;
    const D = CONFIG.DRIVER_VIEW_DISTANCE;
    camera.position.set(sx * D * Math.cos(pitch), D * Math.sin(pitch), 0);
    camLook.set(0, 0, 0);
    camera.lookAt(camLook);
  } else {
    camTarget.set(robot.x, 0, robot.z).addScaledVector(fwd, -1.25).add(tmpV.set(0, 0.9, 0));
    const k = smoothFactor(dt, 0.15);
    camera.position.lerp(camTarget, k);
    camLook.lerp(tmpV.set(robot.x, 0.25, robot.z).addScaledVector(fwd, 0.5), k);
    camera.lookAt(camLook);
  }
}

// =============================================================================
//  HUD
// =============================================================================
const $ = (id) => document.getElementById(id);
const hud = {
  redScore: $('redScore'), blueScore: $('blueScore'), redBreak: $('redBreak'), blueBreak: $('blueBreak'),
  redCards: $('redCards'), blueCards: $('blueCards'),
  badge: $('periodBadge'), clock: $('clock'), clockSub: $('clockSub'), center: $('scoreCenter'),
  pad: $('padStatus'), padDebug: $('padDebug'), drive: $('driveMode'), hopper: $('hopperCount'), slideFill: $('slideFill'), slidePct: $('slidePct'),
  launcher: $('launcherInfo'), cam: $('camMode'), depol: $('depolState'), foul: $('foulToast'), feed: $('feed'),
  modeBtn: $('modeBtn'), foulTarget: $('foulTarget'), allianceTag: $('allianceTag'),
  cpuState: $('cpuState'), cpuList: $('cpuList'),
};
function showAlliance() {
  hud.allianceTag.textContent = `${ALLIANCE} ALLIANCE`;
  hud.allianceTag.className = `tag ${ALLIANCE.toLowerCase()}`;
  hud.foulTarget.value = ALLIANCE;
}
showAlliance();

// --------------------------- LINEUP (who plays) -----------------------------
/** Put a new lineup on the field: your alliance + 3 CPU robots. Resets the match. */
function applyLineup(next, why = 'Lineup changed') {
  lineup = next;
  accUi?.refresh();
  lineupPrefs.lineup = next;
  saveLineupPrefs(lineupPrefs);
  const switched = ALLIANCE !== next.alliance;
  ALLIANCE = next.alliance;
  baseYaw = ALLIANCE === 'RED' ? 0 : Math.PI;
  for (const m of allianceMats) m.color.setHex(allianceHex(ALLIANCE));
  robotState.alliance = ALLIANCE;
  game.alliance = ALLIANCE;
  const wasOn = cpu.enabled;
  cpu.dispose();
  cpu = new CpuSquad({ scene, game, playerAlliance: ALLIANCE, roster: toRoster(lineup), loadModel: loadCpuModel });
  if (!wasOn) cpu.setEnabled(false);
  window.sim.cpu = cpu;
  if (switched) { viewSide = defaultViewSide(); cameraMode = 'DRIVER'; }
  showAlliance();
  game.setMode(game.mode); // back to the start of a match, everyone on their start spots
  fillLineupForm();
  onToast({ kind: 'info', text: `${why}: ${describeLineup(lineup)}` });
}

const lu = {
  panel: $('lineupPanel'), alliance: $('luAlliance'), shuffle: $('luShuffle'),
  slots: [['luPartner', 'luPartnerRole'], ['luOpp1', 'luOpp1Role'], ['luOpp2', 'luOpp2Role']].map(([r, k]) => ({ robot: $(r), role: $(k) })),
};
for (const { robot: rs, role: ks } of lu.slots) {
  for (const name of Object.keys(CONFIG.CPU_CATALOG)) rs.add(new Option(name, name));
  ks.add(new Option('Usual style', ''));
  for (const r of ROLES) ks.add(new Option(ROLE_LABEL[r], r));
}
function fillLineupForm() {
  lu.alliance.value = lineup.alliance;
  lu.shuffle.checked = lineupPrefs.shuffle;
  [lineup.partner, ...lineup.opponents].forEach((s, i) => { lu.slots[i].robot.value = s.robot; lu.slots[i].role.value = s.role || ''; });
}
function readLineupForm() {
  const slot = (i) => ({ robot: lu.slots[i].robot.value, ...(lu.slots[i].role.value ? { role: lu.slots[i].role.value } : {}) });
  return { alliance: lu.alliance.value, partner: slot(0), opponents: [slot(1), slot(2)] };
}
function toggleLineupPanel(show = lu.panel.hidden) {
  lu.panel.hidden = !show;
  if (show) fillLineupForm();
  if (!show) document.activeElement?.blur(); // give the keys back to driving
}
fillLineupForm();
$('lineupBtn').addEventListener('click', () => toggleLineupPanel(true));

// 🎯 Shot accuracy sliders: you + each CPU robot (remembered between launches)
accUi = (() => {
  const KEY = 'ftcsim.accuracy.v2';
  try {
    const saved = JSON.parse(localStorage.getItem(KEY) || 'null');
    if (saved) {
      if (typeof saved.PLAYER === 'number') CONFIG.ACCURACY.PLAYER = saved.PLAYER;
      Object.assign(CONFIG.ACCURACY.CPU, saved.CPU || {});
    } else { // from the single-CPU-slider version: one value for every robot
      const old = JSON.parse(localStorage.getItem('ftcsim.accuracy.v1') || 'null');
      if (old) {
        if (typeof old.PLAYER === 'number') CONFIG.ACCURACY.PLAYER = old.PLAYER;
        if (typeof old.CPU === 'number') for (const n of Object.keys(CONFIG.CPU_CATALOG)) CONFIG.ACCURACY.CPU[n] = old.CPU;
      }
    }
  } catch { /* ignore */ }
  const save = () => { try { localStorage.setItem(KEY, JSON.stringify({ PLAYER: CONFIG.ACCURACY.PLAYER, CPU: CONFIG.ACCURACY.CPU })); } catch { /* ignore */ } };
  const rows = [{ key: null, label: 'Sparky Jr (you)' }, ...Object.keys(CONFIG.CPU_CATALOG).map((n) => ({ key: n, label: n }))];
  const box = $('accRows');
  const els = new Map();
  for (const r of rows) {
    const row = document.createElement('div');
    row.className = 'acc-row';
    row.innerHTML = '<span></span><input type="range" min="0" max="100" step="5"><b></b>';
    const [label, input, out] = row.children;
    label.textContent = r.label;
    const get = () => (r.key ? cpuAccuracy(r.key) : CONFIG.ACCURACY.PLAYER);
    input.value = Math.round(get() * 100);
    const show = () => { out.textContent = `${input.value}%`; };
    show();
    input.addEventListener('input', () => {
      if (r.key) CONFIG.ACCURACY.CPU[r.key] = input.value / 100; else CONFIG.ACCURACY.PLAYER = input.value / 100;
      show();
      save();
    });
    input.addEventListener('change', () => input.blur()); // let go → the keyboard drives the robot again
    box.appendChild(row);
    els.set(r.key, { row, label, r });
  }
  /** Mark which CPU robots are on the field right now (alliance dot) and dim the rest. */
  function refresh() {
    const onField = new Map();
    for (const [i, spec] of [lineup.partner, ...lineup.opponents].entries()) {
      const al = i === 0 ? ALLIANCE : otherAlliance(ALLIANCE);
      onField.set(spec.robot, [...(onField.get(spec.robot) || []), al]);
    }
    for (const [key, { row, label, r }] of els) {
      if (!key) continue;
      const als = onField.get(key) || [];
      row.classList.toggle('off', !als.length);
      label.innerHTML = '';
      label.append(r.label);
      if (als.length) {
        const dots = document.createElement('i');
        dots.textContent = als.map((a) => (a === 'RED' ? '🔴' : '🔵')).join('');
        label.append(dots);
      } else {
        const t = document.createElement('i');
        t.textContent = '(not playing)';
        label.append(t);
      }
    }
  }
  refresh();
  return { refresh };
})();
$('luClose').addEventListener('click', () => toggleLineupPanel(false));
$('luApply').addEventListener('click', () => { applyLineup(readLineupForm()); toggleLineupPanel(false); });
$('luRandom').addEventListener('click', () => { applyLineup(randomLineup(), '🎲 Random lineup'); });
lu.shuffle.addEventListener('change', () => { lineupPrefs.shuffle = lu.shuffle.checked; saveLineupPrefs(lineupPrefs); });

let foulTimer = null;
// --------------------------- CPU referee panel ------------------------------
const refUi = { toggle: $('refToggle'), last: $('refLast'), cards: $('refCards') };
function showRefState() {
  refUi.toggle.textContent = game.ref.on ? 'CPU referee: ON — calling fouls & cards' : 'CPU referee: OFF — no fouls called';
  refUi.toggle.classList.toggle('off', !game.ref.on);
}
refUi.toggle.addEventListener('click', () => {
  game.ref.on = !game.ref.on;
  showRefState();
  onToast({ kind: 'info', text: game.ref.on ? '🧑‍⚖️ CPU referee ON — fouls and cards will be called' : '🧑‍⚖️ CPU referee OFF — play on, nothing is called' });
  refUi.toggle.blur();
});
showRefState();
function refCardsText() {
  const parts = [];
  for (const al of ['RED', 'BLUE']) {
    const s = game.scores[al];
    if (s.red) parts.push(`${al}: 🟥 disqualified`);
    else if (s.yellow) parts.push(`${al}: ${'🟨'.repeat(s.yellow)}`);
  }
  return parts.length ? `Cards — ${parts.join(' · ')}` : '';
}

function onToast({ kind, text }) {
  if (kind === 'foul' || kind === 'warn') {
    refUi.last.textContent = text.replace(/^🧑‍⚖️ /, '');
    refUi.last.classList.remove('flash'); void refUi.last.offsetWidth; refUi.last.classList.add('flash');
    refUi.cards.textContent = refCardsText();
  }
  if (kind === 'foul') {
    hud.foul.textContent = `⚠ ${text}`;
    hud.foul.classList.add('show');
    clearTimeout(foulTimer);
    foulTimer = setTimeout(() => hud.foul.classList.remove('show'), 4000);
  }
  const li = document.createElement('div');
  li.className = `feed-item ${kind}`;
  li.textContent = text;
  hud.feed.prepend(li);
  while (hud.feed.children.length > 7) hud.feed.lastChild.remove();
  setTimeout(() => li.classList.add('fade'), 6000);
}

// Referee buttons
document.querySelectorAll('[data-ref]').forEach((btn) => {
  btn.addEventListener('click', () => {
    const al = hud.foulTarget.value;
    const a = btn.dataset.ref;
    if (a === 'minor') game.foul(al, 'MINOR', 'REF', 'manual minor foul', null, true);
    if (a === 'major') game.foul(al, 'MAJOR', 'REF', 'manual major foul', null, true);
    if (a === 'yellow') game.card(al, 'YELLOW');
    if (a === 'red') game.card(al, 'RED');
    btn.blur(); // keep Space/Enter for driving
  });
});
hud.modeBtn.addEventListener('click', () => { game.toggleMode(); hud.modeBtn.blur(); });

let hudTimer = 0;
// Button names in the legend follow the controller in use (Switch vs Xbox / Logitech).
const PAD_LABELS = {
  switch: { title: 'Switch Pro', ZL: 'ZL', ZR: 'ZR', L: 'L', R: 'R', Y: 'Y', X: 'X', A: 'A', minus: 'Minus (−)', plus: 'Plus (+)' },
  xbox:   { title: 'Xbox / Logitech', ZL: 'LT', ZR: 'RT', L: 'LB', R: 'RB', Y: 'X', X: 'Y', A: 'A', minus: 'View / Back', plus: 'Menu / Start' },
};
let shownPadFamily = 'switch';
function updatePadLegend(family) {
  const f = family === 'xbox' ? 'xbox' : 'switch';
  if (f === shownPadFamily) return;
  shownPadFamily = f;
  for (const el of document.querySelectorAll('[data-pad]')) el.textContent = PAD_LABELS[f][el.dataset.pad] ?? el.textContent;
}

function updateHud(dt, inp) {
  const cardsText = refCardsText();
  if (refUi.cards.textContent !== cardsText) refUi.cards.textContent = cardsText;
  hudTimer -= dt;
  if (hudTimer > 0) return;
  hudTimer = 1 / 15;

  const sb = game.getScoreboard();
  for (const al of ['RED', 'BLUE']) {
    const s = sb[al];
    const low = al.toLowerCase();
    hud[`${low}Score`].textContent = s.dq ? 'DQ' : s.total;
    hud[`${low}Break`].textContent =
      `A ${s.auto} · T ${s.teleop} · E ${s.endgame}${s.live ? '*' : ''} · F ${s.foul}`;
    hud[`${low}Cards`].textContent = (s.yellow ? '🟨'.repeat(Math.min(s.yellow, 2)) : '') + (s.red ? '🟥' : '');
  }
  const c = game.getClock();
  hud.badge.textContent = c.badge;
  hud.clock.textContent = c.time;
  hud.clockSub.textContent = c.sub;
  hud.center.className = `center ${c.cls}`;

  updatePadLegend(inp.family);
  const padName = inp.name.replace(/\s*\(.*$/, '').slice(0, 26) || 'Gamepad';
  hud.pad.innerHTML = inp.connected
    ? `<span class="${inp.recognised ? 'ok' : 'warn'}">● ${padName}</span> <span class="dim">· ${inp.layoutLabel}${inp.padCount > 1 ? ` · ${inp.padCount} seen` : ''} · K = test</span>`
    : '<span class="bad">○ No controller — press any button on it</span> <span class="dim">· K = test</span>';
  if (!hud.padDebug.hidden) hud.padDebug.textContent = input.debugText();
  hud.drive.textContent = robot.fieldCentric ? 'FIELD-CENTRIC' : 'ROBOT-CENTRIC';
  hud.drive.className = robot.fieldCentric ? 'pill field' : 'pill robot';
  const n = robotState.hopper.length;
  hud.hopper.textContent = `${n}/${CONFIG.POSSESSION_LIMIT}`;
  hud.hopper.className = n > CONFIG.POSSESSION_LIMIT ? 'pill bad' : n === CONFIG.POSSESSION_LIMIT ? 'pill full' : 'pill';
  const pct = Math.round((robot.slideH / CONFIG.SLIDE_MAX_HEIGHT) * 100);
  hud.slideFill.style.width = `${pct}%`;
  hud.slidePct.textContent = `${pct}%`;
  hud.launcher.textContent = robotState.dropMode
    ? `FLOWER DROP · ${CONFIG.DROP_SPEED} m/s`
    : autoArcOn()
      ? (robotState.outOfRange ? '⚠ OUT OF RANGE — get in the yellow zone · ' : robotState.autoBlocked ? '⚠ NO CLEAN SHOT — move · ' : '') + `AUTO · ${CONFIG.TURRET.HOOD_DEG}° · ${robot.power.toFixed(1)} m/s` +
        `${Math.abs(robot.trim) > 0.005 ? ` · ${robot.trim > 0 ? '+' : ''}${robot.trim.toFixed(2)} m` : ''}` +
        `${Math.round(robot.turretNudge / DEG) ? ` · 🎯 ${robot.turretNudge > 0 ? '+' : ''}${Math.round(robot.turretNudge / DEG)}°` : ''}`
      : `LAUNCH · ${robot.pitchDeg.toFixed(0)}° · ${robot.power.toFixed(2)} m/s` +
      (CONFIG.TURRET.ENABLED ? ` · 🎯${Math.round(robot.turretNudge / DEG) ? ` ${robot.turretNudge > 0 ? '+' : ''}${Math.round(robot.turretNudge / DEG)}°` : ''}` : '');
  hud.cam.textContent = cameraMode === 'DRIVER' ? `Driver Stn · ${viewSide} ${CONFIG.DRIVER_VIEW_PITCH_DEG}°` : '3rd-Person Follow';
  hud.depol.textContent = robotState.depollinating ? 'DEPLOYED ↓ depollinating' : 'STOWED';
  hud.depol.className = robotState.depollinating ? 'pill field' : 'pill';
  hud.cpuState.textContent = cpu.enabled ? 'ON · 2v2' : 'OFF';
  hud.cpuState.className = cpu.enabled ? 'pill field' : 'pill';
  hud.cpuList.innerHTML = cpu.enabled
    ? cpu.bots.map((b) => `<div class="${b.alliance.toLowerCase()}">● ${b.name} — ${b.statusText()}</div>`).join('')
    : '';
  hud.modeBtn.textContent = game.mode === 'MATCH' ? 'Mode: FULL MATCH' : 'Mode: ∞ PRACTICE';
}

// =============================================================================
//  Main loop
// =============================================================================
game.setMode('MATCH'); // start in Full Match mode (after the HUD exists)

// Game time always follows the real clock: each rendered frame runs as many
// fixed 1/60 s physics steps as the real elapsed time needs, so the match timer
// stays accurate even if the frame rate drops. (Capped at 0.25 s so a long pause,
// e.g. the window being hidden, doesn't fast-forward the match.)
const STEP = 1 / 60;
let last = performance.now();
let carry = 0;
let pendingLaunch = false; // a Launch press during a frame with no physics step waits for the next one
function frame(now) {
  requestAnimationFrame(frame);
  const elapsed = Math.min((now - last) / 1000, 0.25);
  last = now;
  carry += elapsed;
  const steps = Math.floor(carry / STEP);
  carry -= steps * STEP;
  const dt = elapsed; // for camera / HUD smoothing

  const inp = input.poll();
  handleActions(inp);
  pendingLaunch = pendingLaunch || inp.launch;
  for (let i = 0; i < steps; i++) {
    // one-shot buttons (like Launch) only fire on the first step
    updateRobot(STEP, { ...inp, launch: i === 0 && pendingLaunch });
    cpu.update(STEP);
    separateRobots();
    game.update(STEP);
  }
  if (steps > 0) pendingLaunch = false;
  updateHopperVisuals();
  updateHiveVisuals();
  referee.place(viewSide);
  referee.update(dt, robot.x, robot.z, game.ref.on);
  updateTrajectory();
  updateCamera(dt);
  updateHud(dt, inp);
  renderer.render(scene, camera);
}
requestAnimationFrame(frame);

// Handy for debugging in the browser console: window.sim.game, window.sim.robot …
window.sim = { THREE, scene, game, robot, cpu, CONFIG, robotGroup, otherAlliance, camera, renderer, freeCam: false };
