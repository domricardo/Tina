// Training dynamics: kerb-strike detection, reverse guide lines, run recording and the
// top-down replay drawn on the results screen.
import * as THREE from 'three';
import { obbCorners, makeOBB } from './util.js';

// ---------------------------------------------------------------- kerbs
// Checks every wheel group against sidewalks (axis-aligned rects) and kerbed islands (circles).
export class CurbChecker {
  constructor(world) { this.world = world; this.cool = { f: 0, r: 0, t: 0 }; this.on = { f: false, r: false, t: false }; }
  hit(x, z) {
    for (const c of this.world.curbCircles || []) if (Math.hypot(x - c.x, z - c.z) < c.r) return true;
    for (const r of this.world.curbRects || []) if (x > r[0] && x < r[2] && z > r[1] && z < r[3]) return true;
    return false;
  }
  // returns list of {group, x, z} newly mounted this frame
  update(dt, p) {
    const out = [];
    for (const k in this.cool) this.cool[k] = Math.max(0, this.cool[k] - dt);
    if (Math.abs(p.v) < 0.2) return out;
    const s = Math.sin(p.h), c = Math.cos(p.h), rx = -c, rz = s, tw = 1.05;
    const groups = {
      f: [[p.x + s * p.L, p.z + c * p.L]],
      r: [[p.x, p.z]],
    };
    const t = p.trailer;
    if (t && t.attached) {
      const ts = Math.sin(t.h), tc = Math.cos(t.h);
      groups.t = [-1.3, 0, 1.3].map(o => [t.ax + ts * o, t.az + tc * o]);
      groups.t.rx = -tc; groups.t.rz = ts;
    }
    for (const g in groups) {
      const pts = groups[g], gx = pts.rx !== undefined ? pts.rx : rx, gz = pts.rz !== undefined ? pts.rz : rz;
      let hitAt = null;
      for (const [x, z] of pts) for (const side of [-1, 1]) {
        const wx = x + gx * tw * side, wz = z + gz * tw * side;
        if (this.hit(wx, wz)) { hitAt = [wx, wz]; break; }
      }
      const was = this.on[g];
      this.on[g] = !!hitAt;
      if (hitAt && !was && this.cool[g] <= 0) { this.cool[g] = 3; out.push({ group: g, x: hitAt[0], z: hitAt[1] }); }
    }
    return out;
  }
}

// ---------------------------------------------------------------- reverse guide
// Predicts where the trailer's rear corners (or the tractor's, without a trailer) will travel
// if the current steering angle is held while reversing, and draws two ribbons on the ground.
const N = 70, DS = 0.3;
export class ReverseGuide {
  constructor(scene) {
    this.geo = new THREE.BufferGeometry();
    this.pos = new Float32Array(2 * (N + 1) * 2 * 3);
    this.col = new Float32Array(2 * (N + 1) * 2 * 4);
    this.geo.setAttribute('position', new THREE.BufferAttribute(this.pos, 3).setUsage(THREE.DynamicDrawUsage));
    this.geo.setAttribute('color', new THREE.BufferAttribute(this.col, 4));
    const idx = [];
    for (let l = 0; l < 2; l++) for (let i = 0; i < N; i++) { const b = l * (N + 1) * 2 + i * 2; idx.push(b, b + 1, b + 2, b + 1, b + 3, b + 2); }
    this.geo.setIndex(idx);
    // colour fades along the path: near = yellow, far = transparent
    for (let l = 0; l < 2; l++) for (let i = 0; i <= N; i++) for (let k = 0; k < 2; k++) {
      const o = ((l * (N + 1) + i) * 2 + k) * 4, a = 0.85 * (1 - i / N);
      this.col[o] = 1; this.col[o + 1] = 0.82; this.col[o + 2] = 0.1; this.col[o + 3] = a;
    }
    this.mesh = new THREE.Mesh(this.geo, new THREE.MeshBasicMaterial({ vertexColors: true, transparent: true, depthWrite: false, fog: false, side: THREE.DoubleSide }));
    this.mesh.frustumCulled = false; this.mesh.visible = false; this.mesh.renderOrder = 5;
    scene.add(this.mesh);
    this.a = [new Array(N + 1), new Array(N + 1)];
  }
  update(p, show, heightAt) {
    this.mesh.visible = show;
    if (!show) return;
    let x = p.x, z = p.z, h = p.h;
    const k = Math.tan(p.steer) / p.L;
    const t = p.trailer && p.trailer.attached ? p.trailer : null;
    let ax = t ? t.ax : 0, az = t ? t.az : 0, th = t ? t.h : 0;
    const back = t ? t.length - t.front - t.Lt : p.ro + 0.2, hw = t ? t.width / 2 : 1.25;
    const L = this.a[0], R = this.a[1];
    for (let i = 0; i <= N; i++) {
      let cx, cz, hh;
      if (t) { cx = ax - Math.sin(th) * back; cz = az - Math.cos(th) * back; hh = th; }
      else { cx = x - Math.sin(h) * back; cz = z - Math.cos(h) * back; hh = h; }
      const rx = -Math.cos(hh), rz = Math.sin(hh);
      L[i] = [cx - rx * hw, cz - rz * hw]; R[i] = [cx + rx * hw, cz + rz * hw];
      // advance one step backwards
      h += -DS * k; x -= Math.sin(h) * DS; z -= Math.cos(h) * DS;
      if (t) {
        const hx = x + Math.sin(h) * p.hitch, hz = z + Math.cos(h) * p.hitch;
        const dx = ax - hx, dz = az - hz, len = Math.hypot(dx, dz) || 1;
        ax = hx + dx / len * t.Lt; az = hz + dz / len * t.Lt;
        th = Math.atan2(hx - ax, hz - az);
      }
    }
    const w = 0.09;
    let o = 0;
    for (const line of [L, R]) for (let i = 0; i <= N; i++) {
      const a = line[Math.max(0, i - 1)], b = line[Math.min(N, i + 1)];
      let dx = b[0] - a[0], dz = b[1] - a[1]; const l = Math.hypot(dx, dz) || 1; dx /= l; dz /= l;
      const [px, pz] = line[i], y = (heightAt ? heightAt(px, pz) : 0) + 0.13;
      this.pos[o++] = px - dz * w; this.pos[o++] = y; this.pos[o++] = pz + dx * w;
      this.pos[o++] = px + dz * w; this.pos[o++] = y; this.pos[o++] = pz - dx * w;
    }
    this.geo.attributes.position.needsUpdate = true;
  }
}

