// Arena menu: "Controllers & transmitters" panel. Live view of the device, Learn per control, calibration.
import {
  applyCalibration, deleteProfile, detectMove, FUNC_INFO, looksLikeTransmitter, newProfile, profileFor, readProfile,
  saveProfile, snapshot, type Func, type Profile, type Source,
} from './controllers';
import { gamepads } from './input';
import { openWizard } from './padwizard';
import { esc } from './util';

const $ = (id: string) => document.getElementById(id)!;

let padId = '';                                   // device being set up
let prof: Profile | null = null;
let learning: { f: Func; base: ReturnType<typeof snapshot> } | null = null;
let calib: { lo: number[]; hi: number[] } | null = null;

const pad = () => gamepads().find((g) => g.id === padId) ?? null;
const save = () => { if (prof && padId) saveProfile(padId, prof); };
const srcText = (s?: Source) => !s ? '—' : s.type === 'button' ? `button ${s.i}` : `axis ${s.i}${s.rev ? ' (reversed)' : ''}`;


function devices() {
  const sel = $('pad-device') as HTMLSelectElement, pads = gamepads();
  const ids = pads.map((g) => g.id).join('\n');
  if (sel.dataset.ids !== ids) {
    sel.dataset.ids = ids;
    sel.innerHTML = pads.length ? pads.map((g) => `<option value="${esc(g.id)}">${esc(g.id.slice(0, 60))}${profileFor(g) ? ' ✓' : ''}</option>`).join('')
      : '<option value="">no controller seen yet: press a button or move a stick</option>';
    if (!pads.some((g) => g.id === padId)) pick(pads[0]?.id ?? '');
    sel.value = padId;
  }
}

function pick(id: string) {
  padId = id; learning = null; calib = null;
  const g = pad();
  prof = g ? profileFor(g) : null;
  renderMap();
}

function renderMap() {
  const has = !!prof;
  $('pad-none').hidden = has || !padId;
  $('pad-edit').hidden = !has;
  if (!prof) return;
  ($('pad-kind') as HTMLSelectElement).value = prof.kind;
  ($('pad-mix') as HTMLSelectElement).value = prof.mix;
  ($('pad-dz') as HTMLInputElement).value = String(Math.round(prof.deadzone * 100));
  const used: Func[] = [...(prof.mix === 'tank' ? ['left', 'right'] as Func[] : ['thr', 'steer'] as Func[]), 'weapon', 'half', 'flip', 'reset', 'camera', 'pause', 'menu'];
  $('pad-map').innerHTML = used.map((f) => {
    const s = prof!.map[f];
    return `<tr><td>${FUNC_INFO[f].label}</td><td class="src">${learning?.f === f ? '<b>' + FUNC_INFO[f].ask + '…</b>' : srcText(s)}</td>
      <td><button data-learn="${f}">${learning?.f === f ? 'Cancel' : 'Learn'}</button></td>
      <td>${s?.type === 'axis' ? `<label class="check" title="reverse"><input type="checkbox" data-rev="${f}" ${s.rev ? 'checked' : ''}/>rev</label>` : ''}</td>
      <td>${s ? `<button data-clear="${f}" title="unmap">✕</button>` : ''}</td></tr>`;
  }).join('');
  $('pad-calib').textContent = calib ? 'Done (sticks released)' : 'Calibrate';
  $('pad-calib-hint').hidden = !calib;
}

const bar = (x: number, centred: boolean) => {
  const w = centred ? Math.abs(x) * 50 : x * 100, left = centred ? (x < 0 ? 50 - w : 50) : 0;
  return `<span class="pbar${centred ? ' c' : ''}"><i style="left:${left}%;width:${w}%"></i></span>`;
};

