import * as T from 'three';
import {clone} from 'three/addons/utils/SkeletonUtils.js';
import {completeHikerClips,hipBone} from './hiker-clips.js';

// All visitors share the source geometry, textures and clips. A mixer and a
// cloned skeleton belong to one visitor only, including their attached gear.
const heading={'+Z':Math.PI,'-Z':0,'+X':Math.PI/2,'-X':-Math.PI/2};
const types={
  idle:/idle|breath|standing|standstill/,
  walk:/walk|stroll|hiking/,
  run:/run|jog|sprint/,
  sit:/sit|seated|chair/
};
const finitePositive=n=>Number.isFinite(n)&&n>0;
const targetHeight=1.79,seatHips=.415;
function sample(model,clip,blend){
  const mixer=new T.AnimationMixer(model);
  mixer.clipAction(clip).setEffectiveWeight(blend?.5:1).play();
  if(blend)mixer.clipAction(blend).setEffectiveWeight(.5).play();
  mixer.update(0);
  model.updateMatrixWorld(true);
  const box=new T.Box3().setFromObject(model,true);
  const center=hipBone(model)?.getWorldPosition(new T.Vector3())??box.getCenter(new T.Vector3());
  mixer.stopAllAction();mixer.uncacheRoot(model);model.updateMatrixWorld(true);
  return {box,center};
}
function clipsFor(model,asset){
  const clips={};
  for(const [role,pattern] of Object.entries(types)){
    const explicit=asset.clips?.[role];
    const clip=asset.animations?.find(c=>{
      if(explicit)return c.name===explicit;
      const name=c.name.toLowerCase().replace(/[ _-]/g,'');
      if(role!=='sit' && types.sit.test(name))return false;
      return pattern.test(name);
    });
    if(!clip?.tracks?.length || !finitePositive(clip.duration))continue;
    const bound=clip.tracks.some(track=>{
      const {nodeName}=T.PropertyBinding.parseTrackName(track.name);
      return T.PropertyBinding.findNode(model,nodeName)?.isBone;
    });
    if(bound)clips[role]=clip;
  }
  return clips;
}

// Network positions already describe travel. If a walk is a forward take,
// remove the ramp in its root track, retaining pelvic sway and vertical lift.
// Resolve axes in the parent's rest frame so Z-up source armatures work too.
function inPlace(model,clip){
  const hip=hipBone(model),roots=new Set();
  for(let b=hip;b;b=b.parent)roots.add(b);
  const origin=new T.Vector3(),drift=new T.Vector3();
  const tracks=clip.tracks.map(track=>{
    if(!track.name.endsWith('.position') || track.getValueSize()!==3)return track;
    const parent=T.PropertyBinding.findNode(model,T.PropertyBinding.parseTrackName(track.name).nodeName);
    if(!parent || (hip?!roots.has(parent):parent.isBone&&parent.parent?.isBone))return track;
    const v=track.values,t=track.times,duration=t.at(-1)-t[0];
    if(!finitePositive(duration))return track;
    drift.fromArray(v,v.length-3).sub(origin.fromArray(v));
    const frame=new T.Matrix3();
    if(parent.parent)frame.setFromMatrix4(parent.parent.matrixWorld);
    drift.applyMatrix3(frame);drift.y=0;
    if(drift.lengthSq()<.000001)return track;
    drift.applyMatrix3(frame.invert());
    const result=track.clone();
    for(let i=0;i<t.length;i++){
      const fraction=(t[i]-t[0])/duration;
      origin.fromArray(v,i*3).addScaledVector(drift,-fraction).toArray(result.values,i*3);
    }
    return result;
  });
  return new T.AnimationClip(clip.name,clip.duration,tracks);
}
function prepare(asset){
  if(!asset?.scene?.isObject3D)return null;
  const model=clone(asset.scene);
  let skinned=false;
  model.traverse(m=>{
    if(m.isSkinnedMesh && m.skeleton?.bones?.length && m.geometry.attributes.skinWeight)skinned=true;
  });
  if(!skinned)return null;
  model.updateMatrixWorld(true);
  const yaw=heading[asset.forward]??Math.PI;
  const clips=clipsFor(model,asset);
  if(!clips.idle || !clips.walk || !clips.sit)completeHikerClips(model,clips,yaw);
  if(!clips.idle || !clips.walk)return null;
  const {box,center}=sample(model,clips.idle);
  const height=box.max.y-box.min.y;
  if(!finitePositive(height))return null;
  const scale=targetHeight/height;
  const calibration=asset.scene.userData?.trailRig??{};
  const standing=new T.Vector3(-center.x,-box.min.y,-center.z);
  const seated=standing.clone();
  let lift=0;
  if(clips.sit){
    const sit=sample(model,clips.sit);
    if(calibration.grounded)seated.set(-sit.center.x,-sit.box.min.y,-sit.center.z);
    else if(hipBone(model))seated.set(-sit.center.x,seatHips/scale-sit.center.y,-sit.center.z);
    else seated.y=-sit.box.min.y;
    // A straight interpolation of pelvic height sinks the feet halfway
    // through the chair transition. Measure the actual boot soles at mid-blend.
    const half=sample(model,clips.idle,clips.sit);
    lift=T.MathUtils.clamp(-half.box.min.y-(standing.y+seated.y)/2,0,.16/scale);
  }
  for(const role of ['walk','run'])if(clips[role])clips[role]=inPlace(model,clips[role]);
  const stride=finitePositive(asset.stride)?asset.stride:finitePositive(calibration.stride)?calibration.stride*scale:1.42;
  const runStride=finitePositive(asset.runStride)?asset.runStride:finitePositive(calibration.runStride)?calibration.runStride*scale:2.5;
  return {model,clips,yaw,scale,standing,seated,lift,stride,runStride,grounded:!!calibration.grounded};
}

