// =============================================================================
//  src/switchHid.js — talks to Switch-style controllers directly (WebHID)
//
//  Why: licensed "Pro Controller"s (PDP, HORI, PowerA …) connect over Bluetooth
//  in a basic mode. macOS's normal gamepad layer only passes their buttons
//  through there, and the sticks read 0. Here we open the controller ourselves,
//  switch it to the full Nintendo report (0x30) and decode sticks + buttons.
//
//  The result is exposed as a virtual pad with the W3C "standard" layout, so the
//  rest of the sim (controls.js) treats it like an official Pro Controller:
//    buttons 0 B, 1 A, 2 Y, 3 X, 4 L, 5 R, 6 ZL, 7 ZR, 8 −, 9 +, 10 LS, 11 RS,
//            12 up, 13 down, 14 left, 15 right, 16 Home, 17 Capture
//    axes    0 LX, 1 LY (down = +), 2 RX, 3 RY (down = +)
// =============================================================================

const VENDORS = [0x057e, 0x0e6f, 0x0f0d, 0x20d6]; // Nintendo, PDP, HORI, PowerA
const NEUTRAL_RUMBLE = [0x00, 0x01, 0x40, 0x40, 0x00, 0x01, 0x40, 0x40];
const STALE_MS = 500;       // no full report for this long → not live
const START_SPAN = 1250;    // assumed stick travel (12-bit units) until a bigger one is seen

// PDP / HORI / PowerA also make Xbox controllers: leave those to the normal gamepad layer.
const isSwitchStyle = (d) =>
  VENDORS.includes(d.vendorId) && !/xbox|xinput/i.test(d.productName || '') &&
  d.collections.some((c) => c.usagePage === 1 && c.usage === 5);

export class SwitchHid {
  constructor() {
    this.device = null;
    this.pad = null;           // virtual standard pad (null until full reports arrive)
    this.lastReport = 0;
    this.packet = 0;
    this.lastModeRequest = -Infinity;
    this.cal = null;           // per-axis { center, neg, pos }
    this.status = navigator.hid ? 'searching' : 'unavailable';
    if (!navigator.hid) return;
    navigator.hid.addEventListener('connect', () => this.scan());
    navigator.hid.addEventListener('disconnect', (e) => { if (e.device === this.device) this.drop(); });
    this.scan();
    setInterval(() => { if (!this.device) this.scan(); }, 2000);
  }

  /** The virtual pad, or null if no controller is sending full reports. */
  livePad() {
    return this.pad && performance.now() - this.lastReport < STALE_MS ? this.pad : null;
  }

  async scan() {
    if (this.device || this.scanning) return;
    this.scanning = true;
    try {
      const devices = (await navigator.hid.getDevices()).filter(isSwitchStyle);
      for (const d of devices) {
        try {
          if (!d.opened) await d.open();
          this.attach(d);
          break;
        } catch (err) {
          this.status = 'could not open: ' + err.message;
        }
      }
    } catch (err) {
      this.status = 'error: ' + err.message;
    } finally {
      this.scanning = false;
    }
  }

  attach(d) {
    this.device = d;
    this.cal = null;
    this.status = 'connected — enabling full mode';
    d.addEventListener('inputreport', (e) => this.onReport(e));
    this.requestFullMode();
  }

  drop() {
    this.device = null;
    this.pad = null;
    this.status = 'searching';
  }

  async subcommand(cmd, args = []) {
    if (!this.device) return;
    const r = new Uint8Array(48);
    r.set([this.packet++ & 0x0f, ...NEUTRAL_RUMBLE, cmd, ...args]);
    await this.device.sendReport(0x01, r);
  }

  /** Ask for 0x30 reports (and light player LED 1). Re-sent if the controller falls back. */
  async requestFullMode() {
    const now = performance.now();
    if (now - this.lastModeRequest < 1000) return;
    this.lastModeRequest = now;
    try {
      await this.subcommand(0x03, [0x30]);           // input report mode → full
      await new Promise((r) => setTimeout(r, 60));
      await this.subcommand(0x30, [0x01]);           // player light 1
    } catch (err) {
      this.status = 'could not switch mode: ' + err.message;
    }
  }

  onReport(e) {
    if (e.reportId !== 0x30) {
      // basic-mode reports (e.g. after the controller reconnects) → ask again
      if (e.reportId === 0x3f) this.requestFullMode();
      return;
    }
    const b = new Uint8Array(e.data.buffer, e.data.byteOffset, e.data.byteLength);
    if (b.length < 11) return;
    const R = b[2], S = b[3], L = b[4];
    const raw = [
      b[5] | ((b[6] & 0x0f) << 8), (b[6] >> 4) | (b[7] << 4),   // left  X, Y (12-bit, up = bigger)
      b[8] | ((b[9] & 0x0f) << 8), (b[9] >> 4) | (b[10] << 4),  // right X, Y
    ];
    if (!this.cal) {
      // first report: sticks are assumed at rest (sanity-checked against the nominal 2048)
      this.cal = raw.map((v) => ({ center: Math.abs(v - 2048) < 400 ? v : 2048, neg: START_SPAN, pos: START_SPAN }));
      this.status = 'connected (full mode)';
    }
    const axes = raw.map((v, i) => {
      const c = this.cal[i];
      const d = v - c.center;
      if (d > c.pos) c.pos = d;          // learn the real travel of this stick
      if (-d > c.neg) c.neg = -d;
      const n = d >= 0 ? d / c.pos : d / c.neg;
      return i % 2 ? -n : n;             // Y: flip so down = + (gamepad convention)
    });
    const bits = [
      R & 0x04, R & 0x08, R & 0x01, R & 0x02,   // B A Y X
      L & 0x40, R & 0x40, L & 0x80, R & 0x80,   // L R ZL ZR
      S & 0x01, S & 0x02, S & 0x08, S & 0x04,   // − + LS RS
      L & 0x02, L & 0x01, L & 0x08, L & 0x04,   // up down left right
      S & 0x10, S & 0x20,                        // Home Capture
    ];
    const name = this.device?.productName || 'Pro Controller';
    this.pad = {
      index: 100,
      id: `${name} (direct, full mode)`,
      mapping: 'standard',
      connected: true,
      axes,
      buttons: bits.map((v) => ({ pressed: !!v, value: v ? 1 : 0 })),
    };
    this.lastReport = performance.now();
  }
}
