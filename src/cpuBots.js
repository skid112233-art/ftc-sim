// =============================================================================
//  src/cpuBots.js — the three computer-driven robots (1 partner + 2 opponents)
//
//  Each CPU robot plays like a simple but sensible FTC team:
//    • collects POLLEN off the floor (robots can't intake NECTAR),
//    • depollinates FLOWERs that still hold POLLEN,
//    • drives to a shooting spot and launches into its alliance's HIVE,
//    • in the final 60 s drops its NECTAR into a FLOWER from the top,
//    • one robot per alliance parks in the LOADING ZONE at the end of AUTO
//      and at the end of the match.
//  It never holds more than the possession limit, never scores NECTAR in a
//  FLOWER early, and stops dead at the buzzer.
//
//  A robot with role 'defense' plays differently: it doesn't score at all. It
//  hunts YOUR robot, bodies it, shoves it off its shooting spot and knocks its
//  aim off. It is allowed to foul (pinning, LOADING ZONE contact…) and the game
//  calls those fouls like a referee would.
//
//  A robot with role 'aggressive' is a hybrid: it plays a normal AUTO, then in
//  TELEOP it hunts and bodies YOUR robot like the defender, scooping up any POLLEN
//  it runs over, and every so often peels off to fire a quick volley at its HIVE.
//
//  The robots you can pick are in CONFIG.CPU_CATALOG (controls.js); who plays is
//  the LINEUP (lineup.js, chosen in the sim's LINEUP panel).
// =============================================================================
import * as THREE from 'three';
import { CONFIG, smoothFactor, scatterShot, cpuAccuracy } from './controls.js';
import { FIELD, otherAlliance } from './gameRules.js';
import { collideWithField } from './bodies.js';

const H = CONFIG.ROBOT_HALF_SIZE;
const DEG = Math.PI / 180;
const G = 9.81;

const wrap = (a) => Math.atan2(Math.sin(a), Math.cos(a));
const yawToward = (dx, dz) => Math.atan2(-dz, dx); // robot +X (front) points along (dx, dz)
const clamp = (v, lo, hi) => Math.max(lo, Math.min(hi, v));
const gauss = () => (Math.random() + Math.random() + Math.random() - 1.5) / 1.5; // ≈ N(0, 0.5)

// ------------------------------ Path planning --------------------------------
// The only big obstacle is the central HIVE frame. If the straight line to the
// goal crosses it (inflated by the robot's size), go around via its corners.
const F = FIELD.FRAME;
const grow = (m) => ({ minX: F.minX - m, maxX: F.maxX + m, minZ: F.minZ - m, maxZ: F.maxZ + m });
const OUTER = grow(H * Math.SQRT2 + 0.05); // comfortable clearance (rotated robot)
const INNER = grow(H + 0.01);              // what the robot physically can't enter
const inside = (x, z, r) => x > r.minX && x < r.maxX && z > r.minZ && z < r.maxZ;

/** Does segment (x0,z0)→(x1,z1) pass through rectangle r? (Liang–Barsky) */
function segHits(x0, z0, x1, z1, r) {
  let t0 = 0, t1 = 1;
  const dx = x1 - x0, dz = z1 - z0;
  for (const [p, q] of [[-dx, x0 - r.minX], [dx, r.maxX - x0], [-dz, z0 - r.minZ], [dz, r.maxZ - z0]]) {
    if (p === 0) { if (q < 0) return false; continue; }
    const t = q / p;
    if (p < 0) { if (t > t1) return false; if (t > t0) t0 = t; } else { if (t < t0) return false; if (t < t1) t1 = t; }
  }
  return t1 - t0 > 1e-4;
}

function nextWaypoint(x, z, gx, gz) {
  // CPU robots don't plan through the tunnel under the HIVE. If one ends up in it
  // (shoved in), drive straight out the long side facing the goal.
  if (inside(x, z, INNER)) {
    const lim = FIELD.TUNNEL_HALF_X - H - 0.03;
    return { x: Math.max(-lim, Math.min(lim, x)), z: (gz >= z ? INNER.maxZ : INNER.minZ) + (gz >= z ? 0.06 : -0.06) };
  }
  const R = inside(x, z, OUTER) || inside(gx, gz, OUTER) ? INNER : OUTER;
  if (!segHits(x, z, gx, gz, R)) return { x: gx, z: gz };
  const m = 0.06;
  const corners = [[R.minX - m, R.minZ - m], [R.maxX + m, R.minZ - m], [R.maxX + m, R.maxZ + m], [R.minX - m, R.maxZ + m]];
  let best = null;
  const d = (ax, az, bx, bz) => Math.hypot(bx - ax, bz - az);
  corners.forEach(([cx, cz], i) => {
    if (segHits(x, z, cx, cz, R)) return;
    if (!segHits(cx, cz, gx, gz, R)) {
      const c = d(x, z, cx, cz) + d(cx, cz, gx, gz);
      if (!best || c < best.c) best = { c, x: cx, z: cz };
      return;
    }
    for (const j of [(i + 1) % 4, (i + 3) % 4]) { // around two corners
      const [ex, ez] = corners[j];
      if (segHits(cx, cz, ex, ez, R) || segHits(ex, ez, gx, gz, R)) continue;
      const c = d(x, z, cx, cz) + d(cx, cz, ex, ez) + d(ex, ez, gx, gz);
      if (!best || c < best.c) best = { c, x: cx, z: cz };
    }
  });
  if (best) return best;
  // fallback: nearest corner
  corners.sort((a, b) => d(x, z, ...a) - d(x, z, ...b));
  return { x: corners[0][0], z: corners[0][1] };
}

// ------------------------------ Field helpers --------------------------------
/** Pose in front of a FLOWER (robot center, facing it) for depollinating / dropping. */
function flowerPose(f) {
  const alongX = Math.abs(f.x) > Math.abs(f.z);
  const nx = alongX ? -Math.sign(f.x) : 0, nz = alongX ? 0 : -Math.sign(f.z); // points into the field
  const d = FIELD.FLOWER_RADIUS + H + 0.015;
  return { x: f.x + nx * d, z: f.z + nz * d, yaw: yawToward(-nx, -nz) };
}

const zoneCenter = (r) => ({ x: (r.minX + r.maxX) / 2, z: (r.minZ + r.maxZ) / 2 });

