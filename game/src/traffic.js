// AI traffic on the ring motorway: lane-following cars & vans with IDM car-following,
// they brake for the player's rig and each other.
import * as THREE from 'three';
import { RoundedBoxGeometry } from 'three/examples/jsm/geometries/RoundedBoxGeometry.js';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { roundedRectPts, RING } from './world.js';
import { makeOBB, mulberry32, clamp, wrapAngle } from './util.js';

class Lane {
  constructor(half, r, reverse) {
    let pts = roundedRectPts(half, r, 24);
    if (reverse) pts = pts.slice().reverse();
    this.pts = pts;
    this.cum = [0];
    for (let i = 1; i <= pts.length; i++) {
      const a = pts[i - 1], b = pts[i % pts.length];
      this.cum.push(this.cum[i - 1] + Math.hypot(b[0] - a[0], b[1] - a[1]));
    }
    this.length = this.cum[pts.length];
  }
  sample(s, out) {
    s = ((s % this.length) + this.length) % this.length;
    let lo = 0, hi = this.pts.length;
    while (hi - lo > 1) { const m = (lo + hi) >> 1; if (this.cum[m] <= s) lo = m; else hi = m; }
    const a = this.pts[lo], b = this.pts[(lo + 1) % this.pts.length];
    const t = (s - this.cum[lo]) / (this.cum[lo + 1] - this.cum[lo]);
    out.x = a[0] + (b[0] - a[0]) * t; out.z = a[1] + (b[1] - a[1]) * t;
    out.h = Math.atan2(b[0] - a[0], b[1] - a[1]);
    return out;
  }
  // project a world point to s (approx) — returns {s, d}
  project(x, z) {
    let best = 1e9, bs = 0;
    for (let i = 0; i < this.pts.length; i++) {
      const a = this.pts[i], b = this.pts[(i + 1) % this.pts.length];
      const dx = b[0] - a[0], dz = b[1] - a[1];
      const L2 = dx * dx + dz * dz;
      const t = clamp(((x - a[0]) * dx + (z - a[1]) * dz) / L2, 0, 1);
      const px = a[0] + dx * t, pz = a[1] + dz * t;
      const d = Math.hypot(x - px, z - pz);
      if (d < best) { best = d; bs = this.cum[i] + Math.sqrt(L2) * t; }
    }
    return { s: bs, d: best };
  }
}

