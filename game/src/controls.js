// Touch controls (customisable layout), tilt steering, keyboard fallback.
import { clamp } from './util.js';

const ICON = {
  up: '<svg viewBox="0 0 24 24"><path d="M12 5l7 8h-4.5v6h-5v-6H5z"/></svg>',
  down: '<svg viewBox="0 0 24 24"><path d="M12 19l-7-8h4.5V5h5v6H19z"/></svg>',
  left: '<svg viewBox="0 0 24 24"><path d="M5 12l8-7v4.5h6v5h-6V19z"/></svg>',
  right: '<svg viewBox="0 0 24 24"><path d="M19 12l-8 7v-4.5H5v-5h6V5z"/></svg>',
  cam: '<svg viewBox="0 0 24 24"><path d="M4 7h3l2-2h6l2 2h3a1 1 0 011 1v10a1 1 0 01-1 1H4a1 1 0 01-1-1V8a1 1 0 011-1zm8 3a3.5 3.5 0 100 7 3.5 3.5 0 000-7z"/></svg>',
  pause: '<svg viewBox="0 0 24 24"><path d="M7 5h3.5v14H7zM13.5 5H17v14h-3.5z"/></svg>',
  horn: '<svg viewBox="0 0 24 24"><path d="M3 10v4h3l5 4V6L6 10zm12-2l5-3v14l-5-3z"/></svg>',
  light: '<svg viewBox="0 0 24 24"><path d="M10 6C6 6 4 9 4 12s2 6 6 6c1 0 2-.4 2-1V7c0-.6-1-1-2-1zm4 1h7v1.6h-7zm0 4.2h7v1.6h-7zm0 4.2h7V17h-7z"/></svg>',
  hazard: '<svg viewBox="0 0 24 24"><path d="M12 3l10 17H2zm0 4.5L6 18h12z"/></svg>',
  ret: '<svg viewBox="0 0 24 24"><path d="M12 3a9 9 0 100 18 9 9 0 000-18zm0 3l1.5 5H18l-3.7 2.8 1.4 4.7-3.7-2.9-3.7 2.9 1.4-4.7L6 11h4.5z"/></svg>',
  couple: '<svg viewBox="0 0 24 24"><path d="M4 14h6v-3h4v3h6v3H4zm7-9h2v5h-2z"/></svg>',
  key: '<svg viewBox="0 0 24 24"><path d="M7.5 9a4.5 4.5 0 114.24 6H12v2h-2v2H7v-3.6A4.5 4.5 0 017.5 9zm-.5 2.2a1.6 1.6 0 100 3.2 1.6 1.6 0 000-3.2z" transform="rotate(-45 12 12)"/></svg>',
  eye: '<svg viewBox="0 0 24 24"><path d="M12 5c5 0 9 4.5 10 7-1 2.5-5 7-10 7S3 14.5 2 12c1-2.5 5-7 10-7zm0 3.2a3.8 3.8 0 100 7.6 3.8 3.8 0 000-7.6z"/></svg>',
  mirror: '<svg viewBox="0 0 24 24"><path d="M5 5h10a2 2 0 012 2v6a2 2 0 01-2 2H5zm12 4h3v2h-3z"/></svg>',
};

export const DEFAULT_LAYOUT = {
  _v: 2,
  wheel: { x: 13, y: 73, s: 1 },
  steerL: { x: 8, y: 80, s: 1 },
  steerR: { x: 22, y: 80, s: 1 },
  brake: { x: 80.5, y: 76, s: 1 },
  accel: { x: 92.5, y: 72, s: 1 },
  gearUp: { x: 70, y: 59, s: 1 },
  gearDown: { x: 70, y: 87, s: 1 },
  park: { x: 69, y: 44, s: 1 },
  horn: { x: 29, y: 88, s: 1 },
  blinkL: { x: 38, y: 69, s: 1 },
  hazard: { x: 44, y: 69, s: 1 },
  blinkR: { x: 50, y: 69, s: 1 },
  lights: { x: 56, y: 69, s: 1 },
  retarder: { x: 62, y: 69, s: 1 },
  couple: { x: 60, y: 55, s: 1 },
  cam: { x: 25.5, y: 21, s: 1 },
  pause: { x: 25.5, y: 8, s: 1 },
  mode: { x: 70, y: 73, s: 1 },
  clutch: { x: 29.5, y: 62, s: 1 },
  engine: { x: 25.5, y: 34, s: 1 },
  goal: { x: 25.5, y: 47, s: 1 },
};

