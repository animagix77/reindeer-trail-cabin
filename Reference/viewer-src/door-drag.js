import {Plane,Raycaster,Vector2,Vector3} from 'three';

// Keep normal look gestures over the room and most of each panel. Only a
// horizontal drag starting at the pull or its surrounding stile takes the rail.
export function doorDrag(canvas,camera,actions,controller){
  const plane=new Plane(),ray=new Raycaster(),uv=new Vector2(),hit=new Vector3();
  const axis=new Vector3(),normal=new Vector3(),start=new Vector3();
  let grab=null;
  function end(cancel=true,id=grab?.id){
    if(!grab || grab.id!==id)return;
    if(grab.held)controller.endDrag(grab.door,cancel);
    grab=null;
    canvas.removeAttribute('data-sliding');
  }
  function begin(e){
    end();
    const target=actions.grabAt({x:e.clientX,y:e.clientY});
    if(!target)return;
    const {door,contact}=target;
    const local=door.object.worldToLocal(hit.copy(contact.point));
    if(local.z<-.155 || local.y<.64 || local.y>1.34)return;
    const matrix=door.object.matrixWorld;
    axis.setFromMatrixColumn(matrix,2);
    normal.setFromMatrixColumn(matrix,0).normalize();
    // Ray-plane intersection is ill-conditioned when viewed edge-on.
    if(Math.abs(normal.dot(hit.subVectors(camera.position,contact.point).normalize()))<.18)return;
    plane.setFromNormalAndCoplanarPoint(normal,start.copy(contact.point));
    grab={id:e.pointerId,x:e.clientX,y:e.clientY,door,held:false};
  }
  function move(e){
    if(!grab || grab.id!==e.pointerId)return false;
    if(!grab.held){
      const dx=e.clientX-grab.x,dy=e.clientY-grab.y;
      if(Math.hypot(dx,dy)<=7)return true;
      if(Math.abs(dx)<Math.abs(dy) || !controller.beginDrag(grab.door)){
        grab=null;return false;
      }
      // It may have been mid-slide while the pointer was still within tap slop.
      grab.offset=grab.door.offset;
      grab.held=true;
      canvas.setAttribute('data-sliding','');
    }
    const rect=canvas.getBoundingClientRect();
    uv.set(2*(e.clientX-rect.left)/rect.width-1,1-2*(e.clientY-rect.top)/rect.height);
    ray.setFromCamera(uv,camera);
    if(ray.ray.intersectPlane(plane,hit)){
      const delta=hit.sub(start).dot(axis)/axis.lengthSq();
      controller.dragTo(grab.door,grab.offset+delta);
    }
    return true;
  }
  return {begin,move,end};
}
