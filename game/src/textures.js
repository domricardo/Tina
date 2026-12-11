// Procedural textures (no external assets -> fully offline)
import * as THREE from 'three';
import { mulberry32 } from './util.js';

let maxAniso = 4;
export function setMaxAniso(a) { maxAniso = a; }

function canvas(w, h) {
  const c = document.createElement('canvas');
  c.width = w; c.height = h;
  return c;
}
function toTex(c, repeat = true, srgb = true) {
  const t = new THREE.CanvasTexture(c);
  if (repeat) t.wrapS = t.wrapT = THREE.RepeatWrapping;
  if (srgb) t.colorSpace = THREE.SRGBColorSpace;
  t.anisotropy = maxAniso;
  t.generateMipmaps = true;
  t.minFilter = THREE.LinearMipmapLinearFilter;
  return t;
}
function noiseFill(ctx, w, h, base, amp, seed, blotch = 0) {
  const rnd = mulberry32(seed);
  const img = ctx.getImageData(0, 0, w, h);
  const d = img.data;
  // low-frequency value noise
  const gs = 16, grid = [];
  for (let i = 0; i <= gs; i++) { grid[i] = []; for (let j = 0; j <= gs; j++) grid[i][j] = rnd(); }
  for (let i = 0; i <= gs; i++) { grid[i][gs] = grid[i][0]; grid[gs][i] = grid[0][i]; }
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const gx = x / w * gs, gy = y / h * gs;
      const ix = Math.floor(gx), iy = Math.floor(gy), fx = gx - ix, fy = gy - iy;
      const a = grid[iy][ix], b = grid[iy][ix + 1], c = grid[iy + 1][ix], e = grid[iy + 1][ix + 1];
      const low = (a * (1 - fx) + b * fx) * (1 - fy) + (c * (1 - fx) + e * fx) * fy;
      const n = (rnd() - 0.5) * amp + (low - 0.5) * blotch;
      const k = (y * w + x) * 4;
      d[k] = Math.max(0, Math.min(255, base[0] + n * 255));
      d[k + 1] = Math.max(0, Math.min(255, base[1] + n * 255));
      d[k + 2] = Math.max(0, Math.min(255, base[2] + n * 255));
      d[k + 3] = 255;
    }
  }
  ctx.putImageData(img, 0, 0);
}

const cache = {};
export function getTex(name) { return cache[name]; }

