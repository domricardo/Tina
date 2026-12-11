// Detailed truck cockpit (only visible from the cabin camera): wrap-around dashboard, instrument
// pod, centre stack with infotainment screen, leather steering wheel with stalks, trimmed doors,
// sun visors, overhead console, fabric seats with belts and a sleeper bunk.
import * as THREE from 'three';
import { RoundedBoxGeometry } from 'three/examples/jsm/geometries/RoundedBoxGeometry.js';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';

// ---------------------------------------------------------------- procedural interior textures
let T = null;
function noiseCanvas(size, base, amp, seed, draw) {
  const c = document.createElement('canvas'); c.width = c.height = size;
  const x = c.getContext('2d');
  const img = x.createImageData(size, size), d = img.data;
  let s = seed;
  const rnd = () => { s = (s * 16807) % 2147483647; return s / 2147483647; };
  for (let i = 0; i < size * size; i++) {
    const n = (rnd() - 0.5) * amp;
    d[i * 4] = base[0] + n; d[i * 4 + 1] = base[1] + n; d[i * 4 + 2] = base[2] + n; d[i * 4 + 3] = 255;
  }
  x.putImageData(img, 0, 0);
  if (draw) draw(x, size, rnd);
  const t = new THREE.CanvasTexture(c);
  t.wrapS = t.wrapT = THREE.RepeatWrapping; t.colorSpace = THREE.SRGBColorSpace; t.anisotropy = 4;
  return t;
}
function textures() {
  if (T) return T;
  T = {
    plastic: noiseCanvas(128, [205, 205, 205], 26, 7),
    leather: noiseCanvas(256, [200, 200, 200], 18, 3, (x, n, r) => {
      for (let i = 0; i < 900; i++) { x.strokeStyle = `rgba(0,0,0,${0.06 + r() * 0.08})`; x.lineWidth = 1; x.beginPath(); const px = r() * n, py = r() * n; x.arc(px, py, 2 + r() * 4, 0, Math.PI * 2 * r()); x.stroke(); }
    }),
    fabric: noiseCanvas(256, [200, 200, 200], 22, 5, (x, n) => {
      for (let i = 0; i < n; i += 4) { x.fillStyle = 'rgba(0,0,0,0.10)'; x.fillRect(i, 0, 2, n); x.fillStyle = 'rgba(255,255,255,0.05)'; x.fillRect(0, i, n, 2); }
    }),
    seat: noiseCanvas(256, [200, 200, 200], 22, 9, (x, n) => {
      // quilted centre panel with stitched channels
      for (let i = 0; i < n; i += 32) { x.fillStyle = 'rgba(0,0,0,0.28)'; x.fillRect(0, i, n, 3); x.fillStyle = 'rgba(255,255,255,0.08)'; x.fillRect(0, i + 3, n, 2); }
      for (let i = 0; i < n; i += 4) { x.fillStyle = 'rgba(0,0,0,0.06)'; x.fillRect(i, 0, 1, n); }
    }),
    carpet: noiseCanvas(128, [190, 190, 190], 60, 11),
    grille: noiseCanvas(64, [40, 40, 40], 10, 13, (x, n) => { for (let i = 0; i < n; i += 4) for (let j = 0; j < n; j += 4) { x.fillStyle = '#080808'; x.beginPath(); x.arc(i + 2, j + 2, 1.2, 0, 7); x.fill(); } }),
  };
  return T;
}
let MAT = null;
function materials() {
  if (MAT) return MAT;
  const t = textures();
  const std = (o) => new THREE.MeshStandardMaterial(o);
  MAT = {
    dashTop: std({ color: 0x24272b, map: t.plastic, roughness: 0.92 }), // anti-glare top
    dash: std({ color: 0x3b3f46, map: t.plastic, roughness: 0.8 }),
    trimLight: std({ color: 0x8e8a82, map: t.plastic, roughness: 0.85 }),
    trimMid: std({ color: 0x5a5e66, map: t.plastic, roughness: 0.75 }),
    piano: std({ color: 0x0c0d0f, roughness: 0.18, metalness: 0.3 }),
    satin: std({ color: 0x9da3ab, roughness: 0.35, metalness: 0.85 }),
    leather: std({ color: 0x1d1c1c, map: t.leather, roughness: 0.62 }),
    headliner: std({ color: 0xbab3a6, map: t.fabric, roughness: 0.95 }),
    seat: std({ color: 0x3a3d44, map: t.seat, roughness: 0.9 }),
    seatSide: std({ color: 0x232427, map: t.leather, roughness: 0.65 }),
    accent: std({ color: 0xff7a1a, roughness: 0.5 }),
    carpet: std({ color: 0x2b2b2d, map: t.carpet, roughness: 1 }),
    mattress: std({ color: 0x45566b, map: t.fabric, roughness: 0.95 }),
    curtain: std({ color: 0x2f3a4a, map: t.fabric, roughness: 0.95, side: THREE.DoubleSide }),
    speaker: std({ color: 0xffffff, map: t.grille, roughness: 0.8 }),
    belt: std({ color: 0x141414, map: t.fabric, roughness: 0.9 }),
    button: std({ color: 0x2c2f34, roughness: 0.5 }),
    ledAmber: std({ color: 0x3a2200, emissive: 0xffa020, emissiveIntensity: 1.6 }),
    ledGreen: std({ color: 0x003a10, emissive: 0x30ff70, emissiveIntensity: 1.2 }),
    ledBlue: std({ color: 0x00163a, emissive: 0x2a78c8, emissiveIntensity: 0.35 }),
    wiper: std({ color: 0x111111, roughness: 0.6, metalness: 0.4 }),
  };
  return MAT;
}

