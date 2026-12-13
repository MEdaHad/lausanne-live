// One directional lane, fixed time step. Supply actual lane geometry via makePath.
// The host owns routing, traffic lights, junction reservations and changes between lanes.
// Distances refer to vehicle centres. No feed of identifiable cars is used.
export function advanceLane(cars,dt,{speedLimit=13.89,stopLines=[]}={}){
  if(!(dt>0&&dt<=.1&&speedLimit>0))throw new RangeError('Use 10-60 Hz SI steps')
  const ordered=[...cars].sort((a,b)=>b.s-a.s)
  let lead
  return ordered.map(car=>{
    const {s,v,length,desired=speedLimit}=car
    if(![s,v,length,desired].every(Number.isFinite)||length<=0||v<0||desired<=0)
      throw new RangeError('Bad car state')
    let gap=lead?lead.s-s-(lead.length+length)/2:Infinity
    let leaderSpeed=lead?.v??0
    for(const line of stopLines){
      const dist=line-s-length/2
      if(dist>=0&&dist<gap){gap=dist;leaderSpeed=0}
    }
    if(gap<0)throw new RangeError('Overlapping spawn')
    // Intelligent Driver Model with a final hard guard for long queues.
    const safe=1.65+Math.max(0,1.38*v+v*(v-leaderSpeed)/(2*Math.sqrt(1.5*2.25)))
    const accel=Math.max(-7,1.5*(1-(v/Math.min(speedLimit,desired))**4-(safe/Math.max(.01,gap))**2))
    const nextSpeed=Math.max(0,v+dt*accel)
    const wanted=(nextSpeed+v)*dt/2
    const move=Math.min(wanted,Math.max(0,gap-.35))
    lead=car
    return {...car,s:s+move,v:move<wanted?Math.min(nextSpeed,move/dt):nextSpeed,
      brake:accel<-.65||move<wanted,source:'simulated'}
  })
}