/** Can the robot's center sit here? (inside the walls, clear of the frame and FLOWERs) */
function reachable(x, z) {
  const LIM = FIELD.HALF - H - 0.005;
  if (Math.abs(x) > LIM || Math.abs(z) > LIM) return false;
  if (inside(x, z, INNER)) return false;
  return !FIELD.FLOWERS.some((f) => Math.hypot(f.x - x, f.z - z) < FIELD.FLOWER_RADIUS + H * 0.9);
}

/**
 * Direction to drive INTO a piece at (px, pz) so the intake meets it. Straight
 * from where we are if possible; otherwise square-on to the wall / frame it's
 * lying against.
 */
function approachDir(px, pz, ux, uz) {
  const reach = H - 0.03;
  if (reachable(px - ux * reach, pz - uz * reach)) return { x: ux, z: uz };
  let best = null;
  for (const [ax, az] of [[1, 0], [-1, 0], [0, 1], [0, -1], [0.707, 0.707], [0.707, -0.707], [-0.707, 0.707], [-0.707, -0.707]]) {
    if (!reachable(px - ax * reach, pz - az * reach)) continue;
    const turn = 1 - (ax * ux + az * uz); // prefer directions close to the straight line
    if (!best || turn < best.turn) best = { x: ax, z: az, turn };
  }
  return best || { x: ux, z: uz };
}

// =============================================================================
//  One CPU robot
// =============================================================================
let nextId = 1;

export class CpuRobot {
  /**
   * @param {object} o
   * @param {THREE.Scene} o.scene
   * @param {import('./gameRules.js').BioBuzzGame} o.game
   * @param {string} o.name
   * @param {'RED'|'BLUE'} o.alliance
   * @param {number} o.slot      start position index on its alliance wall (0 or 1)
   * @param {number} o.skill     0..1 — driving speed & shooting accuracy
   */
  constructor({ scene, game, name, kind, alliance, slot, skill = 0.8, rotationY = 0, scale = 1, role = 'offense' }) {
    this.game = game;
    this.role = role;
    this.name = name;
    this.kind = kind || name; // CPU_CATALOG entry (its own 🎯 accuracy slider)
    this.alliance = alliance;
    this.slot = slot;
    this.skill = clamp(skill, 0, 1);
    this.rotationY = rotationY;
    this.scale = scale;

    this.x = 0; this.z = 0; this.yaw = 0;
    this.vx = 0; this.vz = 0; this.omega = 0;
    this.fwd = new THREE.Vector3(1, 0, 0);
    this.right = new THREE.Vector3(0, 0, 1);

    this.robot = {
      id: `cpu${nextId++}`, name, alliance, isPlayer: false, cpu: this,
      pos: new THREE.Vector3(), vel: new THREE.Vector3(), omega: 0, fwd: this.fwd, right: this.right,
      halfX: H, halfZ: H, frontExt: 0.04, height: 0.3,
      intakeOn: false, reverseOn: false, inputActive: false,
      holdLimit: CONFIG.POSSESSION_LIMIT, // a good team never risks G407
    };

    this.task = { type: 'idle' };
    this.thinkTimer = 0;
    this.fireTimer = 0;
    this.blacklist = new Map(); // piece / flower → time it may be tried again
    this.stuck = { t: 0, x: 0, z: 0, count: 0 };
    this.detour = null;
    this.clock = 0;

    this._buildVisual(scene);
    this.resetToStart();
  }

  // ---------------------------------------------------------------------------
  //  Visuals: CAD model (or a placeholder) + alliance bumpers + name tag
  // ---------------------------------------------------------------------------
  _buildVisual(scene) {
    const color = this.alliance === 'RED' ? 0xd8232a : 0x1f5fd8;
    this.group = new THREE.Group();
    this.group.name = `cpu-${this.name}`;
    this.pivot = new THREE.Group();
    this.group.add(this.pivot);

    // Placeholder chassis until the CAD arrives
    this.placeholder = new THREE.Mesh(
      new THREE.BoxGeometry(2 * H - 0.08, 0.16, 2 * H - 0.08),
      new THREE.MeshStandardMaterial({ color: 0x2c3038, metalness: 0.4, roughness: 0.6 }),
    );
    this.placeholder.position.y = 0.1;
    this.placeholder.castShadow = true;
    this.group.add(this.placeholder);

    // Alliance-colored bumpers around the 18" frame (so you can tell who's who)
    const bumperMat = new THREE.MeshStandardMaterial({ color, roughness: 0.65 });
    const T = 0.05;
    for (const [x, z, w, d] of [[0, H - T / 2, 2 * H, T], [0, -H + T / 2, 2 * H, T], [H - T / 2, 0, T, 2 * H - 2 * T], [-H + T / 2, 0, T, 2 * H - 2 * T]]) {
      const b = new THREE.Mesh(new THREE.BoxGeometry(w, 0.09, d), bumperMat);
      b.position.set(x, 0.06, z);
      b.castShadow = true;
      this.group.add(b);
    }
    // little white arrow on the front bumper = intake side
    const arrow = new THREE.Mesh(new THREE.ConeGeometry(0.025, 0.06, 3), new THREE.MeshBasicMaterial({ color: 0xffffff }));
    arrow.rotation.z = -Math.PI / 2;
    arrow.position.set(H + 0.005, 0.11, 0);
    this.group.add(arrow);

    // Name tag
    const c = document.createElement('canvas');
    c.width = 256; c.height = 64;
    const g = c.getContext('2d');
    g.fillStyle = this.alliance === 'RED' ? 'rgba(170,20,28,0.85)' : 'rgba(25,70,180,0.85)';
    g.beginPath(); g.roundRect(4, 8, 248, 48, 14); g.fill();
    g.fillStyle = '#fff';
    g.font = 'bold 30px system-ui, sans-serif';
    g.textAlign = 'center';
    g.textBaseline = 'middle';
    g.fillText(this.name, 128, 33);
    const tex = new THREE.CanvasTexture(c);
    tex.colorSpace = THREE.SRGBColorSpace;
    this.tag = new THREE.Sprite(new THREE.SpriteMaterial({ map: tex, depthTest: false, transparent: true }));
    this.tag.scale.set(0.36, 0.09, 1);
    this.tag.position.y = 0.62;
    this.tag.renderOrder = 10;
    this.group.add(this.tag);

    scene.add(this.group);
  }

