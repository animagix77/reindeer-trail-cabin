import * as THREE from 'three';
import {createSmoke, createSparks} from './fire-plume.js';

export const fuelDuration=Object.freeze({twigs:22,sticks:55,logs:120});
const fuelKinds=Object.keys(fuelDuration);
const fuelResponse={
  twigs:{flash:1,catchRate:6,fragments:10},
  sticks:{flash:.82,catchRate:3.5,fragments:17},
  logs:{flash:.62,catchRate:2,fragments:27}
};

// Both effects locate their fixtures in the exported model. Capture these faces
// before static batching so the glass and the top of the steel lip stay aligned.
function meshWithMaterial(model, name) {
  let result;
  model.traverse(mesh=>{
    if (mesh.isMesh && mesh.material?.name===name) result=mesh;
  });
  return result;
}

function seededRandom(seed) {
  return ()=>{
    seed=(Math.imul(1664525,seed)+1013904223)>>>0;
    return seed/4294967296;
  };
}

function fitHearth(scene,glass,clock) {
  const material=glass.material;
  const baseEmission=material.emissiveIntensity;
  // The owner's lit-window photograph supplies the logs, flame and blue gas
  // jets. Ripple only the emission channel, leaving the glass/Fresnel and metal
  // trim stationary. glTF UVs run from zero at the top to one at the bottom.
  material.onBeforeCompile=shader=>{
    shader.uniforms.burnerTime=clock;
    shader.fragmentShader='uniform float burnerTime;\n'+shader.fragmentShader.replace(
      '#include <emissivemap_fragment>',
      `#ifdef USE_EMISSIVEMAP
        vec2 uv=vEmissiveMapUv;
        float fuel=sin(uv.x*24.0+burnerTime*2.95)*sin(uv.x*13.0-burnerTime*3.7);
        float mask=(1.0-smoothstep(.72,.985,uv.y))*smoothstep(.008,.092,uv.y);
        uv.x+=mask*(.0018*sin(uv.y*13.0+burnerTime*3.1)+.0009*fuel);
        uv.y+=mask*(.004*sin(uv.x*21.0-burnerTime*2.5)+.0028*fuel);
        vec3 bed=texture2D(emissiveMap,clamp(uv,.001,.999)).rgb;
        // Only the hot, saturated parts of the photograph feed the halo. Its
        // dark logs, reflections in the glass and blue jets retain their color.
        float hot=smoothstep(.25,.91,bed.r)*smoothstep(.10,.37,bed.r-bed.b);
        float jet=smoothstep(.01,.19,bed.b-bed.g)*smoothstep(.62,.90,uv.y);
        float shimmer=.10*fuel+.06*sin(37.*uv.x-4.8*burnerTime);
        totalEmissiveRadiance*=bed*(.78+hot*.86+jet*.39)*(1.+mask*shimmer);
      #endif`
    );
  };
  material.customProgramCacheKey=()=>'inset-propane-burner-2';
  material.needsUpdate=true;
  const center=new THREE.Box3().setFromObject(glass,true).getCenter(new THREE.Vector3());
  const normal=new THREE.Vector3().fromBufferAttribute(glass.geometry.attributes.normal,0)
    .transformDirection(glass.matrixWorld);
  const glow=new THREE.PointLight(0xff9944,.45,1.8,2);
  glow.position.copy(center).addScaledVector(normal,-.06);
  scene.add(glow);
  return {center,update(on,pulse) {
    material.emissiveIntensity=on?baseEmission:0;
    glow.intensity=on ? .45*pulse : 0;
  }};
}

// Compact, repeatable noise for rising gas. A 2D lookup interpolated between
// neighboring slices gives the flame depth from every direction around the pit.
const flameVertex=`
  varying vec3 entryPoint;
  void main() {
    entryPoint=position;
    gl_Position=projectionMatrix*modelViewMatrix*vec4(position,1.0);
  }`;
