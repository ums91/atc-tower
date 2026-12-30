import Phaser from 'phaser';
import './style.css';

type Kind = 'ARRIVAL' | 'DEPARTURE';
type Point = { x: number; y: number };
type Plane = {
  id: string; callsign: string; kind: Kind; x: number; y: number;
  heading: number; speed: number; status: string; color: number;
  route: Point[]; vector?: Point[]; vectorOrigin?: Point; landingLights?: boolean; landed?: boolean; selected?: boolean; taxiHold?: boolean; statusBeforeTaxiHold?: string; altitude: number; speedMultiplier: number; stand?: number; noCapture?: boolean; type: string; fuel?: number; rough?: boolean; pad?: number; hold?: { x: number; y: number; a: number }; level?: number;
};
const W = 1000, H = 620;
const runway = { x: 390, y: 205, w: 500, h: 72 };
const planes: Plane[] = [];
const el = (id: string) => document.getElementById(id)!;
let score = 0, streak = 0, safe = 0, paused = false, gameOver = false;
let selectedId: string | null = null, nextId = 1, sceneRef: TowerScene, runwayOwner: string | null = null;
let queue: string[] = []; // landing sequence: index 0 is Seq 1
const seqOf = (p: Plane) => queue.indexOf(p.id) + 1;
const seqTag = (p: Plane) => seqOf(p) ? ' · SEQ ' + seqOf(p) : '';
const fl = (ft: number) => 'FL' + String(Math.round(ft / 100)).padStart(3, '0');
const cy = runway.y + runway.h / 2;
const threshold = (west: boolean): Point => ({ x: west ? runway.x + 45 : runway.x + runway.w - 45, y: cy });
const approachFix = (west: boolean): Point => ({ x: west ? runway.x - 200 : runway.x + runway.w + 85, y: cy });
function orbit(p: Plane) {
  const h = p.heading * Math.PI / 180, x = p.x - Math.sin(h) * 30, y = p.y + Math.cos(h) * 30;
  p.hold = { x, y, a: Math.atan2(p.y - y, p.x - x) }; p.route = [];
}
function sequence(p: Plane, west: boolean, lead: Point[] = []) {
  if (!queue.includes(p.id)) queue.push(p.id);
  if (runwayOwner === p.id) runwayOwner = null;
  p.hold = undefined; p.level = undefined; p.status = 'SEQUENCED'; p.speed = .6;
  setPlaneRoute(p, [...lead, approachFix(west)]);
  message(p.callsign + ' number ' + seqOf(p) + ' for landing. Joining the approach fix.');
}
function leaveSequence(p: Plane) {
  queue = queue.filter(id => id !== p.id);
  if (runwayOwner === p.id) runwayOwner = null;
  p.hold = undefined; p.landingLights = false; p.noCapture = true;
}
function runSequence() {
  queue = queue.filter(id => planes.some(p => p.id === id && !p.landed && (p.status === 'SEQUENCED' || p.status === 'CLEARED TO LAND')));
  const p = planes.find(q => q.id === queue[0]);
  if (p && p.status === 'SEQUENCED' && !p.route.length && (!runwayOwner || runwayOwner === p.id)) {
    const west = p.x < runway.x + runway.w / 2;
    runwayOwner = p.id; p.hold = undefined; p.status = 'CLEARED TO LAND'; p.landingLights = true; p.speed = .5;
    setPlaneRoute(p, [approachFix(west), threshold(west)]);
    message(p.callsign + ' Seq 1, cleared to land.');
    radioCallout(p.callsign + ', cleared to land.');
  }
}

