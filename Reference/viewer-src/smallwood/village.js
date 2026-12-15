import * as T from 'three';
import { batchStatic } from '../batch.js';

export const size=80;
export const key=(i,j)=>i+j*4096;
export const randomAt=(i,j)=>{
  let seed=Math.imul(i+1923,374761393)^Math.imul(j+5447,668265263);
  return ()=>((seed=(Math.imul(seed,1664525)+1013904223)>>>0)/4294967296);
};

// The batched roof pitches, porch roofs, capstones and roadside rocks all
// share one material. Let snow settle by face exposure, leaving trim, trunks
// and the underside of the eaves clear. Both normals and albedo stay lit.
export function snowOnTops(material,snow){
  if(!snow)return material;
  material.onBeforeCompile=shader=>{
    shader.uniforms.snowDepth={value:snow};
    shader.fragmentShader='uniform float snowDepth;\n'+shader.fragmentShader.replace('#include <normal_fragment_maps>',`
      #include <normal_fragment_maps>
      float upward=dot(normal,viewMatrix[1].xyz);
      if(upward>.52){
        vec2 site=(cameraPosition-vViewPosition*mat3(viewMatrix)).xz;
        float fold=.5+.28*sin(dot(site,vec2(.76,.45))+sin(site.x*.56))
                     +.18*sin(dot(site,vec2(-.82,2.74))+sin(site.y*1.31));
        float hold=smoothstep(.52,.86,upward)*snowDepth;
        float layer=hold*(.77+.2*fold);
        vec3 powder=mix(vec3(.49,.58,.67),vec3(.74,.79,.83),fold);
        diffuseColor.rgb=mix(diffuseColor.rgb,powder,layer);
        #ifdef STANDARD
          roughnessFactor=mix(roughnessFactor,.95,layer);
        #endif
      }
    `);
  };
  return material;
}

// Select only the actual architectural shell. The walking scene has (hidden)
// originals plus batches. Never touch the originals, their geometry or materials.
const exterior=/^(Exterior·wall|Foundation·wall|Roof(?!lining)|Skylight|Downspout|Whitetrim|Garage|Porch·|Rear(covereddeck|deck|patioslider|basementwindow|landing)|Front(Door|Screen|basementwindow|landing|walk|yard)|Entry(door|wall|·)|East·picture|Westkitchen|South·casement|Gutter|Drivewaysteps|Streetnumber|Exteriordetails·(Weathered|Entry|Waterwell|Porchlantern|Stairtread|Drivewaymarkers))/i;
export function cabinShell(model,snow=0){
  const group=new T.Group(),shared=new Set(),roofs=new Map();
  // Clone just the roof finish. Walking materials have their own live weather
  // uniforms and texture ownership, independent of the drive renderer.
  function finish(m){
    if(!snow||!/^Asphalt shingle/i.test(m.name))return m;
    if(!roofs.has(m)){
      const roof=m.clone();
      roof.normalScale?.multiplyScalar(1-.75*snow);
      roofs.set(m,snowOnTops(roof,snow));
    }
    return roofs.get(m);
  }
  group.name='Reindeer Trail · cabin';
  model?.traverse(o=>{
    if(!o.isMesh || o.isSkinnedMesh || o.isInstancedMesh)return;
    let selected=false;
    for(let a=o;a && a!==model;a=a.parent){
      if(exterior.test((a.userData?.name||a.name).replace(/[ _]/g,''))){selected=true;break;}
    }
    if(!selected)return;
    const part=new T.Mesh(o.geometry,Array.isArray(o.material)?o.material.map(finish):finish(o.material));
    part.name=o.name;
    part.matrixAutoUpdate=false;
    part.matrix.copy(o.matrixWorld);
    part.castShadow=part.receiveShadow=true;
    group.add(part);
    shared.add(o.geometry);
  });
  batchStatic(group);
  for(const p of [...group.children])if(!p.visible)p.removeFromParent();
  return {group,dispose(){
    for(const p of group.children)if(!shared.has(p.geometry))p.geometry.dispose();
    for(const roof of roofs.values())roof.dispose();
    group.clear();
  }};
}

