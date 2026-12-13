import { tr, numberText, bookmarkLabel, type Lang } from './i18n'
import { useEffect, useRef, type ReactNode } from 'react'
import {
  Anchor,
  Bike,
  BriefcaseMedical,
  BusFront,
  Church,
  Droplets,
  Landmark,
  Plane,
  Route as Road,
  Ship,
  TrainFront,
  TramFront,
  TreePine,
  Waves,
  Wind,
} from 'lucide-react'
import {
  movement,
  visible,
  flowColor,
  type XY,
  type Vehicle,
  type Layers,
  type Sources,
  type Route,
  type Bike as Cycle,
  type Board,
  type Segment,
} from './data'
import type { City } from './map'

export type Picked =
  | { type: 'board'; item: Board }
  | { type: 'vehicle'; item: Vehicle }
  | { type: 'bike'; item: Cycle }
  | { type: 'segment'; item: Segment }
  | { type: 'lake' | 'lexplore' | 'station' }
export const modes = { air: Plane, bus: BusFront, metro: TramFront, train: TrainFront, boat: Ship }
const labels = [
  { name: 'Musée Olympique', lon: 6.6346, lat: 46.50845, Icon: Landmark },
  { name: 'Cathédrale', lon: 6.63502, lat: 46.52269, Icon: Church },
  { name: 'Mon Repos', lon: 6.64237, lat: 46.51934, Icon: TreePine },
  { name: 'CHUV', lon: 6.6413, lat: 46.5247, Icon: BriefcaseMedical },
  { name: 'EPFL', lon: 6.566, lat: 46.519, Icon: Landmark },
  { name: 'Sauvabelin', lon: 6.638, lat: 46.5374, Icon: TreePine },
  { name: 'La Blécherette', lon: 6.617, lat: 46.545, Icon: Plane },
  { name: 'Vidy', lon: 6.5997, lat: 46.51165, Icon: Anchor },
]
export const hubNames: Record<string, string> = {
  '8501120': 'Gare de Lausanne',
  '8592086': 'Ouchy-Olympique',
  '8501075': 'Port d’Ouchy',
  '8591818': 'Flon',
  '8579254': 'Saint-François',
  '8501118': 'Renens',
  '8579239': 'Croisettes',
  '1401730': 'Évian',
}
type Mark = XY & {
  id: string
  css: string
  label: string
  content: ReactNode
  opacity?: number
  move?: Vehicle
  action?: () => void
  selected?: boolean
  rise?: number
  priority?: number
}
type Props = {
  city: City
  sources: Sources
  layers: Layers
  vehicles: Vehicle[]
  routes: Route[]
  lang: Lang
  now: () => number
  selected?: Picked
  follow: boolean
  pick: (p: Picked) => void
  recording: boolean
}
function project(city: City, p: XY, z?: number, rise = 3) {
  const world = Cesium.Cartesian3.fromDegrees(p.lon, p.lat, z ?? city.ground(p.lon, p.lat) + rise)
  const d = Cesium.Cartesian3.subtract(world, city.camera.positionWC, new Cesium.Cartesian3())
  if (Cesium.Cartesian3.dot(d, city.camera.directionWC) < 1) return
  return city.scene.cartesianToCanvasCoordinates(world)
}
const activeLines = [79742, 79743, 391342]
function draw(city: City, canvas: HTMLCanvasElement, lines: Route[], segments: Segment[], layers: Layers) {
  const w = canvas.clientWidth,
    h = canvas.clientHeight
  const dpi = Math.min(devicePixelRatio, 1.5)
  const c = canvas.getContext('2d')!
  if (canvas.width !== Math.round(w * dpi) || canvas.height !== Math.round(h * dpi)) {
    canvas.width = Math.round(w * dpi)
    canvas.height = Math.round(h * dpi)
  }
  c.setTransform(dpi, 0, 0, dpi, 0, 0)
  c.clearRect(0, 0, w, h)
  c.lineCap = 'round'
  c.lineJoin = 'round'
  // Share a view-projection transform across the whole line layer. Terrain
  // samples are refreshed only after a new batch of surface tiles arrives.
  const vp = Cesium.Matrix4.multiply(
    city.camera.frustum.projectionMatrix,
    city.camera.viewMatrix,
    new Cesium.Matrix4(),
  )
  const clip = new Cesium.Cartesian4()
  const stroke = (line: [number, number][], color: string, alpha: number, dash: boolean, traffic = false) => {
    if (!alpha) return
    c.beginPath()
    let last = false
    for (const world of city.groundPath(line)) {
      Cesium.Matrix4.multiplyByVector(vp, world, clip)
      if (clip.w < 1 || Math.abs(clip.x) > clip.w * 6 || Math.abs(clip.y) > clip.w * 6) {
        last = false
        continue
      }
      const x = ((1 + clip.x / clip.w) * w) / 2
      const y = ((1 - clip.y / clip.w) * h) / 2
      if (last) c.lineTo(x, y)
      else c.moveTo(x, y)
      last = true
    }
    c.globalAlpha = alpha
    c.setLineDash(dash ? [6, 6] : [])
    c.strokeStyle = 'white'
    c.lineWidth = traffic ? 6 : 4
    c.stroke()
    c.strokeStyle = color
    c.lineWidth = traffic ? 4 : 2.5
    if (traffic) {
      c.shadowColor = color
      c.shadowBlur = 6
    }
    c.stroke()
    c.shadowBlur = 0
    if (traffic) {
      for (let i = 1; i < line.length; i += 8) {
        const a = project(city, { lon: line[i - 1][0], lat: line[i - 1][1] }),
          b = project(city, { lon: line[i][0], lat: line[i][1] })
        if (!a || !b) continue
        c.save()
        c.translate(b.x, b.y)
        c.rotate(Math.atan2(b.y - a.y, b.x - a.x))
        c.fillStyle = 'white'
        c.beginPath()
        c.moveTo(3, 0)
        c.lineTo(-3, -2)
        c.lineTo(-3, 2)
        c.fill()
        c.restore()
      }
    }
  }
  for (const r of lines) {
    if (!activeLines.includes(r.relation) || !layers[r.kind]) continue
    stroke(
      r.line,
      r.ref === 'm2' ? '#bb3484' : r.ref === 'm1' ? '#0a77b5' : '#529852',
      layers.lines / 100,
      true,
    )
  }
  for (const s of segments) stroke(s.points, flowColor(s), layers.traffic / 100, s.closed, true)
}

