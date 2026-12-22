// =============================================================================
//  src/gameRules.js
//  FTC BIOBUZZ (2026–2027) match flow, game elements + arcade physics,
//  HIVE / FLOWER / GARDEN scoring, and automated foul detection.
//
//  Field coordinates (meters, Y is up, field center = 0,0):
//    RED alliance wall is at x = -1.8288, BLUE alliance wall at x = +1.8288.
//  All element positions below were measured from the official AndyMark
//  "am-5850 BIOBUZZ" field CAD (public/models/field.glb).
//
//  ⚠ Zone boundaries (LOADING ZONE / GARDEN) and the HIVE tipping model are a
//    best reading of the field tape & CAD. Verify them against the Game Manual
//    and tweak FIELD.ZONES / HIVE_* below if your manual says otherwise.
//    Press Z in the sim to show the zones on the floor.
// =============================================================================
import * as THREE from 'three';
import { CONFIG } from './controls.js';

// ----------------------------- Match timing ---------------------------------
export const TIMING = { AUTO: 30, TRANSITION: 8, TELEOP: 120, FINAL: 60 };

// ----------------------------- Point values ---------------------------------
export const POINTS = {
  LEAVE: 3,
  PARK_AUTO: 5,
  PARK_END: 5,
  HIVE_TIP: 20,
  HIVE_CELL: 2,
  FLOWER_PIECE: 2,
  FLOWER_BOTTOM_NECTAR: 5,
  GARDEN: 1,
  MINOR: 5,
  MAJOR: 20,
};

// ----------------------------- Game elements --------------------------------
export const PIECE_SPECS = {
  // weight = HIVE tipping weight in Pollen units (official ratio: 1 NECTAR = 1.67 POLLEN)
  //            diameter         physics mass       tip weight   bounce            rolling friction
  POLLEN: { radius: 0.071 / 2, mass: 0.03, weight: 1.0, restitution: 0.45, rollFriction: 0.9 },
  NECTAR: { radius: 0.0915 / 2, mass: 0.03 * 1.67, weight: 1.67, restitution: 0.3, rollFriction: 1.5 },
};

// ----------------------------- Field geometry -------------------------------
const rect = (minX, maxX, minZ, maxZ) => ({ minX, maxX, minZ, maxZ });
const mirror = (r) => rect(-r.maxX, -r.minX, -r.maxZ, -r.minZ); // 180° field symmetry

const BLUE_LOADING = rect(1.204, 1.8288, -1.8288, -1.204); // 24" corner square (tape on the BLUE wall corner)
const BLUE_GARDEN = rect(1.501, 1.8288, 0.607, 1.184);     // taped 11" x 22.7" box on the BLUE wall

export const FIELD = {
  HALF: 1.8288,
  WALL_HEIGHT: 0.31,
  // Central HIVE frame (solid for robots & pieces up to its top)
  FRAME: { minX: -0.628, maxX: 0.628, minZ: -0.495, maxZ: 0.495, minY: 0, maxY: 1.125 },
  // The frame is open underneath: bars and corner braces only on its two short ends
  // (|x| > TUNNEL_HALF_X). Robots drive through the middle (≥ 0.45 m headroom, measured
  // from the field CAD); balls roll through it too, below the deck.
  TUNNEL_HALF_X: 0.48,
  TUNNEL_TOP: 0.52,
  // HIVEs sit on the frame: BLUE on +X half, RED on -X half (outline used by the fallback field)
  HIVE_BOX_X: [0.055, 0.593],
  HIVE_BOX_Z: [-0.51, 0.51],
  HIVE_SOLID_TOP: 1.3,
  CELL_CAPACITY: 9,
  HIVE_TIP_WEIGHT: 8.0,         // ≥ 8.0 Pollen-units in the UP basket tips the HIVE (7 Pollen = no tip,
                                // 8 Pollen = tip, 5 Nectar = 8.35 = tip). A tip empties BOTH baskets.
  // FLOWERs — 4 neutral vertical tubes, one on each wall, 2 tiles in from a corner
  // (positions measured from the field CAD)
  FLOWERS: [
    { x: 0.594, z: 1.728 },
    { x: 1.728, z: -0.594 },
    { x: -1.728, z: 0.594 },
    { x: -0.594, z: -1.728 },
  ],
  FLOWER_TOP: 0.546,            // 21.5 in — top ring / top entry height
  FLOWER_MIDDLE_RING: 0.09,     // 3.55 in open gap between the floor and the middle ring
  FLOWER_RADIUS: 0.09,          // outer radius (solid for robots & rolling pieces)
  FLOWER_OPENING: 0.075,        // top opening a falling piece must hit
  FLOWER_QUALIFY_MAX: 7,        // max qualifying elements between middle & top ring
  DEPOLLINATE_RANGE: 0.35,      // robot front within this of a Flower base → depollinate
  DEPOLLINATE_INTERVAL: 0.4,    // seconds per extracted Pollen
  ZONES: {
    BLUE: { loading: BLUE_LOADING, garden: BLUE_GARDEN },
    RED: { loading: mirror(BLUE_LOADING), garden: mirror(BLUE_GARDEN) },
  },
  // Match start poses (2 robots per alliance): touching their alliance wall, facing
  // the field. heading 0 = facing away from your own alliance wall.
  START_POSES: {
    RED: [{ x: -1.8288 + 0.2286, z: 0.12, heading: 0 }, { x: -1.8288 + 0.2286, z: -0.4, heading: 0 }],
    BLUE: [{ x: 1.8288 - 0.2286, z: -0.12, heading: 0 }, { x: 1.8288 - 0.2286, z: 0.4, heading: 0 }],
  },
};

// ----------------------------- HIVE baskets ----------------------------------
// Measured from the field CAD (BLUE HIVE, at rest). Each HIVE is a seesaw with two
// V-trough baskets that pivots about a line along X at (y, z) = PIVOT. At rest
// basket 0 (z < 0 on BLUE) is HIGH, its opening facing up-and-outward toward the
// side wall; a tip swings the seesaw −60° so basket 1 (the mirror image) is high.
// RED is the same HIVE turned 180° about the vertical axis.
// Everything below is in basket-0 coordinates at rest.
const DEG = Math.PI / 180;
export const HIVE = {
  PIVOT_Y: 1.068,
  PIVOT_Z: -0.028,
  TIP_ANGLE: -60 * DEG,          // seesaw angle when basket 1 is up
  X_MIN: 0.075,                  // inside of the end plates
  X_MAX: 0.575,
  // cross-section (z, y): floor lip → trough → back wall top → roof lip; the last
  // edge (roof lip → floor lip) is the OPENING
  POLY: [[-0.50, 1.36], [-0.225, 1.19], [-0.07, 1.49], [-0.34, 1.64]],
  MOUTH_EDGE: 3,
  AIM: { x: 0.325, y: 1.40, z: -0.30 }, // a point just inside the opening
};
const B_ANGLE = -HIVE.TIP_ANGLE; // basket 1 = mirror of basket 0, rotated +60°
// precompute edges with outward normals
// HIVE frame pieces that are solid: the two short ends (full height) and the deck
// above the tunnel. (FIELD.FRAME stays the overall outline.)
export const FRAME_ENDS = [
  { ...FIELD.FRAME, maxX: -FIELD.TUNNEL_HALF_X },
  { ...FIELD.FRAME, minX: FIELD.TUNNEL_HALF_X },
];
const FRAME_DECK = { ...FIELD.FRAME, minY: FIELD.TUNNEL_TOP };

const HIVE_EDGES = (() => {
  const P = HIVE.POLY;
  const cz = P.reduce((a, p) => a + p[0], 0) / P.length, cy = P.reduce((a, p) => a + p[1], 0) / P.length;
  return P.map((a, i) => {
    const b = P[(i + 1) % P.length];
    let nz = b[1] - a[1], ny = -(b[0] - a[0]);
    const len = Math.hypot(nz, ny);
    nz /= len; ny /= len;
    if (nz * (cz - a[0]) + ny * (cy - a[1]) > 0) { nz = -nz; ny = -ny; }
    return { z: a[0], y: a[1], nz, ny };
  });
})();
// trough slot geometry: bisector of the V, and how far a ball sits from its bottom
const TROUGH = (() => {
  const [f, v, w] = HIVE.POLY;
  const u1 = [f[0] - v[0], f[1] - v[1]], u2 = [w[0] - v[0], w[1] - v[1]];
  const n1 = Math.hypot(...u1), n2 = Math.hypot(...u2);
  const a = [u1[0] / n1, u1[1] / n1], b = [u2[0] / n2, u2[1] / n2];
  const half = Math.acos(a[0] * b[0] + a[1] * b[1]) / 2;
  const bz = a[0] + b[0], by = a[1] + b[1], bl = Math.hypot(bz, by);
  return { z: v[0], y: v[1], bz: bz / bl, by: by / bl, k: 1 / Math.sin(half) };
})();

