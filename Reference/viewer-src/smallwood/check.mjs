import {strict as assert} from 'node:assert';
import {test} from 'node:test';
import {readFileSync} from 'node:fs';
import * as T from 'three';
import {survey} from './survey.js';
import {buildSmallwood} from './index.js';
import {cabinShell} from './village.js';
import {batchStatic} from '../batch.js';
const dir=new URL('../../../Website/media/smallwood/',import.meta.url);
const town=JSON.parse(readFileSync(new URL('town.json',dir)));
const heights=new Int16Array(readFileSync(new URL('height.bin',dir)).buffer);
const world=survey(town,heights);

function sample(path,fn,step=1){
  let length=0;
  for(let i=1;i<path.length;i++){
    const [x,z]=path[i-1],dx=path[i][0]-x,dz=path[i][1]-z;
    const d=Math.hypot(dx,dz),n=Math.ceil(d/step);
    for(let j=1;j<=n;j++)fn(x+j*dx/n,z+j*dz/n,d/n);
    length+=d;
  }
  return length;
}

test('All extracted Smallwood road centerlines are connected, usable and in bounds',()=>{
  assert.equal(heights.length,town.grid[2]*town.grid[3]);
  const reach=new Set(),edges=new Map();
  let maxSlope=0,length=0;
  for(const road of world.roads){
    let y=world.height(...road.points[0]);
    length+=sample(road.points,(x,z,d)=>{
      const next=world.height(x,z);
      assert(!world.outside(x,z)&&!world.inWater(x,z));
      assert.equal(world.surface(x,z),'asphalt');
      maxSlope=Math.max(maxSlope,Math.abs((next-y)/d));
      y=next;
    });
    for(const p of road.points){
      const k=p.toString();
      if(!edges.has(k))edges.set(k,[]);
      edges.get(k).push(road);
    }
  }
  reach.add(world.roads.find(r=>r.name==='E Reindeer Trl'));
  for(const road of reach)for(const p of road.points)for(const next of edges.get(p.toString()))reach.add(next);
  assert.equal(reach.size,world.roads.length);
  assert(length>50420&&length<50440);
  assert(maxSlope<.31);
  assert.equal(new Set(world.roads.map(r=>r.name)).size,138);
});

test('The 3.05 mi loop meets the driveway, stays on centerlines and circles Mountain Lake exactly once',()=>{
  const {spawn,route}=world;
  assert.deepEqual(route[0],route.at(-1));
  const junction=world.nearest(spawn.x,spawn.z,spawn.yaw);
  assert.equal(junction.name,'E Reindeer Trl');
  assert(Math.hypot(route[0][0]-junction.x,route[0][1]-junction.z)<.01);
  const length=sample(route,(x,z)=>assert(world.nearest(x,z).distance<.01),3);
  assert(Math.abs(length-4914.525)<.1);
  const center=[-916,704];
  assert(world.inWater(...center));
  let angle=0;
  for(let i=1;i<route.length;i++){
    const a=route[i-1],b=route[i],u=a[0]-center[0],v=a[1]-center[1];
    angle+=Math.atan2(u*(b[1]-center[1])-v*(b[0]-center[0]),u*(b[0]-center[0])+v*(b[1]-center[1]));
  }
  assert(Math.abs(angle+2*Math.PI)<1e-6);
});

test('Geometry streams around a cross-town reset with unchanged roadside trunks and no orphaned scene',()=>{
  const scene=new T.Scene();
  const maps=Object.fromEntries(['asphalt','duff','turf','hardwoods'].map(k=>[k,new T.Texture()]));
  const live=buildSmallwood(scene,town,heights,maps,{season:{winter:.7},snow:.3});
  const {x,z}=live.spawn;
  const trees=live.nearbyTrees(x,z);
  assert(trees.length>100);
  for(const t of trees)assert(world.edge(t.x,t.z)>1.5&&!world.inWater(t.x,t.z));
  assert(live.colliders.length>1400);
  for(const h of live.colliders){
    const p=live.nearest(h.x,h.z);
    const c=Math.cos(h.yaw),s=Math.sin(h.yaw),a=h.x-p.x,b=h.z-p.z;
    const sep=Math.max(Math.abs(a*c-b*s)-h.width*.5,Math.abs(a*s+b*c)-h.depth*.5);
    assert(sep>1.4,'building too close to centerline near '+[h.x,h.z]);
  }
  live.update(-1132,470,5);
  live.update(x,z,6);
  assert.deepEqual(live.nearbyTrees(x,z),trees);
  const tiles=scene.children[0].children.length;
  assert(tiles>10&&tiles<100);
  scene.traverse(o=>{
    if(!o.isMesh)return;
    const g=o.geometry;
    g.computeBoundingSphere();
    assert(Number.isFinite(g.boundingSphere.radius));
    if(o.name==='Smallwood grade 1 m'){
      const xyz=g.attributes.position;
      for(let i=0;i<81*81;i+=377)
        assert(Math.abs(xyz.getY(i)-live.height(xyz.getX(i),xyz.getZ(i)))<.00001);
    }
  });
  live.dispose();
  assert.equal(scene.children.length,0);
});

