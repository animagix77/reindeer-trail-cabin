// Judge Dean LLC — shared cabin/drive loader for the authored expedition LC100.
import {GLTFLoader} from 'three/addons/loaders/GLTFLoader.js';
import {Matrix4, Mesh} from 'three';
import {mergeGeometries} from 'three/addons/utils/BufferGeometryUtils.js';
import {fitTyreVisual} from './tyre-fit.mjs';
import {VEHICLE_SETUP} from './vehicle-spec.mjs';

// The doors stay latched. Only group opaque meshes within a rigid part,
// retaining the original named nodes and separate lenses for the lamp circuits.
function batch(part) {
  part.updateWorldMatrix(true, true);
  const inverse = part.matrixWorld.clone().invert(),
    buckets = new Map();
  part.traverseVisible(node => {
    const m = node.material,
      g = node.geometry;
    if (
      !node.isMesh ||
      !m ||
      Array.isArray(m) ||
      m.transparent ||
      node.children.length ||
      node.isSkinnedMesh ||
      node.isInstancedMesh ||
      /rear lamps/i.test(m.name)
    )
      return;
    const key = [m.uuid, !!g.index, ...Object.keys(g.attributes).sort()].join('|');
    if (!buckets.has(key)) buckets.set(key, []);
    buckets.get(key).push(node);
  });
  for (const group of buckets.values()) {
    if (group.length < 2) continue;
    const pieces = group.map(o =>
      o.geometry.clone().applyMatrix4(new Matrix4().multiplyMatrices(inverse, o.matrixWorld))
    );
    const geometry = mergeGeometries(pieces);
    for (const g of pieces) g.dispose();
    if (!geometry) continue;
    const mesh = new Mesh(geometry, group[0].material);
    mesh.name = 'LC100 fixed ' + mesh.material.name;
    mesh.castShadow = mesh.receiveShadow = true;
    part.add(mesh);
    for (const o of group) o.visible = false;
  }
}

export function prepareLC100(truck) {
  truck.name = 'LC100';
  const body = truck.getObjectByName('Body');
  if (!body || !truck.getObjectByName('RearAxleArt')) throw new Error('Missing LC100 body or rear axle');
  truck.traverse(o => {
    if (!o.isMesh) return;
    o.castShadow = !o.material.transparent;
    o.receiveShadow = true;
    if (o.material.transparent) o.material.depthWrite = false;
    // The reverse lights share their source material with the indicators.
    if (o.material.name === 'Rear lamps / clear reflector cells' && /reverse/i.test(o.name)) {
      o.material = o.material.clone();
      o.material.name = 'LC100 reverse lens';
    }
  });
  for (const corner of ['FL', 'FR', 'RL', 'RR']) {
    const pivot = truck.getObjectByName('Susp_' + corner);
    const roll = truck.getObjectByName('Roll_' + corner);
    if (!pivot || !roll || !truck.getObjectByName('Steer_' + corner))
      throw new Error('Missing LC100 wheel ' + corner);
    fitTyreVisual(roll);
    pivot.position.y = VEHICLE_SETUP.wheelRadius;
    batch(roll);
  }
  batch(body);
  truck.updateMatrixWorld(true);
  return truck;
}

export async function loadLC100(url = '../media/drive/lc100.glb') {
  return prepareLC100((await new GLTFLoader().loadAsync(url)).scene);
}