const flameFragment=`
  uniform float fireTime;
  uniform float ignition;
  uniform float breeze;
  uniform int steps;
  uniform vec3 localEye;
  uniform sampler2D noiseField;
  varying vec3 entryPoint;
  float noise3(vec3 p) {
    float slice=floor(p.y);
    vec2 shift=vec2(.367,.219);
    float a=texture2D(noiseField,p.xz+slice*shift).r;
    float b=texture2D(noiseField,p.xz+(slice+1.0)*shift).r;
    return mix(a,b,smoothstep(0.0,1.0,fract(p.y)));
  }
  float tongue(vec2 p,float h,vec2 foot,float height,float width) {
    return width*max(0.0,1.0-h/height)-length(p-foot)-max(0.0,h-height)*1.8;
  }
  void main() {
    vec3 dir=normalize(entryPoint-localEye);
    vec3 farWall=mix(vec3(-.5,0.,-.5),vec3(.5,1.,.5),step(vec3(0.),dir));
    vec3 inverseDir=vec3(1.0)/mix(vec3(-1.),vec3(1.),step(vec3(0.),dir))/max(abs(dir),vec3(.00001));
    vec3 distances=(farWall-entryPoint)*inverseDir;
    float end=min(distances.x,min(distances.y,distances.z));
    if (end<=0.0) discard;
    float stepSize=end/float(steps);
    vec3 pos=entryPoint+dir*(stepSize*.5);
    float remaining=1.0;
    vec3 radiance=vec3(0.);
    for (int i=0;i<steps;i++) {
      float h=pos.y/(.38+ignition*.62);
      vec3 advected=vec3(pos.x*.103,pos.y*5.2-fireTime*2.3,pos.z*.099);
      float low=noise3(advected)-.5;
      float fine=noise3(advected*2.13+vec3(.24,-fireTime*.37,.65))-.5;
      vec2 bend=vec2(.080*sin(h*6.4-fireTime*1.7)+.11*low,
                     .070*cos(h*5.1-fireTime*1.3)+.08*fine)*h;
      bend+=vec2(1.,.39)*breeze*h*h;
      vec2 p=pos.xz-bend;
      float field=tongue(p,h,vec2(.025,.017),.91+.077*sin(fireTime*2.3),.166);
      field=max(field,tongue(p,h,vec2(-.135,.107),.71+.13*low,.114));
      field=max(field,tongue(p,h,vec2(.15,-.107),.77-.12*low,.127));
      field=max(field,tongue(p,h,vec2(-.133,-.11),.59+.062*sin(fireTime*2.9),.117));
      field+=(low*.152+fine*.085)*(.48+h);
      // Rolling sheets get thin at a turbulent fold. Gaps between them show
      // the other tongues and the charred logs through the orange fringes.
      float fold=.5+.5*sin(44.*p.x+27.*p.y+5.8*h+low*7.-fireTime*1.65);
      float shell=1.-smoothstep(.018,.083,field);
      float body=smoothstep(-.012,.041,field)*smoothstep(0.,.068,h)*(1.-smoothstep(.78,1.,h));
      float density=body*(.27+.73*shell)*(1.-.74*fold*fold*smoothstep(.10,.58,h));
      float opacity=1.-exp(-density*stepSize*15.*ignition);
      float hot=smoothstep(-.025,.125,field+.022-.046*h);
      float core=hot*hot*(1.-smoothstep(.11,.47,h))*(.59+.41*fold);
      vec3 color=mix(vec3(.89,.042,.007),vec3(3.15,.64,.035),hot);
      // Thin blue combustion at the root transitions into the white-hot folds.
      float root=(1.-smoothstep(.026,.115,h))*shell;
      color=mix(color,vec3(.19,.27,1.42),.70*root);
      color+=vec3(3.0,2.16,.59)*core;
      radiance+=remaining*opacity*color;
      remaining*=1.-opacity;
      pos+=dir*stepSize;
    }
    float alpha=1.-remaining;
    if(alpha<.009)discard;
    gl_FragColor=vec4(radiance/max(.001,alpha),alpha);
    #include <tonemapping_fragment>
    #include <colorspace_fragment>
  }`;

function fireVolume(clock,group,rng) {
  const size=64;
  const pixels=Uint8Array.from({length:size*size},()=>Math.floor(rng()*256));
  const texture=new THREE.DataTexture(pixels,size,size,THREE.RedFormat);
  texture.wrapS=texture.wrapT=THREE.RepeatWrapping;
  texture.magFilter=texture.minFilter=THREE.LinearFilter;
  texture.needsUpdate=true;
  const uniforms={fireTime:clock,ignition:{value:0},breeze:{value:0},steps:{value:28},localEye:{value:new THREE.Vector3()},noiseField:{value:texture}};
  const material=new THREE.ShaderMaterial({uniforms,vertexShader:flameVertex,fragmentShader:flameFragment,
    transparent:true,depthWrite:false});
  const geometry=new THREE.BoxGeometry(1,1,1).translate(0,.5,0);
  const flame=new THREE.Mesh(geometry,material);
  flame.name='Fire pit · rising flame';
  flame.position.y=.066;
  flame.scale.set(.80,.94,.80);
  group.add(flame);
  return {flame,uniforms};
}

