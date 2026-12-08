// Controller profiles: remap any gamepad, joystick or RC transmitter (USB joystick mode) onto the robot controls.
// A profile is stored per device name, so a transmitter keeps its setup between visits and in either player slot.

/** Where one control comes from: a calibrated axis or a button. */
export type Source =
  | { type: 'axis'; i: number; min: number; center: number; max: number; rev: boolean }
  | { type: 'button'; i: number };

export const FUNCS = ['thr', 'steer', 'left', 'right', 'weapon', 'half', 'flip'] as const;
export type Func = typeof FUNCS[number];

export const FUNC_INFO: Record<Func, { label: string; ask: string; centred: boolean }> = {
  thr: { label: 'Drive (throttle)', ask: 'push the drive stick FORWARD', centred: true },
  steer: { label: 'Steer', ask: 'push the steering stick RIGHT', centred: true },
  left: { label: 'Left side (tank)', ask: 'push the left-side stick FORWARD', centred: true },
  right: { label: 'Right side (tank)', ask: 'push the right-side stick FORWARD', centred: true },
  weapon: { label: 'Weapon', ask: 'move the weapon switch / knob / stick to ON (full)', centred: false },
  half: { label: 'Half speed', ask: 'flip the half-speed switch ON', centred: false },
  flip: { label: 'Self-right (cheat)', ask: 'press the self-right button or switch', centred: false },
};

export interface Profile {
  kind: 'gamepad' | 'transmitter';     // transmitters skip the gamepad shortcuts (A = reset etc.): their switches sit on those buttons
  mix: 'arcade' | 'tank';              // arcade: drive + steer channels; tank: one channel per side
  deadzone: number;                    // 0..0.3 of full stick
  map: Partial<Record<Func, Source>>;
}

const KEY = 'botsim.pads';
let store: Record<string, Profile> = {};
try { store = JSON.parse(localStorage.getItem(KEY) ?? '{}') ?? {}; } catch { /* no storage (tests) */ }
const persist = () => { try { localStorage.setItem(KEY, JSON.stringify(store)); } catch { /* ignore */ } };

export const profileFor = (pad: Gamepad): Profile | null => store[pad.id] ?? null;
export function saveProfile(id: string, p: Profile) { store[id] = p; persist(); }
export function deleteProfile(id: string) { delete store[id]; persist(); }
export const newProfile = (kind: Profile['kind']): Profile => ({ kind, mix: 'arcade', deadzone: 0.05, map: {} });

const clamp = (x: number) => (Number.isFinite(x) ? Math.max(-1, Math.min(1, x)) : 0);

/** A centred control (sticks): -1..1, separate scale each side of the centre so off-centre transmitter trims still reach ±1. */
export function readCentred(pad: Gamepad, s: Source | undefined, dz: number): number {
  if (!s) return 0;
  if (s.type === 'button') return pad.buttons[s.i]?.pressed ? 1 : 0;
  const v = pad.axes[s.i];
  if (!Number.isFinite(v)) return 0;
  const span = v >= s.center ? s.max - s.center : s.center - s.min;
  let x = span > 1e-3 ? (v - s.center) / span : 0;
  if (s.rev) x = -x;
  x = clamp(x);
  return Math.abs(x) < dz ? 0 : Math.sign(x) * (Math.abs(x) - dz) / (1 - dz);
}

/** A one-way control (weapon throttle, switches): 0 at the OFF end, 1 at the ON end. */
export function readLevel(pad: Gamepad, s: Source | undefined): number {
  if (!s) return 0;
  if (s.type === 'button') return pad.buttons[s.i]?.value ?? (pad.buttons[s.i]?.pressed ? 1 : 0);
  const v = pad.axes[s.i];
  if (!Number.isFinite(v) || s.max - s.min < 1e-3) return 0;
  const x = (v - s.min) / (s.max - s.min);
  return Math.max(0, Math.min(1, s.rev ? 1 - x : x));
}

export interface Mapped { thr: number; steer: number; weapon: number | null; half: boolean; flip: boolean }

/** Robot controls from a profiled device. weapon is 0..1 (null when nothing is mapped). */
export function readProfile(pad: Gamepad, p: Profile): Mapped {
  const m = p.map, dz = p.deadzone;
  let thr: number, steer: number;
  if (p.mix === 'tank') {
    const l = readCentred(pad, m.left, dz), r = readCentred(pad, m.right, dz);
    thr = (l + r) / 2; steer = (l - r) / 2;
  } else {
    thr = readCentred(pad, m.thr, dz); steer = readCentred(pad, m.steer, dz);
  }
  return {
    thr, steer,
    weapon: m.weapon ? readLevel(pad, m.weapon) : null,
    half: readLevel(pad, m.half) > 0.5,
    flip: readLevel(pad, m.flip) > 0.5,
  };
}

/** Learning: the control the user moved since the snapshot, or null while nothing has moved far enough. */
export function detectMove(pad: Gamepad, base: { axes: number[]; buttons: boolean[] }, centred: boolean): Source | null {
  let best = -1, bestD = 0.5;
  pad.axes.forEach((v, i) => {
    const d = Math.abs(v - (base.axes[i] ?? 0));
    if (Number.isFinite(v) && d > bestD) { best = i; bestD = d; }
  });
  if (best >= 0) {
    const from = base.axes[best], to = pad.axes[best], rev = to < from;
    // until the axis is calibrated, assume the usual -1..1 with the rest position as the centre
    return centred ? { type: 'axis', i: best, min: -1, center: from, max: 1, rev }
      : { type: 'axis', i: best, min: rev ? Math.min(to, -1) : from, center: from, max: rev ? from : Math.max(to, 1), rev };
  }
  const b = pad.buttons.findIndex((x, i) => x.pressed && !base.buttons[i]);
  return b >= 0 ? { type: 'button', i: b } : null;
}

export const snapshot = (pad: Gamepad) => ({ axes: [...pad.axes], buttons: pad.buttons.map((b) => b.pressed) });

/** Calibration result: each axis' travel plus its rest value (sticks released) as the centre. */
export function applyCalibration(p: Profile, lo: number[], hi: number[], rest: number[]) {
  for (const f of FUNCS) {
    const s = p.map[f];
    if (s?.type !== 'axis' || !(hi[s.i] - lo[s.i] > 0.2)) continue;
    s.min = lo[s.i]; s.max = hi[s.i];
    s.center = FUNC_INFO[f].centred ? rest[s.i] : (s.min + s.max) / 2;
  }
}
