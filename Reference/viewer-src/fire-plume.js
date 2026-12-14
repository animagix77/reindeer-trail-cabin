import * as THREE from 'three';

// Overlapping, camera-facing wisps share the flame's tiled noise texture. Their
// centers follow the same breeze as the flame, with broader rolls as they cool.
export function createSmoke(group, noiseField) {
  const uniforms = {
    noiseField, clock: {value: 0}, wind: {value: 0}, density: {value: 0},
    lift: {value: 0}, radiance: {value: 0}, sky: {value: new THREE.Color()}
  };
  const material = new THREE.ShaderMaterial({
    uniforms, transparent: true, depthWrite: false,
    vertexShader: `
      uniform float clock, wind, density, lift, radiance;
      uniform vec3 sky;
      varying vec2 local, flow;
      varying float alpha;
      varying vec3 light;
      void main() {
        float seed = float(gl_InstanceID);
        float life = fract(clock * .23 + seed / 12.);
        float curl = 7.6 * life - clock * .85;
        float rise = .31 + .13 * lift + (1.78 + .65 * lift) * life;
        vec2 drift = vec2(1., .39) * wind * life * life
                   + vec2(sin(curl), cos(curl)) * (.035 + .21 * life);
        vec4 view = modelViewMatrix * vec4(drift.x, rise, drift.y, 1.);
        float radius = .15 + .56 * life;
        view.xy += position.xy * radius;
        gl_Position = projectionMatrix * view;
        local = position.xy;
        flow = local * .036 + vec2(seed * .33, seed * .11 - clock * .013);
        alpha = density * smoothstep(.0, .18, life) * (1. - smoothstep(.24, 1., life))
              * smoothstep(.22, .92, -view.z);
        light = sky + vec3(1., .39, .12) * radiance / (.12 + rise * rise);
      }`,
    fragmentShader: `
      uniform sampler2D noiseField;
      varying vec2 local, flow;
      varying float alpha;
      varying vec3 light;
      void main() {
        float radius2 = dot(local, local);
        if (radius2 >= 1.) discard;
        float billow = texture2D(noiseField, flow).r;
        float wisp = texture2D(noiseField, 2.7 * flow + .018 * billow).r;
        float mist = smoothstep(.18, .86, .69 * billow + .31 * wisp);
        float edge = 1. - smoothstep(.0, 1., radius2);
        gl_FragColor = vec4(light, alpha * edge * edge * mist);
        #include <tonemapping_fragment>
        #include <colorspace_fragment>
      }`
  });
  const geometry = new THREE.InstancedBufferGeometry();
  geometry.setAttribute('position', new THREE.Float32BufferAttribute([-1,-1,0, 1,-1,0, 1,1,0, -1,1,0], 3));
  geometry.setIndex([0,1,2, 0,2,3]);
  geometry.instanceCount = 12;
  geometry.boundingSphere = new THREE.Sphere(new THREE.Vector3(.4, 1.65, .15), 2.3);
  const smoke = new THREE.Mesh(geometry, material);
  smoke.name = 'Fire pit · smoke';
  group.add(smoke);
  return uniforms;
}

function sparkStreak() {
  const profile = [[0,-1],[.48,-.56],[.88,-.12],[1,0],[0,.17]];
  const geometry = new THREE.LatheGeometry(profile.map(([r,h]) => new THREE.Vector2(r,h)), 5);
  const position = geometry.getAttribute('position'), colors = [];
  for (let i = 0; i < position.count; i++) {
    const t = THREE.MathUtils.clamp(1 + position.getY(i), 0, 1);
    colors.push(1, .18 + .82*t, .09 + .91*t*t, t*t);
  }
  geometry.setAttribute('color', new THREE.Float32BufferAttribute(colors,4));
  return geometry;
}

