// Camera rig: cockpit, chase, close, top-down, trailer rear (reverse), cinematic.
import * as THREE from 'three';
import { clamp, damp, dampAngle, wrapAngle } from './util.js';

export const CAM_MODES = ['cockpit', 'chase', 'near', 'top', 'reverse', 'cinematic'];
export const CAM_NAMES = { cockpit: 'Cabine', chase: 'Exterior', near: 'Próxima', top: 'Vista aérea', reverse: 'Câmara traseira', cinematic: 'Cinemática', goal: 'Sair e ver' };

export class CameraRig {
  constructor(camera) {
    this.cam = camera;
    this.mode = 'chase';
    this.yaw = 0; this.pitch = 0; // user look offsets
    this.dist = { chase: 26, near: 13, top: 34, goal: 11 };
    this.pos = new THREE.Vector3(0, 10, -20);
    this.look = new THREE.Vector3();
    this.idle = 0;
    this.cinePos = new THREE.Vector3();
    this.cineT = 0;
    this.camH = 0;
    this._v = new THREE.Vector3(); this._w = new THREE.Vector3();
  }
  setMode(m) { this.mode = m; this.yaw = 0; this.pitch = 0; this.snap = true; }
  next() { const i = CAM_MODES.indexOf(this.mode); this.setMode(CAM_MODES[(i + 1) % CAM_MODES.length]); return this.mode; }

