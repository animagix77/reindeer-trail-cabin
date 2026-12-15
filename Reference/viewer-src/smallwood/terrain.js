import * as T from 'three';

// The rendered asphalt, wheel surface, water checks and collision tiles all
// come from the same continuous road survey. There are no stacked road strips.
export function landscape({asphalt,duff,turf},season,snow,weather){
  const ground=new T.MeshLambertMaterial();
  const lake=new T.MeshPhongMaterial({side:T.DoubleSide,shininess:86,specular:0xbac6c6});
  const time={value:0};
  const wet= /rain|storm|drizzle/i.test(weather)?1:0;
  ground.onBeforeCompile=s=>{
    Object.assign(s.uniforms,{
      asphaltMap:{value:asphalt},duffMap:{value:duff},grassMap:{value:turf},
      groundSeason:{value:new T.Vector4(season.autumn,season.winter,snow,wet)}
    });
    const shared='varying vec3 road; varying vec2 loc;\n';
    s.vertexShader=shared+'attribute vec3 corridor;\n'+s.vertexShader.replace('#include <begin_vertex>',
      '#include <begin_vertex>\n loc=position.xz; road=corridor;');
    s.fragmentShader=shared+`
      uniform sampler2D asphaltMap,duffMap,grassMap;
      uniform vec4 groundSeason;
    `+s.fragmentShader.replace('#include <normal_fragment_maps>',`
      #include <normal_fragment_maps>
      vec3 grit=texture2D(asphaltMap,loc*.22).rgb;
      vec3 leaves=texture2D(duffMap,loc*.185).rgb;
      vec3 grass=texture2D(grassMap,loc*.14).rgb;
      float grain=texture2D(asphaltMap,loc*1.58).g-.091;
      float variation=texture2D(duffMap,mat2(.024,-.016,.016,.024)*loc).g*6.8;
      float edge=road.x+(grit.g-.09)*1.65+grain;
      float w=max(.025,fwidth(edge)*.43);
      float roadMask=1.-smoothstep(-w,.075+w,edge);
      vec3 fine=texture2D(grassMap,mat2(.34,.21,-.21,.34)*loc).rgb;
      float tuft=clamp((fine.g-.135)*9.+.49,0.,1.);
      float moss=smoothstep(.68,1.21,variation+tuft*.34+grain*1.4);
      vec3 litter=leaves*vec3(.83,.78,.72)*(.76+.54*tuft);
      vec3 green=mix(grass*vec3(.58,.94,.79),fine*vec3(.68,1.04,.73),.47);
      vec3 land=mix(litter,green,moss);
      float fall=groundSeason.x*.66+groundSeason.y*.54;
      vec3 dormant=mix(leaves*vec3(1.25,.85,.83),grass*vec3(.86,.96,.78),moss*.65);
      land=mix(land,dormant,fall);
      vec3 shoulder=mix(leaves*1.27,grit*1.4,.54)+grain*.44;
      land=mix(shoulder,land,smoothstep(.07,.75+variation*.42,edge+grain*2.));
      float center=abs(road.z);
      float tracks=1.-smoothstep(.06,.38,abs(abs(center-1.46)-.81));
      float wear=smoothstep(-.74,.06,edge);
      vec3 tar=mix(grit*(.81+variation*.22-tracks*.12)+grain*.21,shoulder,wear*.52);
      float fade=1.-smoothstep(.09,.61,fwidth(road.z));
      float yellow=(1.-smoothstep(.045,.068+w,abs(center-.105)))*fade;
      float white=(1.-smoothstep(.053,.076+w,abs(edge+.41)))*fade;
      float arterial=smoothstep(3.54,3.72,road.y);
      tar=mix(tar,vec3(.72,.48,.082),arterial*yellow*clamp(.68+grain*3.,0.,1.));
      tar=mix(tar,vec3(.63,.64,.60),arterial*white*clamp(.66+grain*3.,0.,1.));
      vec3 soil=mix(land,tar,roadMask);
      soil*=1.-groundSeason.w*(.12+roadMask*.24);
      // Dappled canopy occlusion and leaf litter. Irrationally rotated
      // scales keep the clearings independent of both tile edges and roads.
      float veil=texture2D(duffMap,mat2(.066,.045,-.045,.066)*loc).g;
      float shade=smoothstep(.073,.179,veil*.67+fine.g*.26+grain*.54);
      if(groundSeason.z>0.){
        // All deposits stay in survey coordinates, independent of the camera,
        // tile resolution and precipitation rate. Break up the blanket with
        // long wind-combed patches and exposed litter on steep banks.
        float snowAmount=groundSeason.z;
        float wind=texture2D(duffMap,mat2(.012,-.006,.043,.077)*loc).g;
        float drift=clamp((wind-.116)*7.+(variation-.79)*.72+(veil-.116)*3.,-.32,.32);
        float speck=clamp((grit.g-.087)*3.6+grain*2.,-.16,.16);
        float slope=smoothstep(.52,.95,dot(normal,viewMatrix[1].xyz));
        float depth=snowAmount+(drift+speck)*.86-(1.-slope)*.46;
        float settled=smoothstep(-.08,.77,depth)*min(1.,snowAmount*3.)*(.75+.25*snowAmount);

        // Packed lanes follow the surveyed road width. Feather the ruts at
        // junctions, in the distance and across the unmarked motor court.
        float lane=clamp(road.y*.5,1.18,1.88);
        float tread=abs(abs(center-lane+drift*.38)-.81);
        float rut=(1.-smoothstep(.07,.34,tread+speck*.23))*fade*smoothstep(1.,2.,road.y);
        float plow=edge+drift*.79+speck*.42;
        float berm=1.-smoothstep(.04,.66,abs(plow-.24));
        float slush=smoothstep(-.77,.24,plow);
        float swept=clamp(.50+drift*.74+speck-.30*rut-.09*arterial,.085,.79);
        float street=snowAmount*mix(swept,.96,slush);
        float blanket=mix(settled,street,roadMask);
        vec3 powder=mix(vec3(.39,.48,.60),vec3(.76,.82,.89),
          clamp(.57+drift+speck*.5+berm*.29,0.,1.));
        // Dirty meltwater in the troughs, cooler snow on the shaded lip.
        powder=mix(powder,vec3(.30,.35,.40),roadMask*(.32+.45*rut)*(1.-slush));
        soil=mix(soil*(1.-snowAmount*roadMask*(.14+.13*rut)),powder,blanket);

        // Surface relief only. Convert screen-space height derivatives to a
        // bounded world-space slope, leaving the wheel contact mesh untouched.
        float relief=snowAmount*(.085*berm-.021*rut*roadMask+.032*drift+.007*speck);
        vec2 dx=dFdx(loc),dy=dFdy(loc);
        float det=dx.x*dy.y-dx.y*dy.x;
        vec2 grad=(dFdx(relief)*vec2(dy.y,-dy.x)+dFdy(relief)*vec2(-dx.y,dx.x))
          *sign(det)/max(abs(det),1.e-8);
        grad=clamp(grad,vec2(-.26),vec2(.26))*(1.-smoothstep(.06,.35,max(length(dx),length(dy))));
        normal=normalize(normal-mat3(viewMatrix)*vec3(grad.x,0.,grad.y));
      }
      float cover=mix(.64,1.08,shade);
      soil*=mix(cover,1.,roadMask*.53+groundSeason.y*.22);
      diffuseColor.rgb*=max(soil,vec3(.017));
    `);
  };
  lake.onBeforeCompile=s=>{
    s.uniforms.lakeTime=time;
    const shared='varying vec3 shorePos;\n';
    s.vertexShader=shared+s.vertexShader.replace('#include <begin_vertex>',
      '#include <begin_vertex>\n shorePos=position;');
    s.fragmentShader=shared+'uniform float lakeTime;\n'+s.fragmentShader.replace('#include <color_fragment>',`
      #include <color_fragment>
      vec3 viewDir=normalize(cameraPosition-shorePos);
      float ripple=sin(shorePos.z*5.3+sin(shorePos.x*3.1+lakeTime)+lakeTime*1.6)*.4
        +sin(shorePos.x*2.6+shorePos.z*12.7-lakeTime*2.1)*.2;
      float rim=pow(1.-clamp(abs(viewDir.y)+ripple*.056,0.,1.),4.);
      diffuseColor.rgb=mix(vec3(.018,.086,.091),vec3(.17,.29,.32),rim)+ripple*.016;
    `).replace('#include <normal_fragment_maps>',`
      #include <normal_fragment_maps>
      normal=normalize(normal+vec3(ripple*.055,ripple*.041,0.));
    `);
  };
  return {ground,lake,time};
}