/** Called every frame while the panel is open. */
function tick() {
  if (!($('pads-setup') as HTMLDetailsElement).open) return;
  devices();
  const g = pad();
  if (!g) { $('pad-live').innerHTML = ''; return; }
  if (learning && prof) {
    const s = detectMove(g, learning.base, FUNC_INFO[learning.f].centred);
    if (s) { prof.map[learning.f] = s; learning = null; save(); renderMap(); }
  }
  if (calib) g.axes.forEach((v, i) => { if (Number.isFinite(v)) { calib!.lo[i] = Math.min(calib!.lo[i] ?? v, v); calib!.hi[i] = Math.max(calib!.hi[i] ?? v, v); } });
  const raw = g.axes.map((v, i) => `<div>axis ${i} ${bar(v, true)} ${v.toFixed(2)}</div>`).join('') +
    `<div class="pbtns">${g.buttons.map((b, i) => `<span class="${b.pressed ? 'on' : ''}">${i}</span>`).join('')}</div>`;
  let out = '';
  if (prof) {
    const r = readProfile(g, prof);
    out = `<div class="pout">Drive ${bar(r.thr, true)} Steer ${bar(r.steer, true)} Weapon ${bar(r.weapon ?? 0, false)}` +
      `${r.half ? ' <b>HALF</b>' : ''}${r.flip ? ' <b>FLIP</b>' : ''}</div>`;
  }
  $('pad-live').innerHTML = out + raw;
}

export function setupPadPanel() {
  $('pad-device').addEventListener('change', (e) => pick((e.target as HTMLSelectElement).value));
  $('pad-create').addEventListener('click', () => {
    const g = pad(); if (!g) return;
    prof = newProfile(looksLikeTransmitter(g) ? 'transmitter' : 'gamepad'); save(); renderMap();
    ($('pad-device') as HTMLSelectElement).dataset.ids = '';     // refresh the ✓
  });
  $('pad-delete').addEventListener('click', () => { if (!padId) return; deleteProfile(padId); prof = null; learning = null; calib = null; renderMap(); ($('pad-device') as HTMLSelectElement).dataset.ids = ''; });
  $('pad-kind').addEventListener('change', (e) => { if (prof) { prof.kind = (e.target as HTMLSelectElement).value as Profile['kind']; save(); } });
  $('pad-mix').addEventListener('change', (e) => { if (prof) { prof.mix = (e.target as HTMLSelectElement).value as Profile['mix']; save(); renderMap(); } });
  $('pad-dz').addEventListener('input', (e) => { if (prof) { prof.deadzone = +(e.target as HTMLInputElement).value / 100; save(); } });
  $('pad-map').addEventListener('click', (e) => {
    const t = e.target as HTMLElement, g = pad();
    if (!prof || !g) return;
    const lf = t.dataset.learn as Func | undefined, cf = t.dataset.clear as Func | undefined;
    if (lf) learning = learning?.f === lf ? null : { f: lf, base: snapshot(g) };   // snapshot = sticks at rest, switches off
    if (cf) { delete prof.map[cf]; save(); }
    if (lf || cf) renderMap();
  });
  $('pad-map').addEventListener('change', (e) => {
    const t = e.target as HTMLInputElement, f = t.dataset.rev as Func | undefined, s = f && prof?.map[f];
    if (s && s.type === 'axis') { s.rev = t.checked; save(); }
  });
  $('pad-calib').addEventListener('click', () => {
    const g = pad(); if (!prof || !g) return;
    if (!calib) calib = { lo: [...g.axes], hi: [...g.axes] };
    else { applyCalibration(prof, calib.lo, calib.hi, [...g.axes]); calib = null; save(); }
    renderMap();
  });
  $('pad-wizard').addEventListener('click', () => openWizard(padId || undefined));
  $('pad-keys1').addEventListener('click', () => openWizard('keys1'));
  $('pad-keys2').addEventListener('click', () => openWizard('keys2'));
  document.addEventListener('botsim-pads-changed', () => { ($('pad-device') as HTMLSelectElement).dataset.ids = ''; const id = padId; padId = ''; pick(id); });
  const loop = () => { tick(); requestAnimationFrame(loop); };
  requestAnimationFrame(loop);
}

