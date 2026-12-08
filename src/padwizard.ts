// Animated controller setup wizard: pick a device, learn every control by moving it, calibrate, test drive.
// Works for gamepads, joysticks and RC transmitters in USB joystick mode (EdgeTX radios such as the Radiomaster Pocket
// get their own tips), and for keyboard keys.
import {
  applyCalibration, detectMove, FUNC_INFO, isEdgeTx, KEY_FUNCS, KEY_GLOBAL, KEY_LABEL, keyBinds, keyName, looksLikeTransmitter,
  newProfile, profileFor, readProfile, saveKeys, saveProfile, snapshot, type Func, type KeyFunc, type KeyGlobal, type Profile,
} from './controllers';
import { gamepads } from './input';
import { esc } from './util';

type Kind = 'transmitter' | 'gamepad';
type Layout = 'one' | 'two' | 'tank';
/** What to show for a control: a stick and a direction, a switch, or a button. */
type Target = { stick: 'l' | 'r'; dir: 'up' | 'right' } | { sw: number } | { btn: string };

const TARGETS: Record<Kind, Record<Layout, Partial<Record<Func, Target>>> & { rest: Partial<Record<Func, Target>> }> = {
  transmitter: {
    one: { thr: { stick: 'r', dir: 'up' }, steer: { stick: 'r', dir: 'right' } },
    two: { thr: { stick: 'r', dir: 'up' }, steer: { stick: 'l', dir: 'right' } },
    tank: { left: { stick: 'l', dir: 'up' }, right: { stick: 'r', dir: 'up' } },
    rest: { weapon: { stick: 'l', dir: 'up' }, half: { sw: 1 }, flip: { sw: 3 }, reset: { sw: 0 }, camera: { sw: 2 }, pause: { sw: 0 }, menu: { sw: 2 } },
  },
  gamepad: {
    one: { thr: { stick: 'l', dir: 'up' }, steer: { stick: 'l', dir: 'right' } },
    two: { thr: { stick: 'l', dir: 'up' }, steer: { stick: 'r', dir: 'right' } },
    tank: { left: { stick: 'l', dir: 'up' }, right: { stick: 'r', dir: 'up' } },
    rest: { weapon: { btn: 'RT' }, half: { btn: 'LB' }, flip: { btn: 'B' }, reset: { btn: 'A' }, camera: { btn: 'Y' }, pause: { btn: 'Back' }, menu: { btn: 'Start' } },
  },
};
const OPTIONAL: Func[] = ['half', 'flip', 'reset', 'camera', 'pause', 'menu'];

// ---------------------------------------------------------------- drawings
const arrow = (x: number, y: number, dir: 'up' | 'right') =>
  `<g transform="translate(${x} ${y})"><g class="wz-arrow ${dir}"><path d="${dir === 'up' ? 'M0 -44 l-9 12 h18 z M0 -32 v14' : 'M44 0 l-12 -9 v18 z M32 0 h-14'}"/></g></g>`;

function drawTransmitter(t: Target | null): string {
  const stick = (id: 'l' | 'r', cx: number) => {
    const hl = t && 'stick' in t && t.stick === id;
    return `<g class="wz-gimbal${hl ? ' hl' : ''}"><rect x="${cx - 36}" y="84" width="72" height="72" rx="14"/>
      <line x1="${cx - 28}" y1="120" x2="${cx + 28}" y2="120"/><line x1="${cx}" y1="92" x2="${cx}" y2="148"/>
      <circle class="wz-dot${hl ? ' demo-' + (t as { dir: string }).dir : ''}" id="wz-stk-${id}" cx="${cx}" cy="120" r="9"/>
      ${hl ? arrow(cx, 120, (t as { dir: 'up' | 'right' }).dir) : ''}</g>`;
  };
  const sw = [50, 92, 228, 270].map((x, i) => {
    const hl = t && 'sw' in t && t.sw === i;
    return `<g class="wz-switch${hl ? ' hl' : ''}" id="wz-sw-${i}"><rect x="${x - 7}" y="30" width="14" height="14" rx="3"/>
      <line class="wz-lever${hl ? ' demo-flip' : ''}" x1="${x}" y1="37" x2="${x}" y2="14"/><text x="${x}" y="58">S${'ABCD'[i]}</text></g>`;
  }).join('');
  return `<svg viewBox="0 0 320 200" class="wz-dev">
    <path class="wz-shell" d="M40 44 h240 a30 30 0 0 1 30 30 v70 a40 40 0 0 1 -40 40 h-220 a40 40 0 0 1 -40 -40 v-70 a30 30 0 0 1 30 -30 z"/>
    ${sw}<rect class="wz-screen" x="128" y="64" width="64" height="40" rx="4"/><text class="wz-small" x="160" y="88">EdgeTX</text>
    ${stick('l', 82)}${stick('r', 238)}</svg>`;
}

