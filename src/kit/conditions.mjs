// Render controls only. Do not display these artistic values as measurements.
// Supply freshness-checked values. Pass null for unavailable or expired feeds.
export function conditions({cloudPct=null,rainRate=null,windMs=null,daylight=1}={}){
  const limit=(n,max=1)=>Math.max(0,Math.min(n,max))
  const c=Number.isFinite(cloudPct)?limit(cloudPct/100):null
  const k=c??.35
  const r=Number.isFinite(rainRate)?limit(rainRate/8):0
  const sun=limit(daylight)
  return {
    cloudFraction:c,
    skyOpacity:Math.min(1,k*1.11),
    sunFactor:sun*(1-.97*k*k),
    directShadow:sun*(1-k)**1.7,
    skyLight:(.1+.9*sun)*(1-.37*k),
    cloudDriftMs:Number.isFinite(windMs)?limit(windMs,50):0,
    rainParticles:Math.sqrt(r),
    wetTarget:Math.min(1,3*Math.sqrt(r)),
    headlamps:sun<.34||r>.045||k>.88
  }
}
