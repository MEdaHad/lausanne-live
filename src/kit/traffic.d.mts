export function advanceLane<T extends {length:number,s:number,v:number}>(cars:T[],dt:number,options:{speedLimit?:number,stopLines:number[]}):(T&{brake:boolean})[]
