import { tint } from './tint'
import { Streets } from './streets'
import { createArchitecture, installArchitecture } from './architecture'
import { Sky } from './sky'
import type * as C from 'cesium'
import { Forest } from './forest'
import { RoadLight } from './roads'
import { views, cameraView, type View } from './geo'
declare global {
  const Cesium: typeof C
}
const { Cartesian3, Math: M, Color } = Cesium
const terrain = 'https://3d.geo.admin.ch/ch.swisstopo.terrain.3d/v1/'
const buildings = 'https://3d.geo.admin.ch/ch.swisstopo.swissbuildings3d.3d/v1/tileset.json'
const image = 'https://wmts.geo.admin.ch/1.0.0/ch.swisstopo.swissimage/default/current/3857/{z}/{x}/{y}.jpeg'
// Project the OSM shoreline once, with a local origin for float precision.
// The mask gates colour correction only. It never changes the terrain mesh.
const originX = 0.5 + 6.5 / 360,
  originY = 0.5 - Math.asinh(Math.tan((46.5 * Math.PI) / 180)) / (2 * Math.PI)
async function shoreline() {
  const [lake, ports]: [[number, number][], [number, number][][]] = await Promise.all([
    fetch('/leman.json').then((r) => r.json()),
    fetch('/ports.json').then((r) => r.json()),
  ])
  const path = new Path2D()
  // Lake and marina rings share winding, so nonzero fill gives their union.
  for (const ring of [lake, ...ports]) {
    for (const [i, [lon, lat]] of ring.entries()) {
      const u = (0.5 + lon / 360 - originX) * 1e6
      const v = (0.5 - Math.asinh(Math.tan((lat * Math.PI) / 180)) / (2 * Math.PI) - originY) * 1e6
      if (i === 0) path.moveTo(u, v)
      else path.lineTo(u, v)
    }
    path.closePath()
  }
  return path
}
class Aerial extends Cesium.UrlTemplateImageryProvider {
  private water = shoreline().catch(() => null)
  private worker?: Worker
  private next = 0
  private fallback = false
  private queue = new Map<number, { done: (value: ImageData) => void; source: ImageData }>()
  dispose() {
    this.fallback = true
    this.worker?.terminate()
    for (const { done, source } of this.queue.values()) done(source)
    this.queue.clear()
  }
  private async color(frame: ImageData, lake: Uint8ClampedArray) {
    if (!this.worker && !this.fallback) {
      try {
        this.worker = new Worker(new URL('./tint.worker.ts', import.meta.url), { type: 'module' })
        this.worker.onmessage = ({ data: { id, frame } }) => {
          this.queue.get(id)?.done(frame)
          this.queue.delete(id)
        }
        this.worker.onerror = () => this.dispose()
      } catch {
        this.fallback = true
      }
    }
    if (this.fallback || !this.worker) {
      tint(frame.data, lake)
      return frame
    }
    const id = this.next++
    return new Promise<ImageData>((done) => {
      this.queue.set(id, { done, source: frame })
      // Keep a copy of the source tile in case a policy disables the worker.
      this.worker!.postMessage({ id, frame, lake }, [lake.buffer])
    })
  }
  requestImage(x: number, y: number, level: number, req?: C.Request) {
    return super.requestImage(x, y, level, req)?.then(async (raw) => {
      if (!('width' in raw) || !('height' in raw)) return raw
      const canvas = document.createElement('canvas')
      canvas.width = raw.width
      canvas.height = raw.height
      const ctx = canvas.getContext('2d', { willReadFrequently: true })!
      if (raw instanceof ImageBitmap) {
        ctx.translate(0, canvas.height)
        ctx.scale(1, -1)
      }
      ctx.drawImage(raw as CanvasImageSource, 0, 0)
      const frame = ctx.getImageData(0, 0, canvas.width, canvas.height)
      const mask = await this.water
      const n = 2 ** level,
        w = canvas.width
      ctx.resetTransform()
      ctx.clearRect(0, 0, w, w)
      ctx.setTransform((w * n) / 1e6, 0, 0, (w * n) / 1e6, (originX * n - x) * w, (originY * n - y) * w)
      if (mask) ctx.fill(mask)
      const lake = ctx.getImageData(0, 0, w, w).data
      const colored = await this.color(frame, lake)
      ctx.putImageData(colored, 0, 0)
      return canvas
    })
  }
}
export class City {
  widget: C.CesiumWidget
  scene: C.Scene
  camera: C.Camera
  base: C.ImageryLayer
  small = innerWidth < 740
  reduced = matchMedia('(prefers-reduced-motion: reduce)').matches
  night = false
  city?: C.Cesium3DTileset
  forest: Forest
  roads?: C.ImageryLayer
  loadingRoads = false
  rasters = new Map<string, { url: string; layer?: C.ImageryLayer; opacity: number }>()
  shader = createArchitecture()
  sky: Sky
  streets: Streets
  unbind?: () => void
  constructor(
    el: HTMLElement,
    public warn: (id: string) => void,
  ) {
    this.base = new Cesium.ImageryLayer(
      new Aerial({
        url: image,
        maximumLevel: 19,
        rectangle: Cesium.Rectangle.fromDegrees(5.4, 45.6, 7.8, 47.2),
      }),
      { saturation: 1, brightness: 1 },
    )
    this.widget = new Cesium.CesiumWidget(el, {
      baseLayer: this.base,
      skyBox: false,
      skyAtmosphere: new Cesium.SkyAtmosphere(),
      scene3DOnly: true,
      msaaSamples: 1,
      showRenderLoopErrors: false,
      requestRenderMode: true,
      maximumRenderTimeChange: 10,
    })
    this.scene = this.widget.scene
    this.forest = new Forest(this.scene, () => warn('forest'))
    this.camera = this.scene.camera
    // Local lamp pools replace the regional Canvas light tiles near the ground.
    this.scene.preUpdate.addEventListener(() => {
      if (!this.roads) return
      const z = this.camera.positionCartographic.height
      const visible = this.night && z > (this.roads.show ? 695 : 745)
      if (visible !== this.roads.show) this.roads.show = visible
    })
    this.sky = new Sky(this)
    this.streets = new Streets(this.scene)
    this.widget.clock.shouldAnimate = true
    this.scene.requestRenderMode = false
    const globe = this.scene.globe
    globe.tileLoadProgressEvent.addEventListener((pending: number) => {
      if (pending === 0) {
        this.paths = new WeakMap()
        this.scene.requestRender()
      }
    })
    globe.baseColor = Color.fromCssColorString('#96a8a5')
    globe.tileCacheSize = this.small ? 130 : 520
    globe.maximumScreenSpaceError = this.small ? 2.4 : 1.55
    globe.depthTestAgainstTerrain = true
    globe.showGroundAtmosphere = false
    this.scene.backgroundColor = Color.fromCssColorString('#b3dcec')
    this.scene.fog.density = 0.00023
    this.scene.screenSpaceCameraController.maximumZoomDistance = 65000
    this.scene.screenSpaceCameraController.minimumZoomDistance = 1.7
    this.scene.postProcessStages.fxaa.enabled = true
    this.scene.renderError.addEventListener((_: unknown, e: Error) => {
      console.error(e)
      warn('webgl')
    })
    this.go(
      cameraView(new URLSearchParams(location.search).get('v')) ?? [6.62882, 46.51095, 435, 200, -14],
      true,
    )
    Cesium.CesiumTerrainProvider.fromUrl(terrain, { requestVertexNormals: true })
      .then((t) => {
        if (!this.widget.isDestroyed()) this.scene.terrainProvider = t
      })
      .catch(() => warn('terrain'))
    Cesium.Cesium3DTileset.fromUrl(buildings, {
      maximumScreenSpaceError: this.small ? 10 : 6,
      cacheBytes: (this.small ? 160 : 512) * 1024 * 1024,
    })
      .then((t) => {
        if (this.widget.isDestroyed()) return t.destroy()
        t.customShader = this.shader
        this.city = this.scene.primitives.add(t)
        this.unbind = installArchitecture(t, this.widget)
        this.scene.requestRender()
      })
      .catch((e) => {
        console.error(e)
        warn('buildings')
      })
  }
  private paths = new WeakMap<[number, number][], C.Cartesian4[]>()
  groundPath(line: [number, number][]) {
    let points = this.paths.get(line)
    if (!points) {
      points = line.map(([lon, lat]) => {
        const p = Cartesian3.fromDegrees(lon, lat, this.ground(lon, lat) + 3)
        return new Cesium.Cartesian4(p.x, p.y, p.z, 1)
      })
      this.paths.set(line, points)
    }
    return points
  }
  go([x, y, z, h, p]: View, instant = false, duration = 1.55) {
    const o = {
      destination: Cartesian3.fromDegrees(x, y, z),
      orientation: { heading: M.toRadians(h), pitch: M.toRadians(p), roll: 0 },
    }
    if (instant || this.reduced) this.camera.setView(o)
    else this.camera.flyTo({ ...o, duration })
    this.scene.requestRender()
  }
  read(): View {
    const a = this.camera.positionCartographic
    return [
      M.toDegrees(a.longitude),
      M.toDegrees(a.latitude),
      a.height,
      M.toDegrees(this.camera.heading),
      M.toDegrees(this.camera.pitch),
    ]
  }
  light(night: boolean, trees: number) {
    this.forest.set(trees, night)
    if (this.night === night) return
    this.night = night
    this.shader.setUniform('night', Number(night))
    this.base.brightness = night ? 0.29 : 1
    this.base.contrast = night ? 1.25 : 1
    this.base.saturation = night ? 1.33 : 1
    if (this.roads) this.roads.show = night && this.camera.positionCartographic.height > 745
    else if (night && !this.loadingRoads) {
      this.loadingRoads = true
      fetch('/roads.json')
        .then((r) => r.json())
        .then((lines) => {
          if (this.widget.isDestroyed()) return
          this.roads = this.scene.imageryLayers.addImageryProvider(new RoadLight(lines), 1)
          this.roads.show = this.night && this.camera.positionCartographic.height > 745
          this.scene.requestRender()
        })
        .catch(() => this.warn('roads'))
        .finally(() => {
          this.loadingRoads = false
        })
    }
    this.scene.backgroundColor = Color.fromCssColorString(night ? '#091a36' : '#b3dcec')
    this.scene.skyAtmosphere!.brightnessShift = night ? -0.85 : 0
    this.scene.requestRender()
  }
  async raster(id: string, opacity: number, bounds?: [number, number, number, number], url?: string) {
    const layers = this.scene.imageryLayers
    const previous = this.rasters.get(id)
    if (opacity && bounds && url) {
      if (url === previous?.url) {
        previous.opacity = opacity
        if (previous.layer) previous.layer.alpha = opacity
        this.scene.requestRender()
        return
      }
      const pending = { url, opacity, layer: previous?.layer }
      this.rasters.set(id, pending)
      try {
        const provider = await Cesium.SingleTileImageryProvider.fromUrl(url, {
          rectangle: Cesium.Rectangle.fromDegrees(...bounds),
        })
        if (this.widget.isDestroyed() || this.rasters.get(id) !== pending) return
        pending.layer = layers.addImageryProvider(provider)
        pending.layer.alpha = pending.opacity
        if (id === 'clouds') (layers.lowerToBottom(pending.layer), layers.raise(pending.layer))
      } catch {
        if (this.widget.isDestroyed() || this.rasters.get(id) !== pending) return
        this.rasters.delete(id)
        this.warn(id)
      }
    } else this.rasters.delete(id)
    if (previous?.layer) layers.remove(previous.layer)
    this.scene.requestRender()
  }
  ground(lon: number, lat: number) {
    const h = this.scene.globe.getHeight(Cesium.Cartographic.fromDegrees(lon, lat))
    return h && h > 300 ? h : Math.min(810, 373 + Math.max(0, lat - 46.506) * 7700)
  }
  locate(lon: number, lat: number, range = 600, height?: number, heading = 0, duration = 1.35) {
    const center = Cartesian3.fromDegrees(lon, lat, height ?? this.ground(lon, lat))
    const offset = new Cesium.HeadingPitchRange(M.toRadians(heading), M.toRadians(-43), range)
    this.camera.flyToBoundingSphere(new Cesium.BoundingSphere(center, 10), {
      offset,
      duration: this.reduced ? 0 : duration,
    })
  }
  orbit(action: string) {
    const [, , , h, p] = this.read(),
      canvas = this.scene.canvas
    const ray = this.camera.getPickRay(new Cesium.Cartesian2(canvas.clientWidth / 2, canvas.clientHeight / 2))
    const center = ray && this.scene.globe.pick(ray, this.scene)
    if (!center) return
    const range = Cartesian3.distance(center, this.camera.positionWC)
    const pitch =
      action === 'tilt' ? (p > -26 ? -59 : p + 12) : action === 'flat' ? (p < -86 ? -36 : -89.95) : p
    const distance = Math.min(
      65000,
      Math.max(1.7, range * (action === 'in' ? 0.6 : action === 'out' ? 1.65 : 1)),
    )
    const offset = new Cesium.HeadingPitchRange(
      M.toRadians(action === 'north' ? 0 : h),
      M.toRadians(pitch),
      distance,
    )
    this.camera.flyToBoundingSphere(new Cesium.BoundingSphere(center, 1), {
      offset,
      duration: this.reduced ? 0 : 0.45,
    })
  }
  close() {
    this.unbind?.()
    this.streets.destroy()
    this.sky.destroy()
    this.forest.destroy()
    ;(this.base.imageryProvider as Aerial).dispose()
    this.widget.destroy()
    this.shader.destroy()
  }
}
