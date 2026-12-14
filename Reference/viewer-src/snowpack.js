import * as T from 'three';
import {snowTracks} from './snow-tracks.js';

// A sampled surface in metres follows the walkable grade, including the driveway
// and yard. A cell keeps its own depth after a shovel stroke or a weather change.
const spacing=.22, limit=.18;
const sheltered=/^WalkSurface_(MainFloor|Bathroom|Basement|Loft|CoveredDeck|FrontLanding)/;
export function installSnowpack(scene,model,space,roof){
  const bounds=new T.Box3().setFromObject(model.getObjectByName('WalkSurface_ParcelGround'));
  const x0=bounds.min.x-spacing,z0=bounds.min.z-spacing;
  const width=Math.ceil((bounds.max.x-x0)/spacing)+2,height=Math.ceil((bounds.max.z-z0)/spacing)+2;
  const depths=new Float32Array(width*height),base=new Float32Array(depths.length).fill(NaN);
  const retention=new Float32Array(depths.length).fill(1);
  const mask=new Uint8Array(depths.length),texture=new T.DataTexture(mask,width,height,T.RedFormat);
  texture.minFilter=texture.magFilter=T.LinearFilter;
  texture.needsUpdate=true;
  const uv=new T.Vector4(x0-spacing/2,z0-spacing/2,1/(width*spacing),1/(height*spacing));
  const material=new T.MeshStandardMaterial({vertexColors:true,transparent:true,alphaTest:.015,depthWrite:false,roughness:.92});
  let mesh,tracks,level=0,last=null,elapsed=0,maximum=0,disturbed=false;
  function covered(x,y,z){
    const map=roof.coverMap.value.image,transform=roof.coverUV.value;
    const u=Math.floor((x-transform.x)*transform.z*map.width),v=Math.floor((z-transform.y)*transform.w*map.height);
    if(u<0||v<0||u>=map.width||v>=map.height)return false;
    const value=map.data[v*map.width+u],range=roof.coverY.value;
    return value>0 && y<range.x+(value-1)*range.y/254;
  }
  function build(){
    const points=[],colors=[],indices=[];
    const ring=model.getObjectByName('WalkBlock_FireRing');
    const bounds=ring&&new T.Box3().setFromObject(ring);
    const center=bounds?.getCenter(new T.Vector3());
    // Keep even the longest triangle diagonal clear of the 47 cm ash bed.
    // The warm gravel outside the masonry blends back into the surrounding drift.
    const radius=bounds&&bounds.getSize(new T.Vector3()).x*.5;
    for(let row=0;row<height;row++)for(let col=0;col<width;col++){
      const i=row*width+col,x=x0+col*spacing,z=z0+row*spacing;
      const floors=space.heights(x,z);
      const y=floors.reduce((top,f)=>Math.max(f.y,top),-Infinity);
      if(Number.isFinite(y)&&!floors.some(f=>sheltered.test(f.label))&&!covered(x,y,z)){
        base[i]=y+.006;mask[i]=255;
        if(center)retention[i]=T.MathUtils.smoothstep(Math.hypot(x-center.x,z-center.z),radius+.12,radius+.37);
      }
      points.push(x,mask[i]?base[i]:0,z);
      const shade=.93+.035*Math.sin(x*1.2+Math.cos(z*2))+.025*Math.cos(z*3.8+x);
      colors.push(shade*.92,shade*.97,shade,0);
    }
    function triangle(a,b,c){
      const rise=mask[a]&&mask[b]&&mask[c]?Math.max(base[a],base[b],base[c])-Math.min(base[a],base[b],base[c]):Infinity;
      if(rise<.29)indices.push(a,b,c);
      if(rise<=.105)return;
      // Taper the drift at risers and uncovered mesh boundaries. The filtered
      // mask lets the thinner dusting on the original surface show through.
      const hold=1-T.MathUtils.smoothstep(rise,.105,.29);
      for(const i of [a,b,c])if(mask[i]){
        retention[i]=Math.min(retention[i],hold);
        mask[i]=Math.min(mask[i],1+Math.round(254*hold));
      }
    }
    for(let z=0;z<height-1;z++)for(let x=0;x<width-1;x++){
      const i=z*width+x;triangle(i,i+width,i+1);triangle(i+1,i+width,i+width+1);
    }
    const geometry=new T.BufferGeometry();
    geometry.setAttribute('position',new T.Float32BufferAttribute(points,3).setUsage(T.DynamicDrawUsage));
    geometry.setAttribute('color',new T.Float32BufferAttribute(colors,4).setUsage(T.DynamicDrawUsage));
    geometry.setIndex(indices);geometry.computeVertexNormals();
    mesh=new T.Mesh(geometry,material);
    mesh.name='Settled snow';mesh.receiveShadow=true;mesh.frustumCulled=false;
    mesh.visible=false;mesh.renderOrder=-2;
    scene.add(mesh);texture.needsUpdate=true;
  }
  function refresh(){
    maximum=0;
    const {position,color}=mesh.geometry.attributes;
    for(let i=0;i<depths.length;i++)if(mask[i]){
      const depth=depths[i];maximum=Math.max(maximum,depth);
      position.setY(i,base[i]+depth);color.setW(i,retention[i]*Math.min(1,depth/.014));
    }
    mesh.visible=maximum>.0005;
    position.needsUpdate=color.needsUpdate=true;
    mesh.geometry.computeVertexNormals();
  }
  function index(x,z){
    const c=Math.round((x-x0)/spacing),r=Math.round((z-z0)/spacing);
    return c>=0&&c<width&&r>=0&&r<height?r*width+c:-1;
  }
  return {
    material,mask:texture,uv,
    get coverage(){return Math.min(1,level/.085);},
    get melting(){return maximum>0||level>0;},
    get accumulating(){return disturbed||level<limit||Boolean(tracks?.visible);},
    update(weather,seconds){
      const dt=last===null?0:Math.min(1,Math.max(0,seconds-last));last=seconds;
      if(weather!=='snow'&&!maximum&&!level)return;
      if(!mesh)build();
      elapsed+=dt;
      if(elapsed<.25)return;
      const delta=elapsed*(weather==='snow'?.0024:weather==='rain'?-.003:-.0009);elapsed=0;
      level=T.MathUtils.clamp(level+delta,0,limit);
      let changed=false;
      for(let i=0;i<depths.length;i++)if(mask[i]){
        const d=depths[i];
        depths[i]=delta>0?Math.max(d,Math.min(limit*retention[i],d+delta*retention[i])):Math.max(0,d+delta);
        if(depths[i]!==d)changed=true;
      }
      disturbed=changed;
      if(changed)refresh();
      tracks?.refresh(delta);
    },
    at(x,z,ground){
      const i=index(x,z);
      return i>=0&&Math.abs(base[i]-ground)<.28?depths[i]:0;
    },
    step(body,yaw,left){
      if(!mesh?.visible||sheltered.test(body.label))return;
      const side=left?-.095:.095;
      const x=body.x+side*Math.cos(yaw),z=body.z-side*Math.sin(yaw);
      const center=index(x,z);
      if(center<0||depths[center]<.006||Math.abs(base[center]-body.y)>.19)return;
      const col=Math.floor((x-x0)/spacing),row=Math.floor((z-z0)/spacing);
      // Distribute the heel load over the coarse terrain grid. The finer tread
      // follows the same triangles and fades independently as snow falls.
      for(let r=Math.max(0,row);r<=Math.min(height-1,row+1);r++){
        for(let c=Math.max(0,col);c<=Math.min(width-1,col+1);c++){
          const i=r*width+c;
          if(!mask[i]||Math.abs(base[i]-body.y)>.19)continue;
          const weight=(1-Math.abs(x0+c*spacing-x)/spacing)*(1-Math.abs(z0+r*spacing-z)/spacing);
          depths[i]-=Math.min(.029,depths[i]*.37)*weight;
        }
      }
      // Stamp the visible terrain immediately. Fold the compression into the
      // next 4 Hz snow update so strides never rebuild the whole parcel.
      tracks??=snowTracks(scene,{width,height,x0,z0,spacing,base,depths,surface:mesh.geometry.attributes.position});
      tracks.stamp(x,z,yaw,left);
      disturbed=true;
      tracks.refresh(0);
    },
    hit(ray){
      if(!mesh?.visible||ray.direction.y>-.10)return null;
      const p=new T.Vector3();
      for(let d=.25;d<=2.85;d+=.055){
        ray.at(d,p);const i=index(p.x,p.z);
        if(i>=0&&mask[i]&&p.y<=base[i]+depths[i]){
          return depths[i]>=.006?{object:mesh,point:p.clone(),distance:d}:null;
        }
      }
      return null;
    },
    scoop(point,direction){
      if(!mesh)return false;
      const center=index(point.x,point.z);
      if(center<0||depths[center]<.006)return false;
      let removed=0;
      function patch(x,z,radius,fn){
        const col=Math.round((x-x0)/spacing),row=Math.round((z-z0)/spacing),reach=Math.ceil(radius/spacing);
        for(let r=Math.max(0,row-reach);r<=Math.min(height-1,row+reach);r++)for(let c=Math.max(0,col-reach);c<=Math.min(width-1,col+reach);c++){
          const i=r*width+c,dist=Math.hypot(x0+c*spacing-x,z0+r*spacing-z);
          if(mask[i]&&retention[i]>0&&dist<radius&&Math.abs(base[i]-base[center])<.38)fn(i,1-T.MathUtils.smoothstep(dist,radius*.67,radius));
        }
      }
      patch(point.x,point.z,.49,(i,w)=>{const take=depths[i]*w;depths[i]-=take;removed+=take;});
      const horizontal=Math.hypot(direction.x,direction.z)||1;
      const x=point.x-direction.z*.86/horizontal,z=point.z+direction.x*.86/horizontal;
      const bank=[];let total=0;
      patch(x,z,.55,(i,w)=>{bank.push([i,w]);total+=w;});
      for(const [i,w] of bank)depths[i]=Math.min(.34,depths[i]+removed*w/total);
      tracks?.clear(point.x,point.z,.49);
      tracks?.clear(x,z,.55);
      disturbed=true;
      refresh();tracks?.refresh(0);
      return removed>0;
    }
  };
}
