export type Path={length:number,at:(s:number)=>number[],pose:(s:number,span?:number)=>{position:number[],forward:number[],right:number[]}}
export type Shot={eye:number[],aim:number[]}
export function makePath(p:number[][]):Path
export function trainPoses(p:Path,s:number,units:{length:number,bogieSpan:number,gap:number}[]):({position:number[],forward:number[],s:number}|null)[]
export function rideRig():{reset():void;frame(o:{path:Path,s:number,view:string,dt:number,length:number,vehicle:string,resolve?:(f:Shot)=>Shot|null}):Shot|null}
export function cesiumView(c:typeof Cesium,camera:Cesium.Camera,m:Cesium.Matrix4):(f:Shot)=>boolean
