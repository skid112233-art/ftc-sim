// =============================================================================
//  src/controls.js
//  CONFIG block, Nintendo Switch Pro Controller input, keyboard fallback,
//  and mecanum drive math for the FTC BIOBUZZ driver simulator.
// =============================================================================

// ╔═══════════════════════════════════════════════════════════════════════════╗
// ║                         ★  CONFIG — TUNE ME  ★                           ║
// ║  Most "my robot is sideways / floating / tiny / huge" problems are fixed  ║
// ║  by changing ONE number in this block and saving (Vite reloads the page). ║
// ╚═══════════════════════════════════════════════════════════════════════════╝
import { SwitchHid } from './switchHid.js';

export const CONFIG = {
  // ---------- CAD files (tried in order; first one that exists is used) ----------
  // The "-lite" versions are optional optimized copies (see the README steps).
  // If they don't exist, the original Onshape exports are loaded instead.
  ROBOT_MODEL_URLS: ['/models/chassis-lite.glb', '/models/Sparky_Jr.glb'],
  FIELD_MODEL_URLS: ['/models/field-lite.glb', '/models/field.glb'],

  // ---------- Robot CAD alignment ----------
  ROBOT_SCALE: 1.0,              // 1.0 = exported in meters
                                 // 0.0254 = exported in inches
                                 // 0.001  = exported in millimeters
  ROBOT_Y_OFFSET: 0.0,           // meters; raise (+) / lower (-) the CAD so wheels touch the tiles
  ROBOT_ROTATION_Y_OFFSET: Math.PI, // radians; Math.PI = flip front/back, Math.PI / 2 = quarter turn
                                 // (Math.PI because your intake + depollinator are on the CAD's -X end)
                                 // Tip: press T in the sim to rotate 90° at a time and read the value.
  ROBOT_AUTO_CENTER: true,       // centers the CAD footprint on the robot origin & puts it on the floor

  // ---------- Depollinator CAD (public/models/depollinator.glb) ----------
  // Exported from the robot assembly, so it already lines up with chassis.glb.
  // It swings about a hinge (in the robot CAD's own coordinates, meters).
  DEPOLLINATOR_URL: '/models/depollinator.glb',
  DEPOLLINATOR_HINGE: { x: -0.33, y: 0.085 },  // hinge point found from the side-plate geometry
  DEPOLLINATOR_DEPLOYED_DEG: 0,                // the pose it was exported in (bar at floor level)
  DEPOLLINATOR_STOWED_DEG: -110,               // swung up; flip the sign if it swings the wrong way
  DEPOLLINATOR_SWING_TIME: 0.12,               // seconds (smoothing)

  // ---------- Driver Station camera ----------
  DRIVER_VIEW_SIDE: 'ALLIANCE',  // 'ALLIANCE' = your alliance's side, or 'LEFT' (-X / RED wall), 'RIGHT' (+X / BLUE wall)
                                 // V key swaps sides in the sim. Field-centric "forward" = away from the camera side.
  DRIVER_VIEW_PITCH_DEG: 45,     // looking down at the field at 45°
  DRIVER_VIEW_DISTANCE: 4.2,     // meters from field center to the camera (along the line of sight)

  // ---------- Field CAD alignment ----------
  FIELD_SCALE: 1.0,              // 1.0 = meters (0.0254 inches, 0.001 mm) — visuals only
  FIELD_Y_OFFSET: 0.0,           // meters; move the field CAD up/down so the tiles sit at y = 0

  // ---------- Which alliance you drive ----------
  // ---------- CPU robots (full 2v2: 1 partner + 2 opponents) ----------
  // The robots you can put on the field. Pick the lineup in the sim (L key → LINEUP
  // panel), hit 🎲 Randomize, or let it shuffle a new random lineup every match.
  // model: tried in order (the "-lite" copy is made automatically from the .glb you
  // drop into public/models). rotationY: turn the CAD so its intake faces the white
  // arrow on the front bumper (0, Math.PI / 2, Math.PI, -Math.PI / 2).
  // skill 0..1: driving speed + shooting accuracy.
  // role = its usual play style: 'offense' (collect + shoot), 'defense' (hunts an
  // opponent — you, if you're on the other side — bodies it and blocks its shots; it
  // is allowed to foul, and the fouls are called) or 'aggressive' (hunts and bodies
  // too, but grabs POLLEN and shoots now and then). You can change it per match.
  CPU_CATALOG: {
    'Polaris': { skill: 0.8, role: 'offense', rotationY: Math.PI / 2,
      model: ['/models/polaris-lite.glb', '/models/Polaris.glb'] },
    'DT Bot': { skill: 0.85, role: 'aggressive', rotationY: Math.PI / 2,
      model: ['/models/biobuzz-dt-robot-lite.glb', '/models/BIOBUZZ DT ROBOT.glb'] },
    'GoBilda': { skill: 0.9, role: 'defense', rotationY: Math.PI / 2,
      model: ['/models/gobilda-lite.glb', '/models/GoBilda.glb'] },
  },
  // Lineup used when shuffling is off and nothing has been saved yet.
  DEFAULT_LINEUP: {
    alliance: 'RED',             // your alliance: 'RED' (driver station on the -X wall) or 'BLUE' (+X wall)
    partner: { robot: 'Polaris' },
    opponents: [{ robot: 'DT Bot' }, { robot: 'GoBilda' }],
  },
  SHUFFLE_LINEUP: true,          // default for "new random lineup every match" (the panel remembers your choice)

  // ---------- Drivetrain ----------
  MAX_SPEED: 1.6,                // m/s at full stick (typical 312 RPM mecanum ≈ 1.5–1.8 m/s)
  STRAFE_EFFICIENCY: 0.9,        // mecanum strafes a bit slower than it drives forward
  MAX_TURN_RATE: 4.0,            // rad/s at full right stick
  SLOW_MODE_SCALE: 0.4,          // ZL held → 40% speed
  DRIVE_SMOOTHING: 0.12,         // seconds; exponential velocity damping (higher = floatier)

  // ---------- Stick calibration (Switch Pro on macOS Chrome) ----------
  DEADZONE: 0.12,                // inner deadzone
  OUTER_RANGE: 0.92,             // stick value treated as 100% (Switch sticks rarely reach 1.0)

  // ---------- Robot & field size ----------
  ROBOT_HALF_SIZE: 0.2286,       // 9 in = half of an 18 in robot
  FIELD_HALF: 1.8288,            // 6 ft = half of the 12 x 12 ft field
  RESET_POSE: { x: 0, z: 0, heading: 0 }, // Plus (+) button. Note: field center holds the
                                          // HIVE frame, so the robot is pushed to its edge.

  // ---------- Mechanisms ----------
  SLIDE_MAX_HEIGHT: 0.73,        // meters of linear-slide travel (29 in limit)
  SLIDE_SPEED: 0.9,              // m/s at full speed
  SLIDE_SMOOTHING: 0.08,         // seconds
  PRELOAD_POLLEN: 4,             // POLLEN each robot starts the match holding: the max (0 = no preloads)
  POSSESSION_LIMIT: 4,           // G407: more than this many held = MINOR foul
  HOPPER_PHYSICAL_MAX: 5,        // the hopper can physically jam one extra piece (so G407 can happen)
  LAUNCH_SPEED: 5.0,             // m/s default launcher power (D-pad ←/→ adjusts)
  LAUNCH_PITCH_DEG: 62,          // default wrist angle in LAUNCH mode (D-pad ↑/↓ adjusts)
  DROP_MODE_SLIDE_FRACTION: 0.45,// slide ≥ 45% → launcher switches to gentle FLOWER DROP mode
  DROP_SPEED: 0.45,              // m/s release speed in DROP mode
  DROP_PITCH_DEG: -15,           // wrist angle in DROP mode
  LAUNCH_INTERVAL: 0.1,          // hold R: one piece every 0.1 s (a tap always fires instantly)

  // ---------- Shot accuracy (the 🎯 sliders change these live; your choice is remembered) ----------
  // 1.0 = never misses · 0 = wild. A CPU robot at 0.75 = its normal skill-based aim.
  // CPU: one value per robot in CPU_CATALOG (by name); missing → CPU_DEFAULT.
  ACCURACY: { PLAYER: 1.0, CPU_DEFAULT: 0.75, CPU: {} },
  // At 0% a shot scatters this much (1 standard deviation), shrinking to nothing at 100%
  // (for CPU robots: at 75%, where their own skill-based aim error takes over).
  SPREAD_AT_ZERO: { YAW_DEG: 7, PITCH_DEG: 5, SPEED_PCT: 6 },

  // ---------- Turret (Sparky Jr's shooter spins on a turntable) ----------
  // The turret auto-aims at your HIVE opening wherever you drive; D-pad ←/→ nudges it.
  TURRET: {
    ENABLED: true,
    LIMIT_DEG: 170,        // turns at most this far either way from straight ahead (cable limit)
    SPEED_DEG: 300,        // max slew speed, degrees per second
    NUDGE_DEG_PER_S: 40,   // D-pad ←/→ held: manual offset speed
    NUDGE_MAX_DEG: 45,     // largest manual offset
    // Sparky Jr's hood is fixed: balls always leave at HOOD_DEG. With AUTO_ARC the flywheel
    // speed is set for you so the ball drops into the opening from wherever you are (and it
    // makes up for your driving). D-pad ↑/↓ or the stick clicks (- / =) = shorter / longer.
    HOOD_DEG: 65,
    AUTO_ARC: true,
    TIP: { FORWARD_M: 0.1, HEIGHT_M: 0.33 }, // where balls leave: just ahead of the turret axis, at Sparky Jr's flywheels
    TRIM_STEP_M: 0.05, TRIM_MAX_M: 0.4,
    // Shooting range: shots only go in from the band beside the HIVEs, from the near edge of your
    // HIVE to this fraction of the way to the far edge of the other HIVE, on your opening's side
    // (0 = shoot from anywhere)
    RANGE_FRACTION: 0.625,
  },

  // ---------- Gamepad button indices (W3C "standard" mapping) ----------
  // In Chrome's standard mapping the face buttons are by POSITION:
  //   0 = bottom (Switch "B"), 1 = right ("A"), 2 = left ("Y"), 3 = top ("X").
  // The indices below follow the spec you gave. If Lower/Raise feel swapped on
  // your controller, just swap the two SLIDE numbers.
  BUTTONS: {
    SLIDE_DOWN: 3,    // "Y" per spec
    SLIDE_UP: 2,      // "X" per spec
    START_TIMER: 1,   // A (Switch: right button). Xbox/Logitech pads use START_TIMER_XBOX.
    START_TIMER_XBOX: 0, // A on Xbox / Logitech (bottom button)
    REVERSE_MOD: 4,   // L  (hold with ZR to spit pieces out)
    LAUNCH: 5,        // R
    SLOW: 6,          // ZL
    INTAKE: 7,        // ZR
    TOGGLE_DRIVE: 8,  // Minus (-)
    RESET_POSE: 9,    // Plus (+)
    POWER_DOWN: 10,   // left-stick click
    POWER_UP: 11,     // right-stick click
    DPAD_UP: 12, DPAD_DOWN: 13, DPAD_LEFT: 14, DPAD_RIGHT: 15,
  },
};

