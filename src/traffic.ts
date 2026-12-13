import { carPaint } from './carPaint'
import { contact } from './contact'
import type { City } from './map'
import type * as C from 'cesium'
import { makePath, type Path } from './kit/ride.mjs'
import { advanceLane } from './kit/traffic.mjs'
import { matrix, local, plus, dist } from './corridor'
import { redSignal, railWay, type StreetWay } from './streetData'
type Cars = {
  id: number
  length: number
  s: number
  v: number
  desired: number
  brake: boolean
  previous?: number
}
type Lane = {
  path: Path
  signals: { s: number; heading: number }[]
  cars: Cars[]
  same?: boolean
  way?: StreetWay
}
type Track = Omit<Lane, 'cars'> & { access: Uint8Array }
// Dimensions and wheel radii match scripts/civilian.py (metres).
const bodies = ['compact', 'saloon', 'van', 'estate', 'crossover']
const radii = [0.307, 0.335, 0.358, 0.338, 0.351]
const sizes = [4.03, 4.72, 5.04, 4.79, 4.36]
const paint = [
  '#af3031',
  '#225e8e',
  '#d4dce1',
  '#384853',
  '#446d71',
  '#dfdfd5',
  '#575c67',
  '#eeeae1',
  '#914735',
  '#1f3445',
  '#26645b',
  '#d1d2d6',
  '#234464',
  '#406086',
  '#d3bea0',
  '#456c82',
  '#8c253e',
]
export class Traffic {
  enabled = true
  private pool: { shadow: C.Primitive; model: C.Model; wheels: C.ModelNode[]; shader: C.CustomShader }[] = []
  private lanes: Lane[] = []
  private gone = false
  private ways: StreetWay[] = []
  private check = 0
  private lastArea?: number[]
  private timer = 0
  private track?: Track
  constructor(private city: City) {
    city.streets.ready.then((ws) => {
      this.ways = ws.filter((w) => !railWay(w) && w.width > 5.6 && !w.bus && w.points.length > 26)
    })
    for (let i = 0; i < (city.small ? 9 : 17); i++) {
      const name = bodies[i % bodies.length]
      const shader = new Cesium.CustomShader({
        lightingModel: Cesium.LightingModel.UNLIT,
        uniforms: {
          u_carPaint: {
            type: Cesium.UniformType.VEC3,
            value: Cesium.Cartesian3.fromArray(
              Cesium.Color.fromCssColorString(paint[i % paint.length])
                .toBytes()
                .map((x) => (x / 255) ** 2.2),
            ),
          },
          u_brake: { type: Cesium.UniformType.FLOAT, value: 0 },
          u_turn: { type: Cesium.UniformType.FLOAT, value: 0 },
          u_light: { type: Cesium.UniformType.FLOAT, value: 1 },
          u_beam: { type: Cesium.UniformType.FLOAT, value: 0 },
        },
        fragmentShaderText: carPaint,
      })
      Cesium.Model.fromGltfAsync({
        url: '/models/' + name + '.glb',
        forwardAxis: Cesium.Axis.X,
        allowPicking: false,
        customShader: shader,
        environmentMapOptions: { enabled: false },
      })
        .then((model) => {
          if (this.gone) {
            model.destroy()
            shader.destroy()
            return
          }
          const wheels: C.ModelNode[] = []
          model.readyEvent.addEventListener(() => {
            for (const axle of ['front', 'rear'])
              for (const side of ['L', 'R']) wheels.push(model.getNode(axle + side))
          })
          model.show = false
          this.pool[i] = {
            shadow: this.city.scene.primitives.add(contact(i % 5 === 2 ? 2 : 1.8, sizes[i % 5])),
            model: this.city.scene.primitives.add(model),
            wheels,
            shader,
          }
        })
        .catch((e) => console.warn('traffic', e))
    }
  }
  corridor(track?: Track) {
    this.track = track
    this.check = 0
    this.lastArea = undefined
    this.lanes = []
    if (!track) return
    this.lanes.push({ ...track, cars: [], same: true })
    // Oncoming lane uses the opposing right-hand offset along the same centreline.
    const rev: number[][] = []
    for (let i = track.path.length; i > 0; i -= 3) {
      const q = track.path.pose(i)
      rev.push(plus(q.position, q.right, -3.34))
    }
    this.lanes.push({
      path: makePath(rev),
      signals: track.signals.map((q) => ({ ...q, s: track.path.length - q.s })),
      cars: [],
    })
  }
  clearance(nose: number) {
    if (!this.enabled) return Infinity
    let until = Infinity
    for (const car of this.lanes[0]?.cars ?? [])
      if (car.s > nose) until = Math.min(until, car.s - car.length / 2 - 3.1)
    return until
  }
  private permits(lane: Lane, s: number) {
    if (!this.track || (lane !== this.lanes[0] && lane !== this.lanes[1])) return true
    const mark = Math.round(
      ((lane.same ? s : lane.path.length - s) * this.track.path.length) / lane.path.length,
    )
    return this.track.access[mark] >= (lane.same ? 1 : 2)
  }
  private populate() {
    const [x, y] = this.city.read(),
      p = local(this.city.camera.positionWC)
    if (!this.ways.length || (this.lastArea && dist(this.lastArea, p) < 128)) return
    this.lastArea = p
    const distance = (w: StreetWay) => Math.hypot((w.points[0][0] - x) * 76720, (w.points[0][1] - y) * 111170)
    const keep = this.track ? 2 : 0
    const prior = this.lanes.slice(keep)
    this.lanes = this.lanes.slice(0, keep)
    for (const w of this.ways
      .filter((w) => distance(w) < 460 && !w.one)
      .sort((a, b) => distance(a) - distance(b))) {
      if (this.lanes.length >= keep + 4) break
      const existing = prior.find((l) => l.way === w)
      if (existing) {
        this.lanes.push(existing)
        continue
      }
      const raw = w.points.map((pt) => local(Cesium.Cartesian3.fromDegrees(...pt)))
      if (this.track && raw.some((a, i) => i % 6 === 0 && this.nearMain(a))) continue
      const path = makePath(raw)
      if (path.length < 94) continue
      const points: number[][] = [],
        signals: Lane['signals'] = []
      for (let s = 0; s < path.length; s += 4) {
        const q = path.pose(s)
        points.push(plus(q.position, q.right, Math.min(1.7, w.width / 4)))
        if (w.signals.some((i) => dist(raw[i], q.position) < 2))
          signals.push({ s, heading: (Math.atan2(q.forward[0], q.forward[1]) * 180) / Math.PI })
      }
      const lane = makePath(points)
      if (dist(p, lane.at(0)) > 540) continue
      this.lanes.push({ path: lane, signals, cars: [], way: w })
    }
  }
  private nearMain(p: number[]) {
    if (this.track)
      for (let s = 0; s < this.track.path.length; s += 8) if (dist(p, this.track.path.at(s)) < 7) return true
    return false
  }
  step(dt: number, bus?: { tail: number; nose: number; v: number }) {
    if (!this.enabled) {
      for (const p of this.pool) if (p) p.shadow.show = p.model.show = false
      for (const l of this.lanes) l.cars.length = 0
      return
    }
    if (performance.now() > this.check) {
      this.populate()
      this.check = performance.now() + 1500
    }
    const ids = new Set(this.lanes.flatMap((l) => l.cars.map((c) => c.id)))
    for (let i = 0; i < this.pool.length; i++) {
      if (ids.has(i) || !this.lanes.length) continue
      const j = i < 10 && bus ? i % 2 : i % this.lanes.length,
        lane = this.lanes[j]
      if (!lane) continue
      let s =
        bus && j < 2
          ? j === 0
            ? bus.nose + 26 + Math.floor(i / 2) * 56
            : lane.path.length - bus.nose - 45 - Math.floor(i / 2) * 57
          : lane.path.length * (0.13 + ((i * 0.271) % 0.68))
      if (s > lane.path.length - 9 || s < 0) s = 4
      if (!this.permits(lane, s)) continue
      if (
        lane.cars.some((a) => Math.abs(a.s - s) < 21) ||
        (bus && j === 0 && s < bus.nose + 15 && s > bus.tail - 18)
      )
        continue
      lane.cars.push({ id: i, s, length: sizes[i % 5], desired: 8 + (i % 5), v: 6, brake: false })
    }
    this.timer += dt
    while (this.timer >= 0.05) {
      this.timer -= 0.05
      const reservations: number[][] = []
      for (const lane of this.lanes) {
        const barriers = lane.signals.filter((a) => redSignal(0, 0, a.heading)).map((a) => a.s - 3)
        if (bus && lane.same) barriers.push(bus.tail)
        for (const c of lane.cars) {
          c.previous = c.s
          const ahead = lane.path.at(c.s + 6)
          if (reservations.some((p) => dist(p, ahead) < 3.6)) barriers.push(c.s + 3)
        }
        lane.cars = advanceLane(lane.cars, 0.05, { stopLines: barriers }).filter(
          (c) => c.s < lane.path.length - 2 && this.permits(lane, c.s),
        )
        for (const c of lane.cars) reservations.push(lane.path.at(c.s), lane.path.at(c.s + 4))
      }
    }
    for (const p of this.pool) if (p) p.shadow.show = p.model.show = false
    const camera = local(this.city.camera.positionWC)
    for (const lane of this.lanes)
      for (const c of lane.cars) {
        const entry = this.pool[c.id]
        if (!entry) continue
        const { model, wheels, shader } = entry
        const s = c.s - (c.s - (c.previous ?? c.s)) * (1 - this.timer / 0.05)
        const { position, forward } = lane.path.pose(s, 3),
          d = lane.path.pose(Math.min(s + 9, lane.path.length)).forward
        const turn = forward[1] * d[0] - forward[0] * d[1]
        const range = dist(position, camera)
        if (range > 450 || range < 1.8) continue
        model.show = entry.shadow.show = true
        entry.shadow.modelMatrix = matrix(plus(position, [0, 0, 0.052]), forward)
        model.modelMatrix = matrix(plus(position, [0, 0, 0.016 + 0.003 * Math.sin(s * 0.71)]), forward)
        shader.setUniform('u_brake', Number(c.brake || c.v < 0.35))
        shader.setUniform(
          'u_turn',
          Math.abs(turn) > 0.26 && performance.now() % 850 < 420 ? Math.sign(turn) : 0,
        )
        shader.setUniform('u_light', this.city.sky.day * (1 - this.city.sky.cloud * 0.18))
        shader.setUniform('u_beam', Number(this.city.sky.day < 0.5 || this.city.sky.rain > 0.08))
        if (range < 70)
          for (const w of wheels)
            if (w) {
              const wheel = Cesium.Matrix3.fromRotationX(
                ((w.name.endsWith('L') ? 1 : -1) * s) / radii[c.id % 5],
              )
              if (w.name.startsWith('front'))
                Cesium.Matrix3.multiply(Cesium.Matrix3.fromRotationY(turn * 0.48), wheel, wheel)
              w.matrix = Cesium.Matrix4.multiplyByMatrix3(w.originalMatrix, wheel, new Cesium.Matrix4())
            }
      }
  }
  destroy() {
    this.gone = true
    for (const p of this.pool)
      if (p) {
        p.shadow.appearance.material.destroy()
        this.city.scene.primitives.remove(p.shadow)
        this.city.scene.primitives.remove(p.model)
        p.shader.destroy()
      }
  }
}