function drawGamepad(t: Target | null): string {
  const stick = (id: 'l' | 'r', cx: number, cy: number) => {
    const hl = t && 'stick' in t && t.stick === id;
    return `<g class="wz-gimbal${hl ? ' hl' : ''}"><circle class="wz-well" cx="${cx}" cy="${cy}" r="24"/>
      <circle class="wz-dot${hl ? ' demo-' + (t as { dir: string }).dir : ''}" id="wz-stk-${id}" cx="${cx}" cy="${cy}" r="11"/>
      ${hl ? arrow(cx, cy, (t as { dir: 'up' | 'right' }).dir) : ''}</g>`;
  };
  const btn = (name: string, svg: string) => `<g class="wz-btn${t && 'btn' in t && t.btn === name ? ' hl' : ''}">${svg}</g>`;
  return `<svg viewBox="0 0 320 200" class="wz-dev">
    ${btn('LT', '<rect x="62" y="14" width="44" height="16" rx="6"/><text x="84" y="26">LT</text>')}
    ${btn('RT', '<rect x="214" y="14" width="44" height="16" rx="6"/><text x="236" y="26">RT</text>')}
    ${btn('LB', '<rect x="58" y="34" width="52" height="10" rx="4"/><text x="84" y="42" class="wz-small">LB</text>')}
    ${btn('RB', '<rect x="210" y="34" width="52" height="10" rx="4"/><text x="236" y="42" class="wz-small">RB</text>')}
    <path class="wz-shell" d="M70 48 h180 c34 0 52 30 58 70 c6 40 -6 66 -30 66 c-22 0 -30 -30 -56 -30 h-124 c-26 0 -34 30 -56 30 c-24 0 -36 -26 -30 -66 c6 -40 24 -70 58 -70 z"/>
    ${stick('l', 92, 96)}${stick('r', 202, 140)}
    ${btn('Y', '<circle cx="246" cy="78" r="9"/><text x="246" y="82">Y</text>')}${btn('B', '<circle cx="266" cy="98" r="9"/><text x="266" y="102">B</text>')}
    ${btn('A', '<circle cx="246" cy="118" r="9"/><text x="246" y="122">A</text>')}<circle class="wz-face" cx="226" cy="98" r="9"/>
    ${btn('Back', '<rect x="134" y="80" width="18" height="9" rx="4"/>')}${btn('Start', '<rect x="168" y="80" width="18" height="9" rx="4"/>')}
    <rect class="wz-face" x="110" y="128" width="12" height="34" rx="2"/><rect class="wz-face" x="99" y="139" width="34" height="12" rx="2"/></svg>`;
}

const drawDevice = (k: Kind, t: Target | null) => (k === 'transmitter' ? drawTransmitter(t) : drawGamepad(t));

