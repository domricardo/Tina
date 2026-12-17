// Functional side mirrors like a real truck: each side has a flat main mirror (top) and a
// wide-angle mirror (bottom) rendered into one texture, shown as large HUD mirrors and on the
// 3D mirror glass. Mirrors are adjustable by dragging; optional trailer-follow assist.
import * as THREE from 'three';
import { clamp } from './util.js';

const SPLIT = 0.36; // fraction of the height used by the wide-angle mirror (bottom)
const VERT = `varying vec2 vUv; void main(){ vUv = uv; gl_Position = projectionMatrix * modelViewMatrix * vec4(position,1.0); }`;
const FRAG = `
uniform sampler2D map; uniform vec2 size; uniform float radius; uniform float side; uniform float split;
varying vec2 vUv;
void main(){
  vec2 p = vUv * size;
  vec2 q = abs(p - size * 0.5) - (size * 0.5 - radius);
  float d = length(max(q, 0.0)) + min(max(q.x, q.y), 0.0) - radius;
  if (d > 0.5) discard;
  vec4 c = texture2D(map, vec2(1.0 - vUv.x, vUv.y));
  gl_FragColor = vec4(c.rgb, 1.0);
  #include <tonemapping_fragment>
  #include <colorspace_fragment>
  float frame = smoothstep(-5.0, -3.5, d);
  float edge = smoothstep(-3.0, -1.5, d);
  vec3 col = mix(gl_FragColor.rgb, vec3(0.08,0.085,0.09), frame);
  // housing bar between main and wide-angle glass
  float sy = abs(p.y - size.y * split);
  col = mix(col, vec3(0.07,0.075,0.08), 1.0 - smoothstep(2.0, 3.5, sy));
  col = mix(col, vec3(0.32,0.34,0.37), edge * (1.0 - smoothstep(-0.5, 0.5, d)));
  col += vec3(0.04) * smoothstep(0.6, 1.0, 1.0 - vUv.y + vUv.x * side * 0.2);
  gl_FragColor = vec4(col, 1.0 - smoothstep(-0.5, 0.5, d));
}`;

