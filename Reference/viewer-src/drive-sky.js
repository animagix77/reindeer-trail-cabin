import * as T from 'three';
import {atmosphere,createSky,validWeather} from './tour-sky.js';
import {installDriveSnow} from './drive-snow.js';
import {installNightSky} from './night-sky.js';

const up=new T.Vector3(0,1,0);
const {clamp,smoothstep}=T.MathUtils;

// A static, linear HDR panorama catches the sun and the tree line in the
// paint and chrome. Three prefilters it once when the drive opens.
function roadProbe(air,ground,mobile){
  const h=mobile?64:128,w=2*h,data=new Uint16Array(w*h*4);
  const ray=new T.Vector3(),color=new T.Color(),highlight=new T.Color(),half=T.DataUtils.toHalfFloat;
  const forest=new T.Color(0x526752).multiplyScalar(.14+.86*air.day);
  for(let x=0;x<w;x++){
    const lon=((x+.5)/w-.5)*2*Math.PI;
    const canopy=.15+.08*Math.sin(6*lon)+.04*Math.sin(15*lon)+.10*Math.cos(71*lon);
    const coverage=.76+.12*Math.cos(18*lon)+.04*Math.cos(42*lon);
    for(let y=0;y<h;y++){
      const lat=((y+.5)/h-.5)*Math.PI,alt=Math.sin(lat);
      ray.set(Math.cos(lat)*Math.cos(lon),alt,Math.cos(lat)*Math.sin(lon));
      color.copy(air.horizon).lerp(air.zenith,1-Math.exp(-2.75*Math.max(0,alt)));
      const shine=Math.max(0,ray.dot(air.direction));
      color.add(highlight.copy(air.sunTint).multiplyScalar(air.day*(1-air.clouds)*(.22*shine**10+7*shine**480)));
      color.lerp(forest,(1-smoothstep(alt,canopy-.04,canopy+.04))*coverage)
        .lerp(ground,1-smoothstep(alt,-.35,-.02));
      const i=(y*w+x)*4;
      data[i]=half(color.r);data[i+1]=half(color.g);data[i+2]=half(color.b);data[i+3]=half(1);
    }
  }
  const probe=new T.DataTexture(data,w,h,T.RGBAFormat,T.HalfFloatType);
  probe.mapping=T.EquirectangularReflectionMapping;
  probe.colorSpace=T.LinearSRGBColorSpace;
  probe.magFilter=probe.minFilter=T.LinearFilter;
  probe.needsUpdate=true;
  return probe;
}

function daylightRig(group,air,ground,mobile,snow){
  const moon=air.direction.y<0,golden=air.golden*(1-air.clouds);
  // At golden hour only a small fraction of the low sun reaches the
  // road through the canopy. Keep the open sky readable in the shade.
  const hemi=new T.HemisphereLight(air.skyTint,ground,
    .77+air.day*(.79+.23*air.clouds)+.54*golden+.29*air.blueHour);
  const bounce=new T.DirectionalLight(0xc3defc,.14+.54*golden+.17*air.blueHour);
  bounce.position.set(-air.direction.x+.45*air.direction.z,1.03,-air.direction.z-.45*air.direction.x);

  const sun=new T.DirectionalLight(moon?0xadc8f4:air.sunTint,moon
    ?.44*(1-air.day)*(1-.76*air.clouds)
    :(2.75+1.28*golden)*air.day*(1-.91*air.clouds)*smoothstep(air.direction.y,-.06,.16));
  const extent=mobile?22:30,resolution=mobile?1024:snow?1536:2048;
  sun.castShadow=true;
  sun.shadow.mapSize.set(resolution,resolution);
  Object.assign(sun.shadow.camera,{near:1,far:164,left:-extent,right:extent,top:extent,bottom:-extent});
  sun.shadow.camera.updateProjectionMatrix();
  Object.assign(sun.shadow,{normalBias:.026,bias:-.00012,radius:1.65});
  group.add(hemi,sun,sun.target,bounce,bounce.target);
  const direction=air.direction.clone().multiplyScalar(moon?-1:1);
  direction.y=Math.max(.13,direction.y);
  direction.normalize();
  const right=new T.Vector3().crossVectors(up,direction).normalize();
  const vertical=new T.Vector3().crossVectors(direction,right);
  const texel=2*extent/resolution,center=sun.target.position;
  // Snap on the shadow map's axes, keeping stationary road edges stable
  // through the suspension travel and while following the truck round bends.
  function snap(axis){
    const coord=center.dot(axis);
    center.addScaledVector(axis,Math.round(coord/texel)*texel-coord);
  }
  return car=>{
    center.copy(car.position).addScaledVector(car.forward,clamp(5+car.speed*.4,0,extent*.48));
    snap(right);snap(vertical);
    sun.position.copy(center).addScaledVector(direction,82);
  };
}

