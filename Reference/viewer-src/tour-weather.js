import * as THREE from 'three';
import {installSnowpack} from './snowpack.js';

// Project the actual roof, skylight glazing and porch canopies onto a small height
// field. This keeps weather outside at doorways while letting guests see it through glass.
function roofCover(model) {
  const triangles=[];
  const bounds=new THREE.Box3();
  const point=new THREE.Vector3();
  model.traverse(mesh=>{
    if(!mesh.isMesh) return;
    let node=mesh;
    while(node && !/^Roof.*(?:North.wing|north.pitch.to.entry|entry.cross.gable.shingles|South.wing|covered.deck.canopy|entry.gable.canopy)|^Skylight.*opal.daylight.glazing/i.test(node.name)) node=node.parent;
    if(!node) return;
    const {index,attributes:{position}}=mesh.geometry;
    for(let i=0;i<(index?.count??position.count);i+=3) {
      const tri=[];
      for(let j=0;j<3;j++){
        point.fromBufferAttribute(position,index?index.getX(i+j):i+j).applyMatrix4(mesh.matrixWorld);
        bounds.expandByPoint(point);
        tri.push(point.clone());
      }
      triangles.push(tri);
    }
  });
  if(bounds.isEmpty()) bounds.set(new THREE.Vector3(-1,0,-1),new THREE.Vector3(1,1,1));
  bounds.expandByScalar(.12);
  const span=bounds.getSize(new THREE.Vector3());
  const width=256,height=256;
  const pixels=new Uint8Array(width*height);
  for(const tri of triangles) {
    const [a,b,c]=tri.map(p=>new THREE.Vector3((p.x-bounds.min.x)*width/span.x,p.y,(p.z-bounds.min.z)*height/span.z));
    const cross=(b.x-a.x)*(c.z-a.z)-(b.z-a.z)*(c.x-a.x);
    if(Math.abs(cross)<1e-7) continue;
    const x0=Math.max(0,Math.floor(Math.min(a.x,b.x,c.x))),x1=Math.min(width-1,Math.ceil(Math.max(a.x,b.x,c.x)));
    const z0=Math.max(0,Math.floor(Math.min(a.z,b.z,c.z))),z1=Math.min(height-1,Math.ceil(Math.max(a.z,b.z,c.z)));
    for(let z=z0;z<=z1;z++) for(let x=x0;x<=x1;x++) {
      const dx=x+.5-a.x,dz=z+.5-a.z;
      const u=(dx*(c.z-a.z)-dz*(c.x-a.x))/cross;
      const v=((b.x-a.x)*dz-(b.z-a.z)*dx)/cross;
      if(u<-.00001 || v<-.00001 || u+v>1.00001) continue;
      const y=a.y+u*(b.y-a.y)+v*(c.y-a.y);
      const offset=z*width+x;
      pixels[offset]=Math.max(pixels[offset],Math.round((y-bounds.min.y)*254/span.y)+1);
    }
  }
  const map=new THREE.DataTexture(pixels,width,height,THREE.RedFormat);
  map.needsUpdate=true;
  return {
    coverMap:{value:map},
    coverUV:{value:new THREE.Vector4(bounds.min.x,bounds.min.z,1/span.x,1/span.z)},
    coverY:{value:new THREE.Vector2(bounds.min.y,span.y)}
  };
}

const shelterGLSL=`
uniform sampler2D coverMap;
uniform vec4 coverUV;
uniform vec2 coverY;
bool sheltered(vec3 worldPos, float tolerance) {
  vec2 uv=(worldPos.xz-coverUV.xy)*coverUV.zw;
  if (any(lessThan(uv,vec2(0.))) || any(greaterThan(uv,vec2(1.)))) return false;
  float sampleHeight=texture2D(coverMap,uv).r;
  float height=coverY.x+(sampleHeight*255.-1.)*coverY.y/254.;
  return sampleHeight>0. && worldPos.y<height+tolerance;
}`;

const coatings=new WeakMap();
const coated=new WeakSet();

