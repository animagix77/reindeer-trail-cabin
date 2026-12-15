import * as T from 'three';

// Draw the near, middle and distant snow in a single pass. Within each
// stratum the field repeats in metres, independent of yaw and road grade.
// Each prefix of the buffer contains all three strata, so intensity can
// change without re-seeding particles already in flight.
const density=[0,.22,.60,1];
export function installDriveSnow(group,{air,mobile=false,reduced=false}){
  const count=mobile?12000:21600;
  const plane=new T.PlaneGeometry(),geometry=new T.InstancedBufferGeometry();
  geometry.index=plane.index;
  geometry.setAttribute('position',plane.attributes.position);
  const data=new Float32Array(count*4);
  let seed=41467;
  for(let i=0;i<data.length;i++){
    seed=(Math.imul(1664525,seed)+1013904223)>>>0;
    data[i]=seed/4294967296;
  }
  geometry.setAttribute('seed',new T.InstancedBufferAttribute(data,4));
  let level=reduced?0:2;
  const u={
    clock:{value:0}, amount:{value:density[level]}, total:{value:count},
    eyeSpeed:{value:new T.Vector3()}, viewport:{value:new T.Vector2(1280,720)},
    truckAt:{value:new T.Vector3()}, toTruck:{value:new T.Matrix3()}, lamps:{value:0},
    skyLight:{value:air.skyTint.clone().lerp(new T.Color(0xe6f4ff),.53)
      .multiplyScalar(.16+1.95*air.day+.20*air.blueHour)}
  };
  const material=new T.ShaderMaterial({
    uniforms:u,transparent:true,depthTest:true,depthWrite:false,
    vertexShader:`
      uniform float clock,amount,total,lamps;
      uniform vec2 viewport;
      uniform vec3 eyeSpeed,truckAt,skyLight;
      uniform mat3 toTruck;
      attribute vec4 seed;
      varying vec2 coord;
      varying vec4 light;
      varying float blur;
      void main(){
        float id=float(gl_InstanceID);
        float band=mod(id,8.);
        float reach=band<1.5?9.5:band<4.5?21.:55.;
        vec3 bound=reach*vec3(1.,.65,1.);
        float phase=6.283185*seed.x;
        float mass=seed.w*seed.w;
        float t=clock*(.68+.57*seed.y)+phase;
        // Drift and flutter share a gust, with enough variation for loose
        // clusters to fold over each other while crossing the headlights.
        vec3 drift=vec3(.61+.42*seed.z,-.68-1.04*mass,.18-.35*seed.x);
        vec3 p=(2.*seed.xyz-1.)*bound+clock*drift;
        float gust=.36*clock+seed.z*1.7;
        p.x+=1.66*sin(gust)+.32*sin(t);
        p.z+=.85*sin(.58*clock)+.29*cos(1.25*t);
        p.y+=.12*sin(1.45*t);
        p=mod(p-cameraPosition+bound,2.*bound)-bound;
        float d=length(p);
        float fade=(1.-smoothstep(.73*reach,reach,d))*
          (1.-smoothstep(.78*bound.y,bound.y,abs(p.y)))*
          smoothstep(.54,1.92,d)*(1.-smoothstep(amount-.045,amount,id/total));
        vec3 view=mat3(viewMatrix)*p;
        vec2 edge=abs(view.xy)*vec2(projectionMatrix[0][0],projectionMatrix[1][1]);
        if(view.z>-.28||fade<.001||max(edge.x,edge.y)>-view.z+.6){
          gl_Position=vec4(2.,2.,2.,1.);
          return;
        }

        // The two headlight axes are in the truck's pitching body frame.
        vec3 q=toTruck*(cameraPosition+p-truckAt);
        float range=-q.z-2.28;
        float side=abs(q.x)-(.67+.039*range);
        vec2 offset=vec2(side,q.y-1.06+.072*range);
        float beam=lamps*smoothstep(0.,1.,range)*(1.-smoothstep(5.,29.,range))*
          (1.-smoothstep(.08,.43,length(offset)/max(.2,range)));
        float glint=pow(.5+.5*cos(3.2*t+seed.z*8.),6.);
        vec3 tint=skyLight*(.78+.45*mass+.18*glint)+beam*vec3(3.7,2.75,1.62);
        blur=1.-smoothstep(1.,4.6,d);
        // A pixel floor keeps distant flakes from aliasing as the renderer
        // adjusts resolution. Close flakes soften and spread out of focus.
        float px=-2.*view.z/(viewport.y*projectionMatrix[1][1]);
        float width=max(px*2.65,(.023+.045*mass)*(1.+.11*sin(2.7*t)));
        width*=1.+.16*amount;
        width+=.034*blur;
        float alpha=fade*(.58+.38*seed.w+.13*glint)*(1.-.78*blur)*
          (1.-.46*smoothstep(12.,51.,d));
        // Project relative velocity at this depth. Forward acceleration
        // gives radial streaks while a stopped vehicle sees downward drift.
        drift.x+=.598*cos(gust)+.32*cos(t)*(.68+.57*seed.y);
        drift.z+=.493*cos(.58*clock)-.36*sin(1.25*t)*(.68+.57*seed.y);
        vec3 velocity=mat3(viewMatrix)*(drift-eyeSpeed);
        vec2 motion=velocity.xy-view.xy*(velocity.z/view.z);
        float rate=length(motion);
        vec2 axis=rate>.001?motion/rate:vec2(0.,1.);
        float streak=min(width*3.6,rate*.010);
        view.xy+=axis*position.y*(width+streak)+vec2(axis.y,-axis.x)*position.x*width;
        coord=position.xy*2.;
        light=vec4(tint,min(1.,alpha*(1.+.42*beam)*sqrt(width/(width+.48*streak))));
        gl_Position=projectionMatrix*vec4(view,1.);
      }`,
    fragmentShader:`
      varying vec2 coord;
      varying vec4 light;
      varying float blur;
      void main(){
        float r2=dot(coord,coord);
        float core=1.-smoothstep(.035,.89,r2);
        float soft=max(0.,1.-r2);
        // The thin, cooler edge keeps a near flake legible against a
        // bright road, while the translucent bloom fades into the sky.
        vec3 tint=mix(light.rgb,vec3(.23,.31,.44)*min(light.b,1.),
          .72*smoothstep(.25,.95,r2)*(1.-blur));
        gl_FragColor=vec4(tint,light.a*mix(core,soft*soft,blur));
        #include <tonemapping_fragment>
        #include <colorspace_fragment>
      }`
  });
  const flakes=new T.Mesh(geometry,material);
  flakes.name='Smallwood snowfall';
  flakes.renderOrder=2;
  flakes.frustumCulled=false;
  flakes.onBeforeRender=renderer=>renderer.getDrawingBufferSize(u.viewport.value);
  group.add(flakes);
  function populate(amount){
    u.amount.value=amount;
    geometry.instanceCount=Math.ceil(count*amount);
    flakes.visible=geometry.instanceCount>0;
  }
  populate(density[level]);
  const lastEye=new T.Vector3(),turn=new T.Matrix4();
  let primed=false;
  return {
    get level(){return level;},
    get amount(){return u.amount.value;},
    setLevel(next){if(Number.isInteger(next)&&next>=0&&next<density.length)level=next;},
    update(truck,camera,dt,lights){
      const target=density[level],current=u.amount.value;
      if(target!==current){
        const next=T.MathUtils.damp(current,target,5.5,dt);
        populate(Math.abs(target-next)<.002?target:next);
      }
      if(!flakes.visible){primed=false;return;}
      u.clock.value+=dt;
      const speed=u.eyeSpeed.value;
      speed.subVectors(camera.position,lastEye);
      // A camera switch, map jump, pause or recovery isn't a burst of speed.
      if(primed&&dt>0&&speed.lengthSq()<dt*dt*55*55)speed.divideScalar(dt);
      else speed.set(0,0,0);
      lastEye.copy(camera.position);
      primed=true;
      u.lamps.value=lights&&truck?1:0;
      if(u.lamps.value){
        u.truckAt.value.copy(truck.position);
        u.toTruck.value.setFromMatrix4(turn.makeRotationFromQuaternion(truck.quaternion)).transpose();
      }
    }
  };
}
