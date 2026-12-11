// Truck + articulated trailer physics.
// Tractor: kinematic bicycle model (rear-axle reference) with grip limit, understeer, body dynamics.
// Trailer: non-holonomic constraint (no lateral slip at the trailer axle group) - exact reversing behaviour.
// Driveline: torque curve, 12+2 gearbox, auto clutch, engine brake, retarder, service & parking brakes.
import { clamp, wrapAngle, makeOBB, collides, DEG } from './util.js';

const G = 9.81;
export const GEARS = [14.94, 11.73, 9.04, 7.09, 5.54, 4.35, 3.44, 2.70, 2.08, 1.63, 1.27, 1.0];
export const REV_GEARS = [13.8, 10.8];
const FINAL = 2.85;
const WHEEL_R = 0.52;
const IDLE = 650, MAX_RPM = 2150, CLUTCH_RPM = 820;

export function torqueFactor(rpm) {
  if (rpm < 1000) return 0.5 + 0.5 * clamp((rpm - 500) / 500, 0, 1);
  if (rpm <= 1400) return 1;
  return Math.max(0.2, 1 - 0.38 * Math.pow((rpm - 1400) / 700, 1.3));
}

export class TrailerState {
  constructor(spec, cargoMass = 0) {
    this.spec = spec;
    this.cargo = cargoMass;
    this.Lt = 7.9; // kingpin -> axle-group centre
    this.front = 1.6; // kingpin -> front wall
    this.length = 13.6;
    this.width = 2.55;
    this.kx = 0; this.kz = 0; // kingpin
    this.ax = 0; this.az = -7.9; // axle centre
    this.h = 0;
    this.wheelRot = 0;
    this.attached = true;
    this.lines = true; // air + electric connected
    this.legsUp = true; // landing gear raised
    this.legsT = 1; // 1 = fully up, 0 = down (animated)
    this.legsTarget = 1;
  }
  get mass() { return this.spec.mass + this.cargo; }
  setPose(kx, kz, h) {
    this.kx = kx; this.kz = kz; this.h = h;
    this.ax = kx - Math.sin(h) * this.Lt;
    this.az = kz - Math.cos(h) * this.Lt;
  }
  obb(out) {
    const c = (this.front - (this.length - this.front)) / 2; // offset from kingpin
    return makeOBB(this.kx + Math.sin(this.h) * c, this.kz + Math.cos(this.h) * c, this.width / 2, this.length / 2, this.h, out);
  }
  // colliders used when the trailer is parked (detached)
  staticColliders() {
    const s = Math.sin(this.h), c = Math.cos(this.h);
    const backLen = this.length - this.front;
    const mainFront = -1.4, mainBack = -backLen;
    const mc = (mainFront + mainBack) / 2;
    return [
      makeOBB(this.kx + s * mc, this.kz + c * mc, this.width / 2, (mainFront - mainBack) / 2, this.h, { tag: 'trailer' }),
      makeOBB(this.kx + s * ((this.front + mainFront) / 2), this.kz + c * ((this.front + mainFront) / 2), this.width / 2, (this.front - mainFront) / 2, this.h, { tag: 'overhang' }),
    ];
  }
}

export class TruckPhysics {
  constructor(spec) {
    this.spec = spec;
    this.L = spec.wheelbase;
    const long = spec.style.nose === 'long';
    this.fo = long ? 1.55 : 1.45;
    this.ro = spec.axles === 3 ? 1.35 : 1.05;
    this.width = 2.5;
    this.hitch = spec.axles === 3 ? 0.15 : 0.35;
    this.cabLen = long ? 4.6 : 2.3;
    this.maxSteer = 0.6;
    this.trailer = null;
    this.events = [];
    this.tmpA = {}; this.tmpB = {}; this.tmpC = {};
    this.reset(0, 0, 0);
  }

