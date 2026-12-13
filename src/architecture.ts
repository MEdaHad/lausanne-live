// swissBUILDINGS3D v1 uses a Z-up model space per batch, with per-feature floor levels.
// Keep detail in this frame: interpolating ECEF floats loses window-frame precision.
import type * as C from 'cesium'

export function createArchitecture() {
  return new Cesium.CustomShader({
    lightingModel: Cesium.LightingModel.UNLIT,
    uniforms: {
      night: { type: Cesium.UniformType.FLOAT, value: 0 },
      overcast: { type: Cesium.UniformType.FLOAT, value: 0 },
    },
    varyings: {
      v_face: Cesium.VaryingType.VEC3,
      v_area: Cesium.VaryingType.VEC3,
    },
    vertexShaderText: `
      void vertexMain(VertexInput vsInput, inout czm_modelVertexOutput vsOutput){
        v_face=vsInput.attributes.normalMC;
        vec3 delta=(czm_model*vec4(vsInput.attributes.positionMC,1.)).xyz-vec3(4367558.82730923,507661.40205804,4605475.02681656);
        v_area=vec3(dot(delta,vec3(-0.11545726,0.99331245,0.00000000)),dot(delta,vec3(-0.72075026,-0.08377611,0.68811382)),dot(delta,vec3(0.68351202,0.07944774,0.72560277)));
      }
    `,
    fragmentShaderText: `
float grain(vec2 p){
  vec3 r=fract(p.xyx*vec3(.1031,.103,.0973));
  r+=dot(r,r.yzx+33.33);
  return fract((r.x+r.y)*r.z);
}
float rect(vec2 p, vec2 size, float aa){
  vec2 d=abs(p)-size;
  return 1.-smoothstep(-aa,aa,max(d.x,d.y));
}
float line(float x,float width,float aa){return 1.-smoothstep(width-aa,width+aa,abs(x));}
void fragmentMain(FragmentInput fsInput,inout czm_modelMaterial material){
  vec3 p=fsInput.attributes.positionMC;
  float fid=0.;
  #ifdef HAS_SELECTED_FEATURE_ID
    fid=float(fsInput.featureIds.featureId_0);
    vec3 encoded=texture(model_batchTexture,vec2((fid+.5)*model_textureStep.x,.5)).rgb;
    if(encoded.b<.5)p.z-=dot(floor(encoded.rg*255.+.5),vec2(256.,1.))*.02-655.;
  #endif
  vec3 n=normalize(v_face);
  vec3 en=normalize(fsInput.attributes.normalEC);
  vec3 ec=fsInput.attributes.positionEC;
  float dist=length(ec);
  vec3 eye=-ec/max(dist,0.001);
  vec2 axis=length(n.xy)>.001?normalize(vec2(-n.y,n.x)):vec2(1.,0.);
  float x=dot(p.xy,axis);
  vec2 uv=vec2(x,p.z);
  float seed=fract((fid+1.)*.618034);
  bool gothic=all(lessThan(abs(v_area.xy-vec2(391.,401.)),vec2(61.,20.))); bool old=distance(v_area.xy,vec2(520.,470.))<480.;
  bool flon=distance(v_area.xy,vec2(-330.,120.))<320.;
  bool lake=v_area.y< -860.;
  bool station=distance(v_area.xy,vec2(-260.,-340.))<300.;
  bool modern=flon||(!old && !lake && seed<.21);
  float aa=clamp(max(fwidth(p.x)+fwidth(p.y),fwidth(p.z))*.46, .004, .42);
  float fade=1.-smoothstep(220.,750.,dist);
  float fine=1.-smoothstep(55.,170.,dist);
  float direct=max(0.,dot(en,czm_sunDirectionEC));
  vec3 outdoor=czm_viewRotation*vec3(.3,-.9,-.15);
  float facing=dot(en,outdoor);
  float light=mix(.67+.19*facing+.27*direct,.78+.11*facing,overcast);
  vec3 day=mix(vec3(.87,.80,.68),vec3(.98,.94,.85),seed);
  if(seed>.69)day=mix(vec3(.86,.72,.57),vec3(.77,.56,.45),seed*.86);
  if(old)day=mix(vec3(.62,.62,.54),vec3(.89,.8,.64),seed);
  if(modern)day=mix(vec3(.62,.64,.65),vec3(.89,.86,.8),seed);
  if(station)day=mix(vec3(.76,.63,.5),vec3(.9,.85,.74),seed);
  vec3 emission=vec3(0.);
  if(gothic){
    // Follow the surveyed nave and towers with molasse courses and paired lancets.
    vec2 block=fract(vec2(x*.77+.5*floor(p.z*2.3),p.z*2.3));
    float mortar=max(line(block.y-.5,.025,aa),line(block.x-.5,.012,aa));
    day=vec3(.71,.68,.58)*(1.-.14*mortar*fine);
    vec2 q=vec2(mod(x+2.5,5.)-2.5,mod(p.z,8.2)-4.6);
    float arch=max(abs(q.x)-1.35,max(-2.52-q.y,q.y-2.8+q.x*q.x*.76));
    float leading=max(line(q.x,.10,aa),line(q.y-.82,.065,aa));
    vec3 glass=mix(vec3(.13,.19,.24),vec3(.35,.2,.16),grain(floor(q*5.)));
    day=mix(day,mix(glass,day,leading),1.-smoothstep(-aa,aa,arch));
    day*=1.+line(arch-.19,.12,aa)*.18;
    if(abs(n.z)>.055)day=vec3(.28,.315,.345)*(1.-.18*line(fract(x*2.)-.5,.055,aa));
  }else if(abs(n.z)>.13){
    // Tangent-space staggered clay tiles on pitched roofs, metal seams on flats.
    vec2 roof=vec2(x,dot(p,cross(n,vec3(axis,0.))));
    float slope=smoothstep(.02,.15,1.-abs(n.z));
    vec2 st=roof/vec2(.245,.335);
    st.x+=mod(floor(st.y),2.)*.5;
    vec2 q=fract(st);
    float kiln=grain(floor(st));
    float detail=1.-smoothstep(.018,.145,aa);
    vec3 slate=mix(vec3(.34,.36,.40),vec3(.55,.535,.49),seed);
    vec3 clay=mix(vec3(.47,.24,.15),vec3(.72,.42,.28),seed);
    day=mix(slate,clay,(!modern&&seed>.16)?slope:0.);
    day*=1.+detail*(slope*(.21*(kiln-.5)-.22*step(q.y,.11)+.072*sin(q.x*6.283))-.13*line(fract(roof.x*.9)-.5,.02,aa)*(1.-slope));
    light+=.08;
  }else if(fade>.001){
    float h=3.2;
    if(p.z<-.04)p.z=mod(p.z,4.);
    bool shop=p.z<4.;
    bool glass=shop&&(lake||station||old||flon||seed>.67);
    float width=3.2;
    vec2 id=floor(vec2(x/width+.5,(p.z-4.)/h));
    vec2 b=vec2(x-id.x*width,shop?p.z-1.92:p.z-5.6-id.y*h);
    vec2 size=glass?vec2(1.42,1.48):(modern?vec2(1.15,1.05):vec2(.62,.94));
    float r=grain(id+seed*137.);
    
    bool balcony=!shop&&mod(id.x+fid,3.)==0.;
    bool entrance=shop&&mod(id.x+fid,5.)==0.;
    if(balcony){size.y+=.20;b.y+=.20;}
    if(entrance){size=vec2(.88,1.5);b.y+=.32;}
    float wallDamage=(grain(floor(uv*35.))-.5)*.062*fine;
    vec3 wall=day*(1.+wallDamage-.17*(1.-smoothstep(.15,1.2,p.z)));
    if(shop||old||station){
      float course=floor(uv.y/.41);
      vec2 mortar=fract(vec2(uv.x*.85+.5*mod(course,2.),uv.y/.41));
      wall*=1.-fine*(.12*line(mortar.y-.5,.02,aa*2.)+.09*line(mortar.x-.5,.012,aa));
      if(shop)wall*=.83;
    }
    if(!modern){
      // Course bands, sills, painted louvres.
      wall*=1.-.18*line(p.z-3.78,.13,aa)+.13*line(p.z-3.96,.075,aa);
      if(!shop&&!balcony&&seed>.19){
        vec2 q=vec2(abs(b.x)-.99,b.y);
        vec3 wood=mix(vec3(.15,.245,.20),vec3(.42,.30,.24),step(.72,seed));
        wood*=1.+fine*(.12*cos(q.y*93.)+.22*(1.-rect(q,vec2(.19,.85),aa)));
        wall=mix(wall,wood,rect(q,vec2(.25,.94),aa));
      }
    }
    wall*=1.-.24*rect(b+vec2(-.028,.13),size+vec2(.132,.114),aa);
    wall=mix(wall,day*1.15,rect(b,size+.12,aa));
    wall=mix(wall,vec3(.79,.766,.697),rect(b+vec2(0.,size.y+.13),vec2(size.x+.18,.063),aa));
    float pane=rect(b,size,aa);
    vec3 frame=modern||glass?vec3(.138,.16,.18):vec3(.76,.74,.68);
    vec3 reflectDir=czm_inverseViewRotation*reflect(-eye,en);
    float grad=smoothstep(-.56,.13,dot(reflectDir,normalize(fsInput.attributes.positionWC)));
    vec3 sky=mix(vec3(.13,.145,.16),vec3(.4,.53,.65),grad);
    sky=mix(sky,vec3(.48,.5,.52),.4*overcast);
    float fres=pow(1.-clamp(dot(eye,en),.0,1.),3.);
    vec3 room=mix(vec3(.065,.072,.09),vec3(.26,.205,.15),r);
    float curtain=step(.71,r)*smoothstep(-.64,.34,b.x-.22*sin(r*83.));
    room+=curtain*(.15+.04*cos(b.x*34.));
    float lit=step(glass?.35:.78,r);
        // Project a second, recessed plane through the opening. Its curtains,
    // transom shadows and interior fixtures move behind the static frame.
    vec3 zenith=czm_viewRotation*normalize(fsInput.attributes.positionWC);
    vec2 slope=vec2(dot(eye,cross(zenith,en)),dot(eye,zenith))/max(.26,dot(eye,en));
    vec2 back=b-slope*.68;
    float inner=rect(back,size*1.12,aa);
    float blinds=step(.63,r)*smoothstep(.08,.18,back.y+.2*sin(r*50.));
    room=mix(room,vec3(.64,.59,.51)*(.93+.07*cos(back.y*64.)),blinds*.79*fine);
    room*=.65+.35*inner;
    vec3 window=mix(room,sky,.45+.53*fres+.15*r);
    window+=vec3(.09,.077,.062)*lit;
    if(glass){
      float lamp=length(back-vec2((r-.5)*1.7,.68));
            window+=vec3(.91,.60,.24)*exp(-lamp*2.3);
      window+=vec3(.47,.27,.12)*rect(vec2(back.x-(r-.5)*1.7,back.y-.68),vec2(.19,.072),aa);
      window*=1.-.19*step(back.y,-.36)*step(.3,fract(back.y*2.4));
    }
    float inside=rect(b-slope*.17+vec2(-.04,.075),size-.05,aa);
    window*=.64+.36*inside;
    float mullion=max(line(b.x,.038,aa),line(b.y-.33*size.y,.041,aa));
    if(glass)mullion=max(mullion,line(abs(b.x)-.79,.027,aa));
    float clear=(1.-mullion)*rect(b,size-.07,aa);
    float bars=0.;
    if(balcony){
      bars=max(line(b.y+.34,.046,aa),line(b.y+.94,.029,aa));
      bars=max(bars,step(b.y,-.34)*line(fract(b.x*7.)-.5,.073,aa*6.))*fine;
    }
    window=mix(frame,window,clear);
    window=mix(window,vec3(.107,.117,.13),bars);
    wall=mix(wall,window,pane);
    emission=vec3(1.,.69,.35)*lit*clear*pane*(1.-bars)*(.45+.4*smoothstep(-1.2,1.,b.y));
    day=mix(day,wall,fade);
    emission*=fade;
  }
  day*=1.-.15*(1.-smoothstep(.15,3.4,p.z));
  vec3 srgb=day*mix(vec3(light),vec3(.226,.272,.36),night)+emission*night;
  material.diffuse=srgb*srgb;
}
    `,
  })
}

