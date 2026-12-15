// Judge Dean LLC — on-demand LC100 Drive simulation for The Reindeer Trail.
// Coordinates are Three.js metres, Y up, forward -Z. The yaw angle turns left.
import {Vector3} from 'three';
import {DrivePhysics, RAPIER} from './physics.mjs';
import {buildGround} from './ground.js';
import {bindRig} from './rig.js';
import {clamp} from './terrain.mjs';

const dt = 1 / 120;
let ready;
const pavement = () => 'asphalt',
  level = () => 0;

export async function createLC100({
  truck,
  spawn = {x: 0, z: 0, yaw: 0},
  height,
  surface = pavement,
  colliders = [],
  nearbyTrees,
  headlights = false
} = {}) {
  ready ??= RAPIER.init();
  await ready;
  const physics = new DrivePhysics(surface);
  const position = new Vector3(),
    forward = new Vector3();
  const sample = height ?? (colliders.some(c => c.vertices) ? null : level);
  let rig,
    ground,
    remainder = 0,
    alive = true;

  function sync() {
    position.copy(physics.position());
    forward.copy(physics.forward());
    rig?.pose(physics, headlights);
  }
  function step(seconds, input = {}) {
    if (!alive || !Number.isFinite(seconds) || seconds <= 0) return;
    // Cap backlogged time after tab stalls. Each substep still uses the
    // original 120 Hz contact, suspension, driveline and engine equations.
    remainder += Math.min(seconds, 0.125);
    const turn = Number.isFinite(input.turn) ? clamp(input.turn, -1, 1) : 0;
    const controls = {...input, turn};
    while (remainder + 1e-10 >= dt) {
      const p = physics.position();
      ground.refresh(p.x, p.z);
      physics.step(dt, controls);
      remainder -= dt;
    }
    sync();
  }
  function reset(at = spawn) {
    if (!alive) return;
    const {x = 0, z = 0, y = sample?.(x, z) ?? 0, yaw = 0} = at;
    if (![x, y, z, yaw].every(Number.isFinite)) throw new Error('Invalid LC100 start');
    ground.refresh(x, z);
    physics.reset(x, z, y, yaw);
    // Settle the suspension before showing the truck. The same sequence is
    // used at the start of the LC100 expedition.
    for (let i = 0; i < 240; i++) physics.step(dt, {brake: true, turn: 0});
    physics.rb.setLinvel({x: 0, y: 0, z: 0}, true);
    physics.rb.setAngvel({x: 0, y: 0, z: 0}, true);
    physics.lighting.braking = false;
    physics.speed = physics.travel = 0;
    physics.marks.length = physics.soundEvents.length = physics.damageEvents.length = 0;
    remainder = 0;
    sync();
  }
  function dispose() {
    if (!alive) return;
    alive = false;
    physics.dispose();
  }
  try {
    rig = truck ? bindRig(truck) : null;
    ground = buildGround(physics.world, sample, colliders, physics.wallHandles, nearbyTrees);
    reset();
  } catch (error) {
    dispose();
    throw error;
  }
  return {
    truck,
    physics,
    position,
    forward,
    step,
    reset,
    dispose,
    setHeadlights(value) {
      headlights = !!value;
      rig?.illuminate(headlights, physics.lighting);
    },
    get yaw() {
      return Math.atan2(-forward.x, -forward.z);
    },
    get speed() {
      return physics.speed;
    },
    get rpm() {
      return physics.powertrain.rpm;
    },
    get gear() {
      return physics.lighting.reversing ? -1 : physics.powertrain.gear;
    }
  };
}
