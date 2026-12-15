import {drawMap,mapPoint} from './drive-map.js';

// One coordinate frame for the physics, the two cameras and the town atlas.
// A new set of inputs is created for every visit so no held key can survive exit.
const movement={ArrowLeft:'left',ArrowRight:'right',ArrowUp:'gas',ArrowDown:'reverse',
  KeyA:'left',KeyD:'right',KeyW:'gas',KeyS:'reverse',Space:'hold'};
const shortcuts={KeyC:'camera',KeyN:'snow',KeyH:'lights',KeyL:'range',KeyX:'lock',KeyR:'reset',KeyM:'map',KeyB:'audio'};
const icons={
  camera:'M3 7h4l2-3h6l2 3h4v13H3Z M16 13a4 4 0 1 1-8 0 4 4 0 1 1 8 0',
  snow:'M12 2V22M9 4L12 7 15 4M9 20L12 17 15 20M3.34 7L20.66 17M3.34 17L20.66 7M4 11L7.67 9.5 7.5 5.5M16.5 18.5L16.33 14.5 20 13M4 13L7.67 14.5 7.5 18.5M16.5 5.5L16.33 9.5 20 11',
  lights:'M13 5Q7 12 13 19Q22 19 22 12T13 5 M7 6 2 8M6 11 1 13M7 16 2 18',
  audio:'M3 9H7L12 5V19L7 15H3Z M16 9Q19 12 16 15M19 6Q25 12 19 18',
  reset:'M4 11a8 8 0 1 1 2 6 M4 4v7h7',
  left:'M16 5 8 12l8 7',right:'M8 5l8 7-8 7',gas:'M5 16l7-8 7 8',reverse:'M5 8l7 8 7-8'
};
const icon=id=>'<svg viewBox="0 0 24 24" aria-hidden="true"><path d="'+icons[id]+'"/></svg>';
const btn=(id,label,text=icon(id))=>'<button type="button" data-action="'+id+'" title="'+label+'" aria-label="'+label+'">'+text+'</button>';
// Only offer a turn when moving along the marked loop in its signed
// direction. A lane running alongside the route must not trigger guidance.
export function loopCues(world){
  const route=world.route||[],legs=[];
  let length=0;
  for(let i=1;i<route.length;i++){
    const [x,z]=route[i-1],dx=route[i][0]-x,dz=route[i][1]-z;
    const d=Math.hypot(dx,dz);
    if(d<.05)continue;
    legs.push({x,z,u:dx/d,v:dz/d,d,at:length});
    length+=d;
  }
  const cues=[];
  for(let i=1;i<legs.length;i++){
    const a=legs[i-1],b=legs[i];
    const turn=Math.atan2(a.v*b.u-a.u*b.v,a.u*b.u+a.v*b.v);
    if(Math.abs(turn)<1.05)continue;
    const street=world.nearest(b.x+b.u*b.d*.5,b.z+b.v*b.d*.5).name;
    const kind=Math.abs(turn)>2.2?'Sharp ':'';
    cues.push({at:b.at,label:kind+(turn>0?'Left':'Right')+' · '+street});
  }
  return (x,z,yaw)=>{
    let best=6.5,progress;
    for(const leg of legs){
      const tx=x-leg.x,tz=z-leg.z;
      if(Math.abs(tx)>leg.d+best||Math.abs(tz)>leg.d+best)continue;
      const m=Math.min(leg.d,Math.max(0,leg.u*tx+leg.v*tz));
      const error=Math.hypot(tx-leg.u*m,tz-leg.v*m);
      if(error>=best)continue;
      best=error;
      progress=-Math.sin(yaw)*leg.u-Math.cos(yaw)*leg.v>.57?leg.at+m:null;
    }
    if(progress==null)return '';
    const next=cues.find(c=>c.at>=progress);
    if(!next||next.at-progress>62)return '';
    const feet=Math.round((next.at-progress)*3.28084/10)*10;
    return next.label+(feet>20?' · '+feet+' ft':'');
  };
}