// -----------------------------------------------------------------------------
//  Stick shaping: deadzone + outer-range rescale
//  |v| < 0.12          → 0
//  0.12 … 0.92         → 0 … 1 (linear)
//  > 0.92              → 1
// -----------------------------------------------------------------------------
export function shapeAxis(v) {
  const a = Math.abs(v);
  if (a < CONFIG.DEADZONE) return 0;
  const scaled = (a - CONFIG.DEADZONE) / (CONFIG.OUTER_RANGE - CONFIG.DEADZONE);
  return Math.sign(v) * Math.min(1, scaled);
}

/** Exponential smoothing factor for a time constant (frame-rate independent). */
export function smoothFactor(dt, tau) {
  return tau <= 0 ? 1 : 1 - Math.exp(-dt / tau);
}

const clamp1 = (v) => Math.max(-1, Math.min(1, v));

// -----------------------------------------------------------------------------
//  Controller layouts
//  • 'standard'   — the browser recognised the controller (W3C standard mapping),
//                   e.g. an official Nintendo Switch Pro Controller.
//  • 'switch-raw' — a Switch-style controller the browser does NOT recognise
//                   (licensed PDP / HORI / PowerA "Pro Controller"s). It sends the
//                   Switch "simple HID" report: buttons in Nintendo order
//                   (B A Y X L R ZL ZR − + LS RS Home Capture), a HAT switch for
//                   the D-pad, and the right stick on its own axes.
//  • 'generic'    — any other unrecognised gamepad (best guess).
// -----------------------------------------------------------------------------
const SWITCH_STYLE = /pro controller|switch|057e|0e6f|0f0d|20d6|hori|pdp|powera/i;
// Xbox-layout pads (A bottom, B right, X left, Y top): official Xbox controllers,
// Logitech F310 / F510 / F710 and other XInput pads. Checked BEFORE SWITCH_STYLE,
// because PDP / PowerA / HORI make Xbox controllers too.
const XBOX_STYLE = /xbox|x-box|xinput|microsoft|045e|logitech|046d|f310|f510|f710|dual action|rumblepad/i;
const LOGITECH = /logitech|046d|dual action|rumblepad/i;
// Logitech in DirectInput ("D") mode when the browser has no mapping for it:
// raw buttons are X A B Y LB RB LT RT Back Start LS RS. standard index → raw index:
const LOGITECH_RAW_BUTTONS = [1, 2, 0, 3, 4, 5, 6, 7, 8, 9, 10, 11];

