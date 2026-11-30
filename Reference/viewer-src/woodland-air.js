import * as THREE from 'three';

// Each row stores a full flight in world space relative to its launch point.
// Baking the rows once lets the existing depth-tested renderer sample them
// without stalling either graphics API during the walkthrough.
const frames = 64;
const flightSeconds = 16;
const windShader = `
@group(0) @binding(0) var<storage, read> seeds: array<vec4f>;
@group(0) @binding(1) var<storage, read_write> tracks: array<vec4f>;

fn breeze(p: vec3f, time: f32, phase: f32) -> vec3f {
  // Cross derivatives of a stream function give a turning, non-divergent
  // horizontal wind. A smaller eddy and thermal lift break up the broad gust.
  let x = p.x * 0.71 + time * 0.18;
  let z = p.z * 0.71 - time * 0.22;
  let eddy = dot(p.xz, vec2f(1.4, -1.1)) + time * 0.57 + phase;
  return vec3f(0.09 + 0.18 * sin(x) * cos(z) + 0.038 * cos(eddy),
               0.018 + 0.085 * sin(0.43 * time + p.x * 0.6 + phase),
               0.03 - 0.18 * cos(x) * sin(z) + 0.048 * cos(eddy));
}

@compute @workgroup_size(64)
fn trace(@builtin(global_invocation_id) id: vec3u) {
  if (id.x >= arrayLength(&seeds)) { return; }
  let seed = seeds[id.x];
  let dt = ${flightSeconds}.0 / ${frames - 1}.0;
  var offset = vec3f(0.0);
  for (var i = 0u; i < ${frames}u; i++) {
    let t = f32(i) * dt;
    tracks[id.x * ${frames}u + i] = vec4f(offset, 1.0);
    let first = breeze(seed.xyz + offset, t, seed.w);
    offset += dt * breeze(seed.xyz + offset + first * (0.5 * dt), t + 0.5 * dt, seed.w);
  }
}`;

async function bakeWind(seeds) {
  const adapter = await navigator.gpu.requestAdapter();
  if (!adapter || adapter.info?.isFallbackAdapter) return null;
  const device = await adapter.requestDevice();
  try {
    const count = seeds.length / 4;
    const bytes = count * frames * 16;
    const input = device.createBuffer({size: seeds.byteLength, usage: GPUBufferUsage.STORAGE | GPUBufferUsage.COPY_DST});
    const output = device.createBuffer({size: bytes, usage: GPUBufferUsage.STORAGE | GPUBufferUsage.COPY_SRC});
    const staging = device.createBuffer({size: bytes, usage: GPUBufferUsage.MAP_READ | GPUBufferUsage.COPY_DST});
    device.queue.writeBuffer(input, 0, seeds);
    const pipeline = await device.createComputePipelineAsync({
      layout: 'auto',
      compute: {module: device.createShaderModule({code: windShader}), entryPoint: 'trace'}
    });
    const bindGroup = device.createBindGroup({
      layout: pipeline.getBindGroupLayout(0),
      entries: [{binding: 0, resource: {buffer: input}}, {binding: 1, resource: {buffer: output}}]
    });
    const encoder = device.createCommandEncoder();
    const pass = encoder.beginComputePass();
    pass.setPipeline(pipeline);
    pass.setBindGroup(0, bindGroup);
    pass.dispatchWorkgroups(Math.ceil(count / 64));
    pass.end();
    encoder.copyBufferToBuffer(output, 0, staging, 0, bytes);
    device.queue.submit([encoder.finish()]);
    await staging.mapAsync(GPUMapMode.READ);
    const values = new Float32Array(staging.getMappedRange().slice(0));
    staging.unmap();
    return values;
  } finally {
    // Also releases all three buffers after compilation failure or device loss.
    device.destroy();
  }
}

