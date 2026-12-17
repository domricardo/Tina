// Rota Pesada — main game orchestrator
import * as THREE from 'three';
import { buildTextures, setMaxAniso } from './textures.js';
import { World } from './world.js';
import { Traffic } from './traffic.js';
import { TruckPhysics, TrailerState } from './vehicle.js';
import { buildTractor, buildTrailer, updateTractorVisual, updateTrailerVisual, drawGauges, sharedMaterials } from './truckModel.js';
import { CameraRig, CAM_NAMES } from './camera.js';
import { Mirrors } from './mirrors.js';
import { Controls } from './controls.js';
import { HUD } from './hud.js';
import { AudioSys } from './audio.js';
import { MISSIONS, MissionRun, Cones, levelFromXp } from './missions.js';
import { UI, FREE_LOCS } from './ui.js';
import { loadSave, writeSave } from './save.js';
import { TRUCKS, TRAILERS, QUALITY } from './data.js';
import { clamp } from './util.js';
import { CurbChecker, ReverseGuide, Recorder, drawReplay } from './dynamics.js';

const $ = (s) => document.querySelector(s);
const tick = () => new Promise(r => setTimeout(r, 0));
const STEP = 1 / 120;

class Game {
  async init() {
    // bundled fonts (offline): make sure canvas text uses them from the first frame
    if (document.fonts && document.fonts.load) {
      const f = ["800 20px 'Barlow Condensed'", "700 20px 'Barlow Condensed'", "600 20px 'Barlow Condensed'", '600 20px Inter'].map(x => document.fonts.load(x).catch(() => null));
      await Promise.race([Promise.all(f), new Promise(r => setTimeout(r, 1500))]);
    }
    this.save = loadSave();
    const S = this.settings = this.save.settings;
    const q = QUALITY[S.quality] || QUALITY.high;
    const progress = async (p, t) => { $('.loadbar i').style.width = (p * 100) + '%'; $('.loadtxt').textContent = t; await tick(); };
    await progress(0.05, 'A iniciar o motor gráfico…');
    const canvas = $('#gl');
    const r = this.renderer = new THREE.WebGLRenderer({ canvas, antialias: q.aa, powerPreference: 'high-performance', stencil: false });
    r.setPixelRatio(Math.min(window.devicePixelRatio || 1, q.pixelRatio));
    r.setSize(window.innerWidth, window.innerHeight, false);
    r.toneMapping = THREE.ACESFilmicToneMapping;
    r.toneMappingExposure = 1.0;
    r.outputColorSpace = THREE.SRGBColorSpace;
    r.shadowMap.enabled = true;
    r.shadowMap.type = S.quality === 'ultra' ? THREE.PCFSoftShadowMap : THREE.PCFShadowMap;
    r.shadowMap.autoUpdate = false;
    setMaxAniso(Math.min(8, r.capabilities.getMaxAnisotropy()));
    this.scene = new THREE.Scene();
    this.camera = new THREE.PerspectiveCamera(60, window.innerWidth / window.innerHeight, 0.15, q.drawDist);
    await progress(0.15, 'A gerar texturas…');
    buildTextures();
    await progress(0.3, 'A construir estradas e cidade…');
    this.world = new World(r, this.scene);
    this.world.build(q, S.timeOfDay);
    this.world.setShadowQuality(q.shadows);
    this.scene.fog.far = q.drawDist * 0.97; this.scene.fog.near = q.drawDist * 0.22;
    await progress(0.7, 'A preparar o tráfego…');
    this.traffic = new Traffic(this.scene);
    this.cones = new Cones(this.scene);
    this.curbs = new CurbChecker(this.world);
    this.guide = new ReverseGuide(this.scene);
    this.rec = new Recorder();
    this.mirrors = new Mirrors(r);
    this.mirrors.setResolution(q.mirrorRes);
    this.rig = new CameraRig(this.camera);
    this.audio = new AudioSys();
    this.audio.setVolumes({ master: S.volMaster, engine: S.volEngine, ambient: S.volAmbient });
    this.controls = new Controls($('#controls'), S);
    if (this.save.layout) this.controls.setLayout(this.save.layout);
    this.controls.mirrorHit = (x, y) => (this.state === 'playing' && this.settings.hudMirrors) ? this.mirrors.hit(x, y) : null;
    this.controls.onMirrorDrag = (side, dx, dy) => this.mirrors.drag(side, dx, dy);
    this.controls.onMirrorDragEnd = () => { this.settings.mirrorAdj = JSON.parse(JSON.stringify(this.mirrors.adj)); writeSave(this.save); };
    this.mirrors.setAdjust(S.mirrorAdj);
    this.mirrors.follow = !!S.mirrorFollow;
    this.hud = new HUD(this);
    this.hud.buildMap(this.world);
    this.ui = new UI(this);
    this.buildStudio();
    await progress(0.85, 'A preparar o camião…');
    this.state = 'menu';
    this.time = 0; this.acc = 0; this.dynScale = 1; this.ft = 16; this.slowT = 0; this.fastT = 0;
    this.buf = [];
    this.setupRig(this.currentSpec(), this.currentCustom(), 'curtain', 10000, FREE_LOCS[0].spawn);
    this.applyTraffic();
    this.onResize();
    window.addEventListener('resize', () => this.onResize());
    document.addEventListener('visibilitychange', () => { if (document.hidden) { if (this.state === 'playing') this.pause(); this.audio.mute(true); } else if (this.state !== 'playing') this.audio.mute(false); });
    window.onAndroidBack = () => this.back();
    window.onAndroidPause = () => { if (this.state === 'playing') this.pause(); this.audio.mute(true); };
    window.onAndroidResume = () => { if (this.state !== 'paused') this.audio.mute(false); };
    // warm-up compile
    this.renderer.compile(this.scene, this.camera);
    await progress(1, 'Pronto!');
    $('#loading').classList.remove('show');
    this.ui.show('menu');
    this.last = performance.now();
    this.renderer.setAnimationLoop(() => this.frame());
  }

  currentSpec() { return TRUCKS.find(t => t.id === this.save.selected) || TRUCKS[0]; }
  currentCustom() { const t = this.currentSpec(); return this.save.custom[t.id] || { color: t.color, accessories: [] }; }

