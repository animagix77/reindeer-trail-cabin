import {
  ACESFilmicToneMapping, Box2, Box3, CanvasTexture, Color, DirectionalLight, HemisphereLight, MathUtils,
  Mesh, MeshBasicMaterial, OrthographicCamera, PCFShadowMap, PlaneGeometry, Scene, ShadowMaterial,
  SRGBColorSpace, Vector2, Vector3, WebGLRenderer
} from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';

function releaseMeshes(root) {
  const geometries = new Set(), materials = new Set(), textures = new Set();
  root.traverse(node => {
    if (!node.isMesh) return;
    geometries.add(node.geometry);
    for (const material of [].concat(node.material)) materials.add(material);
  });
  for (const material of materials) {
    for (const value of Object.values(material)) if (value?.isTexture) textures.add(value);
    material.dispose();
  }
  for (const texture of textures) {
    texture.dispose();
    texture.source?.data?.close?.();
  }
  for (const geometry of geometries) geometry.dispose();
}

// Project the actual foundation edges onto the paper. A short contact shadow
// and a broad penumbra share one texture, even while the camera is in motion.
function foundationShadow(main, bounds, span) {
  const canvas = document.createElement('canvas');
  canvas.width = canvas.height = 512;
  const ctx = canvas.getContext('2d');
  if (!ctx) return;
  const scale = canvas.width / span;
  const origin = bounds.getCenter(new Vector3());
  const a = new Vector3(), b = new Vector3();
  ctx.beginPath();
  main.traverse(node => {
    if (!node.isMesh || !node.geometry.index) return;
    const {index, attributes} = node.geometry;
    node.geometry.computeBoundingBox();
    if (node.geometry.boundingBox.clone().applyMatrix4(node.matrixWorld).min.y > bounds.min.y + .01) return;
    for (let i = 0; i < index.count; i++) {
      a.fromBufferAttribute(attributes.position, index.getX(i)).applyMatrix4(node.matrixWorld);
      if (a.y > bounds.min.y + .01) continue;
      const next = i % 3 === 2 ? i - 2 : i + 1;
      b.fromBufferAttribute(attributes.position, index.getX(next)).applyMatrix4(node.matrixWorld);
      if (b.y > bounds.min.y + .01) continue;
      // Offset the stroke outside the texture so only its soft shadow is visible.
      ctx.moveTo((a.x - origin.x) * scale - canvas.width / 2, (a.z - origin.z) * scale + canvas.height / 2);
      ctx.lineTo((b.x - origin.x) * scale - canvas.width / 2, (b.z - origin.z) * scale + canvas.height / 2);
    }
  });
  ctx.lineCap = 'round';
  ctx.shadowOffsetX = canvas.width;
  ctx.shadowColor = 'rgba(43,49,39,.16)';
  ctx.shadowBlur = scale * 1.15;
  ctx.lineWidth = scale * 1.05;
  ctx.stroke();
  ctx.shadowColor = 'rgba(42,37,28,.32)';
  ctx.shadowBlur = scale * .23;
  ctx.lineWidth = scale * .2;
  ctx.stroke();
  const map = new CanvasTexture(canvas);
  map.colorSpace = SRGBColorSpace;
  const shadow = new Mesh(new PlaneGeometry(span, span), new MeshBasicMaterial({
    map, transparent: true, depthWrite: false, toneMapped: false
  }));
  shadow.rotation.x = -Math.PI / 2;
  shadow.position.set(origin.x, bounds.min.y - .015, origin.z);
  shadow.renderOrder = -1;
  return shadow;
}

