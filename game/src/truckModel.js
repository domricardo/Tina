// Procedural, detailed truck & trailer models. Static parts are merged per material to keep draw calls low.
import * as THREE from 'three';
import { RoundedBoxGeometry } from 'three/examples/jsm/geometries/RoundedBoxGeometry.js';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { trailerSideTexture, getTex } from './textures.js';

// ---------------------------------------------------------------- materials
let M = null;
export function sharedMaterials() {
  if (M) return M;
  const std = (o) => new THREE.MeshStandardMaterial(o);
  M = {
    chrome: std({ color: 0xe6e8ea, metalness: 1, roughness: 0.14 }),
    alu: std({ color: 0xb9bcc0, metalness: 0.9, roughness: 0.32 }),
    dark: std({ color: 0x1b1c1e, metalness: 0.2, roughness: 0.72 }),
    chassis: std({ color: 0x18191b, metalness: 0.45, roughness: 0.55 }),
    grey: std({ color: 0x4b4f55, metalness: 0.5, roughness: 0.5 }),
    rubber: std({ color: 0x141414, metalness: 0, roughness: 0.92 }),
    rim: std({ color: 0xc9ccd0, metalness: 0.85, roughness: 0.3 }),
    rimDark: std({ color: 0x2a2c30, metalness: 0.6, roughness: 0.45 }),
    glass: std({ color: 0x0f1922, metalness: 0.6, roughness: 0.04, transparent: true, opacity: 0.42, depthWrite: false, envMapIntensity: 1.6 }),
    head: std({ color: 0xf2f4f8, emissive: 0xfff6dd, emissiveIntensity: 0.35, metalness: 0.4, roughness: 0.1 }),
    red: std({ color: 0x5a0000, emissive: 0xff1a10, emissiveIntensity: 0.25, roughness: 0.3 }),
    amber: std({ color: 0x6b3a00, emissive: 0xff8c00, emissiveIntensity: 0.25, roughness: 0.3 }),
    white: std({ color: 0xf1f1ef, metalness: 0.1, roughness: 0.5 }),
    interior: std({ color: 0x2a2c30, roughness: 0.85 }),
    interiorLight: std({ color: 0x8c877d, roughness: 0.9 }),
    seat: std({ color: 0x3a3330, roughness: 0.8 }),
    plate: std({ color: 0xf3f3f3, roughness: 0.6 }),
    reflector: std({ color: 0xc40000, emissive: 0x550000, roughness: 0.3 }),
    steel: std({ color: 0xd0d4d8, metalness: 0.95, roughness: 0.22 }),
  };
  return M;
}

// ---------------------------------------------------------------- builder
const _m = new THREE.Matrix4(), _q = new THREE.Quaternion(), _e = new THREE.Euler(), _p = new THREE.Vector3(), _s = new THREE.Vector3();
function norm(g) {
  let n = g.index ? g.toNonIndexed() : g.clone();
  for (const k of Object.keys(n.attributes)) if (k !== 'position' && k !== 'normal' && k !== 'uv') n.deleteAttribute(k);
  if (!n.attributes.uv) n.setAttribute('uv', new THREE.BufferAttribute(new Float32Array(n.attributes.position.count * 2), 2));
  if (!n.attributes.normal) n.computeVertexNormals();
  return n;
}
class Builder {
  constructor() { this.parts = new Map(); }
  add(geo, mat, x = 0, y = 0, z = 0, rx = 0, ry = 0, rz = 0, sx = 1, sy = 1, sz = 1) {
    const g = norm(geo);
    _e.set(rx, ry, rz); _q.setFromEuler(_e); _p.set(x, y, z); _s.set(sx, sy, sz);
    _m.compose(_p, _q, _s);
    g.applyMatrix4(_m);
    let arr = this.parts.get(mat);
    if (!arr) { arr = []; this.parts.set(mat, arr); }
    arr.push(g);
    return g;
  }
  box(mat, w, h, d, x, y, z, r = 0, rx = 0, ry = 0, rz = 0) {
    const g = r > 0 ? new RoundedBoxGeometry(w, h, d, 2, Math.min(r, w / 2.01, h / 2.01, d / 2.01)) : new THREE.BoxGeometry(w, h, d);
    return this.add(g, mat, x, y, z, rx, ry, rz);
  }
  cyl(mat, r1, r2, h, x, y, z, axis = 'y', seg = 16) {
    const g = new THREE.CylinderGeometry(r1, r2, h, seg);
    const rx = axis === 'z' ? Math.PI / 2 : 0, rz = axis === 'x' ? Math.PI / 2 : 0;
    return this.add(g, mat, x, y, z, rx, 0, rz);
  }
  build(parent, shadows = true) {
    for (const [mat, list] of this.parts) {
      const g = mergeGeometries(list, false);
      const mesh = new THREE.Mesh(g, mat);
      mesh.castShadow = shadows && !mat.transparent;
      mesh.receiveShadow = !mat.transparent;
      parent.add(mesh);
    }
    this.parts.clear();
  }
}