// ---------------------------------------------------------------- recording
export class Recorder {
  constructor() { this.track = []; this.marks = []; this.t = 0; }
  update(dt, p) {
    this.t += dt;
    if (this.t < 0.2 && this.track.length) return;
    this.t = 0;
    const t = p.trailer;
    this.track.push([p.x, p.z, p.h, t ? t.ax : 0, t ? t.az : 0, t ? t.h : 0, t && t.attached ? 1 : 0, p.v < -0.05 ? 1 : 0]);
    if (this.track.length > 6000) this.track.splice(0, 1000);
  }
  mark(type, x, z) { this.marks.push({ type, x, z }); }
}

// draws the run seen from above: surroundings, zone, cones, obstacles, paths and final pose
export function drawReplay(canvas, data) {
  const { track, marks, zone, cones, obstacles, colliders, dims } = data;
  const dpr = Math.min(2, window.devicePixelRatio || 1);
  const W = canvas.clientWidth || 320, H = canvas.clientHeight || 220;
  canvas.width = W * dpr; canvas.height = H * dpr;
  const c = canvas.getContext('2d');
  c.setTransform(dpr, 0, 0, dpr, 0, 0);
  c.fillStyle = '#12161b'; c.fillRect(0, 0, W, H);
  if (!track.length) return;
  // bounds
  let x0 = 1e9, x1 = -1e9, z0 = 1e9, z1 = -1e9;
  const grow = (x, z) => { x0 = Math.min(x0, x); x1 = Math.max(x1, x); z0 = Math.min(z0, z); z1 = Math.max(z1, z); };
  for (const s of track) { grow(s[0], s[1]); if (s[6]) grow(s[3], s[4]); }
  if (zone) for (const [x, z] of obbCorners(makeOBB(zone.x, zone.z, zone.w / 2, zone.l / 2, zone.h))) grow(x, z);
  for (const [x, z] of cones || []) grow(x, z);
  const pad = 12; x0 -= pad; x1 += pad; z0 -= pad; z1 += pad;
  // keep the aspect: north (+z) up
  const sc = Math.min(W / (x1 - x0), H / (z1 - z0));
  const ox = (W - (x1 - x0) * sc) / 2, oz = (H - (z1 - z0) * sc) / 2;
  // x is mirrored so the picture matches the driver's left/right (+X is west)
  const P = (x, z) => [ox + (x1 - x) * sc, oz + (z1 - z) * sc];
  const poly = (pts, fill, stroke, lw = 1) => {
    c.beginPath(); pts.forEach(([x, z], i) => { const [u, v] = P(x, z); i ? c.lineTo(u, v) : c.moveTo(u, v); }); c.closePath();
    if (fill) { c.fillStyle = fill; c.fill(); } if (stroke) { c.strokeStyle = stroke; c.lineWidth = lw; c.stroke(); }
  };
  // 5 m grid
  c.strokeStyle = 'rgba(255,255,255,0.04)'; c.lineWidth = 1;
  for (let gx = Math.ceil(x0 / 5) * 5; gx < x1; gx += 5) { const [u] = P(gx, 0); c.beginPath(); c.moveTo(u, 0); c.lineTo(u, H); c.stroke(); }
  for (let gz = Math.ceil(z0 / 5) * 5; gz < z1; gz += 5) { const [, v] = P(0, gz); c.beginPath(); c.moveTo(0, v); c.lineTo(W, v); c.stroke(); }
  // surroundings: static colliders (buildings, docks, barriers)
  for (const o of colliders || []) {
    if (o.type === 'circle') { const [u, v] = P(o.x, o.z); c.fillStyle = 'rgba(160,170,180,0.35)'; c.beginPath(); c.arc(u, v, Math.max(1.5, o.r * sc), 0, 7); c.fill(); }
    else poly(obbCorners(o), 'rgba(120,130,140,0.35)', 'rgba(170,180,190,0.4)');
  }
  for (const o of obstacles || []) poly(obbCorners(o), 'rgba(90,120,170,0.55)', 'rgba(140,170,220,0.8)');
  if (zone) poly(obbCorners(makeOBB(zone.x, zone.z, zone.w / 2, zone.l / 2, zone.h)), 'rgba(52,199,89,0.18)', '#34c759', 1.5);
  for (const [x, z] of cones || []) { const [u, v] = P(x, z); c.fillStyle = '#ff7a1a'; c.beginPath(); c.arc(u, v, Math.max(1.6, 0.3 * sc), 0, 7); c.fill(); }
  // paths: tractor (blue) and trailer axle (orange); reversing sections drawn thicker
  const path = (ix, iz, col, need) => {
    c.strokeStyle = col; c.lineCap = 'round';
    for (let i = 1; i < track.length; i++) {
      const a = track[i - 1], b = track[i];
      if (need && (!a[6] || !b[6])) continue;
      c.lineWidth = b[7] ? 2.6 : 1.4;
      const [u0, v0] = P(a[ix], a[iz]), [u1, v1] = P(b[ix], b[iz]);
      c.beginPath(); c.moveTo(u0, v0); c.lineTo(u1, v1); c.stroke();
    }
  };
  path(0, 1, 'rgba(53,208,255,0.9)', false);
  path(3, 4, 'rgba(255,138,31,0.95)', true);
  // final pose
  const s = track[track.length - 1];
  const box = (cx, cz, h, back, front, hw) => { const sn = Math.sin(h), cs = Math.cos(h), rx = -cs, rz = sn; return [[cx + sn * front + rx * hw, cz + cs * front + rz * hw], [cx + sn * front - rx * hw, cz + cs * front - rz * hw], [cx - sn * back - rx * hw, cz - cs * back - rz * hw], [cx - sn * back + rx * hw, cz - cs * back + rz * hw]]; };
  poly(box(s[0], s[1], s[2], dims.ro, dims.L + dims.fo, 1.25), 'rgba(53,208,255,0.35)', '#35d0ff', 1.5);
  if (s[6]) poly(box(s[3], s[4], s[5], dims.tBack, dims.tFront, 1.28), 'rgba(255,138,31,0.3)', '#ff8a1f', 1.5);
  // fault markers
  for (const m of marks) {
    const [u, v] = P(m.x, m.z);
    c.fillStyle = m.type === 'curb' ? '#ffcc00' : m.type === 'cone' ? '#ff7a1a' : '#ff3b30';
    c.beginPath(); c.arc(u, v, 4.5, 0, 7); c.fill();
    c.strokeStyle = '#000'; c.lineWidth = 1; c.stroke();
  }
  // legend
  c.font = '600 10px Inter, Roboto, sans-serif'; c.textBaseline = 'middle';
  const leg = [['#35d0ff', 'Trator'], ['#ff8a1f', 'Reboque (grosso = ré)'], ['#ff3b30', 'Colisão'], ['#ffcc00', 'Passeio']];
  const rows = [[]]; let lx = 8;
  for (const l of leg) { const w = c.measureText(l[1]).width + 24; if (lx + w > W - 4 && rows[rows.length - 1].length) { rows.push([]); lx = 8; } rows[rows.length - 1].push([l, lx]); lx += w; }
  rows.forEach((r, i) => { const y = H - 8 - (rows.length - 1 - i) * 14; for (const [[col, txt], x] of r) { c.fillStyle = col; c.fillRect(x, y - 4, 8, 8); c.fillStyle = '#c9d2db'; c.fillText(txt, x + 11, y); } });
}
