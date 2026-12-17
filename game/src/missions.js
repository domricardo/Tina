// Missions/challenges: checkpoints, cones, parking zones, coupling, scoring & penalties.
import * as THREE from 'three';
import { makeOBB, obbCorners, pointInOBB, obbCircle, clamp, wrapAngle, DEG } from './util.js';
import { buildTrailer, buildTractor } from './truckModel.js';
import { TrailerState } from './vehicle.js';
import { TRAILERS, TRUCKS } from './data.js';

const PI = Math.PI, H = PI / 2;
// trailer docked with rear at (x, zRear-ish) helper: returns trailer-centre zone for heading h with rear point (rx, rz)
function trailerZoneFromRear(rx, rz, h, w = 3.7, extra = 0.9) {
  const L = 13.6;
  return { x: rx + Math.sin(h) * L / 2, z: rz + Math.cos(h) * L / 2, h, w, l: L + extra, ref: 'trailer' };
}
function conesLine(x0, z0, x1, z1, step) {
  const out = []; const L = Math.hypot(x1 - x0, z1 - z0), n = Math.max(1, Math.round(L / step));
  for (let i = 0; i <= n; i++) out.push([x0 + (x1 - x0) * i / n, z0 + (z1 - z0) * i / n]);
  return out;
}
function corridor(cx, cz, h, w, l, step = 3, openFront = true, openBack = false) {
  // cones around a rectangle centred at cx,cz with heading h (l along heading)
  const s = Math.sin(h), c = Math.cos(h), sx = c, sz = -s;
  const P = (a, b) => [cx + s * a + sx * b, cz + c * a + sz * b];
  const out = [];
  for (const side of [-1, 1]) { const [x0, z0] = P(-l / 2, side * w / 2), [x1, z1] = P(l / 2, side * w / 2); out.push(...conesLine(x0, z0, x1, z1, step)); }
  if (!openBack) { const [x0, z0] = P(-l / 2, -w / 2), [x1, z1] = P(-l / 2, w / 2); out.push(...conesLine(x0, z0, x1, z1, 1.5).slice(1, -1)); }
  if (!openFront) { const [x0, z0] = P(l / 2, -w / 2), [x1, z1] = P(l / 2, w / 2); out.push(...conesLine(x0, z0, x1, z1, 1.5).slice(1, -1)); }
  return out;
}

function arcPts(cx, cz, r, a0, a1, step) {
  const n = Math.max(2, Math.round(Math.abs(a1 - a0) * r / step)), out = [];
  for (let i = 0; i <= n; i++) { const a = a0 + (a1 - a0) * i / n; out.push([cx + Math.cos(a) * r, cz + Math.sin(a) * r]); }
  return out;
}
// offset backing (CDL style): start lane at x0 (heading north), target lane shifted by `off` metres
function offsetCones(x0, off) {
  const x1 = x0 + off, hw = 1.85;
  return [
    ...conesLine(x0 - hw, -165, x0 - hw, -140, 3.1), ...conesLine(x0 + hw, -165, x0 + hw, -140, 3.1),
    ...conesLine(x1 - hw, -207, x1 - hw, -185, 3.1), ...conesLine(x1 + hw, -207, x1 + hw, -185, 3.1),
    ...conesLine(x1 - hw, -207, x1 + hw, -207, 1.2).slice(1, -1),
  ];
}
const cornerCones = [
  ...conesLine(-175, -378.5, -110, -378.5, 3.2), ...arcPts(-110, -355, 23.5, -H, 0, 3.2).slice(1), ...conesLine(-86.5, -355, -86.5, -314, 3.2).slice(1),
  ...conesLine(-175, -371.5, -110, -371.5, 3.2), ...arcPts(-110, -355, 16.5, -H, 0, 3.0).slice(1), ...conesLine(-93.5, -355, -93.5, -314, 3.2).slice(1),
  ...conesLine(-93.5, -314, -86.5, -314, 1.4).slice(1, -1),
];

// parked trailer obstacle given its REAR centre and heading (front points along h)
const trailerAt = (rx, rz, h, type = 'curtain', rig = false) => ({ t: rig ? 'rig' : 'trailer', kx: rx + Math.sin(h) * 12, kz: rz + Math.cos(h) * 12, h, type });
// concrete barrier row
const barrier = (x0, z0, x1, z1) => ({ t: 'wall', x0, z0, x1, z1 });
const dockPair = (x, zRear, h, gap, types = ['container', 'reefer']) => [trailerAt(x - gap, zRear, h, types[0]), trailerAt(x + gap, zRear, h, types[1], true)];

