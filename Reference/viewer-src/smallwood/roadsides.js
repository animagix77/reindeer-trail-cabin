import * as T from 'three';
import {key,size} from './village.js';

// Rasterize the 911 street names once. Orientation follows the appropriate arm
// of each junction, with separately wound front and back faces for legibility.
function blades(names){
  const cols=6,rows=Math.ceil(names.size/cols);
  const material=new T.MeshLambertMaterial({color:0xffffff});
  if(typeof document!=='undefined'){
    const sheet=document.createElement('canvas'),ctx=sheet.getContext('2d');
    sheet.width=cols*320;sheet.height=rows*56;
    ctx.textAlign='center';ctx.textBaseline='middle';ctx.font='bold 34px Arial,sans-serif';
    for(const [name,n] of names){
      const x=(n%cols)*320,y=Math.floor(n/cols)*56;
      ctx.fillStyle='#0f5542';ctx.fillRect(x,y,320,56);
      ctx.lineWidth=2;ctx.strokeStyle='#e2eecd';ctx.strokeRect(x+5,y+5,310,46);
      ctx.fillStyle='#f5f3e4';ctx.fillText(name,x+160,y+29,284);
    }
    material.map=new T.CanvasTexture(sheet);
    material.map.colorSpace=T.SRGBColorSpace;
    material.map.anisotropy=4;
  }
  return {material,cols,rows};
}

export function roadsides(world,colliders){
  const names=new Map(),nodes=new Map(),cells=new Map();
  function add(item){
    const id=key(Math.floor(item.x/size),Math.floor(item.z/size));
    if(!cells.has(id))cells.set(id,[]);
    cells.get(id).push(item);
  }
  for(const {name,points} of world.roads){
    if(!names.has(name))names.set(name,names.size);
    for(const i of [0,points.length-1]){
      const [x,z]=points[i],[a,b]=points[i===0?1:i-1],id=x+','+z;
      if(!nodes.has(id))nodes.set(id,{x,z,arms:new Map()});
      nodes.get(id).arms.set(name,{i:names.get(name),theta:Math.atan2(b-z,a-x)});
    }
  }
  for(const {x,z,arms} of nodes.values()){
    if(arms.size<2)continue;
    let post=null,score=Infinity;
    for(let a=0;a<16;a++){
      const px=x+Math.cos(a*Math.PI/8)*6.8,pz=z+Math.sin(a*Math.PI/8)*6.8;
      const edge=world.edge(px,pz),s=Math.abs(edge-1.21);
      if(edge>.83 && s<score && !world.inWater(px,pz)){
        score=s;post={x:px,z:pz,y:world.height(px,pz),arms:[...arms.values()]};
      }
    }
    if(post)add(post);
  }
  // A roadside box at the foot of occasional lots. No house numbers or names.
  for(let i=2;i<colliders.length;i+=3){
    const h=colliders[i],p=world.nearest(h.x,h.z);
    if(p.distance>29||p.distance<9||h.width<7)continue;
    const a=(h.x-p.x)/p.distance,b=(h.z-p.z)/p.distance;
    const x=p.x+a*(p.width*.5+1.06)-b*2.6,z=p.z+b*(p.width*.5+1.06)+a*2.6;
    if(world.edge(x,z)<.74 || world.inWater(x,z))continue;
    add({x,z,y:world.height(x,z),a,b,color:i%2?0x4c5a52:0x494648});
  }
  const {material,cols,rows}=blades(names);
  function populate(draw,i,j,group){
    const xyz=[],uv=[];
    for(const p of cells.get(key(i,j))||[]){
      if(!p.arms){
        draw.place(p.x,p.z,p.b,p.a);
        draw.box(0x725540,0,0,p.y-.23,.12,.12,1.25);
        draw.box(0x8e7256,0,-.16,p.y+.94,.12,.46,.1);
        draw.box(p.color,0,-.12,p.y+1.04,.25,.52,.23);
        draw.box(0x953327,.13,-.15,p.y+1.16,.02,.22,.06);
        continue;
      }
      draw.place(p.x,p.z);
      draw.box(0x747878,0,0,p.y-.18,.074,.074,2.62+p.arms.length*.25);
      p.arms.forEach(({i,theta},r)=>{
        const co=Math.cos(theta),si=Math.sin(theta),base=p.y+2.29+r*.27;
        for(const side of [-1,1]){
          for(const [u,v] of [[0,0],[1,0],[1,1],[1,1],[0,1],[0,0]]){
            const d=(u-.5)*1.48*side;
            xyz.push(p.x+co*d-si*.047*side,base+v*.255,p.z+si*d+co*.047*side);
            uv.push((i%cols+.006+u*.988)/cols,1-(Math.floor(i/cols)+.988-v*.976)/rows);
          }
        }
      });
    }
    if(!xyz.length)return;
    const g=new T.BufferGeometry();
    g.setAttribute('position',new T.Float32BufferAttribute(xyz,3));
    g.setAttribute('uv',new T.Float32BufferAttribute(uv,2));
    g.computeVertexNormals();
    const mesh=new T.Mesh(g,material);
    mesh.name='Smallwood · street names';
    group.add(mesh);
  }
  return {material,populate};
}
