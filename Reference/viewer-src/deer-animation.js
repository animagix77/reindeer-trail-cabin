// The exported whitetail faces +Z in metres. Clips own the stride and weight
// transfer. The terrain and the visitor's hand are only known at runtime.
import * as T from 'three';
import {clone} from 'three/addons/utils/SkeletonUtils.js';

const {clamp,lerp,damp,smoothstep}=T.MathUtils;
const V=()=>new T.Vector3(), Q=()=>new T.Quaternion();
const up=new T.Vector3(0,1,0),identity=Q();
const clips=['Idle','Walk','Bound','Graze','Alert'];

// Angles in the armature are bone-local. Convert a world-space adjustment
// through the parent so that Blender's roll and the visitor's yaw are preserved.
const parent=Q(),change=Q(),position=V(),scale=V();
function rotate(bone,delta){
  bone.parent.matrixWorld.decompose(position,parent,scale);
  change.copy(parent).invert().multiply(delta).multiply(parent);
  bone.quaternion.premultiply(change).normalize();
  bone.updateWorldMatrix(false,true);
}
const a=V(),b=V(),c=V(),axis=V(),pole=V(),mid=V(),direction=V(),delta=Q(),target=V();
function at(node,p){return p.setFromMatrixPosition(node.matrixWorld);}

// Solve the two upper segments for a translated hock. The hock and pastern
// retain the authored hoof roll. Only the lift above the local ground changes.
function plant(leg){
  const {upper,knee,hock,hoof,goal}=leg;
  at(upper,a);at(knee,b);at(hock,c);
  target.subVectors(goal,at(hoof,direction)).add(c);
  if(target.distanceToSquared(c)<1e-10)return;
  const l=a.distanceTo(b),m=b.distanceTo(c);
  axis.subVectors(target,a);
  const d=clamp(axis.length(),Math.abs(l-m)+1e-5,l+m-1e-5);
  axis.normalize();
  const along=(l*l+d*d-m*m)/(2*d);
  pole.subVectors(b,a);pole.addScaledVector(axis,-pole.dot(axis));
  if(pole.lengthSq()<1e-10){
    pole.copy(leg.bend);pole.addScaledVector(axis,-pole.dot(axis));
  }
  mid.copy(a).addScaledVector(axis,along).addScaledVector(pole.normalize(),Math.sqrt(Math.max(0,l*l-along*along)));
  hock.matrixWorld.decompose(position,leg.orientation,scale);
  rotate(upper,delta.setFromUnitVectors(b.sub(a).normalize(),direction.subVectors(mid,a).normalize()));
  at(hock,c);
  rotate(knee,delta.setFromUnitVectors(c.sub(mid).normalize(),direction.subVectors(target,mid).normalize()));
  hock.matrixWorld.decompose(position,delta,scale);
  rotate(hock,delta.invert().premultiply(leg.orientation));
}

// Sample the actual path of the nose through the two blended clips. This
// gives the path planner a consistent reach on a hill and for each age/size.
function contactCurve(sample,muzzle){
  const curve=[];
  for(let i=0;i<=24;i++){
    sample(i/24);
    curve.push(muzzle.getWorldPosition(V()));
  }
  const high=curve[0],low=curve.at(-1);
  if(!(high.y>.8 && high.y<1.75 && high.z>.4 && low.y<.18 && low.y>-.16 &&
    curve.every(p=>Math.abs(p.x)<.18 && p.z>.2 && p.z<=1.5)))throw Error('Unexpected whitetail scale, axes or grazing reach');
  function mouthPose(size,goalY){
    const y=goalY/size;
    let i=1;
    while(i<curve.length-1 && curve[i].y>y)i++;
    const p=curve[i-1],q=curve[i],t=clamp((p.y-y)/(p.y-q.y||1e-6),0,1);
    return {lower:(i-1+t)/24,reach:size*lerp(p.z,q.z,t),height:size*lerp(p.y,q.y,t)};
  }
  return {mouthPose,mouthHeight:high.y-.025};
}