function headlamps(group,mobile){
  const lamps=(mobile?[0]:[-1,1]).map(side=>{
    const lamp=new T.SpotLight(0xffe2b6,0,47,.41,.61,1.58);
    group.add(lamp,lamp.target);
    return {lamp,side};
  });
  return (truck,on)=>{
    for(const {lamp,side} of lamps){
      // Keep the light count stable as the driver toggles the switch.
      lamp.intensity=on&&truck?(mobile?355:190):0;
      if(!lamp.intensity)continue;
      lamp.position.set(.67*side,1.06,-2.28).applyQuaternion(truck.quaternion).add(truck.position);
      lamp.target.position.set(1.4*side,-.28,-21).applyQuaternion(truck.quaternion).add(truck.position);
    }
  };
}

export function driveSky(scene,{daylight=1,weather='clear',season={},snow=0,reduced=false,mobile=false,
  height,sunDirection,hour=daylight?12:23}={}){
  const previous={fog:scene.fog,environment:scene.environment,environmentIntensity:scene.environmentIntensity,background:scene.background};
  const group=new T.Group(),wind={value:new T.Vector2()};
  group.name='Smallwood atmosphere';
  scene.add(group);
  if(!validWeather(weather))weather='clear';
  // The cabin uses the opposite solar bearing to illuminate the night.
  const solar=sunDirection?.clone().multiplyScalar(daylight>0?1:-1);
  const air=atmosphere(hour,weather,solar?.toArray());
  const golden=air.golden*(1-air.clouds);
  air.zenith.lerp(new T.Color(0x3e75ad),.78*golden);
  air.horizon.lerp(new T.Color(0xffb893),.53*golden);
  air.skyTint.lerp(new T.Color(0xbad9f2),.82*golden);
  if(snow){
    // Keep a band of warm sunset below the colder snow clouds.
    air.zenith.lerp(air.skyTint,.22*air.day);
    air.horizon.lerp(air.skyTint,.39*air.day);
    air.cloudTint.lerp(air.skyTint,.45*air.day);
  }
  const ground=air.groundTint.clone().lerp(new T.Color(0xddaf90),.54*golden).lerp(new T.Color(0xb87b47),.27*(season?.autumn||0))
    .lerp(air.skyTint,.65*snow);
  const sky=createSky(group,wind);
  sky.set(air);
  const stars=air.day<.98&&air.clouds<.75?installNightSky(group,wind,{matches:reduced}):null;
  stars?.set(hour,air);
  const sun=daylightRig(group,air,ground,mobile,snow),beams=headlamps(group,mobile);
  const probe=roadProbe(air,ground.clone().multiplyScalar((.24+.31*snow)*(.18+.82*air.day)),mobile);
  scene.environment=probe;
  scene.environmentIntensity=.47+.5*air.day+.45*golden;
  const distance={clear:335,cloudy:255,rain:175,snow:190}[weather];
  const haze=air.horizon.clone().lerp(air.cloudTint,.28).lerp(air.zenith,.17*golden);
  scene.fog=new T.Fog(haze,distance*(.085-.068*golden),distance*(1-.14*golden));
  if(weather==='snow')scene.fog.color.lerp(air.skyTint,.52*air.day);
  scene.background=scene.fog.color;
  const rate=weather==='rain'?.048:weather==='clear'?.014:.028;
  const wheels=wheelEffects(group,air,mobile,reduced);
  const tracks=height?tireTracks(group,height,mobile,snow,weather):null;
  const rain=!reduced&&weather==='rain'?rainfall(group,air,mobile):null;
  const snowfall=weather==='snow'?installDriveSnow(group,{air,mobile,reduced}):null;
  return {
    snowfall,
    update(car,camera,seconds,dt,lights=daylight<.65){
      dt=clamp(dt||0,0,.125);
      if(!reduced){wind.value.x+=rate*dt;wind.value.y+=rate*dt*.23;}
      sky.place(camera.position,true);
      stars?.update(camera,'drive',seconds,mobile?1:1.35,true);
      sun(car);beams(car.truck,lights);
      wheels(car,dt);tracks?.(car);rain?.(dt);
      if(snowfall){
        snowfall.update(car.truck,camera,dt,lights);
        // The far tree line dissolves gradually as the storm thickens.
        const cover=snowfall.amount;
        scene.fog.near=12-11*cover;
        scene.fog.far=190-112*cover;
      }
    },
    dispose(){
      sky.dispose();
      group.removeFromParent();
      group.traverse(o=>{
        o.geometry?.dispose();
        o.material?.map?.dispose();
        o.material?.dispose();
        o.shadow?.dispose();
        if(o.isInstancedMesh)o.dispose();
      });
      probe.dispose();
      Object.assign(scene,previous);
    }
  };
}