export class Controls {
  constructor(root, settings) {
    this.root = root;
    this.settings = settings;
    this.state = { steer: 0, throttle: 0, brake: 0, horn: false };
    this.edges = {};
    this.look = { dx: 0, dy: 0, active: false, zoom: 0 };
    this.keys = new Set();
    this.wheelAngle = 0; this.wheelHeld = false;
    this.layout = JSON.parse(JSON.stringify(DEFAULT_LAYOUT));
    this.els = {};
    this.editing = false;
    this.tilt = { base: null, value: 0 };
    this.build();
    this.bindKeys();
    this.bindLook();
    window.addEventListener('deviceorientation', (e) => this.onOrient(e));
  }
  setLayout(l) {
    // layouts saved before the bigger mirrors keep their own positions except for the controls the mirrors now cover
    const old = l && l._v !== DEFAULT_LAYOUT._v;
    if (l) for (const k in l) if (this.layout[k] && typeof this.layout[k] === 'object' && !(old && (k === 'park' || k === 'couple' || k === 'wheel'))) Object.assign(this.layout[k], l[k]);
    this.applyLayout();
  }
  resetLayout() { this.layout = JSON.parse(JSON.stringify(DEFAULT_LAYOUT)); this.applyLayout(); }
  edge(name) { this.edges[name] = true; }
  consume() { const e = this.edges; this.edges = {}; return e; }

