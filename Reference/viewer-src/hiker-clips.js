import * as T from 'three';

// Some rig exports contain only the bind pose or omit the seated idle. Bake
// missing cycles once, on a detached copy of the actual skeleton. Leave all
// authored clips alone. The equations below use metres, Y-up, facing -Z.
const vec=(...args)=>new T.Vector3(...args),quat=()=>new T.Quaternion();
const world=bone=>bone.getWorldPosition(vec());
const key=bone=>bone.name.toLowerCase().replace(/^.*mixamorig\d*[:_]?/,'').replace(/[^a-z0-9]/g,'');
function find(root,names){
  let result;
  root.traverse(node=>{
    if(!result&&node.isBone&&names.includes(key(node)))result=node;
  });
  return result;
}
export function hipBone(model){
  const named=find(model,['hips','hip','pelvis']);
  if(named)return named;
  // Some auto-riggers label the pelvis simply Root.
  const a=limb(model,-1).thigh,b=limb(model,1).thigh;
  return a?.parent?.isBone&&a.parent===b?.parent?a.parent:null;
}
function limb(root,side){
  const label=side<0?'left':'right';
  const part=(...names)=>find(root,names.flatMap(n=>[label+n,n+label,label[0]+n,n+label[0]]));
  return {side,thigh:part('upleg','thigh','upperleg'),shin:part('leg','shin','lowerleg','calf'),
    foot:part('foot','ankle'),arm:part('arm','upperarm'),elbow:part('forearm','lowerarm'),hand:part('hand','wrist')};
}

