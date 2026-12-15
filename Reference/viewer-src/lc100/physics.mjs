// Judge Dean LLC — LC100 Drive chassis, tyre forces, bump stops and contact feedback.
// Smallwood supplies the road contacts and obstacles in place of the beach world.
import {Powertrain} from './powertrain.mjs';
import {VEHICLE_SETUP} from './vehicle-spec.mjs';
import {BodyImpactContacts, ContactFeedback} from './contact-feedback.mjs';
import RAPIER from '@dimforge/rapier3d-compat';
import {clamp, smooth, tyreSurface} from './terrain.mjs';
import {RANGES, stepDriveline} from './drivetrain.mjs';
export {RAPIER};
// Keyboard buttons remain full travel; touch pedals supply bounded analog values.
export function pedalAmount(value) {
  return value === true ? 1 : typeof value === 'number' && Number.isFinite(value) ? clamp(value, 0, 1) : 0;
}
export const wheelLayout = [
  {name: 'FL', x: -0.962, z: -1.42, front: true},
  {name: 'FR', x: 0.962, z: -1.42, front: true},
  {name: 'RL', x: -0.962, z: 1.43, front: false},
  {name: 'RR', x: 0.962, z: 1.43, front: false}
];

// Use the impulse-weighted contact patch rather than the obstacle's origin.
// Rapier can enumerate either collider first; read the point on the truck in
// both cases. Its cuboid is aligned to the rigid body with an offset center.
function localImpact(manifold, flipped, chassis) {
  const point = {x: 0, y: 0, z: 0};
  let weight = 0;
  for (let i = 0; i < manifold.numContacts(); i++) {
    const impulse = manifold.contactImpulse(i);
    if (impulse <= 0) continue;
    const p = flipped ? manifold.localContactPoint2(i) : manifold.localContactPoint1(i);
    if (!p) continue;
    point.x += p.x * impulse;
    point.y += p.y * impulse;
    point.z += p.z * impulse;
    weight += impulse;
  }
  if (!weight) return null;
  const offset = chassis.translationWrtParent();
  point.x = point.x / weight + offset.x;
  point.y = point.y / weight + offset.y;
  point.z = point.z / weight + offset.z;
  return {point, normal: flipped ? manifold.localNormal2() : manifold.localNormal1()};
}