/** 'xbox' | 'switch' | 'other' — decides which letters the legend shows and which button starts. */
export function padFamily(id = '') {
  if (XBOX_STYLE.test(id)) return 'xbox';
  if (SWITCH_STYLE.test(id)) return 'switch';
  return 'other';
}

/** Raw HID hat switch → D-pad. Neutral reads outside -1…1. */
function decodeHat(v) {
  if (v === undefined || Math.abs(v) > 1.05) return { up: false, down: false, left: false, right: false };
  const dir = Math.round((v + 1) * 3.5) & 7; // 0 = up, 1 = up-right … 7 = up-left
  return { up: dir === 7 || dir <= 1, right: dir >= 1 && dir <= 3, down: dir >= 3 && dir <= 5, left: dir >= 5 };
}

/** Work out where the sticks, buttons and D-pad live on this controller. */
function describePad(pad, hatMemory) {
  const family = padFamily(pad.id);
  if (pad.mapping === 'standard') {
    const label = family === 'xbox' ? 'Xbox layout' : family === 'switch' ? 'Switch layout' : 'standard mapping';
    return { layout: 'standard', family, label, lx: 0, ly: 1, rx: 2, ry: 3, hat: -1 };
  }
  // The hat rests outside -1…1 (≈1.29); remember its index once seen at rest.
  let hat = hatMemory.get(pad.index);
  if (hat === undefined) {
    hat = pad.axes.findIndex((v) => Math.abs(v - 9 / 7) < 0.03 || Math.abs(v - 8 / 7) < 0.03);
    if (hat >= 0) hatMemory.set(pad.index, hat);
  }
  const switchStyle = family === 'switch';
  const logitechRaw = family === 'xbox' && LOGITECH.test(pad.id) && pad.buttons.length >= 10;
  let lx = 0, ly = 1, rx = 2, ry = 3;
  if (pad.axes.length >= 10) {
    // macOS Chrome/Electron: axis index = HID usage (X=0 Y=1 Z=2 Rx=3 Ry=4 Rz=5 … Hat=9)
    const live = (i) => pad.axes[i] !== undefined;
    if (logitechRaw) { rx = 2; ry = 5; }                         // Logitech D-mode: right stick = Z/Rz
    else if (switchStyle || (live(3) && live(4))) { rx = 3; ry = 4; } // Switch-style: right stick = Rx/Ry
    else { rx = 2; ry = 5; }                                     // many generic pads: Z/Rz
  } else {
    // compact layout: sticks are the non-hat axes, in order
    const sticks = pad.axes.map((_, i) => i).filter((i) => i !== hat);
    [lx, ly, rx, ry] = [sticks[0] ?? 0, sticks[1] ?? 1, sticks[2] ?? 2, sticks[3] ?? 3];
  }
  if (logitechRaw) {
    return { layout: 'logitech-raw', family, label: 'Logitech layout (raw)', lx, ly, rx, ry, hat, buttonMap: LOGITECH_RAW_BUTTONS };
  }
  return {
    layout: switchStyle ? 'switch-raw' : 'generic',
    family,
    label: switchStyle ? 'Switch layout (raw)' : family === 'xbox' ? 'Xbox layout (raw)' : 'generic layout',
    lx, ly, rx, ry, hat,
  };
}