const hiveSign = (al) => (al === 'BLUE' ? 1 : -1);
function rotYZ(y, z, ang, py = HIVE.PIVOT_Y, pz = HIVE.PIVOT_Z) {
  const dy = y - py, dz = z - pz, c = Math.cos(ang), s = Math.sin(ang);
  return [py + dy * c - dz * s, pz + dy * s + dz * c];
}
const mirrorZ = (z) => 2 * HIVE.PIVOT_Z - z;
/** world point → basket-0 rest coordinates of basket i of alliance al's HIVE at seesaw angle ang */
function worldToBasket(al, ang, i, x, y, z) {
  const s = hiveSign(al);
  if (i === 0) { const [ly, lz] = rotYZ(y, s * z, -ang); return [s * x, ly, lz]; }
  const [ly, lz] = rotYZ(y, s * z, -ang - B_ANGLE);
  return [s * x, ly, mirrorZ(lz)];
}
function basketToWorld(al, ang, i, lx, ly, lz) {
  const s = hiveSign(al);
  const [y, z] = i === 0 ? rotYZ(ly, lz, ang) : rotYZ(ly, mirrorZ(lz), ang + B_ANGLE);
  return [s * lx, y, s * z];
}
/** a direction (no pivot) basket → world */
function basketDirToWorld(al, ang, i, dx, dy, dz) {
  const s = hiveSign(al);
  const [y, z] = i === 0 ? rotYZ(dy, dz, ang, 0, 0) : rotYZ(dy, -dz, ang + B_ANGLE, 0, 0);
  return [s * dx, y, s * z];
}
/** signed distance from (z, y) to the basket cross-section (negative = inside) + the closest face */
function basketDist(z, y) {
  let best = -Infinity, edge = 0;
  HIVE_EDGES.forEach((e, i) => {
    const d = e.nz * (z - e.z) + e.ny * (y - e.y);
    if (d > best) { best = d; edge = i; }
  });
  return { d: best, edge };
}

export const otherAlliance = (a) => (a === 'RED' ? 'BLUE' : 'RED');
const inRect = (x, z, r) => x >= r.minX && x <= r.maxX && z >= r.minZ && z <= r.maxZ;

// Penalties and timing follow the official BIOBUZZ game manual (Section 10.6 / 11):
//   VERBAL WARNING = no effect on the game · MINOR FOUL = 5 pts · MAJOR FOUL = 20 pts to the
//   opponent · a 2nd YELLOW CARD = RED CARD. MOMENTARY ≈ under 3 s, CONTINUOUS ≈ over 10 s,
//   REPEATED = more than once in a MATCH. STRATEGIC = done to gain an advantage (deliberate or
//   reckless); accidents are never STRATEGIC, but several warnings for the same thing in one
//   MATCH get a robot "additional scrutiny" (here: the 3rd one is judged STRATEGIC).
export const RULES = {
  MOMENTARY_S: 3,
  CONTINUOUS_S: 10,
  WARNINGS_BEFORE_STRATEGIC: 3,
  // G421 PINS: 3-count; ends once robots are 2 ft apart (or either moved 2 ft from where the
  // pin started) for more than 3 s; pauses meanwhile
  PIN_COUNT_S: 3,
  PIN_SEPARATE_M: 0.61,
  PIN_END_S: 3,
  // G205 egregious: a robot racking up this many fouls in one MATCH (e.g. pin after pin) is
  // "deliberately violating a rule because the benefit outweighs the penalty" → YELLOW CARD
  EGREGIOUS_FOULS: 5,
};

// Robot-contact tuning (see _robotContactFouls)
export const CONTACT = {
  TOUCH_MARGIN: 0.02, // m — bumpers this close count as touching
  PIN_SPEED: 0.15,    // m/s — a robot trying to drive but moving slower than this is stuck
};

function robotCorners(r) {
  const out = [];
  for (const sx of [-1, 1]) for (const sz of [-1, 1]) {
    out.push([r.pos.x + r.fwd.x * r.halfX * sx + r.right.x * r.halfZ * sz, r.pos.z + r.fwd.z * r.halfX * sx + r.right.z * r.halfZ * sz]);
  }
  return out;
}

/** Two robot rectangles within margin of each other (separating-axis test). */
function robotsTouching(a, b, margin = 0) {
  const dx = b.pos.x - a.pos.x, dz = b.pos.z - a.pos.z;
  if (dx * dx + dz * dz > 1) return false;
  for (const [ax, az] of [[a.fwd.x, a.fwd.z], [a.right.x, a.right.z], [b.fwd.x, b.fwd.z], [b.right.x, b.right.z]]) {
    const ra = a.halfX * Math.abs(a.fwd.x * ax + a.fwd.z * az) + a.halfZ * Math.abs(a.right.x * ax + a.right.z * az);
    const rb = b.halfX * Math.abs(b.fwd.x * ax + b.fwd.z * az) + b.halfZ * Math.abs(b.right.x * ax + b.right.z * az);
    if (Math.abs(dx * ax + dz * az) > ra + rb + margin) return false;
  }
  return true;
}

function robotTouchesCircle(r, cx, cz, radius) {
  const dx = cx - r.pos.x, dz = cz - r.pos.z;
  const lx = dx * r.fwd.x + dz * r.fwd.z, lz = dx * r.right.x + dz * r.right.z;
  const qx = Math.max(-r.halfX, Math.min(r.halfX, lx)), qz = Math.max(-r.halfZ, Math.min(r.halfZ, lz));
  return Math.hypot(lx - qx, lz - qz) < radius;
}

const PRELOAD_MAX = 4; // spare preload pieces per robot slot (CONFIG.PRELOAD_POLLEN can't go above this)

// Official starting locations (from the field CAD). BLUE half listed; RED is the
// 180° rotation with Nectar color swapped.
function buildSpawnTable() {
  const blue = [];
  // 4 Pollen pre-stacked in each FLOWER on the BLUE half
  for (const f of [FIELD.FLOWERS[0], FIELD.FLOWERS[1]]) {
    for (let i = 0; i < 4; i++) blue.push({ type: 'POLLEN', color: 'YELLOW', where: 'flower', x: f.x, y: 0, z: f.z });
  }
  // 4 Pollen lined up along the wall in the corner
  for (const x of [1.539, 1.613, 1.686, 1.76]) blue.push({ type: 'POLLEN', color: 'YELLOW', where: 'field', x, y: 0.036, z: -1.76 });
  // Human-player artifact tray (outside the BLUE wall): 8 Pollen + 5 Nectar
  for (let i = 0; i < 8; i++) blue.push({ type: 'POLLEN', color: 'YELLOW', where: 'tray', x: 1.855, y: 0.021, z: 0.671 + 0.0711 * i });
  for (const [x, z] of [[1.869, 0], [1.869, 0.092], [1.869, -0.092], [1.948, 0.046], [1.948, -0.046]]) {
    blue.push({ type: 'NECTAR', color: 'BLUE', where: 'tray', x, y: 0.034, z });
  }
  // Robot preloads: extra POLLEN each robot starts the match holding (up to 2 robots per
  // alliance). Unused ones wait hidden off the field.
  for (let i = 0; i < 2 * PRELOAD_MAX; i++) blue.push({ type: 'POLLEN', color: 'YELLOW', where: 'preload', x: 0, y: -5, z: 0 });
  // 3 Nectar preloaded in the BLUE HIVE (resting cell)
  for (const x of [0.35, 0.442, 0.534]) blue.push({ type: 'NECTAR', color: 'BLUE', where: 'hive', x, y: 1.268, z: -0.241 });

  blue.forEach((s) => (s.alliance = 'BLUE'));
  const red = blue.map((s) => ({ ...s, x: -s.x, z: -s.z, color: s.color === 'BLUE' ? 'RED' : s.color, alliance: 'RED' }));
  return [...red, ...blue];
}

// =============================================================================
//  BioBuzzGame
// =============================================================================
export class BioBuzzGame {
  /**
   * @param {THREE.Scene} scene
   * @param {{alliance:'RED'|'BLUE', onToast:(t:{kind:string,text:string})=>void, onResetRobots:()=>void}} opts
   *   alliance       = the human driver's alliance
   *   onResetRobots  = put every robot back on its start pose (called on match / field reset)
   */
  constructor(scene, { alliance = 'RED', onToast = () => {}, onResetRobots = () => {} } = {}) {
    this.scene = scene;
    this.alliance = alliance;
    this.opponent = otherAlliance(alliance);
    this.onToast = onToast;
    this.onResetRobots = onResetRobots;
    this.robots = []; // every robot on the field (see addRobot)
    // CPU referee: calls every foul the rules detect and hands out cards.
    //   on = false → no fouls are called at all (free practice); manual calls still work.
    this.ref = { on: true, tally: new Map(), warnings: new Map(), carded: new Map() };
    this.onRefCall = () => {}; // ({ kind: 'FOUL'|'YELLOW'|'RED', alliance, rule, text }) — e.g. to animate a referee

    this.group = new THREE.Group();
    this.group.name = 'BIOBUZZ_game_elements';
    scene.add(this.group);

    this.mode = 'MATCH';   // 'MATCH' | 'PRACTICE'
    this.phase = 'IDLE';   // IDLE | AUTO | TRANSITION | TELEOP | POST | PRACTICE
    this.phaseTime = 0;    // seconds remaining in current phase
    this.elapsed = 0;      // practice clock (counts up)
    this.postTime = 0;

    this.pieces = [];
    this.flowers = FIELD.FLOWERS.map((f) => ({ ...f, stack: [] }));
    this.hives = {
      BLUE: { alliance: 'BLUE', cells: [{ pieces: [] }, { pieces: [] }], up: 0, angle: 0, target: 0 },
      RED: { alliance: 'RED', cells: [{ pieces: [] }, { pieces: [] }], up: 0, angle: 0, target: 0 },
    };
    this.finalBreakdown = null;
    this._feedTimer = { RED: 0, BLUE: 0 };

    this._buildMaterials();
    this._buildStructureOverlays();
    this._spawnAll();
    this._resetScores();
    this.resetField();
  }

  // ---------------------------------------------------------------------------
  //  Robots
  //  A robot is a plain object the caller keeps up to date every step:
  //    { id, name, alliance, isPlayer, pos, vel, omega, fwd, right, halfX, halfZ,
  //      frontExt, height, intakeOn, reverseOn, inputActive, holdLimit?,
  //      driveDir? (unit world direction it's being driven in, or null) }
  //  addRobot() adds the per-robot game state: hopper, LEAVE/G404 flags, timers.
  // ---------------------------------------------------------------------------
  addRobot(r) {
    Object.assign(r, {
      hopper: [], start: { x: r.pos.x, z: r.pos.z }, leaveScored: false, g404: false,
      overLimit: false, depolTimer: 0, ejectTimer: 0, depollinating: null,
    });
    this.robots.push(r);
    return r;
  }