// Five soft occlusion patches in one draw. The tire soles use Rapier's
// current contact planes, rather than following the pitching body shell.
function wheelEffects(group,air,mobile,reduced){
  const pixels=new Uint8Array(64*64*4).fill(255);
  for(let i=0;i<4096;i++){
    const x=((i%64)+.5)/32-1,y=((i>>6)+.5)/32-1;
    pixels[4*i+3]=156*(1-smoothstep(x*x+y*y,0,1))**2;
  }
  const map=new T.DataTexture(pixels,64,64);
  map.magFilter=map.minFilter=T.LinearFilter;
  map.needsUpdate=true;
  const patches=new T.InstancedMesh(new T.PlaneGeometry(1,1).rotateX(-Math.PI/2),
    new T.MeshBasicMaterial({map,color:0x050705,transparent:true,depthWrite:false,
      polygonOffset:true,polygonOffsetFactor:-1,polygonOffsetUnits:-1}),5);
  patches.name='Tire and underbody contact shadows';
  patches.frustumCulled=false;
  patches.instanceMatrix.setUsage(T.DynamicDrawUsage);
  patches.renderOrder=-2;
  group.add(patches);
  const pivot=new T.Object3D(),yaw=new T.Quaternion(),normal=new T.Vector3();
  const midpoint=new T.Vector3(),meanNormal=new T.Vector3();
  const spray=reduced?null:tireSpray(group,air,mobile);
  function place(point,normal,width,length){
    pivot.position.copy(point).addScaledVector(normal,.024);
    pivot.quaternion.setFromUnitVectors(up,normal).multiply(yaw);
    pivot.scale.set(width,1,length);
    pivot.updateMatrix();
    patches.setMatrixAt(patches.count++,pivot.matrix);
  }
  return (car,dt)=>{
    const {physics}=car;
    patches.count=0;
    if(!physics)return;
    midpoint.set(0,0,0);meanNormal.set(0,0,0);
    yaw.setFromAxisAngle(up,car.yaw);
    for(let i=0;i<4;i++){
      const point=physics.vehicle.wheelIsInContact(i)&&physics.wheelPoint(i);
      if(!point){spray?.breakTrail(i);continue;}
      normal.copy(physics.vehicle.wheelContactNormal(i)??up).normalize();
      place(point,normal,.91,1.13);
      midpoint.add(point);meanNormal.add(normal);
      spray?.emit(car,i,point,dt);
    }
    const n=patches.count;
    if(n>=3)place(midpoint.multiplyScalar(1/n),meanNormal.normalize(),3.34,6.42);
    patches.instanceMatrix.needsUpdate=true;
    spray?.advance(dt);
  };
}