// The firewood in the export shares a finish with other outdoor objects.
// Keep the heat confined to the actual log surfaces inside the steel liner.
function fitLogEmbers(model,center,clock,heat) {
  for(const name of ['Charred wood','Fire pit · exposed split wood']){
    const material=meshWithMaterial(model,name)?.material;
    if(!material)continue;
    const compile=material.onBeforeCompile,cacheKey=material.customProgramCacheKey();
    material.onBeforeCompile=(shader,renderer)=>{
      compile.call(material,shader,renderer);
      Object.assign(shader.uniforms,{pitCenter:{value:center},coalTime:clock,coalHeat:heat});
      shader.vertexShader='varying vec3 logPosition;\nuniform vec3 pitCenter;\n'+shader.vertexShader
        .replace('#include <project_vertex>',`#include <project_vertex>
          logPosition=(modelMatrix*vec4(transformed,1.)).xyz-pitCenter;`);
      shader.fragmentShader='varying vec3 logPosition;\nuniform float coalTime,coalHeat;\n'+shader.fragmentShader
        .replace('#include <emissivemap_fragment>',`#include <emissivemap_fragment>
          if(coalHeat>.001 && dot(logPosition,logPosition)<.21){
            vec3 p=logPosition;
            // The lower pair and the upper pair lie across each other.
            vec2 grain=p.y<.098?vec2(.953,-.302):vec2(-.438,-.899);
            float u=dot(p.xz,grain),v=dot(p.xz,vec2(-grain.y,grain.x))+.72*p.y;
            vec2 fissure=vec2(u*12.+.18*sin(v*49.),v*57.+.24*sin(u*45.)+.16*sin(u*89.+v*13.));
            vec2 edge=abs(fract(fissure+.5)-.5),aa=clamp(fwidth(fissure),.01,.72);
            vec2 line=1.-smoothstep(vec2(.018)-aa*.28,vec2(.055)+aa*.40,edge);
            float cracks=max(line.y,.59*line.x);
            cracks=mix(cracks,.12,smoothstep(.25,.70,max(aa.x,aa.y)));
            float pockets=.43+.20*sin(u*25.+v*43.)+.17*cos(v*38.-u*16.)+.19*sin(v*76.+u*43.+sin(u*79.));
            float pulse=.88+.12*sin(coalTime*1.75+u*20.+v*46.);
            float glowing=smoothstep(.22,.83,pockets)*pulse*coalHeat;
            totalEmissiveRadiance+=glowing*(vec3(.25,.019,.004)+vec3(2.75,.42,.023)*cracks);
          }`);
    };
    material.customProgramCacheKey=()=>cacheKey+'|smoldering-log-grain';
    material.needsUpdate=true;
  }
}

