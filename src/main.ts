import Phaser from 'phaser';
import './style.css';

type Kind = 'ARRIVAL' | 'DEPARTURE';
type Point = { x: number; y: number };
type Plane = {
  id: string; callsign: string; kind: Kind; x: number; y: number;
  heading: number; speed: number; status: string; color: number;
  route: Point[]; landed?: boolean; selected?: boolean; altitude: number;
};
const W = 1000, H = 620;
const runway = { x: 390, y: 205, w: 500, h: 72 };
const planes: Plane[] = [];
const el = (id: string) => document.getElementById(id)!;
let score = 0, streak = 0, safe = 0, paused = false, gameOver = false;
let selectedId: string | null = null, nextId = 1, sceneRef: TowerScene, runwayOwner: string | null = null;
let lastHud = 0;

function message(text: string) { el('message').textContent = text; }
function selectedPlane() { return planes.find(p => p.id === selectedId); }
function updateHud(force = false) {
  const now = performance.now();
  if (!force && now - lastHud < 250) return;
  lastHud = now;
  el('score').textContent = String(score).padStart(4, '0');
  el('streak').textContent = String(streak);
  el('safe').textContent = String(safe);
  el('traffic-count').textContent = String(planes.length).padStart(2, '0') + ' ACTIVE';
  const list = el('traffic-list');
  list.innerHTML = planes.length ? planes.map(p =>
    '<button class="traffic-row ' + (p.id === selectedId ? 'active' : '') + '" data-id="' + p.id + '">' +
    '<span class="plane-mini">' + (p.kind === 'ARRIVAL' ? '↘' : '↗') + '</span><span><b>' +
    p.callsign + '</b><small>' + p.kind + ' · ' + p.status + '</small></span><i class="traffic-arrow">›</i></button>'
  ).join('') : '<div class="empty-selection">No active traffic. Inject an arrival or departure to begin.</div>';
  list.querySelectorAll<HTMLButtonElement>('[data-id]').forEach(b =>
    b.addEventListener('click', () => sceneRef.selectPlane(b.dataset.id!)));
  const p = selectedPlane();
  el('selection').innerHTML = p
    ? '<div class="flight-id"><strong>' + p.callsign + '</strong><span class="type-chip">' + p.kind + '</span></div>' +
      '<div class="detail-grid"><div><small>FLIGHT STATUS</small><b>' + p.status + '</b></div>' +
      '<div><small>GROUND SPEED</small><b>' + Math.round(p.speed * 18) + ' KT</b></div>' +
      '<div><small>HEADING</small><b>' + Math.round(p.heading).toString().padStart(3, '0') + '°</b></div>' +
      '<div><small>ALTITUDE</small><b>' + (p.kind === 'ARRIVAL' && !p.landed ? p.altitude + ' FT' : 'GROUND') + '</b></div></div>' +
      '<p class="selection-help">Touch and drag the aircraft to draw a new heading. While it is moving, draw a temporary vector to redirect it; finish the initial route on the runway.</p>' +
      '<button class="action-btn" id="auto-route">AUTO ROUTE TO RUNWAY</button>'
    : '<div class="empty-selection">Select an aircraft on the map or in the traffic list to issue instructions.</div>';
  document.getElementById('auto-route')?.addEventListener('click', () => sceneRef.autoRoute());
}