// Emission integrates tread travel and slip in metres, independently per
// wheel. Keep a bounded pool and upload only a compact list of live motes.
function tireSpray(group,air,mobile){
  const capacity=mobile?110:256;
  const pool=Array.from({length:capacity},()=>({p:new T.Vector3(),v:new T.Vector3(),life:0}));
  const trails=Array.from({length:4},()=>({last:new T.Vector3(),credit:0,live:false}));
  const colors=[0xbb9872,0x94aec1,0xeaf6ff,0xc9c8c4,0x6d503d]
    .map(c=>new T.Color(c).multiplyScalar(.16+.84*air.day));
  const geom=new T.BufferGeometry();
  const point=new T.BufferAttribute(new Float32Array(3*capacity),3).setUsage(T.DynamicDrawUsage);
  const tint=new T.BufferAttribute(new Float32Array(4*capacity),4).setUsage(T.DynamicDrawUsage);
  const size=new T.BufferAttribute(new Float32Array(capacity),1).setUsage(T.DynamicDrawUsage);
  geom.setAttribute('position',point).setAttribute('tint',tint).setAttribute('diameter',size);
  const viewport={value:new T.Vector2()};
  const mist=new T.Points(geom,new T.ShaderMaterial({
    uniforms:{viewport},transparent:true,depthWrite:false,
    vertexShader:`attribute vec4 tint;attribute float diameter;uniform vec2 viewport;varying vec4 colorAlpha;
      void main(){
        vec4 mv=modelViewMatrix*vec4(position,1.);
        colorAlpha=tint;
        gl_PointSize=clamp(.5*viewport.y*projectionMatrix[1][1]*diameter/max(.12,-mv.z),1.,144.);
        gl_Position=projectionMatrix*mv;
      }`,
    fragmentShader:`varying vec4 colorAlpha;
      void main(){
        vec2 q=gl_PointCoord*2.-1.;
        float r=max(0.,1.-dot(q,q));
        gl_FragColor=vec4(colorAlpha.rgb,colorAlpha.a*r*r);
        #include <tonemapping_fragment>
        #include <colorspace_fragment>
      }`
  }));
  mist.name='Tread spray';
  mist.frustumCulled=false;
  mist.onBeforeRender=renderer=>renderer.getDrawingBufferSize(viewport.value);
  group.add(mist);
  let next=0;
  const rand=Math.random;
  function breakTrail(i){trails[i].live=false;trails[i].credit=0;}
  function emit(car,i,at,dt){
    const wheel=car.physics.tyres[i],s=wheel.audioSurface,trail=trails[i];
    const slip=Math.max(wheel.slip,wheel.sideSlip)-.5;
    const kind=s.snow>.05?2:s.mud?4:s.wet>.1?1:s.gravel||wheel.grass?0:3;
    if(kind===3&&slip<3){breakTrail(i);return;}
    const speed=Math.max(0,wheel.audioSpeed-.9)+Math.max(0,slip)*1.5;
    if(!trail.live||trail.last.distanceToSquared(at)>25)trail.last.copy(at);
    const density=kind===0&&wheel.grass?.82:kind===3?.74:2.4;
    trail.credit+=dt*Math.min(95,speed*density)*clamp(wheel.audioLoad/5500,0,1.15)*(mobile?.55:1);
    const n=Math.floor(trail.credit),sign=i%2===0?-1:1;
    for(let j=0;j<n;j++){
      const m=pool[next],wet=kind===1||kind===4;
      next=(next+1)%capacity;
      const flake=kind===2&&rand()<.38;
      m.tint=colors[kind];
      m.age=0;
      m.life=(.58+.42*rand())*(wet?.46:kind===3?.63:.94);
      m.diameter=flake?.045+rand()*.06:wet?.13+rand()*.22:.26+rand()*.6;
      m.alpha=flake?.90:wet?.43:kind===3?.12:.24;
      m.gravity=wet||flake?8.8:1.4;
      const side=sign*(.32+rand()*1.08);
      m.p.lerpVectors(trail.last,at,(j+rand())/n);
      m.p.y+=.07;
      m.v.copy(car.forward).multiplyScalar(-Math.sign(car.speed||1)*(.56+rand()*Math.min(4,speed*.22)));
      m.v.x-=car.forward.z*side;m.v.z+=car.forward.x*side;
      m.v.y+=(wet||flake?2.36:1.3)*(.3+rand()*.7);
    }
    trail.credit-=n;trail.live=true;trail.last.copy(at);
  }
  function advance(dt){
    let count=0;
    for(const m of pool){
      if(!m.life||m.age>=m.life)continue;
      m.age+=dt;
      const t=m.age/m.life;
      m.v.y-=m.gravity*dt;
      m.p.addScaledVector(m.v,dt);
      m.v.multiplyScalar(Math.exp(-1.5*dt));
      point.setXYZ(count,m.p.x,m.p.y,m.p.z);
      tint.setXYZW(count,m.tint.r,m.tint.g,m.tint.b,m.alpha*(1-smoothstep(t,.08,1)));
      size.setX(count++,m.diameter*(.4+t));
    }
    mist.visible=count>0;
    geom.setDrawRange(0,count);
    if(count)point.needsUpdate=tint.needsUpdate=size.needsUpdate=true;
  }
  return {emit,advance,breakTrail};
}

