// Game catalog: trucks, trailers, paints, accessories
export const TRUCKS = [
  {
    id: 'vanguard', name: 'Vanguard FH', tag: 'Cabine alta • 4x2', price: 0, level: 1,
    hp: 460, torque: 2300, mass: 7600, wheelbase: 3.8, axles: 2,
    style: { nose: 'cabover', roof: 'high', grille: 'slats', stacks: false, spoiler: false, round: 0.16 },
    color: '#c8102e', maxSpeed: 90,
  },
  {
    id: 'atlas', name: 'Atlas R 520', tag: 'Cabine média • 4x2', price: 18000, level: 2,
    hp: 520, torque: 2600, mass: 7900, wheelbase: 3.9, axles: 2,
    style: { nose: 'cabover', roof: 'mid', grille: 'bars', stacks: false, spoiler: true, round: 0.08 },
    color: '#1d4e89', maxSpeed: 90,
  },
  {
    id: 'titan', name: 'Titan Longnose', tag: 'Capô longo • 6x4', price: 42000, level: 4,
    hp: 600, torque: 2900, mass: 9200, wheelbase: 5.4, axles: 3,
    style: { nose: 'long', roof: 'high', grille: 'chrome', stacks: true, spoiler: false, round: 0.12 },
    color: '#202326', maxSpeed: 90,
  },
  {
    id: 'nordic', name: 'Nordic V8 730', tag: 'Topo de gama • 6x2', price: 85000, level: 6,
    hp: 730, torque: 3500, mass: 8800, wheelbase: 4.0, axles: 3,
    style: { nose: 'cabover', roof: 'high', grille: 'chrome', stacks: false, spoiler: false, round: 0.2, lightbar: true },
    color: '#e8e8ea', maxSpeed: 90,
  },
];

export const TRAILERS = {
  curtain: { id: 'curtain', name: 'Cortinas 13.6 m', mass: 6800 },
  reefer: { id: 'reefer', name: 'Frigorífico', mass: 8200 },
  tanker: { id: 'tanker', name: 'Cisterna', mass: 7400 },
  container: { id: 'container', name: 'Porta-contentor', mass: 5200 },
};

export const PAINTS = [
  '#c8102e', '#e35205', '#f2a900', '#2e7d32', '#00796b', '#1d4e89', '#0d47a1',
  '#5e35b1', '#202326', '#5f6368', '#e8e8ea', '#8d6e63', '#ad1457', '#37474f',
];

export const ACCESSORIES = [
  { id: 'lightbar', name: 'Barra de luzes no tejadilho', price: 2500 },
  { id: 'visor', name: 'Pala de sol', price: 1200 },
  { id: 'chrome', name: 'Jantes cromadas', price: 3000 },
  { id: 'skirts', name: 'Saias laterais', price: 1800 },
  { id: 'airhorn', name: 'Buzina pneumática', price: 900 },
  { id: 'beacon', name: 'Pirilampos laranja', price: 700 },
];

export const QUALITY = {
  low: { name: 'Baixa', pixelRatio: 1.0, shadows: 0, mirrorRes: 256, mirrorEvery: 2, aa: false, drawDist: 1500, trees: 0.45 },
  medium: { name: 'Média', pixelRatio: 1.25, shadows: 1024, mirrorRes: 384, mirrorEvery: 2, aa: false, drawDist: 1900, trees: 0.7 },
  high: { name: 'Alta', pixelRatio: 1.5, shadows: 2048, mirrorRes: 512, mirrorEvery: 1, aa: true, drawDist: 2300, trees: 1 },
  ultra: { name: 'Ultra', pixelRatio: 2.0, shadows: 2048, mirrorRes: 640, mirrorEvery: 1, aa: true, drawDist: 2600, trees: 1 },
};

export const DEFAULT_SETTINGS = {
  quality: 'high',
  transmission: 'auto',
  steering: 'wheel', // wheel | buttons | tilt
  steerSens: 1.0,
  steerAssist: true,
  hudMirrors: true,
  showFps: false,
  timeOfDay: 'day',
  traffic: 'normal', // off | low | normal
  volMaster: 0.9,
  volEngine: 0.8,
  volAmbient: 0.6,
  camera: 'chase',
  controlsOpacity: 0.85,
  dynamicRes: true,
  sim: 'real', // real | arcade
  clutch: false,
  examCockpit: true,
  mirrorFollow: false,
  guide: true,
  mirrorAdj: null,
};