  mk(id, cls, html) {
    const el = document.createElement('div');
    el.className = 'ctl ' + cls; el.dataset.id = id; el.innerHTML = html || '';
    this.root.appendChild(el);
    this.els[id] = el;
    return el;
  }
  build() {
    // steering wheel
    const w = this.mk('wheel', 'wheel', `<svg viewBox="0 0 200 200" class="wheel-svg">
      <defs><radialGradient id="wg" cx="50%" cy="40%"><stop offset="0" stop-color="#4a4f57"/><stop offset="1" stop-color="#16181c"/></radialGradient></defs>
      <circle cx="100" cy="100" r="88" fill="none" stroke="url(#wg)" stroke-width="20"/>
      <circle cx="100" cy="100" r="88" fill="none" stroke="#000" stroke-opacity=".35" stroke-width="2"/>
      <path d="M100 100 L22 112 M100 100 L178 112 M100 100 L100 186" stroke="#2a2e34" stroke-width="16" stroke-linecap="round"/>
      <circle cx="100" cy="100" r="30" fill="#24282e" stroke="#3b4048" stroke-width="3"/>
      <rect x="94" y="10" width="12" height="20" rx="3" fill="#ff7a1a"/>
      <circle cx="100" cy="100" r="9" fill="#9aa3ad"/></svg>`);
    this.wheelSvg = w.querySelector('svg');
    let a0 = 0, w0 = 0, pid = null, lastA = 0, acc = 0;
    const center = () => { const r = w.getBoundingClientRect(); return [r.left + r.width / 2, r.top + r.height / 2]; };
    w.addEventListener('pointerdown', (e) => {
      if (this.editing) return;
      e.preventDefault(); pid = e.pointerId; w.setPointerCapture(pid);
      const [cx, cy] = center();
      a0 = Math.atan2(e.clientY - cy, e.clientX - cx); lastA = a0; acc = 0; w0 = this.wheelAngle; this.wheelHeld = true;
    });
    w.addEventListener('pointermove', (e) => {
      if (e.pointerId !== pid) return;
      const [cx, cy] = center();
      const a = Math.atan2(e.clientY - cy, e.clientX - cx);
      let d = a - lastA; if (d > Math.PI) d -= Math.PI * 2; if (d < -Math.PI) d += Math.PI * 2;
      acc += d; lastA = a;
      const max = this.maxWheel();
      this.wheelAngle = clamp(w0 + acc, -max, max);
      this.drawWheel();
    });
    const up = (e) => { if (e.pointerId !== pid) return; pid = null; this.wheelHeld = false; };
    w.addEventListener('pointerup', up); w.addEventListener('pointercancel', up);

    // steer buttons
    for (const [id, dir] of [['steerL', -1], ['steerR', 1]]) {
      const b = this.mk(id, 'btn big steerbtn', ICON[dir < 0 ? 'left' : 'right']);
      this.holdable(b, (on) => { this.state['btn' + dir] = on; });
    }
    // pedals
    const pedal = (id, label) => {
      const el = this.mk(id, 'pedal ' + id, `<div class="pedal-fill"></div><div class="pedal-ribs"></div><span>${label}</span>`);
      const fill = el.querySelector('.pedal-fill');
      let p = null;
      const setV = (e) => {
        const r = el.getBoundingClientRect();
        const rel = clamp((e.clientY - r.top) / r.height, 0, 1);
        // clutch: touching presses it fully at the top, sliding down releases it progressively
        const v = id === 'clutch' ? clamp((1 - rel) * 1.35 - 0.05, 0, 1) : clamp(0.25 + 0.75 * (1 - rel) * 1.15, 0.25, 1);
        this.state[id === 'accel' ? 'tAccel' : id === 'clutch' ? 'tClutch' : 'tBrake'] = v;
        fill.style.transform = `scaleY(${v.toFixed(3)})`;
      };
      el.addEventListener('pointerdown', (e) => { if (this.editing) return; e.preventDefault(); p = e.pointerId; el.setPointerCapture(p); el.classList.add('on'); setV(e); });
      el.addEventListener('pointermove', (e) => { if (e.pointerId === p) setV(e); });
      const up = (e) => { if (e.pointerId !== p) return; p = null; el.classList.remove('on'); this.state[id === 'accel' ? 'tAccel' : id === 'clutch' ? 'tClutch' : 'tBrake'] = 0; fill.style.transform = 'scaleY(0)'; };
      el.addEventListener('pointerup', up); el.addEventListener('pointercancel', up);
    };
    pedal('brake', 'TRAVÃO'); pedal('accel', 'ACELERAR'); pedal('clutch', 'EMBRAIAG.');
    // buttons
    const tap = (id, cls, html, edge) => { const b = this.mk(id, 'btn ' + cls, html); this.tapable(b, () => this.edge(edge)); return b; };
    tap('gearUp', 'big gear', ICON.up, 'shiftUp');
    tap('gearDown', 'big gear', ICON.down, 'shiftDown');
    this.parkBtn = tap('park', 'big park', '<b>P</b>', 'park');
    const horn = this.mk('horn', 'btn', ICON.horn);
    this.holdable(horn, (on) => { this.state.hornBtn = on; });
    this.blinkLBtn = tap('blinkL', 'small blink', ICON.left, 'blinkL');
    this.hazardBtn = tap('hazard', 'small hz', ICON.hazard, 'hazard');
    this.blinkRBtn = tap('blinkR', 'small blink', ICON.right, 'blinkR');
    this.lightsBtn = tap('lights', 'small', ICON.light, 'lights');
    this.retBtn = tap('retarder', 'small ret', '<b>RET</b><i class="rlvl"></i>', 'retarder');
    this.coupleBtn = tap('couple', 'couple', ICON.couple + '<span>ENGATAR</span>', 'couple');
    tap('cam', 'small top', ICON.cam, 'cam');
    tap('pause', 'small top', ICON.pause, 'pause');
    this.modeBtn = tap('mode', 'small mode', '<b>A</b>', 'mode');
    this.engineBtn = tap('engine', 'small engine', ICON.key + '<span class="lbl">CHAVE</span>', 'engine');
    this.goalBtn = tap('goal', 'small goal', ICON.eye + '<span class="lbl">VER</span>', 'goal');
    this.applyLayout();
    this.applyMode();
  }
  holdable(el, fn) {
    let p = null;
    el.addEventListener('pointerdown', (e) => { if (this.editing) return; e.preventDefault(); p = e.pointerId; el.setPointerCapture(p); el.classList.add('on'); fn(true); });
    const up = (e) => { if (e.pointerId !== p) return; p = null; el.classList.remove('on'); fn(false); };
    el.addEventListener('pointerup', up); el.addEventListener('pointercancel', up);
  }
  tapable(el, fn) {
    el.addEventListener('pointerdown', (e) => { if (this.editing) return; e.preventDefault(); el.classList.add('on'); fn(); setTimeout(() => el.classList.remove('on'), 120); });
  }
  // realistic: ~4.4 turns lock-to-lock like a real truck; arcade: 1.5 turns each side
  maxWheel() { return (this.settings.sim === 'real' ? Math.PI * 4.4 : Math.PI * 1.5) / (this.settings.steerSens || 1); }
  wheelLock() { return this.settings.steering === 'wheel' ? this.maxWheel() : (this.settings.sim === 'real' ? Math.PI * 4.4 : Math.PI * 1.5); }
  showGoal(on) { this.goalBtn.style.display = on ? '' : 'none'; }
  showEngine(on) { this.engineBtn.style.display = on ? '' : 'none'; }
  applyMode() {
    const m = this.settings.steering;
    this.els.wheel.style.display = m === 'wheel' ? '' : 'none';
    this.els.steerL.style.display = m === 'buttons' ? '' : 'none';
    this.els.steerR.style.display = m === 'buttons' ? '' : 'none';
    this.els.clutch.style.display = this.settings.clutch && this.settings.transmission === 'manual' ? '' : 'none';
    this.root.style.setProperty('--ctl-op', this.settings.controlsOpacity);
    if (m === 'tilt') this.tilt.base = null;
  }
  applyLayout() {
    for (const id in this.els) {
      const l = this.layout[id]; if (!l) continue;
      const el = this.els[id];
      el.style.left = l.x + '%'; el.style.top = l.y + '%';
      el.style.transform = `translate(-50%,-50%) scale(${l.s})`;
    }
  }
  // ---- layout editor
  startEdit(onSelect) {
    this.editing = true;
    this.root.classList.add('editing');
    this.selected = null;
    this._edit = (e) => {
      const el = e.target.closest('.ctl'); if (!el) return;
      e.preventDefault(); e.stopPropagation();
      const id = el.dataset.id; this.selected = id; onSelect && onSelect(id);
      for (const k in this.els) this.els[k].classList.toggle('sel', k === id);
      const pid = e.pointerId; el.setPointerCapture(pid);
      const move = (ev) => {
        if (ev.pointerId !== pid) return;
        const W = window.innerWidth, H = window.innerHeight;
        this.layout[id].x = clamp(ev.clientX / W * 100, 2, 98);
        this.layout[id].y = clamp(ev.clientY / H * 100, 3, 97);
        this.applyLayout();
      };
      const up = () => { el.removeEventListener('pointermove', move); el.removeEventListener('pointerup', up); };
      el.addEventListener('pointermove', move); el.addEventListener('pointerup', up);
    };
    this.root.addEventListener('pointerdown', this._edit, true);
    // show all controls in edit mode
    for (const k in this.els) this.els[k].classList.add('edit-vis');
  }
  scaleSelected(f) { if (!this.selected) return; const l = this.layout[this.selected]; l.s = clamp(l.s * f, 0.6, 1.8); this.applyLayout(); }
  stopEdit() {
    this.editing = false;
    this.root.classList.remove('editing');
    this.root.removeEventListener('pointerdown', this._edit, true);
    for (const k in this.els) this.els[k].classList.remove('sel', 'edit-vis');
  }

