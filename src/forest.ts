import type * as C from 'cesium'

type RecordTile = { model: string; origin: [number, number, number] }
type Tile = {
  url: string
  bounds: C.BoundingSphere
  model?: C.Model
  pending?: boolean
  retryAt?: number
  lod: number
  distance: number
}

/** One instanced draw per visible 1 km survey tile. No per-tree JS objects. */
export class Forest {
  private tiles: Tile[] = []
  private disposed = false
  private opacity = 1
  private night = false
  private nextCheck = 0
  private loading = 0
  private unsubscribe: () => void
  private controller = new AbortController()
  private shader = new Cesium.CustomShader({
    lightingModel: Cesium.LightingModel.UNLIT,
    uniforms: {
      u_afterDark: { type: Cesium.UniformType.FLOAT, value: 0 },
      u_branches: {
        type: Cesium.UniformType.SAMPLER_2D,
        value: new Cesium.TextureUniform({
          url: '/materials/branches.webp',
          repeat: false,
          minificationFilter: Cesium.TextureMinificationFilter.LINEAR_MIPMAP_LINEAR,
        }),
      },
      u_month: { type: Cesium.UniformType.FLOAT, value: new Date().getMonth() + 1 },
    },
    varyings: { v_leafTone: Cesium.VaryingType.FLOAT, v_branch: Cesium.VaryingType.VEC3 },
    vertexShaderText: `void vertexMain(VertexInput vsInput, inout czm_modelVertexOutput vsOutput) {
      v_leafTone = fract(float(gl_InstanceID) * 0.618034);
      v_branch=vsInput.attributes.positionMC;
    }`,
    fragmentShaderText: `
      float canopyGrain(vec3 p) {
        p=fract(p*vec3(.1431,.1327,.1227));
        p+=dot(p,p.yxz+33.3);
        return fract((p.x+p.y)*p.z);
      }
      void fragmentMain(FragmentInput fsInput, inout czm_modelMaterial material) {
        vec3 p = fsInput.attributes.positionEC;
        vec3 n = normalize(cross(dFdx(p), dFdy(p)));
        vec2 uv=fsInput.attributes.texCoord_0;
        float range=length(p);
        float light=.86+.29*abs(dot(n,czm_sunDirectionEC));
        if(uv.x>=0.){
          // Atlas quads represent individual, sloping branches. No camera-facing
          // billboards or alpha sorting. Keep coverage as mip levels get smaller.
          bool fir=v_leafTone<.34;
          bool winter=(u_month==12.||u_month<=3.);
          bool autumn=u_month>=9.&&u_month<12.;
          bool bare=winter&&v_leafTone>.53;
          vec2 cell=fir?vec2(1.,1.):bare?vec2(0.,0.):v_leafTone<.61?vec2(0.,1.):vec2(1.,0.);
          vec2 at=(cell+clamp(uv,.006,.994))*.5;
          vec4 spray=texture(u_branches,at);
          float threshold=mix(.43,bare?.085:.205,smoothstep(20.,185.,range));
          if(spray.a<threshold) discard;
          vec3 tint=mix(vec3(.74,.94,1.02),vec3(1.15,1.06,.79),v_leafTone);
          if(fir)tint=mix(vec3(.44,.75,.91),vec3(.8,.97,.76),v_leafTone*2.9);
          if((autumn||winter)&&!fir&&v_leafTone>.46)
             tint=mix(vec3(1.43,1.03,.56),vec3(2.32,.57,.30),v_leafTone);
          float occlusion=clamp(material.diffuse.g*3.68,.24,1.26);
          vec3 leaf=pow(max(spray.rgb,vec3(.01)),vec3(1.94));
          material.diffuse=leaf*tint*occlusion*1.28;
          // Keep twig silhouettes readable against sunlit buildings.
          if(bare)material.diffuse*=.80;
        }else{
          float bark=canopyGrain(floor(v_branch*vec3(64.,2.,64.)));
          material.diffuse*=.6+.48*bark;
        }
        material.diffuse*=light*mix(vec3(1.),vec3(.12,.175,.315),u_afterDark);
      }`,
  })