// Only near batches need extra geometry. Pin the optional decoding adapter to the
// version in package-lock; unknown mesh layouts retain the procedural material.
type BufferView = { sizeInBytes: number; getBufferData(out: ArrayBufferView): void }
type MeshPart = {
  primitive: {
    attributes: {
      semantic: string
      count: number
      buffer?: BufferView
      quantization?: {
        quantizedVolumeOffset: C.Cartesian3
        quantizedVolumeStepSize: C.Cartesian3
        componentDatatype: number
      }
    }[]
    indices?: { buffer?: BufferView; count: number; indexDatatype: number }
  }
}
type Graph = {
  computedModelMatrix: C.Matrix4
  _runtimeNodes: { computedTransform: C.Matrix4; runtimePrimitives: MeshPart[] }[]
}
type Wall = {
  landmark?: boolean
  a: number
  b: number
  nx: number
  ny: number
  plane: number
  low: number
  high: number
  id: number
}
type Block = { matrix: C.Matrix4; walls: Wall[] }
type Cache = { blocks: Block[]; decor?: C.Primitive; last?: C.Cartesian3; night?: boolean }

export function installArchitecture(tileset: C.Cesium3DTileset, widget: C.CesiumWidget) {
  const scene = widget.scene
  tileset.colorBlendMode = Cesium.Cesium3DTileColorBlendMode.REPLACE
  const cache = new Map<C.Cesium3DTile, Cache>()
  facades.set(scene, cache)
  const decodedTiles = new WeakMap<C.Cesium3DTile, Block[]>()
  let last = -Infinity,
    warned = false
  const visible = new Set<C.Cesium3DTile>()
  const seen = tileset.tileVisible.addEventListener((tile: C.Cesium3DTile) => visible.add(tile))
  const drop = (tile: C.Cesium3DTile) => {
    const c = cache.get(tile)
    if (c?.decor) scene.primitives.remove(c.decor)
    cache.delete(tile)
  }
  const off = tileset.tileUnload.addEventListener((tile: C.Cesium3DTile) => {
    decodedTiles.delete(tile)
    visible.delete(tile)
    drop(tile)
  })
  const update = scene.postRender.addEventListener(() => {
    const now = performance.now()
    if (now - last < 135) {
      visible.clear()
      return
    }
    last = now
    const camera = scene.camera.positionWC
    const night = !!tileset.customShader?.uniforms.night?.value
    let decoded = false,
      rebuilt = false
    for (const tile of cache.keys()) if (tile.boundingSphere.distanceSquaredTo(camera) > 210 ** 2) drop(tile)
    for (const tile of visible) {
      if (tile.boundingSphere.distanceSquaredTo(camera) > 170 ** 2 || !tile.content.featuresLength) continue
      let c = cache.get(tile)
      try {
        if (!c && !decoded) {
          decoded = true
          const model = (tile.content as unknown as { _model?: { sceneGraph: Graph } })._model
          let blocks = decodedTiles.get(tile)
          if (!blocks) {
            blocks = model?.sceneGraph ? decode(model.sceneGraph, tile.content, scene) : []
            if (blocks.length) decodedTiles.set(tile, blocks)
          }
          c = { blocks }
          cache.set(tile, c)
        }
        if (!c || rebuilt || !c.blocks.length) continue
        if (c.last && night === c.night && Cesium.Cartesian3.distance(c.last, camera) < 45) continue
        rebuilt = true
        const next = accessories(c.blocks, camera, night)
        if (c.decor) scene.primitives.remove(c.decor)
        c.decor = next ? scene.primitives.add(next) : undefined
        c.last = Cesium.Cartesian3.clone(camera)
        c.night = night
        scene.requestRender()
      } catch (e) {
        if (!warned) {
          console.warn('Near architecture unavailable', e)
          warned = true
        }
        drop(tile)
        cache.set(tile, { blocks: [] })
      }
    }
    visible.clear()
  })
  return () => {
    facades.delete(scene)
    seen()
    off()
    update()
    for (const tile of cache.keys()) drop(tile)
  }
}
function decode(graph: Graph, content: C.Cesium3DTileContent, scene: C.Scene): Block[] {
  const blocks: Block[] = []
  const V = Cesium.Cartesian3,
    M = Cesium.Matrix4
  for (const node of graph._runtimeNodes) {
    if (!node) continue
    const matrix = M.multiply(graph.computedModelMatrix, node.computedTransform, new M())
    const carto = Cesium.Cartographic.fromCartesian(M.getTranslation(matrix, new V()))
    if (!carto) continue
    const walls: Wall[] = []
    for (const part of node.runtimePrimitives) {
      const { attributes, indices } = part.primitive
      const pos = attributes.find((a) => a.semantic === 'POSITION')
      const fid = attributes.find((a) => a.semantic === '_FEATURE_ID')
      if (
        !pos?.buffer ||
        !indices?.buffer ||
        !fid?.buffer ||
        pos.count > 150000 ||
        fid.buffer.sizeInBytes !== pos.count * 4 ||
        pos.buffer.sizeInBytes !== pos.count * 12
      )
        continue
      const p = new Float32Array(pos.count * 3),
        ids = new Float32Array(pos.count)
      pos.buffer.getBufferData(p)
      fid.buffer.getBufferData(ids)
      const ix =
        indices.indexDatatype === 5123 ? new Uint16Array(indices.count) : new Uint32Array(indices.count)
      if (ix.byteLength !== indices.buffer.sizeInBytes) continue
      indices.buffer.getBufferData(ix)
      const q = pos.quantization
      const base = new Map<number, number>()
      for (let j = 0; j < p.length; j += 3) {
        if (q) {
          const o = q.quantizedVolumeOffset,
            k = q.quantizedVolumeStepSize
          p[j] = o.x + p[j] * k.x
          p[j + 1] = o.y + p[j + 1] * k.y
          p[j + 2] = o.z + p[j + 2] * k.z
        }
        const id = Math.round(ids[j / 3])
        if (!Number.isFinite(id) || id < 0 || id >= content.featuresLength) continue
        if (!base.has(id)) {
          const ll = Cesium.Cartographic.fromCartesian(
            M.multiplyByPoint(matrix, new V(p[j], p[j + 1], p[j + 2]), new V()),
          )
          const height = scene.globe.getHeight(ll)
          const dz =
            height !== undefined && height > 300 && Math.abs(height - ll.height) < 55
              ? height - ll.height + p[j + 2]
              : Infinity
          base.set(id, dz)
        }
      }
      const unique = new Map<string, Wall>()
      for (let j = 0; j < ix.length; j += 3) {
        const i = ix[j] * 3,
          k = ix[j + 1] * 3,
          l = ix[j + 2] * 3,
          id = Math.round(ids[i / 3])
        const ax = p[k] - p[i],
          ay = p[k + 1] - p[i + 1],
          az = p[k + 2] - p[i + 2]
        const bx = p[l] - p[i],
          by = p[l + 1] - p[i + 1],
          bz = p[l + 2] - p[i + 2]
        let nx = ay * bz - az * by,
          ny = az * bx - ax * bz
        const length = Math.hypot(nx, ny)
        if (length < 6 || Math.abs(ax * by - ay * bx) > 0.012 * length) continue
        nx /= length
        ny /= length
        const x = (t: number) => -p[t] * ny + p[t + 1] * nx
        const a = Math.min(x(i), x(k), x(l)),
          b = Math.max(x(i), x(k), x(l))
        if (b - a < 2.9) continue
        const plane = nx * p[i] + ny * p[i + 1]
        const key = [id, Math.round(a * 10), Math.round(b * 10), Math.round(plane * 10)].join('/')
        let wall = unique.get(key)
        const low = Math.min(p[i + 2], p[k + 2], p[l + 2]),
          high = Math.max(p[i + 2], p[k + 2], p[l + 2])
        if (wall) {
          wall.low = Math.min(low, wall.low)
          wall.high = Math.max(high, wall.high)
        } else unique.set(key, { id, a, b, nx, ny, plane, low, high })
      }
      for (const wall of unique.values()) {
        const baseZ = base.get(wall.id)
        if (baseZ === undefined || !Number.isFinite(baseZ)) continue
        const value = Math.min(65535, Math.max(0, Math.round((baseZ + 655) * 50)))
        content.getFeature(wall.id).color = Cesium.Color.fromBytes(value >> 8, value & 255, 0, 255)
        const f = content.getFeature(wall.id)
        wall.landmark =
          Math.abs(f.getProperty('Longitude') - 6.6351) < 0.0008 &&
          Math.abs(f.getProperty('Latitude') - 46.52261) < 0.0002
        walls.push(wall)
        wall.low = Math.max(wall.low, baseZ)
      }
    }
    if (walls.length) blocks.push({ walls, matrix })
  }
  return blocks
}