export function waterMesh(l,material){
  const points=l.points.map(([x,z])=>new T.Vector2(x,z));
  const faces=T.ShapeUtils.triangulateShape(points,[]);
  const geo=new T.BufferGeometry();
  const xyz=points.flatMap(p=>[p.x,l.y,p.y]);
  const index=faces.flatMap(([a,b,c])=>[c,b,a]);
  // The surveyed contour intersects the near-field bank at water level.
  // A short submerged return seals any remaining subpixel gaps where a
  // distant, coarser triangle cuts across the bank. Keep its normals separate.
  const count=points.length;
  for(let i=0;i<count;i++){
    const p=points[i],a=count+i*2,b=count+((i+1)%count)*2;
    xyz.push(p.x,l.y,p.y,p.x,l.y-.35,p.y);
    index.push(a,b,a+1,a+1,b,b+1);
  }
  geo.setAttribute('position',new T.Float32BufferAttribute(xyz,3));
  geo.setIndex(index);
  geo.computeVertexNormals();
  const mesh=new T.Mesh(geo,material);
  mesh.name=l.name || 'Pond';
  return mesh;
}

// Keep a one-metre perimeter on all tiles. Split only the triangles at the
// outer edge of coarse cells. Matching vertices remove both T-junction cracks
// and the dark vertical skirts that used to change the normals at a tile edge.
const layouts=new Map();
function layout(size,step){
  const key=size+':'+step;
  if(layouts.has(key))return layouts.get(key);
  const n=size/step+1,indices=[],border=[];
  // Each side runs in the face winding direction. A coarse boundary segment
  // fans out to the same samples as its fine neighbour.
  let count=n*n;
  function side(start,stride,x,z,dx,dz){
    const ids=[];
    for(let k=0;k<=size;k++){
      const i=k%step?count++:start+k/step*stride;
      ids.push(i);
    }
    // Store in increasing coordinate order to share with the opposing tile.
    border.push({x:Math.min(x,x+size*dx),z:Math.min(z,z+size*dz),horizontal:dx!==0,
      ids:dx+dz>0?ids:ids.slice().reverse()});
    return ids;
  }
  const left=side(0,n,0,0,0,1),bottom=side(n*n-n,1,0,size,1,0);
  const right=side(n*n-1,-n,size,size,0,-1),top=side(n-1,-1,size,0,-1,0);
  function split(ids,k,opposite){
    for(let j=k;j<k+step;j++)indices.push(ids[j],ids[j+1],opposite);
  }
  for(let z=0;z<n-1;z++)for(let x=0;x<n-1;x++){
    const a=x+z*n,b=a+n,c=a+1,d=b+1;
    // At two corners, flip the coarse diagonal so each triangle has just
    // one boundary edge. Near tiles always use the exact Rapier diagonal.
    if(step>1&&x===0&&z===0){
      split(left,0,d);split(top,size-step,d);
    }else if(step>1&&x===n-2&&z===n-2){
      split(bottom,size-step,a);split(right,0,a);
    }else{
      if(x===0)split(left,z*step,c);
      else if(z===0)split(top,size-(x+1)*step,b);
      else indices.push(a,b,c);
      if(x===n-2)split(right,size-(z+1)*step,b);
      else if(z===n-2)split(bottom,x*step,c);
      else indices.push(c,b,d);
    }
  }
  const data={n,count,indices:new Uint16Array(indices),border};
  layouts.set(key,data);
  return data;
}

