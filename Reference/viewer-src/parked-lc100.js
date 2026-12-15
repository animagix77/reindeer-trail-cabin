import * as T from 'three';
import {STANDING_EYE_HEIGHT} from './walking.js';

// Same survey frame as Exterior site.py. Plan distances are in feet.
const angle=5.4*Math.PI/180, c=Math.cos(angle), s=Math.sin(angle);
const plan=(x,y)=>new T.Vector3(4.65-.3048*(c*x+s*y),0,-8.5+.3048*(c*y-s*x));
const ground='WalkSurface_ParcelGround';
const clamp=T.MathUtils.clamp;

export function drivewayView(space,anchor){
  // Step back across the court to frame the truck, porch steps and garage.
  const p=plan(-27.5,-19.5);
  const start=space.spawn(p.x,p.z,anchor.y+STANDING_EYE_HEIGHT,anchor.y);
  const eye=start?.label===ground?p.setY(start.y):anchor.clone();
  eye.y+=STANDING_EYE_HEIGHT;
  return {eye:eye.toArray(),target:eye.clone().add(new T.Vector3(-7.24,1.38,6.91)).toArray(),fov:62.3};
}

// The court is a single crossfall. Measure it under the actual axles so the
// truck and contact shadow share one plane without altering the driving rig.
function place(root,space,wheels){
  const origin=plan(-13.9,5.6);
  function height(p){
    const floor=space.heights(p.x,p.z).find(h=>h.label===ground);
    if(!floor)throw new Error('Missing LC100 driveway surface');
    return floor.y-.010; // WalkSurface is 10 mm above the asphalt.
  }
  const [fl,fr,rl,rr]=wheels.map(({x,z})=>{
    const point=new T.Vector3(c*x-s*z,0,s*x+c*z).add(origin);
    return point.setY(height(point));
  });
  const x=fr.clone().sub(fl).add(rr.clone().sub(rl)).normalize();
  const z=rl.clone().sub(fl).add(rr.clone().sub(fr)).normalize();
  const y=new T.Vector3().crossVectors(z,x).normalize();
  z.crossVectors(x,y);
  root.quaternion.setFromRotationMatrix(new T.Matrix4().makeBasis(x,y,z));
  root.position.copy(origin).setY(height(origin));
}

// A single transparent draw keeps tire contact readable even without a sun
// shadow map. The four small patches sit directly beneath the suspension pivots.
function underbody(wheels){
  const width=96,height=160,pixels=new Uint8Array(width*height*4);
  for(let j=0;j<height;j++)for(let i=0;i<width;i++){
    const x=((i+.5)/width-.5)*3.6,z=(.5-(j+.5)/height)*6.4;
    const dx=Math.max(0,Math.abs(x)-.67),dz=Math.max(0,Math.abs(z-.08)-1.87);
    let alpha=.57*Math.exp(-6*(dx*dx+dz*dz));
    for(const wheel of wheels){
      alpha+=.58*Math.exp(-((x-wheel.x)**2/.049+(z-wheel.z)**2/.10));
    }
    pixels[4*(j*width+i)+3]=Math.round(255*Math.min(.92,alpha));
  }
  const map=new T.DataTexture(pixels,width,height);
  map.minFilter=map.magFilter=T.LinearFilter;
  map.needsUpdate=true;
  const plane=new T.Mesh(new T.PlaneGeometry(3.6,6.4),
    new T.MeshBasicMaterial({map,transparent:true,depthWrite:false,toneMapped:false}));
  plane.name='LC100 tire contact';
  plane.rotation.x=-Math.PI/2;
  plane.position.y=.003;
  return plane;
}

