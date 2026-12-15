import {test} from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import * as T from 'three';
import {groundMesh,waterMesh} from './terrain.js';
import {survey} from './survey.js';
const read=file=>readFileSync(new URL('../../../Website/media/smallwood/'+file,import.meta.url));
const b=read('height.bin');
const world=survey(JSON.parse(read('town.json')),new Int16Array(b.buffer,b.byteOffset,b.length/2));

test('Terrain LODs use exact shared borders, complete coverage and the near-field contact diagonal',()=>{
  const material=new T.MeshLambertMaterial();
  function mesh(x,z,step){
    const g=groundMesh(world,material,x,z,80,step).geometry;
    const pos=g.attributes.position,norm=g.attributes.normal,mark=g.attributes.corridor;
    const edges=new Map();
    for(let i=0;i<pos.count;i++){
      const X=pos.getX(i),Z=pos.getZ(i);
      assert.equal(pos.getY(i),Math.fround(world.height(X,Z)));
      if(X===x||X===x+80||Z===z||Z===z+80){
        edges.set(X+','+Z,[pos.getY(i),norm.getX(i),norm.getY(i),norm.getZ(i),
          mark.getX(i),mark.getY(i),mark.getZ(i)]);
      }
    }
    assert.equal(edges.size,4*80);
    const ids=g.index.array;
    let area=0;
    for(let i=0;i<ids.length;i+=3){
      const a=ids[i],b=ids[i+1],c=ids[i+2];
      const dx=pos.getX(b)-pos.getX(a),dz=pos.getZ(b)-pos.getZ(a);
      const du=pos.getX(c)-pos.getX(a),dv=pos.getZ(c)-pos.getZ(a);
      const cross=dz*du-dx*dv;
      assert(cross>0);
      area+=cross*.5;
      if(step===1&&i%111===0){
        const cx=(pos.getX(a)+pos.getX(b)+pos.getX(c))/3;
        const cz=(pos.getZ(a)+pos.getZ(b)+pos.getZ(c))/3;
        const actual=(pos.getY(a)+pos.getY(b)+pos.getY(c))/3;
        assert(Math.abs(actual-world.height(cx,cz))<.00001);
      }
    }
    assert.equal(area,6400);
    return edges;
  }
  const fine=mesh(-80,-80,1);
  for(const step of [1,2,4])for(const [x,z] of [[0,-80],[-80,0],[-160,-80],[-80,-160]]){
    const other=mesh(x,z,step);
    let n=0;
    for(const [key,value] of other)if(fine.has(key)){
      assert.deepEqual(value,fine.get(key));n++;
    }
    assert.equal(n,81);
  }
});

test('The rendered lake level and the collision surface meet along the surveyed shoreline',()=>{
  const material=new T.MeshPhongMaterial();
  for(const lake of world.water){
    const mesh=waterMesh(lake,material);
    const positions=mesh.geometry.attributes.position;
    const n=positions.count/3;
    for(let i=0;i<n;i++){
      assert.equal(positions.getY(i),Math.fround(lake.y));
      const lip=n+2*i;
      assert.equal(positions.getY(lip),positions.getY(i));
      assert.equal(positions.getX(lip+1),positions.getX(i));
      assert.equal(positions.getZ(lip+1),positions.getZ(i));
      assert(positions.getY(lip+1)<lake.y-.25);
    }
    let count=0,floating=0,coincident=0;
    for(let i=1;i<lake.points.length;i++){
      const [x,z]=lake.points[i-1],[x1,z1]=lake.points[i];
      const n=Math.ceil(Math.hypot(x1-x,z1-z)*2);
      for(let k=0;k<n;k++){
        const u=k/n,h=world.height(x+(x1-x)*u,z+(z1-z)*u)-lake.y;
        if(h<-.03)floating++;
        if(Math.abs(h)<.03)coincident++;
        count++;
      }
    }
    assert(floating/count<.005,'exposed water edge at '+lake.name);
    assert(coincident/count>.97,'shoreline drift at '+lake.name);
  }
});
