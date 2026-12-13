import type * as C from 'cesium'
import { roadAppearance, pavementMaterial } from './streetSurface'
import { streetMesh } from './streetGeometry'
import { gareWestClearance, railWay, closest, type StreetWay } from './streetData'
export { redSignal, type StreetWay } from './streetData'

const size = 180
const tileKey = (x: number, y: number) => x * 1000 + y
const tileX = (x: number) => Math.floor(((x - 6.5) * 76720) / size)
const tileY = (y: number) => Math.floor(((y - 46.5) * 111170) / size)

type Tile = {
  key: number
  x: number
  y: number
  edges: [StreetWay, number][]
  primitive?: C.Primitive
}

/** Spatial index shared by vehicle height queries and moving street mesh. */
export class Streets {
  private tiles = new Map<number, Tile>()
  private visible = new Set<Tile>()
  private off: () => void
  private loader = new AbortController()
  private next = 0
  private readonly pavement = pavementMaterial()
  private uniforms = { u_wetness: 0, u_darkness: 0, u_phase: 0 }
  ready: Promise<StreetWay[]>

  constructor(private scene: C.Scene) {
    this.off = scene.preUpdate.addEventListener(() => this.update())
    const boundaries: Promise<StreetWay[]> = fetch('/street-edges.json', { signal: this.loader.signal })
      .then((r) => (r.ok ? r.json() : []))
      .catch(() => [])
    this.ready = fetch('/streets.json', { signal: this.loader.signal })
      .then(async (response) => {
        if (!response.ok) throw Error('street data')
        const data: StreetWay[] = await response.json()
        for (const way of data.concat(await boundaries)) {
          if (way.kind === 'rail') for (const p of way.points) p[2] += gareWestClearance(p[0], p[1])
          for (let i = 0; i < way.points.length - 1; i++) {
            const [lon, lat] = way.points[i]
            const x = tileX(lon),
              y = tileY(lat),
              key = tileKey(x, y)
            if (!this.tiles.has(key)) this.tiles.set(key, { key, x, y, edges: [] })
            this.tiles.get(key)!.edges.push([way, i])
          }
        }
        if (!scene.isDestroyed()) scene.requestRender()
        return data
      })
      .catch((error) => {
        if (!this.loader.signal.aborted) console.warn('Streets', error)
        return []
      })
  }
  set(wetness: number, night: number) {
    this.uniforms.u_wetness = wetness
    this.uniforms.u_darkness = night
  }
  nearest(lon: number, lat: number, rail = false, kind?: string) {
    let best: ReturnType<typeof closest> | undefined
    const x = tileX(lon),
      y = tileY(lat)
    for (let dx = -1; dx <= 1; dx++)
      for (let dy = -1; dy <= 1; dy++) {
        const tile = this.tiles.get(tileKey(x + dx, y + dy))
        if (!tile) continue
        for (const [way, index] of tile.edges) {
          if (
            (kind && way.kind !== kind) ||
            way.kind === 'platform' ||
            way.kind === 'pier' ||
            railWay(way) !== rail
          )
            continue
          const [u, v] = way.points[index]
          if (
            best &&
            (Math.abs((lon - u) * 76720) > best.distance + 5 ||
              Math.abs((lat - v) * 111170) > best.distance + 5)
          )
            continue
          const p = closest(lon, lat, way, index)
          if (!best || p.distance < best.distance) best = p
        }
      }
    return best
  }
  private update() {
    const now = performance.now()
    this.uniforms.u_phase = (Date.now() / 1000) % 32
    if (now < this.next || !this.tiles.size) return
    this.next = now + 175
    const scene = this.scene,
      p = scene.camera.positionCartographic
    const x = tileX(Cesium.Math.toDegrees(p.longitude)),
      y = tileY(Cesium.Math.toDegrees(p.latitude))
    const radius = scene.canvas.clientWidth < 740 ? 2 : 3
    const range = (tile: Tile) => Math.hypot(x - tile.x, y - tile.y)
    for (const tile of this.visible) {
      if (range(tile) > radius + 1 || p.height > 1600) {
        this.visible.delete(tile)
        if (tile.primitive) scene.primitives.remove(tile.primitive)
        tile.primitive = undefined
      }
    }
    if (p.height > 1350) return
    const pending: Tile[] = []
    for (let dx = -radius; dx <= radius; dx++)
      for (let dy = -radius; dy <= radius; dy++) {
        const tile = this.tiles.get(tileKey(x + dx, y + dy))
        if (tile && !this.visible.has(tile) && range(tile) <= radius + 0.45) pending.push(tile)
      }
    pending.sort((a, b) => range(a) - range(b))
    for (const tile of pending) {
      this.visible.add(tile)
      const geom = streetMesh(tile.edges)
      if (!geom) continue
      const primitive = new Cesium.Primitive({
        geometryInstances: new Cesium.GeometryInstance({ geometry: geom }),
        appearance: roadAppearance(this.uniforms, this.pavement),
        asynchronous: false,
        compressVertices: false,
        allowPicking: false,
        shadows: Cesium.ShadowMode.RECEIVE_ONLY,
      })
      tile.primitive = scene.primitives.add(primitive)
      scene.requestRender()
      if (performance.now() - now > 3.5) {
        this.next = now + 10
        break
      }
    }
  }
  destroy() {
    this.loader.abort()
    this.off()
    for (const tile of this.visible) if (tile.primitive) this.scene.primitives.remove(tile.primitive)
    this.pavement.destroy()
    this.tiles.clear()
    this.visible.clear()
  }
}