export function completeHikerClips(model,clips,yaw){
  const hips=hipBone(model),spine=find(model,['spine','spine1','spine01']),head=find(model,['head']);
  const limbs=[limb(model,-1),limb(model,1)];
  if(!hips || limbs.some(l=>Object.values(l).some(n=>n==null)))return;
  const frame=new T.Group();
  frame.add(model);frame.rotation.y=yaw;frame.updateMatrixWorld(true);
  const box=new T.Box3().setFromObject(model,true);
  const scale=1.79/(box.max.y-box.min.y);
  if(!Number.isFinite(scale)){frame.remove(model);return;}
  frame.scale.setScalar(scale);frame.position.y=-box.min.y*scale;
  frame.updateMatrixWorld(true);
  const origin=world(hips),bones=[hips,spine,head].filter(Boolean);
  const reference=new Map();
  for(const l of limbs)bones.push(l.thigh,l.shin,l.foot,l.arm,l.elbow);
  for(const b of bones)reference.set(b,{q:b.getWorldQuaternion(quat()),local:b.quaternion.clone()});
  const start=hips.position.clone();
  for(const l of limbs){
    for(const [bone,tip] of [[l.thigh,l.shin],[l.shin,l.foot],[l.arm,l.elbow],[l.elbow,l.hand]]){
      const axis=world(tip).sub(world(bone));
      reference.get(bone).length=axis.length();
      reference.get(bone).axis=axis.normalize();
    }
    l.side=Math.sign(world(l.thigh).x-origin.x)||l.side;
    l.upper=reference.get(l.thigh).length;l.lower=reference.get(l.shin).length;
    l.ankle=world(l.foot).y;l.hipOffset=world(l.thigh).y-origin.y;
    l.spread=Math.abs(world(l.thigh).x-origin.x);
  }
  function rotate(bone,delta){
    if(!bone)return;
    bone.quaternion.copy(bone.parent.getWorldQuaternion(quat()).invert())
      .multiply(delta).multiply(reference.get(bone).q).normalize();
    bone.updateWorldMatrix(false,false);
  }
  function aim(bone,direction){
    rotate(bone,quat().setFromUnitVectors(reference.get(bone).axis,direction.normalize()));
  }
  const pitch=(bone,radians)=>rotate(bone,quat().setFromAxisAngle(vec(1,0,0),radians));
  // Keep both ankles within reach at the ends of stance, even on rigs
  // with short legs. The run has a brief flight between the two contacts.
  function gait(contact,stride){
    const edge=Math.min(...limbs.map(l=>l.ankle-l.hipOffset+
      Math.sqrt(Math.max(.01,(l.upper+l.lower-.004)**2-(contact*stride/2+.012)**2-.04**2))));
    return {contact,stride,edge};
  }
  const stroll=gait(.51,1.42),sprint=gait(.28,2.5);
  function pose(kind,t){
    const sit=kind==='sit',run=kind==='run',move=kind==='walk'||run;
    const cycle=t*Math.PI*2,twist=move?.067*Math.sin(cycle):.016*Math.sin(cycle);
    const {contact,stride,edge}=run?sprint:stroll,beat=t%.5;
    let y=origin.y-.008+.006*Math.sin(cycle);
    if(sit)y=.415;
    if(kind==='walk')y=edge+(origin.y-.012-edge)*Math.sin(cycle)**2;
    if(run){
      const flight=(beat-contact)/(.5-contact);
      y=edge+(beat<contact?-.038*Math.sin(Math.PI*beat/contact):.09*4*flight*(1-flight));
    }
    const sway=move?.024*Math.sin(cycle):.008*Math.sin(cycle);
    hips.position.copy(hips.parent.worldToLocal(vec(origin.x+sway,y,origin.z)));
    rotate(hips,quat().setFromEuler(new T.Euler(0,twist,move?.018*Math.sin(cycle):0)));
    rotate(spine,quat().setFromEuler(new T.Euler((sit?-.12:run?.16:.035)+.013*Math.sin(cycle),-twist,0)));
    rotate(head,quat().setFromEuler(new T.Euler(.023*Math.cos(cycle*2),move?-.02*Math.sin(cycle):.105*Math.sin(cycle),0)));
    for(const l of limbs){
      const u=(t+(l.side<0?.5:0))%1;
      const s=Math.max(0,(u-contact)/(1-contact));
      const swing=Math.sin(s*Math.PI);
      // The stance foot travels backwards at the walker's speed. The other
      // foot rolls up, swings through and settles heel-first on the next beat.
      const z=move?(u<contact?u-contact/2:contact*(.5-s*s*(3-2*s)))*stride:sit?-.53:0;
      const foot=vec(origin.x+l.side*(l.spread+(sit?.05:0)),l.ankle+swing*(move?(run?.225:.116):0),origin.z+z);
      const thigh=world(l.thigh),leg=foot.clone().sub(thigh),length=Math.min(leg.length(),l.upper+l.lower-.0001);
      leg.normalize();
      const pole=vec(0,sit?.55:0,-1);pole.addScaledVector(leg,-leg.dot(pole)).normalize();
      const axis=(l.upper*l.upper+length*length-l.lower*l.lower)/(2*length);
      const knee=leg.multiplyScalar(axis).addScaledVector(pole,Math.sqrt(Math.max(0,l.upper*l.upper-axis*axis)));
      aim(l.thigh,knee);
      aim(l.shin,foot.sub(world(l.shin)));
      pitch(l.foot,move?-.48*swing*Math.cos(s*Math.PI):0);
      const back=move?Math.cos(u*Math.PI*2):0;
      aim(l.arm,vec(l.side*.14,-1,sit?-.16:(run?.63:.4)*back+.04));
      aim(l.elbow,vec(-l.side*.065,sit?-.29:run?-.19:-1,sit?-1:run?-.92:.37*back-.27));
    }
  }
  try{
    for(const [kind,duration] of Object.entries({idle:4,walk:.86,run:.7,sit:4.5})){
      if(clips[kind])continue;
      const times=[],positions=[],rotations=bones.map(()=>[]);
      const frames=kind==='walk'||kind==='run'?32:48;
      for(let i=0;i<=frames;i++){
        const t=i/frames;
        pose(kind,t);times.push(duration*t);positions.push(...hips.position.toArray());
        bones.forEach((b,j)=>rotations[j].push(...b.quaternion.toArray()));
      }
      const tracks=bones.map((bone,i)=>new T.QuaternionKeyframeTrack(bone.name+'.quaternion',times,rotations[i]));
      tracks.push(new T.VectorKeyframeTrack(hips.name+'.position',times,positions));
      clips[kind]=new T.AnimationClip('Trail '+kind,duration,tracks);
    }
  }finally{
    hips.position.copy(start);
    for(const [b,ref] of reference)b.quaternion.copy(ref.local);
    frame.remove(model);model.updateMatrixWorld(true);
  }
}