const sides=[0x8e7058,0x736151,0x6b775d,0xab9573,0xc0bba5,0x898c78,0x835149,0xd4cebb,0x5c6769,0x375462];
const roofs=[0x514945,0x4d524a,0x53575b,0x704f48,0x3c534a];
const home=[-1.8,-4.65,12.85,8.6,-.09424778];
export function parcels(town,world,hasCabin){
  const grid=new Map(),colliders=[];
  for(const rect of [home,...town.houses]){
    let [x,z,width,depth,yaw]=rect;
    const rng=randomAt(Math.round(x*10),Math.round(z*10));
    if(width<depth){[depth,width]=[width,depth];yaw+=Math.PI*.5;}
    if(rng()<.5)yaw+=Math.PI;
    const c=Math.cos(yaw),s=Math.sin(yaw);
    let high=-Infinity,low=Infinity,clear=true;
    for(let i=-1;i<=1;i++)for(let j=-1;j<=1;j++){
      const u=i*.5*width,v=j*.5*depth;
      const a=x+c*u+s*v,b=z-s*u+c*v;
      const y=world.height(a,b);
      if(world.edge(a,b)<.25)clear=false;
      high=Math.max(high,y);low=Math.min(low,y);
    }
    if(rect!==home&&(!clear||world.inWater(x,z)))continue;
    const shed=width*depth<47,story=!shed&&rng()<.21;
    const wall=rect===home?5.46:shed?2.3:story?5.4:2.92;
    const base=rect===home?.12:high+.12;
    const ridge=base+wall+Math.min(3.6,depth*(.18+rng()*.15));
    // Escape the grade across the entire slope, even under the downhill
    // corners of projecting porches or coarser distant render tiles.
    const bottom=Math.min(base,low)-2.65,height=ridge-bottom;
    colliders.push({x,z,width,depth,y:bottom+height*.5,height,yaw});
    const house={x,z,width,depth,c,s,base,bottom,ridge,wall,shed,story,
      landmark:rect===home&&hasCabin,
      siding:rect===home?0x324857:sides[Math.floor(rng()*sides.length)],
      roof:roofs[Math.floor(rng()*roofs.length)]};
    const radius=Math.hypot(width,depth)*.5+5;
    const cell=key(Math.floor(x/size),Math.floor(z/size));
    for(let i=Math.floor((x-radius)/size);i<=Math.floor((x+radius)/size);i++)
      for(let j=Math.floor((z-radius)/size);j<=Math.floor((z+radius)/size);j++){
        const id=key(i,j);
        if(!grid.has(id))grid.set(id,{build:[],near:[]});
        grid.get(id).near.push(house);
        if(cell===id)grid.get(id).build.push(house);
      }
  }
  return {grid,colliders};
}