export class Mirrors {
  constructor(renderer) {
    this.renderer = renderer;
    this.res = 512;
    this.rtL = this.makeRT(); this.rtR = this.makeRT();
    this.camL = new THREE.PerspectiveCamera(26, 1.6, 0.3, 260);
    this.camR = new THREE.PerspectiveCamera(26, 1.6, 0.3, 260);
    this.camLW = new THREE.PerspectiveCamera(40, 3, 0.2, 90);
    this.camRW = new THREE.PerspectiveCamera(40, 3, 0.2, 90);
    this.overlay = new THREE.Scene();
    this.ortho = new THREE.OrthographicCamera(0, 1, 1, 0, -1, 1);
    this.quadL = this.makeQuad(this.rtL, 1); this.quadR = this.makeQuad(this.rtR, -1);
    this.overlay.add(this.quadL, this.quadR);
    this.frame = 0;
    this.visible = true;
    this.rect = { w: 150, h: 120 };
    this.followL = 0; this.followR = 0;
    this.follow = false;
    this.adj = { L: { yaw: 0, pitch: 0 }, R: { yaw: 0, pitch: 0 } };
    this._v = new THREE.Vector3();
  }
  makeRT() {
    const h = Math.round(this.res * 0.9);
    // 8-bit sRGB target: the GPU encodes/decodes for free, half the bandwidth of a float target
    const rt = new THREE.WebGLRenderTarget(this.res, h, { type: THREE.UnsignedByteType, depthBuffer: true });
    rt.texture.colorSpace = THREE.SRGBColorSpace;
    return rt;
  }
  makeQuad(rt, side) {
    const mat = new THREE.ShaderMaterial({
      uniforms: { map: { value: rt.texture }, size: { value: new THREE.Vector2(100, 100) }, radius: { value: 14 }, side: { value: side }, split: { value: SPLIT } },
      vertexShader: VERT, fragmentShader: FRAG, transparent: true, depthTest: false, depthWrite: false,
    });
    mat.toneMapped = true;
    const m = new THREE.Mesh(new THREE.PlaneGeometry(1, 1), mat);
    m.frustumCulled = false;
    return m;
  }
  get textures() { return { L: this.rtL.texture, R: this.rtR.texture }; }
  setResolution(res) {
    if (res === this.res) return;
    this.res = res;
    this.rtL.setSize(res, Math.round(res * 0.9)); this.rtR.setSize(res, Math.round(res * 0.9));
  }
  setAdjust(a) { if (a) { this.adj.L = { ...this.adj.L, ...a.L }; this.adj.R = { ...this.adj.R, ...a.R }; } }
  drag(side, dx, dy) {
    const a = this.adj[side];
    a.yaw = clamp(a.yaw + dx * 0.0022, -0.3, 0.3);
    a.pitch = clamp(a.pitch - dy * 0.0022, -0.25, 0.2);
  }
  hit(x, y) {
    if (!this.screenRects || !this.visible) return null;
    for (const k of ['L', 'R']) { const r = this.screenRects[k]; if (x >= r.x && x <= r.x + r.w && y >= r.y && y <= r.y + r.h) return k; }
    return null;
  }
  layout(W, H, scale = 1) {
    // big mirror assemblies in the top corners, scaled to screen (smaller in the exterior views)
    const h = Math.round(clamp(H * 0.45 * scale, 80, 340));
    const w = Math.round(h * 1.0);
    const m = Math.round(H * 0.02);
    this.rect = { w, h };
    this.ortho.left = 0; this.ortho.right = W; this.ortho.top = H; this.ortho.bottom = 0; this.ortho.updateProjectionMatrix();
    this.quadL.scale.set(w, h, 1); this.quadL.position.set(m + w / 2, H - m - h / 2, 0);
    this.quadR.scale.set(w, h, 1); this.quadR.position.set(W - m - w / 2, H - m - h / 2, 0);
    for (const q of [this.quadL, this.quadR]) q.material.uniforms.size.value.set(w, h);
    this.camL.aspect = this.camR.aspect = w / (h * (1 - SPLIT));
    this.camLW.aspect = this.camRW.aspect = w / (h * SPLIT);
    for (const c of [this.camL, this.camR, this.camLW, this.camRW]) c.updateProjectionMatrix();
    this.screenRects = { L: { x: m, y: m, w, h }, R: { x: W - m - w, y: m, w, h } };
  }
  update(dt, phys, tm) {
    // cameras at the mirror glass looking backwards, toed out; optional trailer follow
    tm.body.updateWorldMatrix(true, false);
    const phi = phys.articulation;
    const fl = this.follow ? clamp(phi, 0, 1.2) * 0.65 : 0, fr = this.follow ? clamp(-phi, 0, 1.2) * 0.65 : 0;
    this.followL += (fl - this.followL) * Math.min(1, dt * 3);
    this.followR += (fr - this.followR) * Math.min(1, dt * 3);
    const h = phys.h;
    const set = (cam, pos, heading, pitch, drop) => {
      this._v.copy(pos).applyMatrix4(tm.body.matrixWorld);
      this._v.y += drop;
      cam.position.copy(this._v);
      cam.lookAt(this._v.x + Math.sin(heading) * 10, this._v.y + Math.tan(pitch) * 10, this._v.z + Math.cos(heading) * 10);
    };
    const A = this.adj;
    set(this.camL, tm.mirror.posL, h + Math.PI - 0.17 - this.followL - A.L.yaw, -0.085 + A.L.pitch, 0.12);
    set(this.camR, tm.mirror.posR, h + Math.PI + 0.17 + this.followR + A.R.yaw, -0.085 + A.R.pitch, 0.12);
    // wide-angle (class IV) mirrors: more toe-out and tilted down to show the trailer wheels and kerb
    set(this.camLW, tm.mirror.posL, h + Math.PI - 0.5 - this.followL * 0.5, -0.22, -0.35);
    set(this.camRW, tm.mirror.posR, h + Math.PI + 0.5 + this.followR * 0.5, -0.22, -0.35);
  }
  renderInto(rt, cam, wide) {
    const r = this.renderer, W = rt.width, H = rt.height, hw = Math.round(H * SPLIT);
    if (wide) { rt.viewport.set(0, 0, W, hw); rt.scissor.set(0, 0, W, hw); }
    else { rt.viewport.set(0, hw, W, H - hw); rt.scissor.set(0, hw, W, H - hw); }
    rt.scissorTest = true;
    r.setRenderTarget(rt);
    r.render(this.scene, cam);
  }
  render(scene, tm, every = 1) {
    const r = this.renderer;
    this.scene = scene;
    this.frame++;
    const f = this.frame;
    const hideL = tm.mirror.L, hideR = tm.mirror.R;
    hideL.visible = false; hideR.visible = false;
    // the cockpit interior is never seen in the mirrors, the outer cab shell is
    const iv = tm.interior ? tm.interior.visible : false, sv = tm.shell ? tm.shell.visible : true;
    if (tm.interior) tm.interior.visible = false;
    if (tm.shell) tm.shell.visible = true;
    // one main mirror per frame (each side at half the frame rate), wide-angle glasses at a quarter;
    // on low/medium everything runs at half that rate. Keeps the extra scene passes to ~1.5 per frame.
    const step = every <= 1 ? f : (f % 2 === 0 ? f / 2 : -1);
    if (step >= 0) {
      if (step % 2 === 0) this.renderInto(this.rtL, this.camL, false); else this.renderInto(this.rtR, this.camR, false);
      const wf = step % 4;
      if (wf === 1) this.renderInto(this.rtL, this.camLW, true);
      if (wf === 3) this.renderInto(this.rtR, this.camRW, true);
    }
    r.setRenderTarget(null);
    hideL.visible = true; hideR.visible = true;
    if (tm.interior) tm.interior.visible = iv;
    if (tm.shell) tm.shell.visible = sv;
  }
  drawOverlay() {
    if (!this.visible) return;
    this.renderer.render(this.overlay, this.ortho);
  }
}