  /** Attach a (cloned) CAD model; it is centered on the frame and set on the floor. */
  setModel(model) {
    if (this.model) this.pivot.remove(this.model);
    this.model = model;
    model.traverse((o) => { if (o.isMesh) { o.castShadow = true; o.receiveShadow = true; } });
    this.pivot.add(model);
    this.pivot.rotation.set(0, this.rotationY, 0);
    this.pivot.scale.setScalar(this.scale);
    this.pivot.position.set(0, 0, 0);
    // measure in robot-local space
    const saved = { p: this.group.position.clone(), q: this.group.quaternion.clone() };
    this.group.position.set(0, 0, 0);
    this.group.quaternion.identity();
    this.group.updateMatrixWorld(true);
    const box = new THREE.Box3().setFromObject(model, true);
    this.group.position.copy(saved.p);
    this.group.quaternion.copy(saved.q);
    if (!box.isEmpty()) {
      const ctr = box.getCenter(new THREE.Vector3());
      this.pivot.position.set(-ctr.x, -box.min.y, -ctr.z);
      this.tag.position.y = Math.max(0.5, box.max.y - box.min.y + 0.14);
    }
    this.placeholder.visible = false;
  }

  setVisible(v) { this.group.visible = v; }

  // ---------------------------------------------------------------------------
  //  Pose
  // ---------------------------------------------------------------------------
  get baseYaw() { return this.alliance === 'RED' ? 0 : Math.PI; }

  resetToStart() {
    const p = FIELD.START_POSES[this.alliance][this.slot] || FIELD.START_POSES[this.alliance][0];
    this.x = p.x; this.z = p.z; this.yaw = this.baseYaw + p.heading;
    this.vx = this.vz = this.omega = 0;
    this.task = { type: 'idle' };
    this.detour = null;
    this.blacklist.clear();
    this.stuck = { t: 0, x: this.x, z: this.z, count: 0 };
    this.sync();
  }

  sync() {
    this.fwd.set(Math.cos(this.yaw), 0, -Math.sin(this.yaw));
    this.right.set(Math.sin(this.yaw), 0, Math.cos(this.yaw));
    this.group.position.set(this.x, 0, this.z);
    this.group.rotation.set(0, this.yaw, 0);
    this.robot.pos.set(this.x, 0, this.z);
    this.robot.vel.set(this.vx, 0, this.vz);
    this.robot.omega = this.omega;
  }

  // ---------------------------------------------------------------------------
  //  Decision making
  // ---------------------------------------------------------------------------
  _others() { return this.game.robots.filter((r) => r !== this.robot); }

  _claimedByOther(key, value) {
    return this._others().some((r) => r.cpu && r.cpu.task[key] === value);
  }

  _isParker() {
    const mates = this.game.robots.filter((r) => r.alliance === this.alliance && r.cpu);
    mates.sort((a, b) => a.cpu.slot - b.cpu.slot);
    if (mates[0] !== this.robot) return false;
    // Partner of the human driver: leave the zone to the driver if they're heading there
    const player = this.game.player;
    if (player && player.alliance === this.alliance) {
      const zc = zoneCenter(FIELD.ZONES[this.alliance].loading);
      if (Math.hypot(player.pos.x - zc.x, player.pos.z - zc.z) < 0.9) return false;
    }
    return true;
  }

  _blocked(obj) { return (this.blacklist.get(obj) || 0) > this.clock; }

  _ownNectarIndex() {
    return this.robot.hopper.findIndex((p) => p.type === 'NECTAR' && p.color === this.alliance);
  }

  _collectCandidates() {
    const g = this.game;
    const out = [];
    const L = FIELD.HALF - 0.03;
    const others = this._others();
    for (const p of g.pieces) {
      if (p.state !== 'free' || p.pos.y > 0.12) continue;
      if (p.type !== 'POLLEN') continue; // robots can't intake NECTAR
      if (g.phase === 'AUTO' && Math.sign(p.pos.x) !== (this.alliance === 'RED' ? -1 : 1)) continue; // AUTO: own half only
      const oz = FIELD.ZONES[otherAlliance(this.alliance)].loading; // their human player's pieces: hands off
      if (p.pos.x > oz.minX - 0.25 && p.pos.x < oz.maxX + 0.25 && p.pos.z > oz.minZ - 0.25 && p.pos.z < oz.maxZ + 0.25) continue;
      if (Math.abs(p.pos.x) > L || Math.abs(p.pos.z) > L) continue;
      if (p.vel.lengthSq() > 2.0) continue;
      if (this._blocked(p) || this._claimedByOther('piece', p)) continue;
      const d = Math.hypot(p.pos.x - this.x, p.pos.z - this.z);
      const u = approachDir(p.pos.x, p.pos.z, (p.pos.x - this.x) / (d || 1), (p.pos.z - this.z) / (d || 1));
      const gx = p.pos.x - u.x * (H - 0.03), gz = p.pos.z - u.z * (H - 0.03);
      if (!reachable(gx, gz)) continue;
      if (others.some((r) => Math.hypot(r.pos.x - gx, r.pos.z - gz) < 0.5)) continue; // another robot is in the way
      let cost = d + 0.25 * Math.abs(wrap(yawToward(p.pos.x - this.x, p.pos.z - this.z) - this.yaw));
      // someone else is clearly closer → probably theirs
      for (const r of others) {
        if (Math.hypot(p.pos.x - r.pos.x, p.pos.z - r.pos.z) < d - 0.4) { cost += 0.6; break; }
      }
      // pieces hugging a wall / the frame are slow to grab
      if (Math.abs(p.pos.x) > FIELD.HALF - 0.12 || Math.abs(p.pos.z) > FIELD.HALF - 0.12) cost += 0.5;
      out.push({ type: 'collect', piece: p, cost });
    }
    const mySide = this.alliance === 'RED' ? -1 : 1;
    for (const f of g.flowers) {
      if (this._blocked(f) || this._claimedByOther('flower', f)) continue;
      if (g.phase === 'AUTO' && Math.sign(f.x) !== mySide) continue; // AUTO: own half only
      let n = 0;
      while (n < f.stack.length && f.stack[n].type === 'POLLEN') n++;
      if (!n) continue;
      const pose = flowerPose(f);
      if (others.some((r) => Math.hypot(r.pos.x - pose.x, r.pos.z - pose.z) < 0.62)) continue; // occupied
      const room = this.robot.holdLimit - this.robot.hopper.length;
      const cost = Math.hypot(pose.x - this.x, pose.z - this.z) + 0.4 - 0.35 * Math.min(n, room);
      out.push({ type: 'depollinate', flower: f, cost });
    }
    out.sort((a, b) => a.cost - b.cost);
    return out;
  }