// Ring wave slope in world space. Each impact has an independent interval and
// a new centre on every cycle. Keep the largest ring inside its own cell.
const rainRipples=`
uniform float rainClock;
vec2 rainSlope(vec2 p){
  vec2 grid=p*1.8;
  vec2 cell=floor(grid);
  float seed=rand(cell+4.7);
  float cycle=rainClock*(.75+.64*seed)+seed*103.;
  float age=fract(cycle);
  vec2 impact=vec2(rand(cell+floor(cycle)),rand(cell.yx-floor(cycle)-.47));
  vec2 delta=fract(grid)-(.25+.50*impact);
  float radius=length(delta);
  float wave=radius-.34*age;
  float envelope=(1.-smoothstep(.18,.65,age))*(1.-smoothstep(.20,.25,radius));
  float crest=sin(wave*93.)*exp(-390.*wave*wave);
  return delta/max(radius,.001)*crest*envelope;
}`;

export function coatOutdoorMaterial(model,material){
  const uniforms=coatings.get(model);
  if(!uniforms || coated.has(material))return;
  coated.add(material);
  const previous=material.onBeforeCompile,key=material.customProgramCacheKey();
  const ground=/fescue|leaf litter|gravel|asphalt(?! shingle)|pavement|paved|poured concrete|flagstone|aggregate|timber ties|rear landing|crushed stone|deck boards|patio steps/i.test(material.name);
  const paving=/asphalt(?! shingle)|pavement|paved|poured concrete|flagstone|rear landing · weathered concrete/i.test(material.name);
  const slats=/^Adirondack slat/i.test(material.name);
  material.onBeforeCompile=(shader,renderer)=>{
    previous.call(material,shader,renderer);
    Object.assign(shader.uniforms,uniforms);
    shader.vertexShader=shader.vertexShader.replace('#include <common>',
      '#include <common>\nvarying vec3 weatherWorldPosition;')
      .replace('#include <worldpos_vertex>',
        '#include <worldpos_vertex>\nweatherWorldPosition=(modelMatrix*vec4(transformed,1.)).xyz;');
    shader.fragmentShader=shader.fragmentShader.replace('#include <common>',
      '#include <common>\nvarying vec3 weatherWorldPosition;\nuniform float wetness;\nuniform float snowCover;\nuniform sampler2D snowGround; uniform vec4 snowUV;\n'+shelterGLSL+(paving?rainRipples:''))
      .replace('#include <roughnessmap_fragment>',`
        #include <roughnessmap_fragment>
        ${paving?'float pooledWater=0.;':''}
        if ((snowCover+wetness)>0. && !sheltered(weatherWorldPosition,-.09)) {
          float slope=normalize(cross(dFdx(weatherWorldPosition),dFdy(weatherWorldPosition))).y;
          float coverage=smoothstep(.40,.91,slope);
          float water=wetness*(.18+.82*coverage);
          diffuseColor.rgb*=1.-water*.32;
          roughnessFactor=mix(roughnessFactor,.25,water*.84);
          ${paving?`
            vec2 road=weatherWorldPosition.xz;
            float hollows=sin(road.x*2.4+sin(road.y*1.7))+cos(road.y*3.1+.7*sin(road.x*4.3));
            pooledWater=wetness*smoothstep(.94,.997,slope)*smoothstep(-.5,.86,hollows);
            roughnessFactor=mix(roughnessFactor,.125,pooledWater);
          `:''}
          float texturePattern=dot(diffuseColor.rgb,vec3(.24,.57,.19));
          vec2 snowCell=(weatherWorldPosition.xz-snowUV.xy)*snowUV.zw;
          float layer=1.;
          ${ground?'if(all(greaterThanEqual(snowCell,vec2(0.))) && all(lessThan(snowCell,vec2(1.))))layer-=texture2D(snowGround,snowCell).r;':''}
          ${slats?`
            // Keep the backs and vertical grain visible under a thin cap.
            layer=smoothstep(.72,.985,slope);
            texturePattern=.23+.05*sin(dot(weatherWorldPosition.xz,vec2(43.,27.)));
            roughnessFactor=mix(roughnessFactor,.95,snowCover*layer);
          `:''}
          diffuseColor.rgb=mix(diffuseColor.rgb,vec3(.73,.79,.83),
            layer*snowCover*coverage*(.42+.49*smoothstep(.005,.28,texturePattern)));
        }`);
    if(paving)shader.fragmentShader=shader.fragmentShader.replace('#include <emissivemap_fragment>',`
      #include <emissivemap_fragment>
      if(pooledWater>0. && rainClock>=0.){
        float nearField=1.-smoothstep(4.,10.,length(vViewPosition));
        if(nearField>0.){
          vec2 wave=rainSlope(weatherWorldPosition.xz);
          vec3 ripple=mat3(viewMatrix)*vec3(wave.x,0.,wave.y);
          normal=normalize(normal+ripple*(.154*nearField*pooledWater));
        }
      }`);
  };
  material.customProgramCacheKey=()=>key+'|exterior-weather-v5-'+Number(ground)+'-'+Number(paving)+'-'+Number(slats);
  material.needsUpdate=true;
}

