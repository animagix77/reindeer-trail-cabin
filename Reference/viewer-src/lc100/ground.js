// Keep a small set of real collision tiles beneath the truck. Coordinates
// and diagonals match the near-field Smallwood render mesh, including seams.
import RAPIER from '@dimforge/rapier3d-compat';

const size = 16,
  side = size + 1;
const faces = new Uint32Array(size * size * 6);
for (let z = 0, k = 0; z < size; z++)
  for (let x = 0; x < size; x++) {
    const i = x + z * side;
    faces.set([i, i + side, i + 1, i + 1, i + side, i + side + 1], k);
    k += 6;
  }
const grid = x => Math.floor(x / size);
const key = (x, z) => x + ',' + z;

function groundTile(height, cx, cz) {
  const x0 = cx * size,
    z0 = cz * size;
  const vertices = new Float32Array(side * side * 3);
  for (let z = 0, i = 0; z < side; z++)
    for (let x = 0; x < side; x++) {
      const y = height(x + x0, z + z0);
      if (!Number.isFinite(y)) throw new Error('Invalid terrain height at ' + [x + x0, z + z0]);
      vertices[i++] = x;
      vertices[i++] = y;
      vertices[i++] = z;
    }
  return RAPIER.ColliderDesc.trimesh(vertices, faces, RAPIER.TriMeshFlags.FIX_INTERNAL_EDGES).setTranslation(
    x0,
    0,
    z0
  );
}

function obstacle({x, y, z, width, height, depth, radius, yaw = 0}) {
  if (radius > 0) return RAPIER.ColliderDesc.cylinder(height / 2, radius).setTranslation(x, y, z);
  return RAPIER.ColliderDesc.cuboid(width / 2, height / 2, depth / 2)
    .setTranslation(x, y, z)
    .setRotation({x: 0, y: Math.sin(yaw / 2), z: 0, w: Math.cos(yaw / 2)});
}

export function buildGround(world, height, colliders, wallHandles, nearbyTrees) {
  const tiles = new Map(),
    boxes = new Map(),
    active = new Map();
  // Broad-phase grid stores each building once per overlapped cell. A building
  // that spans multiple active tiles still gets just one physical collider.
  for (const item of colliders) {
    if (item.vertices) {
      const desc = RAPIER.ColliderDesc.trimesh(
        item.vertices,
        item.indices,
        RAPIER.TriMeshFlags.FIX_INTERNAL_EDGES
      );
      world.createCollider(desc);
      continue;
    }
    const {x, y, z, width, depth} = item;
    if (
      ![x, y, z, width, depth, item.height].every(Number.isFinite) ||
      Math.min(width, depth, item.height) <= 0
    )
      throw new Error('Invalid LC100 obstacle at ' + [x, y, z]);
    const radius = 0.5 * Math.hypot(width, depth);
    for (let i = grid(x - radius); i <= grid(x + radius); i++)
      for (let j = grid(z - radius); j <= grid(z + radius); j++) {
        const id = key(i, j);
        if (!boxes.has(id)) boxes.set(id, []);
        boxes.get(id).push(item);
      }
  }
  let lastX, lastZ;
  function refresh(x, z) {
    const cx = grid(x),
      cz = grid(z);
    if (cx === lastX && cz === lastZ) return;
    lastX = cx;
    lastZ = cz;
    const nearby = new Set(),
      wanted = new Map();
    for (let i = cx - 1; i <= cx + 1; i++)
      for (let j = cz - 1; j <= cz + 1; j++) {
        const id = key(i, j);
        nearby.add(id);
        if (height && !tiles.has(id)) tiles.set(id, world.createCollider(groundTile(height, i, j)));
        for (const box of boxes.get(id) ?? []) wanted.set(box, box);
      }
    // The procedural forest extends far outside the simulated tiles. Stable
    // trunk positions keep existing contacts alive across cell boundaries.
    if (nearbyTrees) {
      for (const tree of nearbyTrees(x, z)) {
        if (Math.abs(grid(tree.x) - cx) > 1 || Math.abs(grid(tree.z) - cz) > 1) continue;
        wanted.set(key(tree.x, tree.z), tree);
      }
    }
    for (const [id, c] of tiles)
      if (!nearby.has(id)) {
        world.removeCollider(c, false);
        tiles.delete(id);
      }
    for (const [id, c] of active)
      if (!wanted.has(id)) {
        wallHandles.delete(c.handle);
        world.removeCollider(c, false);
        active.delete(id);
      }
    for (const [id, box] of wanted)
      if (!active.has(id)) {
        const c = world.createCollider(obstacle(box));
        wallHandles.add(c.handle);
        active.set(id, c);
      }
  }
  return {refresh};
}
