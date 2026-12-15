import assert from 'node:assert/strict';
import {test} from 'node:test';
import {readFileSync} from 'node:fs';
import * as T from 'three';
import {GLTFLoader} from 'three/addons/loaders/GLTFLoader.js';
import {prepareLC100} from './lc100/model.js';
import {WalkSpace} from './walking.js';
import {installParkedLC100,drivewayView} from './parked-lc100.js';

// Read the exported triangles, skipping browser-only images and unrelated cabin meshes.
async function geometry(file,filter){
  const bytes=readFileSync(new URL('../../'+file,import.meta.url));
  const length=bytes.readUInt32LE(12);
  const manifest=JSON.parse(bytes.subarray(20,20+length).toString());
  manifest.images=[];manifest.textures=[];
  manifest.materials=manifest.materials.map(m=>({name:m.name,doubleSided:true}));
  const roots=manifest.scenes[manifest.scene??0];
  if(filter)roots.nodes=roots.nodes.filter(i=>filter.test(manifest.nodes[i].name));
  bytes.fill(32,20,20+length);
  bytes.write(JSON.stringify(manifest),20,length,'utf8');
  const gltf=await new GLTFLoader().parseAsync(bytes.buffer.slice(bytes.byteOffset,bytes.byteOffset+bytes.byteLength),'');
  gltf.scene.updateMatrixWorld(true);
  return gltf.scene;
}

const site=await geometry('Reindeer Trail.glb',/^(Walk|Wooded terrain)/);
const truck=prepareLC100(await geometry('Website/media/drive/lc100.glb'));
const space=new WalkSpace();
site.traverse(object=>{
  if(!object.isMesh)return;
  let helper=object;
  while(helper&&!/^Walk(Surface|Block)_/.test(helper.name))helper=helper.parent;
  if(helper)space.add(object,helper.name);
});
const outside=site.getObjectByName('WalkSpawn_Outside').getWorldPosition(new T.Vector3());
const angle=5.4*Math.PI/180,c=Math.cos(angle),s=Math.sin(angle);
const plan=(x,y)=>new T.Vector3(4.65-.3048*(c*x+s*y),0,-8.5+.3048*(c*y-s*x));

class Element extends EventTarget {
  style={};
  offsetWidth=135;
  offsetHeight=44;
  children=[];
  setAttribute(){}
  append(child){this.children.push(child);}
  remove(){}
  getBoundingClientRect(){return {left:0,top:0,width:1280,height:720};}
}
const ui=new Element(),canvas=new Element();
let modal=false,available=true,visible=true,entered=0;
globalThis.window=Object.assign(new EventTarget(),{matchMedia:()=>({matches:false})});
globalThis.document=Object.assign(new EventTarget(),{
  body:new Element(),createElement:()=>new Element(),getElementById:id=>id==='room-ui'?ui:null,
  querySelector:()=>modal
});
globalThis.ResizeObserver=class {observe(){}disconnect(){}};

const world=new T.Scene(),camera=new T.PerspectiveCamera();
const start=drivewayView(space,outside);
const arrival=space.spawn(start.eye[0],start.eye[2],start.eye[1]);
let visitor=arrival;
const parked=installParkedLC100({vehicle:truck,world,space,camera,canvas,getBody:()=>visitor,
  enterDrive:()=>entered++,schedule:()=>{},available:()=>available,visibleFromCamera:()=>visible});
space.dynamicBlocker=parked.blocked;
const button=ui.children[0];
function aim(aspect=16/9){
  camera.position.fromArray(start.eye);
  camera.lookAt(new T.Vector3().fromArray(start.target));
  camera.aspect=aspect;
  camera.fov=aspect>=1?start.fov:T.MathUtils.clamp(T.MathUtils.radToDeg(2*Math.atan(Math.tan(Math.PI/6)/aspect)),start.fov,94);
  camera.near=.035;
  camera.updateProjectionMatrix();camera.updateMatrixWorld();
}

function vertices(object,visit){
  const vertex=new T.Vector3();
  object.traverseVisible(o=>{
    const a=o.geometry?.attributes.position;
    if(a)for(let i=0;i<a.count;i++)visit(vertex.fromBufferAttribute(a,i).applyMatrix4(o.matrixWorld));
  });
}