export const MISSIONS = [
  {
    id: 'm1', cat: 'Treino', title: 'Primeiros Passos', level: 1, trailer: 'curtain', cargo: 4000,
    desc: 'Aprende os comandos: passa pelas portas no Centro de Formação e pára na zona verde.',
    spawn: { x: -70, z: -75, h: -H }, par: 150,
    checkpoints: [[-150, -75], [-230, -110], [-300, -170], [-260, -250], [-170, -230]],
    park: { x: -120, z: -180, h: H, w: 7, l: 24, ref: 'rig', tol: 25, brake: true },
    reward: { xp: 300, cr: 1500 },
  },
  {
    id: 'm2', cat: 'Treino', title: 'Slalom de Cones', level: 1, trailer: 'curtain', cargo: 6000,
    desc: 'Contorna os cones em slalom sem lhes tocar. Cuidado com o corte de curva do reboque.',
    spawn: { x: -390, z: -320, h: H }, par: 120,
    cones: [-350, -315, -280, -245, -210, -175].flatMap(x => [[x, -320], [x, -320.9]]),
    checkpoints: [[-350, -312], [-315, -328], [-280, -312], [-245, -328], [-210, -312], [-175, -328], [-140, -320]],
    cpRadius: 4.5,
    reward: { xp: 400, cr: 2000 },
  },
  {
    id: 'm3', cat: 'Estacionamento', title: 'Estacionar de Frente', level: 1, trailer: 'curtain', cargo: 8000,
    desc: 'Entra de frente no corredor de cones e pára com o conjunto completo dentro da zona.',
    spawn: { x: -250, z: -70, h: PI }, par: 90,
    cones: corridor(-250, -165, PI, 5.2, 24, 3, false, true),
    park: { x: -250, z: -165, h: PI, w: 4.6, l: 23, ref: 'rig', tol: 10, brake: true },
    reward: { xp: 450, cr: 2200 },
  },
  {
    id: 'm4', cat: 'Marcha-atrás', title: 'Marcha-atrás em Linha Reta', level: 1, trailer: 'curtain', cargo: 8000,
    desc: 'Recua o reboque pelo corredor de cones até à zona final. Usa os retrovisores!',
    spawn: { x: -330, z: -110, h: 0 }, par: 120,
    cones: corridor(-330, -150, 0, 4.4, 50, 3.2, true, false),
    park: trailerZoneFromRear(-330, -174.5, 0, 3.6, 1.2),
    reward: { xp: 500, cr: 2600 },
  },
  {
    id: 'm5', cat: 'Marcha-atrás', title: 'Doca a 90°', level: 2, trailer: 'curtain', cargo: 12000,
    desc: 'Manobra clássica pelo lado cego (direito): recua o reboque a 90° até encostar à doca 3.',
    spawn: { x: -300, z: -378, h: -H }, par: 180,
    park: trailerZoneFromRear(-345, -411.6, 0),
    dockHighlight: [-345, -412],
    reward: { xp: 650, cr: 3500 },
  },
  {
    id: 'm6', cat: 'Estacionamento', title: 'Estacionamento Paralelo', level: 2, trailer: 'curtain', cargo: 10000,
    desc: 'Estaciona o conjunto em paralelo entre os cones. Exige precisão e paciência.',
    spawn: { x: -150, z: -400, h: -H }, par: 200,
    cones: [...corridor(-300, -405, H, 5.0, 27, 4, false, false).filter(([x, z]) => !(z > -403.5 && x > -312.5 && x < -287.5))],
    park: { x: -300, z: -405, h: H, w: 4.6, l: 26.5, ref: 'rig', tol: 6, brake: true, anyDir: true },
    reward: { xp: 700, cr: 3800 },
  },
  {
    id: 'm7', cat: 'Treino', title: 'Engate de Reboque', level: 2, trailer: 'reefer', cargo: 14000, detached: { kx: -200, kz: -170, h: 0 },
    desc: 'Recua o trator para debaixo do reboque, tranca a 5.ª roda, liga as linhas de ar/eletricidade, sobe os apoios e leva-o à zona verde.',
    spawn: { x: -200, z: -120, h: 0 }, par: 180,
    park: { x: -120, z: -330, h: PI, w: 7, l: 24, ref: 'rig', tol: 20, brake: true },
    reward: { xp: 600, cr: 3200 },
  },
  {
    id: 'm8', cat: 'Marcha-atrás', title: 'Doca Apertada', level: 3, trailer: 'curtain', cargo: 16000,
    desc: 'Zona Industrial: encosta o reboque à doca 4 do armazém norte, entre um reboque e barreiras.',
    spawn: { x: 60, z: 202.5, h: H }, par: 200,
    cones: conesLine(121.5, 299, 121.5, 280, 2.2),
    park: trailerZoneFromRear(105, 299.6, PI),
    rules: true,
    reward: { xp: 800, cr: 4500 },
  },
  {
    id: 'm9', cat: 'Entregas', title: 'Entrega Local', level: 3, trailer: 'container', cargo: 18000,
    desc: 'Sai do Centro de Formação, atravessa a rotunda e entrega na doca 6 do armazém sul (Zona Industrial).',
    spawn: { x: -242.5, z: -75, h: 0 }, par: 330, timeLimit: 720,
    checkpoints: [[-242.5, -18], [-120, 2.5], [60, 2.5], [227.5, 50]],
    park: trailerZoneFromRear(370, 80.4, 0),
    rules: true,
    reward: { xp: 1000, cr: 6000 },
  },
  {
    id: 'm10', cat: 'Entregas', title: 'Volta ao Anel', level: 3, trailer: 'curtain', cargo: 20000,
    desc: 'Completa uma volta à autoestrada circular dentro do tempo, sem danos e respeitando o limite.',
    spawn: { x: 447.85, z: -260, h: 0 }, par: 200, timeLimit: 330,
    checkpoints: [[447.85, 250], [250, 447.85], [-250, 447.85], [-447.85, 250], [-447.85, -250], [-250, -447.85], [250, -447.85], [447.85, -200]],
    cpRadius: 8, rules: true,
    reward: { xp: 900, cr: 5500 },
  },
  {
    id: 'm11', cat: 'Entregas', title: 'Paragem de Camiões', level: 4, trailer: 'tanker', cargo: 22000,
    desc: 'Leva a cisterna até à Paragem de Camiões e estaciona de marcha-atrás no lugar indicado.',
    spawn: { x: 232.5, z: 150, h: PI }, par: 300, timeLimit: 720,
    checkpoints: [[232.5, 30], [150, -2.5], [102.5, -32]],
    park: trailerZoneFromRear(150 + 12.5 * 4.6, -54.8, PI, 3.7),
    rules: true,
    reward: { xp: 1100, cr: 7000 },
  },
  {
    id: 'm12', cat: 'Entregas', title: 'Carga Pesada na Cidade', level: 4, trailer: 'container', cargo: 26000,
    desc: 'Atravessa a cidade com 26 t: respeita os semáforos e o limite de 50 km/h até à zona de descarga.',
    spawn: { x: -2.5, z: 60, h: 0 }, par: 260, timeLimit: 720,
    checkpoints: [[-2.5, 140], [-80, 157.75], [-235, 157.75], [-312.25, 235]],
    park: { x: -312.25, z: 385, h: 0, w: 5, l: 24, ref: 'rig', tol: 15, brake: true },
    rules: true,
    reward: { xp: 1200, cr: 8000 },
  },
  {
    id: 'm13', cat: 'Marcha-atrás', title: 'Mestre da Marcha-atrás', level: 5, trailer: 'curtain', cargo: 12000,
    desc: 'Percurso em S em marcha-atrás pelas portas de cones. O desafio final do Centro de Formação.',
    spawn: { x: -110, z: -262, h: H }, par: 260,
    reverseGates: true,
    checkpoints: [[-150, -262], [-180, -256], [-210, -250], [-240, -256], [-270, -264]],
    cpRadius: 4,
    cones: [[-150, -262], [-180, -256], [-210, -250], [-240, -256], [-270, -264]].flatMap(([x, z]) => [[x, z - 4.2], [x, z + 4.2]]),
    park: trailerZoneFromRear(-312, -266, H, 4.2, 1.6),
    reward: { xp: 1500, cr: 10000 },
  },
  // ---------------------------------------------------------------- docks & tight spaces
  {
    id: 'd1', cat: 'Docas', title: 'Doca entre Reboques', level: 2, trailer: 'curtain', cargo: 12000, pullups: 3,
    desc: 'Armazém norte: encosta à doca 2, entre dois reboques estacionados a 4,6 m. Lado do condutor, mas o espaço é real: tocar num reboque conta como colisão.',
    spawn: { x: 120, z: 247, h: -H }, par: 200,
    obstacles: dockPair(65, 299.6, PI, 4.6),
    park: trailerZoneFromRear(65, 299.6, PI, 3.5, 1.0),
    reward: { xp: 700, cr: 3800 },
  },
  {
    id: 'd2', cat: 'Docas', title: 'Doca Cega entre Reboques', level: 3, trailer: 'container', cargo: 18000, pullups: 3,
    desc: 'O mesmo, agora pelo lado cego (direito): só vês o reboque pelo retrovisor direito. Faz a aproximação larga e corrige cedo.',
    spawn: { x: 300, z: 247, h: H }, par: 240,
    obstacles: dockPair(350, 299.6, PI, 4.6, ['tanker', 'curtain']),
    park: trailerZoneFromRear(350, 299.6, PI, 3.5, 1.0),
    reward: { xp: 900, cr: 5000 },
  },
  {
    id: 'd3', cat: 'Docas', title: 'Doca com Pátio Curto', level: 4, trailer: 'reefer', cargo: 16000, pullups: 4,
    desc: 'Armazém sul: só tens 32 m de pátio até à fila de reboques do outro lado. Encosta à doca 6 sem tocar em nada.',
    spawn: { x: 356, z: 95, h: H }, par: 260,
    obstacles: [343, 359, 375, 391].map((x, i) => trailerAt(x, 113.3, H, ['curtain', 'container', 'tanker', 'reefer'][i])),
    park: trailerZoneFromRear(370, 80.4, 0, 3.6, 1.0),
    reward: { xp: 1100, cr: 6500 },
  },
  {
    id: 'd4', cat: 'Apertado', title: 'Lugar entre Camiões', level: 2, trailer: 'curtain', cargo: 10000, pullups: 3,
    desc: 'Paragem de Camiões: estaciona de marcha-atrás no lugar livre entre dois camiões. Lugares de 4,6 m, como na vida real.',
    spawn: { x: 318, z: -89, h: -H }, par: 220,
    obstacles: [trailerAt(150 + 25.5 * 4.6, -54.8, PI, 'tanker', true)],
    park: trailerZoneFromRear(150 + 26.5 * 4.6, -54.8, PI, 3.6, 1.2),
    reward: { xp: 750, cr: 4000 },
  },
  {
    id: 'd5', cat: 'Apertado', title: 'Paralelo entre Reboques', level: 4, trailer: 'curtain', cargo: 10000,
    desc: 'Estaciona o conjunto em paralelo, encostado ao muro, entre dois reboques parados. 40 m de espaço para 16,5 m de camião.',
    spawn: { x: -100, z: -55.5, h: -H }, par: 260,
    obstacles: [{ t: 'trailer', kx: -138.4, kz: -61.5, h: -H, type: 'container' }, { t: 'trailer', kx: -192, kz: -61.5, h: -H, type: 'reefer' }, barrier(-200, -64.4, -125, -64.4)],
    park: { x: -160, z: -61.5, h: -H, w: 4.4, l: 39, ref: 'rig', tol: 6, brake: true },
    reward: { xp: 1000, cr: 6000 },
  },
  {
    id: 'd6', cat: 'Docas', title: 'Deixar o Reboque na Doca', level: 3, trailer: 'curtain', cargo: 14000, pullups: 3, drop: true,
    desc: 'Encosta à doca 5 do Centro de Formação e deixa lá o reboque: P, baixa os apoios, desliga as linhas, destranca e afasta o trator.',
    spawn: { x: -230, z: -378, h: -H }, par: 300,
    obstacles: [trailerAt(-295, -411.6, 0, 'container'), trailerAt(-245, -411.6, 0, 'tanker', true)],
    park: trailerZoneFromRear(-270, -411.6, 0, 3.6, 1.0),
    dockHighlight: [-270, -412],
    reward: { xp: 900, cr: 5200 },
  },
  {
    id: 'd7', cat: 'Apertado', title: 'Rua Lateral em Marcha-atrás', level: 3, trailer: 'curtain', cargo: 8000, pullups: 3,
    desc: 'Rua estreita com um beco à esquerda: passa-o, e recua o reboque para dentro do beco de 8 m. Sem tocar nos cones.',
    spawn: { x: -150, z: -312, h: 0 }, par: 220,
    cones: [
      ...conesLine(-158, -300, -158, -205, 3), ...conesLine(-142, -300, -142, -267, 3), ...conesLine(-142, -257, -142, -205, 3),
      ...conesLine(-158, -205, -142, -205, 1.6).slice(1, -1),
      ...conesLine(-142, -266, -115, -266, 3).slice(1), ...conesLine(-142, -258, -115, -258, 3).slice(1),
      ...conesLine(-115, -266, -115, -258, 1.6).slice(1, -1),
    ],
    park: trailerZoneFromRear(-115.7, -262, -H, 5.2, 1.2),
    reward: { xp: 850, cr: 4600 },
  },
  {
    id: 'd8', cat: 'Apertado', title: 'Cidade sem Subir o Passeio', level: 3, trailer: 'container', cargo: 20000, rules: true,
    desc: 'Duas viragens apertadas na cidade (direita e esquerda). As rodas do reboque cortam a curva: abre a trajetória para não subir o passeio.',
    spawn: { x: -162.5, z: 60, h: 0 }, par: 200, timeLimit: 600,
    checkpoints: [[-162.5, 140], [-190, 157.5], [-285, 157.5], [-312.5, 185]],
    cpRadius: 6,
    park: { x: -312.5, z: 240, h: 0, w: 5, l: 24, ref: 'rig', tol: 12, brake: true },
    reward: { xp: 900, cr: 5000 },
  },
  {
    id: 'd9', cat: 'Entregas', title: 'Entrega Expresso à Doca Cega', level: 4, trailer: 'container', cargo: 22000, rules: true, timeLimit: 780,
    desc: 'Do Centro de Formação até ao armazém norte da Zona Industrial, com 22 t e tempo contado. No fim, doca pelo lado cego entre dois reboques.',
    spawn: { x: -242.5, z: -75, h: 0 }, par: 420,
    checkpoints: [[-242.5, -18], [-120, 2.75], [-2.75, 60], [-2.75, 185], [150, 202.75]],
    obstacles: dockPair(165, 299.6, PI, 4.6, ['curtain', 'tanker']),
    park: trailerZoneFromRear(165, 299.6, PI, 3.5, 1.0),
    reward: { xp: 1400, cr: 9000 },
  },
  // ---------------------------------------------------------------- exam-style manoeuvres (real driving test exercises)
  {
    id: 'e1', cat: 'Exame', title: 'Arranque em Rampa', level: 1, trailer: 'curtain', cargo: 18000, exam: true,
    desc: 'Sobe a rampa, pára com a frente na linha amarela, trava (P) e arranca sem deixar o camião descair. Descair mais de 1 m é eliminatório.',
    spawn: { x: -66, z: -128, h: PI }, par: 150,
    hill: { ramp: 0, sFrom: 15.4, sTo: 18.8 },
    park: { x: -66, z: -282, h: PI, w: 6, l: 24, ref: 'rig', tol: 12, brake: true },
    reward: { xp: 450, cr: 2400 },
  },
  {
    id: 'e2', cat: 'Exame', title: 'Desvio Lateral à Esquerda', level: 1, trailer: 'curtain', cargo: 8000, exam: true, pullups: 2, goals: 2,
    desc: 'Em marcha-atrás, passa da faixa de partida para a faixa da esquerda e pára com o reboque dentro da caixa. Avanços e saídas para ver são contados.',
    spawn: { x: -395, z: -150, h: 0 }, par: 150,
    cones: offsetCones(-395, 3.7),
    park: trailerZoneFromRear(-391.3, -205.6, 0, 3.4, 1.4),
    reward: { xp: 600, cr: 3000 },
  },
  {
    id: 'e3', cat: 'Exame', title: 'Desvio Lateral à Direita', level: 2, trailer: 'curtain', cargo: 8000, exam: true, pullups: 2, goals: 2,
    desc: 'O mesmo exercício para o lado cego: recua para a faixa da direita usando só os retrovisores.',
    spawn: { x: -365, z: -150, h: 0 }, par: 160,
    cones: offsetCones(-365, -3.7),
    park: trailerZoneFromRear(-368.7, -205.6, 0, 3.4, 1.4),
    reward: { xp: 700, cr: 3400 },
  },
  {
    id: 'e4', cat: 'Exame', title: 'Doca a 90° pelo Lado do Condutor', level: 1, trailer: 'curtain', cargo: 10000, exam: true, pullups: 3, goals: 2,
    desc: 'Passa a doca, posiciona o conjunto e recua a 90° pelo lado esquerdo (vês o reboque pela janela) até encostar à doca 4.',
    spawn: { x: -385, z: -378, h: H }, par: 180,
    park: trailerZoneFromRear(-320, -411.6, 0),
    dockHighlight: [-320, -412],
    reward: { xp: 650, cr: 3300 },
  },
  {
    id: 'e5', cat: 'Exame', title: 'Marcha-atrás em Curva', level: 2, trailer: 'curtain', cargo: 10000, exam: true, pullups: 2, goals: 2,
    desc: 'Recua o conjunto pelo corredor em curva de 90° sem tocar nos cones e pára com o reboque no fim do corredor.',
    spawn: { x: -150, z: -375, h: -H }, par: 200,
    cones: cornerCones,
    park: trailerZoneFromRear(-90, -317.2, PI, 3.9, 1.6),
    reward: { xp: 800, cr: 4200 },
  },
  {
    id: 'e6', cat: 'Exame', title: 'Exame de Condução em Estrada', level: 2, trailer: 'curtain', cargo: 14000, exam: true, rules: true, road: true,
    desc: 'Segue as indicações do examinador: cruzamentos, rotunda, semáforos e cidade. Sinaliza sempre, mantém a tua faixa e a distância de segurança. Faltas graves reprovam.',
    spawn: { x: -242.5, z: -75, h: 0 }, par: 420, timeLimit: 900,
    checkpoints: [[-242.5, -14], [-120, 2.5], [-2.5, 45], [-2.5, 140], [-80, 157.75], [-235, 157.75], [-312.25, 235]],
    instr: ['No cruzamento, vira à ESQUERDA (sinaliza antes)', 'Segue em frente até à rotunda', 'Na rotunda, sai na 1.ª saída (sinaliza à direita ao sair)', 'Segue em frente; no cruzamento vira à DIREITA', 'Entra na cidade: limite 50 km/h, atenção aos semáforos', 'No semáforo, vira à ESQUERDA', 'Segue em frente e estaciona na zona marcada'],
    cpRadius: 7,
    park: { x: -312.25, z: 385, h: 0, w: 5, l: 24, ref: 'rig', tol: 12, brake: true },
    reward: { xp: 1400, cr: 9000 },
  },
];
// faults that end an exam immediately
const ELIMINATORY = new Set(['red', 'col', 'rollover', 'wrongway', 'jack', 'hillfail']);

