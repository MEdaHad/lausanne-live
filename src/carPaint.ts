/** Analytic clear coat, glazing, machined wheels and independent lamp lenses.
 * One material program shared by the five lightweight traffic bodies. */
export const carPaint = `
void fragmentMain(FragmentInput fsInput,inout czm_modelMaterial m){
   // Packed IDs keep the running lights independent of body colour.
   int part=int(fsInput.attributes.texCoord_0.x+.5);
   vec3 pos=fsInput.attributes.positionMC;
   vec3 eye=normalize(-fsInput.attributes.positionEC);
   vec3 n=normalize(fsInput.attributes.normalEC);
   if(dot(n,eye)<0.)n=-n;
   vec3 up=czm_viewRotation*normalize(czm_viewerPositionWC);
   vec3 r=reflect(-eye,n);
   vec3 dir=czm_inverseViewRotation*r;
   float facing=clamp(dot(n,eye),0.,1.);
   float rim=pow(1.-facing,4.);
   float slope=dot(n,up);
   float elevation=dot(r,up);
   float stripe=sin(dir.x*27.+dir.y*9.)*.047+sin(dir.y*31.)*.027;
   float bright=smoothstep(.035,.165,elevation+stripe);
   float cloud=smoothstep(.4,.99,elevation);
   vec3 env=mix(vec3(.035,.047,.063),mix(vec3(.77,.845,.91),vec3(.28,.53,.81),cloud),bright);
   env+=vec3(.14,.129,.118)*smoothstep(-.15,.09,elevation)*(1.-bright);
   float spec=pow(max(0.,dot(r,czm_sunDirectionEC)),92.);
   float illumination=.49+.32*max(0.,slope)+.45*max(dot(n,czm_sunDirectionEC),0.);
   vec3 surf=vec3(.013,.017,.024);
   vec3 lamps=vec3(0.);
   if(part==0){
     float belt=smoothstep(.14,.83,pos.y);
     surf=u_carPaint*illumination*(.55+.53*belt);
     surf=mix(surf,env,.064+.34*rim);
     surf+=.038*smoothstep(.09,.35,slope)+.54*spec;
   }else if(part==1){
     float edge=smoothstep(.75,1.34,pos.y);
     // The glass darkens below the skyline and catches narrow bands of light.
     float sweep=sin(dir.x*19.+dir.z*13.)*.35+sin(dir.y*29.)*.24;
     float band=smoothstep(.12,.41,sweep+.22*elevation);
     float reflectance=(.088+.35*rim)*(.62+.46*band+.25*edge);
     surf=mix(vec3(.007,.014,.024),vec3(.026,.059,.095),edge)+env*reflectance+.33*spec;
     surf+=.033*vec3(.93,.80,.71)*(1.-bright)*edge;
   }else if(part==3)surf=vec3(.013,.015,.018)*illumination;
   else if(part==4||part==12)surf=(vec3(.26)*illumination+env*.51+spec*.55)*(part==4?1.:.57);
   else if(part==5)surf=vec3(.044,.048,.053)*illumination;
   else if(part==6||part==11){
     surf=vec3(.21,.003,.008)+env*.035;
     if(part==6) lamps=vec3(1.,.013,.009)*(.49+.33*u_beam+u_brake*.95);
   }else if(part==7){
     surf=vec3(.55,.615,.69);
     lamps=vec3(.65,.79,.99)*(.32+u_beam);
   }else if(part==8){
     if(pos.x*u_turn>.07) lamps=vec3(1.6,.37,.007);
   }else if(part==9)surf=vec3(.69,.737,.753)*illumination;
   else if(part==10)surf=vec3(.004,.006,.009);
   m.diffuse=surf*mix(vec3(.16,.214,.32),vec3(1.),u_light)+lamps;
}`
