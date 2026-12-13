import type { City } from './map'
import type * as C from 'cesium'
import { firstWall } from './architecture'
import { closest, railWay, type StreetWay } from './streetData'

type Position = { lon: number; lat: number; height: number }
const DEG = Math.PI / 180
const clamp = (n: number, min: number, max: number) => Math.max(min, Math.min(max, n))
const distance = (a: Position, b: Position) => Math.hypot((a.lon - b.lon) * 76720, (a.lat - b.lat) * 111170)
const eye = (a: Position) => Cesium.Cartesian3.fromDegrees(a.lon, a.lat, a.height + 1.7)
function pavement(r: ReturnType<typeof closest>, lon: number, lat: number, other = false) {
  const h = r.heading * DEG
  const side = (lon - r.lon) * 76720 * Math.cos(h) - (lat - r.lat) * 111170 * Math.sin(h) < 0 ? -1 : 1
  const deck = ['pier', 'platform'].includes(r.way.kind)
  const offset = deck ? 0 : (r.way.width / 2 + 1.05) * side * (other ? -1 : 1)
  return {
    lon: r.lon + (offset * Math.cos(h)) / 76720,
    lat: r.lat - (offset * Math.sin(h)) / 111170,
    height: r.height + (deck ? 0 : 0.145),
  }
}
function atPixel(scene: C.Scene, x: number, y: number) {
  const ray = scene.camera.getPickRay(new Cesium.Cartesian2(x, y))
  const p = ray && scene.globe.pick(ray, scene)
  if (!p) return
  const c = Cesium.Cartographic.fromCartesian(p)
  return { lon: c.longitude / DEG, lat: c.latitude / DEG, height: c.height }
}
const walkable = (w: StreetWay) => !railWay(w) && !w.kind.startsWith('motorway')
/** Enter a viewer-controlled pedestrian camera. All listeners belong to this activation. */
export function walk(city: City) {
  const { camera, scene, streets } = city,
    { canvas, screenSpaceCameraController: controller } = scene
  const wasEnabled = controller.enableInputs,
    wasColliding = controller.enableCollisionDetection
  const state = new AbortController(),
    { signal } = state
  const savedTouch = canvas.style.touchAction,
    savedCursor = canvas.style.cursor
  const down = new Set<string>(),
    pointers = new Map<number, { x: number; y: number }>()
  let tapped = false,
    ready = false,
    last = performance.now(),
    start = 0
  const [lon, lat, height] = city.read()
  const origin = { lon, lat, height }
  let pos = { ...origin },
    target: Position | undefined
  let heading = camera.heading,
    pitch = camera.pitch,
    goalPitch = pitch,
    goalHeading = heading
  let rise = 0,
    goalRise = 0
  camera.cancelFlight()
  controller.enableInputs = false
  controller.enableCollisionDetection = false
  canvas.style.touchAction = 'none'
  canvas.style.cursor = 'grab'
  function snap(p: Position, check: boolean) {
    const road = streets.nearest(p.lon, p.lat)
    if (!road || !walkable(road.way)) return
    for (const other of [false, true]) {
      const candidate = pavement(road, p.lon, p.lat, other)
      if (check && distance(pos, candidate) > 55) continue
      const from = check ? pos : road
      if (firstWall(scene, eye(from), eye(candidate)) === undefined) return candidate
    }
  }
  void streets.ready.then((ways) => {
    if (signal.aborted || scene.isDestroyed()) return
    const centre = atPixel(scene, canvas.clientWidth * 0.5, canvas.clientHeight * 0.5)
    const focus = centre && origin.height - centre.height > 80 ? centre : origin
    let nearby = snap(focus, false)
    // In an aerial view the selected point may be over the lake, beyond the
    // spatial query radius. Search the loaded vector network once in that case.
    if (!nearby) {
      let best: ReturnType<typeof closest> | undefined
      for (const way of ways)
        if (walkable(way))
          for (let i = 0; i < way.points.length - 1; i++) {
            const p = closest(focus.lon, focus.lat, way, i)
            if (!best || p.distance < best.distance) best = p
          }
      if (best) nearby = pavement(best, focus.lon, focus.lat)
    }
    pos = nearby ?? { ...focus, height: city.ground(focus.lon, focus.lat) }
    const r = streets.nearest(pos.lon, pos.lat)
    if (r) {
      let road = r.heading * DEG
      if (Math.cos(road - heading) < 0) road += Math.PI
      const lateral = (pos.lon - r.lon) * 76720 * Math.cos(road) - (pos.lat - r.lat) * 111170 * Math.sin(road)
      goalHeading =
        heading - 0.14 * Math.sign(lateral) + Math.atan2(Math.sin(road - heading), Math.cos(road - heading))
    }
    goalPitch = -0.055
    start = performance.now()
    ready = true
  })
  const keys = [
    'KeyW',
    'KeyA',
    'KeyS',
    'KeyD',
    'ArrowUp',
    'ArrowDown',
    'ArrowLeft',
    'ArrowRight',
    'PageUp',
    'PageDown',
    'ShiftLeft',
    'ShiftRight',
  ]
  window.addEventListener(
    'keydown',
    (e) => {
      if (
        e.ctrlKey ||
        e.altKey ||
        e.metaKey ||
        !keys.includes(e.code) ||
        (e.target instanceof HTMLElement && e.target.closest('input,textarea,select,[contenteditable=true]'))
      )
        return
      e.preventDefault()
      down.add(e.code)
      target = undefined
    },
    { signal },
  )
  window.addEventListener('keyup', (e) => down.delete(e.code), { signal })
  window.addEventListener(
    'blur',
    () => {
      down.clear()
      pointers.clear()
      tapped = false
      target = undefined
    },
    { signal },
  )
  function lift(delta: number) {
    goalRise = clamp((goalRise + 2) * Math.exp(delta) - 2, 0, 1700)
  }
  const gap = () => {
    const [a, b] = pointers.values()
    return Math.hypot(a.x - b.x, a.y - b.y)
  }
  canvas.addEventListener(
    'wheel',
    (e) => {
      e.preventDefault()
      lift(clamp(e.deltaY * (e.deltaMode ? 0.05 : 0.0023), -0.8, 0.8))
    },
    { signal, passive: false },
  )
  canvas.addEventListener(
    'pointerdown',
    (e) => {
      canvas.setPointerCapture(e.pointerId)
      pointers.set(e.pointerId, { x: e.clientX, y: e.clientY })
      canvas.style.cursor = 'grabbing'
      tapped = pointers.size === 1 && e.button === 0
    },
    { signal },
  )
  canvas.addEventListener(
    'pointermove',
    (e) => {
      const prev = pointers.get(e.pointerId)
      if (!prev) return
      const dx = e.clientX - prev.x,
        dy = e.clientY - prev.y
      if (tapped && Math.hypot(dx, dy) < 4) return
      tapped = false
      const pinch = pointers.size === 2 ? gap() : 0
      prev.x = e.clientX
      prev.y = e.clientY
      if (pinch) {
        lift((pinch - gap()) * 0.011)
        return
      }
      goalHeading -= (dx * 3.8) / Math.max(500, canvas.clientWidth)
      goalPitch = clamp(goalPitch + (dy * 2.6) / canvas.clientHeight, -1.53, 1.49)
    },
    { signal },
  )
  const release = (e: PointerEvent) => {
    if (!pointers.delete(e.pointerId)) return
    if (tapped && e.type === 'pointerup' && ready) {
      const bounds = canvas.getBoundingClientRect()
      const picked = atPixel(scene, e.clientX - bounds.left, e.clientY - bounds.top)
      if (picked && distance(picked, pos) < 70) target = snap(picked, true)
    }
    tapped = false
    if (!pointers.size) canvas.style.cursor = 'grab'
  }
  for (const kind of ['pointerup', 'pointercancel', 'lostpointercapture'] as const)
    canvas.addEventListener(kind, release, { signal })
  // Limit new fine terrain and building requests during rapid turns. Restore
  // the full survey detail once the heading has settled.
  const globeError = scene.globe.maximumScreenSpaceError,
    buildingError = city.city?.maximumScreenSpaceError ?? (city.small ? 10 : 6)
  let settleAt = 0
  function movingQuality(active: boolean) {
    scene.globe.maximumScreenSpaceError = active ? Math.max(globeError, 3.4) : globeError
    if (city.city) city.city.maximumScreenSpaceError = active ? Math.max(buildingError, 12) : buildingError
  }
  const key = (a: string) => Number(down.has(a))
  const remove = scene.preUpdate.addEventListener(() => {
    const now = performance.now(),
      dt = Math.min(0.08, (now - last) / 1000)
    last = now
    if (!ready) return
    const alpha = city.reduced ? 1 : 1 - Math.exp(-dt * 18)
    const progress = city.reduced ? 1 : clamp((now - start) / 1500, 0, 1)
    const k = progress * progress * (3 - 2 * progress)
    goalHeading += (key('ArrowRight') - key('ArrowLeft')) * 1.45 * dt
    goalPitch = clamp(goalPitch + (key('ArrowUp') - key('ArrowDown')) * dt, -1.53, 1.49)
    lift((key('PageUp') - key('PageDown')) * dt * 1.45)
    if (Math.abs(goalHeading - heading) + Math.abs(goalPitch - pitch) > 0.045) settleAt = now + 330
    movingQuality(now < settleAt)
    heading += (goalHeading - heading) * alpha
    pitch += (goalPitch - pitch) * alpha
    rise += (goalRise - rise) * alpha
    const fx = key('KeyD') - key('KeyA'),
      fy = key('KeyW') - key('KeyS')
    let x = Math.sin(heading) * fy + Math.cos(heading) * fx,
      y = Math.cos(heading) * fy - Math.sin(heading) * fx
    if (target) {
      x = (target.lon - pos.lon) * 76720
      y = (target.lat - pos.lat) * 111170
    }
    const length = Math.hypot(x, y)
    if (length > 0.015 && k >= 1) {
      const speed =
        (down.has('ShiftLeft') || down.has('ShiftRight') || target ? 5.3 : 2.4) + Math.min(75, rise * 0.62)
      const step = Math.min(length, dt * speed) / length
      const next = {
        lon: pos.lon + (x * step) / 76720,
        lat: pos.lat + (y * step) / 111170,
        height: pos.height,
      }
      const road = streets.nearest(next.lon, next.lat)
      const terrain = city.ground(next.lon, next.lat)
      const deck =
        road && road.distance <= road.way.width / 2 + 1.69
          ? road.height + (road.distance > road.way.width / 2 ? 0.145 : 0)
          : undefined
      const ground = deck === undefined ? terrain : Math.max(terrain, deck)
      next.height = Math.max(ground, pos.height - 3 * dt)
      const a = eye({ ...pos, height: pos.height + rise }),
        b = eye({ ...next, height: next.height + rise })
      if (next.height - pos.height < 1.1 + rise && firstWall(scene, a, b) === undefined) pos = next
      else target = undefined
      if (target && length < 0.08) target = undefined
    }
    const x1 = origin.lon + (pos.lon - origin.lon) * k,
      y1 = origin.lat + (pos.lat - origin.lat) * k
    const alt =
      origin.height * (1 - k) +
      (pos.height + 1.7 + rise) * k +
      4 * k * (1 - k) * Math.min(340, distance(origin, pos) * 0.27)
    camera.setView({
      destination: Cesium.Cartesian3.fromDegrees(x1, y1, alt),
      orientation: { heading, pitch, roll: 0 },
    })
  })
  return () => {
    remove()
    state.abort()
    canvas.style.touchAction = savedTouch
    canvas.style.cursor = savedCursor
    if (!scene.isDestroyed()) {
      movingQuality(false)
      controller.enableInputs = wasEnabled
      controller.enableCollisionDetection = wasColliding
    }
  }
}
