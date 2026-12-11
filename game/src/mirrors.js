// Functional side mirrors: two mirror cameras rendered to textures, shown as large HUD mirrors
// and on the 3D mirror glass of the cab. Views follow the trailer in tight turns.
import * as THREE from 'three';
import { clamp } from './util.js';

const VERT = `varying vec2 vUv; void main(){ vUv = uv; gl_Position = projectionMatrix * modelViewMatrix * vec4(position,1.0); }`;
const FRAG = `
uniform sampler2D map; uniform vec2 size; uniform float radius; uniform float side;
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
  col = mix(col, vec3(0.32,0.34,0.37), edge * (1.0 - smoothstep(-0.5, 0.5, d)));
  // subtle glass reflection
  col += vec3(0.04) * smoothstep(0.6, 1.0, 1.0 - vUv.y + vUv.x * side * 0.2);
  gl_FragColor = vec4(col, 1.0 - smoothstep(-0.5, 0.5, d));
}`;

export class Mirrors {
  constructor(renderer) {
    this.renderer = renderer;
    this.res = 512;
    this.rtL = this.makeRT(); this.rtR = this.makeRT();
    this.camL = new THREE.PerspectiveCamera(30, 0.75, 0.3, 400);
    this.camR = new THREE.PerspectiveCamera(30, 0.75, 0.3, 400);
    this.overlay = new THREE.Scene();
    this.ortho = new THREE.OrthographicCamera(0, 1, 1, 0, -1, 1);
    this.quadL = this.makeQuad(this.rtL, 1); this.quadR = this.makeQuad(this.rtR, -1);
    this.overlay.add(this.quadL, this.quadR);
    this.frame = 0;
    this.visible = true;
    this.rect = { w: 150, h: 120 };
    this.followL = 0; this.followR = 0;
    this._v = new THREE.Vector3();
  }
  makeRT() {
    return new THREE.WebGLRenderTarget(this.res, Math.round(this.res * 0.8), { type: THREE.HalfFloatType, depthBuffer: true });
  }
  makeQuad(rt, side) {
    const mat = new THREE.ShaderMaterial({
      uniforms: { map: { value: rt.texture }, size: { value: new THREE.Vector2(100, 100) }, radius: { value: 14 }, side: { value: side } },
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
    this.rtL.setSize(res, Math.round(res * 0.8)); this.rtR.setSize(res, Math.round(res * 0.8));
  }
  layout(W, H) {
    // big mirrors in the top corners, scaled to screen
    const h = Math.round(clamp(H * 0.34, 90, 240));
    const w = Math.round(h * 1.25);
    const m = Math.round(H * 0.025);
    this.rect = { w, h };
    this.ortho.left = 0; this.ortho.right = W; this.ortho.top = H; this.ortho.bottom = 0; this.ortho.updateProjectionMatrix();
    this.quadL.scale.set(w, h, 1); this.quadL.position.set(m + w / 2, H - m - h / 2, 0);
    this.quadR.scale.set(w, h, 1); this.quadR.position.set(W - m - w / 2, H - m - h / 2, 0);
    for (const q of [this.quadL, this.quadR]) q.material.uniforms.size.value.set(w, h);
    this.camL.aspect = this.camR.aspect = w / h;
    this.camL.fov = this.camR.fov = 30;
    this.camL.updateProjectionMatrix(); this.camR.updateProjectionMatrix();
    this.screenRects = { L: { x: m, y: m, w, h }, R: { x: W - m - w, y: m, w, h } };
  }
  update(dt, phys, tm) {
    // place cameras at mirror glass, looking backwards, toed out; follow trailer swing
    tm.body.updateWorldMatrix(true, false);
    const phi = phys.articulation;
    this.followL += (clamp(phi, 0, 1.2) * 0.65 - this.followL) * Math.min(1, dt * 3);
    this.followR += (clamp(-phi, 0, 1.2) * 0.65 - this.followR) * Math.min(1, dt * 3);
    const h = phys.h;
    const set = (cam, pos, heading) => {
      this._v.copy(pos).applyMatrix4(tm.body.matrixWorld);
      cam.position.copy(this._v);
      cam.lookAt(this._v.x + Math.sin(heading) * 10, this._v.y - 0.9, this._v.z + Math.cos(heading) * 10);
    };
    set(this.camL, tm.mirror.posL, h + Math.PI - 0.2 - this.followL);
    set(this.camR, tm.mirror.posR, h + Math.PI + 0.2 + this.followR);
  }
  render(scene, tm, every = 1) {
    const r = this.renderer;
    this.frame++;
    const hideL = tm.mirror.L, hideR = tm.mirror.R;
    hideL.visible = false; hideR.visible = false;
    const prevFog = scene.fog ? scene.fog.far : 0;
    if (every <= 1 || this.frame % 2 === 0) { r.setRenderTarget(this.rtL); r.render(scene, this.camL); }
    if (every <= 1 || this.frame % 2 === 1) { r.setRenderTarget(this.rtR); r.render(scene, this.camR); }
    r.setRenderTarget(null);
    hideL.visible = true; hideR.visible = true;
    if (scene.fog) scene.fog.far = prevFog;
  }
  drawOverlay() {
    if (!this.visible) return;
    this.renderer.render(this.overlay, this.ortho);
  }
}