const robotView = () => `<svg viewBox="-100 -100 200 200" class="wz-arena"><rect x="-98" y="-98" width="196" height="196" rx="6" class="wz-floor"/>
  <g id="wz-bot"><rect x="-16" y="-14" width="32" height="30" rx="4" class="wz-chassis"/>
  <rect x="-22" y="-12" width="6" height="12" rx="2" class="wz-wheel"/><rect x="16" y="-12" width="6" height="12" rx="2" class="wz-wheel"/>
  <rect x="-22" y="4" width="6" height="12" rx="2" class="wz-wheel"/><rect x="16" y="4" width="6" height="12" rx="2" class="wz-wheel"/>
  <g transform="translate(0 -18)"><g id="wz-wpn"><rect x="-17" y="-3" width="34" height="6" rx="3" class="wz-weapon"/></g></g></g></svg>`;

// ---------------------------------------------------------------- state
type Step =
  | { s: 'device' } | { s: 'tips' } | { s: 'layout' } | { s: 'rest'; next: Step } | { s: 'learn'; i: number; got?: string; back?: boolean }
  | { s: 'calib' } | { s: 'calibRest' } | { s: 'test' } | { s: 'keys'; player: 1 | 2; i: number } | { s: 'done'; msg: string };

let root: HTMLElement | null = null;
let step: Step = { s: 'device' };
let devId = '';                 // gamepad id, or 'keys1' / 'keys2'
let kind: Kind = 'gamepad';
let layout: Layout = 'one';
let prof: Profile = newProfile('gamepad');
let order: Func[] = [];
let base: ReturnType<typeof snapshot> | null = null;
let still = { t: 0, prev: [] as number[] };
let calib = { lo: [] as number[], hi: [] as number[] };
let bot = { x: 0, y: 0, a: 0, w: 0 };
let lastT = 0;
let idsShown = '';

export const wizardOpen = () => !!root;
const pad = () => gamepads().find((g) => g.id === devId) ?? null;

export function openWizard(id?: string) {
  if (root) return;
  root = document.createElement('div');
  root.className = 'wz-back';
  root.innerHTML = '<div class="wz-card" role="dialog" aria-label="Controller setup"></div>';
  document.body.appendChild(root);
  root.addEventListener('click', onClick);
  addEventListener('keydown', onKey, true);
  idsShown = '';
  if (id === 'keys1' || id === 'keys2') { devId = id; go({ s: 'keys', player: id === 'keys1' ? 1 : 2, i: 0 }); }
  else if (id && gamepads().some((g) => g.id === id)) choose(id);
  else go({ s: 'device' });
  lastT = performance.now();
  requestAnimationFrame(tick);
}

function close() {
  removeEventListener('keydown', onKey, true);
  root?.remove(); root = null;
  document.dispatchEvent(new CustomEvent('botsim-pads-changed'));
}

function choose(id: string) {
  devId = id;
  const g = pad()!;
  kind = looksLikeTransmitter(g) ? 'transmitter' : 'gamepad';
  prof = structuredClone(profileFor(g) ?? newProfile(kind));
  prof.kind = kind;
  layout = prof.mix === 'tank' ? 'tank' : kind === 'transmitter' ? 'one' : 'two';
  go(isEdgeTx(g.id) || kind === 'transmitter' ? { s: 'tips' } : { s: 'layout' });
}

function startLearning() {
  prof.mix = layout === 'tank' ? 'tank' : 'arcade';
  order = [...(layout === 'tank' ? ['left', 'right'] as Func[] : ['thr', 'steer'] as Func[]), 'weapon', ...OPTIONAL];
  go({ s: 'rest', next: { s: 'learn', i: 0 } });
}

const target = (f: Func): Target | null => TARGETS[kind][layout][f] ?? TARGETS[kind].rest[f] ?? null;

function go(s: Step) { step = s; render(); }

// ---------------------------------------------------------------- rendering
const dots = () => {
  const all = ['device', 'layout', 'learn', 'calib', 'test'];
  const at = step.s === 'tips' ? 0 : step.s === 'rest' ? 2 : step.s === 'calibRest' ? 3 : step.s === 'keys' ? 2 : step.s === 'done' ? 5 : all.indexOf(step.s);
  return `<div class="wz-dots">${all.map((_, i) => `<i class="${i < at ? 'past' : i === at ? 'now' : ''}"></i>`).join('')}</div>`;
};

