// node Reference/viewer-src/preview-hikers.mjs    (after the website build)
// Inspect the same mixers and skeletons used for remote visitors without
// requiring a second browser connected to the multiplayer lobby.
import fs from 'node:fs/promises';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
import {build} from 'esbuild';
const here=path.dirname(fileURLToPath(import.meta.url));
const root=path.resolve(here,'../..'),web=path.join(root,'build/web');
const out=path.join(web,'hikers'),dest=path.join(web,'media/characters');
await fs.mkdir(out,{recursive:true});
await fs.mkdir(dest,{recursive:true});
const files={};
for(const key of ['man','woman']){
  const file='media/characters/'+key+'.glb',source=path.join(root,'Website',file);
  try{
    const info=await fs.stat(source);files[key]='../'+file+'?v='+Math.round(info.mtimeMs);
    await fs.copyFile(source,path.join(web,file));
  }catch(e){if(e.code!=='ENOENT')throw e;}
}
const code=`
import * as T from 'three';
import {GLTFLoader} from 'three/addons/loaders/GLTFLoader.js';
import {OrbitControls} from 'three/addons/controls/OrbitControls.js';
import {hikerRigs} from './hiker-rig.js';
import {makeHiker} from './hiker.js';
const get=id=>document.getElementById(id),view=get('studio');
const renderer=new T.WebGLRenderer({alpha:true,antialias:true,powerPreference:'high-performance'});
renderer.setPixelRatio(Math.min(devicePixelRatio,2));renderer.shadowMap.enabled=true;
renderer.shadowMap.type=T.PCFShadowMap;
view.prepend(renderer.domElement);
const camera=new T.PerspectiveCamera(34,1,.04,45),scene=new T.Scene();
const orbit=new OrbitControls(camera,renderer.domElement);
orbit.target.set(0,.94,0);orbit.minDistance=.6;orbit.maxDistance=13;
orbit.maxPolarAngle=Math.PI*.53;orbit.enableDamping=true;orbit.dampingFactor=.14;
const key=new T.DirectionalLight(0xffecd0,2);
key.position.set(2.5,5,-3);key.castShadow=true;
Object.assign(key.shadow.camera,{top:3,bottom:-3,left:-3,right:3,near:.1,far:14});
key.shadow.camera.updateProjectionMatrix();key.shadow.mapSize.set(1536,1536);
key.shadow.normalBias=.005;
const rim=new T.DirectionalLight(0xffefd8,2.1);rim.position.set(-2,3,3);
scene.add(key,rim,new T.HemisphereLight(0xe1edff,0xe5ccad,1.95));
const floor=new T.Mesh(new T.PlaneGeometry(12,12),new T.ShadowMaterial({opacity:.22}));
floor.rotation.x=-Math.PI/2;floor.receiveShadow=true;scene.add(floor);
const readers=new GLTFLoader();
const rigFor=hikerRigs(key=>FILES[key]?readers.loadAsync(FILES[key]):null);
const hikers=['man','woman'].map((key,i)=>{
  const hiker=makeHiker('preview-'+key,key,{rigFor});hiker.root.position.x=i===0?.64:-.64;
  scene.add(hiker.root);
  const helper=new T.Group();scene.add(helper);
  hiker.ready.then(async loaded=>{
    const source=loaded&&await rigFor(key);
    get(key).textContent=(i?'Woman':'Man')+(loaded?' · '+Object.keys(source.clips).length+' clips':' · procedural fallback');
    if(!loaded)return;
    hiker.root.traverse(node=>{if(node.isMesh)node.castShadow=true;});
    const bones=new T.SkeletonHelper(hiker.root);
    bones.material.depthTest=false;bones.material.depthWrite=false;bones.renderOrder=3;
    helper.add(bones);
  });
  const chair=new T.Group();
  const timber=new T.MeshStandardMaterial({color:'#8a643d',roughness:.95});
  for(const [x,y,z,w,h,d] of [[0,.293,0,.52,.055,.47],[-.2,.14,0,.05,.28,.35],[.2,.14,0,.05,.28,.35]]){
    const m=new T.Mesh(new T.BoxGeometry(w,h,d),timber);
    m.position.set(x,y,z);m.castShadow=true;m.receiveShadow=true;chair.add(m);
  }
  scene.add(chair);
  return {key,hiker,helper,chair};
});
let paused=matchMedia('(prefers-reduced-motion: reduce)').matches,mode='walk',which='both';
function frame(){
  const aspect=view.clientWidth/Math.max(1,view.clientHeight);
  camera.aspect=aspect;camera.updateProjectionMatrix();
  renderer.setSize(view.clientWidth,view.clientHeight);
  const width=which==='both'?1.2:.72;
  const distance=Math.max(1.1,width/aspect)/Math.tan(camera.fov*Math.PI/360);
  camera.position.set(.08,1.44,-distance);orbit.target.set(0,.94,0);orbit.update();
}
function updateView(){
  for(const [i,{key,hiker,chair,helper}] of hikers.entries()){
    hiker.root.visible=which==='both'||which===key;
    hiker.root.position.x=which==='both'?(i?-.64:.64):0;
    helper.visible=hiker.root.visible&&get('skeleton').checked;
    chair.visible=hiker.root.visible&&mode==='sit';
    chair.position.x=hiker.root.position.x;
  }
  for(const b of document.querySelectorAll('[data-mode]'))b.setAttribute('aria-pressed',b.dataset.mode===mode);
  get('play').textContent=paused?'Play':'Pause';
}
for(const b of document.querySelectorAll('[data-mode]'))b.onclick=()=>{mode=b.dataset.mode;paused=false;updateView();};
get('play').onclick=()=>{paused=!paused;updateView();};
get('skeleton').onchange=updateView;
get('reset').onclick=frame;
get('which').onchange=e=>{which=e.target.value;frame();updateView();};
new ResizeObserver(frame).observe(view);
frame();updateView();
let last=0;
function draw(ms){
  const dt=paused?0:Math.min(.08,(ms-last)/1000)*Number(get('speed').value);last=ms;
  const speed=mode==='walk'?1.62:mode==='run'?3.45:0;
  if(dt)for(const {hiker} of hikers)hiker.update(dt,speed>0,mode==='sit',dt*speed,0,true);
  orbit.update();renderer.render(scene,camera);requestAnimationFrame(draw);
}
requestAnimationFrame(draw);
`;
await build({stdin:{contents:code,resolveDir:here},define:{FILES:JSON.stringify(files)},bundle:true,format:'esm',minify:true,
  target:'es2022',outfile:path.join(out,'studio.js')});
