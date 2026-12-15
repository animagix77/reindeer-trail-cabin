// North is up. The cabin, road survey and simulation all use east +x, south +z.
const ground='#142e27',cream='#f6ebcf',ochre='#ffc65a',coral='#ff8868';
const layers=new WeakMap();

function townFrame(world){
  const [west,north,east,south]=world.bounds;
  // The centerline survey includes the approaches just beyond the town limit.
  return {x:(west+east)/2,z:(north+south)/2,span:Math.max(east-west,south-north)*1.14};
}

export function mapPoint(canvas,world,event){
  const {left,top,width,height}=canvas.getBoundingClientRect();
  const {x,z,span}=townFrame(world);
  return {x:x+((event.clientX-left)/width-.5)*span,z:z+((event.clientY-top)/height-.5)*span};
}

// Draw relief from the same elevation samples as the tires. Prepare the lines
// once for the full map and keep the moving inset free of extra detail.
function contours(world){
  const lines=new Path2D();
  if(!world.height)return lines;
  const {x,z,span}=townFrame(world),n=96,step=span/n;
  const west=Math.round(x-span/2),north=Math.round(z-span/2);
  const row=j=>Array.from({length:n+1},(_,i)=>world.height(Math.round(west+i*step),Math.round(north+j*step)));
  let above=row(10);
  for(let j=11;j<=n-10;j++){
    const below=row(j);
    for(let i=1;i<=n;i++){
      const a=above[i-1],b=above[i],c=below[i],d=below[i-1];
      const x0=west+(i-1)*step,z0=north+(j-1)*step;
      for(let h=Math.ceil(Math.min(a,b,c,d)/15)*15;h<Math.max(a,b,c,d);h+=15){
        let start=true;
        function vertex(u,v){
          const px=x0+step*u,pz=z0+step*v;
          if(start)lines.moveTo(px,pz);else lines.lineTo(px,pz);
          start=!start;
        }
        if((a>h)!==(b>h))vertex((h-a)/(b-a),0);
        if((b>h)!==(c>h))vertex(1,(h-b)/(c-b));
        if((c>h)!==(d>h))vertex((h-d)/(c-d),1);
        if((d>h)!==(a>h))vertex(0,(h-a)/(d-a));
      }
    }
    above=below;
  }
  return lines;
}

// Space chevrons by distance along the road, independent of the number of
// survey vertices on a bend. The first inset chevron marks the left turn.
function directions(route,distance,spacing,radius){
  const arrows=new Path2D();
  for(let i=1;i<route.length;i++){
    const [x,z]=route[i-1],dx=route[i][0]-x,dz=route[i][1]-z,length=Math.hypot(dx,dz);
    while(distance<length){
      const a=x+dx*distance/length,b=z+dz*distance/length;
      const u=dx*radius/length,v=dz*radius/length;
      arrows.moveTo(a-u*.6+v,b-v*.6-u);
      arrows.lineTo(a+u*.6,b+v*.6);
      arrows.lineTo(a-u*.6-v,b-v*.6+u);
      distance+=spacing;
    }
    distance-=length;
  }
  return arrows;
}

function strokes(world){
  if(layers.has(world))return layers.get(world);
  const roads=new Map(),lakes=new Path2D();
  function trace(path,points){
    path.moveTo(...points[0]);
    for(let i=1;i<points.length;i++)path.lineTo(...points[i]);
  }
  for(const {width,points} of world.roads){
    if(!roads.has(width))roads.set(width,new Path2D());
    trace(roads.get(width),points);
  }
  for(const ring of world.lakes){trace(lakes,ring);lakes.closePath();}
  const paths={roads:[...roads].sort((a,b)=>a[0]-b[0]),lakes};
  if(world.route?.length){
    paths.loop=new Path2D();
    trace(paths.loop,world.route);
    paths.local=directions(world.route,61,87,7.6);
    paths.town=directions(world.route,355,635,35);
  }
  layers.set(world,paths);
  return paths;
}

function dot(ctx,x,y,r,color){
  ctx.beginPath();ctx.arc(x,y,r,0,2*Math.PI);ctx.fillStyle=color;ctx.fill();
}
function label(ctx,text,x,y,font,color){
  ctx.font=font;ctx.textAlign='center';ctx.textBaseline='middle';
  ctx.lineWidth=3;ctx.strokeStyle=ground;ctx.strokeText(text,x,y);
  ctx.fillStyle=color;ctx.fillText(text,x,y);
}

function home(ctx,x,y,carX,carY,size,expanded){
  const half=size/2,dx=x-half,dy=y-half,distance=Math.hypot(dx,dy);
  const separation=Math.hypot(x-carX,y-carY);
  const radius=half-(Math.abs(dx)<.24*distance && dy<0?34:13);
  const offMap=!expanded && distance>radius;
  if(offMap){
    x=half+radius*dx/distance;y=half+radius*dy/distance;
  }else if(separation<24){
    // Leader keeps the house visible beside the heading arrow at ignition.
    ctx.beginPath();ctx.moveTo(x,y);
    if(separation<2){x+=18;y-=18;}
    else{x=carX+24*(x-carX)/separation;y=carY+24*(y-carY)/separation;}
    ctx.lineTo(x,y);ctx.strokeStyle=cream;ctx.lineWidth=1.5;ctx.stroke();
  }
  dot(ctx,x,y,10.5,ground);
  dot(ctx,x,y,9,cream);
  ctx.save();ctx.translate(x,y);
  ctx.beginPath();ctx.moveTo(-6,0);ctx.lineTo(0,-5.5);ctx.lineTo(6,0);
  ctx.lineTo(4,0);ctx.lineTo(4,4.5);ctx.lineTo(-4,4.5);ctx.lineTo(-4,0);
  ctx.closePath();ctx.fillStyle=ground;ctx.fill();
  ctx.fillStyle=cream;ctx.fillRect(-1.2,1,2.4,3.5);
  ctx.restore();
  if(expanded)label(ctx,'Home',x-24,y-12,'600 12px system-ui',cream);
}

