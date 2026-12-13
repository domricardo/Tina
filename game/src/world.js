// World: terrain, road network, roundabout, town with traffic lights, industrial park,
// truck stop, training yard, props, sky & lighting. Static geometry is merged per material.
import * as THREE from 'three';
import { tileStatic } from './perf.js';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { RoundedBoxGeometry } from 'three/examples/jsm/geometries/RoundedBoxGeometry.js';
import { getTex } from './textures.js';
import { SpatialGrid, makeOBB, mulberry32, clamp, smoothstep } from './util.js';
import { buildTractor, buildTrailer, sharedMaterials } from './truckModel.js';
import { TRUCKS } from './data.js';

export const RING = { half: 450, r: 100, w: 19 };
const Y = { ground: 0, paved: 0.03, road: 0.06, patch: 0.08, mark: 0.1 };

// ---------------------------------------------------------------- merge helper w/ vertex colours
const _m4 = new THREE.Matrix4(), _q = new THREE.Quaternion(), _e = new THREE.Euler(), _v = new THREE.Vector3(), _s = new THREE.Vector3();
function prep(g, color) {
  let n = g.index ? g.toNonIndexed() : g;
  for (const k of Object.keys(n.attributes)) if (k !== 'position' && k !== 'normal' && k !== 'uv') n.deleteAttribute(k);
  const cnt = n.attributes.position.count;
  if (!n.attributes.uv) n.setAttribute('uv', new THREE.BufferAttribute(new Float32Array(cnt * 2), 2));
  if (!n.attributes.normal) n.computeVertexNormals();
  const c = new THREE.Color(color === undefined ? 0xffffff : color);
  const ca = new Float32Array(cnt * 3);
  for (let i = 0; i < cnt; i++) { ca[i * 3] = c.r; ca[i * 3 + 1] = c.g; ca[i * 3 + 2] = c.b; }
  n.setAttribute('color', new THREE.BufferAttribute(ca, 3));
  return n;
}
// smooth ramp profile: cosine up-slope, flat top, cosine down-slope (max grade ~16%)
function rampProfile(r, sd) {
  if (sd < r.up) return r.H * (0.5 - 0.5 * Math.cos(Math.PI * sd / r.up));
  if (sd < r.up + r.top) return r.H;
  const u = (sd - r.up - r.top) / r.down;
  return u >= 1 ? 0 : r.H * (0.5 + 0.5 * Math.cos(Math.PI * u));
}
function rampGrade(r, sd) { const e = 0.2; return (rampProfile(r, sd + e) - rampProfile(r, sd - e)) / (2 * e); }
class Merger {
  constructor() { this.map = new Map(); }
  add(g, mat, color, x = 0, y = 0, z = 0, rx = 0, ry = 0, rz = 0, sx = 1, sy = 1, sz = 1) {
    const n = prep(g, color);
    _e.set(rx, ry, rz); _q.setFromEuler(_e); _v.set(x, y, z); _s.set(sx, sy, sz);
    _m4.compose(_v, _q, _s); n.applyMatrix4(_m4);
    let a = this.map.get(mat); if (!a) { a = []; this.map.set(mat, a); } a.push(n);
  }
  build(scene, { cast = true, receive = true } = {}) {
    const out = [];
    for (const [mat, list] of this.map) {
      // chunk to keep index sizes sane
      for (let i = 0; i < list.length; i += 400) {
        const g = mergeGeometries(list.slice(i, i + 400), false);
        const m = new THREE.Mesh(g, mat);
        m.castShadow = cast && !mat.userData.noCast; m.receiveShadow = receive;
        m.matrixAutoUpdate = false; m.updateMatrix();
        scene.add(m); out.push(m);
      }
    }
    this.map.clear();
    return out;
  }
}

