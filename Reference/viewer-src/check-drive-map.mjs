import assert from 'node:assert/strict';
import {test} from 'node:test';
import {readFileSync} from 'node:fs';
import {survey} from './smallwood/survey.js';
import {drawMap,mapPoint} from './drive-map.js';

const data=file=>readFileSync(new URL('../../Website/media/smallwood/'+file,import.meta.url));
const bytes=data('height.bin');
const world=survey(JSON.parse(data('town.json')),new Int16Array(bytes.buffer,bytes.byteOffset,bytes.length/2));
const car={position:world.spawn,yaw:world.spawn.yaw};
globalThis.window={devicePixelRatio:2};
globalThis.Path2D=class {
  points=[];
  moveTo(x,y){this.points.push([x,y]);}
  lineTo(x,y){this.points.push([x,y]);}
  closePath(){}
};

function recording(width){
  const lines=[],labels=[],rotations=[],locations=[];
  const context={
    save(){},restore(){},setTransform(){},beginPath(){},moveTo(){},lineTo(){},closePath(){},
    arc(){},fill(){},fillRect(){},scale(){},strokeText(){},createLinearGradient(){return {addColorStop(){}};},
    translate(x,y){locations.push([x,y]);},
    rotate(angle){rotations.push(angle);},
    stroke(path){if(path)lines.push({path,color:this.strokeStyle});},
    fillText(name){labels.push(name);}
  };
  return {clientWidth:width,lines,labels,rotations,locations,
    getBoundingClientRect:()=>({left:31,top:70,width,height:width}),getContext:()=>context};
}

test('the town map projects the car and reverses taps at any pixel density',()=>{
  for(const size of [340,440,550]){
    const canvas=recording(size);
    drawMap(canvas,world,car,true);
    assert.equal(canvas.width,2*size);
    assert.equal(canvas.height,2*size);
    const [x,y]=canvas.locations.at(-1);
    const tap=mapPoint(canvas,world,{clientX:x+31,clientY:y+70});
    assert(Math.abs(tap.x-world.spawn.x)<1e-6 && Math.abs(tap.z-world.spawn.z)<1e-6);
    for(const label of ['N','Home','500 m','Mountain Lake','Gabriel Lake','Sicans Pond']){
      assert(canvas.labels.includes(label),label);
    }
    const nw=mapPoint(canvas,world,{clientX:31,clientY:70});
    const se=mapPoint(canvas,world,{clientX:size+31,clientY:size+70});
    for(const {points} of world.roads){
      assert(points.every(([x,z])=>x>nw.x&&x<se.x&&z>nw.z&&z<se.z));
    }
  }
});

test('both maps follow the complete surveyed route and direct the initial left turn',()=>{
  for(const expanded of [true,false]){
    const canvas=recording(expanded?440:148);
    drawMap(canvas,world,car,expanded);
    assert.deepEqual(canvas.lines.find(l=>l.color==='#ff8868').path.points,world.route);
    if(!expanded){
      const [a,b,c]=canvas.lines.at(-1).path.points;
      assert(b[0]<a[0] && b[0]<c[0],'First chevron should point west');
      assert.deepEqual(canvas.locations.at(-1),[74,74]);
      assert.equal(canvas.rotations[0],-world.spawn.yaw);
    }
  }
});

test('the small map keeps the house in view and clear of the vehicle',()=>{
  for(const [dx,dz] of [[0,0],[25,-25],[-40,40],[0,480],[600,-430]]){
    const canvas=recording(148);
    const position={x:world.spawn.x+dx,z:world.spawn.z+dz};
    drawMap(canvas,world,{position,yaw:Math.PI/2},false);
    const [x,y]=canvas.locations.at(-2),d=Math.hypot(x-74,y-74);
    assert(d>23 && d<64,'Home pin overlaps the truck or edge');
    assert.equal(canvas.rotations.at(-1),-Math.PI/2);
  }
});
