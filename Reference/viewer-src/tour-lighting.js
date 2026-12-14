import * as THREE from 'three';
import {installCafeLights} from './cafe-lights.js';
import {installExteriorPracticals} from './exterior-practicals.js';
import {RoomEnvironment} from 'three/addons/environments/RoomEnvironment.js';

import {atmosphere,createSky,validWeather} from './tour-sky.js';
import {installNightSky} from './night-sky.js';
import {installWeather} from './tour-weather.js';
import {seasonalLeafCover} from './seasonal-foliage.js';

// Capture the property's photo-textured roof, timber, tree crowns and ground once.
// Use albedo and a sky fill for the capture, so the probe cannot sample itself.
const reflectingSurfaces=/^(Water well · (?:cobalt enamel cap|weathered cap bolts|black conduit and gasket)|Grill ·|Front sash glass|Front basement window · glazing|Rear basement window · glazing|Fire ring · galvanized|Garden drain · galvanized|Patio stove · galvanized|Rear landing · galvanized|Propane cylinders|Suspension chains|Garden · steel|Path lights · aged pewter)/;
const scenery=/^(Backdrop_|Light.*broadleaf|Daylight broadleaf|Hardwood bark|Oak and maple|Leaf litter|Cool-season|Paved public road|Street gate|Uphill front court|Front motor court|Blue lap siding|Midnight blue siding|Entry wing|Entry ·|Garage ·|Asphalt shingle|Porch ·|Timber$|Deck boards|Rainwater goods|Painted (?:block|fascia)|Weathered (?:fieldstone|timber|railing)|Fire circle|Firewood|Fire pit|Glacial boulder|Adirondack|Roadside masonry|Fine crushed gravel|Rear landing · weathered|Utility apron)/i;

