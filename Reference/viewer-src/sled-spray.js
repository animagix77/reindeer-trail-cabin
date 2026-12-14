import * as T from 'three';

function powderTexture(){
  const size=48,pixels=new Uint8Array(size*size*4);
  for(let row=0;row<size;row++)for(let col=0;col<size;col++){
    const x=(col+.5)*2/size-1,y=(row+.5)*2/size-1;
    const radius=Math.hypot(x,y)+.07*Math.sin(11*x-4*y)*Math.cos(9*y);
    const falloff=1-T.MathUtils.smoothstep(radius,.14,.97);
    const alpha=falloff*(.74+.26*Math.random());
    pixels.set([255,255,255,Math.round(255*alpha)],4*(row*size+col));
  }
  const texture=new T.DataTexture(pixels,size,size);
  texture.minFilter=texture.magFilter=T.LinearFilter;
  texture.needsUpdate=true;
  return texture;
}

// One dynamic batch for the powder veil and the faster grains it throws up.
// Both lake renderers read the same geometry, even if one takes over mid-run.
export function createSledSpray(surface,capacity){
  const pool=Array.from({length:capacity},()=>({life:0}));
  const positions=new T.BufferAttribute(new Float32Array(capacity*12),3).setUsage(T.DynamicDrawUsage);
  const colors=new T.BufferAttribute(new Float32Array(capacity*16),4).setUsage(T.DynamicDrawUsage);
  const geometry=new T.BufferGeometry(),uv=[],indices=[];
  for(let i=0;i<capacity;i++){
    const v=i*4;
    uv.push(0,0,1,0,1,1,0,1);
    indices.push(v,v+1,v+2,v,v+2,v+3);
  }
  geometry.setAttribute('position',positions);
  geometry.setAttribute('color',colors);
  geometry.setAttribute('uv',new T.Float32BufferAttribute(uv,2));
  geometry.setIndex(indices);
  const material=new T.MeshBasicMaterial({
    map:powderTexture(),vertexColors:true,transparent:true,depthWrite:false
  });
  const mesh=new T.Mesh(geometry,material);
  mesh.name='Lake Superior · runner spray';
  mesh.frustumCulled=false;
  const right=new T.Vector3(),up=new T.Vector3(),corner=new T.Vector3();
  let cursor=0,remainder=0;
  function reset(){
    for(const p of pool)p.life=0;
    remainder=0;mesh.visible=false;geometry.setDrawRange(0,0);
  }
  reset();

  function emit(dt,hullX,hullD,{vx,vd,skid,brake,heading}){
    const speed=Math.hypot(vx,vd);
    if(speed<.8)return;
    const sin=Math.sin(heading),cos=Math.cos(heading);
    const pressure=Math.min(1,Math.abs(skid)+brake);
    const rate=speed*(7+21*pressure);
    remainder+=rate*dt;
    // Stagger births along the swept bow so slow frames don't form clumps.
    while(remainder>=1){
      remainder--;
      const p=pool[cursor];cursor=(cursor+1)%capacity;
      const side=Math.random()<.5+.41*skid ? 1 : -1;
      const bow=.30+.18*Math.random(),edge=side*(.16+.045*Math.random());
      const age=remainder/rate;
      const x=hullX+bow*sin+edge*cos-vx*age,d=hullD+bow*cos-edge*sin-vd*age;
      const cloud=Math.random()<.31;
      const outward=side*(.25+.75*Math.random()+pressure*.63);
      const carry=.54+.38*Math.random();
      p.x=x;p.d=d;p.y=surface(x,d)+.035;
      p.vx=vx*carry+cos*outward;p.vd=vd*carry-sin*outward;
      p.vy=(.7+Math.random()*.92+pressure*1.35)*Math.min(1,speed/5);
      p.life=cloud ? .42 : .58;
      p.age=age;
      p.drag=cloud?4.2:1.35;
      p.size=cloud ? .035+.025*Math.random() : .003+.008*Math.random();
      p.growth=cloud ? .37 : 0;
      p.alpha=cloud ? .33 : .92;
      // Shadowed powder at ground level gives way to backlit ice crystals.
      p.light=cloud ? .72 : 1.45+Math.random()*1.75;
    }
  }
  function update(dt,hullX,hullD,motion,camera){
    for(const p of pool)if(p.life)p.age+=dt;
    emit(dt,hullX,hullD,motion);
    right.set(1,0,0).applyQuaternion(camera.quaternion);
    up.set(0,1,0).applyQuaternion(camera.quaternion);
    const cos=Math.cos(motion.heading),sin=Math.sin(motion.heading);
    let count=0;
    for(const p of pool){
      if(!p.life)continue;
      const t=p.age;
      if(t>=p.life){p.life=0;continue;}
      const travel=(1-Math.exp(-p.drag*t))/p.drag;
      const x=p.x+p.vx*travel,d=p.d+p.vd*travel;
      const y=p.y+p.vy*travel-9.81*(t-travel)/p.drag;
      if(y<surface(x,d)){p.life=0;continue;}
      const distance=(d+camera.position.z)*cos+(x-camera.position.x)*sin;
      if(distance<.18)continue;
      const alpha=p.alpha*(1-t/p.life)*T.MathUtils.smoothstep(distance,.18,.52);
      const radius=p.size+p.growth*t;
      for(let i=0;i<4;i++){
        corner.set(x,y,-d).addScaledVector(right,i===0||i===3?-radius:radius)
          .addScaledVector(up,i<2?-radius:radius);
        positions.setXYZ(count*4+i,corner.x,corner.y,corner.z);
        colors.setXYZW(count*4+i,p.light*.86,p.light*.94,p.light,alpha);
      }
      count++;
    }
    mesh.visible=count>0;
    geometry.setDrawRange(0,count*6);
    if(count){positions.needsUpdate=true;colors.needsUpdate=true;}
  }
  return {mesh,update,reset};
}