  // ---- look / orbit by dragging free screen area
  bindLook() {
    const area = document.getElementById('look-area');
    let p = null, lx = 0, ly = 0, pinch = new Map(), pd = 0;
    let mside = null, mid = null, mx = 0, my = 0;
    area.addEventListener('pointerdown', (e) => {
      const side = this.mirrorHit && this.mirrorHit(e.clientX, e.clientY);
      if (side) { mside = side; mid = e.pointerId; mx = e.clientX; my = e.clientY; area.setPointerCapture(e.pointerId); return; }
      pinch.set(e.pointerId, [e.clientX, e.clientY]);
      if (pinch.size === 2) { const [a, b] = [...pinch.values()]; pd = Math.hypot(a[0] - b[0], a[1] - b[1]); }
      if (p !== null) return;
      p = e.pointerId; lx = e.clientX; ly = e.clientY; this.look.active = true;
      area.setPointerCapture(e.pointerId);
    });
    area.addEventListener('pointermove', (e) => {
      if (e.pointerId === mid) { this.onMirrorDrag && this.onMirrorDrag(mside, e.clientX - mx, e.clientY - my); mx = e.clientX; my = e.clientY; return; }
      if (pinch.has(e.pointerId)) pinch.set(e.pointerId, [e.clientX, e.clientY]);
      if (pinch.size === 2) { const [a, b] = [...pinch.values()]; const d = Math.hypot(a[0] - b[0], a[1] - b[1]); this.look.zoom += (pd - d) * 0.05; pd = d; return; }
      if (e.pointerId !== p) return;
      this.look.dx += e.clientX - lx; this.look.dy += e.clientY - ly; lx = e.clientX; ly = e.clientY;
    });
    const up = (e) => { if (e.pointerId === mid) { mid = null; mside = null; this.onMirrorDragEnd && this.onMirrorDragEnd(); return; } pinch.delete(e.pointerId); if (e.pointerId !== p) return; p = null; this.look.active = false; };
    area.addEventListener('pointerup', up); area.addEventListener('pointercancel', up);
    area.addEventListener('wheel', (e) => { this.look.zoom += e.deltaY * 0.01; }, { passive: true });
    // mouse drag on desktop
  }
  bindKeys() {
    window.addEventListener('keydown', (e) => {
      if (e.repeat) return;
      this.keys.add(e.code);
      const map = { KeyE: 'shiftUp', KeyQ: 'shiftDown', Space: 'park', KeyC: 'cam', KeyL: 'lights', KeyZ: 'blinkL', KeyX: 'blinkR', KeyF: 'hazard', KeyR: 'retarder', KeyT: 'couple', Escape: 'pause', KeyP: 'pause', KeyM: 'mode', KeyV: 'mirrors', KeyI: 'engine', KeyG: 'goal' };
      if (map[e.code]) { this.edge(map[e.code]); e.preventDefault(); }
    });
    window.addEventListener('keyup', (e) => this.keys.delete(e.code));
    window.addEventListener('blur', () => this.keys.clear());
  }
  onOrient(e) {
    if (this.settings.steering !== 'tilt' || e.beta == null) return;
    const ang = (screen.orientation && screen.orientation.angle) || window.orientation || 90;
    let v = e.beta;
    if (ang === 270 || ang === -90) v = -v;
    if (this.tilt.base === null) this.tilt.base = v;
    this.tilt.value = clamp((v - this.tilt.base) / (32 / (this.settings.steerSens || 1)), -1, 1);
  }
  calibrateTilt() { this.tilt.base = null; }
  drawWheel() {
    const d = Math.round(this.wheelAngle * 1800 / Math.PI) / 10;
    if (d !== this._wd) { this._wd = d; this.wheelSvg.style.transform = `rotate(${d}deg)`; }
  }
  // every new session starts with the steering wheel centred
  resetSteering() {
    this.wheelAngle = 0; this.wheelHeld = false; this.state.steer = 0; this.kbSteer = 0; this.btnSteer = 0;
    if (this.wheelSvg) this.drawWheel();
    if (this.settings.steering === 'tilt') this.tilt.base = null;
    this.tilt.value = 0;
  }