class B2 {
  constructor() { this.parts = new Map(); }
  add(g, mat, x = 0, y = 0, z = 0, rx = 0, ry = 0, rz = 0) {
    const n = g.index ? g.toNonIndexed() : g.clone();
    for (const k of Object.keys(n.attributes)) if (k !== 'position' && k !== 'normal' && k !== 'uv') n.deleteAttribute(k);
    if (!n.attributes.uv) n.setAttribute('uv', new THREE.BufferAttribute(new Float32Array(n.attributes.position.count * 2), 2));
    const m = new THREE.Matrix4().compose(new THREE.Vector3(x, y, z), new THREE.Quaternion().setFromEuler(new THREE.Euler(rx, ry, rz, 'YXZ')), new THREE.Vector3(1, 1, 1));
    n.applyMatrix4(m);
    let a = this.parts.get(mat); if (!a) { a = []; this.parts.set(mat, a); } a.push(n);
  }
  box(mat, w, h, d, x, y, z, r = 0, rx = 0, ry = 0, rz = 0) {
    const g = r > 0 ? new RoundedBoxGeometry(w, h, d, 3, Math.min(r, w / 2.01, h / 2.01, d / 2.01)) : new THREE.BoxGeometry(w, h, d);
    this.add(g, mat, x, y, z, rx, ry, rz);
  }
  build(parent) {
    for (const [mat, list] of this.parts) {
      const m = new THREE.Mesh(mergeGeometries(list, false), mat);
      m.receiveShadow = true;
      parent.add(m);
    }
    this.parts.clear();
  }
}

