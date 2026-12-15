// Build after the website with node Reference/viewer-src/preview-deer.mjs.
// The review page shares the tour's GLB, animation blending and hoof solver.
import fs from 'node:fs/promises';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
import {build} from 'esbuild';

const here=path.dirname(fileURLToPath(import.meta.url));
const root=path.resolve(here,'../..'),web=path.join(root,'build/web'),out=path.join(web,'deer');
const file='media/characters/doe.glb',source=path.join(root,'Website',file);
const info=await fs.stat(source);
await fs.mkdir(out,{recursive:true});
await fs.mkdir(path.dirname(path.join(web,file)),{recursive:true});
await fs.copyFile(source,path.join(web,file));
const modes=['Idle','Walk','Graze','Alert','Bound'];
const code=`
import * as T from 'three';
import {GLTFLoader} from 'three/addons/loaders/GLTFLoader.js';
import {OrbitControls} from 'three/addons/controls/OrbitControls.js';
import {makeRiggedDeer} from './deer-animation.js';

const get=id=>document.getElementById(id);
const view=get('studio'),status=get('status'),seek=get('seek'),speed=get('speed');
const modes=[...document.querySelectorAll('[data-mode]')];
const point=new T.Vector3(),floorHeight=()=>0;

async function start(){
  const renderer=new T.WebGLRenderer({alpha:true,antialias:true});
  renderer.setPixelRatio(Math.min(2,devicePixelRatio));
  renderer.shadowMap.enabled=true;
  renderer.shadowMap.type=T.PCFShadowMap;
  view.prepend(renderer.domElement);
  const scene=new T.Scene(),camera=new T.PerspectiveCamera(34,1,.025,35);
  const orbit=new OrbitControls(camera,renderer.domElement);
  orbit.enableDamping=true;orbit.dampingFactor=.14;orbit.enablePan=false;
  orbit.minDistance=.68;orbit.maxDistance=10;orbit.maxPolarAngle=Math.PI*.495;
  const key=new T.DirectionalLight(0xffedd4,2.12);
  key.position.set(-3,5,3);key.castShadow=true;
  Object.assign(key.shadow.camera,{top:2.2,bottom:-1.3,left:-1.8,right:1.8,near:.1,far:11});
  key.shadow.camera.updateProjectionMatrix();
  key.shadow.mapSize.set(1536,1536);key.shadow.normalBias=.003;
  const rim=new T.DirectionalLight(0xffe6ba,2.18);rim.position.set(2,2,-3);
  scene.add(key,rim,new T.HemisphereLight(0xf4f7ff,0xe6d2b4,1.83));
  const floor=new T.Mesh(new T.PlaneGeometry(30,30),new T.ShadowMaterial({opacity:.21}));
  const ground=new T.Group();
  floor.rotation.x=-Math.PI/2;floor.receiveShadow=true;ground.add(floor);scene.add(ground);

  const gltf=await new GLTFLoader().loadAsync(MODEL);
  const deer=makeRiggedDeer(gltf,'doe'),actor=new T.Group();
  actor.add(deer.model);scene.add(actor);
  const antlers=actor.getObjectByName('Antlers');
  const lengths=Object.fromEntries(gltf.animations.map(clip=>[clip.name.split('|').at(-1),clip.duration]));
  const skeleton=new T.SkeletonHelper(actor);
  skeleton.material.depthTest=false;skeleton.material.depthWrite=false;
  skeleton.setColors(new T.Color('#f8c27b'),new T.Color('#fff9e0'));
  skeleton.renderOrder=3;scene.add(skeleton);
  const joints=new T.InstancedMesh(new T.SphereGeometry(.01,8,6),
    new T.MeshBasicMaterial({color:'#fff3c7',depthTest:false,depthWrite:false}),skeleton.bones.length);
  joints.renderOrder=4;joints.frustumCulled=false;scene.add(joints);

  // A contact darkens under each planted hoof, fading to a wider, paler
  // shadow through the swing. Read the solved bones, never infer from time.
  const pen=document.createElement('canvas');pen.width=pen.height=64;
  const ctx=pen.getContext('2d'),ink=ctx.createRadialGradient(32,32,1,32,32,31);
  ink.addColorStop(0,'#fff');ink.addColorStop(1,'#fff0');ctx.fillStyle=ink;ctx.fillRect(0,0,64,64);
  const map=new T.CanvasTexture(pen),pad=new T.PlaneGeometry(.135,.194);
  const feet=['FL','FR','HL','HR'].map(name=>{
    const mark=new T.Mesh(pad,new T.MeshBasicMaterial({map,color:0x302719,transparent:true,depthWrite:false}));
    mark.rotation.x=-Math.PI/2;scene.add(mark);
    return {mark,bone:actor.getObjectByName(name+'_Hoof'),lamp:get(name)};
  });
  function contact(){
    for(const {mark,bone,lamp} of feet){
      bone.getWorldPosition(point);
      const intensity=1-T.MathUtils.smoothstep(point.y,.002,.15);
      mark.position.set(point.x,.001,point.z);
      mark.scale.setScalar(2-intensity);mark.material.opacity=.37*intensity;
      lamp.classList.toggle('down',point.y<.008);
    }
    if(joints.visible){
      skeleton.bones.forEach((bone,i)=>joints.setMatrixAt(i,bone.matrixWorld));
      joints.instanceMatrix.needsUpdate=true;
    }
  }

  let paused=matchMedia('(prefers-reduced-motion: reduce)').matches;
  let mode='Walk',seconds=0;
  function pose(t){
    const pace=mode==='Walk'?.83:mode==='Bound'?3.34:0;
    deer.pose(t,t/lengths[mode],pace,mode==='Graze'?1:0,0,0,false,mode==='Alert');
  }
  function sample(dt){
    pose(seconds);deer.fitHooves(floorHeight,ground,dt);contact();
    seek.value=seconds/lengths[mode];
    get('clock').textContent=seconds.toFixed(2)+' / '+lengths[mode].toFixed(2)+' s';
  }
  function play(){
    get('play').textContent=paused?'Play':'Pause';
  }
  function choose(next){
    mode=next;seconds=0;
    for(const b of modes)b.setAttribute('aria-pressed',String(b.dataset.mode===mode));
    // Settle the tour's alert blend before showing a selected still.
    for(let i=0;i<=10;i++)pose(i*.2);
    sample(0);
  }
  function variant(){
    antlers.visible=get('buck').checked;
    skeleton.visible=joints.visible=get('skeleton').checked;
    contact();
  }
  function frame(){
    const w=Math.max(1,view.clientWidth),h=Math.max(1,view.clientHeight);
    renderer.setSize(w,h);camera.aspect=w/h;camera.updateProjectionMatrix();
    const half=Math.max(antlers.visible?1.13:.96,1.09/camera.aspect);
    const distance=half/Math.tan(camera.fov*Math.PI/360)+.22;
    orbit.target.set(0,antlers.visible?.905:.748,.184);
    camera.position.set(-1,.155,.425).setLength(distance).add(orbit.target);
    orbit.update();
  }
  for(const b of modes)b.onclick=()=>choose(b.dataset.mode);
  get('play').onclick=()=>{paused=!paused;play();};
  get('skeleton').onchange=variant;
  get('buck').onchange=()=>{variant();frame();};
  get('reset').onclick=frame;
  seek.oninput=()=>{paused=true;play();seconds=Number(seek.value)*lengths[mode];sample(0);};
  new ResizeObserver(frame).observe(view);
  variant();frame();choose(mode);play();
  document.querySelectorAll('[disabled]').forEach(b=>b.disabled=false);
  status.hidden=true;
  let last=performance.now();
  renderer.setAnimationLoop(now=>{
    const dt=T.MathUtils.clamp((now-last)/1000,0,.08)*Number(speed.value);last=now;
    if(!paused){seconds=(seconds+dt)%lengths[mode];sample(dt);}
    orbit.update();renderer.render(scene,camera);
  });
}
start().catch(error=>{
  console.error(error);
  status.textContent='Unable to open the deer model. Check WebGL and reload the page.';
});
`;
await build({stdin:{contents:code,resolveDir:here},define:{MODEL:JSON.stringify('../'+file+'?v='+Math.round(info.mtimeMs))},
  bundle:true,format:'esm',minify:true,target:'es2022',outfile:path.join(out,'studio.js')});
