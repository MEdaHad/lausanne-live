// Soft, metric contact footprint. The road/rail deck still provides depth occlusion.
export function contact(width: number, length: number) {
  const C = Cesium
  const plane = C.PlaneGeometry.createGeometry(
    new C.PlaneGeometry({ vertexFormat: C.VertexFormat.POSITION_NORMAL_AND_ST }),
  )
  if (!plane) throw new Error('plane')
  const coords = new C.Cartesian3(width * 1.54, length * 1.18, 1)
  const material = new C.Material({
    fabric: {
      source: `
 czm_material czm_getMaterial(czm_materialInput data){
   czm_material m=czm_getDefaultMaterial(data);
   vec2 d=abs(data.st*2.-1.);
   m.diffuse=vec3(0.);
   m.alpha=.66*(1.-smoothstep(.47,1.,d.x))*(1.-smoothstep(.62,1.,d.y));
   return m;
 }`,
    },
    translucent: true,
  })
  return new C.Primitive({
    geometryInstances: new C.GeometryInstance({ geometry: plane, modelMatrix: C.Matrix4.fromScale(coords) }),
    appearance: new C.MaterialAppearance({ material, translucent: true, faceForward: true }),
    asynchronous: false,
    allowPicking: false,
    show: false,
  })
}