// Wrap the falling field in world coordinates, so drops pass the driver
// naturally and never rotate with an orbiting camera.
function rainfall(group,air,mobile){
  const count=mobile?950:2260;
  const geom=new T.InstancedBufferGeometry().copy(new T.PlaneGeometry());
  const seeds=new Float32Array(4*count);
  for(let i=0;i<seeds.length;i++)seeds[i]=Math.random();
  geom.instanceCount=count;
  geom.setAttribute('seed',new T.InstancedBufferAttribute(seeds,4));
  const clock={value:0};
  const flakes=new T.Mesh(geom,new T.ShaderMaterial({
    uniforms:{clock,tint:{value:air.skyTint.clone().multiplyScalar(.55+.58*air.day)}},
    transparent:true,depthWrite:false,
    vertexShader:`attribute vec4 seed;uniform float clock;varying float fade;varying vec2 uvDrop;
      void main(){
        vec3 volume=vec3(27.,14.,27.);
        vec3 p=seed.xyz*volume+clock*vec3(1.36,-12.,.33)*(.81+.38*seed.w);
        p=mod(p-cameraPosition+volume*.5,volume)-volume*.5;
        float d=length(p);
        fade=(1.-smoothstep(9.,13.,d))*smoothstep(.88,2.9,d)*(1.-smoothstep(5.,7.,abs(p.y)));
        vec4 view=viewMatrix*vec4(cameraPosition+p,1.);
        vec2 size=vec2(.018,.34)*(.58+seed.w*.83);
        view.xy+=position.xy*size;
        view.x-=position.y*.034;
        uvDrop=position.xy*2.;
        gl_Position=projectionMatrix*view;
      }`,
    fragmentShader:`varying float fade;varying vec2 uvDrop;uniform vec3 tint;
      void main(){
        gl_FragColor=vec4(tint,fade*.42*max(0.,1.-dot(uvDrop,uvDrop)));
        #include <tonemapping_fragment>
        #include <colorspace_fragment>
      }`
  }));
  flakes.name='Rain';
  flakes.frustumCulled=false;
  flakes.renderOrder=2;
  group.add(flakes);
  return dt=>{clock.value+=dt;};
}