function addPlane(kind: Kind) {
  if (planes.length >= 10 || gameOver) { message('Traffic limit reached. Clear aircraft before adding more.'); return; }
  const id = 'AT' + String(nextId++).padStart(3, '0');
  const airline = ['AI', '6E', 'UK', 'IX', 'QP'];
  const callsign = airline[Math.floor(Math.random() * airline.length)] + String(100 + Math.floor(Math.random() * 899));
  const p: Plane = kind === 'ARRIVAL'
    ? { id, callsign, kind, x: Math.random() < .5 ? 65 : 935, y: Math.random() < .5 ? 75 : 545,
        heading: 0, speed: .72, status: 'INBOUND', color: 0x57d8ff, route: [], altitude: 8500 }
    : { id, callsign, kind, x: 150 + Math.random() * 130, y: 360, heading: 0,
        speed: 0, status: 'AT STAND', color: 0xffbd69, route: [], altitude: 0 };
  planes.push(p);
  updateHud(true); message(p.callsign + ' checking in. Select the aircraft and draw its route.');
}
class TowerScene extends Phaser.Scene {
  graphics!: Phaser.GameObjects.Graphics;
  drawing: Point[] | null = null;
  lastSpawn = 0;
  constructor() { super('tower'); }
  create() {
    sceneRef = this; this.graphics = this.add.graphics();
    this.input.on('pointerdown', (pointer: Phaser.Input.Pointer) => this.pointerDown(pointer));
    this.input.on('pointermove', (pointer: Phaser.Input.Pointer) => this.pointerMove(pointer));
    this.input.on('pointerup', (pointer: Phaser.Input.Pointer) => this.pointerUp(pointer));
    addPlane('ARRIVAL'); addPlane('ARRIVAL'); addPlane('DEPARTURE'); addPlane('ARRIVAL');
    this.scale.on('resize', () => this.draw());
    this.draw();
  }
  selectPlane(id: string) {
    selectedId = id; planes.forEach(p => p.selected = p.id === id);
    updateHud(true); this.draw();
  }
  autoRoute() {
    const p = selectedPlane(); if (!p) return;
    if (runwayOwner && runwayOwner !== p.id) { message('Runway occupied by ' + runwayOwner + '. Hold position and wait for clearance.'); return; }
    runwayOwner = p.id;
    if (p.kind === 'ARRIVAL') {
      p.route = [{ x: 520, y: 165 }, { x: runway.x + 45, y: runway.y + runway.h / 2 }];
      p.status = 'CLEARED TO LAND'; p.speed = 1.25;
    } else {
      p.route = [{ x: 320, y: 360 }, { x: 430, y: 360 }, { x: 430, y: 300 }, { x: runway.x + 35, y: runway.y + runway.h / 2 }];
      p.status = 'TAXI TO RUNWAY'; p.speed = .9;
    }
    message(p.callsign + ' acknowledged. Route assigned. Maintain separation.'); updateHud(true); this.draw();
  }
  pressedPlane: Plane | null = null;
  pointerStart: Point | null = null;
  pointerDown(pointer: Phaser.Input.Pointer) {
    const x = pointer.worldX, y = pointer.worldY;
    const hit = [...planes].reverse().find(p => Math.hypot(p.x - x, p.y - y) < 27);
    this.drawing = null;
    this.pressedPlane = null;
    this.pointerStart = { x, y };
    if (hit) {
      this.selectPlane(hit.id);
      this.pressedPlane = hit;
      return;
    }
    const p = selectedPlane();
    if (p && x > 15 && x < W - 15 && y > 15 && y < H - 15) {
      this.drawing = [{ x: p.x, y: p.y }];
    }
  }
  pointerMove(pointer: Phaser.Input.Pointer) {
    if (!pointer.isDown) return;
    const x = Phaser.Math.Clamp(pointer.worldX, 20, W - 20);
    const y = Phaser.Math.Clamp(pointer.worldY, 20, H - 20);
    if (this.pressedPlane && this.pointerStart &&
        Math.hypot(x - this.pointerStart.x, y - this.pointerStart.y) > 10) {
      const p = this.pressedPlane;
      this.drawing = [{ x: p.x, y: p.y }];
      this.pressedPlane = null;
    }
    if (!this.drawing) return;
    const last = this.drawing[this.drawing.length - 1];
    if (Math.hypot(x - last.x, y - last.y) > 7) this.drawing.push({ x, y });
    this.draw();
  }
  pointerUp(pointer: Phaser.Input.Pointer) {
    const pressed = this.pressedPlane;
    this.pressedPlane = null;
    this.pointerStart = null;
    if (!this.drawing) {
      if (pressed) this.selectPlane(pressed.id);
      return;
    }
    const p = selectedPlane(), route = this.drawing;
    this.drawing = null;
    if (!p) return;
    const end = { x: Phaser.Math.Clamp(pointer.worldX, 20, W - 20), y: Phaser.Math.Clamp(pointer.worldY, 20, H - 20) };
    if (Math.hypot(end.x - route[route.length - 1].x, end.y - route[route.length - 1].y) > 5) route.push(end);
    if (route.length < 2) { this.draw(); return; }
    const isReroute = p.route.length > 0;
    if (!isReroute && !this.isRunway(end)) {
      message(p.kind === 'ARRIVAL'
        ? 'Arrival route must finish on the runway. Drag the aircraft to the runway.'
        : 'Departure route must finish on the runway. Draw a taxi route ending on the runway.');
      this.draw(); return;
    }
    if (this.isRunway(end) && runwayOwner && runwayOwner !== p.id) {
      message('Runway occupied by ' + runwayOwner + '. Hold position and wait for clearance.');
      this.draw(); return;
    }
    const remainingRoute = isReroute ? p.route.slice() : [];
    p.route = [...route.slice(1), ...remainingRoute];
    if (this.isRunway(end)) {
      runwayOwner = p.id;
      p.status = p.kind === 'ARRIVAL' ? 'CLEARED TO LAND' : 'TAXI TO RUNWAY';
    } else {
      p.status = 'VECTORING';
    }
    p.speed = p.kind === 'ARRIVAL' ? 1.2 : .9;
    message(isReroute
      ? p.callsign + ' new heading and route acknowledged. Previous clearance retained beyond the new vector.'
      : p.callsign + ' route received. Monitor separation and runway occupancy.');
    updateHud(true); this.draw();
  }
  isRunway(p: Point) { return p.x >= runway.x && p.x <= runway.x + runway.w && p.y >= runway.y - 9 && p.y <= runway.y + runway.h + 9; }
  update(time: number, delta: number) {
    if (paused || gameOver) return;
    if (time - this.lastSpawn > 19000 && planes.length < 7) { addPlane(Math.random() < .72 ? 'ARRIVAL' : 'DEPARTURE'); this.lastSpawn = time; }
    const dt = Math.min(delta / 16.67, 2);
    for (const p of [...planes]) {
      if (!p.route.length) continue;
      const target = p.route[0], dx = target.x - p.x, dy = target.y - p.y, d = Math.hypot(dx, dy);
      p.heading = (Math.atan2(dy, dx) * 180 / Math.PI + 360) % 360;
      const step = p.speed * dt;
      if (d <= step + 3) {
        p.x = target.x; p.y = target.y; p.route.shift();
        if (!p.route.length) this.completeLeg(p);
      } else { p.x += dx / d * step; p.y += dy / d * step; }
    }
    // Proximity warning: collision ends the session; close separation breaks the streak.
    let collision = false, warning = false;
    for (let i = 0; i < planes.length; i++) for (let j = i + 1; j < planes.length; j++) {
      const d = Math.hypot(planes[i].x - planes[j].x, planes[i].y - planes[j].y);
      if (d < 17) collision = true; else if (d < 34) warning = true;
    }
    if (collision) { gameOver = true; streak = 0; message('✖ AIRCRAFT CONFLICT. Simulation over — restart to try again.'); el('tower-status').textContent = 'INCIDENT'; }
    else if (warning) { streak = 0; message('⚠ LOSS OF SEPARATION WARNING — redirect traffic immediately.'); }
    updateHud(); this.draw();
  }
  completeLeg(p: Plane) {
    if (p.kind === 'ARRIVAL' && !p.landed) {
      p.landed = true; runwayOwner = null; p.status = 'LANDED · TAXIING'; p.speed = .7;
      p.route = [{ x: 430, y: 360 }, { x: 260, y: 360 }, { x: 220, y: 425 }];
      score += 150; safe++; streak++; message(p.callsign + ' landed safely. Taxiing to stand.');
    } else if (p.kind === 'ARRIVAL' && p.landed) {
      message(p.callsign + ' parked at terminal. Arrival complete.');
      planes.splice(planes.indexOf(p), 1); if (selectedId === p.id) selectedId = null;
    } else if (p.status === 'TAXI TO RUNWAY') {
      p.status = 'TAKEOFF ROLL'; p.speed = 3.0;
      p.route = [{ x: runway.x + runway.w - 20, y: runway.y + runway.h / 2 }];
      message(p.callsign + ' lined up and cleared for takeoff.');
    } else {
      runwayOwner = null; score += 100; safe++; streak++; message(p.callsign + ' departed safely. Airspace clear.');
      planes.splice(planes.indexOf(p), 1); if (selectedId === p.id) selectedId = null;
    }
    updateHud(true);
  }
  draw() {
    const g = this.graphics; g.clear();
    g.fillStyle(0x102b32, 1); g.fillRect(0, 0, W, H);
    g.fillStyle(0x173a3c, .9); g.fillRoundedRect(25, 20, 950, 580, 22);
    // Runway and markings
    g.fillStyle(0x788483, 1); g.fillRoundedRect(runway.x - 9, runway.y - 9, runway.w + 18, runway.h + 18, 8);
    g.fillStyle(0x303a42, 1); g.fillRoundedRect(runway.x, runway.y, runway.w, runway.h, 4);
    g.lineStyle(2, 0xf1edda, .8); g.lineBetween(runway.x + 20, runway.y + 36, runway.x + runway.w - 20, runway.y + 36);
    for (let i = 0; i < 10; i++) { g.fillStyle(0xf4f1dc, .9); g.fillRect(runway.x + 72 + i * 38, runway.y + 8, 20, 4); g.fillRect(runway.x + 72 + i * 38, runway.y + 60, 20, 4); }
    g.fillStyle(0xf4f1dc, 1); g.fillRect(runway.x + 10, runway.y + 12, 5, 48); g.fillRect(runway.x + runway.w - 15, runway.y + 12, 5, 48);
    // Taxiways
    const roads = [[430, 286, 430, 360], [430, 360, 260, 360], [260, 360, 260, 420]];
    for (const [x1, y1, x2, y2] of roads) { g.lineStyle(25, 0x87918a, 1); g.lineBetween(x1, y1, x2, y2); g.lineStyle(15, 0x46535a, 1); g.lineBetween(x1, y1, x2, y2); g.lineStyle(1, 0xe0d9b4, .65); g.lineBetween(x1, y1, x2, y2); }
    // Terminal and stands
    g.fillStyle(0x9caa9f, 1); g.fillRoundedRect(70, 405, 250, 105, 8);
    g.fillStyle(0x31464b, 1); g.fillRoundedRect(78, 413, 234, 89, 5);
    for (let i = 0; i < 4; i++) { g.fillStyle(0x8db3b0, .65); g.fillRect(90 + i * 52, 424, 34, 24); g.lineStyle(1, 0xc1b88d, .7); g.lineBetween(110 + i * 52, 360, 110 + i * 52, 400); }
    // Radar rings and route lines
    g.lineStyle(1, 0x75b8a5, .22); g.strokeCircle(505, 240, 125); g.strokeCircle(505, 240, 210);
    for (const p of planes) {
      if (p.route.length) {
        g.lineStyle(2, p.color, .6); let from = { x: p.x, y: p.y };
        for (const pt of p.route) { g.lineBetween(from.x, from.y, pt.x, pt.y); from = pt; }
      }
      if (p.selected) { g.lineStyle(2, 0xffe28a, .95); g.strokeCircle(p.x, p.y, 24); g.lineStyle(1, 0xffe28a, .5); g.strokeCircle(p.x, p.y, 32); }
      const a = p.heading * Math.PI / 180;
      g.fillStyle(p.color, 1);
      g.fillTriangle(p.x + Math.cos(a) * 16, p.y + Math.sin(a) * 16,
        p.x + Math.cos(a + 2.45) * 12, p.y + Math.sin(a + 2.45) * 12,
        p.x + Math.cos(a - 2.45) * 12, p.y + Math.sin(a - 2.45) * 12);
      g.lineStyle(1, 0x07151d, .9); g.strokeCircle(p.x, p.y, 5);
    }
    if (this.drawing) { g.lineStyle(3, 0xffe28a, .9); for (let i = 1; i < this.drawing.length; i++) g.lineBetween(this.drawing[i - 1].x, this.drawing[i - 1].y, this.drawing[i].x, this.drawing[i].y); }
    // Labels are recreated only when the map is redrawn.
    this.children.list.filter(o => o instanceof Phaser.GameObjects.Text).forEach(o => o.destroy());
    const label = (t: string, x: number, y: number, size = 12, color = '#d4dfd1') =>
      this.add.text(x, y, t, { fontFamily: 'Arial', fontSize: size, color, letterSpacing: 1 }).setDepth(5);
    label('RWY 13 / 31', 600, 290, 12, '#e8e4cf'); label('TERMINAL', 145, 470, 13);
    label('APRON / STANDS', 95, 535, 10, '#9db7ac'); label('APPROACH SECTOR', 55, 55, 11, '#7ea99c');
    label('N', 940, 42, 13); label('SXR · CONTROL ZONE', 730, 555, 11, '#83a99c');
    for (const p of planes) label(p.callsign, p.x + 17, p.y - 18, 11, p.selected ? '#ffe28a' : '#edf5e9');
  }
}
const config: Phaser.Types.Core.GameConfig = {
  type: Phaser.AUTO, parent: 'game-container', width: W, height: H,
  backgroundColor: '#102b32', scale: { mode: Phaser.Scale.FIT, autoCenter: Phaser.Scale.CENTER_BOTH },
  render: { antialias: true }, scene: [TowerScene]
};
new Phaser.Game(config);
el('spawn-btn').addEventListener('click', () => addPlane(Math.random() < .65 ? 'ARRIVAL' : 'DEPARTURE'));
el('pause-btn').addEventListener('click', () => {
  paused = !paused; el('pause-btn').textContent = paused ? '▶ RESUME' : 'Ⅱ PAUSE';
  message(paused ? 'Simulation paused.' : 'Simulation resumed.');
});
el('restart-btn')?.addEventListener('click', () => {
  planes.splice(0, planes.length); selectedId = null; runwayOwner = null; score = 0; streak = 0; safe = 0;
  paused = false; gameOver = false; el('pause-btn').textContent = 'Ⅱ PAUSE';
  el('tower-status').textContent = 'OPERATIONAL'; addPlane('ARRIVAL'); addPlane('DEPARTURE');
  message('New shift started. Welcome back to Srinagar Tower.'); updateHud(true);
});
setInterval(() => {
  const now = new Date(); el('clock').textContent = 'DAY 01 · ' + now.toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit' });
}, 1000);