  reset(x, z, h) {
    this.x = x; this.z = z; this.h = h;
    this.v = 0; this.steer = 0; this.rpm = IDLE;
    this.gear = 0; this.driveMode = 'N';
    this.shiftTimer = 0; this.pendingGear = null;
    this.parking = true; this.retarder = 0;
    this.throttle = 0; this.brake = 0;
    this.latAcc = 0; this.longAcc = 0;
    this.roll = 0; this.pitch = 0; this.rollV = 0; this.pitchV = 0;
    this.wheelRotF = 0; this.wheelRotR = 0;
    this.skid = 0; this.odometer = 0;
    this.damage = 0; this.trailerDamage = 0;
    this.brakePressure = 0;
    this.lastHit = 0;
    this.blinker = 0; this.lights = false; this.hazard = false;
    this.articulation = 0;
    this.limiter = false;
    // realism systems
    this.engineOn = true; this.cranking = 0;
    this.air = 8.5; this.lowAir = false;
    this.clutch = 0; // pedal 0 = released, 1 = pressed
    this.stalled = false;
    this.rolledOver = false; this.rollT = 0; this.rollRisk = 0; this.rollVis = 0;
    this.ayF = 0; this.lift = 0; this.liftV = 0; this.rollSide = 1; this.liftWarned = false;
    this.gradeT = 0; this.gradeTr = 0;
    this.trailerLocked = false;
  }

  // --- realism helpers
  configureSRT() {
    // static rollover threshold (lateral g at which the rig tips) - lower with a heavy, high load
    const t = this.trailer && this.trailer.attached ? this.trailer : null;
    if (!t) { this.srt = 0.62 * G; return; }
    const f = clamp(t.cargo / 26000, 0, 1);
    this.srt = (0.6 - 0.22 * f - (t.spec.id === 'tanker' ? 0.03 : 0)) * G;
  }
  startEngine() {
    if (this.engineOn || this.cranking > 0) return 'on';
    if (this.gear !== 0) {
      if (this.clutchManual && !this.auto) { if (this.clutch < 0.8) return 'gear'; }
      else { this.gear = 0; this.driveMode = 'N'; this.events.push({ type: 'autoNeutral' }); } // gearbox goes to N by itself
    }
    this.cranking = 1.1;
    this.events.push({ type: 'crank' });
    return 'ok';
  }
  stopEngine() { if (!this.engineOn) return; this.engineOn = false; this.events.push({ type: 'engineOff' }); }
  // returns null when done, or a reason string
  setParking(on) {
    if (on === this.parking) return null;
    if (!on && this.realistic && this.air < 5.2) return 'air';
    this.parking = on;
    if (!on) this.air = Math.max(0, this.air - 0.25);
    return null;
  }

  get hitchX() { return this.x + Math.sin(this.h) * this.hitch; }
  get hitchZ() { return this.z + Math.cos(this.h) * this.hitch; }
  get speedKmh() { return Math.abs(this.v) * 3.6; }
  get totalMass() {
    return this.spec.mass + (this.trailer && this.trailer.attached ? this.trailer.mass : 0);
  }
  get gearLabel() {
    if (this.auto) {
      if (this.driveMode === 'R') return 'R';
      if (this.driveMode === 'N') return 'N';
      return 'D' + Math.max(1, this.gear);
    }
    if (this.gear === 0) return 'N';
    if (this.gear < 0) return 'R' + (-this.gear);
    return String(this.gear);
  }

  attachTrailer(tr, aligned = true) {
    this.trailer = tr;
    tr.attached = true;
    if (aligned) tr.setPose(this.hitchX, this.hitchZ, this.h);
  }