export function buildTextures() {
  // Asphalt
  {
    const c = canvas(512, 512), x = c.getContext('2d');
    noiseFill(x, 512, 512, [54, 55, 58], 0.07, 11, 0.07);
    const r = mulberry32(5);
    for (let i = 0; i < 1800; i++) { const v = r() > .5 ? 150 : 30; x.fillStyle = `rgba(${v},${v},${v},${0.12 * r()})`; x.fillRect(r() * 512, r() * 512, 1.5, 1.5); }
    x.strokeStyle = 'rgba(25,25,25,0.35)'; x.lineWidth = 1.2;
    for (let i = 0; i < 6; i++) { x.beginPath(); let px = r() * 512, py = r() * 512; x.moveTo(px, py); for (let j = 0; j < 8; j++) { px += (r() - .5) * 40; py += (r() - .5) * 40; x.lineTo(px, py); } x.stroke(); }
    cache.asphalt = toTex(c);
  }
  // Road textures: u across width, v along 12 m
  const roadTex = (lines, seed) => {
    const c = canvas(512, 512), x = c.getContext('2d');
    x.drawImage(cache.asphalt.image, 0, 0);
    // wheel tracks darker
    const r = mulberry32(seed);
    for (const l of lines) {
      const px = l.u * 512, w = (l.w || 0.12) / l.roadW * 512;
      x.fillStyle = l.color || 'rgba(235,235,230,0.92)';
      if (l.type === 'solid') x.fillRect(px - w / 2, 0, w, 512);
      else if (l.type === 'dash') x.fillRect(px - w / 2, 0, w, 512 * (l.dash || 0.34));
      else if (l.type === 'double') { x.fillRect(px - w * 1.5, 0, w, 512); x.fillRect(px + w * 0.5, 0, w, 512); }
    }
    // wear on markings
    for (let i = 0; i < 1500; i++) { x.fillStyle = `rgba(60,60,62,${0.3 * r()})`; x.fillRect(r() * 512, r() * 512, 2, 2); }
    return toTex(c);
  };
  // 19 m motorway: per direction 1 m shoulder + 2 lanes of 4.25 m
  const hwW = 19;
  cache.roadHighway = roadTex([
    { u: 1.0 / hwW, type: 'solid', roadW: hwW, w: 0.22 },
    { u: (hwW / 2 - 4.25) / hwW, type: 'dash', roadW: hwW, w: 0.16 },
    { u: 0.5, type: 'double', roadW: hwW, w: 0.14 },
    { u: (hwW / 2 + 4.25) / hwW, type: 'dash', roadW: hwW, w: 0.16 },
    { u: (hwW - 1.0) / hwW, type: 'solid', roadW: hwW, w: 0.22 },
  ], 21);
  const rW = 11;
  cache.road2 = roadTex([
    { u: 0.4 / rW, type: 'solid', roadW: rW, w: 0.15 },
    { u: 0.5, type: 'dash', roadW: rW, w: 0.14, dash: 0.35 },
    { u: (rW - 0.4) / rW, type: 'solid', roadW: rW, w: 0.15 },
  ], 22);
  const sW = 10;
  cache.street = roadTex([
    { u: 0.3 / sW, type: 'solid', roadW: sW, w: 0.12 },
    { u: 0.5, type: 'dash', roadW: sW, w: 0.12, dash: 0.25 },
    { u: (sW - 0.3) / sW, type: 'solid', roadW: sW, w: 0.12 },
  ], 23);
  cache.roundabout = roadTex([
    { u: 0.3 / 12, type: 'solid', roadW: 12, w: 0.15 },
    { u: (12 - 0.3) / 12, type: 'solid', roadW: 12, w: 0.15 },
  ], 24);

  // Concrete pads (8 m tile, 4 m slabs)
  {
    const c = canvas(512, 512), x = c.getContext('2d');
    noiseFill(x, 512, 512, [158, 156, 150], 0.045, 31, 0.1);
    const r = mulberry32(8);
    for (let i = 0; i < 40; i++) { x.fillStyle = `rgba(80,75,70,${0.06 * r()})`; x.beginPath(); x.arc(r() * 512, r() * 512, 10 + r() * 50, 0, 7); x.fill(); }
    x.fillStyle = 'rgba(70,70,70,0.6)';
    x.fillRect(0, 0, 512, 3); x.fillRect(0, 255, 512, 3); x.fillRect(0, 0, 3, 512); x.fillRect(255, 0, 3, 512);
    cache.concrete = toTex(c);
  }
  // Sidewalk pavers (2 m tile)
  {
    const c = canvas(256, 256), x = c.getContext('2d');
    noiseFill(x, 256, 256, [165, 160, 152], 0.12, 41, 0.1);
    x.strokeStyle = 'rgba(90,85,80,0.55)'; x.lineWidth = 2;
    for (let i = 0; i <= 4; i++) { x.beginPath(); x.moveTo(0, i * 64); x.lineTo(256, i * 64); x.stroke(); }
    for (let j = 0; j < 4; j++) for (let i = 0; i <= 4; i++) { const o = (j % 2) * 32; x.beginPath(); x.moveTo(i * 64 + o, j * 64); x.lineTo(i * 64 + o, j * 64 + 64); x.stroke(); }
    cache.sidewalk = toTex(c);
  }
  // Grass
  {
    const c = canvas(512, 512), x = c.getContext('2d');
    noiseFill(x, 512, 512, [74, 92, 46], 0.1, 51, 0.3);
    const r = mulberry32(9);
    for (let i = 0; i < 9000; i++) { const g = 70 + r() * 75; x.fillStyle = `rgba(${g * 0.7},${g * 0.92},${g * 0.42},0.33)`; x.fillRect(r() * 512, r() * 512, 1, 2 + r() * 3); }
    for (let i = 0; i < 30; i++) { x.fillStyle = `rgba(120,110,60,${0.08 * r()})`; x.beginPath(); x.arc(r() * 512, r() * 512, 10 + r() * 40, 0, 7); x.fill(); }
    cache.grass = toTex(c);
  }
  // Gravel shoulder
  {
    const c = canvas(256, 256), x = c.getContext('2d');
    noiseFill(x, 256, 256, [112, 106, 96], 0.22, 61, 0.15);
    const r = mulberry32(17);
    for (let i = 0; i < 2500; i++) { const g = 70 + r() * 110; x.fillStyle = `rgba(${g},${g * 0.95},${g * 0.88},0.5)`; x.fillRect(r() * 256, r() * 256, 1 + r() * 2, 1 + r() * 2); }
    cache.gravel = toTex(c);
  }
  // Facades: 12 m wide x 9 m tall tile
  const facade = (bg, win, frame, seed, style) => {
    const c = canvas(512, 384), x = c.getContext('2d');
    noiseFill(x, 512, 384, bg, 0.06, seed, 0.08);
    const r = mulberry32(seed);
    for (let fl = 0; fl < 3; fl++) {
      for (let b = 0; b < 4; b++) {
        const wx = b * 128 + 22, wy = fl * 128 + 26, ww = 84, wh = style === 'office' ? 96 : 76;
        if (style === 'office') { x.fillStyle = frame; x.fillRect(b * 128, fl * 128 + 18, 128, 104); }
        x.fillStyle = frame; x.fillRect(wx - 5, wy - 5, ww + 10, wh + 10);
        const g = x.createLinearGradient(wx, wy, wx + ww, wy + wh);
        const lit = r() < 0.18;
        g.addColorStop(0, lit ? '#d9c79a' : win[0]); g.addColorStop(1, lit ? '#a8916a' : win[1]);
        x.fillStyle = g; x.fillRect(wx, wy, ww, wh);
        x.fillStyle = 'rgba(255,255,255,0.12)'; x.beginPath(); x.moveTo(wx, wy); x.lineTo(wx + ww * 0.5, wy); x.lineTo(wx, wy + wh * 0.6); x.fill();
        x.fillStyle = frame; x.fillRect(wx + ww / 2 - 2, wy, 4, wh);
        if (style === 'resid') { x.fillStyle = 'rgba(40,40,40,0.5)'; x.fillRect(wx - 8, wy + wh + 4, ww + 16, 6); }
      }
    }
    return toTex(c);
  };
  cache.facadeOffice = facade([95, 110, 125], ['#2b3c4e', '#7e95a8'], '#2a2f35', 61, 'office');
  cache.facadeResid = facade([214, 200, 172], ['#38475a', '#90a3b5'], '#efe9dd', 62, 'resid');
  cache.facadeBrick = (() => {
    const c = canvas(512, 384), x = c.getContext('2d');
    noiseFill(x, 512, 384, [150, 72, 52], 0.1, 63, 0.1);
    x.fillStyle = 'rgba(210,200,190,0.35)';
    for (let y = 0; y < 384; y += 8) x.fillRect(0, y, 512, 1.5);
    for (let y = 0; y < 384; y += 8) for (let i = 0; i < 512; i += 24) x.fillRect(i + ((y / 8) % 2) * 12, y, 1.5, 8);
    const t = facade([0, 0, 0], ['#2c3440', '#6d7d8c'], '#e6e0d4', 64, 'resid');
    // composite windows over brick
    const tmp = t.image.getContext('2d');
    const img = tmp.getImageData(0, 0, 512, 384), d = img.data;
    const bimg = x.getImageData(0, 0, 512, 384), bd = bimg.data;
    for (let i = 0; i < d.length; i += 4) if (d[i] + d[i + 1] + d[i + 2] > 60) { bd[i] = d[i]; bd[i + 1] = d[i + 1]; bd[i + 2] = d[i + 2]; }
    x.putImageData(bimg, 0, 0);
    t.dispose();
    return toTex(c);
  })();
  // Corrugated metal (white base; tinted per vertex)
  {
    const c = canvas(256, 256), x = c.getContext('2d');
    for (let i = 0; i < 256; i++) { const v = 200 + 40 * Math.sin(i / 256 * Math.PI * 32); x.fillStyle = `rgb(${v},${v},${v})`; x.fillRect(i, 0, 1, 256); }
    const r = mulberry32(3);
    for (let i = 0; i < 300; i++) { x.fillStyle = `rgba(90,70,50,${0.05 * r()})`; x.fillRect(r() * 256, r() * 256, 2 + r() * 8, 2 + r() * 20); }
    cache.corrugated = toTex(c);
  }
  // Roof gravel
  {
    const c = canvas(256, 256), x = c.getContext('2d');
    noiseFill(x, 256, 256, [92, 90, 88], 0.25, 71, 0.1);
    cache.roof = toTex(c);
  }
  // Rock/mountain
  {
    const c = canvas(256, 256), x = c.getContext('2d');
    noiseFill(x, 256, 256, [118, 120, 105], 0.2, 81, 0.4);
    cache.rock = toTex(c);
  }
  // Bark / foliage
  {
    const c = canvas(128, 128), x = c.getContext('2d');
    noiseFill(x, 128, 128, [70, 104, 44], 0.35, 91, 0.3);
    cache.foliage = toTex(c);
  }
  return cache;
}