function heading(ctx,x,y,yaw){
  ctx.save();
  ctx.translate(x,y);ctx.rotate(-yaw);
  dot(ctx,0,0,14,'#132c25a8');
  ctx.beginPath();ctx.moveTo(0,-11);ctx.lineTo(8,8);ctx.lineTo(0,5);ctx.lineTo(-8,8);ctx.closePath();
  ctx.lineWidth=3;ctx.strokeStyle=ground;ctx.stroke();
  ctx.fillStyle=ochre;ctx.fill();
  ctx.restore();
}

export function drawMap(canvas,world,car,expanded){
  const width=canvas.clientWidth;
  if(!width)return;
  const size=Math.max(width,expanded?340:120);
  const pixels=Math.round(width*Math.min(3,window.devicePixelRatio||1));
  if(canvas.width!==pixels || canvas.height!==pixels)canvas.width=canvas.height=pixels;
  const ctx=canvas.getContext('2d'),ratio=pixels/size;
  const frame=expanded?townFrame(world):{x:car.position.x,z:car.position.z,span:300};
  const scale=size/frame.span,half=size/2;
  const X=x=>half+(x-frame.x)*scale,Z=z=>half+(z-frame.z)*scale;
  const paths=strokes(world);
  ctx.save();ctx.setTransform(ratio,0,0,ratio,0,0);
  ctx.lineCap=ctx.lineJoin='round';
  ctx.fillStyle=ground;ctx.fillRect(0,0,size,size);
  ctx.save();ctx.translate(half,half);ctx.scale(scale,scale);ctx.translate(-frame.x,-frame.z);
  if(expanded){
    paths.relief??=contours(world);
    const ink=ctx.createLinearGradient(0,frame.z-frame.span/2,0,frame.z+frame.span/2);
    for(const t of [.105,.21,.79,.895])ink.addColorStop(t,t<.2||t>.8?'#92bca300':'#92bca32f');
    ctx.lineWidth=.84/scale;ctx.strokeStyle=ink;ctx.stroke(paths.relief);
  }
  ctx.fillStyle='#377a77';ctx.fill(paths.lakes);
  ctx.strokeStyle='#8fbdb0';ctx.lineWidth=(expanded ? .85 : 1.5)/scale;ctx.stroke(paths.lakes);
  for(const [width,path] of paths.roads){
    ctx.lineWidth=expanded?(width>=7?2.1:width<5 ? .85 : 1.15)/scale:width;
    ctx.strokeStyle=width>=7?cream:expanded?'#dfd9bdda':'#ede1bf';
    ctx.stroke(path);
  }
  if(paths.loop){
    const line=expanded?2.9:5.3,arrows=expanded?paths.town:paths.local;
    ctx.lineWidth=(line+2)/scale;ctx.strokeStyle=ground;ctx.stroke(paths.loop);
    ctx.lineWidth=line/scale;ctx.strokeStyle=coral;ctx.stroke(paths.loop);
    ctx.lineWidth=3.3/scale;ctx.strokeStyle=ground;ctx.stroke(arrows);
    ctx.lineWidth=1.7/scale;ctx.strokeStyle=cream;ctx.stroke(arrows);
  }
  ctx.restore();

  if(expanded){
    for(const name of ['Foster Rd','State Route 17B']){
      const road=world.roads.find(r=>r.name===name);
      if(!road)continue;
      const [x,z]=road.points[0],[endX,endZ]=road.points.at(-1);
      label(ctx,name,X((x+endX)/2),Z((z+endZ)/2)-21,'600 10px system-ui',cream);
    }
    for(const {name,bounds:[west,north,east,south]} of world.water||[]){
      if(!name)continue;
      const mid=X((west+east)/2),sign=name==='Gabriel Lake'?-1:1;
      const edge=Z(sign<0?north:south);
      const y=edge+sign*(name==='Sicans Pond'?12:name==='Mountain Lake'?size*.107:31);
      ctx.beginPath();ctx.moveTo(mid,edge);ctx.lineTo(mid,y-sign*8);
      ctx.strokeStyle='#bfe7daaf';ctx.lineWidth=1;ctx.stroke();
      label(ctx,name,mid,y,'italic 13px Georgia, serif','#bfe7da');
    }
    label(ctx,'N',26,18,'bold 12px system-ui',cream);
    ctx.beginPath();ctx.moveTo(26,27);ctx.lineTo(32,46);ctx.lineTo(26,42);ctx.lineTo(20,46);
    ctx.closePath();ctx.fillStyle=cream;ctx.fill();
    const x=18,y=size-17,length=500*scale;
    ctx.beginPath();ctx.moveTo(x,y-5);ctx.lineTo(x,y);ctx.lineTo(x+length,y);ctx.lineTo(x+length,y-5);
    ctx.strokeStyle=cream;ctx.lineWidth=1.6;ctx.stroke();
    label(ctx,'500 m',x+length/2,y-14,'600 11px system-ui',cream);
  }else{
    dot(ctx,half,13,9,ground);
    label(ctx,'N',half,13,'bold 11px system-ui',cream);
  }
  const x=X(car.position.x),y=Z(car.position.z);
  home(ctx,X(world.spawn.x),Z(world.spawn.z),x,y,size,expanded);
  heading(ctx,x,y,car.yaw);
  ctx.restore();
}
