import * as T from 'three';

// The parked panels in Remaining interior.py run from local Z = -width to 0.
// The overhead tracks stay on the wall. The plan uses feet, heights use metres.
const ft=.3048,width=3.18*ft,pull=.22*ft,pullHeight=(.893+1.072)/2;
const plans=[
  // Offsets to each stationary opening from its parked panel's origin, in feet.
  {id:'bath',name:'BarnDoorBath',travel:2.73*ft,across:10.25-10.49,along:25.63-24.32},
  {id:'primary',name:'BarnDoorPrimary',travel:3.26*ft,across:21.04-21.32,along:14.42-12.75}
];
const panel=new T.Box3(new T.Vector3(-.021,.024,-width),new T.Vector3(.039,2.012,0));
const touch=panel.clone();
touch.min.x=-.026;touch.max.set(.084,2.158,.09);

// Use the same circular footprint as WalkSpace, including round corners at
// the jamb. Only the narrow pull projects beyond the face of the wood.
const radius=.19;
function near(point,left,right,back,front){
  const dx=Math.max(left-point.x,point.x-right,0);
  const dz=Math.max(back-point.z,point.z-front,0);
  return dx*dx+dz*dz<radius*radius;
}

export function installBarnDoors(model,{invalidateShadows=()=>{},onTravel,reducedMotion,
  schedule=()=>{},getBody=()=>null,neighbors=()=>[]}={}){
  const doors=[],point=new T.Vector3();
  function place(door,offset){
    const {object,parked,axis,offset:previous}=door;
    door.offset=offset;
    object.position.copy(parked).addScaledVector(axis,offset);
    object.updateMatrixWorld(true);
    door.center.set(.009,pullHeight,-width/2).applyMatrix4(object.matrixWorld);
    door.bounds.copy(panel).applyMatrix4(object.matrixWorld);
    door.hitBounds.copy(touch).applyMatrix4(object.matrixWorld);
    if(previous!=null && offset!==previous)onTravel?.(door,Math.abs(offset-previous),offset===0 || offset===door.travel);
  }
  for(const plan of plans){
    const object=model.getObjectByName(plan.name);
    if(!object)continue;
    object.updateWorldMatrix(true,true);
    const opening=new T.Vector3(plan.across*ft,pullHeight,plan.along*ft).applyMatrix4(object.matrixWorld);
    const door={...plan,object,opening,closed:false,target:0,
      center:new T.Vector3(),bounds:new T.Box3(),hitBounds:new T.Box3(),
      parked:object.position.clone(),inverse:object.matrixWorld.clone().invert(),
      axis:new T.Vector3(0,0,object.scale.z).applyQuaternion(object.quaternion)};
    place(door,0);
    doors.push(door);
  }

  // Map visitors into the original rail frame. A sweep checks the entire
  // requested stroke so a slow frame cannot skip over an occupied threshold.
  function intersects(door,x,z,y,to=door.offset,retreat=false){
    point.set(x,y,z).applyMatrix4(door.inverse);
    if(point.y+.68<panel.min.y || point.y+.07>panel.max.y)return false;
    const from=door.offset;
    const low=Math.min(from,to),high=Math.max(from,to);
    // A remote pose can arrive just inside the moving edge. Allow the panel
    // to withdraw from it, never to advance farther into it.
    if(near(point,panel.min.x,panel.max.x,low-width,high)){
      return !retreat || (to-from)*(point.z-from+width/2)>=0;
    }
    if(retreat && (to-from)*(point.z-from+pull)<0)return false;
    return near(point,panel.max.x,touch.max.x,low-pull-.013,high-pull+.013) ||
      near(point,touch.min.x,panel.min.x,low-pull-.029,high-pull+.029);
  }
  function blocked(x,z,y){
    for(const door of doors)if(intersects(door,x,z,y))return true;
    return false;
  }
  function visitors(){
    const body=getBody(),guests=neighbors();
    return body?[body,...guests]:guests;
  }
  function occupied(door,to,retreat=false,people=visitors()){
    for(const p of people)if(intersects(door,p.x,p.z,p.y,to,retreat))return true;
    return false;
  }
  function start(door,closed){
    door.closed=closed;
    door.from=door.offset;
    door.target=closed?door.travel:0;
    door.elapsed=0;door.last=null;
    door.duration=Math.max(.25,Math.sqrt(Math.abs(door.target-door.from)));
  }
  function settle(door,closed){
    start(door,closed);
    if(reducedMotion?.matches && door.offset!==door.target){
      place(door,door.target);
      invalidateShadows();
    }
    schedule();
    return true;
  }
  function toggle(door){
    if(!doors.includes(door) || door.dragging || occupied(door,door.closed?0:door.travel))return false;
    return settle(door,!door.closed);
  }
  function beginDrag(door){
    if(!doors.includes(door) || door.dragging)return false;
    // Preserve the pending target while the pointer owns the panel.
    door.dragging=true;
    return true;
  }
  function dragTo(door,offset){
    if(!doors.includes(door) || !door.dragging || !Number.isFinite(offset))return false;
    const desired=T.MathUtils.clamp(offset,0,door.travel);
    if(desired===door.offset)return true;
    const people=visitors();
    let next=desired;
    if(occupied(door,next,true,people)){
      // A single pointer event can span the entire rail. Resolve contact to
      // within one millimetre using the same swept volume as animation.
      let limit=next;
      next=door.offset;
      for(let i=0;i<10;i++){
        const mid=(limit+next)/2;
        if(occupied(door,mid,true,people))limit=mid;
        else next=mid;
      }
    }
    if(next!==door.offset){
      place(door,next);invalidateShadows();schedule();
    }
    return next===desired;
  }
  function endDrag(door,cancel=false){
    if(!doors.includes(door) || !door.dragging)return false;
    door.dragging=false;
    const closed=cancel?door.closed:door.offset>=door.travel/2;
    const people=visitors();
    if(!occupied(door,closed?door.travel:0,true,people))return settle(door,closed);
    if(!occupied(door,closed?0:door.travel,true,people))return settle(door,!closed);
    // Wait for either visitor to step away, even in reduced motion.
    start(door,closed);
    schedule();
    return false;
  }
  function update(seconds){
    let moving=false,changed=false;
    for(const door of doors){
      if(door.dragging || door.offset===door.target)continue;
      const people=visitors();
      if(occupied(door,door.target,true,people)){
        // If both edges are occupied hold still until either side clears.
        if(occupied(door,door.closed?0:door.travel,true,people)){door.last=seconds;continue;}
        start(door,!door.closed);
        if(door.offset===door.target)continue;
      }
      door.elapsed+=T.MathUtils.clamp(seconds-(door.last??seconds),0,.1);
      door.last=seconds;
      const t=reducedMotion?.matches?1:T.MathUtils.smootherstep(door.elapsed,0,door.duration);
      const next=t===1?door.target:T.MathUtils.lerp(door.from,door.target,t);
      if(door.offset!==next){place(door,next);changed=true;}
      if(door.offset!==door.target)moving=true;
    }
    if(changed)invalidateShadows();
    return moving;
  }
  return {doors,blocked,toggle,beginDrag,dragTo,endDrag,update};
}