// Adjacent tiles evaluate the same strip. Cache only a moving neighbourhood,
// and use the strip's own samples for the along-edge derivative.
const stripCache=new WeakMap();
function strip(world,x,z,horizontal,size){
  let cache=stripCache.get(world);
  if(!cache){cache=new Map();stripCache.set(world,cache);}
  const key=x+','+z+','+horizontal+','+size;
  const hit=cache.get(key);
  if(hit)return hit;
  const data=new Float32Array((size+1)*7);
  const dx=horizontal?1:0,dz=1-dx;
  for(let k=0,j=0;k<=size;k++,j+=7){
    const p=world.point(x+k*dx,z+k*dz);
    data[j]=p.y;data[j+1]=p.edge;data[j+2]=p.width;data[j+3]=p.across;
  }
  for(let k=0,j=0;k<=size;k++,j+=7){
    const a=x+k*dx,b=z+k*dz;
    const along=(k?data[j-7]:Math.fround(world.height(a-dx,b-dz)))-
      (k<size?data[j+7]:Math.fround(world.height(a+dx,b+dz)));
    const across=Math.fround(world.height(a-dz,b-dx))-Math.fround(world.height(a+dz,b+dx));
    const inv=1/Math.sqrt(along*along+across*across+4);
    data[j+4]=(horizontal?along:across)*inv;
    data[j+5]=2*inv;
    data[j+6]=(horizontal?across:along)*inv;
  }
  if(cache.size>=256)cache.delete(cache.keys().next().value);
  cache.set(key,data);
  return data;
}

