import Phaser from 'phaser';
import './style.css';

type Kind = 'ARRIVAL' | 'DEPARTURE';
type Point = { x: number; y: number };
type Plane = {
  id: string; callsign: string; kind: Kind; x: number; y: number;
  heading: number; speed: number; status: string; color: number;
  route: Point[]; vector?: Point[]; vectorOrigin?: Point; landingLights?: boolean; landed?: boolean; selected?: boolean; taxiHold?: boolean; statusBeforeTaxiHold?: string; altitude: number; speedMultiplier: number; stand?: number;
};
const W = 1000, H = 620;
const runway = { x: 390, y: 205, w: 500, h: 72 };
const planes: Plane[] = [];
const el = (id: string) => document.getElementById(id)!;
let score = 0, streak = 0, safe = 0, paused = false, gameOver = false;
let selectedId: string | null = null, nextId = 1, sceneRef: TowerScene, runwayOwner: string | null = null;
let lastHud = 0;
let best = 0; try { best = Number(localStorage.getItem('atc-best')) || 0; } catch {}
const level = () => 1 + Math.floor(safe / 4);
const onGround = (p: Plane) => !!p.landed || p.kind === 'DEPARTURE';
// Ground traffic is sequenced automatically, so the controller only vectors airborne arrivals.
const locked = onGround;
const standX = (i: number) => 110 + i * 52;
const freeStand = () => [0, 1, 2, 3].find(i => !planes.some(p => p.stand === i));
function award(points: number) {
  safe++; streak++;
  score += points * Math.min(3, 1 + Math.floor((streak - 1) / 3));
  if (score > best) { best = score; try { localStorage.setItem('atc-best', String(best)); } catch {} }
}
function setHtml(node: HTMLElement, html: string) {
  if (node.dataset.html === html) return false;
  node.dataset.html = html; node.innerHTML = html; return true;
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

function message(text: string) { el('message').textContent = text; }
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
    p.callsign + '</b><small>' + p.status + '</small></span><i class="traffic-arrow">›</i></button>';
  }).join('') : '<div class="empty-selection">No active traffic. Inject an arrival or departure to begin.</div>';
  if (setHtml(list, listHtml)) list.querySelectorAll<HTMLButtonElement>('[data-id]').forEach(b =>
    b.addEventListener('click', () => sceneRef.selectPlane(b.dataset.id!)));
  if (!gameOver) el('tower-status').textContent = 'LVL ' + level() + ' · BEST ' + best;
  const p = selectedPlane();
  const active = document.activeElement as HTMLElement | null;
  const selectionHtml = p
    ? '<div class="flight-id"><strong>' + p.callsign + '</strong><span class="type-chip">' + p.kind + '</span></div>' +
      '<div class="detail-grid"><div><small>FLIGHT STATUS</small><b>' + p.status + '</b></div>' +
      '<div><small>SIM SPEED</small><b>' + p.speedMultiplier.toFixed(1) + '×</b></div>' +
      '<div><small>HEADING</small><b>' + Math.round(p.heading).toString().padStart(3, '0') + '°</b></div>' +
      '<div><small>ALTITUDE</small><b>' + (p.kind === 'ARRIVAL' && !p.landed ? Math.round(p.altitude / 100) * 100 + ' FT' : 'GROUND') + '</b></div>' +
      (p.kind === 'ARRIVAL' ? '<div><small>LANDING LIGHTS</small><b>' + (p.landingLights ? 'ON' : 'OFF') + '</b></div><div><small>PAPI</small><b>' + papiReadout(p) + '</b></div>' : '') + '</div>' +
      '<div class="speed-control"><div><label for="speed-control">AIRCRAFT SPEED</label><strong id="speed-value">' + p.speedMultiplier.toFixed(1) + '×</strong></div>' +
      '<input id="speed-control" type="range" min="0.5" max="2.5" step="0.1" value="' + p.speedMultiplier + '"></div>' +
      '<p class="selection-help">Drag from the aircraft to vector it. Adjust speed with the slider; use AUTO ROUTE for a standard approach or taxi clearance.</p>' +
      '<button class="action-btn" id="auto-route">AUTO ROUTE TO RUNWAY</button>'
    : '<div class="empty-selection">Select an aircraft on the map or in the traffic list to issue instructions.</div>';
  const box = el('selection');
  if (active?.id === 'speed-control' && box.dataset.plane === selectedId) return;
  box.dataset.plane = selectedId ?? '';
  if (!setHtml(box, selectionHtml)) return;
  document.getElementById('auto-route')?.addEventListener('click', () => sceneRef.autoRoute());
  const speedInput = document.getElementById('speed-control') as HTMLInputElement | null;
  speedInput?.addEventListener('input', () => {
    const selected = selectedPlane(); if (!selected) return;
    selected.speedMultiplier = Number(speedInput.value);
    const output = document.getElementById('speed-value');
    if (output) output.textContent = selected.speedMultiplier.toFixed(1) + '×';
  });
}

