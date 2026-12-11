// Spatial tiling of static world geometry so frustum culling can skip what is off-screen.
// Instanced vegetation/props and large merged meshes cover the whole map with one bounding
// sphere, so without this they are drawn in full in every pass (main view, each mirror, shadow).
import * as THREE from 'three';

const key = (x, z, size) => Math.floor(x / size) + ',' + Math.floor(z / size);

function tileInstanced(im, size) {
  const n = im.count, groups = new Map(), m = new THREE.Matrix4(), p = new THREE.Vector3();
  for (let i = 0; i < n; i++) {
    im.getMatrixAt(i, m); p.setFromMatrixPosition(m);
    const k = key(p.x, p.z, size);
    let a = groups.get(k); if (!a) groups.set(k, a = []); a.push(i);
  }
  if (groups.size <= 1) return null;
  const out = [], c = new THREE.Color();
  for (const idx of groups.values()) {
    const t = new THREE.InstancedMesh(im.geometry, im.material, idx.length);
    idx.forEach((src, j) => {
      im.getMatrixAt(src, m); t.setMatrixAt(j, m);
      if (im.instanceColor) { im.getColorAt(src, c); t.setColorAt(j, c); }
    });
    t.castShadow = im.castShadow; t.receiveShadow = im.receiveShadow;
    t.layers.mask = im.layers.mask;
    t.computeBoundingSphere(); t.computeBoundingBox && t.computeBoundingBox();
    t.matrixAutoUpdate = false; t.updateMatrix();
    out.push(t);
  }
  return out;
}

function tileMesh(mesh, size) {
  const g = mesh.geometry, pos = g.attributes.position;
  const index = g.index ? g.index.array : null;
  const triCount = (index ? index.length : pos.count) / 3;
  const groups = new Map();
  for (let t = 0; t < triCount; t++) {
    let cx = 0, cz = 0;
    for (let k = 0; k < 3; k++) { const v = index ? index[t * 3 + k] : t * 3 + k; cx += pos.getX(v); cz += pos.getZ(v); }
    const kk = key(cx / 3, cz / 3, size);
    let a = groups.get(kk); if (!a) groups.set(kk, a = []); a.push(t);
  }
  if (groups.size <= 1) return null;
  const names = Object.keys(g.attributes);
  const out = [];
  for (const tris of groups.values()) {
    const remap = new Map(), newIdx = [];
    for (const t of tris) for (let k = 0; k < 3; k++) {
      const v = index ? index[t * 3 + k] : t * 3 + k;
      let r = remap.get(v); if (r === undefined) { r = remap.size; remap.set(v, r); }
      newIdx.push(r);
    }
    const ng = new THREE.BufferGeometry();
    const verts = [...remap.keys()];
    for (const nm of names) {
      const a = g.attributes[nm], is = a.itemSize, arr = new a.array.constructor(verts.length * is);
      verts.forEach((v, i) => { for (let c = 0; c < is; c++) arr[i * is + c] = a.array[v * is + c]; });
      ng.setAttribute(nm, new THREE.BufferAttribute(arr, is, a.normalized));
    }
    ng.setIndex(verts.length > 65535 ? new THREE.Uint32BufferAttribute(newIdx, 1) : new THREE.Uint16BufferAttribute(newIdx, 1));
    ng.computeBoundingSphere(); ng.computeBoundingBox();
    const t = new THREE.Mesh(ng, mesh.material);
    t.castShadow = mesh.castShadow; t.receiveShadow = mesh.receiveShadow;
    t.renderOrder = mesh.renderOrder; t.layers.mask = mesh.layers.mask;
    t.matrixAutoUpdate = false; t.updateMatrix();
    out.push(t);
  }
  return out;
}

// Replace large static meshes that are direct children of `scene` by tiles.
export function tileStatic(scene, { size = 160, minTris = 3000, skip = new Set() } = {}) {
  const I = new THREE.Matrix4();
  const todo = scene.children.filter(o => o.isMesh && !skip.has(o) && !o.isSkinnedMesh && o.visible && o.frustumCulled && !(o.material && o.material.isShaderMaterial));
  let replaced = 0, created = 0;
  for (const o of todo) {
    o.updateMatrix();
    if (!o.matrix.equals(I)) continue;
    if (Array.isArray(o.material)) continue;
    let tiles = null;
    if (o.isInstancedMesh) { if (o.count > 24) tiles = tileInstanced(o, size); }
    else {
      const g = o.geometry; if (!g || !g.attributes.position) continue;
      if (!g.boundingSphere) g.computeBoundingSphere();
      const tris = (g.index ? g.index.count : g.attributes.position.count) / 3;
      if (tris >= minTris && g.boundingSphere.radius > size) tiles = tileMesh(o, size);
    }
    if (!tiles) continue;
    scene.remove(o);
    if (!o.isInstancedMesh) o.geometry.dispose();
    for (const t of tiles) scene.add(t);
    replaced++; created += tiles.length;
  }
  return { replaced, created };
}