  /** A shooting spot out in front of our HIVE's up basket opening (the opening faces a side wall). */
  _chooseScoreSpot() {
    const aim = this.game.hiveAim(this.alliance);
    const LIM = FIELD.HALF - H - 0.03;
    const cands = [];
    for (const D of [1.0, 1.25, 1.5]) {
      for (const a of [0, 22, -22, 35, -35]) { // wider angles clip the basket ends
        const c = Math.cos(a * DEG), s = Math.sin(a * DEG);
        const dx = aim.dirX * c - aim.dirZ * s, dz = aim.dirX * s + aim.dirZ * c;
        const x = aim.x + dx * D, z = aim.z + dz * D;
        if (Math.abs(x) > LIM || Math.abs(z) > LIM) continue;
        if (inside(x, z, OUTER)) continue;
        if (this.game.phase === 'AUTO' && x * (this.alliance === 'RED' ? -1 : 1) < H) continue; // AUTO: stay on our half
        if (FIELD.FLOWERS.some((f) => Math.hypot(f.x - x, f.z - z) < H + 0.2)) continue;
        cands.push({ x, z });
      }
    }
    const others = this._others();
    let best = null;
    for (const c of cands) {
      let cost = Math.hypot(c.x - this.x, c.z - this.z);
      let taken = false;
      for (const r of others) {
        const s = r.cpu?.task?.type === 'score' ? r.cpu.task.spot : null;
        if (Math.hypot(r.pos.x - c.x, r.pos.z - c.z) < 0.62 || (s && Math.hypot(s.x - c.x, s.z - c.z) < 0.6)) taken = true;
        else if (Math.hypot(r.pos.x - c.x, r.pos.z - c.z) < 0.8) cost += 0.4; // a bit crowded
      }
      if (taken) cost += 5; // only if every spot is taken
      if (!best || cost < best.cost) best = { ...c, cost };
    }
    const spot = best || { x: aim.x + aim.dirX * 1.1, z: aim.z + aim.dirZ * 1.1 };
    spot.up = aim.up;
    return spot;
  }

  _chooseFlowerForNectar() {
    let best = null;
    for (const f of this.game.flowers) {
      if (!this.game._canAccept(f) || this._blocked(f) || this._claimedByOther('flower', f)) continue;
      const pose = flowerPose(f);
      if (this._others().some((r) => Math.hypot(r.pos.x - pose.x, r.pos.z - pose.z) < 0.62)) continue;
      const q = this.game._qualifying(f).filter((p) => p.type === 'NECTAR');
      const ownsTop = q.length && q[q.length - 1].color === this.alliance;
      const cost = Math.hypot(pose.x - this.x, pose.z - this.z) + (ownsTop ? 1.5 : 0); // steal flowers first
      if (!best || cost < best.cost) best = { f, cost };
    }
    return best?.f || null;
  }

  _setTask(t) {
    this.task = { ...t, started: this.clock, lastProgress: this.clock };
    this.stuck = { t: 0, x: this.x, z: this.z, count: 0 };
    this.detour = null;
  }

  think() {
    const g = this.game;
    const r = this.robot;
    if (!g.cpuEnabled()) { this.task = { type: 'idle' }; return; }
    if (this.role === 'defense') { this._thinkDefense(); return; }
    const t = g.timeLeft();
    const held = r.hopper.length;
    const type = this.task.type;

    // ---- interrupts ----
    const parkTime = (g.phase === 'AUTO' && t < 6) || (g.phase === 'TELEOP' && t < 10);
    if (parkTime && this._isParker()) {
      if (type !== 'park') this._setTask({ type: 'park' });
      return;
    }
    if (this.role === 'aggressive' && g.phase === 'TELEOP' && this._thinkAggressive()) return;
    if (g.flowersOpen() && g.scoringActive() && this._ownNectarIndex() >= 0 && type !== 'flower') {
      const f = this._chooseFlowerForNectar();
      if (f) { this._setTask({ type: 'flower', flower: f }); return; }
    }

    // ---- is the current task still worth doing? ----
    const age = this.clock - (this.task.started || 0);
    switch (type) {
      case 'collect': {
        const p = this.task.piece;
        const ok = p.state === 'free' && p.pos.y < 0.15 && held < r.holdLimit && age < 7;
        if (ok) return;
        if (p.state === 'free' && age >= 7) this.blacklist.set(p, this.clock + 8);
        break;
      }
      case 'depollinate': {
        const f = this.task.flower;
        const ok = f.stack[0]?.type === 'POLLEN' && held < r.holdLimit && this.clock - this.task.lastProgress < 6;
        if (ok) return;
        if (f.stack[0]?.type === 'POLLEN' && held < r.holdLimit) this.blacklist.set(f, this.clock + 8);
        break;
      }
      case 'score': {
        // someone parked on our spot, or the HIVE tipped (the opening now faces the other wall) → re-pick
        const sp = this.task.spot;
        const flipped = sp.up !== this.game.hives[this.alliance].up;
        if (flipped || this._others().some((o) => Math.hypot(o.pos.x - sp.x, o.pos.z - sp.z) < 0.5)) this.task.spot = this._chooseScoreSpot();
        if (held > 0 && age < 12) return;
        break;
      }
      case 'flower': {
        const f = this.task.flower;
        if (this._ownNectarIndex() >= 0 && g.flowersOpen() && g._canAccept(f) && age < 10) return;
        if (age >= 10) this.blacklist.set(f, this.clock + 10);
        break;
      }
      case 'park':
        if (parkTime) return;
        break;
      default:
        break;
    }

    // ---- pick something new ----
    const endOfAuto = g.phase === 'AUTO' && t < 9;
    if (held >= r.holdLimit || (held > 0 && endOfAuto)) { this._setTask({ type: 'score', spot: this._chooseScoreSpot() }); return; }
    const cands = this._collectCandidates();
    const best = cands[0];
    if (best && (held === 0 || best.cost < 1.6)) { this._setTask(best); return; }
    if (held > 0) { this._setTask({ type: 'score', spot: this._chooseScoreSpot() }); return; }
    // nothing to do: wait on our side of the field, out of the way
    const sx = this.alliance === 'RED' ? -1 : 1;
    this._setTask({ type: 'wait', spot: { x: sx * 1.05, z: this.slot ? -1.1 : 1.1 } });
  }

