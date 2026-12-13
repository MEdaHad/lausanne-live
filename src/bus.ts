import type * as C from 'cesium'
export const buses = {
  h19: { name: 'HESS lighTram 19 DC', lengths: [10.05, 8.15] },
  h25: { name: 'HESS lighTram 25 DC', lengths: [9.85, 6.7, 7.15] },
  man: { name: 'MAN Lion’s City 12 E', lengths: [12.2] },
}
export type Bus = keyof typeof buses
// Reconstructed finishes, sRGB. No factory paint codes or identity numbers inferred.
export const paletteV1 = [
  '#f5f6f4',
  '#124bab',
  '#101824',
  '#1e3442',
  '#17191c',
  '#96a5ad',
  '#767a81',
  '#cd1427',
  '#ffad25',
  '#fff8dd',
  '#0850b7',
  '#62be8f',
  '#244581',
  '#30343a',
  '#eef3f7',
  '#080b11',
]
type V = [number, number, number]
function atlas(line: string, to: string) {
  const canvas = document.createElement('canvas')
  canvas.width = 1024
  canvas.height = 512
  const c = canvas.getContext('2d')!
  c.fillStyle = '#090e10'
  c.fillRect(0, 0, 1024, 512)
  paletteV1.forEach((v, i) => {
    c.fillStyle = v
    c.fillRect(i * 64, 0, 64, 64)
  })
  c.fillStyle = '#ffbd47'
  c.textBaseline = 'middle'
  c.textAlign = 'center'
  c.font = 'bold 136px monospace'
  c.fillText(line, 180, 161, 320)
  c.font = 'bold 90px Arial'
  c.fillText(line + '  ' + to, 512, 357, 975)
  for (let x = 0; x < 1024; x += 5) {
    c.fillStyle = '#0003'
    c.fillRect(x, 65, 1, 447)
  }
  return canvas
}
// X across, Y forward, Z up, origin at the tyre contact plane.
export function coach(kind: Bus, index: number, line: string, to: string, id: string) {
  const lens = buses[kind].lengths,
    L = lens[index],
    f = L / 2,
    b = -f,
    front = index === 0,
    rear = index === lens.length - 1
  const hess = kind[0] === 'h',
    man = kind === 'man',
    roof = hess ? 3.18 : man ? 3.06 : 3.01,
    blue = man ? 10 : 1
  const pos: number[] = [],
    uv: number[] = [],
    indices: number[] = [],
    normals: number[] = []
  const rect = (color: number, a: V, b: V, c: V, d: V) => {
    const base = pos.length / 3
    let v = Cesium.Cartesian3.fromArray(a),
      u = Cesium.Cartesian3.subtract(Cesium.Cartesian3.fromArray(b), v, new Cesium.Cartesian3()),
      w = Cesium.Cartesian3.subtract(Cesium.Cartesian3.fromArray(c), v, new Cesium.Cartesian3())
    let n = Cesium.Cartesian3.cross(u, w, new Cesium.Cartesian3())
    if (Cesium.Cartesian3.magnitudeSquared(n) < 1e-16) return
    Cesium.Cartesian3.normalize(n, n)
    pos.push(...a, ...b, ...c, ...d)
    for (let i = 0; i < 4; i++) normals.push(n.x, n.y, n.z)
    indices.push(base, base + 1, base + 2, base, base + 2, base + 3)
    if (color < 0) {
      let [r, t, o] = color === -1 ? [0.35, 0.864, 0.5] : [1, 0.45, 0.16]
      uv.push(0, o, r, o, r, t, 0, t)
    } else for (let i = 0; i < 4; i++) uv.push((color + 0.5) / 16, 0.94)
  }
  const box = (c: number, x: number, y: number, z: number, w: number, l: number, h: number) => {
    const p = (a: number, b: number, d: number): V => [x + (w * a) / 2, y + (l * b) / 2, z + (h * d) / 2]
    for (const s of [-1, 1]) {
      rect(c, p(-s, -1, s), p(s, -1, s), p(s, 1, s), p(-s, 1, s))
      rect(c, p(s, -s, -1), p(s, s, -1), p(s, s, 1), p(s, -s, 1))
      rect(c, p(s, s, -1), p(-s, s, -1), p(-s, s, 1), p(s, s, 1))
    }
  }
  function wheel(s: number, y: number, r: number, color: number, x: number) {
    const rim = (i: number, u: number, rad = r): V => [
      s * u,
      y + Math.cos((i * Math.PI) / 12) * rad,
      0.485 + Math.sin((i * Math.PI) / 12) * rad,
    ]
    for (let i = 0; i < 24; i++) {
      rect(color, rim(i, x), rim(i + s, x), rim(i + s, x, 0.001), rim(i, x, 0.001))
      rect(color, rim(i, x - 0.22), rim(i + s, x - 0.22), rim(i + s, x), rim(i, x))
    }
  }
  // Bevelled body rings with a separately raked front windscreen.
  const profile = (z: number): V[] => {
    const rake = front ? Math.max(0, z - 1.55) * (man ? 0.19 : hess ? 0.118 : 0.09) : 0
    const a = front ? (man ? 0.36 : 0.24) : 0.085,
      w = z > roof - 0.08 ? 1.22 : 1.272
    return [
      [-w, b + 0.11, z],
      [-w + 0.11, b, z],
      [w - 0.11, b, z],
      [w, b + 0.11, z],
      [w, f - a - rake, z],
      [w - a, f - rake, z],
      [-w + a, f - rake, z],
      [-w, f - a - rake, z],
    ]
  }
  let prev = profile(0.29)
  const bands = [
    [0.39, 13],
    [0.73, hess || man ? 0 : blue],
    [man ? 0.89 : 1.07, 0],
    [man ? 0.94 : 1.13, 2],
    [2.56, 3],
    [2.79, 2],
    [2.89, 0],
    [roof - 0.09, 0],
    [roof, 0],
  ]
  for (let [z, color] of bands) {
    const next = profile(z)
    for (let i = 0; i < 8; i++) {
      let j = (i + 1) % 8
      const bonnet = front && i >= 4 && i <= 6 && z <= 1.08
      rect(bonnet && man ? blue : bonnet && hess && i === 6 ? 1 : color, prev[i], prev[j], next[j], next[i])
    }
    prev = next
  }
  box(0, 0, 0, roof - 0.04, 2.45, L - 0.28, 0.1)
  box(13, 0, 0, 0.33, 1.95, L - 0.16, 0.26)
  const axles = front ? [f - 2.74, f - (man ? 8.745 : 8.64)] : [b + 2.36]
  for (const s of [-1, 1]) {
    const doors = front
      ? [f - 1.19, f - 6.15, ...(man ? [b + 1.12] : [])]
      : [f - 1.45, ...(rear ? [b + 1.03] : [])]
    for (let i = b + 0.22; i < f - 0.4; i += 1.39) {
      box(2, s * 1.275, i, man ? 1.77 : 1.88, 0.028, 0.068, man ? 1.73 : 1.5)
      box(5, s * 1.277, i + 0.04, 1.88, 0.014, 0.009, 1.35)
    }
    box(2, s * 1.277, -0.05, 2.3, 0.02, L - 0.58, 0.037)
    box(5, s * 1.278, -0.05, man ? 0.907 : 1.09, 0.019, L - 0.55, 0.022)
    if (s === 1)
      for (const y of doors) {
        box(2, 1.279, y, 1.52, 0.028, 1.38, 2.43)
        for (let side of [-1, 1]) {
          box(3, 1.296, y + side * 0.326, 1.54, 0.018, 0.577, 2.21)
          box(5, 1.307, y + side * 0.326, 0.42, 0.015, 0.53, 0.036)
          box(8, 1.308, y + side * 0.326, 1.1, 0.015, 0.035, 0.44)
        }
      }
    for (let y of axles) {
      wheel(s, y, 0.504, 4, 1.28)
      wheel(s, y, 0.316, 5, 1.286)
      wheel(s, y, 0.202, 6, 1.292)
      wheel(s, y, 0.103, 5, 1.298)
      for (let i = 0; i < 8; i++)
        box(
          4,
          s * 1.295,
          y + 0.24 * Math.sin(i * 0.7854),
          0.485 + 0.24 * Math.cos(i * 0.7854),
          0.015,
          0.045,
          0.045,
        )
    }
    if (front) {
      box(2, s * 1.375, f - 0.52, 2.53, 0.34, 0.06, 0.054)
      box(2, s * 1.527, f - 0.52, hess ? 2.47 : 2.28, 0.095, 0.15, hess ? 0.15 : 0.43)
    }
    if (hess && ((rear && s < 0) || (front && s > 0))) {
      const m = front ? f - 2.8 : b + 2.8
      box(1, s * 1.273, m, 2.943, 0.019, 4.91, 0.302)
      box(1, s * 1.206, m, 3.27, 0.015, 4.92, 0.264)
    }
    if (front && s < 0 && (man || hess)) box(blue, -1.273, f - 0.768, 0.629, 0.012, man ? 0.91 : 1.05, 0.478)
    if (man && s < 0) {
      for (let i = 0; i < 11; i++) box(13, -1.279, b + 1.49, 0.411 + i * 0.039, 0.018, 2.16, 0.017)
      for (let i = 0; i < 13; i++)
        for (let j = 0; j < 5; j++) {
          const y = f - 0.55 - i * 0.235 - j * 0.172,
            z = 0.435 + j * 0.104
          if (Math.abs(y - axles[0]) < 0.57 && z < 0.895) continue
          const tile = (u: number, v: number): V => [-1.289, y + u, z + v]
          rect(
            (i + j) % 3 === 0 ? 11 : i < 4 ? 10 : 12,
            tile(-0.127, 0),
            tile(0, 0.093),
            tile(0.128, 0),
            tile(0, -0.093),
          )
        }
    }
    for (let y = b + 0.38; y < f - 0.4; y += 2.2) box(8, s * 1.284, y, 0.455, 0.025, 0.118, 0.04)
    if (hess) box(0, s * 1.16, -0.14, 3.29, 0.08, L - 0.94, 0.25)
  }
  for (let i = 0; i < (man ? 5 : hess ? 3 : 1); i++) {
    const y = b + 1.25 + i * (man ? 2.22 : 1.87)
    box(5, 0, y, roof + 0.12, 1.87, 1.54, 0.24)
    for (let j = -4; j < 5; j++) box(13, 0, y + j * 0.128, roof + 0.249, 1.44, 0.05, 0.016)
  }
  if (!rear)
    for (let j = 0; j < 11; j++)
      box(j % 2 ? 13 : 6, 0, b - 0.026 - j * 0.053, 1.68, j % 2 ? 2.34 : 2.42, 0.054, 2.78)
  if (rear) {
    box(2, 0, b - 0.015, 2, 2.31, 0.035, 1.62)
    box(3, 0, b - 0.04, 1.87, 2.17, 0.024, 1.23)
    box(man || hess ? 0 : blue, 0, b - 0.036, 0.936, 2.3, 0.055, 0.53)
    for (let i = 0; i < 10; i++) box(2, 0, b - 0.053, 1.345 + i * 0.107, 2.138, 0.007, 0.009)
    box(5, 0, b - 0.054, 1.27, 2.17, 0.012, 0.025)
    box(13, 0, b - 0.063, 0.423, 2.22, 0.028, 0.061)
    box(7, 0, b - 0.068, 2.874, 0.6, 0.043, 0.034)
    box(2, 0, b - 0.064, 2.58, 0.87, 0.04, 0.42)
    rect(
      -1,
      [-0.42, b - 0.088, 2.385],
      [0.42, b - 0.088, 2.385],
      [0.42, b - 0.088, 2.775],
      [-0.42, b - 0.088, 2.775],
    )
    for (let j = 0; j < (hess ? 6 : 11); j++) box(13, 0, b - 0.072, 0.733 + j * 0.035, 1.04, 0.024, 0.019)
    box(14, 0, b - 0.069, 0.545, 0.42, 0.02, 0.133)
    for (let s of [-1, 1]) {
      box(2, s * 1.056, b - 0.058, 0.859, 0.205, 0.03, 0.675)
      for (let i = 0; i < 4; i++)
        box([7, 9, 7, 8][i], s * 1.056, b - 0.08, 0.65 + i * 0.142, 0.149, 0.02, 0.098)
      box(7, s * 1.024, b - 0.076, 2.746, 0.183, 0.03, 0.06)
      if (hess) {
        box(6, s * 0.496, b + 4.65, 3.43, 0.39, 1.85, 0.17)
        const x = s * 0.31
        {
          const q = (dx: number, dz: number, t: number): V => [x + dx, b + 4.83 - 6.4 * t, 3.5 + 2.1 * t + dz]
          rect(13, q(-0.037, 0, 0), q(0.037, 0, 0), q(0.037, 0, 1), q(-0.037, 0, 1))
          rect(13, q(0, -0.04, 0), q(0, 0.04, 0), q(0, 0.04, 1), q(0, -0.04, 1))
        }
        box(4, x, b - 1.57, 5.6, 0.083, 0.39, 0.114)
        box(6, s * 0.779, b - 0.095, 1.05, 0.22, 0.15, 0.24)
      }
    }
  }
  if (front) {
    rect(-2, [1, f - 0.06, 2.4], [-1, f - 0.06, 2.4], [-1, f - 0.105, 2.78], [1, f - 0.105, 2.78])
    if (hess) box(1, -0.684, f + 0.012, 0.648, 0.708, 0.018, 0.491)
    for (const x of [-0.54, 0.45]) {
      const w = (u: number, z: number): V => [
        x + u,
        f + 0.02 - Math.max(0, z - 1.55) * (man ? 0.19 : hess ? 0.118 : 0.09),
        z,
      ]
      rect(4, w(0.295, 1.16), w(0.256, 1.16), w(-0.295, 1.98), w(-0.266, 1.98))
      rect(4, w(-0.328, 1.71), w(-0.36, 1.71), w(-0.247, 2.27), w(-0.215, 2.27))
    }
    box(2, 0, f + 0.012, 0.898, 2.07, 0.05, 0.16)
    for (let s of [-1, 1]) {
      box(9, s * 0.847, f + 0.044, 0.652, 0.32, 0.03, 0.12)
      box(8, s * 0.986, f + 0.044, 0.82, 0.088, 0.044, 0.085)
      rect(
        -2,
        [s * 1.31, -s * 1.09 + f - 4.5, 2.18],
        [s * 1.31, s * 1.09 + f - 4.5, 2.18],
        [s * 1.31, s * 1.09 + f - 4.5, 2.54],
        [s * 1.31, -s * 1.09 + f - 4.5, 2.54],
      )
    }
  }
  const attributes = new Cesium.GeometryAttributes()
  const attr = (values: number[], n: number, d = false) =>
    new Cesium.GeometryAttribute({
      componentDatatype: d ? Cesium.ComponentDatatype.DOUBLE : Cesium.ComponentDatatype.FLOAT,
      componentsPerAttribute: n,
      values: d ? new Float64Array(values) : new Float32Array(values),
    })
  attributes.position = attr(pos, 3, true)
  attributes.normal = attr(normals, 3)
  attributes.st = attr(uv, 2)
  const geometry = new Cesium.Geometry({
    attributes,
    indices: new Uint16Array(indices),
    primitiveType: Cesium.PrimitiveType.TRIANGLES,
    boundingSphere: Cesium.BoundingSphere.fromVertices(pos),
  })
  const material = new Cesium.Material({
    fabric: {
      uniforms: { surface: atlas(line, to), darkness: 0, braking: 0, blink: 0 },
      source: `
 czm_material czm_getMaterial(czm_materialInput inputData){
 czm_material m=czm_getDefaultMaterial(inputData);
 vec2 st=inputData.st;
 vec3 paint=texture(surface,st).rgb;
 float k=floor(st.x*16.);
 vec3 n=normalize(inputData.normalEC),v=normalize(inputData.positionToEyeEC);
 float sky=dot(czm_inverseViewRotation*n,normalize(czm_viewerPositionWC));
 float light=.86+.16*sky+.18*max(0.,dot(n,czm_sunDirectionEC));
 if(st.y<.90){m.emission=paint;}
 else if(k==3.){
 vec3 ray=czm_inverseViewRotation*reflect(-v,n);
 float f=dot(ray,normalize(czm_viewerPositionWC));
 m.emission=mix(paint,vec3(.53,.65,.75),smoothstep(-.22,.15,f)*.51+.06*smoothstep(-.03,.02,f)+pow(1.-abs(dot(n,v)),4.)*.36)*(1.-darkness*.51);
 }else if(k==7.||k==8.||k==9.){
 m.emission=paint*(k==7.?.72+braking*.8:k==8.?.7+blink*.7:.77+darkness*.65);
 }else{m.emission=paint*light*(1.-darkness*.53);}
 m.diffuse=vec3(0.);return m;}`,
    },
    translucent: false,
  })
  return new Cesium.Primitive({
    geometryInstances: new Cesium.GeometryInstance({ geometry, id }),
    appearance: new Cesium.MaterialAppearance({ material, faceForward: true, translucent: false }),
    asynchronous: false,
  })
}