  // ---------------------------------------------------------------- rig
  setupRig(spec, custom, trailerType, cargo, spawn, detached) {
    if (this.tm) { this.scene.remove(this.tm.group); this.disposeObj(this.tm.group); }
    if (this.trm) { this.scene.remove(this.trm.group); this.disposeObj(this.trm.group); }
    this.tm = null; this.trm = null;
    const p = this.phys = new TruckPhysics(spec);
    p.setAuto(this.settings.transmission === 'auto');
    p.reset(spawn.x, spawn.z, spawn.h);
    p.parking = true;
    p.realistic = this.settings.sim === 'real';
    p.creep = true;
    p.clutchManual = !!this.settings.clutch;
    p.heightAt = (x, z) => this.world.heightAt(x, z);
    if (p.auto) { p.driveMode = 'D'; p.gear = p.startGear(); }
    this.custom = custom;
    this.tm = buildTractor(spec, custom, { mirrorTex: this.mirrors.textures });
    this.scene.add(this.tm.group);
    this.dynStatic = [];
    if (trailerType && trailerType !== 'none') {
      const tr = new TrailerState(TRAILERS[trailerType], cargo);
      this.trm = buildTrailer(trailerType, { accent: custom.color || spec.color });
      this.scene.add(this.trm.group);
      if (detached) { tr.setPose(detached.kx, detached.kz, detached.h); p.trailer = tr; tr.attached = false; tr.lines = false; tr.legsUp = false; tr.legsT = 0; tr.legsTarget = 0; this.dynStatic = tr.staticColliders(); }
      else p.attachTrailer(tr, true);
      if (p.auto) { p.gear = p.startGear(); }
    }
    p.configureSRT();
    if (p.realistic) {
      // real start-up: engine off, neutral, air pressure still building
      p.engineOn = false; p.rpm = 0; p.air = 6.8; p.gear = 0; p.driveMode = 'N';
    }
    this.tm.group.rotation.order = 'YXZ';
    if (this.trm) this.trm.group.rotation.order = 'YXZ';
    this.syncVisual(0);
  }
  disposeObj(o) {
    o.traverse(c => {
      if (c.geometry && !c.geometry.userData.shared) c.geometry.dispose();
    });
  }
  syncVisual(dt) {
    const p = this.phys, tm = this.tm, W = this.world;
    const sh = Math.sin(p.h), ch = Math.cos(p.h);
    const hR = W.heightAt(p.x, p.z), hF = W.heightAt(p.x + sh * p.L, p.z + ch * p.L);
    let px = p.x, py = hR, pz = p.z, rz = 0;
    if (p.rollVis > 0) {
      const side = p.rollSide || 1, rv = p.rollVis, ox = side * 1.25 * (Math.cos(rv) - 1);
      px += ch * ox; pz -= sh * ox; py += 1.25 * Math.sin(rv); rz = side * rv;
    }
    p.y = hR;
    tm.group.position.set(px, py, pz);
    tm.group.rotation.set(-Math.atan((hF - hR) / p.L), p.h, rz);
    p.wheelVis = (p.steer / p.maxSteer) * this.controls.wheelLock();
    updateTractorVisual(tm, p, this.time);
    if (this.trm && p.trailer) {
      const t = p.trailer;
      const hA = W.heightAt(t.ax, t.az), hK = t.attached ? hR + (hF - hR) * (p.hitch / p.L) : W.heightAt(t.kx, t.kz);
      let tx = t.ax, ty = hA, tz = t.az, trz = 0;
      if (p.rollVis > 0 && t.attached) {
        const side = p.rollSide || 1, rv = p.rollVis * 0.95, ox = side * 1.27 * (Math.cos(rv) - 1);
        tx += Math.cos(t.h) * ox; tz -= Math.sin(t.h) * ox; ty += 1.27 * Math.sin(rv); trz = side * rv;
      }
      this.trm.group.position.set(tx, ty, tz);
      this.trm.group.rotation.set(-Math.atan((hK - hA) / t.Lt), t.h, trz);
      updateTrailerVisual(this.trm, t, p, this.time);
    }
  }

