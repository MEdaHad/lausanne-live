import type { CustomShader } from 'cesium'
// Representative consists. Lengths are coupling pitches in metres, not body shell lengths.
export const rail: Record<string, { name: string; lengths: number[] }> = {
  flirt: { name: 'SBB CFF FFS · FLIRT RABe 523', lengths: [21, 16.5, 16.5, 21] },
  icn: { name: 'SBB CFF FFS · ICN RABDe 500', lengths: [28, 26.8, 26.8, 26.8, 26.8, 26.8, 28] },
  duplex: { name: 'SBB CFF FFS · RABe 511 KISS', lengths: [26, 24.5, 24.5, 24.5, 24.5, 26] },
  m1: { name: 'tl · m1 Be 4/6', lengths: [15.5, 15.5] },
  m2: { name: 'tl · m2 Be 8/8', lengths: [15.34, 15.34] },
  leb: { name: 'LEB · Stadler RBe 4/8', lengths: [21, 21] },
}

// Y centre, height and width of the destination glass in glTF metres.
const sign: Record<string, number[]> = {
  m1: [3.145, 0.23, 1.35],
  m2: [3.013, 0.208, 1.24],
  flirt: [3.465, 0.264, 1.44],
  duplex: [3.995, 0.315, 1.39],
  leb: [3.272, 0.25, 1.319],
}
export async function trainModel(kind: string, index: number, line: string, to: string, id: string) {
  const rear = index === rail[kind].lengths.length - 1
  const cab = index === 0 || rear,
    url = '/fleet/' + kind + (cab ? '-cab' : '-coach') + '.glb'
  const params = sign[kind] ?? [1, 1, 1]
  let shader: CustomShader | undefined
  if (cab) {
    const board = document.createElement('canvas')
    board.width = 512
    board.height = 96
    const ctx = board.getContext('2d')!
    ctx.fillStyle = '#090b0c'
    ctx.fillRect(0, 0, 512, 96)
    ctx.fillStyle = kind === 'm1' ? '#b4ffc4' : '#ffb649'
    ctx.textAlign = 'center'
    ctx.textBaseline = 'middle'
    ctx.font = 'bold 76px sans-serif'
    ctx.fillText(line + '  ' + to, 256, 48, 488)
    shader = new Cesium.CustomShader({
      uniforms: {
        u_display: {
          type: Cesium.UniformType.SAMPLER_2D,
          value: new Cesium.TextureUniform({
            typedArray: new Uint8Array(ctx.getImageData(0, 0, 512, 96).data),
            width: 512,
            height: 96,
            repeat: false,
          }),
        },
        u_sign: { type: Cesium.UniformType.VEC3, value: Cesium.Cartesian3.fromArray(params) },
        u_rear: { type: Cesium.UniformType.FLOAT, value: rear ? 1 : 0 },
      },
      fragmentShaderText: `
    void fragmentMain(FragmentInput fsInput,inout czm_modelMaterial m) {
     vec3 p=fsInput.attributes.positionMC;
     if(m.emissive.r>.004 && m.emissive.r<.04){
       vec2 uv=vec2(.5-p.x/u_sign.z,.5-(p.y-u_sign.x)/u_sign.y);
       m.emissive=texture(u_display,uv).rgb*1.25;
     } else if(distance(m.diffuse,vec3(.022,.044,.071))<.026 || distance(m.diffuse,vec3(.051,.095,.153))<.026){
       vec3 n=normalize(fsInput.attributes.normalEC);
       vec3 eye=-normalize(fsInput.attributes.positionEC);
       vec3 ray=czm_inverseViewRotation*reflect(-eye,n);
       float light=dot(ray,normalize(czm_viewerPositionWC));
       float sky=smoothstep(-.12,.6,light);
       float band=smoothstep(.08,.45,abs(dot(eye,n)));
       m.diffuse*=.68;
       m.diffuse+=vec3(.10,.14,.16)*(.2+.8*sky)*(.65+.35*band);
       m.roughness=.096;
     } else if(m.emissive.r>.5){
       if(m.emissive.g>.3) { m.emissive*=1.-u_rear; m.diffuse*=1.-.83*u_rear; }
       else { m.emissive*=u_rear*3.8; }
     }
    }`,
    })
  }
  try {
    return await Cesium.Model.fromGltfAsync({
      url,
      forwardAxis: Cesium.Axis.X,
      id,
      customShader: shader,
      environmentMapOptions: { enabled: false },
    })
  } catch (error) {
    shader?.destroy()
    throw error
  }
}