// Short aircraft-entry cues only. No continuous engine ambience.
let entryAudio: AudioContext | null = null;
const pendingEntryCues: string[] = [];
function playEntryCue(type: string) {
  if (type !== 'HELI') return;
  if (!entryAudio || entryAudio.state !== 'running') { pendingEntryCues.push(type); return; }
  const ctx = entryAudio, now = ctx.currentTime;
  const osc = ctx.createOscillator(), gain = ctx.createGain(), filter = ctx.createBiquadFilter();
  filter.type = 'lowpass'; filter.frequency.value = type === 'HELI' ? 380 : 720;
  osc.type = 'sawtooth';
  const base = type === 'HELI' ? 62 : 92;
  osc.frequency.setValueAtTime(base * 1.45, now);
  osc.frequency.exponentialRampToValueAtTime(base, now + .48);
  gain.gain.setValueAtTime(.0001, now);
  gain.gain.exponentialRampToValueAtTime(type === 'HELI' ? .13 : .075, now + .07);
  gain.gain.exponentialRampToValueAtTime(.0001, now + .62);
  osc.connect(filter); filter.connect(gain); gain.connect(ctx.destination);
  osc.start(now); osc.stop(now + .65);
}
function startAircraftAudio() {
  if (!entryAudio) {
    const AudioContextClass = window.AudioContext || (window as typeof window & { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
    if (!AudioContextClass) return;
    entryAudio = new AudioContextClass();
  }
  if (entryAudio.state === 'suspended') void entryAudio.resume().then(() => {
    for (const type of pendingEntryCues.splice(0)) playEntryCue(type);
  });
  else for (const type of pendingEntryCues.splice(0)) playEntryCue(type);
}
function radioCallout(text: string) {
  if (!('speechSynthesis' in window)) return;
  window.speechSynthesis.cancel();
  const call = new SpeechSynthesisUtterance(text);
  call.rate = .88; call.pitch = .82; call.volume = .85;
  const voices = window.speechSynthesis.getVoices();
  const voice = voices.find(v => /^en(-|_)?(GB|IN)/i.test(v.lang)) || voices.find(v => /^en/i.test(v.lang));
  if (voice) call.voice = voice;
  window.speechSynthesis.speak(call);
}

let lastHud = 0;
let fast = 1, fuelTimer = 0;
// Weather cycles every five landings: clear, night, storm.
let forcedStorm = false;
const isStorm = () => forcedStorm || safe % 15 >= 10;
const isNight = () => !isStorm() && safe % 15 >= 5;
const cells = [{ x: 150, y: 120, v: .22, r: 62 }, { x: 640, y: 440, v: .16, r: 75 }, { x: 900, y: 200, v: .28, r: 52 }];
let best = 0; try { best = Number(localStorage.getItem('atc-best')) || 0; } catch {}
let toastTimer = 0, lastToast = '';
function toast(text: string) {
  if (text === lastToast) return;
  lastToast = text;
  const t = document.getElementById('toast'); if (!t) return;
  t.textContent = text; t.classList.add('on');
  clearTimeout(toastTimer); toastTimer = window.setTimeout(() => { t.classList.remove('on'); lastToast = ''; }, 2600);
}
function syncQuickbar() {
  const bar = document.getElementById('quickbar'); if (!bar) return;
  const p = selectedPlane();
  bar.hidden = !p || gameOver || p.status === 'PARKED' || (locked(p) && p.status !== 'AT HELIPAD');
  if (!p || bar.hidden) return;
  el('q-name').textContent = p.callsign;
  bar.querySelectorAll<HTMLButtonElement>('button').forEach(b => {
    const q = b.dataset.q!;
    b.hidden = p.status === 'AT HELIPAD' && q !== 'land';
    if (q === 'land') b.textContent = p.status === 'AT HELIPAD' ? 'TAKE OFF' : 'LAND';
    if (q === 'hold') b.textContent = p.status === 'HOLDING' ? 'RESUME' : 'HOLD';
  });
}
function command(action: string) {
  const p = selectedPlane(); if (!p || gameOver) return;
  if (action === 'land') { sceneRef.autoRoute(); return; }
  if (p.landed || p.kind !== 'ARRIVAL') return;
  if (action === 'hold') {
    if (p.status === 'HOLDING') { p.hold = undefined; p.status = 'INBOUND · CONTINUE'; message(p.callsign + ' leaving the hold.'); }
    else { leaveSequence(p); p.pad = undefined; orbit(p); p.status = 'HOLDING'; p.speed = .6; message(p.callsign + ' holding at present position.'); }
  } else {
    if (p.status === 'CLEARED TO LAND' || p.status === 'SEQUENCED') { message(p.callsign + ' is on approach. Hold before changing level.'); return; }
    p.level = Phaser.Math.Clamp((p.level ?? Math.round(p.altitude / 2000) * 2000) + (action === 'up' ? 2000 : -2000), 4000, 10000);
    message(p.callsign + ' cleared to ' + fl(p.level) + '.');
  }
  updateHud(true);
}
const level = () => 1 + Math.floor(safe / 4);
const onGround = (p: Plane) => !!p.landed || p.kind === 'DEPARTURE';
// Ground traffic is sequenced automatically, so the controller only vectors airborne arrivals.
const locked = onGround;
const standX = (i: number) => 110 + i * 52;
const pads: Point[] = [{ x: 705, y: 508 }, { x: 855, y: 508 }];
const padFree = (i: number, p: Plane) => !planes.some(q => q !== p && q.pad === i);
const pace: Record<string, number> = { A320: 1, A321: .92, FIGHTER: 1.35, HELI: .65 };
const freeStand = () => [0, 1, 2, 3].find(i => !planes.some(p => p.stand === i));
function award(points: number) {
  safe++; streak++;
  score += points * Math.min(3, 1 + Math.floor((streak - 1) / 3));
  if (score > best) { best = score; try { localStorage.setItem('atc-best', String(best)); } catch {} }
}
function setHtml(node: HTMLElement, html: string) {
  if (node.dataset.html === html) return false;
  node.dataset.html = html;
  // If only the readouts changed, update them in place so buttons are never swapped out mid-tap.
  const key = html.replace(/<b>[^<]*<\/b>/g, '<b></b>');
  if (node.dataset.key === key) {
    const fresh = document.createElement('template'); fresh.innerHTML = html;
    const values = fresh.content.querySelectorAll('b');
    node.querySelectorAll('b').forEach((b, i) => { b.textContent = values[i]?.textContent ?? ''; });
    return false;
  }
  node.dataset.key = key; node.innerHTML = html; return true;
}
let incident: { callsigns: string[]; x: number; y: number } | null = null;
let conflictPair: [string, string] | null = null;
function showIncident(a: Plane, b: Plane) {
  incident = { callsigns: [a.callsign, b.callsign], x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 };
  const overlay = el('incident-overlay');
  el('incident-title').textContent = 'AIRCRAFT COLLISION';
  el('incident-detail').textContent = a.callsign + ' and ' + b.callsign + ' — loss of separation.';
  overlay.classList.add('visible'); overlay.setAttribute('aria-hidden', 'false');
  el('tower-status').textContent = 'COLLISION';
}

function message(text: string) { toast(text); el('message').textContent = text; }
function selectedPlane() { return planes.find(p => p.id === selectedId); }
function arrivalOnFinal(exceptId?: string) {
  return planes.some(p => p.id !== exceptId && p.kind === 'ARRIVAL' && !p.landed && p.status === 'CLEARED TO LAND');
}
function setPlaneRoute(p: Plane, points: Point[]) {
  p.route = points.map(pt => ({ x: pt.x, y: pt.y }));
  p.vectorOrigin = { x: p.x, y: p.y };
  p.vector = p.route.map(pt => ({ x: pt.x, y: pt.y }));
}
function papiReadout(p: Plane) {
  const d = Math.max(0, Math.hypot(p.x - (runway.x + 45), p.y - (runway.y + runway.h / 2)));
  const ideal = Math.min(8500, Math.max(0, d * 18));
  const diff = p.altitude - ideal;
  return diff > 1200 ? '4 WHITE · HIGH' : diff > 350 ? '3 WHITE · 1 RED' : diff < -1200 ? '4 RED · LOW' : diff < -350 ? '1 WHITE · 3 RED' : '2 WHITE · 2 RED';
}
function updateHud(force = false) {
  syncQuickbar();
  el('hud-landed').textContent = 'LANDED ' + String(safe).padStart(3, '0');
  el('hud-best').textContent = 'HIGH SCORE ' + String(best).padStart(5, '0');
  const activePlanes = planes.filter(p => p.status !== 'PARKED');
  const now = performance.now();
  if (!force && now - lastHud < 250) return;
  lastHud = now;
  el('score').textContent = String(score).padStart(4, '0');
  el('streak').textContent = String(streak);
  el('safe').textContent = String(safe);
  el('traffic-count').textContent = String(activePlanes.length).padStart(2, '0') + ' ACTIVE';
  const list = el('traffic-list');
  const listHtml = activePlanes.length ? activePlanes.map(p => {
    return '<button class="traffic-row ' + (p.id === selectedId ? 'active ' : '') + (conflictPair?.includes(p.id) ? 'conflict' : '') + '" data-id="' + p.id + '">' +
    '<span class="plane-mini">' + (p.kind === 'ARRIVAL' ? '↘' : '↗') + '</span><span><b>' +
    p.callsign + '</b><small>' + p.status + seqTag(p) + '</small></span><i class="traffic-arrow">›</i></button>';
  }).join('') : '<div class="empty-selection">No active traffic. Inject an arrival or departure to begin.</div>';
  if (setHtml(list, listHtml)) list.querySelectorAll<HTMLButtonElement>('[data-id]').forEach(b =>
    b.addEventListener('click', () => sceneRef.selectPlane(b.dataset.id!)));
  if (!gameOver) el('tower-status').textContent = 'LVL ' + level() + ' · BEST ' + best;
  const p = selectedPlane();
  const active = document.activeElement as HTMLElement | null;
  const selectionHtml = p
    ? '<div class="flight-id"><strong>' + p.callsign + '</strong><span class="type-chip">' + p.type + ' · ' + p.kind + '</span></div>' +
      '<div class="detail-grid"><div><small>FLIGHT STATUS</small><b>' + p.status + seqTag(p) + '</b></div>' +
      '<div><small>SIM SPEED</small><b>' + p.speedMultiplier.toFixed(1) + '×</b></div>' +
      '<div><small>HEADING</small><b>' + Math.round(p.heading).toString().padStart(3, '0') + '°</b></div>' +
      '<div><small>ALTITUDE</small><b>' + (p.kind === 'ARRIVAL' && !p.landed ? fl(p.altitude) : 'GROUND') + '</b></div>' +
      (p.kind === 'ARRIVAL' ? '<div><small>LANDING LIGHTS</small><b>' + (p.landingLights ? 'ON' : 'OFF') + '</b></div><div><small>PAPI</small><b>' + papiReadout(p) + '</b></div>' : '') + '</div>' +
      '<p class="selection-help">Drag from the aircraft to vector it. Adjust speed with the slider; use AUTO ROUTE for a standard approach or taxi clearance.</p>' +
      '<button class="action-btn" id="auto-route">' + (p.type === 'HELI' ? (p.status === 'AT HELIPAD' ? 'CLEAR HELICOPTER FOR TAKEOFF' : 'ROUTE TO HELIPAD') : 'AUTO ROUTE TO RUNWAY') + '</button>' +
      (p.kind === 'ARRIVAL' && !p.landed ? '<button class="action-btn" data-hold>' + (p.hold && p.status === 'HOLDING' ? 'EXIT HOLD' : 'HOLD HERE') + '</button>' +
        '<div style="display:flex;gap:6px">' + [4000, 6000, 8000, 10000].map(v => '<button class="action-btn" style="flex:1;opacity:' + (p.level === v ? 1 : .6) + '" data-fl="' + v + '">' + fl(v) + '</button>').join('') + '</div>' : '')
    : '<div class="empty-selection">Select an aircraft on the map or in the traffic list to issue instructions.</div>';
  const speedControl = el('speed-control') as HTMLDivElement;
  const speedInput = el('speed-slider') as HTMLInputElement;
  speedControl.hidden = !p || p.status === 'PARKED';
  if (p && document.activeElement !== speedInput) speedInput.value = String(p.speedMultiplier);
  el('speed-value').textContent = p ? p.speedMultiplier.toFixed(1) + '×' : '—';
  const box = el('selection');
  if (active?.id === 'speed-slider' && box.dataset.plane === selectedId) return;
  box.dataset.plane = selectedId ?? '';
  box.onpointerdown = e => {
    const button = (e.target as HTMLElement).closest<HTMLElement>('[data-hold],[data-fl]');
    const q = selectedPlane();
    if (!button || !q || gameOver || q.landed) return;
    if (button.dataset.fl) {
      if (q.status === 'CLEARED TO LAND' || q.status === 'SEQUENCED') { message(q.callsign + ' is on the approach. Hold or re-route before changing level.'); return; }
      q.level = Number(button.dataset.fl); message(q.callsign + ' cleared to ' + fl(q.level) + '.');
    } else if (q.status === 'HOLDING') {
      q.hold = undefined; q.status = 'INBOUND · CONTINUE'; message(q.callsign + ' leaving the hold.');
    } else {
      leaveSequence(q); q.pad = undefined; orbit(q); q.status = 'HOLDING'; q.speed = .6; message(q.callsign + ' holding at present position.');
    }
    updateHud(true);
  };
  if (!setHtml(box, selectionHtml)) return;
  document.getElementById('auto-route')?.addEventListener('click', () => sceneRef.autoRoute());
}

function addPlane(kind: Kind) {
  if (planes.filter(p => p.status !== 'PARKED').length >= 10 || gameOver) { message('Traffic limit reached. Clear aircraft before adding more.'); return; }
  const id = 'AT' + String(nextId++).padStart(3, '0');
  const airline = ['AI', '6E', 'UK', 'IX', 'QP'];
  const callsign = airline[Math.floor(Math.random() * airline.length)] + String(100 + Math.floor(Math.random() * 899));
  const roll = Math.random();
  const type = roll < .45 ? 'A320' : roll < .7 ? 'A321' : roll < .85 ? 'FIGHTER' : 'HELI';
  const flight = type === 'FIGHTER' ? 'IAF' + callsign.slice(-3) : type === 'HELI' ? 'HELI' + callsign.slice(-2) : callsign;
  if (type === 'HELI') kind = 'ARRIVAL';
  if (kind === 'DEPARTURE' && planes.filter(p => p.kind === 'DEPARTURE').length >= 2) kind = 'ARRIVAL';
  const spots: Point[] = kind === 'ARRIVAL'
    ? [65, 935].flatMap(x => [75, 190, 450, 545].map(y => ({ x, y })))
    : [0, 1, 2, 3].filter(i => !planes.some(p => p.stand === i)).map(i => ({ x: standX(i), y: 400 }));
  const gap = kind === 'ARRIVAL' ? 200 : 36;
  const free = spots.filter(s => planes.every(q => Math.hypot(q.x - s.x, q.y - s.y) >= gap));
  if (!free.length) { message('No safe entry slot yet. Move traffic and try again.'); return; }
  const spot = free[Math.floor(Math.random() * free.length)];
  const p: Plane = kind === 'ARRIVAL'
    ? { id, callsign: flight, type, kind, x: spot.x, y: spot.y,
        heading: 0, speed: .72 * Math.min(1.4, 1 + .08 * (level() - 1)), status: 'INBOUND', color: 0x57d8ff, route: [], altitude: 8000, speedMultiplier: 1 }
    : { id, callsign: flight, type, kind, x: spot.x, y: spot.y, heading: 0,
        speed: 0, status: 'AT STAND', color: 0xffbd69, route: [], altitude: 0, speedMultiplier: 1 };
  // Keep traffic visibly alive from the start; the controller can vector any aircraft at any time.
  if (kind === 'ARRIVAL') {
    p.status = 'INBOUND · HOLDING';
    p.route = []; p.status = 'INBOUND · CONTINUE';
    p.heading = p.x < W / 2 ? 0 : 180;
  } else {
    p.status = 'AT STAND';
    p.speed = 0;
    p.stand = [0, 1, 2, 3].find(i => standX(i) === spot.x);
    p.heading = 270;
  }
  planes.push(p);
  playEntryCue(type);
  updateHud(true); message(p.callsign + ' checking in. Aircraft is moving — tap to select and drag to vector.');
}
class TowerScene extends Phaser.Scene {
  graphics!: Phaser.GameObjects.Graphics;
  labels: Phaser.GameObjects.Text[] = [];
  drawing: Point[] | null = null;
  drawingPlaneId: string | null = null;
  lastSpawn = 0;
  pinchDistance = 0;
  pinchZoom = 1;
  pinchMidpoint: Point | null = null;
  pinchStartMidpoint: Point | null = null;
  pinchStartScroll: Point | null = null;
  drawingOffset: Point = { x: 0, y: 0 };
  constructor() { super('tower'); }
  established(p: Plane) {
    if (p.kind !== 'ARRIVAL' || p.landed || p.status !== 'CLEARED TO LAND') return false;
    const eastbound = Math.abs(((p.heading + 180) % 360) - 180) <= 10, westbound = Math.abs(p.heading - 180) <= 10;
    const toGo = eastbound ? runway.x + 45 - p.x : p.x - (runway.x + runway.w - 45);
    return (eastbound || westbound) && Math.abs(p.y - (runway.y + runway.h / 2)) <= 10 && toGo >= -40 && toGo <= 320;
  }
  paintTerrain() {
    const g = this.add.graphics().setDepth(-1), rnd = new Phaser.Math.RandomDataGenerator(['meadow']);
    g.fillStyle(0x9ac474, 1); g.fillRect(-400, -300, W + 800, H + 600);
    for (const [x, y, w, k] of [[230, 140, 560, 0xa3cb7c], [760, 470, 620, 0x93bd6e], [520, 300, 900, 0x9fc878]]) { g.fillStyle(k!, .55); g.fillEllipse(x!, y!, w!, w! * .5); }
    for (const [x, y, w, t, k] of [[60, 200, 46, 90, 0xd9b872], [930, 150, 100, 42, 0x7faa55], [470, 600, 110, 34, 0xd9b872]]) {
      g.fillStyle(0x000000, .12); g.fillRoundedRect(x! + 4, y! + 5, w!, t!, 5); g.fillStyle(k!, 1); g.fillRoundedRect(x!, y!, w!, t!, 5);
    }
    g.fillStyle(0xe6d9a8, 1); g.fillEllipse(540, 548, 194, 90); g.fillStyle(0x6ab4d6, 1); g.fillEllipse(540, 548, 178, 76); g.fillStyle(0xffffff, .3); g.fillEllipse(512, 535, 70, 16);
    // Rounded woodland framing the map edges.
    const clump = (x: number, y: number) => {
      const r = rnd.between(14, 26);
      g.fillStyle(0x000000, .13); g.fillCircle(x + 6, y + 8, r); g.fillStyle(0x6f9a45, 1); g.fillCircle(x, y, r); g.fillStyle(0x83ad54, 1); g.fillCircle(x - 4, y - 5, r * .6);
    };
    for (let x = 0; x <= W; x += 26) { if (x < 300 || x > 700) clump(x, rnd.between(-6, 34)); if (x < 330 || x > 880) clump(x, H - rnd.between(-6, 30)); }
    for (let y = 40; y < H; y += 28) { if (y < 150 || y > 440) { clump(rnd.between(-4, 26), y); clump(W - rnd.between(-4, 26), y); } }
  }
  create() {
    this.paintTerrain();
    for (const [x, y, k] of [[120, 90, 1.2], [480, 420, 1], [820, 200, 1.4], [300, 560, .9]]) {
      const cloud = this.add.graphics({ x: x!, y: y! }).setDepth(4).setScale(k!);
      cloud.fillStyle(0xffffff, .07); for (const [dx, dy, r] of [[0, 0, 34], [30, -10, 26], [-32, 4, 24], [55, 6, 18]]) cloud.fillCircle(dx!, dy!, r!);
      this.tweens.add({ targets: cloud, x: x! + 1200, duration: 150000 / k!, repeat: -1, onRepeat: () => cloud.setX(-150) });
    }
    sceneRef = this; this.graphics = this.add.graphics(); this.night = this.add.graphics().setDepth(4);
    this.input.addPointer(1);
    this.cameras.main.setBounds(0, 0, W, H);
    this.input.on('wheel', (_pointer: Phaser.Input.Pointer, _objects: Phaser.GameObjects.GameObject[], _dx: number, dy: number) => {
      this.cameras.main.setZoom(Phaser.Math.Clamp(this.cameras.main.zoom - dy * 0.001, 1, 2.4));
    });
    this.cameras.main.setBounds(0, 0, W, H);
    this.game.canvas.addEventListener('touchstart', () => this.scale.updateBounds(), { capture: true, passive: true });
    this.game.canvas.addEventListener('touchcancel', () => { this.drawing = null; this.pressedPlane = null; this.panFrom = null; this.pinchDistance = 0; });
    new ResizeObserver(() => { this.scale.getParentBounds(); this.scale.refresh(); }).observe(el('game-container'));
    this.input.on('pointerdown', (pointer: Phaser.Input.Pointer) => this.pointerDown(pointer));
    this.input.on('pointermove', (pointer: Phaser.Input.Pointer) => this.pointerMove(pointer));
    this.input.on('pointerup', (pointer: Phaser.Input.Pointer) => this.pointerUp(pointer));
    this.input.on('pointerupoutside', (pointer: Phaser.Input.Pointer) => this.pointerUp(pointer));
    addPlane('ARRIVAL'); addPlane('ARRIVAL'); addPlane('DEPARTURE'); addPlane('ARRIVAL');
    this.scale.on('resize', () => this.draw());
    this.draw();
  }
  worldPoint(pointer: Phaser.Input.Pointer): Point {
    const pt = this.cameras.main.getWorldPoint(pointer.x, pointer.y);
    return { x: pt.x, y: pt.y };
  }
  night!: Phaser.GameObjects.Graphics;
  panFrom: { x: number; y: number; sx: number; sy: number } | null = null;
  zoomBy(amount: number) { this.cameras.main.setZoom(Phaser.Math.Clamp(this.cameras.main.zoom + amount, 1, 2.4)); }
  resetZoom() { this.cameras.main.setZoom(1); this.cameras.main.centerOn(W / 2, H / 2); }
  selectPlane(id: string) {
    selectedId = id; planes.forEach(p => p.selected = p.id === id);
    updateHud(true); this.draw();
  }
  autoRoute() {
    const p = selectedPlane(); if (!p || gameOver) return;
    if (p.type === 'HELI' && p.landed && p.status === 'AT HELIPAD') {
      p.status = 'VERTICAL TAKEOFF'; p.altitude = 0; p.speed = 0;
      message(p.callsign + ', cleared for vertical takeoff from helipad H' + ((p.pad ?? 0) + 1) + '.');
      updateHud(true); this.draw(); return;
    }
    if (locked(p)) { message(p.callsign + ' is on an automatic sequence. No new clearance needed.'); return; }
    if (p.type === 'HELI') {
      const i = [0, 1].find(n => padFree(n, p));
      if (i === undefined) { message('Both helipads are occupied. Hold ' + p.callsign + '.'); return; }
      p.pad = i; setPlaneRoute(p, [pads[i]!]); p.status = 'TO HELIPAD'; p.speed = .72;
      message(p.callsign + ' cleared to helipad H' + (i + 1) + '.'); updateHud(true); this.draw(); return;
    }
    if (p.kind === 'DEPARTURE' && arrivalOnFinal(p.id)) {
      if (p.status !== 'HOLDING SHORT' && p.status !== 'TAXIING TO HOLD') {
        setPlaneRoute(p, [{ x: 320, y: 360 }, { x: 345, y: 360 }]);
        p.status = 'TAXIING TO HOLD'; p.speed = .48;
      }
      message(p.callsign + ' holding short. Arrival on final — departure taxi clearance withheld.');
      updateHud(true); this.draw(); return;
    }
    if (p.kind === 'ARRIVAL') { sequence(p, p.x < runway.x + runway.w / 2); updateHud(true); this.draw(); return; }
    if (runwayOwner && runwayOwner !== p.id) { message('Runway occupied by ' + runwayOwner + '.'); return; }
    runwayOwner = p.id;
    setPlaneRoute(p, [{ x: 320, y: 360 }, { x: 430, y: 360 }, { x: 430, y: 300 }, { x: runway.x + 35, y: runway.y + runway.h / 2 }]);
    p.status = 'TAXI TO RUNWAY'; p.speed = .9;
    message(p.callsign + ' acknowledged. Route assigned. Maintain separation.'); updateHud(true); this.draw();
  }
  pressedPlane: Plane | null = null;
  pointerStart: Point | null = null;
  pointerDown(pointer: Phaser.Input.Pointer) {
    if (this.input.pointer1.isDown && this.input.pointer2.isDown) {
      this.pinchDistance = Phaser.Math.Distance.Between(this.input.pointer1.x, this.input.pointer1.y, this.input.pointer2.x, this.input.pointer2.y);
      this.pinchZoom = this.cameras.main.zoom;
      this.pinchStartMidpoint = {
        x: (this.input.pointer1.x + this.input.pointer2.x) / 2,
        y: (this.input.pointer1.y + this.input.pointer2.y) / 2
      };
      this.pinchStartScroll = { x: this.cameras.main.scrollX, y: this.cameras.main.scrollY };
      this.drawing = null; this.drawingPlaneId = null; this.pressedPlane = null; this.drawingOffset = { x: 0, y: 0 }; return;
    }
    const world = this.worldPoint(pointer), x = world.x, y = world.y;
    // Hit-test in displayed pixels, not fixed world units. This keeps aircraft
    // selection reliable across zoom levels and responsive canvas scaling.
    const canvas = this.game.canvas;
    const rect = canvas.getBoundingClientRect();
    const logicalWidth = this.scale.gameSize.width || W;
    const logicalHeight = this.scale.gameSize.height || H;
    const scaleX = rect.width > 0 ? rect.width / logicalWidth : 1;
    const scaleY = rect.height > 0 ? rect.height / logicalHeight : scaleX;
    const isTouch = pointer.wasTouch || (pointer.event as PointerEvent | undefined)?.pointerType === 'touch';
    const targetPixels = isTouch ? 58 : 40;
    const radiusX = targetPixels / Math.max(0.2, scaleX * this.cameras.main.zoom);
    const radiusY = targetPixels / Math.max(0.2, scaleY * this.cameras.main.zoom);
    const hit = planes
      .map(p => ({ plane: p, distance: Math.hypot((p.x - x) / radiusX, (p.y - y) / radiusY) }))
      .filter(item => item.distance <= 1)
      .sort((a, b) => a.distance - b.distance)[0]?.plane;
    this.drawing = null;
    this.drawingPlaneId = null;
    this.pressedPlane = null;
    this.pointerStart = hit ? { x: hit.x, y: hit.y } : { x, y };
    this.drawingOffset = hit ? { x: hit.x - x, y: hit.y - y } : { x: 0, y: 0 };
    if (hit) {
      this.selectPlane(hit.id);
      if (!locked(hit)) this.pressedPlane = hit;
      else message(hit.callsign + ' is on an automatic sequence and cannot be re-routed.');
      return;
    }
    this.panFrom = { x: pointer.x, y: pointer.y, sx: this.cameras.main.scrollX, sy: this.cameras.main.scrollY };
    // A route gesture must begin on an aircraft. Starting on empty terrain
    // must never create a path from an unrelated map point to the selected plane.
  }
  pointerMove(pointer: Phaser.Input.Pointer) {
    if (this.input.pointer1.isDown && this.input.pointer2.isDown) {
      const distance = Phaser.Math.Distance.Between(this.input.pointer1.x, this.input.pointer1.y, this.input.pointer2.x, this.input.pointer2.y);
      const midpoint = {
        x: (this.input.pointer1.x + this.input.pointer2.x) / 2,
        y: (this.input.pointer1.y + this.input.pointer2.y) / 2
      };
      if (this.pinchDistance > 0) {
        const zoom = Phaser.Math.Clamp(this.pinchZoom * distance / this.pinchDistance, 1, 2.4);
        this.cameras.main.setZoom(zoom);
        if (this.pinchStartMidpoint && this.pinchStartScroll) {
          const dx = midpoint.x - this.pinchStartMidpoint.x;
          const dy = midpoint.y - this.pinchStartMidpoint.y;
          this.cameras.main.setScroll(
            this.pinchStartScroll.x - dx / zoom,
            this.pinchStartScroll.y - dy / zoom
          );
        }
      }
      this.drawing = null; this.drawingPlaneId = null; this.pressedPlane = null; this.drawingOffset = { x: 0, y: 0 }; return;
    }
    if (!pointer.isDown) return;
    if (this.panFrom && !this.pressedPlane && !this.drawing) {
      const cam = this.cameras.main;
      cam.setScroll(this.panFrom.sx - (pointer.x - this.panFrom.x) / cam.zoom, this.panFrom.sy - (pointer.y - this.panFrom.y) / cam.zoom);
      return;
    }
    const world = this.worldPoint(pointer);
    const x = Phaser.Math.Clamp(world.x + this.drawingOffset.x, 20, W - 20);
    const y = Phaser.Math.Clamp(world.y + this.drawingOffset.y, 20, H - 20);
    if (this.pressedPlane && this.pointerStart &&
        pointer.getDistance() > 8 &&
        Math.hypot(x - this.pointerStart.x, y - this.pointerStart.y) > 12) {
      const p = this.pressedPlane;
      this.drawing = [{ x: p.x, y: p.y }];
      this.drawingPlaneId = p.id;
      this.pressedPlane = null;
    }
    if (!this.drawing) return;
    const last = this.drawing[this.drawing.length - 1];
    // Interpolate every pointer movement so fast finger swipes do not create
    // long straight gaps or let the aircraft invent a shortcut between samples.
    const distance = Math.hypot(x - last.x, y - last.y);
    const spacing = 3;
    if (distance >= spacing) {
      const steps = Math.ceil(distance / spacing);
      for (let i = 1; i <= steps; i++) {
        this.drawing.push({ x: last.x + (x - last.x) * i / steps, y: last.y + (y - last.y) * i / steps });
      }
    }
    this.draw();
  }
  pointerUp(pointer: Phaser.Input.Pointer) {
    this.panFrom = null;
    if (this.pinchDistance > 0) {
      this.pinchDistance = 0; this.pinchStartMidpoint = null; this.pinchStartScroll = null;
      this.drawing = null; this.pressedPlane = null; return;
    }
    const pressed = this.pressedPlane;
    this.pressedPlane = null;
    this.pointerStart = null;
    if (!this.drawing) {
      if (pressed) this.selectPlane(pressed.id);
      this.drawingPlaneId = null;
      return;
    }
    const routePlaneId = this.drawingPlaneId;
    const p = planes.find(plane => plane.id === routePlaneId);
    const route = this.drawing;
    const offset = this.drawingOffset;
    this.drawing = null;
    this.drawingPlaneId = null;
    this.drawingOffset = { x: 0, y: 0 };
    if (!p) return;
    const worldEnd = this.worldPoint(pointer);
    const end = { x: Phaser.Math.Clamp(worldEnd.x + offset.x, 20, W - 20), y: Phaser.Math.Clamp(worldEnd.y + offset.y, 20, H - 20) };
    if (Math.hypot(end.x - route[route.length - 1].x, end.y - route[route.length - 1].y) > 1.5) route.push(end);
    if (route.length < 2 || Math.hypot(end.x - p.x, end.y - p.y) < 12) { this.draw(); return; }
    leaveSequence(p);
    if (p.type === 'HELI') {
      const i = pads.findIndex((h, n) => Math.hypot(end.x - h.x, end.y - h.y) < 40 && padFree(n, p));
      p.pad = i < 0 ? undefined : i;
      setPlaneRoute(p, i < 0 ? route.slice(1) : [...route.slice(1), pads[i]!]);
      p.status = i < 0 ? 'VECTORED · CONTINUE' : 'TO HELIPAD'; p.speed = .72;
      message(p.callsign + (i < 0 ? ' vectored. End the path on a free helipad to land.' : ' cleared to helipad H' + (i + 1) + '.'));
      updateHud(true); this.draw(); return;
    }
    const reachesRunway = this.isRunway(end);
    if (p.kind === 'DEPARTURE' && this.isRunway(end) && arrivalOnFinal(p.id)) {
      setPlaneRoute(p, [{ x: 320, y: 360 }, { x: 345, y: 360 }]);
      p.status = 'TAXIING TO HOLD'; p.speed = .48;
      message(p.callsign + ' instructed to hold short. Arrival on final — runway entry blocked.');
      updateHud(true); this.draw(); return;
    }
    if (p.kind !== 'ARRIVAL' && this.isRunway(end) && runwayOwner && runwayOwner !== p.id) {
      message('Runway occupied by ' + runwayOwner + '. Hold position and wait for clearance.');
      this.draw(); return;
    }
    // A fresh hand-drawn path is a complete replacement, never an extension of the old route.
    if (runwayOwner === p.id && !reachesRunway) runwayOwner = null;
    let path = route.slice(1);
    if (reachesRunway && p.kind === 'ARRIVAL') {
      const entry = path.findIndex(pt => this.isRunway(pt));
      const before = path[Math.max(0, entry - 1)] ?? p;
      const fromWest = before.x < runway.x + runway.w / 2;
      p.noCapture = false; sequence(p, fromWest, path.slice(0, entry)); updateHud(true); this.draw(); return;
    }
    setPlaneRoute(p, path);
    p.noCapture = !reachesRunway; p.landingLights = reachesRunway && p.kind === 'ARRIVAL';
    if (reachesRunway) {
      runwayOwner = p.id;
      p.status = p.kind === 'ARRIVAL' ? 'CLEARED TO LAND' : 'TAXI TO RUNWAY';
      if (p.kind === 'ARRIVAL') radioCallout(p.callsign + ', cleared to land.');
      if (p.kind === 'ARRIVAL') p.speed = Math.min(p.speed, .72); else p.speed = Math.min(p.speed, .9);
    } else {
      // A manually drawn route is authoritative: do not hand control back to
      // the automatic arrival racetrack when this vector reaches its endpoint.
      p.status = p.kind === 'ARRIVAL' ? 'VECTORED · CONTINUE' : 'VECTORED · GROUND';
      p.speed = p.kind === 'ARRIVAL' ? .72 : .48;
    }
    message(p.callsign + ' new path accepted. Previous route discarded; following the new vector only.');
    updateHud(true); this.draw();
  }
  isRunway(p: Point) { return p.x >= runway.x && p.x <= runway.x + runway.w && p.y >= runway.y - 9 && p.y <= runway.y + runway.h + 9; }
  update(time: number, delta: number) {
    if (paused || gameOver) return;
    this.lastSpawn += delta * fast;
    if (this.lastSpawn > Math.max(9000, 19000 - (level() - 1) * 2000) && planes.filter(p => p.status !== 'PARKED').length < 7) { addPlane(Math.random() < .72 ? 'ARRIVAL' : 'DEPARTURE'); this.lastSpawn = 0; }
    const dt = Math.min(delta / 16.67, 2) * fast;
    // Now and then an arrival declares low fuel and needs priority.
    fuelTimer += delta * fast;
    if (isStorm()) for (const k of cells) { k.x += k.v * dt; if (k.x > W + k.r) { k.x = -k.r; k.y = 80 + Math.random() * 460; } }
    if (fuelTimer > 45000) {
      const low = planes.find(q => q.kind === 'ARRIVAL' && !q.landed && q.fuel === undefined);
      if (low) { fuelTimer = 0; low.fuel = 90; message('MAYDAY ' + low.callsign + ': low fuel. Land within 90 seconds.'); }
    }
    for (const p of [...planes]) {
      // Keep the aircraft at its route-drawing anchor until the controller lifts
      // their finger; this prevents the path origin drifting during a long swipe.
      if (this.drawingPlaneId === p.id) continue;
      // Automatic final capture: an arrival aligned with the runway, on the correct
      // heading and within 250 map units gets landing lights and a straight-in approach.
      if (p.fuel !== undefined) {
        if (p.landed) { p.fuel = undefined; score += 200; message(p.callsign + ' down safely. Priority bonus +200.'); }
        else if ((p.fuel -= delta * fast / 1000) <= 0) {
          p.fuel = undefined; score = Math.max(0, score - 150); streak = 0;
          message(p.callsign + ' diverted, out of holding fuel. −150 points.');
          this.time.delayedCall(0, () => { const i = planes.indexOf(p); if (i < 0 || p.landed) return; leaveSequence(p); planes.splice(i, 1); if (selectedId === p.id) selectedId = null; updateHud(true); });
        }
      }
      if (isStorm() && p.kind === 'ARRIVAL' && !p.landed) {
        const cell = cells.find(k => Math.hypot(p.x - k.x, p.y - k.y) < k.r);
        if (cell) { p.x += cell.v * dt; p.y += Math.sin(this.time.now / 130) * .7 * dt; }
        if (cell && !p.rough) { score = Math.max(0, score - 25); streak = 0; message(p.callsign + ' in severe turbulence! Steer clear of storm cells. −25'); }
        p.rough = !!cell;
      }
      if (p.status === 'VERTICAL LANDING') {
        p.altitude = Math.max(0, p.altitude - 4 * dt);
        if (!p.altitude) {
          p.status = 'AT HELIPAD'; p.speed = 0; award(150);
          message(p.callsign + ' landed on helipad H' + ((p.pad ?? 0) + 1) + '. Select it and use AUTO ROUTE for departure.');
          updateHud(true);
        }
        continue;
      }
      if (p.status === 'VERTICAL TAKEOFF') {
        p.altitude = Math.min(900, p.altitude + 5 * dt);
        if (p.altitude >= 900) {
          p.status = 'DEPARTED'; award(100);
          message(p.callsign + ' lifted off from helipad H' + ((p.pad ?? 0) + 1) + '. Helicopter departure complete.');
          this.time.delayedCall(2500, () => {
            const i = planes.indexOf(p); if (i < 0) return;
            planes.splice(i, 1); if (selectedId === p.id) selectedId = null; updateHud(true); this.draw();
          });
          updateHud(true);
        }
        continue;
      }
      if (p.kind === 'ARRIVAL' && !p.landed && p.type !== 'HELI') {
        const centreY = runway.y + runway.h / 2;
        const fromWest = p.x < runway.x + runway.w / 2;
        const thresholdX = fromWest ? runway.x + 45 : runway.x + runway.w - 45;
        const direction = fromWest ? 0 : 180;
        const headingError = Math.abs((((p.heading - direction) + 540) % 360) - 180);
        const alongTrack = fromWest ? thresholdX - p.x : p.x - thresholdX;
        // Lock-on gate: reaching it starts a straight-in approach, held until the controller re-routes.
        const gate = approachFix(fromWest), atGate = Math.hypot(p.x - gate.x, p.y - gate.y) <= 36;
        if (!atGate) p.noCapture = false;
        if (atGate && headingError <= 100 && !p.noCapture && !p.hold && p.status !== 'CLEARED TO LAND' && p.status !== 'SEQUENCED') { sequence(p, fromWest); updateHud(true); }
        if (p.status === 'CLEARED TO LAND' && alongTrack < 320 && p.speed > .4) p.speed = Math.max(.4, p.speed - .006 * dt);
      }
      if (p.kind === 'ARRIVAL' && !p.landed && p.status !== 'CLEARED TO LAND') {
        // Sequenced traffic is stacked 1000 ft apart; others fly the level you assign.
        const want = p.status === 'SEQUENCED' ? 1000 + seqOf(p) * 1000 : p.level ?? p.altitude;
        p.altitude += Phaser.Math.Clamp(want - p.altitude, -8 * dt, 8 * dt);
      }
      if (p.hold) {
        const h = p.hold; h.a += Math.max(.1, p.speed) * p.speedMultiplier * pace[p.type]! * dt * .52 / 30;
        p.x = h.x + Math.cos(h.a) * 30; p.y = h.y + Math.sin(h.a) * 30; p.heading = (h.a * 180 / Math.PI + 450) % 360;
        continue;
      }
      if (!p.route.length) {
        if (p.kind === 'ARRIVAL' && !p.landed && (p.status === 'INBOUND · HOLDING' || p.status === 'INBOUND · CONTINUE' || p.status === 'VECTORED · CONTINUE')) {
          const step = Math.max(0.10, p.speed) * p.speedMultiplier * pace[p.type]! * dt * 0.52;
          const heading = p.heading * Math.PI / 180;
          p.x += Math.cos(heading) * step;
          p.y += Math.sin(heading) * step;
          if (p.x < -30 || p.x > W + 30 || p.y < -30 || p.y > H + 30) {
            planes.splice(planes.indexOf(p), 1);
            if (selectedId === p.id) selectedId = null;
            if (runwayOwner === p.id) runwayOwner = null;
            score = Math.max(0, score - 50); streak = 0;
            message(p.callsign + ' left your airspace without landing. −50 points.');
          }
        }
        continue;
      }
      const target = p.route[0], dx = target.x - p.x, dy = target.y - p.y, d = Math.hypot(dx, dy);
      const targetHeading = Math.atan2(dy, dx);
      const currentHeading = p.heading * Math.PI / 180;
      // Animate the nose turning, but steer the position directly toward the waypoint.
      // This prevents slow turns from causing an aircraft to orbit or miss its route.
      const turnedHeading = Phaser.Math.Angle.RotateTo(currentHeading, targetHeading, 0.075 * dt);
      p.heading = (turnedHeading * 180 / Math.PI + 360) % 360;
      // Reduced movement scale gives aircraft a steadier, more believable pace on the map.
      const step = Math.max(0.10, p.speed) * p.speedMultiplier * pace[p.type]! * dt * 0.52;
      if (p.landed && p.speed > .85) p.speed = Math.max(.85, p.speed - .003 * dt);
      // Simplified 3-degree-style descent profile for cleared arrivals.
      if (p.kind === 'ARRIVAL' && !p.landed && p.status === 'CLEARED TO LAND') {
        const thresholdDistance = Math.hypot(p.x - (runway.x + 45), p.y - (runway.y + runway.h / 2));
        const targetAltitude = Math.min(8500, Math.max(0, thresholdDistance * 10));
        p.altitude += (targetAltitude - p.altitude) * Math.min(0.035 * dt, 1);
      }
      if (d <= Math.max(step + 0.35, 0.8)) {
        p.x = target.x; p.y = target.y; p.route.shift();
        // Keep the runway occupied until the landed aircraft reaches the first taxiway exit.
        if (p.landed && p.status === 'LANDED · TAXIING' && target.y === 330 && runwayOwner === p.id) {
          runwayOwner = null;
          message(p.callsign + ' has vacated the runway.');
        }
        if (!p.route.length) this.completeLeg(p);
      } else {
        // Guaranteed waypoint convergence; heading animation remains independent and smooth.
        p.x += (dx / d) * step;
        p.y += (dy / d) * step;
      }
    }
    runSequence();
    this.dispatchDepartureWhenClear();
    // Proximity warning: collision ends the session; close separation breaks the streak.
    let collisionPair: [Plane, Plane] | null = null, nearestPair: [Plane, Plane] | null = null, nearestDistance = Infinity;
    const movingTraffic = planes.filter(p => p.status !== 'PARKED');
    for (let i = 0; i < movingTraffic.length; i++) for (let j = i + 1; j < movingTraffic.length; j++) {
      // Ground aircraft are separated by sequencing; only airborne pairs can collide.
      if (onGround(movingTraffic[i]) || onGround(movingTraffic[j])) continue;
      if (Math.abs(movingTraffic[i].altitude - movingTraffic[j].altitude) >= 900) continue;
      const d = Math.hypot(movingTraffic[i].x - movingTraffic[j].x, movingTraffic[i].y - movingTraffic[j].y);
      if (d < 17 && !collisionPair) collisionPair = [movingTraffic[i], movingTraffic[j]];
      if (d < nearestDistance) { nearestDistance = d; nearestPair = [movingTraffic[i], movingTraffic[j]]; }
    }
    conflictPair = nearestPair && nearestDistance < 34 ? [nearestPair[0].id, nearestPair[1].id] : null;
    if (collisionPair) {
      gameOver = true; streak = 0; showIncident(collisionPair[0], collisionPair[1]);
      message('COLLISION DETECTED — ' + collisionPair[0].callsign + ' / ' + collisionPair[1].callsign + '. Simulation stopped.');
    } else if (conflictPair && nearestPair) {
      streak = 0;
      message('⚠ LOSS OF SEPARATION — ' + nearestPair[0].callsign + ' / ' + nearestPair[1].callsign + ' · ' + Math.round(nearestDistance) + ' m. Select an aircraft and redirect.');
    }
    updateHud(); this.draw();
  }
  dispatchDepartureWhenClear() {
    // Keep departures at the holding point until the arriving aircraft has landed
    // and vacated the active runway.
    if (runwayOwner || arrivalOnFinal() || queue.length) return;
    if (planes.some(p => p.landed && p.type !== 'HELI' && p.status !== 'PARKED')) return;
    const departure = planes.find(p => p.kind === 'DEPARTURE' && p.status === 'AT STAND');
    if (!departure) return;
    const gate = standX(departure.stand ?? 0), y = runway.y + runway.h / 2;
    runwayOwner = departure.id; departure.stand = undefined;
    departure.status = 'TAXI TO RUNWAY'; departure.speed = .9;
    setPlaneRoute(departure, [{ x: gate, y: 380 }, { x: 315, y: 380 }, { x: 350, y: 360 }, { x: 430, y: 360 }, { x: 430, y }]);
    message(departure.callsign + ' runway clear. Taxiing for departure.');
    updateHud(true);
  }
  completeLeg(p: Plane) {
    if (p.status === 'SEQUENCED') { orbit(p); return; } // waits at the approach fix until it is Seq 1
    if (p.status === 'TO HELIPAD') {
      p.landed = true; p.status = 'VERTICAL LANDING'; p.altitude = 800; p.color = 0x42df79;
      message(p.callsign + ' over the pad. Descending vertically.'); updateHud(true); return;
    }
    if (p.status === 'VECTORED · CONTINUE') {
      p.status = 'INBOUND · CONTINUE'; p.route = []; p.speed = .72;
      message(p.callsign + ' reached the end of your vector and is continuing straight on the last heading.');
      updateHud(true);
    } else if (p.status === 'VECTORED · GROUND') {
      p.status = 'HOLDING SHORT'; p.speed = 0; p.route = [];
      message(p.callsign + ' reached the taxi vector endpoint. Awaiting runway availability.');
      updateHud(true);
    } else if (p.kind === 'ARRIVAL' && !p.landed && p.status === 'CLEARED TO LAND') {
      p.landed = true; p.landingLights = false; p.color = 0x42df79; p.status = 'LANDED · TAXIING'; p.speed = 1.3; p.altitude = 0;
      const y = runway.y + runway.h / 2, eastbound = p.x < runway.x + runway.w / 2;
      p.stand = freeStand();
      const gate = p.stand === undefined ? 315 : standX(p.stand);
      // Roll to the far end, leave the runway and return on the parallel taxiway.
      const exit = eastbound ? 865 : 430;
      setPlaneRoute(p, [{ x: exit, y }, { x: exit, y: 330 }, { x: 430, y: 330 }, { x: 430, y: 360 },
        { x: 350, y: 360 }, { x: 315, y: 380 }, { x: gate, y: 380 }, { x: gate, y: 400 }]);
      award(150); message(p.callsign + ' touched down. Rolling out, then taxiing to the gate.');
    } else if (p.kind === 'ARRIVAL' && !p.landed && (p.status === 'INBOUND · HOLDING' || p.status === 'INBOUND')) {
      p.status = 'INBOUND · CONTINUE'; p.speed = .72; p.route = [];
      message(p.callsign + ' continuing straight on present heading.');
    } else if (p.kind === 'ARRIVAL' && p.landed) {
      p.status = 'PARKED'; p.speed = 0; p.route = [];
      message(p.callsign + ' parked at its assigned terminal stand. Arrival complete.');
      this.time.delayedCall(6000, () => {
        const i = planes.indexOf(p); if (i < 0) return;
        planes.splice(i, 1); if (selectedId === p.id) selectedId = null; updateHud(true); this.draw();
      });
    } else if (p.status === 'TAXI TO RUNWAY') {
      p.status = 'TAKEOFF ROLL'; p.speed = 3.0;
      setPlaneRoute(p, [{ x: runway.x + runway.w - 20, y: runway.y + runway.h / 2 }]);
      message(p.callsign + ' lined up and cleared for takeoff.');
    } else if (p.status === 'TAXIING TO HOLD') {
      p.status = 'HOLDING SHORT'; p.speed = 0;
      message(p.callsign + ' reached its vector endpoint and is holding. Draw a new path when ready.');
    } else {
      runwayOwner = null; award(100); message(p.callsign + ' departed safely. Airspace clear.');
      planes.splice(planes.indexOf(p), 1); if (selectedId === p.id) selectedId = null;
    }
    updateHud(true);
  }
  draw() {
    const g = this.graphics; g.clear();
    // Runway and markings
    g.fillStyle(0x788483, 1); g.fillRoundedRect(runway.x - 9, runway.y - 9, runway.w + 18, runway.h + 18, 8);
    g.fillStyle(0x303a42, 1); g.fillRoundedRect(runway.x, runway.y, runway.w, runway.h, 4);
    g.lineStyle(2, 0xf1edda, .8); g.lineBetween(runway.x + 20, runway.y + 36, runway.x + runway.w - 20, runway.y + 36);
    for (let i = 0; i < 10; i++) { g.fillStyle(0xf4f1dc, .9); g.fillRect(runway.x + 72 + i * 38, runway.y + 8, 20, 4); g.fillRect(runway.x + 72 + i * 38, runway.y + 60, 20, 4); }
    g.fillStyle(0xf4f1dc, 1); g.fillRect(runway.x + 10, runway.y + 12, 5, 48); g.fillRect(runway.x + runway.w - 15, runway.y + 12, 5, 48);
    for (let i = 0; i < 6; i++) { g.fillRect(runway.x + 18 + i * 5, runway.y + 7, 2, 12); g.fillRect(runway.x + 18 + i * 5, runway.y + 53, 2, 12); }
    g.fillStyle(0xf4f1dc, .95); g.fillRect(runway.x + 28, runway.y + 33, 26, 7); g.fillRect(runway.x + runway.w - 54, runway.y + 33, 26, 7);
    // Apron, service roads, hangars and terminal apron stands.
    g.fillStyle(0x53665e, .85); g.fillRoundedRect(650, 390, 270, 150, 10);
    g.fillStyle(0x87968b, .9); g.fillRoundedRect(690, 410, 92, 58, 5); g.fillStyle(0x263e46, 1); g.fillRect(699, 418, 74, 42);
    g.fillStyle(0x87968b, .9); g.fillRoundedRect(800, 410, 92, 58, 5); g.fillStyle(0x263e46, 1); g.fillRect(809, 418, 74, 42);
    g.lineStyle(2, 0xe0d9b4, .45); for (let i = 0; i < 4; i++) g.lineBetween(665 + i * 60, 480, 665 + i * 60, 525);
    g.fillStyle(0x65746d, .9); g.fillRoundedRect(55, 350, 300, 215, 10);
    g.lineStyle(1, 0xd4d6bb, .35); for (let i = 0; i < 5; i++) g.lineBetween(82 + i * 52, 390, 82 + i * 52, 545);
    g.fillStyle(0x9caa9f, 1); g.fillRoundedRect(70, 405, 250, 105, 8);
    g.fillStyle(0x31464b, 1); g.fillRoundedRect(78, 413, 234, 89, 5);
    for (let i = 0; i < 4; i++) { g.fillStyle(0x8db3b0, .65); g.fillRect(90 + i * 52, 424, 34, 24); g.lineStyle(1, 0xc1b88d, .7); g.lineBetween(110 + i * 52, 360, 110 + i * 52, 400); }
    const taxiLinks = [[430,330,865,330],[430,277,430,360],[640,277,640,330],[865,277,865,330],[430,360,350,360],[350,360,315,380],[315,380,110,380],[110,360,110,400],[162,360,162,400],[214,360,214,400],[266,360,266,400],[760,330,760,430],[680,390,850,390],[680,390,680,430]];
    for (const [w, c] of [[25, 0xc9ccc0], [19, 0x4a555c], [2, 0xf4cf3f]]) for (const [x1, y1, x2, y2] of taxiLinks) {
      g.lineStyle(w, c, 1); g.lineBetween(x1, y1, x2, y2); g.fillStyle(c, 1); g.fillCircle(x1, y1, w / 2); g.fillCircle(x2, y2, w / 2);
    }
    for (let x = 448; x < 860; x += 22) { g.fillStyle(0x4aa8ff, .9); g.fillCircle(x, 317, 1.8); g.fillCircle(x, 343, 1.8); }
    g.lineStyle(3, 0xf4cf3f, 1); for (const x of [430, 640, 865]) { g.lineBetween(x - 11, 298, x + 11, 298); g.lineBetween(x - 11, 303, x + 11, 303); }
    // Control tower beside the apron.
    g.fillStyle(0x000000, .25); g.fillEllipse(386, 470, 36, 16); g.fillStyle(0xd9d4c4, 1); g.fillRect(372, 425, 14, 44);
    g.fillStyle(0x23475a, 1); g.fillRoundedRect(363, 409, 32, 18, 5); g.fillStyle(0x9fe7ed, .9); g.fillRect(367, 413, 24, 7);
    g.fillStyle(0xff4545, Math.floor(this.time.now / 600) % 2 ? 1 : .25); g.fillCircle(379, 405, 3);
    pads.forEach((h, i) => {
      g.fillStyle(0x39444a, 1); g.fillCircle(h.x, h.y, 27); g.lineStyle(3, 0xf4cf3f, 1); g.strokeCircle(h.x, h.y, 21);
      g.lineStyle(4, 0xffffff, 1); g.lineBetween(h.x - 7, h.y - 10, h.x - 7, h.y + 10); g.lineBetween(h.x + 7, h.y - 10, h.x + 7, h.y + 10); g.lineBetween(h.x - 7, h.y, h.x + 7, h.y);
      for (let n = 0; n < 8; n++) { g.fillStyle(0x5dff8a, Math.floor(this.time.now / 300) % 2 || planes.every(q => q.pad !== i) ? 1 : .3); g.fillCircle(h.x + Math.cos(n * Math.PI / 4) * 27, h.y + Math.sin(n * Math.PI / 4) * 27, 2.2); }
    });
    // Extended runway centreline and simplified final-approach guidance.
    g.lineStyle(2, 0x91c8bd, .48);
    for (let x = 185; x < runway.x - 10; x += 18) g.lineBetween(x, runway.y + runway.h / 2, x + 9, runway.y + runway.h / 2);
    g.lineStyle(1, 0x9ac9b5, .22); g.lineBetween(185, runway.y + 5, runway.x, runway.y + 5); g.lineBetween(185, runway.y + runway.h - 5, runway.x, runway.y + runway.h - 5);
    const flash = Math.floor(this.time.now / 110) % 9;
    for (let i = 0; i < 9; i++) { g.fillStyle(0xfff6c8, i === flash ? 1 : .35); g.fillCircle(190 + i * 22, runway.y + runway.h / 2, i === flash ? 5 : 2.5); }
    g.fillStyle(0xf4f1dc, .95);
    for (const x of [runway.x + 58, runway.x + runway.w - 72]) for (let i = 0; i < 8; i++) if (i !== 3 && i !== 4) g.fillRect(x, runway.y + 7 + i * 8, 14, 4);
    for (const x of [runway.x + 120, runway.x + runway.w - 148]) { g.fillRect(x, runway.y + 16, 28, 8); g.fillRect(x, runway.y + 48, 28, 8); }
    for (let i = 0; i < 4; i++) { g.fillStyle(0x5dff8a, 1); g.fillCircle(runway.x - 4, runway.y + 10 + i * 17, 2.5); g.fillStyle(0xff4545, 1); g.fillCircle(runway.x + runway.w + 4, runway.y + 10 + i * 17, 2.5); }
    // Lock-on gates at each end of the approach.
    for (const west of [true, false]) {
      const f = approachFix(west);
      g.lineStyle(2, 0xffe28a, .55 + .3 * Math.sin(this.time.now / 300)); g.strokeCircle(f.x, f.y, 16); g.strokeCircle(f.x, f.y, 4);
    }
    // PAPI-style four-light visual aid beside the approach end.
    const arriving = planes.find(p => p.kind === 'ARRIVAL' && !p.landed && p.status === 'CLEARED TO LAND');
    const papiDiff = arriving ? arriving.altitude - Math.min(8500, Math.max(0, Math.hypot(arriving.x - (runway.x + 45), arriving.y - (runway.y + runway.h / 2)) * 18)) : 0;
    const whiteCount = !arriving ? 2 : papiDiff > 1200 ? 4 : papiDiff > 350 ? 3 : papiDiff < -1200 ? 0 : papiDiff < -350 ? 1 : 2;
    for (let i = 0; i < 4; i++) {
      g.fillStyle(i < whiteCount ? 0xfff2d2 : 0xff4545, 1);
      g.fillCircle(runway.x + 58, runway.y - 20 - i * 9, 3.5);
    }
    // Runway edge lights.
    for (let x = runway.x + 22; x < runway.x + runway.w - 10; x += 24) {
      g.fillStyle(0x9fe7ed, .85); g.fillCircle(x, runway.y - 4, 1.8); g.fillCircle(x, runway.y + runway.h + 4, 1.8);
    }
    // Collision marker remains visible beneath the incident overlay.
    if (incident) {
      g.lineStyle(4, 0xff3b3b, 1); g.strokeCircle(incident.x, incident.y, 30);
      g.lineStyle(3, 0xff3b3b, 1); g.lineBetween(incident.x - 20, incident.y - 20, incident.x + 20, incident.y + 20);
      g.lineBetween(incident.x + 20, incident.y - 20, incident.x - 20, incident.y + 20);
    }
    // Radar rings and route lines
    g.lineStyle(1, 0x75b8a5, .22); g.strokeCircle(505, 240, 125); g.strokeCircle(505, 240, 210);
    if (conflictPair) {
      const a = planes.find(p => p.id === conflictPair![0]), b = planes.find(p => p.id === conflictPair![1]);
      if (a && b) {
        g.lineStyle(2, 0xff4b45, .9); g.lineBetween(a.x, a.y, b.x, b.y);
        for (const p of [a, b]) { g.lineStyle(3, 0xff514a, .95); g.strokeCircle(p.x, p.y, 27); g.lineStyle(1, 0xff514a, .45); g.strokeCircle(p.x, p.y, 35); }
      }
    }
    for (const p of planes) {
      // Show only the part of the path still to be flown.
      if (p.route.length) {
        g.lineStyle(p.selected ? 4 : 2.5, 0xffffff, p.selected ? .95 : .7);
        let from = { x: p.x, y: p.y };
        for (const pt of p.route) { g.lineBetween(from.x, from.y, pt.x, pt.y); from = pt; }
      }
      if (p.selected) { g.lineStyle(2, 0xffe28a, .95); g.strokeCircle(p.x, p.y, 24); g.lineStyle(1, 0xffe28a, .5); g.strokeCircle(p.x, p.y, 32); }
      if (this.established(p)) {
        const t = this.time.now % 900, h = p.heading * Math.PI / 180, wx = -Math.sin(h) * 18, wy = Math.cos(h) * 18;
        if (t < 70 || (t > 150 && t < 220)) for (const k of [1, -1]) {
          const sx = p.x + wx * k - Math.cos(h) * 4, sy = p.y + wy * k - Math.sin(h) * 4;
          g.fillStyle(0xffffff, .3); g.fillCircle(sx, sy, 9); g.fillStyle(0xffffff, 1); g.fillCircle(sx, sy, 3.5);
        }
        if (t > 450 && t < 560) { g.fillStyle(0xff3030, .95); g.fillCircle(p.x, p.y, 7); }
      }
      const sh = p.heading * Math.PI / 180, off = p.status === 'VERTICAL LANDING' || p.status === 'VERTICAL TAKEOFF' || p.status === 'PARKED' || p.status === 'AT HELIPAD' ? 2 + p.altitude / 30 : 5 + Math.min(14, p.altitude / 600);
      g.fillStyle(0x000000, .22); g.fillTriangle(p.x + off + Math.cos(sh) * 18, p.y + off + Math.sin(sh) * 18, p.x + off - Math.sin(sh) * 17, p.y + off + Math.cos(sh) * 17, p.x + off + Math.sin(sh) * 17, p.y + off - Math.cos(sh) * 17);
      // Top-down aircraft silhouette: nose, swept wings, fuselage and tail, rotated to heading.
      const a = p.heading * Math.PI / 180, ca = Math.cos(a), sa = Math.sin(a);
      const shapes: Record<string, number[][]> = {
        A320: [[19,0],[8,-3],[2,-5],[-2,-18],[-6,-18],[-5,-4],[-13,-4],[-17,-9],[-19,-8],[-17,0],[-19,8],[-17,9],[-13,4],[-5,4],[-6,18],[-2,18],[2,5],[8,3]],
        A321: [[25,0],[14,-3],[3,-5],[-3,-20],[-7,-20],[-5,-4],[-18,-4],[-22,-10],[-24,-9],[-22,0],[-24,9],[-22,10],[-18,4],[-5,4],[-7,20],[-3,20],[3,5],[14,3]],
        FIGHTER: [[22,0],[6,-3],[-8,-14],[-12,-14],[-10,-4],[-13,-8],[-16,-8],[-14,0],[-16,8],[-13,8],[-10,4],[-12,14],[-8,14],[6,3]],
        HELI: [[12,0],[9,-6],[0,-7],[-7,-3],[-20,-2],[-20,-7],[-23,-7],[-23,7],[-20,7],[-20,2],[-7,3],[0,7],[9,6]]
      };
      const pts = shapes[p.type]!.map(([lx,ly]) => {
        const k = p.status === 'VERTICAL LANDING' ? 1 + p.altitude / 1600 : 1; // shrinks as it descends
        return new Phaser.Geom.Point(p.x + (lx! * ca - ly! * sa) * k, p.y + (lx! * sa + ly! * ca) * k);
      });
      g.fillStyle(0x07151d, .75); g.fillPoints(pts.map(pt => new Phaser.Geom.Point(pt.x + 1.5, pt.y + 1.5)), true);
      g.fillStyle(p.landed ? 0x42df79 : p.type === 'FIGHTER' ? 0x8a9478 : p.type === 'HELI' ? 0xe0a93b : 0xe8f0ec, 1); g.fillPoints(pts, true);
      g.lineStyle(1.5, p.color, 1); g.strokePoints(pts, true);
      if (p.type === 'HELI') {
        // Spinning main rotor.
        g.lineStyle(2, 0xffffff, .85);
        for (const k of [0, Math.PI / 2]) { const r = this.time.now / 60 + k, rx = Math.cos(r) * 19, ry = Math.sin(r) * 19; g.lineBetween(p.x - rx, p.y - ry, p.x + rx, p.y + ry); }
      }
      const stripeStart = new Phaser.Geom.Point(p.x - 7 * ca, p.y - 7 * sa);
      const stripeEnd = new Phaser.Geom.Point(p.x + 11 * ca, p.y + 11 * sa);
      if (p.type !== 'HELI') g.lineStyle(3, p.color, 1).lineBetween(stripeStart.x, stripeStart.y, stripeEnd.x, stripeEnd.y);
      if (p.landingLights && p.kind === 'ARRIVAL' && !p.landed) {
        const fx = Math.cos(a), fy = Math.sin(a), px = -fy, py = fx;
        g.lineStyle(3, 0xfff5c9, .95);
        g.lineBetween(p.x + fx * 13 + px * 3, p.y + fy * 13 + py * 3, p.x + fx * 52 + px * 10, p.y + fy * 52 + py * 10);
        g.lineBetween(p.x + fx * 13 - px * 3, p.y + fy * 13 - py * 3, p.x + fx * 52 - px * 10, p.y + fy * 52 - py * 10);
        g.fillStyle(0xfff5c9, .95); g.fillCircle(p.x + fx * 13 + px * 3, p.y + fy * 13 + py * 3, 2.5); g.fillCircle(p.x + fx * 13 - px * 3, p.y + fy * 13 - py * 3, 2.5);
      }
    }
    if (this.drawing) { g.lineStyle(3, 0xffe28a, .9); for (let i = 1; i < this.drawing.length; i++) g.lineBetween(this.drawing[i - 1].x, this.drawing[i - 1].y, this.drawing[i].x, this.drawing[i].y); }
    // Labels are recreated only when the map is redrawn.
    let used = 0;
    const label = (t: string, x: number, y: number, size = 12, color = '#d4dfd1') => {
      const text = this.labels[used] ??= this.add.text(0, 0, '', { fontFamily: 'Arial', letterSpacing: 1 }).setDepth(5);
      used++;
      text.setPosition(x, y).setFontSize(size).setColor(color).setText(t).setVisible(true);
    };
    label('FINAL APPROACH', 205, 213, 9, '#9bc6b8'); label('PAPI', 456, 168, 9, '#f3d7b6'); label('13', 395, 230, 14, '#f3efdb'); label('31', 862, 230, 14, '#f3efdb'); label('RWY 13 / 31', 560, 295, 12, '#e8e4cf'); label('TERMINAL', 145, 470, 13);
    for (const p of planes) {
      if (p.status === 'CLEARED TO LAND') {
        const west = p.x < runway.x + runway.w / 2, fix = approachFix(west);
        label('CLEARED TO LAND · ' + p.callsign, fix.x, fix.y - 28, 11, '#ffe28a');
      } else if (p.status === 'TAKEOFF ROLL') {
        label('CLEARED FOR TAKEOFF · ' + p.callsign, runway.x + runway.w / 2 - 105, runway.y + runway.h + 24, 11, '#8dffb2');
      } else if (p.status === 'VERTICAL TAKEOFF') {
        label('CLEARED FOR TAKEOFF · ' + p.callsign, pads[p.pad ?? 0].x - 78, pads[p.pad ?? 0].y - 38, 11, '#8dffb2');
      }
    }
    label('APRON / STANDS', 95, 535, 10, '#9db7ac'); label('APPROACH SECTOR', 55, 55, 11, '#7ea99c');
    label('KASHMIR VALLEY', 425, 48, 10, '#b0c4a2'); label('HANGARS', 765, 535, 9, '#c3d0c1');
    label('N', 940, 42, 13); label('SXR · CONTROL ZONE', 730, 555, 11, '#83a99c');
    this.night.clear();
    if (isNight()) {
      this.night.fillStyle(0x061233, .5); this.night.fillRect(-400, -300, W + 800, H + 600);
      for (const p of planes) if (p.status !== 'PARKED') {
        const a = p.heading * Math.PI / 180;
        this.night.fillStyle(0xfff3b0, .2); this.night.fillTriangle(p.x, p.y, p.x + Math.cos(a - .3) * 70, p.y + Math.sin(a - .3) * 70, p.x + Math.cos(a + .3) * 70, p.y + Math.sin(a + .3) * 70);
        this.night.fillStyle(0xffffff, .95); this.night.fillCircle(p.x, p.y, 2.5);
      }
      for (let x = runway.x + 10; x < runway.x + runway.w; x += 30) for (const y of [runway.y, runway.y + runway.h]) { this.night.fillStyle(0xffe9a0, 1); this.night.fillCircle(x, y, 2.5); }
    }
    if (isStorm()) {
      const n = this.night, t = this.time.now;
      n.fillStyle(0x1b2a44, .36); n.fillRect(-400, -300, W + 800, H + 600);
      for (const k of cells) {
        n.fillStyle(0x2b3550, .42); n.fillCircle(k.x, k.y, k.r);
        for (let i = 0; i < 6; i++) { n.fillStyle(0x9aa6bd, .2); n.fillCircle(k.x + Math.cos(i + t / 2500) * k.r * .65, k.y + Math.sin(i + t / 2500) * k.r * .5, k.r * .45); }
        n.lineStyle(2, 0xff9f43, .5 + .3 * Math.sin(t / 250)); n.strokeCircle(k.x, k.y, k.r);
      }
      n.lineStyle(1.2, 0xcfe4ff, .5);
      for (let i = 0; i < 140; i++) { const x = (i * 137 + t * .12) % (W + 40) - 20, y = (i * 89 + t * .55) % (H + 40) - 20; n.lineBetween(x, y, x - 4, y - 13); }
      if (t % 6500 < 90 || (t % 6500 > 180 && t % 6500 < 240)) { n.fillStyle(0xffffff, .45); n.fillRect(-400, -300, W + 800, H + 600); }
    }
    for (const p of planes) if (p.fuel !== undefined) { this.night.lineStyle(3, 0xff3b30, .5 + .5 * Math.sin(this.time.now / 150)); this.night.strokeCircle(p.x, p.y, 27); }
    for (const p of planes) label((p.fuel !== undefined ? '⚠ ' + Math.ceil(p.fuel) + 's ' : '') + p.callsign + (p.kind === 'ARRIVAL' && !p.landed ? ' ' + fl(p.altitude) : '') + seqTag(p), p.x + 17, p.y - 18, 11, p.selected ? '#ffe28a' : '#edf5e9');
    this.labels.slice(used).forEach(t => t.setVisible(false));
  }
}
const config: Phaser.Types.Core.GameConfig = {
  type: Phaser.AUTO, parent: 'game-container', width: W, height: H,
  backgroundColor: '#102b32', scale: { mode: Phaser.Scale.FIT, autoCenter: Phaser.Scale.CENTER_BOTH },
  render: { antialias: true }, scene: [TowerScene]
};
new Phaser.Game(config);
el('ff-btn').addEventListener('click', () => { fast = fast === 1 ? 2 : 1; el('ff-btn').classList.toggle('on', fast === 2); });
el('storm-btn').addEventListener('click', () => {
  forcedStorm = !forcedStorm; el('storm-btn').classList.toggle('on', forcedStorm);
  message(forcedStorm ? 'Storm warning! Keep arrivals out of the orange rings.' : 'Storm mode off.');
});
el('pause2').addEventListener('click', () => el('pause-btn').click());
el('quickbar').addEventListener('pointerdown', e => { const b = (e.target as HTMLElement).closest<HTMLElement>('[data-q]'); if (b) { e.preventDefault(); command(b.dataset.q!); } });
window.addEventListener('pointerdown', () => startAircraftAudio(), { once: true, passive: true });
el('zoom-in').addEventListener('click', () => sceneRef.zoomBy(0.15));
el('zoom-out').addEventListener('click', () => sceneRef.zoomBy(-0.15));
el('zoom-reset').addEventListener('click', () => sceneRef.resetZoom());
el('speed-slider').addEventListener('input', (event) => {
  const selected = selectedPlane(); if (!selected) return;
  selected.speedMultiplier = Number((event.currentTarget as HTMLInputElement).value);
  el('speed-value').textContent = selected.speedMultiplier.toFixed(1) + '×';
});
const gamePanel = document.querySelector<HTMLElement>('.game-panel')!;
const fullscreenButton = el('fullscreen-btn');
function syncFullscreenButton() {
  const active = document.fullscreenElement === gamePanel || gamePanel.classList.contains('immersive');
  fullscreenButton.textContent = active ? '↙ EXIT FULL SCREEN' : '⛶ FULL SCREEN';
  fullscreenButton.setAttribute('aria-label', active ? 'Exit full screen' : 'Enter full screen');
}
function refreshGameSurface() {
  // Recalculate Phaser's input/canvas bounds after fullscreen and orientation changes.
  requestAnimationFrame(() => {
    sceneRef.game.scale.refresh();
    sceneRef.game.scale.updateBounds();
    sceneRef.cameras.main.setBounds(0, 0, W, H);
    sceneRef.draw();
  });
}
async function requestLandscapeOrientation() {
  try {
    const orientation = screen.orientation as ScreenOrientation & { lock?: (value: string) => Promise<void> };
    if (orientation?.lock) await orientation.lock('landscape');
  } catch {
    // iOS Safari and some browsers only allow manual device rotation.
  }
}
async function toggleFullscreen() {
  if (document.fullscreenElement === gamePanel) {
    await document.exitFullscreen();
    gamePanel.classList.remove('immersive');
    try { screen.orientation?.unlock?.(); } catch {}
  } else if (gamePanel.classList.contains('immersive')) {
    gamePanel.classList.remove('immersive');
  } else if (gamePanel.requestFullscreen) {
    try {
      await gamePanel.requestFullscreen();
      await requestLandscapeOrientation();
    } catch {
      gamePanel.classList.add('immersive');
    }
  } else {
    gamePanel.classList.add('immersive');
  }
  syncFullscreenButton();
  refreshGameSurface();
}
fullscreenButton.addEventListener('click', () => { void toggleFullscreen(); });
document.addEventListener('fullscreenchange', () => { syncFullscreenButton(); refreshGameSurface(); });
window.addEventListener('resize', refreshGameSurface);
window.addEventListener('orientationchange', refreshGameSurface);
window.visualViewport?.addEventListener('resize', refreshGameSurface);
window.addEventListener('keydown', event => {
  if (event.key === 'Escape') { gamePanel.classList.remove('immersive'); syncFullscreenButton(); refreshGameSurface(); }
});
el('spawn-btn').addEventListener('click', () => addPlane(Math.random() < .65 ? 'ARRIVAL' : 'DEPARTURE'));
el('pause-btn').addEventListener('click', () => {
  paused = !paused; el('pause-btn').textContent = paused ? '▶ RESUME' : 'Ⅱ PAUSE';
  message(paused ? 'Simulation paused.' : 'Simulation resumed.');
});
function restartSimulation() {
  // Rebuild the traffic from a clean shift after a collision or manual reset.
  planes.splice(0, planes.length);
  selectedId = null; runwayOwner = null; queue = []; incident = null; conflictPair = null;
  score = 0; streak = 0; safe = 0; nextId = 1; paused = false; gameOver = false;
  el('pause-btn').textContent = 'Ⅱ PAUSE';
  el('tower-status').textContent = 'OPERATIONAL';
  const overlay = el('incident-overlay');
  overlay.classList.remove('visible'); overlay.setAttribute('aria-hidden', 'true');
  sceneRef.lastSpawn = 0;
  sceneRef.resetZoom();
  addPlane('ARRIVAL'); addPlane('ARRIVAL'); addPlane('DEPARTURE'); addPlane('ARRIVAL');
  message('Traffic reset. A fresh shift with four aircraft is now active.'); updateHud(true); sceneRef.draw();
}
el('restart-btn')?.addEventListener('click', restartSimulation);
el('incident-restart')?.addEventListener('click', restartSimulation);
setInterval(() => {
  const now = new Date(); el('clock').textContent = 'DAY 01 · ' + now.toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit' });
}, 1000);