  removeRobot(r) {
    const i = this.robots.indexOf(r);
    if (i < 0) return;
    this.robots.splice(i, 1);
    // anything it was holding drops to the floor where it stood
    for (const p of r.hopper.splice(0)) {
      p.state = 'free';
      p.pos.set(r.pos.x, p.radius, r.pos.z);
      p.vel.set(0, 0, 0);
    }
    r.depollinating = null;
  }

  get player() { return this.robots.find((r) => r.isPlayer) || null; }

  _isPlayerPiece(p) { return !!this.player && p.lastRobot === this.player.id; }

  // ---------------------------------------------------------------------------
  //  Setup
  // ---------------------------------------------------------------------------
  _buildMaterials() {
    this.geo = {
      POLLEN: new THREE.SphereGeometry(PIECE_SPECS.POLLEN.radius, 24, 16),
      NECTAR: new THREE.SphereGeometry(PIECE_SPECS.NECTAR.radius, 28, 18),
    };
    this.mat = {
      YELLOW: new THREE.MeshStandardMaterial({ color: 0xffd21a, roughness: 0.55, emissive: 0x332600, emissiveIntensity: 0.4 }),
      RED: new THREE.MeshStandardMaterial({ color: 0xe0242c, roughness: 0.35, emissive: 0x300000, emissiveIntensity: 0.4 }),
      BLUE: new THREE.MeshStandardMaterial({ color: 0x2266ee, roughness: 0.35, emissive: 0x000a30, emissiveIntensity: 0.4 }),
    };
  }

  _buildStructureOverlays() {
    // FLOWER ownership rings (gray = unowned, red/blue = top-most Nectar owner)
    this.flowerRings = this.flowers.map((f) => {
      const ring = new THREE.Mesh(
        new THREE.TorusGeometry(FIELD.FLOWER_RADIUS + 0.012, 0.01, 8, 32),
        new THREE.MeshBasicMaterial({ color: 0x888888 }),
      );
      ring.rotation.x = Math.PI / 2;
      ring.position.set(f.x, FIELD.FLOWER_TOP + 0.01, f.z);
      this.group.add(ring);
      return ring;
    });
  }

  _spawnAll() {
    for (const home of buildSpawnTable()) {
      const spec = PIECE_SPECS[home.type];
      const mesh = new THREE.Mesh(this.geo[home.type], this.mat[home.color]);
      mesh.castShadow = true;
      mesh.receiveShadow = true;
      this.group.add(mesh);
      this.pieces.push({
        type: home.type, color: home.color, alliance: home.alliance, home,
        radius: spec.radius, mass: spec.mass, weight: spec.weight,
        restitution: spec.restitution, rollFriction: spec.rollFriction,
        mesh, pos: mesh.position, vel: new THREE.Vector3(), prev: new THREE.Vector3(),
        state: 'free', launched: false, lastAlliance: null, ignoreRobot: 0, ignoreIntake: 0, ignoreHive: 0,
      });
    }
  }

  _resetScores() {
    const blank = () => ({ auto: 0, teleop: 0, endgame: 0, foul: 0, yellow: 0, red: false, log: [] });
    this.scores = { RED: blank(), BLUE: blank() };
    this.flags = { final60: false };
    if (this.ref) { this.ref.tally = new Map(); this.ref.warnings = new Map(); this.ref.carded = new Map(); }
    this.finalBreakdown = null;
    for (const r of this.robots) Object.assign(r, { leaveScored: false, g404: false, g404T: 0, overLimit: false, overT: 0, overLong: 0, over6: false, g402: false, yellowCards: 0 });
    this._contacts = new Map();
  }

  /** Put every game element back at its official starting location. */
  resetField() {
    for (const r of this.robots) { r.hopper.length = 0; r.depollinating = null; r.depolTimer = 0; }
    this.flowers.forEach((f) => (f.stack.length = 0));
    for (const h of Object.values(this.hives)) {
      h.cells.forEach((c) => (c.pieces.length = 0));
      h.up = 0;          // CAD rest pose: basket 0 high, holding the 3 preloaded NECTAR
      h.angle = h.target = 0;
    }
    for (const p of this.pieces) {
      const h = p.home;
      p.vel.set(0, 0, 0);
      p.launched = false;
      p.lastAlliance = null;
      p.lastRobot = null;
      p.ignoreRobot = p.ignoreIntake = p.ignoreHive = 0;
      p.mesh.visible = true;
      if (h.where === 'flower') {
        p.state = 'flower';
        this._nearestFlower(h.x, h.z).stack.push(p);
      } else if (h.where === 'hive') {
        p.state = 'hive';
        this.hives[h.alliance].cells[0].pieces.push(p); // the high basket at rest
      } else if (h.where === 'preload') {
        p.state = 'unused';           // handed out below
        p.mesh.visible = false;
        p.pos.set(h.x, h.y, h.z);
      } else if (h.where === 'tray') {
        p.state = 'staged';
        p.pos.set(h.x, h.y, h.z);
      } else {
        p.state = 'free';
        p.pos.set(h.x, p.radius, h.z);
      }
    }
    this._handOutPreloads();
    this.flowers.forEach((f) => this._updateFlower(f, 0, true));
    Object.values(this.hives).forEach((h) => this._layoutHive(h, 1));
  }

  /** Every robot on the field starts holding CONFIG.PRELOAD_POLLEN of its alliance's preload POLLEN. */
  _handOutPreloads() {
    const n = Math.max(0, Math.min(PRELOAD_MAX, CONFIG.PRELOAD_POLLEN | 0));
    for (const alliance of ['RED', 'BLUE']) {
      const spare = this.pieces.filter((p) => p.home.where === 'preload' && p.alliance === alliance);
      const robots = this.robots.filter((r) => r.alliance === alliance);
      for (const r of robots) {
        for (let i = 0; i < n && spare.length; i++) {
          const p = spare.shift();
          p.state = 'held';
          p.mesh.visible = true;
          r.hopper.push(p);
        }
      }
    }
  }

  _nearestFlower(x, z) {
    let best = this.flowers[0], bd = Infinity;
    for (const f of this.flowers) {
      const d = Math.hypot(f.x - x, f.z - z);
      if (d < bd) { bd = d; best = f; }
    }
    return best;
  }

  // ---------------------------------------------------------------------------
  //  Match flow
  // ---------------------------------------------------------------------------
  setMode(mode) {
    this.mode = mode;
    this._fullReset();
    this.toast('info', mode === 'MATCH'
      ? 'FULL MATCH MODE — press A to start AUTO'
      : 'INFINITE FREE-DRIVE PRACTICE — scores shown live, A resets the field');
  }

  toggleMode() { this.setMode(this.mode === 'MATCH' ? 'PRACTICE' : 'MATCH'); }

  _fullReset() {
    this.resetCount = (this.resetCount || 0) + 1; // lets robots tell one match/field reset from the next
    this._resetScores();
    this.resetField();
    this.phase = this.mode === 'MATCH' ? 'IDLE' : 'PRACTICE';
    this.phaseTime = 0;
    this.elapsed = 0;
    this.postTime = 0;
    this._feedTimer = { RED: 4, BLUE: 4 };
    this.onResetRobots();
    for (const r of this.robots) r.start = { x: r.pos.x, z: r.pos.z };
  }

  /** A button: start the match / reset it. */
  startOrReset() {
    if (this.mode === 'PRACTICE') {
      this._fullReset();
      this.toast('info', 'Practice field reset');
      return;
    }
    if (this.phase === 'IDLE') {
      this._fullReset();
      this.phase = 'AUTO';
      this.phaseTime = TIMING.AUTO;
      this.toast('info', 'AUTO — GO! (0:30)');
    } else {
      this._fullReset();
      this.toast('info', 'Match reset — press A to start');
    }
  }

  robotEnabled() {
    return !(this.mode === 'MATCH' && this.phase === 'TRANSITION');
  }

  /** CPU robots only drive while the match is actually running (or in practice). */
  cpuEnabled() {
    return this.mode === 'PRACTICE' || this.phase === 'AUTO' || this.phase === 'TELEOP';
  }

  /** Seconds left in the current phase (Infinity in practice / idle). */
  timeLeft() {
    return this.mode === 'MATCH' && (this.phase === 'AUTO' || this.phase === 'TELEOP') ? this.phaseTime : Infinity;
  }

  scoringActive() {
    return this.phase === 'AUTO' || this.phase === 'TELEOP' || this.phase === 'PRACTICE';
  }

  flowersOpen() {
    if (this.mode === 'PRACTICE') return true;
    if (this.phase === 'AUTO' || this.phase === 'TRANSITION') return false;
    if (this.phase === 'TELEOP') return this.phaseTime <= TIMING.FINAL;
    return true; // IDLE / POST: no early-flower foul (G404 covers post-buzzer)
  }

  _bucket() { return this.phase === 'AUTO' ? 'auto' : 'teleop'; }

  _advanceClock(dt) {
    if (this.mode === 'PRACTICE') { this.elapsed += dt; return; }
    if (this.phase === 'POST') { this.postTime += dt; return; }
    if (this.phase === 'IDLE') return;

    this.phaseTime -= dt;
    if (this.phase === 'TELEOP' && !this.flags.final60 && this.phaseTime <= TIMING.FINAL) {
      this.flags.final60 = true;
      this.toast('info', 'FINAL 60 SECONDS — FLOWER scoring is OPEN!');
    }
    if (this.phaseTime > 0) return;

    if (this.phase === 'AUTO') {
      this._endAuto();
      this.phase = 'TRANSITION';
      this.phaseTime += TIMING.TRANSITION;
      this.toast('info', 'TRANSITION — robots disabled, drivers pick up controllers');
    } else if (this.phase === 'TRANSITION') {
      this.phase = 'TELEOP';
      this.phaseTime += TIMING.TELEOP;
      this.toast('info', 'TELEOP — DRIVERS GO! (2:00)');
    } else if (this.phase === 'TELEOP') {
      this.phaseTime = 0;
      this._endMatch();
    }
  }