// Never use a network-provided URL. The host selects one of the two local
// assets. Loading starts only when a remote visitor of that type arrives.
export function hikerRigs(loadHiker){
  if(!loadHiker)return null;
  const cache=new Map();
  return avatar=>{
    const key=avatar==='woman'?'woman':'man';
    if(!cache.has(key)){
      cache.set(key,Promise.resolve().then(()=>loadHiker(key)).then(prepare).catch(()=>{
        cache.delete(key);
        return null;
      }));
    }
    return cache.get(key);
  };
}

export function riggedHiker(source,seed=0){
  const {clips,yaw,scale,standing,seated,lift,stride,runStride}=source;
  const root=new T.Group(),offset=new T.Group(),model=clone(source.model);
  root.name='Rigged trail hiker';root.rotation.y=yaw;root.scale.setScalar(scale);
  root.add(offset);offset.add(model);
  const skeletons=new Set();
  model.traverse(mesh=>{
    if(mesh.isMesh)mesh.receiveShadow=true;
    if(mesh.isSkinnedMesh)skeletons.add(mesh.skeleton);
  });
  const mixer=new T.AnimationMixer(model),actions={};
  for(const [role,clip] of Object.entries(clips)){
    const action=mixer.clipAction(clip);
    action.play();action.paused=true;
    actions[role]=action;
  }
  let clock=seed%100/21,phase=0,speed=0,sit=0,turn=0,seatClock=0,resting=false;
  function apply(role,weight,time){
    const action=actions[role];
    if(!action)return;
    action.weight=weight;
    action.time=T.MathUtils.euclideanModulo(time,action.getClip().duration);
  }
  function update(dt,walking,isSeated,distance,angle,live=true,immediate=false){
    if(isSeated&&!clips.sit)return false;
    const goal=isSeated?1:0;
    if(resting&&!live&&!walking&&goal===sit)return false;
    // Position packets arrive every 160 ms. Smooth speed for blend weights
    // but drive the cycle itself by the actual interpolated walking distance.
    const moving=walking&&!isSeated;
    const pace=moving&&dt>0?Math.min(4,distance/dt):0;
    speed=immediate?pace:T.MathUtils.damp(speed,pace,moving?5:16,dt);
    sit=immediate?goal:T.MathUtils.damp(sit,goal,13,dt);
    if(Math.abs(sit-goal)<.001)sit=goal;
    if(!moving && speed<.01)speed=0;
    const walk=T.MathUtils.smoothstep(speed,.02,.76)*(1-sit);
    const run=clips.run?T.MathUtils.smoothstep(speed,2.10,2.85):0;
    const reverse=Math.cos(angle)<-.12;
    if(reverse)angle-=Math.sign(angle)*Math.PI;
    turn=T.MathUtils.damp(turn,moving?T.MathUtils.clamp(angle,-1.12,1.12):0,12,dt);
    root.rotation.y=yaw+turn*(1-sit);
    if(moving)phase+=distance*(reverse?-1:1)/T.MathUtils.lerp(stride,runStride,run);
    if(live)clock+=dt;
    if(!sit)seatClock=0;
    else if(live&&isSeated)seatClock+=dt;
    apply('idle',1-walk-sit,clock);
    apply('walk',walk*(1-run),phase*clips.walk.duration);
    if(clips.run)apply('run',walk*run,phase*clips.run.duration);
    apply('sit',sit,seatClock);
    mixer.update(0);
    offset.position.lerpVectors(standing,seated,sit);
    // Most of the seat descent happens while the knees are still flexing.
    offset.position.y+=lift*4*sit*(1-sit)*(1+.44*(.5-sit));
    // The running take rolls the planted boot onto its toe. Between 30 Hz
    // samples and during a walk/run blend, the sole arcs below its keys.
    if(source.grounded)offset.position.y+=walk*run*(.006+.09*(1-run));
    resting=!live&&!moving&&speed===0&&sit===goal&&Math.abs(turn)<=.001;
    return !resting;
  }
  function dispose(){
    mixer.stopAllAction();mixer.uncacheRoot(model);
    for(const skeleton of skeletons)skeleton.dispose();
    root.removeFromParent();
  }
  return {root,update,dispose,canSit:!!clips.sit,get height(){return targetHeight-.43*sit+scale*lift*4*sit*(1-sit);}};
}