// Read the solver's distance-spaced contact log without draining or changing
// it. One circular mesh holds about 30 m of four-wheel tread (15 m mobile).
function tireTracks(group,height,mobile,snow,weather){
  const limit=mobile?384:768,geom=new T.BufferGeometry();
  const xyz=new T.BufferAttribute(new Float32Array(limit*12),3).setUsage(T.DynamicDrawUsage);
  const data=new T.BufferAttribute(new Float32Array(limit*16),4).setUsage(T.DynamicDrawUsage);
  const indices=new Uint16Array(limit*6);
  for(let i=0;i<limit;i++){
    const v=i*4;
    indices.set([v,v+1,v+2,v+1,v+3,v+2],i*6);
  }
  geom.setIndex(new T.BufferAttribute(indices,1));
  geom.setAttribute('position',xyz).setAttribute('track',data);
  const newest={value:0};
  const tracks=new T.Mesh(geom,new T.ShaderMaterial({
    transparent:true,depthWrite:false,side:T.DoubleSide,forceSinglePass:true,
    polygonOffset:true,polygonOffsetFactor:-1,polygonOffsetUnits:-2,
    uniforms:{newest,limit:{value:limit}},
    vertexShader:`attribute vec4 track;uniform float newest,limit;varying vec3 tread;
      void main(){
        tread=track.xyz;
        tread.z*=1.-smoothstep(.72,1.,(newest-track.w)/limit);
        gl_Position=projectionMatrix*modelViewMatrix*vec4(position,1.);
      }`,
    fragmentShader:`varying vec3 tread;
      void main(){
        float x=abs(tread.x),pitch=tread.y*6.2-.37*x;
        float blocks=smoothstep(.65,.88,fract(pitch))*(1.-smoothstep(.15,.65,fwidth(pitch)));
        float grooves=1.-smoothstep(.015,.09,abs(x-.43));
        float alpha=tread.z*(1.-smoothstep(.70,1.,x))*(1.-.33*blocks-.26*grooves);
        gl_FragColor=vec4(.055,.067,.082,alpha);
      }`
  }));
  tracks.name='Compressed tire tracks';tracks.frustumCulled=false;tracks.renderOrder=-3;
  tracks.visible=false;group.add(tracks);
  const wheels=Array.from({length:4},()=>({last:null,distance:0}));
  const previous=new T.Vector3();
  let cursor=null,source;
  function edge(mark,vertex,distance,pressure){
    const rightX=.159*Math.cos(mark.heading),rightZ=-.159*Math.sin(mark.heading);
    for(let side=-1;side<=1;side+=2){
      const x=mark.x+side*rightX,z=mark.z+side*rightZ;
      xyz.setXYZ(vertex,x,height(x,z)+.009,z);
      data.setXYZW(vertex++,side,distance,pressure,newest.value);
    }
  }
  function append(mark,turn){
    const wheel=wheels[mark.wheel],last=wheel.last;
    const d=last?Math.hypot(mark.x-last.x,mark.z-last.z):Infinity;
    // Coalesce spin at a standstill. Never bridge an airborne gap.
    if(d<.035)return;
    wheel.last=mark;
    if(d>.56){wheel.distance=0;return;}
    const powder=mark.kind==='snow'?1:snow;
    const scrub=Math.max(turn,smoothstep(mark.slip,.25,2.4));
    const pressure=clamp(mark.load,.3,1.35)*(powder>.05
      ? powder*(.26+.1*scrub)
      : mark.kind==='grass'||mark.kind==='mud' ? .29*scrub
      : mark.kind==='asphalt'&&weather!=='rain' ? .42*smoothstep(mark.slip,3,7.5) : 0);
    if(pressure<.012)return;
    const v=(newest.value++%limit)*4;
    edge(last,v,wheel.distance,pressure);
    wheel.distance+=d;
    edge(mark,v+2,wheel.distance,pressure);
  }
  return car=>{
    const log=car.physics?.marks;
    if(!log)return;
    const jump=source&&previous.distanceToSquared(car.position)>36;
    previous.copy(car.position);
    if(source===log&&!jump&&cursor===log.at(-1))return;
    let start=cursor?log.lastIndexOf(cursor)+1:0;
    if(source!==log||jump||!start){
      newest.value=0;
      for(const w of wheels)w.last=null;
      if(jump&&source===log)start=log.length;
    }
    const before=newest.value;
    const turn=smoothstep(Math.abs(car.physics.steer),.055,.29);
    for(let i=start;i<log.length;i++)append(log[i],turn);
    source=log;cursor=log.at(-1);
    tracks.visible=newest.value>0;
    geom.setDrawRange(0,Math.min(limit,newest.value)*6);
    if(before!==newest.value)xyz.needsUpdate=data.needsUpdate=true;
  };
}
