import assert from 'node:assert/strict';
import test from 'node:test';
import * as T from 'three';
import {installBarnDoors} from './barn-doors.js';

const ft=.3048;
function setup(){
  const model=new T.Group(),room=new T.Group();
  room.rotation.y=-.26;room.position.set(4,2.88,-8);model.add(room);
  for(const name of ['BarnDoorBath','BarnDoorPrimary']){
    const leaf=new T.Group();
    leaf.name=name;
    if(name.endsWith('Bath')){leaf.position.x=3;leaf.rotation.y=Math.PI/2;}
    const board=new T.Mesh(new T.BoxGeometry(.060,1.988,3.18*ft));
    board.position.set(.009,1.018,-3.18*ft/2);leaf.add(board);
    room.add(leaf);
  }
  const state={body:null,guests:[],motion:{matches:false},frames:0,shadows:0};
  const api=installBarnDoors(model,{
    getBody:()=>state.body,neighbors:()=>state.guests,reducedMotion:state.motion,
    schedule(){state.frames++;},invalidateShadows(){state.shadows++;}
  });
  return {...api,state};
}
function finish(api,time=0){
  for(let i=0;i<100;i++)if(!api.update(time+i/60))return;
  assert.fail('The door should settle and stop requesting frames');
}
function local(door,x,z,y=0){return door.object.localToWorld(new T.Vector3(x,y,z));}
function blocked(api,p){return api.blocked(p.x,p.z,p.y);}

test('both rails follow the authored local axes and update the live interaction volumes',()=>{
  const api=setup();
  assert.deepEqual(api.doors.map(d=>d.id),['bath','primary']);
  for(const door of api.doors){
    const center=door.center,origin=center.clone(),opening=door.opening.clone();
    const travel=(door.id==='bath'?2.73:3.26)*ft;
    const end=local(door,.009,travel-3.18*ft/2,.9825);
    const threshold=opening.clone();threshold.y-=.9825;
    assert(!blocked(api,threshold));
    assert(api.toggle(door));assert(door.closed);
    assert(api.update(0));
    for(let i=1;i<=5;i++)api.update(i/10);
    assert(center.distanceTo(origin)>.3 && center.distanceTo(end)>.3);
    finish(api,.5);
    assert.equal(door.center,center);
    assert(center.distanceTo(end)<1e-8);
    assert.deepEqual(door.opening,opening);
    assert(door.bounds.containsPoint(center));
    assert(door.hitBounds.containsPoint(local(door,.084,-.22*ft,.98)));
    assert(blocked(api,threshold));
    assert(api.toggle(door));finish(api);
    assert(center.distanceTo(origin)<1e-8);
    assert(!blocked(api,threshold));
  }
  assert.equal(api.state.frames,4);
  assert(api.state.shadows>4);
});

test('walking collision follows the panel and pull, with clearance on both sides and other floors',()=>{
  const api=setup(),door=api.doors[1];
  assert(blocked(api,local(door,-.20,-.4)));
  assert(blocked(api,local(door,.22,-.4)));
  assert(!blocked(api,local(door,-.23,-.4)));
  assert(!blocked(api,local(door,.25,-.4)));
  assert(blocked(api,local(door,.25,-.22*ft)));
  assert(!blocked(api,local(door,.19,.17)));
  for(const height of [-2.72,2.12])assert(!blocked(api,local(door,0,-.4,height)));
});

test('self and other guests protect the whole stroke before either direction starts',()=>{
  const api=setup(),door=api.doors[0];
  const parked=local(door,0,-.6),passage=local(door,0,.45);
  api.state.body=passage;
  assert(!api.toggle(door));assert(!door.closed);
  api.state.body=null;api.state.guests=[passage];
  assert(!api.toggle(door));assert.equal(api.state.frames,0);
  api.state.guests=[local(door,0,.45,-2.72)];
  assert(api.toggle(door));finish(api);
  api.state.guests=[parked];
  assert(!api.toggle(door));assert(door.closed);
  assert(!blocked(api,parked));
});

test('a guest entering mid-stroke reverses the door without jumping or moving through them',()=>{
  const api=setup(),door=api.doors[1],open=door.center.clone();
  const passage=local(door,0,.67);
  api.toggle(door);api.update(0);
  for(let i=1;i<=4;i++)api.update(i/10);
  const interrupted=door.center.clone();
  assert(interrupted.distanceTo(open)>.2);
  api.state.guests=[passage];
  assert(api.update(.45));assert(!door.closed);
  assert.deepEqual(door.center,interrupted);
  assert(api.update(.50));
  assert(door.center.distanceTo(interrupted)<.02);
  assert(!blocked(api,passage));
  finish(api,.5);
  assert(door.center.distanceTo(open)<1e-8);
});

test('reduced motion settles immediately, including when enabled during a simultaneous slide',()=>{
  const api=setup(),[bath,primary]=api.doors;
  api.toggle(bath);api.toggle(primary);
  api.update(3);assert(api.update(3.1));
  assert.equal(api.state.shadows,1);
  api.state.motion.matches=true;
  assert(!api.update(3.12));
  assert.equal(api.state.shadows,2);
  for(const door of api.doors){
    const threshold=door.opening.clone();threshold.y-=.9825;
    assert(blocked(api,threshold));
    assert(api.toggle(door));assert(!blocked(api,threshold));
  }
  assert(!api.update(4));assert.equal(api.state.shadows,4);
});

test('direct dragging holds the panel and releases to a stop or the interrupted target',()=>{
  const api=setup(),door=api.doors[1];
  assert(!api.dragTo(door,.5));
  api.toggle(door);api.update(0);api.update(.1);
  assert(api.beginDrag(door));assert(!api.beginDrag(door));
  assert(!api.toggle(door));assert(!api.dragTo(door,NaN));
  assert(api.dragTo(door,.21));
  assert(!api.update(5));assert.equal(door.offset,.21);
  assert(api.endDrag(door,true));assert(door.closed);
  finish(api,5);assert.equal(door.offset,door.travel);
  api.beginDrag(door);api.dragTo(door,.35);
  assert(api.endDrag(door));assert(!door.closed);
  finish(api);assert.equal(door.offset,0);
  api.beginDrag(door);
  api.dragTo(door,-2);assert.equal(door.offset,0);
  api.dragTo(door,2);assert.equal(door.offset,door.travel);
  api.endDrag(door);assert(door.closed);
});

test('a full-width drag stops at a visitor and settles away from the obstruction',()=>{
  const api=setup(),door=api.doors[0];
  api.state.body=local(door,0,.78);
  api.beginDrag(door);
  assert(!api.dragTo(door,door.travel));
  assert(Math.abs(door.offset-(.78-.19))<.001);
  assert(!blocked(api,api.state.body));
  assert(api.endDrag(door));assert(!door.closed);
  finish(api);assert.equal(door.offset,0);
});

test('two occupied edges hold until a safe path appears, even with reduced motion',()=>{
  const api=setup(),door=api.doors[1];
  api.state.motion.matches=true;
  const passage=local(door,0,.82),parked=local(door,0,-.8);
  api.beginDrag(door);api.dragTo(door,.48);
  api.state.body=passage;api.state.guests=[parked];
  assert(!api.endDrag(door));
  assert(!api.update(0));assert.equal(door.offset,.48);
  api.state.body=null;
  api.update(.1);assert.equal(door.offset,door.travel);assert(door.closed);
});