function normalSpeed(linear, angular, center, point, normal) {
  const x = point.x - center.x,
    y = point.y - center.y,
    z = point.z - center.z;
  return (
    (linear.x + angular.y * z - angular.z * y) * normal.x +
    (linear.y + angular.z * x - angular.x * z) * normal.y +
    (linear.z + angular.x * y - angular.y * x) * normal.z
  );
}
export class DrivePhysics {
  constructor(surface) {
    this.surface = surface;
    this.powertrain = new Powertrain();
    this.feedback = new ContactFeedback();
    this.soundEvents = [];
    this.world = new RAPIER.World({x: 0, y: -9.81, z: 0});
    this.world.timestep = 1 / 120;
    this.world.numSolverIterations = 8;
    this.rb = this.world.createRigidBody(
      RAPIER.RigidBodyDesc.dynamic()
        .setTranslation(0, 3, 0)
        .setLinearDamping(0.08)
        .setAngularDamping(0.7)
        .setCanSleep(false)
        .setCcdEnabled(true)
    );
    this.chassis = this.world.createCollider(
      RAPIER.ColliderDesc.cuboid(0.85, 0.47, 2.12)
        .setTranslation(0, 0.32, 0)
        .setMass(VEHICLE_SETUP.massKg)
        .setFriction(0.55),
      this.rb
    );
    this.vehicle = this.world.createVehicleController(this.rb);
    this.vehicle.indexUpAxis = 1;
    this.vehicle.setIndexForwardAxis = 2;
    this.steer = 0;
    this.handbrakeSlip = 0;
    this.speed = 0;
    this.travel = 0;
    this.time = 0;
    this.controls = {};
    this.lighting = {braking: false, reversing: false};
    this.range = 'HI';
    this.centerLocked = false;
    this.centerTransfer = 0;
    this.axleSlip = 0;
    this.tyres = wheelLayout.map(() => ({
      omega: 0,
      angle: 0,
      slip: 0,
      depth: 0,
      soft: 0,
      force: 0,
      travel: 0,
      contact: false,
      audioSurface: {sand: 0, snow: 0, mud: 0, gravel: 0, wet: 0, compaction: 0},
      audioLoad: 0,
      audioSpeed: 0,
      audioSlip: 0
    }));
    this.marks = [];
    for (let i = 0; i < 4; i++) {
      const w = wheelLayout[i];
      this.vehicle.addWheel(
        {x: w.x, y: 0.06, z: w.z},
        {x: 0, y: -1, z: 0},
        {x: -1, y: 0, z: 0},
        0.5,
        VEHICLE_SETUP.wheelRadius
      );
      this.vehicle.setWheelSuspensionStiffness(i, 21);
      this.vehicle.setWheelSuspensionCompression(i, 2.6);
      this.vehicle.setWheelSuspensionRelaxation(i, 3.5);
      this.vehicle.setWheelMaxSuspensionTravel(i, 0.36);
      this.vehicle.setWheelMaxSuspensionForce(i, 26000);
      this.vehicle.setWheelFrictionSlip(i, 1.75);
      this.vehicle.setWheelSideFrictionStiffness(i, 0.85);
    }
    this.wallHandles = new Set();
    this.damageContacts = new BodyImpactContacts();
    this.damageEvents = [];
  }
  reset(x, z, height, yaw) {
    this.contactDt = 0;
    this.powertrain.reset();
    this.feedback.reset(this.time);
    this.damageContacts.reset(this.time);
    this.damageEvents.length = 0;
    this.soundEvents = [];
    this.rb.setTranslation({x, y: height + 1.04, z}, true);
    this.rb.setRotation({x: 0, y: Math.sin(yaw / 2), z: 0, w: Math.cos(yaw / 2)}, true);
    this.rb.setLinvel({x: 0, y: 0, z: 0}, true);
    this.rb.setAngvel({x: 0, y: 0, z: 0}, true);
    this.rb.resetForces(true);
    this.rb.resetTorques(true);
    this.controls = {};
    this.lighting = {braking: false, reversing: false};
    this.speed = this.steer = this.handbrakeSlip = this.travel = this.centerTransfer = this.axleSlip = 0;
    this.marks = [];
    for (const w of this.tyres) {
      Object.assign(w, {
        omega: 0,
        angle: 0,
        slip: 0,
        travel: 0,
        depth: 0,
        soft: 0,
        force: 0,
        contact: false,
        audioLoad: 0,
        audioSpeed: 0,
        audioSlip: 0
      });
      for (const key in w.audioSurface) w.audioSurface[key] = 0;
    }
  }
  setRange(range, input = this.controls) {
    if (!RANGES[range] || input.gas || input.reverse || input.cruise) return false;
    this.range = range;
    return true;
  }
  setCenterLock(locked, input = this.controls) {
    if (input.gas || input.reverse || input.cruise) return false;
    this.centerLocked = !!locked;
    return true;
  }
  position() {
    return this.rb.translation();
  }
  wheelPoint(i) {
    return this.contactDt ? this.vehicle.wheelContactPoint(i) : null;
  }
  forward() {
    const q = this.rb.rotation();
    return {
      x: -2 * (q.x * q.z + q.w * q.y),
      y: -2 * (q.y * q.z - q.w * q.x),
      z: -(1 - 2 * (q.x * q.x + q.y * q.y))
    };
  }
  step(dt, input) {
    this.controls = {
      gas: pedalAmount(input.gas),
      reverse: pedalAmount(input.reverse),
      cruise: !!input.cruise,
      handbrake: !!input.handbrake
    };
    this.world.timestep = dt;
    this.time += dt;
    const p = this.position(),
      v = this.rb.linvel(),
      f = this.forward(),
      gear = RANGES[this.range];
    this.speed = v.x * f.x + v.y * f.y + v.z * f.z;
    this.travel += Math.hypot(v.x, v.z) * dt;
    const soft = tyreSurface(this.surface(p.x, p.z)).soft,
      targetSteer = ((input.turn || 0) * 0.48) / (1 + Math.abs(this.speed) * 0.045);
    this.steer += (targetSteer - this.steer) * (1 - Math.exp(-3.8 * dt));
    const gas = pedalAmount(input.gas),
      reverse = pedalAmount(input.reverse),
      handbrake = !!input.handbrake;
    // Locked rear tyres give up lateral grip while the fronts still steer. Ramp
    // the contact grip back in after release; no artificial yaw or chassis pose.
    const cornering = Math.max(
      smooth(0.035, 0.16, Math.abs(this.steer)),
      smooth(0.3, 1.6, Math.abs(v.x * -f.z + v.z * f.x))
    );
    const slideTarget = handbrake ? smooth(0.5, 2.5, Math.abs(this.speed)) * (0.4 + 0.6 * cornering) : 0;
    this.handbrakeSlip += (slideTarget - this.handbrakeSlip) * (1 - Math.exp(-dt * (handbrake ? 9 : 3.6)));
    const serviceBrake = Math.max(pedalAmount(input.brake), reverse && this.speed > 0.3 ? reverse : 0),
      braking = serviceBrake > 0;
    let brake = serviceBrake * 85,
      drive = 0;
    if (gas && !braking && !handbrake) drive = gear.force * gas;
    else if (input.cruise && !braking && !handbrake)
      drive = clamp((gear.cruise - this.speed) * (this.range === 'LO' ? 2300 : 1400), -450, gear.force);
    if (reverse && !braking && !handbrake) drive = -gear.force * 0.95 * reverse;
    if (!drive && !braking) brake = 0.65 + soft * 1.6;
    if (input.cruise && !handbrake && this.speed > gear.cruise + 0.35) brake = Math.max(brake, 12);
    this.lighting = {
      braking: serviceBrake > 0 || brake >= 12,
      reversing: reverse > 0 && !braking && !handbrake
    };

    const manualThrottle = !braking && !handbrake ? reverse || gas : 0;
    const climbingThrottle = manualThrottle * smooth(0.1, 0.3, f.y * (input.reverse ? -1 : 1));
    const soilThrottle = manualThrottle * (0.72 + 0.28 * climbingThrottle);
    const omega = this.rb.angvel(),
      rotation = this.rb.rotation(),
      center = this.rb.worldCom();
    const right = {
      x: 1 - 2 * (rotation.y ** 2 + rotation.z ** 2),
      y: 2 * (rotation.x * rotation.y + rotation.w * rotation.z),
      z: 2 * (rotation.x * rotation.z - rotation.w * rotation.y)
    };
    const contacts = this.tyres.map((w, i) => {
      // A reset teleports the body before Rapier refreshes the wheel rays.
      const contact = !!this.contactDt && this.vehicle.wheelIsInContact(i);
      const c = contact ? this.wheelPoint(i) : null;
      const surface = tyreSurface(this.surface(c?.x ?? p.x, c?.z ?? p.z));
      const soil = surface.soft,
        depth = 0;
      // A ray can still hit the ground with the suspension fully unloaded.
      // Pair its normal load with the lateral impulse from the same solver step.
      const load = contact ? clamp(this.vehicle.wheelSuspensionForce(i) ?? 0, 0, 16000) : 0;
      const sideForce = load ? (this.vehicle.wheelSideImpulse(i) ?? 0) / this.contactDt : 0;
      // Wheel contact velocity includes chassis yaw/roll and front steering. Thus
      // unequal axle paths in a turn load the center lock through tire scrub.
      const steer = i < 2 ? this.steer : 0,
        cs = Math.cos(steer),
        sn = Math.sin(steer),
        direction = {x: f.x * cs - right.x * sn, y: f.y * cs - right.y * sn, z: f.z * cs - right.z * sn};
      // Rapier reports linear velocity at the mass centre, above the body origin.
      const dx = c ? c.x - center.x : 0,
        dy = c ? c.y - center.y : 0,
        dz = c ? c.z - center.z : 0;
      const relative = {
        x: v.x + omega.y * dz - omega.z * dy,
        y: v.y + omega.z * dx - omega.x * dz,
        z: v.z + omega.x * dy - omega.y * dx
      };
      const roadSpeed = relative.x * direction.x + relative.y * direction.y + relative.z * direction.z;
      w.grass = contact ? surface.grass : 0;
      w.wet = contact && surface.wet > 0.1;
      w.sideSlip = contact
        ? Math.abs(
            relative.x * (right.x * cs + f.x * sn) +
              relative.y * (right.y * cs + f.y * sn) +
              relative.z * (right.z * cs + f.z * sn)
          )
        : 0;
      w.kind = surface.kind;
      for (const channel of ['snow', 'mud', 'gravel', 'wet'])
        w.audioSurface[channel] = contact ? surface[channel] : 0;
      w.audioLoad = contact ? load : 0;
      w.audioSpeed = contact ? Math.abs(roadSpeed) : 0;
      const grip = surface.grip;
      // At a crawl the ray solver's side impulse is mostly static support on a
      // cross-slope. Count it as cornering work at speed or during a real slide.
      const lateralUse = Math.max(smooth(3, 7, Math.abs(roadSpeed)), smooth(0.25, 1.4, w.sideSlip));
      return {
        heading: Math.atan2(-direction.x, -direction.z),
        roadSpeed,
        load,
        sideForce: sideForce * lateralUse,
        soft: soil,
        depth,
        contact,
        tractionControl: true,
        grip,
        throttle: soilThrottle
      };
    });
    // One engine governor sees the mean shaft speed. A freely spinning axle
    // consumes that speed budget; the center lock can transfer torque to grip.
    // Retain tuned terrain resistance and the gameplay road-speed governor.
    // The former constant-force motor needed excessive velocity damping.
    // Ease that low-speed stabilizer out as road speed rises; retain soil resistance.
    const roadBlend = smooth(4, 10, Math.abs(this.speed));
    this.rb.setLinearDamping(0.08 - 0.06 * roadBlend);
    const drag =
      (115 +
        soft * 220 +
        Math.abs(this.speed) * (14 - (this.range === 'HI' ? 10 * smooth(10, 18, Math.abs(this.speed)) : 0))) *
      (1 - 0.72 * roadBlend);
    const wheelSpeed = this.tyres.reduce((sum, w) => sum + w.omega * VEHICLE_SETUP.rollingRadius, 0) / 4,
      top = drive < 0 ? gear.reverse : gear.maxSpeed;
    const loose = contacts.reduce((n, c) => n + clamp(c.soft + Math.max(0, 1 - c.grip) * 1.6, 0, 1), 0) / 4;
    const spinAllowance = soilThrottle * loose * 2.2 * (1 - smooth(0.5, 3.5, Math.abs(this.speed)));
    const throttle = Math.abs(drive) / gear.force;
    const engine = this.powertrain.update(dt, {
      wheelSpeed,
      speed: this.speed,
      throttle,
      range: this.range,
      reverse: reverse > 0 && !braking,
      braking: braking || handbrake,
      resistanceForce: Math.max(
        0,
        ((drag + VEHICLE_SETUP.massKg * (0.08 - 0.06 * roadBlend)) * Math.max(0, this.speed)) / 4 +
          (VEHICLE_SETUP.massKg * 9.81 * f.y) / 4
      ),
      speedLimited: this.range === 'HI' && drive > 0 && !input.cruise && this.speed > gear.maxSpeed - 0.4
    });
    // Pedal/cruise demand goes through the V8 and its gearing. Legacy input gains
    // no longer cap wheel torque; the governor only reduces available engine force.
    let governor = clamp(
      (top + spinAllowance - Math.sign(drive) * wheelSpeed) / (this.range === 'LO' ? 0.9 : 2.4),
      0,
      1
    );
    if (drive > 0 && this.range === 'HI' && !input.cruise && engine.force > 0) {
      const resistance =
        ((drag + VEHICLE_SETUP.massKg * (0.08 - 0.06 * roadBlend)) * Math.max(0, this.speed)) / 4;
      governor =
        clamp((top - this.speed) / 0.6 + resistance / engine.force, 0, 1) *
        clamp(top + 1.5 + spinAllowance - wheelSpeed, 0, 1);
    }
    let motor = Math.sign(drive) * engine.force * governor;
    if (!drive && !braking && !handbrake) motor = -Math.sign(wheelSpeed) * engine.engineBrake;
    const result = stepDriveline(this.tyres, contacts, {
      dt,
      motor,
      locked: this.centerLocked,
      brake: serviceBrake,
      handbrake
    });
    this.centerTransfer = result.transfer;
    this.axleSlip = result.axleSlip;
    for (let i = 0; i < 4; i++) {
      const w = this.tyres[i],
        {soft: soil} = contacts[i];
      w.audioSlip = contacts[i].contact
        ? Math.abs(w.omega * VEHICLE_SETUP.rollingRadius - contacts[i].roadSpeed)
        : 0;
      // Rapier chooses engine force OR brake impulse, never both. Service
      // braking must own this channel; otherwise tyre drag bypasses the brake.
      const wheelBraking = braking;
      // Pressure limits and a front bias bound deceleration independently of a
      // suspension spike. Rapier expects N*s, so all limits scale with the step.
      const pressure =
        VEHICLE_SETUP.massKg *
        9.81 *
        0.85 *
        (i < 2 ? 0.325 : 0.175) *
        serviceBrake *
        (1 - soil * 0.3) *
        contacts[i].grip *
        dt;
      const wheelBrake = wheelBraking
        ? pressure
        : (Math.max(brake, handbrake && i >= 2 ? 85 : 0) + soil * w.sink * 6.5) * dt * 120;
      // Rapier applies this budget against the current raycast contact and
      // suspension load; an airborne wheel cannot create a stopping impulse.
      this.vehicle.setWheelEngineForce(i, wheelBraking ? 0 : -result.forces[i]);
      this.vehicle.setWheelBrake(i, wheelBrake);
      this.vehicle.setWheelSteering(i, i < 2 ? this.steer : 0);
      this.vehicle.setWheelFrictionSlip(
        i,
        (1.9 - soil * 0.6) * contacts[i].grip * (i >= 2 ? 1 - this.handbrakeSlip * 0.48 : 1)
      );
      const normalSide = (0.92 - soil * 0.22) * contacts[i].grip;
      const lockedSide = 0.003 + 0.005 * clamp(contacts[i].grip - soil * 0.4, 0, 1);
      this.vehicle.setWheelSideFrictionStiffness(
        i,
        normalSide * (i >= 2 ? 1 - this.handbrakeSlip * (1 - lockedSide) : 1)
      );
    }
    this.rb.resetForces(false);
    this.rb.resetTorques(false);
    this.rb.addForce({x: -v.x * drag, y: 0, z: -v.z * drag}, true);
    // Progressive bump stops transfer large wheel hits to the chassis at that corner.
    // Ordinary suspension stroke stays compliant; deep compression lifts and rotates
    // the actual rigid body rather than moving only the rendered wheel.
    this.bumpSupport = 0;
    for (let i = 0; i < 4; i++) {
      if (!this.vehicle.wheelIsInContact(i)) continue;
      const point = this.wheelPoint(i),
        length = this.vehicle.wheelSuspensionLength(i),
        compression = Math.max(0, 0.3 - length);
      if (point && compression > 0) {
        const support = Math.min(10000, compression * compression * 280000);
        this.rb.addForceAtPoint({x: 0, y: support, z: 0}, point, true);
        this.bumpSupport += support;
      }
    }
    // Building walls stop the chassis, but a tyre ray must never climb a wall.
    this.vehicle.updateVehicle(
      dt,
      0,
      undefined,
      c => c.handle !== this.chassis.handle && !this.wallHandles.has(c.handle)
    );
    this.contactDt = dt;
    this.world.step();
    const hits = [];
    this.world.contactPairsWith(this.chassis, other => {
      if (other.isSensor()) return;
      this.world.contactPair(this.chassis, other, (m, flipped) => {
        let impulse = 0;
        for (let i = 0; i < m.numContacts(); i++) impulse += m.contactImpulse(i);
        const n = m.normal(),
          sign = flipped ? -1 : 1,
          ov = other.parent()?.linvel() || {x: 0, y: 0, z: 0};
        const closing = Math.max(0, ((v.x - ov.x) * n.x + (v.y - ov.y) * n.y + (v.z - ov.z) * n.z) * sign);
        const hit = {
          id: other.handle,
          source: 'chassis',
          kind: this.wallHandles.has(other.handle) ? 'wall' : 'suspension',
          impulse,
          closing,
          pan: (n.x * right.x + n.z * right.z) * sign
        };
        hit.touching = m.numSolverContacts() > 0;
        if (hit.touching && impulse >= BodyImpactContacts.minImpulse) {
          const patch = localImpact(m, flipped, this.chassis);
          if (patch) {
            const worldPoint = m.solverContactPoint(0);
            const otherVelocity = ov.x * n.x + ov.y * n.y + ov.z * n.z;
            hit.impactSpeed =
              (normalSpeed(v, omega, this.rb.worldCom(), worldPoint, n) - otherVelocity) * sign;
            Object.assign(hit, patch);
          }
        }
        hits.push(hit);
      });
    });
    // The controller may have just lost a ray contact. Clear stale audio even
    // before the next physics sample (e.g. leaving a crest or airborne reset).
    for (let i = 0; i < 4; i++)
      if (!this.vehicle.wheelIsInContact(i)) {
        const w = this.tyres[i];
        w.audioLoad = w.audioSpeed = w.audioSlip = 0;
        for (const key in w.audioSurface) w.audioSurface[key] = 0;
      }
    const wheelSounds = wheelLayout.map((_, i) => ({
      contact: !!this.vehicle.wheelIsInContact(i),
      length: this.vehicle.wheelSuspensionLength(i),
      kind: this.tyres[i].kind
    }));
    this.soundEvents.push(...this.feedback.sample(this.time, dt, wheelSounds, this.speed, v.y, hits));
    if (this.soundEvents.length > 8) this.soundEvents.splice(0, this.soundEvents.length - 8);
    const damage = this.damageContacts.sample(this.time, hits);
    if (damage) {
      this.damageEvents.push(damage);
      if (this.damageEvents.length > 8) this.damageEvents.shift();
    }

    // Contact work is integrated in physics time, so digging does not depend on rendering FPS.
    for (let i = 0; i < 4; i++) {
      const w = this.tyres[i],
        c = this.vehicle.wheelContactPoint(i);
      const load =
        c && this.vehicle.wheelIsInContact(i) ? (this.vehicle.wheelSuspensionForce(i) ?? 0) / 6000 : 0;
      if (load <= 0 || !contacts[i].load) {
        w.travel = 0;
        continue;
      }
      // Integrate each tyre's swept distance. A sideways skid ploughs soil even
      // with locked wheels, but lateral scrub digs less than spinning tread.
      const spin = Math.max(0, w.slip - 0.35),
        speed = Math.hypot(contacts[i].roadSpeed, w.sideSlip);
      w.travel += (speed + spin * 0.8) * dt * Math.min(1, load / 0.25);
      if (w.travel < 0.17) continue;
      const travel = Math.min(w.travel, 0.34);
      w.travel -= travel;
      const {x, z} = c;
      const pressure = clamp(load, 0.25, 1.7),
        slipWork = Math.hypot(spin, 0.5 * Math.max(0, w.sideSlip - 0.25));
      this.marks.push({
        x,
        z,
        wheel: i,
        slip: slipWork,
        soft: w.soft,
        kind: w.kind,
        heading: contacts[i].heading,
        load: pressure,
        dir: Math.sign(w.omega) || 1
      });
      if (this.marks.length > 256) this.marks.shift();
    }
  }
  dispose() {
    this.world.free();
  }
}