// ---------------------------------------------------------------- wheels
const wheelCache = {};
function wheelGeoms(r, w, dual) {
  const key = r + '_' + w + '_' + dual;
  if (wheelCache[key]) return wheelCache[key];
  const tire = new THREE.CylinderGeometry(r, r, w, 28, 1);
  tire.rotateZ(Math.PI / 2);
  // tread grooves (slightly bigger thin rings)
  const parts = [norm(tire)];
  for (const o of [-w * 0.25, w * 0.25]) {
    const t = new THREE.TorusGeometry(r - 0.005, 0.012, 3, 28); t.rotateY(Math.PI / 2); t.translate(o, 0, 0);
    parts.push(norm(t));
  }
  const tireG = mergeGeometries(parts);
  const rimParts = [];
  const rim = new THREE.CylinderGeometry(r * 0.6, r * 0.6, w + 0.012, 20); rim.rotateZ(Math.PI / 2); rimParts.push(norm(rim));
  const hub = new THREE.CylinderGeometry(r * 0.22, r * 0.26, w + 0.08, 12); hub.rotateZ(Math.PI / 2); rimParts.push(norm(hub));
  const rimG = mergeGeometries(rimParts);
  // ventilation holes (make rotation visible)
  const holes = [];
  for (let i = 0; i < 8; i++) {
    const a = i / 8 * Math.PI * 2;
    const h = new THREE.CylinderGeometry(0.045, 0.045, w + 0.03, 8); h.rotateZ(Math.PI / 2);
    h.translate(0, Math.cos(a) * r * 0.42, Math.sin(a) * r * 0.42);
    holes.push(norm(h));
  }
  const nuts = [];
  for (let i = 0; i < 10; i++) {
    const a = i / 10 * Math.PI * 2;
    const h = new THREE.CylinderGeometry(0.018, 0.018, w + 0.11, 6); h.rotateZ(Math.PI / 2);
    h.translate(0, Math.cos(a) * r * 0.2, Math.sin(a) * r * 0.2);
    nuts.push(norm(h));
  }
  wheelCache[key] = { tire: tireG, rim: rimG, holes: mergeGeometries(holes), nuts: mergeGeometries(nuts) };
  return wheelCache[key];
}
// one material for every wheel: 4-swatch atlas (rubber, rim, chrome, dark rim) incl. roughness/metalness
let wheelMat = null;
function getWheelMat() {
  if (wheelMat) return wheelMat;
  const sw = [['#141414', 0.92, 0], ['#c9ccd0', 0.3, 0.85], ['#e6e8ea', 0.14, 1], ['#2a2c30', 0.45, 0.6]];
  const mk = (fn) => { const c = document.createElement('canvas'); c.width = 4; c.height = 1; const x = c.getContext('2d');
    sw.forEach((s, i) => { x.fillStyle = fn(s); x.fillRect(i, 0, 1, 1); });
    const t = new THREE.CanvasTexture(c); t.magFilter = t.minFilter = THREE.NearestFilter; t.generateMipmaps = false; return t; };
  const col = mk(s => s[0]); col.colorSpace = THREE.SRGBColorSpace;
  const rm = mk(s => `rgb(0,${Math.round(s[1] * 255)},${Math.round(s[2] * 255)})`);
  wheelMat = new THREE.MeshStandardMaterial({ map: col, roughnessMap: rm, metalnessMap: rm, roughness: 1, metalness: 1 });
  return wheelMat;
}
const wheelMerged = {};
function wheelGeom(r, w, dual, chrome) {
  const key = r + '_' + w + '_' + dual + '_' + chrome;
  if (wheelMerged[key]) return wheelMerged[key];
  const g = wheelGeoms(r, w, dual);
  const parts = [];
  const put = (geo, slot, x) => {
    const c = geo.clone(); c.translate(x, 0, 0);
    const uv = new Float32Array(c.attributes.position.count * 2).fill(0.5);
    for (let i = 0; i < uv.length; i += 2) uv[i] = (slot + 0.5) / 4;
    c.setAttribute('uv', new THREE.BufferAttribute(uv, 2));
    for (const k of Object.keys(c.attributes)) if (k !== 'position' && k !== 'normal' && k !== 'uv') c.deleteAttribute(k);
    parts.push(c.index ? c.toNonIndexed() : c);
  };
  const offs = dual ? [-w * 0.52, w * 0.52] : [0];
  for (const o of offs) { put(g.tire, 0, o); put(g.rim, chrome ? 2 : 1, o); put(g.holes, 3, o); }
  put(g.nuts, 2, 0);
  return (wheelMerged[key] = mergeGeometries(parts, false));
}
function wheelGeomLow(r, w, dual) {
  const key = 'low' + r + '_' + w + '_' + dual;
  if (wheelMerged[key]) return wheelMerged[key];
  const parts = [];
  const put = (geo, slot, x) => {
    geo.rotateZ(Math.PI / 2); geo.translate(x, 0, 0);
    const c = norm(geo); const uv = c.attributes.uv;
    for (let i = 0; i < uv.count; i++) uv.setXY(i, (slot + 0.5) / 4, 0.5);
    parts.push(c);
  };
  for (const o of (dual ? [-w * 0.52, w * 0.52] : [0])) {
    put(new THREE.CylinderGeometry(r, r, w, 14, 1), 0, o);
    put(new THREE.CylinderGeometry(r * 0.6, r * 0.6, w + 0.012, 10, 1), 1, o);
  }
  return (wheelMerged[key] = mergeGeometries(parts, false));
}
function makeWheel(r, w, dual, chrome, lod) {
  const spin = new THREE.Mesh(lod ? wheelGeomLow(r, w, dual) : wheelGeom(r, w, dual, chrome), getWheelMat());
  spin.castShadow = true;
  const steer = new THREE.Group();
  steer.add(spin);
  steer.userData.spin = spin;
  return steer;
}

// ---------------------------------------------------------------- dashboard gauges
export function drawGauges(ctx, s) {
  const W = 512, H = 256;
  ctx.fillStyle = '#07090c'; ctx.fillRect(0, 0, W, H);
  const dial = (cx, cy, r, val, max, label, unit, ticks, red) => {
    ctx.save();
    ctx.translate(cx, cy);
    const a0 = Math.PI * 0.75, a1 = Math.PI * 2.25;
    ctx.lineWidth = 3; ctx.strokeStyle = '#2b3138';
    ctx.beginPath(); ctx.arc(0, 0, r, 0, Math.PI * 2); ctx.stroke();
    for (let i = 0; i <= ticks; i++) {
      const a = a0 + (a1 - a0) * i / ticks;
      const big = i % 2 === 0;
      ctx.strokeStyle = red && i / ticks > red ? '#ff3b30' : '#dfe6ee';
      ctx.lineWidth = big ? 3 : 1.5;
      ctx.beginPath(); ctx.moveTo(Math.cos(a) * r * 0.82, Math.sin(a) * r * 0.82); ctx.lineTo(Math.cos(a) * r * (big ? 0.68 : 0.75), Math.sin(a) * r * (big ? 0.68 : 0.75)); ctx.stroke();
      if (big) {
        ctx.fillStyle = '#cfd8e2'; ctx.font = '600 15px sans-serif'; ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
        ctx.fillText(String(Math.round(max * i / ticks / (unit === 'x1000' ? 1000 : 1))), Math.cos(a) * r * 0.52, Math.sin(a) * r * 0.52);
      }
    }
    const a = a0 + (a1 - a0) * Math.min(1, Math.max(0, val / max));
    ctx.strokeStyle = '#ff6a00'; ctx.lineWidth = 4;
    ctx.beginPath(); ctx.moveTo(0, 0); ctx.lineTo(Math.cos(a) * r * 0.86, Math.sin(a) * r * 0.86); ctx.stroke();
    ctx.fillStyle = '#ff6a00'; ctx.beginPath(); ctx.arc(0, 0, 7, 0, 7); ctx.fill();
    ctx.fillStyle = '#8a96a3'; ctx.font = '600 12px sans-serif'; ctx.fillText(label, 0, r * 0.32);
    ctx.fillText(unit, 0, r * 0.52);
    ctx.restore();
  };
  dial(110, 128, 100, s.speed, 125, 'km/h', '', 10);
  dial(402, 128, 100, s.rpm, 2500, 'rpm', 'x1000', 10, 0.84);
  // centre display
  ctx.fillStyle = '#10161d'; ctx.fillRect(206, 30, 100, 196);
  ctx.strokeStyle = '#26303a'; ctx.strokeRect(206, 30, 100, 196);
  ctx.fillStyle = '#ffffff'; ctx.font = '700 44px sans-serif'; ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
  ctx.fillText(s.gear, 256, 80);
  ctx.font = '700 26px sans-serif'; ctx.fillStyle = '#7fd0ff';
  ctx.fillText(Math.round(s.speed), 256, 128);
  ctx.font = '600 12px sans-serif'; ctx.fillStyle = '#8a96a3';
  ctx.fillText(s.auto ? 'AUTO' : 'MANUAL', 256, 146);
  if (s.air !== undefined) { ctx.fillStyle = s.air < 5.5 ? '#ff3b30' : '#8fe3a0'; ctx.font = '700 13px sans-serif'; ctx.fillText('AR ' + s.air.toFixed(1) + ' bar', 256, 162); }
  // warning lights
  const lamp = (x, y, on, col, txt) => { ctx.fillStyle = on ? col : '#1d232a'; ctx.beginPath(); ctx.arc(x, y, 9, 0, 7); ctx.fill(); ctx.fillStyle = on ? '#000' : '#39424c'; ctx.font = '700 10px sans-serif'; ctx.fillText(txt, x, y + 1); };
  lamp(226, 180, s.parking, '#ff3b30', 'P');
  lamp(256, 180, s.lights, '#34c759', 'L');
  lamp(286, 180, s.retarder > 0, '#0a84ff', 'R');
  lamp(226, 206, s.blinkL, '#34c759', '<');
  lamp(256, 206, s.damage > 30 || s.engineOn === false || (s.air !== undefined && s.air < 5.5), '#ff3b30', '!');
  lamp(286, 206, s.blinkR, '#34c759', '>');
}

