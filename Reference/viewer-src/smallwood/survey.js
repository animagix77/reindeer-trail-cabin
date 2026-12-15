// Shared road, terrain and collision frame. East is +x, north is -z.
// Origin NAD83 UTM 18N (516338,4612439), y=0 is 365 m NAVD88.
import {shoreGrade} from './shore-grade.js';
import {parcel} from './parcel.js';
// Half-planes of the garage court and flared entrance from Front yard paving.py.
// Plan dimensions are feet, signed distances consumed by the renderer are metres.
function pavedArea(points){
  const sides=points.map(([ax,az],i)=>{
    const [bx,bz]=points[(i+1)%points.length],dx=bx-ax,dz=bz-az;
    const k=.3048/Math.hypot(dx,dz);
    return [dz*k,-dx*k,(az*dx-ax*dz)*k];
  });
  return (x,z)=>{
    let edge=-Infinity;
    for(const [a,b,c] of sides)edge=Math.max(edge,a*x+b*z+c);
    return edge;
  };
}
const court=pavedArea([[-30.9,-25.3],[-2.4,-25.3],[.48,-8],[.48,29.4],[-4,32.4],[-24,32.4],[-30.9,29]]);
const throat=pavedArea([[-31.55,-25.7],[-1.05,-25.55],[-2.45,-17.95],[-30.25,-17.8]]);
const clip=t=>Math.max(0,Math.min(1,t));
const smooth=t=>{t=clip(t);return t*t*(3-2*t);};
const mix=(a,b,t)=>a+(b-a)*t;
const key=(x,z)=>Math.floor(x/24)+Math.floor(z/24)*2048;
const tau=2*Math.PI;
const inPolygon=(pts,x,z)=>{
  let inside=false;
  for(let i=0,j=pts.length-1;i<pts.length;j=i++){
    const a=pts[i],b=pts[j];
    if((a[1]>z)!==(b[1]>z) && x<(b[0]-a[0])*(z-a[1])/(b[1]-a[1])+a[0])inside=!inside;
  }
  return inside;
};
function range(points){
  const xs=points.map(p=>p[0]),zs=points.map(p=>p[1]);
  return [Math.min(...xs),Math.min(...zs),Math.max(...xs),Math.max(...zs)];
}
function cubic(a,b,c,d,t){
  return b+.5*t*(c-a+t*(2*a-5*b+4*c-d+t*(3*(b-c)+d-a)));
}
// The bare-earth DEM includes drainage channels underneath road crossings.
// Sample along the actual connected polyline, not each piece in isolation.
// Bridge short dips with an upper slope envelope, then smooth only the
// longitudinal profile. Retain terrain detail beyond the shoulder.
function profile(road,dem){
  const points=road.points,cumulative=[0];
  for(let j=1;j<points.length;j++){
    const [x,z]=points[j-1],[u,v]=points[j];
    cumulative.push(cumulative[j-1]+Math.hypot(x-u,z-v));
  }
  const length=cumulative.at(-1),n=Math.max(1,Math.ceil(length)),step=length/n;
  const ground=new Float32Array(n+1),grade=new Float32Array(n+1);
  for(let i=0,j=1;i<=n;i++){
    const at=i*step;
    while(j<points.length-1&&cumulative[j]<at)j++;
    const [x,z]=points[j-1],[u,v]=points[j];
    const t=(at-cumulative[j-1])/(cumulative[j]-cumulative[j-1]||1);
    ground[i]=dem(mix(x,u,t),mix(z,v,t));
  }
  // If a short trench drops away on one side and climbs back on the
  // other, use its two banks as the crossing endpoints. A moving average
  // alone would leave a false dip at the stream on Mohican Trail.
  for(let i=1;i<n;i++){
    if(ground[i-1]-ground[i]<.31*step)continue;
    let j=i+1;
    while(j<=n&&j-i<=16&&ground[j]-ground[j-1]<.31*step)j++;
    if(j>n||j-i>16)continue;
    let a=i-1,b=j;
    while(a>0&&i-a<7&&ground[a-1]-ground[a]>.07*step)a--;
    while(b<n&&b-j<7&&ground[b+1]-ground[b]>.07*step)b++;
    for(let k=a+1;k<b;k++)ground[k]=mix(ground[a],ground[b],(k-a)/(b-a));
    i=b;
  }
  const rise=.245*step;
  for(let i=1;i<=n;i++)ground[i]=Math.max(ground[i],ground[i-1]-rise);
  for(let i=n-1;i>=0;i--)ground[i]=Math.max(ground[i],ground[i+1]-rise);
  for(let i=0;i<=n;i++){
    const r=Math.min(5,i,n-i);
    let sum=0;
    for(let j=-r;j<=r;j++)sum+=(r+1-Math.abs(j))*ground[i+j];
    grade[i]=sum/((r+1)*(r+1));
  }
  return {grade,at:cumulative.map(s=>s/step)};
}
export function survey(town,cm){
  const {roads,grid:[x0,z0,w,h,step],boundary}=town;
  const bounds=range(boundary);
  const lakes=town.lakes.map(l=>({...l,bounds:range(l.points)}));
  const shore=shoreGrade(lakes);
  function dem(x,z){
    const u=Math.max(1,Math.min(w-2.001,(x-x0)/step)),v=Math.max(1,Math.min(h-2.001,(z-z0)/step));
    const i=Math.floor(u),j=Math.floor(v),k=j*w+i,t=u-i;
    const row=n=>cubic(cm[n-1],cm[n],cm[n+1],cm[n+2],t);
    return cubic(row(k-w),row(k),row(k+w),row(k+2*w),v-j)*.01;
  }
  function lakeAt(x,z){
    for(const l of lakes){
      const b=l.bounds;
      if(x>=b[0] && z>=b[1] && x<=b[2] && z<=b[3] && inPolygon(l.points,x,z))return l;
    }
    return null;
  }
  const bins=new Map(),all=[];
  for(const road of roads){
    const {at,grade}=profile(road,dem);
    for(let i=1;i<road.points.length;i++){
      const [x,z]=road.points[i-1],[bx,bz]=road.points[i];
      const dx=bx-x,dz=bz-z,length2=dx*dx+dz*dz;
      if(length2<.01)continue;
      const s={x,z,dx,dz,inv:1/length2,r:road.width/2,road,grade,start:at[i-1],span:at[i]-at[i-1]};
      all.push(s);
      // Pad by 15m for a blend into the unsmoothed road shoulder.
      for(let u=Math.floor((Math.min(x,bx)-15)/24);u<=Math.floor((Math.max(x,bx)+15)/24);u++)
        for(let v=Math.floor((Math.min(z,bz)-15)/24);v<=Math.floor((Math.max(z,bz)+15)/24);v++){
          const k=u+v*2048;
          if(!bins.has(k))bins.set(k,[]);
          bins.get(k).push(s);
        }
    }
  }
  const project=(s,x,z)=>clip(((x-s.x)*s.dx+(z-s.z)*s.dz)*s.inv);
  function nearest(x,z,yaw=0){
    let dist=Infinity,chosen,cx=0,cz=0;
    function consider(list){
      for(const s of list){
        const u=project(s,x,z),ax=s.x+u*s.dx,az=s.z+u*s.dz,d=(x-ax)**2+(z-az)**2;
        if(d<dist){dist=d;chosen=s;cx=ax;cz=az;}
      }
    }
    const local=bins.get(key(x,z));
    if(local)consider(local);
    if(dist>15*15)consider(all);
    let angle=Math.atan2(-chosen.dx,-chosen.dz);
    if(Math.cos(angle-yaw)<0)angle+=Math.PI;
    return {x:cx,y:height(cx,cz),z:cz,yaw:angle%tau,distance:Math.sqrt(dist),name:chosen.road.name,width:chosen.road.width};
  }
  const lane={};
  const co=Math.cos(.09424778),si=Math.sin(.09424778);
  function plan(x,z,grade){
    let edge=15,r=0,across=0,y=0,slope=0,weight=0;
    const segments=bins.get(key(x,z));
    if(segments){
      for(const s of segments){
        const u=project(s,x,z),dx=s.x+s.dx*u-x,dz=s.z+s.dz*u-z;
        const d=Math.sqrt(dx*dx+dz*dz);
        if(d-s.r<edge){edge=d-s.r;r=s.r;across=dx*s.dz<dz*s.dx?-d:d;}
        if(grade && d<10){
          // Blend the grade of intersecting streets. A smooth falloff avoids
          // vertical steps at intersections and yields a mildly crowned road.
          const t=(1-smooth((d-2)/8))/(1+d*d*.18);
          const f=s.start+u*s.span,k=Math.min(f|0,s.grade.length-2);
          weight+=t;slope+=t*(mix(s.grade[k],s.grade[k+1],f-k)-.009*d*d);
        }
      }
    }
    let apron=20;
    if(grade)y=dem(x,z);
    if(weight)y=mix(y,slope/weight,1-smooth((edge+.2)/6));
    if(Math.abs(x)<22 && z>-23 && z<22){
      // Same front-yard grading, apron and downhill driveway as Exterior site.py.
      const a=((4.65-x)*co-(8.5+z)*si)/.3048;
      const b=((4.65-x)*si+(8.5+z)*co)/.3048;
      apron=Math.min(court(a,b),throat(a,b));
      if(grade){
        // Use the same garage approaches and driveway clearing as the walk.
        // Behind the cabin, prefer measured terrain to the artificially
        // levelled fire circle. That structure is absent in drive mode.
        const u=Math.floor(x),v=Math.floor(z),i=u+22+45*(v+23);
        const h=mix(mix(parcel[i],parcel[i+1],x-u),mix(parcel[i+45],parcel[i+46],x-u),z-v)*.001;
        const border=Math.min(22-Math.abs(x),23+z,22-z);
        const mask=smooth(border/5)*(1-smooth((z+3)/3)*smooth((4-x)/3));
        y=mix(y,h,mask);
      }
    }
    lane.edge=Math.min(edge,apron);lane.width=apron<edge?0:r;
    lane.y=y;lane.across=across;
    return lane;
  }
  function point(x,z){
    const p=plan(x,z,true);
    const lake=lakeAt(x,z);
    if(p.edge>1)p.y=shore(x,z,p.y,lake,p.edge);
    return p;
  }
  function surface(x,z){return plan(x,z,false).edge<=0?'asphalt':'grass';}
  // Match the diagonal of the one-metre tiles sampled under the wheels.
  function height(x,z){
    if(Number.isInteger(x)&&Number.isInteger(z))return point(x,z).y;
    const i=Math.floor(x),j=Math.floor(z),u=x-i,v=z-j;
    const b=point(i+1,j).y,c=point(i,j+1).y;
    return u+v<=1?point(i,j).y*(1-u-v)+b*u+c*v:
      point(i+1,j+1).y*(u+v-1)+b*(1-v)+c*(1-u);
  }
  function outside(x,z){
    if(x<x0+180 || x>x0+(w-1)*step-180 || z<z0+180 || z>z0+(h-1)*step-180)return true;
    return !inPolygon(boundary,x,z) && nearest(x,z).distance>58;
  }
  const spawn={x:8.70728569,z:-6.40198462,yaw:-.09424778};
  spawn.y=height(spawn.x,spawn.z);
  return {height,surface,elevation:dem,heightAt:height,surfaceAt:surface,nearest,bounds,roads,route:town.route,canopy:town.canopy,spawn,lakes:lakes.map(l=>l.points),water:lakes,
    inWater:(x,z)=>!!lakeAt(x,z)&&plan(x,z,false).edge>1,outside,point,edge:(x,z)=>plan(x,z,false).edge};
}
