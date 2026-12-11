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

const $ = (s) => document.querySelector(s);
const tick = () => new Promise(r => setTimeout(r, 0));
const STEP = 1 / 120;

class Game {
  async init() {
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
    r.shadowMap.type = THREE.PCFSoftShadowMap;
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
    this.mirrors = new Mirrors(r);
    this.mirrors.setResolution(q.mirrorRes);
    this.rig = new CameraRig(this.camera);
    this.audio = new AudioSys();
    this.audio.setVolumes({ master: S.volMaster, engine: S.volEngine, ambient: S.volAmbient });
    this.controls = new Controls($('#controls'), S);
    if (this.save.layout) this.controls.setLayout(this.save.layout);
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
    if (p.auto) { p.driveMode = 'D'; p.gear = p.startGear(); }
    this.custom = custom;
    this.tm = buildTractor(spec, custom, { mirrorTex: this.mirrors.textures });
    this.scene.add(this.tm.group);
    this.dynStatic = [];
    if (trailerType && trailerType !== 'none') {
      const tr = new TrailerState(TRAILERS[trailerType], cargo);
      this.trm = buildTrailer(trailerType, { accent: custom.color || spec.color });
      this.scene.add(this.trm.group);
      if (detached) { tr.setPose(detached.kx, detached.kz, detached.h); p.trailer = tr; tr.attached = false; this.dynStatic = tr.staticColliders(); }
      else p.attachTrailer(tr, true);
      if (p.auto) { p.gear = p.startGear(); }
    }
    this.syncVisual(0);
  }
  disposeObj(o) {
    o.traverse(c => {
      if (c.geometry && !c.geometry.userData.shared) c.geometry.dispose();
    });
  }
  syncVisual(dt) {
    const p = this.phys, tm = this.tm;
    tm.group.position.set(p.x, 0, p.z);
    tm.group.rotation.y = p.h;
    updateTractorVisual(tm, p, this.time);
    if (this.trm && p.trailer) {
      const t = p.trailer;
      this.trm.group.position.set(t.ax, 0, t.az);
      this.trm.group.rotation.y = t.h;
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
    this.audio.init();
    this.audio.mute(false);
    this.ui.show(null, false);
    this.ui.stack = [];
    $('#hud').classList.remove('hidden');
    $('#controls').classList.remove('hidden');
    this.hud.setMission(title);
    this.hud.resize();
    this.rig.setMode(this.settings.camera === 'cockpit' ? 'cockpit' : 'chase');
    this.traffic.clearAround(this.phys.x, this.phys.z, 80);
    this.applyTraffic();
    this.traffic.clearAround(this.phys.x, this.phys.z, 80);
    this.state = 'playing';
    this.acc = 0;
    this.redPrev = null; this.speedT = 0; this.speedNext = 0; this.jackT = 0;
    this.blinkSteerPeak = 0;
    this.controls.showCouple(null);
    this.hud.toast(this.mission ? 'Solta o travão de estacionamento (P) para começar' : 'Bom trabalho na estrada!', 'good');
    this.showCamName();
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
    const repair = Math.round((this.phys.damage + this.phys.trailerDamage) * 15);
    const net = Math.round(f.earn - repair);
    this.save.credits = Math.max(0, this.save.credits + net);
    this.save.xp += Math.round(f.xp);
    this.save.stats.km += f.dist / 1000;
    writeSave(this.save);
    if (!silent) this.toastMenu(`Sessão: ${(f.dist / 1000).toFixed(1)} km • ${net >= 0 ? '+' : ''}${net} € (reparações ${repair} €) • +${Math.round(f.xp)} XP`);
    this.free = null;
  }
  quitToMenu(screen = 'menu') {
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
    this.state = 'ending';
    this.phys.parking = true;
    setTimeout(() => {
      if (this.state !== 'ending') return;
      this.state = 'results';
      $('#controls').classList.add('hidden');
      this.ui.showResults(res, def);
    }, res.success ? 1400 : 900);
  }
  toastMenu(msg) {
    // menu-level toast (re-uses HUD toasts container, shown even when HUD hidden)
    const t = document.createElement('div'); t.className = 'toast good'; t.textContent = msg;
    t.style.cssText = 'position:fixed;left:50%;bottom:8vh;transform:translateX(-50%);z-index:60';
    document.body.appendChild(t);
    setTimeout(() => t.classList.add('out'), 2600); setTimeout(() => t.remove(), 3200);
  }
  showCamName() {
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
    this.mirrors.layout(W, H);
    if (this.studio) { this.studio.cam.aspect = W / H; this.studio.cam.updateProjectionMatrix(); }
    this.hud && this.hud.resize();
  }

  // ---------------------------------------------------------------- garage studio
  buildStudio() {
    const sc = new THREE.Scene();
    sc.background = new THREE.Color(0x0d0f12);
    sc.environment = this.scene.environment;
    sc.environmentIntensity = 0.6;
    const floor = new THREE.Mesh(new THREE.CircleGeometry(16, 64), new THREE.MeshStandardMaterial({ color: 0x1a1d22, roughness: 0.35, metalness: 0.3 }));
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
    const key = new THREE.SpotLight(0xffffff, 900, 60, 0.6, 0.5, 1.6);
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
    const inp = c.update(dt);
    const e = c.consume();
    if (!ending) this.handleEdges(e);
    // hints
    if (p.parking && inp.throttle > 0.1) this.hud.hint('Solta o travão de estacionamento (P)');
    else if (p.gear === 0 && inp.throttle > 0.1) this.hud.hint(p.auto ? 'Seleciona D ou R (setas de mudança)' : 'Engrena uma mudança (seta para cima)');
    else if (p.canCouple()) this.hud.hint('Alinhado! Toca em ENGATAR');
    else this.hud.hint(null);
    this.controls.showCouple(p.canCouple() ? 'couple' : (p.trailer && p.trailer.attached && Math.abs(p.v) < 0.3 && p.parking && !this.mission ? 'decouple' : null));
    // blinker auto-cancel
    if (p.blinker !== 0) {
      const sgn = p.blinker; // -1 left, +1 right ; steer input: right positive
      const st = inp.steer * sgn;
      if (st > 0.35) this.blinkSteerPeak = 1;
      if (this.blinkSteerPeak && st < 0.08) { p.blinker = 0; this.blinkSteerPeak = 0; }
    }
    const pin = { steer: ending ? 0 : inp.steer, throttle: ending ? 0 : inp.throttle, brake: ending ? 1 : inp.brake, assist: S.steerAssist };
    // offroad
    p.offroad = !this.world.isPaved(p.x + Math.sin(p.h) * p.L * 0.5, p.z + Math.cos(p.h) * p.L * 0.5);
    // physics
    this.acc += dt;
    const dyn = this.traffic.colliders.concat(this.dynStatic);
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
      for (let i = 0; i < hits; i++) { this.audio.cone(); this.penalize('cone', 40, 'Cone derrubado', 20); }
    }
    // traffic, obstacles = points along the rig
    const obs = [{ x: p.x + Math.sin(p.h) * (p.L + 1), z: p.z + Math.cos(p.h) * (p.L + 1), r: 1.4, v: Math.max(0, p.v) }, { x: p.x, z: p.z, r: 1.4, v: Math.max(0, p.v) }];
    if (p.trailer) { const t = p.trailer; for (const k of [2, 6, 10]) obs.push({ x: t.kx - Math.sin(t.h) * k, z: t.kz - Math.cos(t.h) * k, r: 1.4, v: t.attached ? Math.max(0, p.v) : 0 }); }
    this.traffic.update(dt, obs);
    // traffic rules
    if (!ending && (!this.mission || this.mission.def.rules)) this.checkRules(dt);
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
    if (cockpit && Math.floor(this.time * 15) !== this._gaugeF) {
      this._gaugeF = Math.floor(this.time * 15);
      drawGauges(this.tm.gaugeCtx, { speed: p.speedKmh, rpm: p.rpm, gear: p.gearLabel, auto: p.auto, parking: p.parking, lights: p.lights, retarder: p.retarder, blinkL: (p.blinker === -1 || p.hazard) && Math.floor(this.time * 2.6) % 2 === 0, blinkR: (p.blinker === 1 || p.hazard) && Math.floor(this.time * 2.6) % 2 === 0, damage: p.damage });
      this.tm.gaugeTex.needsUpdate = true;
    }
    this.rig.update(dt, p, this.tm, { look: this.controls.look });
    this.world.updateSun(this.camera.position.distanceTo(this.tm.group.position) > 60 ? this.camera.position : this.tm.group.position);
    this.controls.setIndicators(p);
    this.hud.update(dt, this);
    this.audio.cabin = cockpit;
    const blinkOn = Math.floor(this.time * 2.6) % 2 === 0;
    this.audio.update(dt, { rpm: p.rpm, throttle: p.throttle, running: true, speed: Math.abs(p.v), skid: p.skid, horn: inp.horn, airhorn: (this.custom.accessories || []).includes('airhorn'), reverse: p.gear < 0, blink: blinkOn, blinkActive: p.blinker !== 0 || p.hazard, offroad: p.offroad });
  }
  handleEdges(e) {
    const p = this.phys;
    if (e.shiftUp) p.shift(1);
    if (e.shiftDown) p.shift(-1);
    if (e.park) { p.parking = !p.parking; this.audio.parkBrake(p.parking); }
    if (e.cam) { this.rig.next(); this.showCamName(); }
    if (e.lights) p.lights = !p.lights;
    if (e.blinkL) { p.blinker = p.blinker === -1 ? 0 : -1; this.blinkSteerPeak = 0; }
    if (e.blinkR) { p.blinker = p.blinker === 1 ? 0 : 1; this.blinkSteerPeak = 0; }
    if (e.hazard) p.hazard = !p.hazard;
    if (e.retarder) { p.retarder = (p.retarder + 1) % 4; this.audio.click(); }
    if (e.mode) { p.setAuto(!p.auto); if (p.auto && p.driveMode === 'D' && p.gear <= 0) p.gear = p.startGear(); this.hud.toast(p.auto ? 'Caixa automática' : 'Caixa manual'); this.settings.transmission = p.auto ? 'auto' : 'manual'; writeSave(this.save); }
    if (e.mirrors) { this.settings.hudMirrors = !this.settings.hudMirrors; this.hud.resize(); }
    if (e.couple) {
      if (p.canCouple()) { p.couple(); this.dynStatic = []; }
      else if (p.trailer && p.trailer.attached && !this.mission && Math.abs(p.v) < 0.3) { if (p.decouple()) this.dynStatic = p.trailer.staticColliders(); }
    }
    if (e.pause) this.pause();
  }
  onPhysEvent(ev) {
    switch (ev.type) {
      case 'shift': this.audio.shift(); break;
      case 'grind': this.audio.grind(); this.hud.toast('Para o camião antes de inverter o sentido', 'bad'); break;
      case 'collision': {
        this.audio.impact(ev.speed);
        const pts = Math.round(30 + ev.damage * 6);
        this.penalize('col', pts, ev.tag === 'car' ? 'Colisão com veículo' : 'Colisão', 120);
        if (navigator.vibrate) navigator.vibrate(Math.min(200, 40 + ev.speed * 20));
        break;
      }
      case 'bump': this.audio.bump(); break;
      case 'jackknife': if (this.time - this.jackT > 3) { this.jackT = this.time; this.penalize('jack', 80, 'Ângulo de reboque excessivo', 50); } break;
      case 'couple': this.audio.couple(); this.hud.toast('Reboque engatado', 'good'); break;
      case 'decouple': this.audio.airBrake(0.8); this.hud.toast('Reboque desengatado'); break;
    }
  }
  penalize(type, pts, msg, fine) {
    if (this.mission) this.mission.penalty(type, pts, msg);
    else if (this.free) { this.free.earn -= fine; this.free.fines += fine; this.hud.toast(`${msg} • multa ${fine} €`, 'bad'); this.audio.penalty(); }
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
    if (r.shadowMap.enabled) r.shadowMap.needsUpdate = true;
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
