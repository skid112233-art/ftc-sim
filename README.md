# FTC BIOBUZZ Sim

A 3D driver-practice simulator for the **FIRST Tech Challenge 2026–2027 season, BIOBUZZ**.
Drive a mecanum robot with an Xbox, Logitech or Switch Pro controller (or any gamepad, or the keyboard) in a full
2v2 match against CPU robots, with a CPU referee calling fouls.

![Gameplay](docs/screenshot.png)

## Download

Get the latest version from the **[Releases page](https://github.com/skid112233-art/ftc-sim/releases/latest)**:

| Your computer | Download |
|---|---|
| Mac with Apple Silicon (M1/M2/M3/M4/M5) | [FTC-BIOBUZZ-Sim-mac-apple-silicon.zip](https://github.com/skid112233-art/ftc-sim/releases/latest/download/FTC-BIOBUZZ-Sim-mac-apple-silicon.zip) |
| Mac with Intel | [FTC-BIOBUZZ-Sim-mac-intel.zip](https://github.com/skid112233-art/ftc-sim/releases/latest/download/FTC-BIOBUZZ-Sim-mac-intel.zip) |
| Windows 10/11 (64-bit) | [FTC-BIOBUZZ-Sim-windows-x64.zip](https://github.com/skid112233-art/ftc-sim/releases/latest/download/FTC-BIOBUZZ-Sim-windows-x64.zip) |
| Linux (64-bit) | [FTC-BIOBUZZ-Sim-linux-x64.tar.gz](https://github.com/skid112233-art/ftc-sim/releases/latest/download/FTC-BIOBUZZ-Sim-linux-x64.tar.gz) |

Not sure which Mac you have? Apple menu → **About This Mac** → "Chip: Apple M…" means Apple Silicon.

## Install

The apps aren't signed with a paid Apple/Microsoft certificate, so your computer will warn you
the first time. That's expected. Here's how to open it anyway.

### macOS
1. Unzip the download and drag **FTC BIOBUZZ Sim** into your **Applications** folder.
2. Double-click it. macOS will say it can't verify the app. Click **Done** (or **Cancel**).
3. Open **System Settings → Privacy & Security**, scroll down, and click **Open Anyway** next to
   "FTC BIOBUZZ Sim was blocked". Confirm with your password.
   You only need to do this once.

If macOS says the app **"is damaged"**, open Terminal and run this once, then open the app again:
```sh
xattr -dr com.apple.quarantine "/Applications/FTC BIOBUZZ Sim.app"
```

### Windows
1. Right-click the zip → **Extract All…**
2. Open the extracted folder and double-click **FTC BIOBUZZ Sim.exe**.
3. If "Windows protected your PC" appears, click **More info → Run anyway**.

### Linux
```sh
tar -xzf FTC-BIOBUZZ-Sim-linux-x64.tar.gz
cd "FTC BIOBUZZ Sim-linux-x64"
./ftc-biobuzz-sim
```
For the direct Switch Pro controller connection on Linux you may need a udev rule that gives
your user access to `hidraw` devices. Without it, the controller still works through the
standard gamepad support.

## How to play

Press **A** (or **Enter**) to start a match: 0:30 AUTO, a short transition, then 2:00 TELEOP.
Every robot starts the match preloaded with 4 POLLEN (the max) (`PRELOAD_POLLEN` in `src/controls.js`, 0 to turn off).
Your robot, Sparky Jr, is a turret bot with a fixed 65° hood: the turret spins to face your HIVE opening and the flywheel speed is set for you, so shots drop in even while driving, but only from the **shooting range**: the yellow band on the floor beside the HIVEs (on the side your basket opens to), from your HIVE to 5/8 of the way to the other alliance's HIVE. Outside it the HUD shows **OUT OF RANGE** and shots miss (`RANGE_FRACTION`, 0 = shoot from anywhere). Hold R to fire. D-pad ←/→ nudges the turret, D-pad ↑/↓ makes shots longer/shorter, and the HUD warns **NO CLEAN SHOT** when you're too close (inside about 1 m) to clear the basket lip (`CONFIG.TURRET` in `src/controls.js`).
The **🎯 Shot accuracy** sliders (bottom-right) set how often shots go where they're aimed: one for you (100% = never misses) and one for each CPU robot (75% = its normal skill, 0% = wild). A 🔴/🔵 dot shows which robots are playing and on which alliance. Your settings are remembered.
The HIVE is open underneath between its two short ends, so you can drive straight under it to the other side (CPU robots still go around).
The left panel lists every button. The basics:

| Switch Pro | Xbox / Logitech | Keyboard | Action |
|---|---|---|---|
| Left stick | Left stick | W A S D | Drive / strafe |
| Right stick | Right stick | Q / E | Turn |
| ZR (hold) | RT (hold) | Space | Intake (at a FLOWER base: depollinate) |
| R (hold) | RB (hold) | F | Launch. Hold to keep firing |
| ZL (hold) | LT (hold) | Shift | Slow mode |
| L + ZR | LB + RT | B | Spit pieces back out |
| Y / X | X / Y | ↑ / ↓ | Raise / lower slide |
| D-pad ← / → | D-pad ← / → | , / . | Nudge the turret (it auto-aims at your HIVE) |
| D-pad ↑ / ↓ | D-pad ↑ / ↓ | ] / [ | Shots longer / shorter |
| L-stick / R-stick click | L-stick / R-stick click | - / = | Shots shorter / longer (one step) |
| Minus | View / Back | G | Robot-centric ↔ field-centric drive |
| Plus | Menu / Start | 0 | Reset robot pose |
| A | A | Enter | Start / reset the match |

The on-screen legend switches its button names to match the controller you're using.

### Supported controllers

| Controller | How to connect | Notes |
|---|---|---|
| Xbox Wireless (Series X\|S, Xbox One) | Bluetooth or USB-C | Official Microsoft controllers |
| Xbox 360 wired | USB | Windows and Linux. macOS has no Xbox 360 driver |
| Logitech F310 / F510 / F710 | USB (F710: USB receiver) | Set the switch on the back to **X**. If a Mac doesn't see it, use **D**. In D mode, make sure the **Mode** light is off, or the left stick and D-pad swap |
| Nintendo Switch Pro + licensed (PDP, HORI, PowerA) | Bluetooth or USB | Licensed pads are switched to full mode automatically |
| Anything else | | Generic mapping. Press **K** to see what the sim reads |

Keyboard extras: **C** camera · **V** swap viewing side · **M** match/practice mode ·
**P** human player feed · **L** lineup · **O** CPU robots on/off · **K** controller test.

### Lineup
Press **L** (or the purple **LINEUP** button) to choose:
- your alliance (RED or BLUE)
- your partner robot
- both opponents
- each robot's play style:
  - **Offense** scores.
  - **Defense** hunts and bodies a robot on the other alliance.
  - **Aggressive** hunts and still shoots now and then.

Hit **🎲 Randomize** to roll a new lineup. By default, every new match gets a random lineup and alliance.
A random lineup never repeats a robot: your partner is never also an opponent, and the two opponents are different robots.

### CPU referee
The referee follows the official BIOBUZZ game manual. Most mistakes only get a **verbal warning**,
which has no effect on the game. A foul is called only when the manual always calls one, or when
the referee judges the play **strategic** (done on purpose to gain an advantage):

| Rule | Incidental | Strategic |
|---|---|---|
| G421 pinning (3-count) | MAJOR at 3 s, then another MAJOR every 3 s; the count ends after 3 s with the robots 2 ft apart | same |
| G402 contact with an opponent on its side during AUTO | MAJOR (once per match) | MAJOR + yellow card |
| G410 NECTAR in a FLOWER before the last 60 s | MAJOR per NECTAR | same |
| G407 controlling more than 4 pieces | verbal warning | MAJOR + yellow card (6+ pieces, or 5+ for more than 3 s more than once) |
| G404 moving after the end of TELEOP | verbal warning | MAJOR + yellow card (still moving after 3 s) |

A third warning for the same rule in one match is judged strategic. Pieces that leave the field on
a missed shot aren't a G405 violation. A robot with 5 fouls in a match gets a yellow card (G205,
egregious). A second yellow on the same robot is a **red card**, which disqualifies that alliance.

CPU robots count to 3 on pins and back off, but the aggressive ones sometimes hang on too long. After
any call against them they play cleaner for a while.

You can turn the referee off, or make calls yourself, in the bottom-right panel.

## Build from source

You need [Node.js](https://nodejs.org) 20 or newer.

```sh
git clone https://github.com/skid112233-art/ftc-sim.git
cd ftc-sim
npm install
npm run app        # build and open the desktop app
npm run dev        # or run it in a browser at http://localhost:5173
npm run package    # make a standalone app for this computer, in release/
```

To build for another system, use `npm run package -- --platform=win32|darwin|linux --arch=x64|arm64`.
Windows builds need to be made on Windows (or with Wine installed).

### Releasing a new version
Bump `version` in `package.json`, commit, then tag and push:
```sh
git tag v1.0.1
git push origin v1.0.1
```
GitHub Actions builds the Mac, Windows and Linux apps and publishes them on a new Release.

### Robot and field models
The repo includes the lightweight `*-lite.glb` models the app uses. The original CAD exports are
too big for GitHub. To use your own:
1. Drop a `.glb` into `public/models/`.
2. Run `npm run models` to make its lite copy.
3. Add it to `CPU_CATALOG` in [`src/controls.js`](src/controls.js). Your own robot is set with
   `ROBOT_MODEL_URLS`.

### Code map
| File | What's in it |
|---|---|
| [`src/main.js`](src/main.js) | Scene, models, your robot, cameras, HUD, referee figure |
| [`src/gameRules.js`](src/gameRules.js) | Match timer, scoring, HIVE / FLOWER physics, fouls, CPU referee |
| [`src/cpuBots.js`](src/cpuBots.js) | CPU robots: offense, defense and aggressive play |
| [`src/controls.js`](src/controls.js) | `CONFIG`, controller mapping, mecanum drive |
| [`src/lineup.js`](src/lineup.js) | Alliance / robot lineup and randomizer |
| [`src/switchHid.js`](src/switchHid.js) | Direct Switch Pro controller support (WebHID) |
| [`electron/`](electron) | Desktop app shell, model optimizer, packaging |

## Disclaimer
This is an unofficial fan project. It is not affiliated with or endorsed by *FIRST*®.
*FIRST*® and FIRST® Tech Challenge are trademarks of FIRST (For Inspiration and Recognition of
Science and Technology). Game rules here are a simplified model. Always check the official game manual.
