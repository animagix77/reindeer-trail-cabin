import {Box3} from 'three';

// prepareLC100 merges rigid panels in Body coordinates, in metres. Keep the
// powder in that frame so the pattern rides with the truck over bumps.
const surface='varying vec4 truckSurface;\n';
const powder=`
  uniform float truckSnow;
  uniform bool truckRack;
  float snowHash(vec2 cell){
    vec3 q=fract(cell.xyx*vec3(.1031,.1030,.0973));
    q+=dot(q,q.yzx+33.33);
    return fract((q.x+q.y)*q.z);
  }
  float snowNoise(vec2 p){
    vec2 i=floor(p),f=fract(p);
    f=f*f*(3.-2.*f);
    return mix(mix(snowHash(i),snowHash(i+vec2(1.,0.)),f.x),
               mix(snowHash(i+vec2(0.,1.)),snowHash(i+1.),f.x),f.y);
  }
  float settledSnow(){
    vec3 p=truckSurface.xyz;
    float pixel=length(fwidth(p.xz));
    float up=smoothstep(.70,.96,truckSurface.w);
    float roof=truckRack ? smoothstep(2.03,2.08,p.y) : smoothstep(1.92,1.975,p.y);
    float hood=truckRack ? 0. : smoothstep(1.18,1.25,p.y)*(1.-smoothstep(-1.04,-.94,p.z));
    if(up*(roof+hood)<=0.)return 0.;

    // Long, wind-combed drifts with softer exposed edges. Filter out the
    // finest grains as the chase camera pulls back.
    vec2 uv=p.xz*vec2(3.7,2.2);
    float drift=snowNoise(uv+4.2);
    float fleck=snowNoise(mat2(4.,3.,-3.,4.)*uv);
    float grain=(snowNoise(p.xz*63.)-.5)*(1.-smoothstep(.005,.023,pixel));
    float depth=.58*drift+.42*fleck+.2*grain;
    // Engine warmth thins the centre of the bonnet. A little more catches
    // on the shoulders, just short of the windscreen.
    float warmth=1.-smoothstep(.23,.76,abs(p.x));
    float hold=truckRack ? .73 : roof*(1.-.32*smoothstep(.56,.76,abs(p.x)))+
               hood*(.72-.35*warmth)*smoothstep(-2.15,-1.92,p.z);
    float powderBlend=smoothstep(.26,.68,depth+.38*(hold*truckSnow-1.));
    return up*(roof+hood)*truckSnow*hold*(.16+.82*powderBlend);
  }
`;

export function dressTruckForSnow(truck,snow){
  if(!Number.isFinite(snow)||snow<=0)return;
  const body=truck.getObjectByName('Body');
  body?.traverseVisible(mesh=>{
    if(!mesh.isMesh||mesh.name!=='LC100 fixed '+mesh.material.name)return;
    const rack=mesh.material.name==='V5 / textured black trim';
    if(!rack&&mesh.material.name!=='V5 / graphite metallic paint')return;
    // The door trim shares the rack material but is a separate batch.
    if(rack&&new Box3().setFromBufferAttribute(mesh.geometry.attributes.position).max.y<2.03)return;
    const material=mesh.material=mesh.material.clone();
    material.customProgramCacheKey=()=>'lc100-settled-snow';
    material.onBeforeCompile=s=>{
      s.uniforms.truckSnow={value:Math.min(1,snow)};
      s.uniforms.truckRack={value:rack};
      s.vertexShader=surface+s.vertexShader.replace('#include <begin_vertex>',`
        #include <begin_vertex>
        truckSurface=vec4(position,normal.y);
      `);
      s.fragmentShader=surface+powder+s.fragmentShader.replace('#include <lights_physical_fragment>',`
        float dusting=settledSnow();
        diffuseColor.rgb=mix(diffuseColor.rgb,vec3(.76,.82,.89),dusting);
        roughnessFactor=mix(roughnessFactor,.94,dusting);
        metalnessFactor*=1.-dusting;
        #include <lights_physical_fragment>
        #ifdef USE_CLEARCOAT
          material.clearcoat*=1.-dusting;
        #endif
      `);
    };
  });
}