// ---------------------------------------------------------------- tractor
export function buildTractor(spec, custom = {}, opts = {}) {
  const mm = sharedMaterials();
  const paint = new THREE.MeshStandardMaterial({ color: new THREE.Color(custom.color || spec.color), metalness: 0.55, roughness: 0.3, envMapIntensity: 1.3 });
  const paintDark = new THREE.MeshStandardMaterial({ color: new THREE.Color(custom.color || spec.color).multiplyScalar(0.55), metalness: 0.5, roughness: 0.4 });
  const acc = new Set(custom.accessories || []);
  const st = spec.style;
  const L = spec.wheelbase;
  const long = st.nose === 'long';
  const W = 2.49;
  const fo = long ? 1.55 : 1.45;
  const ro = spec.axles === 3 ? 1.35 : 1.05;
  const front = L + fo;
  const root = new THREE.Group();
  const pivot = new THREE.Group(); pivot.position.y = 1.0; root.add(pivot);
  const body = new THREE.Group(); body.position.y = -1.0; pivot.add(body);
  const B = new Builder();

  // ---- chassis
  const chLen = front + ro - 0.4;
  const chC = (front - 0.4 - ro) / 2;
  B.box(mm.chassis, 0.12, 0.32, chLen, 0.46, 0.92, chC);
  B.box(mm.chassis, 0.12, 0.32, chLen, -0.46, 0.92, chC);
  for (let z = -ro + 0.3; z < front - 0.6; z += 1.1) B.box(mm.chassis, 0.85, 0.12, 0.1, 0, 0.92, z);
  // fifth wheel
  const hitch = spec.axles === 3 ? 0.15 : 0.35;
  B.box(mm.grey, 1.1, 0.1, 1.2, 0, 1.17, hitch, 0.03);
  B.box(mm.dark, 0.9, 0.12, 0.9, 0, 1.08, hitch);
  B.box(mm.chassis, 0.3, 0.06, 0.5, 0, 1.23, hitch - 0.35);
  // rear lights bar + mudguards
  B.box(mm.chassis, 2.3, 0.12, 0.1, 0, 0.85, -ro + 0.08);
  B.box(mm.plate, 0.52, 0.12, 0.02, 0, 0.72, -ro + 0.02);
  const rearAxles = spec.axles === 3 ? [-0.68, 0.68] : [0];
  for (const z of rearAxles) {
    for (const sx of [-1, 1]) {
      B.box(mm.dark, 0.72, 0.05, 1.15, sx * 0.94, 1.17, z, 0.02);
      B.box(mm.rubber, 0.6, 0.55, 0.02, sx * 0.94, 0.55, z - 0.62);
    }
  }
  // fuel tank (left) / batteries + air tanks (right)
  const tankZ0 = long ? L - 1.15 : 0.75, tankZ1 = long ? 1.0 : L - 0.85;
  const tankLen = Math.max(0.9, Math.abs(tankZ0 - tankZ1));
  const tankC = (tankZ0 + tankZ1) / 2;
  B.cyl(mm.alu, 0.33, 0.33, tankLen, W / 2 - 0.42, 0.78, tankC, 'z', 24);
  B.box(mm.dark, 0.1, 0.12, 0.08, W / 2 - 0.42, 0.78, tankC - tankLen / 2 - 0.02);
  for (const dz of [-tankLen / 3, tankLen / 3]) B.box(mm.chassis, 0.75, 0.04, 0.06, W / 2 - 0.42, 0.78, tankC + dz, 0, 0, 0, 0);
  B.box(mm.dark, 0.6, 0.55, Math.min(1.0, tankLen), -W / 2 + 0.42, 0.78, tankC, 0.04);
  B.cyl(mm.grey, 0.14, 0.14, tankLen * 0.9, -0.62, 0.62, tankC, 'z');
  // steps
  const doorZ = long ? L - 1.6 : front - 0.75;
  for (const sx of [-1, 1]) {
    B.box(mm.dark, 0.25, 0.04, 0.55, sx * (W / 2 - 0.1), 0.48, doorZ);
    B.box(mm.dark, 0.25, 0.04, 0.55, sx * (W / 2 - 0.1), 0.8, doorZ);
    B.box(mm.chrome, 0.03, 0.03, 0.55, sx * (W / 2 - 0.0), 0.48, doorZ);
  }
  if (acc.has('skirts')) {
    for (const sx of [-1, 1]) B.box(paint, 0.04, 0.55, tankLen + 0.2, sx * (W / 2 - 0.02), 0.72, tankC, 0.02);
  }
  // rear lights
  const brakeGeo = [];
  const rearLightMats = { red: mm.red.clone(), amber: mm.amber.clone(), rev: mm.white.clone() };
  rearLightMats.rev.emissive = new THREE.Color(0xffffff); rearLightMats.rev.emissiveIntensity = 0;

  // ---- cab
  const y0 = 1.06, y1 = 2.02, y2 = 3.06;
  const y3 = st.roof === 'high' ? 3.92 : st.roof === 'mid' ? 3.5 : 3.18;
  const D = long ? 2.6 : 2.3;
  const zf = long ? L - 0.55 : front - 0.1; // cab front face
  const zb = zf - D;
  const rr = st.round;
  B.box(paint, W, y1 - y0, D, 0, (y0 + y1) / 2, zf - D / 2, rr);
  // upper rear (sleeper) block behind side windows
  const winLen = 1.15;
  B.box(paint, W, y2 - y1 + 0.04, D - winLen - 0.1, 0, (y1 + y2) / 2, zb + (D - winLen - 0.1) / 2, rr * 0.6);
  // A pillars
  for (const sx of [-1, 1]) B.box(mm.dark, 0.1, y2 - y1 + 0.04, 0.12, sx * (W / 2 - 0.06), (y1 + y2) / 2, zf - 0.08, 0.03, -0.06, 0, 0);
  // B pillar
  for (const sx of [-1, 1]) B.box(paint, 0.1, y2 - y1, 0.1, sx * (W / 2 - 0.05), (y1 + y2) / 2, zf - winLen - 0.12);
  // windshield frame bottom / top
  B.box(mm.dark, W - 0.1, 0.06, 0.1, 0, y1 + 0.02, zf - 0.03);
  // roof
  B.box(paint, W, y3 - y2 + 0.08, D, 0, (y2 + y3) / 2 - 0.02, zf - D / 2, Math.max(rr, 0.12) * (st.roof === 'high' ? 2 : 1.2));
  if (st.spoiler) {
    const shp = new THREE.Shape(); shp.moveTo(0, 0); shp.lineTo(-1.4, 0); shp.lineTo(-1.4, 0.75); shp.lineTo(-0.9, 0.75); shp.lineTo(0, 0.05);
    const eg = new THREE.ExtrudeGeometry(shp, { depth: W - 0.2, bevelEnabled: true, bevelSize: 0.04, bevelThickness: 0.04, bevelSegments: 2 });
    eg.rotateY(-Math.PI / 2); eg.translate(-(W - 0.2) / 2, 0, 0);
    B.add(eg, paint, 0, y3 - 0.05, zf - 0.1, 0, Math.PI, 0);
  }
  // sun visor
  if (acc.has('visor') || st.roof !== 'high') B.box(mm.dark, W - 0.05, 0.05, 0.42, 0, y2 + 0.05, zf + 0.1, 0.02, 0.18, 0, 0);
  // roof marker lights
  const amberMarkers = new Builder();
  if (st.roof === 'high') for (let i = -2; i <= 2; i++) amberMarkers.box(mm.amber, 0.12, 0.05, 0.05, i * 0.32, y3 + 0.02, zf - 0.12);
  // lightbar accessory
  if (acc.has('lightbar') || st.lightbar) {
    B.box(mm.chrome, W - 0.3, 0.06, 0.06, 0, y3 + 0.18, zf - 0.15);
    for (const sx of [-1, 1]) B.box(mm.chrome, 0.05, 0.22, 0.05, sx * (W / 2 - 0.2), y3 + 0.08, zf - 0.2);
    for (let i = -3; i <= 3; i++) if (i !== 0) B.add(new THREE.CylinderGeometry(0.08, 0.08, 0.08, 14), mm.head, i * 0.3, y3 + 0.27, zf - 0.13, Math.PI / 2, 0, 0);
  }
  if (acc.has('beacon')) for (const sx of [-1, 1]) amberMarkers.add(new THREE.CylinderGeometry(0.09, 0.1, 0.16, 12), mm.amber, sx * 0.85, y3 + 0.1, zb + 0.35);
  if (acc.has('airhorn')) for (const sx of [-1, 1]) { const h = new THREE.CylinderGeometry(0.035, 0.11, 0.7, 12); B.add(h, mm.chrome, sx * 0.35, y3 + 0.09, zf - 0.8, Math.PI / 2, 0, 0); }

  // ---- front face
  if (!long) {
    // grille
    const gw = 1.75, gy0 = 1.3, gy1 = 1.92;
    B.box(mm.dark, gw, gy1 - gy0, 0.04, 0, (gy0 + gy1) / 2, zf + 0.01, 0.02);
    if (st.grille === 'slats') for (let i = 0; i < 6; i++) B.box(i % 2 ? mm.chrome : paintDark, gw - 0.1, 0.05, 0.04, 0, gy0 + 0.08 + i * 0.12, zf + 0.04, 0.01);
    else if (st.grille === 'bars') { for (let i = 0; i < 11; i++) B.box(mm.grey, 0.04, gy1 - gy0 - 0.1, 0.04, -gw / 2 + 0.12 + i * (gw - 0.24) / 10, (gy0 + gy1) / 2, zf + 0.04); B.box(mm.chrome, gw, 0.07, 0.05, 0, gy1, zf + 0.05); }
    else { B.box(mm.chrome, gw + 0.06, 0.08, 0.06, 0, gy1, zf + 0.04); B.box(mm.chrome, gw + 0.06, 0.08, 0.06, 0, gy0, zf + 0.04); for (const sx of [-1, 1]) B.box(mm.chrome, 0.08, gy1 - gy0, 0.06, sx * gw / 2, (gy0 + gy1) / 2, zf + 0.04); for (let i = 0; i < 5; i++) B.box(mm.chrome, gw - 0.1, 0.035, 0.04, 0, gy0 + 0.15 + i * 0.13, zf + 0.04); }
    // emblem
    B.add(new THREE.CylinderGeometry(0.12, 0.12, 0.03, 20), mm.chrome, 0, 1.97, zf + 0.03, Math.PI / 2, 0, 0);
    // bumper
    B.box(mm.grey, W + 0.02, 0.5, 0.38, 0, 0.88, front - 0.2, 0.06);
    B.box(mm.dark, 1.2, 0.12, 0.05, 0, 0.75, front + 0.0);
    B.box(mm.plate, 0.52, 0.12, 0.02, 0, 0.95, front + 0.0);
  } else {
    // hood & fenders
    const hz0 = zf, hz1 = front - 0.15, hl = hz1 - hz0;
    B.box(paint, W - 0.55, 1.05, hl, 0, 1.72, hz0 + hl / 2, 0.14);
    B.box(paint, W - 0.75, 0.15, hl - 0.2, 0, 2.27, hz0 + hl / 2 - 0.1, 0.07);
    for (const sx of [-1, 1]) {
      const fs = new THREE.Shape();
      fs.moveTo(-0.95, 0); fs.absarc(0, 0, 0.72, Math.PI, 0, true); fs.lineTo(0.95, 0); fs.lineTo(0.95, 0.1); fs.absarc(0, 0.1, 0.78, 0, Math.PI, false); fs.lineTo(-0.95, 0);
      const fg = new THREE.ExtrudeGeometry(fs, { depth: 0.5, bevelEnabled: false });
      fg.rotateY(Math.PI / 2); fg.translate(0, 0, 0);
      B.add(fg, paint, sx > 0 ? W / 2 - 0.5 : -W / 2, 0.55, L, 0, 0, 0);
      B.box(mm.head, 0.36, 0.22, 0.08, sx * (W / 2 - 0.3), 1.35, front - 0.55, 0.04);
      B.box(mm.chrome, 0.42, 0.28, 0.06, sx * (W / 2 - 0.3), 1.35, front - 0.6, 0.04);
    }
    // big chrome grille
    B.box(mm.chrome, 1.2, 1.08, 0.12, 0, 1.68, hz1 + 0.03, 0.05);
    B.box(mm.dark, 1.02, 0.92, 0.04, 0, 1.68, hz1 + 0.1);
    for (let i = 0; i < 9; i++) B.box(mm.chrome, 0.03, 0.9, 0.03, -0.45 + i * 0.1125, 1.68, hz1 + 0.12);
    B.box(mm.chrome, W + 0.06, 0.38, 0.32, 0, 0.88, front - 0.12, 0.08);
    B.box(mm.plate, 0.52, 0.12, 0.02, 0, 0.88, front + 0.05);
    // air filters / stacks
  }
  if (st.stacks) {
    for (const sx of [-1, 1]) {
      B.cyl(mm.chrome, 0.1, 0.1, y3 - 0.4, sx * (W / 2 - 0.12), (y3 + 0.8) / 2 + 0.25, zb - 0.18, 'y', 14);
      B.cyl(mm.chrome, 0.12, 0.1, 0.25, sx * (W / 2 - 0.12), y3 + 0.42, zb - 0.18, 'y', 14);
      B.box(mm.chrome, 0.26, 1.1, 0.04, sx * (W / 2 - 0.12), 1.9, zb - 0.06, 0.02);
    }
  }
  // headlights (cab-over)
  const headMat = mm.head.clone();
  if (!long) {
    for (const sx of [-1, 1]) {
      B.box(mm.dark, 0.5, 0.28, 0.06, sx * 0.88, 1.2, front - 0.02, 0.04);
      B.box(headMat, 0.44, 0.2, 0.05, sx * 0.88, 1.2, front + 0.01, 0.04);
      B.box(mm.head, 0.14, 0.1, 0.05, sx * 0.88, 0.8, front + 0.0, 0.03); // fog
    }
  }
  // door handles & side windows & mirrors
  for (const sx of [-1, 1]) {
    B.box(mm.chrome, 0.03, 0.04, 0.22, sx * (W / 2 + 0.01), y1 - 0.2, zf - 0.9);
    B.box(mm.dark, 0.02, 0.12, D - 0.3, sx * (W / 2 + 0.005), y0 + 0.15, zf - D / 2);
  }
  // glass
  B.add(new THREE.PlaneGeometry(W - 0.22, y2 - y1 - 0.06), mm.glass, 0, (y1 + y2) / 2, zf + 0.0, -0.06, 0, 0);
  for (const sx of [-1, 1]) B.add(new THREE.PlaneGeometry(winLen - 0.08, y2 - y1 - 0.12), mm.glass, sx * (W / 2 + 0.003), (y1 + y2) / 2 + 0.02, zf - 0.12 - winLen / 2, 0, sx * Math.PI / 2, 0);

  // mirrors
  const mirror = { L: null, R: null, posL: new THREE.Vector3(), posR: new THREE.Vector3() };
  for (const sx of [1, -1]) {
    const mx = sx * (W / 2 + 0.36), my = y1 + 0.28, mz = zf + 0.05;
    B.box(mm.dark, 0.36, 0.04, 0.04, sx * (W / 2 + 0.17), y1 + 0.62, zf - 0.08);
    B.box(mm.dark, 0.36, 0.04, 0.04, sx * (W / 2 + 0.17), y1 - 0.02, zf - 0.08);
    B.box(mm.dark, 0.04, 0.68, 0.04, mx, y1 + 0.3, zf - 0.02);
    B.box(paint, 0.3, 0.58, 0.12, mx, my + 0.1, mz, 0.04);
    B.box(paint, 0.26, 0.22, 0.1, mx, my - 0.32, mz, 0.03);
    const glassMat = opts.mirrorTex ? new THREE.MeshBasicMaterial({ map: sx > 0 ? opts.mirrorTex.L : opts.mirrorTex.R }) : mm.glass;
    const geo = new THREE.PlaneGeometry(0.25, 0.52);
    // flip U for mirror image
    const uv = geo.attributes.uv; for (let i = 0; i < uv.count; i++) uv.setX(i, 1 - uv.getX(i));
    const gm = new THREE.Mesh(geo, glassMat);
    gm.position.set(mx, my + 0.1, mz - 0.062); gm.rotation.y = Math.PI;
    body.add(gm);
    const gm2 = new THREE.Mesh(new THREE.PlaneGeometry(0.21, 0.18), mm.glass);
    gm2.position.set(mx, my - 0.32, mz - 0.052); gm2.rotation.y = Math.PI;
    body.add(gm2);
    if (sx > 0) { mirror.L = gm; mirror.posL.set(mx, my + 0.1, mz - 0.1); }
    else { mirror.R = gm; mirror.posR.set(mx, my + 0.1, mz - 0.1); }
  }
  B.build(body, opts.shadows !== false);
  amberMarkers.build(body, false);

  // ---- dynamic lights (separate meshes)
  const lights = {};
  const mkLight = (mat, w, h, d, x, y, z) => { const m = new THREE.Mesh(new THREE.BoxGeometry(w, h, d), mat); m.position.set(x, y, z); body.add(m); return m; };
  lights.brakeMat = rearLightMats.red;
  lights.revMat = rearLightMats.rev;
  lights.blinkL = mm.amber.clone(); lights.blinkR = mm.amber.clone();
  lights.headMat = headMat;
  for (const sx of [-1, 1]) {
    mkLight(rearLightMats.red, 0.3, 0.14, 0.06, sx * 0.95, 0.85, -ro + 0.02);
    mkLight(rearLightMats.rev, 0.1, 0.14, 0.06, sx * 0.72, 0.85, -ro + 0.02);
    mkLight(sx > 0 ? lights.blinkL : lights.blinkR, 0.12, 0.14, 0.06, sx * 1.16, 0.85, -ro + 0.02);
    mkLight(sx > 0 ? lights.blinkL : lights.blinkR, 0.06, 0.1, 0.22, sx * (W / 2 + 0.01), long ? 1.35 : 1.42, long ? front - 0.8 : front - 0.25);
  }

  // ---- interior (cockpit only)
  const interior = new THREE.Group();
  const I = new Builder();
  const eye = new THREE.Vector3(0.55, y1 + 0.6, zf - 1.15);
  I.box(mm.interior, W - 0.14, 0.34, 0.62, 0, y1 + 0.02, zf - 0.32, 0.05);
  I.box(mm.interior, 0.8, 0.22, 0.25, 0.55, y1 + 0.2, zf - 0.55, 0.05); // binnacle
  I.box(mm.interior, 0.5, 0.3, 0.6, -0.05, y1 - 0.1, zf - 0.9, 0.04); // centre console
  I.box(mm.interiorLight, W - 0.12, 0.04, D - 0.1, 0, y2 - 0.09, zf - D / 2); // headliner
  I.box(mm.interiorLight, W - 0.3, 0.14, 0.5, 0, y2 - 0.18, zf - 0.55, 0.04); // overhead storage
  for (const sx of [-1, 1]) I.box(mm.interior, 0.06, y1 - y0 + 0.1, D - 0.2, sx * (W / 2 - 0.05), y1 - 0.02, zf - D / 2, 0.02);
  for (const sx of [-1, 1]) I.box(mm.interior, 0.04, 0.12, winLen, sx * (W / 2 - 0.04), y1 + 0.05, zf - 0.1 - winLen / 2);
  I.box(mm.interiorLight, W - 0.1, y2 - y1, 0.06, 0, (y1 + y2) / 2, zb + 0.04);
  for (const sx of [-1, 1]) {
    I.box(mm.seat, 0.6, 0.16, 0.6, sx * 0.55, y1 + 0.02, zf - 1.15, 0.06);
    I.box(mm.seat, 0.6, 0.85, 0.16, sx * 0.55, y1 + 0.5, zf - 1.5, 0.06, -0.12, 0, 0);
    I.box(mm.seat, 0.32, 0.22, 0.12, sx * 0.55, y1 + 1.0, zf - 1.55, 0.05);
  }
  I.box(mm.interior, W - 0.2, 0.08, 0.7, 0, y1 + 0.02, zb + 0.45, 0.03); // bunk
  I.build(interior, false);
  // gauges
  const gaugeCanvas = document.createElement('canvas'); gaugeCanvas.width = 512; gaugeCanvas.height = 256;
  const gaugeCtx = gaugeCanvas.getContext('2d');
  const gaugeTex = new THREE.CanvasTexture(gaugeCanvas); gaugeTex.colorSpace = THREE.SRGBColorSpace;
  const gauge = new THREE.Mesh(new THREE.PlaneGeometry(0.62, 0.31), new THREE.MeshBasicMaterial({ map: gaugeTex, toneMapped: false }));
  gauge.position.set(0.55, y1 + 0.24, zf - 0.67);
  gauge.rotation.set(0.35, Math.PI, 0, 'YXZ'); // faces the driver
  interior.add(gauge);
  // steering wheel
  const wheelPivot = new THREE.Group();
  wheelPivot.position.set(0.55, y1 + 0.24, zf - 0.78);
  wheelPivot.rotation.x = 0.85;
  const steering = new THREE.Group();
  const sw = new THREE.Mesh(new THREE.TorusGeometry(0.22, 0.025, 10, 32), mm.dark);
  steering.add(sw);
  const hubM = new THREE.Mesh(new THREE.CylinderGeometry(0.07, 0.08, 0.06, 16), mm.interior); hubM.rotation.x = Math.PI / 2; steering.add(hubM);
  steering.rotation.order = 'ZXY';
  for (const a of [0, 2.2, -2.2]) { const sp = new THREE.Mesh(new THREE.BoxGeometry(0.035, 0.2, 0.02), mm.interior); sp.position.set(Math.sin(a) * 0.11, Math.cos(a) * 0.11, 0); sp.rotation.z = -a; steering.add(sp); }
  const logo = new THREE.Mesh(new THREE.CylinderGeometry(0.03, 0.03, 0.01, 12), mm.chrome); logo.rotation.x = Math.PI / 2; logo.position.z = -0.035; steering.add(logo);
  wheelPivot.add(steering);
  const column = new THREE.Mesh(new THREE.CylinderGeometry(0.035, 0.05, 0.4, 10), mm.interior); column.rotation.x = Math.PI / 2; column.position.z = 0.2; wheelPivot.add(column);
  interior.add(wheelPivot);
  // gear lever
  const lever = new THREE.Mesh(new THREE.CylinderGeometry(0.015, 0.015, 0.3, 8), mm.dark); lever.position.set(0.15, y1 + 0.18, zf - 1.15); interior.add(lever);
  const knob = new THREE.Mesh(new THREE.SphereGeometry(0.04, 10, 8), mm.dark); knob.position.set(0.15, y1 + 0.34, zf - 1.15); interior.add(knob);
  interior.visible = false;
  body.add(interior);

  // ---- wheels
  const chrome = acc.has('chrome');
  const wheelsF = [], wheelsR = [];
  for (const sx of [-1, 1]) {
    const w = makeWheel(0.52, 0.32, false, chrome, opts.lod);
    w.position.set(sx * (W / 2 - 0.2), 0.52, L);
    root.add(w); wheelsF.push(w);
  }
  for (const z of rearAxles) for (const sx of [-1, 1]) {
    const w = makeWheel(0.52, 0.28, true, chrome, opts.lod);
    w.position.set(sx * (W / 2 - 0.36), 0.52, z);
    root.add(w); wheelsR.push(w);
  }

  root.traverse(o => { if (o.isMesh && o.castShadow === undefined) o.castShadow = true; });
  return {
    group: root, pivot, body, interior, wheelsF, wheelsR, steering, lights, mirror, eye,
    gaugeCtx, gaugeTex, paint, dims: { W, L, fo, ro, zf, zb, y1, y2, y3, front, hitch },
  };
}

