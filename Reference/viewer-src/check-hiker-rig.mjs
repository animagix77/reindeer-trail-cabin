import test from 'node:test';
import assert from 'node:assert/strict';
import * as T from 'three';
import {hikerRigs,riggedHiker} from './hiker-rig.js';
import {makeHiker} from './hiker.js';

// No image decoder or network required. Each vertex follows a real joint and
// the soles and crown define the same 1.79 m reference height as the hiker.
function fixture(){
  const scene=new T.Group(),bones=[];
  function joint(name,parent,x,y,z=0){
    const bone=new T.Bone();
    bone.name='mixamorig'+name;bone.position.set(x,y,z);
    parent.add(bone);bones.push(bone);return bone;
  }
  const hip=joint('Hips',scene,0,.95),spine=joint('Spine',hip,0,.16);
  joint('Head',spine,0,.4);
  for(const [side,k] of [['Left',-1],['Right',1]]){
    const thigh=joint(side+'UpLeg',hip,k*.095,0);
    const knee=joint(side+'Leg',thigh,0,-.43,-.02);
    joint(side+'Foot',knee,0,-.42,.02);
    const arm=joint(side+'Arm',spine,k*.17,.25);
    const elbow=joint(side+'ForeArm',arm,k*.25,0);
    joint(side+'Hand',elbow,k*.26,0);
  }
  scene.updateMatrixWorld(true);
  const points=[],weights=[],indices=[];
  for(const [i,bone] of bones.entries()){
    const anchor=bone.getWorldPosition(new T.Vector3());
    for(const offset of [-.01,0,.01]){
      const y=bone.name.endsWith('Foot')?-.10:bone.name.endsWith('Head')?.28:0;
      points.push(anchor.x+offset,anchor.y+y,anchor.z);
      indices.push(i,0,0,0);weights.push(1,0,0,0);
    }
  }
  const geometry=new T.BufferGeometry();
  geometry.setAttribute('position',new T.Float32BufferAttribute(points,3));
  geometry.setAttribute('skinIndex',new T.Uint16BufferAttribute(indices,4));
  geometry.setAttribute('skinWeight',new T.Float32BufferAttribute(weights,4));
  const mesh=new T.SkinnedMesh(geometry,new T.MeshStandardMaterial());
  scene.add(mesh);mesh.bind(new T.Skeleton(bones));
  return {scene,animations:[],forward:'-Z'};
}
const point=(root,bone)=>root.getObjectByName('mixamorig'+bone).getWorldPosition(new T.Vector3());
const close=(x,y,tol=.001)=>assert(Math.abs(x-y)<tol,x+' differs from '+y);

test('different guests reuse a single source but own isolated skinned poses and gear',async()=>{
  const source=fixture();let loads=0,schedules=0;
  const pack=new T.Group();pack.name='Pack';source.scene.getObjectByName('mixamorigSpine').add(pack);
  const options={rigFor:hikerRigs(async gender=>{assert.equal(gender,'man');loads++;return source;}),schedule(){schedules++;}};
  const a=makeHiker('a','man',options),b=makeHiker('b','man',options);
  assert(a.root.children[0].visible,'Show procedural hiker during loading');
  assert.deepEqual(await Promise.all([a.ready,b.ready]),[true,true]);
  assert.equal(loads,1);assert.equal(schedules,2);
  assert(!a.root.children[0].visible);
  const first=a.root.getObjectByProperty('isSkinnedMesh',true),second=b.root.getObjectByProperty('isSkinnedMesh',true);
  assert.equal(first.geometry,second.geometry);
  assert.notEqual(first.skeleton,second.skeleton);
  assert.notEqual(a.root.getObjectByName('Pack'),b.root.getObjectByName('Pack'));
  a.pose(0,0,true);
  assert(a.seated&&!b.seated);close(point(a.root,'Hips').y,.415,.012);
  assert(point(a.root,'LeftLeg').z<-.31);
  assert(point(b.root,'Hips').y>.88);
  close(point(source.scene,'Hips').y,.95);
  a.dispose();
  for(let i=0;i<60;i++)b.update(1/60,true,false,1.6/60,0,true);
  assert(Number.isFinite(point(b.root,'RightFoot').y));
  b.dispose();
});
test('missing human takes are baked on the actual skeleton with planted stance and opposing arms',async()=>{
  const source=await hikerRigs(fixture)('woman');
  assert.deepEqual(Object.keys(source.clips),['idle','walk','run','sit']);
  for(const c of Object.values(source.clips)){
    assert(c.validate());
    for(const track of c.tracks){
      assert(track.values.every(Number.isFinite));
      const n=track.getValueSize();
      for(let i=0;i<n;i++)close(track.values[i],track.values[track.values.length-n+i],.002);
    }
  }
  const rig=riggedHiker(source);
  rig.update(.01,true,false,0,0,true);
  for(let i=0;i<60;i++)rig.update(1/60,true,false,1.42/60,0,true);
  const start=point(rig.root,'RightFoot');
  for(let i=0;i<30;i++)rig.update(1/60,true,false,1.42/60,0,true);
  const end=point(rig.root,'RightFoot');
  close(end.z-start.z,.71,.04);
  close(start.y,.1,.035);close(end.y,.1,.035);
  assert(point(rig.root,'RightHand').z<point(rig.root,'LeftHand').z);
  rig.dispose();
});
test('authored motion takes precedence and root travel does not move the networked hiker twice',async()=>{
  const f=fixture();
  const walk=new T.VectorKeyframeTrack('mixamorigHips.position',[0,.5,1],[0,.95,0,.02,1.02,-.75,0,.95,-1.5]);
  f.animations.push(new T.AnimationClip('Armature|Walking_01',1,[walk]));
  const source=await hikerRigs(()=>f)('man');
  const result=source.clips.walk.tracks[0].values;
  close(walk.values[8],-1.5);close(result[8],0);close(result[4],1.02);close(result[3],.02);
});
test('late loads, failed downloads and unrigged props retain a safe fallback',async()=>{
  let finish;
  const late=makeHiker('a','woman',{rigFor:hikerRigs(()=>new Promise(resolve=>{finish=resolve;}))});
  late.dispose();await Promise.resolve();finish(fixture());assert.equal(await late.ready,false);
  for(const load of [null,()=>{throw Error('unavailable');},()=>({scene:new T.Group()})]){
    const hiker=makeHiker('b','woman',{rigFor:hikerRigs(load)});
    assert.equal(await hiker.ready,false);assert(hiker.root.children[0].visible);
    hiker.update(.03,false,true,0,0,true);assert(hiker.seated);hiker.dispose();
  }
});
test('reduced motion lets a stationary party stop rendering and retains seat placement',async()=>{
  const hiker=makeHiker('c','woman',{rigFor:hikerRigs(fixture),reducedMotion:{matches:true}});
  assert(await hiker.ready);
  assert.equal(hiker.update(.02,false,false,0,0,true),false);
  assert.equal(hiker.update(.02,false,true,0,0,true),false);
  close(point(hiker.root,'Hips').y,.415*.945,.01);
  hiker.dispose();
});

