export type Point = [number, number, number]
export type StreetWay = {
  id: number
  kind: string
  points: Point[]
  width: number
  one: boolean
  bridge: boolean
  name: string
  junctions: number[]
  signals: number[]
  crossings: number[]
  wire?: boolean
  bus?: boolean
}
export function railWay(way: StreetWay) {
  return (
    way.kind === 'rail' ||
    way.kind === 'light_rail' ||
    way.kind === 'tram' ||
    way.kind === 'subway' ||
    way.kind === 'narrow_gauge'
  )
}
// Split opposing approaches together, with one shared all-red second.
export function phaseFor(heading: number) {
  return Math.abs(Math.cos((heading * Math.PI) / 180)) > Math.SQRT1_2 ? 0 : 16
}
export function redSignal(lon: number, lat: number, heading: number, timeSeconds = Date.now() / 1000) {
  return (timeSeconds + phaseFor(heading)) % 32 >= 14
}
export function closest(lon: number, lat: number, way: StreetWay, index: number) {
  const [x, y, z] = way.points[index],
    [x1, y1, z1] = way.points[index + 1]
  const dx = (x1 - x) * 76720,
    dy = (y1 - y) * 111170
  const u = (lon - x) * 76720,
    v = (lat - y) * 111170
  const t = Math.min(1, Math.max(0, (u * dx + v * dy) / (dx * dx + dy * dy || 1)))
  return {
    lon: x + (x1 - x) * t,
    lat: y + (y1 - y) * t,
    height: z + (z1 - z) * t,
    distance: Math.hypot(u - dx * t, v - dy * t),
    heading: ((Math.atan2(dx, dy) * 180) / Math.PI + 360) % 360,
    way,
    index,
  }
}
// SWISS terrain cuts through the smoothed station approach. Smooth display-only
// compensation fades on adjoining tracks, never changing the original observations.
export function gareWestClearance(lon: number, lat: number) {
  const t = (6.628805 - lon) * 80800
  if (t < 385 || t > 1090) return 0
  const centre = 46.51866 + (t - 700) * 0.0000032 + Math.max(0, t - 775) * 0.000002
  const smooth = (a: number, b: number, x: number) => {
    const u = Math.max(0, Math.min(1, (x - a) / (b - a)))
    return u * u * (3 - 2 * u)
  }
  const rise = 0.42 * smooth(385, 594, t) + 0.92 * smooth(524, 697, t)
  const fall = 1 - 0.48 * smooth(735, 871, t) - 0.52 * smooth(885, 1090, t)
  return Math.max(0, rise * fall) * (1 - smooth(17, 37, Math.abs(lat - centre) * 111170))
}