  constructor(
    private scene: C.Scene,
    private warn?: () => void,
  ) {
    this.unsubscribe = scene.preUpdate.addEventListener(() => this.update())
    void fetch('/forest/index.json', { signal: this.controller.signal })
      .then((r) => {
        if (!r.ok) throw Error(String(r.status))
        return r.json()
      })
      .then(({ tiles }: { tiles: RecordTile[] }) => {
        if (this.disposed) return
        this.tiles = tiles.map(({ origin, model }) => ({
          url: model.replace('/forest/', '/trees/'),
          bounds: new Cesium.BoundingSphere(Cesium.Cartesian3.fromDegrees(...origin), 760),
          lod: -1,
          distance: Infinity,
        }))
        this.scene.requestRender()
      })
      .catch((e) => this.failed(e))
  }

  private failed(e: unknown) {
    if (this.disposed) return
    console.warn('swissSURFACE3D', e)
    this.warn?.()
  }

  private show(tile: Tile, lod: number) {
    tile.lod = lod
    const model = tile.model
    if (!model) return
    model.show = lod >= 0 && this.opacity > 0
    if (!model.ready || !model.show) return
    for (let i = 0; i < 3; i++) model.getNode('canopy' + i).show = i === lod
  }

  private async load(tile: Tile) {
    tile.pending = true
    this.loading++
    try {
      const model = await Cesium.Model.fromGltfAsync({
        url: tile.url,
        modelMatrix: Cesium.Transforms.eastNorthUpToFixedFrame(tile.bounds.center),
        forwardAxis: Cesium.Axis.X,
        customShader: this.shader,
        allowPicking: false,
        shadows: Cesium.ShadowMode.DISABLED,
        environmentMapOptions: { enabled: false },
      })
      if (this.disposed) return model.destroy()
      model.color = Cesium.Color.WHITE.withAlpha(this.opacity)
      model.readyEvent.addEventListener(() => this.show(tile, tile.lod))
      model.errorEvent.addEventListener((e: unknown) => this.failed(e))
      tile.model = this.scene.primitives.add(model)
      this.show(tile, tile.lod)
    } catch (e) {
      tile.retryAt = performance.now() + 60000
      this.failed(e)
    } finally {
      this.loading--
      tile.pending = false
      this.nextCheck = 0
      if (!this.disposed) this.scene.requestRender()
    }
  }

  private update() {
    const now = performance.now()
    if (!this.opacity || !this.tiles.length || now < this.nextCheck) return
    if (this.scene.terrainProvider instanceof Cesium.EllipsoidTerrainProvider) return
    this.nextCheck = now + 120
    const camera = this.scene.camera
    const volume = camera.frustum.computeCullingVolume(camera.positionWC, camera.directionWC, camera.upWC)
    const mobile = this.scene.canvas.clientWidth < 740
    const pending: Tile[] = []
    for (const tile of this.tiles) {
      const distance = Cesium.Cartesian3.distance(tile.bounds.center, camera.positionWC)
      tile.distance = distance
      const visible =
        distance < (mobile ? 3300 : 4800) &&
        volume.computeVisibility(tile.bounds) !== Cesium.Intersect.OUTSIDE
      const lod = !visible
        ? -1
        : distance < (mobile ? 550 : 860)
          ? 0
          : distance < (mobile ? 1380 : 2100)
            ? 1
            : 2
      if (tile.lod !== lod) {
        this.show(tile, lod)
        this.scene.requestRender()
      }
      if (visible && !tile.model && !tile.pending && now >= (tile.retryAt ?? 0)) pending.push(tile)
      if (!visible && tile.model && distance > 6200) {
        this.scene.primitives.remove(tile.model)
        tile.model = undefined
      }
    }
    pending.sort((a, b) => a.distance - b.distance)
    for (const tile of pending) {
      if (this.loading >= 3) break
      void this.load(tile)
    }
  }

  set(opacity: number, night: boolean) {
    if (this.disposed || (opacity === this.opacity && night === this.night)) return
    this.opacity = opacity
    this.night = night
    this.shader.setUniform('u_afterDark', Number(night))
    for (const tile of this.tiles)
      if (tile.model) {
        tile.model.color = Cesium.Color.WHITE.withAlpha(opacity)
        this.show(tile, tile.lod)
      }
    this.nextCheck = 0
    this.scene.requestRender()
  }

  destroy() {
    this.disposed = true
    this.unsubscribe()
    this.controller.abort()
    for (const tile of this.tiles)
      if (tile.model && !tile.model.isDestroyed()) this.scene.primitives.remove(tile.model)
    this.shader.destroy()
  }
}
