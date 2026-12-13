import { leg, advanceTunnel, type Tunnel } from './metro'
import { contact } from './contact'
import { firstWall } from './architecture'
import type { City } from './map'
import { coach, buses, type Bus } from './bus'
import { rail, trainModel } from './rail'
import { frame, local, world, matrix, mix, plus, direction, dist, route } from './corridor'
import { rideRig, cesiumView, trainPoses, type Shot } from './kit/ride.mjs'
import { redSignal } from './streets'
import type { Route } from './data'
import type { Journey } from './run'
import { sampleJourney, vehicleType, currentStop } from './timetable'
import { ServiceTrack } from './serviceTrack'
import { Traffic } from './traffic'
import type * as C from 'cesium'
export type Lens = 'chase' | 'left' | 'right'
type Track = NonNullable<ReturnType<typeof route>>
export type Trip = {
  key: string
  ref: string
  to: string
  model: string
  rail: boolean
  start: number
  track: Track
  stops: { s: number; name: string }[]
  tunnels?: Tunnel[]
}
export const fleet: Record<string, { name: string; lengths: number[] }> = { ...buses, ...rail }
export const choices: [number, number, number, string, number][] = [
  [12390792, 418, 525, 'h19', 160],
  [1412079, 0, 102, 'icn', 245],
  [12415642, 0, 97, 'man', 110],
  [7903938, 43, 151, 'h25', 65],
  [79742, 42, 117, 'm1', 75],
  [402831, 455, 570, 'flirt', 125],
  [34351, 200, 305, 'h19', 70],
  [391342, 54, 134, 'leb', 80],
  [1610668, 329, 386, 'duplex', 230],
  [79743, 7, 10, 'm2', 50],
]
function createTrip(
  city: City,
  r: Route,
  index: number,
  lo: number,
  hi: number,
  model: string,
  start: number,
) {
  const train = model in rail
  const track = route(city.streets, r.line.slice(lo, hi + 1), train)
  if (!track || track.path.length < start + 15) return
  const stops = r.stops
    .map((q) => ({ name: q.name, s: track.marks[q.index - lo] }))
    .filter((q) => q.s > start)
  const tunnels =
    model === 'm2' && r.stops.length > 4
      ? [leg(r.line, r.stops[1], r.stops[2]), leg(r.line, r.stops[3], r.stops[4])]
      : undefined
  if (tunnels) stops.push({ s: track.path.length, name: tunnels[1].from })
  return {
    tunnels,
    key: 'ride' + index,
    ref: r.ref,
    to: r.stops.at(-1)!.name,
    rail: train,
    model,
    start,
    track,
    stops,
  }
}
export class Ride {
  journey?: Journey
  private surface = new ServiceTrack()
  previewJourney(j: Journey) {
    if (this.active || this.disposed || j.calls.length < 2) return
    if (this.journey?.id === j.id) {
      this.refreshJourney(j)
      return
    }
    this.city.camera.cancelFlight()
    this.clear()
    this.cars.corridor()
    this.trip = undefined
    this.lens = 'chase'
    this.surface.reset()
    this.journey = j
    this.timedStep(j, 0)
    this.onChange()
  }
  beginJourney(j: Journey) {
    if (this.active || this.disposed || j.calls.length < 2 || j.cancelled) return
    this.previewJourney(j)
    this.city.camera.cancelFlight()
    this.active = true
    this.city.scene.screenSpaceCameraController.enableInputs = false
    this.blend(2100, 4)
    this.onChange()
  }
  releasePreview() {
    if (this.active || !this.journey || this.disposed) return
    this.journey = undefined
    this.transition = undefined
    this.surface.reset()
    this.clear()
    this.trip = undefined
    this.cars.corridor()
    if (this.trips.length) this.load(this.trips[0])
    this.onChange()
  }
  refreshJourney(j: Journey) {
    if (this.journey?.id !== j.id || j.calls.length < 2) return
    this.journey = j
    this.onChange()
  }
  private timedStep(j: Journey, dt: number) {
    const s = sampleJourney(j, this.now()),
      model = vehicleType(j)
    this.next = currentStop(j.calls, s).name
    const data = model ? fleet[model] : undefined
    const hit =
      data && model
        ? this.surface.locate(
            this.city,
            j,
            s,
            model,
            data.lengths.reduce((sum, x) => sum + x + 0.5, 0),
          )
        : undefined
    if (!hit || !model) {
      if (this.trip) {
        this.clear()
        this.cars.corridor()
        this.transition = undefined
        this.trip = undefined
        this.onChange()
      }
      this.speed = 0
      return
    }
    const { track, position } = hit
    if (!this.trip) {
      this.load({
        key: j.id,
        model,
        track,
        rail: j.kind !== 'bus',
        start: position,
        ref: j.ref,
        to: j.direction,
        stops: [],
      })
      this.speed = 0
      if (this.active) this.blend(2100, 4)
      else {
        const size = data!.lengths.reduce((a, b) => a + b, 0)
        const p = track.path.pose(position - size * 0.5, 9)
        const a = Cesium.Cartographic.fromCartesian(world(p.position))
        this.city.locate(
          Cesium.Math.toDegrees(a.longitude),
          Cesium.Math.toDegrees(a.latitude),
          Math.max(87, size * 1.38),
          a.height,
          (Math.atan2(p.forward[0], p.forward[1]) * 180) / Math.PI + 24,
          1.45,
        )
      }
      this.onChange()
      return
    }
    const t = this.trip
    if (t.track !== track) {
      const jump = dist(t.track.path.at(this.position), track.path.at(position))
      t.track = track
      this.cars.corridor(t.rail ? undefined : track)
      if (jump > 15) {
        this.rig.reset()
        this.blend(1300, 5)
      }
      this.position = position
      this.speed = 0
      return
    }
    const error = position - this.position
    const maxStep = (t.rail ? 68 : 25) * dt
    // Small timing revisions settle smoothly. Large timetable changes and
    // jumps after a background tab resume get a fresh camera transition.
    if (error < 0 && error > -12 && s.phase === 'moving') {
      // A small delay revision must not make a bus reverse along its route.
      this.speed = 0
    } else if (error <= -12 || error > (t.rail ? 95 : 38)) {
      this.rig.reset()
      this.blend(1300, 4)
      this.speed = 0
      this.position = position
    } else {
      const step =
        s.phase === 'stop' || s.phase === 'waiting' || s.phase === 'arrived'
          ? error
          : Math.sign(error) * Math.min(maxStep, Math.abs(error))
      this.position += step
      this.speed = dt > 0 && (s.phase === 'moving' || s.phase === 'reported') ? Math.abs(step) / dt : 0
    }
  }
  trips: Trip[] = []
  trip?: Trip
  active = false
  lens: Lens = 'chase'
  position = 0
  speed = 0
  next = ''
  tunnel?: Tunnel
  progress = 0
  private tunnelDistance = 0
  private previousSpeed = 0
  private dwell = 0
  private passed = 0
  private rig = rideRig()
  private transition?: { from: Shot; start: number; duration: number; arc: number }
  private shadows: C.Primitive[] = []
  private units: (C.Model | C.Primitive)[] = []
  private remove: () => void
  private cars: Traffic
  private disposed = false
  private version = 0
  private apply: ReturnType<typeof cesiumView>
  private now = () => Date.now() / 1000
  onEnd = () => {}
  onChange = () => {}
  onSelect = (trip: Trip) => {}
  set traffic(v: boolean) {
    this.cars.enabled = v
  }
  constructor(
    private city: City,
    routes: Route[],
    now: () => number,
  ) {
    const { scene, camera } = city
    this.now = now
    this.apply = cesiumView(Cesium, camera, frame)
    this.cars = new Traffic(city)
    let last = performance.now()
    this.remove = scene.preUpdate.addEventListener(() => {
      const ts = performance.now(),
        dt = Math.max(0, Math.min(0.12, (ts - last) / 1000))
      last = ts
      city.streets.set(city.sky.wet, 1 - city.sky.day)
      if (!document.hidden) this.update(dt)
    })
    city.streets.ready.then(() => {
      if (this.disposed) return
      for (const [index, [id, a, b, model, start]] of choices.entries()) {
        const r = routes.find(
          (r) => r.relation === id && r.line.length > a + 2 && (b === 999 || r.line.length > b - 2),
        )
        if (!r) continue
        const entry = createTrip(city, r, index, a, Math.min(b, r.line.length - 1), model, start)
        if (entry) this.trips.push(entry)
      }
      if (!this.active && !this.journey && this.trips.length) this.load(this.trips[0])
      this.onChange()
    })
    const click = (e: MouseEvent) => {
      if (this.active || this.journey) return
      const box = scene.canvas.getBoundingClientRect()
      const hit = scene.pick(new Cesium.Cartesian2(e.clientX - box.left, e.clientY - box.top))
      if (this.trip && hit?.id === this.trip.key) this.onSelect(this.trip)
    }
    scene.canvas.addEventListener('click', click)
    const off = this.remove
    this.remove = () => {
      off()
      scene.canvas.removeEventListener('click', click)
    }
  }
  private clear() {
    for (const o of this.units)
      if (o) {
        if (o instanceof Cesium.Model) o.customShader?.destroy()
        else o.appearance.material?.destroy()
        this.city.scene.primitives.remove(o)
      }
    this.units = []
    for (const o of this.shadows) {
      o.appearance.material?.destroy()
      this.city.scene.primitives.remove(o)
    }
    this.shadows = []
    this.version++
  }
  load(t: Trip) {
    this.clear()
    this.trip = t
    this.position = t.start
    this.speed = t.rail ? 12 : 7
    this.dwell = 0
    this.passed = 0
    this.rig.reset()
    const v = this.version,
      lens = fleet[t.model].lengths,
      scene = this.city.scene
    this.cars.corridor(t.rail ? undefined : t.track)
    lens.forEach((l, i) => {
      this.shadows[i] = scene.primitives.add(contact(t.rail ? 2.95 : 2.56, l))
      if (!t.rail) {
        const obj = coach(t.model as Bus, i, t.ref, t.to, t.key)
        this.units[i] = scene.primitives.add(obj)
        return
      }
      trainModel(t.model, i, t.ref, t.to, t.key)
        .then((m) => {
          if (v !== this.version) {
            m.customShader?.destroy()
            return m.destroy()
          }
          this.units[i] = scene.primitives.add(m)
        })
        .catch(() => {
          if (v === this.version) {
            this.exit()
            this.clear()
            this.trip = undefined
            this.city.warn('routes')
          }
        })
    })
  }
  private blend(duration: number, arc: number) {
    const cam = this.city.camera
    this.transition = {
      from: {
        eye: local(cam.positionWC),
        aim: local(
          Cesium.Cartesian3.add(
            cam.positionWC,
            Cesium.Cartesian3.multiplyByScalar(cam.directionWC, 16, new Cesium.Cartesian3()),
            new Cesium.Cartesian3(),
          ),
        ),
      },
      start: performance.now(),
      duration: this.city.reduced ? 0 : duration,
      arc,
    }
  }
  begin(t: Trip) {
    this.releasePreview()
    const { camera, scene } = this.city
    camera.cancelFlight()
    if (
      t.tunnels ||
      this.trip !== t ||
      this.position > t.track.path.length - 60 ||
      this.position - t.start > 110
    )
      this.load(t)
    if (t.tunnels) {
      this.tunnel = t.tunnels[0]
      this.tunnelDistance = Math.max(0, this.tunnel.metres - 81)
      this.progress = this.tunnelDistance / (this.tunnel.metres || 1)
      this.position = t.start
      this.passed = 0
      this.dwell = 0
      this.speed = 9
    }
    this.active = true
    this.lens = 'chase'
    scene.screenSpaceCameraController.enableInputs = false
    this.blend(2100, 4)
    this.onChange()
  }
  look(view: Lens) {
    if (view === this.lens || this.tunnel) return
    this.lens = view
    this.blend(850, view === 'chase' ? 2 : 3)
    this.onChange()
  }
  exit(raise = true) {
    if (!this.active) return
    this.active = false
    this.releasePreview()
    this.transition = undefined
    this.tunnel = undefined
    const { scene, camera } = this.city
    scene.screenSpaceCameraController.enableInputs = true
    if (raise) {
      const [x, y, z, h] = this.city.read()
      this.city.go([x, y, z + 44, h, -28], false, 1.2)
    }
    camera.percentageChanged = 0.007
    this.onEnd()
  }
  private update(dt: number) {
    if (this.journey) this.timedStep(this.journey, dt)
    const t = this.trip
    if (!t) {
      this.cars.step(dt)
      return
    }
    const { path, signals } = t.track,
      rail = t.rail,
      lens = fleet[t.model].lengths
    if (this.active && this.tunnel) {
      const state = advanceTunnel(this.tunnelDistance, dt, this.tunnel)
      this.progress = state.progress
      this.tunnelDistance = state.distance
      this.next = this.tunnel.to
      if (!state.finished) return
      if (this.tunnel === t.tunnels?.[1]) {
        this.exit()
        return
      }
      this.tunnel = undefined
      this.rig.reset()
      this.blend(1900, 4)
      this.onChange()
    }
    const stop = t.stops[this.passed]
    if (!this.journey) {
      this.next = stop?.name ?? t.to
      let goal = stop?.s ?? path.length
      for (const sig of signals)
        if (sig.s >= this.position + 1.99 && sig.s < this.position + 45 && redSignal(0, 0, sig.heading))
          goal = Math.min(goal, sig.s - 2)
      if (!rail) goal = Math.min(goal, this.cars.clearance(this.position))
      const left = goal - this.position
      const d = path.pose(this.position, 7).forward,
        u = path.pose(Math.min(path.length, this.position + 12), 6).forward
      const corner = Math.abs(d[0] * u[1] - d[1] * u[0])
      const target = Math.min(rail ? 15 : 9.6 - 5.8 * corner, Math.sqrt(Math.max(0, left) * 3.35))
      this.speed = Math.max(this.speed - 2.1 * dt, Math.min(this.speed + 1.45 * dt, target))
      this.position += Math.min(Math.max(0, left), this.speed * dt)
      if (stop && stop.s - this.position < 0.12) {
        this.speed = 0
        this.dwell += dt
        if (this.dwell > 3.1) {
          this.passed++
          this.dwell = 0
        }
      }
      if (path.length - this.position < 0.12) {
        if (this.active && t.tunnels) {
          this.tunnel = t.tunnels[1]
          this.tunnelDistance = this.progress = 0
          this.onChange()
        } else if (this.active) this.exit()
        else {
          this.position = t.start
          this.passed = 0
          this.cars.corridor(rail ? undefined : t.track)
        }
        return
      }
    }
    const poses = trainPoses(
      path,
      this.position,
      lens.map((length) => ({ length, bogieSpan: length * 0.7, gap: rail ? 0 : 0.5 })),
    )
    const last = poses.at(-1)
    if (!last) return
    this.cars.step(
      dt,
      rail ? undefined : { tail: last.s - lens.at(-1)! / 2, nose: this.position, v: this.speed },
    )
    poses.forEach((p, i) => {
      const obj = this.units[i]
      if (!p || !obj) return
      obj.modelMatrix = matrix(p.position, p.forward, rail && i === lens.length - 1)
      const base = this.shadows[i]
      base.show = true
      base.modelMatrix = matrix(plus(p.position, [0, 0, 0.046]), p.forward)
      if (!rail) {
        const uniforms = (obj as C.Primitive).appearance.material.uniforms
        uniforms.darkness = 1 - this.city.sky.day
        uniforms.braking = this.speed < 2 || this.speed < this.previousSpeed - 0.45 * dt ? 1 : 0
        const ahead = path.pose(Math.min(path.length, p.s + 10)).forward
        uniforms.blink = dist(ahead, p.forward) > 0.25 && performance.now() % 820 < 410 ? 1 : 0
      }
    })
    this.previousSpeed = this.speed
    if (!this.active) return
    this.city.scene.screenSpaceCameraController.enableInputs = false
    const s = this.lens === 'chase' ? last.s : last.s
    const shot = this.rig.frame({
      path,
      s,
      vehicle: rail ? 'rail' : 'bus',
      length: lens.at(-1)!,
      view: this.lens,
      dt,
    })
    if (!shot) return
    if (this.lens === 'chase') {
      // Compensate for the portrait vertical field of view and low road horizon.
      const aspect = this.city.scene.canvas.clientWidth / this.city.scene.canvas.clientHeight
      const back = lens.at(-1)! / 2 + (rail ? 21 : 15.3) * Math.max(0.7, Math.min(1.3, aspect / 1.6))
      const ground = s >= back ? path.at(s - back) : plus(path.at(0), path.pose(0, 5).forward, s - back)
      shot.eye = mix(shot.eye, plus(ground, [0, 0, rail ? 3.76 : 4.18]), 0.84)
      if (rail) shot.eye = plus(shot.eye, path.pose(Math.max(0, s - back), 8).right, -1.08)
      shot.aim = plus(path.at(s + 3), [0, 0, rail ? 2.21 : 2.28])
    }
    const tr = this.transition
    if (tr) {
      const f = tr.duration ? Math.min(1, (performance.now() - tr.start) / tr.duration) : 1,
        k = f * f * (3 - 2 * f)
      const range = dist(tr.from.eye, shot.eye)
      const arc = 4 * k * (1 - k) * Math.min(165, tr.arc + Math.min(range, 240) * 0.17)
      const dir = direction(tr.from.eye, tr.from.aim)
      const end = direction(shot.eye, shot.aim)
      shot.eye = mix(tr.from.eye, shot.eye, k)
      shot.eye[2] += arc
      const start = Math.atan2(dir[1], dir[0]),
        delta = Math.atan2(end[1], end[0]) - start
      const angle = start + Math.atan2(Math.sin(delta), Math.cos(delta)) * k
      const aim = [Math.cos(angle), Math.sin(angle), dir[2] + (end[2] - dir[2]) * k]
      aim[2] -= arc * 0.007
      shot.aim = plus(shot.eye, aim, 16)
      if (f === 1) this.transition = undefined
    }
    if (this.lens === 'chase' && !this.transition) {
      const target = plus(last.position, [0, 0, 2.7])
      const wall = firstWall(this.city.scene, world(target), world(shot.eye), 0.38)
      if (wall !== undefined) {
        shot.eye = mix(target, shot.eye, Math.max(0, wall - 0.6) / dist(target, shot.eye))
        shot.eye[2] += 5
      }
    }
    if (!this.apply(shot)) this.exit()
  }
  destroy() {
    this.disposed = true
    this.remove()
    this.clear()
    this.cars.destroy()
    this.city.scene.screenSpaceCameraController.enableInputs = true
  }
}