// ribbon along polyline
function ribbon(pts, width, texLen, y, closed = false, u0 = 0, u1 = 1) {
  const n = pts.length;
  const pos = [], uv = [], nor = [], idx = [];
  let dist = 0;
  const count = closed ? n + 1 : n;
  for (let k = 0; k < count; k++) {
    const i = k % n;
    const p = pts[i];
    const prev = pts[(i - 1 + n) % n], next = pts[(i + 1) % n];
    let tx, tz;
    if (!closed && i === 0) { tx = next[0] - p[0]; tz = next[1] - p[1]; }
    else if (!closed && i === n - 1) { tx = p[0] - prev[0]; tz = p[1] - prev[1]; }
    else { tx = next[0] - prev[0]; tz = next[1] - prev[1]; }
    const tl = Math.hypot(tx, tz) || 1; tx /= tl; tz /= tl;
    const nx = -tz, nz = tx; // left normal
    if (k > 0) { const q = pts[(k - 1) % n]; dist += Math.hypot(p[0] - q[0], p[1] - q[1]); }
    pos.push(p[0] + nx * width / 2, y, p[1] + nz * width / 2, p[0] - nx * width / 2, y, p[1] - nz * width / 2);
    uv.push(u0, dist / texLen, u1, dist / texLen);
    nor.push(0, 1, 0, 0, 1, 0);
    if (k > 0) { const a = (k - 1) * 2; idx.push(a, a + 2, a + 1, a + 1, a + 2, a + 3); }
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
  g.setAttribute('normal', new THREE.Float32BufferAttribute(nor, 3));
  g.setIndex(idx);
  return g;
}
function flatQuad(x0, z0, x1, z1, y, uvScale) {
  const g = new THREE.PlaneGeometry(x1 - x0, z1 - z0);
  g.rotateX(-Math.PI / 2);
  g.translate((x0 + x1) / 2, y, (z0 + z1) / 2);
  const p = g.attributes.position, uv = g.attributes.uv;
  for (let i = 0; i < p.count; i++) uv.setXY(i, p.getX(i) / uvScale, -p.getZ(i) / uvScale);
  return g;
}
export function roundedRectPts(h, r, seg = 20) {
  const pts = [];
  const c = h - r;
  const corners = [[c, c, 0], [-c, c, Math.PI / 2], [-c, -c, Math.PI], [c, -c, Math.PI * 1.5]];
  // start east side going +z
  for (const [cx, cz, a0] of corners) {
    for (let i = 0; i <= seg; i++) {
      const a = a0 + (i / seg) * Math.PI / 2;
      pts.push([cx + Math.cos(a) * r, cz + Math.sin(a) * r]);
    }
  }
  return pts;
}
function circlePts(cx, cz, r, seg = 64) {
  const pts = [];
  for (let i = 0; i < seg; i++) { const a = i / seg * Math.PI * 2; pts.push([cx + Math.cos(a) * r, cz + Math.sin(a) * r]); }
  return pts;
}
export function polyLength(pts, closed) {
  let L = 0; const n = pts.length;
  for (let i = 0; i < (closed ? n : n - 1); i++) { const a = pts[i], b = pts[(i + 1) % n]; L += Math.hypot(b[0] - a[0], b[1] - a[1]); }
  return L;
}

// ---------------------------------------------------------------- world
export class World {
  constructor(renderer, scene) {
    this.renderer = renderer;
    this.scene = scene;
    this.grid = new SpatialGrid(24);
    this.ramps = []; this.mapRoads = []; this.mapAreas = []; this.mapBuildings = []; this.mapMarks = [];
    this.lights = []; // traffic light intersections
    this.paved = new Uint8Array(600 * 600); // 2 m cells over [-600,600]
    this.rnd = mulberry32(1234);
    this.staticGroup = new THREE.Group();
    this.staticGroup.name = 'static';
    scene.add(this.staticGroup);
    this.signs = [];
  }

  collider(c) { this.grid.insert(c); return c; }
  box(cx, cz, w, d, rot = 0, tag = 'wall') { return this.collider(makeOBB(cx, cz, w / 2, d / 2, rot, { tag })); }
  circle(x, z, r, tag = 'pole') { return this.collider({ type: 'circle', x, z, r, tag }); }

  markPaved(fn, x0, z0, x1, z1) {
    const i0 = clamp(Math.floor((x0 + 600) / 2), 0, 599), i1 = clamp(Math.floor((x1 + 600) / 2), 0, 599);
    const j0 = clamp(Math.floor((z0 + 600) / 2), 0, 599), j1 = clamp(Math.floor((z1 + 600) / 2), 0, 599);
    for (let i = i0; i <= i1; i++) for (let j = j0; j <= j1; j++) {
      const x = i * 2 - 599, z = j * 2 - 599;
      if (fn(x, z)) this.paved[j * 600 + i] = 1;
    }
  }
  // ---------------------------------------------------------------- terrain height (training ramps)
  heightAt(x, z) {
    for (const r of this.ramps) {
      if (Math.abs(x - r.x) > r.w / 2) continue;
      const sd = (r.z0 - z);
      if (sd <= 0 || sd >= r.total) continue;
      return rampProfile(r, sd);
    }
    return 0;
  }
  buildRamps() {
    const M = this.mats;
    const r = { x: -66, z0: -150, w: 8, up: 30, top: 34, down: 30, H: 3 };
    r.total = r.up + r.top + r.down;
    this.ramps = [r];
    const pos = [], uv = [], idx = [];
    const n = Math.round(r.total);
    // top surface + side walls as one strip mesh
    for (let i = 0; i <= n; i++) {
      const sd = i * r.total / n, h = rampProfile(r, sd) + 0.04, z = r.z0 - sd;
      pos.push(r.x - r.w / 2, h, z, r.x + r.w / 2, h, z);
      uv.push(0, sd / 4, r.w / 4, sd / 4);
    }
    for (let i = 0; i < n; i++) { const a = i * 2; idx.push(a, a + 1, a + 2, a + 1, a + 3, a + 2); }
    const top = new THREE.BufferGeometry();
    top.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
    top.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
    top.setIndex(idx); top.computeVertexNormals();
    const tm = new THREE.Mesh(top, new THREE.MeshStandardMaterial({ map: getTex('concrete'), roughness: 0.95, color: 0xd8d4cc }));
    tm.receiveShadow = true; tm.castShadow = true; tm.matrixAutoUpdate = false; this.scene.add(tm);
    // side walls + parapets
    const bm = new Merger();
    for (let i = 0; i < n; i++) {
      const s0 = i * r.total / n, s1 = (i + 1) * r.total / n, sm = (s0 + s1) / 2;
      const h = rampProfile(r, sm);
      if (h < 0.05) continue;
      for (const sx of [-1, 1]) {
        bm.add(new THREE.BoxGeometry(0.3, h + 0.04, s1 - s0 + 0.02), M.wall, 0xc9c4ba, r.x + sx * (r.w / 2 + 0.15), (h + 0.04) / 2, r.z0 - sm);
        if (h > 0.6) bm.add(new THREE.BoxGeometry(0.3, 0.55, s1 - s0 + 0.02), M.paint, (i % 4 < 2) ? 0xc8102e : 0xf2f2f2, r.x + sx * (r.w / 2 + 0.15), h + 0.3, r.z0 - sm);
      }
    }
    // hill-start stop line on the up slope
    const sl = 17, hs = rampProfile(r, sl);
    bm.add(new THREE.BoxGeometry(r.w - 0.4, 0.02, 0.4), M.paint, 0xffcc00, r.x, hs + 0.06, r.z0 - sl, -Math.atan(rampGrade(r, sl)), 0, 0);
    bm.build(this.scene);
    for (const sx of [-1, 1]) this.box(r.x + sx * (r.w / 2 + 0.15), r.z0 - r.total / 2, 0.3, r.total - 4, 0, 'barrier');
    r.stopS = sl;
  }
  // nearest two-way road centre-line distances (for lane-discipline checks)
  roadDistances(x, z) {
    let d1 = 1e9, w1 = 0, i1 = -1, d2 = 1e9;
    this.mapRoads.forEach((r, ri) => {
      if (r.oneWay) return;
      const P = r.pts, n = P.length;
      let best = 1e9;
      for (let i = 0; i < (r.closed ? n : n - 1); i++) {
        const a = P[i], b = P[(i + 1) % n];
        const dx = b[0] - a[0], dz = b[1] - a[1];
        const t = clamp(((x - a[0]) * dx + (z - a[1]) * dz) / (dx * dx + dz * dz || 1), 0, 1);
        const d = Math.hypot(x - a[0] - dx * t, z - a[1] - dz * t);
        if (d < best) best = d;
      }
      if (best < d1) { d2 = d1; d1 = best; w1 = r.width; i1 = ri; } else if (best < d2) d2 = best;
    });
    return { d1, w1, i1, d2 };
  }
  // true when (x,z) lies on a road surface (or the roundabout island) grown by `margin`
  onRoad(x, z, margin = 0) {
    if (Math.hypot(x, z) < 28 + margin) return true; // roundabout ring + island
    for (const r of this.mapRoads) {
      const P = r.pts, n = P.length, hw = r.width / 2 + margin;
      for (let i = 0; i < (r.closed ? n : n - 1); i++) {
        const a = P[i], b = P[(i + 1) % n];
        const dx = b[0] - a[0], dz = b[1] - a[1];
        const t = clamp(((x - a[0]) * dx + (z - a[1]) * dz) / (dx * dx + dz * dz || 1), 0, 1);
        if (Math.hypot(x - a[0] - dx * t, z - a[1] - dz * t) < hw) return true;
      }
    }
    return false;
  }
  rectClear(x0, z0, x1, z1, margin = 0) {
    for (let i = 0; i <= 2; i++) for (let j = 0; j <= 2; j++) if (this.onRoad(x0 + (x1 - x0) * i / 2, z0 + (z1 - z0) * j / 2, margin)) return false;
    return true;
  }
  roadDistTo(ri, x, z) {
    const r = this.mapRoads[ri], P = r.pts, n = P.length;
    let best = 1e9;
    for (let i = 0; i < (r.closed ? n : n - 1); i++) {
      const a = P[i], b = P[(i + 1) % n];
      const dx = b[0] - a[0], dz = b[1] - a[1];
      const t = clamp(((x - a[0]) * dx + (z - a[1]) * dz) / (dx * dx + dz * dz || 1), 0, 1);
      best = Math.min(best, Math.hypot(x - a[0] - dx * t, z - a[1] - dz * t));
    }
    return best;
  }
  isPaved(x, z) {
    const i = Math.floor((x + 600) / 2), j = Math.floor((z + 600) / 2);
    if (i < 0 || j < 0 || i >= 600 || j >= 600) return false;
    return this.paved[j * 600 + i] === 1;
  }

  // ---------------------------------------------------------------- build all
  build(quality, timeOfDay) {
    this.quality = quality;
    const T = {
      asphalt: getTex('asphalt'), concrete: getTex('concrete'), grass: getTex('grass'), sidewalk: getTex('sidewalk'),
    };
    const std = (o) => new THREE.MeshStandardMaterial(o);
    const roadMat = (tex) => { const m = std({ map: tex, roughness: 0.92, metalness: 0, polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -2 }); m.userData.noCast = true; return m; };
    this.mats = {
      highway: roadMat(getTex('roadHighway')), road2: roadMat(getTex('road2')), street: roadMat(getTex('street')), roundabout: roadMat(getTex('roundabout')),
      asphalt: roadMat(T.asphalt),
      patch: (() => { const m = roadMat(T.asphalt); m.polygonOffsetFactor = -4; m.polygonOffsetUnits = -4; return m; })(),
      concrete: (() => { const m = std({ map: T.concrete, roughness: 0.9, polygonOffset: true, polygonOffsetFactor: -1, polygonOffsetUnits: -1 }); m.userData.noCast = true; return m; })(),
      sidewalk: (() => { const m = std({ map: T.sidewalk, roughness: 0.9, polygonOffset: true, polygonOffsetFactor: -3, polygonOffsetUnits: -3 }); m.userData.noCast = true; return m; })(),
      mark: (() => { const m = std({ color: 0xf0f0ea, roughness: 0.6, polygonOffset: true, polygonOffsetFactor: -6, polygonOffsetUnits: -6 }); m.userData.noCast = true; return m; })(),
      markY: (() => { const m = std({ color: 0xf2c200, roughness: 0.6, polygonOffset: true, polygonOffsetFactor: -6, polygonOffsetUnits: -6 }); m.userData.noCast = true; return m; })(),
      grassGround: (() => {
        // break up the 12 m texture repeat with a large-scale sample of the same texture + soft colour drift
        const m = std({ map: T.grass, roughness: 1 });
        m.onBeforeCompile = (sh) => {
          sh.fragmentShader = sh.fragmentShader.replace('#include <map_fragment>', `
            vec4 sampledDiffuseColor = texture2D( map, vMapUv );
            vec3 macroA = texture2D( map, vMapUv * 0.083 + vec2(0.31, 0.17) ).rgb;
            vec3 macroB = texture2D( map, vMapUv * 0.017 + vec2(0.7, 0.4) ).rgb;
            float ma = dot(macroA, vec3(0.333)), mb = dot(macroB, vec3(0.333));
            sampledDiffuseColor.rgb *= mix(0.78, 1.18, smoothstep(0.12, 0.4, ma));
            sampledDiffuseColor.rgb = mix(sampledDiffuseColor.rgb, sampledDiffuseColor.rgb * vec3(1.12, 1.0, 0.78), smoothstep(0.18, 0.36, mb));
            diffuseColor *= sampledDiffuseColor;`);
        };
        m.customProgramCacheKey = () => 'grassMacro';
        return m;
      })(),
      gravel: (() => { const m = std({ map: getTex('gravel'), roughness: 1, polygonOffset: true, polygonOffsetFactor: -1, polygonOffsetUnits: -1 }); m.userData.noCast = true; return m; })(),
      curb: std({ color: 0xbdbab3, roughness: 0.85, vertexColors: true }),
      wall: std({ color: 0xffffff, roughness: 0.85, vertexColors: true }),
      facadeOffice: std({ map: getTex('facadeOffice'), roughness: 0.4, metalness: 0.3, vertexColors: true }),
      facadeResid: std({ map: getTex('facadeResid'), roughness: 0.85, vertexColors: true }),
      facadeBrick: std({ map: getTex('facadeBrick'), roughness: 0.85, vertexColors: true }),
      roof: std({ map: getTex('roof'), roughness: 0.95, vertexColors: true }),
      corrugated: std({ map: getTex('corrugated'), roughness: 0.6, metalness: 0.35, vertexColors: true }),
      metal: std({ color: 0xffffff, roughness: 0.45, metalness: 0.7, vertexColors: true }),
      darkMetal: std({ color: 0x2a2d31, roughness: 0.5, metalness: 0.6, vertexColors: true }),
      paint: std({ color: 0xffffff, roughness: 0.55, vertexColors: true }),
      dockDoor: std({ color: 0xffffff, roughness: 0.5, metalness: 0.4, vertexColors: true }),
      glassDark: std({ color: 0x1a2530, roughness: 0.1, metalness: 0.8, vertexColors: true }),
      emissive: std({ color: 0xffffff, emissive: 0xfff4d0, emissiveIntensity: 1.2, vertexColors: true }),
    };
    this.buildSky(timeOfDay);
    this.gm = new Merger();
    this.buildGround();
    this.buildRoads();
    this.buildAreas();
    this.buildTown();
    this.buildIndustrial();
    this.buildTruckStop();
    this.buildTrainingYard();
    this.buildRamps();
    this.buildRoundabout();
    this.buildProps();
    this.buildVegetation();
    this.buildTrafficLights();
    this.buildSigns();
    this.marks.build(this.scene, { cast: false });
    this.gm.build(this.scene, { cast: false });
    this.flushFrozen();
    this.tileInfo = tileStatic(this.scene, { size: 300, minTris: 6000 });
    // map bounds
    const B = 575;
    this.box(0, B + 5, 1200, 10); this.box(0, -B - 5, 1200, 10); this.box(B + 5, 0, 10, 1200); this.box(-B - 5, 0, 10, 1200);
  }

  // ---------------------------------------------------------------- sky & light
  buildSky(tod) {
    const scene = this.scene;
    const sunset = tod === 'sunset';
    const elev = sunset ? 10 : 50, azim = sunset ? 250 : 145;
    const phi = THREE.MathUtils.degToRad(90 - elev), theta = THREE.MathUtils.degToRad(azim);
    const sunDir = new THREE.Vector3().setFromSphericalCoords(1, phi, theta);
    this.sunDir = sunDir;
    const P = sunset
      ? { zen: [0.10, 0.16, 0.38], hor: [1.05, 0.52, 0.26], gnd: [0.22, 0.17, 0.14], sun: [1.6, 0.75, 0.3], cloud: [1.0, 0.62, 0.45] }
      : { zen: [0.10, 0.28, 0.75], hor: [0.62, 0.76, 0.92], gnd: [0.30, 0.32, 0.33], sun: [1.4, 1.25, 1.0], cloud: [1.0, 1.0, 1.02] };
    const v3 = (a) => new THREE.Vector3(a[0], a[1], a[2]);
    const skyMat = new THREE.ShaderMaterial({
      side: THREE.BackSide, depthWrite: false,
      uniforms: { sunDir: { value: sunDir }, zen: { value: v3(P.zen) }, hor: { value: v3(P.hor) }, gnd: { value: v3(P.gnd) }, sunC: { value: v3(P.sun) }, cloudC: { value: v3(P.cloud) } },
      vertexShader: 'varying vec3 vDir; void main(){ vDir = position; gl_Position = projectionMatrix * modelViewMatrix * vec4(position,1.0); }',
      fragmentShader: `varying vec3 vDir; uniform vec3 sunDir, zen, hor, gnd, sunC, cloudC;
        float hash(vec2 p){ return fract(sin(dot(p, vec2(127.1,311.7))) * 43758.5453); }
        float noise(vec2 p){ vec2 i = floor(p), f = fract(p); f = f*f*(3.0-2.0*f);
          return mix(mix(hash(i), hash(i+vec2(1,0)), f.x), mix(hash(i+vec2(0,1)), hash(i+vec2(1,1)), f.x), f.y); }
        float fbm(vec2 p){ float v = 0.0, a = 0.5; for (int i = 0; i < 6; i++){ v += a * noise(p); p = p * 2.03 + vec2(1.7, 9.2); a *= 0.5; } return v; }
        void main(){
          vec3 d = normalize(vDir); float h = d.y;
          vec3 col = mix(hor, zen, pow(clamp(h, 0.0, 1.0), 0.5));
          col = mix(col, gnd, smoothstep(0.0, -0.06, h));
          float s = max(dot(d, sunDir), 0.0);
          col += sunC * (pow(s, 900.0) * 30.0 + pow(s, 40.0) * 0.5 + pow(s, 6.0) * 0.18);
          if (h > 0.0) {
            vec2 uv = d.xz / (h + 0.12) * 2.2;
            float c = fbm(uv * 0.9 + vec2(3.0, 1.0));
            float cov = smoothstep(0.48, 0.78, c) * smoothstep(0.0, 0.18, h);
            vec3 cc = cloudC * (0.78 + 0.35 * pow(s, 4.0)) * mix(0.85, 1.05, smoothstep(0.5, 0.8, c));
            col = mix(col, cc, cov * 0.88);
          }
          gl_FragColor = vec4(col, 1.0);
        }`,
    });
    const skyScene = new THREE.Scene();
    skyScene.add(new THREE.Mesh(new THREE.SphereGeometry(1000, 48, 24), skyMat));
    const cubeRT = new THREE.WebGLCubeRenderTarget(512, { type: THREE.HalfFloatType });
    const cubeCam = new THREE.CubeCamera(1, 3000, cubeRT);
    cubeCam.update(this.renderer, skyScene);
    scene.background = cubeRT.texture;
    const pmrem = new THREE.PMREMGenerator(this.renderer);
    const env = pmrem.fromScene(skyScene, 0, 1, 3000);
    scene.environment = env.texture;
    scene.environmentIntensity = sunset ? 0.9 : 0.75;
    scene.backgroundIntensity = 1.0;
    pmrem.dispose();
    this.envMap = env.texture;
    this.skyCube = cubeRT;
    const fogCol = new THREE.Color().setRGB(P.hor[0] * 0.92, P.hor[1] * 0.92, P.hor[2] * 0.92);
    scene.fog = new THREE.Fog(fogCol, 500, 2300);
    this.fogColor = fogCol;

    const hemi = new THREE.HemisphereLight(sunset ? 0xffd2b0 : 0xcfe4ff, sunset ? 0x6a5040 : 0x5a5a40, sunset ? 1.1 : 0.75);
    scene.add(hemi);
    const sun = new THREE.DirectionalLight(sunset ? 0xffb070 : 0xfff2e0, sunset ? 3.4 : 3.0);
    sun.position.copy(sunDir).multiplyScalar(200);
    sun.castShadow = true;
    const sc = sun.shadow.camera;
    sc.left = -70; sc.right = 70; sc.top = 70; sc.bottom = -70; sc.near = 10; sc.far = 450;
    sun.shadow.bias = -0.0004; sun.shadow.normalBias = 0.04;
    scene.add(sun); scene.add(sun.target);
    this.sun = sun; this.hemi = hemi;
  }
  setShadowQuality(size) {
    const s = this.sun.shadow;
    if (size <= 0) { this.renderer.shadowMap.enabled = false; this.sun.castShadow = false; return; }
    this.renderer.shadowMap.enabled = true; this.sun.castShadow = true;
    if (s.mapSize.x !== size) { s.mapSize.set(size, size); if (s.map) { s.map.dispose(); s.map = null; } }
  }
  updateSun(target) {
    // keep shadow frustum on the player, snapped to texels to avoid shimmer
    const size = 140, res = this.sun.shadow.mapSize.x || 1024;
    const step = size / res;
    const tx = Math.round(target.x / step) * step, tz = Math.round(target.z / step) * step;
    this.sun.target.position.set(tx, 0, tz);
    this.sun.position.set(tx + this.sunDir.x * 220, this.sunDir.y * 220, tz + this.sunDir.z * 220);
    this.sun.target.updateMatrixWorld();
  }

  // ---------------------------------------------------------------- ground & hills
  buildGround() {
    const g = new THREE.PlaneGeometry(3600, 3600);
    g.rotateX(-Math.PI / 2);
    const uv = g.attributes.uv; for (let i = 0; i < uv.count; i++) uv.setXY(i, uv.getX(i) * 300, uv.getY(i) * 300);
    const m = new THREE.Mesh(g, this.mats.grassGround);
    m.receiveShadow = true;
    m.matrixAutoUpdate = false;
    this.scene.add(m);
    // hills ring
    const segA = 160, segR = 26;
    const pos = [], col = [], uvs = [], idx = [];
    const rnd = mulberry32(99);
    const ph = Array.from({ length: 6 }, () => rnd() * 10);
    const c1 = new THREE.Color(0x5d7a3a), c2 = new THREE.Color(0x6f6a52), c3 = new THREE.Color(0x8c8a80);
    for (let j = 0; j <= segR; j++) {
      const r = 640 + Math.pow(j / segR, 1.4) * 1100;
      for (let i = 0; i <= segA; i++) {
        const a = i / segA * Math.PI * 2;
        const n = Math.sin(a * 3 + ph[0]) * 0.5 + Math.sin(a * 7 + ph[1]) * 0.3 + Math.sin(a * 13 + ph[2] + r * 0.004) * 0.2 + Math.sin(a * 23 + ph[3]) * 0.12;
        let h = smoothstep(640, 900, r) * (60 + n * 55 + (r - 640) * 0.08);
        if (j === segR) h *= 0.6;
        h = Math.max(0, h);
        pos.push(Math.cos(a) * r, h - 1, Math.sin(a) * r);
        const t = clamp(h / 160, 0, 1);
        const cc = t < 0.5 ? c1.clone().lerp(c2, t * 2) : c2.clone().lerp(c3, (t - 0.5) * 2);
        col.push(cc.r, cc.g, cc.b);
        uvs.push(Math.cos(a) * r / 40, Math.sin(a) * r / 40);
      }
    }
    for (let j = 0; j < segR; j++) for (let i = 0; i < segA; i++) {
      const a = j * (segA + 1) + i, b = a + segA + 1;
      idx.push(a, a + 1, b, a + 1, b + 1, b);
    }
    const hg = new THREE.BufferGeometry();
    hg.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
    hg.setAttribute('color', new THREE.Float32BufferAttribute(col, 3));
    hg.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
    hg.setIndex(idx); hg.computeVertexNormals();
    const hm = new THREE.Mesh(hg, new THREE.MeshStandardMaterial({ vertexColors: true, map: getTex('grass'), roughness: 1 }));
    hm.matrixAutoUpdate = false;
    this.scene.add(hm);
    // distant forest band (instanced cones on hills)
    this.hillTrees = [];
    for (let i = 0; i < 900; i++) {
      const a = rnd() * Math.PI * 2, r = 660 + rnd() * 420;
      this.hillTrees.push([Math.cos(a) * r, Math.sin(a) * r, a, r]);
    }
    this.hillHeight = (a, r) => {
      const n = Math.sin(a * 3 + ph[0]) * 0.5 + Math.sin(a * 7 + ph[1]) * 0.3 + Math.sin(a * 13 + ph[2] + r * 0.004) * 0.2 + Math.sin(a * 23 + ph[3]) * 0.12;
      return Math.max(0, smoothstep(640, 900, r) * (60 + n * 55 + (r - 640) * 0.08)) - 1;
    };
  }

  // ---------------------------------------------------------------- roads
  addRoad(pts, width, mat, closed = false, texLen = 12, limit = 50) {
    const g = ribbon(pts, width, texLen, Y.road, closed);
    this.gm.add(g, mat);
    this.mapRoads.push({ pts, width, closed });
    // paved mask
    const n = pts.length;
    for (let i = 0; i < (closed ? n : n - 1); i++) {
      const a = pts[i], b = pts[(i + 1) % n];
      const hw = width / 2 + 1;
      const fn = (x, z) => {
        const dx = b[0] - a[0], dz = b[1] - a[1];
        const t = clamp(((x - a[0]) * dx + (z - a[1]) * dz) / (dx * dx + dz * dz || 1), 0, 1);
        return Math.hypot(x - a[0] - dx * t, z - a[1] - dz * t) <= hw;
      };
      this.markPaved(fn, Math.min(a[0], b[0]) - hw, Math.min(a[1], b[1]) - hw, Math.max(a[0], b[0]) + hw, Math.max(a[1], b[1]) + hw);
    }
  }
  addPatch(cx, cz, w, d) {
    const g = flatQuad(cx - w / 2, cz - d / 2, cx + w / 2, cz + d / 2, Y.patch, 8);
    this.gm.add(g, this.mats.patch);
    this.markPaved(() => true, cx - w / 2, cz - d / 2, cx + w / 2, cz + d / 2);
  }
  buildRoads() {
    const M = this.mats;
    const ring = roundedRectPts(RING.half, RING.r, 24);
    this.ringPts = ring;
    this.addRoad(ring, RING.w, M.highway, true, 12);
    // gravel shoulders either side of the motorway (drawn under the asphalt)
    this.gm.add(ribbon(ring, RING.w + 3.2, 6, Y.paved, true), M.gravel);
    const E = RING.half - RING.w / 2 + 0.5; // inner edge
    const seg = (x0, z0, x1, z1, w, mat) => this.addRoad([[x0, z0], [x1, z1]], w, mat, false, 12);
    // avenues to roundabout
    seg(0, 27, 0, E, 11, M.road2); seg(0, -27, 0, -E, 11, M.road2);
    seg(27, 0, E, 0, 11, M.road2); seg(-27, 0, -E, 0, 11, M.road2);
    // town streets
    for (const x of [-160, -310]) seg(x, 5, x, E, 10, M.street);
    for (const z of [160, 310]) seg(-5, z, -E, z, 10, M.street);
    // industrial roads
    seg(5, 200, E, 200, 11, M.road2);
    seg(230, 5, 230, E, 11, M.road2);
    // driveways
    seg(100, -5, 100, -52, 10, M.road2);
    seg(5, -240, 42, -240, 10, M.road2);
    seg(-240, -5, -240, -42, 10, M.road2);
    seg(-5, -240, -42, -240, 10, M.road2);
    // patches (junctions)
    const P = (x, z, w, d) => this.addPatch(x, z, w, d);
    for (const [x, z] of [[0, 450], [0, -450], [-160, 450], [-310, 450], [230, 450]]) P(x, z, 13, RING.w + 1);
    for (const [x, z] of [[450, 0], [-450, 0], [-450, 160], [-450, 310], [450, 200]]) P(x, z, RING.w + 1, 13);
    for (const x of [-160, -310]) P(x, 0, 12, 13);
    for (const z of [160, 310]) P(0, z, 13, 12);
    P(0, 200, 13, 13); P(230, 0, 13, 13); P(230, 200, 13, 13);
    P(100, 0, 12, 12); P(-240, 0, 12, 12); P(0, -240, 12, 12);
    for (const x of [-160, -310]) for (const z of [160, 310]) P(x, z, 12, 12);
    this.intersections = [[-160, 160], [-310, 160], [-160, 310], [-310, 310]];
    // stop lines at T junctions (minor approach)
    const stop = (x, z, w, d) => { const g = flatQuad(x - w / 2, z - d / 2, x + w / 2, z + d / 2, Y.mark, 1); this.marks.add(g, M.mark); };
    this.marks = new Merger();
    for (const x of [-160, -310]) { stop(x - 2.5, 7.1, 4.8, 0.4); stop(x + 2.5, E - 2.6 - 6.5, 4.8, 0.4); }
    for (const z of [160, 310]) { stop(-7.1, z + 2.5, 0.4, 4.8); }
    stop(-2.75, E - 6.6, 5.3, 0.4); stop(2.75, -E + 6.6, 5.3, 0.4); stop(E - 6.6, -2.75, 0.4, 5.3); stop(-E + 6.6, 2.75, 0.4, 5.3);
    // crosswalks at town intersections
    for (const [cx, cz] of this.intersections) {
      for (const [dx, dz, horiz] of [[0, 8, true], [0, -8, true], [8, 0, false], [-8, 0, false]]) {
        for (let i = -3; i <= 3; i++) {
          const x = cx + dx + (horiz ? i * 1.2 : 0), z = cz + dz + (horiz ? 0 : i * 1.2);
          const g = horiz ? flatQuad(x - 0.3, z - 1.5, x + 0.3, z + 1.5, Y.mark, 1) : flatQuad(x - 1.5, z - 0.3, x + 1.5, z + 0.3, Y.mark, 1);
          this.marks.add(g, M.mark);
        }
      }
    }
  }

  // ---------------------------------------------------------------- paved areas
  area(x0, z0, x1, z1, mat, type) {
    const g = flatQuad(x0, z0, x1, z1, Y.paved, mat === this.mats.concrete ? 8 : 10);
    this.gm.add(g, mat);
    this.mapAreas.push({ x0, z0, x1, z1, type });
    this.markPaved(() => true, x0, z0, x1, z1);
  }
  line(x0, z0, x1, z1, w = 0.15, mat) {
    const dx = x1 - x0, dz = z1 - z0, L = Math.hypot(dx, dz);
    const g = new THREE.PlaneGeometry(w, L); g.rotateX(-Math.PI / 2);
    this.marks.add(g, mat || this.mats.mark, 0xffffff, (x0 + x1) / 2, Y.mark - 0.02, (z0 + z1) / 2, 0, Math.atan2(dx, dz), 0);
  }
  bayLines(x0, z0, count, w, len, dir, axis = 'x', mat) {
    // bays along axis, extending len in dir (+1/-1) along the other axis
    for (let i = 0; i <= count; i++) {
      if (axis === 'x') this.line(x0 + i * w, z0, x0 + i * w, z0 + dir * len, 0.15, mat);
      else this.line(x0, z0 + i * w, x0 + dir * len, z0 + i * w, 0.15, mat);
    }
    if (axis === 'x') this.line(x0, z0, x0 + count * w, z0, 0.15, mat); else this.line(x0, z0, x0, z0 + count * w, 0.15, mat);
  }
  buildAreas() {
    const M = this.mats;
    // training yard
    // (the south-west corner is cut so the concrete stays clear of the motorway curve)
    this.area(-430, -385, -40, -40, M.concrete, 'yard');
    this.area(-385, -430, -40, -385, M.concrete, 'yard');
    // truck stop lot
    this.area(40, -400, 420, -50, M.asphalt, 'lot');
    // industrial yards
    this.area(20, 207, 222, 300, M.concrete, 'yard');
    this.area(238, 207, 435, 300, M.concrete, 'yard');
    this.area(238, 80, 435, 193, M.concrete, 'yard');
    this.area(20, 12, 222, 193, M.concrete, 'yard');
  }

  // ---------------------------------------------------------------- buildings
  building(x0, z0, x1, z1, h, kind, tint = 0xffffff, rot = 0) {
    const M = this.mats;
    const mat = kind === 'office' ? M.facadeOffice : kind === 'brick' ? M.facadeBrick : kind === 'resid' ? M.facadeResid : kind === 'metal' ? M.corrugated : M.wall;
    const w = x1 - x0, d = z1 - z0, cx = (x0 + x1) / 2, cz = (z0 + z1) / 2;
    const us = kind === 'metal' ? 4 : 12, vs = kind === 'metal' ? h : 9;
    const wall = (len, px, pz, ry) => {
      const g = new THREE.PlaneGeometry(len, h);
      const uv = g.attributes.uv; for (let i = 0; i < uv.count; i++) uv.setXY(i, uv.getX(i) * len / us, uv.getY(i) * h / vs);
      this.bm.add(g, mat, tint, px, h / 2, pz, 0, ry, 0);
    };
    wall(w, cx, z1, 0); wall(w, cx, z0, Math.PI); wall(d, x1, cz, Math.PI / 2); wall(d, x0, cz, -Math.PI / 2);
    const roof = new THREE.PlaneGeometry(w, d); roof.rotateX(-Math.PI / 2);
    const ruv = roof.attributes.uv; for (let i = 0; i < ruv.count; i++) ruv.setXY(i, ruv.getX(i) * w / 8, ruv.getY(i) * d / 8);
    this.bm.add(roof, M.roof, 0xffffff, cx, h, cz);
    if (kind !== 'metal') {
      // parapet
      const pc = 0xb8b4ac;
      this.bm.add(new THREE.BoxGeometry(w + 0.4, 0.8, 0.4), M.wall, pc, cx, h + 0.4, z1);
      this.bm.add(new THREE.BoxGeometry(w + 0.4, 0.8, 0.4), M.wall, pc, cx, h + 0.4, z0);
      this.bm.add(new THREE.BoxGeometry(0.4, 0.8, d), M.wall, pc, x1, h + 0.4, cz);
      this.bm.add(new THREE.BoxGeometry(0.4, 0.8, d), M.wall, pc, x0, h + 0.4, cz);
      // rooftop units
      const n = Math.floor(this.rnd() * 3);
      for (let i = 0; i < n; i++) this.bm.add(new THREE.BoxGeometry(2 + this.rnd() * 2, 1.5, 2 + this.rnd() * 2), M.metal, 0x9aa0a6, cx + (this.rnd() - 0.5) * w * 0.6, h + 0.75, cz + (this.rnd() - 0.5) * d * 0.6);
    } else {
      // gable-ish roof edge trims
      this.bm.add(new THREE.BoxGeometry(w + 0.6, 0.5, 0.5), M.metal, 0x6d747c, cx, h, z1);
      this.bm.add(new THREE.BoxGeometry(w + 0.6, 0.5, 0.5), M.metal, 0x6d747c, cx, h, z0);
    }
    this.box(cx, cz, w, d, 0, 'building');
    this.mapBuildings.push({ x0, z0, x1, z1, kind });
  }
  buildTown() {
    this.curbRects = this.curbRects || [];
    this.curbCircles = [{ x: 0, z: 0, r: 15.8 }]; // roundabout island
    this.bm = new Merger();
    const M = this.mats;
    const xs = [[-436, -315], [-305, -165], [-155, -6.5]];
    const zs = [[6.5, 155], [165, 305], [315, 436]];
    const kinds = ['resid', 'office', 'brick', 'resid'];
    const tints = [0xffffff, 0xf3e6d0, 0xe0e8f0, 0xffe8e0, 0xe8f0e0];
    let bi = 0;
    for (const [bx0, bx1] of xs) for (const [bz0, bz1] of zs) {
      bi++;
      // sidewalk ring + curb
      const sw = 4;
      // sidewalks and curbs in ~6 m pieces, dropping any piece that would reach the ring road's curve
      const piece = (a, b, c, d, fn) => {
        const nx = Math.max(1, Math.round((c - a) / 6)), nz = Math.max(1, Math.round((d - b) / 6));
        for (let i = 0; i < nx; i++) for (let j = 0; j < nz; j++) {
          const p0 = a + (c - a) * i / nx, p1 = a + (c - a) * (i + 1) / nx, q0 = b + (d - b) * j / nz, q1 = b + (d - b) * (j + 1) / nz;
          if (this.insideRing(p0, q0, p1, q1, 0.6) && this.rectClear(p0, q0, p1, q1, -0.3)) fn(p0, q0, p1, q1);
        }
      };
      for (const [a, b, c, d] of [[bx0, bz0, bx1, bz0 + sw], [bx0, bz1 - sw, bx1, bz1], [bx0, bz0 + sw, bx0 + sw, bz1 - sw], [bx1 - sw, bz0 + sw, bx1, bz1 - sw]]) {
        piece(a, b, c, d, (p0, q0, p1, q1) => { this.bm.add(flatQuad(p0, q0, p1, q1, 0.14, 2), M.sidewalk, 0xffffff); this.curbRects.push([p0, q0, p1, q1]); });
      }
      piece(bx0, bz0 - 0.125, bx1, bz0 + 0.125, (p0, q0, p1, q1) => this.bm.add(new THREE.BoxGeometry(p1 - p0, 0.14, 0.25), M.curb, 0xffffff, (p0 + p1) / 2, 0.07, bz0));
      piece(bx0, bz1 - 0.125, bx1, bz1 + 0.125, (p0, q0, p1, q1) => this.bm.add(new THREE.BoxGeometry(p1 - p0, 0.14, 0.25), M.curb, 0xffffff, (p0 + p1) / 2, 0.07, bz1));
      piece(bx0 - 0.125, bz0, bx0 + 0.125, bz1, (p0, q0, p1, q1) => this.bm.add(new THREE.BoxGeometry(0.25, 0.14, q1 - q0), M.curb, 0xffffff, bx0, 0.07, (q0 + q1) / 2));
      piece(bx1 - 0.125, bz0, bx1 + 0.125, bz1, (p0, q0, p1, q1) => this.bm.add(new THREE.BoxGeometry(0.25, 0.14, q1 - q0), M.curb, 0xffffff, bx1, 0.07, (q0 + q1) / 2));
      if (bi === 5) { this.parks = this.parks || []; this.parks.push([bx0 + 8, bz0 + 8, bx1 - 8, bz1 - 8]); continue; } // park
      // buildings around perimeter
      const m = 7;
      const place = (x0, z0, x1, z1) => {
        if (!this.insideRing(x0, z0, x1, z1, 5) || !this.rectClear(x0, z0, x1, z1, 1.5)) return; // keep clear of roads
        const kind = kinds[Math.floor(this.rnd() * kinds.length)];
        const h = kind === 'office' ? 18 + Math.floor(this.rnd() * 4) * 9 : 9 + Math.floor(this.rnd() * 3) * 3;
        this.building(x0, z0, x1, z1, h, kind, tints[Math.floor(this.rnd() * tints.length)]);
      };
      const depth = 18;
      // along bz0 & bz1 edges
      for (const edge of [0, 1]) {
        let x = bx0 + m;
        while (x < bx1 - m - 12) {
          const w = Math.min(16 + this.rnd() * 18, bx1 - m - x);
          if (edge === 0) place(x, bz0 + m, x + w - 1.5, bz0 + m + depth); else place(x, bz1 - m - depth, x + w - 1.5, bz1 - m);
          x += w;
        }
      }
      // along sides (between)
      for (const side of [0, 1]) {
        let z = bz0 + m + depth + 3;
        while (z < bz1 - m - depth - 15) {
          const d = Math.min(16 + this.rnd() * 14, bz1 - m - depth - 3 - z);
          if (side === 0) place(bx0 + m, z, bx0 + m + depth, z + d - 1.5); else place(bx1 - m - depth, z, bx1 - m, z + d - 1.5);
          z += d;
        }
      }
    }
    this.bm.build(this.scene);
  }

  dockWall(x0, x1, zWall, facing, doors, h = 12) {
    // dock doors on a wall (facing: +1 means doors face +z)
    const M = this.mats;
    for (const dx of doors) {
      const z = zWall + facing * 0.06;
      this.bm.add(new THREE.BoxGeometry(3.6, 3.4, 0.1), M.dockDoor, 0xc9ccd0, dx, 1.3 + 1.7, z);
      for (let i = 0; i < 8; i++) this.bm.add(new THREE.BoxGeometry(3.5, 0.03, 0.14), M.darkMetal, 0xffffff, dx, 1.4 + i * 0.42, z);
      this.bm.add(new THREE.BoxGeometry(4.4, 0.3, 0.3), M.paint, 0xf2c200, dx, 4.85, zWall + facing * 0.15);
      for (const s of [-1, 1]) {
        this.bm.add(new THREE.BoxGeometry(0.35, 0.5, 0.35), M.darkMetal, 0x222222, dx + s * 1.35, 1.1, zWall + facing * 0.2);
        this.bm.add(new THREE.BoxGeometry(0.25, 4.6, 0.25), M.paint, 0xf2c200, dx + s * 2.1, 2.3, zWall + facing * 0.15);
      }
      this.bm.add(new THREE.BoxGeometry(3.6, 1.2, 1.2), M.wall, 0x8a8780, dx, 0.6, zWall + facing * 0.6);
      // dock lamp
      this.bm.add(new THREE.BoxGeometry(0.4, 0.2, 0.3), M.emissive, 0xffffff, dx, 5.4, zWall + facing * 0.25);
      // bay lines
      this.line(dx - 2.15, zWall + facing * 1.2, dx - 2.15, zWall + facing * 20, 0.15, this.mats.markY);
      this.line(dx + 2.15, zWall + facing * 1.2, dx + 2.15, zWall + facing * 20, 0.15, this.mats.markY);
      // number
    }
  }
  freeze(group) {
    // merge an object hierarchy into the static merger, preserving materials
    group.updateMatrixWorld(true);
    group.traverse(o => {
      if (!o.isMesh || !o.visible) return;
      let p = o.parent, vis = true; while (p) { if (!p.visible) vis = false; p = p.parent; }
      if (!vis) return;
      const g = o.geometry.index ? o.geometry.toNonIndexed() : o.geometry.clone();
      for (const k of Object.keys(g.attributes)) if (k !== 'position' && k !== 'normal' && k !== 'uv') g.deleteAttribute(k);
      if (!g.attributes.uv) g.setAttribute('uv', new THREE.BufferAttribute(new Float32Array(g.attributes.position.count * 2), 2));
      g.applyMatrix4(o.matrixWorld);
      if (!this.frozen) { this.frozen = new Map(); this.frozenMat = new Map(); }
      const mt = o.material;
      const key = [mt.type, mt.color && mt.color.getHex(), mt.emissive && mt.emissive.getHex(), mt.emissiveIntensity, mt.roughness, mt.metalness,
        mt.map && (mt.map.userData.key || mt.map.uuid), mt.transparent, mt.opacity, mt.side, mt.alphaTest].join('|');
      if (!this.frozenMat.has(key)) this.frozenMat.set(key, mt);
      const mat = this.frozenMat.get(key);
      let a = this.frozen.get(mat); if (!a) { a = []; this.frozen.set(mat, a); } a.push(g);
    });
  }
  flushFrozen() {
    if (!this.frozen) return;
    for (const [mat, list] of this.frozen) {
      const m = new THREE.Mesh(mergeGeometries(list, false), mat);
      m.castShadow = !mat.transparent; m.receiveShadow = true; m.matrixAutoUpdate = false;
      this.scene.add(m);
    }
    this.frozen = null;
  }
  parkedRig(x, z, h, truckIdx, trailerType, color, withTractor = true) {
    const g = new THREE.Group();
    const tr = buildTrailer(trailerType, { accent: color, containerColor: ['#1f5f9e', '#b33a2b', '#2f7d4a', '#d07a12'][Math.floor(this.rnd() * 4)], lod: true });
    // trailer axle at kingpin - Lt
    tr.group.position.set(x - Math.sin(h) * 7.9, 0, z - Math.cos(h) * 7.9);
    tr.group.rotation.y = h;
    g.add(tr.group);
    if (withTractor) {
      const spec = TRUCKS[truckIdx % TRUCKS.length];
      const tm = buildTractor(spec, { color }, { shadows: true, lod: true });
      if (tm.interior) tm.interior.visible = false;
      const hitch = spec.axles === 3 ? 0.15 : 0.35;
      tm.group.position.set(x - Math.sin(h) * hitch, 0, z - Math.cos(h) * hitch);
      tm.group.rotation.y = h;
      g.add(tm.group);
      const L = spec.wheelbase, fo = spec.style.nose === 'long' ? 1.55 : 1.45, ro = spec.axles === 3 ? 1.35 : 1.05;
      const c = (L + fo - ro) / 2 - hitch;
      this.box(x + Math.sin(h) * c, z + Math.cos(h) * c, 2.5, L + fo + ro, h, 'vehicle');
    } else {
      // landing gear down - nothing extra
    }
    const c = (1.6 - 12) / 2;
    this.box(x + Math.sin(h) * c, z + Math.cos(h) * c, 2.55, 13.6, h, 'vehicle');
    this.freeze(g);
  }
  buildIndustrial() {
    this.bm = new Merger();
    const M = this.mats;
    // warehouses
    const wh = (x0, z0, x1, z1, h, tint) => this.building(x0, z0, x1, z1, h, 'metal', tint);
    wh(30, 300, 212, 360, 13, 0xd8dde2);
    wh(250, 300, 428, 360, 13, 0xc6d4e0);
    wh(250, 20, 428, 80, 11, 0xe2d8c8);
    this.docks = { wh1: [], wh2: [], wh3: [], yard: [] };
    for (let i = 0; i < 8; i++) { this.docks.wh1.push(45 + i * 20); this.docks.wh2.push(270 + i * 20); this.docks.wh3.push(270 + i * 20); }
    this.dockWall(30, 212, 300, -1, this.docks.wh1);
    this.dockWall(250, 428, 300, -1, this.docks.wh2);
    this.dockWall(250, 428, 80, 1, this.docks.wh3);
    // office blocks attached
    this.building(30, 362, 70, 380, 9, 'office', 0xffffff);
    this.building(380, 362, 428, 382, 9, 'office', 0xffffff);
    // signage on warehouses
    // container stacks
    const ccols = [0x1f5f9e, 0xb33a2b, 0x2f7d4a, 0xd07a12, 0x6b6e73, 0x7b2e8a, 0xe0e0dc];
    for (let row = 0; row < 4; row++) for (let col = 0; col < 6; col++) {
      if ((row === 1 && col === 2) || (row === 2 && col === 4)) continue;
      const x = 40 + col * 28, z = 40 + row * 36;
      const stack = 1 + Math.floor(this.rnd() * 3);
      for (let s = 0; s < stack; s++) {
        for (const off of [-1.3, 1.3]) {
          const g = new THREE.BoxGeometry(12.2, 2.59, 2.44);
          const uv = g.attributes.uv; for (let i = 0; i < uv.count; i++) uv.setX(i, uv.getX(i) * 8);
          this.bm.add(g, M.corrugated, ccols[Math.floor(this.rnd() * ccols.length)], x, 1.3 + s * 2.6, z + off);
        }
      }
      this.box(x, z, 12.4, 5.2, 0, 'container');
    }
    // fences around industrial zones (visual posts + mesh panels)
    // fences are built in 3 m bays; bays that would stand on a road or the roundabout are left out
    const fenceRun = (x0, z0, x1, z1) => {
      const L = Math.hypot(x1 - x0, z1 - z0), ang = Math.atan2(x1 - x0, z1 - z0);
      const g = new THREE.PlaneGeometry(L, 2.0);
      this.fenceM.add(g, this.fenceMat, 0xffffff, (x0 + x1) / 2, 1.1, (z0 + z1) / 2, 0, ang + Math.PI / 2, 0);
      this.box((x0 + x1) / 2, (z0 + z1) / 2, 0.2, L, ang, 'fence');
    };
    const fence = (x0, z0, x1, z1) => {
      const L = Math.hypot(x1 - x0, z1 - z0), n = Math.ceil(L / 3);
      const P = (t) => [x0 + (x1 - x0) * t, z0 + (z1 - z0) * t];
      const ok = [];
      for (let i = 0; i < n; i++) { const [a, b] = P(i / n), [c, d] = P((i + 1) / n); ok.push(!this.onRoad(a, b, 1.2) && !this.onRoad(c, d, 1.2)); }
      for (let i = 0; i <= n; i++) if (ok[i] || ok[i - 1]) { const [px, pz] = P(i / n); this.bm.add(new THREE.CylinderGeometry(0.04, 0.04, 2.2, 6), M.metal, 0x8a9096, px, 1.1, pz); }
      let s0 = -1;
      for (let i = 0; i <= n; i++) {
        if (i < n && ok[i]) { if (s0 < 0) s0 = i; }
        else if (s0 >= 0) { const [a, b] = P(s0 / n), [c, d] = P(i / n); fenceRun(a, b, c, d); s0 = -1; }
      }
    };
    const fc = document.createElement('canvas'); fc.width = fc.height = 64; const fx = fc.getContext('2d');
    fx.strokeStyle = 'rgba(160,170,175,0.9)'; fx.lineWidth = 2;
    for (let i = -64; i < 128; i += 12) { fx.beginPath(); fx.moveTo(i, 0); fx.lineTo(i + 64, 64); fx.stroke(); fx.beginPath(); fx.moveTo(i + 64, 0); fx.lineTo(i, 64); fx.stroke(); }
    const ft = new THREE.CanvasTexture(fc); ft.wrapS = ft.wrapT = THREE.RepeatWrapping; ft.repeat.set(1, 1);
    this.fenceMat = new THREE.MeshStandardMaterial({ map: ft, transparent: true, alphaTest: 0.3, side: THREE.DoubleSide, roughness: 0.6, metalness: 0.5 });
    this.fenceM = new Merger();
    fence(20, 382, 435, 382); fence(435, 207, 435, 382); fence(18, 207, 18, 382);
    fence(18, 12, 18, 193); fence(435, 12, 435, 193); fence(20, 10, 222, 10);
    this.bm.build(this.scene);
    // fence UV repeat: approximate by texture repeat on material
    ft.repeat.set(40, 1);
    this.fenceM.build(this.scene, { cast: false });
    // parked trailers & rigs at docks
    this.parkedRig(45 + 2 * 20, 287.7, Math.PI, 0, 'curtain', '#1d4e89', false);
    this.parkedRig(45 + 5 * 20, 300 - 13.6 + 1.6 - 0.3, Math.PI, 1, 'reefer', '#2e7d32', true);
    this.parkedRig(270 + 1 * 20, 300 - 13.6 + 1.6 - 0.3, Math.PI, 2, 'container', '#e35205', true);
    this.parkedRig(270 + 6 * 20, 300 - 13.6 + 1.6 - 0.3, Math.PI, 3, 'tanker', '#5e35b1', false);
    this.parkedRig(270 + 3 * 20, 80 + 13.6 - 1.6 + 0.3, 0, 0, 'curtain', '#c8102e', true);
  }

  buildTruckStop() {
    this.bm = new Merger();
    const M = this.mats;
    // bays
    const bw = 4.6, bl = 20;
    this.tsBays = [];
    const row = (x0, zBack, dir, n) => {
      this.bayLines(x0, zBack, n, bw, bl, dir, 'x');
      for (let i = 0; i < n; i++) this.tsBays.push({ x: x0 + (i + 0.5) * bw, zBack, dir, zFront: zBack + dir * bl });
    };
    row(150, -54, -1, 56);
    row(150, -124, 1, 56);
    row(150, -124, -1, 56);
    row(150, -194, 1, 56);
    // back curbs
    this.bm.add(new THREE.BoxGeometry(260, 0.25, 0.4), M.curb, 0xffffff, 150 + 128, 0.12, -53.5);
    this.bm.add(new THREE.BoxGeometry(258, 0.25, 0.6), M.curb, 0xffffff, 150 + 128, 0.12, -124);
    this.bm.add(new THREE.BoxGeometry(260, 0.25, 0.4), M.curb, 0xffffff, 150 + 128, 0.12, -194.5);
    // angled drive-through bays (diagonal lines)
    for (let i = 0; i < 24; i++) { const x = 150 + i * 10; this.line(x, -215, x + 14, -245, 0.15); }
    this.line(150, -215, 400, -215); this.line(150, -245, 400, -245);
    // fuel station
    this.bm.add(new THREE.BoxGeometry(60, 1.0, 40), M.paint, 0xe8e8e8, 90, 7.0, -85);
    this.bm.add(new THREE.BoxGeometry(60.4, 0.5, 40.4), M.paint, 0xc8102e, 90, 6.4, -85);
    for (const x of [70, 90, 110]) for (const z of [-75, -95]) {
      this.bm.add(new THREE.BoxGeometry(0.6, 6.5, 0.6), M.metal, 0xdddddd, x, 3.25, z);
      this.bm.add(new THREE.BoxGeometry(1.2, 1.8, 0.7), M.paint, 0x333333, x + 2, 0.9, z);
      this.bm.add(new THREE.BoxGeometry(3.5, 0.25, 1.5), M.curb, 0xffffff, x + 2, 0.12, z);
      this.circle(x, z, 0.5, 'pole'); this.box(x + 2, z, 3.5, 1.5, 0, 'pump');
    }
    // restaurant / shop
    this.building(60, -345, 130, -300, 7, 'office', 0xfff0e0);
    this.building(140, -340, 175, -310, 5, 'brick', 0xffffff);
    // parked rigs
    const colors = ['#e35205', '#1d4e89', '#2e7d32', '#202326', '#f2a900', '#5e35b1', '#c8102e'];
    const occupied = [3, 4, 9, 15, 22, 27, 31, 40, 47, 60, 66, 71, 79, 90, 101, 110, 130, 141, 150, 160, 171, 190, 201, 210];
    this.occupiedBays = new Set();
    let k = 0;
    for (const bi of occupied) {
      const b = this.tsBays[bi]; if (!b) continue;
      this.occupiedBays.add(bi);
      if (k++ > 9) continue; // limit geometry on mobile
      const trailerRear = b.zBack + b.dir * 0.8;
      const h = b.dir > 0 ? 0 : Math.PI;
      const kz = trailerRear + b.dir * (13.6 - 1.6);
      this.parkedRig(b.x, kz, h, k, ['curtain', 'reefer', 'tanker', 'container'][k % 4], colors[k % colors.length], k % 3 !== 0);
    }
    this.bm.build(this.scene);
  }

  buildTrainingYard() {
    this.bm = new Merger();
    const M = this.mats;
    // training building with docks on north face
    this.building(-384, -432, -250, -412, 10, 'metal', 0xe8e0d0);
    this.docks.yard = [-370, -345, -320, -295, -270];
    this.dockWall(-384, -250, -412, 1, this.docks.yard);
    // control tower / office
    this.building(-80, -110, -50, -80, 9, 'office', 0xffffff);
    // permanent bays (parallel parking lane along west edge)
    this.bayLines(-425, -380, 1, 4.6, 24, 1, 'x');
    // jersey barriers rows near west side (corridor)
    const barrier = (x, z, rot) => {
      this.bm.add(new THREE.BoxGeometry(0.6, 0.8, 3.8), M.wall, 0xd8d4cc, x, 0.4, z, 0, rot, 0);
      this.bm.add(new THREE.BoxGeometry(0.62, 0.12, 3.8), M.paint, 0xc8102e, x, 0.86, z, 0, rot, 0);
      this.box(x, z, 0.6, 3.8, rot, 'barrier');
    };
    for (let i = 0; i < 10; i++) { barrier(-100, -150 - i * 4, 0); barrier(-90, -150 - i * 4, 0); }
    // painted lines in yard: big circle + grid
    for (let i = 0; i < 48; i++) {
      const a0 = i / 48 * Math.PI * 2, a1 = (i + 1) / 48 * Math.PI * 2;
      this.line(-160 + Math.cos(a0) * 30, -320 + Math.sin(a0) * 30, -160 + Math.cos(a1) * 30, -320 + Math.sin(a1) * 30, 0.2, M.markY);
    }
    // flood light masts
    for (const [x, z] of [[-60, -60], [-420, -60], [-60, -400], [-235, -235]]) {
      this.bm.add(new THREE.CylinderGeometry(0.2, 0.3, 18, 8), M.metal, 0xb0b4b8, x, 9, z);
      this.bm.add(new THREE.BoxGeometry(3, 0.8, 0.8), M.darkMetal, 0xffffff, x, 18, z);
      this.circle(x, z, 0.5);
    }
    this.bm.build(this.scene);
  }

  buildRoundabout() {
    const M = this.mats;
    const pts = circlePts(0, 0, 22, 72);
    const g = ribbon(pts, 12, 12, Y.road + 0.005, true);
    const m = new THREE.Mesh(g, M.roundabout); m.receiveShadow = true; m.matrixAutoUpdate = false; this.scene.add(m);
    this.mapRoads.push({ pts, width: 12, closed: true, oneWay: true });
    this.markPaved((x, z) => { const r = Math.hypot(x, z); return r > 15 && r < 29; }, -30, -30, 30, 30);
    const bm = new Merger();
    // island: curb ring + grass + monument
    const island = new THREE.CircleGeometry(16, 48); island.rotateX(-Math.PI / 2);
    const iuv = island.attributes.uv; for (let i = 0; i < iuv.count; i++) iuv.setXY(i, iuv.getX(i) * 4, iuv.getY(i) * 4);
    bm.add(island, this.mats.grassGround, 0xffffff, 0, 0.18, 0);
    const curb = new THREE.TorusGeometry(16, 0.25, 4, 48); curb.rotateX(Math.PI / 2);
    bm.add(curb, M.curb, 0xffffff, 0, 0.1, 0);
    const curbIn = new THREE.TorusGeometry(15.4, 0.3, 4, 48); curbIn.rotateX(Math.PI / 2);
    bm.add(curbIn, M.curb, 0xd04040, 0, 0.12, 0);
    // monument: stylised wheel on pedestal
    bm.add(new THREE.CylinderGeometry(3, 3.4, 1.6, 24), M.wall, 0xb8b0a0, 0, 0.8, 0);
    bm.add(new THREE.TorusGeometry(3.2, 0.7, 12, 32), M.darkMetal, 0xffffff, 0, 5.4, 0);
    bm.add(new THREE.CylinderGeometry(1.8, 1.8, 0.9, 24), M.metal, 0xd0d0d0, 0, 5.4, 0, Math.PI / 2, 0, 0);
    for (let i = 0; i < 8; i++) { const a = i / 8 * Math.PI * 2; bm.add(new THREE.BoxGeometry(0.25, 3, 0.25), M.metal, 0xd0d0d0, Math.cos(a) * 0.0, 5.4 + Math.sin(a) * 0, 0, 0, 0, a); }
    bm.add(new THREE.BoxGeometry(0.6, 2.4, 0.6), M.darkMetal, 0xffffff, 0, 2.6, 0);
    bm.build(this.scene);
    this.circle(0, 0, 15.6, 'island');
    // splitter islands at entries
    const sm = new Merger();
    for (const [x, z, rot] of [[0, 34, 0], [0, -34, 0], [34, 0, Math.PI / 2], [-34, 0, Math.PI / 2]]) {
      sm.add(new RoundedBoxGeometry(1.6, 0.18, 8, 2, 0.3), M.curb, 0xffffff, x, 0.09, z, 0, rot, 0);
    }
    sm.build(this.scene);
  }

  // ---------------------------------------------------------------- props: lamps, guardrails, benches
  buildProps() {
    const M = this.mats;
    const lamps = [];
    // ring lamps (inner side)
    const ring = this.ringPts;
    const L = polyLength(ring, true);
    let acc = 0, next = 0;
    for (let i = 0; i < ring.length; i++) {
      const a = ring[i], b = ring[(i + 1) % ring.length];
      const seg = Math.hypot(b[0] - a[0], b[1] - a[1]);
      while (next <= acc + seg) {
        const t = (next - acc) / seg;
        const x = a[0] + (b[0] - a[0]) * t, z = a[1] + (b[1] - a[1]) * t;
        const dx = (b[0] - a[0]) / seg, dz = (b[1] - a[1]) / seg;
        // inner side = left normal (since loop goes CCW in our coords -> interior on left)
        const nx = -dz, nz = dx;
        const off = RING.w / 2 + 1.8;
        const lx = x + nx * off, lz = z + nz * off;
        if (Math.abs(lx) > 15 || Math.abs(lz) > 15) lamps.push([lx, lz, Math.atan2(-nx, -nz)]);
        next += 45;
      }
      acc += seg;
    }
    // avenue lamps
    for (let z = 45; z < 440; z += 40) { lamps.push([6.5, z, -Math.PI / 2]); lamps.push([-6.5, -z, Math.PI / 2]); }
    for (let x = 45; x < 440; x += 40) { lamps.push([x, -6.5, 0]); lamps.push([-x, 6.5, Math.PI]); }
    // town streets
    for (const sx of [-160, -310]) for (let z = 20; z < 440; z += 30) if (Math.abs(z - 160) > 12 && Math.abs(z - 310) > 12) lamps.push([sx + 6, z, -Math.PI / 2]);
    // remove lamps overlapping junctions/driveways
    const keep = lamps.filter(([x, z]) => {
      for (const [jx, jz] of [[100, 0], [-240, 0], [0, -240], [230, 0], [0, 200], [0, 160], [0, 310], [-160, 0], [-310, 0], [230, 450], [450, 200], [-160, 450], [-310, 450], [-450, 160], [-450, 310]])
        if (Math.abs(x - jx) < 14 && Math.abs(z - jz) < 14) return false;
      return true;
    });
    const n = keep.length;
    const poleG = new THREE.CylinderGeometry(0.09, 0.14, 9, 8); poleG.translate(0, 4.5, 0);
    const armG = new THREE.BoxGeometry(0.1, 0.1, 2.2); armG.translate(0, 8.9, 1.0);
    const headG = new THREE.BoxGeometry(0.5, 0.18, 0.9); headG.translate(0, 8.85, 2.0);
    const pole = new THREE.InstancedMesh(mergeGeometries([poleG, armG]), new THREE.MeshStandardMaterial({ color: 0x8b9196, metalness: 0.7, roughness: 0.4 }), n);
    const head = new THREE.InstancedMesh(headG, new THREE.MeshStandardMaterial({ color: 0x333333, emissive: 0xfff1cf, emissiveIntensity: 0.3 }), n);
    const dummy = new THREE.Object3D();
    keep.forEach(([x, z, r], i) => {
      dummy.position.set(x, 0, z); dummy.rotation.set(0, r, 0); dummy.updateMatrix();
      pole.setMatrixAt(i, dummy.matrix); head.setMatrixAt(i, dummy.matrix);
      this.circle(x, z, 0.25, 'pole');
    });
    pole.castShadow = true;
    this.scene.add(pole, head);
    // guardrails on ring corners (outer side)
    const gm = new Merger();
    const corners = [[1, 1], [-1, 1], [-1, -1], [1, -1]];
    const c = RING.half - RING.r;
    for (const [sx, sz] of corners) {
      const R = RING.r + RING.w / 2 + 2.2;
      const a0 = Math.atan2(sz, sx) - Math.PI / 4, segs = 16;
      for (let i = 0; i < segs; i++) {
        const t0 = a0 + i / segs * Math.PI / 2, t1 = a0 + (i + 1) / segs * Math.PI / 2;
        const x0 = sx * c + Math.cos(t0) * R, z0 = sz * c + Math.sin(t0) * R, x1 = sx * c + Math.cos(t1) * R, z1 = sz * c + Math.sin(t1) * R;
        const len = Math.hypot(x1 - x0, z1 - z0), ang = Math.atan2(x1 - x0, z1 - z0);
        gm.add(new THREE.BoxGeometry(0.08, 0.32, len), M.metal, 0xd0d4d8, (x0 + x1) / 2, 0.7, (z0 + z1) / 2, 0, ang, 0);
        gm.add(new THREE.BoxGeometry(0.12, 0.8, 0.12), M.darkMetal, 0xffffff, x0, 0.4, z0);
        this.box((x0 + x1) / 2, (z0 + z1) / 2, 0.3, len, ang, 'guardrail');
      }
    }
    // benches and bins in park
    gm.build(this.scene);
  }

  // ---------------------------------------------------------------- vegetation
  buildVegetation() {
    const q = this.quality;
    const rnd = mulberry32(4242);
    const trees = [];
    const blocked = (x, z, r) => {
      if (this.isPaved(x, z) || this.isPaved(x + r, z) || this.isPaved(x - r, z) || this.isPaved(x, z + r) || this.isPaved(x, z - r)) return true;
      const buf = [];
      this.grid.query(x, z, r + 1, buf);
      return buf.length > 0;
    };
    const tryPlace = (x, z, type) => { if (!blocked(x, z, 3.5)) { trees.push([x, z, type, 0.7 + rnd() * 0.6, rnd() * Math.PI * 2]); return true; } return false; };
    // outer belt
    let n = Math.floor(1400 * q.trees);
    for (let i = 0; i < n * 3 && trees.length < n; i++) {
      const x = (rnd() - 0.5) * 1140, z = (rnd() - 0.5) * 1140;
      const inRing = Math.abs(x) < 435 && Math.abs(z) < 435;
      if (inRing && rnd() < 0.82) continue;
      tryPlace(x, z, rnd() < 0.45 ? 1 : 0);
    }
    // town park
    for (const [x0, z0, x1, z1] of this.parks || []) for (let i = 0; i < 60 * q.trees; i++) tryPlace(x0 + rnd() * (x1 - x0), z0 + rnd() * (z1 - z0), 0);
    // roundabout island small trees
    for (let i = 0; i < 6; i++) { const a = i / 6 * Math.PI * 2; trees.push([Math.cos(a) * 11, Math.sin(a) * 11, 2, 0.6, a]); }
    // geometry
    const trunk = new THREE.CylinderGeometry(0.18, 0.28, 3, 6); trunk.translate(0, 1.5, 0);
    const crownA = mergeGeometries([
      (() => { const g = new THREE.IcosahedronGeometry(2.6, 1); g.translate(0, 4.8, 0); return g; })(),
      (() => { const g = new THREE.IcosahedronGeometry(1.9, 0); g.translate(0.9, 6.2, 0.4); return g; })(),
      (() => { const g = new THREE.IcosahedronGeometry(1.7, 0); g.translate(-0.8, 5.9, -0.6); return g; })(),
    ].map(g => { g.deleteAttribute('uv'); return g; }));
    const pine = mergeGeometries([
      (() => { const g = new THREE.ConeGeometry(2.4, 4.5, 8); g.translate(0, 4.2, 0); return g; })(),
      (() => { const g = new THREE.ConeGeometry(1.9, 3.8, 8); g.translate(0, 6.4, 0); return g; })(),
      (() => { const g = new THREE.ConeGeometry(1.3, 3.0, 8); g.translate(0, 8.3, 0); return g; })(),
    ].map(g => { g.deleteAttribute('uv'); return g; }));
    const bush = (() => { const g = new THREE.IcosahedronGeometry(1.3, 1); g.translate(0, 1.0, 0); g.deleteAttribute('uv'); return g; })();
    const trunkMat = new THREE.MeshStandardMaterial({ color: 0x5a4330, roughness: 1 });
    const leafMat = new THREE.MeshStandardMaterial({ color: 0x4f7a2e, roughness: 0.9, flatShading: true });
    const pineMat = new THREE.MeshStandardMaterial({ color: 0x2f5a2c, roughness: 0.9, flatShading: true });
    const counts = [0, 0, 0];
    for (const t of trees) counts[t[2]]++;
    const imTrunk = new THREE.InstancedMesh(trunk, trunkMat, trees.length);
    const imLeaf = new THREE.InstancedMesh(crownA, leafMat, counts[0] + counts[2]);
    const imPine = new THREE.InstancedMesh(pine, pineMat, counts[1] || 1);
    const d = new THREE.Object3D(); const col = new THREE.Color();
    let a = 0, b = 0;
    trees.forEach(([x, z, type, s, r], i) => {
      d.position.set(x, type === 2 ? 0.18 : 0, z); d.rotation.set(0, r, 0); d.scale.setScalar(s); d.updateMatrix();
      imTrunk.setMatrixAt(i, d.matrix);
      if (type === 1) { imPine.setMatrixAt(b, d.matrix); col.setHSL(0.3 + rnd() * 0.05, 0.4, 0.22 + rnd() * 0.08); imPine.setColorAt(b++, col); }
      else { imLeaf.setMatrixAt(a, d.matrix); col.setHSL(0.22 + rnd() * 0.08, 0.45, 0.3 + rnd() * 0.1); imLeaf.setColorAt(a++, col); }
      if (type !== 2) this.circle(x, z, 0.5 * s, 'tree');
    });
    for (const im of [imTrunk, imLeaf, imPine]) { im.castShadow = true; im.receiveShadow = true; this.scene.add(im); }
    // distant hill forest (no colliders, no shadows)
    const hn = Math.floor(this.hillTrees.length * q.trees);
    const imHill = new THREE.InstancedMesh(pine, pineMat, hn);
    for (let i = 0; i < hn; i++) {
      const [x, z, ang, r] = this.hillTrees[i];
      d.position.set(x, this.hillHeight(ang, r) - 0.5, z); d.rotation.set(0, rnd() * 6, 0); d.scale.setScalar(1.6 + rnd() * 1.4); d.updateMatrix();
      imHill.setMatrixAt(i, d.matrix); col.setHSL(0.3, 0.35, 0.18 + rnd() * 0.08); imHill.setColorAt(i, col);
    }
    this.scene.add(imHill);
    // bushes along industrial fences
    const bushes = [];
    for (let i = 0; i < 240 * q.trees; i++) {
      const x = (rnd() - 0.5) * 1100, z = (rnd() - 0.5) * 1100;
      if (!blocked(x, z, 1.5)) bushes.push([x, z]);
    }
    const imBush = new THREE.InstancedMesh(bush, leafMat, Math.max(1, bushes.length));
    bushes.forEach(([x, z], i) => { d.position.set(x, 0, z); d.scale.set(1 + rnd(), 0.7 + rnd() * 0.5, 1 + rnd()); d.updateMatrix(); imBush.setMatrixAt(i, d.matrix); col.setHSL(0.25, 0.45, 0.25 + rnd() * 0.1); imBush.setColorAt(i, col); });
    imBush.receiveShadow = true;
    this.scene.add(imBush);
  }

  // ---------------------------------------------------------------- traffic lights
  buildTrafficLights() {
    const poleMat = new THREE.MeshStandardMaterial({ color: 0x2b2e33, metalness: 0.6, roughness: 0.4 });
    const mk = (c) => new THREE.MeshStandardMaterial({ color: 0x111111, emissive: c, emissiveIntensity: 0 });
    const lampG = new THREE.CylinderGeometry(0.13, 0.13, 0.08, 12); lampG.rotateX(Math.PI / 2);
    const bm = new Merger(), lm = new Merger();
    this.lights = [];
    this.intersections.forEach(([cx, cz], idx) => {
      const L = {
        x: cx, z: cz, offset: idx * 7,
        mats: { ns: [mk(0xff2010), mk(0xffaa00), mk(0x20ff60)], ew: [mk(0xff2010), mk(0xffaa00), mk(0x20ff60)] },
        state: { ns: 'g', ew: 'r' },
      };
      // 4 poles at corners, each facing traffic approaching from one direction
      const corners = [
        [cx - 6.2, cz - 6.2, 0, 'ns'], // faces -z? -> for traffic coming from south going north (+z), head looks toward -z
        [cx + 6.2, cz + 6.2, Math.PI, 'ns'],
        [cx + 6.2, cz - 6.2, -Math.PI / 2, 'ew'],
        [cx - 6.2, cz + 6.2, Math.PI / 2, 'ew'],
      ];
      for (const [px, pz, rot, axis] of corners) {
        bm.add(new THREE.CylinderGeometry(0.08, 0.1, 3.6, 8), poleMat, 0xffffff, px, 1.8, pz);
        bm.add(new THREE.BoxGeometry(0.42, 1.1, 0.3), poleMat, 0xffffff, px, 3.4, pz, 0, rot, 0);
        const fx = -Math.sin(rot) * 0.17, fz = -Math.cos(rot) * 0.17;
        L.mats[axis].forEach((m, i) => lm.add(lampG.clone(), m, 0xffffff, px + fx, 3.74 - i * 0.34, pz + fz, 0, rot, 0));
        this.circle(px, pz, 0.2, 'pole');
      }
      this.lights.push(L);
    });
    bm.build(this.scene); lm.build(this.scene, { cast: false });
  }
  updateTrafficLights(time) {
    for (const L of this.lights) {
      const t = (time + L.offset) % 28;
      // 0-11 ns green, 11-13 ns yellow, 13-14 all red, 14-25 ew green, 25-27 ew yellow, 27-28 all red
      const ns = t < 11 ? 'g' : t < 13 ? 'y' : 'r';
      const ew = t >= 14 && t < 25 ? 'g' : t >= 25 && t < 27 ? 'y' : 'r';
      L.state.ns = ns; L.state.ew = ew;
      const set = (mats, s) => { mats[0].emissiveIntensity = s === 'r' ? 3 : 0; mats[1].emissiveIntensity = s === 'y' ? 3 : 0; mats[2].emissiveIntensity = s === 'g' ? 3 : 0; };
      set(L.mats.ns, ns); set(L.mats.ew, ew);
    }
  }
  // returns intersection if pos is inside one
  intersectionAt(x, z) {
    for (const L of this.lights) if (Math.abs(x - L.x) < 5.5 && Math.abs(z - L.z) < 5.5) return L;
    return null;
  }

  // ---------------------------------------------------------------- signs
  signTexture(kind, text) {
    const c = document.createElement('canvas'); c.width = 256; c.height = kind === 'dir' ? 128 : 256; const x = c.getContext('2d');
    if (kind === 'limit') {
      x.fillStyle = '#fff'; x.beginPath(); x.arc(128, 128, 120, 0, 7); x.fill();
      x.lineWidth = 30; x.strokeStyle = '#d0021b'; x.beginPath(); x.arc(128, 128, 104, 0, 7); x.stroke();
      x.fillStyle = '#111'; x.font = '900 100px Arial'; x.textAlign = 'center'; x.textBaseline = 'middle'; x.fillText(text, 128, 136);
    } else if (kind === 'yield') {
      x.fillStyle = '#d0021b'; x.beginPath(); x.moveTo(128, 240); x.lineTo(8, 24); x.lineTo(248, 24); x.fill();
      x.fillStyle = '#fff'; x.beginPath(); x.moveTo(128, 200); x.lineTo(46, 50); x.lineTo(210, 50); x.fill();
    } else if (kind === 'round') {
      x.fillStyle = '#0a58b5'; x.beginPath(); x.arc(128, 128, 120, 0, 7); x.fill();
      x.strokeStyle = '#fff'; x.lineWidth = 18;
      for (let i = 0; i < 3; i++) { const a = i * 2.09; x.beginPath(); x.arc(128, 128, 62, a, a + 1.4); x.stroke(); }
    } else {
      x.fillStyle = text.startsWith('!') ? '#0a6b3a' : '#0a3d91'; x.fillRect(0, 0, 256, 128);
      x.strokeStyle = '#fff'; x.lineWidth = 6; x.strokeRect(6, 6, 244, 116);
      x.fillStyle = '#fff'; x.font = '700 30px Arial'; x.textAlign = 'center'; x.textBaseline = 'middle';
      const lines = text.replace('!', '').split('|');
      lines.forEach((l, i) => x.fillText(l, 128, 64 + (i - (lines.length - 1) / 2) * 36));
    }
    const t = new THREE.CanvasTexture(c); t.colorSpace = THREE.SRGBColorSpace; t.anisotropy = 4;
    return t;
  }
  buildSigns() {
    const poleMat = new THREE.MeshStandardMaterial({ color: 0x9aa0a6, metalness: 0.7, roughness: 0.4 });
    const mats = {};
    const getMat = (kind, text) => { const k = kind + text; if (!mats[k]) mats[k] = new THREE.MeshStandardMaterial({ map: this.signTexture(kind, text), roughness: 0.5, transparent: kind !== 'dir', alphaTest: 0.5 }); return mats[k]; };
    const bm = new Merger();
    const sm = new Merger();
    const sign = (x, z, rot, kind, text, h = 2.4) => {
      if (h === undefined) h = 2.4;
      bm.add(new THREE.CylinderGeometry(0.05, 0.05, h + 0.4, 6), poleMat, 0xffffff, x, (h + 0.4) / 2, z);
      const w = kind === 'dir' ? 3.0 : 0.9, hh = kind === 'dir' ? 1.5 : 0.9;
      sm.add(new THREE.PlaneGeometry(w, hh), getMat(kind, text), 0xffffff, x, h + hh / 2, z, 0, rot, 0);
      sm.add(new THREE.PlaneGeometry(w, hh), poleMat, 0xffffff, x, h + hh / 2, z, 0, rot + Math.PI, 0);
      this.circle(x, z, 0.15, 'sign');
    };
    // place a sign on the right-hand side of traffic moving with heading h, facing that traffic
    const S = (x, z, h, kind, text, off = 7, hgt) => sign(x - Math.cos(h) * off, z + Math.sin(h) * off, h + Math.PI, kind, text, hgt);
    const PI = Math.PI, H = PI / 2;
    S(0, 425, PI, 'limit', '60'); S(0, -425, 0, 'limit', '60'); S(425, 0, -H, 'limit', '60'); S(-425, 0, H, 'limit', '60');
    S(0, 46, PI, 'yield', ''); S(0, -46, 0, 'yield', ''); S(46, 0, -H, 'yield', ''); S(-46, 0, H, 'yield', '');
    S(0, 54, PI, 'round', ''); S(0, -54, 0, 'round', ''); S(54, 0, -H, 'round', ''); S(-54, 0, H, 'round', '');
    for (const x of [-160, -310]) S(x, 22, 0, 'limit', '50', 6);
    for (const z of [160, 310]) S(-22, z, -H, 'limit', '50', 6);
    S(18, 200, H, 'limit', '40'); S(230, 18, 0, 'limit', '40');
    S(450, -300, 0, 'limit', '90', 11.5); S(-450, 300, PI, 'limit', '90', 11.5); S(300, 450, -H, 'limit', '90', 11.5); S(-300, -450, H, 'limit', '90', 11.5);
    S(0, 90, PI, 'dir', 'Cidade ←|Formação ↓', 7, 3); S(0, -90, 0, 'dir', '!Zona Industrial ↑|Paragem →', 7, 3);
    S(90, 0, -H, 'dir', 'Centro ↑|Paragem ←', 7, 3); S(-90, 0, H, 'dir', 'Cidade ←|Formação →', 7, 3);
    S(450, 170, 0, 'dir', '!Zona Industrial|←', 11.5, 3); S(70, 0, H, 'dir', 'Paragem de|Camiões →', 7, 3);
    S(-200, 0, -H, 'dir', 'Centro de|Formação ←', 7, 3);
    S(100, -44, PI, 'limit', '20', 6.5); S(-240, -44, PI, 'limit', '20', 6.5); S(36, -240, H, 'limit', '20', 6.5); S(-36, -240, -H, 'limit', '20', 6.5);
    bm.build(this.scene); sm.build(this.scene, { cast: false });
  }

  // ---------------------------------------------------------------- queries
  // signed distance to the ring centre line (negative = inside the ring)
  ringSD(x, z) {
    const h = RING.half - RING.r;
    const qx = Math.abs(x) - h, qz = Math.abs(z) - h;
    return Math.hypot(Math.max(qx, 0), Math.max(qz, 0)) + Math.min(Math.max(qx, qz), 0) - RING.r;
  }
  // true when a rectangle keeps `m` metres of clearance inside the ring road
  insideRing(x0, z0, x1, z1, m = 3) {
    const lim = -(RING.w / 2 + m);
    for (let i = 0; i <= 4; i++) for (let j = 0; j <= 4; j++) if (this.ringSD(x0 + (x1 - x0) * i / 4, z0 + (z1 - z0) * j / 4) > lim) return false;
    return true;
  }
  ringDistance(x, z) {
    const h = RING.half - RING.r;
    const qx = Math.abs(x) - h, qz = Math.abs(z) - h;
    const out = Math.hypot(Math.max(qx, 0), Math.max(qz, 0)) + Math.min(Math.max(qx, qz), 0);
    return Math.abs(out - RING.r);
  }
  speedLimitAt(x, z) {
    if (this.ringDistance(x, z) < 11) {
      const h = RING.half - RING.r;
      return Math.abs(x) > h - 40 && Math.abs(z) > h - 40 ? 60 : 90; // curves: 60
    }
    const r = Math.hypot(x, z);
    if (r < 32) return 40;
    if (x < -40 && x > -430 && z < -40 && z > -430) return 20; // yard
    if (x > 40 && x < 420 && z < -50 && z > -400) return 20; // truck stop
    if (x < -6 && z > 6) return 50; // town
    if (x > 6 && z > 6 && (Math.abs(z - 200) < 8 || Math.abs(x - 230) < 8)) return 40;
    if (x > 18 && z > 10 && x < 435 && z < 382) return 20;
    return 60;
  }
  surfaceAt(x, z) { return this.isPaved(x, z) ? 'road' : 'grass'; }
}