// The deck and entry stairs occupy opposite corners of the footprint. Frame
// the visible silhouette rather than the empty corners of its bounding box.
function frameFloor(main, center, view) {
  const right = new Vector3().crossVectors(new Vector3(0, 1, 0), view).normalize();
  const up = new Vector3().crossVectors(view, right);
  const point = new Vector3(), projected = new Vector2(), outline = new Box2();
  main.traverse(node => {
    if (!node.isMesh) return;
    const positions = node.geometry.attributes.position;
    for (let i = 0; i < positions.count; i++) {
      point.fromBufferAttribute(positions, i).applyMatrix4(node.matrixWorld).sub(center);
      outline.expandByPoint(projected.set(point.dot(right), point.dot(up)));
    }
  });
  const midpoint = outline.getCenter(new Vector2());
  center.addScaledVector(right, midpoint.x).addScaledVector(up, midpoint.y);
  return outline.getSize(new Vector2());
}

export async function createCutaway({canvas, modelUrl, reducedMotion, onError}) {
  const renderer = new WebGLRenderer({canvas, antialias: true, powerPreference: 'low-power'});
  const scene = new Scene();
  let model;
  try {
    ({scene: model} = await new GLTFLoader().loadAsync(modelUrl));
    scene.add(model);
    if (renderer.getContext().isContextLost()) throw new Error('The 3D graphics context was lost.');
    if (!model.getObjectByName('Main')) throw new Error('The cutaway floor is missing.');
  } catch (error) {
    releaseMeshes(scene);
    renderer.dispose();
    throw error;
  }
  renderer.outputColorSpace = SRGBColorSpace;
  renderer.toneMapping = ACESFilmicToneMapping;
  renderer.toneMappingExposure = 1.08;
  renderer.shadowMap.enabled = true;
  renderer.shadowMap.type = PCFShadowMap;
  renderer.shadowMap.autoUpdate = false;
  scene.background = new Color(0xf7f5ed);

  const main = model.getObjectByName('Main');
  const bounds = new Box3().setFromObject(main);
  const center = bounds.getCenter(new Vector3()), size = bounds.getSize(new Vector3());
  const span = Math.hypot(size.x, size.z);
  const direction = new Vector3(11, 22, -16).normalize();
  const silhouette = frameFloor(main, center, direction);
  const loft = model.getObjectByName('Loft'), roof = model.getObjectByName('Roof');
  if (loft) loft.visible = false;
  model.traverse(node => {
    if (node.isMesh) {
      node.castShadow = [].concat(node.material).some(material => !material.transparent || material.opacity > .95);
      node.receiveShadow = true;
    }
  });

  const daylight = new DirectionalLight(0xffe5bd, 2.95);
  daylight.position.copy(center).add(new Vector3(.74, 1.52, -.56).multiplyScalar(span));
  daylight.target.position.copy(center);
  daylight.castShadow = true;
  const reach = span * .7;
  Object.assign(daylight.shadow.camera, {left: -reach, right: reach, top: reach, bottom: -reach, near: .2, far: span * 3});
  daylight.shadow.camera.updateProjectionMatrix();
  daylight.shadow.mapSize.set(2048, 2048);
  daylight.shadow.normalBias = .017;
  daylight.shadow.bias = -.00015;
  const sky = new HemisphereLight(0xf5f8ff, 0xd8c9ac, 1.65);
  const bounce = new DirectionalLight(0xe0efff, .94);
  bounce.position.copy(center).add(new Vector3(-span, span * .7, span));
  bounce.target = daylight.target;
  scene.add(sky, daylight, daylight.target, bounce);

  const ground = new Mesh(new PlaneGeometry(span * 4, span * 4), new ShadowMaterial({color: 0x4a5047, opacity: .14}));
  ground.rotation.x = -Math.PI / 2;
  ground.position.set(center.x, bounds.min.y - .025, center.z);
  ground.receiveShadow = true;
  scene.add(ground);
  const contact = foundationShadow(main, bounds, span);
  if (contact) scene.add(contact);
  renderer.shadowMap.needsUpdate = true;

  const camera = new OrthographicCamera(-1, 1, 1, -1, .05, span * 8);
  camera.position.copy(center).addScaledVector(direction, span * 2.6);
  const controls = new OrbitControls(camera, canvas);
  controls.target.copy(center);
  controls.enablePan = false;
  controls.rotateSpeed = .72;
  controls.zoomSpeed = .92;
  controls.minZoom = .7;
  controls.maxZoom = 3.75;
  controls.minPolarAngle = MathUtils.degToRad(12);
  controls.maxPolarAngle = MathUtils.degToRad(55);
  const preference = reducedMotion?.addEventListener ? reducedMotion : matchMedia('(prefers-reduced-motion: reduce)');
  const reduce = () => reducedMotion === true || preference.matches;
  controls.enableDamping = !reduce();
  controls.dampingFactor = .13;
  controls.update();
  controls.saveState();

  // The loft, roof and main floor share finishes. Use temporary coats only
  // during each lift so the settled model keeps the original depth ordering.
  function liftingLayer(group, distance, castsShadow) {
    if (!group) return;
    const base = group.position.y;
    const meshes = [], coats = new Map();
    group.traverse(node => {
      if (!node.isMesh) return;
      const original = node.material;
      const faded = [].concat(original).map(source => {
        if (!coats.has(source)) {
          const copy = source.clone();
          copy.transparent = true;
          coats.set(source, copy);
        }
        return coats.get(source);
      });
      meshes.push({node, original, faded: Array.isArray(original) ? faded : faded[0], caster: castsShadow && node.castShadow});
      node.castShadow = false;
    });
    return {
      place(height, opacity) {
        group.visible = opacity > 0;
        group.position.y = base + distance * height;
        for (const [original, coat] of coats) coat.opacity = original.opacity * opacity;
        for (const {node, original, faded, caster} of meshes) {
          node.material = opacity > 0 && opacity < 1 ? faded : original;
          // A fading layer would otherwise still cast a fully opaque shadow.
          // Rebuild the static shadow map only as a solid layer moves or lifts.
          if (caster && (node.castShadow || opacity === 1)) renderer.shadowMap.needsUpdate = true;
          node.castShadow = caster && opacity === 1;
        }
      },
      dispose() {
        for (const {node, original} of meshes) node.material = original;
        for (const coat of coats.values()) coat.dispose();
      }
    };
  }
  const roofLift = liftingLayer(roof, span * .145, false);
  const loftLift = liftingLayer(loft, span * .069, true);
  const finalPolar = controls.getPolarAngle();
  const finalAzimuth = controls.getAzimuthalAngle();
  let reveal = !roof || reduce() ? 1 : 0;
  let loftAmount = 0, loftTarget = 0, previousTime = null;
  let guiding = reveal < 1;
  if (roof) roof.visible = guiding;
  function takeControl() { guiding = false; }

  function animateLayers(dt) {
    if (reveal < 1) {
      reveal = reduce() ? 1 : Math.min(1, reveal + dt / 1550);
      const lift = MathUtils.smootherstep(reveal, .08, .81);
      const daylightIn = MathUtils.smoothstep(reveal, .23, .74);
      roofLift.place(lift, 1 - daylightIn);
      sky.intensity = 1.25 + .4 * daylightIn;
      if (guiding) {
        // Rise from a low three-quarter exterior into the furnished floor.
        const remaining = 1 - MathUtils.smootherstep(reveal, 0, 1);
        camera.position.setFromSphericalCoords(span * 2.6,
          finalPolar + .21 * remaining, finalAzimuth + .28 * remaining).add(center);
        camera.zoom = 1 - .1 * remaining;
        camera.updateProjectionMatrix();
      }
    }
    if (loftAmount === loftTarget) return;
    const step = dt / 620;
    loftAmount = reduce() ? loftTarget : MathUtils.clamp(loftTarget, loftAmount - step, loftAmount + step);
    loftLift.place(1 - MathUtils.smootherstep(loftAmount, 0, 1), MathUtils.smoothstep(loftAmount, 0, .72));
  }

  const dialog = canvas.closest('dialog');
  let active = !dialog || dialog.open, lost = false, disposed = false, frame = 0;
  controls.enabled = active;
  let width = 0, height = 0, ratio = 0;
  function schedule() {
    if (!frame && active && !lost && !disposed && !document.hidden) frame = requestAnimationFrame(draw);
  }
  function draw(time) {
    frame = 0;
    if (!active || lost || disposed || document.hidden) return;
    const w = canvas.clientWidth, h = canvas.clientHeight;
    if (!w || !h) return;
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    if (w !== width || h !== height || dpr !== ratio) {
      width = w; height = h; ratio = dpr;
      renderer.setDrawingBufferSize(w, h, dpr);
      // The fixed frustum leaves clearance for the corners as the model turns.
      const aspect = w / h;
      const halfHeight = Math.max(silhouette.x * .61 / aspect, silhouette.y * .595);
      camera.top = halfHeight;
      camera.bottom = -halfHeight;
      camera.left = -halfHeight * aspect;
      camera.right = halfHeight * aspect;
      camera.updateProjectionMatrix();
    }
    const dt = previousTime === null ? 0 : Math.min(time - previousTime, 90);
    previousTime = time;
    animateLayers(dt);
    controls.update();
    renderer.render(scene, camera);
    if (reveal < 1 || loftAmount !== loftTarget) schedule();
    else previousTime = null;
  }
  function reset() {
    takeControl();
    controls.enableDamping = false;
    controls.update();
    controls.reset();
    controls.enableDamping = !reduce();
    schedule();
  }
  function turn(direction) {
    takeControl();
    controls.rotateLeft(-Math.sign(direction) * Math.PI / 8);
    schedule();
  }
  function keydown(event) {
    if (event.altKey || event.ctrlKey || event.metaKey || !active) return;
    switch (event.key) {
      case 'ArrowLeft': turn(-1); break;
      case 'ArrowRight': turn(1); break;
      case 'ArrowUp': controls.rotateUp(Math.PI / 28); break;
      case 'ArrowDown': controls.rotateUp(-Math.PI / 28); break;
      case '+': case '=': controls.dollyIn(1 / 1.18); break;
      case '-': controls.dollyOut(1 / 1.18); break;
      case 'Home': reset(); break;
      default: return;
    }
    takeControl();
    event.preventDefault();
  }
  function setLoft(visible) {
    if (!loft) return;
    loftTarget = visible ? 1 : 0;
    schedule();
  }
  function setActive(next) {
    active = next;
    controls.enabled = next;
    previousTime = null;
    if (next) schedule();
    else { cancelAnimationFrame(frame); frame = 0; }
  }
  function preferenceChanged() {
    controls.enableDamping = !reduce();
    schedule();
  }
  function contextLost(event) {
    event.preventDefault();
    lost = true;
    cancelAnimationFrame(frame);
    frame = 0;
    onError?.(new Error('The 3D graphics context was lost.'));
  }

  const observer = new ResizeObserver(schedule);
  observer.observe(canvas);
  controls.addEventListener('start', takeControl);
  controls.addEventListener('change', schedule);
  canvas.addEventListener('keydown', keydown);
  canvas.addEventListener('webglcontextlost', contextLost);
  window.addEventListener('resize', schedule);
  document.addEventListener('visibilitychange', schedule);
  preference.addEventListener('change', preferenceChanged);
  schedule();

  function dispose() {
    if (disposed) return;
    disposed = true;
    cancelAnimationFrame(frame);
    controls.removeEventListener('start', takeControl);
    controls.removeEventListener('change', schedule);
    controls.dispose();
    observer.disconnect();
    canvas.removeEventListener('keydown', keydown);
    canvas.removeEventListener('webglcontextlost', contextLost);
    window.removeEventListener('resize', schedule);
    document.removeEventListener('visibilitychange', schedule);
    preference.removeEventListener('change', preferenceChanged);
    roofLift?.dispose();
    loftLift?.dispose();
    releaseMeshes(scene);
    daylight.shadow.dispose();
    renderer.dispose();
  }
  return {reset, turn, setActive, setLoft, hasLoft: Boolean(loft), dispose};
}