// Trailer side art with company logo
const sideCache = {};
export function trailerSideTexture(base = '#f4f4f2', accent = '#c8102e', text = 'ROTA PESADA') {
  const ck = base + accent + text;
  if (sideCache[ck]) return sideCache[ck];
  const c = canvas(1024, 256), x = c.getContext('2d');
  x.fillStyle = base; x.fillRect(0, 0, 1024, 256);
  // curtain folds
  for (let i = 0; i < 1024; i += 16) { x.fillStyle = 'rgba(0,0,0,0.035)'; x.fillRect(i, 0, 6, 256); }
  x.fillStyle = accent; x.fillRect(0, 200, 1024, 22);
  x.fillStyle = '#222'; x.fillRect(0, 222, 1024, 6);
  x.save();
  x.fillStyle = accent;
  x.beginPath(); x.moveTo(80, 160); x.lineTo(150, 40); x.lineTo(190, 40); x.lineTo(120, 160); x.fill();
  x.beginPath(); x.moveTo(130, 160); x.lineTo(200, 40); x.lineTo(240, 40); x.lineTo(170, 160); x.fill();
  x.font = 'italic 900 92px Roboto, Arial, sans-serif';
  x.fillStyle = '#1b1d22'; x.fillText(text, 270, 135);
  x.font = '600 34px Roboto, Arial, sans-serif';
  x.fillStyle = '#555'; x.fillText('LOGÍSTICA • TRANSPORTES INTERNACIONAIS', 275, 182);
  x.restore();
  for (let i = 0; i < 1024; i += 128) { x.fillStyle = 'rgba(0,0,0,0.25)'; x.fillRect(i, 0, 2, 256); }
  const t = toTex(c, false);
  t.userData.key = ck;
  return (sideCache[ck] = t);
}

export function plainTexture(color) {
  const c = canvas(4, 4), x = c.getContext('2d');
  x.fillStyle = color; x.fillRect(0, 0, 4, 4);
  return toTex(c);
}