  canCouple() {
    const t = this.trailer;
    if (!t || t.attached) return false;
    const dx = this.hitchX - t.kx, dz = this.hitchZ - t.kz;
    return Math.hypot(dx, dz) < 0.7 && Math.abs(wrapAngle(this.h - t.h)) < 30 * DEG && Math.abs(this.v) < 1.2;
  }
  couple() {
    if (!this.canCouple()) return false;
    const t = this.trailer;
    t.attached = true;
    // keep axle where it is; kingpin snaps to fifth wheel
    t.kx = this.hitchX; t.kz = this.hitchZ;
    t.h = Math.atan2(t.kx - t.ax, t.kz - t.az);
    t.ax = t.kx - Math.sin(t.h) * t.Lt; t.az = t.kz - Math.cos(t.h) * t.Lt;
    if (!this.realistic) { t.lines = true; t.legsUp = true; t.legsTarget = 1; }
    this.events.push({ type: 'couple' });
    this.configureSRT();
    return true;
  }
  decouple() {
    const t = this.trailer;
    if (!t || !t.attached || Math.abs(this.v) > 0.5) return false;
    if (this.realistic && t.lines) { this.events.push({ type: 'needLinesOff' }); return false; }
    t.attached = false;
    if (this.realistic && t.legsT > 0.5) { t.legsUp = false; t.legsT = 0; t.legsTarget = 0; this.trailerDamage = Math.min(100, this.trailerDamage + 30); this.events.push({ type: 'trailerDrop' }); }
    if (!this.realistic) { t.lines = false; t.legsUp = false; t.legsT = 0; t.legsTarget = 0; }
    this.events.push({ type: 'decouple' });
    this.configureSRT();
    return true;
  }

  // ---------- gearbox
  shift(dir) {
    if (this.shiftTimer > 0) return;
    if (this.auto) {
      // D <-> R directly when (almost) stopped; N in between only when moving
      // selector order R - N - D (always passes through neutral)
      let next;
      if (this.driveMode === 'N') next = dir > 0 ? 'D' : 'R';
      else if (this.driveMode === 'D') next = dir > 0 ? 'D' : 'N';
      else next = dir < 0 ? 'R' : 'N';
      if (next === this.driveMode) return;
      if ((next === 'R' && this.v > 1.0) || (next === 'D' && this.v < -1.0)) { this.events.push({ type: 'grind' }); return; }
      this.driveMode = next;
      this.gear = next === 'R' ? -1 : next === 'N' ? 0 : this.startGear();
      this.shiftTimer = 0.35;
      this.events.push({ type: 'shift' });
      return;
    }
    let g = clamp(this.gear + dir, -2, GEARS.length);
    if (g === this.gear) return;
    if (this.clutchManual && this.engineOn && this.clutch < 0.7) { this.events.push({ type: 'grind', clutch: true }); return; }
    if (g < 0 && this.v > 1.2) { this.events.push({ type: 'grind' }); return; }
    if (g > 0 && this.gear <= 0 && this.v < -1.2) { this.events.push({ type: 'grind' }); return; }
    this.gear = g;
    this.driveMode = g < 0 ? 'R' : g === 0 ? 'N' : 'D';
    this.shiftTimer = 0.3;
    this.events.push({ type: 'shift' });
  }
  setAuto(a) {
    this.auto = a;
    if (a) this.driveMode = this.gear < 0 ? 'R' : this.gear === 0 ? 'N' : 'D';
  }
  startGear() {
    const m = this.totalMass;
    return m > 30000 ? 1 : m > 18000 ? 2 : 3;
  }
  ratio(g) {
    if (g > 0) return GEARS[g - 1];
    if (g < 0) return REV_GEARS[-g - 1];
    return 0;
  }

