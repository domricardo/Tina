// HUD: gauge cluster, minimap with route target, mission bar, nav arrow, toasts, speed limit sign.
import { clamp, fmtTime } from './util.js';
import { RING } from './world.js';

export class HUD {
  constructor(game) {
    this.game = game;
    this.root = document.getElementById('hud');
    this.cluster = document.getElementById('cluster');
    this.cctx = this.cluster.getContext('2d');
    this.mini = document.getElementById('minimap');
    this.mctx = this.mini.getContext('2d');
    this.bar = document.getElementById('mission-bar');
    this.toasts = document.getElementById('toasts');
    this.limitEl = document.getElementById('limit-sign');
    this.navEl = document.getElementById('nav');
    this.fpsEl = document.getElementById('fps');
    this.hintEl = document.getElementById('hint');
    this.t = 0;
    this.dpr = Math.min(2, window.devicePixelRatio || 1);
  }
  resize() {
    this.dpr = Math.min(2.5, window.devicePixelRatio || 1);
    for (const c of [this.cluster, this.mini]) {
      const r = c.getBoundingClientRect();
      c.width = Math.max(1, Math.round(r.width * this.dpr)); c.height = Math.max(1, Math.round(r.height * this.dpr));
    }
    // mirror-aware placement of minimap
    const mr = this.game.mirrors.rect;
    const H = window.innerHeight;
    const m = Math.round(H * 0.02);
    document.documentElement.style.setProperty('--mirror-w', (this.game.settings.hudMirrors ? mr.w + m * 2 : m) + 'px');
    document.documentElement.style.setProperty('--mirror-h', mr.h + 'px');
    // labels under the HUD mirrors
    if (!this.mLab) {
      this.mLab = ['ESQUERDO', 'DIREITO'].map(t => { const d = document.createElement('div'); d.className = 'mirror-label'; d.textContent = t; document.getElementById('hud').appendChild(d); return d; });
    }
    const on = this.game.settings.hudMirrors;
    this.mLab.forEach((d, i) => {
      d.style.display = on ? '' : 'none';
      d.style.width = mr.w + 'px'; d.style.top = (m + mr.h + 3) + 'px';
      d.style.left = i === 0 ? m + 'px' : ''; d.style.right = i === 1 ? m + 'px' : '';
    });
  }
  buildMap(world) {
    const S = 1200, c = document.createElement('canvas'); c.width = S; c.height = S;
    const x = c.getContext('2d');
    const tx = (v) => v + 600, tz = (v) => 600 - v; // north (+z) up
    x.fillStyle = '#2f3d2a'; x.fillRect(0, 0, S, S);
    x.fillStyle = '#3b4a35';
    for (const a of world.mapAreas) { x.fillStyle = a.type === 'lot' ? '#4a4f55' : '#5b5e60'; x.fillRect(tx(a.x0), tz(a.z1), a.x1 - a.x0, a.z1 - a.z0); }
    x.lineCap = 'round'; x.lineJoin = 'round';
    const road = (r, col, extra) => {
      x.strokeStyle = col; x.lineWidth = r.width + extra; x.beginPath();
      r.pts.forEach((p, i) => i ? x.lineTo(tx(p[0]), tz(p[1])) : x.moveTo(tx(p[0]), tz(p[1])));
      if (r.closed) x.closePath(); x.stroke();
    };
    for (const r of world.mapRoads) road(r, '#1d2023', 6);
    for (const r of world.mapRoads) road(r, '#6d737a', 0);
    x.fillStyle = '#2f3d2a'; x.beginPath(); x.arc(tx(0), tz(0), 16, 0, 7); x.fill();
    for (const b of world.mapBuildings) { x.fillStyle = b.kind === 'metal' ? '#8b98a6' : '#a59a8a'; x.fillRect(tx(b.x0), tz(b.z1), b.x1 - b.x0, b.z1 - b.z0); }
    this.mapCanvas = c;
  }
  toast(msg, kind = '') {
    const el = document.createElement('div');
    el.className = 'toast ' + kind; el.textContent = msg;
    this.toasts.appendChild(el);
    setTimeout(() => el.classList.add('out'), 2200);
    setTimeout(() => el.remove(), 2800);
    while (this.toasts.children.length > 4) this.toasts.firstChild.remove();
  }
  // floating score change next to the mission score, plus a coloured screen-edge flash
  scorePop(delta, label) {
    const box = this.bar.querySelector('.spops'); if (!box) return;
    const el = document.createElement('div');
    el.className = 'spop ' + (delta < 0 ? 'neg' : 'pos');
    el.textContent = (delta > 0 ? '+' : '−') + Math.abs(Math.round(delta)) + (label ? '  ' + label : '');
    box.appendChild(el); setTimeout(() => el.remove(), 1400);
    const sc = this.bar.querySelector('.mscore');
    if (delta < 0) { sc.classList.remove('bump'); void sc.offsetWidth; sc.classList.add('bump'); }
    this.flash(delta < 0 ? 'hit' : 'good');
  }
  flash(kind) {
    const v = this.vig || (this.vig = document.getElementById('vignette'));
    v.classList.remove('hit', 'good'); void v.offsetWidth; v.classList.add(kind);
  }
  banner(top, title, sub, kind = '') {
    const b = document.getElementById('banner');
    b.querySelector('small').textContent = top || ''; b.querySelector('b').textContent = title || ''; b.querySelector('span').textContent = sub || '';
    b.className = ''; void b.offsetWidth; b.className = 'show ' + kind;
  }
  hint(msg) {
    if (this._hint === msg) return;
    this._hint = msg;
    this.hintEl.textContent = msg || '';
    this.hintEl.style.display = msg ? '' : 'none';
  }
  setMission(title) {
    this.bar.style.display = title ? '' : 'none';
    this.bar.querySelector('.mt').textContent = title || '';
  }
  update(dt, g) {
    this.t += dt;
    const p = g.phys;
    // DOM writes only when a value changes (each write forces style/layout work in the WebView)
    const q = this._q || (this._q = { mo: this.bar.querySelector('.mo'), mtime: this.bar.querySelector('.mtime'), mscore: this.bar.querySelector('.mscore'), arr: this.navEl.querySelector('.arr'), nd: this.navEl.querySelector('.nd'), nl: this.navEl.querySelector('.nl') });
    const txt = (el, v) => { v = String(v); if (el._t !== v) { el._t = v; el.textContent = v; } };
    const cls = (el, c, on) => { const k = '_c' + c; if (el[k] !== on) { el[k] = on; el.classList.toggle(c, on); } };
    const sty = (el, k, v) => { const kk = '_s' + k; if (el[kk] !== v) { el[kk] = v; el.style[k] = v; } };
    // mission bar
    const run = g.mission;
    if (run) {
      txt(q.mo, run.objective);
      const lim = run.def.timeLimit;
      txt(q.mtime, lim ? fmtTime(lim - run.time) : fmtTime(run.time));
      cls(q.mtime, 'warn', !!lim && lim - run.time < 60);
      txt(q.mscore, Math.max(0, Math.round(run.score)));
    } else if (g.free) {
      txt(q.mo, `Modo livre • ${(g.free.dist / 1000).toFixed(1)} km • +${Math.round(g.free.earn)} €`);
      txt(q.mtime, fmtTime(g.free.time));
      txt(q.mscore, '');
    }
    // speed limit
    const lim = g.world.speedLimitAt(p.x, p.z);
    if (lim !== this._lim) { this._lim = lim; this.limitEl.textContent = lim; }
    cls(this.limitEl, 'over', p.speedKmh > lim + 3);
    // nav arrow
    const tgt = run ? run.target : null;
    if (tgt) {
      sty(this.navEl, 'display', '');
      const dx = tgt.x - p.x, dz = tgt.z - p.z;
      const ang = Math.atan2(dx, dz) - p.h; // relative, left positive
      sty(q.arr, 'transform', `rotate(${Math.round(-ang * 180 / Math.PI)}deg)`);
      const dist = Math.hypot(dx, dz);
      txt(q.nd, dist > 1000 ? (dist / 1000).toFixed(1) + ' km' : Math.round(dist) + ' m');
      txt(q.nl, tgt.label);
    } else sty(this.navEl, 'display', 'none');
    this.frameCount = (this.frameCount || 0) + 1;
    if (this.frameCount % 2 === 0) this.drawCluster(p, g);
    if (this.frameCount % 2 === 1) this.drawMinimap(p, g, tgt);
  }
  drawCluster(p, g) {
    const c = this.cctx, W = this.cluster.width, H = this.cluster.height, d = this.dpr;
    c.setTransform(1, 0, 0, 1, 0, 0); c.clearRect(0, 0, W, H);
    c.scale(d, d);
    const w = W / d, h = H / d;
    // panel
    c.fillStyle = 'rgba(10,12,16,0.72)';
    rr(c, 0, 0, w, h, 16); c.fill();
    c.strokeStyle = 'rgba(255,255,255,0.08)'; c.lineWidth = 1; rr(c, 0.5, 0.5, w - 1, h - 1, 16); c.stroke();
    const cx = h * 0.52, cy = h * 0.55, r = h * 0.4;
    // rpm arc
    const a0 = Math.PI * 0.8, a1 = Math.PI * 2.2;
    c.lineCap = 'round';
    c.lineWidth = 7; c.strokeStyle = 'rgba(255,255,255,0.1)'; c.beginPath(); c.arc(cx, cy, r, a0, a1); c.stroke();
    c.strokeStyle = 'rgba(255,59,48,0.5)'; c.beginPath(); c.arc(cx, cy, r, a0 + (a1 - a0) * 0.86, a1); c.stroke();
    const rf = clamp(p.rpm / 2500, 0, 1);
    const grad = c.createLinearGradient(cx - r, 0, cx + r, 0); grad.addColorStop(0, '#ffb15c'); grad.addColorStop(1, '#ff5a1a');
    c.strokeStyle = p.rpm > 2000 ? '#ff3b30' : grad; c.beginPath(); c.arc(cx, cy, r, a0, a0 + (a1 - a0) * rf); c.stroke();
    // eco band
    c.lineWidth = 2.5; c.strokeStyle = '#34c759'; c.beginPath(); c.arc(cx, cy, r - 7, a0 + (a1 - a0) * (1000 / 2500), a0 + (a1 - a0) * (1450 / 2500)); c.stroke();
    c.fillStyle = '#fff'; c.textAlign = 'center'; c.textBaseline = 'middle';
    c.font = `800 ${Math.round(h * 0.3)}px 'Barlow Condensed', Roboto, sans-serif`;
    c.fillText(p.gearLabel, cx, cy - 2);
    c.font = `600 ${Math.round(h * 0.11)}px 'Barlow Condensed', Roboto, sans-serif`; c.fillStyle = '#9aa4ae';
    if (!p.engineOn) { c.fillStyle = '#ff3b30'; c.fillText(p.cranking > 0 ? 'A ARRANCAR' : 'MOTOR OFF', cx, cy + r * 0.62); }
    else c.fillText(Math.round(p.rpm) + ' rpm', cx, cy + r * 0.62);
    // speed
    const sx = h * 1.05 + (w - h * 1.05) * 0.32;
    c.textAlign = 'center';
    c.font = `800 ${Math.round(h * 0.46)}px 'Barlow Condensed', Roboto, sans-serif`; c.fillStyle = '#fff';
    c.fillText(Math.round(p.speedKmh), sx, h * 0.44);
    c.font = `600 ${Math.round(h * 0.12)}px 'Barlow Condensed', Roboto, sans-serif`; c.fillStyle = '#9aa4ae';
    c.fillText('km/h', sx, h * 0.74);
    c.fillText((p.auto ? 'AUTO' : 'MANUAL') + (p.limiter ? ' • LIM' : ''), sx, h * 0.88);
    // air pressure gauge (bar)
    const aw = h * 0.5, ax = sx - aw / 2, ay = h * 0.06;
    c.fillStyle = 'rgba(255,255,255,0.1)'; c.fillRect(ax, ay, aw, h * 0.035);
    c.fillStyle = p.air < 5.5 ? '#ff3b30' : '#34c759'; c.fillRect(ax, ay, aw * clamp(p.air / 8.5, 0, 1), h * 0.035);
    c.font = `700 ${Math.round(h * 0.085)}px 'Barlow Condensed', Roboto, sans-serif`; c.fillStyle = p.air < 5.5 ? '#ff6b60' : '#9aa4ae';
    c.textAlign = 'left'; c.fillText(p.air.toFixed(1) + ' bar', ax + aw + 4, ay + h * 0.02); c.textAlign = 'center';
    // indicators column
    const ix = w - (w - h * 1.05) * 0.3, iy = h * 0.2, gap = h * 0.2;
    const icon = (x, y, on, col, txt) => {
      c.fillStyle = on ? col : 'rgba(255,255,255,0.08)';
      rr(c, x - h * 0.13, y - h * 0.08, h * 0.26, h * 0.16, 4); c.fill();
      c.fillStyle = on ? '#000' : 'rgba(255,255,255,0.35)'; c.font = `800 ${Math.round(h * 0.1)}px 'Barlow Condensed', Roboto, sans-serif`; c.fillText(txt, x, y + 1);
    };
    const blink = Math.floor(this.t * 2.6) % 2 === 0;
    icon(ix - h * 0.3, iy, p.parking, '#ff3b30', 'P');
    icon(ix, iy, p.retarder > 0, '#0a84ff', 'R' + (p.retarder || ''));
    icon(ix - h * 0.3, iy + gap, (p.blinker === -1 || p.hazard) && blink, '#34c759', '◀');
    icon(ix, iy + gap, (p.blinker === 1 || p.hazard) && blink, '#34c759', '▶');
    icon(ix - h * 0.3, iy + gap * 2, p.lights, '#34c759', 'LUZ');
    icon(ix, iy + gap * 2, p.trailer && p.trailer.attached, '#ffcc00', 'REB');
    // damage bars
    const bw = h * 0.56, by = iy + gap * 3 - h * 0.02;
    const bar = (y, v, label) => {
      c.fillStyle = 'rgba(255,255,255,0.1)'; c.fillRect(ix - h * 0.43, y, bw, h * 0.045);
      c.fillStyle = v > 60 ? '#ff3b30' : v > 25 ? '#ffcc00' : '#34c759'; c.fillRect(ix - h * 0.43, y, bw * (1 - v / 100), h * 0.045);
    };
    bar(by, p.damage); bar(by + h * 0.07, p.trailerDamage);
  }
  drawMinimap(p, g, tgt) {
    const c = this.mctx, W = this.mini.width, H = this.mini.height;
    if (W < 8 || H < 8) return;
    if (!this.mapCanvas) return;
    c.setTransform(1, 0, 0, 1, 0, 0);
    c.clearRect(0, 0, W, H);
    c.save();
    c.beginPath(); c.arc(W / 2, H / 2, W / 2 - 2, 0, Math.PI * 2); c.clip();
    const scale = (W / 200) * (1 - clamp(p.speedKmh / 90, 0, 1) * 0.4); // px per metre
    const cx = W / 2, cy = H / 2 + H * 0.15;
    const fx = Math.sin(p.h), fz = Math.cos(p.h), rx = -Math.cos(p.h), rz = Math.sin(p.h);
    const S = (x, z) => { const dx = x - p.x, dz = z - p.z; return [cx + scale * (rx * dx + rz * dz), cy - scale * (fx * dx + fz * dz)]; };
    c.setTransform(scale * rx, -scale * fx, -scale * rz, scale * fz,
      cx + scale * (rx * (-600 - p.x) + rz * (600 - p.z)), cy - scale * (fx * (-600 - p.x) + fz * (600 - p.z)));
    c.drawImage(this.mapCanvas, 0, 0);
    c.setTransform(1, 0, 0, 1, 0, 0);
    const rect = (x, z, h, w, l, col) => { const [sx, sy] = S(x, z); c.save(); c.translate(sx, sy); c.rotate(p.h - h); c.fillStyle = col; c.fillRect(-w / 2 * scale, -l / 2 * scale, w * scale, l * scale); c.restore(); };
    if (g.mission && g.mission.def.park && g.mission.zoneObj && g.mission.zoneObj.visible) { const z = g.mission.def.park; rect(z.x, z.z, z.h, z.w, z.l, 'rgba(52,199,89,0.85)'); }
    if (tgt) {
      const [tx, ty] = S(tgt.x, tgt.z);
      c.strokeStyle = 'rgba(53,208,255,0.9)'; c.lineWidth = 2 * this.dpr; c.setLineDash([5 * this.dpr, 4 * this.dpr]);
      c.beginPath(); c.moveTo(cx, cy); c.lineTo(tx, ty); c.stroke(); c.setLineDash([]);
      c.fillStyle = '#35d0ff'; c.beginPath(); c.arc(tx, ty, 5 * this.dpr, 0, 7); c.fill();
    }
    for (const car of g.traffic.cars) { const dx = car.x - p.x, dz = car.z - p.z; if (dx * dx + dz * dz < 160 * 160) rect(car.x, car.z, car.h, 2, car.len, '#e6e6e6'); }
    for (const L of g.world.lights) {
      const dx = L.x - p.x, dz = L.z - p.z; if (dx * dx + dz * dz > 200 * 200) continue;
      const col = (s) => s === 'g' ? '#34c759' : s === 'y' ? '#ffcc00' : '#ff3b30';
      rect(L.x, L.z, 0, 1.5, 9, col(L.state.ns)); rect(L.x, L.z, Math.PI / 2, 1.5, 9, col(L.state.ew));
    }
    const t = p.trailer;
    if (t) rect(t.kx - Math.sin(t.h) * 5.2, t.kz - Math.cos(t.h) * 5.2, t.h, 2.6, 13.6, t.attached ? '#ffcc00' : '#c9a400');
    rect(p.x + Math.sin(p.h) * (p.L / 2 + 0.2), p.z + Math.cos(p.h) * (p.L / 2 + 0.2), p.h, 2.5, p.L + 2.5, '#ff7a1a');
    c.restore();
    // player arrow
    c.save(); c.translate(cx, cy - (p.L + 4) * scale);
    c.fillStyle = '#ff7a1a'; c.strokeStyle = '#fff'; c.lineWidth = 1.5 * this.dpr;
    const s = W * 0.035;
    c.beginPath(); c.moveTo(0, -s * 1.4); c.lineTo(s, s * 0.6); c.lineTo(-s, s * 0.6); c.closePath(); c.fill(); c.stroke();
    c.restore();
    c.strokeStyle = 'rgba(255,255,255,0.25)'; c.lineWidth = 3; c.beginPath(); c.arc(W / 2, H / 2, W / 2 - 2, 0, 7); c.stroke();
    // north marker on rim
    const [nx, ny] = [-(rz * 1), -(fz * 1)]; // screen dir of world +z: (rz, -fz)
    const len = Math.hypot(rz, fz) || 1;
    c.fillStyle = '#ff3b30'; c.font = `800 ${Math.round(W * 0.1)}px 'Barlow Condensed', Roboto, sans-serif`; c.textAlign = 'center'; c.textBaseline = 'middle';
    c.fillText('N', W / 2 + (rz / len) * (W / 2 - W * 0.09), H / 2 - (fz / len) * (H / 2 - W * 0.09));
  }
}
function rr(c, x, y, w, h, r) {
  c.beginPath(); c.moveTo(x + r, y); c.arcTo(x + w, y, x + w, y + h, r); c.arcTo(x + w, y + h, x, y + h, r); c.arcTo(x, y + h, x, y, r); c.arcTo(x, y, x + w, y, r); c.closePath();
}
