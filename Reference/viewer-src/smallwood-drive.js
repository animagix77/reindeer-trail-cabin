import * as T from 'three';
import {loadLC100} from './lc100/model.js';
import {createLC100} from './lc100/drive.js';
import {driveAudio} from './lc100/audio.js';
import {createSmallwood} from './smallwood/index.js';
import {driveControls,drivePanel} from './drive-controls.js';
import {dressTruckForSnow} from './truck-snow.js';
import {driveSky} from './drive-sky.js';

const clamp=T.MathUtils.clamp;
export function followCamera(camera,car,world,reduced=false){
  const center=new T.Vector3(),target=new T.Vector3(),desired=new T.Vector3();
  let hood=false,heading=0,orbit=0,lift=0,dragging=false,releaseTime=0,cut=true;
  function update(dt){
    const {position:p,yaw,forward,speed}=car;
    const factor=k=>cut||reduced?1:1-Math.exp(-dt*k);
    if(!dragging&&!reduced&&performance.now()>releaseTime&&Math.abs(speed)>.65){
      orbit*=Math.exp(-3.6*dt);lift*=Math.exp(-3.6*dt);
    }
    heading+=Math.atan2(Math.sin(yaw-heading),Math.cos(yaw-heading))*factor(6.8);
    center.lerp(p,factor(13));
    const bearing=(hood?yaw:heading)+orbit,dx=Math.sin(bearing),dz=Math.cos(bearing);
    const grade=clamp(forward.y,-.38,.38);
    if(hood){
      desired.set(p.x,.96+p.y,p.z).addScaledVector(forward,1.06);
      camera.position.copy(desired);
      target.set(-dx,grade-.115+lift*.18,-dz).add(desired);
    }else{
      const stretch=clamp(Math.abs(speed)/20,0,1);
      const boom=6.85+stretch*1.4+clamp(1-camera.aspect,0,.56)*4;
      desired.set(center.x+dx*boom,center.y+2.65+lift+stretch*.5-grade*boom*.6,center.z+dz*boom);
      desired.y=Math.max(desired.y,world.height(desired.x,desired.z)+1.25);
      camera.position.copy(desired);
      target.copy(center).addScaledVector(forward,1.8+stretch);
      target.y+=.53+lift*.14;
    }
    camera.lookAt(target);cut=false;
  }
  return {update,cut(){cut=true;orbit=lift=0;dragging=false;},
    toggle(){hood=!hood;this.cut();return hood;},
    orbit(x,y){dragging=true;orbit-=x*.0065;lift=clamp(lift+y*.011,-1.55,4.5);
      orbit=hood?clamp(orbit,-1.38,1.38):Math.atan2(Math.sin(orbit),Math.cos(orbit));},
    release(){dragging=false;releaseTime=performance.now()+650;}};
}
export function roadSurface(world,weather,snow){
  const wet=weather==='rain'?1:0;
  const asphalt={kind:'asphalt',wet,snow:snow*.68},grass={kind:'grass',wet,snow};
  return (x,z)=>world.surface(x,z)==='asphalt'?asphalt:grass;
}