// Shape the existing surveyed woodland into broad light and shade. Nearby
// bark and leaves retain their surface detail. Beyond them, successive stands
// lose internal contrast and take on the color of the air between the trees.
function woodlandPalette(model){
  const uniforms={
    woodDay:{value:0},woodSun:{value:new THREE.Vector3()},woodLight:{value:new THREE.Color()},
    woodRidge:{value:new THREE.Color()},woodSkyline:{value:new THREE.Color()},
    woodSeason:{value:new THREE.Vector3()},woodHaze:{value:0}
  };
  const done=new Set(),leafCover=[];
  model.traverse(obj=>{
    if(!obj.isMesh)return;
    for(const material of Array.isArray(obj.material)?obj.material:[obj.material]){
      if(done.has(material)||!material.isMeshStandardMaterial)continue;
      const canopy=/^(Backdrop_Hardwood cutouts|Daylight broadleaf sprays)/.test(material.name);
      const forestFloor=/^(Backdrop_Woodland floor|Leaf litter and low cover|Cool-season fescue)/.test(material.name);
      if(!canopy && !forestFloor && !/^(Hardwood bark|Oak and maple branchwood)/.test(material.name))continue;
      done.add(material);
      if(canopy)leafCover.push(seasonalLeafCover(material,material.name==='Backdrop_Hardwood cutouts'));
      const previous=material.onBeforeCompile,key=material.customProgramCacheKey();
      material.onBeforeCompile=(shader,renderer)=>{
        previous.call(material,shader,renderer);Object.assign(shader.uniforms,uniforms);
        shader.fragmentShader=shader.fragmentShader.replace('#include <common>',
          '#include <common>\nuniform float woodDay, woodHaze; uniform vec3 woodSun, woodLight, woodRidge, woodSkyline, woodSeason;');
        if(canopy){
          // The pigment varies in world space. Camera turns, time, and wind
          // can change the light without changing which stand is maple-gold.
          shader.vertexShader=shader.vertexShader.replace('#include <common>','#include <common>\nvarying float standTint;')
            .replace('#include <project_vertex>',`#include <project_vertex>
              vec3 woodlandPoint=(modelMatrix*vec4(position,1.)).xyz;
              standTint=.5+.29*sin(dot(woodlandPoint.xz,vec2(.128,.207)))
                            +.21*cos(dot(woodlandPoint,vec3(-.209,.11,.086)));
            `);
          shader.fragmentShader=shader.fragmentShader.replace('#include <common>','#include <common>\nvarying float standTint;')
            .replace('#include <color_fragment>',`#include <color_fragment>
              vec3 paint=sampledDiffuseColor.rgb;
              float leaf=smoothstep(-.025,.025,(paint.g-paint.r)/max(.02,paint.g))*
                         smoothstep(.10,.33,(paint.g-paint.b)/max(.02,paint.g));
              float leafValue=dot(paint,vec3(.21,.72,.07));
              float copper=smoothstep(.43,.83,standTint+.10*(.5-leafValue));
              vec3 honey=mix(vec3(.35,.30,.080),vec3(.74,.42,.068),smoothstep(.04,.29,standTint));
              vec3 fallColor=mix(honey,vec3(.59,.19,.045),copper);
              diffuseColor.rgb=mix(diffuseColor.rgb,fallColor*(.21+1.8*leafValue),leaf*woodSeason.y);
              diffuseColor.rgb=mix(diffuseColor.rgb,vec3(.39,.58,.105)*(.24+1.5*leafValue),leaf*woodSeason.x*.72);
              diffuseColor.rgb=mix(diffuseColor.rgb,vec3(.27,.18,.10)*(.36+leafValue),leaf*woodSeason.z);
            `);
        }
        if(forestFloor){
          // Retain the traced UVs and relief at a visitor's feet. In the
          // middle distance group the photographed litter into larger marks.
          shader.fragmentShader=shader.fragmentShader.replace('#include <color_fragment>',`#include <color_fragment>
            #ifdef USE_MAP
              float broadFloor=woodDay*smoothstep(2.8,10.0,length(vViewPosition));
              vec3 groundWash=diffuse*texture2D(map,vMapUv,2.8).rgb;
              diffuseColor.rgb=mix(diffuseColor.rgb,groundWash,.86*broadFloor);
              diffuseColor.rgb*=mix(vec3(1.),vec3(1.19,.91,.73),woodSeason.y);
              diffuseColor.rgb*=mix(vec3(1.),vec3(.84,.84,.89),woodSeason.z);
            #endif`);
        }
        shader.fragmentShader=shader.fragmentShader
          .replace('#include <opaque_fragment>',`
            float woodsDepth=length(vViewPosition);
            float woodsLuma=dot(outgoingLight,vec3(.2126,.7152,.0722));
            float ink=woodsLuma/(woodsLuma+.11);
            vec3 planes=mix(vec3(.006,.022,.025),vec3(.050,.116,.079),smoothstep(.12,.44,ink));
            planes=mix(planes,woodLight,smoothstep(.52,.86,ink));
            float relief=smoothstep(3.,19.,woodsDepth);
            ${canopy?`
            // The rounded crown normal follows the whole mass. Read a softer
            // level of the leaf atlas for color groupings, keeping its fine
            // alpha silhouette at the normal texture resolution.
            float pigment=dot(texture2D(map,vMapUv,2.4).rgb,vec3(.21,.72,.07));
            float sunPlane=dot(normal,normalize(mat3(viewMatrix)*woodSun))*.5+.5;
            float plate=.45*ink+.33*pigment/(pigment+.10)+.22*sunPlane;
            planes=mix(vec3(.006,.027,.035),vec3(.041,.113,.088),smoothstep(.355,.392,plate));
            planes=mix(planes,woodLight*vec3(.50,.62,.54),smoothstep(.49,.54,plate));
            planes=mix(planes,woodLight,smoothstep(.643,.698,plate));
            vec3 fallShadow=mix(vec3(.035,.031,.016),vec3(.14,.075,.025),smoothstep(.34,.46,plate));
            vec3 fallPlanes=mix(fallShadow,fallColor*.52,smoothstep(.45,.55,plate));
            fallPlanes=mix(fallPlanes,fallColor*(1.+.25*woodLight.r),smoothstep(.61,.73,plate));
            planes=mix(planes,fallPlanes,leaf*woodSeason.y);
            planes=mix(planes,planes*vec3(.94,1.15,.77),leaf*woodSeason.x);
            // In winter the exposed limbs keep their bark value even far away.
            planes=mix(planes,outgoingLight,woodSeason.z*.88);
            planes*=.67+.43*smoothstep(.10,.72,ink);`:''}
            vec3 woods=mix(outgoingLight,planes,${canopy?'.72+.18*relief':'.19+.47*relief'});
            vec3 ridge=mix(woodRidge,vec3(.16,.137,.097),.44*woodSeason.y);
            ${canopy?'ridge=mix(ridge,vec3(.25,.19,.12),.35*woodSeason.y*leaf);':''}
            woods=mix(woods,ridge*(.56+.46*ink),.69*smoothstep(17.,40.,woodsDepth));
            woods=mix(woods,woodSkyline*(.75+.27*ink),.84*smoothstep(46.,96.,woodsDepth));
            // Low sun catches the air in the hollows between stands. Sample
            // the midpoint along the sight line so the haze thins overhead.
            vec3 woodRay=-vViewPosition*mat3(viewMatrix);
            float hollow=1.-smoothstep(1.,9.,cameraPosition.y+.5*woodRay.y);
            float westLight=max(0.,dot(woodRay,woodSun)/max(.001,woodsDepth));
            float glare=westLight*westLight*westLight*westLight;
            vec3 mist=mix(vec3(.22,.29,.35),vec3(.94,.45,.15),glare);
            float mistWeight=woodHaze*hollow*smoothstep(8.,32.,woodsDepth)*(.12+.20*glare);
            woods=mix(woods,mist,mistWeight);
            outgoingLight=mix(outgoingLight,woods,woodDay);
            #include <opaque_fragment>`);
      };
      material.customProgramCacheKey=()=>key+'|woodland-values-'+(canopy?'crown':forestFloor?'floor':'trunk');
      material.needsUpdate=true;
    }
  });
  return (a,season)=>{
    if(season){
      uniforms.woodSeason.value.set(season.spring,season.autumn,season.winter);
      for(const apply of leafCover)apply(season);
    }
    const warmth=a.golden*(1-a.clouds);
    uniforms.woodHaze.value=warmth;
    uniforms.woodSun.value.copy(a.direction);
    uniforms.woodLight.value.set('#b0bd72').lerp(new THREE.Color('#e39b45'),warmth);
    uniforms.woodRidge.value.set('#417a80').lerp(new THREE.Color('#436675'),warmth);
    uniforms.woodSkyline.value.set('#90b1a9').lerp(new THREE.Color('#c4866e'),warmth);
    uniforms.woodDay.value=THREE.MathUtils.smoothstep(a.direction.y,-.11,.11)*(1-.24*a.clouds);
  };
}