function fitFirePit(scene,model,ring,clock,quiet) {
  const bounds=new THREE.Box3().setFromObject(ring,true);
  const center=bounds.getCenter(new THREE.Vector3());
  center.y=bounds.min.y-.008;
  const group=new THREE.Group();
  group.position.copy(center);group.name='Outdoor fire';
  group.visible=false;scene.add(group);
  const rng=seededRandom(23150);
  const {flame,uniforms}=fireVolume(clock,group,rng);
  const smoke=createSmoke(group,uniforms.noiseField);
  const sparks=createSparks(group,rng);
  const coalHeat={value:0};
  fitLogEmbers(model,center,clock,coalHeat);
  let skylight;

  // Low glowing coals sit between the crossed charred logs that are already
  // present in the GLB. Additional tiny fragments break up the ember bed.
  const coalMat=new THREE.MeshBasicMaterial({color:0xffffff});
  const charcoal=new THREE.Color(0x30231e),amber=new THREE.Color(2.85,.41,.034),emberTint=new THREE.Color();
  const flecks=[];
  const coals=new THREE.InstancedMesh(new THREE.DodecahedronGeometry(1,0),coalMat,35);
  const piece=new THREE.Object3D();
  for(let i=0;i<coals.count;i++){
    const angle=rng()*Math.PI*2,r=Math.sqrt(rng())*.275;
    piece.position.set(Math.cos(angle)*r,.038+rng()*.012,Math.sin(angle)*r);
    piece.rotation.set(rng()*.30,angle,rng()*.30);
    piece.scale.set(.014+rng()*.054,.013+rng()*.017,.015+rng()*.035);
    piece.updateMatrix();coals.setMatrixAt(i,piece.matrix);
    flecks.push([rng()*Math.PI*2,.33+.67*rng()]);coals.setColorAt(i,charcoal);
  }
  coals.name='Fire pit · ember bed';group.add(coals);
  const glow=new THREE.PointLight(0xff8632,0,4.8,2);
  glow.position.copy(center);glow.position.y+=.54;scene.add(glow);
  let impactTime=-Infinity, response=fuelResponse.twigs, wind=.30;
  function feed(kind,at,time) {
    if(quiet?.matches)return;
    impactTime=time;
    // Twigs catch quickly. A heavier log knocks loose more hot cinders but
    // takes longer to flare, then feeds the existing long-lived fuel bank.
    response=fuelResponse[kind];
    sparks.scatter(time,at,response.fragments);
  }
  function update(amount,heat,eye,time,pulse,weather,extraFuel,dt) {
    const still=quiet?.matches;
    const age=Math.max(0,time-impactTime);
    const t=age*response.catchRate;
    const flare=still || age>4 ? 0 : response.flash*t*Math.exp(1-t);
    const firelight=amount*(2.25+.26*pulse)*(1.+1.05*extraFuel+flare*.62);
    glow.intensity=firelight+heat*.23;
    coalHeat.value=heat;
    group.visible=amount>.001 || heat>.006;
    if(!group.visible)return;
    const distance=eye.distanceTo(center);
    const draft=weather==='rain'?.76:weather==='snow'?.42:.30;
    wind=still?draft:THREE.MathUtils.damp(wind,draft,1.7,dt);
    const now=still?0:time;
    const gust=wind*(1+.22*Math.sin(now*1.32)+.12*Math.cos(now*.87));
    const lift=extraFuel+flare*.44;
    glow.position.set(center.x+.062*gust,center.y+.54+.14*lift+.022*pulse,center.z+.024*gust);
    glow.color.setRGB(1,.238+.041*flare+.012*pulse,.032+.012*flare);
    flame.visible=amount>.002;
    uniforms.ignition.value=amount;
    uniforms.breeze.value=gust*.19;
    uniforms.steps.value=distance<8?28:distance<17?18:12;
    flame.scale.set(.80+.16*lift,.94+.79*lift,.80+.16*lift);
    flame.worldToLocal(uniforms.localEye.value.copy(eye));
    for(let i=0;i<flecks.length;i++){
      const [phase,brightness]=flecks[i];
      const flicker=.71+.20*Math.sin(2.6*now+phase)+.09*Math.cos(now*.94+3*phase);
      coals.setColorAt(i,emberTint.copy(charcoal).lerp(amber,heat*brightness*brightness*flicker*(1+.38*flare)));
    }
    coals.instanceColor.needsUpdate=true;
    smoke.clock.value=now;
    smoke.wind.value=gust;
    smoke.lift.value=amount+extraFuel*.56;
    smoke.radiance.value=firelight*.082;
    smoke.density.value=.23*Math.max(amount*.66,heat*(1.15-.45*amount))*(1.+.46*extraFuel);
    smoke.sky.value.set(0x9ea4a7);
    skylight??=scene.children.find(light=>light.isHemisphereLight);
    if(skylight)smoke.sky.value.multiply(skylight.color).multiplyScalar(skylight.intensity);
    sparks.update(time, gust*.67, amount, extraFuel, !still && amount>.01 && distance<18);
  }
  return {center,feed,update};
}

