import assert from 'node:assert/strict';
import test from 'node:test';
import {existsSync} from 'node:fs';
import {readFile} from 'node:fs/promises';
import {GLTFLoader} from 'three/addons/loaders/GLTFLoader.js';
import * as T from 'three';
import {installWildlife} from './wildlife.js';
import {makeRiggedDeer} from './deer-animation.js';

// Lightweight, asymmetric test skeleton. Real files are loaded externally,
// so exercise mixer bindings and the leg solver without shipping sample meshes.
function fixture(){
  const scene=new T.Group(),bones=[];
  function joint(name,parent,x,y,z){
    const b=new T.Bone();b.name=name;b.position.set(x,y,z);parent.add(b);bones.push(b);return b;
  }
  const body=joint('Body',scene,0,0,0);
  const neck=joint('Neck',body,0,.887,.366);
  const head=joint('Poll',neck,0,.41,.259);
  joint('Muzzle',head,0,-.08,.318);
  joint('Jaw',head,0,-.06,.16);
  joint('Antlers',head,0,.1,0);
  for(const front of [true,false])for(const left of [true,false]){
    const code=(front?'F':'H')+(left?'L':'R');
    const sign=front?1:-1;
    const upper=joint(code+'_Upper',body,left?.14:-.14,.81,.35*sign);
    const knee=joint(code+'_Knee',upper,0,-.35,-.097*sign);
    const hock=joint(code+'_Hock',knee,0,-.26,.097*sign);
    const pastern=joint(code+'_Pastern',hock,0,-.1,-.05);
    joint(code+'_Hoof',pastern,0,-.1,.05);
  }
  const geom=new T.BoxGeometry(.3,.4,1),count=geom.attributes.position.count;
  geom.setAttribute('skinIndex',new T.Uint16BufferAttribute(new Uint16Array(count*4),4));
  geom.setAttribute('skinWeight',new T.Float32BufferAttribute(new Float32Array(count*4).map((v,i)=>+(i%4===0)),4));
  const mesh=new T.SkinnedMesh(geom,new T.MeshBasicMaterial());
  scene.add(mesh);scene.updateMatrixWorld(true);mesh.bind(new T.Skeleton(bones));
  const times=[0,.5,1],q=x=>new T.Quaternion().setFromAxisAngle(new T.Vector3(1,0,0),x).toArray();
  return {scene,animations:['Idle','Walk','Bound','Graze','Alert'].map(name=>{
    const pitch=name==='Graze'?2.29:name==='Alert'?-.19:0,flex=name==='Graze'?-.62:0;
    const lift=name==='Walk'?.044:name==='Bound'?.18:0;
    return new T.AnimationClip(name,1,[
      new T.QuaternionKeyframeTrack('Neck.quaternion',times,[...q(pitch),...q(pitch),...q(pitch)]),
      new T.QuaternionKeyframeTrack('Poll.quaternion',times,[...q(flex),...q(flex),...q(flex)]),
      new T.VectorKeyframeTrack('Body.position',times,[0,0,0,0,lift,0,0,0,0])
    ]);
  })};
}
const point=node=>node.getWorldPosition(new T.Vector3());
function animal(glb,kind='doe',size=1){
  const deer=makeRiggedDeer(glb,kind),root=new T.Group(),shadow=new T.Object3D();
  root.add(deer.model);root.scale.setScalar(size);
  const feet=['FL','FR','HL','HR'].map(name=>root.getObjectByName(name+'_Hoof'));
  function sample({t=0,dt=1/60,stride=0,speed=0,lower=0,alert=false,reduced=false,look=0,ground=()=>0,meal=null}={}){
    deer.pose(t,stride,speed,lower,0,look,false,alert,alert,reduced);
    deer.fitHooves(ground,shadow,dt,meal);
    return feet.map(point);
  }
  return {deer,root,shadow,sample};
}
test('the herd shares geometry but has separate skeletons, visibility and stride clocks',()=>{
  const scene=fixture(),a=animal(scene,'yearling',.79),b=animal(scene,'buck',1.08);
  const skin=r=>r.getObjectByProperty('isSkinnedMesh',true);
  assert.equal(skin(a.root).geometry,skin(b.root).geometry);
  assert.notEqual(skin(a.root).skeleton.bones[0],skin(b.root).skeleton.bones[0]);
  assert.equal(a.root.getObjectByName('Antlers').visible,false);
  assert.equal(b.root.getObjectByName('Antlers').visible,true);
  assert.throws(()=>makeRiggedDeer({...scene,animations:scene.animations.slice(1)},'doe'));
  const first=a.sample({stride:.5,speed:.45});
  assert(first.every(p=>Math.abs(p.y-.044*.79)<1e-5));
  assert(b.sample({stride:.5,speed:3.15}).every(p=>Math.abs(p.y-.18*1.08)<1e-5));
  assert(a.sample({stride:1.5,speed:.45,t:9}).every((p,i)=>p.distanceTo(first[i])<1e-6));
  assert(a.sample({stride:2,speed:.45,t:10}).every(p=>Math.abs(p.y)<1e-6));
});
test('terrain changes do not disturb sole contact or repeat a one-shot stamp',()=>{
  const {root,sample,shadow}=animal(fixture(),'buck',1.08);
  root.position.set(-4,1.5,8);root.rotation.y=1.24;
  const ground=(x,z)=>1.5+.081*(x+4)-.052*(z-8);
  for(let i=0;i<90;i++){
    const feet=sample({t:i/60,ground,alert:true});
    for(const [k,p] of feet.entries()){
      const error=p.y-ground(p.x,p.z);
      if(k===0 && i<=35){
        if(i===20)assert(error>.11);
      }else assert(Math.abs(error)<.001,'sole clearance '+error);
    }
  }
  assert(Math.abs(shadow.rotation.x)>.01);
  const reduced=animal(fixture());
  reduced.sample({alert:true,reduced:true});
  assert(reduced.sample({t:.3,alert:true,reduced:true}).every(p=>Math.abs(p.y)<1e-5));
});
test('feeding reach follows the exported neck curve, even at a rotated yearling scale',()=>{
  const {root,deer,sample}=animal(fixture(),'yearling',.79);
  root.position.set(3,.9,4);root.rotation.y=2.4;
  for(const h of [.1,.36,.67,.85]){
    const {lower,reach,height}=deer.mouthPose(.79,h);
    assert(Math.abs(height-h)<.001);
    const goal=root.position.clone().add(new T.Vector3(.03,h,reach).applyQuaternion(root.quaternion));
    sample({lower,ground:()=>.9,meal:goal});
    assert(point(deer.muzzle).distanceTo(goal)<.012);
    sample({lower,ground:()=>.9});
    assert(Math.abs(point(deer.muzzle).y-root.position.y-h)<.005);
  }
});
test('late arrivals preserve routes, pending food and the animal identities',()=>{
  const scene=new T.Scene(),camera=new T.PerspectiveCamera();
  const space={heights:()=>[{label:'WalkSurface_ParcelGround',y:0}],settle:()=>true,blocks:new Map()};
  let state;
  const herd=installWildlife(scene,space,camera,{colliders:{},onChange:event=>{state=event;}});
  camera.position.fromArray(herd.view.eye);camera.lookAt(new T.Vector3().fromArray(herd.view.target));
  herd.update(camera,'yard',0);
  const actors=scene.getObjectByName('Backyard wildlife').children.filter(o=>o.isGroup);
  assert.equal(actors.length,3);
  assert(herd.hold('apple'));
  for(let i=1;i<=90;i++)herd.update(camera,'yard',i/30);
  assert(state.message.includes('curious deer'));
  const positions=actors.map(o=>o.position.clone()),oldSkins=actors.map(o=>o.children[0]);
  assert.equal(herd.useRiggedDeer(null),false);
  assert(actors.every((o,i)=>o.children[0]===oldSkins[i]));
  assert(herd.useRiggedDeer(fixture()));
  assert(actors.every((o,i)=>o.parent && o.position.equals(positions[i]) && o.children[0]!==oldSkins[i]));
  assert(actors[1].getObjectByName('Antlers').visible);
  assert(!actors[0].getObjectByName('Antlers').visible);
  assert.equal(state.holding,'apple');
  for(let i=91;i<1800 && state.holding;i++)herd.update(camera,'yard',i/30);
  assert(state.message.includes('from your hand'));
  assert.equal(state.inventory.apple,4);
});