function yardReflection(model,renderer,point,season) {
  const proxy=new THREE.Scene(),swatches=new Map(),reflectors=new Set();
  const probeSky=createSky(proxy),air=atmosphere(13.5,'clear');
  // Put no second solar image in the polished grill. Actual direct light supplies the moving glint.
  probeSky.set({...air,direction:new THREE.Vector3(0,-1,0)});
  probeSky.place(point,true);
  const fill=new THREE.HemisphereLight(0xf2f7ff,0xa99a88,1.40);
  const key=new THREE.DirectionalLight(0xffedce,1.30);
  key.position.copy(air.direction);
  proxy.add(fill,key);
  function swatch(source) {
    if(!swatches.has(source)){
      const material=new THREE.MeshLambertMaterial({
        color:source.color,map:source.map,alphaMap:source.alphaMap,
        side:source.side,vertexColors:source.vertexColors,
        alphaTest:Math.max(source.alphaTest||0,source.transparent?.32:0)
      });
      if(season && /^(Backdrop_Hardwood cutouts|Daylight broadleaf sprays)$/.test(source.name)){
        // This low-resolution probe uses unstyled Lambert swatches. Match its
        // broad reflected color to the surrounding canopy before filtering it.
        material.color.multiply(new THREE.Color(
          1+1.65*season.autumn+.13*season.spring,
          1+.09*season.autumn+.24*season.spring,
          1-.38*season.autumn
        ));
      }
      swatches.set(source,material);
    }
    return swatches.get(source);
  }
  model.updateMatrixWorld(true);
  model.traverse(mesh=>{
    if(!mesh.isMesh)return;
    const source=Array.isArray(mesh.material)?mesh.material:[mesh.material];
    for(const mat of source)if(mat.isMeshStandardMaterial && reflectingSurfaces.test(mat.name))reflectors.add(mat);
    if(!source.every(mat=>scenery.test(mat.name)))return;
    // The diagram hides the woodland backdrop. It still surrounds the cabin when walking.
    for(let node=mesh;node && node!==model;node=node.parent)
      if(!node.visible && !/^Backdrop_/i.test(node.name))return;
    const part=new THREE.Mesh(mesh.geometry,Array.isArray(mesh.material)?source.map(swatch):swatch(source[0]));
    part.matrixAutoUpdate=false;
    part.matrix.copy(mesh.matrixWorld);
    proxy.add(part);
  });
  const generator=new THREE.PMREMGenerator(renderer);
  try{
    const target=generator.fromScene(proxy,0,.10,500,{size:256,position:point});
    target.texture.name='Rear deck and woodland reflection';
    return {target,reflectors};
  }finally{
    generator.dispose();
    probeSky.dispose();
    for(const material of swatches.values())material.dispose();
    proxy.clear();
  }
}