test('the four tires and ground shadow follow the rendered asphalt',()=>{
  const asphalt=[];
  site.traverse(o=>{if(/weathered asphalt/.test(o.material?.name))asphalt.push(o);});
  assert(asphalt.length);
  const ray=new T.Raycaster(new T.Vector3(),new T.Vector3(0,-1,0));
  function clearance(p){
    ray.ray.origin.set(p.x,2,p.z);
    const hit=ray.intersectObjects(asphalt,false)[0];
    assert(hit,'Expected asphalt under the LC100');
    return p.y-hit.point.y;
  }
  const normal=new T.Vector3(0,1,0).transformDirection(parked.root.matrixWorld);
  for(const id of ['FL','FR','RL','RR']){
    const lowest=new T.Vector3(0,100,0);
    vertices(truck.getObjectByName('Roll_'+id),v=>{if(v.dot(normal)<lowest.dot(normal))lowest.copy(v);});
    assert(Math.abs(clearance(lowest))<.001,'Tire '+id+' misses grade');
  }
  vertices(parked.root.getObjectByName('LC100 tire contact'),v=>{
    assert(Math.abs(clearance(v)-.003)<.0001,'Shadow should clear the crossfall by 3 mm');
  });
});

test('the driveway preset frames the whole truck and leaves the approach visible',()=>{
  for(const aspect of [16/9,4/3,390/844,360/800]){
    aim(aspect);parked.update();
    assert.equal(button.hidden,false);
    const screen=new T.Box3();
    vertices(truck,v=>screen.expandByPoint(v.project(camera)));
    const steps=plan(-3.15,-7.70).setY(.35).project(camera);
    assert(screen.min.x>-.98 && screen.max.x<steps.x && steps.x<.98);
    assert(screen.min.y>-.9 && screen.max.y<.9);
    assert(screen.min.z>0 && screen.max.z<1);
  }
});

test('the parking footprint stops visitors and preserves walking routes',()=>{
  const p=parked.root.position;
  assert.equal(space.spawn(p.x,p.z,1.49),null);
  const hit=space.move(arrival,p.x-arrival.x,p.z-arrival.z);
  assert(Math.hypot(hit.x-p.x,hit.z-p.z)>1.25);
  assert.equal(parked.blocked(p.x,p.z,p.y+3),false);
  const paths=[
    [[-8.8,-8.2],[-3.15,-7.70]], // front steps
    [[-8.8,-8.2],[-8.8,30.8],[6.9,30.8]], // basement
    [[-8.8,-8.2],[-8.2,24],[-15.3,54.1]], // yard
    [[-21,1],[-21,17],[-8.8,17]] // around the outer side and rear bumper
  ];
  for(const path of paths){
    let state=arrival;
    for(const location of path){
      const target=plan(...location);
      state=space.move(state,target.x-state.x,target.z-state.z);
      assert(Math.hypot(state.x-target.x,state.z-target.z)<.01,'Blocked at '+location);
    }
  }
});

test('Drive accepts button, V and single taps while allowing pan, pinch and dialogs',()=>{
  aim();parked.update();
  const pixel=truck.localToWorld(new T.Vector3(0,1.10,-1.9)).project(camera);
  function pointer(type,id=1,dx=0){
    const e=new Event('pointer'+type,{cancelable:true});
    Object.assign(e,{button:0,pointerId:id,clientX:(1+pixel.x)*640+dx,clientY:(1-pixel.y)*360});
    return canvas.dispatchEvent(e);
  }
  function keyboard(fields={}){
    const e=new Event('keydown',{cancelable:true});
    Object.defineProperty(e,'target',{value:document.body});
    document.dispatchEvent(Object.assign(e,{code:'KeyV',...fields}));
  }
  pointer('down');pointer('move',1,20);pointer('up');
  pointer('down');pointer('down',2);pointer('up',2);pointer('up');
  pointer('down');pointer('cancel');pointer('up');
  keyboard({repeat:true});keyboard({ctrlKey:true});
  assert.equal(entered,0);
  function inactive(){
    parked.update();assert(button.hidden);
    button.dispatchEvent(new Event('click'));keyboard();pointer('down');pointer('up');
    assert.equal(entered,0);
  }
  modal=true;inactive();modal=false;
  visible=false;inactive();visible=true;
  available=false;inactive();available=true;
  visitor={...arrival,label:'WalkSurface_MainFloor'};inactive();
  visitor={...arrival,x:arrival.x+10};inactive();visitor=arrival;
  camera.rotateY(Math.PI);inactive();
  aim();parked.update();
  button.dispatchEvent(new Event('click'));assert.equal(entered,1);
  parked.update();keyboard();assert.equal(entered,2);
  parked.update();pointer('down');assert.equal(pointer('up'),false);assert.equal(entered,3);
  parked.dispose();
  assert.equal(world.children.length,0);
  keyboard();pointer('down');pointer('up');assert.equal(entered,3);
});