export function levelFromXp(xp) { let n = 1; while (xp >= 300 * n * (n + 1)) n++; return n; }
export function xpForLevel(n) { return 300 * (n - 1) * n; }

// ---------------------------------------------------------------- cones (instanced)
export class Cones {
  constructor(scene) {
    const parts = [];
    const add = (g, color) => { const c = new THREE.Color(color); const n = g.attributes.position.count; const a = new Float32Array(n * 3); for (let i = 0; i < n; i++) { a[i * 3] = c.r; a[i * 3 + 1] = c.g; a[i * 3 + 2] = c.b; } g.setAttribute('color', new THREE.BufferAttribute(a, 3)); g.deleteAttribute('uv'); parts.push(g.index ? g.toNonIndexed() : g); };
    const base = new THREE.BoxGeometry(0.42, 0.04, 0.42); base.translate(0, 0.02, 0); add(base, 0x222222);
    const c1 = new THREE.CylinderGeometry(0.14, 0.17, 0.2, 14); c1.translate(0, 0.14, 0); add(c1, 0xff5a00);
    const c2 = new THREE.CylinderGeometry(0.105, 0.14, 0.17, 14); c2.translate(0, 0.325, 0); add(c2, 0xf2f2f2);
    const c3 = new THREE.CylinderGeometry(0.03, 0.105, 0.33, 14); c3.translate(0, 0.575, 0); add(c3, 0xff5a00);
    // merge manually
    let total = 0; for (const p of parts) total += p.attributes.position.count;
    const pos = new Float32Array(total * 3), nor = new Float32Array(total * 3), col = new Float32Array(total * 3);
    let o = 0; for (const p of parts) { pos.set(p.attributes.position.array, o * 3); nor.set(p.attributes.normal.array, o * 3); col.set(p.attributes.color.array, o * 3); o += p.attributes.position.count; }
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.BufferAttribute(pos, 3)); g.setAttribute('normal', new THREE.BufferAttribute(nor, 3)); g.setAttribute('color', new THREE.BufferAttribute(col, 3));
    this.mesh = new THREE.InstancedMesh(g, new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.6 }), 160);
    this.mesh.count = 0; this.mesh.castShadow = true;
    this.mesh.frustumCulled = false;
    scene.add(this.mesh);
    this.list = [];
    this.d = new THREE.Object3D();
  }
  set(points) {
    this.list = points.map(([x, z]) => ({ x, z, vx: 0, vz: 0, tilt: 0, rot: 0, spin: 0, hit: false, ax: 1, az: 0 }));
    this.mesh.count = this.list.length;
    this.list.forEach((c, i) => this.write(c, i));
    this.mesh.instanceMatrix.needsUpdate = true;
  }
  write(c, i) {
    const d = this.d;
    d.position.set(c.x, 0, c.z);
    d.rotation.set(0, 0, 0);
    d.quaternion.setFromAxisAngle(new THREE.Vector3(c.ax, 0, c.az), c.tilt);
    d.rotateY(c.rot);
    if (c.tilt > 0.1) d.position.y = Math.sin(c.tilt) * 0.17;
    d.updateMatrix();
    this.mesh.setMatrixAt(i, d.matrix);
  }
  // returns number of newly hit cones
  update(dt, obbs, vel) {
    let hits = 0, dirty = false;
    for (let i = 0; i < this.list.length; i++) {
      const c = this.list[i];
      if (!c.hit) {
        for (const o of obbs) {
          if (o && obbCircle(o, c.x, c.z, 0.22)) {
            c.hit = true; hits++;
            const sp = Math.max(2, Math.hypot(vel.x, vel.z) * 1.3);
            const dx = c.x - o.x, dz = c.z - o.z, dl = Math.hypot(dx, dz) || 1;
            c.vx = vel.x * 1.1 + dx / dl * sp * 0.4; c.vz = vel.z * 1.1 + dz / dl * sp * 0.4;
            const vl = Math.hypot(c.vx, c.vz) || 1;
            c.ax = c.vz / vl; c.az = -c.vx / vl;
            c.spin = (Math.random() - 0.5) * 8;
            break;
          }
        }
      }
      if (c.hit && (Math.abs(c.vx) + Math.abs(c.vz) > 0.01 || c.tilt < 1.5)) {
        c.x += c.vx * dt; c.z += c.vz * dt;
        const f = Math.max(0, 1 - dt * 2.5); c.vx *= f; c.vz *= f;
        c.tilt = Math.min(PI / 2, c.tilt + dt * 6);
        c.rot += c.spin * dt; c.spin *= f;
        this.write(c, i); dirty = true;
      }
    }
    if (dirty) this.mesh.instanceMatrix.needsUpdate = true;
    return hits;
  }
  clear() { this.list = []; this.mesh.count = 0; }
}