export function makeRiggedDeer(gltf,variant,phase=0){
  const model=new T.Group(),rig=clone(gltf.scene);
  model.add(rig);
  let skins=0;
  rig.traverse(node=>{
    if(node.isSkinnedMesh && node.skeleton?.bones.length && node.geometry.attributes.skinWeight)skins++;
    if(node.isMesh){node.castShadow=true;node.receiveShadow=true;}
    if(/^Antlers(?:$|[_ .])/i.test(node.name))node.visible=variant==='buck';
  });
  if(!skins)throw Error('No skinned whitetail');
  const adjusted=[];
  function joint(name,mutable=false){
    const bone=rig.getObjectByName(name);
    if(!bone)throw Error('Missing whitetail joint '+name);
    if(mutable)adjusted.push({bone,rest:bone.quaternion.clone()});
    return bone;
  }
  const neck=joint('Neck',true),head=joint('Poll',true),muzzle=joint('Muzzle'),jaw=joint('Jaw',true);
  const legs=['FL','FR','HL','HR'].map((key,i)=>({
    upper:joint(key+'_Upper',true),knee:joint(key+'_Knee',true),hock:joint(key+'_Hock',true),
    hoof:joint(key+'_Hoof'),orientation:Q(),goal:V(),bend:V(),hind:i>=2,side:i%2?-1:1
  }));
  const mixer=new T.AnimationMixer(rig);
  const actions=clips.map(name=>{
    const clip=gltf.animations.find(c=>c.name.split('|').at(-1)===name);
    if(!clip?.tracks?.length || !(clip.duration>0))throw Error('Missing whitetail action '+name);
    const action=mixer.clipAction(clip).play();
    action.paused=true;
    return action;
  });
  function blend(time,stride,walk,bound,graze,alert){
    // Restore the last sampled pose before mixing. Three skips unchanged
    // bindings, including paused keys at a stationary visitor's hand.
    for(const {bone,rest} of adjusted)bone.quaternion.copy(rest);
    const stand=1-walk;
    const weights=[stand*(1-graze)*(1-alert),walk*(1-bound),walk*bound,stand*graze,stand*(1-graze)*alert];
    for(let i=0;i<actions.length;i++){
      const action=actions[i],duration=action.getClip().duration;
      action.time=i===1 || i===2 ? (stride%1)*duration : time%duration;
      action.setEffectiveWeight(weights[i]);
    }
    mixer.update(0);
    for(const {bone,rest} of adjusted)rest.copy(bone.quaternion);
  }
  const contacts=contactCurve(lower=>blend(0,0,0,0,lower,0),muzzle);
  blend(0,0,0,0,0,0);
  model.updateMatrixWorld(true);
  for(const leg of legs){
    const p=at(leg.hoof,a);
    if(!(Math.abs(p.y)<.12 && Math.abs(p.x)<.4 && p.z*(leg.hind?-1:1)>.05))throw Error('Unexpected hoof placement');
  }
  // Give each skin one conservative envelope. No CPU skinning pass is needed
  // for frustum culling, even on the first pose of an airborne bound.
  rig.traverse(node=>{
    if(!node.isSkinnedMesh)return;
    node.boundingSphere=new T.Sphere(new T.Vector3(0,.82,.18),1.8).applyMatrix4(node.matrixWorld.clone().invert());
  });

  let lastTime=null,attention=0,turn=0,pitch=0,roll=0,stamp=0,stampStart=-Infinity,stamped=false;
  function pose(time,stride,speed,lower,chew=0,look=0,alarmed=false,listening=false,cautious=false,reduced=false){
    const dt=lastTime===null?0:clamp(time-lastTime,0,.2);lastTime=time;
    const walk=smoothstep(speed,0,.38),bound=smoothstep(speed,.95,2.4);
    attention=damp(attention,alarmed||listening?1:0,8,dt);
    turn=damp(turn,look*(1-lower),9,dt);
    if(!cautious)stamped=false;
    if(cautious && !stamped && !reduced && speed<.12 && time-stampStart>4){
      stampStart=time;stamped=true;
    }
    const age=time-stampStart;
    stamp=alarmed||reduced?0:(1-walk)*(1-lower)*smoothstep(age,0,.28)*(1-smoothstep(age,.48,.58));
    model.rotation.set(0,0,0);model.position.set(0,0,0);
    blend(reduced?0:time+phase,stride,walk,bound,lower,attention);
    // Graze has its own bite cycle. Continue a smaller jaw motion after
    // swallowing a hand-fed apple and lifting the head back to idle.
    if(chew && !reduced)jaw.rotateZ(.035*(1-lower)*(1+Math.sin(time*7.4+phase)));
  }

  function fitHooves(ground,shadow,dt,meal){
    const actor=model.parent,s=actor.scale.x;
    model.updateWorldMatrix(true,true);
    let along=0,across=0;
    for(const leg of legs){
      const p=at(leg.hoof,leg.goal);
      const offset=(ground(p.x,p.z)??actor.position.y)-actor.position.y;
      along+=offset*(leg.hind?-1:1);across+=offset*leg.side;
      p.y=actor.position.y+offset+Math.max(0,p.y-actor.position.y);
      leg.bend.set(0,0,leg.hind?1:-1).applyQuaternion(actor.quaternion);
      if(!leg.hind && leg.side===(phase%4===0?1:-1)){
        p.y+=s*.12*stamp;p.addScaledVector(leg.bend,-.045*s*stamp);
      }
    }
    const slope=-Math.atan(along/(1.46*s)),bank=Math.atan(across/(.55*s));
    shadow.rotation.set(slope,actor.rotation.y,bank,'YXZ');
    pitch=damp(pitch,clamp(slope,-.28,.28),12,dt);
    roll=damp(roll,clamp(bank,-.15,.15),12,dt);
    model.rotation.set(pitch,0,roll);
    model.position.set(0,.8,0).sub(a.set(0,.8,0).applyQuaternion(model.quaternion));
    model.updateMatrixWorld(true);
    // Settle onto the lowest reachable contact rather than lengthening a leg.
    let drop=0;
    for(const leg of legs){
      at(leg.upper,a);at(leg.knee,b);at(leg.hock,c);
      const limit=a.distanceTo(b)+b.distanceTo(c);
      target.subVectors(leg.goal,at(leg.hoof,direction)).add(c).sub(a);
      const dy=Math.sqrt(Math.max(0,limit*limit-target.x**2-target.z**2));
      drop=Math.max(drop,-target.y-dy);
    }
    if(drop>0){model.position.y-=Math.min(.11,drop/s);model.updateMatrixWorld(true);}
    for(const leg of legs)plant(leg);
    if(Math.abs(turn)>.001){
      rotate(neck,delta.setFromAxisAngle(up,turn*.56));
      rotate(head,delta.setFromAxisAngle(up,turn*.34));
    }
    // Correct the last few centimetres on uneven ground. Keep neck travel
    // bounded so it cannot snap toward a hand before the grazing blend arrives.
    if(meal && at(muzzle,c).distanceTo(meal)<.35){
      for(const joint of [neck,head]){
        at(joint,a);
        delta.setFromUnitVectors(at(muzzle,b).sub(a).normalize(),direction.subVectors(meal,a).normalize());
        const angle=delta.angleTo(identity);
        if(angle>.18)delta.slerp(identity,1-.18/angle);
        rotate(joint,delta);
      }
    }
  }
  return {model,muzzle,pose,fitHooves,...contacts};
}
