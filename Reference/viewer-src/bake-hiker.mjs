// node Reference/viewer-src/bake-hiker.mjs man    (after Prepare hikers.py)
// Adapt the authored Meshy/Mixamo takes to the trail floor and low Adirondack
// seat once, offline. Only the pelvis and chair limb tracks need changing.
import fs from 'node:fs/promises';
import assert from 'node:assert/strict';
import * as T from 'three';
import {readHiker} from './hiker-glb.mjs';

const who=process.argv[2];
assert(['man','woman'].includes(who),'Choose man or woman');
const input=new URL('../../build/hiker-source/'+who+'.glb',import.meta.url);
const output=new URL('../../Website/media/characters/'+who+'.glb',import.meta.url);
const {gltf,manifest,bin,write}=await readHiker(input);
const {scene}=gltf;
const rig={grounded:true};
const bone=name=>scene.getObjectByName('mixamorig'+name);
const hips=bone('Hips');
const point=node=>node.getWorldPosition(new T.Vector3());
const rotation=node=>node.getWorldQuaternion(new T.Quaternion());
const limbs=['Left','Right'].map(side=>({
  leg:['UpLeg','Leg','Foot'].map(joint=>bone(side+joint)),
  arm:['Arm','ForeArm','Hand'].map(joint=>bone(side+joint))
}));

function orient(node,q){
  node.quaternion.copy(rotation(node.parent).invert().multiply(q)).normalize();
  node.updateWorldMatrix(false,true);
}
function aim(node,child,target){
  const origin=point(node);
  const delta=new T.Quaternion().setFromUnitVectors(
    point(child).sub(origin).normalize(),target.clone().sub(origin).normalize());
  orient(node,delta.multiply(rotation(node)));
}
// Solve in the existing bend plane, preserving the wrist/boot orientation.
// Finger and toe animation consequently stays in the original local frames.
function place([upper,mid,end],target){
  const a=point(upper),b=point(mid),c=point(end),q=rotation(end);
  const near=a.distanceTo(b),far=b.distanceTo(c);
  const axis=target.clone().sub(a),d=T.MathUtils.clamp(axis.length(),Math.abs(near-far)+.0001,near+far-.0001);
  axis.normalize();
  const pole=b.clone().sub(a);
  pole.addScaledVector(axis,-axis.dot(pole)).normalize();
  const along=(near*near-far*far+d*d)/(2*d);
  const joint=a.clone().addScaledVector(axis,along).addScaledVector(pole,Math.sqrt(Math.max(0,near*near-along*along)));
  aim(upper,mid,joint);
  aim(mid,end,a.clone().addScaledVector(axis,d));
  orient(end,q);
}
function translate(where){
  hips.position.copy(hips.parent.worldToLocal(where));
  hips.updateWorldMatrix(false,true);
}
function chair(floor){
  // Calibrated on the skinned fabric under the pelvis, rather than bone
  // height, since the two outfits have different thicknesses.
  const drop=who==='man'?.075:.105;
  const offset=new T.Vector3(0,-drop,0);
  translate(point(hips).add(offset));
  for(const {leg,arm} of limbs){
    const knee=point(leg[1]),wrist=point(arm[2]),foot=point(leg[2]);
    foot.y+=drop-floor;
    // Clear slats under the low front rail. A foot already extended beyond
    // the rail keeps the original travel as the character shifts their weight.
    const distance=foot.z-point(hips).z;
    foot.z+=.19*(1-T.MathUtils.smoothstep(distance,.22,.59));
    place(leg,foot);
    const contact=1-T.MathUtils.smoothstep(wrist.y-knee.y,.16,.32);
    const adjustment=point(leg[1]).sub(knee).multiplyScalar(contact*.73);
    place(arm,wrist.add(adjustment));
  }
}