  /** Defense: wait on our own half in AUTO (contact over there is a MAJOR foul), then hunt. */
  _thinkDefense() {
    const g = this.game;
    const target = this._defenseTarget();
    // AUTO: fire the preload first (like a real starter bot), then go wait.
    const gaveUp = this._preloadGaveUp === g.resetCount; // only for this match: a reset clears it
    if (g.phase === 'AUTO' && this.robot.hopper.length > 0 && !gaveUp) {
      if (this.task.type !== 'score') this._setTask({ type: 'score', spot: this._chooseScoreSpot() });
      if (this.clock - this.task.started < 14) return;
      this._preloadGaveUp = g.resetCount; // couldn't get a shot off in time: give up and wait
    }
    if (g.phase === 'AUTO' || !target) {
      if (this.task.type !== 'wait') {
        // open floor on our own half, clear of both LOADING ZONEs and the corner Pollen
        const sx = this.alliance === 'RED' ? -1 : 1;
        this._setTask({ type: 'wait', spot: { x: sx * 0.95, z: sx * 1.3 } });
      }
      return;
    }
    if (this.task.type !== 'defend' || this.task.target !== target) this._setTask({ type: 'defend', target });
  }

  /**
   * Aggressive TELEOP: hunt the target, grab POLLEN that's right there, and fire a
   * volley now and then. Returns false to fall back to normal offense (no target).
   */
  _thinkAggressive() {
    const r = this.robot;
    const held = r.hopper.length;
    const target = this._defenseTarget();
    if (!target) return false;
    const age = this.clock - (this.task.started || 0);
    const VOLLEY_GAP = 20; // s of hunting between volleys

    // finishing a volley / a quick grab?
    if (this.task.type === 'score') {
      const sp = this.task.spot;
      if (sp.up !== this.game.hives[this.alliance].up || this._others().some((o) => Math.hypot(o.pos.x - sp.x, o.pos.z - sp.z) < 0.5)) {
        this.task.spot = this._chooseScoreSpot();
      }
      if (held > 0 && age < 9) return true;
      this.lastVolley = this.clock;
    }
    if (this.task.type === 'collect') {
      const p = this.task.piece;
      if (p.state === 'free' && held < r.holdLimit && age < 3) return true;
    }

    // time to shoot? (a decent load and it's been a while — a full hopper just means
    // it stops intaking and keeps hunting)
    const due = this.clock - (this.lastVolley ?? -Infinity) > VOLLEY_GAP;
    if (held >= 2 && due) {
      this._setTask({ type: 'score', spot: this._chooseScoreSpot() });
      return true;
    }
    // a POLLEN right next to us while the target is a bit away → snatch it
    const dT = Math.hypot(target.pos.x - this.x, target.pos.z - this.z);
    if (held < 2 && dT > 1.0) {
      const c = this._collectCandidates().find((k) => k.type === 'collect' && Math.hypot(k.piece.pos.x - this.x, k.piece.pos.z - this.z) < 0.7);
      if (c) { this._setTask(c); return true; }
    }
    if (this.task.type !== 'defend' || this.task.target !== target) this._setTask({ type: 'defend', target });
    return true;
  }

  /** Your robot if it's on the other alliance; otherwise the nearest opponent. */
  _defenseTarget() {
    const p = this.game.player;
    if (p && p.alliance !== this.alliance) return p;
    let best = null;
    for (const r of this.game.robots) {
      if (r.alliance === this.alliance) continue;
      const d = Math.hypot(r.pos.x - this.x, r.pos.z - this.z);
      if (!best || d < best.d) best = { r, d };
    }
    return best?.r || null;
  }

  /**
   * Where to drive to body the target. Holding pieces (about to shoot) → come
   * in from its HIVE side and shove it away from its shooting lane; empty →
   * just run it over. Includes a little lead on the target's motion.
   */
  _defenseGoal(tg) {
    const lead = 0.3;
    const px = tg.pos.x + tg.vel.x * lead, pz = tg.pos.z + tg.vel.z * lead;
    const dx = px - this.x, dz = pz - this.z;
    const d = Math.hypot(dx, dz) || 1;
    let gx = px + (dx / d) * 0.15, gz = pz + (dz / d) * 0.15; // aim *through* it
    let mode = 'ram';
    if (tg.hopper.length > 0) {
      mode = 'block';
      const aim = this.game.hiveAim(tg.alliance);
      const ax = aim.x - px, az = aim.z - pz, al = Math.hypot(ax, az) || 1;
      // still far: get onto the line between it and its HIVE first
      if (d > 0.75) { gx = px + (ax / al) * 0.55; gz = pz + (az / al) * 0.55; }
      else { gx = px - (ax / al) * 0.2; gz = pz - (az / al) * 0.2; } // then push it back, away from the HIVE
    }
    // never aim at a spot inside the HIVE frame (the basket is above it) or the walls
    if (inside(gx, gz, INNER)) {
      const opts = [[INNER.minX - 0.02, gz], [INNER.maxX + 0.02, gz], [gx, INNER.minZ - 0.02], [gx, INNER.maxZ + 0.02]];
      [gx, gz] = opts.reduce((b, o) => (Math.hypot(o[0] - px, o[1] - pz) < Math.hypot(b[0] - px, b[1] - pz) ? o : b));
    }
    const LIM = FIELD.HALF - H - 0.01;
    gx = clamp(gx, -LIM, LIM); gz = clamp(gz, -LIM, LIM);
    return { x: gx, z: gz, mode, d };
  }

