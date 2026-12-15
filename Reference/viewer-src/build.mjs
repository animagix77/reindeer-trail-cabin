import fs from 'node:fs/promises';
import {build} from 'esbuild';
import {fileURLToPath} from 'node:url';
import {createHash} from 'node:crypto';
import {gzipSync} from 'node:zlib';
import {modelPartBytes} from './model-loading.js';
import {tourAreas} from './tour-areas.js';
import path from 'node:path';
const args=process.argv.slice(2);
const website=args.at(-1)==='--website';
const drivePreview=args.at(-1)==='--drive-preview';
const web=website || args.at(-1)==='--web';
if(web||drivePreview) args.pop();
const [glbPath,requestedOut,referencePath]=args;
const outPath=website && requestedOut?path.join(path.dirname(requestedOut),'tour','index.html'):requestedOut;
if(!glbPath || !outPath || args.length>3) {console.error('Usage: node build.mjs MODEL.glb OUTPUT.html [REFERENCE_DIRECTORY] [--web | --website | --drive-preview]');process.exit(1);}
const base=path.dirname(fileURLToPath(import.meta.url));
const siteDir=path.resolve(base,'../../Website');
const glb=await fs.readFile(glbPath);
if(glb.length<20 || glb.readUInt32LE(0)!==0x46546c67 || glb.readUInt32LE(4)!==2 || glb.readUInt32LE(8)!==glb.length) throw Error('Expected a complete GLB v2 file');
const manifest=JSON.parse(glb.subarray(20,20+glb.readUInt32LE(12)).toString());
if([...(manifest.images||[]),...(manifest.buffers||[])].some(item=>item.uri && !item.uri.startsWith('data:'))) throw Error('The GLB has external dependencies. Please export a self-contained GLB.');
// The main cabin and offline file keep the legacy renderer. Fetch the native
// lake renderer only when a visitor opens the sled run on a capable browser.
let lakeModule=null;
if(web){
  const gpuBuild=await build({
    entryPoints:[path.join(base,'lake-gpu.js')],bundle:true,format:'esm',minify:true,
    legalComments:'inline',write:false,target:'es2022'
  });
  const code=gpuBuild.outputFiles[0].contents;
  const hash=createHash('sha256').update(code).digest('hex').slice(0,12);
  lakeModule='./lake-gpu-'+hash+'.js';
  await fs.mkdir(path.dirname(outPath),{recursive:true});
  await fs.writeFile(path.join(path.dirname(outPath),lakeModule),code);
}
// Predict each sample from the preceding row and column. Most differences
// fit in one byte. Separate low/high bytes so gzip compresses the high plane.
// Preserve the source pair as a fallback for browsers without gzip streams.
async function writeSurvey(dir){
  const source=path.join(siteDir,'media/smallwood');
  const town=await fs.readFile(path.join(source,'town.json'));
  const bytes=await fs.readFile(path.join(source,'height.bin'));
  const [,,w,h]=JSON.parse(town).grid,n=w*h;
  if(bytes.length!==2*n)throw Error('Smallwood height grid does not match town.json');
  const cm=new Int16Array(bytes.buffer,bytes.byteOffset,n);
  const packed=new Uint8Array(bytes.length);
  for(let i=0;i<n;i++){
    const left=i%w!==0,above=i>=w;
    const delta=cm[i]-(left?cm[i-1]:0)-(above?cm[i-w]:0)+(left&&above?cm[i-w-1]:0);
    const code=delta<0?-2*delta-1:2*delta;
    if(code>65535)throw Error('Smallwood elevation difference out of range');
    packed[i]=code&255;
    packed[n+i]=code>>>8;
  }
  const compressed=gzipSync(packed);
  const hash=b=>createHash('sha256').update(b).digest('hex').slice(0,16);
  const files={town:'town-'+hash(town)+'.json',packed:'height-'+hash(compressed)+'.bin',
    raw:'height.bin?v='+hash(bytes),width:w,height:h};
  await fs.mkdir(dir,{recursive:true});
  await fs.writeFile(path.join(dir,files.town),town);
  await fs.writeFile(path.join(dir,files.packed),compressed);
  return files;
}
const surveyFiles=website?await writeSurvey(path.join(path.dirname(requestedOut),'media/smallwood')):null;
// The web entry and the drive share Three.js. Keep the simulation and its
// embedded WASM in a separate, cacheable import until the visitor gets in.
const bundle=await build({entryPoints:[path.join(base,'viewer.js')],bundle:true,minify:true,
  ...(website ? {format:'esm',splitting:true,outdir:path.dirname(outPath),chunkNames:'tour-[name]-[hash]'} : {format:'iife'}),
  define:{CABIN_WEBSITE:String(website),CABIN_DRIVE_PREVIEW:String(drivePreview),CABIN_LAKE_MODULE:JSON.stringify(lakeModule),
    CABIN_SURVEY_FILES:JSON.stringify(surveyFiles)},
  legalComments:'inline',write:false,target:'es2022'});
