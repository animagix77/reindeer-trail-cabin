import * as T from 'three';
import { seasonalLeafCover } from '../seasonal-foliage.js';
import { size,key,randomAt,solids,snowOnTops } from './village.js';

// A deterministic crown per cell, shared by the visual mesh and trunk collider.
// Reseeding on the tile address keeps the same forest when the driver returns.
function plant(i,j,world,grid,measured){
  const near=grid.get(key(i,j))?.near||[];
  const rng=randomAt(i,j),trees=[];
  function plantOne(x,z,h,ratio,variant,garden){
    const pine=h>7&&rng()<.21,radius=Math.min(.31,.011*h+.043);
    const ground=world.height(x,z);
    trees.push({x,z,h,pine,y:ground+2.5,radius,height:5,width:2*radius,depth:2*radius,yaw:0,
      rot:rng()*Math.PI,span:ratio*(pine?.62:1)*h*.5,variant,hue:rng(),garden});
  }
  for(const [x,z,h,ratio,variant] of measured||[]){
    if(world.edge(x,z)<1.52||world.inWater(x,z))continue;
    if(near.some(b=>{
      const dx=x-b.x,dz=z-b.z;
      return Math.abs(dx*b.c-dz*b.s)<b.width*.5+.8 && Math.abs(dx*b.s+dz*b.c)<b.depth*.5+.8;
    }))continue;
    plantOne(x,z,h,ratio,variant,false);
  }
  for(let u=0;u<13;u++)for(let v=0;v<13;v++){
    const x=(i+(u+.1+rng()*.8)/13)*size,z=(j+(v+.1+rng()*.8)/13)*size;
    if((Math.abs(x)<146 && Math.abs(z)<146 && measured) || (x>-15 && x<19 && z>-25 && z<12))continue;
    const edge=world.edge(x,z);
    if(edge<1.75 || world.inWater(x,z))continue;
    let garden=false,inside=false;
    for(const h of near){
      const dx=x-h.x,dz=z-h.z;
      const d=Math.max(Math.abs(dx*h.c-dz*h.s)-h.width*.5,Math.abs(dx*h.s+dz*h.c)-h.depth*.5);
      if(d<3){inside=true;break;}
      if(d<11)garden=true;
    }
    if(inside || (garden && rng()<.68))continue;
    plantOne(x,z,8+rng()*14,.42+rng()*.25,Math.floor(rng()*3),garden);
  }
  return trees;
}

export function forest(world,grid){
  const cells=new Map(),measured=new Map();
  for(const tree of world.canopy||[]){
    const id=key(Math.floor(tree[0]/size),Math.floor(tree[1]/size));
    if(!measured.has(id))measured.set(id,[]);
    measured.get(id).push(tree);
  }
  function get(i,j){
    const k=key(i,j);
    if(!cells.has(k))cells.set(k,plant(i,j,world,grid,measured.get(k)));
    return cells.get(k);
  }
  function nearbyTrees(x,z){
    const result=[];
    for(let u=Math.floor((x-96)/size);u<=Math.floor((x+96)/size);u++)
      for(let v=Math.floor((z-96)/size);v<=Math.floor((z+96)/size);v++)
        for(const t of get(u,v))if(t.h>6&&(t.x-x)**2+(t.z-z)**2<=96*96)result.push(t);
    return result;
  }
  return {get,nearbyTrees,world,release:k=>cells.delete(k),clear:()=>cells.clear()};
}