// infotainment screen (static nav + radio UI)
function screenTexture() {
  const c = document.createElement('canvas'); c.width = 512; c.height = 300;
  const x = c.getContext('2d');
  const g = x.createLinearGradient(0, 0, 0, 300); g.addColorStop(0, '#0d1520'); g.addColorStop(1, '#070b10');
  x.fillStyle = g; x.fillRect(0, 0, 512, 300);
  // map pane
  x.fillStyle = '#132232'; x.fillRect(12, 40, 330, 248);
  x.strokeStyle = '#2b3f55'; x.lineWidth = 10;
  for (const [a, b, cc, d] of [[20, 250, 330, 80], [60, 40, 140, 288], [200, 40, 260, 288], [12, 160, 342, 170]]) { x.beginPath(); x.moveTo(a, b); x.lineTo(cc, d); x.stroke(); }
  x.strokeStyle = '#ff8a2a'; x.lineWidth = 7; x.beginPath(); x.moveTo(176, 280); x.lineTo(172, 200); x.lineTo(240, 120); x.lineTo(300, 105); x.stroke();
  x.fillStyle = '#fff'; x.beginPath(); x.moveTo(176, 250); x.lineTo(166, 272); x.lineTo(176, 266); x.lineTo(186, 272); x.fill();
  // top bar
  x.fillStyle = '#e8eef5'; x.font = '600 22px sans-serif'; x.fillText('12:45', 16, 28);
  x.fillStyle = '#7fd0ff'; x.font = '600 18px sans-serif'; x.fillText('ROTA PESADA • NAV', 110, 27);
  x.fillStyle = '#9aa4ae'; x.fillText('21°C', 450, 27);
  // right panel
  x.fillStyle = '#ff8a2a'; x.font = '800 40px sans-serif'; x.fillText('350 m', 356, 100);
  x.fillStyle = '#c8d2dc'; x.font = '600 18px sans-serif'; x.fillText('Vire à direita', 358, 128);
  x.fillStyle = '#1b2633'; x.fillRect(352, 160, 150, 128);
  x.fillStyle = '#e8eef5'; x.font = '700 20px sans-serif'; x.fillText('FM 97.4', 366, 196);
  x.fillStyle = '#8a96a3'; x.font = '500 16px sans-serif'; x.fillText('Rádio Estrada', 366, 222);
  x.fillStyle = '#34c759'; for (let i = 0; i < 9; i++) x.fillRect(366 + i * 14, 270 - (i * 7 % 30) - 10, 9, (i * 7 % 30) + 10);
  const t = new THREE.CanvasTexture(c); t.colorSpace = THREE.SRGBColorSpace;
  return t;
}

