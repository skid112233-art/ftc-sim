// =============================================================================
//  src/bodies.js — robot-vs-field and robot-vs-robot collisions (top-down 2D)
//
//  A "body" is any robot: { x, z, fwd, right } where fwd / right are unit
//  THREE.Vector3s in the floor plane. Every robot is an 18" square (half size
//  CONFIG.ROBOT_HALF_SIZE). These helpers only move x / z; the caller re-syncs
//  its transform afterwards.
// =============================================================================
import { CONFIG } from './controls.js';
import { FIELD, FRAME_ENDS } from './gameRules.js';

const H = CONFIG.ROBOT_HALF_SIZE;

/** Keep the robot inside the perimeter walls. */
export function keepInField(b) {
  const LIM = CONFIG.FIELD_HALF - H;
  b.x = Math.max(-LIM, Math.min(LIM, b.x));
  b.z = Math.max(-LIM, Math.min(LIM, b.z));
}

/** Robot square vs. an axis-aligned box (separating-axis test) → pushed out. */
export function pushOutOfBox(b, box) {
  const bcx = (box.minX + box.maxX) / 2, bcz = (box.minZ + box.maxZ) / 2;
  const bhx = (box.maxX - box.minX) / 2, bhz = (box.maxZ - box.minZ) / 2;
  const dx = b.x - bcx, dz = b.z - bcz;
  let best = null;
  for (const [ax, az] of [[1, 0], [0, 1], [b.fwd.x, b.fwd.z], [b.right.x, b.right.z]]) {
    const rr = H * Math.abs(b.fwd.x * ax + b.fwd.z * az) + H * Math.abs(b.right.x * ax + b.right.z * az);
    const br = bhx * Math.abs(ax) + bhz * Math.abs(az);
    const d = dx * ax + dz * az;
    const overlap = rr + br - Math.abs(d);
    if (overlap <= 0) return false;
    if (!best || overlap < best.o) best = { o: overlap, ax, az, s: Math.sign(d) || 1 };
  }
  b.x += best.ax * best.o * best.s;
  b.z += best.az * best.o * best.s;
  return true;
}

/** Robot square vs. a circle (FLOWER tube) → pushed out. */
export function pushOutOfCircle(b, cx, cz, radius) {
  const dx = b.x - cx, dz = b.z - cz;
  const lx = dx * b.fwd.x + dz * b.fwd.z, lz = dx * b.right.x + dz * b.right.z;
  const qx = Math.max(-H, Math.min(H, -lx)), qz = Math.max(-H, Math.min(H, -lz));
  const ex = -lx - qx, ez = -lz - qz;
  const d = Math.hypot(ex, ez);
  if (d >= radius) return false;
  if (d < 1e-6) { // circle center inside the robot: push straight away
    const n = Math.hypot(dx, dz) || 1;
    b.x = cx + (dx / n) * (H + radius);
    b.z = cz + (dz / n) * (H + radius);
    return true;
  }
  const push = radius - d;
  const nx = -ex / d, nz = -ez / d;
  b.x += (b.fwd.x * nx + b.right.x * nz) * push;
  b.z += (b.fwd.z * nx + b.right.z * nz) * push;
  return true;
}

/** All static field obstacles: walls, the HIVE frame's two ends and the four FLOWERs.
 *  (The middle of the HIVE is open underneath: robots can drive through it.) */
export function collideWithField(b) {
  keepInField(b);
  for (const end of FRAME_ENDS) pushOutOfBox(b, end);
  for (const f of FIELD.FLOWERS) pushOutOfCircle(b, f.x, f.z, FIELD.FLOWER_RADIUS);
}

/**
 * Two robot squares (separating-axis test). If they overlap, each is pushed half
 * the overlap apart. Returns the push direction (from a to b) or null.
 */
export function separateBodies(a, b) {
  const dx = b.x - a.x, dz = b.z - a.z;
  if (dx * dx + dz * dz > (4 * H) * (4 * H)) return null; // far apart
  let best = null;
  for (const [ax, az] of [[a.fwd.x, a.fwd.z], [a.right.x, a.right.z], [b.fwd.x, b.fwd.z], [b.right.x, b.right.z]]) {
    const ra = H * Math.abs(a.fwd.x * ax + a.fwd.z * az) + H * Math.abs(a.right.x * ax + a.right.z * az);
    const rb = H * Math.abs(b.fwd.x * ax + b.fwd.z * az) + H * Math.abs(b.right.x * ax + b.right.z * az);
    const d = dx * ax + dz * az;
    const overlap = ra + rb - Math.abs(d);
    if (overlap <= 0) return null;
    if (!best || overlap < best.o) best = { o: overlap, ax, az, s: Math.sign(d) || 1 };
  }
  const half = best.o / 2;
  a.x -= best.ax * half * best.s; a.z -= best.az * half * best.s;
  b.x += best.ax * half * best.s; b.z += best.az * half * best.s;
  return { x: best.ax * best.s, z: best.az * best.s };
}
