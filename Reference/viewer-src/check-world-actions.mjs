import assert from 'node:assert/strict';
import * as T from 'three';
import {STANDING_EYE_HEIGHT} from './walking.js';
import {installFirewood} from './firewood.js';
import {installTourFires} from './fires.js';
import {installWorldActions} from './world-actions.js';
import {installBarnDoors} from './barn-doors.js';
import {makeHiker} from './hiker.js';

class Element extends EventTarget {
  hidden=true; textContent=''; classList={add(){},remove(){}};
  attributes=new Set();
  contains(node){return node===this;}
  getBoundingClientRect(){return {left:0,top:0,width:800,height:600};}
  focus(){} toggleAttribute(key,enabled){if(enabled)this.attributes.add(key);else this.attributes.delete(key);}
}
export function checkWorldActions(model,space){
  const canvas=new Element(),button=new Element(),label=new Element();
  const doc=new Element();doc.body=doc;doc.documentElement=new Element();
  doc.getElementById=id=>id==='world-action'?button:label;doc.querySelector=()=>null;
  const previousDocument=globalThis.document,previousWindow=globalThis.window;
  globalThis.document=doc;globalThis.window=new Element();
  try{
    const world=new T.Scene(),camera=new T.PerspectiveCamera(64,4/3,.035,200);
    const fires=installTourFires(world,model);
    const wood=installFirewood(world,model,space,camera,fires);
    let body,fire=false,furnace=true,taken=-1,tie=false,neighbors=[],clock=performance.now()*.001;
    const activities={open:false,grillInReach:true,offeringFood:false,openGrill(){this.open=true;}};
    const sceneControls={isFireLit:()=>fire,toggleFire(){fire=!fire;},
      isFurnaceOn:()=>furnace,toggleFurnace(){furnace=!furnace;}};
    const place=spot=>{body=spot;camera.position.set(spot.x,spot.y+spot.eye,spot.z);};
    const options={model,camera,canvas,activities,sceneControls,space,firewood:wood,
      getBody:()=>body,neighbors:()=>neighbors,seatOccupied:(id,resolving)=>id===taken && (!resolving||tie),
      seat(next,yaw){place(next);if(yaw!=null)camera.rotation.set(-.1,yaw,0,'YXZ');},schedule(){}};
    const barnDoors=installBarnDoors(model,{...options,reducedMotion:{matches:true}});
    const controls=installWorldActions({...options,barnDoors});
    function update(){
      wood.update(body,'yard',clock,activities.offeringFood);
      barnDoors.update(clock);controls.update();
    }
    function key(code){doc.dispatchEvent(Object.assign(new Event('keydown',{cancelable:true}),{code}));update();}
    function pointer(event,x=400,y=300,type='touch',id=1){
      canvas.dispatchEvent(Object.assign(new Event(event,{cancelable:true}),{pointerId:id,pointerType:type,button:0,clientX:x,clientY:y}));
    }
    function tap(){pointer('pointerdown');pointer('pointerup');update();}
    function center(name){return new T.Box3().setFromObject(model.getObjectByName(name),true).getCenter(new T.Vector3());}
    function approach(target,expected){
      const seen=new Set();
      for(const distance of [.97,1.32,1.55,1.8,2.1]){
        for(let i=0;i<30;i++){
          const angle=i*2*Math.PI/30,x=target.x+distance*Math.cos(angle),z=target.z+distance*Math.sin(angle);
          const spot=space.spawn(x,z,target.y+STANDING_EYE_HEIGHT,target.y);
          if(!spot || Math.abs(spot.y-target.y)>1.3)continue;
          place(spot);camera.lookAt(target);update();
          seen.add(label.textContent);
          if(!button.hidden && label.textContent===expected)return;
        }
      }
      assert.fail('No usable approach to '+expected+' at '+target.toArray()+' (found '+[...seen].join(', ')+')');
    }
    const ring=center('WalkBlock_FireRing'),chairBoards=[],finishes=[];
    model.traverse(o=>{if(o.isMesh && /^Adirondack slat timber/.test(o.material.name))chairBoards.push(o);});
    const ray=new T.Raycaster(),down=new T.Vector3(0,-1,0);
    // Exercise the visible seat and fan back of each chair, its facing and its walk blocker.
    for(let i=0;i<4;i++){
      const chair=center('WalkBlock_YardChair0'+i);approach(chair,'Sit by the fire');
      const anchor=model.getObjectByName('YardChairSeat0'+i);
      assert(anchor,'Missing seat pan anchor for chair '+i);
      const pan=anchor.getWorldPosition(new T.Vector3());
      const forward=ring.clone().sub(pan);forward.y=0;forward.normalize();
      const origin=pan.clone();origin.y+=.12;
      ray.set(origin,down);
      const slat=ray.intersectObjects(chairBoards,false)[0];
      assert(slat && Math.abs(slat.point.y-pan.y)<.025,'Seated position must meet the slats on chair '+i);
      const finish=slat.object.material.name.includes('burgundy')?'burgundy':'wood';
      if(finish==='burgundy'){
        const {r,g,b}=slat.object.material.color.clone().convertLinearToSRGB();
        assert(r>g*1.6 && b>g && r>b*1.25 && r<.68,'Expected a dark wine-red finish on chair '+i);
      }
      finishes.push(finish);
      origin.copy(pan).addScaledVector(forward,.35);origin.y+=.42;
      ray.set(origin,forward.clone().negate());
      const back=ray.intersectObjects(chairBoards,false)[0];
      assert(back && back.distance<1.02,'Expected a backrest behind the seated hiker on chair '+i);
      assert.equal(back.object.material.name.includes('burgundy'),finish==='burgundy','The back and seat finishes must match');
      const before={...body};pointer('pointerdown');pointer('pointermove',440,330);pointer('pointerup',440,330);update();
      assert(!controls.seated,'A look gesture cannot sit');
      tap();assert.equal(controls.seatId,i);assert(body.eye<before.eye-.25);
      assert(Math.hypot(body.x-pan.x,body.z-pan.z)<.001);
      assert(Math.abs(camera.position.y-pan.y-.82)<.001,'Eye height must follow the authored seat pan');
      assert(!space.spawn(pan.x,pan.z,body.y+STANDING_EYE_HEIGHT,body.y),'A visitor cannot stand inside a chair');
      const gaze=camera.getWorldDirection(new T.Vector3());gaze.y=0;gaze.normalize();
      assert(gaze.dot(forward)>.999,'The seated hiker must face the ring');
      assert.equal(label.textContent,'Stand up');
      tap();assert(controls.seated,'Free look while seated stays seated');
      if(i===1){taken=i;tie=true;controls.update();taken=-1;tie=false;}
      else key('KeyE');
      assert(!controls.seated);assert.deepEqual(body,before);
    }
    assert.deepEqual(finishes.sort(),['burgundy','burgundy','wood','wood']);
    const chair=center('WalkBlock_YardChair00');approach(chair,'Sit by the fire');
    taken=0;update();assert.notEqual(label.textContent,'Sit by the fire');
    taken=-1;update();const departure={...body};tap();
    neighbors=[departure];key('KeyE');assert(Math.hypot(body.x-departure.x,body.z-departure.z)>.5);
    assert(space.spawn(body.x,body.z,body.y+body.eye,body.y));neighbors=[];
    function pieceCenter(kind){
      const stock=world.getObjectByName('Gatherable '+kind),matrix=new T.Matrix4();
      stock.updateWorldMatrix(true,false);
      stock.getMatrixAt(stock.count-1,matrix);
      // A forked branch's bounding-box center can be empty air. Aim at an
      // actual face on the piece, including after placing it back on the pile.
      const geometry=stock.geometry,positions=geometry.attributes.position,index=geometry.index;
      const point=new T.Vector3();
      for(let i=0;i<3;i++)point.add(new T.Vector3().fromBufferAttribute(positions,index?index.getX(i):i));
      return point.divideScalar(3).applyMatrix4(matrix).applyMatrix4(stock.matrixWorld);
    }
    for(const [k,singular] of Object.entries({twigs:'twigs',sticks:'stick',logs:'split log'})){
      const target=pieceCenter(k);approach(target,'Pick up '+singular);
      // Move the actual piece off-center and use its screen coordinates.
      camera.rotateY(.18);camera.updateMatrixWorld();
      const pixel=target.clone().project(camera),x=(1+pixel.x)*400,y=(1-pixel.y)*300;
      pointer('pointermove',x,y,'mouse');update();
      assert(doc.documentElement.attributes.has('data-direct-focus'),'Reachable wood under the cursor needs direct feedback');
      pointer('pointerdown',x,y);pointer('pointerdown',x+30,y,'touch',2);
      pointer('pointerup',x,y);pointer('pointerup',x+30,y,'touch',2);update();
      pointer('pointerdown',x,y);pointer('pointermove',x+25,y);pointer('pointerup',x,y);update();
      pointer('pointerdown',x,y);pointer('pointercancel',x,y);pointer('pointerup',x,y);update();
      assert.equal(wood.state.held,null,'Pinch, drag and cancelled gestures must leave the pile alone');
      pointer('pointerdown',x,y);pointer('pointerup',x,y);update();assert.equal(wood.state.held,k);
      pointer('pointerleave',0,0,'mouse');
      approach(wood.targets[k],'Put back '+singular);key('KeyE');assert.equal(wood.state.held,null);
    }
    const remote=pieceCenter('logs');
    place({...body,x:remote.x+5,z:remote.z});camera.lookAt(remote);update();key('KeyG');
    assert.equal(wood.state.held,null,'Distant wood cannot be grabbed');
    approach(pieceCenter('sticks'),'Pick up stick');key('KeyE');
    approach(ring,'Toss stick into fire');tap();assert(wood.state.inFlight);assert.equal(fires.fuelSnapshot().sticks,0);
    for(let i=0;i<360 && wood.state.inFlight;i++){clock+=1/60;update();}
    assert(fires.fuelSnapshot().sticks>0);assert(!fire);
    approach(ring,'Light fire');button.dispatchEvent(new Event('click'));update();assert(fire);
    assert.equal(label.textContent,'Put out fire');key('KeyE');assert(!fire);
    const grate=model.getObjectByName('GrillSurface').getWorldPosition(new T.Vector3());
    approach(grate,'Use grill');tap();assert(activities.open);assert(button.hidden);activities.open=false;
    let glass;model.traverse(o=>{if(o.material?.name==='Cabin furnishing • Charcoal firebox glazing')glass=o;});
    const firebox=new T.Box3().setFromObject(glass,true).getCenter(new T.Vector3());
    approach(firebox,'Turn furnace off');doc.pointerLockElement=canvas;
    pointer('pointerdown',18,15,'mouse');pointer('pointerup',18,15,'mouse');update();
    assert(!furnace,'Captured mouse uses the center of the view');assert.equal(label.textContent,'Turn furnace on');
    doc.pointerLockElement=null;
    assert.deepEqual(barnDoors.doors.map(door=>door.id).sort(),['bath','primary']);
    const eye=model.getObjectByName('TourEye_master').getWorldPosition(new T.Vector3());
    const look=model.getObjectByName('TourLook_master').getWorldPosition(new T.Vector3());
    look.y+=STANDING_EYE_HEIGHT-1.59;
    const arrival=space.spawn(eye.x,eye.z,eye.y,eye.y-1.59);
    place(arrival);camera.lookAt(look);update();
    assert.equal(label.textContent,'Close bathroom door','Bathroom prompt in reach from the arrival view');
    camera.rotateY(Math.PI);button.dispatchEvent(new Event('click'));
    assert(barnDoors.doors.every(door=>!door.closed),'Turning away must cancel the stale prompt');
    for(const door of barnDoors.doors){
      const room=door.id==='bath'?'bathroom':'bedroom';
      const other=barnDoors.doors.find(candidate=>candidate!==door);
      const open='Open '+room+' door',close='Close '+room+' door';
      const parked=door.center.clone(),opening=door.opening;
      // Both panel centers stay on screen in the shared 4:3 arrival view.
      place(arrival);camera.lookAt(look);update();
      for(const closed of [true,false]){
        const pixel=door.center.clone().project(camera),x=(1+pixel.x)*400,y=(1-pixel.y)*300;
        assert(x>0 && x<800 && y>0 && y<600,'Panel visible on arrival');
        const grab=controls.grabAt({x,y});
        assert(grab?.door===door && grab.contact.point,'The visible '+room+' panel should support dragging');
        pointer('pointerdown',x,y);pointer('pointermove',x+36,y);pointer('pointerup',x,y);update();
        assert.notEqual(door.closed,closed,'A drag must not also toggle the door');
        pointer('pointerdown',x,y);pointer('pointerup',x,y);update();
        assert.equal(door.closed,closed);
      }
      // The openings face the same hall, at right angles to one another.
      const slide=opening.clone().sub(parked);
      const normal=new T.Vector3(slide.z,0,-slide.x).normalize();
      if(other.opening.clone().sub(opening).dot(normal)<0)normal.negate();
      for(const side of [1,-1]){
        const point=opening.clone().addScaledVector(normal,.52*side);
        const floor=point.y-1;
        const spot=space.spawn(point.x,point.z,floor+STANDING_EYE_HEIGHT,floor);
        assert(spot && Math.abs(spot.y-floor)<.15,'A valid approach on each side of the '+room+' door');
        place(spot);camera.lookAt(opening);update();
        assert.equal(label.textContent,close);
        const beyond=opening.clone().addScaledVector(normal,-.35*side);
        assert(controls.visibleFromCamera(beyond),'The open '+room+' doorway should be clear');
        assert(!controls.grabAt({x:400,y:300}),'Only a panel can start a drag');
        tap();assert(!door.closed,'An empty doorway is not a direct tap target');
        if(side>0){
          // Hit the actual parked panel off-center with the mouse.
          camera.lookAt(parked);camera.rotateY(.17);camera.updateMatrixWorld();
          const pixel=parked.clone().project(camera),x=(1+pixel.x)*400,y=(1-pixel.y)*300;
          pointer('pointermove',x,y,'mouse');update();
          assert(doc.documentElement.attributes.has('data-direct-focus'),'Direct focus on the '+room+' door');
          pointer('pointerdown',x,y,'mouse');pointer('pointerup',x,y,'mouse');
          pointer('pointerleave',0,0,'mouse');
        }else{
          camera.lookAt(parked);update();tap();
          assert(!door.closed,'The parked '+room+' door is behind a wall');
          camera.lookAt(opening);update();button.dispatchEvent(new Event('click'));
        }
        camera.lookAt(opening);update();
        assert(door.closed && !other.closed,'Only the selected door should slide');
        assert.equal(label.textContent,open);
        assert(!controls.visibleFromCamera(beyond),'Closed '+room+' door must block sight');
        if(side>0)tap();else key('KeyE');
        assert(!door.closed && !other.closed);
        assert.equal(label.textContent,close);
      }
    }
    for(const gender of ['man','woman']){
      const hiker=makeHiker('friend',gender),standingHeight=hiker.height;
      hiker.pose(0,0,true);assert(hiker.seated && hiker.height<standingHeight-.4);
      hiker.pose(0,0,false);assert(!hiker.seated && hiker.height===standingHeight);hiker.dispose();
    }
    const log=pieceCenter('logs');approach(log,'Pick up split log');
    // Place a real, rotated obstacle in the same sightline and install a new
    // controller so it indexes that obstruction exactly as at tour startup.
    const blocker=new T.Mesh(new T.BoxGeometry(.42,.42,.035));
    blocker.name='WalkBlock_TestWoodOcclusion';blocker.position.lerpVectors(camera.position,log,.5);
    blocker.lookAt(camera.position);model.add(blocker);blocker.updateMatrixWorld();
    try{
      const otherCanvas=new Element();
      const covered=installWorldActions({...options,canvas:otherCanvas});
      covered.update();
      assert(!doc.documentElement.attributes.has('data-grabbable'),'A log behind a solid object is out of reach');
      for(const type of ['pointerdown','pointerup']){
        otherCanvas.dispatchEvent(Object.assign(new Event(type),{pointerType:'touch',pointerId:3,button:0,clientX:400,clientY:300}));
      }
      assert.equal(wood.state.held,null);
    }finally{blocker.removeFromParent();blocker.geometry.dispose();blocker.material.dispose();}
    approach(chair,'Sit by the fire');
    const throwingCanvas=new Element();let direction;
    installWorldActions({...options,canvas:throwingCanvas,firewood:{targets:wood.targets,
      state:{held:'logs',nearby:[]},throwWood(ray){direction=ray.clone();return true;}},
      seat(){assert.fail('A throw at a chair must leave the visitor standing');}});
    for(const type of ['pointerdown','pointerup']){
      throwingCanvas.dispatchEvent(Object.assign(new Event(type),{pointerType:'mouse',pointerId:2,button:0,clientX:400,clientY:300}));
    }
    assert(direction && direction.distanceTo(camera.getWorldDirection(new T.Vector3()))<1e-6,'Throw follows the cursor toward furniture');
  }finally{globalThis.document=previousDocument;globalThis.window=previousWindow;}
  console.log('Two burgundy and two natural chairs passed seat-pan, backrest, eye height, fire-facing and standing clearance checks. Occupancy, loose wood, fire, grill, furnace and both sliding doors passed interaction checks.');
}
