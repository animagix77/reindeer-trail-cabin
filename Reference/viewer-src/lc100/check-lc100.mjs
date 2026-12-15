import {test} from 'node:test';
import assert from 'node:assert/strict';
import {Box3, Vector3} from 'three';
import {createLC100} from './drive.js';
import {VEHICLE_SETUP} from './vehicle-spec.mjs';
import fs from 'node:fs/promises';
import {GLTFLoader} from 'three/addons/loaders/GLTFLoader.js';
import {prepareLC100} from './model.js';

// Keep the shipped mesh, hierarchy, optical circuits and axle metadata.
// Node does not decode browser image textures; verify their embedded buffers.
async function loadRig() {
  const bytes = await fs.readFile(new URL('../../../Website/media/drive/lc100.glb', import.meta.url));
  const len = bytes.readUInt32LE(12);
  const manifest = JSON.parse(bytes.subarray(20, 20 + len));
  assert(
    manifest.images.length >= 7 &&
      manifest.images.every(image => !image.uri && manifest.bufferViews[image.bufferView])
  );
  manifest.materials = manifest.materials.map(({name, alphaMode}) => ({name, alphaMode}));
  delete manifest.images;
  delete manifest.samplers;
  delete manifest.textures;
  const json = Buffer.from(JSON.stringify(manifest));
  const chunk = Buffer.alloc(Math.ceil(json.length / 4) * 4, 32);
  json.copy(chunk);
  const glb = Buffer.concat([bytes.subarray(0, 20), chunk, bytes.subarray(20 + len)]);
  glb.writeUInt32LE(glb.length, 8);
  glb.writeUInt32LE(chunk.length, 12);
  const data = await new GLTFLoader().parseAsync(
    glb.buffer.slice(glb.byteOffset, glb.byteOffset + glb.length),
    ''
  );
  return prepareLC100(data.scene);
}

const advance = (car, time, input, hz = 60) => {
  for (let i = 0; i < time * hz; i++) car.step(1 / hz, input);
};
const near = (actual, expected, tolerance = 0.001) =>
  assert(
    Math.abs(actual - expected) < tolerance,
    'expected ' + expected + ' ± ' + tolerance + ', received ' + actual
  );

test('The original LC100 rig parks on its tires and animates the steering, links and lamps', async t => {
  const truck = await loadRig();
  near(new Box3().setFromObject(truck, true).min.y, 0);
  let calls = 0;
  const lamps = new Map();
  truck.traverseVisible(o => {
    if (!o.isMesh) return;
    lamps.set(o.material.name, o.material);
    calls++;
  });
  assert(calls < 170);
  const car = await createLC100({truck});
  t.after(() => car.dispose());
  near(car.physics.rb.mass(), 2450, 0.1);
  const wheel = truck.getObjectByName('Roll_FL');
  const suspension = truck.getObjectByName('Susp_FL');
  const axle = truck.getObjectByName('RearAxleArt');
  const world = new Vector3();
  near(wheel.getWorldPosition(world).y, VEHICLE_SETUP.wheelRadius);
  const rest = suspension.position.y;
  car.setHeadlights(true);
  assert(lamps.get('Astra • faceted headlight reflector').emissiveIntensity > 1);
  advance(car, 1, {gas: 1, turn: 0.6});
  assert(Math.abs(wheel.rotation.x) > 0.1);
  assert(truck.getObjectByName('Steer_FL').rotation.y > 0.1);
  assert(Math.abs(axle.rotation.z) > 0.001);
  assert(suspension.position.y < rest);
  assert(car.yaw > 0 && car.position.x < 0 && car.position.z < 0);
  advance(car, 1, {brake: 1});
  assert(lamps.get('Rear lamps / ruby reflector cells').emissiveIntensity > 1);
  advance(car, 1, {reverse: true});
  assert(car.speed < -0.5);
  assert.equal(car.gear, -1);
  assert(lamps.get('LC100 reverse lens').emissiveIntensity > 1);
  car.reset();
  near(wheel.getWorldPosition(world).y, VEHICLE_SETUP.wheelRadius);
  assert.equal(lamps.get('LC100 reverse lens').emissiveIntensity, 0);
  near(car.speed, 0);
  assert.equal(car.physics.marks.length, 0);
  assert.equal(car.physics.damageEvents.length, 0);
});

test('The 120 Hz automatic and wheel solver agree at 30, 60 and 144 Hz, across terrain seams', async t => {
  const samples = [];
  for (const hz of [30, 60, 144]) {
    const car = await createLC100({height: () => 183, spawn: {x: 1620, z: -923, yaw: Math.PI / 2}});
    t.after(() => car.dispose());
    advance(car, 10, {gas: 1}, hz);
    assert(car.speed > 21 && car.speed < 22.6);
    assert(car.position.x < 1490);
    near(car.yaw, Math.PI / 2);
    near(car.position.y, 183.806, 0.01);
    assert(car.gear >= 3 && car.rpm > 1100 && car.rpm <= 5200);
    assert(car.physics.tyres.every(w => w.contact));
    assert.equal(car.physics.world.colliders.len(), 10);
    assert.equal(car.physics.marks.length, 256);
    advance(car, 4, {brake: true}, hz);
    assert(Math.abs(car.speed) < 0.03);
    samples.push(car.position.clone());
  }
  for (const p of samples) near(p.distanceTo(samples[0]), 0);
});