const isPressed = (b) => !!b && (b.pressed || b.value > 0.5);

// -----------------------------------------------------------------------------
//  DriverInput — reads the controller (plus a keyboard fallback)
// -----------------------------------------------------------------------------
export class DriverInput {
  constructor() {
    this.keys = new Set();        // keys currently held
    this.keyPresses = new Set();  // keys pressed since last poll (edge)
    this.prev = { buttons: [], dpad: {} };
    this.lastActive = new Map();  // pad index → time it last sent input
    this.hatMemory = new Map();   // pad index → axis index of its hat switch
    this.lastSample = new Map();  // pad index → previous axes/buttons (activity detection)
    this.activeIndex = null;
    this.hid = new SwitchHid();    // direct connection for licensed Pro Controllers (sticks!)

    window.addEventListener('keydown', (e) => {
      const tag = e.target?.tagName;
      if (tag === 'INPUT' || tag === 'SELECT' || tag === 'TEXTAREA') return;
      if (!e.repeat) this.keyPresses.add(e.code);
      this.keys.add(e.code);
      if (['Space', 'ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight', 'Tab'].includes(e.code)) {
        e.preventDefault();
      }
    });
    window.addEventListener('keyup', (e) => this.keys.delete(e.code));
    window.addEventListener('blur', () => this.keys.clear());
  }

