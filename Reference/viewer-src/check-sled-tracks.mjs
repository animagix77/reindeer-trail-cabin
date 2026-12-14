import test from 'node:test';
import assert from 'node:assert/strict';
import {createSledTracks} from './sled-tracks.js';
import {createSledSpray} from './sled-spray.js';
import {PerspectiveCamera} from 'three';

function sample(tracks,x,d){
  const {data,width,height}=tracks.texture.image;
  const col=Math.floor((x-tracks.uv.x)*tracks.uv.z*width);
  const row=Math.floor((d-tracks.uv.y)*tracks.uv.w*height);
  return data.slice(4*(row*width+col),4*(row*width+col)+3);
}
test('two runner grooves and their displaced edges follow a moving sled',()=>{
  const tracks=createSledTracks();
  tracks.beginRun(0,0);
  tracks.record(0,0,0);
  tracks.flush();
  assert.equal(tracks.texture.updateRanges.length,0);
  tracks.record(0,3,0);
  for(let d=.5;d<3;d+=.09){
    assert.ok(sample(tracks,-.14,d)[0]>200);
    assert.ok(sample(tracks,.14,d)[0]>200);
    assert.deepEqual([...sample(tracks,0,d)],[0,0,255]);
    assert.ok(sample(tracks,.20,d)[1]>150);
    assert.deepEqual([...sample(tracks,.35,d)],[0,0,0]);
  }
  tracks.flush();
  const ranges=tracks.texture.updateRanges;
  assert.ok(ranges.length>0 && ranges.length<100);
  assert.ok(ranges.every(({start,count})=>start%4===0 && count%4===0 && count<80));
});
test('replays keep previous runs, with no line drawn across the reset',()=>{
  const tracks=createSledTracks(),pixels=tracks.texture.image.data;
  tracks.beginRun(0,0);
  tracks.record(0,3,0);
  tracks.beginRun(5,1,Math.PI/2);
  tracks.record(7,1,Math.PI/2);
  assert.ok(sample(tracks,0.14,2)[0]>200);
  assert.ok(sample(tracks,6,1.14)[0]>200);
  assert.ok(sample(tracks,6,.86)[0]>200);
  assert.deepEqual([...sample(tracks,3,2)],[0,0,0]);
  const first=pixels.slice();
  tracks.beginRun(5,1,Math.PI/2);
  tracks.record(7,1,Math.PI/2);
  assert.equal(tracks.texture.image.data,pixels);
  assert.deepEqual(first,pixels);
});
test('sideways slip sweeps the shell footprint across the snow',()=>{
  const tracks=createSledTracks();
  tracks.beginRun(0,1,0);
  tracks.record(1,1,0);
  // The shell still points downhill while its velocity carries it across-slope.
  assert.ok(sample(tracks,.5,1)[2]>200);
  assert.ok(sample(tracks,.5,1.29)[2]>45);
  assert.equal(sample(tracks,.5,1.53)[2],0);
});
test('skids pile snow on the leading edge and braking widens both ridges',()=>{
  const tracks=createSledTracks();
  tracks.beginRun(0,0);
  tracks.record(0,2,0,1,0);
  assert.ok(sample(tracks,.257,1)[1]>180);
  assert.equal(sample(tracks,-.257,1)[1],0);
  tracks.record(0,4,0,0,1);
  for(const x of [-.257,.257])assert.ok(sample(tracks,x,3)[1]>180);
});
test('runner spray follows the load, stays bounded, and clears between runs',()=>{
  const spray=createSledSpray(()=>0,32);
  const camera=new PerspectiveCamera(),motion={vx:0,vd:8,skid:0,brake:0,heading:0};
  const range=spray.mesh.geometry.drawRange;
  spray.update(1/30,0,.38,motion,camera);
  const cruising=range.count;
  assert.ok(cruising>0);
  spray.reset();
  assert.ok(!spray.mesh.visible && range.count===0);
  motion.brake=1;
  spray.update(1/30,0,.38,motion,camera);
  assert.ok(range.count>cruising);
  for(let i=0;i<40;i++){
    spray.update(1/20,0,.38,motion,camera);
    assert.ok(range.count<=32*6);
  }
  const {position,color}=spray.mesh.geometry.attributes;
  assert.ok(position.array.every(Number.isFinite) && color.array.every(Number.isFinite));
  motion.vd=0;
  for(let i=0;i<3;i++)spray.update(.25,0,.38,motion,camera);
  assert.ok(!spray.mesh.visible && range.count===0);
});
