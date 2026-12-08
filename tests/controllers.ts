// Controller profile maths with fake devices: npm run test:pads
import { applyCalibration, detectMove, newProfile, readCentred, readLevel, readProfile, snapshot } from '../src/controllers';

let fails = 0;
const ok = (c: boolean, msg: string) => { console.log((c ? '  ok   ' : '  FAIL ') + msg); if (!c) fails++; };
const near = (a: number, b: number, e = 0.02) => Math.abs(a - b) < e;
const pad = (axes: number[], pressed: number[] = []) =>
  ({ id: 'fake', index: 0, axes, buttons: Array.from({ length: 12 }, (_, i) => ({ pressed: pressed.includes(i), value: +pressed.includes(i) })) }) as unknown as Gamepad;

// a transmitter whose sticks rest off-centre and don't reach ±1 (typical over USB before endpoint setup)
const rest = [0.06, -0.04, -0.98, -1];        // aileron, elevator, throttle (non-centring, low), SwA (2-pos, off)
const p = newProfile('transmitter');
const learn = (f: 'thr' | 'steer' | 'weapon' | 'half', moved: number[], centred: boolean) => {
  const s = detectMove(pad(moved), snapshot(pad(rest)), centred);
  if (s) p.map[f] = s;
  return s;
};
ok(learn('thr', [0.06, -0.9, -0.98, -1], true)?.type === 'axis' && p.map.thr!.type === 'axis' && p.map.thr!.i === 1 && p.map.thr!.rev, 'learn drive: elevator pushed forward reads negative -> axis 1 reversed');
ok(learn('steer', [0.8, -0.04, -0.98, -1], true)?.type === 'axis' && (p.map.steer as any).i === 0 && !(p.map.steer as any).rev, 'learn steer: aileron right -> axis 0');
ok((learn('weapon', [0.06, -0.04, 0.95, -1], false) as any)?.i === 2, 'learn weapon: throttle stick up -> axis 2');
ok((learn('half', [0.06, -0.04, -0.98, 1], false) as any)?.i === 3, 'learn half speed: SwA -> axis 3');
ok(detectMove(pad([0.2, -0.1, -0.98, -1]), snapshot(pad(rest)), true) === null, 'small wobble is not learned');
ok((detectMove(pad(rest, [5]), snapshot(pad(rest)), false) as any)?.type === 'button', 'a pressed button is learned');

// calibrate: travel 0.06 -0.86..0.9 etc
applyCalibration(p, [-0.86, -0.92, -0.98, -1], [0.9, 0.84, 0.95, 1], rest);
const r0 = readProfile(pad(rest), p);
ok(r0.thr === 0 && r0.steer === 0 && r0.weapon === 0 && !r0.half, 'at rest: no drive, no steer, weapon off');
ok(near(readProfile(pad([0.9, -0.04, -0.98, -1]), p).steer, 1), 'full right reaches +1 although the axis stops at 0.9');
ok(near(readProfile(pad([-0.86, -0.04, -0.98, -1]), p).steer, -1), 'full left reaches -1 (separate scale each side of an off-centre rest)');
ok(near(readProfile(pad([0.06, -0.92, -0.98, -1]), p).thr, 1), 'drive stick forward = full forward (reversed channel)');
ok(near(readProfile(pad([0.06, -0.04, -0.015, -1]), p).weapon!, 0.5), 'throttle stick half way = weapon 50 %');
ok(readProfile(pad([0.06, -0.04, -0.98, 1]), p).half, 'SwA on = half speed');

// tank mixing
const t = newProfile('transmitter'); t.mix = 'tank';
t.map.left = { type: 'axis', i: 1, min: -1, center: 0, max: 1, rev: true };
t.map.right = { type: 'axis', i: 0, min: -1, center: 0, max: 1, rev: true };
const tr = readProfile(pad([-1, -1]), t);
ok(near(tr.thr, 1) && near(tr.steer, 0), 'tank: both forward = straight ahead');
const ts = readProfile(pad([1, -1]), t);
ok(near(ts.thr, 0) && near(ts.steer, 1), 'tank: left forward, right back = spin right');

// hostile values
ok(readCentred(pad([NaN]), { type: 'axis', i: 0, min: -1, center: 0, max: 1, rev: false }, 0) === 0, 'NaN axis reads 0');
ok(readLevel(pad([0.5]), { type: 'axis', i: 0, min: 0.3, center: 0.3, max: 0.3, rev: false }) === 0, 'zero-travel axis reads 0');
ok(readCentred(pad([]), { type: 'axis', i: 7, min: -1, center: 0, max: 1, rev: false }, 0) === 0, 'missing axis reads 0');

console.log(fails ? `${fails} failed` : 'all passed');
process.exit(fails ? 1 : 0);
