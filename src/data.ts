import { tr, type Lang } from './i18n.ts'
export type XY = { lon: number; lat: number }
export type Status = 'estimated' | 'measured' | 'scheduled'
export type Mode = 'bus' | 'boat' | 'metro' | 'train' | 'air'
export type Base = XY & { id: string; name: string; at: number }
export type Vehicle = Base & {
  kind: Mode
  matched?: boolean
  status: Status
  direction?: string
  next?: string
  heading?: number
  track?: number
  altitude?: number
  speed?: number
  path?: [number, number, number][]
  calls?: [number, string][]
}
export type Board = Base & {
  kind: Mode
  departures: {
    id: string
    kind: Mode
    matched?: boolean
    status: Status
    name: string
    direction: string
    at: number
    platform: string | null
    delay: number | null
    cancelled: boolean
  }[]
}
export type Bike = Base & {
  available: number | null
  returns: number | null
  virtual: boolean | null
  ebikes: number | null
  closed: boolean | null
  returning?: boolean
}
export type Segment = Base & {
  points: [number, number][]
  ratio: number
  free: number
  speed: number
  closed: boolean
  confidence: number
}
export type Raster = { bounds: [number, number, number, number] }
export type Frame = { at: number; url: string; rate: number | null }
type Systems = {
  transit: {
    items: Vehicle[]
    boards: Board[]
    missing: string[]
    direct: string
    static?: boolean
    outage?: string
    feedVersion?: string
  }
  air: { items: Vehicle[] }
  station: XY & {
    station: string
    temperature: number
    humidity: number | null
    rain: number | null
    wind: number | null
  }
  radar: Raster & { frames: Frame[] }
  clouds: Raster & { cover: number; url: string; validAt: number }
  lake: XY & {
    station: string
    level: number
    change: number | null
    history: number[]
    changeReference: string
  }
  lexplore: XY & { station: string; temperature: number; depth: number }
  traffic: { items: Segment[]; missing: number }
  bikes: { items: Bike[]; network: string }
  lime: { items: Bike[]; network: string }
}
export type Key = keyof Systems
export type Feed<T = unknown> = {
  info: {
    provider: string
    endpoint: string
    docs: string
    area: string
    license: string
    limit: number
    interval: number
    auth: string
    parser: string
    kind: string
  }
  status: string
  success: number | null
  live: boolean
  stale: boolean
  data: (T & { at: number }) | null
}
export type Sources = { [K in Key]?: Feed<Systems[K]> }
export const defaults = {
  train: 90,
  metro: 90,
  bus: 94,
  air: 100,
  boat: 100,
  lines: 68,
  estimated: 100,
  scheduled: 0,
  lake: 100,
  lexplore: 0,
  station: 0,
  radar: 0,
  clouds: 0,
  bikes: 0,
  lime: 0,
  traffic: 0,
  forest: 100,
}
export type Layer = keyof typeof defaults
export type Layers = typeof defaults
export type Route = {
  kind: Mode
  ref: string
  line: [number, number][]
  relation: number
  stops: { name: string; index: number }[]
}
export const time = (t: number, lang: Lang = 'fr') =>
  new Date(t * 1000).toLocaleTimeString(lang + '-CH', {
    hour: '2-digit',
    minute: '2-digit',
    hourCycle: 'h23',
    timeZone: 'Europe/Zurich',
  })
export function age(t: number | null | undefined, now: number, lang: Lang = 'fr') {
  if (!t) return '—'
  const sec = Math.max(0, now - t)
  return sec < 60
    ? Math.round(sec) + ' s'
    : sec < 3600
      ? Math.floor(sec / 60) + ' min'
      : sec < 86400
        ? Math.floor(sec / 3600) + ' h'
        : Math.floor(sec / 86400) + tr(lang, ' j', ' d', ' T.')
}
export function distance(a: XY, b: XY) {
  return Math.hypot((a.lon - b.lon) * 76600, (a.lat - b.lat) * 111170)
}
export function movement(v: Vehicle, now: number, prior?: Vehicle) {
  const air = v.kind === 'air',
    limit = air || v.status === 'measured' ? 45 : 130
  const dt = now - v.at
  if (dt > limit || dt < -60) return
  const dim = Math.min(1, (limit - dt) / (air ? 12 : 30))
  if (v.path) {
    const t = Math.max(v.path[0][0], now - 2)
    const i = v.path.findIndex((k) => k[0] > t)
    if (i <= 0) return
    const [a, x, y] = v.path[i - 1],
      [b, u, w] = v.path[i]
    const f = (t - a) / (b - a),
      east = (u - x) * 76600,
      north = (w - y) * 111170
    if (Math.hypot(east, north) > (b - a) * { train: 66, metro: 24, boat: 17, bus: 25, air: 390 }[v.kind])
      return
    return {
      lon: x + (u - x) * f,
      lat: y + (w - y) * f,
      bearing: (Math.atan2(east, north) * 180) / Math.PI,
      dim,
    }
  }
  if (
    air &&
    prior &&
    v.at > prior.at &&
    v.at - prior.at <= 22 &&
    distance(prior, v) < (v.at - prior.at) * 390
  ) {
    const f = Math.max(0, Math.min(1, (now - 16 - prior.at) / (v.at - prior.at)))
    return {
      lon: prior.lon + (v.lon - prior.lon) * f,
      lat: prior.lat + (v.lat - prior.lat) * f,
      bearing: v.track ?? 0,
      dim,
    }
  }
  return { lon: v.lon, lat: v.lat, bearing: v.track ?? v.heading ?? 0, dim }
}
export function visible(v: Vehicle, l: Layers) {
  return l[v.kind] && ((v.status === 'measured' ? 1 : l[v.status] / 100) * l[v.kind]) / 100
}
export const feedKey = (key: Layer): Key | undefined =>
  ['bus', 'metro', 'train', 'boat', 'lines', 'scheduled', 'estimated'].includes(key)
    ? 'transit'
    : key === 'forest'
      ? undefined
      : (key as Key)
export const flowColor = (s: Segment) =>
  s.closed ? '#ad3586' : s.ratio < 0.45 ? '#d34613' : s.ratio < 0.75 ? '#e99509' : '#008996'