function carGeometry(kind) {
  const parts = { paint: [], dark: [], glass: [], light: [], red: [] };
  const add = (k, g, x, y, z) => { g.translate(x, y, z); parts[k].push(g.index ? g.toNonIndexed() : g); };
  if (kind === 'van') {
    add('paint', new RoundedBoxGeometry(1.95, 1.75, 5.2, 2, 0.12), 0, 1.35, 0);
    add('glass', new THREE.BoxGeometry(1.9, 0.6, 0.05), 0, 1.75, 2.58);
    add('glass', new THREE.BoxGeometry(1.97, 0.5, 1.0), 0, 1.8, 1.9);
  } else {
    add('paint', new RoundedBoxGeometry(1.8, 0.7, 4.4, 2, 0.15), 0, 0.72, 0);
    add('paint', new RoundedBoxGeometry(1.6, 0.6, 2.2, 2, 0.2), 0, 1.3, -0.2);
    add('glass', new THREE.BoxGeometry(1.62, 0.5, 2.0), 0, 1.32, -0.2);
  }
  const len = kind === 'van' ? 5.2 : 4.4;
  for (const sx of [-1, 1]) for (const sz of [-1, 1]) {
    const w = new THREE.CylinderGeometry(0.34, 0.34, 0.24, 14); w.rotateZ(Math.PI / 2);
    add('dark', w, sx * 0.82, 0.34, sz * (len / 2 - 0.85));
  }
  add('light', new THREE.BoxGeometry(0.35, 0.12, 0.05), 0.6, kind === 'van' ? 0.9 : 0.75, len / 2 + 0.01);
  add('light', new THREE.BoxGeometry(0.35, 0.12, 0.05), -0.6, kind === 'van' ? 0.9 : 0.75, len / 2 + 0.01);
  add('red', new THREE.BoxGeometry(0.35, 0.12, 0.05), 0.6, kind === 'van' ? 0.9 : 0.85, -len / 2 - 0.01);
  add('red', new THREE.BoxGeometry(0.35, 0.12, 0.05), -0.6, kind === 'van' ? 0.9 : 0.85, -len / 2 - 0.01);
  add('dark', new THREE.BoxGeometry(1.84, 0.25, 0.2), 0, 0.42, len / 2 - 0.05);
  add('dark', new THREE.BoxGeometry(1.84, 0.25, 0.2), 0, 0.42, -len / 2 + 0.05);
  for (const k in parts) for (const g of parts[k]) for (const a of Object.keys(g.attributes)) if (a !== 'position' && a !== 'normal') g.deleteAttribute(a);
  // one geometry per paint colour, uv pointing into the swatch atlas -> one draw call per car
  const slot = { dark: 8, glass: 9, light: 10, red: 11 };
  const byColor = [];
  for (let ci = 0; ci < 8; ci++) {
    const list = [];
    for (const k in parts) for (const g of parts[k]) {
      const c = g.clone(); const n = c.attributes.position.count;
      const uv = new Float32Array(n * 2); const u = ((k === 'paint' ? ci : slot[k]) + 0.5) / 12;
      for (let i = 0; i < n; i++) { uv[i * 2] = u; uv[i * 2 + 1] = 0.5; }
      c.setAttribute('uv', new THREE.BufferAttribute(uv, 2)); list.push(c);
    }
    byColor.push(mergeGeometries(list));
  }
  return { byColor, len };
}
const CAR_COLORS = ['#d0d3d6', '#1c1d20', '#8a1c1c', '#1f3f78', '#6f7377', '#f0f0f0', '#2c5f3a', '#b58a2a'];
function carMaterial() {
  // swatches: 8 paints, tyre, glass, headlight, taillight  (rgb, roughness, metalness, emissive)
  const sw = CAR_COLORS.map(c => [c, 0.3, 0.6, '#000']).concat([['#141414', 0.9, 0, '#000'], ['#0d151c', 0.08, 0.7, '#000'], ['#f2f4f8', 0.2, 0.3, '#fff6e0'], ['#500000', 0.4, 0, '#ff1100']]);
  const mk = (fn) => { const c = document.createElement('canvas'); c.width = 12; c.height = 1; const x = c.getContext('2d');
    sw.forEach((s, i) => { x.fillStyle = fn(s); x.fillRect(i, 0, 1, 1); });
    const t = new THREE.CanvasTexture(c); t.magFilter = t.minFilter = THREE.NearestFilter; t.generateMipmaps = false; return t; };
  const map = mk(s => s[0]); map.colorSpace = THREE.SRGBColorSpace;
  const em = mk(s => s[3]); em.colorSpace = THREE.SRGBColorSpace;
  const rm = mk(s => `rgb(0,${Math.round(s[1] * 255)},${Math.round(s[2] * 255)})`);
  return new THREE.MeshStandardMaterial({ map, roughnessMap: rm, metalnessMap: rm, roughness: 1, metalness: 1, emissiveMap: em, emissive: 0xffffff, emissiveIntensity: 0.6 });
}