// Blender exports these clips with uniform sampling and one unshared output
// per channel. Refuse a different layout before writing any output file.
const outputs=manifest.animations.flatMap(a=>a.samplers.map(s=>manifest.accessors[s.output].bufferView));
function track(anim,node,path,count){
  const channel=anim.channels.find(c=>c.target.path===path&&
    T.PropertyBinding.sanitizeNodeName(manifest.nodes[c.target.node].name)===node.name);
  const sampler=anim.samplers[channel.sampler];
  const acc=manifest.accessors[sampler.output],view=manifest.bufferViews[acc.bufferView];
  const width=path==='rotation'?4:3;
  assert.equal(outputs.filter(i=>i===acc.bufferView).length,1);
  assert.equal(acc.count,count);assert.equal(acc.componentType,5126);
  assert.equal(acc.type,'VEC'+width);assert(!view.byteStride&&!acc.sparse);
  const values=new Float32Array(bin.buffer,bin.byteOffset+(view.byteOffset||0)+(acc.byteOffset||0),width*count);
  const component=path==='rotation'?node.quaternion:node.position;
  const previous=component.clone();
  return i=>{
    component.toArray(values,i*width);
    if(width===4&&i>0&&component.dot(previous)<0){
      for(let j=i*width;j<i*width+4;j++)values[j]*=-1;
    }
    previous.fromArray(values,i*width);
  };
}

for(const clip of gltf.animations){
  const anim=manifest.animations.find(a=>a.name===clip.name);
  const times=clip.tracks.find(t=>t.name===hips.name+'.position').times;
  const count=times.length;
  const sit=/chair/i.test(clip.name),run=/running/i.test(clip.name),walk=/walking/i.test(clip.name);
  const record=[track(anim,hips,'translation',count)];
  const edited=sit?limbs.flatMap(({arm,leg})=>[...arm,...leg]):[];
  for(const node of edited)record.push(track(anim,node,'rotation',count));
  const mixer=new T.AnimationMixer(scene);
  const action=mixer.clipAction(clip).play();action.paused=true;
  function pose(i){
    action.time=times[i];mixer.update(0);scene.updateMatrixWorld(true);
  }
  const origins=[],grounds=[],steps=[];
  let toes;
  for(let i=0;i<count;i++){
    pose(i);
    origins.push(point(hips));
    const ground=new T.Box3().setFromObject(scene,true).min.y;
    grounds.push(ground);
    const next=limbs.map(({leg})=>point(leg[2].children[0]));
    if((walk||run)&&i>0){
      for(const [j,v] of next.entries()){
        const prev=toes[j];
        if(Math.max(prev.y,v.y)<.056&&prev.z>v.z){
          steps.push((prev.z-v.z)*clip.duration/(times[i]-times[i-1]));
        }
      }
    }
    toes=next;
  }
  if(run||walk){
    steps.sort((a,b)=>a-b);
    const stride=steps[Math.floor(steps.length/2)];
    assert(stride>1&&stride<5,'No measurable stride for '+clip.name);
    rig[run?'runStride':'stride']=Number(stride.toFixed(4));
  }
  const origin=walk||run?origins.reduce((sum,p)=>sum.add(p),new T.Vector3()).divideScalar(count):origins[0].clone();
  origin.y=0;
  const drift=origins.at(-1).clone().sub(origins[0]);drift.y=0;
  const takeoff=Math.min(...grounds)+.019;
  for(let i=0;i<count;i++){
    pose(i);
    const pos=hips.position.clone(),rotations=edited.map(node=>node.quaternion.clone());
    if(sit)chair(grounds[i]);
    const corrected=point(hips).sub(origin).addScaledVector(drift,-times[i]/clip.duration);
    // A walk has continuous support. Keep the suspension phase of a run.
    if(!sit)corrected.y-=run?Math.min(grounds[i],takeoff):grounds[i];
    translate(corrected);
    for(const save of record)save(i);
    hips.position.copy(pos);
    edited.forEach((node,index)=>node.quaternion.copy(rotations[index]));
  }
  mixer.stopAllAction();mixer.uncacheRoot(scene);
  console.log(who,clip.name,count,'frames');
}
const extras=manifest.scenes[manifest.scene??0].extras??={};
extras.trailRig=rig;
await fs.mkdir(new URL('.',output),{recursive:true});
await write(output);
console.log(output.pathname,rig);