  listPads() {
    const pads = navigator.getGamepads ? [...navigator.getGamepads()].filter((p) => p && p.connected) : [];
    const hidPad = this.hid.livePad();
    return hidPad ? [hidPad, ...pads] : pads;
  }

  /**
   * Use the controller that is actually sending input. (macOS can list one
   * controller several times — e.g. a Bluetooth entry plus a dead duplicate.)
   */
  getGamepad() {
    const pads = this.listPads();
    const now = performance.now();
    // A controller we talk to directly in full mode always wins (its basic-mode twin has no sticks).
    const hidPad = this.hid.livePad();
    if (hidPad) {
      this.activeIndex = hidPad.index;
      this._logPads(pads, now);
      return hidPad;
    }
    for (const p of pads) {
      // Active = values CHANGED since last frame. (A phantom duplicate can report a
      // stick stuck at full forever; absolute values would make it look "busy".)
      const before = this.lastSample.get(p.index);
      const axes = [...p.axes];
      const buttons = p.buttons.map((b) => b.value);
      if (before) {
        const axisMoved = axes.some((v, i) => Math.abs(v - (before.axes[i] ?? v)) > 0.08);
        const btnChanged = buttons.some((v, i) => Math.abs(v - (before.buttons[i] ?? v)) > 0.3);
        if (axisMoved || btnChanged) this.lastActive.set(p.index, now);
      }
      this.lastSample.set(p.index, { axes, buttons });
    }
    let best = null;
    for (const p of pads) {
      const t = this.lastActive.get(p.index) ?? -1;
      const bt = best ? this.lastActive.get(best.index) ?? -1 : -2;
      const keep = p.index === this.activeIndex && best?.index !== this.activeIndex; // sticky on ties
      if (t > bt || (t === bt && (keep || (p.mapping === 'standard' && best?.mapping !== 'standard')))) best = p;
    }
    this.activeIndex = best ? best.index : null;
    this._logPads(pads, now);
    return best;
  }