  // ---------------------------------------------------------------------------
  //  Per-step control: turns the task into a desired velocity + heading
  // ---------------------------------------------------------------------------
  update(dt) {
    this.clock += dt;
    const g = this.game;
    const r = this.robot;
    for (const [k, until] of this.blacklist) if (until < this.clock) this.blacklist.delete(k);

    this.thinkTimer -= dt;
    if (this.thinkTimer <= 0) { this.think(); this.thinkTimer = 0.2; }

    // The ref called something on us → the drive coach says "ease off". A verbal warning
    // makes it play clean for a while; a real foul for longer, and repeat calls stack up.
    if (this._cautionMatch !== g.resetCount) { this._cautionMatch = g.resetCount; this.caution = 0; this.cautionUntil = 0; } // new match: clean slate
    if ((r.refCalls || 0) !== (this._seenCalls || 0)) {
      const fouled = (r.refFouls || 0) !== (this._seenFouls || 0);
      this._seenCalls = r.refCalls || 0; this._seenFouls = r.refFouls || 0;
      this.caution = Math.min(1, (this.caution || 0) + (fouled ? 0.5 : 0.25));
      this.cautionUntil = Math.max(this.cautionUntil || 0, this.clock) + (fouled ? 25 : 12) * (0.5 + this.caution);
      if (this.task.type === 'defend') this.task.backoffUntil = this.clock + 1.5; // let go right away
    }
    if (this.clock > (this.cautionUntil || 0)) this.caution = Math.max(0, (this.caution || 0) - dt / 60);

    const enabled = g.cpuEnabled();
    // a defender is built to be fast and pushy
    const maxV = CONFIG.MAX_SPEED * (this.role !== 'offense' ? 0.7 + 0.25 * this.skill : 0.55 + 0.35 * this.skill);
    let goal = null, yawDes = this.yaw, speed = maxV, precise = false;
    r.intakeOn = false;
    r.reverseOn = false;

    const t = this.task;
    if (enabled) {
      switch (t.type) {
        case 'collect': {
          const p = t.piece.pos;
          const dx = p.x - this.x, dz = p.z - this.z;
          const d = Math.hypot(dx, dz) || 1;
          const u = approachDir(p.x, p.z, dx / d, dz / d); // a direction the robot can actually come from
          yawDes = yawToward(u.x, u.z);
          goal = { x: p.x - u.x * (H - 0.03), z: p.z - u.z * (H - 0.03) };
          if (d < 0.9) r.intakeOn = true;
          // close in: line up the intake first, then drive through the piece
          if (d < 0.6 && Math.abs(wrap(yawDes - this.yaw)) > 0.45) speed = 0.25;
          else if (d < 0.6) speed = Math.max(0.5, maxV * 0.6);
          break;
        }
        case 'depollinate': {
          const pose = flowerPose(t.flower);
          goal = pose; yawDes = pose.yaw; precise = true;
          const d = Math.hypot(pose.x - this.x, pose.z - this.z);
          if (d < 0.25) r.intakeOn = true;
          // the 6 s "no progress" clock only runs once we're at the FLOWER and nothing comes out
          if (d >= 0.25 || r.hopper.length > (this._lastHeld ?? 0)) t.lastProgress = this.clock;
          break;
        }
        case 'score': {
          const spot = t.spot;
          goal = spot; precise = true;
          const aim = this._aimPoint();
          yawDes = yawToward(aim.x - this.x, aim.z - this.z);
          const d = Math.hypot(spot.x - this.x, spot.z - this.z);
          // only fire from out in front of the opening (never over the back of the basket,
          // e.g. right after the HIVE tipped and the opening swung to the other side)
          const ha = this.game.hiveAim(this.alliance);
          const inFront = spot.up === ha.up && (this.x - ha.x) * ha.dirX + (this.z - ha.z) * ha.dirZ > 0.4;
          if (d < 0.3 && inFront) this._tryShoot(dt, aim, Math.abs(wrap(yawDes - this.yaw)));
          break;
        }
        case 'flower': {
          const pose = flowerPose(t.flower);
          goal = pose; yawDes = pose.yaw; precise = true;
          const d = Math.hypot(pose.x - this.x, pose.z - this.z);
          this.fireTimer -= dt;
          if (d < 0.1 && Math.abs(wrap(yawDes - this.yaw)) < 0.12 && this.fireTimer <= 0) {
            const i = this._ownNectarIndex();
            if (i >= 0) {
              const f = t.flower;
              g.launchHeld(r, new THREE.Vector3(f.x, FIELD.FLOWER_TOP + 0.07, f.z), new THREE.Vector3(0, -0.3, 0), i);
              this.fireTimer = 0.6;
            }
          }
          break;
        }
        case 'park': {
          const zc = zoneCenter(FIELD.ZONES[this.alliance].loading);
          goal = zc; precise = true;
          yawDes = this.baseYaw; // square to the walls so all four corners fit in the zone
          break;
        }
        case 'wait': {
          goal = t.spot; precise = true;
          yawDes = yawToward(-this.x, -this.z);
          break;
        }
        case 'defend': {
          const tg = t.target;
          const dg = this._defenseGoal(tg);
          t.mode = dg.mode;
          // Pins (G421) are a 3-count: a clean drive team lets go before 3 and stays 2 ft away
          // until the count is over. This one usually does — sometimes it hangs on too long.
          // Carded, or the ref just called something on it → "play clean": lets go early.
          const carded = g.scores[this.alliance].yellow > 0 && g.ref.on;
          const careful = g.ref.on && (carded || this.clock < (this.cautionUntil || 0));
          if (!t.letGo) t.letGo = careful ? 1.3 + Math.random() * 0.5
            : this.role === 'aggressive' ? 2.2 + Math.random() * 1.3   // over 3 s about a quarter of the time
            : 2.0 + Math.random() * 1.2;                               // over 3 s now and then
          const pin = g.ref.on ? g.pinState(tg, r) : { active: false, count: 0, fouls: 0 };
          const countNow = pin.count - 3 * pin.fouls;
          if (pin.active && !t.releasing && (countNow >= t.letGo || pin.fouls > 0)) { t.releasing = true; t.releaseStart = this.clock; t.letGo = 0; }
          if (t.releasing && (!pin.active || this.clock - t.releaseStart > 7)) t.releasing = false;
          if (this.role === 'aggressive' && r.hopper.length < r.holdLimit) r.intakeOn = true; // scoop up whatever it runs over
          if (t.releasing || t.backoffUntil > this.clock) {
            // back off and keep a 2 ft+ gap until the pin count is over
            const ux = this.x - tg.pos.x, uz = this.z - tg.pos.z, ul = Math.hypot(ux, uz) || 1;
            const gap = ul - 2 * H;
            goal = gap > 0.8 ? { x: this.x, z: this.z } : { x: this.x + (ux / ul) * 0.7, z: this.z + (uz / ul) * 0.7 };
            t.mode = 'reset';
          } else {
            goal = { x: dg.x, z: dg.z };
          }
          yawDes = yawToward(tg.pos.x - this.x, tg.pos.z - this.z); // square up, bumper first
          speed = careful ? maxV * (0.8 - 0.25 * (this.caution || 0)) : maxV;
          break;
        }
        default: break;
      }
    }
    this._lastHeld = r.hopper.length;

    // ---- navigation → desired world velocity ----
    let dvx = 0, dvz = 0;
    if (goal) {
      if (this.detour && this.detour.until > this.clock) goal = this.detour;
      let wp = nextWaypoint(this.x, this.z, goal.x, goal.z);
      wp = this._aroundRobots(wp, goal);
      const dx = wp.x - this.x, dz = wp.z - this.z;
      const dist = Math.hypot(dx, dz);
      const finalLeg = wp.x === goal.x && wp.z === goal.z;
      const ramming = t.type === 'defend' && t.mode !== 'reset' && t.mode !== 'shadow';
      let v = speed;
      if (finalLeg && !ramming) v = Math.min(v, dist * (precise ? 3.0 : 4.0));
      if (dist > 1e-4) { dvx = (dx / dist) * v; dvz = (dz / dist) * v; }

      // steer around other robots
      for (const o of this._others()) {
        if (t.type === 'defend' && o === t.target) continue; // that's the one we WANT to hit
        const ox = this.x - o.pos.x, oz = this.z - o.pos.z;
        const od = Math.hypot(ox, oz);
        if (od > 0.8 || od < 1e-4) continue;
        const ahead = (dvx * -ox + dvz * -oz) > 0;
        const k = (0.8 - od) / 0.8;
        dvx += (ox / od) * k * maxV * 0.6;
        dvz += (oz / od) * k * maxV * 0.6;
        if (ahead) { // slide sideways past it
          const side = Math.sign(dvx * oz - dvz * ox) || 1;
          dvx += side * oz / od * k * maxV * 0.5;
          dvz += side * -ox / od * k * maxV * 0.5;
        }
      }
      const sp = Math.hypot(dvx, dvz);
      if (sp > maxV) { dvx *= maxV / sp; dvz *= maxV / sp; }

      // (a hunter shoving its target isn't "stuck" — but one wedged on a FLOWER or the frame is)
      const engaged = t.type === 'defend' && Math.hypot(t.target.pos.x - this.x, t.target.pos.z - this.z) < 0.9;
      if (!engaged) this._watchStuck(dt, Math.hypot(goal.x - this.x, goal.z - this.z), goal);
    }

    // ---- motion (mecanum: drive any direction while turning) ----
    const k = smoothFactor(dt, CONFIG.DRIVE_SMOOTHING * 1.2);
    this.vx += (dvx - this.vx) * k;
    this.vz += (dvz - this.vz) * k;
    const turnMax = CONFIG.MAX_TURN_RATE * (0.5 + 0.3 * this.skill);
    const omegaDes = enabled ? clamp(wrap(yawDes - this.yaw) * 5, -turnMax, turnMax) : 0;
    this.omega += (omegaDes - this.omega) * smoothFactor(dt, 0.08);
    this.yaw = wrap(this.yaw + this.omega * dt);
    this.x += this.vx * dt;
    this.z += this.vz * dt;
    this.sync();
    collideWithField(this);
    this.sync();

    r.inputActive = enabled && (Math.hypot(dvx, dvz) > 0.02 || Math.abs(omegaDes) > 0.05 || r.intakeOn);
    const dl = Math.hypot(dvx, dvz);
    r.driveDir = enabled && dl > 0.05 ? { x: dvx / dl, z: dvz / dl } : null;
  }