// Meadow, forest edges and the turn of the driveway, in the same survey feet
// as the grass beds. Reject raised walking surfaces, including the house/deck.
const patches = [
  [-32, 15, 8, 17], [-24, 53, 14, 12], [4, 68, 21, 9],
  [41, 62, 16, 13], [52, 21, 9, 19], [36, -12, 10, 8], [2, -4, 11, 9]
];
function meadowSeeds(space, limit) {
  let state = 76145;
  const random = () => ((state = (Math.imul(state, 1664525) + 1013904223) >>> 0) / 4294967296);
  const particles = [];
  for (let attempt = 0; particles.length < limit * 4 && attempt < limit * 7; attempt++) {
    const [cx, cy, rx, ry] = patches[attempt % patches.length];
    const angle = random() * 2 * Math.PI;
    const radius = Math.sqrt(random());
    const east = cx + Math.cos(angle) * radius * rx;
    const north = cy + Math.sin(angle) * radius * ry;
    const x = 4.65 - 0.3048 * (0.995562 * east + 0.094108 * north);
    const z = -8.5 - 0.3048 * (0.094108 * east - 0.995562 * north);
    const surfaces = space.heights(x, z);
    if (!surfaces.length || surfaces.some(s => s.label !== 'WalkSurface_ParcelGround')) continue;
    particles.push(x, surfaces[0].y + 0.45 + 2.5 * random(), z, 6.283185 * random());
  }
  return new Float32Array(particles);
}

const vertex = `
attribute float trackRow;
attribute float seedPhase;
uniform sampler2D tracks;
uniform float clock, winter, evening, golden, intensity, density;
uniform vec3 sunVector;
varying float opacity;
varying vec3 tint;
void main() {
  float phase = fract(clock / ${flightSeconds}.0 + seedPhase * 0.159155);
  float phaseAngle = phase * 6.283185;
  vec3 drift;
  #ifdef USE_WIND_TRACKS
    float frame = phase * ${frames - 1}.0;
    float u = (floor(frame) + 0.5) / ${frames}.0;
    drift = mix(texture2D(tracks, vec2(u,trackRow)).xyz,
                texture2D(tracks, vec2(u + 1.0 / ${frames}.0,trackRow)).xyz, fract(frame));
  #else
    drift = vec3(1.1 * phase, 0.15 * sin(phaseAngle + seedPhase), 0.28 * cos(phaseAngle + seedPhase));
  #endif
  vec3 center = position + drift;
  vec4 view = modelViewMatrix * vec4(center, 1.0);
  float depth = -view.z;
  vec3 eyeRay = normalize(center - cameraPosition);
  float scatter = mix(0.3, 1.0, pow(max(0.0, dot(eyeRay,sunVector)), 2.0));
  float flare = pow(max(0.0, sin(1.18 * clock + 9.7 * seedPhase)), 6.0);
  float glow = mix(scatter * mix(0.72, 0.35 + 0.65 * flare, winter), flare, evening);
  float life = smoothstep(0.0,0.13,phase) * (1.0 - smoothstep(0.85,1.0,phase));
  float proximity = smoothstep(0.45,1.7,depth) * (1.0 - smoothstep(9.0,22.0,depth));
  // Only a few independently flashing insects share the summer meadow at dusk.
  float population = mix(1.0,step(0.67,fract(seedPhase * 12.1)),evening);
  opacity = intensity * glow * life * proximity * population;
  vec3 fleck = mix(vec3(1.0,0.90,0.68), vec3(1.0,0.69,0.36), golden);
  tint = mix(mix(fleck,vec3(0.82,0.93,1.0),winter),vec3(0.84,1.0,0.38),evening);
  gl_Position = projectionMatrix * view;
  gl_PointSize = density * clamp((9.0 + 7.0 * evening) / max(1.0,depth),2.1,7.0);
}`;
const fragment = `
varying float opacity;
varying vec3 tint;
void main() {
  vec2 p = 2.0 * gl_PointCoord - 1.0;
  float r2 = dot(p,p);
  if(r2 >= 1.0) discard;
  float halo = 0.22 * (1.0 - smoothstep(0.0,1.0,r2)) + 0.78 * exp(-6.0*r2);
  gl_FragColor = vec4(tint,opacity * halo);
  #include <tonemapping_fragment>
  #include <colorspace_fragment>
}`;