export function groundMesh(world,material,x0,z0,size,step){
  const {n,count,indices,border}=layout(size,step);
  const xyz=new Float32Array(count*3),mark=new Float32Array(count*3),norm=new Float32Array(count*3);
  function sample(i,x,z){
    const p=world.point(x,z),j=3*i;
    xyz[j]=x;xyz[j+1]=p.y;xyz[j+2]=z;
    mark[j]=p.edge;mark[j+1]=p.width;mark[j+2]=p.across;
  }
  function normal(j,x,y,z){
    const inv=1/Math.sqrt(x*x+y*y+z*z);
    norm[j]=x*inv;norm[j+1]=y*inv;norm[j+2]=z*inv;
  }
  for(let v=1;v<n-1;v++)for(let u=1;u<n-1;u++)sample(u+n*v,x0+u*step,z0+v*step);
  for(const p of border){
    const x=x0+p.x,z=z0+p.z;
    const data=strip(world,x,z,p.horizontal,size);
    for(let k=0,j=0;k<=size;k++,j+=7){
      const i=p.ids[k]*3;
      xyz[i]=p.horizontal?x+k:x;xyz[i+1]=data[j];xyz[i+2]=p.horizontal?z:z+k;
      mark[i]=data[j+1];mark[i+1]=data[j+2];mark[i+2]=data[j+3];
      norm[i]=data[j+4];norm[i+1]=data[j+5];norm[i+2]=data[j+6];
    }
  }
  // Central differences agree across tile boundaries at every level.
  for(let v=1;v<n-1;v++)for(let u=1;u<n-1;u++){
    const j=(u+n*v)*3+1;
    normal(j-1,xyz[j-3]-xyz[j+3],2*step,xyz[j-3*n]-xyz[j+3*n]);
  }
  const geo=new T.BufferGeometry();
  geo.setAttribute('position',new T.BufferAttribute(xyz,3));
  geo.setAttribute('normal',new T.BufferAttribute(norm,3));
  geo.setAttribute('corridor',new T.BufferAttribute(mark,3));
  geo.setIndex(new T.BufferAttribute(indices,1));
  const mesh=new T.Mesh(geo,material);
  mesh.name='Smallwood grade '+step+' m';mesh.receiveShadow=true;
  return mesh;
}

// Continuous land below and beyond the streamed tiles, including across the
// broadest stretch of lake. Also masks a visible edge during map jumps.
export function distantLand(world,snow=0){
  const g=new T.PlaneGeometry(1440,1440,90,90);
  g.rotateX(-Math.PI/2);
  const color=new T.Color(0x665f49).lerp(new T.Color(0xb5c4cd),snow);
  const mesh=new T.Mesh(g,new T.MeshLambertMaterial({color}));
  mesh.name='Smallwood · distant terrain';
  mesh.renderOrder=2;
  const pos=g.getAttribute('position');
  mesh.frustumCulled=false;
  let east,north;
  function move(x,z){
    const u=Math.round(x/160)*160,v=Math.round(z/160)*160;
    if(east===u&&north===v)return;
    east=u;north=v;
    mesh.position.set(u,-7.5,v);
    for(let k=0;k<pos.count;k++)pos.setY(k,world.elevation(u+pos.getX(k),v+pos.getZ(k)));
    pos.needsUpdate=true;
  }
  return {mesh,move};
}
