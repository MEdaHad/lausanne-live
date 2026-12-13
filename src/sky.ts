import type { City } from './map'
import type { Sources } from './data'
import { atmosphere } from './forecast'
// World-space cloud layers intersect view rays at two altitudes. Only sky pixels receive
// clouds. Depth-limited scattering keeps nearby façades crisp in the rain.
const sky = `
uniform sampler2D colorTexture,depthTexture;
in vec2 v_textureCoordinates;
uniform float cover, sun, drift, rain, contactGain, aerial;
float hash21(vec2 p){
 vec3 p3=fract(p.xyx*.1031);p3+=dot(p3,p3.yzx+33.33);return fract((p3.x+p3.y)*p3.z);
}
float valueNoise(vec2 p){
 vec2 i=floor(p),f=fract(p); f=f*f*(3.-2.*f);
 return mix(mix(hash21(i),hash21(i+vec2(1,0)),f.x),mix(hash21(i+vec2(0,1)),hash21(i+1.),f.x),f.y);
}
float cloudField(vec2 p){
 float n=0.,w=.54;for(int i=0;i<5;i++){n+=w*valueNoise(p);p=mat2(1.63,1.26,-1.26,1.63)*p+2.;w*=.5;}return n;
}
void main(){
 vec3 col=texture(colorTexture,v_textureCoordinates).rgb;
 float z=texture(depthTexture,v_textureCoordinates).r;
 vec3 zen=normalize(czm_viewerPositionWC);
 vec3 east=normalize(cross(vec3(0,0,1),zen)),north=cross(zen,east);
 vec4 eye=czm_windowToEyeCoordinates(gl_FragCoord.xy,z);
 vec3 dir=czm_inverseViewRotation*normalize(eye.xyz);
 float h=max(0.,dot(dir,zen));
 vec3 haze=mix(vec3(.098,.13,.206),mix(vec3(.845,.9,.98),vec3(.78,.8,.84),cover),sun);
 if(z>=.999999||z==0.){
 vec2 ray=vec2(dot(dir,east),dot(dir,north))/max(.035,h+.018);
 vec2 loc=vec2(dot(czm_viewerPositionWC,vec3(-.1154,.9933,0)),dot(czm_viewerPositionWC,vec3(-.72,-.084,.688)))*.001;
 vec2 wind=vec2(drift,drift*.3);
 vec2 p=loc+ray*.72+wind;
 float cloud=cloudField(p*.74)*.74+cloudField(ray*.34+loc*.3+wind*.6)*.26;
 float mask=smoothstep(.47,.77,cloud+cover*.66-.19)*smoothstep(.0,.085,h);
 vec3 blue=mix(haze,mix(vec3(.012,.027,.074),vec3(.18,.48,.822),sun),smoothstep(0.,.47,h));
 vec3 vapor=mix(vec3(1.,1.,.995),vec3(.43,.49,.59),smoothstep(.3,.86,cloud)*(.5+.5*cover))*(.105+.895*sun);
 blue+=vec3(.45,.18,.06)*(1.-smoothstep(.0,.28,h))*sun*(1.-sun)*3.;
 float halo=pow(max(0.,dot(dir,czm_sunDirectionWC)),45.);
 col=mix(blue,vapor,mask)+halo*(1.-cover)*.35*sun;
 }else{
 float depth=length(eye.xyz)/max(eye.w,1e-6);
 // Short-radius depth occlusion at window reveals, wheel wells and street edges.
 if(depth<125. && contactGain>0.){
   vec3 centre=eye.xyz/eye.w;
   vec3 normal=normalize(cross(dFdx(centre),dFdy(centre)));
   float radius=clamp(550./max(depth,1.),3.,24.);
   float occlusion=0.;
   for(int i=0;i<8;i++){
     float ix=float(i)+.5;
     vec2 offset=vec2(cos(ix*2.4),sin(ix*2.4))*radius*(ix*.125);
     vec2 at=v_textureCoordinates+offset/czm_viewport.zw;
     float sd=texture(depthTexture,at).r;
     vec4 sampleEye=czm_windowToEyeCoordinates(gl_FragCoord.xy+offset,sd);
     vec3 delta=sampleEye.xyz/max(sampleEye.w,.000001)-centre;
     float r=length(delta);
     occlusion+=max(0.,dot(delta,normal)/max(.015,r)-.09)*(1.-smoothstep(.2,1.85,r));
   }
   col*=1.-contactGain*min(.32,occlusion*.115)*(1.-smoothstep(70.,125.,depth));
 }
 float fog=1.-exp(-depth*(.000041+cover*.00015+rain*.0011));
 // Subtle filmic contrast and a cool atmospheric falloff, leaving UI and
 // radar outside the high-contrast near-field grade.
 float nearField=1.-smoothstep(150.,1500.,depth);
 float luma=dot(col,vec3(.213,.715,.072));
 vec3 graded=mix(vec3(luma),col,1.055);
 graded+=.17*graded*(1.-graded)*(2.*graded-1.);
 col=mix(col,graded,sun*nearField);
 col=mix(col,haze,min(.91,fog)*(1.-.80*aerial));
 }
 out_FragColor=vec4(col,1.);
}`
export class Sky {
  day = 1
  cloud = 0.25
  rain = 0
  wet = 0
  drift = 0
  private target = atmosphere({}, 0, 1)
  private remove: () => void
  private streaks = new Cesium.PolylineCollection()
  constructor(city: City) {
    const scene = city.scene
    scene.postProcessStages.add(
      new Cesium.PostProcessStage({
        fragmentShader: sky,
        uniforms: {
          cover: () => this.cloud,
          aerial: () => Math.min(1, Math.max(0, (city.camera.positionCartographic.height - 980) / 3200)),
          contactGain: city.small ? 0 : 1,
          sun: () => this.day,
          drift: () => this.drift,
          rain: () => this.rain,
        },
      }),
    )
    scene.primitives.add(this.streaks)
    let last = performance.now(),
      step = 0
    this.remove = scene.preUpdate.addEventListener(() => {
      const now = performance.now(),
        dt = Math.min(0.3, (now - last) / 1000)
      last = now
      const k = 1 - Math.exp(-dt * 1.8)
      this.cloud += ((this.target.cloudFraction ?? 0.28) - this.cloud) * k
      this.rain += (this.target.rainParticles - this.rain) * k
      this.wet += (this.target.wetTarget - this.wet) * dt * (this.wet < this.target.wetTarget ? 0.65 : 0.024)
      this.drift += dt * (0.001 + this.target.cloudDriftMs * 0.001)
      if (++step % 4 === 0) {
        city.base.brightness = (0.39 + 0.61 * this.day) * (1 - 0.13 * this.cloud)
        scene.fog.density = 0.00016 + 0.00018 * this.cloud + this.rain * 0.0005
        scene.light.intensity = 0.5 + this.day * (1.55 - 0.83 * this.cloud)
        if (city.shader.uniforms.overcast) city.shader.setUniform('overcast', this.cloud)
        city.shader.setUniform('night', 1 - this.day)
      }
      const count = this.rain > 0.02 ? Math.floor((city.small ? 110 : 320) * Math.sqrt(this.rain)) : 0
      this.streaks.show = count > 0
      if (count === 0) return
      const frame = Cesium.Transforms.eastNorthUpToFixedFrame(scene.camera.positionWC)
      const xyz = (x: number, y: number, z: number) =>
        Cesium.Matrix4.multiplyByPoint(frame, new Cesium.Cartesian3(x, y, z), new Cesium.Cartesian3())
      for (let i = 0; i < count; i++) {
        const z = 8 - ((i * 7.217 + now * 0.009) % 16),
          x = Math.sin(i * 85.2) * 10 - z * 0.085,
          y = Math.cos(i * 7.311) * 10
        const positions = [xyz(x, y, z), xyz(x - 0.038, y, z + 0.46)]
        if (i >= this.streaks.length)
          this.streaks.add({
            positions,
            width: 1,
            material: Cesium.Material.fromType('Color', { color: new Cesium.Color(0.85, 0.91, 0.98, 0.36) }),
          })
        else {
          const drop = this.streaks.get(i)
          drop.show = true
          drop.positions = positions
        }
      }
      for (let i = count; i < this.streaks.length; i++) this.streaks.get(i).show = false
    })
  }
  set(s: Sources, t: number, day: number) {
    this.day = day
    this.target = atmosphere(s, t, day)
  }
  destroy() {
    this.remove()
  }
}