function render() {
  if (!root) return;
  const card = root.querySelector('.wz-card')!;
  let body = '', foot = '';
  const g = pad();
  const devName = devId.startsWith('keys') ? `Keyboard, player ${devId[4]}` : esc(g?.id.slice(0, 70) ?? devId);
  switch (step.s) {
    case 'device': {
      const pads = gamepads();
      idsShown = pads.map((p) => p.id).join('\n');
      body = `<h2>Set up your controls</h2>
        <p>Plug in a gamepad, joystick or RC transmitter (USB joystick mode), then <b>move a stick or press a button</b> so the browser shows it.</p>
        <div class="wz-devices">${pads.map((p) => `<button class="wz-devbtn" data-dev="${esc(p.id)}">
          <span class="wz-ico ${looksLikeTransmitter(p) ? 'tx' : 'pad'}"></span><b>${esc(p.id.slice(0, 48))}</b>
          <small>${isEdgeTx(p.id) ? 'EdgeTX radio' : looksLikeTransmitter(p) ? 'transmitter / joystick' : 'gamepad'}${profileFor(p) ? ' · set up ✓' : ''}</small></button>`).join('')}
          ${pads.length ? '' : '<div class="wz-wait"><span></span><span></span><span></span> waiting for a controller…</div>'}
          <button class="wz-devbtn" data-dev="keys1"><span class="wz-ico key"></span><b>Keyboard</b><small>player 1 keys</small></button>
          <button class="wz-devbtn" data-dev="keys2"><span class="wz-ico key"></span><b>Keyboard</b><small>player 2 keys</small></button></div>`;
      foot = `<button data-act="close">Close</button>`;
      break;
    }
    case 'tips': {
      const edge = isEdgeTx(devId);
      body = `<h2>${edge ? 'EdgeTX radio found' : 'Transmitter found'}</h2><p class="wz-dim">${devName}</p>
        <div class="wz-tips">${drawTransmitter(null)}<ol>
        <li>On the radio, pick <b>USB Joystick (HID)</b> when it asks after plugging in. To skip the question:
          <i>Radio settings → Hardware/Setup → USB mode → Joystick</i>.</li>
        <li>Select the model you want to drive with. The radio sends that model's <b>channel outputs</b>, so its mixes,
          reverses, expo and trims apply here too.</li>
        <li>Sticks are channels 1–4. <b>Switches only show up if a mix puts them on a channel</b>: in <i>Model → Mixes</i>
          add CH5 = SA, CH6 = SB and so on (source = the switch, weight 100).</li>
        <li>Classic joystick mode sends the first 8 channels as axes and the rest as buttons. If the browser doesn't
          see the radio, flip a switch that's on channel 9 or higher, which counts as a button press.</li>
        <li>On most radios (the Radiomaster Pocket included) the left stick is a throttle that doesn't spring back.
          Use it for the <b>weapon</b> and drive with the right stick.</li></ol></div>`;
      foot = `<button data-act="back">Back</button><button class="primary" data-act="next">Next</button>`;
      break;
    }
    case 'layout': {
      const card2 = (l: Layout, title: string, sub: string, t1: Target, t2: Target) => `<button class="wz-layout${layout === l ? ' on' : ''}" data-layout="${l}">
        <div class="wz-mini">${drawDevice(kind, t1)}${l === 'one' ? '' : `<div class="wz-mini2">${drawDevice(kind, t2)}</div>`}</div><b>${title}</b><small>${sub}</small></button>`;
      const T = TARGETS[kind];
      body = `<h2>How do you want to drive?</h2><p class="wz-dim">${devName}</p><div class="wz-layouts">
        ${card2('one', 'One stick', 'forward/back + turn on one stick', T.one.thr!, T.one.thr!)}
        ${card2('two', 'Two sticks', 'drive on one stick, steer on the other', T.two.thr!, T.two.steer!)}
        ${card2('tank', 'Tank', 'one stick per side (or mixed on the radio)', T.tank.left!, T.tank.right!)}</div>`;
      foot = `<button data-act="back">Back</button><button class="primary" data-act="learn">Start learning</button>`;
      break;
    }
    case 'rest':
      body = `<h2>Let go of everything</h2><p>Sticks centred (the throttle stick down), switches <b>OFF</b>, no buttons pressed.</p>
        <div class="wz-hold"><svg viewBox="0 0 100 100"><circle cx="50" cy="50" r="42" class="wz-ring-bg"/><circle id="wz-ring" cx="50" cy="50" r="42" class="wz-ring"/></svg>
        <span>hold still</span></div>`;
      foot = `<button data-act="close">Cancel</button>`;
      break;
    case 'learn': {
      const f = order[step.i], info = FUNC_INFO[f], opt = OPTIONAL.includes(f);
      const cur = prof.map[f];
      body = `<h2><span class="wz-n">${step.i + 1}/${order.length}</span> ${info.label}</h2>
        <p class="wz-ask">${step.got ? (step.back ? 'Now let it go back' : '') : cap(info.ask)}${opt ? ' <span class="wz-dim">(optional)</span>' : ''}</p>
        <div class="wz-stage${step.got ? ' ok' : ''}">${drawDevice(kind, step.got ? null : target(f))}
          <div class="wz-meter"><i id="wz-meter"></i></div>
          <div class="wz-got">${step.got ? '✓ ' + esc(step.got) : cur ? 'now: ' + srcName(cur) : ''}</div></div>`;
      foot = `<button data-act="close">Cancel</button>${step.i > 0 ? '<button data-act="prev">Back</button>' : ''}
        ${cur && !step.got ? '<button data-act="keep">Keep current</button>' : ''}<button data-act="skip">${opt ? 'Skip' : 'Skip (leave unmapped)'}</button>
        ${opt ? '<button data-act="skiprest">Skip the rest</button>' : ''}`;
      break;
    }
    case 'calib':
      body = `<h2>Calibrate</h2><p>Move the sticks to <b>every corner</b> and the weapon control <b>end to end</b>. The rings fill as each
        control reaches its ends.</p><div class="wz-test">${drawDevice(kind, null)}<div class="wz-calib">${calibRows()}</div></div>`;
      foot = `<button data-act="close">Cancel</button><button data-act="calibskip">Skip</button><button class="primary" data-act="calibdone">Done</button>`;
      break;
    case 'calibRest':
      body = `<h2>Let the sticks go</h2><p>Let them spring back to centre (the throttle stick can stay where it is) so the centre can be stored.</p>
        <div class="wz-hold"><svg viewBox="0 0 100 100"><circle cx="50" cy="50" r="42" class="wz-ring-bg"/><circle id="wz-ring" cx="50" cy="50" r="42" class="wz-ring"/></svg><span>hold still</span></div>`;
      foot = `<button data-act="close">Cancel</button>`;
      break;
    case 'test':
      body = `<h2>Test drive</h2><p>Drive the little robot. Does forward go forward and right turn right?</p>
        <div class="wz-test">${drawDevice(kind, null)}${robotView()}</div>
        <div class="wz-rev">${(['thr', 'steer', 'left', 'right', 'weapon'] as Func[]).filter((f) => prof.map[f]?.type === 'axis')
          .map((f) => `<button data-rev="${f}">${(prof.map[f] as { rev: boolean }).rev ? '✓ ' : ''}Reverse ${FUNC_INFO[f].label.toLowerCase()}</button>`).join('')}</div>
        <div id="wz-flags" class="wz-flags"></div>`;
      foot = `<button data-act="close">Cancel</button><button data-act="relearn">Learn again</button><button class="primary" data-act="save">Save</button>`;
      break;
    case 'keys': {
      const list = keyList(step.player), [grp, k] = list[step.i];
      body = `<h2><span class="wz-n">${step.i + 1}/${list.length}</span> ${KEY_LABEL[k]}${grp === 'global' ? ' <span class="wz-dim">(both players)</span>' : ''}</h2>
        <p class="wz-ask">Press the key for <b>${KEY_LABEL[k].toLowerCase()}</b></p>
        <div class="wz-keycap"><span class="wz-cap">${esc((keyBinds[grp] as Record<string, string[]>)[k].map(keyName).join(' / ') || '?')}</span></div>
        <p class="wz-dim">Skip keeps the current key.</p>`;
      foot = `<button data-act="close">Cancel</button>${step.i > 0 ? '<button data-act="kprev">Back</button>' : ''}<button data-act="kskip">Skip</button>`;
      break;
    }
    case 'done':
      body = `<div class="wz-done"><svg viewBox="0 0 100 100"><circle cx="50" cy="50" r="42"/><path d="M30 52 l14 14 l28 -30"/></svg><h2>${esc(step.msg)}</h2></div>`;
      foot = `<button class="primary" data-act="close">Close</button>`;
      break;
  }
  card.innerHTML = `${dots()}<div class="wz-body">${body}</div><div class="wz-foot">${foot}</div>`;
}