const entry=website?bundle.outputFiles.find(f=>path.basename(f.path)==='viewer.js'):bundle.outputFiles[0];
for(const f of bundle.outputFiles)if(f!==entry)await fs.writeFile(f.path,f.contents);
const js=entry.text;
const licenseFiles=['three/LICENSE','cannon-es/LICENSE','peerjs/LICENSE','peerjs-js-binarypack/LICENSE','eventemitter3/LICENSE','sdp/LICENSE','webrtc-adapter/LICENSE.md','@msgpack/msgpack/LICENSE','@dimforge/rapier3d-compat/LICENSE'];
const licenses=await Promise.all(licenseFiles.map(async file=>file.split('/LICENSE')[0]+'\n'+await fs.readFile(path.join(base,'node_modules',file),'utf8')));
for(const family of ['Instrument-Sans','Instrument-Serif']){
  licenses.push(await fs.readFile(path.join(siteDir,'fonts',family+'-OFL.txt'),'utf8'));
}
const license=licenses.join('\n\n').replaceAll('*/','* /');
const refs=referencePath||path.join(base,'..');
const [aerialPhoto,satellitePhoto,mapVectors]=await Promise.all([
  fs.readFile(path.join(refs,'Property aerial.jpg')),
  fs.readFile(path.join(refs,'Neighborhood satellite.jpg')),
  fs.readFile(path.join(refs,'Map layers.json'),'utf8')
]);
const lines=JSON.parse(mapVectors);
for(const [layer,minPoints] of Object.entries({parcel:4,footprint:4,road:2})){
  const points=lines[layer];
  if(!Array.isArray(points) || points.length<minPoints ||
     !points.every(p=>Array.isArray(p) && p.length===2 && p.every(Number.isFinite))){
    throw Error('Invalid map coordinates for '+layer);
  }
}
const mapJSON=JSON.stringify({images:{
  aerial:'data:image/jpeg;base64,'+aerialPhoto.toString('base64'),
  satellite:'data:image/jpeg;base64,'+satellitePhoto.toString('base64')
},lines}).replaceAll('<','\\u003c');
const welcomePhoto=(await fs.readFile(path.join(base,'welcome-yard.webp'))).toString('base64');
const brandCss=await fs.readFile(path.join(siteDir,'brand.css'),'utf8');
const brandFile='brand-'+createHash('sha256').update(brandCss).digest('hex').slice(0,12)+'.css';
let brandStyles='<link rel="stylesheet" href="../'+brandFile+'">';
if(!website){
  // Keep the single-file tour usable offline.
  let css=brandCss;
  for(const match of [...css.matchAll(/url\("\.\/(fonts\/[^"]+\.woff2)"\)/g)]){
    const font=await fs.readFile(path.join(siteDir,match[1]));
    css=css.replace(match[0],'url(data:font/woff2;base64,'+font.toString('base64')+')');
  }
  brandStyles='<style>'+css+'</style>';
}
const mobileStyles=await Promise.all(['mobile-walk.css','mobile-welcome.css','mobile-panels.css',...(website||drivePreview?['drive.css']:[])].map(file=>fs.readFile(path.join(base,file),'utf8')));
let template=(await fs.readFile(path.join(base,'template.html'),'utf8'))
  .replace('%%BRAND_STYLES%%',()=>brandStyles)
  .replace('%%MOBILE_STYLES%%',()=>mobileStyles.join('\n'));
if(website)template=template.replace('<script>%%JS%%','<script type="module">%%JS%%');
const homeAnchor=(label)=>'<a class="cabin-site-link" href="../">'+label+'</a>';
template=template.replaceAll('%%CABIN_URL%%',website?'../':'https://reindeertrail.com/')
  .replaceAll('%%CABIN_NAME%%',website?homeAnchor('The Reindeer Trail'):'The Reindeer Trail')
  .replace('%%CABIN_HOME%%',website?homeAnchor('Return to the cabin website'):'');
const modelDir=website?path.dirname(requestedOut):path.dirname(outPath);
if(website){
  const homepage=await fs.readFile(path.join(siteDir,'index.html'),'utf8');
  await fs.cp(siteDir,modelDir,{recursive:true,filter:file=>!path.basename(file).startsWith('.')});
  // Both entry points must load the same revision of the control styles.
  await fs.writeFile(path.join(modelDir,brandFile),brandCss);
  await fs.writeFile(requestedOut,homepage.replace(/href="\.\/brand\.css(?:\?[^"]*)?"/,'href="./'+brandFile+'"'));
  await fs.copyFile(path.resolve(base,'../../CNAME'),path.join(modelDir,'CNAME'));
  // The overview viewer loads only when a visitor opens the cabin cutaway.
  await build({entryPoints:[path.join(base,'cabin-cutaway.js')],bundle:true,format:'esm',minify:true,
    legalComments:'inline',target:'es2022',outfile:path.join(modelDir,'media/cabin-cutaway-viewer.js'),
    banner:{js:'/* '+licenses[0]+' */'}});
  const aliases=Object.entries(tourAreas).flatMap(([key,area])=>[key,area.slug,...area.aliases]);
  const router=`(() => {
    const [scene, query] = location.hash.slice(1).split('?');
    if (${JSON.stringify(aliases)}.includes(scene) || new URLSearchParams(query).has('room')) {
      location.replace('./tour/' + location.search + location.hash);
    }
  })();`;
  await fs.writeFile(path.join(modelDir,'tour-links.js'),router);
  await fs.mkdir(path.dirname(outPath),{recursive:true});
}
if(web){
  const parts=[];
  for(let start=0;start<glb.length;start+=modelPartBytes){
    const chunk=glb.subarray(start,start+modelPartBytes);
    const digest=createHash('sha256').update(chunk).digest('hex');
    const name='scene-'+digest+'.bin';
    await fs.writeFile(path.join(modelDir,name),chunk);
    parts.push(website?'../'+name:name);
  }
  template=template.replace('id="model">%%GLB%%','id="model" data-parts="'+parts.join(' ')+'" data-bytes="'+glb.length+'">');
}
if(drivePreview){
  // A double-clickable build for local demos. No server, module downloads,
  // web fonts or relative texture URLs are required to get the LC100 moving.
  const assets=['drive/lc100.glb','characters/doe.glb','smallwood/town.json',
    'smallwood/height.bin','smallwood/asphalt.jpg','smallwood/duff.jpg',
    'smallwood/turf.jpg','smallwood/hardwoods.png','smallwood/credits.txt'];
  let embedded='';
  for(const name of assets){
    const file=await fs.readFile(path.join(siteDir,'media',name));
    embedded+='<script type="application/octet-stream" id="drive-asset-'+name+'">'+file.toString('base64')+'</script>';
  }
  template=template.replace('<script>%%JS%%',()=>embedded+'<script>%%JS%%');
}
const html=template.replace('%%WELCOME_PHOTO%%',()=>welcomePhoto).replace('%%MAP%%',()=>mapJSON).replace('%%GLB%%',()=>glb.toString('base64')).replace('%%JS%%',()=>('/* '+license+' */\n'+js).replace(/<\/script/gi,'<\\/script'));
await fs.writeFile(outPath,html);
console.log(path.resolve(outPath));
