// Loaded on the hosted sled run. Shared survey, geometry and physics keep the
// native and compatibility renderers on the same hill.
import * as T from 'three/webgpu';
import {
  bumpMap,cameraPosition,float,fwidth,mix,mx_noise_float,positionLocal,positionWorld,
  reflect,reflector,screenUV,smoothstep,texture,uniform,vec2,vec3
} from 'three/tsl';
import {makeHill} from './lake-terrain.js';
import {plasticSled} from './winter-gear.js';

function snowMaterial(tracks){
  const snow=new T.MeshStandardNodeMaterial({vertexColors:true,roughness:.9});
  const land=vec2(positionLocal.x,positionLocal.z.negate());
  const marks=texture(tracks.texture,land.sub(tracks.uv.xy).mul(tracks.uv.zw));
  const lane=land.x.add(.75).div(1.5).floor();
  const bend=land.x.sub(lane.mul(1.5)).add(land.y.mul(.12).add(lane.mul(2)).sin().mul(.36))
    .add(land.y.mul(.34).add(lane).sin().mul(.19));
  const grooves=smoothstep(.022,fwidth(bend).add(.045),bend.abs().sub(.17).abs()).oneMinus()
    .mul(smoothstep(8,16,land.x.abs()).oneMinus()).mul(smoothstep(57,73,land.y).oneMinus());
  // Ridges catch the winter sun; their frequency fades beyond the sampling footprint.
  const detail=float(1).div(fwidth(land).length().mul(15).add(1));
  const wind=land.x.mul(7.7).add(land.y.mul(1.4)).add(land.y.mul(.8).sin()).sin()
    .mul(land.y.mul(2.6).sin()).mul(detail);
  const lip=marks.g.mul(marks.b.oneMinus());
  const cast=vec3(1).sub(marks.r.mul(vec3(.42,.34,.27))).sub(marks.b.mul(.08))
    .add(lip.mul(vec3(.11,.12,.14))).sub(grooves.mul(.045)).add(wind.mul(.023));
  snow.colorNode=cast;
  snow.normalNode=bumpMap(wind.mul(.0035).add(lip.mul(.009)).sub(marks.r.mul(.022)));
  return snow;
}

function winterSky(scene){
  const direction=positionLocal.normalize();
  const elevation=direction.y.max(0);
  const cloudUV=direction.xz.div(elevation.add(.2)).mul(2.5);
  const wisps=mx_noise_float(cloudUV).mul(.48).add(mx_noise_float(cloudUV.mul(2.1)).mul(.23)).add(.5);
  const clear=mix(vec3(.82,.78,.70),vec3(.22,.38,.57),smoothstep(0,.76,elevation));
  const haze=mix(vec3(.52,.56,.61),vec3(.96,.93,.85),wisps);
  const sun=direction.dot(vec3(-.47,.20,-1).normalize()).max(0);
  const material=new T.MeshBasicNodeMaterial({side:T.BackSide,depthWrite:false,fog:false});
  material.colorNode=mix(clear,haze,smoothstep(.25,.70,wisps).mul(.75))
    .add(vec3(.30,.20,.09).mul(sun.pow(18))).add(vec3(1.7,1.32,.78).mul(smoothstep(.99985,.99997,sun)));
  const sky=new T.Mesh(new T.SphereGeometry(830,32,18),material);sky.renderOrder=-1;scene.add(sky);
}

function winterWater(scene,xs,distances,clock){
  const xmin=xs[0],xmax=xs.at(-1),near=distances[0],far=distances.at(-1);
  const lake=new T.Mesh(new T.PlaneGeometry(xmax-xmin,far-near),new T.MeshBasicNodeMaterial());
  lake.name='Lake Superior water';lake.rotation.x=-Math.PI/2;lake.position.set((xmin+xmax)/2,.03,-(near+far)/2);
  const resolutionScale=matchMedia('(pointer:coarse)').matches ? .22 : .35;
  const reflection=reflector({resolutionScale,bounces:false,samples:0});
  lake.add(reflection.target);
  function ripple(direction,frequency,speed){
    const phase=positionWorld.xz.dot(direction).mul(frequency);
    return phase.add(clock.mul(speed)).sin().mul(smoothstep(.6,3,fwidth(phase)).oneMinus());
  }
  const swell=ripple(vec2(.33,1),.77,.72),cross=ripple(vec2(-.63,.84),1.48,-1.15),cap=ripple(vec2(.86,.48),4.05,1.72);
  const normal=vec3(swell.mul(.036).add(cap.mul(.022)),1,cross.mul(.069).add(swell.mul(.018))).normalize();
  const eye=cameraPosition.sub(positionWorld).normalize();
  const fresnel=float(1).sub(normal.dot(eye).clamp(0,1)).pow(5);
  reflection.uvNode=screenUV.flipX().add(normal.xz.mul(vec2(.045,.092))).clamp(.002,.998);
  const sun=vec3(-.47,.20,-1).normalize();
  const glitter=reflect(sun.negate(),normal).dot(eye).max(0).pow(170);
  lake.material.colorNode=mix(vec3(.018,.075,.105),reflection.rgb.mul(vec3(.77,.90,.97)),fresnel.mul(.34).add(.25))
    .add(vec3(.37,.29,.17).mul(glitter));
  lake.renderOrder=1;scene.add(lake);
}