export function installTourFires(scene,model) {
  model.updateMatrixWorld(true);
  const glass=meshWithMaterial(model,'Cabin furnishing • Charcoal firebox glazing');
  const ring=meshWithMaterial(model,'Fire ring · galvanized steel');
  const clock={value:0};
  const quiet=globalThis.matchMedia?.('(prefers-reduced-motion: reduce)');
  const hearth=glass?fitHearth(scene,glass,clock):null;
  const pit=ring?fitFirePit(scene,model,ring,clock,quiet):null;
  const forward=new THREE.Vector3(),offset=new THREE.Vector3();
  let furnaceOn=true,pitOn=false,amount=0,from=0,startTime=null,heat=0,plume=0,previous=null,weather='clear';
  const fuel={twigs:0,sticks:0,logs:0};
  let fuelTime=null;
  function burnFuel(time=performance.now()*.001){
    time=Math.max(time,fuelTime??time);
    if(fuelTime!==null && pitOn){
      const elapsed=Math.max(0,time-fuelTime);
      for(const kind of fuelKinds)fuel[kind]=Math.max(0,fuel[kind]-elapsed);
    }
    fuelTime=time;
  }
  function fuelLevel(){
    const equivalent=kind=>Math.min(4,fuel[kind]/fuelDuration[kind]);
    return 1.-Math.exp(-(.23*equivalent('twigs')+.49*equivalent('sticks')+.87*equivalent('logs')));
  }
  function inView(camera,where,near,far,overview) {
    offset.subVectors(where,camera.position);
    const dist=offset.length();
    return dist<near || (dist<(overview?90:far) && offset.dot(forward)>.40*dist);
  }
  return {
    get energy(){return Math.min(1,amount+.12*heat);},
    get fuelLevel(){return fuelLevel();},
    get lit(){return pitOn;},
    addFuel(kind,at){
      if(!Object.hasOwn(fuelDuration,kind))return false;
      burnFuel();
      fuel[kind]=Math.min(8*fuelDuration[kind],fuel[kind]+fuelDuration[kind]);
      if(pitOn)pit?.feed(kind,at,fuelTime);
      return true;
    },
    fuelSnapshot(){burnFuel();return {...fuel};},
    applyFuel(value){
      if(!value||!fuelKinds.every(k=>Number.isFinite(value[k])&&value[k]>=0))return false;
      burnFuel();
      for(const k of fuelKinds){
        const updated=Math.min(8*fuelDuration[k],value[k]);
        // Other guests receive a fuel balance, without the throw position.
        // Ignore clock corrections and echoes of our own landed wood.
        if(pitOn && amount>.95 && updated-fuel[k]>.75*fuelDuration[k])pit?.feed(k,null,fuelTime);
        fuel[k]=updated;
      }
      return true;
    },
    setWeather(value){weather=value;},
    setFurnaceOn(value){furnaceOn=!!value;},
    setFirePitOn(value){
      if(pitOn===!!value)return;
      burnFuel();
      pitOn=!!value;from=amount;startTime=null;
    },
    update(camera,mode,time=performance.now()*.001) {
      clock.value=quiet?.matches?0:time;
      burnFuel(time);
      const pulse=quiet?.matches?0:.58*Math.sin(8.9*time)+.26*Math.sin(12.3*time+.37)+.16*Math.sin(4.8*time);
      if(hearth)hearth.update(furnaceOn,1+.045*pulse);
      if(startTime===null)startTime=time;
      const progress=THREE.MathUtils.clamp((time-startTime)/(pitOn?1.45:.91),0,1);
      amount=THREE.MathUtils.lerp(from,Number(pitOn),progress*progress*(3-2*progress));
      const dt=previous===null?0:Math.max(0,time-previous);previous=time;
      heat=THREE.MathUtils.damp(heat,amount,amount>=heat?1.8:.58,dt);
      const targetPlume=pitOn?fuelLevel():0;
      plume=THREE.MathUtils.damp(plume,targetPlume,targetPlume>plume?1.35:.65,dt);
      if(!pitOn && amount===0 && heat<.006)heat=0;
      pit?.update(amount,heat,camera.position,time,pulse,weather,plume,dt);
      // A static, fully lit pit can yield to the viewer’s idle scheduler.
      const changing=!quiet?.matches || targetPlume>0 || Math.abs(heat-amount)>.001 || Math.abs(plume-targetPlume)>.001;
      camera.getWorldDirection(forward);
      return (hearth && furnaceOn && !quiet?.matches && mode!=='property' && inView(camera,hearth.center,2.4,9,false))
        || (pit && ((progress<1 && from!==Number(pitOn))
          || (changing && (pitOn || heat>.006) && inView(camera,pit.center,5.8,27,mode==='property')))) || false;
    }
  };
}