  /** Every 0.25 s while anything is moving, print raw pad data (saved to controller.log by the app). */
  _logPads(pads, now) {
    if (now - (this._lastLog ?? 0) < 250) return;
    this._lastLog = now;
    const sig = pads.map((p) => p.index + ':' + p.axes.map((v) => v.toFixed(2)).join(',') + '|' +
      p.buttons.map((b, i) => (b.pressed || b.value > 0.5 ? i : '')).filter(String).join(',')).join(' ; ');
    if (sig === this._lastSig) return;
    this._lastSig = sig;
    const active = this.activeIndex;
    console.log('[pad] ' + pads.map((p) =>
      `#${p.index}${p.index === active ? '*' : ''} "${p.id}" map=${p.mapping || 'none'} axes=[${p.axes.map((v) => v.toFixed(2)).join(' ')}] btn=[${p.buttons.map((b, i) => (b.pressed || b.value > 0.5 ? i : '')).filter(String).join(' ')}]`).join('  ||  '));
  }

  /** Call once per frame. Returns a plain object describing driver intent. */
  poll() {
    const pad = this.getGamepad();
    const L = pad ? describePad(pad, this.hatMemory) : null;
    const B = CONFIG.BUTTONS;
    // Logical (standard) index → this pad's physical button.
    const phys = (i) => (L?.buttonMap ? L.buttonMap[i] ?? -1 : i);
    const btn = (i) => !!pad && isPressed(pad.buttons[phys(i)]);
    const edge = (i) => btn(i) && !this.prev.buttons[phys(i)];
    const startBtn = L?.family === 'xbox' ? B.START_TIMER_XBOX : B.START_TIMER;
    const key = (c) => this.keys.has(c);
    const tap = (c) => this.keyPresses.has(c);

    // ---- D-pad: buttons 12-15 on standard pads, the hat switch on raw ones ----
    let dpad = { up: false, down: false, left: false, right: false };
    if (pad && L.layout === 'standard') {
      dpad = { up: btn(B.DPAD_UP), down: btn(B.DPAD_DOWN), left: btn(B.DPAD_LEFT), right: btn(B.DPAD_RIGHT) };
    } else if (pad && L.hat >= 0) {
      dpad = decodeHat(pad.axes[L.hat]);
    }
    const dEdge = (d) => dpad[d] && !this.prev.dpad[d];

    // ---- Sticks ----
    let forward = 0, strafe = 0, turn = 0;
    if (pad) {
      forward = -shapeAxis(pad.axes[L.ly] ?? 0); // left stick Y inverted (stick up = forward)
      strafe = shapeAxis(pad.axes[L.lx] ?? 0);   // left stick X (right = strafe right)
      turn = -shapeAxis(pad.axes[L.rx] ?? 0);    // right stick X inverted (+ = rotate left / CCW)
    }
    // Keyboard fallback: WASD + Q/E
    forward = clamp1(forward + (key('KeyW') ? 1 : 0) - (key('KeyS') ? 1 : 0));
    strafe = clamp1(strafe + (key('KeyD') ? 1 : 0) - (key('KeyA') ? 1 : 0));
    turn = clamp1(turn + (key('KeyQ') ? 1 : 0) - (key('KeyE') ? 1 : 0));

    const zr = btn(B.INTAKE) || key('Space') || key('KeyB');
    const reverse = (btn(B.REVERSE_MOD) && btn(B.INTAKE)) || key('KeyB');

    const state = {
      connected: !!pad,
      name: pad ? pad.id : '',
      isSwitchPro: !!pad && SWITCH_STYLE.test(pad.id),
      family: L ? L.family : 'none',
      recognised: !!pad && L.family !== 'other',
      mapping: pad ? pad.mapping : '',
      layoutLabel: L ? L.label : '',
      padCount: this.listPads().length,

      forward, strafe, turn,
      slow: btn(B.SLOW) || key('ShiftLeft') || key('ShiftRight'),
      intake: zr && !reverse,
      reverse,
      slideUp: btn(B.SLIDE_UP) || key('ArrowUp'),
      slideDown: btn(B.SLIDE_DOWN) || key('ArrowDown'),
      wristUp: dpad.up || key('BracketRight'),
      wristDown: dpad.down || key('BracketLeft'),

      // one-shot (edge-triggered) actions
      launch: edge(B.LAUNCH) || tap('KeyF'),
      launchHeld: btn(B.LAUNCH) || key('KeyF'),
      start: edge(startBtn) || tap('Enter'),
      toggleDrive: edge(B.TOGGLE_DRIVE) || tap('KeyG'),
      resetPose: edge(B.RESET_POSE) || tap('Digit0') || tap('Home'),
      // Launcher power: stick clicks (the D-pad ←/→ nudges the turret instead, unless the turret is off)
      powerUp: edge(B.POWER_UP) || tap('Equal') || (!CONFIG.TURRET.ENABLED && dEdge('right')),
      powerDown: edge(B.POWER_DOWN) || tap('Minus') || (!CONFIG.TURRET.ENABLED && dEdge('left')),
      turretLeft: dpad.left || key('Comma'),    // nudge the turret counter-clockwise
      turretRight: dpad.right || key('Period'), // … clockwise
      camera: tap('KeyC'),
      swapView: tap('KeyV'),
      toggleMode: tap('KeyM'),
      humanPlayer: tap('KeyP'),
      toggleZones: tap('KeyZ'),
      rotateModel: tap('KeyT'),
      toggleCpu: tap('KeyO'),
      toggleLineup: tap('KeyL'),
      togglePadDebug: tap('KeyK'),
    };

    state.mechanismActive = state.intake || state.reverse || state.slideUp || state.slideDown || state.launch;
    state.driveActive = Math.abs(forward) + Math.abs(strafe) + Math.abs(turn) > 0;

    // remember for edge detection
    this.prev = { buttons: pad ? pad.buttons.map(isPressed) : [], dpad };
    this.keyPresses.clear();
    return state;
  }