// Acceleration from a hot updraft decays as a fragment leaves the plume.
// Solve linear drag analytically so an ember follows the same arc at any FPS.
export function createSparks(group, random) {
  const material = new THREE.MeshBasicMaterial({
    vertexColors: true, transparent: true, blending: THREE.AdditiveBlending, depthWrite: false
  });
  const pool = Array.from({length: 64}, () => ({birth: -Infinity, duration: 0}));
  const sparks = new THREE.InstancedMesh(sparkStreak(), material, pool.length);
  sparks.name = 'Fire pit · sparks';
  sparks.boundingSphere = new THREE.Sphere(new THREE.Vector3(0, 1.3, 0), 3.5);
  sparks.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
  sparks.count = 0;
  group.add(sparks);
  const piece = new THREE.Object3D(), tangent = new THREE.Vector3();
  const up = new THREE.Vector3(0,1,0), tint = new THREE.Color();
  let head = 0, nextSpark = 0, currentWind = .2;

  function emit(birth, burst, impact) {
    const s = pool[head];
    head = (head + 1) % pool.length;
    const angle = random() * Math.PI * 2;
    const spread = random() * (burst ? .12 : .20);
    const speed = burst ? .48 + 1.85 * random() : .12 + .37 * random();
    const cinder = burst && random() < .42;
    // Sample a gust once. Later changes must not shear the arc already flown.
    s.wind = currentWind;
    s.birth = birth;
    s.x = (impact ? impact.x - group.position.x : 0) + Math.cos(angle) * spread;
    s.y = impact ? Math.max(.16, impact.y - group.position.y + .035) : .17;
    s.z = (impact ? impact.z - group.position.z : 0) + Math.sin(angle) * spread;
    s.vx = Math.cos(angle) * speed;
    s.vz = Math.sin(angle) * speed;
    s.vy = burst ? 2.05 + 2.75 * random() : 1.3 + 1.25 * random();
    s.drag = cinder ? 2.8 + random() : 6 + 5 * random();
    s.lift = cinder ? .8 : 2.7 + 1.15 * random();
    s.radius = (cinder ? .005 : .0024) + .003 * random();
    s.duration = cinder ? .46 + .36 * random() : .84 + 1.28 * random();
    s.phase = angle;
  }
  function scatter(time, impact, count) {
    for (let i = 0; i < count; i++) emit(time + random() * .14, true, impact);
  }
  function update(time, wind, amount, fuel, enabled) {
    currentWind = wind;
    sparks.visible = enabled;
    if (!enabled) return;
    if (nextSpark < time - .35) nextSpark = time;
    while (nextSpark <= time) {
      emit(nextSpark, false);
      nextSpark += (.07 + .28 * random()) / (.5 + .5 * amount + fuel);
    }
    let count = 0;
    for (const s of pool) {
      const age = time - s.birth;
      if (age < 0 || age >= s.duration) continue;
      const drag = Math.exp(-s.drag * age), lift = Math.exp(-1.3 * age);
      const travel = (1 - drag) / s.drag;
      const drift = age - travel;
      const buoyancy = s.lift * s.drag / (s.drag - 1.3);
      const gravity = 9.81 / s.drag;
      const y = s.y + s.vy * travel - gravity * drift + buoyancy * ((1 - lift) / 1.3 - travel);
      if (y < .08) continue;
      const phase = 5 * age + s.phase;
      const roll = .055 * (1 - drag);
      const x = s.x + s.vx * travel + s.wind * drift + roll * Math.sin(phase);
      const z = s.z + s.vz * travel + .39 * s.wind * drift + roll * Math.cos(phase);
      piece.position.set(x, y, z);
      const rollRate = .055 * s.drag * drag;
      tangent.set(
        s.vx * drag + s.wind * (1 - drag) + roll * 5 * Math.cos(phase) + rollRate * Math.sin(phase),
        s.vy * drag - gravity * (1 - drag) + buoyancy * (lift - drag),
        s.vz * drag + .39 * s.wind * (1 - drag) - roll * 5 * Math.sin(phase) + rollRate * Math.cos(phase)
      );
      const life = age / s.duration;
      const radius = amount * s.radius * (1 - life ** 3) * Math.min(1, age * 22);
      const trail = Math.min(.078, radius + tangent.length() * .014);
      piece.quaternion.setFromUnitVectors(up, tangent.normalize());
      piece.scale.set(radius, trail, radius);
      piece.updateMatrix();
      sparks.setMatrixAt(count, piece.matrix);
      sparks.setColorAt(count++, tint.setRGB(3.8 - 3.1 * life, 1.55 * (1 - life)**2 + .055, .35 * (1 - life)**3 + .005));
    }
    sparks.count = count;
    sparks.instanceMatrix.needsUpdate = true;
    if (count) sparks.instanceColor.needsUpdate = true;
  }
  return {update, scatter};
}