  _endAuto() {
    for (const r of this.robots) {
      if (!this._robotInRect(r, FIELD.ZONES[r.alliance].loading)) continue;
      this.scores[r.alliance].auto += POINTS.PARK_AUTO;
      this.toast('score', `${r.name}: AUTO PARK in LOADING ZONE +${POINTS.PARK_AUTO} ${r.alliance}`);
    }
  }

  _endMatch() {
    const b = this.assessEndgame();
    this.scores.RED.endgame = b.RED.total;
    this.scores.BLUE.endgame = b.BLUE.total;
    this.finalBreakdown = b;
    this.phase = 'POST';
    this.postTime = 0;
    const s = this.getScoreboard();
    this.toast('info', `🔔 MATCH OVER — RED ${s.RED.total} : BLUE ${s.BLUE.total}`);
    for (const al of ['RED', 'BLUE']) {
      const x = b[al];
      if (x.total) this.toast('score', `${al} endgame: park ${x.park} · hive ${x.hive} · flower ${x.flower} · garden ${x.garden}`);
    }
  }

  // ---------------------------------------------------------------------------
  //  Scoring
  // ---------------------------------------------------------------------------
  _robotInRect(robot, r) {
    // all four bumper corners inside the zone
    for (const sx of [-1, 1]) for (const sz of [-1, 1]) {
      const x = robot.pos.x + robot.fwd.x * robot.halfX * sx + robot.right.x * robot.halfZ * sz;
      const z = robot.pos.z + robot.fwd.z * robot.halfX * sx + robot.right.z * robot.halfZ * sz;
      if (!inRect(x, z, r)) return false;
    }
    return true;
  }

  /** End-of-match assessment (also used as the live projection in practice). */
  assessEndgame() {
    const res = {
      RED: { park: 0, hive: 0, flower: 0, garden: 0, total: 0 },
      BLUE: { park: 0, hive: 0, flower: 0, garden: 0, total: 0 },
    };
    for (const r of this.robots) {
      if (this._robotInRect(r, FIELD.ZONES[r.alliance].loading)) res[r.alliance].park += POINTS.PARK_END;
    }

    for (const h of Object.values(this.hives)) {
      res[h.alliance].hive += h.cells[h.up].pieces.length * POINTS.HIVE_CELL;
    }
    for (const f of this.flowers) {
      const q = this._qualifying(f);                     // between middle & top ring, max 7
      const nectars = q.filter((p) => p.type === 'NECTAR');
      if (!nectars.length) continue;                     // no Nectar → nobody owns it
      const owner = nectars[nectars.length - 1].color;   // top-most qualifying Nectar owns it
      res[owner].flower += q.length * POINTS.FLOWER_PIECE; // +2 for EVERY qualifying element
      const bottom = nectars[0].color;                   // bottom-most qualifying Nectar
      res[bottom].flower += POINTS.FLOWER_BOTTOM_NECTAR;
    }
    for (const p of this.pieces) {
      if (p.state !== 'free' || p.pos.y > 0.12) continue;
      for (const al of ['RED', 'BLUE']) {
        if (inRect(p.pos.x, p.pos.z, FIELD.ZONES[al].garden)) res[al].garden += POINTS.GARDEN;
      }
    }
    for (const al of ['RED', 'BLUE']) {
      const r = res[al];
      r.total = r.park + r.hive + r.flower + r.garden;
    }
    return res;
  }

  getScoreboard() {
    const live = this.mode === 'PRACTICE' ? this.assessEndgame() : null;
    const out = {};
    for (const al of ['RED', 'BLUE']) {
      const s = this.scores[al];
      const liveEnd = live ? live[al].total : 0;
      const endgame = live ? liveEnd : s.endgame;
      const raw = s.auto + s.teleop + endgame + s.foul;
      out[al] = { ...s, endgame, live: !!live, total: s.red ? 0 : raw, dq: s.red };
    }
    return out;
  }

  getClock() {
    const fmt = (t) => {
      const s = Math.max(0, Math.ceil(t));
      return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;
    };
    switch (this.phase) {
      case 'PRACTICE': return { badge: 'PRACTICE', time: fmt(this.elapsed), sub: '∞ Free-drive · A resets field', cls: 'practice' };
      case 'IDLE': return { badge: 'PRE-MATCH', time: '0:30', sub: 'Press A (or Enter) to start AUTO', cls: 'idle' };
      case 'AUTO': return { badge: 'AUTO', time: fmt(this.phaseTime), sub: 'LEAVE +3 · PARK +5 · HIVE TIP +20', cls: 'auto' };
      case 'TRANSITION': return { badge: 'TRANSITION', time: fmt(this.phaseTime), sub: 'Robots disabled', cls: 'transition' };
      case 'TELEOP': {
        const final = this.phaseTime <= TIMING.FINAL;
        return {
          badge: final ? 'TELEOP · FINAL 60' : 'TELEOP',
          time: fmt(this.phaseTime),
          sub: final ? '🌼 FLOWERS OPEN' : `Flowers unlock in ${fmt(this.phaseTime - TIMING.FINAL)}`,
          cls: final ? 'final' : 'teleop',
        };
      }
      case 'POST': return { badge: 'MATCH OVER', time: '0:00', sub: 'Press A to reset', cls: 'post' };
      default: return { badge: '', time: '', sub: '', cls: '' };
    }
  }

  // ---------------------------------------------------------------------------
  //  Fouls & cards
  // ---------------------------------------------------------------------------
  /**
   * committing alliance commits a foul → points go to the OPPONENT.
   * robot (optional) = which robot did it, so the CPU referee can card repeat offenders.
   * manual = called from the referee buttons (works even with the CPU referee off).
   */
  /**
   * The CPU referee sees a rule broken and applies the manual's penalty for it.
   *   o.base      'WARNING' (most rules: VERBAL WARNING unless STRATEGIC) or 'MAJOR' (always a foul)
   *   o.strategic whether the ref judges it STRATEGIC (o.why = what it saw)
   *   o.card      STRATEGIC also gets a YELLOW CARD (once per rule per MATCH, as the manual says)
   * A VERBAL WARNING changes nothing in the game, but repeat warnings for the same rule in one
   * MATCH make the ref judge the next one STRATEGIC.
   */
  call(rule, robot, text, o = {}) {
    if (!this.ref.on) return;
    const al = robot.alliance;
    let strategic = !!o.strategic, why = strategic ? o.why : '';
    if (!strategic && o.base !== 'MAJOR' && !o.noScrutiny) {
      let w = this.ref.warnings.get(robot.id);
      if (!w) { w = {}; this.ref.warnings.set(robot.id, w); }
      w[rule] = (w[rule] || 0) + 1;
      if (w[rule] >= RULES.WARNINGS_BEFORE_STRATEGIC) {
        w[rule] = 0; strategic = true;
        why = `REPEATED after ${RULES.WARNINGS_BEFORE_STRATEGIC - 1} warnings`;
      }
    }
    robot.refCalls = (robot.refCalls || 0) + 1; // CPU drive teams watch this and ease off
    if (strategic || o.base === 'MAJOR') {
      robot.refFouls = (robot.refFouls || 0) + 1;
      this.foul(al, 'MAJOR', rule, why ? `${text} — STRATEGIC: ${why}` : text, robot);
      if (strategic && o.card !== false) {
        const done = (this.ref.carded.get(robot.id) || new Set());
        this.ref.carded.set(robot.id, done);
        if (!done.has(rule)) { done.add(rule); this.card(al, 'YELLOW', robot, `${rule} STRATEGIC`); }
      }
      return;
    }
    const n = this.ref.warnings.get(robot.id)?.[rule] || 0;
    this.toast('warn', `🗣️ ${rule} VERBAL WARNING · ${robot.name} (${al}) — ${text} · no penalty${n ? ` (warning ${n})` : ''}`);
    this.onRefCall({ kind: 'WARNING', alliance: al, rule, text });
  }

  foul(committing, kind, rule, text, robot = null, manual = false) {
    if (!this.ref.on && !manual) return;
    const opp = otherAlliance(committing);
    const pts = kind === 'MAJOR' ? POINTS.MAJOR : POINTS.MINOR;
    this.scores[opp].foul += pts;
    this.scores[committing].log.push(`${rule} ${kind}`);
    this.toast('foul', `🧑‍⚖️ ${rule} ${kind} FOUL · ${committing} — ${text} (+${pts} ${opp})`);
    this.onRefCall({ kind: 'FOUL', alliance: committing, rule, text });
    if (robot && this.ref.on) this._refJudge(robot);
  }

  /** G205: a robot that keeps fouling all MATCH (RULES.EGREGIOUS_FOULS) gets a YELLOW CARD; doing it again → 2nd YELLOW = RED. */
  _refJudge(robot) {
    let t = this.ref.tally.get(robot.id);
    if (!t) { t = { fouls: 0 }; this.ref.tally.set(robot.id, t); }
    t.fouls++;
    if (t.fouls % RULES.EGREGIOUS_FOULS === 0) {
      this.card(robot.alliance, 'YELLOW', robot, `G205 egregious: ${robot.name} has ${t.fouls} fouls this match`);
    }
  }

  _robotById(id) { return this.robots.find((r) => r.id === id) || null; }

