# Guide for AI coding agents: turn a robot's CAD into a BotSim robot

This page is for AI assistants (Claude Code, Codex, Cursor, Copilot and others) that are asked to
"put my robot in BotSim" or "set up my CAD in the sim". A person can follow it too. It covers the
headless route, which needs no clicking. The same steps exist in the browser **Workshop** (see README).

## What you are making

A `.bot` file: the robot's meshes, masses, wheels, weapon and electrics (format in `src/types.ts`).
The Arena loads it (drop it on the Arena page, or "Load a .bot file" in the menu).

Robot frame: **+Y = front, +Z = up, X = right**, metres, z = 0 is the floor. Featherweight limit 13.6 kg.
Weapon types: `spinner`, `drum`, `lifter`, `hammer`.

## Steps

1. **Set up the repo:** `npm install` (Node 20+).
2. **Get a STEP of the whole assembly** (STEP is best; IGES and STL also work). Each part should be a
   separate solid with a useful name, because tagging works on names. Put it in `testfiles/`, which is
   git-ignored. **Never commit the user's CAD**: it may be private or someone else's design.
3. **List the parts** with their names, centres and sizes before you write any rules. Use
   occt-import-js the way `tests/stress.ts` `readCad()` does, then print each mesh's name and bounding box.
   From that list, work out:
   - Which way is up and which way is front. Wheels sit lowest, and weapons or forks are at the front.
     Many exports are Y-up or have the front on +X.
   - Which parts are the weapon, each wheel (tyre + hub + pulley together), and the pivot (for arms).
4. **Write a rules file**, e.g. `testfiles/myrobot.json`, holding a JSON list with one entry per robot.
   The fields are the `Rule` interface at the top of `tests/stress.ts`:

```json
[{
  "name": "My Hammer",
  "file": "testfiles/myrobot.step",
  "description": "shown in robot lists and the gallery",
  "weapon": "hammer",
  "rot": [["x", 1], ["z", 1]],
  "tags": [
    ["^(Arm|Arm head|Sector)", "weapon"],
    ["^Wheel front R", "wheel1"], ["^Wheel rear R", "wheel2"],
    ["^Wheel front L", "wheel3"], ["^Wheel rear L", "wheel4"]
  ],
  "pivot": "^Pivot shaft",
  "range": [0, 190],
  "reverse": false,
  "collide": [["^Bungee", false]],
  "fill": [["printed", 0.35]],
  "material": [["^Lid", "Polycarbonate"]],
  "elec": {
    "volts": 22.2,
    "weapon": { "kv": 600, "r": 0.03, "iLimit": 100, "ratio": 40 },
    "drive": { "kv": 1100, "r": 0.06, "iLimit": 40, "ratio": 19, "motorsPerSide": 1 }
  },
  "saveAs": "My_Hammer.bot"
}]
```

| Field | Meaning |
|---|---|
| `rot` | 90° turns applied in order, to reach +Z up / +Y front. A Y-up export with the front on +X needs `[["x",1],["z",1]]`. `rot90()` in `src/importer.ts` gives the sign convention. |
| `tags` | `[regex on part name, tag]`; later rules win. Tags: `chassis` (default), `weapon`, `wheel1`…`wheel6`, `ignore`. Anchor your regexes: `^Arm` also matches `Arm rest bolt`, which belongs to the chassis. |
| `pivot` | regex: the hinge parts of a lifter or hammer; the centre of their bounding box is the pivot. Spinner and drum axes are found automatically (`weaponAxis` overrides). |
| `range` | arm travel in degrees from the CAD pose (0). Hammers: up to the floor in front, often 180–200. |
| `reverse` | flips the weapon direction. **Check it** (step 6). |
| `ratio` | reduction = motor turns per output turn (wheel, weapon or arm). |
| `r`, `iLimit` | motor winding resistance (ohm) and ESC current limit (A). |
| `material`, `fill` | mass = density × CAD volume × fill. Materials are guessed from names first (`UHMW`, `7075`, `Hardox`, `TPU`, `printed`…); the list is `MATERIALS` in `src/importer.ts`. |
| `collide` | parts that should not get collision shapes (bungees, wires, inner parts). |
| `targetMass` | class limit for smaller robots (e.g. 1.36 for a beetleweight); default 13.6. |

5. **Build and test it:**

```sh
SAVE=testfiles npm run stress -- testfiles/myrobot.json "My Hammer"
```

   This imports the robot, prints what it detected, test-drives it, drops it upside down, fights every
   built-in robot and flags physics blow-ups. With `SAVE=dir` it writes the `.bot` file there.
   Read the output:
   - The wheel lines should show the right sizes, and both `left` and `right` sides.
   - `Mass`: if the robot is over 13.6 kg, fix materials or fill. If it is under, ballast is added.
     Don't hide a real weight problem.
   - `Arm no-load` / `Weapon no-load` should be plausible for the real robot.
   - `at rest touching:` should list only the wheels. Anything else is touching the floor.
6. **Check that the weapon moves the right way.** The test passes even when an arm swings backwards.
   Simulate firing it and watch the arm angle and what it touches: build the robot as `tests/stress.ts`
   `importRobot()` does, make a `new Sim(...)`, call `setControls(..., weapon = 1)` for 0.5 s, and print
   `armDeg()` and the floor contacts. If it hits the floor behind the robot or stops early, set
   `reverse: true` or fix the tags. Spinners: the tip speed should rise, and the robot must not walk off.
7. **Tell the user** what you assumed: motor specs, gear ratios and materials the CAD didn't state.
   Give the `.bot` path and say how to load it (`npm run dev`, Arena → "Load a .bot file").

## Weapons BotSim doesn't model directly

- **Flywheel / clutch hammers:** there is no flywheel state. Model the slipping clutch as a motor with a
  flat torque: a high `iLimit` and low `r`, with `kv` × `ratio` setting the arm's top speed above the speed
  it should reach. Then the arm sees a constant torque, like a slipping clutch. The flywheel doesn't run
  down between hits. Say so.
- **Pneumatics, springs, saws on arms:** approximate them with the motor model and say what you assumed.

## Sharing it

Only if the user owns the design or its licence allows it: add the `.bot` to `public/robots/` in a pull
request (README → Robot gallery). The **Check gallery robots** workflow validates it.

## Helping someone set up a controller or transmitter

Controllers are set up in the browser, so you can't do it for them. Point them to Arena menu → **Controllers &
transmitters** → **Set up a controller…** (it walks through device, layout, learning each control, calibration
and a test drive), or **Keyboard keys P1… / P2…** for keys. EdgeTX radios (Radiomaster Pocket, Boxer, Zorro, Jumper, TX16S…)
must be in **USB Joystick** mode, and their switches need a mix onto channel 5 or higher before the browser sees them
(README → "Setting up controllers"). Profiles live in the browser's localStorage (`botsim.pads`, `botsim.keys`); the
mapping logic is `src/controllers.ts`.

## Repo rules for agents

- `testfiles/` is private and git-ignored. Keep CAD and rule files there.
- Pushing to `main` deploys the public site. Ask the user first.
- Run `npm test` and `npx tsc --noEmit` after code changes. `npm run test:pads` checks controller mapping.
