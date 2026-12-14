import test from 'node:test';
import assert from 'node:assert/strict';
import {Group,PerspectiveCamera,Vector3} from 'three';
import {installBarnDoors} from './barn-doors.js';
import {doorDrag} from './door-drag.js';

for(const angle of [-.6,.74]){
  test('Grab a pull, scrub in perspective and release on the rail at yaw '+angle,()=>{
    const object=new Group();object.name='BarnDoorBath';object.rotation.y=angle;
    const model=new Group();model.add(object);
    const controller=installBarnDoors(model,{reducedMotion:{matches:true}});
    const [door]=controller.doors;
    const camera=new PerspectiveCamera(65,1.5,.035,40);
    const point=object.localToWorld(new Vector3(.072,.98,-.067));
    camera.position.set(2,1.52,.2);
    camera.lookAt(point);camera.updateMatrixWorld();
    const canvas={getBoundingClientRect:()=>({left:14,top:24,width:900,height:600}),setAttribute(){},removeAttribute(){}};
    const drag=doorDrag(canvas,camera,{grabAt:()=>({door,contact:{point}})},controller);
    function pointer(amount){
      const p=point.clone().addScaledVector(door.axis,amount*door.travel).project(camera);
      return {pointerId:3,clientX:14+(1+p.x)*450,clientY:24+(1-p.y)*300};
    }
    drag.begin(pointer(0));
    assert(drag.move(pointer(.62)));
    assert(Math.abs(door.offset-.62*door.travel)<1e-6,'Handle should follow the pointer');
    drag.end(true,9);
    assert(Math.abs(door.offset-.62*door.travel)<1e-6,'Unrelated finger should have no effect');
    drag.end(false,3);
    assert.equal(door.offset,door.travel);
    point.addScaledVector(door.axis,door.travel);
    drag.begin(pointer(0));
    assert(drag.move(pointer(-.7)));
    drag.end(true,3);
    assert.equal(door.offset,door.travel,'A cancelled gesture restores the panel');
    drag.begin(pointer(0));
    const vertical=pointer(0);vertical.clientY+=60;
    assert.equal(drag.move(vertical),false,'Vertical swipe still turns the camera');
    assert.equal(door.offset,door.travel);
  });
}