const cap = (s: string) => s[0].toUpperCase() + s.slice(1);
const srcName = (s: NonNullable<Profile['map'][Func]>) => s.type === 'button' ? `button ${s.i}` : `axis ${s.i}${s.rev ? ' (reversed)' : ''}`;

const keyList = (p: 1 | 2): [1 | 2 | 'global', KeyFunc | KeyGlobal][] =>
  [...KEY_FUNCS.map((k) => [p, k] as [1 | 2, KeyFunc]), ...(p === 1 ? KEY_GLOBAL.map((k) => ['global', k] as ['global', KeyGlobal]) : [])];

function calibRows() {
  return (['thr', 'steer', 'left', 'right', 'weapon'] as Func[]).filter((f) => prof.map[f]?.type === 'axis').map((f) =>
    `<div class="wz-crow"><svg viewBox="0 0 40 40"><circle cx="20" cy="20" r="16" class="wz-ring-bg"/><circle data-cring="${f}" cx="20" cy="20" r="16" class="wz-ring"/></svg>
      <span>${FUNC_INFO[f].label}</span><span class="wz-cbar"><i data-cbar="${f}"></i></span></div>`).join('');
}

// ---------------------------------------------------------------- input
function onClick(e: Event) {
  const t = (e.target as HTMLElement).closest('button');
  if (!t) return;
  const a = t.dataset.act;
  if (t.dataset.dev) {
    if (t.dataset.dev.startsWith('keys')) { devId = t.dataset.dev; go({ s: 'keys', player: devId === 'keys1' ? 1 : 2, i: 0 }); }
    else choose(t.dataset.dev);
    return;
  }
  if (t.dataset.layout) { layout = t.dataset.layout as Layout; render(); return; }
  if (t.dataset.rev) { const s = prof.map[t.dataset.rev as Func]; if (s?.type === 'axis') s.rev = !s.rev; render(); return; }
  switch (a) {
    case 'close': close(); break;
    case 'back': go(step.s === 'layout' && kind === 'transmitter' ? { s: 'tips' } : { s: 'device' }); break;
    case 'next': go({ s: 'layout' }); break;
    case 'learn': startLearning(); break;
    case 'prev': if (step.s === 'learn') go({ s: 'rest', next: { s: 'learn', i: step.i - 1 } }); break;
    case 'keep': case 'skip': if (step.s === 'learn') { if (a === 'skip') delete prof.map[order[step.i]]; nextLearn(step.i); } break;
    case 'skiprest': finishLearning(); break;
    case 'calibskip': go({ s: 'test' }); break;
    case 'calibdone': go({ s: 'calibRest' }); break;
    case 'relearn': go({ s: 'layout' }); break;
    case 'save': saveProfile(devId, prof); go({ s: 'done', msg: 'Saved. Have fun!' }); break;
    case 'kprev': if (step.s === 'keys') go({ ...step, i: step.i - 1 }); break;
    case 'kskip': if (step.s === 'keys') nextKey(); break;
  }
}

