import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import test from 'node:test';
import {PerspectiveCamera,Vector3} from 'three';
import {loopCues} from './drive-controls.js';
import {followCamera,roadSurface} from './smallwood-drive.js';
import {survey} from './smallwood/survey.js';

const read=name=>readFileSync(new URL('../../Website/media/smallwood/'+name,import.meta.url));
const terrain=read('height.bin');
const world=survey(JSON.parse(read('town.json')),new Int16Array(terrain.buffer,terrain.byteOffset,terrain.length/2));

test('Lake loop prompts distinguish the hairpin, the return direction, and unrelated roads',()=>{
  const cue=loopCues(world),route=world.route;
  function sample(i){
    const [x,z]=route[i],[a,b]=route[i-1],yaw=Math.atan2(a-x,b-z);
    const px=x+2*Math.sin(yaw),pz=z+2*Math.cos(yaw);
    assert.equal(cue(px,pz,yaw+Math.PI),'');
    return cue(px,pz,yaw);
  }
  assert.match(sample(4),/^Left · Cascade Trl/);
  assert.match(sample(9),/^Right · Cascade Trl/);
  assert.match(sample(43),/^Sharp Left · Lake Shore Dr/);
  assert.equal(cue(world.spawn.x,world.spawn.z,world.spawn.yaw),'');
  assert.equal(cue(300,400,0),'');
});

test('Grip follows dry, rainy, snowy conditions at individual pavement and soil contacts',()=>{
  const road=world.route[4],grass=[-20,8];
  assert.equal(world.surface(...grass),'grass');
  assert.deepEqual(roadSurface(world,'clear',0)(...road),{kind:'asphalt',wet:0,snow:0});
  assert.equal(roadSurface(world,'rain',0)(...road).wet,1);
  const snow=roadSurface(world,'snow',1);
  assert(snow(...road).snow>0&&snow(...road).snow<snow(...grass).snow);
});

test('Chase camera clears the terrain, wraps yaw, follows recovery and switches to the hood',()=>{
  const camera=new PerspectiveCamera(58,1.5,.065,550);
  const car={position:new Vector3(0,.806,0),forward:new Vector3(0,0,1),yaw:Math.PI-.01,speed:6};
  const follow=followCamera(camera,car,{height:()=>4});
  follow.update(1/60);
  assert(camera.position.y>=5.25);
  car.yaw=-Math.PI+.02;
  follow.update(1/60);
  assert(camera.position.z< -6&&Math.abs(camera.position.x)<.2);
  car.position.set(240,21,650);follow.cut();follow.update(1/60);
  assert(camera.position.distanceTo(car.position)<10);
  assert.equal(follow.toggle(),true);follow.update(1/60);
  assert(camera.position.distanceTo(car.position)<1.7);
  assert.equal(follow.toggle(),false);
});
