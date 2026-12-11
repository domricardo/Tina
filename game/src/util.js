export const clamp = (v, a, b) => (v < a ? a : v > b ? b : v);
export const lerp = (a, b, t) => a + (b - a) * t;
export const damp = (a, b, lambda, dt) => lerp(a, b, 1 - Math.exp(-lambda * dt));
export const TAU = Math.PI * 2;
export const DEG = Math.PI / 180;
export function wrapAngle(a) {
  a = (a + Math.PI) % TAU;
  if (a < 0) a += TAU;
  return a - Math.PI;
}
export function dampAngle(a, b, lambda, dt) {
  return a + wrapAngle(b - a) * (1 - Math.exp(-lambda * dt));
}
export function smoothstep(a, b, x) {
  const t = clamp((x - a) / (b - a), 0, 1);
  return t * t * (3 - 2 * t);
}

// Deterministic PRNG
export function mulberry32(seed) {
  let a = seed >>> 0;
  return function () {
    a |= 0; a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

// ---------- 2D oriented boxes (x,z plane). rot = heading: local +Z = (sin rot, cos rot)
export function makeOBB(x, z, hw, hd, rot, extra) {
  return Object.assign({ type: 'obb', x, z, hw, hd, rot }, extra || {});
}
export function obbAxes(o) {
  const s = Math.sin(o.rot), c = Math.cos(o.rot);
  // fwd (local z), side (local x)
  return [s, c, c, -s];
}
export function obbCorners(o) {
  const [fx, fz, sx, sz] = obbAxes(o);
  const pts = [];
  for (const [a, b] of [[1, 1], [1, -1], [-1, -1], [-1, 1]]) {
    pts.push([o.x + fx * o.hd * a + sx * o.hw * b, o.z + fz * o.hd * a + sz * o.hw * b]);
  }
  return pts;
}
function projRadius(o, ax, az) {
  const [fx, fz, sx, sz] = obbAxes(o);
  return Math.abs(fx * ax + fz * az) * o.hd + Math.abs(sx * ax + sz * az) * o.hw;
}
export function obbOverlap(a, b) {
  const A = obbAxes(a), B = obbAxes(b);
  const dx = b.x - a.x, dz = b.z - a.z;
  const axes = [[A[0], A[1]], [A[2], A[3]], [B[0], B[1]], [B[2], B[3]]];
  for (const [ax, az] of axes) {
    const d = Math.abs(dx * ax + dz * az);
    if (d > projRadius(a, ax, az) + projRadius(b, ax, az)) return false;
  }
  return true;
}
export function obbCircle(o, cx, cz, r) {
  const [fx, fz, sx, sz] = obbAxes(o);
  const dx = cx - o.x, dz = cz - o.z;
  const lf = clamp(dx * fx + dz * fz, -o.hd, o.hd);
  const ls = clamp(dx * sx + dz * sz, -o.hw, o.hw);
  const px = o.x + fx * lf + sx * ls, pz = o.z + fz * lf + sz * ls;
  const ex = cx - px, ez = cz - pz;
  return ex * ex + ez * ez < r * r;
}
export function pointInOBB(o, px, pz, margin = 0) {
  const [fx, fz, sx, sz] = obbAxes(o);
  const dx = px - o.x, dz = pz - o.z;
  return Math.abs(dx * fx + dz * fz) <= o.hd + margin && Math.abs(dx * sx + dz * sz) <= o.hw + margin;
}
export function collides(o, c) {
  if (c.type === 'circle') return obbCircle(o, c.x, c.z, c.r);
  return obbOverlap(o, c);
}

// Spatial hash for static colliders
export class SpatialGrid {
  constructor(cell = 24) { this.cell = cell; this.map = new Map(); this.stamp = 0; }
  key(i, j) { return i * 73856093 ^ j * 19349663; }
  insert(c) {
    const r = c.type === 'circle' ? c.r : Math.hypot(c.hw, c.hd);
    c._r = r; c._s = 0;
    const i0 = Math.floor((c.x - r) / this.cell), i1 = Math.floor((c.x + r) / this.cell);
    const j0 = Math.floor((c.z - r) / this.cell), j1 = Math.floor((c.z + r) / this.cell);
    for (let i = i0; i <= i1; i++) for (let j = j0; j <= j1; j++) {
      const k = this.key(i, j);
      let arr = this.map.get(k);
      if (!arr) { arr = []; this.map.set(k, arr); }
      arr.push(c);
    }
  }
  query(x, z, r, out) {
    out.length = 0;
    const s = ++this.stamp;
    const i0 = Math.floor((x - r) / this.cell), i1 = Math.floor((x + r) / this.cell);
    const j0 = Math.floor((z - r) / this.cell), j1 = Math.floor((z + r) / this.cell);
    for (let i = i0; i <= i1; i++) for (let j = j0; j <= j1; j++) {
      const arr = this.map.get(this.key(i, j));
      if (!arr) continue;
      for (const c of arr) {
        if (c._s === s) continue;
        c._s = s;
        const dx = c.x - x, dz = c.z - z, rr = c._r + r;
        if (dx * dx + dz * dz <= rr * rr) out.push(c);
      }
    }
    return out;
  }
}

export function fmtTime(t) {
  t = Math.max(0, t);
  const m = Math.floor(t / 60), s = Math.floor(t % 60);
  return `${m}:${s.toString().padStart(2, '0')}`;
}