export class Traffic {
  constructor(scene) {
    this.scene = scene;
    this.cars = [];
    this.group = new THREE.Group();
    scene.add(this.group);
    const c = RING.half, r = RING.r;
    this.lanes = [
      new Lane(c - 2.15, r - 2.15, false), new Lane(c - 6.4, r - 6.4, false),
      new Lane(c + 2.15, r + 2.15, true), new Lane(c + 6.4, r + 6.4, true),
    ];
    this.geo = { car: carGeometry('car'), van: carGeometry('van') };
    this.mat = carMaterial();
    this.colliders = [];
    this.tmp = { x: 0, z: 0, h: 0 };
  }
  setDensity(n) {
    for (const c of this.cars) this.group.remove(c.mesh);
    this.cars = []; this.colliders = [];
    const rnd = mulberry32(31);
    for (let i = 0; i < n; i++) {
      const lane = this.lanes[i % 4];
      const kind = rnd() < 0.25 ? 'van' : 'car';
      const g = this.geo[kind];
      const mesh = new THREE.Mesh(g.byColor[Math.floor(rnd() * 8)], this.mat); mesh.castShadow = true;
      this.group.add(mesh);
      const car = {
        lane, s: (i / n) * lane.length + rnd() * 30, v: 20, v0: (kind === 'van' ? 21 : 23) + rnd() * 4,
        len: g.len, mesh, kind, x: 0, z: 0, h: 0,
      };
      car.col = makeOBB(0, 0, 1.0, g.len / 2, 0, { tag: 'car', car });
      this.cars.push(car);
      this.colliders.push(car.col);
    }
    this.update(0, null);
  }
  // keep spawn region clear of the player
  clearAround(x, z, r) {
    for (const c of this.cars) {
      if (Math.hypot(c.x - x, c.z - z) < r) c.s += r * 2;
    }
  }
  update(dt, player) {
    const byLane = new Map();
    for (const c of this.cars) { let a = byLane.get(c.lane); if (!a) { a = []; byLane.set(c.lane, a); } a.push(c); }
    // player obstacle points (tractor front, middle, trailer)
    const obst = [];
    if (player) for (const o of player) obst.push(o);
    for (const [lane, list] of byLane) {
      list.sort((a, b) => a.s - b.s);
      for (let i = 0; i < list.length; i++) {
        const c = list[i];
        const ahead = list[(i + 1) % list.length];
        let gap = list.length > 1 ? ((ahead.s - c.s + lane.length) % lane.length) - (ahead.len + c.len) / 2 : 1e9;
        let vAhead = list.length > 1 ? ahead.v : c.v;
        // player obstacle check: project each obstacle point onto lane
        for (const o of obst) {
          const dx = o.x - c.x, dz = o.z - c.z;
          const fx = Math.sin(c.h), fz = Math.cos(c.h);
          const along = dx * fx + dz * fz, lat = Math.abs(-dx * fz + dz * fx);
          if (along > 0 && along < 70 && lat < 1.0 + o.r) {
            const g = along - c.len / 2 - o.r;
            if (g < gap) { gap = g; vAhead = o.v || 0; }
          }
        }
        // IDM
        const a = 1.6, b = 3.5, s0 = 3, T = 1.2;
        const dv = c.v - vAhead;
        const sStar = s0 + Math.max(0, c.v * T + c.v * dv / (2 * Math.sqrt(a * b)));
        let acc = a * (1 - Math.pow(c.v / c.v0, 4) - Math.pow(sStar / Math.max(gap, 0.1), 2));
        acc = clamp(acc, -9, a);
        if (dt > 0) {
          c.v = Math.max(0, c.v + acc * dt);
          if (gap < 0.5) c.v = 0;
          c.s += c.v * dt;
        }
        lane.sample(c.s, this.tmp);
        c.x = this.tmp.x; c.z = this.tmp.z;
        c.h = c.h === 0 ? this.tmp.h : c.h + wrapAngle(this.tmp.h - c.h) * Math.min(1, dt * 8 || 1);
        c.mesh.position.set(c.x, 0, c.z);
        c.mesh.rotation.y = c.h;
        c.col.x = c.x; c.col.z = c.z; c.col.rot = c.h;
        c.braking = acc < -1;
      }
    }
  }
}