  /** Cards. With a robot: its 2nd YELLOW is a RED. Without (manual): the alliance's 2nd YELLOW is a RED. */
  card(alliance, color, robot = null, reason = '') {
    const s = this.scores[alliance];
    const why = reason ? ` — ${reason}` : '';
    if (color === 'YELLOW') {
      s.yellow += 1;
      const second = robot ? (robot.yellowCards = (robot.yellowCards || 0) + 1) >= 2 : s.yellow >= 2;
      if (second && !s.red) {
        s.red = true;
        this.toast('foul', `🟥 ${robot ? robot.name : alliance}: second YELLOW CARD = RED CARD · ${alliance} disqualified, score 0${why}`);
        this.onRefCall({ kind: 'RED', alliance, rule: 'CARD', text: reason });
      } else {
        this.toast('foul', `🟨 YELLOW CARD · ${robot ? `${robot.name} (${alliance})` : alliance}${why}`);
        this.onRefCall({ kind: 'YELLOW', alliance, rule: 'CARD', text: reason });
      }
    } else {
      s.red = true;
      this.toast('foul', `🟥 RED CARD · ${robot ? `${robot.name} (${alliance})` : alliance} — disqualified, score 0${why}`);
      this.onRefCall({ kind: 'RED', alliance, rule: 'CARD', text: reason });
    }
  }

  toast(kind, text) { this.onToast({ kind, text }); }

  // ---------------------------------------------------------------------------
  //  Robot interactions
  // ---------------------------------------------------------------------------
  /** Launch / drop a piece from robot's hopper (default: the first). Returns the piece or null. */
  launchHeld(robot, position, velocity, index = 0) {
    const [p] = robot.hopper.splice(index, 1);
    if (!p) return null;
    p.state = 'free';
    p.pos.copy(position);
    p.vel.copy(velocity);
    p.launched = true;
    p.lastAlliance = robot.alliance;
    p.lastRobot = robot.id;
    p.ignoreRobot = 0.3;
    p.ignoreIntake = 1.0;
    return p;
  }

  /** Human player rolls the next tray piece into the LOADING ZONE (P key for your alliance). */
  feedHumanPlayer(alliance = this.alliance, quiet = false) {
    const p = this.pieces.find((q) => q.state === 'staged' && q.alliance === alliance);
    if (!p) { if (!quiet) this.toast('info', 'Human player tray is empty'); return null; }
    const z = FIELD.ZONES[alliance].loading;
    const sx = alliance === 'RED' ? 1 : -1;
    p.state = 'free';
    p.pos.set((z.minX + z.maxX) / 2, 0.3, (z.minZ + z.maxZ) / 2);
    p.vel.set(0.4 * sx, 0, 0);
    p.launched = false;
    if (!quiet) this.toast('info', `Human player fed a ${p.type} into the LOADING ZONE`);
    return p;
  }

  /** The CPU alliance's human player feeds a piece every few seconds during TELEOP. */
  _cpuHumanPlayers(dt) {
    if (!(this.phase === 'TELEOP' || this.phase === 'PRACTICE')) return;
    for (const al of ['RED', 'BLUE']) {
      if (al === this.alliance && this.player) continue; // your alliance: you press P
      if (!this.robots.some((r) => r.alliance === al)) continue;
      this._feedTimer[al] -= dt;
      if (this._feedTimer[al] > 0) continue;
      this._feedTimer[al] = 7 + Math.random() * 4;
      // don't drop it on top of a robot sitting in the zone
      const z = FIELD.ZONES[al].loading;
      const busy = this.robots.some((r) => inRect(r.pos.x, r.pos.z, z));
      if (!busy) this.feedHumanPlayer(al, true);
    }
  }

  _intake(p, robot) {
    p.state = 'held';
    p.vel.set(0, 0, 0);
    p.lastAlliance = robot.alliance;
    p.lastRobot = robot.id;
    p.launched = false;
    robot.hopper.push(p);
  }

  _holdMax(robot) { return robot.holdLimit ?? CONFIG.HOPPER_PHYSICAL_MAX; }

  _eject(robot) {
    const p = robot.hopper.pop();
    if (!p) return;
    const d = robot.halfX + 0.06 + p.radius;
    p.state = 'free';
    p.pos.set(robot.pos.x + robot.fwd.x * d, p.radius + 0.02, robot.pos.z + robot.fwd.z * d);
    p.vel.copy(robot.fwd).multiplyScalar(1.4).add(robot.vel);
    p.vel.y = 0;
    p.launched = true;
    p.lastAlliance = robot.alliance;
    p.lastRobot = robot.id;
    p.ignoreIntake = 0.8;
    p.ignoreRobot = 0.12;
  }

  // ---------------------------------------------------------------------------
  //  Main update (call every physics step, after moving the robots)
  // ---------------------------------------------------------------------------
  update(dt) {
    this._advanceClock(dt);
    this._cpuHumanPlayers(dt);

    for (const r of this.robots) {
      // Intake reverse / spit out
      r.ejectTimer -= dt;
      if (r.reverseOn && r.hopper.length && r.ejectTimer <= 0) {
        this._eject(r);
        r.ejectTimer = 0.25;
      }
      this._depollinate(dt, r);
    }
    // Flower stack gravity
    for (const f of this.flowers) this._updateFlower(f, dt);

    // Physics (2 substeps for stable bounces)
    const steps = 2;
    for (let i = 0; i < steps; i++) this._stepPhysics(dt / steps);

    // HIVE tip animation & stacked layouts
    for (const h of Object.values(this.hives)) this._layoutHive(h, 1 - Math.exp(-dt / 0.12));
    this._updateFlowerRings();

    for (const r of this.robots) {
      // G407 — no more than 4 at a time. VERBAL WARNING; STRATEGIC (MAJOR + YELLOW) = holding 6+,
      // or REPEATED greater-than-MOMENTARY control of 5+. Briefly having 5 isn't strategic.
      const n = r.hopper.length, lim = CONFIG.POSSESSION_LIMIT;
      const over = n > lim;
      const live = this.phase === 'AUTO' || this.phase === 'TELEOP';
      if (over && !r.overLimit) {
        r.overT = 0; r.overLongCounted = false;
        this.call('G407', r, `${r.name}: controlling ${n} elements (limit ${lim})`, { strategic: n >= lim + 2, why: `controlling ${lim + 2}+`, noScrutiny: true });
      } else if (over && live) {
        r.overT += dt;
        if (!r.overLongCounted && r.overT > RULES.MOMENTARY_S) {
          r.overLongCounted = true;
          r.overLong = (r.overLong || 0) + 1;
          if (r.overLong >= 2) this.call('G407', r, `${r.name}: kept ${n} elements for more than ${RULES.MOMENTARY_S} s`, { strategic: true, why: 'REPEATED more-than-MOMENTARY control of 5+' });
        }
        if (n >= lim + 2 && !r.over6) { r.over6 = true; this.call('G407', r, `${r.name}: controlling ${n} elements (limit ${lim})`, { strategic: true, why: `controlling ${lim + 2}+` }); }
      }
      if (!over) r.over6 = false;
      r.overLimit = over;

      // LEAVE (AUTO) — per robot
      if (this.phase === 'AUTO' && !r.leaveScored && r.start) {
        const d = Math.hypot(r.pos.x - r.start.x, r.pos.z - r.start.z);
        if (d > 0.3) {
          r.leaveScored = true;
          this.scores[r.alliance].auto += POINTS.LEAVE;
          if (r.isPlayer) this.toast('score', `LEAVE +${POINTS.LEAVE}`);
        }
      }

      // G404 — motionless after the end of TELEOP (G403, the AUTO → TELEOP transition, can't
      // happen here: robots are disabled then). VERBAL WARNING; STRATEGIC (MAJOR + YELLOW) if it
      // keeps going past MOMENTARY.
      if (this.phase === 'POST' && this.postTime > 0.3 && r.inputActive && r.g404 !== 2) {
        r.g404T = (r.g404T || 0) + dt;
        if (!r.g404) { r.g404 = 1; this.call('G404', r, `${r.name} had powered movement after the end of TELEOP`, { noScrutiny: true }); }
        else if (r.g404T > RULES.MOMENTARY_S) { r.g404 = 2; this.call('G404', r, `${r.name} kept moving after the end of TELEOP`, { strategic: true, why: `still moving after ${RULES.MOMENTARY_S} s` }); }
      }
    }

    this._robotContactFouls(dt);
  }