  update(dt, speed = 0) {
    const k = this.keys, s = this.state;
    const real = this.settings.sim === 'real';
    // realistic self-centring: caster returns the wheel only while rolling forward
    const centre = real ? (speed > 0 ? 0.32 * speed : 0.04 * -speed) : 5.0;
    // steering
    let steer = 0;
    const kL = k.has('KeyA') || k.has('ArrowLeft'), kR = k.has('KeyD') || k.has('ArrowRight');
    if (this.settings.steering === 'wheel') {
      if (!this.wheelHeld && (real || this.settings.steerAssist !== false)) {
        const back = centre * dt;
        this.wheelAngle = Math.abs(this.wheelAngle) < back ? 0 : this.wheelAngle - Math.sign(this.wheelAngle) * back;
      }
      steer = this.wheelAngle / this.maxWheel();
      this.drawWheel();
    } else if (this.settings.steering === 'buttons') {
      const t = (s['btn1'] ? 1 : 0) - (s['btn-1'] ? 1 : 0);
      this.btnSteer = this.btnSteer || 0;
      const rate = (real ? 0.8 : 1.6) * (this.settings.steerSens || 1);
      if (t !== 0) this.btnSteer = clamp(this.btnSteer + t * rate * dt, -1, 1);
      else if (real) { const back = centre / this.maxWheel() * 3 * dt; this.btnSteer = Math.abs(this.btnSteer) < back ? 0 : this.btnSteer - Math.sign(this.btnSteer) * back; }
      else this.btnSteer *= Math.max(0, 1 - dt * 4);
      steer = this.btnSteer;
    } else steer = this.tilt.value;
    if (kL || kR) {
      this.kbSteer = this.kbSteer || 0;
      this.kbSteer = clamp(this.kbSteer + ((kR ? 1 : 0) - (kL ? 1 : 0)) * dt * 2.2, -1, 1);
      steer = this.kbSteer;
    } else if (this.kbSteer) { this.kbSteer *= Math.max(0, 1 - dt * 6); if (Math.abs(this.kbSteer) < 0.02) this.kbSteer = 0; steer = steer || this.kbSteer; }
    s.steer = clamp(steer, -1, 1);
    const kT = k.has('KeyW') || k.has('ArrowUp'), kB = k.has('KeyS') || k.has('ArrowDown');
    s.throttle = Math.max(s.tAccel || 0, kT ? 1 : 0);
    s.brake = Math.max(s.tBrake || 0, kB ? 1 : 0);
    s.horn = !!s.hornBtn || k.has('KeyH');
    s.clutch = Math.max(s.tClutch || 0, k.has('ShiftLeft') ? 1 : 0);
    return s;
  }
  setIndicators(p) {
    // only touch the DOM when something changed (per-frame DOM writes cost frames and input latency)
    const key = [p.parking, p.blinker, p.hazard, p.lights, p.retarder, p.auto, p.engineOn].join('|');
    if (key === this._indKey) return;
    this._indKey = key;
    this.parkBtn.classList.toggle('active', p.parking);
    this.blinkLBtn.classList.toggle('active', p.blinker === -1);
    this.blinkRBtn.classList.toggle('active', p.blinker === 1);
    this.hazardBtn.classList.toggle('active', p.hazard);
    this.lightsBtn.classList.toggle('active', p.lights);
    this.retBtn.classList.toggle('active', p.retarder > 0);
    this.retBtn.querySelector('.rlvl').textContent = p.retarder > 0 ? p.retarder : '';
    this.modeBtn.innerHTML = `<b>${p.auto ? 'A' : 'M'}</b>`;
    this.engineBtn.classList.toggle('active', p.engineOn);
  }
  showCouple(mode) {
    // mode: null | 'couple' | 'decouple'
    const b = this.coupleBtn;
    if (mode === this._coupleMode) return;
    this._coupleMode = mode;
    b.style.display = mode ? '' : 'none';
    const L = { couple: 'ENGATAR', decouple: 'DESENGATAR', lines: 'LIGAR AR/LUZ', linesOff: 'DESLIGAR AR/LUZ', legsUp: 'SUBIR APOIOS', legsDown: 'BAIXAR APOIOS', legsBusy: 'APOIOS…' };
    if (mode) b.querySelector('span').textContent = L[mode] || mode;
    b.classList.toggle('ready', mode === 'couple' || mode === 'lines' || mode === 'legsUp');
  }
}
