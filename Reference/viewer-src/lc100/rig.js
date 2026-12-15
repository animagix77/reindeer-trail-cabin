// Judge Dean LLC — preserve the same wheel articulation as LC100 Drive.
import {RearAxleView} from './rear-axle.mjs';
import {syncVehicleTransform} from './vehicle-transform.mjs';

export function bindRig(truck) {
  const axle = new RearAxleView(truck);
  const wheels = ['FL', 'FR', 'RL', 'RR'].map(id => ({
    susp: truck.getObjectByName('Susp_' + id),
    steer: truck.getObjectByName('Steer_' + id),
    roll: truck.getObjectByName('Roll_' + id)
  }));
  const lights = new Map();
  const circuits = {
    'Astra • faceted headlight reflector': 'head',
    'Rear lamps / ruby reflector cells': 'tail',
    'LC100 reverse lens': 'reverse'
  };
  truck.traverse(o => {
    const m = o.material,
      kind = circuits[m?.name];
    if (!kind || !m.emissive || lights.has(m)) return;
    lights.set(m, kind);
    m.emissive.setHex(kind === 'head' ? 0xffe5bd : kind === 'tail' ? 0xff1105 : 0xeff8ff);
    m.emissiveIntensity = 0;
  });
  function illuminate(dark, {braking, reversing}) {
    for (const [material, circuit] of lights) {
      if (circuit === 'head') material.emissiveIntensity = dark ? 1.9 : 0;
      else if (circuit === 'reverse') material.emissiveIntensity = reversing ? 1.2 : 0;
      else material.emissiveIntensity = braking ? 1.3 : dark ? 0.24 : 0;
    }
  }
  function pose(physics, dark) {
    syncVehicleTransform(truck, physics.position(), physics.rb.rotation());
    const length = i => physics.vehicle.wheelSuspensionLength(i) ?? 0.5;
    const camber = axle.update(length(2), length(3));
    for (let i = 0; i < 4; i++) {
      const w = wheels[i];
      w.susp.position.y = 0.76 - length(i);
      w.steer.rotation.y = i < 2 ? physics.steer : 0;
      if (i >= 2) w.steer.rotation.z = camber;
      w.roll.rotation.x = -physics.tyres[i].angle;
    }
    illuminate(dark, physics.lighting);
  }
  return {pose, illuminate};
}