export function Overlay({
  city,
  sources: s,
  layers: l,
  vehicles,
  routes,
  lang,
  now,
  selected,
  follow,
  pick,
  recording,
}: Props) {
  const root = useRef<HTMLDivElement>(null),
    canvas = useRef<HTMLCanvasElement>(null)
  const prior = useRef(new Map<string, Vehicle>())
  const lastAir = useRef<Vehicle[]>([])
  useEffect(() => {
    const data = s.air?.data?.items
    if (!data || lastAir.current === data) return
    prior.current = new Map(lastAir.current.map((v) => [v.id, v]))
    lastAir.current = data
  }, [s.air?.data])
  const marks: Mark[] = []
  const entries = s.transit?.data?.boards ?? []
  const selectedId = selected && 'item' in selected ? selected.item.id : ''
  const routesNow = recording || s.traffic?.stale ? [] : (s.traffic?.data?.items ?? [])
  const bikeSets = [
    ...(l.bikes ? (s.bikes?.data?.items ?? []) : []),
    ...(l.lime ? (s.lime?.data?.items ?? []) : []),
  ]
  for (const item of vehicles) {
    const alpha = visible(item, l)
    if (!alpha) continue
    const Icon = modes[item.kind],
      line = item.name.replace(/^(tl |CGN )/, '')
    marks.push({
      ...item,
      css: 'vehicle ' + item.kind + ' ' + item.status,
      label: bookmarkLabel(item.name, lang),
      opacity: alpha,
      move: item,
      selected: selectedId === item.id,
      priority: 5,
      content: (
        <>
          <Icon size={15} strokeWidth={2.3} />
          {item.kind !== 'air' && line}
          <i className="bearing" />
        </>
      ),
      action: () => pick({ type: 'vehicle', item }),
    })
  }
  if (!recording) {
    for (const item of entries) {
      if (!hubNames[item.id] || !l[item.kind]) continue
      const Icon = item.kind === 'boat' ? Anchor : modes[item.kind]
      marks.push({
        ...item,
        css: 'landmark hub ' + item.kind,
        label: bookmarkLabel(item.name, lang),
        priority: item.kind === 'boat' ? 6 : 2,
        rise: 14,
        opacity: l[item.kind] / 100,
        content: (
          <>
            <Icon size={14} />
            {bookmarkLabel(hubNames[item.id], lang)}
          </>
        ),
        action: () => pick({ type: 'board', item }),
      })
    }
    for (const item of labels) {
      const Icon = item.Icon
      marks.push({
        ...item,
        id: item.name,
        css: 'landmark',
        label: bookmarkLabel(item.name, lang),
        priority: 1,
        rise: item.name === 'Cathédrale' ? 58 : 20,
        content: (
          <>
            <Icon size={14} />
            {bookmarkLabel(item.name, lang)}
          </>
        ),
      })
    }
    marks.push({
      id: 'leman',
      lon: 6.635,
      lat: 46.503,
      css: 'leman',
      label: bookmarkLabel('Lac Léman', lang),
      content: bookmarkLabel('Lac Léman', lang),
    })
  }
  if (l.lake && s.lake?.data) {
    const g = s.lake.data
    marks.push({
      ...g,
      id: 'gauge',
      label: 'St-Prex 2027',
      css: 'pin gauge',
      priority: 8,
      opacity: l.lake / 100,
      content: (
        <>
          <Waves size={16} />
          {numberText(g.level, lang, 2)} m
        </>
      ),
      action: () => pick({ type: 'lake' }),
    })
  }
  if (l.lexplore && s.lexplore?.data) {
    const g = s.lexplore.data
    marks.push({
      ...g,
      id: 'lexplore',
      label: 'LéXPLORE',
      css: 'pin gauge',
      priority: 7,
      opacity: l.lexplore / 100,
      content: (
        <>
          <Droplets size={16} />
          {numberText(g.temperature, lang, 1)}°
        </>
      ),
      action: () => pick({ type: 'lexplore' }),
    })
  }
  if (l.station && s.station?.data) {
    const g = s.station.data
    marks.push({
      ...g,
      id: 'station',
      label: 'Pully',
      css: 'pin station',
      priority: 7,
      opacity: l.station / 100,
      content: (
        <>
          <Wind size={16} />
          {numberText(g.temperature, lang, 1)}°
        </>
      ),
      action: () => pick({ type: 'station' }),
    })
  }
  for (const item of bikeSets) {
    const stale = !item.at || now() - item.at > 900
    marks.push({
      ...item,
      id: 'cycle' + item.id,
      label: bookmarkLabel(item.name, lang),
      css: 'pin cycle' + (stale ? ' old' : ''),
      priority: 6,
      opacity: (s.lime?.data?.items.includes(item) ? l.lime : l.bikes) / 100,
      content: (
        <>
          <Bike size={16} />
          <span>{item.available ?? '–'}</span>
        </>
      ),
      action: () => pick({ type: 'bike', item }),
    })
  }
  if (l.traffic)
    for (const item of routesNow)
      marks.push({
        ...item,
        label: bookmarkLabel(item.name, lang),
        css: 'pin road',
        priority: 6,
        opacity: l.traffic / 100,
        content: (
          <>
            <Road size={16} />
            {item.closed ? '×' : item.speed}
          </>
        ),
        action: () => pick({ type: 'segment', item }),
      })
  useEffect(() => {
    const children = root.current!.children
    const nodes = marks
      .map((m, i) => ({
        m,
        el: children[i] as HTMLElement,
        width: (children[i] as HTMLElement).offsetWidth || 48,
      }))
      .sort((a, b) => (b.m.priority ?? 0) - (a.m.priority ?? 0))
    const update = (render = false) => {
      if (city.widget.isDestroyed()) return
      const t = now(),
        w = city.scene.canvas.clientWidth,
        h = city.scene.canvas.clientHeight
      const used: { x: number; y: number; w: number; cycle: boolean; el: HTMLElement; n: number }[] = []
      if (render) draw(city, canvas.current!, routes, routesNow, l)
      for (const { m, el, width } of nodes) {
        const p = m.move ? movement(m.move, t, prior.current.get(m.id)) : undefined
        const pt = m.move && !p ? undefined : project(city, p ?? m, m.move?.altitude, m.rise)
        if (
          !pt ||
          pt.x < width / 2 ||
          pt.x > w - width / 2 ||
          pt.y < 14 ||
          pt.y > h - 16 ||
          (!recording &&
            !m.selected &&
            m.priority !== 9 &&
            ((pt.y < 80 && (pt.x < 525 || pt.x > w - 405)) || pt.y > h - (city.small ? 148 : 88)))
        ) {
          el.style.visibility = 'hidden'
          continue
        }
        const { x, y } = pt
        const bike = m.css.includes('cycle')
        const collision = used.find(
          (d) => Math.abs(d.y - y) < (bike ? 35 : 28) && Math.abs(d.x - x) < (d.w + width) / 2 + 7,
        )
        if (collision && !m.selected) {
          if (bike && collision.cycle) {
            collision.n++
            collision.el.querySelector('span')!.textContent =
              collision.n + tr(lang, ' zones', ' sites', ' Standorte')
            collision.el.dataset.cluster = '1'
          }
          el.style.visibility = 'hidden'
          continue
        }
        if (bike && el.dataset.cluster) {
          delete el.dataset.cluster
          const b = bikeSets.find((a) => 'cycle' + a.id === m.id)
          el.querySelector('span')!.textContent = String(b?.available ?? '–')
        }
        used.push({ x, y, w: width, cycle: bike, el, n: 1 })
        el.style.visibility = 'visible'
        el.style.transform = 'translate3d(' + x + 'px,' + y + 'px,0) translate(-50%,-50%)'
        el.style.opacity = String((m.opacity ?? 1) * (p?.dim ?? 1))
        if (p) el.style.setProperty('--dir', p.bearing - Cesium.Math.toDegrees(city.camera.heading) + 'deg')
      }
    }
    update(true)
    const remove = city.scene.postRender.addEventListener(() => update(true))
    const interval = setInterval(() => update(), city.reduced ? 1000 : 60)
    return () => {
      clearInterval(interval)
      remove()
    }
  })
  useEffect(() => {
    if (!follow || selected?.type !== 'vehicle') return
    const v = selected.item
    let last = 0,
      frame = 0
    const track = () => {
      const t = now(),
        p = movement(v, t, prior.current.get(v.id))
      if (!p || city.widget.isDestroyed()) return
      if (performance.now() - last > 40) {
        const loc = Cesium.Cartesian3.fromDegrees(p.lon, p.lat, v.altitude ?? city.ground(p.lon, p.lat))
        city.camera.lookAt(
          loc,
          new Cesium.HeadingPitchRange(city.camera.heading, -0.78, v.kind === 'air' ? 5500 : 510),
        )
        city.camera.lookAtTransform(Cesium.Matrix4.IDENTITY)
        city.scene.requestRender()
        last = performance.now()
      }
      frame = requestAnimationFrame(track)
    }
    const start = setTimeout(track, city.reduced ? 20 : 1450)
    return () => {
      clearTimeout(start)
      cancelAnimationFrame(frame)
    }
  }, [selected, follow, city, now])
  return (
    <>
      <canvas id="lines" ref={canvas} />
      <div id="markers" ref={root}>
        {marks.map((m) =>
          m.action ? (
            <button
              key={m.id}
              data-id={m.id}
              className={'marker ' + m.css + (m.selected ? ' chosen' : '')}
              aria-label={m.label}
              title={m.label}
              onClick={(e) => {
                if (e.currentTarget.dataset.cluster) {
                  city.locate(m.lon, m.lat, 330)
                  return
                }
                m.action!()
              }}
            >
              {m.content}
            </button>
          ) : (
            <span key={m.id} className={'marker ' + m.css}>
              {m.content}
            </span>
          ),
        )}
      </div>
    </>
  )
}