// Override DEER_GLB to test a candidate export before adding it to the site.
const shipped=new URL('../../Website/media/characters/doe.glb',import.meta.url);
if(process.env.DEER_GLB || existsSync(shipped))test('authored whitetail walks in four beats and leaves the ground in flight',async()=>{
  const bytes=await readFile(process.env.DEER_GLB||shipped);
  const loader=new GLTFLoader();
  loader.register(()=>({name:'Geometry only',async loadMaterial(){return new T.MeshStandardMaterial();}}));
  const gltf=await loader.parseAsync(bytes.buffer.slice(bytes.byteOffset,bytes.byteOffset+bytes.length),'');
  for(const [speed,length] of [[.43,.83],[3.1,1.67]]){
    const {root,sample}=animal(gltf);
    const ground=(x,z)=>.10*x+.15*z,dt=length/(120*speed);
    let previous=null,airborne=0,contacts=0,slip=0;
    const touchdowns=[],lift=[0,0,0,0];
    for(let i=0;i<=240;i++){
      const stride=i/120;
      root.position.z=length*stride;root.position.y=ground(0,root.position.z);
      const feet=sample({t:i*dt,dt,stride,speed,ground});
      for(const p of feet)p.y-=ground(p.x,p.z);
      if(i>120){
        if(feet.every(p=>p.y>.005))airborne++;
        feet.forEach((p,j)=>{
          assert(p.y>-.004,'Hoof sank into terrain');
          lift[j]=Math.max(lift[j],p.y);
          if(p.y<.009 && previous[j].y>=.009)touchdowns.push(i);
          if(p.y<.009 && previous[j].y<.009){slip+=p.distanceTo(previous[j]);contacts++;}
        });
      }
      previous=feet;
    }
    assert.equal(touchdowns.length,4);
    assert(slip/contacts<.0015,'Foot sliding while planted');
    if(speed<1){
      assert.equal(airborne,0);
      assert(touchdowns.slice(1).every((n,i)=>n-touchdowns[i]>23),'Missing four-beat cadence');
    }else assert(airborne>15 && lift.every(y=>y>.16),'No suspension or lift in bound');
  }
});