export function drivePanel(panel){
  const loading=panel.querySelector('.sw-loading');
  loading.querySelector('p').textContent='Preparing the roads and terrain…';
  const hud=document.createElement('div');
  hud.className='sw-hud';
  hud.innerHTML=`
    <canvas id="road-view" tabindex="0" aria-label="Drive through Smallwood. Drag to look around."></canvas>
    <div class="drive-shade"></div>
    <header><div><div class="sw-tag">Smallwood &nbsp; / &nbsp; New York</div><h1>E Reindeer Trl</h1></div>
      <nav aria-label="Drive controls">
        ${btn('camera','Switch camera (C)')}${btn('lights','Headlights (H)')}${btn('snow','Snowfall (N)')}${btn('audio','Engine sound (B)')}
        ${btn('reset','Recover on nearest road (R)')}${btn('exit','Return to cabin (Esc)','Return to cabin')}
      </nav>
    </header>
    <div class="sw-turn" hidden></div>
    <aside aria-label="Town map">
      <h2>Smallwood</h2>
      <button type="button" data-action="map" aria-label="Open map (M)" aria-expanded="false"><canvas></canvas></button>
      <p><em>Mountain Lake loop · 3.05 mi</em><br>Choose a spot to start on the nearest road.</p>
      <div>${btn('home','Start at the cabin','Driveway')}${btn('resume','Resume drive','Resume')}</div>
      <a href="../media/smallwood/credits.txt" target="_blank" rel="noopener">Map sources</a>
    </aside>
    <div class="sw-dash">
      <div class="sw-readout"><b>0</b><div><span>MPH</span><strong>D1</strong></div></div>
      <div class="sw-meter"><i></i></div>
      <div class="sw-drive">${btn('range','Toggle low range (L)','4HI')}${btn('lock','Center differential lock (X)','DIFF')}</div>
    </div>
    <div class="sw-guide"><span><kbd>W</kbd> Gas</span><span><kbd>S</kbd> Brake / reverse</span>
      <span><kbd>A</kbd> <kbd>D</kbd> Steer</span><span><kbd>Space</kbd> Handbrake</span><span><kbd>M</kbd> Map</span></div>
    <div class="sw-pads">
      ${['left','right','hold','reverse','gas'].map((id,i)=>'<button type="button" data-pad="'+id+'" aria-label="'+
        ['Steer left','Steer right','Handbrake','Brake or reverse','Accelerate'][i]+'">'+(id==='hold'?'P':icon(id))+'</button>').join('')}
    </div>
    <div class="sw-note" role="status">Starting the LC100…</div>`;
  panel.prepend(hud);
  panel.querySelector('[data-action="exit"]').onclick=()=>panel.close();
  return panel.querySelector('#road-view');
}