// Three's WebGPU data-texture updater sends the full 3.5 MiB track atlas.
// The ride normally dirties just a small patch, so upload its bounding box.
function updateTracks(renderer,source,destination,full){
  source.flush();
  const input=source.texture,rows=input.updateRanges;
  const {data,width,height}=input.image;
  const queue=renderer.backend.device.queue,texture=renderer.backend.get(destination).texture;
  if(full){
    // WebGL may have consumed dirty ranges while the native pipelines compiled.
    queue.writeTexture({texture},data,{bytesPerRow:width*4},[width,height,1]);
    input.clearUpdateRanges();return;
  }
  if(!rows.length)return;
  let left=width,right=0,top=height,bottom=0;
  for(const {start,count} of rows){
    const texel=start/4,x=texel%width,y=Math.floor(texel/width);
    left=Math.min(left,x);right=Math.max(right,x+count/4);
    top=Math.min(top,y);bottom=Math.max(bottom,y+1);
  }
  queue.writeTexture(
    {texture,origin:[left,top,0]},
    data,{offset:(top*width+left)*4,bytesPerRow:width*4},[right-left,bottom-top,1]
  );
  input.clearUpdateRanges();
}

export async function createLakeRenderer({tracks,spray,color,signal,onLost}){
  const canvas=document.createElement('canvas');
  canvas.setAttribute('aria-hidden','true');
  canvas.style.cssText='position:absolute;inset:0;width:100%;height:100%;z-index:-1;pointer-events:none';
  const renderer=new T.WebGPURenderer({canvas,alpha:false,antialias:true,powerPreference:'high-performance'});
  let retired=false,device=null;
  function lost(){if(!retired)onLost();}
  function dispose(){
    if(retired)return;
    retired=true;canvas.remove();
    device?.removeEventListener('uncapturederror',lost);
    renderer.dispose().catch(()=>{});
  }
  renderer.onDeviceLost=lost;
  try{
    await renderer.init();
    if(signal.aborted||!renderer.backend.isWebGPUBackend){dispose();return null;}
    device=renderer.backend.device;
    device.addEventListener('uncapturederror',lost);
    renderer.shadowMap.enabled=true;renderer.shadowMap.type=T.PCFShadowMap;
    renderer.toneMapping=T.ACESFilmicToneMapping;
    const {data,width,height}=tracks.texture.image;
    const atlas=new T.DataTexture(data,width,height,T.RGBAFormat);
    atlas.minFilter=atlas.magFilter=T.LinearFilter;atlas.needsUpdate=true;
    renderer.initTexture(atlas);
    const clock=uniform(0),uv=tracks.uv;
    let firstDraw=true;
    const nativeTracks={texture:atlas,uv:uniform(new T.Vector4(uv.x,uv.y,uv.z,uv.w)),flush(){
      updateTracks(renderer,tracks,atlas,firstDraw);firstDraw=false;
    }};
    const scene=makeHill(nativeTracks,{sky:winterSky,snow:snowMaterial,water:(s,x,d)=>winterWater(s,x,d,clock)});
    const sled=plasticSled(color);scene.add(sled);
    // Share the active ride's dynamic buffer without reparenting the WebGL mesh.
    const powder=spray.clone();scene.add(powder);
    const camera=new T.PerspectiveCamera(64,1,.04,1100);
    // Compile ahead while the compatibility scene is already interactive.
    camera.position.set(0,3,2);camera.lookAt(0,1,-20);
    await renderer.compileAsync(scene,camera);
    if(signal.aborted){dispose();return null;}
    firstDraw=true;
    let previousWidth=0,previousHeight=0,previousRatio=0;
    return {canvas,dispose,draw(sourceCamera,sourceSled,now,reduced,width,height,ratio,exposure){
      if(width!==previousWidth||height!==previousHeight||ratio!==previousRatio){
        renderer.setPixelRatio(ratio);renderer.setSize(width,height,false);
        previousWidth=width;previousHeight=height;previousRatio=ratio;
      }
      renderer.toneMappingExposure=exposure;
      camera.aspect=sourceCamera.aspect;camera.fov=sourceCamera.fov;
      camera.position.copy(sourceCamera.position);camera.quaternion.copy(sourceCamera.quaternion);camera.updateProjectionMatrix();
      sled.position.copy(sourceSled.position);sled.quaternion.copy(sourceSled.quaternion);
      sled.children[0].material.color.copy(sourceSled.children[0].material.color);
      powder.visible=spray.visible;
      clock.value=reduced?0:now/1000;
      renderer.render(scene,camera);
    }};
  }catch(error){dispose();throw error;}
}