// One opaque, vertex-coloured draw per nearby tile. All clips are expressed in
// metres along actual vertical triangles, with no separate satellite overlay.
function accessories(blocks: Block[], camera: C.Cartesian3, night: boolean): C.Primitive | undefined {
  const positions: number[] = [],
    colors: number[] = [],
    indices: number[] = []
  const V = Cesium.Cartesian3,
    M = Cesium.Matrix4,
    pt = new V()
  for (const { walls, matrix } of blocks) {
    const eye = M.multiplyByPoint(M.inverseTransformation(matrix, new M()), camera, new V())
    for (const w of walls) {
      if (w.landmark) continue
      if (positions.length > 135000) break
      const { nx, ny, plane, low, high } = w
      const offset = nx * eye.x + ny * eye.y - plane
      const along = -ny * eye.x + nx * eye.y
      if (
        offset < -20 ||
        offset > 122 ||
        along < w.a - 120 ||
        along > w.b + 120 ||
        eye.z > high + 90 ||
        high - low < 3.5
      )
        continue
      function quad(
        x: number,
        z: number,
        x2: number,
        z2: number,
        d: number,
        d2: number,
        color: number,
        shade = 1,
      ) {
        const first = positions.length / 3
        const k = shade * (night ? 0.215 : 0.83)
        for (let j = 0; j < 4; j++) {
          const out = j < 2 ? d : d2,
            u = j === 0 || j === 3 ? x : x2
          pt.x = nx * (plane + out) - ny * u
          pt.y = ny * (plane + out) + nx * u
          pt.z = j < 2 ? z : z2
          M.multiplyByPoint(matrix, pt, pt)
          positions.push(pt.x, pt.y, pt.z)
          colors.push((color >> 16) * k, ((color >> 8) & 255) * k, (color & 255) * k, 255)
        }
        indices.push(first, first + 1, first + 2, first, first + 2, first + 3)
      }
      for (let i = Math.ceil((w.a + 1.3) / 3.2); i * 3.2 < w.b - 1.3; i++) {
        const x = i * 3.2
        if (Math.hypot(x - along, offset) > 127) continue
        const variant = (w.id * 113 + i * 53 + 100000) % 7
        const rim = 0xd9c7a6,
          rail = 0x282925
        if (variant < 4 && high - low > 5.5) {
          const cloth = [0xe6dbc2, 0x8f3831, 0x37525a, 0xd6ceac][variant]
          const z = low + 3.38
          quad(x - 1.42, z, x + 1.42, z - 0.53, -0.02, 1.08, cloth)
          quad(x - 1.42, z - 0.53, x + 1.42, z - 0.74, 1.08, 1.08, cloth, 0.77)
          if (variant % 2)
            for (let j = -3; j <= 3; j++) {
              quad(x + 0.39 * j - 0.08, z + 0.012, x + 0.39 * j + 0.08, z - 0.52, -0.02, 1.088, 0xefe6d6)
            }
        }
        for (let z = low + 4.22; z + 2.4 < high; z += 3.2) {
          if ((i + w.id) % 3 !== 0) {
            quad(x - 0.79, z + 0.22, x + 0.79, z + 0.22, -0.02, 0.16, rim)
            quad(x - 0.79, z + 0.22, x + 0.79, z + 0.12, 0.16, 0.16, rim, 0.8)
            continue
          }
          quad(x - 1.17, z, x + 1.17, z, -0.015, 0.93, rim)
          quad(x - 1.17, z, x + 1.17, z - 0.16, 0.93, 0.93, rim, 0.75)
          quad(x - 1.17, z - 0.16, x + 1.17, z - 0.16, -0.015, 0.93, rim, 0.53)
          quad(x - 1.12, z + 1.07, x + 1.12, z + 1.12, 0.9, 0.9, rail)
          quad(x - 1.12, z + 0.22, x + 1.12, z + 0.25, 0.9, 0.9, rail)
          const bars = Math.hypot(x - along, offset) > 65 ? 6 : 14
          for (let j = 0; j <= bars; j++) {
            const side = x - 1.1 + (j * 2.2) / bars
            quad(side - 0.021, z, side + 0.021, z + 1.09, 0.9, 0.9, rail)
          }
        }
      }
    }
  }
  if (!positions.length) return
  const vertices = new Float64Array(positions)
  const geometry = new Cesium.Geometry({
    attributes: {
      position: new Cesium.GeometryAttribute({
        componentDatatype: Cesium.ComponentDatatype.DOUBLE,
        componentsPerAttribute: 3,
        values: vertices,
      }),
      color: new Cesium.GeometryAttribute({
        componentDatatype: Cesium.ComponentDatatype.UNSIGNED_BYTE,
        componentsPerAttribute: 4,
        normalize: true,
        values: new Uint8Array(colors),
      }),
    } as C.GeometryAttributes,
    indices: new Uint16Array(indices),
    primitiveType: Cesium.PrimitiveType.TRIANGLES,
    boundingSphere: Cesium.BoundingSphere.fromVertices(positions),
  })
  return new Cesium.Primitive({
    geometryInstances: new Cesium.GeometryInstance({ geometry }),
    appearance: new Cesium.PerInstanceColorAppearance({ flat: true, translucent: false, closed: false }),
    asynchronous: false,
    allowPicking: false,
    compressVertices: false,
  })
}