  // ---------------------------------------------------------------------------
  //  Robot-to-robot contact fouls (standard FTC robot-interaction rules)
  //    PINNING     — holding an opponent against the wall / HIVE frame / a FLOWER /
  //                  another robot while it tries to drive away: MINOR per 3 s.
  //    ZONE CONTACT — touching an opponent that is in its own LOADING ZONE: MINOR;
  //                  in the last ENDGAME_S of TELEOP it is MAJOR and the fouled
  //                  robot is credited as parked.
  //    AUTO INTERFERENCE — touching an opponent on ITS half of the field in AUTO: MAJOR.
  // ---------------------------------------------------------------------------
  _robotContactFouls(dt) {
    // how fast each robot is actually moving (smoothed), to tell "stuck" from "free"
    for (const r of this.robots) {
      if (!r._lastPos) r._lastPos = { x: r.pos.x, z: r.pos.z };
      const v = Math.hypot(r.pos.x - r._lastPos.x, r.pos.z - r._lastPos.z) / Math.max(dt, 1e-4);
      r._speed = (r._speed ?? 0) + (v - (r._speed ?? 0)) * Math.min(1, dt / 0.25);
      r._lastPos.x = r.pos.x; r._lastPos.z = r.pos.z;
    }
    const live = this.phase === 'AUTO' || this.phase === 'TELEOP';
    if (!live) return;
    if (!this._contacts) this._contacts = new Map();

    for (const a of this.robots) {            // a = the robot being pinned / interfered with
      for (const b of this.robots) {          // b = the robot committing
        if (a === b || a.alliance === b.alliance) continue;
        const key = `${a.id}>${b.id}`;
        let c = this._contacts.get(key);
        if (!c) { c = { pin: null }; this._contacts.set(key, c); }
        const touching = robotsTouching(a, b, CONTACT.TOUCH_MARGIN);

        // --- G421 PINNING: 3-count. MAJOR FOUL per instance + another MAJOR every 3 s it isn't
        // corrected. (a is trying to drive AWAY from b — not shoving into it — but can't move.)
        const pinning = touching && a.inputActive && a._speed < CONTACT.PIN_SPEED && !this._pushingInto(a, b) && this._trapped(a, b);
        if (pinning && !c.pin) c.pin = { count: 0, fouls: 0, sepT: 0, movedT: 0, ax: a.pos.x, az: a.pos.z, bx: b.pos.x, bz: b.pos.z };
        const p = c.pin;
        if (p) {
          // the count pauses while they're 2 ft apart (or one has moved 2 ft away from where the
          // pin started) and ends once that has lasted more than 3 s, or if the pinner gets pinned
          const gap = Math.hypot(a.pos.x - b.pos.x, a.pos.z - b.pos.z) - (a.halfX + b.halfX); // bumper-to-bumper, roughly
          const moved = Math.hypot(a.pos.x - p.ax, a.pos.z - p.az) >= RULES.PIN_SEPARATE_M || Math.hypot(b.pos.x - p.bx, b.pos.z - p.bz) >= RULES.PIN_SEPARATE_M;
          p.sepT = gap >= RULES.PIN_SEPARATE_M ? p.sepT + dt : 0;
          p.movedT = moved ? p.movedT + dt : 0;
          const reverse = this._contacts.get(`${b.id}>${a.id}`);
          if (p.sepT > RULES.PIN_END_S || p.movedT > RULES.PIN_END_S || (reverse?.pin && reverse.pin.count > 0.5)) c.pin = null;
          else if (pinning && gap < RULES.PIN_SEPARATE_M && !moved) {
            p.count += dt;
            if (p.count >= RULES.PIN_COUNT_S * (p.fouls + 1)) {
              p.fouls++;
              this.call('G421', b, p.fouls === 1 ? `${b.name} pinned ${a.name} for ${RULES.PIN_COUNT_S} s` : `${b.name} still pinning ${a.name} (${Math.round(p.count)} s)`, { base: 'MAJOR' });
            }
          }
        }

        // --- G402 AUTO interference: contacting an opponent on ITS side of the field in AUTO.
        // MAJOR FOUL per MATCH; + YELLOW CARD if STRATEGIC (drove deep over and into them).
        if (this.phase === 'AUTO' && touching && !b.g402) {
          const aSide = a.alliance === 'RED' ? -1 : 1;
          if (Math.sign(b.pos.x) === aSide) {
            b.g402 = true;
            const strategic = Math.abs(b.pos.x) > 0.3 && b.inputActive && this._pushingInto(b, a);
            this.call('G402', b, `${b.name} contacted ${a.name} on the ${a.alliance} side during AUTO`, { base: 'MAJOR', strategic, why: 'drove deep onto their side and into them' });
          }
        }
      }
    }
  }

  /** The G421 pin count robot pinner has on robot victim right now: { active, count, fouls }. */
  pinState(victim, pinner) {
    const p = this._contacts?.get(`${victim.id}>${pinner.id}`)?.pin;
    return p ? { active: true, count: p.count, fouls: p.fouls } : { active: false, count: 0, fouls: 0 };
  }

  /** Is robot a driving into robot b? (uses a.driveDir, the direction its driver/AI is commanding) */
  _pushingInto(a, b) {
    const d = a.driveDir;
    if (!d) return false;
    const dx = b.pos.x - a.pos.x, dz = b.pos.z - a.pos.z, l = Math.hypot(dx, dz) || 1;
    return (d.x * dx + d.z * dz) / l > 0.5;
  }

  /** Is robot a boxed in (against a wall, the HIVE frame, a FLOWER or another robot besides b)? */
  _trapped(a, b) {
    const m = 0.025;
    for (const [cx, cz] of robotCorners(a)) {
      if (Math.abs(cx) > FIELD.HALF - m || Math.abs(cz) > FIELD.HALF - m) return true;
      for (const e of FRAME_ENDS) if (cx > e.minX - m && cx < e.maxX + m && cz > e.minZ - m && cz < e.maxZ + m) return true;
    }
    const reach = Math.hypot(a.halfX, a.halfZ);
    for (const f of FIELD.FLOWERS) {
      if (Math.hypot(f.x - a.pos.x, f.z - a.pos.z) < FIELD.FLOWER_RADIUS + reach && robotTouchesCircle(a, f.x, f.z, FIELD.FLOWER_RADIUS + m)) return true;
    }
    return this.robots.some((o) => o !== a && o !== b && robotsTouching(a, o, CONTACT.TOUCH_MARGIN));
  }

  /** Any part of the robot (a corner or its center) inside rect r. */
  _robotTouchesRect(robot, r) {
    if (inRect(robot.pos.x, robot.pos.z, r)) return true;
    return robotCorners(robot).some(([x, z]) => inRect(x, z, r));
  }

  // ---------------------------------------------------------------------------
  //  Arcade physics
  // ---------------------------------------------------------------------------
  _stepPhysics(dt) {
    const g = 9.81;
    const active = [];
    for (const p of this.pieces) {
      if (p.state !== 'free' && p.state !== 'out') continue;
      active.push(p);
      p.ignoreRobot = Math.max(0, p.ignoreRobot - dt);
      p.ignoreIntake = Math.max(0, p.ignoreIntake - dt);
      p.ignoreHive = Math.max(0, p.ignoreHive - dt);

      p.prev.copy(p.pos);
      p.vel.y -= g * dt;
      p.pos.addScaledVector(p.vel, dt);

      // Floor bounce + rolling friction
      if (p.pos.y < p.radius) {
        p.pos.y = p.radius;
        p.vel.y = p.vel.y < -0.4 ? -p.vel.y * p.restitution : 0;
      }
      const onFloor = p.pos.y <= p.radius + 0.002;
      const fr = Math.exp(-(onFloor ? p.rollFriction : 0.05) * dt);
      p.vel.x *= fr;
      p.vel.z *= fr;
      this._spinMesh(p, dt);

      if (p.state === 'out') continue;

      this._collideWalls(p);
      if (p.state !== 'free') continue;
      this._collideHivesAndFrame(p, dt);
      if (p.state !== 'free') continue;
      this._collideFlowers(p);
      if (p.state !== 'free') continue;
      for (const r of this.robots) {
        if (p.state !== 'free') break;
        this._collideRobot(p, r);
      }

      if (onFloor && p.vel.lengthSq() < 0.0009) p.launched = false; // came to rest
    }
    this._collidePieces(active);
  }

  _spinMesh(p, dt) {
    const sp = Math.hypot(p.vel.x, p.vel.z);
    if (sp < 1e-3 || p.pos.y > p.radius + 0.01) return;
    const axis = new THREE.Vector3(p.vel.z, 0, -p.vel.x).normalize();
    p.mesh.rotateOnWorldAxis(axis, (sp * dt) / p.radius);
  }

  _collideWalls(p) {
    const H = FIELD.HALF;
    for (const ax of ['x', 'z']) {
      const a = p.pos[ax];
      if (Math.abs(a) <= H - p.radius) continue;
      const belowWallTop = p.pos.y - p.radius < FIELD.WALL_HEIGHT;
      // (a piece nudged slightly into the wall by another piece is still inside;
      //  only one that came over the top from outside is past it)
      const wasInside = Math.abs(p.prev[ax]) <= H + p.radius;
      if (belowWallTop && wasInside) {
        p.pos[ax] = Math.sign(a) * (H - p.radius);
        p.vel[ax] = -p.vel[ax] * 0.45;
      } else if (Math.abs(a) > H + p.radius) {
        this._goOut(p);
        return;
      }
    }
  }

