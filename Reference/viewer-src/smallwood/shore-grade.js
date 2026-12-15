// Hydro-flattened elevations give the surface, not the bottom, of each lake.
// Within a narrow band, interpolate a signed bank grade through the surveyed
// shoreline. The near field can then intersect the water at its actual level
// without an abrupt jump at the first submerged metre of the collision mesh.
const radius=4,cell=12;
const key=(x,z)=>x+z*2048;
const smooth=t=>t<=0?0:t>=1?1:t*t*(3-2*t);

export function shoreGrade(lakes){
  const bins=new Map();
  for(const lake of lakes){
    const {points}=lake;
    for(let i=0,j=points.length-1;i<points.length;j=i++){
      const [x,z]=points[i],[x1,z1]=points[j],dx=x1-x,dz=z1-z;
      const length2=dx*dx+dz*dz;
      if(!length2)continue;
      const segment={x,z,dx,dz,inv:1/length2,lake};
      for(let u=Math.floor((Math.min(x,x1)-radius)/cell);u<=Math.floor((Math.max(x,x1)+radius)/cell);u++)
        for(let v=Math.floor((Math.min(z,z1)-radius)/cell);v<=Math.floor((Math.max(z,z1)+radius)/cell);v++){
          const k=key(u,v);
          if(!bins.has(k))bins.set(k,[]);
          bins.get(k).push(segment);
        }
    }
  }
  return (x,z,y,lake,edge=Infinity)=>{
    const nearby=bins.get(key(Math.floor(x/cell),Math.floor(z/cell)));
    const terrain=lake?Math.min(lake.y-.2,y):y;
    if(!nearby||edge<=1)return terrain;
    let best=radius*radius,bank;
    for(const s of nearby){
      const a=x-s.x,b=z-s.z,t=Math.min(1,Math.max(0,(a*s.dx+b*s.dz)*s.inv));
      const d2=(a-t*s.dx)**2+(b-t*s.dz)**2;
      if(d2<best){best=d2;bank=s.lake;}
    }
    if(!bank)return terrain;
    const d=Math.sqrt(best),slope=bank.y+(lake?-.11:.11)*d;
    // Hold a linear cross-section through all three vertices of a 1 m cell
    // touching the water. Feather back into the DEM and protect road shoulders.
    const weight=smooth((radius-d)/(radius-1.42))*smooth((edge-1)/1.4);
    return terrain+(slope-terrain)*weight;
  };
}