  update(dt, phys, tm, input) {
    const cam = this.cam;
    const look = input.look;
    if (look.dx || look.dy) { this.idle = 0; }
    else this.idle += dt;
    const sens = 0.005;
    this.yaw -= look.dx * sens; this.pitch -= look.dy * sens * 0.8;
    look.dx = 0; look.dy = 0;
    if (look.zoom) {
      if (this.dist[this.mode] !== undefined) this.dist[this.mode] = clamp(this.dist[this.mode] * (1 + look.zoom * 0.08), this.mode === 'top' ? 20 : this.mode === 'goal' ? 3 : 7, this.mode === 'top' ? 90 : this.mode === 'goal' ? 25 : 45);
      look.zoom = 0;
    }
    const h = phys.h, sx = Math.sin(h), cz = Math.cos(h);
    const t = phys.trailer && phys.trailer.attached ? phys.trailer : null;
    const snap = this.snap; this.snap = false;
    const k = snap ? 1e3 : 1;
    cam.near = 0.15;
    if (this.mode === 'cockpit') {
      cam.near = 0.05;
      // head position in body frame
      tm.body.updateWorldMatrix(true, false);
      const e = tm.eye;
      // lean out of the driver's window when looking hard left (to see along the trailer)
      const lean = clamp((this.yaw - 0.9) / 0.7, 0, 1);
      this.leanS = damp(this.leanS || 0, lean, 6, dt);
      this._v.set(e.x + this.leanS * 0.5, e.y + this.leanS * 0.05, e.z - this.leanS * 0.15).applyMatrix4(tm.body.matrixWorld);
      // auto look into turns / when reversing look at mirror side
      if (this.idle > 2.5 && !look.active) { this.yaw = damp(this.yaw, -phys.steer * 0.6 * clamp(Math.abs(phys.v) / 3, 0.3, 1), 3, dt); this.pitch = damp(this.pitch, 0, 3, dt); }
      this.yaw = clamp(this.yaw, -2.3, 2.6); this.pitch = clamp(this.pitch, -0.9, 0.6);
      cam.position.copy(this._v);
      // head bob from road
      const yawW = h + this.yaw;
      const dir = this._w.set(Math.sin(yawW) * Math.cos(this.pitch - 0.12), Math.sin(this.pitch - 0.12), Math.cos(yawW) * Math.cos(this.pitch - 0.12));
      cam.lookAt(cam.position.x + dir.x, cam.position.y + dir.y, cam.position.z + dir.z);
      cam.rotateZ(-phys.roll * 0.4);
      cam.fov = 68;
    } else if (this.mode === 'chase' || this.mode === 'near') {
      // follow behind the combination; heading blends to trailer when attached
      const target = this._v;
      let baseH = h;
      if (t && this.mode === 'chase') baseH = h - wrapAngle(h - t.h) * 0.55;
      if (phys.v < -0.5) baseH += 0; // keep behind even when reversing
      this.camH = snap ? baseH : dampAngle(this.camH, baseH, 2.5, dt);
      if (this.idle > 3 && !look.active) { this.yaw = damp(this.yaw, 0, 1.5, dt); this.pitch = damp(this.pitch, 0, 1.5, dt); }
      this.pitch = clamp(this.pitch, -0.35, 1.1);
      const d = this.dist[this.mode];
      const yaw = this.camH + Math.PI + this.yaw;
      const elev = (this.mode === 'chase' ? 0.3 : 0.42) + this.pitch;
      // aim ahead of the cab when driving forward (see the road over the trailer), at the trailer when reversing
      const rev = phys.v < -0.3 || phys.gear < 0;
      this.aim = snap ? (rev ? 0 : 1) : damp(this.aim === undefined ? 1 : this.aim, rev ? 0 : 1, 1.6, dt);
      let cx, czz;
      if (t && this.mode === 'chase') {
        const mx = (phys.x + t.kx) / 2 - Math.sin(t.h) * 2, mz = (phys.z + t.kz) / 2 - Math.cos(t.h) * 2;
        const fx = phys.x + sx * 6, fz = phys.z + cz * 6;
        cx = mx + (fx - mx) * this.aim * 0.75; czz = mz + (fz - mz) * this.aim * 0.75;
      } else { cx = phys.x + sx * (2.5 + this.aim * 2); czz = phys.z + cz * (2.5 + this.aim * 2); }
      target.set(cx, 2.0 + (phys.y || 0), czz);
      const desired = this._w.set(target.x + Math.sin(yaw) * Math.cos(elev) * d, target.y + Math.sin(elev) * d + 1.5, target.z + Math.cos(yaw) * Math.cos(elev) * d);
      if (snap) this.pos.copy(desired); else this.pos.lerp(desired, 1 - Math.exp(-8 * dt));
      this.pos.y = Math.max(0.6, this.pos.y);
      cam.position.copy(this.pos);
      if (snap) this.look.copy(target); else this.look.lerp(target, 1 - Math.exp(-10 * dt));
      cam.lookAt(this.look);
      cam.fov = 60;
    } else if (this.mode === 'goal') {
      // "get out and look": standing next to the rig at eye height, orbit around the trailer rear
      let px, pz;
      if (t) { px = t.kx - Math.sin(t.h) * 10; pz = t.kz - Math.cos(t.h) * 10; } else { px = phys.x - sx * 1.5; pz = phys.z - cz * 1.5; }
      if (snap) { this.yaw = 0; this.pitch = 0; this.dist.goal = 11; }
      const d = this.dist.goal || 11;
      const yaw = (t ? t.h : h) + Math.PI * 0.75 + this.yaw;
      cam.position.set(px + Math.sin(yaw) * d, 1.7, pz + Math.cos(yaw) * d);
      this.pitch = clamp(this.pitch, -0.6, 0.4);
      cam.lookAt(px, 1.0 + this.pitch * 4, pz);
      cam.fov = 62;
    } else if (this.mode === 'top') {
      const cx = t ? (phys.x + t.ax) / 2 : phys.x, czz = t ? (phys.z + t.az) / 2 : phys.z;
      this.yaw = this.idle > 3 ? damp(this.yaw, 0, 1.5, dt) : this.yaw;
      const d = this.dist.top;
      this.pos.set(cx, d, czz - 0.01);
      cam.position.copy(this.pos);
      cam.up.set(Math.sin(h + this.yaw), 0, Math.cos(h + this.yaw));
      cam.lookAt(cx, 0, czz);
      cam.up.set(0, 1, 0);
      cam.fov = 55;
    } else if (this.mode === 'reverse') {
      // camera on the rear of the trailer (or tractor) looking back
      let px, pz, ph;
      if (t) { ph = t.h; px = t.kx - Math.sin(ph) * (13.6 - 1.6 + 0.2); pz = t.kz - Math.cos(ph) * (13.6 - 1.6 + 0.2); }
      else { ph = h; px = phys.x - sx * (phys.ro + 0.2); pz = phys.z - cz * (phys.ro + 0.2); }
      this.yaw = clamp(this.yaw, -1.2, 1.2);
      const yaw = ph + Math.PI + this.yaw;
      cam.position.set(px, t ? 4.1 : 2.2, pz);
      cam.lookAt(px + Math.sin(yaw) * 10, 0.2 + this.pitch * 5, pz + Math.cos(yaw) * 10);
      cam.fov = 85;
    } else {
      // cinematic: roadside camera that relocates ahead of the truck
      this.cineT -= dt;
      const dx = this.cinePos.x - phys.x, dz = this.cinePos.z - phys.z;
      if (this.cineT <= 0 || dx * dx + dz * dz > 70 * 70 || snap) {
        const ahead = 35 + Math.abs(phys.v) * 2.5;
        const side = (Math.random() < 0.5 ? -1 : 1) * (8 + Math.random() * 6);
        this.cinePos.set(phys.x + sx * ahead + cz * side, 1.6 + Math.random() * 5, phys.z + cz * ahead - sx * side);
        this.cineT = 7;
      }
      cam.position.copy(this.cinePos);
      this.look.lerp(this._v.set(phys.x - sx * 4, 2, phys.z - cz * 4), snap ? 1 : 1 - Math.exp(-6 * dt));
      cam.lookAt(this.look);
      cam.fov = 40;
    }
    cam.updateProjectionMatrix();
  }

  // orbit for menus/garage
  orbit(dt, center, radius, height, speed) {
    this.cineT += dt * speed;
    this.cam.position.set(center.x + Math.sin(this.cineT) * radius, center.y + height, center.z + Math.cos(this.cineT) * radius);
    this.cam.lookAt(center);
    this.cam.fov = 50; this.cam.near = 0.15;
    this.cam.updateProjectionMatrix();
  }
}