for(const who of ['man','woman']){
  test(who+' ships a skinned hiker with four independently playable, grounded Meshy takes',async()=>{
    const {readHiker}=await import('./hiker-glb.mjs');
    const {gltf,manifest}=await readHiker(new URL('../../Website/media/characters/'+who+'.glb',import.meta.url));
    assert(manifest.skins[0].joints.length>=50,'finger joints retained');
    assert(manifest.images.length>=3&&manifest.images.every(i=>i.bufferView!=null));
    assert(manifest.materials[0].normalTexture&&manifest.materials[0].pbrMetallicRoughness.baseColorTexture);
    const source=await hikerRigs(()=>gltf)(who);
    assert.equal(gltf.animations.length,4);
    assert.deepEqual(Object.keys(source.clips),['idle','walk','run','sit']);
    assert.match(source.clips.sit.name,who==='man'?/Chair_Sit_Idle_M/:/Chair_Sit_Idle_F/);
    assert(source.stride>1.45&&source.stride<1.75&&source.runStride>2.9&&source.runStride<3.8);
    for(const [name,clip] of Object.entries(source.clips)){
      assert(clip.tracks.length>=56&&!clip.name.startsWith('Trail '));
      const rig=riggedHiker(source);
      const speed=name==='walk'?1.6:name==='run'?3.45:0;
      const dt=(name==='walk'?source.stride/speed:name==='run'?source.runStride/speed:clip.duration)/24;
      let top=-Infinity,floor=Infinity,reach=0;
      for(let i=0;i<24;i++){
        rig.update(dt,!!speed,name==='sit',dt*speed,0,true,true);
        rig.root.updateMatrixWorld(true);
        const box=new T.Box3().setFromObject(rig.root,true);
        const hip=point(rig.root,'Hips'),wrist=point(rig.root,'LeftHand');
        assert(Math.hypot(hip.x,hip.z)<.13,'no root travel');
        if(name==='idle')assert(point(rig.root,'Head').z>rig.root.getObjectByName('headfront').getWorldPosition(new T.Vector3()).z+.06,'facing down -Z');
        reach=Math.max(reach,wrist.distanceTo(hip));
        top=Math.max(top,box.min.y);floor=Math.min(floor,box.min.y);
        if(name==='sit')assert(hip.y>.405&&hip.y<.51,'chair height');
      }
      assert(floor>-.012&&floor<.008,name+' lowest sole '+floor);
      if(name==='run')assert(top>.05&&top<.17,'brief suspension');
      else assert(top<.011,name+' stance sole '+top);
      assert(reach>.18&&reach<.85,'arm swing');
      rig.dispose();
    }
    for(const mode of ['sit','run']){
      const rig=riggedHiker(source,4);
      rig.update(0,false,false,0,0,true,true);
      for(let i=0;i<32;i++){
        rig.update(1/60,mode==='run',mode==='sit',mode==='run'?3.45/60:0,0,true);
        rig.root.updateMatrixWorld(true);
        const contact=new T.Box3().setFromObject(rig.root,true).min.y;
        assert(contact>-.012&&(mode!=='sit'||contact<.012),mode+' transition heel '+contact);
      }
      rig.dispose();
    }
  });
}