export function installWeather(scene,model,space,reducedMotion) {
  const cover=roofCover(model);
  const pack=installSnowpack(scene,model,space,cover);
  let current='clear';
  const weatherSurface={
    ...cover, snowGround:{value:pack.mask}, snowUV:{value:pack.uv},
    wetness:{value:0},rainClock:{value:-1},
    snowCover:{value:0}
  };
  coatings.set(model,weatherSurface);
  model.traverse(mesh=>{
    if(!mesh.isMesh) return;
    const materials=Array.isArray(mesh.material)?mesh.material:[mesh.material];
    for(const m of materials){
      if(!m.isMeshStandardMaterial)continue;
      if(/^(?:Adirondack slat|Asphalt shingle|Leaf litter|Cool-season fescue|Fine crushed gravel|Fire circle · pale|Paved public road|Front motor court|Uphill front court|Street gate and upper court|Porch · natural sawn timber|Entry · blue-gray crushed|Backdrop_Woodland floor|Rowboat ·|Driveway (?:end · gravel|edging ·)|Patio steps ·)/i.test(m.name)) {
        coatOutdoorMaterial(model,m);
      }
    }
  });

  // Each instance is a world-anchored drop or flake in a repeating outdoor volume.
  // Wrapping around the eye avoids new particle allocations or sudden camera-relative motion.
  const count=5200;
  const geom=new THREE.InstancedBufferGeometry();
  geom.setAttribute('position',new THREE.Float32BufferAttribute([-1,-1,0,1,-1,0,-1,1,0,1,1,0],3));
  geom.setIndex([0,1,2,2,1,3]);
  const seeds=new Float32Array(count*4);
  let state=296113;
  for(let i=0;i<seeds.length;i++) {
    state=(Math.imul(1664525,state)+1013904223)>>>0;
    seeds[i]=state/4294967296;
  }
  geom.setAttribute('seed',new THREE.InstancedBufferAttribute(seeds,4));
  geom.instanceCount=count;
  const uniforms={...weatherSurface,
    anchor:{value:new THREE.Vector3()},time:{value:0},snow:{value:0},
    skyBrightness:{value:1},pixelHeight:{value:800},extent:{value:23}
  };
  const material=new THREE.ShaderMaterial({
    uniforms,transparent:true,depthWrite:false,side:THREE.DoubleSide,forceSinglePass:true,
    vertexShader:`
      attribute vec4 seed;
      uniform vec3 anchor; uniform float time,snow,pixelHeight,extent;
      varying vec2 vUv; varying float vAlpha; varying vec3 weatherPosition;
      void main(){
        float speed=mix(5.6+3.2*seed.w,.44+.62*seed.w,snow);
        vec3 size=vec3(extent,14.,extent);
        // Integrate a coherent gust and a shorter crosswind. The tangent of
        // that same trajectory sets the streak angle, even when looking up.
        float gust=.94*time+1.2*seed.y;
        float crosswind=1.73*time+seed.y;
        vec2 drift=vec2(.85,.35)*time+vec2(.68,.41)*sin(gust)
                   +vec2(.13,-.24)*sin(crosswind);
        vec2 velocity=vec2(.85,.35)+vec2(.68,.41)*.94*cos(gust)
                      +vec2(.13,-.24)*1.73*cos(crosswind);
        float spin=time*(1.35+seed.z*2.1)+seed.x*19.;
        float flutter=sin(spin);
        if(snow>.5){
          drift*=(.55-.21*seed.w);
          drift+=vec2(.32*sin(.71*time+12.*seed.x),.25*cos(.93*time+8.*seed.z));
          drift+=vec2(.055*flutter,.053*cos(spin));
        }
        vec3 p=seed.xyz*size+vec3(drift.x,-speed*time+.068*flutter*snow,drift.y);
        p=anchor+mod(p-anchor+.5*size,size)-.5*size;
        vec4 clip=viewMatrix*vec4(p,1.);
        float depth=max(.01,-clip.z);
        float pixel=2.*depth/(pixelHeight*projectionMatrix[1][1]);
        vec3 right=vec3(viewMatrix[0][0],viewMatrix[1][0],viewMatrix[2][0]);
        vec3 up=vec3(viewMatrix[0][1],viewMatrix[1][1],viewMatrix[2][1]);
        vec3 tangent=vec3(velocity.x,-speed,velocity.y);
        vec2 projected=(mat3(viewMatrix)*tangent).xy;
        vec2 perpendicular=length(projected)>.001?normalize(vec2(-projected.y,projected.x)):vec2(1.,0.);
        vec3 widthDir=right*perpendicular.x+up*perpendicular.y;
        vec3 streak=widthDir*position.x*max(.0024,.79*pixel)-tangent*(.017+.009*seed.z)*position.y;
        float softFocus=1.-smoothstep(.42,2.,depth);
        float radius=max(.005+.013*seed.w*seed.w,.84*pixel)+.009*softFocus;
        vec3 flake=radius*(right*position.x+up*position.y*(.62+.38*abs(flutter)));
        vec3 offset=mix(streak,flake,snow);
        weatherPosition=p+offset;
        vUv=position.xy;
        float edge=max(abs(p.x-anchor.x),abs(p.z-anchor.z))/(.5*extent);
        float fade=(1.-smoothstep(.76,1.,edge))*smoothstep(.24,.93,depth);
        fade*=1.-smoothstep(5.6,7.,abs(p.y-anchor.y));
        vAlpha=fade*mix(.54+.42*seed.w,(.59+.41*abs(flutter))*(1.-.72*softFocus),snow);
        gl_Position=projectionMatrix*viewMatrix*vec4(weatherPosition,1.);
      }`,
    fragmentShader:`
      ${shelterGLSL}
      uniform float skyBrightness,snow;
      varying vec2 vUv; varying float vAlpha; varying vec3 weatherPosition;
      void main(){
        if(vAlpha<=.008 || sheltered(weatherPosition,.025))discard;
        float rainAlpha=(1.-smoothstep(.12,1.,abs(vUv.x)))*(1.-vUv.y*vUv.y)*.45;
        float flakeAlpha=(1.-smoothstep(.38,1.,length(vUv)))*.82;
        float alpha=vAlpha*mix(rainAlpha,flakeAlpha,snow);
        if(alpha<.009)discard;
        vec3 light=mix(vec3(.24,.33,.43),vec3(.75,.83,.89),skyBrightness);
        gl_FragColor=vec4(light,alpha);
        #include <tonemapping_fragment>
        #include <colorspace_fragment>
      }`
  });
  const particles=new THREE.Mesh(geom,material);
  particles.name='Weather outside the cabin';
  particles.visible=false;particles.frustumCulled=false;
  scene.add(particles);
  return {
    pack,
    set(weather,brightness) {
      current=weather;
      uniforms.wetness.value=weather==='rain'?1:0;

      uniforms.skyBrightness.value=brightness;
      uniforms.snow.value=weather==='snow'?1:0;
    },
    update(eye,overview,seconds,bufferHeight) {
      pack.update(current,seconds);uniforms.snowCover.value=pack.coverage;
      particles.visible=!reducedMotion?.matches && (current==='rain'||current==='snow');
      uniforms.rainClock.value=particles.visible&&current==='rain'?seconds%4096:-1;
      if(!particles.visible) return;
      uniforms.time.value=seconds%86400;
      uniforms.pixelHeight.value=Math.max(1,bufferHeight);
      if(overview) uniforms.anchor.value.set(0,5,0);
      else uniforms.anchor.value.copy(eye);
      uniforms.extent.value=overview?40:23;
    },
    get animated(){return particles.visible||(current==='snow'?pack.accumulating:pack.melting);}
  };
}