// ---------------------------------------------------------------- visual markers
function makeGate(r) {
  const g = new THREE.Group();
  const ringMat = new THREE.MeshBasicMaterial({ color: 0x35d0ff, transparent: true, opacity: 0.35, depthWrite: false, side: THREE.DoubleSide, fog: false });
  const cyl = new THREE.Mesh(new THREE.CylinderGeometry(r, r, 4, 40, 1, true), ringMat);
  cyl.position.y = 2; g.add(cyl);
  const disk = new THREE.Mesh(new THREE.RingGeometry(r - 0.4, r, 40), new THREE.MeshBasicMaterial({ color: 0x35d0ff, transparent: true, opacity: 0.8, depthWrite: false }));
  disk.rotation.x = -PI / 2; disk.position.y = 0.15; g.add(disk);
  const arrow = new THREE.Mesh(new THREE.ConeGeometry(0.8, 1.6, 4), new THREE.MeshBasicMaterial({ color: 0x35d0ff, fog: false }));
  arrow.rotation.x = PI; arrow.position.y = 7; g.add(arrow);
  g.userData = { ringMat, arrow, disk };
  return g;
}
function makeZone(z) {
  const g = new THREE.Group();
  const fill = new THREE.Mesh(new THREE.PlaneGeometry(z.w, z.l), new THREE.MeshBasicMaterial({ color: 0xff3b30, transparent: true, opacity: 0.22, depthWrite: false }));
  fill.rotation.x = -PI / 2; fill.position.y = 0.14; g.add(fill);
  const lineMat = new THREE.MeshBasicMaterial({ color: 0xff3b30 });
  const lw = 0.22;
  for (const [w, l, x, zz] of [[z.w, lw, 0, z.l / 2], [z.w, lw, 0, -z.l / 2], [lw, z.l, z.w / 2, 0], [lw, z.l, -z.w / 2, 0]]) {
    const m = new THREE.Mesh(new THREE.PlaneGeometry(w, l), lineMat); m.rotation.x = -PI / 2; m.position.set(x, 0.15, zz); g.add(m);
  }
  // direction chevron (front of vehicle should point to +l/2)
  if (!z.anyDir) {
    const sh = new THREE.Shape(); sh.moveTo(0, 1.2); sh.lineTo(1.0, -0.2); sh.lineTo(0.5, -0.2); sh.lineTo(0, 0.5); sh.lineTo(-0.5, -0.2); sh.lineTo(-1.0, -0.2);
    const ch = new THREE.Mesh(new THREE.ShapeGeometry(sh), lineMat); ch.rotation.x = -PI / 2; ch.position.set(0, 0.16, z.l / 2 - 2); g.add(ch);
  }
  // corner posts
  for (const sx of [-1, 1]) for (const sz of [-1, 1]) {
    const p = new THREE.Mesh(new THREE.CylinderGeometry(0.06, 0.06, 1.6, 6), lineMat); p.position.set(sx * z.w / 2, 0.8, sz * z.l / 2); g.add(p);
  }
  g.position.set(z.x, 0, z.z); g.rotation.y = z.h;
  g.userData = { fill, lineMat };
  return g;
}

