// One shared photometric texture for every street cell. The high frequencies
// are only useful within a few metres of the lens.
export function pavementMaterial() {
  return new Cesium.Material({
    translucent: false,
    fabric: {
      uniforms: { pavement: '/materials/road.webp' },
      source: `
        float grit(vec2 st) {
          return texture(pavement,fract(st)).g;
        }
      `,
    },
  })
}

/** One opaque program serves a streamed tile, including signal lamps. */
export function roadAppearance(
  uniforms: { u_wetness: number; u_darkness: number; u_phase: number },
  material: ReturnType<typeof pavementMaterial>,
) {
  return Object.assign(
    new Cesium.Appearance({
      material,
      translucent: false,
      closed: false,
      renderState: { depthTest: { enabled: true }, depthMask: true, cull: { enabled: false } },
      vertexShaderSource: `
      in vec3 position3DHigh;
      in vec3 position3DLow;
      in float batchId;
      in vec4 surface;
      out vec3 v_eye;
      out vec4 v_surface;
      void main(){
        vec4 p=czm_computePosition();
        gl_Position=czm_modelViewProjectionRelativeToEye*p;
        v_eye=(czm_modelViewRelativeToEye*p).xyz;
        v_surface=surface;
      }
    `,
      fragmentShaderSource: `
      in vec3 v_eye;
      in vec4 v_surface;
      uniform float u_wetness;
      uniform float u_darkness;
      uniform float u_phase;
      float hash(vec2 p){
        vec3 a=fract(p.xyx*vec3(.1031,.1030,.0973));
        a+=dot(a,a.yzx+33.33);
        return fract((a.x+a.y)*a.z);
      }
      float noise(vec2 p){
        vec2 f=fract(p);
        f=f*f*(3.-2.*f);
        vec2 a=floor(p);
        return mix(mix(hash(a),hash(a+vec2(1.,0.)),f.x),
          mix(hash(a+vec2(0.,1.)),hash(a+1.),f.x),f.y);
      }
      void main(){
        vec2 uv=v_surface.xy;
        int id=int(v_surface.z+.5);
        float param=v_surface.w;
        float range=length(v_eye);
        float nearWeight=1.-smoothstep(25.,98.,range);
        vec3 n=normalize(cross(dFdx(v_eye),dFdy(v_eye)));
        vec3 eye=-v_eye/max(range,.01);
        vec3 light=czm_sunDirectionEC;
        float angle=max(dot(n,light),0.);
        vec3 paint=vec3(.23,.24,.25);
        vec3 glow=vec3(0.);
        float wet=0.;
        if(id==0){
          float seed=floor(param/64.);
          param-=seed*64.;
          float lamp=uv.y+seed+1.7;
          float side=mod(floor((lamp+17.5)/35.),2.)<1.?1.:-1.;
          vec2 offset=vec2(uv.x-side*max(.9,param-.83),mod(lamp+17.5,35.)-17.5);
          float pool=exp(-dot(offset,offset)*.018);
          glow=u_darkness*pool*vec3(.275,.197,.098);
          float broad=noise(uv*vec2(.81,.32));
          float fine=noise(uv*10.);
          vec2 roadUV=uv*vec2(.145,.17)+vec2(seed*.405,seed*.317);
          float stone=grit(roadUV);
          float close=1.-smoothstep(.012,.077,max(fwidth(uv.x),fwidth(uv.y)));
          float aggregate=(stone-.4)*.49*close+(fine-.5)*.062*nearWeight+(broad-.5)*.052;
          float variation=hash(vec2(seed,51.));
          wet=u_wetness*(.28+.72*smoothstep(.18,.83,broad));
          paint=mix(vec3(.268,.282,.305),vec3(.33,.327,.321),variation)+aggregate;
          if(param>0.){
            float x=abs(uv.x);
            float feather=min(.16,.005+range*.0008);
            float dash=(1.-smoothstep(.05,.05+feather,x))*step(mod(uv.y,6.),2.75);
            float border=smoothstep(param-.27,param-.27+feather,x)*(1.-smoothstep(param-.18,param-.18+feather,x));
            float wear=abs(abs(x-param*.5)-.79);
            float rut=(1.-smoothstep(.055,.29,wear));
            paint*=1.-rut*(.065+.065*broad);
            wet*=1.-.31*rut;
            // Drainage channel and short cast-iron slats by the kerb.
            float gutter=smoothstep(param-.40,param-.28,x);
            paint=mix(paint,vec3(.37,.367,.35)+aggregate*.8,gutter*.6);
            float drain=mod(uv.y+seed,23.);
            if(drain<.54 && x>param-.356 && x<param-.03){
              paint=vec3(.175,.178,.19);
              if(drain>.045&&drain<.49&&x>param-.32&&x<param-.06)
                paint*=.34+.58*step(.49,fract(drain*16.));
            }
            float stripe=max(dash,border)*(.71+.2*fine+.07*stone);
            paint=mix(paint,vec3(.91,.888,.803),stripe);
            paint*=1.-.31*smoothstep(param-.18,param,x);
          }
        }else if(id==1||id==2){
          vec2 cell=uv*(id==1?vec2(2.,1.5):vec2(.1,1.));
          if (id==1)cell.x+=.5*mod(floor(cell.y),2.);
          vec2 tile=abs(fract(cell)-.5);
          float joint=smoothstep(.466,.5,max(tile.x,tile.y));
          paint=(id==1?vec3(.56,.542,.519):vec3(.72,.715,.67))+.055*(hash(floor(cell))-.5);
          paint+=.067*nearWeight*(noise(uv*18.)-.54);
          paint*=1.-.46*joint*nearWeight;
          wet=u_wetness*.62;
        }else if(id==3){
          float stone=noise(uv*15.);
          paint=vec3(.39,.349,.329)+.25*(stone-.5);
          if(abs(uv.x)<1.17 && mod(uv.y,.65)<.24) paint=vec3(.245,.205,.177)+.073*stone;
        }else if(id==4){
          paint=vec3(.68,.69,.68);
          wet=.85;
        }else if(id==5)paint=vec3(.235,.24,.255);
        else if(id==6){
          if(mod(uv.x+.25,1.)>.49)discard;
          paint=vec3(1.,.772,.16)*(.77+.17*noise(uv*9.)+.095*grit(uv*.17));
          wet=u_wetness*.44;
        }else if(id==7)paint=vec3(.116,.129,.143);
        else if(id<=10){
          if(length(uv-.5)>.455)discard;
          float t=mod(u_phase+param,32.);
          int lamp=t<14.?8:(t<15.?9:10);
          paint=vec3(.076);
          if(lamp==id)glow=id==10?vec3(1.,.105,.05):(id==9?vec3(1.,.72,.04):vec3(.1,1.,.47));
        }else if(id==11){
          paint=vec3(.91,.92,.9);
          glow=u_darkness*vec3(1.,.82,.52);
        }else paint=vec3(.55,.32,.14);
        vec3 colour=paint*(.85+.29*angle);
        colour*=mix(vec3(1.),vec3(.27,.33,.44),u_darkness);
        float grazing=pow(1.-clamp(dot(eye,n),0.,1.),3.);
        vec3 sky=mix(vec3(.64,.71,.80),vec3(.24,.30,.44),u_darkness);
        colour=mix(colour*(1.-.33*wet),sky,grazing*wet*.79);
        colour+=wet*pow(max(dot(reflect(-eye,n),light),0.),44.)*.34;
        out_FragColor=vec4(colour+glow,1.);
      }
    `,
    }),
    { uniforms },
  )
}
