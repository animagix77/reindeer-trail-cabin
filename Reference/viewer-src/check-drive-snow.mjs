import test from 'node:test';
import assert from 'node:assert/strict';
import {Group,PerspectiveCamera,Vector3} from 'three';
import {installDriveSnow} from './drive-snow.js';
import {atmosphere} from './tour-sky.js';

function setup(options={}){
  const group=new Group(),truck=new Group(),camera=new PerspectiveCamera();
  const field=installDriveSnow(group,{air:atmosphere(17.5,'snow'),...options});
  const [flakes]=group.children;
  const step=(dt=1/60,lights=true)=>field.update(truck,camera,dt,lights);
  return {field,flakes,step,camera,truck,u:flakes.material.uniforms};
}

test('Driving snow uses one fixed buffer and fades across levels without moving existing seeds',()=>{
  const {field,flakes,step}=setup();
  const geometry=flakes.geometry,seeds=geometry.attributes.seed;
  const normal=geometry.instanceCount;
  assert.equal(field.level,2);
  assert.equal(flakes.material.depthTest,true);
  assert.equal(flakes.material.depthWrite,false);
  assert(normal>0&&normal<seeds.count);
  field.setLevel(3);
  step();
  assert(geometry.instanceCount>normal&&geometry.instanceCount<seeds.count);
  for(let i=0;i<100;i++)step();
  assert.equal(geometry.instanceCount,seeds.count);
  field.setLevel(0);
  for(let i=0;i<100;i++)step();
  assert.equal(geometry.instanceCount,0);
  assert.equal(flakes.visible,false);
  field.setLevel(1);
  for(let i=0;i<100;i++)step();
  assert(geometry.instanceCount>0&&geometry.instanceCount<normal);
  assert.equal(geometry.attributes.seed,seeds);
  assert.equal(flakes.visible,true);
});

test('Streak velocity follows the camera in m/s, ignores teleports and restarts after a pause',()=>{
  const {camera,step,u}=setup();
  step(0);
  camera.position.z-=.2;
  step();
  assert.equal(u.eyeSpeed.value.z,-12);
  camera.position.z+=7;
  step();
  assert.equal(u.eyeSpeed.value.length(),0);
  camera.position.set(-92,12,346);
  const time=u.clock.value;
  step(0);
  assert.equal(u.clock.value,time);
  assert.equal(u.eyeSpeed.value.length(),0);
  step();
  assert.equal(u.eyeSpeed.value.length(),0);
});

test('Headlamp scatter follows truck heading, pitch, grade and the headlight switch',()=>{
  const {step,truck,u}=setup();
  truck.rotation.set(.18,.72,-.09);
  truck.position.set(-55,3.5,14);
  step();
  assert.equal(u.lamps.value,1);
  assert.deepEqual(u.truckAt.value,truck.position);
  const local=new Vector3(.8,1.1,-4);
  const beam=local.clone().applyQuaternion(truck.quaternion).applyMatrix3(u.toTruck.value);
  assert(beam.distanceTo(local)<1e-6);
  step(1/60,false);
  assert.equal(u.lamps.value,0);
});

test('Reduced motion starts still and can opt in, mobile draws fewer flakes',()=>{
  const {field,flakes,step,u}=setup({reduced:true,mobile:true});
  assert.equal(field.level,0);
  assert.equal(flakes.visible,false);
  step();
  assert.equal(u.clock.value,0);
  field.setLevel(2);
  step();
  assert.equal(flakes.visible,true);
  assert(flakes.geometry.attributes.seed.count<setup().flakes.geometry.attributes.seed.count);
});