// Layered drooping boughs keep a band of evergreen cover after leaf drop.
function evergreens(snow){
  if(typeof document==='undefined')return new T.Texture();
  const canvas=document.createElement('canvas');
  canvas.width=960;canvas.height=768;
  const pen=canvas.getContext('2d'),rng=randomAt(314,2);
  // Paint small saddles of snow above the needles, with a blue lower lip.
  // Independent seeds leave the underlying branch pattern unchanged.
  const frost=randomAt(437,11);
  function cap(x,y,l,angle){
    const start=.09+.35*frost(),end=.76+.24*frost();
    const dx=l*Math.cos(angle),dy=l*Math.sin(angle);
    const width=dx*(end-start),drop=dy*(end-start);
    const thick=Math.min(l*.23,3+snow*(3+6*frost()));
    const u=x+dx*start,v=y+dy*start-1;
    function lobe(offset,shade){
      const top=v-offset;
      pen.beginPath();pen.moveTo(u,top);
      pen.quadraticCurveTo(u+width*.12,top+drop*.12-thick*1.4,u+width*.48,top+drop*.48-thick*.62);
      pen.quadraticCurveTo(u+width*.91,top+drop*.91-thick*1.38,u+width,top+drop);
      pen.quadraticCurveTo(u+width*.4,top+drop*.4+thick*.38,u,top);
      pen.fillStyle=shade;pen.fill();
    }
    lobe(0,'#889eac');
    lobe(thick*.29,frost()<.45?'#cad7dc':'#b3c5ce');
  }
  function twig(x,y,l,angle,shade,depth){
    const ex=x+l*Math.cos(angle),ey=y+l*Math.sin(angle);
    pen.beginPath();pen.moveTo(x,y);pen.lineTo(ex,ey);
    pen.strokeStyle=shade;pen.lineWidth=depth>1?4:2.6;pen.stroke();
    if(!depth)return;
    const count=depth>1?11:5;
    for(let i=1;i<=count;i++){
      const f=i/count;
      twig(x+(ex-x)*f,y+(ey-y)*f,l*(.11+rng()*.28)*(1-.5*f),angle+(i%2?1:-1)*(.42+.55*rng()),shade,depth-1);
    }
  }
  for(let k=0;k<3;k++){
    const cx=160+320*k;
    pen.fillStyle='#453d35';pen.fillRect(cx-5,25,10,743);
    for(let b=0;b<260;b++){
      const f=1-b/260,x=cx+(rng()-.5)*6,y=11+f*(592+40*k);
      const l=(8+117*Math.pow(f,.84))*(.41+.59*rng());
      const slope=.02+.49*rng()-.19*(1-f);
      const load=b%6===0?rng():frost();
      const angle=b%2?slope:Math.PI-slope;
      twig(x,y,l,angle,['#304535','#3b513c','#4a6045','#556b4d','#354e40'][b%5],2);
      if(load<snow*(.85-.23*f))cap(x,y,l,angle);
    }
  }
  const texture=new T.CanvasTexture(canvas);
  texture.colorSpace=T.SRGBColorSpace;
  return texture;
}

// A thin rim on upper, exposed twigs. Paint only the private seasonal canvas,
// preserving both the source atlas and the cutout used for tree shadows.
function rimFrost(map,snow){
  const image=map.image;
  if(!image?.getContext)return;
  const rim=document.createElement('canvas');
  rim.width=image.width;rim.height=image.height;
  const mask=rim.getContext('2d');
  mask.drawImage(image,0,0);
  mask.globalCompositeOperation='destination-out';
  mask.drawImage(image,0,Math.max(1,Math.round(image.height*.003*snow)));
  mask.globalCompositeOperation='source-in';
  mask.fillStyle='#c2d1da';mask.fillRect(0,0,image.width,image.height);
  const ctx=image.getContext('2d');
  ctx.save();ctx.globalCompositeOperation='source-atop';ctx.globalAlpha=.74*snow;
  ctx.drawImage(rim,0,0);ctx.restore();
  map.needsUpdate=true;
}

export function groveMaterials(hardwoods,season,snow,time){
  const buildings=snowOnTops(new T.MeshLambertMaterial({vertexColors:true,side:T.DoubleSide}),snow);
  const canopy=texture=>{
    const m=new T.MeshLambertMaterial({map:texture,vertexColors:true,alphaTest:.28,side:T.DoubleSide});
    m.onBeforeCompile=s=>{
      s.uniforms.sway=time;
      s.vertexShader='uniform float sway;\n'+s.vertexShader.replace('#include <begin_vertex>',`
        #include <begin_vertex>
        transformed.x+=uv.y*uv.y*(.08*sin(sway*1.3+position.z*.16)+.04*sin(sway*.78+position.x*.33));
      `);
      // The crown normals point skyward even when viewed from the back.
      s.fragmentShader=s.fragmentShader.replace('#include <normal_fragment_begin>',
        '#include <normal_fragment_begin>\n normal*=faceDirection;');
    };
    return m;
  };
  const broadleaf=canopy(hardwoods),pine=canopy(evergreens(snow));
  if(typeof document!=='undefined'){
    const winter=Math.max(season.winter,Math.min(1,snow*1.65));
    seasonalLeafCover(broadleaf,true)({...season,winter});
    if(snow&&broadleaf.map!==hardwoods)rimFrost(broadleaf.map,snow);
  }
  return {buildings,broadleaf,pine};
}