export function driveControls(panel,{signal,world,car,camera,audio,lighting,sound,reset,snowfall}){
  const find=s=>panel.querySelector(s),action=name=>find('[data-action="'+name+'"]');
  const map=find('aside canvas'),view=find('#road-view'),title=find('h1'),speed=find('.sw-readout b'),
    gear=find('.sw-readout strong'),tach=find('.sw-meter i'),notice=find('.sw-note');
  const turn=find('.sw-turn'),upcoming=loopCues(world);
  const keys=new Set(),touches=new Map();
  let paused=false,until=0,lastMap=-1,drag,lights=lighting,engine=false;
  const on=(element,name,fn)=>element.addEventListener(name,fn,{signal});
  function clear(){
    keys.clear();touches.clear();drag=null;camera.release();
  }
  function note(text,seconds=2.2){
    notice.textContent=text;notice.hidden=!text;until=performance.now()+seconds*1000;
  }
  function toggle(name,on){action(name).setAttribute('aria-pressed',String(on));}
  function lamps(on){
    lights=on;car.setHeadlights(on);toggle('lights',on);
  }
  function hear(on){
    engine=on;toggle('audio',on);
    Promise.resolve(audio.enable(on)).then(ok=>{
      if(ok===false && on && engine){engine=false;toggle('audio',false);note('Tap the speaker to enable engine sound');}
    }).catch(()=>{engine=false;toggle('audio',false);});
  }
  function expand(open){
    clear();paused=open;panel.classList.toggle('atlas',open);
    action('map').setAttribute('aria-expanded',String(open));
    action('map').setAttribute('aria-label',open?'Select road or press Enter to resume':'Open map (M)');
    audio.enable(engine&&!paused);
    if(open){note('');drawMap(map,world,car,true);action('resume').focus();}
    else{lastMap=-1;view.focus({preventScroll:true});}
  }
  function shift(which){
    const p=car.physics;
    if(Math.abs(car.speed)>.45||p.controls.gas||p.controls.reverse)return note('Stop and release the pedals to shift');
    if(which==='range'){
      p.setRange(p.range==='HI'?'LO':'HI');action('range').textContent='4'+p.range;
      toggle('range',p.range==='LO');note(p.range==='LO'?'Low range':'High range');
    }else{
      p.setCenterLock(!p.centerLocked);toggle('lock',p.centerLocked);
      note(p.centerLocked?'Center differential locked':'Center differential unlocked');
    }
  }
  function recover(at,label){clear();reset(at);lastMap=-1;note(label||at.name||'Driveway');}
  function showSnow(notify=false){
    const button=action('snow');
    if(!snowfall){button.hidden=true;return;}
    const level=snowfall.level,label=['Off','Light','Steady','Heavy'][level];
    const title='Snowfall · '+label+' (N)';
    button.title=title;button.setAttribute('aria-label',title);
    button.style.setProperty('--flakes',level);
    toggle('snow',level>0);
    if(notify)note('Snowfall · '+label,1.35);
  }
  showSnow();
  const handlers={
    snow:()=>{if(snowfall){snowfall.setLevel((snowfall.level+1)%4);showSnow(true);}},
    resume:()=>expand(false),home:()=>{expand(false);recover(world.spawn,'Cabin driveway');},
    camera:()=>{const hood=camera.toggle();toggle('camera',hood);note(hood?'Hood camera':'Chase camera');},
    audio:()=>hear(!engine),lights:()=>lamps(!lights),range:()=>shift('range'),lock:()=>shift('lock'),
    reset:()=>recover(world.nearest(car.position.x,car.position.z,car.yaw),'Back on the road'),
    map:e=>{
      if(paused && e?.detail>0){
        const {x,z}=mapPoint(map,world,e);
        const road=world.nearest(x,z,car.yaw);
        if(road.distance>280 || world.outside(road.x,road.z))return note('Choose a spot closer to a road');
        expand(false);recover(road);
      }else expand(!paused);
    }
  };
  for(const [id,fn] of Object.entries(handlers))on(action(id),'click',e=>{fn(e);if(!paused)view.focus({preventScroll:true});});
  on(panel,'cancel',e=>{if(paused){e.preventDefault();expand(false);}});
  on(panel,'keydown',e=>{
    if(e.metaKey||e.ctrlKey||e.altKey)return;
    e.stopPropagation();
    if(e.code==='Space'&&e.target.tagName==='BUTTON')return;
    if(!movement[e.code]&&!shortcuts[e.code])return;
    e.preventDefault();
    if(paused&&e.code!=='KeyM')return;
    if(movement[e.code])keys.add(e.code);
    else if(!e.repeat)handlers[shortcuts[e.code]]();
  });
  on(panel,'keyup',e=>{e.stopPropagation();keys.delete(e.code);});
  on(window,'blur',clear);
  on(window,'resize',()=>{if(paused)drawMap(map,world,car,true);});
  on(document,'visibilitychange',()=>{clear();audio.enable(engine&&!document.hidden&&!paused);});
  for(const el of panel.querySelectorAll('[data-pad]')){
    on(el,'pointerdown',e=>{e.preventDefault();el.setPointerCapture(e.pointerId);touches.set(e.pointerId,el.dataset.pad);});
    for(const name of ['pointerup','pointercancel','lostpointercapture'])on(el,name,e=>touches.delete(e.pointerId));
    on(el,'contextmenu',e=>e.preventDefault());
  }
  on(view,'pointerdown',e=>{
    view.setPointerCapture(e.pointerId);drag={id:e.pointerId,x:e.clientX,y:e.clientY};
  });
  on(view,'pointermove',e=>{
    if(e.pointerId!==drag?.id)return;
    camera.orbit(e.clientX-drag.x,e.clientY-drag.y);drag.x=e.clientX;drag.y=e.clientY;
  });
  on(view,'lostpointercapture',e=>{if(e.pointerId===drag?.id){drag=null;camera.release();}});
  function held(which){
    for(const key of keys)if(movement[key]===which)return true;
    for(const pad of touches.values())if(pad===which)return true;
    return false;
  }
  function input(){
    const gas=held('gas'),reverse=held('reverse');
    return {gas:+gas,reverse:+reverse,turn:+held('left')-held('right'),handbrake:held('hold'),
      brake:(gas&&reverse)||(gas&&car.speed<-.35)||(!gas&&!reverse&&Math.abs(car.speed)<.28)};
  }
  function hud(now){
    if(now>until)notice.hidden=true;
    if(paused||now-lastMap<85)return;
    lastMap=now;
    const {x,z}=car.position,road=world.nearest(x,z,car.yaw);
    const name=Math.hypot(x-world.spawn.x,z-world.spawn.z)<7?'The Reindeer Trail':
      road.distance>18?'Woodland':road.name||'Smallwood';
    if(title.textContent!==name)title.textContent=name;
    const cue=car.speed<-.3?'':upcoming(x,z,car.yaw);
    turn.hidden=!cue||!notice.hidden;
    if(turn.textContent!==cue)turn.textContent=cue;
    speed.textContent=Math.round(Math.abs(car.speed)*2.23694);
    gear.textContent=held('hold')?'P':car.gear<0||car.speed<-.4?'R':'D'+car.gear;
    tach.style.transform='scaleX('+Math.min(1,car.rpm/5800)+')';
    drawMap(map,world,car,false);
  }
  toggle('range',false);toggle('lock',false);toggle('camera',false);
  // A direct visit can reach the driver before the first user gesture.
  // Unlock the motor on the first interaction without starting cabin music.
  lamps(lights);
  if(sound&&navigator.userActivation&&!navigator.userActivation.hasBeenActive){
    engine=true;toggle('audio',true);
    const unlock=e=>{
      if(e.target.closest?.('[data-action="audio"]'))return;
      if(engine&&!paused)hear(true);
      panel.removeEventListener('keydown',unlock);
      panel.removeEventListener('pointerdown',unlock);
    };
    on(panel,'keydown',unlock);on(panel,'pointerdown',unlock);
  }else hear(sound);
  note(matchMedia('(pointer:coarse)').matches?'Hold ↑ to drive · Turn left for Mountain Lake':
    'Hold W or ↑ to drive · Turn left for Mountain Lake',5.5);view.focus({preventScroll:true});
  return {input,hud,recover,get paused(){return paused;},get headlights(){return lights;}};
}