// One unindexed batch for all nearby architecture, trunks and roadside props
// in a cell. All source coordinates are local to the footprint.
export function solids(){
  const xyz=[],rgb=[];
  let x=0,z=0,c=1,s=0;
  const col=new T.Color();
  function vertex(p){
    xyz.push(x+c*p[0]+s*p[2],p[1],z-s*p[0]+c*p[2]);
    rgb.push(col.r,col.g,col.b);
  }
  function face(color,a,b,d,e){
    col.set(color);
    vertex(a);vertex(b);vertex(d);
    if(e){vertex(d);vertex(e);vertex(a);}
  }
  function box(color,u,v,y,w,d,h){
    const l=u-w*.5,r=u+w*.5,n=v-d*.5,f=v+d*.5,t=y+h;
    face(color,[l,y,f],[r,y,f],[r,t,f],[l,t,f]);
    face(color,[r,y,n],[l,y,n],[l,t,n],[r,t,n]);
    face(color,[r,y,f],[r,y,n],[r,t,n],[r,t,f]);
    face(color,[l,y,n],[l,y,f],[l,t,f],[l,t,n]);
    face(color,[l,t,f],[r,t,f],[r,t,n],[l,t,n]);
  }
  function house(h,detail){
    if(h.landmark)return;
    const {base,bottom,siding,shed,wall,ridge}=h;
    const w=h.width*.5,d=h.depth*.5,top=base+wall;
    x=h.x;z=h.z;c=h.c;s=h.s;
    box(0x51463d,0,0,bottom,h.width,h.depth,base-bottom);
    box(0x6f6250,0,0,base-.24,h.width+.09,h.depth+.09,.19);
    if(detail){
      for(const a of [-1,1]){
        for(let v=-w+.12;v<w;v+=1.16)box(0x443a32,v,a*d,bottom,.09,.1,base-bottom-.18);
        for(let v=-d+.12;v<d;v+=1.16)box(0x443a32,a*w,v,bottom,.1,.09,base-bottom-.18);
      }
    }
    box(siding,0,0,base,h.width,h.depth,wall);
    const over=w+.32;
    for(const a of [-1,1]){
      const e=a*(d+.41);
      face(siding,[a*w,top,a*d],[a*w,top,-a*d],[a*w,ridge,0]);
      face(h.roof,
        [-a*over,top-.1,e],[a*over,top-.1,e],[a*over,ridge+.1,0],[-a*over,ridge+.1,0]);
      box(0xccc4ad,0,e,top-.23,over*2,.07,.15);
      if(detail)for(const b of [-1,1])box(0xbcb8a8,a*w,b*d,base,.13,.13,wall-.1);
    }
    if(shed)return;
    const trim=0xe2dac7;
    for(const a of [-1,1]){
      for(let y=base+.87;y<top-1.14;y+=2.56){
        for(const b of [-1,1]){
          const u=b*w*.61;
          box(trim,u,a*d,y-.07,1.44,.108,1.39);
          box(0x364549,u,a*d,y,1.28,.12,1.24);
          if(detail){
            box(trim,u,a*d,y+.56,1.31,.142,.06);
            box(trim,u,a*d,y,.055,.142,1.24);
            for(const r of [-1,1])box(0x3b4842,u+r*.88,a*d,y-.06,.24,.1,1.37);
          }
        }
        box(trim,a*w,0,y-.07,.1,1.17,1.31);
        box(0x3d5050,a*w,0,y,.12,1.02,1.17);
      }
    }
    box(0x62493c,w*.54,-.42,top,.61,.54,ridge-top+.7);
    box(0x484945,w*.54,-.42,ridge+.7,.74,.65,.09);
    box(trim,0,d,base,1.28,.23,2.26);
    box(0x543d32,0,d,base,1.09,.24,2.14);
    if(detail){
      box(0x463a31,0,d+.685,bottom,3.46,1.37,base-bottom-.18);
      for(let n=0;n<4;n++)box(0x635244,0,d+1.5+n*.29,bottom,1.78,.32,base-bottom-.17*(n+1));
      box(0x726050,0,d+.72,base-.23,3.6,1.42,.21);
      box(h.roof,0,d+.76,base+2.4,4,1.7,.17);
      for(const r of [-1,1]){
        box(trim,r*1.62,d+1.28,base,.12,.12,2.4);
        box(0x5b5447,r*1.62,d+1.28,bottom,.25,.25,base-bottom);
      }
    }
  }
  function place(a,b,cos=1,sin=0){x=a;z=b;c=cos;s=sin;}
  function mesh(material){
    if(!xyz.length)return;
    const g=new T.BufferGeometry();
    g.setAttribute('position',new T.Float32BufferAttribute(xyz,3));
    g.setAttribute('color',new T.Float32BufferAttribute(rgb,3));
    g.computeVertexNormals();
    const m=new T.Mesh(g,material);
    m.name='Smallwood · architecture and woodland detail';
    m.receiveShadow=true;
    return m;
  }
  return {house,box,place,face,mesh};
}