  // ---------------------------------------------------------------- start modes
  startFree(sel) {
    this.lastFree = { ...sel };
    this.lastMissionDef = null;
    const loc = FREE_LOCS.find(l => l.id === sel.loc) || FREE_LOCS[0];
    this.setupRig(this.currentSpec(), this.currentCustom(), sel.trailer, this.ui.cargoKg(sel.cargo), loc.spawn);
    this.mission = null;
    this.free = { time: 0, dist: 0, earn: 0, xp: 0, kmMark: 0, fines: 0 };
    this.cones.clear();
    this.beginPlay('Modo Livre');
  }
  startMission(def) {
    this.lastMissionDef = def; this.lastFree = null;
    this.setupRig(this.currentSpec(), this.currentCustom(), def.trailer, def.cargo, def.spawn, def.detached);
    if (this.mission) this.mission.dispose();
    this.free = null;
    this.mission = new MissionRun(def, this);
    this.cones.set(def.cones || []);
    this.beginPlay(def.title);
  }
  beginPlay(title) {
    this.controls.resetSteering();
    this.audio.init();
    this.audio.mute(false);
    this.ui.show(null, false);
    this.ui.stack = [];
    $('#hud').classList.remove('hidden');
    $('#controls').classList.remove('hidden');
    this.hud.setMission(title);
    this.hud.resize();
    this.camAllowed = (this.mission && this.mission.def.exam && this.settings.examCockpit !== false) ? ['cockpit'] : null;
    this.rig.setMode(this.camAllowed || this.settings.camera === 'cockpit' ? 'cockpit' : 'chase');
    this.goalView = false;
    this.rulesState = null;
    this.controls.showGoal(!!(this.free || (this.mission && this.mission.def.goals !== undefined)));
    this.controls.showEngine(this.phys.realistic);
    const noMap = !!(this.mission && this.mission.def.exam && !this.mission.def.road && this.settings.examCockpit !== false);
    $('#minimap').style.display = noMap ? 'none' : ''; $('#nav').style.visibility = noMap ? 'hidden' : '';
    this.traffic.clearAround(this.phys.x, this.phys.z, 80);
    this.applyTraffic();
    this.traffic.clearAround(this.phys.x, this.phys.z, 80);
    this.state = 'playing';
    this.acc = 0;
    this.redPrev = null; this.speedT = 0; this.speedNext = 0; this.jackT = 0;
    this.blinkSteerPeak = 0;
    this.rec = new Recorder();
    this.curbs = new CurbChecker(this.world);
    this.controls.showCouple(null);
    const d = this.mission && this.mission.def;
    this.hud.banner(d ? (d.exam ? 'PROVA C+E • ' : '') + d.cat.toUpperCase() : 'MODO LIVRE', title,
      this.phys.realistic ? 'Liga o motor (CHAVE), mete D e solta o travão (P)' : (d ? 'Solta o travão de estacionamento (P) para começar' : 'Bom trabalho na estrada!'));
    this.showCamName(true);
  }
  restart() {
    $('#pause').classList.remove('show');
    if (this.lastMissionDef) this.startMission(this.lastMissionDef);
    else if (this.lastFree) { this.finishFreeSession(true); this.startFree(this.lastFree); }
  }
  pause() {
    if (this.state !== 'playing') return;
    this.state = 'paused';
    const info = this.mission ? `${this.mission.def.title}<br>Tempo ${Math.floor(this.mission.time)} s • Pontuação ${Math.round(this.mission.score)}` : `Modo livre • ${(this.free.dist / 1000).toFixed(1)} km • ganhos +${Math.round(this.free.earn)} €`;
    $('#pause-info').innerHTML = info;
    $('#pause').classList.add('show');
    this.audio.mute(true);
  }
  resume() {
    $('#pause').classList.remove('show');
    this.ui.show(null, false);
    $('#controls').classList.remove('hidden');
    this.state = 'playing';
    this.last = performance.now();
    this.audio.mute(false);
  }
  finishFreeSession(silent) {
    const f = this.free; if (!f) return;
    const net = Math.round(Math.max(0, f.earn));
    this.save.credits = Math.max(0, this.save.credits + net);
    this.save.xp += Math.round(f.xp);
    this.save.stats.km += f.dist / 1000;
    writeSave(this.save);
    if (!silent) this.toastMenu(`Sessão: ${(f.dist / 1000).toFixed(1)} km • ${net >= 0 ? '+' : ''}${net} € • +${Math.round(f.xp)} XP`);
    this.free = null;
  }
  quitToMenu(screen = 'menu') {
    if (this.beacon) this.beacon.visible = false;
    $('#pause').classList.remove('show');
    $('#results').classList.remove('show');
    if (this.free) this.finishFreeSession();
    if (this.mission) { this.save.stats.km += this.phys.odometer / 1000; this.mission.dispose(); this.mission = null; writeSave(this.save); }
    this.cones.clear();
    $('#hud').classList.add('hidden');
    $('#controls').classList.add('hidden');
    this.state = 'menu';
    this.setupRig(this.currentSpec(), this.currentCustom(), 'curtain', 10000, FREE_LOCS[0].spawn);
    this.ui.stack = ['menu'];
    if (screen !== 'menu') this.ui.show(screen); else this.ui.show('menu', false);
  }
  back() {
    if (this.state === 'playing') return this.pause();
    if (this.state === 'paused') return this.resume();
    if (this.state === 'results') return this.quitToMenu();
    if (!$('#editor').classList.contains('hidden')) return this.ui.stopEditor(false);
    if (this.ui.back() === false && window.AndroidBridge) window.AndroidBridge.exit();
  }
  onMissionEnd(res) {
    const def = this.mission.def, s = this.save;
    if (res.success) {
      const f = [0, 0.6, 0.8, 1][res.stars];
      res.credits = Math.round(def.reward.cr * f);
      res.xp = Math.round(def.reward.xp * f);
      const before = levelFromXp(s.xp);
      s.credits += res.credits; s.xp += res.xp;
      const after = levelFromXp(s.xp);
      if (after > before) res.levelUp = after;
      const rec = s.missions[def.id] || {};
      rec.stars = Math.max(rec.stars || 0, res.stars);
      rec.best = Math.max(rec.best || 0, res.score);
      s.missions[def.id] = rec;
      s.stats.missions++;
      this.audio.success();
    } else this.audio.fail();
    writeSave(s);
    this.hud.banner(res.success ? '★'.repeat(res.stars) + '☆'.repeat(3 - res.stars) : 'DESAFIO', res.success ? (res.stars === 3 ? 'PERFEITO!' : 'CONCLUÍDO!') : 'FALHADO', res.success ? res.score + ' pontos' : res.reason, res.success ? 'win' : 'lose');
    if (res.success) this.hud.flash('good'); else this.hud.flash('hit');
    this.beacon.visible = false;
    this.state = 'ending';
    this.phys.parking = true;
    setTimeout(() => {
      if (this.state !== 'ending') return;
      this.state = 'results';
      $('#controls').classList.add('hidden');
      this.guide.update(this.phys, false);
      this.ui.showResults(res, def, this.replayData(def));
    }, res.success ? 1400 : 900);
  }
  // everything the top-down replay needs
  replayData(def) {
    const p = this.phys, tr = this.rec.track;
    let cx = p.x, cz = p.z;
    if (tr.length) { let a = 1e9, b = -1e9, c = 1e9, d = -1e9; for (const s of tr) { a = Math.min(a, s[0]); b = Math.max(b, s[0]); c = Math.min(c, s[1]); d = Math.max(d, s[1]); } cx = (a + b) / 2; cz = (c + d) / 2; }
    const near = []; this.world.grid.query(cx, cz, 140, near);
    const t = p.trailer;
    return {
      track: tr, marks: this.rec.marks, zone: def.park || null,
      cones: this.cones.list.map(c => [c.x, c.z]), obstacles: this.mission ? this.mission.colliders.filter(o => o.type !== 'circle') : [],
      colliders: near.slice(0, 400),
      dims: { L: p.L, fo: p.fo, ro: p.ro, tFront: t ? t.Lt + t.front : 9.5, tBack: t ? t.length - t.front - t.Lt : 4.1 },
      drawReplay,
    };
  }
  toastMenu(msg) {
    // menu-level toast (re-uses HUD toasts container, shown even when HUD hidden)
    const t = document.createElement('div'); t.className = 'toast good'; t.textContent = msg;
    t.style.cssText = 'position:fixed;left:50%;bottom:8vh;transform:translateX(-50%);z-index:60';
    document.body.appendChild(t);
    setTimeout(() => t.classList.add('out'), 2600); setTimeout(() => t.remove(), 3200);
  }
  // tall light column over the current target, visible from far away; fades out when close
  buildBeacon() {
    const g = new THREE.Group();
    const mat = new THREE.ShaderMaterial({
      uniforms: { col: { value: new THREE.Color(0x35d0ff) }, a: { value: 1 }, t: { value: 0 } },
      vertexShader: 'varying vec2 vUv; void main(){ vUv = uv; gl_Position = projectionMatrix * modelViewMatrix * vec4(position,1.0); }',
      fragmentShader: 'uniform vec3 col; uniform float a; uniform float t; varying vec2 vUv; void main(){ float f = pow(1.0 - vUv.y, 1.6); float edge = 1.0 - abs(vUv.x * 2.0 - 1.0); float band = 0.75 + 0.25 * sin(vUv.y * 40.0 - t * 4.0); gl_FragColor = vec4(col * (1.0 + f), f * a * band * (0.35 + 0.65 * edge)); }',
      transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, side: THREE.DoubleSide, fog: false,
    });
    const col = new THREE.Mesh(new THREE.CylinderGeometry(1.6, 1.6, 60, 20, 1, true), mat);
    col.position.y = 30; g.add(col);
    const chev = new THREE.Mesh(new THREE.ConeGeometry(1.4, 2.4, 4), new THREE.MeshBasicMaterial({ color: 0x35d0ff, transparent: true, fog: false }));
    chev.rotation.x = Math.PI; g.add(chev);
    g.userData = { mat, chev };
    g.visible = false; g.renderOrder = 4;
    this.scene.add(g);
    return g;
  }
  updateBeacon(dt) {
    const b = this.beacon || (this.beacon = this.buildBeacon());
    const run = this.mission, tgt = run && run.state === 'running' ? run.target : null;
    const exam = run && run.def.exam && !run.def.road;
    if (!tgt || exam) { b.visible = false; return; }
    const p = this.phys, dist = Math.hypot(tgt.x - p.x, tgt.z - p.z);
    // fade near the truck and near the camera (never draw it across the screen when the camera passes by)
    const cd = Math.hypot(tgt.x - this.camera.position.x, tgt.z - this.camera.position.z);
    const a = clamp((dist - 22) / 30, 0, 1) * clamp((cd - 8) / 14, 0, 1);
    b.visible = a > 0.01;
    if (!b.visible) return;
    const u = b.userData, park = tgt.label === 'Destino';
    u.mat.uniforms.col.value.setHex(park ? 0x34c759 : 0x35d0ff); u.chev.material.color.setHex(park ? 0x34c759 : 0x35d0ff);
    u.mat.uniforms.a.value = a; u.mat.uniforms.t.value += dt; u.chev.material.opacity = a;
    b.position.set(tgt.x, this.world.heightAt ? this.world.heightAt(tgt.x, tgt.z) : 0, tgt.z);
    u.chev.position.y = 14 + Math.sin(this.time * 2.5) * 1.2; u.chev.rotation.y += dt * 1.5;
  }
  // mirrors stay full size in the cab; outside views get compact mirrors so the scene has room
  mirrorScale() { return !this.rig || this.rig.mode === 'cockpit' || this.rig.mode === 'goal' ? 1 : 0.7; }
  showCamName(silent) {
    if (this._mScale !== this.mirrorScale()) { this._mScale = this.mirrorScale(); this.onResize(); }
    if (silent) return;
    const el = $('#camname'); el.textContent = CAM_NAMES[this.rig.mode]; el.classList.add('show');
    clearTimeout(this._camT); this._camT = setTimeout(() => el.classList.remove('show'), 900);
  }