export function updateTractorVisual(tm, phys, time) {
  tm.pivot.rotation.z = phys.roll;
  tm.pivot.rotation.x = phys.pitch;
  for (const w of tm.wheelsF) { w.rotation.y = phys.steer; w.userData.spin.rotation.x = phys.wheelRotF; }
  for (const w of tm.wheelsR) w.userData.spin.rotation.x = phys.wheelRotR;
  tm.steering.rotation.z = phys.wheelVis !== undefined ? phys.wheelVis : phys.steer * 14;
  const braking = phys.brake > 0.05 || (phys.v === 0 && phys.parking);
  tm.lights.brakeMat.emissiveIntensity = braking ? 2.2 : (phys.lights ? 0.6 : 0.15);
  tm.lights.revMat.emissiveIntensity = phys.gear < 0 || phys.driveMode === 'R' ? 2 : 0;
  const blinkOn = Math.floor(time * 2.6) % 2 === 0;
  const bl = (phys.blinker === -1 || phys.hazard) && blinkOn, br = (phys.blinker === 1 || phys.hazard) && blinkOn;
  tm.lights.blinkL.emissiveIntensity = bl ? 3 : 0.1;
  tm.lights.blinkR.emissiveIntensity = br ? 3 : 0.1;
  tm.lights.headMat.emissiveIntensity = phys.lights ? 2.5 : 0.35;
}