  /** If a robot sits on the straight line to the waypoint, go around it on the open side. */
  _aroundRobots(wp, goal) {
    const sx = wp.x - this.x, sz = wp.z - this.z;
    const len = Math.hypot(sx, sz);
    if (len < 0.3) return wp;
    const ux = sx / len, uz = sz / len;
    // obstacles: other robots, and FLOWERs we aren't driving up to
    const obs = this._others().filter((o) => o !== this.task.target).map((o) => ({ x: o.pos.x, z: o.pos.z, r: 0.58, pass: 0.72 }));
    for (const f of FIELD.FLOWERS) {
      if (Math.hypot(f.x - goal.x, f.z - goal.z) < 0.5) continue;
      obs.push({ x: f.x, z: f.z, r: FIELD.FLOWER_RADIUS + H * 1.3, pass: FIELD.FLOWER_RADIUS + H * 1.6 });
    }
    let block = null;
    for (const o of obs) {
      const ox = o.x - this.x, oz = o.z - this.z;
      const along = ox * ux + oz * uz;
      if (along < 0.05 || along > len + 0.3) continue;            // behind us / past the waypoint
      if (Math.hypot(o.x - goal.x, o.z - goal.z) < 0.35) continue; // it IS at our goal
      const off = Math.abs(ox * -uz + oz * ux);
      if (off < o.r && (!block || along < block.along)) block = { o, along };
    }
    if (!block) return wp;
    const { o } = block;
    let best = null;
    for (const side of [1, -1]) {
      const px = o.x + side * -uz * o.pass, pz = o.z + side * ux * o.pass;
      if (!reachable(px, pz)) continue; // (squeezing past the frame is fine if we physically fit)
      const c = Math.hypot(px - this.x, pz - this.z) + Math.hypot(goal.x - px, goal.z - pz);
      if (!best || c < best.c) best = { x: px, z: pz, c };
    }
    return best || wp;
  }