  /** Text for the K-key controller test panel: every pad, raw values, and what it maps to. */
  debugText() {
    const pads = this.listPads();
    const head = `Direct (full-mode) connection: ${this.hid.status}\n\n`;
    if (!pads.length) return head + 'No controllers visible.\nPress any button on the controller (the app only sees it after a press).';
    return head + pads.map((p) => {
      const L = describePad(p, this.hatMemory);
      const active = p.index === this.activeIndex ? '  ◀ IN USE' : '';
      const axes = p.axes.map((v, i) => `${i}:${v.toFixed(2)}`).join('  ');
      const pressed = p.buttons.map((b, i) => (isPressed(b) ? i : null)).filter((i) => i !== null).join(' ') || '—';
      const hat = L.hat >= 0 ? Object.entries(decodeHat(p.axes[L.hat])).filter(([, v]) => v).map(([k]) => k).join('+') || 'centered' : 'n/a';
      return `#${p.index} ${p.id}${active}\n` +
        `   mapping: "${p.mapping || 'none'}" → ${L.label}  (L-stick ${L.lx}/${L.ly}, R-stick ${L.rx}/${L.ry}, hat ${L.hat})\n` +
        `   axes:    ${axes}\n` +
        `   buttons pressed: ${pressed}    D-pad: ${hat}`;
    }).join('\n\n');
  }
}

