import { makePath } from './kit/ride.mjs'
import type { Streets } from './streets'
import type { Point } from './streetData'
const { Cartesian3: V, Matrix4: M } = Cesium
// Single ENU basis. Height remains relative to the ellipsoid via ECEF, including curvature.
export const frame = Cesium.Transforms.eastNorthUpToFixedFrame(V.fromDegrees(6.63, 46.52, 400))
const inverse = M.inverseTransformation(frame, new M())
export const local = (w: import('cesium').Cartesian3) => {
  const v = M.multiplyByPoint(inverse, w, new V())
  return [v.x, v.y, v.z]
}
export const world = (p: number[]) => M.multiplyByPoint(frame, V.fromArray(p), new V())
export const plus = (p: number[], q: number[], t = 1) => p.map((a, i) => a + t * q[i])
export const mix = (p: number[], q: number[], t: number) => p.map((a, i) => a + t * (q[i] - a))
export const dist = (p: number[], q: number[]) => Math.hypot(...plus(p, q, -1))
export const unit = (p: number[]) => p.map((a) => a / (Math.hypot(...p) || 1))
export const direction = (a: number[], b: number[]) => unit(plus(b, a, -1))
export function matrix(p: number[], d: number[], flip = false) {
  const y = V.fromArray(flip ? d.map((x) => -x) : d),
    x = V.normalize(new V(y.y, -y.x, 0), new V()),
    z = V.cross(x, y, new V())
  const axes = new Cesium.Matrix3(x.x, y.x, z.x, x.y, y.y, z.y, x.z, y.z, z.z)
  return M.multiplyTransformation(frame, M.fromRotationTranslation(axes, V.fromArray(p)), new M())
}
export function route(
  streets: Streets,
  line: number[][],
  rail: boolean,
  maxGap = 5,
  focus = -1,
  kind?: string,
) {
  const pts: Point[] = [],
    offsets: number[] = [],
    access: number[] = [],
    keys: number[] = [],
    signals: { s: number; heading: number }[] = []
  // For a moving window, keep the contiguous interval that contains the nose.
  const gap = (i: number) => {
    if (i >= focus) return true
    pts.length = offsets.length = access.length = signals.length = 0
    keys.fill(-1)
    return false
  }
  let stop = false
  for (let i = 0; i < line.length; i++) {
    const [x, y] = line[i],
      a = line[i - 1] ?? line[i]
    const n = Math.max(1, Math.ceil(Math.hypot((x - a[0]) * 76720, (y - a[1]) * 111170) / 4))
    for (let j = 1; j <= n; j++) {
      const lon = a[0] + ((x - a[0]) * j) / n,
        lat = a[1] + ((y - a[1]) * j) / n
      const m = streets.nearest(lon, lat, rail, kind)
      if (!m || m.distance > maxGap) {
        stop = gap(i)
        if (stop) break
        continue
      }
      const p = local(V.fromDegrees(lon, lat, m.height + (rail ? 0.115 : 0.026))) as Point
      const prev = pts.at(-1)
      if (prev && Math.abs(p[2] - prev[2]) > Math.max(0.85, dist(p, prev) * (rail ? 0.11 : 0.22))) {
        stop = gap(i)
        if (stop) break
        continue
      }
      if (prev && dist(prev, p) < 0.1) continue
      if (!rail && m.way.signals.includes(m.index)) signals.push({ s: pts.length, heading: m.heading })
      access.push(m.way.bus ? 0 : m.way.one || m.way.width < 5.4 ? 1 : 2)
      pts.push(p)
      offsets.push(rail || m.way.one ? 0 : Math.min(1.73, m.way.width * 0.25))
    }
    if (stop) break
    keys.push(pts.length - 1)
  }
  if (pts.length < 3) return
  const lane = pts.map((p, i) => {
    const d = direction(pts[Math.max(0, i - 2)], pts[Math.min(pts.length - 1, i + 2)])
    const off = (offsets[i] + (offsets[i + 1] ?? offsets[i]) + (offsets[i - 1] ?? offsets[i])) / 3
    return plus(p, [d[1], -d[0], 0], off)
  })
  const smooth = lane.map((p, i) =>
    i && i < lane.length - 1 ? mix(p, mix(lane[i - 1], lane[i + 1], 0.5), 0.42) : p,
  )
  let total = 0
  const lengths = smooth.map((p, i) => (total += i ? dist(p, smooth[i - 1]) : 0))
  let i = 0
  return {
    // One lane-access lookup per metre, measured along the smoothed surface.
    access: Uint8Array.from({ length: Math.ceil(total) + 1 }, (_, metre) => {
      while (i + 1 < lengths.length && Math.abs(lengths[i + 1] - metre) < Math.abs(lengths[i] - metre)) i++
      return access[i]
    }),
    path: makePath(smooth),
    marks: keys.map((k) => (k < 0 ? NaN : lengths[k])),
    signals: signals.map((q) => ({ ...q, s: lengths[q.s] })),
  }
}