export async function driveSmallwood(panel,options){
  const {signal,weather,sound,reduced,daylight}=options;
  const mobile=matchMedia('(pointer: coarse)').matches||innerWidth<700;
  const snow=weather==='snow'?1:0,lighting=daylight<.79||weather==='rain'||snow>0;
  const view=drivePanel(panel);
  if(options.assetUrl)panel.querySelector('aside a').href=options.assetUrl('credits.txt');
  const scene=new T.Scene(),camera=new T.PerspectiveCamera(58,1,.065,550);
  let world,truck,car,sky,renderer,resize,frame,closed=false,seconds=0,last=0;
  const audio=driveAudio();
  function dispose(){
    if(closed)return;
    closed=true;cancelAnimationFrame(frame);resize?.disconnect();
    audio.dispose();car?.dispose();sky?.dispose();world?.dispose();
    // Only the second truck and the drive renderer are owned here. The cabin
    // shell borrows materials and geometry from the paused walking scene.
    if(truck){
      const items=new Set();
      truck.traverse(o=>{if(o.geometry)items.add(o.geometry);
        for(const m of [].concat(o.material||[])){
          items.add(m);for(const value of Object.values(m))if(value?.isTexture)items.add(value);
        }});
      for(const item of items)item.dispose();
    }
    renderer?.dispose();renderer?.forceContextLoss();
  }
  try{
    [world,truck]=await Promise.all([
      createSmallwood(scene,{...options,base:'../media/smallwood/',snow}),loadLC100(options.truckUrl)
    ]);
    if(signal.aborted||!panel.open)return dispose();
    panel.querySelector('.sw-loading p').textContent='Starting the LC100…';
    dressTruckForSnow(truck,snow);
    scene.add(truck);
    car=await createLC100({truck,spawn:world.spawn,height:world.height,surface:roadSurface(world,weather,snow),
      colliders:world.colliders,nearbyTrees:world.nearbyTrees,headlights:lighting});
    if(signal.aborted||!panel.open)return dispose();
    signal.addEventListener('abort',dispose,{once:true});
    renderer=new T.WebGLRenderer({canvas:view,antialias:!mobile,powerPreference:'high-performance'});
    renderer.toneMapping=T.ACESFilmicToneMapping;renderer.toneMappingExposure=1.12;
    renderer.shadowMap.enabled=true;renderer.shadowMap.type=T.PCFShadowMap;
    sky=driveSky(scene,{...options,mobile,snow,height:world.height});
    const follow=followCamera(camera,car,world,reduced);
    let scale=Math.min(devicePixelRatio,mobile?1.22:1.55),slow=0,fast=0;
    function fit(){
      const w=Math.max(1,view.clientWidth),h=Math.max(1,view.clientHeight);
      renderer.setPixelRatio(scale);renderer.setSize(w,h,false);
      camera.aspect=w/h;camera.fov=camera.aspect<1?69:58;camera.updateProjectionMatrix();
    }
    resize=new ResizeObserver(fit);resize.observe(view);fit();
    const reset=at=>{
      world.update(at.x,at.z,seconds);car.reset(at);follow.cut();last=0;
    };
    // Keep the exit usable while Chrome links the vehicle and terrain shaders.
    follow.update(0);sky.update(car,camera,0,0,lighting);
    if(renderer.compileAsync){
      // Some embedded WebGL drivers leave the asynchronous compile poll
      // pending. Fall through to the standard render path after warm-up.
      let timer;
      try{
        await Promise.race([renderer.compileAsync(scene,camera),
          new Promise(resolve=>{timer=setTimeout(resolve,3500);})]);
      }finally{clearTimeout(timer);}
      if(closed||!panel.open)return;
    }
    renderer.render(scene,camera);
    panel.classList.remove('sw-boot');
    panel.querySelector('.sw-loading').remove();
    const ui=driveControls(panel,{signal,world,car,camera:follow,audio,lighting,sound,reset,snowfall:sky.snowfall});
    function tick(now){
      if(closed||!panel.open)return;
      frame=requestAnimationFrame(tick);
      if(document.hidden||ui.paused){last=0;return;}
      const elapsed=last?(now-last)*.001:0,dt=clamp(elapsed,0,.09);last=now;
      seconds+=dt;
      car.step(dt,ui.input());
      const {x,y,z}=car.position;
      if(!Number.isFinite(x+y+z))ui.recover(world.spawn,'Back at the cabin');
      else if(world.inWater(x,z)||world.outside(x,z)||y<world.height(x,z)-1.6){
        ui.recover(world.nearest(x,z,car.yaw),'Back on the nearest road');
      }
      world.update(car.position.x,car.position.z,seconds);
      follow.update(dt);sky.update(car,camera,seconds,dt,ui.headlights);audio.update(car,dt);
      ui.hud(now);renderer.render(scene,camera);
      if(elapsed>.042)slow++;else slow=Math.max(0,slow-1);
      if(elapsed>0&&elapsed<.021)fast++;else fast=0;
      if(slow>24&&scale>.78){scale=Math.max(.78,scale*.84);slow=0;fit();}
      if(fast>180&&scale<Math.min(devicePixelRatio,mobile?1.22:1.55)){
        scale=Math.min(scale+.1,devicePixelRatio,mobile?1.22:1.55);fast=0;fit();
      }
    }
    tick(performance.now());
  }catch(error){dispose();throw error;}
}
