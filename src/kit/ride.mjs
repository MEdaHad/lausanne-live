// Metres in a FIXED East/North/Up frame. No geographic degrees, pixels, or terrain lookups here.
const clamp=(n,min,max)=>Math.max(min,Math.min(max,n))
const add=(a,b,t=1)=>a.map((v,i)=>v+b[i]*t)
const sub=(a,b)=>add(a,b,-1)
const len=v=>Math.hypot(...v)
const unit=v=>{const n=len(v);if(n<1e-8) throw new RangeError("Zero direction");return v.map(x=>x/n)}
const mix=(a,b,t)=>add(a,sub(b,a),t)
const Z=[0,0,1]

/** Preload a verified, ordered lane or track centerline including road-deck heights. */
export function makePath(points){
  const pts=[], d=[]
  for (const p of points){
    if(p.length!==3||!p.every(Number.isFinite))throw new TypeError("Expected [e,n,u]")
    if(pts.length){
      const v=sub(p,pts.at(-1))
      if(len(v)<.001)continue
      if(Math.hypot(v[0],v[1])<.001) throw new RangeError("Vertical segment")
      d.push(d.at(-1)+len(v))
    } else d.push(0)
    pts.push([...p])
  }
  if(pts.length<2)throw new RangeError("Need two distinct samples")
  function at(s){
    if(!Number.isFinite(s))throw new TypeError("Invalid distance")
    s=clamp(s,0,d.at(-1))
    let i=0,j=d.length-1
    while(j-i>1){const m=(i+j)>>1;if(d[m]>s)j=m;else i=m}
    return mix(pts[i],pts[j],(s-d[i])/(d[j]-d[i]))
  }
  function pose(s,span=3){
    const front=at(s+span/2), back=at(s-span/2)
    const forward=unit(sub(front,back))
    const right=unit([forward[1],-forward[0],0])
    return {position:at(s),forward,right}
  }
  return {at,pose,length:d.at(-1)}
}

// s is the distance of the CENTER of the selected unit (last vehicle for rail chase).
// Call at render rate. Host handles approach flight and provides a corridor collision test.
export function rideRig(){
  let prev,mode
  return {
    reset(){prev=mode=undefined},
    frame({path,s,view='chase',vehicle='bus',length=vehicle==='rail'?20:12,dt,resolve}){
      if(!['chase','left','right'].includes(view))throw new TypeError('Unknown camera')
      if(!Number.isFinite(dt)||dt<0||s<0||s>path.length||length<=0)throw new RangeError('Invalid ride state')
      const rail=vehicle==='rail'
      const {position:p,right,forward}=path.pose(s,rail?10:5)
      let eye,aim
      if(view==='chase'){
        const trail=length/2+(rail?18:12)
        // Follow the road curvature instead of translating backwards off a bend.
        eye=add(path.at(s-trail),Z,rail?6.6:4.9)
        if(s<trail)eye=add(eye,path.pose(0).forward,s-trail)
        aim=add(path.at(Math.min(path.length,s+2.5)),Z,rail?3.1:2.52)
      }else{
        // Virtual passenger just outside the glazing, looking left/right, slightly ahead.
        const sign=view==='left'?-1:1
        eye=add(add(p,right,sign*(rail?1.52:1.32)),Z,rail?2.55:2.03)
        aim=add(add(eye,right,sign*16),forward,5)
      }
      if(prev && mode===view && dt<.5 && len(sub(prev.eye,eye))<30){
        const k=1-Math.exp(-dt/(view==='chase'?.135:.038))
        eye=mix(prev.eye,eye,k)
        aim=mix(prev.aim,aim,k)
      }
      // Recheck after smoothing, including the whole eye-to-target segment.
      // Return null for an unsafe shot: host switches to an unobstructed overview.
      const frame=resolve?resolve({eye,aim,position:p,view}):{eye,aim}
      if(!frame||len(sub(frame.eye,frame.aim))<.1){prev=mode=undefined;return null}
      prev=frame;mode=view
      return frame
    }
  }
}

// Pass Cesium from your app. Build enuToWorld once via Transforms.eastNorthUpToFixedFrame.
// Enter follow in SCENE3D, release trackedEntity, reset to world transform, cancel any flight first.
export function cesiumView(C,camera,enuToWorld){
  const eye=new C.Cartesian3(),aim=new C.Cartesian3(),dir=new C.Cartesian3()
  const right=new C.Cartesian3(),up=new C.Cartesian3(),normal=new C.Cartesian3()
  function world(point,out){
    C.Cartesian3.fromElements(...point,out)
    return C.Matrix4.multiplyByPoint(enuToWorld,out,out)
  }
  return frame=>{
    if(!frame)return false
    world(frame.eye,eye);world(frame.aim,aim)
    C.Cartesian3.subtract(aim,eye,dir)
    C.Cartesian3.normalize(dir,dir)
    C.Ellipsoid.WGS84.geodeticSurfaceNormal(eye,normal)
    C.Cartesian3.cross(dir,normal,right)
    if(C.Cartesian3.magnitudeSquared(right)<1e-8)return false
    C.Cartesian3.normalize(right,right)
    C.Cartesian3.cross(right,dir,up)
    camera.setView({destination:eye,orientation:{direction:dir,up}})
    return true
  }
}

// Rail path s is the leading nose. Each unit samples two bogie positions, never one rigid train.
export function trainPoses(path,s,units){
  let cursor=s
  return units.map(({length,bogieSpan,gap=.45})=>{
    if(!(length>bogieSpan&&bogieSpan>0&&gap>=0))throw new RangeError("Invalid rail unit")
    const mid=cursor-length/2
    cursor-=length+gap
    if(mid-bogieSpan/2<0||mid+bogieSpan/2>path.length)return null
    const a=path.at(mid-bogieSpan/2),b=path.at(mid+bogieSpan/2)
    return {s:mid,position:mix(a,b,.5),forward:unit(sub(b,a))}
  })
}
