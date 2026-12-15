import {readFileSync} from 'node:fs';
import {strict as assert} from 'node:assert';
import test from 'node:test';
import {survey} from './smallwood/survey.js';

const read=path=>readFileSync(new URL('../../'+path,import.meta.url));
const terrain=read('Website/media/smallwood/height.bin');
const town=JSON.parse(read('Website/media/smallwood/town.json'));
const world=survey(town,new Int16Array(terrain.buffer,terrain.byteOffset,terrain.length/2));

test('The sampled ground and drivable grades agree with the parcel lidar returns',()=>{
  const lidar=read('Reference/lidar-parcel.csv').toString().trim().split('\n').slice(1);
  let count=0,raw=0,finished=0;
  for(const row of lidar){
    const [e,n,h,code,,inside,building]=row.split(',').map(Number);
    if(code!==2||!inside||building)continue;
    const x=e-516338,z=4612439-n,y=h-365;
    raw+=Math.abs(world.elevation(x,z)-y);
    finished+=Math.abs(world.height(x,z)-y);
    count++;
  }
  assert(count>=2000);
  assert(raw/count<.08,'Mean raw ground error '+raw/count+' m');
  assert(finished/count<.16,'Mean drivable ground error '+finished/count+' m');
});

test('The walking model and the driving mesh share the same sloping garage court and clearing',()=>{
  const file=read('Reindeer Trail.glb'),size=file.readUInt32LE(12);
  const doc=JSON.parse(file.subarray(20,20+size));
  const node=doc.nodes.find(n=>n.name.startsWith('Wooded terrain'));
  const limits=[[/weathered asphalt/i,.05],[/Driveway end/i,.025],[/Paved public road/i,.09]];
  for(const [name,limit] of limits){
    const part=doc.meshes[node.mesh].primitives.find(p=>name.test(doc.materials[p.material].name));
    const a=doc.accessors[part.attributes.POSITION],v=doc.bufferViews[a.bufferView];
    assert(a.count>=1000&&a.componentType===5126);
    let sum=0;
    for(let i=0;i<a.count;i++){
      const j=28+size+(v.byteOffset||0)+(a.byteOffset||0)+i*(v.byteStride||12);
      const x=file.readFloatLE(j),y=file.readFloatLE(j+4),z=file.readFloatLE(j+8);
      sum+=Math.abs(world.height(x,z)-y);
    }
    assert(sum/a.count<limit,'Mean error for '+name+' is '+sum/a.count+' m');
  }
});

test('The Mohican Trail crossing spans the channel in the bare-earth dataset',()=>{
  let lo=Infinity,hi=-Infinity,bed=Infinity;
  for(let z=546;z<=563;z+=.25){
    const road=world.nearest(-100,z);
    assert.equal(road.name,'Mohican Trl N');
    lo=Math.min(lo,road.y);hi=Math.max(hi,road.y);
    bed=Math.min(bed,world.elevation(road.x,road.z));
  }
  assert(hi-lo<.20,'The roadway undulates by '+(hi-lo)+' m');
  assert(lo-bed>1.8);
});