test('Road grip, snow and per-wheel surface loading affect slip and stopping distance', async t => {
  const distances = [];
  for (const kind of ['asphalt', 'snow']) {
    const car = await createLC100({surface: () => kind});
    t.after(() => car.dispose());
    advance(car, 0.5, {gas: true});
    assert.equal(car.physics.tyres[0].audioSurface.snow, kind === 'snow' ? 1 : 0);
    assert(kind === 'snow' ? car.physics.tyres[0].slip > 1 : car.physics.tyres[0].slip < 1);
    advance(car, 6, {gas: true});
    const start = car.position.clone();
    advance(car, 6, {brake: true});
    assert(Math.abs(car.speed) < 0.1);
    distances.push(start.distanceTo(car.position));
  }
  assert(distances[1] > 1.3 * distances[0]);
  const car = await createLC100({surface: x => (x < 0 ? {kind: 'gravel', wet: 0.5} : 'grass')});
  t.after(() => car.dispose());
  const [left, right] = car.physics.tyres;
  assert.equal(left.audioSurface.wet, 0.5);
  assert.equal(left.audioSurface.gravel, 1);
  assert.equal(right.grass, 1);
  assert.equal(right.audioSurface.gravel, 0);
});

test('Active boxes stream in once from a large map, stop the body and leave no stale rays on reset', async t => {
  const colliders = Array.from({length: 1200}, (_, i) => ({
    x: i * 5,
    z: -48,
    width: 4,
    depth: 1,
    y: 1,
    height: 2,
    yaw: 0
  }));
  const car = await createLC100({colliders});
  t.after(() => car.dispose());
  assert.equal(car.physics.wallHandles.size, 0);
  advance(car, 7, {gas: 1});
  assert(car.physics.wallHandles.size > 0 && car.physics.wallHandles.size < 15);
  assert(car.position.z > -46 && car.position.z < -44);
  assert(car.physics.damageEvents.length > 0 && car.physics.soundEvents.some(event => event.crash));
  car.reset({x: 1000, z: 1000, yaw: Math.PI});
  assert.equal(car.physics.wallHandles.size, 0);
  assert(car.physics.tyres.every(w => w.contact));
  advance(car, 1, {gas: 0.7});
  assert(car.position.z > 1001);
});

test('Grade changes pitch and ride height, and low range preserves the crawl governor', async t => {
  const height = (x, z) => 0.04 * x - 0.075 * z;
  const car = await createLC100({height});
  t.after(() => car.dispose());
  assert(car.forward.y > 0.06);
  assert(car.physics.setRange('LO'));
  assert(car.physics.setCenterLock(true));
  advance(car, 4, {gas: true});
  assert(car.speed > 1 && car.speed < 3.6);
  assert.equal(car.physics.setRange('HI'), false);
  const {x, y, z} = car.position;
  near(y, height(x, z) + 0.806, 0.035);
  assert(car.physics.tyres.every(w => w.contact));
});

test('Handbrake locks the rear wheels and lets the fronts keep turning on a supplied mesh', async t => {
  const car = await createLC100({
    colliders: [
      {
        vertices: Float32Array.from([-100, 0, -100, 100, 0, -100, -100, 0, 100, 100, 0, 100]),
        indices: Uint32Array.from([0, 2, 1, 1, 2, 3])
      }
    ]
  });
  t.after(() => car.dispose());
  assert.equal(car.physics.world.colliders.len(), 2);
  advance(car, 2.5, {gas: true});
  const speed = car.speed;
  advance(car, 0.5, {turn: 1, handbrake: true});
  const [fl, fr, rl, rr] = car.physics.tyres;
  assert(car.speed > 0 && car.speed < speed && car.yaw > 0.2);
  assert(fl.omega > 10 && fr.omega > 10 && rl.omega === 0 && rr.omega === 0);
  assert(car.physics.handbrakeSlip > 0.9);
  advance(car, 1.5, {gas: 0.25});
  assert(rl.omega > 10 && rr.omega > 10 && car.physics.handbrakeSlip < 0.01);
});