export function installParkedLC100({vehicle,world,space,camera,canvas,getBody,enterDrive,schedule,
  available=()=>true,visibleFromCamera=()=>true}){
  const root=new T.Group();
  root.name='Driveway LC100';
  const bounds=new T.Box3().setFromObject(vehicle,true);
  const wheels=['FL','FR','RL','RR'].map(id=>vehicle.getObjectByName('Susp_'+id).position);
  place(root,space,wheels);
  const shadow=underbody(wheels);
  root.add(vehicle,shadow);
  world.add(root);
  root.updateWorldMatrix(true,true);
  const inverse=root.matrixWorld.clone().invert(),point=new T.Vector3();
  const roof=root.localToWorld(new T.Vector3(0,bounds.max.y+.11,-.75));
  const center=root.localToWorld(new T.Vector3(0,1.22,-.75));
  const meshes=[];
  vehicle.traverseVisible(o=>{if(o.isMesh)meshes.push(o);});

  // Match WalkSpace's 19 cm visitor radius, including the rounded corners.
  function distanceSquared(x,z,y){
    point.set(x,y,z).applyMatrix4(inverse);
    const dx=Math.max(0,bounds.min.x-point.x,point.x-bounds.max.x);
    const dz=Math.max(0,bounds.min.z-point.z,point.z-bounds.max.z);
    return dx*dx+dz*dz;
  }
  function blocked(x,z,y){
    return distanceSquared(x,z,y)<.19**2 && point.y> -STANDING_EYE_HEIGHT && point.y<bounds.max.y;
  }

  const ui=document.getElementById('room-ui'),button=document.createElement('button');
  button.id='drive-lc100';button.type='button';button.hidden=true;
  button.setAttribute('aria-keyshortcuts','V');
  button.style.cssText=`position:absolute;pointer-events:auto;transform:translate(-50%,-100%);
    display:inline-flex;align-items:center;gap:9px;min-height:44px;padding:8px 14px;
    white-space:nowrap;border:1px solid #e6d6b191;border-radius:5px;
    font:600 .88rem/1.2 var(--sans);color:var(--ink);background:var(--hud);
    box-shadow:0 2px 8px #14241c40`;
  button.textContent='Drive LC100';
  if(!window.matchMedia('(pointer:coarse)').matches){
    const key=document.createElement('kbd');
    key.setAttribute('aria-hidden','true');key.textContent='V';
    key.style.cssText='padding:2px 4px;border:1px solid #faf4d66b;border-radius:3px;font:650 .7rem/1 system-ui';
    button.append(key);
  }
  ui.append(button);

  const panels='dialog[open],#activity:not([hidden]),#woodwork:not([hidden]),#status:not([hidden])';
  function nearby(){
    const body=getBody();
    return body?.label===ground && distanceSquared(body.x,body.z,body.y)<6.8**2 &&
      available() && !document.querySelector(panels);
  }
  const projected=new T.Vector3();
  function facing(){
    if(!nearby())return false;
    camera.updateWorldMatrix(true,false);
    projected.copy(center).project(camera);
    return projected.z>=-1 && projected.z<=1 && Math.abs(projected.x)<=1 &&
      Math.abs(projected.y)<=1 && visibleFromCamera(center);
  }
  let safe,view,w,h;
  const resize=new ResizeObserver(()=>{safe=null;schedule();});
  resize.observe(ui);resize.observe(canvas);resize.observe(button);
  function update(){
    if(!facing()){if(!button.hidden)button.hidden=true;return;}
    if(button.hidden){button.hidden=false;safe=null;}
    if(!safe){
      safe=ui.getBoundingClientRect();view=canvas.getBoundingClientRect();
      w=button.offsetWidth/2;h=button.offsetHeight;
    }
    projected.copy(roof).project(camera);
    const x=view.left+(1+projected.x)*view.width/2-safe.left;
    const y=view.top+(1-projected.y)*view.height/2-safe.top;
    button.style.left=Math.round(clamp(x,w,safe.width-w))+'px';
    button.style.top=Math.round(clamp(y,h,safe.height))+'px';
  }

  const abort=new AbortController(),options={signal:abort.signal};
  const pointers=new Set();
  let press;
  function cancel(){pointers.clear();press=null;}
  function drive(e){
    e.preventDefault();cancel();button.hidden=true;
    if(document.pointerLockElement===canvas)document.exitPointerLock();
    enterDrive();
  }
  button.addEventListener('click',e=>{if(facing())drive(e);},options);
  document.addEventListener('keydown',e=>{
    if(e.code!=='KeyV'||e.repeat||e.defaultPrevented||e.altKey||e.ctrlKey||e.metaKey||e.shiftKey)return;
    if((e.target===canvas||e.target===document.body||e.target===button) && facing())drive(e);
  },options);
  // Raycast only taps. A two-finger zoom or a drag across the vehicle is
  // ordinary camera input, even if the pointer returns to its starting point.
  const ray=new T.Raycaster(),ndc=new T.Vector2();
  canvas.addEventListener('pointerdown',e=>{
    pointers.add(e.pointerId);
    press=pointers.size===1 && e.button===0 && nearby()?{id:e.pointerId,x:e.clientX,y:e.clientY}:null;
  },options);
  function moved(e){
    return Math.hypot(e.clientX-press.x,e.clientY-press.y)>7 ||
      document.pointerLockElement===canvas && Math.hypot(e.movementX,e.movementY)>7;
  }
  canvas.addEventListener('pointermove',e=>{if(press && moved(e))press=null;},options);
  canvas.addEventListener('pointerup',e=>{
    const tap=press?.id===e.pointerId && !moved(e);
    pointers.delete(e.pointerId);press=null;
    if(!tap || e.defaultPrevented || !nearby())return;
    const rect=canvas.getBoundingClientRect();
    if(document.pointerLockElement===canvas)ndc.set(0,0);
    else ndc.set(2*(e.clientX-rect.left)/rect.width-1,1-2*(e.clientY-rect.top)/rect.height);
    camera.updateWorldMatrix(true,false);
    ray.setFromCamera(ndc,camera);
    const hit=ray.intersectObjects(meshes,false)[0];
    if(hit && visibleFromCamera(hit.point))drive(e);
  },{...options,capture:true});
  for(const event of ['pointercancel','lostpointercapture'])canvas.addEventListener(event,e=>{
    pointers.delete(e.pointerId);press=null;
  },options);
  window.addEventListener('blur',cancel,options);
  document.addEventListener('pointerlockchange',cancel,options);
  schedule();
  return {root,blocked,update,dispose(){
    abort.abort();resize.disconnect();button.remove();
    root.removeFromParent();root.remove(vehicle);
    shadow.geometry.dispose();shadow.material.map.dispose();shadow.material.dispose();
  }};
}
