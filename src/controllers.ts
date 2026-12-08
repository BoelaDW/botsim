// Controller profiles: remap any gamepad, joystick or RC transmitter (USB joystick mode) onto the robot controls.
// A profile is stored per device name, so a transmitter keeps its setup between visits and in either player slot.

/** Where one control comes from: a calibrated axis or a button. */
export type Source =
  | { type: 'axis'; i: number; min: number; center: number; max: number; rev: boolean }
  | { type: 'button'; i: number };

export const FUNCS = ['thr', 'steer', 'left', 'right', 'weapon', 'half', 'flip', 'reset', 'camera', 'pause', 'menu'] as const;
export type Func = typeof FUNCS[number];

export const FUNC_INFO: Record<Func, { label: string; ask: string; centred: boolean }> = {
  thr: { label: 'Drive (throttle)', ask: 'push the drive stick FORWARD', centred: true },
  steer: { label: 'Steer', ask: 'push the steering stick RIGHT', centred: true },
  left: { label: 'Left side (tank)', ask: 'push the left-side stick FORWARD', centred: true },
  right: { label: 'Right side (tank)', ask: 'push the right-side stick FORWARD', centred: true },
  weapon: { label: 'Weapon', ask: 'pull the weapon trigger, or move the weapon switch / knob / stick to full ON', centred: false },
  half: { label: 'Half speed', ask: 'press the half-speed button (or flip its switch ON)', centred: false },
  flip: { label: 'Self-right (cheat)', ask: 'press the self-right button (or flip its switch)', centred: false },
  reset: { label: 'Reset match', ask: 'press the reset button', centred: false },
  camera: { label: 'Camera', ask: 'press the camera button', centred: false },
  pause: { label: 'Pause', ask: 'press the pause button', centred: false },
  menu: { label: 'Menu', ask: 'press the menu button', centred: false },
};

/** Shortcuts (Arena actions, not robot controls): one press each. */
export const ACTIONS = ['flip', 'reset', 'camera', 'pause', 'menu'] as const;
export type Action = typeof ACTIONS[number];
/** Standard-layout gamepad buttons used when a gamepad has no setup (or leaves an action unmapped). */
export const PAD_DEFAULT: Record<Action | 'half', number> = { reset: 0, flip: 1, camera: 3, pause: 8, menu: 9, half: 4 };

/** EdgeTX / OpenTX radios (Radiomaster, Jumper, FrSky, BetaFPV…) in USB joystick mode: VID:PID 1209:4F54. */
export const isEdgeTx = (id: string) => /edgetx|opentx|radiomaster|1209.{0,12}4f54|jumper|taranis|zorro|boxer|pocket/i.test(id);
export const looksLikeTransmitter = (g: Gamepad) =>
  isEdgeTx(g.id) || g.mapping !== 'standard' || /flysky|frsky|spektrum|futaba|simulator|\brc\b|joystick/i.test(g.id);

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

export interface Mapped { thr: number; steer: number; weapon: number | null; half: boolean; flip: boolean; left: number; right: number }

/** Robot controls from a profiled device. weapon is 0..1 (null when nothing is mapped). */
export function readProfile(pad: Gamepad, p: Profile): Mapped {
  const m = p.map, dz = p.deadzone;
  let thr: number, steer: number, l: number, r: number;
  if (p.mix === 'tank') {
    l = readCentred(pad, m.left, dz); r = readCentred(pad, m.right, dz);
    thr = (l + r) / 2; steer = (l - r) / 2;
  } else {
    thr = readCentred(pad, m.thr, dz); steer = readCentred(pad, m.steer, dz);
    l = Math.max(-1, Math.min(1, thr + steer)); r = Math.max(-1, Math.min(1, thr - steer));
  }
  return {
    thr, steer, left: l, right: r,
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

/** Is a shortcut held on this device? Mapped control first, else the standard gamepad button (not on transmitters). */
export function actionHeld(pad: Gamepad, p: Profile | null, a: Action | 'half'): boolean {
  const s = p?.map[a];
  if (s) return readLevel(pad, s) > 0.5;
  if (p?.kind === 'transmitter' || pad.mapping !== 'standard') return false;   // a radio's switches sit on those buttons
  return !!pad.buttons[PAD_DEFAULT[a]]?.pressed;
}

// ---------------------------------------------------------------- keyboard bindings
export const KEY_FUNCS = ['fwd', 'back', 'left', 'right', 'weapon', 'half', 'flip'] as const;
export type KeyFunc = typeof KEY_FUNCS[number];
export const KEY_GLOBAL = ['reset', 'pause', 'camera', 'menu'] as const;
export type KeyGlobal = typeof KEY_GLOBAL[number];
export const KEY_LABEL: Record<KeyFunc | KeyGlobal, string> = {
  fwd: 'Forward', back: 'Backward', left: 'Turn left', right: 'Turn right', weapon: 'Weapon', half: 'Half speed', flip: 'Self-right',
  reset: 'Reset match', pause: 'Pause', camera: 'Camera', menu: 'Menu',
};
export interface KeyBinds { 1: Record<KeyFunc, string[]>; 2: Record<KeyFunc, string[]>; global: Record<KeyGlobal, string[]> }
export const KEYS_DEFAULT: KeyBinds = {
  1: { fwd: ['KeyW'], back: ['KeyS'], left: ['KeyA'], right: ['KeyD'], weapon: ['Space'], half: ['ShiftLeft'], flip: ['KeyF'] },
  2: { fwd: ['ArrowUp'], back: ['ArrowDown'], left: ['ArrowLeft'], right: ['ArrowRight'], weapon: ['Enter', 'NumpadEnter'], half: ['ShiftRight'], flip: ['KeyG'] },
  global: { reset: ['KeyR'], pause: ['KeyP'], camera: ['KeyC'], menu: ['Escape'] },
};
const clone = <T>(x: T): T => JSON.parse(JSON.stringify(x));
export const keyBinds: KeyBinds = clone(KEYS_DEFAULT);
try {
  const saved = JSON.parse(localStorage.getItem('botsim.keys') ?? 'null');
  for (const g of [1, 2, 'global'] as const) for (const k of Object.keys(keyBinds[g])) {
    const v = saved?.[g]?.[k];
    if (Array.isArray(v) && v.every((c) => typeof c === 'string')) (keyBinds[g] as Record<string, string[]>)[k] = v;
  }
} catch { /* no storage (tests): defaults */ }
export function saveKeys() { try { localStorage.setItem('botsim.keys', JSON.stringify(keyBinds)); } catch { /* ignore */ } }
export function resetKeys() { Object.assign(keyBinds, clone(KEYS_DEFAULT)); saveKeys(); }
/** "KeyW" -> "W", "ArrowUp" -> "↑" */
export const keyName = (c: string) => ({ ArrowUp: '↑', ArrowDown: '↓', ArrowLeft: '←', ArrowRight: '→', Space: 'Space', Escape: 'Esc' } as Record<string, string>)[c]
  ?? c.replace(/^Key/, '').replace(/^Digit/, '').replace(/^Numpad/, 'Num ').replace(/(Left|Right)$/, ' $1');