const facades = new WeakMap<C.Scene, Map<C.Cesium3DTile, Cache>>()
/** Intersection distance along a segment in ECEF metres. Includes margin for
 * the camera, and uses only resident building walls, never a GPU depth query. */
export function firstWall(
  scene: C.Scene,
  from: C.Cartesian3,
  to: C.Cartesian3,
  radius = 0.45,
): number | undefined {
  const cache = facades.get(scene)
  if (!cache) return
  const M = Cesium.Matrix4,
    V = Cesium.Cartesian3,
    len = V.distance(from, to)
  if (len < 1e-6) return
  let nearest = Infinity
  for (const c of cache.values())
    for (const b of c.blocks) {
      const inv = M.inverseTransformation(b.matrix, new M())
      const a = M.multiplyByPoint(inv, from, new V()),
        z = M.multiplyByPoint(inv, to, new V())
      for (const w of b.walls) {
        const start = a.x * w.nx + a.y * w.ny - w.plane
        const end = z.x * w.nx + z.y * w.ny - w.plane
        if (
          Math.abs(start - end) < 0.000001 ||
          (Math.sign(start) === Math.sign(end) &&
            (Math.abs(end) >= radius || Math.abs(end) >= Math.abs(start)))
        )
          continue
        const u = Math.max(0, (start - Math.sign(start) * radius) / (start - end))
        if (u > 1 || u * len >= nearest) continue
        const h = a.z + (z.z - a.z) * u
        if (h < w.low - radius || h > w.high + radius) continue
        const x = -(a.x + (z.x - a.x) * u) * w.ny + (a.y + (z.y - a.y) * u) * w.nx
        if (x >= w.a - radius && x <= w.b + radius) nearest = u * len
      }
    }
  return Number.isFinite(nearest) ? nearest : undefined
}
