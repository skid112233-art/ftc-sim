// =============================================================================
//  src/lineup.js — who's on the field: your alliance, your partner, the opponents
//
//  A lineup looks like:
//    { alliance: 'RED' | 'BLUE',
//      partner:   { robot: 'Polaris', role?: 'offense' | 'defense' | 'aggressive' },
//      opponents: [{ robot, role? }, { robot, role? }] }
//  robot = a name from CONFIG.CPU_CATALOG; role left out = that robot's usual style.
//  The choice (and whether to shuffle every match) is remembered between launches.
// =============================================================================
import { CONFIG } from './controls.js';

export const ROLES = ['offense', 'defense', 'aggressive'];
export const ROLE_LABEL = { offense: 'Offense (scores)', defense: 'Defense (hunts)', aggressive: 'Aggressive (hunts + shoots)' };

const KEY = 'ftcsim.lineup.v1';
const robots = () => Object.keys(CONFIG.CPU_CATALOG);
const pick = (a) => a[Math.floor(Math.random() * a.length)];

function valid(l) {
  const names = robots();
  const okSlot = (s) => s && names.includes(s.robot) && (!s.role || ROLES.includes(s.role));
  return l && (l.alliance === 'RED' || l.alliance === 'BLUE') && okSlot(l.partner) &&
    Array.isArray(l.opponents) && l.opponents.length === 2 && l.opponents.every(okSlot);
}

/** Fisher–Yates shuffle (a copy). */
function shuffled(a) {
  const b = [...a];
  for (let i = b.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [b[i], b[j]] = [b[j], b[i]];
  }
  return b;
}

/**
 * A random alliance for you, a random partner and two random opponents (usual styles).
 * No robot appears twice: your partner is never also an opponent, and the two
 * opponents are different robots. (Repeats only if the catalog has < 3 robots.)
 */
export function randomLineup() {
  const names = robots();
  let order = shuffled(names);
  while (order.length < 3) order = order.concat(shuffled(names)); // tiny catalog: repeats unavoidable
  return {
    alliance: Math.random() < 0.5 ? 'RED' : 'BLUE',
    partner: { robot: order[0] },
    opponents: [{ robot: order[1] }, { robot: order[2] }],
  };
}

export function loadLineupPrefs() {
  let saved = null;
  try { saved = JSON.parse(localStorage.getItem(KEY) || 'null'); } catch { /* ignore */ }
  const fallback = valid(CONFIG.DEFAULT_LINEUP) ? CONFIG.DEFAULT_LINEUP : randomLineup();
  return {
    shuffle: typeof saved?.shuffle === 'boolean' ? saved.shuffle : CONFIG.SHUFFLE_LINEUP !== false,
    lineup: valid(saved?.lineup) ? saved.lineup : fallback,
  };
}

export function saveLineupPrefs(prefs) {
  try { localStorage.setItem(KEY, JSON.stringify(prefs)); } catch { /* ignore */ }
}

/** Lineup → the CpuSquad roster (partner takes start spot 1 next to you; opponents 0 and 1). */
export function toRoster(lineup) {
  const entry = (slotSpec, team, slot) => {
    const c = CONFIG.CPU_CATALOG[slotSpec.robot];
    return { name: slotSpec.robot, kind: slotSpec.robot, team, slot, skill: c.skill, rotationY: c.rotationY, model: c.model, role: slotSpec.role || c.role };
  };
  const roster = [
    entry(lineup.partner, 'partner', 1),
    entry(lineup.opponents[0], 'opponent', 0),
    entry(lineup.opponents[1], 'opponent', 1),
  ];
  // two copies of the same robot on one alliance → number them so you can tell them apart
  if (roster[1].name === roster[2].name) { roster[1].name += ' 1'; roster[2].name += ' 2'; }
  return roster;
}

export function describeLineup(l) {
  const s = (x) => `${x.robot}${x.role ? ` (${x.role})` : ''}`;
  return `You: ${l.alliance} · partner ${s(l.partner)} · vs ${s(l.opponents[0])} + ${s(l.opponents[1])}`;
}