  /** Where to aim: just inside our HIVE's up-basket opening (with a little human error). */
  _aimPoint() {
    const aim = this.game.hiveAim(this.alliance);
    if (!this._aimNoise || this._aimNoise.up !== aim.up) {
      // skill sets the robot's normal miss size; the CPU accuracy slider scales it
      // (75% = normal, 100% = dead-on, 0% = 4× worse)
      const err = (0.015 + 0.06 * (1 - this.skill)) * 4 * (1 - cpuAccuracy(this.kind));
      this._aimNoise = { up: aim.up, x: gauss() * err * 2.5, y: gauss() * err, d: gauss() * err };
    }
    const n = this._aimNoise;
    // spread along the basket (x), a little up/down and in/out of the opening
    return { x: clamp(aim.x + n.x, Math.min(aim.xMin, aim.xMax) + 0.06, Math.max(aim.xMin, aim.xMax) - 0.06), y: aim.y + n.y, z: aim.z - aim.dirZ * n.d };
  }

  _tryShoot(dt, aim, yawErr) {
    this.fireTimer -= dt;
    const slow = Math.hypot(this.vx, this.vz) < 0.25;
    if (this.fireTimer > 0 || !slow || yawErr > 0.08 || !this.robot.hopper.length) return;
    // release point: top of the shooter, just ahead of center
    const p0 = new THREE.Vector3(this.x, 0.42, this.z).addScaledVector(this.fwd, 0.12);
    // 🎯 CPU accuracy below 75%: real shot scatter on top of the aim error
    const v = scatterShot(ballistic(p0, aim.x, aim.y, aim.z, aim.y + 0.4), (0.75 - cpuAccuracy(this.kind)) / 0.75);
    this.game.launchHeld(this.robot, p0, v.add(this.robot.vel));
    this.fireTimer = 0.3;
    this._aimNoise = null; // re-roll for the next shot
  }

  _watchStuck(dt, distToGoal, goal) {
    const s = this.stuck;
    s.t += dt;
    if (s.t < 1.0) return;
    const moved = Math.hypot(this.x - s.x, this.z - s.z);
    s.t = 0; s.x = this.x; s.z = this.z;
    if (distToGoal < 0.2 || moved > 0.1) { s.count = Math.max(0, s.count - 1); return; }
    s.count++;
    // back off sideways for a moment, then try again
    const gx = goal.x - this.x, gz = goal.z - this.z;
    const gl = Math.hypot(gx, gz) || 1;
    const side = Math.random() < 0.5 ? -1 : 1;
    this.detour = { x: this.x - (gx / gl) * 0.25 + side * (-gz / gl) * 0.45, z: this.z - (gz / gl) * 0.25 + side * (gx / gl) * 0.45, until: this.clock + 0.8 };
    if (s.count >= 3) { // give up on this target for a while
      const key = this.task.piece || this.task.flower;
      if (key) this.blacklist.set(key, this.clock + 8);
      this.task = { type: 'idle' };
      this.thinkTimer = 0;
      s.count = 0;
    }
  }

  statusText() {
    const n = this.robot.hopper.length;
    const what = {
      idle: 'waiting', wait: 'waiting', collect: 'collecting', depollinate: 'depollinating',
      score: 'shooting', flower: 'NECTAR → FLOWER', park: 'parking',
      defend: { block: 'blocking your shot', ram: 'bodying you', reset: 'backing off (pin count)' }[this.task.mode] || 'defending',
    }[this.task.type] || this.task.type;
    if (this.clock < (this.cautionUntil || 0)) return `${this.role === 'defense' ? '🛡' : this.role === 'aggressive' ? '🔥' : ''} ${what} (easing off) · ${n}`.trim();
    if (this.role === 'defense') return `🛡 ${what}`;
    if (this.role === 'aggressive') return `🔥 ${what} · ${n}`;
    return `${what} · ${n}`;
  }
}

/**
 * Launch velocity from p0 so the piece peaks at apexY and then comes DOWN
 * through (tx, ty, tz) — falling pieces are what the HIVE cells catch.
 */
export function ballistic(p0, tx, ty, tz, apexY) {
  const dx = tx - p0.x, dz = tz - p0.z;
  const d = Math.hypot(dx, dz) || 1;
  const up = Math.max(0.05, apexY - p0.y);
  const vy = Math.sqrt(2 * G * up);
  const tUp = vy / G;
  const tDown = Math.sqrt(2 * Math.max(0.01, apexY - ty) / G);
  const vh = d / (tUp + tDown);
  return new THREE.Vector3((dx / d) * vh, vy, (dz / d) * vh);
}

// =============================================================================
//  The CPU robot squad
// =============================================================================
export class CpuSquad {
  /** roster: [{ name, team: 'partner'|'opponent', slot, skill, role, rotationY, model }] (see lineup.js) */
  constructor({ scene, game, playerAlliance, roster, loadModel }) {
    this.game = game;
    this.scene = scene;
    this.enabled = true;
    const enemy = otherAlliance(playerAlliance);
    this.bots = roster.map((c) => {
      const alliance = c.team === 'partner' ? playerAlliance : enemy;
      const bot = new CpuRobot({ scene, game, alliance, ...c });
      game.addRobot(bot.robot);
      if (c.model) {
        loadModel(c.model).then((obj) => obj && bot.setModel(obj)).catch((e) => console.warn(`[CPU] ${c.name} model failed`, e));
      }
      return bot;
    });
  }

  resetAll() { for (const b of this.bots) b.resetToStart(); }

  /** Take every robot off the field (before swapping in a new lineup). */
  dispose() {
    for (const b of this.bots) {
      this.game.removeRobot(b.robot);
      this.scene.remove(b.group);
      b.tag.material.map?.dispose();
      b.tag.material.dispose();
    }
    this.bots = [];
  }

  setEnabled(on) {
    this.enabled = on;
    for (const b of this.bots) {
      b.setVisible(on);
      if (on) { if (!this.game.robots.includes(b.robot)) this.game.addRobot(b.robot); b.resetToStart(); }
      else this.game.removeRobot(b.robot);
    }
  }

  update(dt) {
    if (!this.enabled) return;
    for (const b of this.bots) b.update(dt);
  }

  /** Bodies for robot-vs-robot collisions. */
  bodies() { return this.enabled ? this.bots : []; }
}