  _goOut(p) {
    p.state = 'out';
    if (p.launched && p.lastAlliance) {
      // G405 only covers DELIBERATE ejections. Pieces that leave during scoring attempts or
      // robot-to-robot interaction aren't violations — and that's how every launch here goes.
      const r = this._robotById(p.lastRobot);
      this.toast('info', `${r ? `${r.name}'s ` : ''}${p.type} left the field (missed shot — not a G405 violation)`);
    } else {
      this.toast('info', `${p.type} left the field`);
    }
    p.launched = false;
  }

  /** Sphere vs. axis-aligned box; returns 'top' if it landed on the box top. */
  _collideBox(p, b, restitution = 0.35) {
    const r = p.radius, q = p.pos;
    if (q.x < b.minX - r || q.x > b.maxX + r || q.z < b.minZ - r || q.z > b.maxZ + r) return null;
    if (q.y - r > b.maxY || q.y + r < b.minY) return null;
    const opts = [
      { d: q.x - (b.minX - r), ax: 'x', s: -1 },
      { d: b.maxX + r - q.x, ax: 'x', s: 1 },
      { d: q.z - (b.minZ - r), ax: 'z', s: -1 },
      { d: b.maxZ + r - q.z, ax: 'z', s: 1 },
      { d: b.maxY + r - q.y, ax: 'y', s: 1 },
    ];
    if (b.minY > 0) opts.push({ d: q.y + r - b.minY, ax: 'y', s: -1 }); // underside (the deck over the tunnel)
    let m = opts[0];
    for (const o of opts) if (o.d < m.d) m = o;
    q[m.ax] += m.s * m.d;
    if (p.vel[m.ax] * m.s < 0) {
      p.vel[m.ax] = m.ax === 'y' && Math.abs(p.vel.y) < 0.4 ? 0 : -p.vel[m.ax] * restitution;
    }
    return m.ax === 'y' ? (m.s > 0 ? 'top' : 'bottom') : 'side';
  }

  _collideHivesAndFrame(p, dt) {
    for (const end of FRAME_ENDS) this._collideBox(p, end);
    if (this._collideBox(p, FRAME_DECK) === 'top') {
      // roll off the frame top instead of resting there forever
      const len = Math.hypot(p.pos.x, p.pos.z) || 1;
      p.vel.x += (p.pos.x / len) * 2.5 * dt;
      p.vel.z += (p.pos.z / len) * 2.5 * dt;
    }
    if (p.ignoreHive > 0) return;
    for (const h of Object.values(this.hives)) {
      const settled = Math.abs(h.angle - h.target) < 0.05;
      for (let i = 0; i < 2; i++) {
        if (this._collideBasket(p, h, i, settled)) return;
        if (p.state !== 'free') return;
      }
    }
  }

  /**
   * One HIVE basket: pieces score only by going IN THROUGH THE OPENING of the
   * upward basket; every other part of a basket is solid (they bounce off).
   * Returns true if the piece was handled.
   */
  _collideBasket(p, h, i, settled) {
    const al = h.alliance, r = p.radius;
    const [lx, ly, lz] = worldToBasket(al, h.angle, i, p.pos.x, p.pos.y, p.pos.z);
    if (lx < HIVE.X_MIN - r || lx > HIVE.X_MAX + r) return false;
    const { d, edge } = basketDist(lz, ly);
    if (d > r) return false;

    const isUp = i === h.up && settled;
    const inSpan = lx > HIVE.X_MIN + r * 0.5 && lx < HIVE.X_MAX - r * 0.5;
    if (isUp && edge === HIVE.MOUTH_EDGE && inSpan) {
      // in front of / passing through the opening
      if (d < 0 && h.cells[i].pieces.length < FIELD.CELL_CAPACITY) {
        if (p.dry) { p.state = 'hive'; p.into = h; } // shotClears() test ball: no scoring
        else this._captureHive(p, h);
      }
      return d < 0;
    }
    // past an end plate (but inside the cross-section) → bounce off the end
    if ((lx < HIVE.X_MIN || lx > HIVE.X_MAX) && d < 0) {
      const ex = lx < HIVE.X_MIN ? HIVE.X_MIN - r : HIVE.X_MAX + r;
      const [wx] = basketToWorld(al, h.angle, i, ex, ly, lz);
      p.pos.x = wx;
      const s = hiveSign(al);
      if (p.vel.x * s * Math.sign(ex - (HIVE.X_MIN + HIVE.X_MAX) / 2) < 0) p.vel.x *= -0.35;
      return true;
    }
    // solid wall / floor / roof: push out along the nearest face and bounce
    const e = HIVE_EDGES[edge];
    const push = r - d + 1e-4;
    const [wx, wy, wz] = basketToWorld(al, h.angle, i, lx, ly + e.ny * push, lz + e.nz * push);
    p.pos.set(wx, wy, wz);
    const [nx, ny, nz] = basketDirToWorld(al, h.angle, i, 0, e.ny, e.nz);
    const vn = p.vel.x * nx + p.vel.y * ny + p.vel.z * nz;
    if (vn < 0) {
      const k = 1 + 0.12; // soft plastic: misses drop down instead of rebounding over the wall
      p.vel.x -= k * vn * nx; p.vel.y -= k * vn * ny; p.vel.z -= k * vn * nz;
    }
    return true;
  }

  /**
   * Auto-aim check: would a POLLEN launched from p0 with velocity v drop into alliance
   * al's UP basket without touching a basket wall or the HIVE frame on the way?
   */
  shotClears(al, p0, v, stepDt = 1 / 120) {
    // Replays the real piece physics (same step, drag and HIVE/frame collisions) with a
    // test ball, so the prediction matches what the shot will actually do.
    const spec = PIECE_SPECS.POLLEN;
    const t = { dry: true, state: 'free', radius: spec.radius, restitution: spec.restitution, ignoreHive: 0,
      pos: p0.clone(), vel: v.clone(), into: null };
    const before = new THREE.Vector3();
    for (let k = 0; k < 2.5 / stepDt; k++) {
      t.vel.y -= 9.81 * stepDt;
      t.pos.addScaledVector(t.vel, stepDt);
      if (t.pos.y < t.radius) return false;
      const fr = Math.exp(-0.05 * stepDt);
      t.vel.x *= fr; t.vel.z *= fr;
      before.copy(t.vel);
      const saved = t.pos.clone();
      this._collideHivesAndFrame(t, stepDt);
      if (t.state === 'hive') return t.into === this.hives[al];
      if (!t.pos.equals(saved) || !t.vel.equals(before)) return false; // touched a basket wall or the frame
    }
    return false;
  }

  /** Where to shoot: a point just inside the opening of alliance al's UP basket, and
   *  the horizontal direction the opening faces (stand out that way to shoot in). */
  hiveAim(al) {
    const h = this.hives[al];
    const i = h.up;
    const [x, y, z] = basketToWorld(al, h.target, i, HIVE.AIM.x, HIVE.AIM.y, HIVE.AIM.z);
    const m = HIVE_EDGES[HIVE.MOUTH_EDGE];
    const [dx, , dz] = basketDirToWorld(al, h.target, i, 0, m.ny, m.nz);
    const len = Math.hypot(dx, dz) || 1;
    return { x, y, z, dirX: dx / len, dirZ: dz / len, up: i, xMin: hiveSign(al) * HIVE.X_MIN, xMax: hiveSign(al) * HIVE.X_MAX };
  }

  _captureHive(p, h) {
    p.state = 'hive';
    p.vel.set(0, 0, 0);
    const up = h.cells[h.up];
    up.pieces.push(p);
    const w = up.pieces.reduce((sum, q) => sum + q.weight, 0);
    if (w >= FIELD.HIVE_TIP_WEIGHT - 1e-6) {
      // The HIVE tips: the seesaw swings over and BOTH baskets pour out everything,
      // so the next tip needs a full 8 Pollen again.
      const was = h.up;
      h.up = 1 - h.up;
      h.target = h.up === 0 ? 0 : HIVE.TIP_ANGLE;
      this._dumpBasket(h, was);
      this._dumpBasket(h, h.up);
      if (this.scoringActive()) {
        this.scores[h.alliance][this._bucket()] += POINTS.HIVE_TIP;
        this.toast('score', `🐝 ${h.alliance} HIVE TIPPED! +${POINTS.HIVE_TIP}`);
      } else {
        this.toast('info', `${h.alliance} HIVE tipped (no points outside the match period)`);
      }
    } else if (this.scoringActive() && this._isPlayerPiece(p)) {
      this.toast('score', `${p.type} into ${h.alliance} HIVE — ${w.toFixed(2)} / ${FIELD.HIVE_TIP_WEIGHT.toFixed(1)} to tip`);
    }
  }

  /** Pour a basket's pieces out of its opening onto the field. */
  _dumpBasket(h, i) {
    const out = h.cells[i].pieces.splice(0);
    const m = HIVE_EDGES[HIVE.MOUTH_EDGE];
    // the opening's direction once the seesaw has swung (points down-and-out for the basket going down)
    const [nx, ny, nz] = basketDirToWorld(h.alliance, h.target, i, 0, m.ny, m.nz);
    for (const q of out) {
      q.state = 'free';
      q.launched = false;
      q.ignoreRobot = 0;
      q.ignoreHive = 0.7; // let it fall clear while the basket swings
      const sp = 0.7 + Math.random() * 0.5;
      q.vel.set(nx * sp + (Math.random() - 0.5) * 0.3, Math.min(0, ny * sp), nz * sp);
    }
  }

  /** Swing the seesaw toward its target and seat stored pieces in the basket trough. */
  _layoutHive(h, k) {
    h.angle += (h.target - h.angle) * k;
    for (let i = 0; i < 2; i++) {
      let x = HIVE.X_MIN + 0.01, row = 0;
      for (const p of h.cells[i].pieces) {
        if (x + 2 * p.radius > HIVE.X_MAX) { row++; x = HIVE.X_MIN + 0.01 + (row % 2) * 0.035; }
        const cx = x + p.radius;
        x += 2 * p.radius + 0.004;
        const lift = p.radius * TROUGH.k + row * 0.075;
        const [wx, wy, wz] = basketToWorld(h.alliance, h.angle, i, cx, TROUGH.y + TROUGH.by * lift, TROUGH.z + TROUGH.bz * lift);
        p.pos.set(wx, wy, wz);
      }
    }
  }

  // ---------------------------------------------------------------------------
  //  FLOWERS
  //  Tube: open 3.55" gap at the bottom (floor → middle ring at 0.090 m), then a
  //  scoring tube from the middle ring to the top ring (0.546 m).
  //  • Pieces enter ONLY through the top opening, launched/dropped by a robot.
  //  • POLLEN (0.071 m) passes the middle ring and can fall into the bottom gap;
  //    NECTAR (0.0915 m) is wider than the ring and always stops on it.
  //  • The depollinator pulls the bottom-most POLLEN out through the gap.
  // ---------------------------------------------------------------------------
  _collideFlowers(p) {
    for (const f of this.flowers) {
      const dx = p.pos.x - f.x, dz = p.pos.z - f.z;
      const d = Math.hypot(dx, dz);
      // Top entry only: must come down through the opening from above the top ring
      if (
        p.vel.y < 0 && d < FIELD.FLOWER_OPENING &&
        p.prev.y >= FIELD.FLOWER_TOP && p.pos.y < FIELD.FLOWER_TOP + p.radius + 0.05 &&
        p.launched && this._canAccept(f)
      ) {
        this._captureFlower(p, f);
        return;
      }
      // Solid tube walls (rolling pieces can't sneak in through the bottom gap)
      if (p.pos.y - p.radius < FIELD.FLOWER_TOP && d < FIELD.FLOWER_RADIUS + p.radius) {
        if (d < FIELD.FLOWER_RADIUS && p.pos.y > FIELD.FLOWER_TOP - 0.03) {
          p.pos.y = FIELD.FLOWER_TOP + p.radius; // landed on the rim / a full flower — roll off
          p.vel.y = Math.abs(p.vel.y) * 0.3;
          p.vel.x += (dx / (d || 1)) * 0.3;
          p.vel.z += (dz / (d || 1)) * 0.3;
        } else {
          const nx = dx / (d || 1), nz = dz / (d || 1);
          p.pos.x = f.x + nx * (FIELD.FLOWER_RADIUS + p.radius);
          p.pos.z = f.z + nz * (FIELD.FLOWER_RADIUS + p.radius);
          const vn = p.vel.x * nx + p.vel.z * nz;
          if (vn < 0) { p.vel.x -= 1.4 * vn * nx; p.vel.z -= 1.4 * vn * nz; }
        }
      }
    }
  }

  /** Room for another element? (≤ 7 qualifying and the stack hasn't reached the top ring) */
  _canAccept(f) {
    const top = f.stack.length ? f.stack[f.stack.length - 1] : null;
    const stackTop = top ? top.flowerTarget + top.radius : 0;
    return this._qualifying(f).length < FIELD.FLOWER_QUALIFY_MAX && stackTop < FIELD.FLOWER_TOP;
  }

  /** Elements resting between the middle ring and the top ring (max 7), bottom → top. */
  _qualifying(f) {
    return f.stack
      .filter((p) => p.flowerTarget >= FIELD.FLOWER_MIDDLE_RING && p.flowerTarget <= FIELD.FLOWER_TOP)
      .slice(0, FIELD.FLOWER_QUALIFY_MAX);
  }

  _captureFlower(p, f) {
    p.state = 'flower';
    p.vel.set(0, 0, 0);
    p.fv = 0;
    f.stack.push(p);
    this._updateFlower(f, 0);
    if (p.type === 'NECTAR' && p.lastAlliance && !this.flowersOpen()) {
      // G410: MAJOR FOUL per NECTAR, no warning step in the manual
      const r = this._robotById(p.lastRobot);
      if (r) this.call('G410', r, `${r.name}'s NECTAR entered a FLOWER before the last 60 s`, { base: 'MAJOR' });
      else this.foul(p.lastAlliance, 'MAJOR', 'G410', 'NECTAR entered a FLOWER before the last 60 s');
    } else if (this._isPlayerPiece(p)) {
      this.toast('score', `${p.type} into FLOWER (${this._qualifying(f).length}/${FIELD.FLOWER_QUALIFY_MAX} qualifying) — scored at match end`);
    }
    p.launched = false;
  }

  /**
   * Stack physics inside a Flower: each element falls by gravity until it rests
   * on the element below — or on the floor (POLLEN) / middle ring (NECTAR).
   * snap = true places everything at rest instantly (field reset).
   */
  _updateFlower(f, dt, snap = false) {
    let below = 0; // top surface of whatever is underneath
    for (const p of f.stack) {
      const minBottom = p.type === 'NECTAR' ? FIELD.FLOWER_MIDDLE_RING : 0; // NECTAR can't pass the ring
      const target = Math.max(below, minBottom) + p.radius;
      p.flowerTarget = target;
      if (snap || p.pos.y <= target) {
        p.pos.y = target;
        p.fv = 0;
      } else {
        p.fv = (p.fv || 0) + 9.81 * dt;
        p.pos.y = Math.max(target, p.pos.y - p.fv * dt);
      }
      p.pos.x = f.x;
      p.pos.z = f.z;
      below = p.pos.y + p.radius;
    }
  }

  /** Depollinator: robot front near a Flower base + intake held → pull bottom POLLEN out. */
  _depollinate(dt, robot) {
    robot.depollinating = null;
    if (!robot.intakeOn) { robot.depolTimer = 0; return; }
    const fx = robot.pos.x + robot.fwd.x * robot.halfX;
    const fz = robot.pos.z + robot.fwd.z * robot.halfX;
    let flower = null, best = FIELD.DEPOLLINATE_RANGE;
    for (const f of this.flowers) {
      const d = Math.hypot(f.x - fx, f.z - fz);
      if (d < best) { best = d; flower = f; }
    }
    if (!flower) { robot.depolTimer = 0; return; }
    robot.depollinating = flower;
    robot.depolTimer += dt;
    if (robot.depolTimer < FIELD.DEPOLLINATE_INTERVAL) return;

    const bottom = flower.stack[0];
    if (!bottom) return;
    if (bottom.type === 'NECTAR') {
      if (!flower.nectarBlockedToast && robot.isPlayer) this.toast('info', 'NECTAR is wider than the middle ring — it blocks depollinating this FLOWER');
      flower.nectarBlockedToast = true;
      return;
    }
    const settledInGap = bottom.pos.y - bottom.radius < 0.002;
    if (!settledInGap || robot.hopper.length >= this._holdMax(robot)) return;

    robot.depolTimer = 0;
    flower.stack.shift();
    flower.nectarBlockedToast = false;
    bottom.fv = 0;
    this._intake(bottom, robot);
    if (robot.isPlayer) this.toast('score', `🐝 DEPOLLINATED a POLLEN (${flower.stack.length} left in FLOWER)`);
  }

  _updateFlowerRings() {
    this.flowers.forEach((f, i) => {
      const nectars = this._qualifying(f).filter((p) => p.type === 'NECTAR');
      const owner = nectars.length ? nectars[nectars.length - 1].color : null;
      this.flowerRings[i].material.color.setHex(owner === 'RED' ? 0xff3030 : owner === 'BLUE' ? 0x3070ff : 0x888888);
    });
  }

  _collideRobot(p, robot) {
    if (p.ignoreRobot > 0 || p.pos.y - p.radius > robot.height) return;
    const dx = p.pos.x - robot.pos.x, dz = p.pos.z - robot.pos.z;
    let lx = dx * robot.fwd.x + dz * robot.fwd.z;      // along robot forward
    let lz = dx * robot.right.x + dz * robot.right.z;  // along robot right
    const front = robot.halfX + robot.frontExt;
    const exPos = front + p.radius, exNeg = robot.halfX + p.radius, ez = robot.halfZ + p.radius;
    if (lx >= exPos || lx <= -exNeg || Math.abs(lz) >= ez) return;

    // Front roller intake: captures touching POLLEN only (NECTAR is too big for the
    // intake, so robots just push it around)
    if (robot.intakeOn && p.type === 'POLLEN' && p.ignoreIntake <= 0 && lx > robot.halfX - p.radius - 0.012 && Math.abs(lz) < robot.halfZ - 0.01 &&
        p.pos.y < 0.2 && robot.hopper.length < this._holdMax(robot)) {
      this._intake(p, robot);
      return;
    }

    // Push out along the smallest penetration
    const penX = lx > 0 ? exPos - lx : exNeg + lx;
    const penZ = ez - Math.abs(lz);
    let nx, nz;
    if (penX < penZ) {
      lx = lx > 0 ? exPos : -exNeg;
      nx = robot.fwd.x * Math.sign(lx); nz = robot.fwd.z * Math.sign(lx);
    } else {
      lz = Math.sign(lz) * ez;
      nx = robot.right.x * Math.sign(lz); nz = robot.right.z * Math.sign(lz);
    }
    p.pos.x = robot.pos.x + robot.fwd.x * lx + robot.right.x * lz;
    p.pos.z = robot.pos.z + robot.fwd.z * lx + robot.right.z * lz;
    // a robot can trap a piece against the wall, but never shove it through
    const lim = FIELD.HALF - p.radius;
    for (const ax of ['x', 'z']) {
      if (Math.abs(p.pos[ax]) > lim) {
        p.pos[ax] = Math.sign(p.pos[ax]) * lim;
        if (p.vel[ax] * Math.sign(p.pos[ax]) > 0) p.vel[ax] = 0;
      }
    }

    // Bounce relative to the moving bumper surface (includes rotation)
    const vrx = robot.vel.x + robot.omega * dz;
    const vrz = robot.vel.z - robot.omega * dx;
    const relx = p.vel.x - vrx, relz = p.vel.z - vrz;
    const vn = relx * nx + relz * nz;
    if (vn < 0) {
      p.vel.x = relx - 1.3 * vn * nx + vrx;
      p.vel.z = relz - 1.3 * vn * nz + vrz;
    }
    p.lastAlliance = robot.alliance;
    p.lastRobot = robot.id;
  }

  _collidePieces(list) {
    for (let i = 0; i < list.length; i++) {
      const a = list[i];
      for (let j = i + 1; j < list.length; j++) {
        const b = list[j];
        const dx = b.pos.x - a.pos.x, dy = b.pos.y - a.pos.y, dz = b.pos.z - a.pos.z;
        const minD = a.radius + b.radius;
        const d2 = dx * dx + dy * dy + dz * dz;
        if (d2 >= minD * minD || d2 < 1e-10) continue;
        const d = Math.sqrt(d2);
        const nx = dx / d, ny = dy / d, nz = dz / d;
        const overlap = minD - d;
        const ia = 1 / a.mass, ib = 1 / b.mass, sum = ia + ib;
        a.pos.x -= nx * overlap * (ia / sum); a.pos.y -= ny * overlap * (ia / sum); a.pos.z -= nz * overlap * (ia / sum);
        b.pos.x += nx * overlap * (ib / sum); b.pos.y += ny * overlap * (ib / sum); b.pos.z += nz * overlap * (ib / sum);
        const vrel = (b.vel.x - a.vel.x) * nx + (b.vel.y - a.vel.y) * ny + (b.vel.z - a.vel.z) * nz;
        if (vrel >= 0) continue;
        const jimp = (-(1 + 0.35) * vrel) / sum;
        a.vel.x -= jimp * ia * nx; a.vel.y -= jimp * ia * ny; a.vel.z -= jimp * ia * nz;
        b.vel.x += jimp * ib * nx; b.vel.y += jimp * ib * ny; b.vel.z += jimp * ib * nz;
      }
    }
  }
}