// ---------------------------------------------------------------- mission run
export class MissionRun {
  constructor(def, game) {
    this.def = def; this.game = game;
    this.time = 0; this.cp = 0;
    this.penalties = []; this.score = 1000;
    this.state = 'running';
    this.group = new THREE.Group();
    game.scene.add(this.group);
    this.gates = [];
    const r = def.cpRadius || 6;
    for (const [x, z] of def.checkpoints || []) {
      const g = makeGate(r); g.position.set(x, 0, z); g.visible = false; this.group.add(g); this.gates.push(g);
    }
    if (def.park) { this.zoneObj = makeZone(def.park); this.group.add(this.zoneObj); this.zoneObj.visible = !(def.checkpoints && def.checkpoints.length); }
    this.zoneOBB = def.park ? makeOBB(def.park.x, def.park.z, def.park.w / 2, def.park.l / 2, def.park.h) : null;
    this.parkInfo = { inside: false, angleOk: false, offset: 0, angErr: 0 };
    this.speedingT = 0; this.speedMsgT = 0;
    this.coupled = !def.detached;
    this.pullups = 0; this.goals = 0; this.revStarted = false; this.fwdDist = 0; this.inPull = false;
    this.hill = def.hill ? { state: 'approach', t: 0, sStart: 0, maxBack: 0 } : null;
    this.dropPhase = false;
    this.buildObstacles(def.obstacles || []);
    this.updateGateVis();
  }
  // parked trailers / rigs / concrete barriers that physically block the manoeuvre
  buildObstacles(list) {
    this.colliders = [];
    const keep = new THREE.Group(); keep.userData.keep = true; this.group.add(keep);
    const colors = ['#1d4e89', '#2e7d32', '#e35205', '#5e35b1', '#202326', '#f2a900'];
    list.forEach((o, i) => {
      if (o.t === 'wall') {
        const L = Math.hypot(o.x1 - o.x0, o.z1 - o.z0), ang = Math.atan2(o.x1 - o.x0, o.z1 - o.z0);
        const cx = (o.x0 + o.x1) / 2, cz = (o.z0 + o.z1) / 2;
        const m = new THREE.Mesh(new THREE.BoxGeometry(0.6, 0.85, L), new THREE.MeshStandardMaterial({ color: 0xd8d4cc, roughness: 0.85 }));
        m.position.set(cx, 0.42, cz); m.rotation.y = ang; m.castShadow = m.receiveShadow = true; keep.add(m);
        const st = new THREE.Mesh(new THREE.BoxGeometry(0.62, 0.12, L), new THREE.MeshStandardMaterial({ color: 0xc8102e, roughness: 0.6 }));
        st.position.set(cx, 0.88, cz); st.rotation.y = ang; keep.add(st);
        this.colliders.push(makeOBB(cx, cz, 0.3, L / 2, ang, { tag: 'barrier' }));
        return;
      }
      const ts = new TrailerState(TRAILERS[o.type] || TRAILERS.curtain, 0);
      ts.setPose(o.kx, o.kz, o.h);
      const tr = buildTrailer(o.type, { accent: colors[i % colors.length], containerColor: colors[(i + 2) % colors.length], lod: true });
      tr.group.position.set(ts.ax, 0, ts.az); tr.group.rotation.y = o.h;
      if (tr.legs && o.t !== 'rig') tr.legs.position.y = 0;
      keep.add(tr.group);
      this.colliders.push(...ts.staticColliders());
      if (o.t === 'rig') {
        const spec = TRUCKS[i % TRUCKS.length];
        const tm = buildTractor(spec, { color: colors[(i + 3) % colors.length] }, { shadows: true, lod: true });
        if (tm.interior) tm.interior.visible = false;
        const hitch = spec.axles === 3 ? 0.15 : 0.35;
        const tx = o.kx - Math.sin(o.h) * hitch, tz = o.kz - Math.cos(o.h) * hitch;
        tm.group.position.set(tx, 0, tz); tm.group.rotation.y = o.h;
        keep.add(tm.group);
        const L = spec.wheelbase, fo = spec.style.nose === 'long' ? 1.55 : 1.45, ro = spec.axles === 3 ? 1.35 : 1.05;
        const c = (L + fo - ro) / 2;
        this.colliders.push(makeOBB(tx + Math.sin(o.h) * c, tz + Math.cos(o.h) * c, 1.25, (L + fo + ro) / 2, o.h, { tag: 'vehicle' }));
      }
    });
  }
  useGoal() {
    this.goals++;
    if (this.def.goals !== undefined && this.goals > this.def.goals) this.penalty('goal', 30, 'Saída para ver além do permitido');
    else this.game.hud.toast(`Sair e ver (${this.goals}${this.def.goals !== undefined ? '/' + this.def.goals : ''})`);
  }
  get target() {
    if (!this.coupled && this.def.detached) return { x: this.def.detached.kx, z: this.def.detached.kz, label: 'Reboque' };
    if (this.cp < this.gates.length) { const g = this.gates[this.cp]; return { x: g.position.x, z: g.position.z, label: 'Ponto ' + (this.cp + 1) + '/' + this.gates.length }; }
    if (this.def.park) return { x: this.def.park.x, z: this.def.park.z, label: 'Destino' };
    return null;
  }
  get objective() {
    const d = this.def;
    const ph = this.game.phys;
    if (!this.coupled && d.detached) {
      const t = ph.trailer;
      if (t && t.attached && ph.realistic) return !t.lines ? 'Trava (P) e liga as linhas de ar e elétricas' : 'Sobe os apoios do reboque';
      return 'Recua devagar para debaixo do reboque e engata (botão ENGATAR)';
    }
    if (this.hill && this.hill.state !== 'done') {
      const hs = this.hill.state;
      if (hs === 'approach') return 'Sobe a rampa e pára com a frente do camião na linha amarela';
      if (hs === 'hold') return 'Aplica o travão de estacionamento (P) e espera 2 s';
      return 'Arranca a subir sem descair: acelera e solta o travão (P) em simultâneo';
    }
    if (d.instr && this.cp < this.gates.length) return d.instr[this.cp];
    if (this.cp < this.gates.length) return d.reverseGates ? `Passa em marcha-atrás pelas portas (${this.cp}/${this.gates.length})` : `Passa pelos pontos de controlo (${this.cp}/${this.gates.length})`;
    if (this.dropPhase) {
      const t = ph.trailer;
      if (!t) return '';
      if (t.attached) {
        if (!ph.parking) return 'Reboque na doca! Aplica o travão de estacionamento (P)';
        if (ph.realistic && t.legsTarget !== 0) return 'Baixa os apoios do reboque (BAIXAR APOIOS)';
        if (ph.realistic && t.lines) return 'Desliga as linhas de ar e elétricas';
        return 'Destranca a 5.ª roda (DESENGATAR)';
      }
      return 'Afasta o trator do reboque (avança uns metros)';
    }
    if (d.park) {
      const p = this.parkInfo;
      if (p.inside && p.angleOk) return d.park.brake !== false ? 'Perfeito! Aplica o travão de estacionamento (P)' : 'Perfeito! Pára o camião';
      if (p.inside) return 'Endireita o conjunto dentro da zona';
      return d.park.ref === 'trailer' ? 'Coloca o reboque dentro da zona marcada' : 'Estaciona o conjunto dentro da zona marcada';
    }
    return '';
  }
  updateGateVis() {
    this.gates.forEach((g, i) => { g.visible = i === this.cp || i === this.cp + 1; g.userData.ringMat.opacity = i === this.cp ? 0.38 : 0.12; g.userData.arrow.visible = i === this.cp; });
    if (this.zoneObj) this.zoneObj.visible = this.cp >= this.gates.length - 1 || this.gates.length === 0;
  }
  penalty(type, pts, msg) {
    if (this.state !== 'running') return;
    if (this.def.exam && ELIMINATORY.has(type)) { this.penalties.push({ type, pts: 0, msg: msg + ' (eliminatória)', count: 1 }); this.game.hud.toast(msg + ' — falta eliminatória', 'bad'); return this.fail(msg); }
    this.score -= pts;
    const last = this.penalties.find(p => p.type === type);
    if (last) { last.pts += pts; last.count++; } else this.penalties.push({ type, pts, msg, count: 1 });
    this.game.hud.toast(`${msg}  −${pts}`, 'bad');
    this.game.hud.scorePop(-pts);
    this.game.audio.penalty();
  }
  update(dt, phys) {
    if (this.state !== 'running') return;
    this.time += dt;
    const d = this.def;
    if (d.timeLimit && this.time > d.timeLimit) return this.fail('Tempo esgotado');
    if (phys.damage >= 100) return this.fail('Camião destruído');
    if (phys.trailerDamage >= 100) return this.fail('Carga destruída');
    if (d.detached && !this.coupled) {
      const tt = phys.trailer;
      if (tt && tt.attached && (!phys.realistic || (tt.lines && tt.legsUp))) { this.coupled = true; this.game.hud.toast('Reboque engatado!', 'good'); this.game.audio.checkpoint(); this.updateGateVis(); }
      return;
    }
    if (this.dropPhase) {
      const t = phys.trailer;
      if (t && !t.attached) {
        const dx = phys.x - t.kx, dz = phys.z - t.kz;
        if (Math.hypot(dx, dz) > 7 && Math.abs(phys.v) < 2) {
          this.game.hud.toast('Reboque entregue na doca!', 'good'); this.complete();
        }
      }
      return;
    }
    if (!d.detached && phys.trailer && !phys.trailer.attached) return this.fail('Reboque desengatado');
    // pull-ups (corrections): forward movement after reversing has started
    if (d.pullups !== undefined) {
      if (phys.v < -0.3) { this.revStarted = true; this.inPull = false; this.fwdDist = 0; }
      else if (this.revStarted && phys.v > 0.05) {
        this.fwdDist += phys.v * dt;
        if (!this.inPull && this.fwdDist > 0.6) {
          this.inPull = true; this.pullups++;
          if (this.pullups > d.pullups) this.penalty('pullup', 40, 'Correção (avanço) além do permitido');
          else this.game.hud.toast(`Correção ${this.pullups}/${d.pullups}`);
        }
      }
    }
    // hill start
    if (this.hill && this.hill.state !== 'done') {
      const hl = this.hill, r = this.game.world.ramps[d.hill.ramp];
      const sRear = r.z0 - phys.z;
      const sFront = r.z0 - (phys.z + Math.cos(phys.h) * (phys.L + phys.fo));
      const onLine = sFront > d.hill.sFrom && sFront < d.hill.sTo;
      if (hl.state === 'approach') {
        if (sFront > d.hill.sTo + 1.5) { this.penalty('hillmiss', 120, 'Não parou na linha da rampa'); hl.state = 'done'; }
        else if (onLine && Math.abs(phys.v) < 0.05) { hl.state = 'hold'; hl.t = 0; }
      } else if (hl.state === 'hold') {
        if (!onLine || Math.abs(phys.v) > 0.1) hl.state = 'approach';
        else if (phys.parking) { hl.t += dt; if (hl.t > 2) { hl.state = 'start'; hl.sStart = sRear; hl.maxBack = 0; this.game.audio.checkpoint(); this.game.hud.toast('Agora arranca sem descair', 'good'); } }
      } else if (hl.state === 'start') {
        const back = hl.sStart - sRear;
        hl.maxBack = Math.max(hl.maxBack, back);
        if (back > 1.0) { this.penalty('hillfail', 0, 'Descaiu mais de 1 m na rampa'); if (!d.exam) this.fail('Descaiu na rampa'); return; }
        if (sRear > hl.sStart + 4) {
          hl.state = 'done';
          if (hl.maxBack > 0.25) this.penalty('rollback', Math.round(30 + hl.maxBack * 60), `Descaiu ${Math.round(hl.maxBack * 100)} cm no arranque`);
          else { this.game.hud.toast('Arranque em rampa perfeito!', 'good'); this.game.audio.checkpoint(); }
        }
      }
      if (hl.state !== 'done') { this.updateGateVis(); return; }
    }
    // checkpoints
    if (this.cp < this.gates.length) {
      const g = this.gates[this.cp];
      const r = d.cpRadius || 6;
      let px, pz;
      if (d.reverseGates) {
        const t = phys.trailer;
        px = t.kx - Math.sin(t.h) * 12; pz = t.kz - Math.cos(t.h) * 12;
      } else { px = phys.x + Math.sin(phys.h) * (phys.L + 1); pz = phys.z + Math.cos(phys.h) * (phys.L + 1); }
      if (Math.hypot(px - g.position.x, pz - g.position.z) < r) {
        if (d.reverseGates && phys.v > 0.2) { /* must be reversing */ }
        else {
          this.cp++; this.game.audio.checkpoint(); this.game.hud.flash('good');
          this.game.hud.toast(this.cp < this.gates.length ? `Ponto ${this.cp}/${this.gates.length}` : (d.park ? 'Dirige-te ao destino' : 'Concluído!'), 'good');
          this.updateGateVis();
          if (this.cp >= this.gates.length && !d.park) return this.complete();
        }
      }
      // animate
      g.userData.arrow.position.y = 7 + Math.sin(this.time * 3) * 0.5;
      g.userData.arrow.rotation.y += dt * 2;
    }
    // parking
    if (d.park && this.cp >= this.gates.length) {
      const z = d.park;
      let obbs = [];
      if (z.ref === 'trailer' && phys.trailer) obbs = [phys.trailer.obb({})];
      else if (z.ref === 'tractor') obbs = [phys.tractorOBB({})];
      else { obbs = [phys.tractorOBB({})]; if (phys.trailer && phys.trailer.attached) obbs.push(phys.trailer.obb({})); }
      let inside = true;
      for (const o of obbs) for (const [x, zz] of obbCorners(o)) if (!pointInOBB(this.zoneOBB, x, zz, 0.05)) inside = false;
      const refH = z.ref === 'trailer' && phys.trailer ? phys.trailer.h : phys.h;
      let angErr = Math.abs(wrapAngle(refH - z.h));
      if (z.anyDir) angErr = Math.min(angErr, Math.abs(wrapAngle(refH - z.h - PI)));
      if (z.ref === 'rig' && phys.trailer && phys.trailer.attached) angErr = Math.max(angErr, Math.abs(phys.articulation) * (z.tol > 15 ? 0 : 1));
      const tol = (z.tol || 6) * DEG;
      const ref = obbs[0];
      const offset = Math.hypot(ref.x - z.x, ref.z - z.z);
      this.parkInfo = { inside, angleOk: angErr < tol, offset, angErr };
      const col = inside && angErr < tol ? 0x34c759 : inside ? 0xffcc00 : 0xff3b30;
      this.zoneObj.userData.fill.material.color.setHex(col); this.zoneObj.userData.lineMat.color.setHex(col);
      const stopped = Math.abs(phys.v) < 0.15;
      const needBrake = z.brake !== false;
      if (inside && angErr < tol && stopped && (!needBrake || phys.parking || d.drop)) {
        const pos = clamp(1 - offset / 1.5, 0, 1), ang = clamp(1 - angErr / tol, 0, 1);
        const bonus = Math.round(150 * pos + 150 * ang);
        this.precision = { bonus, offset, angErr };
        if (d.drop) { this.dropPhase = true; this.game.audio.checkpoint(); this.game.hud.toast('Na doca! Agora deixa o reboque', 'good'); }
        else this.complete();
      }
    }
  }
  complete() {
    if (this.state !== 'running') return;
    this.state = 'done';
    this.finalize(true);
  }
  fail(reason) {
    if (this.state !== 'running') return;
    this.state = 'failed'; this.failReason = reason;
    this.finalize(false);
  }
  finalize(success) {
    const d = this.def, phys = this.game.phys;
    const rows = [];
    let score = 1000;
    rows.push(['Base', 1000]);
    for (const p of this.penalties) { rows.push([p.msg + (p.count > 1 ? ` ×${p.count}` : ''), -p.pts]); score -= p.pts; }
    const dmg = Math.round((phys.damage + phys.trailerDamage) * 3);
    if (dmg > 0) { rows.push(['Danos', -dmg]); score -= dmg; }
    if (d.par && this.time > d.par) { const t = Math.min(300, Math.round((this.time - d.par) * 2)); rows.push(['Tempo extra', -t]); score -= t; }
    else if (d.par && success) { const t = Math.round((d.par - this.time) * 1.5); rows.push(['Bónus de tempo', t]); score += t; }
    if (this.precision && success) { rows.push(['Precisão de estacionamento', this.precision.bonus]); score += this.precision.bonus; }
    score = Math.max(0, Math.round(score));
    if (success && d.exam && score < 600) { success = false; this.failReason = 'Reprovado: demasiadas faltas'; }
    if (d.exam) rows.push([success ? 'Resultado: APROVADO' : 'Resultado: REPROVADO', 0]);
    if (this.def.pullups !== undefined) rows.push([`Correções (avanços): ${this.pullups}`, 0]);
    if (this.def.goals !== undefined) rows.push([`Saídas para ver: ${this.goals}`, 0]);
    let stars = 0;
    if (success) stars = score >= 1050 ? 3 : score >= 800 ? 2 : 1;
    this.result = { success, score, stars, rows, time: this.time, reason: this.failReason };
    this.game.onMissionEnd(this.result);
  }
  dispose() {
    this.game.scene.remove(this.group);
    // obstacle models share cached geometry/materials with the rest of the game: leave them alone
    const keep = new Set(); this.group.traverse(o => { if (o.userData.keep) o.traverse(c => keep.add(c)); });
    this.group.traverse(o => { if (o.geometry && !keep.has(o)) o.geometry.dispose(); });
  }
}