await fs.writeFile(path.join(out,'index.html'),`<!doctype html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>White-tailed deer · The Reindeer Trail</title><link rel="stylesheet" href="../brand.css">
<style>
*{box-sizing:border-box}
body{margin:0;min-height:100svh;display:grid;grid-template-rows:auto 1fr auto;background:var(--cabin-paper);color:var(--cabin-ink);font:400 .94rem/1.45 var(--sans)}
header,footer,nav,.row,.contacts{display:flex;align-items:center;gap:.52rem;flex-wrap:wrap}
header,footer{justify-content:space-between;padding:clamp(.85rem,2.2vw,1.8rem) 3.2vw;gap:1.2rem}
h1{font:400 clamp(2.2rem,3.6vw,3.7rem)/1 var(--serif);margin:0;letter-spacing:-.035em}
button,select,label{display:inline-flex;align-items:center;justify-content:center;gap:.38rem;min-height:44px;padding:.55rem .86rem;color:inherit;background:transparent;border:1px solid var(--line);border-radius:4px;font:500 .94rem var(--sans);cursor:pointer}
button:hover,label:hover,select:hover{border-color:currentColor}
button[aria-pressed=true],#play{background:var(--cabin-ink);color:var(--cabin-paper);border-color:var(--cabin-ink)}
button:disabled,label:has(:disabled){opacity:.62;cursor:wait}
input{cursor:pointer;accent-color:var(--cabin-ink);margin:0}
#studio{position:relative;isolation:isolate;overflow:hidden;min-height:52svh;background:radial-gradient(ellipse at 48% 42%,#f5f0de,#d9dccc 60%,#c0c7b9)}
canvas{position:absolute;inset:0;cursor:grab}canvas:active{cursor:grabbing}
#status{position:absolute;top:45%;left:0;right:0;text-align:center;padding:0 1rem;pointer-events:none}
.contacts,#reset,.tip{position:absolute;bottom:1.15rem;font-size:.84rem}
.contacts{left:3.2vw;pointer-events:none}
.pair{display:flex;align-items:center;gap:.3rem}
.pair i{display:block;width:.62rem;height:.62rem;border-radius:50%;border:1px solid var(--dim)}
.pair .down{background:var(--cabin-ink)}
#reset{right:3.2vw;border-color:#25392e55}#reset:hover{border-color:currentColor}
.tip{left:50%;transform:translateX(-50%);pointer-events:none;margin:0}
.timeline{display:flex;align-items:center;gap:1rem;flex:1;min-width:min(100%,22rem)}
#play{width:5.25rem}
#seek{flex:1;min-width:0;height:44px}
#clock{font-variant-numeric:tabular-nums;color:var(--dim);min-width:5.9rem;text-align:right;white-space:nowrap}
a{color:inherit;text-underline-offset:.22em}
footer .row{gap:1.4rem}
@media(max-width:1030px){
header{justify-content:center;gap:.8rem}h1{width:100%;text-align:center}
footer,footer .row{justify-content:center}
}
@media(max-width:720px){
header,footer{gap:.65rem}nav{gap:.3rem}button,select,label{font-size:.86rem;padding:.45rem .6rem}
.contacts,#reset{bottom:.65rem}.tip{display:none}.timeline{gap:.55rem;flex-basis:100%}
#play{width:4rem}#clock{font-size:.8rem;min-width:5.4rem}
footer .row{font-size:.87rem;gap:1.1rem}
}
@media(max-width:380px){nav button{padding:.42rem .48rem}#clock{display:none}}
</style></head><body>
<header><h1>White-tailed <em>deer.</em></h1>
<nav aria-label="Animation">${modes.map(m=>'<button disabled data-mode="'+m+'">'+m+'</button>').join('')}</nav>
<div class="row"><label><input type="checkbox" id="buck" disabled>Buck</label>
<label><input type="checkbox" id="skeleton" disabled>Skeleton</label></div></header>
<main id="studio" aria-label="3D deer. Drag to orbit and scroll or pinch to zoom.">
<p id="status" role="status">Loading the whitetail…</p>
<div class="contacts" aria-label="Hooves touching the ground">
<span class="pair" title="Front left and right hoof contact">Front <i id="FL"></i><i id="FR"></i></span>
<span class="pair" title="Hind left and right hoof contact">Hind <i id="HL"></i><i id="HR"></i></span></div>
<p class="tip">Drag to orbit · Scroll to zoom</p><button disabled id="reset">Reset view</button>
</main>
<footer><div class="timeline"><button disabled id="play">Pause</button>
<input disabled id="seek" type="range" min="0" max="1" step=".001" aria-label="Pause and inspect a pose">
<span id="clock">0.00 / 1.00 s</span>
<select disabled id="speed" aria-label="Playback speed"><option value=".25">¼ speed</option><option value=".5">½ speed</option><option value="1" selected>Normal speed</option></select></div>
<div class="row"><a href="../hikers/">Trail hikers</a><a href="../tour/">Cabin walkthrough</a></div></footer>
<script type="module" src="./studio.js"></script></body></html>`);
console.log(path.join(out,'index.html'),modes);