function nextLearn(i: number) {
  if (i + 1 < order.length) go({ s: 'rest', next: { s: 'learn', i: i + 1 } });
  else finishLearning();
}
function finishLearning() {
  const g = pad();
  if (g) calib = { lo: [...g.axes], hi: [...g.axes] };
  go(['thr', 'steer', 'left', 'right', 'weapon'].some((f) => prof.map[f as Func]?.type === 'axis') ? { s: 'calib' } : { s: 'test' });
}

function onKey(e: KeyboardEvent) {
  if (!root) return;
  if (step.s !== 'keys') { if (e.code === 'Escape') { e.preventDefault(); close(); } return; }
  e.preventDefault(); e.stopPropagation();
  const [grp, k] = keyList(step.player)[step.i];
  for (const g of [1, 2, 'global'] as const) for (const [name, codes] of Object.entries(keyBinds[g]))     // one key, one job
    if (!(g === grp && name === k)) (keyBinds[g] as Record<string, string[]>)[name] = codes.filter((c) => c !== e.code);
  (keyBinds[grp] as Record<string, string[]>)[k] = [e.code];
  saveKeys();
  const capEl = root.querySelector('.wz-cap');
  capEl?.classList.add('pressed');
  if (capEl) capEl.textContent = keyName(e.code);
  setTimeout(nextKey, 260);
}
function nextKey() {
  if (step.s !== 'keys') return;
  if (step.i + 1 < keyList(step.player).length) go({ ...step, i: step.i + 1 });
  else go({ s: 'done', msg: `Player ${step.player} keys saved` });
}


