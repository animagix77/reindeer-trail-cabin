import * as T from 'three';
import {roadsides} from './roadsides.js';
import {survey} from './survey.js';
import {cabinShell,parcels,size,key} from './village.js';
import {forest,groveMaterials,scenery} from './woods.js';
import {distantLand,landscape,waterMesh,groundMesh} from './terrain.js';

// Invert build.mjs's signed elevation predictor. The grid remains centimetre
// accurate, identical to height.bin, while the road tour transfers fewer bytes.
async function loadHeights(read,files){
  if(files && typeof DecompressionStream==='function'){
    try{
      const response=await read(files.packed);
      const stream=response.body.pipeThrough(new DecompressionStream('gzip'));
      const bytes=new Uint8Array(await new Response(stream).arrayBuffer());
      const w=files.width,n=w*files.height;
      if(bytes.length!==2*n)throw Error('Incomplete compressed elevation data');
      const cm=new Int16Array(n);
      for(let i=0;i<n;i++){
        const code=bytes[i]|(bytes[n+i]<<8);
        const delta=(code>>>1)^-(code&1);
        const left=i%w!==0,above=i>=w;
        cm[i]=delta+(left?cm[i-1]:0)+(above?cm[i-w]:0)-(left&&above?cm[i-w-1]:0);
      }
      return cm;
    }catch{
      // Fall through to the original grid if the browser can't stream gzip.
    }
  }
  return new Int16Array(await (await read(files?.raw??'height.bin')).arrayBuffer());
}

export async function createSmallwood(scene,options={}){
  const base=String(options.base??'./media/smallwood/').replace(/\/?$/,'/');
  const url=options.assetUrl??(name=>base+name);
  const loader=new T.TextureLoader();
  async function read(name){
    const response=await fetch(url(name));
    if(!response.ok)throw new Error('Smallwood '+name+' ('+response.status+')');
    return response;
  }
  async function texture(file){
    const map=await loader.loadAsync(url(file));
    map.colorSpace=T.SRGBColorSpace;
    if(file.endsWith('.jpg')){map.wrapS=map.wrapT=T.RepeatWrapping;map.anisotropy=4;}
    return map;
  }
  const files=options.assetUrl||typeof CABIN_SURVEY_FILES==='undefined'?null:CABIN_SURVEY_FILES;
  const [town,heights,asphalt,duff,turf,hardwoods]=await Promise.all([
    read(files?.town??'town.json').then(r=>r.json()),loadHeights(read,files),texture('asphalt.jpg'),
    texture('duff.jpg'),texture('turf.jpg'),texture('hardwoods.png')
  ]);
  if(heights.length!==town.grid[2]*town.grid[3])throw Error('Incomplete Smallwood elevation data');
  return buildSmallwood(scene,town,heights,{asphalt,duff,turf,hardwoods},options);
}

export function buildSmallwood(scene,town,heights,maps,{season={},snow=0,weather='clear',cabin}={}){
  const world=survey(town,heights);
  const group=new T.Group();
  group.name='Smallwood · Sullivan County';
  const shell=cabinShell(cabin,snow);
  const {grid,colliders}=parcels(town,world,shell.group.children.length>0);
  const woodland=forest(world,grid);
  const color={autumn:0,spring:0,winter:0,...season};
  const {ground,lake,time}=landscape(maps,color,snow,weather);
  const materials=groveMaterials(maps.hardwoods,color,snow,time);
  const roadside=roadsides(world,colliders);
  const lakes=world.water.map(l=>waterMesh(l,lake));
  const horizon=distantLand(world,snow);
  group.add(shell.group,...lakes,horizon.mesh);
  const cells=new Map();
  let lastX=Infinity,lastZ=Infinity,jobs=[];
  function remove(group){
    group.removeFromParent();
    group.traverse(o=>o.geometry?.dispose());
  }
  function schedule(x,z){
    lastX=x;lastZ=z;
    horizon.move(x,z);
    jobs=[];
    const keep=new Set();
    const cx=Math.floor(x/size),cz=Math.floor(z/size);
    for(let i=cx-5;i<=cx+5;i++)for(let j=cz-5;j<=cz+5;j++){
      const distance=Math.hypot((i+.5)*size-x,(j+.5)*size-z);
      // Even at the lightest snowfall the fog is opaque by 190 m.
      // Retain a tile for the diagonal, camera boom and streaming margin.
      if(distance>(snow?290:404))continue;
      const id=key(i,j),current=cells.get(id)?.level;
      keep.add(id);
      const level=distance<(current===1?144:118)?1:distance<(current===2?235:211)?2:4;
      if(current!==level)jobs.push({i,j,level,id,distance});
    }
    for(const [id,tile] of cells)if(!keep.has(id)){
      remove(tile.group);
      woodland.release(id);
      cells.delete(id);
    }
    jobs.sort((a,b)=>b.distance-a.distance);
  }
  function update(x,z,seconds=0){
    time.value=seconds;
    shell.group.visible=x*x+z*z<340*340;
    if((lastX-x)**2+(lastZ-z)**2>12*12)schedule(x,z);
    // Fill the foreground synchronously on spawn or reset. Stream subsequent
    // tiles in order of proximity, retaining the old LOD until its replacement.
    const start=performance.now();
    while(jobs.length){
      if(jobs[jobs.length-1].distance>166 && performance.now()-start>3.5)break;
      const {i,j,id,level}=jobs.pop();
      const tile=scenery(grid,woodland,i,j,level,materials,color,snow,roadside);
      tile.add(groundMesh(world,ground,i*size,j*size,size,level));
      if(cells.has(id))remove(cells.get(id).group);
      cells.set(id,{level,group:tile});
      group.add(tile);
    }
  }
  function dispose(){
    group.removeFromParent();
    shell.dispose();
    remove(horizon.mesh);
    horizon.mesh.material.dispose();
    for(const tile of cells.values())remove(tile.group);
    for(const mesh of lakes)remove(mesh);
    const textures=new Set(Object.values(maps));
    for(const material of [ground,lake,roadside.material,...Object.values(materials)]){
      if(material.map)textures.add(material.map);
      material.dispose();
    }
    for(const texture of textures)texture.dispose();
    cells.clear();woodland.clear();jobs=[];
  }
  update(world.spawn.x,world.spawn.z,0);
  scene.add(group);
  return {...world,colliders,nearbyTrees:woodland.nearbyTrees,update,dispose};
}