test('Exterior extraction recovers hidden originals after batching and preserves walking resources',()=>{
  const scene=new T.Group(),g=new T.BoxGeometry(),m=new T.MeshLambertMaterial();
  let disposed=false;
  for(const resource of [g,m])resource.addEventListener('dispose',()=>{disposed=true;});
  for(let i=0;i<6;i++){
    const p=new T.Mesh(g,m);
    p.name=i===5?'Interior table':'Exterior · wall';
    p.position.x=i;
    scene.add(p);
  }
  batchStatic(scene);
  assert(!scene.children[0].visible);
  const shell=cabinShell(scene);
  const bounds=new T.Box3().setFromObject(shell.group,true);
  assert.equal(bounds.max.x,4.5);
  shell.dispose();
  assert(!disposed&&!scene.children[0].visible);
  assert.equal(scene.children.length,7);
});

// Offline regression driver. Only issue steering, throttle and brake controls
// to the real automatic. No pose updates, repositioning or skipped physics.
test('LC100 drives the entire loop from the driveway back without recovery',async t=>{
  const {createLC100}=await import('../lc100/drive.js');
  const {parcels}=await import('./village.js');
  const {forest}=await import('./woods.js');
  const {grid,colliders}=parcels(town,world,true);
  const trees=forest(world,grid);
  const car=await createLC100({...world,colliders,nearbyTrees:trees.nearbyTrees});
  t.after(()=>car.dispose());
  const p=car.position,home=[world.spawn.x,world.spawn.z],route=[home,...world.route,home];
  // Resample at half-metre spacing. The Stratton to Lake Shore hairpin
  // needs an early turn-in. Slow down on its approach and look further ahead.
  const path=[];
  let hairpin;
  for(let i=1;i<route.length;i++){
    const [x,z]=route[i-1],dx=route[i][0]-x,dz=route[i][1]-z;
    if(Math.hypot(x+1205.5,z-33.8)<.5)hairpin=path.length;
    const count=Math.ceil(Math.hypot(dx,dz)*2);
    for(let j=0;j<count;j++)path.push([x+dx*j/count,z+dz*j/count]);
  }
  assert(hairpin>0);
  let progress=0,distance=0;
  function heading(points){
    const [x,z]=path[Math.min(path.length-1,progress+points)];
    const angle=Math.atan2(p.x-x,p.z-z)-car.yaw;
    return Math.atan2(Math.sin(angle),Math.cos(angle));
  }
  for(let frame=0;frame<30*900 && progress<path.length-2;frame++){
    const horizon=Math.min(progress+98,path.length);
    let closest=Infinity;
    for(let k=progress;k<horizon;k++){
      const [x,z]=path[k],d=(p.x-x)**2+(p.z-z)**2;
      if(d<closest){closest=d;progress=k;}
    }
    const curve=Math.max(Math.abs(heading(37)-heading(10)),Math.abs(heading(18)-heading(8)));
    const delta=progress-hairpin;
    const pace=delta>-107&&delta<51?2.4:7.3-Math.min(4.3,curve*10);
    const turn=2.15*heading(delta>-97&&delta<3?54:20);
    const gas=Math.min(1,Math.max(0,.16+.65*(pace-car.speed)));
    const brake=Math.min(.66,Math.max(0,(car.speed-pace-.3)*.27));
    car.step(1/30,{turn,gas,brake});
    distance+=Math.abs(car.speed)/30;
    assert(!world.inWater(p.x,p.z)&&!world.outside(p.x,p.z));
    assert.equal(world.surface(p.x,p.z),'asphalt');
    assert(car.physics.tyres.some(w=>w.contact));
    assert.equal(car.physics.damageEvents.length,0);
  }
  assert(progress>=path.length-2);
  assert(distance>4800);
  assert(Math.hypot(p.x-home[0],p.z-home[1])<1);
});