/** Move the drawn sticks to where the real ones are (test + calibration). */
function liveSticks(r: ReturnType<typeof readProfile>) {
  const put = (id: string, x: number, y: number) => {
    const el = root!.querySelector<SVGCircleElement>('#wz-stk-' + id);
    if (el) el.style.transform = `translate(${x * 22}px, ${-y * 22}px)`;
  };
  const pos = { l: [0, 0], r: [0, 0] };
  const pairs: [Func, number][] = prof.mix === 'tank' ? [['left', r.left], ['right', r.right]] : [['thr', r.thr], ['steer', r.steer]];
  if (r.weapon !== null) pairs.push(['weapon', r.weapon * 2 - 1]);
  for (const [f, val] of pairs) {
    const t = target(f);
    if (t && 'stick' in t && (f !== 'weapon' || (pos[t.stick][1] === 0 && !pairs.some(([o]) => o !== 'weapon' && (target(o) as { stick?: string })?.stick === t.stick && (target(o) as { dir?: string }).dir === 'up'))))
      pos[t.stick][t.dir === 'up' ? 1 : 0] = val;
  }
  put('l', pos.l[0], pos.l[1]); put('r', pos.r[0], pos.r[1]);
}

// ---------------------------------------------------------------- per frame
const dev = (a: number[], b: number[]) => a.reduce((m, v, i) => Math.max(m, Number.isFinite(v) ? Math.abs(v - (b[i] ?? 0)) : 0), 0);

function holdStill(g: Gamepad, dt: number, need = 0.8): boolean {
  const moved = dev(g.axes as number[], still.prev) > 0.02 || g.buttons.some((b) => b.pressed);
  still.prev = [...g.axes];
  still.t = moved ? 0 : still.t + dt;
  const ring = root?.querySelector<SVGCircleElement>('#wz-ring');
  if (ring) ring.style.strokeDashoffset = String(264 * (1 - Math.min(1, still.t / need)));
  return still.t >= need;
}