  // ---------- main step (fixed dt)
  step(dt, inp) {
    const sp = this.spec;
    const m = this.totalMass;
    const real = this.realistic;
    const t = this.trailer;
    const att = t && t.attached;

    // engine start / air system
    if (this.cranking > 0) {
      this.cranking -= dt;
      this.rpm = 180 + Math.random() * 60;
      if (this.cranking <= 0) { this.engineOn = true; this.stalled = false; this.rpm = 900; this.events.push({ type: 'started' }); }
    }
    if (this.engineOn) this.air = Math.min(8.5, this.air + (0.45 + this.rpm / 2000 * 0.6) * dt);
    else this.air = Math.max(0, this.air - 0.004 * dt);
    const lowAir = this.air < 5.5;
    if (lowAir !== this.lowAir) { this.lowAir = lowAir; this.events.push({ type: 'lowAir', on: lowAir }); }
    if (real && this.air < 4.0 && !this.parking) { this.parking = true; this.events.push({ type: 'springBrake' }); }

    // steering
    const v = this.v, av = Math.abs(v);
    let maxS = this.maxSteer;
    const assist = inp.assist && !real;
    if (assist) maxS = this.maxSteer / (1 + Math.pow(av / 7, 2));
    const target = -clamp(inp.steer, -1, 1) * maxS;
    let rate = real ? 1.6 : 1.1 + (assist ? 0 : 0.4);
    if (!this.engineOn) rate *= av < 0.3 ? 0.12 : 0.35; // no power steering
    this.steer += clamp(target - this.steer, -rate * dt, rate * dt);

    // throttle / brake smoothing (air brakes have a small lag)
    const thrIn = this.rolledOver ? 0 : clamp(inp.throttle, 0, 1);
    this.throttle += (thrIn - this.throttle) * Math.min(1, dt * 8);
    const prevBrake = this.brake;
    const brakeIn = this.air > 1.5 ? clamp(inp.brake, 0, 1) : clamp(inp.brake, 0, 1) * this.air / 1.5;
    this.brake += (brakeIn - this.brake) * Math.min(1, dt * (real ? 5 : 10));
    if (this.brake > prevBrake) this.air = Math.max(0, this.air - (this.brake - prevBrake) * 0.32);
    this.clutch = clamp(inp.clutch || 0, 0, 1);

    // ---------- gearbox automatics
    if (this.shiftTimer > 0) this.shiftTimer -= dt;
    const dirSign = this.gear < 0 ? -1 : 1;
    const ratio = this.ratio(this.gear) * FINAL;
    const wheelRpm = (v * dirSign) / WHEEL_R * ratio * 60 / (2 * Math.PI);
    if (this.auto && this.driveMode === 'D' && this.shiftTimer <= 0 && this.engineOn) {
      if (this.gear <= 0) this.gear = this.startGear();
      const up = 1250 + this.throttle * 520;
      const down = this.throttle > 0.85 ? 1050 : 880;
      if (this.rpm > up && wheelRpm > up * 0.95 && this.gear < GEARS.length && this.throttle > 0.05) {
        this.gear++; this.shiftTimer = 0.38; this.events.push({ type: 'shift', auto: true });
      } else if (wheelRpm < down && this.gear > this.startGear() && av > 0.5) {
        this.gear--; this.shiftTimer = 0.32; this.events.push({ type: 'shift', auto: true });
      } else if (av < 0.6 && this.gear > this.startGear()) {
        this.gear = this.startGear();
      }
    }

    // ---------- engine & driveline
    let throttle = this.throttle;
    const vmax = sp.maxSpeed / 3.6;
    this.limiter = false;
    if (v > vmax) { throttle *= clamp(1 - (v - vmax) * 2, 0, 1); this.limiter = true; }
    let driveForce = 0, engineBrakeForce = 0;
    const Tmax = sp.torque * 1.08;
    if (!this.engineOn) {
      if (this.cranking <= 0) this.rpm = Math.max(0, this.rpm - dt * 900);
    } else if (this.clutchManual && !this.auto) {
      // ---- manual clutch: 1-DOF engine with friction clutch, can stall
      const pedal = this.clutch;
      let eng = clamp((0.78 - pedal) / 0.5, 0, 1); // bite point around half travel
      eng = eng * eng * (3 - 2 * eng);
      if (this.gear === 0 || this.shiftTimer > 0) eng = 0;
      const gov = clamp((IDLE - this.rpm) / 120, 0, 1) * 0.55;
      let thr = Math.max(throttle, gov);
      let Te = Tmax * torqueFactor(Math.max(500, this.rpm)) * thr - (60 + 0.07 * this.rpm);
      if (this.rpm > MAX_RPM) Te = Math.min(Te, -150);
      const Tcap = eng * Tmax * 1.5;
      const slip = this.rpm - wheelRpm;
      let Tc;
      if (eng > 0.97 && Math.abs(slip) < 150) {
        // locked
        this.rpm = Math.max(0, wheelRpm);
        Tc = clamp(Te, -Tcap, Tcap);
      } else {
        Tc = Tcap * Math.tanh(slip / 150);
        this.rpm += (Te - Tc) / 4 * dt * 60 / (2 * Math.PI);
      }
      if (this.rpm < 330 && this.cranking <= 0) { this.engineOn = false; this.stalled = true; this.events.push({ type: 'stall' }); }
      driveForce = Tc * ratio * 0.9 / WHEEL_R * dirSign;
    } else {
      const engaged = this.gear !== 0 && this.shiftTimer <= 0;
      if (engaged) {
        if (wheelRpm < CLUTCH_RPM) {
          // automated clutch slipping (launch) + idle creep
          const target = IDLE + throttle * 700;
          this.rpm += (Math.max(target, wheelRpm) - this.rpm) * Math.min(1, dt * 6);
          const slipT = Tmax * torqueFactor(this.rpm) * throttle * 0.95;
          let creepT = 0;
          if (this.creep && throttle < 0.2) creepT = Tmax * 0.2 * clamp((600 - wheelRpm) / 160, 0, 1);
          driveForce = Math.max(slipT, creepT) * ratio * 0.9 / WHEEL_R;
          if (wheelRpm < -50) driveForce *= 1.2; // rolling the wrong way: clutch fights back
        } else {
          this.rpm = wheelRpm;
          let T = Tmax * torqueFactor(this.rpm) * throttle;
          if (this.rpm > MAX_RPM) T = 0;
          driveForce = T * ratio * 0.9 / WHEEL_R;
          if (throttle < 0.05) engineBrakeForce = (180 + 220 * (this.rpm / 2000)) * ratio / WHEEL_R;
        }
        driveForce *= dirSign;
      } else {
        const target = IDLE + throttle * (MAX_RPM - IDLE);
        this.rpm += (target - this.rpm) * Math.min(1, dt * (target > this.rpm ? 4 : 2.5));
      }
      this.rpm = clamp(this.rpm, 500, MAX_RPM + 80);
    }
    // traction limit on drive axle(s)
    const driveLoad = (sp.mass * 0.55 + (att ? t.mass * 0.42 : 0)) * G * (sp.axles === 3 ? 0.95 : 0.8);
    driveForce = clamp(driveForce, -driveLoad, driveLoad);

    // gravity on slopes (terrain grade from the world height field)
    let gravF = 0;
    if (this.heightAt) {
      const s0 = Math.sin(this.h), c0 = Math.cos(this.h);
      const hR = this.heightAt(this.x, this.z), hF = this.heightAt(this.x + s0 * this.L, this.z + c0 * this.L);
      this.gradeT = (hF - hR) / this.L;
      gravF = -sp.mass * G * this.gradeT;
      if (att) {
        const hA = this.heightAt(t.ax, t.az), hK = this.heightAt(t.kx, t.kz);
        this.gradeTr = (hK - hA) / t.Lt;
        gravF -= t.mass * G * this.gradeTr;
      }
    }

    // resistances
    const brakeF = this.brake * 0.62 * G * m;
    const parkF = this.parking ? 0.75 * G * m : 0;
    const retF = this.engineOn ? this.retarder * 9000 * clamp(av / 4, 0, 1) : 0;
    const roll = 0.0065 * m * G * (this.offroad ? 4.5 : 1);
    const aero = 0.5 * 1.2 * (att ? 6.2 : 4.6) * v * v;
    let extra = 0;
    this.trailerLocked = false;
    if (att && real && !t.lines) { extra += t.mass * 0.55 * G; this.trailerLocked = true; }
    if (att && t.legsT < 0.95) {
      extra += t.mass * 0.5 * G;
      if (av > 0.3) { this.trailerDamage = Math.min(100, this.trailerDamage + av * dt * 2.5); this.events.push({ type: 'legsDrag' }); }
    }
    if (this.rolledOver) extra += m * 0.8 * G;
    const resist = brakeF + parkF + retF + roll + aero + engineBrakeForce + extra;

    let nv = v + ((driveForce + gravF) / m) * dt;
    const dec = (resist / m) * dt;
    if (nv > 0) nv = Math.max(0, nv - dec);
    else if (nv < 0) nv = Math.min(0, nv + dec);
    this.longAcc = (nv - v) / dt;
    this.v = nv;
    this.brakePressure = Math.max(this.brake, this.parking ? 1 : 0);

    // ---------- lateral (kinematic with grip limit)
    let k = Math.tan(this.steer) / this.L;
    k /= 1 + 0.0006 * nv * nv;
    const maxLat = 0.5 * G;
    const lat = nv * nv * Math.abs(k);
    this.skid = 0;
    if (lat > maxLat) {
      k = Math.sign(k) * maxLat / (nv * nv);
      this.skid = clamp((lat - maxLat) / maxLat, 0, 1);
    } else if (lat > 0.38 * G) this.skid = (lat - 0.38 * G) / (0.12 * G) * 0.3;
    this.latAcc = nv * nv * k;

    // rollover: the load transfer follows the lateral acceleration with a lag (yaw + trailer response),
    // then the rig lifts its inner wheels once it exceeds the static rollover threshold. While lifted it
    // pivots on the outer wheels: the gravity restoring moment shrinks as it tilts, so past the tipping
    // angle it cannot come back. A short spike only lifts the wheels; a sustained excess rolls it over.
    if (!this.srt) this.configureSRT();
    this.ayF += (this.latAcc - this.ayF) * Math.min(1, dt * 3.2);
    const TIP = 0.45;
    if (real && !this.rolledOver) {
      if (this.lift <= 0 && Math.abs(this.ayF) > this.srt) { this.rollSide = Math.sign(this.ayF); this.lift = 1e-4; this.liftV = 0; }
      if (this.lift > 0) {
        const o = this.rollSide * this.ayF / G;
        const r = (this.srt / G) * Math.sin(TIP - this.lift) / Math.sin(TIP);
        this.liftV += ((o * Math.cos(this.lift) - r) * 4.2 * G / 1.9 * 0.45 - this.liftV * 1.2) * dt;
        this.lift += this.liftV * dt;
        if (!this.liftWarned && this.lift > 0.02) { this.liftWarned = true; this.events.push({ type: 'wheelLift', speed: av }); }
        if (this.lift <= 0) {
          if (this.liftV < -0.25) this.events.push({ type: 'wheelsDown', v: -this.liftV });
          this.lift = 0; this.liftV = 0; this.liftWarned = false;
        } else if (this.lift >= TIP) {
          this.rolledOver = true; this.events.push({ type: 'rollover', speed: av });
        }
      }
      this.rollVis = this.lift;
      this.rollRisk = this.lift > 0 ? 1 + this.lift / TIP : Math.abs(this.ayF) / this.srt;
    } else if (!this.rolledOver) { this.rollRisk = Math.abs(this.ayF) / this.srt; this.rollVis = 0; }
    if (this.rolledOver) {
      // past the tipping point: gravity takes over until the rig lies on its side
      this.liftV += (G / 1.9) * Math.sin(Math.min(this.lift, 1.45) - TIP + 0.15) * dt;
      this.lift = Math.min(1.45, this.lift + this.liftV * dt);
      if (this.lift >= 1.45) this.liftV = 0;
      this.rollVis = this.lift;
    }

    const ds = nv * dt;
    this.h = wrapAngle(this.h + ds * k);
    this.x += Math.sin(this.h) * ds;
    this.z += Math.cos(this.h) * ds;
    this.odometer += Math.abs(ds);
    this.wheelRotR += ds / WHEEL_R;
    this.wheelRotF += ds / Math.max(0.3, Math.cos(this.steer)) / WHEEL_R;

    // ---------- trailer
    if (t) {
      // landing gear animation
      if (t.legsT !== t.legsTarget) { const d = t.legsTarget - t.legsT; t.legsT += Math.sign(d) * Math.min(Math.abs(d), dt / 4); t.legsUp = t.legsT >= 1; }
    }
    if (att) {
      const hx = this.hitchX, hz = this.hitchZ;
      let dx = t.ax - hx, dz = t.az - hz;
      const len = Math.hypot(dx, dz) || 1;
      const oax = t.ax, oaz = t.az;
      t.ax = hx + dx / len * t.Lt; t.az = hz + dz / len * t.Lt;
      t.kx = hx; t.kz = hz;
      t.h = Math.atan2(hx - t.ax, hz - t.az);
      let phi = wrapAngle(this.h - t.h);
      const maxPhi = 82 * DEG;
      if (Math.abs(phi) > maxPhi) {
        t.h = wrapAngle(this.h - Math.sign(phi) * maxPhi);
        t.ax = hx - Math.sin(t.h) * t.Lt; t.az = hz - Math.cos(t.h) * t.Lt;
        if (av > 1.5) this.events.push({ type: 'jackknife', speed: av });
        phi = Math.sign(phi) * maxPhi;
        // scraping slows the rig
        this.v *= 1 - Math.min(1, dt * 3);
      }
      this.articulation = phi;
      const tds = (t.ax - oax) * Math.sin(t.h) + (t.az - oaz) * Math.cos(t.h);
      t.wheelRot += tds / WHEEL_R;
    } else this.articulation = 0;

    // ---------- body dynamics (visual): spring-damper roll & pitch
    const rollTarget = clamp(-this.ayF / (this.srt || 5) * 0.06, -0.075, 0.075);
    const pitchTarget = clamp(-this.longAcc * 0.006, -0.04, 0.04);
    this.rollV += ((rollTarget - this.roll) * 60 - this.rollV * 9) * dt;
    this.roll += this.rollV * dt;
    this.pitchV += ((pitchTarget - this.pitch) * 80 - this.pitchV * 10) * dt;
    this.pitch += this.pitchV * dt;
  }