  // ---------------------------------------------------------------- settings application
  applyGraphics() {
    const q = QUALITY[this.settings.quality];
    this.dynScale = 1;
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, q.pixelRatio));
    this.world.setShadowQuality(q.shadows);
    this.mirrors.setResolution(q.mirrorRes);
    this.camera.far = q.drawDist; this.camera.updateProjectionMatrix();
    this.scene.fog.far = q.drawDist * 0.97; this.scene.fog.near = q.drawDist * 0.22;
    this.onResize();
  }
  applyTimeOfDay() {
    const w = this.world;
    this.scene.remove(w.sun, w.sun.target, w.hemi);
    w.sun.dispose && w.sun.dispose();
    w.skyCube.dispose(); w.envMap.dispose();
    w.buildSky(this.settings.timeOfDay);
    w.setShadowQuality(QUALITY[this.settings.quality].shadows);
    this.applyGraphics();
    this.studio.scene.environment = this.scene.environment;
  }
  applyTraffic() {
    const n = { off: 0, low: 6, normal: 16 }[this.settings.traffic] ?? 12;
    if (n !== this.traffic.cars.length) this.traffic.setDensity(n);
  }
  onResize() {
    const W = window.innerWidth, H = window.innerHeight;
    this.renderer.setSize(W, H, false);
    this.camera.aspect = W / H; this.camera.updateProjectionMatrix();
    this.mirrors.layout(W, H, this.mirrorScale());
    if (this.studio) { this.studio.cam.aspect = W / H; this.studio.cam.updateProjectionMatrix(); }
    this.hud && this.hud.resize();
  }

  // ---------------------------------------------------------------- garage studio
  buildStudio() {
    const sc = new THREE.Scene();
    sc.background = new THREE.Color(0x0d0f12);
    sc.environment = this.scene.environment;
    sc.environmentIntensity = 0.6;
    const floor = new THREE.Mesh(new THREE.CircleGeometry(16, 64), new THREE.MeshStandardMaterial({ color: 0x1c2026, roughness: 0.72, metalness: 0.1 }));
    floor.rotation.x = -Math.PI / 2; floor.receiveShadow = true; sc.add(floor);
    const ring = new THREE.Mesh(new THREE.RingGeometry(7.6, 7.8, 96), new THREE.MeshBasicMaterial({ color: 0xff7a1a }));
    ring.rotation.x = -Math.PI / 2; ring.position.y = 0.01; sc.add(ring);
    const wall = new THREE.Mesh(new THREE.CylinderGeometry(30, 30, 18, 64, 1, true), new THREE.MeshStandardMaterial({ color: 0x15181d, roughness: 0.9, side: THREE.BackSide }));
    wall.position.y = 9; sc.add(wall);
    for (let i = 0; i < 12; i++) {
      const a = i / 12 * Math.PI * 2;
      const strip = new THREE.Mesh(new THREE.BoxGeometry(0.3, 10, 0.1), new THREE.MeshBasicMaterial({ color: 0x2a2f37 }));
      strip.position.set(Math.cos(a) * 29.5, 6, Math.sin(a) * 29.5); strip.lookAt(0, 6, 0); sc.add(strip);
      const lamp = new THREE.Mesh(new THREE.BoxGeometry(4, 0.15, 0.6), new THREE.MeshBasicMaterial({ color: 0xfff3e0 }));
      lamp.position.set(Math.cos(a) * 14, 12, Math.sin(a) * 14); lamp.lookAt(0, 12, 0); sc.add(lamp);
    }
    const key = new THREE.SpotLight(0xffffff, 700, 60, 0.6, 0.8, 1.6);
    key.position.set(8, 14, 10); key.castShadow = true; key.shadow.mapSize.set(1024, 1024); sc.add(key);
    const rim = new THREE.SpotLight(0xffb070, 500, 60, 0.7, 0.6, 1.6); rim.position.set(-10, 8, -10); sc.add(rim);
    sc.add(new THREE.HemisphereLight(0xcfd8e6, 0x202020, 0.6));
    const cam = new THREE.PerspectiveCamera(42, window.innerWidth / window.innerHeight, 0.1, 200);
    this.studio = { scene: sc, cam, model: null, id: null, t: 0.6 };
  }
  showGarageTruck(id, force) {
    const st = this.studio;
    if (st.id === id && !force && st.model) return;
    if (st.model) { st.scene.remove(st.model.group); this.disposeObj(st.model.group); }
    const spec = TRUCKS.find(t => t.id === id);
    const cu = this.save.custom[id] || { color: spec.color, accessories: [] };
    st.model = buildTractor(spec, cu, {});
    st.model.group.position.set(0, 0, -spec.wheelbase / 2 - 0.3);
    const holder = new THREE.Group(); holder.add(st.model.group);
    st.model.holder = holder;
    st.scene.add(holder);
    st.model.group = holder;
    st.id = id; st.spec = spec;
  }
  onScreen(id) {
    this.screen = id;
    if (id === 'garage') this.showGarageTruck(this.ui.gSel || this.save.selected);
    if (id === 'menu' && this.state === 'menu') {
      const spec = this.currentSpec();
      if (this.phys.spec.id !== spec.id || JSON.stringify(this.custom) !== JSON.stringify(this.currentCustom())) this.setupRig(spec, this.currentCustom(), 'curtain', 10000, FREE_LOCS[0].spawn);
    }
  }

  // ---------------------------------------------------------------- per-frame
  frame() {
    const now = performance.now();
    let dt = (now - this.last) / 1000; this.last = now;
    dt = Math.min(dt, 0.05);
    this.time += dt;
    // dynamic resolution
    this.ft = this.ft * 0.95 + dt * 1000 * 0.05;
    if (this.settings.dynamicRes && this.state === 'playing') {
      if (this.ft > 21) { this.slowT += dt; this.fastT = 0; } else if (this.ft < 15) { this.fastT += dt; this.slowT = 0; } else { this.slowT = this.fastT = 0; }
      if (this.slowT > 1.5 && this.dynScale > 0.6) { this.dynScale = Math.max(0.6, this.dynScale - 0.1); this.applyPixelRatio(); this.slowT = 0; }
      if (this.fastT > 5 && this.dynScale < 1) { this.dynScale = Math.min(1, this.dynScale + 0.1); this.applyPixelRatio(); this.fastT = 0; }
    }
    if (this.settings.showFps) $('#fps').textContent = Math.round(1000 / this.ft) + ' fps • ' + (this.stats ? this.stats.calls + ' dc • ' + Math.round(this.stats.tris / 1000) + 'k tri' : '');
    else if ($('#fps').textContent) $('#fps').textContent = '';

    this.world.updateTrafficLights(this.time);
    if (this.state === 'playing' || this.state === 'ending') this.updatePlay(dt);
    else if (this.state === 'menu' || this.state === 'paused' || this.state === 'results') {
      if (this.state === 'menu') {
        this.traffic.update(dt, null);
        if (this.screen !== 'garage') {
          const p = this.phys;
          const cx = p.trailer ? (p.x + p.trailer.ax) / 2 : p.x, cz = p.trailer ? (p.z + p.trailer.az) / 2 : p.z;
          this.rig.orbit(dt, new THREE.Vector3(cx, 2.5, cz), 21, 4.5, 0.08);
        }
        this.audio.update(dt, { rpm: 650, throttle: 0, running: false, speed: 0, skid: 0 });
      }
    }
    this.render(dt);
  }
  applyPixelRatio() {
    const q = QUALITY[this.settings.quality];
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, q.pixelRatio) * this.dynScale);
    this.renderer.setSize(window.innerWidth, window.innerHeight, false);
  }

  updatePlay(dt) {
    const p = this.phys, c = this.controls, S = this.settings;
    const ending = this.state === 'ending';
    const inp = c.update(dt, p.v);
    const e = c.consume();
    if (!ending) this.handleEdges(e);
    const t = p.trailer;
    // hints (start-up procedure first)
    let hint = null;
    if (this.goalView) hint = 'Vista exterior (sair e ver) — toca em VER para voltar à cabine';
    else if (!p.engineOn && p.cranking <= 0) hint = p.stalled ? 'O motor foi abaixo! Embraiagem em baixo e liga o motor (CHAVE)' : 'Liga o motor (botão CHAVE)';
    else if (p.realistic && p.parking && p.air < 5.2) hint = `A encher o ar: ${p.air.toFixed(1)} bar (mín. 5,2 para soltar o travão)`;
    else if (p.trailerLocked && inp.throttle > 0.2) hint = 'Reboque travado: liga as linhas de ar do reboque';
    else if (t && t.attached && t.legsT < 0.95 && inp.throttle > 0.2) hint = 'Sobe os apoios do reboque antes de andar!';
    else if (p.parking && inp.throttle > 0.1) hint = 'Solta o travão de estacionamento (P)';
    else if (p.gear === 0 && inp.throttle > 0.1) hint = p.auto ? 'Ponto morto (N): seta ▲ = D (frente), seta ▼ = R (trás)' : (p.clutchManual ? 'Carrega na embraiagem e engrena uma mudança' : 'Engrena uma mudança (seta para cima)');
    else if (p.canCouple()) hint = 'Alinhado! Toca em ENGATAR';
    if (ending) hint = null;
    this.hud.hint(hint);
    this.controls.showCouple(this.coupleMode());
    // blinker auto-cancel
    if (p.blinker !== 0) {
      const sgn = p.blinker; // -1 left, +1 right ; steer input: right positive
      const st = inp.steer * sgn;
      if (st > 0.35 * (p.realistic ? 0.25 : 1)) this.blinkSteerPeak = 1;
      if (this.blinkSteerPeak && st < 0.04) { p.blinker = 0; this.blinkSteerPeak = 0; }
    }
    const frozen = ending || this.goalView;
    const pin = { steer: frozen ? 0 : inp.steer, throttle: frozen ? 0 : inp.throttle, brake: ending ? 1 : (this.goalView ? 0 : inp.brake), clutch: inp.clutch, assist: S.steerAssist };
    if (this.goalView) pin.steer = p.steer / -p.maxSteer;
    // offroad
    p.offroad = !this.world.isPaved(p.x + Math.sin(p.h) * p.L * 0.5, p.z + Math.cos(p.h) * p.L * 0.5);
    // physics
    this.acc += dt;
    const dyn = this.traffic.colliders.concat(this.dynStatic, this.mission ? this.mission.colliders : []);
    let n = 0;
    while (this.acc >= STEP && n < 8) {
      const snap = p.snapshot();
      p.step(STEP, pin);
      const hit = p.testCollisions(this.world.grid, dyn, this.buf);
      if (hit) { p.restore(snap); p.applyHit(hit, this.time); }
      this.acc -= STEP; n++;
    }
    if (n >= 8) this.acc = 0;
    // events
    for (const ev of p.events) this.onPhysEvent(ev);
    p.events.length = 0;
    // cones
    if (this.cones.list.length) {
      const vel = { x: Math.sin(p.h) * p.v, z: Math.cos(p.h) * p.v };
      const hits = this.cones.update(dt, [p.tractorOBB({}), p.trailer && p.trailer.attached ? p.trailer.obb({}) : null], vel);
      for (let i = 0; i < hits; i++) { this.audio.cone(); this.penalize('cone', 40, 'Cone derrubado', 20); this.rec.mark('cone', p.x, p.z); }
    }
    // kerbs: wheels climbing a sidewalk or the roundabout island
    if (!ending) for (const k of this.curbs.update(dt, p)) {
      const who = k.group === 't' ? 'rodas do reboque' : k.group === 'f' ? 'rodas da frente' : 'rodas do trator';
      this.audio.bump(); if (navigator.vibrate) navigator.vibrate(60);
      this.penalize('curb', 50, `Subiu o passeio (${who})`, 0);
      this.rec.mark('curb', k.x, k.z);
    }
    this.rec.update(dt, p);
    this.updateBeacon(dt);
    // reverse guide lines (training aid, never in exams)
    {
      const exam = this.mission && this.mission.def.exam;
      const rev = p.gear < 0 || p.driveMode === 'R' || p.v < -0.05;
      this.guide.update(p, this.settings.guide !== false && !exam && rev && !ending && !this.goalView, this.world.heightAt ? (x, z) => this.world.heightAt(x, z) : null);
    }
    // traffic, obstacles = points along the rig
    const obs = [{ x: p.x + Math.sin(p.h) * (p.L + 1), z: p.z + Math.cos(p.h) * (p.L + 1), r: 1.4, v: Math.max(0, p.v) }, { x: p.x, z: p.z, r: 1.4, v: Math.max(0, p.v) }];
    if (p.trailer) { const tt = p.trailer; for (const k of [2, 6, 10]) obs.push({ x: tt.kx - Math.sin(tt.h) * k, z: tt.kz - Math.cos(tt.h) * k, r: 1.4, v: tt.attached ? Math.max(0, p.v) : 0 }); }
    this.traffic.update(dt, obs);
    // traffic rules
    if (!ending && (!this.mission || this.mission.def.rules)) this.checkRules(dt);
    if (!ending && p.realistic) this.checkDriving(dt);
    // mission / free progress
    if (this.mission && !ending) this.mission.update(dt, p);
    if (this.free) {
      const f = this.free; f.time += dt;
      f.dist += Math.abs(p.v) * dt;
      if (f.dist - f.kmMark >= 1000) { f.kmMark += 1000; f.earn += 150; f.xp += 40; this.hud.toast('+150 € • +40 XP (1 km)', 'good'); }
    }
    // visuals
    this.syncVisual(dt);
    const cockpit = this.rig.mode === 'cockpit';
    this.tm.interior.visible = cockpit;
    if (this.tm.shell) this.tm.shell.visible = !cockpit;
    if (cockpit && Math.floor(this.time * 15) !== this._gaugeF) {
      this._gaugeF = Math.floor(this.time * 15);
      drawGauges(this.tm.gaugeCtx, { speed: p.speedKmh, rpm: p.rpm, gear: p.gearLabel, auto: p.auto, parking: p.parking, lights: p.lights, retarder: p.retarder, blinkL: (p.blinker === -1 || p.hazard) && Math.floor(this.time * 2.6) % 2 === 0, blinkR: (p.blinker === 1 || p.hazard) && Math.floor(this.time * 2.6) % 2 === 0, damage: p.damage, air: p.air, engineOn: p.engineOn });
      this.tm.gaugeTex.needsUpdate = true;
    }
    this.rig.update(dt, p, this.tm, { look: this.controls.look });
    this.world.updateSun(this.camera.position.distanceTo(this.tm.group.position) > 60 ? this.camera.position : this.tm.group.position);
    this.controls.setIndicators(p);
    this.hud.update(dt, this);
    this.audio.cabin = cockpit;
    const blinkOn = Math.floor(this.time * 2.6) % 2 === 0;
    const warn = (p.realistic && p.engineOn && p.lowAir);
    this.audio.update(dt, { rpm: p.rpm, throttle: p.engineOn ? p.throttle : 0, running: p.engineOn || p.cranking > 0, speed: Math.abs(p.v), skid: p.skid + (p.trailerLocked && Math.abs(p.v) > 0.5 ? 0.6 : 0), horn: inp.horn, airhorn: (this.custom.accessories || []).includes('airhorn'), reverse: p.gear < 0 && p.engineOn, blink: blinkOn, blinkActive: p.blinker !== 0 || p.hazard, offroad: p.offroad, buzzer: warn });
  }
  // contextual trailer procedure button
  coupleMode() {
    const p = this.phys, t = p.trailer;
    if (p.canCouple()) return 'couple';
    if (!t || !t.attached || Math.abs(p.v) > 0.3) return null;
    // uncoupling is allowed in free mode and in the drop phase of a "leave the trailer" mission
    const canDrop = !this.mission || !!this.mission.dropPhase;
    if (!p.realistic) return p.parking && canDrop ? 'decouple' : null;
    if (t.legsT !== t.legsTarget) return 'legsBusy';
    if (t.flow === 'decoupling') return t.legsT > 0 ? 'legsDown' : (t.lines ? 'linesOff' : 'decouple');
    if (!t.lines) return 'lines';
    if (t.legsT < 1) return 'legsUp';
    return p.parking && canDrop ? 'legsDown' : null;
  }
  handleEdges(e) {
    const p = this.phys;
    if (e.shiftUp) p.shift(1);
    if (e.shiftDown) p.shift(-1);
    if (e.park) {
      const r = p.setParking(!p.parking);
      if (r === 'air') { this.hud.toast(`Pressão de ar insuficiente (${p.air.toFixed(1)} bar). Espera com o motor ligado.`, 'bad'); this.audio.penalty(); }
      else this.audio.parkBrake(p.parking);
    }
    if (e.engine && p.realistic) {
      if (p.engineOn) { if (Math.abs(p.v) < 0.5) { p.stopEngine(); this.hud.toast('Motor desligado'); } }
      else { const r = p.startEngine(); if (r === 'gear') this.hud.toast(p.clutchManual && !p.auto ? 'Põe em ponto morto ou carrega a fundo na embraiagem' : 'Põe a caixa em ponto morto (N) para ligar o motor', 'bad'); }
    }
    if (e.goal) this.toggleGoal();
    if (e.cam) {
      if (this.goalView) this.toggleGoal();
      else if (this.camAllowed) { this.rig.setMode('cockpit'); this.hud.toast('Exame: só vista de cabine e retrovisores (podes usar VER)'); }
      else { this.rig.next(); this.showCamName(); }
    }
    if (e.lights) p.lights = !p.lights;
    if (e.blinkL) { p.blinker = p.blinker === -1 ? 0 : -1; this.blinkSteerPeak = 0; }
    if (e.blinkR) { p.blinker = p.blinker === 1 ? 0 : 1; this.blinkSteerPeak = 0; }
    if (e.hazard) p.hazard = !p.hazard;
    if (e.retarder) { p.retarder = (p.retarder + 1) % 4; this.audio.click(); }
    if (e.mode) { p.setAuto(!p.auto); p.clutchManual = !!this.settings.clutch; if (p.auto && p.driveMode === 'D' && p.gear <= 0) p.gear = p.startGear(); this.hud.toast(p.auto ? 'Caixa automática' : 'Caixa manual'); this.settings.transmission = p.auto ? 'auto' : 'manual'; writeSave(this.save); this.controls.applyMode(); }
    if (e.mirrors) { this.settings.hudMirrors = !this.settings.hudMirrors; this.hud.resize(); }
    if (e.couple) this.doCoupleStep();
    if (e.pause) this.pause();
  }
  doCoupleStep() {
    const p = this.phys, t = p.trailer, mode = this.coupleMode();
    if (!mode || mode === 'legsBusy') return;
    if (mode === 'couple') { p.couple(); this.dynStatic = []; if (p.realistic) t.flow = 'coupling'; return; }
    if (p.realistic && !p.parking) { this.hud.toast('Aplica o travão de estacionamento (P) antes de sair da cabine', 'bad'); this.audio.penalty(); return; }
    switch (mode) {
      case 'lines': t.lines = true; this.audio.airBrake(0.5); this.hud.toast('Linhas de ar e elétrica ligadas', 'good'); break;
      case 'legsUp': t.legsTarget = 1; this.hud.toast('A subir os apoios…'); break;
      case 'legsDown': t.flow = 'decoupling'; t.legsTarget = 0; this.hud.toast('A baixar os apoios…'); break;
      case 'linesOff': t.lines = false; this.audio.airBrake(0.9); this.hud.toast('Linhas desligadas — o reboque fica travado'); break;
      case 'decouple': if (p.decouple()) { t.flow = null; this.dynStatic = t.staticColliders(); } break;
    }
    if (t.legsTarget === 1 && t.legsT >= 1 && t.lines && t.flow === 'coupling') t.flow = null;
  }
  toggleGoal() {
    const p = this.phys;
    if (this.goalView) { this.goalView = false; this.rig.setMode(this.goalPrevCam || 'cockpit'); this.showCamName(); return; }
    if (Math.abs(p.v) > 0.1) { this.hud.toast('Pára o camião antes de sair para ver', 'bad'); return; }
    if (p.realistic && !p.parking) { this.hud.toast('Aplica o travão de estacionamento (P) antes de sair da cabine', 'bad'); return; }
    this.goalView = true; this.goalPrevCam = this.rig.mode; this.rig.setMode('goal');
    if (this.mission) this.mission.useGoal();
    this.showCamName();
  }
  onPhysEvent(ev) {
    switch (ev.type) {
      case 'shift': this.audio.shift(); break;
      case 'grind': this.audio.grind(); this.hud.toast(ev.clutch ? 'Carrega na embraiagem para mudar de velocidade' : 'Para o camião antes de inverter o sentido', 'bad'); break;
      case 'crank': this.audio.starter(); break;
      case 'started': this.hud.toast(this.phys.auto ? 'Motor ligado — seta ▲ para D, ▼ para R' : 'Motor ligado — engrena uma mudança', 'good'); break;
      case 'autoNeutral': this.hud.toast('Caixa posta em ponto morto (N) para ligar'); break;
      case 'stall': this.audio.stall(); this.penalize('stall', 15, 'O motor foi abaixo', 0); break;
      case 'lowAir': if (ev.on && this.phys.engineOn && this.time > 2) this.hud.toast('Pressão de ar baixa!', 'bad'); break;
      case 'springBrake': this.audio.parkBrake(true); this.hud.toast('Ar insuficiente: travões de mola aplicados', 'bad'); break;
      case 'legsDrag': if (this.time - (this._legsT || 0) > 3) { this._legsT = this.time; this.penalize('legs', 60, 'Arrancou com os apoios do reboque em baixo', 150); this.audio.grind(); } break;
      case 'trailerDrop': this.audio.impact(5); this.penalize('drop', 150, 'Reboque caiu: apoios não baixados', 400); break;
      case 'needLinesOff': this.hud.toast('Desliga primeiro as linhas de ar e elétricas', 'bad'); break;
      case 'collision': {
        this.audio.impact(ev.speed);
        const pts = Math.round(30 + ev.damage * 6);
        this.penalize('col', pts, ev.tag === 'car' ? 'Colisão com veículo' : 'Colisão', 120);
        { const t = this.phys.trailer, onT = ev.part === 'trailer' && t; this.rec.mark('col', onT ? t.ax : this.phys.x + Math.sin(this.phys.h) * this.phys.L, onT ? t.az : this.phys.z + Math.cos(this.phys.h) * this.phys.L); }
        if (navigator.vibrate) navigator.vibrate(Math.min(200, 40 + ev.speed * 20));
        break;
      }
      case 'bump': this.audio.bump(); break;
      case 'jackknife': if (this.time - this.jackT > 3) { this.jackT = this.time; this.penalize('jack', 80, 'Ângulo de reboque excessivo', 50); } break;
      case 'couple': this.audio.couple(); this.hud.toast('Reboque engatado', 'good'); break;
      case 'decouple': this.audio.airBrake(0.8); this.hud.toast('Reboque desengatado'); break;
      case 'engineOff': this.audio.stall(); break;
    }
  }
  penalize(type, pts, msg, fine) {
    if (this.mission) this.mission.penalty(type, pts, msg);
    else if (this.free) { this.hud.toast(msg, 'bad'); this.audio.penalty(); } // no money is taken for faults
  }
  checkRules(dt) {
    const p = this.phys;
    const lim = this.world.speedLimitAt(p.x, p.z);
    if (p.speedKmh > lim + 6) {
      this.speedT += dt;
      if (this.speedT > 2 && this.time > this.speedNext) { this.penalize('speed', 30, `Excesso de velocidade (${lim} km/h)`, 60); this.speedNext = this.time + 5; }
    } else this.speedT = 0;
    // red light: front of tractor entering an intersection box
    const fx = p.x + Math.sin(p.h) * (p.L + 1.4), fz = p.z + Math.cos(p.h) * (p.L + 1.4);
    const L = this.world.intersectionAt(fx, fz);
    if (L && L !== this.redPrev && p.v > 1) {
      const axis = Math.abs(Math.sin(p.h)) > Math.abs(Math.cos(p.h)) ? 'ew' : 'ns';
      if (L.state[axis] === 'r') this.penalize('red', 150, 'Sinal vermelho!', 200);
    }
    this.redPrev = L;
    this.checkLaneRules(dt);
  }
  // indicators, lane discipline, wrong way, following distance
  checkLaneRules(dt) {
    const p = this.phys, W = this.world;
    const R = this.rulesState || (this.rulesState = { samples: [], blinkAt: { '-1': -1e9, '1': -1e9 }, turnCool: 0, inRound: false, lane: -1, laneCool: 0, wrongT: 0, wrongNext: 0, followT: 0, tick: 0 });
    const od = p.odometer;
    if (p.blinker !== 0) R.blinkAt[p.blinker] = od;
    if (p.hazard) { R.blinkAt['-1'] = od; R.blinkAt['1'] = od; }
    const lim = W.speedLimitAt(p.x, p.z);
    const publicRoad = lim >= 40;
    const rr = Math.hypot(p.x, p.z);
    // roundabout exit must be signalled to the right
    if (rr < 31) R.inRound = true;
    else if (R.inRound && rr > 34) {
      R.inRound = false;
      if (p.v > 1 && od - R.blinkAt['1'] > 30) this.penalize('blink', 30, 'Não sinalizou a saída da rotunda', 50);
      R.turnCool = od + 30;
    }
    // turns: heading change over the last ~35 m of forward travel
    if (p.v > 1 && publicRoad && rr > 42) {
      const last = R.samples[R.samples.length - 1];
      if (!last || od - last.d > 1.5) { R.samples.push({ d: od, h: p.h }); if (R.samples.length > 40) R.samples.shift(); }
      const old = R.samples.find(sm => od - sm.d < 36);
      if (old && od > R.turnCool && od - old.d > 20) {
        const delta = Math.atan2(Math.sin(p.h - old.h), Math.cos(p.h - old.h));
        if (Math.abs(delta) > 0.9) {
          const dir = delta > 0 ? -1 : 1; // increasing heading = left turn
          if (od - R.blinkAt[dir] > 70) this.penalize('blink', 40, `Não sinalizou a mudança de direção (${dir < 0 ? 'esquerda' : 'direita'})`, 60);
          R.turnCool = od + 45; R.samples.length = 0;
        }
      }
    } else if (p.v < 0.5) R.samples.length = 0;
    R.tick -= dt;
    if (R.tick > 0) return;
    R.tick = 0.2; const dtt = 0.2;
    const sh = Math.sin(p.h), ch = Math.cos(p.h);
    const rx = -ch, rz = sh; // right vector
    const fx = p.x + sh * (p.L * 0.5), fz = p.z + ch * (p.L * 0.5);
    // lane changes & wrong way on the ring motorway
    const dRing = W.ringDistance(fx, fz);
    let wrong = false;
    if (dRing < 10 && p.v > 2) {
      wrong = dRing > 0.8 && W.ringDistance(fx + rx, fz + rz) < dRing;
      if (!wrong) {
        const lane = R.lane < 0 ? (dRing > 4.25 ? 1 : 0) : (dRing > 4.9 ? 1 : dRing < 3.6 ? 0 : R.lane);
        if (R.lane >= 0 && lane !== R.lane && od > R.laneCool) {
          if (od - Math.max(R.blinkAt['-1'], R.blinkAt['1']) > 45) this.penalize('lane', 30, 'Mudança de faixa sem sinalizar', 50);
          R.laneCool = od + 25;
        }
        R.lane = lane;
      }
    } else {
      R.lane = -1;
      if (p.v > 2 && publicRoad && rr > 45) {
        const rd = W.roadDistances(fx, fz);
        if (rd.i1 >= 0 && rd.d1 < rd.w1 / 2 && rd.d2 > 13 && rd.d1 > 0.7) wrong = W.roadDistTo(rd.i1, fx + rx, fz + rz) < rd.d1;
      }
    }
    if (wrong) { R.wrongT += dtt; if (R.wrongT > 2.5 && this.time > R.wrongNext) { this.penalize('wrongway', 150, 'Circulação em contramão / fora da faixa', 300); R.wrongNext = this.time + 8; } }
    else R.wrongT = Math.max(0, R.wrongT - dtt);
    // following distance (2-second rule) behind traffic
    if (p.v > 11) {
      let gapT = 1e9;
      const ffx = p.x + sh * (p.L + p.fo), ffz = p.z + ch * (p.L + p.fo);
      for (const c of this.traffic.cars) {
        const dx = c.x - ffx, dz = c.z - ffz;
        const along = dx * sh + dz * ch, lat = dx * rx + dz * rz;
        if (along > 0 && along < 90 && Math.abs(lat) < 1.8 && Math.cos(c.h - p.h) > 0.85) gapT = Math.min(gapT, (along - c.len / 2) / p.v);
      }
      if (gapT < 1.6) { R.followT += dtt; if (R.followT > 3) { this.penalize('follow', 25, 'Distância de segurança insuficiente (regra dos 2 s)', 40); R.followT = -6; } }
      else R.followT = Math.max(Math.min(R.followT, 0), R.followT - dtt);
    }
  }
  checkDriving(dt) {
    const p = this.phys;
    if (p.longAcc < -3.8 && p.v > 4 && this.time > (this.harshNext || 0) && this.time - p.lastHit > 1) {
      this.harshNext = this.time + 4;
      this.penalize('harsh', 20, 'Travagem brusca (risco para a carga)', 30);
    }
  }

  render(dt) {
    const r = this.renderer;
    if (this.screen === 'garage' && this.state === 'menu') {
      const st = this.studio;
      st.t += dt * 0.25;
      const d = st.spec && st.spec.style.nose === 'long' ? 15 : 13;
      st.cam.position.set(Math.sin(st.t) * d, 3.6, Math.cos(st.t) * d);
      st.cam.lookAt(0, 1.9, 0);
      // shift view so the truck sits between the side panels
      st.cam.setViewOffset(window.innerWidth, window.innerHeight, -window.innerWidth * 0.04, 0, window.innerWidth, window.innerHeight);
      r.shadowMap.needsUpdate = true;
      r.render(st.scene, st.cam);
      return;
    }
    if (r.shadowMap.enabled) {
      // redraw the shadow map when the rig moved, otherwise every 3rd frame (traffic, sun)
      const p = this.phys, sm = this._sm || (this._sm = { x: 1e9, z: 1e9, h: 0, n: 0 });
      sm.n++;
      if (Math.abs(p.x - sm.x) + Math.abs(p.z - sm.z) > 0.02 || Math.abs(p.h - sm.h) > 0.002 || sm.n >= 3 || this.state !== 'playing') {
        sm.x = p.x; sm.z = p.z; sm.h = p.h; sm.n = 0; r.shadowMap.needsUpdate = true;
      }
    }
    const play = this.state === 'playing' || this.state === 'ending' || this.state === 'paused' || this.state === 'results';
    if (play && (this.settings.hudMirrors || this.rig.mode === 'cockpit')) {
      if (this.state !== 'paused') this.mirrors.update(dt, this.phys, this.tm);
      const q = QUALITY[this.settings.quality];
      this.mirrors.render(this.scene, this.tm, q.mirrorEvery);
    }
    r.render(this.scene, this.camera);
    this.stats = { calls: r.info.render.calls, tris: r.info.render.triangles };
    if (play && this.settings.hudMirrors && this.state !== 'results') {
      r.autoClear = false;
      r.clearDepth();
      this.mirrors.drawOverlay();
      r.autoClear = true;
    }
  }
}

const game = new Game();
window.__game = game;
window.__MISSIONS = MISSIONS;
game.init().catch(err => {
  console.error(err);
  const t = document.querySelector('.loadtxt');
  if (t) t.textContent = 'Erro: ' + err.message;
});