function tick(now: number) {
  if (!root) return;
  requestAnimationFrame(tick);
  const dt = Math.min(0.05, (now - lastT) / 1000);
  lastT = now;
  if (step.s === 'device') { if (gamepads().map((p) => p.id).join('\n') !== idsShown) render(); return; }
  if (step.s === 'keys' || step.s === 'done' || step.s === 'tips' || step.s === 'layout') return;
  const g = pad();
  if (!g) return;
  if (step.s === 'rest') { if (holdStill(g, dt)) { base = snapshot(g); still.t = 0; go(step.next); } return; }
  if (step.s === 'calibRest') {
    if (holdStill(g, dt)) { applyCalibration(prof, calib.lo, calib.hi, [...g.axes]); go({ s: 'test' }); }
    return;
  }
  if (step.s === 'learn' && base) {
    const f = order[step.i];
    const meter = root.querySelector<HTMLElement>('#wz-meter');
    if (!step.got) {
      if (meter) meter.style.width = Math.min(100, dev(g.axes as number[], base.axes) / 0.5 * 100) + '%';
      const s = detectMove(g, base, FUNC_INFO[f].centred);
      if (s) {
        // one control, one job: free it from whatever it did before
        for (const k of Object.keys(prof.map) as Func[]) { const o = prof.map[k]!; if (o.type === s.type && o.i === s.i && k !== f) delete prof.map[k]; }
        prof.map[f] = s;
        go({ ...step, got: srcName(s) });
      }
    } else {
      const s = prof.map[f]!;
      const back = s.type === 'button' ? !g.buttons[s.i]?.pressed : Math.abs(g.axes[s.i] - base.axes[s.i]) < 0.15;
      if (back) { if ((still.t += dt) > 0.25) { still.t = 0; nextLearn(step.i); } }
      else { still.t = 0; if (!step.back) go({ ...step, back: true }); }
    }
    return;
  }
  if (step.s === 'calib') {
    liveSticks(readProfile(g, prof));
    g.axes.forEach((v, i) => { if (Number.isFinite(v)) { calib.lo[i] = Math.min(calib.lo[i] ?? v, v); calib.hi[i] = Math.max(calib.hi[i] ?? v, v); } });
    for (const f of ['thr', 'steer', 'left', 'right', 'weapon'] as Func[]) {
      const s = prof.map[f];
      if (s?.type !== 'axis') continue;
      const cov = Math.min(1, (calib.hi[s.i] - calib.lo[s.i]) / 1.6);
      const ring = root.querySelector<SVGCircleElement>(`[data-cring="${f}"]`), bar = root.querySelector<HTMLElement>(`[data-cbar="${f}"]`);
      if (ring) { ring.style.strokeDashoffset = String(100.5 * (1 - cov)); ring.classList.toggle('full', cov > 0.97); }
      if (bar) { const v = g.axes[s.i]; bar.style.left = `${(Math.min(calib.lo[s.i], v) + 1) * 50}%`; bar.style.width = `${(calib.hi[s.i] - calib.lo[s.i]) * 50}%`; }
    }
    return;
  }
  if (step.s === 'test') {
    const r = readProfile(g, prof);
    liveSticks(r);
    // the little robot: tank kinematics
    bot.a += (r.left - r.right) * 3.2 * dt * (r.half ? 0.5 : 1);
    const v = (r.left + r.right) / 2 * 90 * dt * (r.half ? 0.5 : 1);
    bot.x += Math.sin(bot.a) * v; bot.y -= Math.cos(bot.a) * v;
    const wrap = (x: number) => (x > 92 ? x - 184 : x < -92 ? x + 184 : x);
    bot.x = wrap(bot.x); bot.y = wrap(bot.y);
    bot.w += (r.weapon ?? 0) * 40 * dt;
    root.querySelector('#wz-bot')?.setAttribute('transform', `translate(${bot.x.toFixed(1)} ${bot.y.toFixed(1)}) rotate(${(bot.a * 180 / Math.PI).toFixed(1)})`);
    root.querySelector('#wz-wpn')?.setAttribute('transform', `rotate(${(bot.w * 57.3 % 360).toFixed(0)})`);
    const flags = root.querySelector('#wz-flags');
    if (flags) flags.innerHTML = `<span class="${(r.weapon ?? 0) > 0.05 ? 'on' : ''}">weapon ${Math.round((r.weapon ?? 0) * 100)}%</span>` +
      `<span class="${r.half ? 'on' : ''}">half speed</span><span class="${r.flip ? 'on' : ''}">self-right</span>`;
  }
}