// The room environment supplies close indoor reflections, with a separate outdoor probe.
// Bake one shadow field from the feet of the fixed furnishings before static
// batching merges them. Only the two photographed board finishes sample it.
function floorContacts(model){
  const width=1024,height=768,scale=64;
  const field=new Uint8Array(width*height).fill(255);
  const p=new THREE.Vector3();
  function imprint(x,z,rx,rz,opacity){
    const cx=(x+10)*scale,cy=(z+10)*scale;
    rx*=scale;rz*=scale;
    for(let j=Math.max(0,Math.floor(cy-rz));j<Math.min(height,cy+rz);j++){
      for(let i=Math.max(0,Math.floor(cx-rx));i<Math.min(width,cx+rx);i++){
        const falloff=1-((i+.5-cx)/rx)**2-((j+.5-cy)/rz)**2;
        if(falloff>0)field[j*width+i]*=1-opacity*falloff*falloff;
      }
    }
  }
  model.traverse(mesh=>{
    if(!mesh.isMesh)return;
    const name=mesh.parent.name+' '+mesh.name;
    if(!/Dining_\|_(?:aisle|left|right|table)|Bunk_bedside|Front_bedroom_\|_(?:drawer_stand|full_bed)|Main_bedroom_\|_(?:bedside|weathered_plank)|Cabin_\|_(?:Coffee_table|End_table|Sofa|Dark_media)|Kitchen_\|_walnut_island/i.test(name))return;
    if(/Master door/.test(mesh.material.name))return;
    const pos=mesh.geometry.attributes.position,feet=[];
    for(let i=0;i<pos.count;i++){
      p.fromBufferAttribute(pos,i).applyMatrix4(mesh.matrixWorld);
      if(p.y<2.884||p.y>2.908)continue;
      let foot=feet.find(f=>(f.x-p.x)**2+(f.z-p.z)**2<.15**2);
      if(!foot){foot={x:p.x,z:p.z,n:0};feet.push(foot);}
      foot.n++;
      foot.x+=(p.x-foot.x)/foot.n;foot.z+=(p.z-foot.z)/foot.n;
    }
    for(const {x,z} of feet){
      imprint(x,z,.19,.19,.29);
      imprint(x,z,.077,.077,.63);
    }
    // A broad penumbra under the seat or table joins the sharper foot marks.
    // Paired stools and bedside tables share a mesh but have separate shadows.
    while(feet.length){
      const seed=feet.shift();
      feet.sort((a,b)=>(a.x-seed.x)**2+(a.z-seed.z)**2-(b.x-seed.x)**2-(b.z-seed.z)**2);
      const group=[seed,...feet.splice(0,3)];
      const box=new THREE.Box2().setFromPoints(group.map(f=>new THREE.Vector2(f.x,f.z)));
      const center=box.getCenter(new THREE.Vector2()),size=box.getSize(new THREE.Vector2());
      imprint(center.x,center.y,.24+.8*size.x,.24+.8*size.y,.38);
    }
  });
  const map=new THREE.DataTexture(field,width,height,THREE.RedFormat);
  map.magFilter=THREE.LinearFilter;map.minFilter=THREE.LinearMipmapLinearFilter;
  map.generateMipmaps=true;map.needsUpdate=true;
  return map;
}