test('Smallwood driveway joins the surveyed road at the correct height and orientation', async t => {
  const {survey} = await import('../smallwood/survey.js');
  const {parcels} = await import('../smallwood/village.js');
  const {forest} = await import('../smallwood/woods.js');
  const base = new URL('../../../Website/media/smallwood/', import.meta.url);
  const town = JSON.parse(await fs.readFile(new URL('town.json', base), 'utf8'));
  const binary = await fs.readFile(new URL('height.bin', base));
  const map = survey(town, new Int16Array(binary.buffer, binary.byteOffset, binary.byteLength / 2));
  const {grid, colliders} = parcels(town, map, true);
  const trees = forest(map, grid);
  const car = await createLC100({...map, colliders, nearbyTrees: trees.nearbyTrees});
  t.after(() => car.dispose());
  assert(car.physics.wallHandles.size > 0 && car.physics.wallHandles.size < colliders.length);
  near(car.yaw, map.spawn.yaw, 0.001);
  near(car.position.y, map.spawn.y + 0.806, 0.01);
  const {position: p} = car;
  assert(map.nearest(p.x, p.z).distance > 8);
  advance(car, 3, {gas: 0.8});
  const road = map.nearest(p.x, p.z, car.yaw);
  assert(road.distance < road.width / 2);
  assert.equal(map.surface(p.x, p.z), 'asphalt');
  near(p.y, map.height(p.x, p.z) + 0.806, 0.05);
  assert(car.physics.tyres.every(w => w.contact));
  car.reset(road);
  advance(car, 3, {gas: 1});
  assert(map.nearest(p.x, p.z).distance < 1.2);
  assert(car.speed > 4 && car.physics.tyres.every(w => w.contact));
  assert.equal(car.physics.damageEvents.length, 0);
});

test('Nearby trees use stable round colliders between streamed tiles', async t => {
  let calls = 0;
  function nearbyTrees() {
    calls++;
    const tree = {x: 3, y: 2, z: -26, height: 4, radius: 0.3};
    return [tree, {...tree}, {...tree, x: 120}];
  }
  const car = await createLC100({nearbyTrees, spawn: {x: 3, z: 2}});
  t.after(() => car.dispose());
  assert.equal(car.physics.wallHandles.size, 0);
  advance(car, 2, {gas: true});
  const [handle] = car.physics.wallHandles;
  assert.equal(car.physics.wallHandles.size, 1);
  near(car.physics.world.getCollider(handle).radius(), 0.3);
  advance(car, 2, {gas: true});
  assert(car.position.z > -24 && car.position.z < -23);
  assert(car.physics.wallHandles.has(handle));
  assert.equal(calls, 3);
  car.reset({x: 400, z: 400});
  assert.equal(car.physics.wallHandles.size, 0);
});

test('Engine tone follows the automatic shift, fades on mute and tolerates missing or blocked audio', async t => {
  const {driveAudio, engineVoice} = await import('./audio.js');
  const idle = engineVoice({rpm: 720, load: 0, shiftMix: 0, shiftTime: 0});
  const loaded = engineVoice({rpm: 3000, load: 1, shiftMix: 0, shiftTime: 0});
  const shifting = engineVoice({rpm: 3000, load: 1, shiftMix: 1, shiftTime: 0.1});
  assert.equal(idle.fundamental, 48);
  assert.equal(loaded.fundamental, 200);
  assert(shifting.gains[0] < loaded.gains[0] && shifting.pitchResponse < loaded.pitchResponse);

  const descriptor = Object.getOwnPropertyDescriptor(globalThis, 'AudioContext');
  t.after(() => {
    if (descriptor) Object.defineProperty(globalThis, 'AudioContext', descriptor);
    else delete globalThis.AudioContext;
  });
  const audio = driveAudio();
  delete globalThis.AudioContext;
  assert.equal(await audio.enable(true), false);
  const oscillators = [],
    gains = [];
  let blocked = true,
    closed = 0;
  const param = () => ({
    events: [],
    cancelScheduledValues() {
      this.events = [];
    },
    setTargetAtTime(v, time) {
      this.events.push([v, time]);
    }
  });
  globalThis.AudioContext = class {
    state = 'suspended';
    currentTime = 3;
    createGain() {
      const gain = param();
      gains.push(gain);
      return {gain, connect() {}};
    }
    createBiquadFilter() {
      return {frequency: param(), Q: param(), connect() {}};
    }
    createOscillator() {
      const osc = {
        frequency: param(),
        connect() {},
        start() {},
        stop() {
          this.stopped = true;
        },
        disconnect() {}
      };
      oscillators.push(osc);
      return osc;
    }
    async resume() {
      if (blocked) throw new Error('Blocked playback');
      this.state = 'running';
    }
    async close() {
      closed++;
      this.state = 'closed';
    }
  };
  assert.equal(await audio.enable(true), false);
  assert.equal(closed, 1);
  blocked = false;
  oscillators.length = gains.length = 0;
  assert.equal(await audio.enable(true), true);
  const car = await createLC100();
  t.after(() => car.dispose());
  advance(car, 1, {gas: 0.8});
  audio.update(car, 1 / 60);
  assert.equal(oscillators.length, 4);
  oscillators.forEach(({frequency}, i) => near(frequency.events[0][0], (car.rpm * (i + 1)) / 15));
  assert(gains[0].events[0][0] > 0);
  assert(gains[0].events[1][0] === 0 && gains[0].events[1][1] > 3);
  await audio.enable(false);
  audio.update(car, 1 / 60);
  assert.equal(gains[0].events[0][0], 0);
  audio.dispose();
  assert(oscillators.every(o => o.stopped));
  assert.equal(closed, 2);
  assert.equal(await audio.enable(true), false);
});
