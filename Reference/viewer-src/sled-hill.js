import * as T from 'three';
import {plasticSled} from './winter-gear.js';
import {SledMotion} from './sled-motion.js';
import {createSledTracks} from './sled-tracks.js';
import {createSledSpray} from './sled-spray.js';

import {makeHill,surface} from './lake-terrain.js';

const hullLead=.38;

export function installSledHill(renderer,stop,resume){
  const dialog=document.getElementById('sled-trip'),ride=document.getElementById('sled-ride'),status=document.getElementById('sled-status');
  const chat=document.getElementById('party');
  const camera=new T.PerspectiveCamera(64,1,.04,1100);
  const keys=new Set();
  const motion=new SledMotion(surface),reducedMotion=matchMedia('(prefers-reduced-motion: reduce)');
  let scene,sled,tracks,spray,phase='ready',frame=0,last=0,drag=null,steer=0,brake=0;
  let native=null,lakeSession=null,keepCompatibility=false;
  function releaseNative(){
    lakeSession?.abort();lakeSession=null;
    native?.dispose();native=null;
    // The compatibility texture may have missed several native-only updates.
    if(tracks){tracks.flush();tracks.texture.clearUpdateRanges();tracks.texture.needsUpdate=true;}
    dialog.dataset.renderer='webgl2';
  }
  async function prepareNative(color){
    if(!navigator.gpu||keepCompatibility||typeof CABIN_LAKE_MODULE==='undefined'||!CABIN_LAKE_MODULE)return;
    const session=new AbortController();lakeSession=session;
    try{
      const lakeModule=CABIN_LAKE_MODULE;
      const {createLakeRenderer}=await import(lakeModule);
      if(session.signal.aborted)return;
      const enhanced=await createLakeRenderer({tracks,spray:spray.mesh,color,signal:session.signal,onLost(){
        if(lakeSession===session){keepCompatibility=true;releaseNative();}
      }});
      if(!enhanced){if(!session.signal.aborted)keepCompatibility=true;return;}
      if(session.signal.aborted){enhanced.dispose();return;}
      native=enhanced;
    }catch(error){
      if(!session.signal.aborted){console.warn('Lake using the compatibility renderer.',error);keepCompatibility=true;releaseNative();}
    }
  }
  window.addEventListener('pagehide',releaseNative);
  // Off-camera grains still have lifetimes even when the batch is invisible.
  reducedMotion.addEventListener('change',()=>spray?.reset());
  function reset(){
    motion.reset();spray.reset();phase='ready';ride.hidden=false;ride.textContent='Push off';
    status.textContent='Drag sideways to steer, pull down to brake. Or use A, D and S.';last=0;
  }
  function canDraw(){return dialog.open&&!chat.open&&!document.hidden;}
  function draw(now){
    if(!canDraw())return;
    const dt=last?Math.min(.25,(now-last)/1000):0;last=now;
    if(phase==='riding'){
      const input=Number(keys.has('right'))-Number(keys.has('left'))+steer;
      motion.advance(dt,input,keys.has('brake')?1:brake);
    }
    const {x,d,heading,bank}=motion;
    const mobile=innerWidth<innerHeight;
    camera.aspect=renderer.domElement.clientWidth/renderer.domElement.clientHeight;
    camera.fov=mobile?75:64;camera.updateProjectionMatrix();
    const pressure=reducedMotion.matches?0:motion.brake;
    const ground=surface(x,d),eye=ground+.59-.036*pressure;
    camera.position.set(x,eye,-d);
    const noseX=Math.sin(heading),noseD=Math.cos(heading);
    const slopeAhead=(surface(x+noseX*3,d+noseD*3)-ground)/3;
    const pitch=slopeAhead*.64-.096-.035*pressure;
    camera.lookAt(x+noseX*5,eye+pitch*5,-d-noseD*5);
    if(!reducedMotion.matches)camera.rotateZ(bank*.62);
    const hullX=x+hullLead*noseX,hullD=d+hullLead*noseD;
    if(phase==='riding'){
      tracks.record(hullX,hullD,heading,motion.skid,motion.brake);
      if(motion.finished){
        phase='finished';ride.hidden=false;ride.textContent='Ride again';status.textContent='Run complete';
      }
    }
    sled.position.set(hullX,surface(hullX,hullD)+.033,-hullD);
    const hullSlope=surface(hullX+noseX*.5,hullD+noseD*.5)-surface(hullX-noseX*.5,hullD-noseD*.5);
    const crossSlope=surface(hullX+noseD*.5,hullD-noseX*.5)-surface(hullX-noseD*.5,hullD+noseX*.5);
    sled.rotation.set(Math.atan(hullSlope)-pressure*.018,-heading,Math.atan(crossSlope)+bank,'YXZ');
    if(!reducedMotion.matches&&(phase==='riding'||spray.mesh.visible)){
      spray.update(dt,hullX,hullD,motion,camera);
    }
    if(native){
      try{
        const view=renderer.domElement;
        native.draw(camera,sled,now,reducedMotion.matches,view.clientWidth,view.clientHeight,
          Math.min(renderer.getPixelRatio(),1.5),renderer.toneMappingExposure);
        if(!native.canvas.isConnected){
          dialog.prepend(native.canvas);dialog.dataset.renderer='webgpu';
        }
      }catch(error){
        console.warn('Restoring the lake compatibility renderer.',error);
        keepCompatibility=true;releaseNative();renderer.render(scene,camera);
      }
    }else renderer.render(scene,camera);
    frame=requestAnimationFrame(draw);
  }
  function restart(){
    cancelAnimationFrame(frame);last=0;keys.clear();
    if(drag&&dialog.hasPointerCapture(drag.id))dialog.releasePointerCapture(drag.id);
    release();
    if(canDraw())frame=requestAnimationFrame(draw);
  }
  // Opening chat pauses the ride wherever the sled is, including on touch.
  const chatState=new MutationObserver(()=>{if(dialog.open)restart();});
  chatState.observe(chat,{attributes:true,attributeFilter:['open']});
  ride.onclick=()=>{
    motion.pushOff();spray.reset();last=0;
    tracks.beginRun(0,hullLead,0);
    phase='riding';ride.hidden=true;dialog.focus();
    status.textContent=matchMedia('(pointer:coarse)').matches?'Drag to steer · Pull down to brake':'A / D to steer · S to brake';
  };
  document.getElementById('sled-return').onclick=()=>dialog.close();
  dialog.addEventListener('close',()=>{
    cancelAnimationFrame(frame);releaseNative();keys.clear();release();
    document.documentElement.classList.remove('sledding');renderer.shadowMap.needsUpdate=true;resume();
  });
  function direction(code){
    if(code==='KeyS'||code==='ArrowDown')return 'brake';
    if(code==='KeyA'||code==='ArrowLeft')return 'left';
    if(code==='KeyD'||code==='ArrowRight')return 'right';
  }
  dialog.addEventListener('keydown',e=>{
    const key=direction(e.code);if(key){e.preventDefault();keys.add(key);}
    e.stopPropagation();
  });
  window.addEventListener('keyup',e=>keys.delete(direction(e.code)));
  dialog.addEventListener('pointerdown',e=>{
    if(e.target.closest('button')||drag!==null)return;
    drag={id:e.pointerId,x:e.clientX,y:e.clientY};dialog.setPointerCapture(e.pointerId);
  });
  dialog.addEventListener('pointermove',e=>{
    if(drag?.id!==e.pointerId)return;
    steer=T.MathUtils.clamp((e.clientX-drag.x)/64,-1,1);
    brake=T.MathUtils.smoothstep(e.clientY-drag.y,16,88);
  });
  function release(event){
    if(event&&event.pointerId!==drag?.id)return;
    drag=null;steer=0;brake=0;
  }
  for(const event of ['pointerup','pointercancel','lostpointercapture'])dialog.addEventListener(event,release);
  window.addEventListener('blur',()=>{keys.clear();release();});
  document.addEventListener('visibilitychange',restart);
  return {get open(){return dialog.open;},visit(color){
    if(dialog.open)return;
    stop();if(document.pointerLockElement)document.exitPointerLock();
    if(!scene){
      tracks=createSledTracks();scene=makeHill(tracks);
      spray=createSledSpray(surface,matchMedia('(pointer:coarse)').matches?72:128);
      scene.add(spray.mesh);
      sled=plasticSled(color);scene.add(sled);
    }
    renderer.shadowMap.needsUpdate=true;
    sled.children[0].material.color.setHex(color);
    reset();dialog.dataset.renderer='webgl2';dialog.showModal();document.documentElement.classList.add('sledding');ride.focus();restart();
    prepareNative(color);
  }};
}