export function installTourLighting(scene,renderer,model,arrival,walkSpace,reducedMotion) {
  const textureGenerator=new THREE.PMREMGenerator(renderer);
  const studio=new RoomEnvironment();
  const environment=textureGenerator.fromScene(studio,.045);
  studio.dispose();
  textureGenerator.dispose();
  scene.environment=environment.texture;
  scene.environmentIntensity=.34;
  renderer.outputColorSpace=THREE.SRGBColorSpace;
  renderer.toneMapping=THREE.ACESFilmicToneMapping;
  renderer.toneMappingExposure=1.05;
  renderer.shadowMap.enabled=true;
  renderer.shadowMap.type=THREE.PCFShadowMap;
  renderer.shadowMap.autoUpdate=false;
  const cloudDrift={value:new THREE.Vector2()};
  let lastSkyTime=null;
  const sky=createSky(scene,cloudDrift);
  const stars=installNightSky(scene,cloudDrift,reducedMotion);
  const weatherFX=installWeather(scene,model,walkSpace,reducedMotion);
  const setWoodlandPalette=woodlandPalette(model);
  const air=new THREE.FogExp2(0xd9e4e7,.0022);
  const hemisphere=new THREE.HemisphereLight(0xfff6e8,0xb3a28f,.91);
  scene.add(hemisphere);
  const sun=new THREE.DirectionalLight(0xfff0d3,2.19);
  sun.position.set(22,36,-17);sun.target.position.set(0,.8,0);
  sun.castShadow=true;
  Object.assign(sun.shadow.camera,{left:-29,right:29,top:29,bottom:-29,near:3,far:85});
  sun.shadow.camera.updateProjectionMatrix();
  const shadowSize=matchMedia('(pointer: coarse)').matches?2048:Math.min(4096,renderer.capabilities.maxTextureSize);
  sun.shadow.mapSize.set(shadowSize,shadowSize);
  sun.shadow.radius=1.35;
  sun.shadow.normalBias=.023;sun.shadow.bias=-.00017;
  scene.add(sun,sun.target);
  const daylightMaterials=new Map(),lampMaterials=new Map(),pathLenses=new Set();
  const contacts=floorContacts(model);
  const hiddenGeometry=/^(Walk(?:Surface|Block|Spawn)|Canopy|Backdrop)/i;
  model.traverse(obj=>{
    if(!obj.isMesh)return;
    const mats=Array.isArray(obj.material)?obj.material:[obj.material];
    for(const mat of mats) {
      if(mat.name==='Front sash glass · shaded street exposure'){
        // Outward faces show the darker street exposure in the owner photo.
        // Looking out from inside, preserve the original clear pane transmission.
        mat.side=THREE.DoubleSide;
        mat.forceSinglePass=true;
        mat.onBeforeCompile=shader=>{
          shader.fragmentShader=shader.fragmentShader.replace('#include <alphamap_fragment>',
            '#include <alphamap_fragment>\nif (!gl_FrontFacing) diffuseColor.a = 0.085;');
        };
      }
      if(/Backdrop_Hardwood cutouts|Daylight through rooflights|Kitchen fabric/i.test(mat.name))daylightMaterials.set(mat,mat.emissiveIntensity);
      if(/warm milk.glass shades/i.test(mat.name)){
        // Keep the local point light from bleaching the bell-shaped diffusers.
        lampMaterials.set(mat,.52);
        mat.onBeforeCompile=shader=>{
          shader.fragmentShader=shader.fragmentShader.replace('#include <opaque_fragment>',`
            vec3 glassLight=max(outgoingLight-totalEmissiveRadiance,vec3(0.));
            outgoingLight=totalEmissiveRadiance+glassLight/(1.+.85*glassLight);
            #include <opaque_fragment>`);
        };
      }else if(/Warm opal shade|Frosted sconce shade|amber wire filaments|String bulbs/i.test(mat.name))lampMaterials.set(mat,mat.emissiveIntensity);
      if(mat.name==='Path lights · frosted lens'){
        mat.emissive.setHex(0xffda9e);pathLenses.add(mat);
      }
    }
    if(hiddenGeometry.test(obj.name))return;
    const isPane=mats.every(m=>m.transparent || /clear glass|sky glazing|window view/i.test(m.name));
    obj.castShadow=!isPane;
    obj.receiveShadow=true;
  });
  // Fixed light sources in plan feet; heights in metres relative to the finished floor.
  function fromPlan(x,y,h) {
    return new THREE.Vector3(4.65-.3048*(.995562*x+.094108*y),2.88+h,-8.5-.3048*(.094108*x-.995562*y));
  }
  const zones=[
    [10,26,2.25,0xffedd5,12,5.2],[4,16,3.12,0xffdfba,4,2.6],
    [25.3,25.2,1.69,0xfff0dc,8,4.5],
    [33.53,18.40,1.75,0xffe4bc,3.5,4.3],[33.53,21.70,1.75,0xffe4bc,3.5,4.3],
    [36.5,7.9,1.91,0xffe2ba,9,3.8],[5,7,1.89,0xffedcf,10,3.5],
    [16,7,1.92,0xffe7c8,10,3.5],[26.25,5.65,2.02,0xffedda,6,2.7],
    [30,2.8,1.96,0xffe2b8,8,3],[30,32,2.0,0xffd5a2,6,3.4]
  ].map(([x,y,z,color,power,range])=>({p:fromPlan(x,y,z),color,power,range}));
  // Preserve the late-afternoon bounce on the lower approach.
  const middleStep=model.getObjectByName('WalkSurface_RetainerTread04');
  const stepBounce={p:new THREE.Box3().setFromObject(middleStep).getCenter(new THREE.Vector3())
    .add(new THREE.Vector3(1.1,1.25,.65)),color:0xffc88e,power:0,range:3.7,approach:true};
  zones.push(stepBounce);
  const setExteriorLamps=installExteriorPracticals(model,fromPlan,weatherFX.pack.material);
  // A practical light follows its modeled diffuser if the basement layout changes.
  model.traverse(fixture=>{
    if(!fixture.name.startsWith('BasementLamp_') || fixture.parent?.name.startsWith('BasementLamp_'))return;
    const p=new THREE.Box3().setFromObject(fixture).getCenter(new THREE.Vector3());
    const threshold=fixture.name==='BasementLamp_Areaway';
    if(threshold)p.add(new THREE.Vector3(-.016,0,.17)); // Put the bulb's pool in front of its wall mount.
    p.y-=.10;
    const bathroom=fixture.name==='BasementLamp_Bathroom';
    zones.push({p,color:threshold?0xffdfb7:0xfff1df,power:threshold?2.8:bathroom?5:11,
      range:threshold||bathroom?3.3:5.4,basement:true,threshold});
  });
  const cafeLights=installCafeLights(scene,model,fromPlan,reducedMotion);
  let cafeLightsMoving=false;
  const lamps=Array.from({length:3},()=>{const l=new THREE.PointLight(0xffffff,0,4,2);scene.add(l);return l;});
  let zoneKey=null,stateKey='',lampGain=1,daylight=1,lowSun=0;
  let {hour,weather,sunDirection,season}=arrival;
  let yard=null,outdoor=false,roomGain=.34,skyGain=.62,metalGain=1;
  const reflectedSky={value:new THREE.Color(1,1,1)};
  function applyEnvironment(){
    scene.environment=outdoor && yard?yard.target.texture:environment.texture;
    scene.environmentIntensity=outdoor && yard?skyGain:roomGain;
  }
  function captureExterior(){
    if(yard)return;
    // The varnish pass replaces these materials, so extend the finished shader.
    const floors=new Set();
    model.traverse(o=>{
      if(o.isMesh&&/^(Floor · photograph of clear-finished|Living · gray boards)/.test(o.material.name))floors.add(o.material);
    });
    for(const m of floors){
      const previous=m.onBeforeCompile,key=m.customProgramCacheKey();
      m.onBeforeCompile=(shader,r)=>{
        previous.call(m,shader,r);
        shader.uniforms.floorContacts={value:contacts};
        shader.fragmentShader='uniform sampler2D floorContacts;\n'+shader.fragmentShader.replace('#include <opaque_fragment>',`
          vec3 boardPoint=cameraPosition-vViewPosition*mat3(viewMatrix);
          outgoingLight*=texture2D(floorContacts,(boardPoint.xz+10.)/vec2(16.,12.)).r;
          #include <opaque_fragment>`);
      };
      m.customProgramCacheKey=()=>key+'|floor-contacts';
      m.needsUpdate=true;
    }
    yard=yardReflection(model,renderer,fromPlan(34.9,39.2,.70),season);
    for(const m of yard.reflectors){
      m.envMap=yard.target.texture;
      m.envMapIntensity=metalGain;
      const previous=m.onBeforeCompile,cacheKey=m.customProgramCacheKey();
      m.onBeforeCompile=(shader,r)=>{
        previous.call(m,shader,r);
        shader.uniforms.cabinReflectedSky=reflectedSky;
        const ibl=THREE.ShaderChunk.envmap_physical_pars_fragment
          .replaceAll('envMapColor.rgb * envMapIntensity','envMapColor.rgb * cabinReflectedSky * envMapIntensity');
        shader.fragmentShader=shader.fragmentShader.replace('#include <envmap_physical_pars_fragment>',
          'uniform vec3 cabinReflectedSky;\n'+ibl);
      };
      m.customProgramCacheKey=()=>cacheKey+'|local-yard-reflection';
      m.needsUpdate=true;
    }
    applyEnvironment();
    renderer.shadowMap.needsUpdate=true;
  }
  function setConditions(conditions={}) {
    if(Number.isFinite(conditions.hour))hour=(conditions.hour%24+24)%24;
    if(validWeather(conditions.weather))weather=conditions.weather;
    if('sunDirection' in conditions)sunDirection=conditions.sunDirection;
    if(conditions.season)season=conditions.season;
    const a=atmosphere(hour,weather,sunDirection);
    setWoodlandPalette(a,season);
    sky.set(a);stars.set(hour,a,sunDirection?Date.now():null);
    lowSun=a.golden*(1-a.clouds);
    air.color.copy(a.horizon).lerp(a.cloudTint,.28);
    air.density=a.fog+.0026*lowSun;
    renderer.toneMappingExposure=1.05+.16*lowSun;
    const availableLight=a.day*a.light;
    // Add a cool, low-level fill to surfaces after dusk. Keeping exposure and
    // the sky shader independent preserves the contrast of the stars.
    const nightFill=1-a.day;
    daylight=a.direction.y>0?availableLight:0;
    const pathNight=1-THREE.MathUtils.smoothstep(a.day,.06,.42);
    stepBounce.power=4.8*lowSun*daylight;
    setExteriorLamps(pathNight);
    for(const m of pathLenses)m.emissiveIntensity=1.8*pathNight;
    roomGain=.105+.36*availableLight;
    skyGain=.065+.070*nightFill+.78*availableLight+.13*a.blueHour*(1-a.clouds);
    metalGain=.075+1.24*availableLight+.16*a.blueHour*(1-a.clouds);
    reflectedSky.value.setRGB(1,1,1).lerp(new THREE.Color('#ffccb3'),a.golden*(1-.70*a.clouds)*.78)
      .lerp(new THREE.Color('#aabdff'),Math.max(a.blueHour,.72*(1-a.day)));
    if(yard)for(const m of yard.reflectors)m.envMapIntensity=metalGain;
    applyEnvironment();
    hemisphere.color.copy(a.skyTint);
    hemisphere.groundColor.copy(a.groundTint);
    hemisphere.intensity=.19+.24*nightFill+a.day*(.83+.28*a.clouds-.13*lowSun)+.22*a.blueHour*(1-.66*a.clouds);
    const lunar=a.direction.y<0;
    const lightDirection=a.direction.clone().multiplyScalar(lunar?-1:1);
    lightDirection.y=Math.max(lightDirection.y,.07);
    sun.position.copy(lightDirection.normalize().multiplyScalar(44)).add(sun.target.position);
    sun.color.copy(lunar?new THREE.Color(0xadc8f4):a.sunTint);
    sun.intensity=lunar
      ? .44*nightFill*(1-.76*a.clouds)
      : (2.60+1.28*lowSun)*a.day*(1-.91*a.clouds)*THREE.MathUtils.smoothstep(a.direction.y,-.06,.16);
    for(const [m,base] of daylightMaterials)m.emissiveIntensity=base*(.04+.96*availableLight);
    for(const [m,base] of lampMaterials)m.emissiveIntensity=base*(1+1.65*(1-availableLight));
    cafeLights.set(availableLight,weather,pathNight);
    lampGain=1+.55*(1-availableLight);
    weatherFX.set(weather,.08+.92*availableLight);
    zoneKey=null;
    renderer.shadowMap.needsUpdate=true;
  }
  setConditions();
  return {
    sun,setConditions,captureExterior,snowpack:weatherFX.pack,
    get daylight(){return daylight;},
    get goldenHour(){return lowSun;},
    get animated(){return weatherFX.animated || stars.animated || cafeLightsMoving;},
    update(eye,mode,seconds=performance.now()/1000,camera,outdoors=false,floor=''){
      const walking=mode!=='property';
      if((walking && outdoors)!==outdoor){outdoor=walking && outdoors;applyEnvironment();}
      // The sky and the star mask share a wind offset. Advance only on
      // rendered frames, and never jump ahead after a paused tab or menu.
      if(walking && !reducedMotion?.matches && lastSkyTime!==null){
        const dt=THREE.MathUtils.clamp(seconds-lastSkyTime,0,.25);
        const travel=dt*(weather==='rain'?.048:weather==='clear'?.014:.028);
        cloudDrift.value.x+=travel;
        cloudDrift.value.y+=.33*travel;
      }
      lastSkyTime=seconds;
      sky.place(eye,walking);
      cafeLightsMoving=cafeLights.update(walking,renderer.domElement.height,camera,seconds,outdoors);
      if(camera)stars.update(camera,mode,seconds,renderer.getPixelRatio(),outdoors);
      // In the cutaway the eye orbits high above the landscape. Keep plan details legible.
      scene.fog=walking?air:null;
      weatherFX.update(eye,!walking,seconds,renderer.domElement.height);
      const k=mode+'|'+(model.userData.lightRevision||0);
      if(k!==stateKey){renderer.shadowMap.needsUpdate=true;stateKey=k;}
      const downstairs=/^WalkSurface_Basement/.test(floor);
      const nearest=walking?zones.map((z,i)=>[i,z.p.distanceToSquared(eye)]).filter(([i,d])=>{
        const z=zones[i];
        return d<58 && z.power>.01 && (!z.approach || outdoors) &&
          (Boolean(z.basement)===downstairs || (z.threshold && outdoors));
      })
        .sort((a,b)=>a[1]-b[1]).slice(0,3).map(pair=>pair[0]):[];
      const key=nearest.join('/');
      if(key!==zoneKey) {
        zoneKey=key;
        lamps.forEach((l,i)=>{
          const z=zones[nearest[i]];
          l.intensity=z?z.power*(z.approach?1:lampGain):0;
          if(z){l.position.copy(z.p);l.color.set(z.color);l.distance=z.range;}
        });
      }
    }
  };
}