export function buildCockpit({ W, y0, y1, y2, zf, zb, winLen, mm }) {
  const M = materials();
  const interior = new THREE.Group();
  const I = new B2();
  const dx = 0.55; // driver lateral position (+X is the left side: left-hand drive)
  const eye = new THREE.Vector3(dx, y1 + 0.6, zf - 1.15);
  const iw = W - 0.16;

  // ---- dashboard: extruded side profile across the cab (u = distance back from the windscreen)
  const prof = [[0.05, -0.02], [0.3, 0.06], [0.5, 0.075], [0.6, 0.04], [0.645, -0.04], [0.64, -0.14], [0.56, -0.46], [0.42, -0.78], [0.05, -0.78]];
  const sh = new THREE.Shape(); prof.forEach(([u, v], i) => (i ? sh.lineTo(-u, v) : sh.moveTo(-u, v)));
  const dash = new THREE.ExtrudeGeometry(sh, { depth: iw, bevelEnabled: true, bevelThickness: 0.02, bevelSize: 0.02, bevelSegments: 2, curveSegments: 4 });
  dash.rotateY(-Math.PI / 2); dash.translate(iw / 2, 0, 0);
  // planar UVs so the grain is uniform
  { const p = dash.attributes.position, uv = dash.attributes.uv; for (let i = 0; i < p.count; i++) uv.setXY(i, p.getX(i) * 3, (p.getY(i) + p.getZ(i)) * 3); }
  I.add(dash, M.dash, 0, y1, zf);
  // anti-glare top pad
  I.box(M.dashTop, iw - 0.04, 0.03, 0.42, 0, y1 + 0.06, zf - 0.32, 0.012, -0.12, 0, 0);
  // chrome/satin trim strip along the dash face
  I.box(M.satin, iw - 0.1, 0.012, 0.012, 0, y1 + 0.035, zf - 0.655);
  // ---- instrument pod + hood (driver side)
  I.box(M.dash, 0.78, 0.3, 0.2, dx, y1 + 0.14, zf - 0.56, 0.05);
  I.box(M.dashTop, 0.8, 0.04, 0.22, dx, y1 + 0.3, zf - 0.6, 0.02, -0.18, 0, 0);
  I.box(M.piano, 0.7, 0.29, 0.01, dx, y1 + 0.15, zf - 0.662, 0, 0.35, 0, 0);
  // ---- centre stack angled toward the driver, with screen and switch rows
  const stackRy = -0.38, sx0 = 0.02, sz0 = zf - 0.66;
  I.box(M.trimMid, 0.6, 0.62, 0.14, sx0, y1 - 0.2, sz0, 0.04, 0, stackRy, 0);
  I.box(M.piano, 0.46, 0.27, 0.02, sx0 + Math.sin(stackRy) * -0.075, y1 - 0.02, sz0 - Math.cos(stackRy) * 0.075, 0.01, 0, stackRy, 0);
  for (let r = 0; r < 2; r++) for (let i = 0; i < 6; i++) {
    const lx = -0.2 + i * 0.08, ly = y1 - 0.25 - r * 0.09;
    const px = sx0 + Math.cos(stackRy) * lx + Math.sin(stackRy) * -0.075, pz = sz0 - Math.sin(stackRy) * lx - Math.cos(stackRy) * 0.075;
    I.box(M.button, 0.06, 0.055, 0.02, px, ly, pz, 0.008, 0, stackRy, 0);
    if ((i + r) % 3 === 0) I.box(i % 2 ? M.ledGreen : M.ledAmber, 0.025, 0.006, 0.004, px - Math.sin(stackRy) * 0.012, ly + 0.018, pz - Math.cos(stackRy) * 0.012, 0, 0, stackRy, 0);
  }
  // rotary knobs
  for (const lx of [-0.14, 0.14]) {
    const px = sx0 + Math.cos(stackRy) * lx + Math.sin(stackRy) * -0.08, pz = sz0 - Math.sin(stackRy) * lx - Math.cos(stackRy) * 0.08;
    I.add(new THREE.CylinderGeometry(0.03, 0.03, 0.03, 20), M.satin, px, y1 - 0.44, pz, Math.PI / 2, stackRy, 0);
  }
  // air vents (dash ends + centre)
  const vent = (x, y, z, ry = 0) => {
    I.box(M.piano, 0.2, 0.08, 0.03, x, y, z, 0.015, 0, ry, 0);
    for (let k = 0; k < 4; k++) I.box(M.satin, 0.18, 0.006, 0.02, x, y - 0.027 + k * 0.018, z - 0.012, 0, 0.3, ry, 0);
  };
  vent(W / 2 - 0.25, y1 - 0.06, zf - 0.655); vent(-W / 2 + 0.25, y1 - 0.06, zf - 0.655);
  vent(sx0 - 0.11, y1 + 0.16, zf - 0.6, stackRy); vent(sx0 + 0.13, y1 + 0.16, zf - 0.62, stackRy);
  // passenger side glovebox + shelf
  I.box(M.trimMid, 0.75, 0.24, 0.03, -0.62, y1 - 0.22, zf - 0.595, 0.02, -0.1, 0, 0);
  I.box(M.satin, 0.16, 0.025, 0.02, -0.62, y1 - 0.12, zf - 0.615, 0.008);
  I.box(M.carpet, iw - 0.1, 0.04, 1.4, 0, y1 - 0.8, zf - 1.15); // floor mat
  I.box(M.trimMid, iw, 0.04, zf - zb - 0.1, 0, y1 - 0.83, (zf + zb) / 2 - 0.05); // cab floor
  // sleeper side walls behind the doors (lower + upper), and a front bulkhead strip above the dash
  { const zs = zf - winLen - 0.1, len = zs - zb, zc = (zs + zb) / 2;
    for (const s of [-1, 1]) {
      I.box(M.trimMid, 0.04, y1 - y0, len, s * (W / 2 - 0.05), (y0 + y1) / 2, zc);
      I.box(M.trimLight, 0.04, y2 - y1 + 0.05, len, s * (W / 2 - 0.05), (y1 + y2) / 2, zc);
      I.box(M.satin, 0.02, 0.012, len, s * (W / 2 - 0.075), y1 + 0.02, zc);
    } }
  // ---- doors (trim, armrest, handle, speaker, window switches)
  for (const s of [-1, 1]) {
    const wx = s * (W / 2 - 0.06), zc = zf - 0.12 - winLen / 2;
    I.box(M.trimMid, 0.05, y1 - y0 - 0.1, winLen + 0.1, wx, (y0 + y1) / 2 + 0.05, zc, 0.02);
    I.box(M.trimLight, 0.06, 0.32, winLen - 0.05, wx - s * 0.005, y1 - 0.12, zc, 0.02);
    I.box(M.dashTop, 0.08, 0.04, winLen + 0.05, wx - s * 0.02, y1 + 0.02, zc, 0.015);
    I.box(M.seatSide, 0.1, 0.06, 0.55, wx - s * 0.06, y1 - 0.3, zc - 0.12, 0.025);
    I.box(M.satin, 0.03, 0.04, 0.14, wx - s * 0.04, y1 - 0.16, zc + 0.22, 0.01);
    I.add(new THREE.CylinderGeometry(0.075, 0.075, 0.01, 24), M.speaker, wx - s * 0.03, y1 - 0.62, zc + 0.25, 0, 0, Math.PI / 2);
    for (let k = 0; k < 2; k++) I.box(M.button, 0.03, 0.012, 0.04, wx - s * 0.11, y1 - 0.265, zc - 0.25 + k * 0.06, 0.004);
    // A-pillar trim + grab handle
    I.box(M.trimLight, 0.08, y2 - y1 + 0.06, 0.13, s * (W / 2 - 0.13), (y1 + y2) / 2, zf - 0.16, 0.03, -0.08, 0, 0);
    I.box(M.dashTop, 0.04, 0.4, 0.04, s * (W / 2 - 0.2), (y1 + y2) / 2, zf - 0.24, 0.015, -0.08, 0, 0);
    // window upper frame trim
    I.box(M.trimLight, 0.05, 0.08, winLen + 0.1, s * (W / 2 - 0.06), y2 - 0.04, zc, 0.02);
    // B-pillar trim
    I.box(M.trimLight, 0.08, y2 - y1, 0.14, s * (W / 2 - 0.08), (y1 + y2) / 2, zf - winLen - 0.15, 0.03);
  }
  // ---- roof: headliner, overhead console with lids, CB radio, reading lamps, sun visors
  I.box(M.headliner, iw, 0.04, zf - zb - 0.1, 0, y2 - 0.07, (zf + zb) / 2);
  I.box(M.trimLight, iw - 0.25, 0.2, 0.5, 0, y2 - 0.19, zf - 0.6, 0.05);
  for (let k = 0; k < 3; k++) {
    I.box(M.trimMid, 0.6, 0.14, 0.02, -0.68 + k * 0.68, y2 - 0.2, zf - 0.855, 0.02);
    I.box(M.satin, 0.14, 0.018, 0.02, -0.68 + k * 0.68, y2 - 0.25, zf - 0.87, 0.006);
  }
  I.box(M.piano, 0.32, 0.09, 0.03, dx - 0.02, y2 - 0.345, zf - 0.62, 0.01);
  I.box(M.ledBlue, 0.1, 0.022, 0.005, dx - 0.06, y2 - 0.34, zf - 0.638);
  for (const k of [-0.05, 0.03, 0.09]) I.box(M.button, 0.025, 0.025, 0.02, dx + k, y2 - 0.36, zf - 0.638, 0.005);
  for (const s of [-1, 1]) {
    I.box(M.headliner, 0.85, 0.025, 0.4, s * 0.58, y2 - 0.16, zf - 0.33, 0.012, s > 0 ? 0.55 : 0.25, 0, 0); // sun visors
    I.box(M.dash, 0.13, 0.03, 0.08, s * 0.92, y2 - 0.1, zf - 0.95, 0.012); // reading lamp
    I.box(M.ledAmber, 0.07, 0.004, 0.04, s * 0.92, y2 - 0.118, zf - 0.95);
  }
  // ---- seats (fabric centre, leather bolsters, headrest, belt, suspension base)
  for (const s of [-1, 1]) {
    const x = s * 0.55, z = zf - 1.15;
    I.box(M.dashTop, 0.46, 0.3, 0.45, x, y1 - 0.42, z + 0.02, 0.03);
    I.box(M.seat, 0.44, 0.12, 0.5, x, y1 - 0.2, z, 0.05);
    for (const b of [-1, 1]) I.box(M.seatSide, 0.08, 0.16, 0.52, x + b * 0.25, y1 - 0.17, z, 0.04);
    I.box(M.seat, 0.44, 0.7, 0.12, x, y1 + 0.22, z - 0.33, 0.05, -0.13, 0, 0);
    for (const b of [-1, 1]) I.box(M.seatSide, 0.09, 0.66, 0.16, x + b * 0.25, y1 + 0.2, z - 0.3, 0.04, -0.13, 0, 0);
    I.box(M.seatSide, 0.3, 0.2, 0.12, x, y1 + 0.68, z - 0.42, 0.05, -0.13, 0, 0);
    I.box(M.accent, 0.012, 0.66, 0.122, x + 0.12, y1 + 0.22, z - 0.33, 0, -0.13, 0, 0);
    // seat belt across the backrest (outboard shoulder to inboard hip)
    const bx0 = x + s * 0.2, by0 = y1 + 0.55, bx1 = x - s * 0.18, by1 = y1 - 0.12;
    const bl = Math.hypot(bx1 - bx0, by1 - by0);
    I.box(M.belt, 0.05, bl, 0.012, (bx0 + bx1) / 2, (by0 + by1) / 2, z - 0.25, 0, -0.13, 0, Math.atan2(bx1 - bx0, by0 - by1));
  }
  // ---- sleeper: rear wall, bunk with mattress, curtains, cabinets
  I.box(M.trimLight, iw, y2 - y1 + 0.75, 0.04, 0, (y1 + y2) / 2 - 0.35, zb + 0.05);
  I.box(M.trimMid, iw, 0.45, 0.72, 0, y1 - 0.55, zb + 0.42, 0.02);
  I.box(M.mattress, iw - 0.05, 0.12, 0.7, 0, y1 - 0.27, zb + 0.43, 0.05);
  I.box(M.trimLight, iw, 0.35, 0.4, 0, y2 - 0.3, zb + 0.25, 0.03);
  for (let k = 0; k < 3; k++) I.box(M.satin, 0.18, 0.015, 0.015, -0.7 + k * 0.7, y2 - 0.38, zb + 0.455, 0.005);
  for (const s of [-1, 1]) for (let k = 0; k < 6; k++) I.box(M.curtain, 0.1, y2 - y1 + 0.15, 0.02, s * (iw / 2 - 0.08 - k * 0.07), (y1 + y2) / 2 - 0.05, zb + 0.82 + (k % 2) * 0.03);
  // ---- wipers at the base of the windscreen
  for (const s of [-1, 1]) I.box(M.wiper, 0.85, 0.02, 0.02, s * 0.5, y1 + 0.1, zf + 0.03, 0, -0.06, 0, s * 0.12);
  I.build(interior);

  // ---- gauges (canvas, redrawn while driving)
  const gaugeCanvas = document.createElement('canvas'); gaugeCanvas.width = 512; gaugeCanvas.height = 256;
  const gaugeCtx = gaugeCanvas.getContext('2d');
  const gaugeTex = new THREE.CanvasTexture(gaugeCanvas); gaugeTex.colorSpace = THREE.SRGBColorSpace;
  const gauge = new THREE.Mesh(new THREE.PlaneGeometry(0.6, 0.3), new THREE.MeshBasicMaterial({ map: gaugeTex, toneMapped: false }));
  gauge.position.set(dx, y1 + 0.15, zf - 0.67);
  gauge.rotation.set(0.35, Math.PI, 0, 'YXZ');
  interior.add(gauge);
  // infotainment screen
  const scr = new THREE.Mesh(new THREE.PlaneGeometry(0.42, 0.25), new THREE.MeshBasicMaterial({ map: screenTexture(), toneMapped: false, color: 0xbbbbbb }));
  scr.position.set(sx0 + Math.sin(stackRy) * -0.088, y1 - 0.02, sz0 - Math.cos(stackRy) * 0.088);
  scr.rotation.set(0, Math.PI + stackRy, 0);
  interior.add(scr);

  // ---- steering wheel (leather rim, 3 spokes, airbag hub, controls) on a tilted column
  const wheelPivot = new THREE.Group();
  wheelPivot.position.set(dx, y1 + 0.22, zf - 0.8);
  wheelPivot.rotation.x = 0.85;
  const steering = new THREE.Group();
  steering.rotation.order = 'ZXY';
  const S = new B2();
  S.add(new THREE.TorusGeometry(0.235, 0.03, 14, 64), M.leather);
  // thicker grips at 9 and 3 o'clock
  for (const a of [0, Math.PI]) S.add(new THREE.TorusGeometry(0.235, 0.034, 12, 16, 0.7), M.leather, 0, 0, 0, 0, 0, a - 0.35);
  for (const a of [Math.PI / 2, -Math.PI / 2]) S.box(M.leather, 0.17, 0.05, 0.03, Math.cos(a + Math.PI / 2) * 0.0 + (a > 0 ? -0.135 : 0.135), -0.015, 0, 0.012);
  S.box(M.leather, 0.05, 0.16, 0.03, 0, -0.15, 0.005, 0.012);
  S.box(M.dash, 0.2, 0.15, 0.07, 0, -0.01, -0.025, 0.04);
  S.box(M.satin, 0.07, 0.02, 0.005, 0, 0.0, -0.062, 0.004);
  for (const s of [-1, 1]) for (let k = 0; k < 3; k++) S.box(M.button, 0.022, 0.022, 0.012, s * 0.13, 0.005 + (k - 1) * 0.028, -0.02, 0.004);
  S.build(steering);
  wheelPivot.add(steering);
  const C = new B2();
  C.box(M.dash, 0.13, 0.12, 0.36, 0, 0, 0.21, 0.04);
  C.add(new THREE.CylinderGeometry(0.008, 0.01, 0.2, 8), M.dashTop, 0.12, 0.02, 0.1, 0, 0, Math.PI / 2 - 0.15); // indicator stalk (left)
  C.add(new THREE.CylinderGeometry(0.008, 0.01, 0.18, 8), M.dashTop, -0.11, 0.02, 0.1, 0, 0, -Math.PI / 2 + 0.15); // wiper / retarder stalk
  C.box(M.accent, 0.02, 0.02, 0.02, 0.215, 0.034, 0.1, 0.006);
  C.build(wheelPivot);
  interior.add(wheelPivot);
  // parking brake lever on the dash (European style)
  const pb = new B2();
  pb.box(M.piano, 0.1, 0.14, 0.04, sx0 + 0.24, y1 - 0.48, zf - 0.72, 0.01, 0, stackRy, 0);
  pb.box(M.ledAmber, 0.03, 0.06, 0.03, sx0 + 0.23, y1 - 0.47, zf - 0.75, 0.01, 0, stackRy, 0);
  pb.build(interior);
  // gear selector (rotary/stalk style handle between the seats)
  const lever = new THREE.Mesh(new THREE.CylinderGeometry(0.015, 0.02, 0.22, 10), M.dashTop); lever.position.set(0.12, y1 - 0.28, zf - 1.0); interior.add(lever);
  const knob = new THREE.Mesh(new THREE.SphereGeometry(0.045, 16, 12), M.leather); knob.position.set(0.12, y1 - 0.15, zf - 1.0); interior.add(knob);

  interior.traverse(o => { if (o.isMesh) { o.castShadow = false; o.receiveShadow = true; } });
  return { interior, eye, gaugeCtx, gaugeTex, steering };
}