export function installWoodlandAir(world, space, motion, schedule) {
  const seeds = meadowSeeds(space, matchMedia('(pointer:coarse)').matches ? 224 : 448);
  const count = seeds.length / 4;
  const positions = new Float32Array(count * 3);
  const rows = new Float32Array(count), phases = new Float32Array(count);
  for (let i = 0; i < count; i++) {
    positions.set(seeds.subarray(i * 4, i * 4 + 3), i * 3);
    phases[i] = seeds[i * 4 + 3];
    rows[i] = (i + 0.5) / count;
  }
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position',new THREE.BufferAttribute(positions,3));
  geometry.setAttribute('trackRow',new THREE.BufferAttribute(rows,1));
  geometry.setAttribute('seedPhase',new THREE.BufferAttribute(phases,1));
  geometry.computeBoundingSphere();
  geometry.boundingSphere.radius += 6;
  const uniforms = {
    tracks: {value: null}, clock: {value: 0}, winter: {value: 0}, evening: {value: 0},
    golden: {value: 0}, intensity: {value: 0}, sunVector: {value: new THREE.Vector3()},
    density: {value: Math.min(2,devicePixelRatio || 1)}
  };
  const material = new THREE.ShaderMaterial({
    uniforms, vertexShader: vertex, fragmentShader: fragment,
    transparent: true, depthTest: true, depthWrite: false, blending: THREE.AdditiveBlending
  });
  const air = new THREE.Points(geometry, material);
  air.name = 'Woodland air';
  air.visible = false;
  world.add(air);

  let attempted = false, disposed = false, wake = null;
  function startCompute() {
    attempted = true;
    if (!navigator.gpu || !isSecureContext) return;
    bakeWind(seeds).then(values => {
      if (!values || disposed) return;
      const texture = new THREE.DataTexture(values, frames, count, THREE.RGBAFormat, THREE.FloatType);
      texture.needsUpdate = true;
      uniforms.tracks.value = texture;
      material.defines.USE_WIND_TRACKS = 1;
      material.needsUpdate = true;
      console.info(`Woodland air: WebGPU generated ${count} wind tracks (${frames} samples each).`);
      if (!document.hidden) schedule();
    }).catch(error => {
      console.warn('Woodland air: using the analytical wind field.',error);
    });
  }

  return {
    update(camera, seconds, outside, lighting, season, weather) {
      const daylight = lighting.daylight;
      const warmSeason = Math.max(0,1 - season.winter - season.autumn - season.spring);
      const evening = (1 - THREE.MathUtils.smoothstep(daylight,0.01,0.16)) * warmSeason;
      const sunlight = THREE.MathUtils.smoothstep(daylight,0.02,0.8);
      const nearby = geometry.boundingSphere.distanceToPoint(camera.position) < 22;
      air.visible = !!(count && nearby && outside && !motion.matches && weather !== 'rain' && weather !== 'snow' &&
        (sunlight > 0.015 || evening > 0.08));
      if (!air.visible) return false;
      if (!attempted) startCompute();
      uniforms.clock.value = seconds % (flightSeconds * 1024);
      uniforms.winter.value = season.winter;
      uniforms.evening.value = evening;
      uniforms.golden.value = lighting.goldenHour;
      uniforms.intensity.value = (0.9 * sunlight + 1.25 * evening) * (weather === 'cloudy' ? 0.55 : 1);
      uniforms.sunVector.value.subVectors(lighting.sun.position,lighting.sun.target.position).normalize();
      // The existing loop handles walking. A still visitor only needs a slow
      // pulse for the air, and a hidden tab or an open guide must stay idle.
      if (wake === null && !document.hidden) {
        wake = setTimeout(() => { wake = null; if (!disposed && !document.hidden) schedule(); }, 80);
      }
      return false;
    },
    dispose() {
      disposed = true;
      clearTimeout(wake);
      air.removeFromParent();
      geometry.dispose();
      uniforms.tracks.value?.dispose();
      material.dispose();
    }
  };
}