function addPlane(kind: Kind) {
  if (planes.filter(p => p.status !== 'PARKED').length >= 10 || gameOver) { message('Traffic limit reached. Clear aircraft before adding more.'); return; }
  const id = 'AT' + String(nextId++).padStart(3, '0');
  const airline = ['AI', '6E', 'UK', 'IX', 'QP'];
  const callsign = airline[Math.floor(Math.random() * airline.length)] + String(100 + Math.floor(Math.random() * 899));
  if (kind === 'DEPARTURE' && planes.filter(p => p.kind === 'DEPARTURE').length >= 2) kind = 'ARRIVAL';
  const spots: Point[] = kind === 'ARRIVAL'
    ? [65, 935].flatMap(x => [75, 190, 450, 545].map(y => ({ x, y })))
    : [0, 1, 2, 3].filter(i => !planes.some(p => p.stand === i)).map(i => ({ x: standX(i), y: 400 }));
  const gap = kind === 'ARRIVAL' ? 200 : 36;
  const free = spots.filter(s => planes.every(q => Math.hypot(q.x - s.x, q.y - s.y) >= gap));
  if (!free.length) { message('No safe entry slot yet. Move traffic and try again.'); return; }
  const spot = free[Math.floor(Math.random() * free.length)];
  const p: Plane = kind === 'ARRIVAL'
    ? { id, callsign, kind, x: spot.x, y: spot.y,
        heading: 0, speed: .72 * Math.min(1.4, 1 + .08 * (level() - 1)), status: 'INBOUND', color: 0x57d8ff, route: [], altitude: 8500, speedMultiplier: 1 }
    : { id, callsign, kind, x: spot.x, y: spot.y, heading: 0,
        speed: 0, status: 'AT STAND', color: 0xffbd69, route: [], altitude: 0, speedMultiplier: 1 };
  // Keep traffic visibly alive from the start; the controller can vector any aircraft at any time.
  if (kind === 'ARRIVAL') {
    p.status = 'INBOUND · HOLDING';
    const fromLeft = p.x < W / 2;
    setPlaneRoute(p, fromLeft
      ? [{ x: 190, y: 120 + Math.random() * 90 }, { x: 285, y: runway.y + runway.h / 2 - 95 }]
      : [{ x: 805, y: 500 - Math.random() * 90 }, { x: 700, y: runway.y + runway.h / 2 + 105 }]);
    p.heading = Math.atan2(p.route[0].y - p.y, p.route[0].x - p.x) * 180 / Math.PI;
  } else {
    p.status = 'AT STAND';
    p.speed = 0;
    p.stand = [0, 1, 2, 3].find(i => standX(i) === spot.x);
    p.heading = 270;
  }
  planes.push(p);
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
  create() {
    sceneRef = this; this.graphics = this.add.graphics();
    this.input.addPointer(1);
    this.cameras.main.setBounds(0, 0, W, H);
    this.input.on('wheel', (_pointer: Phaser.Input.Pointer, _objects: Phaser.GameObjects.GameObject[], _dx: number, dy: number) => {
      this.cameras.main.setZoom(Phaser.Math.Clamp(this.cameras.main.zoom - dy * 0.001, 0.8, 2.1));
    });
    this.input.on('pointerdown', (pointer: Phaser.Input.Pointer) => this.pointerDown(pointer));
    this.input.on('pointermove', (pointer: Phaser.Input.Pointer) => this.pointerMove(pointer));
    this.input.on('pointerup', (pointer: Phaser.Input.Pointer) => this.pointerUp(pointer));
    this.input.on('pointerupoutside', (pointer: Phaser.Input.Pointer) => this.pointerUp(pointer));
    addPlane('ARRIVAL'); addPlane('ARRIVAL'); addPlane('DEPARTURE'); addPlane('ARRIVAL');
    this.scale.on('resize', () => this.draw());
    this.draw();
  }
  worldPoint(pointer: Phaser.Input.Pointer): Point { const pt = this.cameras.main.getWorldPoint(pointer.x, pointer.y); return { x: pt.x, y: pt.y }; }
  zoomBy(amount: number) { this.cameras.main.setZoom(Phaser.Math.Clamp(this.cameras.main.zoom + amount, 0.8, 2.4)); }
  resetZoom() { this.cameras.main.setZoom(1); this.cameras.main.centerOn(W / 2, H / 2); }
  selectPlane(id: string) {
    selectedId = id; planes.forEach(p => p.selected = p.id === id);
    updateHud(true); this.draw();
  }
  autoRoute() {
    const p = selectedPlane(); if (!p || gameOver) return;
    if (locked(p)) { message(p.callsign + ' is on an automatic sequence. No new clearance needed.'); return; }
    if (p.kind === 'DEPARTURE' && arrivalOnFinal(p.id)) {
      if (p.status !== 'HOLDING SHORT' && p.status !== 'TAXIING TO HOLD') {
        setPlaneRoute(p, [{ x: 320, y: 360 }, { x: 345, y: 360 }]);
        p.status = 'TAXIING TO HOLD'; p.speed = .48;
      }
      message(p.callsign + ' holding short. Arrival on final — departure taxi clearance withheld.');
      updateHud(true); this.draw(); return;
    }
    if (runwayOwner && runwayOwner !== p.id) { message('Runway occupied by ' + runwayOwner + '. Hold position and wait for clearance.'); return; }
    runwayOwner = p.id;
    if (p.kind === 'ARRIVAL') {
      setPlaneRoute(p, [{ x: 300, y: runway.y + runway.h / 2 }, { x: runway.x + 45, y: runway.y + runway.h / 2 }]);
      p.status = 'CLEARED TO LAND'; p.speed = Math.min(p.speed, .72);
    } else {
      setPlaneRoute(p, [{ x: 320, y: 360 }, { x: 430, y: 360 }, { x: 430, y: 300 }, { x: runway.x + 35, y: runway.y + runway.h / 2 }]);
      p.status = 'TAXI TO RUNWAY'; p.speed = .9;
    }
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
    // Larger touch target that stays finger-sized at every zoom level.
    const hitRadius = pointer.wasTouch ? 42 / this.cameras.main.zoom : 30;
    const hit = [...planes].reverse().find(p => Math.hypot(p.x - x, p.y - y) < hitRadius);
    this.drawing = null;
    this.drawingPlaneId = null;
    this.pressedPlane = null;
    this.pointerStart = hit ? { x: hit.x, y: hit.y } : { x, y };
    this.drawingOffset = { x: 0, y: 0 }; // the route follows the finger exactly
    if (hit) {
      this.selectPlane(hit.id);
      if (!locked(hit)) this.pressedPlane = hit;
      else message(hit.callsign + ' is on an automatic sequence and cannot be re-routed.');
      return;
    }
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
        const zoom = Phaser.Math.Clamp(this.pinchZoom * distance / this.pinchDistance, 0.8, 2.4);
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
    const world = this.worldPoint(pointer);
    const x = Phaser.Math.Clamp(world.x + this.drawingOffset.x, 20, W - 20);
    const y = Phaser.Math.Clamp(world.y + this.drawingOffset.y, 20, H - 20);
    if (this.pressedPlane && this.pointerStart &&
        Math.hypot(x - this.pointerStart.x, y - this.pointerStart.y) > 4) {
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
    if (route.length < 2) { this.draw(); return; }
    const reachesRunway = this.isRunway(end);
    if (p.kind === 'DEPARTURE' && this.isRunway(end) && arrivalOnFinal(p.id)) {
      setPlaneRoute(p, [{ x: 320, y: 360 }, { x: 345, y: 360 }]);
      p.status = 'TAXIING TO HOLD'; p.speed = .48;
      message(p.callsign + ' instructed to hold short. Arrival on final — runway entry blocked.');
      updateHud(true); this.draw(); return;
    }
    if (this.isRunway(end) && runwayOwner && runwayOwner !== p.id) {
      message('Runway occupied by ' + runwayOwner + '. Hold position and wait for clearance.');
      this.draw(); return;
    }
    // A fresh hand-drawn path is a complete replacement, never an extension of the old route.
    if (runwayOwner === p.id && !reachesRunway) runwayOwner = null;
    let path = route.slice(1);
    if (reachesRunway && p.kind === 'ARRIVAL') {
      const entry = path.findIndex(pt => this.isRunway(pt));
      const fromWest = path[entry].x < runway.x + runway.w / 2;
      path = [...path.slice(0, entry), { x: fromWest ? runway.x + 45 : runway.x + runway.w - 45, y: runway.y + runway.h / 2 }];
    }
    setPlaneRoute(p, path);
    if (reachesRunway) {
      runwayOwner = p.id;
      p.status = p.kind === 'ARRIVAL' ? 'CLEARED TO LAND' : 'TAXI TO RUNWAY';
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
    this.lastSpawn += delta;
    if (this.lastSpawn > Math.max(9000, 19000 - (level() - 1) * 2000) && planes.filter(p => p.status !== 'PARKED').length < 7) { addPlane(Math.random() < .72 ? 'ARRIVAL' : 'DEPARTURE'); this.lastSpawn = 0; }
    const dt = Math.min(delta / 16.67, 2);
    for (const p of [...planes]) {
      // Keep the aircraft at its route-drawing anchor until the controller lifts
      // their finger; this prevents the path origin drifting during a long swipe.
      if (this.drawingPlaneId === p.id) continue;
      // Automatic final capture: an arrival aligned with the runway, on the correct
      // heading and within 250 map units gets landing lights and a straight-in approach.
      if (p.kind === 'ARRIVAL' && !p.landed) {
        const centreY = runway.y + runway.h / 2;
        const fromWest = p.x < runway.x + runway.w / 2;
        const thresholdX = fromWest ? runway.x + 45 : runway.x + runway.w - 45;
        const direction = fromWest ? 0 : 180;
        const headingError = Math.abs((((p.heading - direction) + 540) % 360) - 180);
        const alongTrack = fromWest ? thresholdX - p.x : p.x - thresholdX;
        const aligned = Math.abs(p.y - centreY) <= 22 && headingError <= 14 && alongTrack >= 0 && alongTrack <= 250;
        if (aligned) p.landingLights = true;
        // Never cut short a path the controller drew; capture only after it is flown.
        const flyingDrawnPath = p.status === 'VECTORED · CONTINUE' && p.route.length > 0;
        if (aligned && !flyingDrawnPath && p.status !== 'CLEARED TO LAND' && !runwayOwner && !arrivalOnFinal(p.id)) {
          runwayOwner = p.id;
          p.status = 'CLEARED TO LAND';
          p.speed = Math.min(p.speed, .58);
          setPlaneRoute(p, [{ x: thresholdX, y: centreY }]);
          message(p.callsign + ' aligned with runway. Landing lights ON — automatic final approach cleared.');
          updateHud(true);
        }
      }
      if (!p.route.length) {
        if (p.kind === 'ARRIVAL' && !p.landed && (p.status === 'INBOUND · HOLDING' || p.status === 'INBOUND · CONTINUE' || p.status === 'VECTORED · CONTINUE')) {
          const step = Math.max(0.10, p.speed) * p.speedMultiplier * dt * 0.52;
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
      const step = Math.max(0.10, p.speed) * p.speedMultiplier * dt * 0.52;
      if (p.landed && p.speed > .6) p.speed = Math.max(.6, p.speed - .007 * dt);
      // Simplified 3-degree-style descent profile for cleared arrivals.
      if (p.kind === 'ARRIVAL' && !p.landed && p.status === 'CLEARED TO LAND') {
        const thresholdDistance = Math.hypot(p.x - (runway.x + 45), p.y - (runway.y + runway.h / 2));
        const targetAltitude = Math.min(8500, Math.max(0, thresholdDistance * 18));
        p.altitude += (targetAltitude - p.altitude) * Math.min(0.035 * dt, 1);
      }
      if (d <= Math.max(step + 0.35, 0.8)) {
        p.x = target.x; p.y = target.y; p.route.shift();
        // Keep the runway occupied until the landed aircraft reaches the first taxiway exit.
        if (p.landed && p.status === 'LANDED · TAXIING' && target.x === 430 && target.y === 360) {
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
    this.dispatchDepartureWhenClear();
    // Proximity warning: collision ends the session; close separation breaks the streak.
    let collisionPair: [Plane, Plane] | null = null, nearestPair: [Plane, Plane] | null = null, nearestDistance = Infinity;
    const movingTraffic = planes.filter(p => p.status !== 'PARKED');
    for (let i = 0; i < movingTraffic.length; i++) for (let j = i + 1; j < movingTraffic.length; j++) {
      // Ground aircraft are separated by sequencing; only airborne pairs can collide.
      if (onGround(movingTraffic[i]) || onGround(movingTraffic[j])) continue;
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
    if (runwayOwner || arrivalOnFinal()) return;
    if (planes.some(p => p.landed && p.status !== 'PARKED')) return;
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
    if (p.status === 'VECTORED · CONTINUE') {
      p.status = 'INBOUND · CONTINUE'; p.route = []; p.speed = .72;
      message(p.callsign + ' reached the end of your vector and is continuing straight on the last heading.');
      updateHud(true);
    } else if (p.status === 'VECTORED · GROUND') {
      p.status = 'HOLDING SHORT'; p.speed = 0; p.route = [];
      message(p.callsign + ' reached the taxi vector endpoint. Awaiting runway availability.');
      updateHud(true);
    } else if (p.kind === 'ARRIVAL' && !p.landed && p.status === 'CLEARED TO LAND') {
      p.landed = true; p.landingLights = false; p.color = 0x42df79; p.status = 'LANDED · TAXIING'; p.speed = 1.8; p.altitude = 0;
      const y = runway.y + runway.h / 2, eastbound = p.x < runway.x + runway.w / 2;
      p.stand = freeStand();
      const gate = p.stand === undefined ? 315 : standX(p.stand);
      // Roll to the far end; eastbound arrivals then backtrack to the west taxiway exit.
      setPlaneRoute(p, [{ x: eastbound ? runway.x + runway.w - 25 : runway.x + 25, y }, { x: 430, y }, { x: 430, y: 360 },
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
    g.fillStyle(0x6f9d4f, 1); g.fillRect(0, 0, W, H);
    // Broad green airport grounds with landscaped Kashmir foothills beyond the perimeter.
    g.fillStyle(0x477d43, 1); g.fillRect(0, 0, W, H);
    g.fillStyle(0x79a95a, .75); g.fillPoints([new Phaser.Geom.Point(0, 118), new Phaser.Geom.Point(90, 58), new Phaser.Geom.Point(175, 105), new Phaser.Geom.Point(270, 42), new Phaser.Geom.Point(365, 112), new Phaser.Geom.Point(475, 55), new Phaser.Geom.Point(590, 108), new Phaser.Geom.Point(705, 48), new Phaser.Geom.Point(825, 106), new Phaser.Geom.Point(930, 52), new Phaser.Geom.Point(1000, 104), new Phaser.Geom.Point(1000, 0), new Phaser.Geom.Point(0, 0)], true);
    g.fillStyle(0x5d8c4c, .85); g.fillPoints([new Phaser.Geom.Point(0, 535), new Phaser.Geom.Point(115, 485), new Phaser.Geom.Point(235, 545), new Phaser.Geom.Point(360, 492), new Phaser.Geom.Point(495, 548), new Phaser.Geom.Point(635, 488), new Phaser.Geom.Point(770, 545), new Phaser.Geom.Point(900, 490), new Phaser.Geom.Point(1000, 530), new Phaser.Geom.Point(1000, 620), new Phaser.Geom.Point(0, 620)], true);
    g.fillStyle(0x4d8748, .98); g.fillRoundedRect(25, 20, 950, 580, 22);
    // Airfield ground texture and landscaped infield.
    g.fillStyle(0x6da653, .72); g.fillRoundedRect(38, 32, 924, 556, 16);
    for (let i = 0; i < 9; i++) { g.fillStyle(i % 2 ? 0x8bbd63 : 0x5f984d, .25); g.fillRect(48 + i * 102, 42, 88, 535); }
    g.fillStyle(0x91b96a, .45); g.fillRoundedRect(345, 150, 590, 180, 14);
    // Subtle deterministic grass mottling and landscaped drainage/green strips.
    for (let i = 0; i < 95; i++) {
      const gx = 55 + ((i * 137) % 875), gy = 48 + ((i * 83) % 515);
      if ((gx > 365 && gx < 930 && gy > 185 && gy < 300) || (gx < 355 && gy > 345 && gy < 565)) continue;
      g.fillStyle(i % 3 ? 0xb4d27a : 0xd0dc8c, .24); g.fillEllipse(gx, gy, 9 + (i % 5) * 2, 3 + (i % 3));
    }
    // Perimeter service road and security fence markers.
    g.lineStyle(8, 0x6c7950, .95); g.strokeRoundedRect(45, 38, 910, 544, 13);
    g.lineStyle(1, 0xd6e6a8, .65); g.strokeRoundedRect(45, 38, 910, 544, 13);
    for (let x = 62; x < 950; x += 28) { g.fillStyle(0xc1c9a8, .45); g.fillCircle(x, 40, 1.2); g.fillCircle(x, 580, 1.2); }
    // Mown grass strips, tree clusters and service access details.
    for (let i = 0; i < 34; i++) {
      const tx = 72 + ((i * 173) % 850), ty = 72 + ((i * 97) % 470);
      if ((tx > 365 && tx < 925 && ty > 190 && ty < 295) || (tx < 350 && ty > 345 && ty < 560)) continue;
      g.fillStyle(0x315e35, .8); g.fillCircle(tx + 2, ty + 3, 5);
      g.fillStyle(i % 2 ? 0x2f713b : 0x438847, 1); g.fillCircle(tx, ty, 4);
      g.fillStyle(0xa9c978, .55); g.fillCircle(tx - 1, ty - 2, 1.5);
    }
    // Runway and markings
    g.fillStyle(0x788483, 1); g.fillRoundedRect(runway.x - 9, runway.y - 9, runway.w + 18, runway.h + 18, 8);
    g.fillStyle(0x303a42, 1); g.fillRoundedRect(runway.x, runway.y, runway.w, runway.h, 4);
    g.lineStyle(2, 0xf1edda, .8); g.lineBetween(runway.x + 20, runway.y + 36, runway.x + runway.w - 20, runway.y + 36);
    for (let i = 0; i < 10; i++) { g.fillStyle(0xf4f1dc, .9); g.fillRect(runway.x + 72 + i * 38, runway.y + 8, 20, 4); g.fillRect(runway.x + 72 + i * 38, runway.y + 60, 20, 4); }
    g.fillStyle(0xf4f1dc, 1); g.fillRect(runway.x + 10, runway.y + 12, 5, 48); g.fillRect(runway.x + runway.w - 15, runway.y + 12, 5, 48);
    for (let i = 0; i < 6; i++) { g.fillRect(runway.x + 18 + i * 5, runway.y + 7, 2, 12); g.fillRect(runway.x + 18 + i * 5, runway.y + 53, 2, 12); }
    g.fillStyle(0xf4f1dc, .95); g.fillRect(runway.x + 28, runway.y + 33, 26, 7); g.fillRect(runway.x + runway.w - 54, runway.y + 33, 26, 7);
    // Taxiways
    const roads = [[430, 286, 430, 360], [430, 360, 260, 360], [260, 360, 260, 420], [610, 286, 610, 340], [610, 340, 760, 340]];
    for (const [x1, y1, x2, y2] of roads) { g.lineStyle(29, 0x9aa39a, 1); g.lineBetween(x1, y1, x2, y2); g.lineStyle(21, 0x46535a, 1); g.lineBetween(x1, y1, x2, y2); g.lineStyle(2, 0xe7d99d, .9); g.lineBetween(x1, y1, x2, y2); g.lineStyle(1, 0xd6e1d4, .5); g.lineBetween(x1, y1, x2, y2); }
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
    // Additional marked taxiway network: west apron spine, stand spurs and east service apron.
    const taxiLinks = [[430,286,430,360],[430,360,350,360],[350,360,315,380],[315,380,110,380],[110,360,110,400],[162,360,162,400],[214,360,214,400],[266,360,266,400],[315,380,315,405],[610,286,610,340],[610,340,760,340],[760,340,760,390],[610,340,680,340],[680,340,680,390],[680,390,850,390],[760,390,760,430],[680,390,680,430]];
    for (const [x1,y1,x2,y2] of taxiLinks) { g.lineStyle(27,0xa4ada2,1); g.lineBetween(x1,y1,x2,y2); g.lineStyle(19,0x46535a,1); g.lineBetween(x1,y1,x2,y2); g.lineStyle(2,0xe8dca8,.95); g.lineBetween(x1,y1,x2,y2); }
    // Hold-short bars at runway access points.
    g.lineStyle(3,0xf5e9c8,.95); g.lineBetween(416,300,444,300); g.lineBetween(596,300,624,300);
    // Extended runway centreline and simplified final-approach guidance.
    g.lineStyle(2, 0x91c8bd, .48);
    for (let x = 185; x < runway.x - 10; x += 18) g.lineBetween(x, runway.y + runway.h / 2, x + 9, runway.y + runway.h / 2);
    g.lineStyle(1, 0x9ac9b5, .22); g.lineBetween(185, runway.y + 5, runway.x, runway.y + 5); g.lineBetween(185, runway.y + runway.h - 5, runway.x, runway.y + runway.h - 5);
    // PAPI-style four-light visual aid beside the approach end.
    const arriving = planes.find(p => p.kind === 'ARRIVAL' && !p.landed && p.status === 'CLEARED TO LAND');
    const papiDiff = arriving ? arriving.altitude - Math.min(8500, Math.max(0, Math.hypot(arriving.x - (runway.x + 45), arriving.y - (runway.y + runway.h / 2)) * 18)) : 0;
    const whiteCount = !arriving ? 2 : papiDiff > 1200 ? 4 : papiDiff > 350 ? 3 : papiDiff < -1200 ? 0 : papiDiff < -350 ? 1 : 2;
    for (let i = 0; i < 4; i++) {
      g.fillStyle(i < whiteCount ? 0xfff2d2 : 0xff4545, 1);
      g.fillCircle(runway.x + 58, runway.y + runway.h + 20 + i * 9, 3.5);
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
        g.lineStyle(p.selected ? 3 : 2, p.color, p.selected ? .9 : .42);
        let from = { x: p.x, y: p.y };
        for (const pt of p.route) { g.lineBetween(from.x, from.y, pt.x, pt.y); from = pt; }
      }
      if (p.selected) { g.lineStyle(2, 0xffe28a, .95); g.strokeCircle(p.x, p.y, 24); g.lineStyle(1, 0xffe28a, .5); g.strokeCircle(p.x, p.y, 32); }
      // Top-down aircraft silhouette: nose, swept wings, fuselage and tail, rotated to heading.
      const a = p.heading * Math.PI / 180, ca = Math.cos(a), sa = Math.sin(a);
      const shape = [[19,0],[8,-2],[2,-5],[-2,-18],[-6,-18],[-5,-4],[-13,-7],[-17,-5],[-9,0],[-17,5],[-13,7],[-5,4],[-6,18],[-2,18],[2,5],[8,2]];
      const pts = shape.map(([lx,ly]) => new Phaser.Geom.Point(p.x + lx! * ca - ly! * sa, p.y + lx! * sa + ly! * ca));
      g.fillStyle(0x07151d, .75); g.fillPoints(pts.map(pt => new Phaser.Geom.Point(pt.x + 1.5, pt.y + 1.5)), true);
      g.fillStyle(p.landed ? 0x42df79 : 0xe8f0ec, 1); g.fillPoints(pts, true);
      g.lineStyle(1.5, p.color, 1); g.strokePoints(pts, true);
      const stripeStart = new Phaser.Geom.Point(p.x - 7 * ca, p.y - 7 * sa);
      const stripeEnd = new Phaser.Geom.Point(p.x + 11 * ca, p.y + 11 * sa);
      g.lineStyle(3, p.color, 1); g.lineBetween(stripeStart.x, stripeStart.y, stripeEnd.x, stripeEnd.y);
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
    label('FINAL APPROACH', 205, 213, 9, '#9bc6b8'); label('PAPI', 454, 286, 9, '#f3d7b6'); label('13', 395, 230, 14, '#f3efdb'); label('31', 862, 230, 14, '#f3efdb'); label('RWY 13 / 31', 600, 290, 12, '#e8e4cf'); label('TERMINAL', 145, 470, 13);
    label('APRON / STANDS', 95, 535, 10, '#9db7ac'); label('APPROACH SECTOR', 55, 55, 11, '#7ea99c');
    label('KASHMIR VALLEY', 425, 48, 10, '#b0c4a2'); label('HANGARS', 765, 535, 9, '#c3d0c1');
    label('N', 940, 42, 13); label('SXR · CONTROL ZONE', 730, 555, 11, '#83a99c');
    for (const p of planes) label(p.callsign, p.x + 17, p.y - 18, 11, p.selected ? '#ffe28a' : '#edf5e9');
    this.labels.slice(used).forEach(t => t.setVisible(false));
  }
}
const config: Phaser.Types.Core.GameConfig = {
  type: Phaser.AUTO, parent: 'game-container', width: W, height: H,
  backgroundColor: '#102b32', scale: { mode: Phaser.Scale.FIT, autoCenter: Phaser.Scale.CENTER_BOTH },
  render: { antialias: true }, scene: [TowerScene]
};
new Phaser.Game(config);
el('zoom-in').addEventListener('click', () => sceneRef.zoomBy(0.15));
el('zoom-out').addEventListener('click', () => sceneRef.zoomBy(-0.15));
el('zoom-reset').addEventListener('click', () => sceneRef.resetZoom());
el('spawn-btn').addEventListener('click', () => addPlane(Math.random() < .65 ? 'ARRIVAL' : 'DEPARTURE'));
el('pause-btn').addEventListener('click', () => {
  paused = !paused; el('pause-btn').textContent = paused ? '▶ RESUME' : 'Ⅱ PAUSE';
  message(paused ? 'Simulation paused.' : 'Simulation resumed.');
});
function restartSimulation() {
  // Rebuild the traffic from a clean shift after a collision or manual reset.
  planes.splice(0, planes.length);
  selectedId = null; runwayOwner = null; incident = null; conflictPair = null;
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