function cards(snow){
  const xyz=[],rgb=[],uv=[],idx=[],normals=[];
  const color=new T.Color();
  function tree(t,level,season){
    const {x,z,h,span,rot,hue}=t,base=t.y-(level===1?2.7:level===2?2.92:3.4);
    const count=level===1?3:2;
    color.setRGB(.76+.43*hue,.81+.32*hue,.79+.31*hue);
    if(!t.pine){
      const leaf=Math.max(0,1-snow*1.65),spring=season.spring*leaf,autumn=season.autumn*leaf;
      color.r*=1+.2*spring;
      color.g*=1+.17*spring;
      color.r*=1+autumn*(1.9+hue*1.5);
      color.g*=1-autumn*(.14+.58*hue);
      color.b*=1-.46*autumn;
    }
    for(let a=0;a<count;a++){
      const variant=(t.variant+a)%3;
      const angle=rot+a*Math.PI/count,co=Math.cos(angle),si=Math.sin(angle);
      const k=xyz.length/3;
      const offset=t.pine?0:[.073,-.025,-.089][variant];
      for(let m=0;m<4;m++){
        const side=m===1||m===2?1:-1,high=m>=2?1:0;
        const r=(side+offset)*span;
        xyz.push(x+r*co,base+high*h,z+r*si);
        normals.push(co*side*.46,.82,si*side*.46);
        const light=high?1.13:.48;
        rgb.push(color.r*light,color.g*light,color.b*light);
        uv.push((variant+(side<0?.002:.998))/3,high);
      }
      idx.push(k,k+1,k+2,k+2,k+3,k);
    }
  }
  function mesh(material){
    if(!xyz.length)return;
    const g=new T.BufferGeometry();
    for(const [name,array,n] of [['position',xyz,3],['color',rgb,3],['normal',normals,3],['uv',uv,2]])
      g.setAttribute(name,new T.Float32BufferAttribute(array,n));
    g.setIndex(idx);
    const m=new T.Mesh(g,material);
    m.name='Smallwood · woodland';
    return m;
  }
  return {tree,mesh};
}

function trunk(draw,t){
  draw.place(t.x,t.z);
  const y=t.y-2.97;
  for(let i=0;i<6;i++){
    const p=n=>[Math.cos(n*Math.PI/3)*t.radius,Math.sin(n*Math.PI/3)*t.radius];
    const [ax,az]=p(i),[bx,bz]=p(i+1);
    const end=y+t.h*.39;
    draw.face(i%3===0?0x514539:0x625347,
      [bx,y,bz],[ax,y,az],[ax*.39,end,az*.39],[bx*.39,end,bz*.39]);
  }
}

// Small stones and sedges take root just outside the pavement. Sample the
// very same triangles used by the truck, including on steep cross-slopes.
function understory(draw,world,i,j,season,snow){
  const rng=randomAt(i+644,j-283);
  const dry=Math.min(1,Math.max(season.winter,snow*1.65)+season.autumn*.83);
  const blade=new T.Color(),straw=new T.Color(0x938058);
  for(let k=0;k<1250;k++){
    const x=(i+rng())*size,z=(j+rng())*size;
    const edge=world.edge(x,z);
    if(edge<.5 || edge>7 || world.inWater(x,z) || Math.abs(x)<14&&Math.abs(z)<14)continue;
    const y=world.height(x,z),angle=rng()*Math.PI*2;
    draw.place(x,z,Math.cos(angle),Math.sin(angle));
    if(edge>1.22 && rng()<.13){
      const r=.13+rng()*.43,top=y+.47*r,u=rng()*.23;
      const ring=[],foot=[];
      for(let n=0;n<6;n++){
        const a=n*Math.PI/3,l=r*(.85+rng()*.28);
        const aX=l*Math.cos(a),aZ=l*Math.sin(a)*.72;
        ring.push([aX*.76+u*r,y+r*(.19+rng()*.25),aZ*.71]);
        foot.push([aX,y-.36,aZ]);
      }
      for(let n=0;n<6;n++){
        const b=(n+1)%6;
        draw.face(n%2?0x625e53:0x68675b,foot[n],ring[n],ring[b],foot[b]);
        draw.face(n%3?0x77766b:0x68704c,ring[n],[0,top,0],ring[b]);
      }
    }else if(snow<.7||rng()<.18){
      const h=.13+rng()*.31;
      blade.set(rng()<.4?0x697245:0x576435).lerp(straw,dry).multiplyScalar(.79+rng()*.53);
      for(let n=0;n<7;n++){
        const a=(rng()-.5)*.46,b=(rng()-.5)*.43,lean=(rng()-.5)*.22;
        draw.face(blade,[a-.028,y-.064,b],[a+.027,y-.064,b+.022],
          [a*1.42+lean,y+h*(.5+rng()*.49),b*1.52]);
      }
    }
  }
}

export function scenery(grid,forest,i,j,level,materials,season,snow,roadside){
  const group=new T.Group(),draw=solids();
  for(const h of grid.get(key(i,j))?.build||[])draw.house(h,level<4);
  const leafy=cards(snow),pine=cards(snow);
  for(const t of forest.get(i,j)){
    (t.pine?pine:leafy).tree(t,level,season);
    if(level===1&&t.h>6)trunk(draw,t);
  }
  if(level===1)understory(draw,forest.world,i,j,season,snow);
  if(level<4)roadside.populate(draw,i,j,group);
  const architecture=draw.mesh(materials.buildings);
  if(architecture){architecture.castShadow=level===1;group.add(architecture);}
  for(const trees of [leafy.mesh(materials.broadleaf),pine.mesh(materials.pine)]){
    if(!trees)continue;
    trees.castShadow=level===1;
    group.add(trees);
  }
  return group;
}