// -----------------------------------------------------------------------------
//  Mecanum drive math
//
//  Inputs are normalized (-1…1):
//    forward : + = away from driver (field-centric) / robot front (robot-centric)
//    strafe  : + = right
//    turn    : + = rotate left (counter-clockwise seen from above)
//  heading   : robot yaw relative to "straight away from the driver", CCW + (radians)
//
//  Returns body-frame target velocities:
//    vf (m/s forward), vs (m/s right), omega (rad/s CCW), and the 4 wheel powers.
// -----------------------------------------------------------------------------
export function mecanumDrive({ forward, strafe, turn }, heading, fieldCentric) {
  let f = forward;
  let s = strafe;

  if (fieldCentric) {
    // Rotate the driver's joystick vector into the robot's frame.
    const c = Math.cos(heading), sn = Math.sin(heading);
    const rf = f * c - s * sn;
    const rs = f * sn + s * c;
    f = rf; s = rs;
  }

  const rx = -turn; // standard FTC sign: + = clockwise
  let fl = f + s + rx;
  let fr = f - s - rx;
  let bl = f - s + rx;
  let br = f + s - rx;

  // Normalize so no wheel exceeds 100%
  const max = Math.max(1, Math.abs(fl), Math.abs(fr), Math.abs(bl), Math.abs(br));
  fl /= max; fr /= max; bl /= max; br /= max;

  // Forward kinematics: wheel powers → chassis motion
  const vf = (fl + fr + bl + br) / 4;
  const vs = (fl - fr - bl + br) / 4;
  const w = (fl - fr + bl - br) / 4;

  return {
    vf: vf * CONFIG.MAX_SPEED,
    vs: vs * CONFIG.MAX_SPEED * CONFIG.STRAFE_EFFICIENCY,
    omega: -w * CONFIG.MAX_TURN_RATE,
    wheels: { fl, fr, bl, br },
  };
}

// -----------------------------------------------------------------------------
//  Shot scatter: twist a launch velocity randomly left/right and up/down and change
//  its speed a little. miss = 0 → untouched, 1 → CONFIG.SPREAD_AT_ZERO (1 SD).
// -----------------------------------------------------------------------------
const gaussRand = () => Math.sqrt(-2 * Math.log(1 - Math.random())) * Math.cos(2 * Math.PI * Math.random());
export function scatterShot(v, miss) {
  miss = Math.max(0, Math.min(1, miss));
  if (miss <= 0) return v;
  const S = CONFIG.SPREAD_AT_ZERO, D = Math.PI / 180;
  const up = v.clone().set(0, 1, 0);
  const side = v.clone().cross(up);
  v.applyAxisAngle(up, gaussRand() * S.YAW_DEG * miss * D);
  if (side.lengthSq() > 1e-6) v.applyAxisAngle(side.normalize(), gaussRand() * S.PITCH_DEG * miss * D);
  return v.multiplyScalar(1 + gaussRand() * (S.SPEED_PCT / 100) * miss);
}

/** Accuracy (0…1) of a CPU robot type from CPU_CATALOG (its 🎯 slider). */
export function cpuAccuracy(kind) {
  const v = CONFIG.ACCURACY.CPU[kind];
  return Math.max(0, Math.min(1, typeof v === 'number' ? v : CONFIG.ACCURACY.CPU_DEFAULT));
}