  // collision boxes in world space
  tractorOBB(out) {
    const c = (this.L + this.fo - this.ro) / 2;
    return makeOBB(this.x + Math.sin(this.h) * c, this.z + Math.cos(this.h) * c, this.width / 2, (this.L + this.fo + this.ro) / 2, this.h, out);
  }
  cabOBB(out) {
    const front = this.L + this.fo, back = front - this.cabLen;
    const c = (front + back) / 2;
    return makeOBB(this.x + Math.sin(this.h) * c, this.z + Math.cos(this.h) * c, this.width / 2, this.cabLen / 2, this.h, out);
  }

  snapshot() {
    const t = this.trailer;
    return [this.x, this.z, this.h, this.v, t ? t.kx : 0, t ? t.kz : 0, t ? t.ax : 0, t ? t.az : 0, t ? t.h : 0];
  }
  restore(s) {
    this.x = s[0]; this.z = s[1]; this.h = s[2];
    const t = this.trailer;
    if (t && t.attached) { t.kx = s[4]; t.kz = s[5]; t.ax = s[6]; t.az = s[7]; t.h = s[8]; }
  }

  // test current pose against colliders; returns hit collider or null
  testCollisions(grid, dyn, buf, skip) {
    const tr = this.tractorOBB(this.tmpA);
    const cab = this.cabOBB(this.tmpC);
    const t = this.trailer && this.trailer.attached ? this.trailer.obb(this.tmpB) : null;
    const check = (o, isTrailer) => {
      grid.query(o.x, o.z, Math.hypot(o.hw, o.hd), buf);
      for (const c of buf) if (collides(o, c)) return c;
      for (const c of dyn) {
        if (skip && skip.has(c)) continue;
        if (c.tag === 'overhang') { if (!isTrailer && collides(cab, c)) return c; continue; }
        if (c.owner === 'self') continue;
        if (collides(o, c)) return c;
      }
      return null;
    };
    const a = check(tr, false);
    if (a) return { c: a, part: 'tractor' };
    if (t) { const b = check(t, true); if (b) return { c: b, part: 'trailer' }; }
    return null;
  }

  applyHit(hit, now) {
    const sp = Math.abs(this.v);
    this.v = -this.v * 0.12;
    if (sp > 0.8 && now - this.lastHit > 0.4) {
      const mass = this.totalMass / 20000;
      const dmg = clamp(sp * sp * 0.22 * (0.6 + mass * 0.4), 0.5, 45);
      if (hit.part === 'trailer') this.trailerDamage = Math.min(100, this.trailerDamage + dmg);
      else this.damage = Math.min(100, this.damage + dmg);
      this.lastHit = now;
      this.events.push({ type: 'collision', speed: sp, damage: dmg, part: hit.part, tag: hit.c.tag });
    } else if (sp > 0.15 && now - this.lastHit > 0.6) {
      this.lastHit = now;
      this.events.push({ type: 'bump', speed: sp });
    }
  }
}