// ---------------------------------------------------------------- trailer
export function buildTrailer(type, opts = {}) {
  const mm = sharedMaterials();
  const root = new THREE.Group();
  const B = new Builder();
  const Lt = 7.9, fr = 1.6, len = 13.6;
  const zF = Lt + fr, zR = zF - len, W = 2.55;
  const floorY = 1.28;
  // chassis
  B.box(mm.chassis, 0.14, 0.42, len - 0.3, 0.5, floorY - 0.24, (zF + zR) / 2);
  B.box(mm.chassis, 0.14, 0.42, len - 0.3, -0.5, floorY - 0.24, (zF + zR) / 2);
  B.box(mm.grey, 1.6, 0.06, 1.8, 0, floorY - 0.1, Lt);
  B.cyl(mm.steel, 0.045, 0.045, 0.12, 0, floorY - 0.17, Lt, 'y', 10);
  // landing gear
  const legs = new THREE.Group();
  for (const sx of [-1, 1]) {
    B.box(mm.grey, 0.16, floorY - 0.6, 0.16, sx * 0.95, (floorY + 0.6) / 2 - 0.05, Lt - 1.4);
    const inner = new THREE.Mesh(new THREE.BoxGeometry(0.11, 0.62, 0.11), mm.chassis); inner.position.set(sx * 0.95, 0.37, Lt - 1.4); legs.add(inner);
    const foot = new THREE.Mesh(new THREE.BoxGeometry(0.3, 0.06, 0.3), mm.grey); foot.position.set(sx * 0.95, 0.06, Lt - 1.4); legs.add(foot);
  }
  B.box(mm.grey, 1.9, 0.06, 0.06, 0, 0.75, Lt - 1.4);
  B.box(mm.dark, 0.08, 0.08, 0.3, 1.0, 0.95, Lt - 1.4);
  // side underrun guards
  for (const sx of [-1, 1]) {
    for (const y of [0.62, 0.9]) B.box(mm.alu, 0.04, 0.1, 6.0, sx * (W / 2 - 0.05), y, Lt - 1.7 - 3.2);
  }
  // rear bumper
  B.box(mm.chassis, 2.35, 0.16, 0.14, 0, 0.55, zR + 0.15);
  for (let i = 0; i < 6; i++) B.box(i % 2 ? mm.reflector : mm.white, 0.39, 0.1, 0.02, -0.98 + i * 0.39, 0.55, zR + 0.07);
  B.box(mm.chassis, 2.4, 0.14, 0.2, 0, 1.0, zR + 0.12);
  B.box(mm.plate, 0.52, 0.12, 0.02, 0, 0.85, zR + 0.02);
  // mudguards & flaps
  for (const sx of [-1, 1]) {
    B.box(mm.dark, 0.5, 0.04, 4.1, sx * (W / 2 - 0.3), 1.08, 0);
    B.box(mm.rubber, 0.5, 0.6, 0.02, sx * (W / 2 - 0.3), 0.6, -2.2);
  }
  // side marker lights
  const markers = new Builder();
  for (let z = zR + 1; z < zF - 0.5; z += 2.2) for (const sx of [-1, 1]) markers.box(mm.amber, 0.03, 0.06, 0.1, sx * (W / 2 + 0.01), floorY - 0.1, z);

  const accent = opts.accent || '#c8102e';
  if (type === 'curtain' || type === 'reefer') {
    const H = 2.72, top = floorY + H;
    const sideTex = trailerSideTexture(type === 'reefer' ? '#f7f7f5' : '#efefec', accent, type === 'reefer' ? 'FRIO EXPRESS' : 'ROTA PESADA');
    const sideMat = new THREE.MeshStandardMaterial({ map: sideTex, roughness: type === 'reefer' ? 0.35 : 0.75, metalness: type === 'reefer' ? 0.1 : 0 });
    for (const sx of [-1, 1]) {
      const g = new THREE.PlaneGeometry(len, H);
      if (sx < 0) { const uv = g.attributes.uv; for (let i = 0; i < uv.count; i++) uv.setX(i, 1 - uv.getX(i)); }
      B.add(g, sideMat, sx * W / 2, floorY + H / 2, (zF + zR) / 2, 0, sx * Math.PI / 2, 0);
    }
    B.box(mm.white, W - 0.02, 0.06, len, 0, top, (zF + zR) / 2);
    B.box(mm.white, W, H, 0.06, 0, floorY + H / 2, zF - 0.03);
    // rear frame + doors
    B.box(mm.grey, W + 0.04, H + 0.06, 0.08, 0, floorY + H / 2, zR + 0.04);
    B.box(mm.white, W - 0.14, H - 0.12, 0.04, 0, floorY + H / 2, zR + 0.0);
    B.box(mm.grey, 0.04, H - 0.12, 0.05, 0, floorY + H / 2, zR - 0.02);
    for (const x of [-0.85, -0.35, 0.35, 0.85]) B.cyl(mm.steel, 0.022, 0.022, H - 0.2, x, floorY + H / 2, zR - 0.04, 'y', 8);
    for (const x of [-1.15, 1.15]) for (const y of [0.4, 1.3, 2.2]) B.box(mm.steel, 0.12, 0.06, 0.04, x, floorY + y, zR - 0.03);
    // rails top & bottom
    for (const sx of [-1, 1]) { B.box(mm.alu, 0.05, 0.12, len, sx * (W / 2), top - 0.04, (zF + zR) / 2); B.box(mm.alu, 0.06, 0.16, len, sx * (W / 2), floorY + 0.04, (zF + zR) / 2); }
    if (type === 'reefer') {
      B.box(mm.white, 2.1, 1.3, 0.45, 0, top - 0.75, zF + 0.22, 0.06);
      B.box(mm.dark, 1.7, 0.9, 0.04, 0, top - 0.75, zF + 0.46);
      for (let i = 0; i < 6; i++) B.box(mm.grey, 1.6, 0.03, 0.03, 0, top - 1.1 + i * 0.13, zF + 0.48);
    }
  } else if (type === 'tanker') {
    const r = 1.18, cy = floorY + r - 0.05, tl = len - 1.2;
    B.cyl(mm.steel, r, r, tl, 0, cy, (zF + zR) / 2 - 0.2, 'z', 32);
    const cap = new THREE.SphereGeometry(r, 24, 12, 0, Math.PI * 2, 0, Math.PI / 2);
    B.add(cap, mm.steel, 0, cy, (zF + zR) / 2 - 0.2 + tl / 2, Math.PI / 2, 0, 0, 1, 0.35, 1);
    B.add(cap, mm.steel, 0, cy, (zF + zR) / 2 - 0.2 - tl / 2, -Math.PI / 2, 0, 0, 1, 0.35, 1);
    for (let i = 0; i < 5; i++) B.cyl(mm.grey, r + 0.02, r + 0.02, 0.08, 0, cy, zR + 1.5 + i * 2.6, 'z', 32);
    B.box(mm.grey, 0.6, 0.04, tl - 1, 0, cy + r + 0.05, (zF + zR) / 2);
    for (let i = 0; i < 4; i++) B.cyl(mm.dark, 0.25, 0.25, 0.12, 0, cy + r + 0.04, zR + 2.4 + i * 2.9, 'y', 16);
    for (const sx of [-1, 1]) B.box(mm.alu, 0.04, 0.04, tl - 1, sx * 0.32, cy + r + 0.45, (zF + zR) / 2);
    B.box(mm.alu, 0.4, 2.0, 0.05, 0.7, cy + 0.3, zR + 0.6);
    const band = new THREE.MeshStandardMaterial({ color: accent, roughness: 0.4 });
    B.cyl(band, r + 0.01, r + 0.01, 0.6, 0, cy, (zF + zR) / 2, 'z', 32);
  } else {
    // flatbed + 40ft container
    B.box(mm.chassis, W, 0.12, len, 0, floorY + 0.02, (zF + zR) / 2);
    const cl = 12.19, ch = 2.59, cw = 2.44;
    const cmat = new THREE.MeshStandardMaterial({ color: opts.containerColor || '#1f5f9e', map: null, roughness: 0.6, metalness: 0.3 });
    { const t = getTex('corrugated'); if (t) { const tt = t.clone(); tt.repeat.set(1, 6); tt.needsUpdate = true; cmat.map = tt; } }
    B.box(cmat, cw, ch, cl, 0, floorY + 0.08 + ch / 2, (zF + zR) / 2 + 0.3);
    for (const x of [-0.6, -0.2, 0.2, 0.6]) B.cyl(mm.steel, 0.02, 0.02, ch - 0.2, x, floorY + 0.08 + ch / 2, (zF + zR) / 2 + 0.3 - cl / 2 - 0.03, 'y', 6);
    for (const sx of [-1, 1]) for (const sy of [0, 1]) for (const sz of [-1, 1]) B.box(mm.grey, 0.18, 0.12, 0.18, sx * (cw / 2 - 0.05), floorY + 0.14 + sy * (ch - 0.06), (zF + zR) / 2 + 0.3 + sz * (cl / 2 - 0.05));
  }
  B.build(root, opts.shadows !== false);
  markers.build(root, false);

  // lights
  const lights = { brakeMat: mm.red.clone(), blinkL: mm.amber.clone(), blinkR: mm.amber.clone(), revMat: mm.white.clone() };
  lights.revMat.emissive = new THREE.Color(0xffffff); lights.revMat.emissiveIntensity = 0;
  for (const sx of [-1, 1]) {
    const add = (mat, w, x) => { const m = new THREE.Mesh(new THREE.BoxGeometry(w, 0.14, 0.05), mat); m.position.set(x, 1.0, zR - 0.0); root.add(m); };
    add(lights.brakeMat, 0.32, sx * 0.9);
    add(sx > 0 ? lights.blinkL : lights.blinkR, 0.12, sx * 1.13);
    add(lights.revMat, 0.1, sx * 0.66);
  }
  // wheels (tri-axle, super singles)
  const wheels = [];
  for (const z of [-1.31, 0, 1.31]) for (const sx of [-1, 1]) {
    const w = makeWheel(0.5, 0.4, false, false, opts.lod);
    w.position.set(sx * (W / 2 - 0.32), 0.5, z);
    root.add(w); wheels.push(w);
  }
  root.add(legs);
  return { group: root, wheels, lights, Lt, legs };
}

export function updateTrailerVisual(tm, tr, phys, time) {
  for (const w of tm.wheels) w.userData.spin.rotation.x = tr.wheelRot;
  if (tm.legs) tm.legs.position.y = (tr.legsT === undefined ? 1 : tr.legsT) * 0.42;
  if (!phys) return;
  const attached = tr.attached;
  const braking = attached && (phys.brake > 0.05 || (phys.v === 0 && phys.parking));
  tm.lights.brakeMat.emissiveIntensity = braking ? 2.2 : (attached && phys.lights ? 0.6 : 0.1);
  tm.lights.revMat.emissiveIntensity = attached && (phys.gear < 0 || phys.driveMode === 'R') ? 2 : 0;
  const blinkOn = Math.floor(time * 2.6) % 2 === 0;
  tm.lights.blinkL.emissiveIntensity = attached && (phys.blinker === -1 || phys.hazard) && blinkOn ? 3 : 0.1;
  tm.lights.blinkR.emissiveIntensity = attached && (phys.blinker === 1 || phys.hazard) && blinkOn ? 3 : 0.1;
}
