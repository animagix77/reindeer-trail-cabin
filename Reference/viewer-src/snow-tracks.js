import * as T from 'three';

// Reuse the triangles directly under each boot so the print follows sloping snow,
// including the lip of a shovel cut. All of the tracks share one draw call.
const capacity=64;
const halfWidth=.079,halfLength=.171;
function soleMap(){
  const width=48,height=96;
  const data=new Uint8Array(width*height*4);
  for(let y=0;y<height;y++)for(let x=0;x<width;x++){
    const u=2*(x+.5)/width-1,v=2*(y+.5)/height-1;
    const toe=Math.hypot((u-.06)/.79,(v-.36)/.58);
    const heel=Math.hypot(u/.64,(v+.6)/.34);
    const arch=Math.hypot((u+.17)/.46,(v+.2)/.46);
    const edge=Math.min(heel,toe,arch);
    const tread=.5+.5*Math.cos(36*v+4*Math.abs(u));
    const pressure=.29+.13*tread+.18*T.MathUtils.smoothstep(edge,.65,.96);
    const i=(y*width+x)*4;
    data[i+3]=Math.round(255*pressure*(1-T.MathUtils.smoothstep(edge,.84,1.04)));
  }
  const map=new T.DataTexture(data,width,height);
  map.magFilter=T.LinearFilter;
  map.minFilter=T.LinearMipmapLinearFilter;
  map.generateMipmaps=true;
  map.needsUpdate=true;
  return map;
}

export function snowTracks(scene,{width,height,x0,z0,spacing,base,depths,surface}){
  const prints=[];
  // Half the boot diagonal fits inside one cell, so nine quads cover a print.
  const vertices=capacity*9*6;
  const geometry=new T.BufferGeometry();
  function buffer(name,size){
    const attr=new T.BufferAttribute(new Float32Array(vertices*size),size);
    attr.setUsage(T.DynamicDrawUsage);
    geometry.setAttribute(name,attr);
    return attr;
  }
  const position=buffer('position',3),uv=buffer('uv',2),color=buffer('color',4);
  const material=new T.MeshBasicMaterial({
    map:soleMap(),vertexColors:true,transparent:true,depthWrite:false,toneMapped:false
  });
  // Mipmaps average the black tread into the transparent border at a distance.
  // Clip the projection at the sole instead of stretching that border out to
  // the surrounding grid edges.
  material.onBeforeCompile=shader=>{
    shader.fragmentShader=shader.fragmentShader.replace('#include <map_fragment>',`
      #include <map_fragment>
      if(any(greaterThan(abs(vMapUv-.5),vec2(.5))))discard;
    `);
  };
  const tracks=new T.Mesh(geometry,material);
  tracks.name='Boot prints in settling snow';
  tracks.frustumCulled=false;
  tracks.visible=false;
  tracks.renderOrder=-1;
  scene.add(tracks);

  function stamp(x,z,yaw,left){
    if(prints.length===capacity)prints.shift();
    const angle=yaw+(left ? .09 : -.09);
    prints.push({x,z,side:left?1:-1,sin:Math.sin(angle),cos:Math.cos(angle),wear:0});
  }
  function refresh(precipitation){
    let count=0;
    for(let k=prints.length-1;k>=0;k--){
      const print=prints[k];
      // New snow buries the shape, while thaw rounds off the tread more slowly.
      print.wear+=precipitation>0?precipitation/.036:-precipitation/.065;
      const c=Math.floor((print.x-x0)/spacing),r=Math.floor((print.z-z0)/spacing);
      const before=count;
      if(print.wear<1){
        for(let row=Math.max(0,r-1);row<=Math.min(height-2,r+1);row++){
          for(let col=Math.max(0,c-1);col<=Math.min(width-2,c+1);col++){
            const i=row*width+col;
            triangle(print,i,i+width,i+1);
            triangle(print,i+1,i+width,i+width+1);
          }
        }
      }
      if(count===before)prints.splice(k,1);
    }
    function triangle(print,a,b,c){
      const low=Math.min(base[a],base[b],base[c]);
      if(!Number.isFinite(low)||Math.max(base[a],base[b],base[c])-low>=.29)return;
      if(Math.max(depths[a],depths[b],depths[c])<.003)return;
      vertex(print,a);vertex(print,b);vertex(print,c);
    }
    function vertex(print,i){
      const x=x0+(i%width)*spacing,z=z0+Math.floor(i/width)*spacing;
      const dx=x-print.x,dz=z-print.z;
      position.setXYZ(count,x,surface.getY(i)+.0005,z);
      uv.setXY(count,.5+print.side*(dx*print.cos-dz*print.sin)/(2*halfWidth),
        .5-(dx*print.sin+dz*print.cos)/(2*halfLength));
      const opacity=(1-print.wear)*T.MathUtils.smoothstep(depths[i],.002,.019);
      color.setXYZW(count,1,1,1,opacity);
      count++;
    }
    tracks.visible=count>0;
    geometry.setDrawRange(0,count);
    if(count)position.needsUpdate=uv.needsUpdate=color.needsUpdate=true;
  }
  function clear(x,z,radius){
    for(let i=prints.length-1;i>=0;i--){
      if(Math.hypot(prints[i].x-x,prints[i].z-z)<radius)prints.splice(i,1);
    }
  }
  return {stamp,refresh,clear,get visible(){return tracks.visible;}};
}
