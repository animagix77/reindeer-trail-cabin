// Read Blender's GLB on Node without creating a browser image decoder.
// Geometry, skins, animation data and the original embedded images stay intact.
import fs from 'node:fs/promises';
import {GLTFLoader} from 'three/addons/loaders/GLTFLoader.js';

function serialize(manifest,data){
  const raw=Buffer.from(JSON.stringify(manifest));
  const size=Math.ceil(raw.length/4)*4;
  const header=Buffer.alloc(20+size+8,32);
  header.write('glTF');header.writeUInt32LE(2,4);header.writeUInt32LE(header.length+data.length,8);
  header.writeUInt32LE(size,12);header.write('JSON',16);raw.copy(header,20);
  header.writeUInt32LE(data.length,20+size);header.write('BIN\0',24+size);
  return Buffer.concat([header,data]);
}

export async function readHiker(url){
  const bytes=await fs.readFile(url);
  const split=20+bytes.readUInt32LE(12);
  const manifest=JSON.parse(bytes.subarray(20,split)),bin=bytes.subarray(split+8);
  const decoded={...manifest,materials:manifest.materials.map(()=>({}))};
  delete decoded.textures;delete decoded.images;delete decoded.samplers;
  const source=serialize(decoded,bin);
  const gltf=await new GLTFLoader().parseAsync(source.buffer.slice(source.byteOffset,source.byteOffset+source.byteLength),'');
  return {gltf,manifest,bin,write:dest=>fs.writeFile(dest,serialize(manifest,bin))};
}