await fs.writeFile(path.join(out,'index.html'),`<!doctype html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>Trail hikers · The Reindeer Trail</title><link rel="stylesheet" href="../brand.css">
<style>
*{box-sizing:border-box}body{margin:0;background:var(--cabin-paper);color:var(--cabin-ink);font:400 1rem/1.4 var(--sans);display:grid;grid-template-rows:auto 1fr auto;min-height:100svh}
header,footer,nav,.row{display:flex;align-items:center;gap:.55rem;flex-wrap:wrap}
header,footer{padding:clamp(.8rem,2vw,1.65rem) 3vw;justify-content:space-between;gap:1rem}
h1{margin:0;font:400 clamp(2.1rem,3.6vw,3.4rem)/1 var(--serif);letter-spacing:-.03em}
button,select,label{font:500 .94rem var(--sans);color:inherit;border:1px solid var(--line);border-radius:4px;background:transparent;padding:.6rem .85rem;cursor:pointer;min-height:42px}
button:hover,select:hover,label:hover{border-color:currentColor}
label{display:flex;align-items:center;gap:.35rem}
input{accent-color:var(--cabin-ink)}
button[aria-pressed=true],#play{color:var(--cabin-paper);background:var(--cabin-ink);border-color:var(--cabin-ink)}
#studio{position:relative;background:radial-gradient(ellipse at 52% 36%,#eeeadd,#c6cabb);min-height:56svh;overflow:hidden}
canvas{position:absolute;inset:0;cursor:grab}canvas:active{cursor:grabbing}
a{color:inherit;text-underline-offset:.2em}
.status{display:flex;gap:.3rem 1.2rem;flex-wrap:wrap;color:var(--dim);font-size:.88rem}
@media(max-width:780px){header,footer{justify-content:center;gap:.75rem}button,select,label{font-size:.85rem;padding:.45rem .65rem}h1{width:100%;text-align:center}.row,nav,.status{justify-content:center}}
</style></head><body>
<header><h1>Trail <em>hikers.</em></h1>
<nav aria-label="Preview motion"><button data-mode="idle">Idle</button><button data-mode="walk">Walk</button>
<button data-mode="run">Run</button><button data-mode="sit">Sit</button></nav>
<div class="row"><select id="which" aria-label="Hiker"><option value="both">Both hikers</option><option value="man">Man</option><option value="woman">Woman</option></select>
<label><input type="checkbox" id="skeleton">Skeleton</label></div></header>
<main id="studio" aria-label="Hikers under studio light. Drag to orbit and scroll to zoom."></main>
<footer><div><div class="status" aria-live="polite"><span id="man">Loading man…</span><span id="woman">Loading woman…</span></div>
<span>Drag to orbit · Scroll to zoom</span></div>
<div class="row"><button id="play">Pause</button><select id="speed" aria-label="Playback speed">
<option value=".25">¼ speed</option><option value=".5">½ speed</option><option value="1" selected>Normal speed</option></select><button id="reset">Reset view</button></div>
<a href="../tour/">Cabin walkthrough</a></footer>
<script type="module" src="./studio.js"></script></body></html>`);
console.log(path.join(out,'index.html'),Object.keys(files));
