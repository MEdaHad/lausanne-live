import { railWay, phaseFor, type StreetWay, type Point } from './streetData'

type Span = { left: number; right: number; distance: number; crossing: number; junction: boolean }
const cache = new WeakMap<StreetWay, Span[]>()
const radians = Math.PI / 180
function spans(way: StreetWay) {
  const prior = cache.get(way)
  if (prior) return prior
  let d = 0
  const centers = way.points.map(([x, y], i) => {
    const [x0, y0] = way.points[i - 1] ?? [x, y]
    d += Math.hypot((x - x0) * 76720, (y - y0) * 111170)
    return d
  })
  const result = way.points.map(([x, y], i) => {
    const before = way.points[i - 1] ?? way.points[i]
    const after = way.points[i + 1] ?? way.points[i]
    const dx = (after[0] - before[0]) * 76720,
      dy = (after[1] - before[1]) * 111170
    const l = Math.hypot(dx, dy) || 1
    return {
      left: dy / l,
      right: -dx / l,
      distance: centers[i],
      crossing: way.crossings.reduce((a, j) => Math.min(a, Math.abs(centers[i] - centers[j])), 99),
      junction: way.junctions.some((j) => Math.abs(centers[i] - centers[j]) < 3.8),
    }
  })
  cache.set(way, result)
  return result
}

// Each vertex stores UV in metres, material ID, and per-face parameter.
// Flat edge rings stitch successive pieces; faces share exact ring coordinates
// even if each half of a way was emitted in a different spatial batch.
export function streetMesh(edges: [StreetWay, number][]) {
  const pos: number[] = [],
    surface: number[] = [],
    indices: number[] = []
  function face(
    a: Point,
    b: Point,
    c: Point,
    d: Point,
    paint: number,
    param = 0,
    u = 0,
    v = 0,
    w = 1,
    t = 1,
  ) {
    const i = pos.length / 3
    pos.push(...a, ...b, ...c, ...d)
    surface.push(u, v, paint, param, w, v, paint, param, w, t, paint, param, u, t, paint, param)
    indices.push(i, i + 1, i + 2, i, i + 2, i + 3)
  }
  for (const [way, i] of edges) {
    const points = way.points
    const ring = spans(way),
      s = ring[i],
      e = ring[i + 1]
    const [x, y, h] = points[i],
      [lon, lat, h1] = points[i + 1],
      dist = e.distance - s.distance
    const rail = railWay(way),
      hw = way.width / 2
    const highway = way.kind.startsWith('motorway')
    const isJunction = s.junction || e.junction
    const vector = (p: Span, px: number, py: number, z: number, u: number, v: number, dz: number): Point => {
      const lng = px + (u * p.left - v * p.right) / (111320 * Math.cos(py * radians))
      const l = py + (u * p.right + v * p.left) / 111170
      const q = Cesium.Cartesian3.fromDegrees(lng, l, z + dz)
      return [q.x, q.y, q.z]
    }
    const a = (u: number, dz = 0, v = 0) => vector(s, x, y, h, u, v, dz)
    const b = (u: number, dz = 0) => vector(e, lon, lat, h1, u, 0, dz)
    function ribbon(u: number, v: number, z: number, z1: number, paint: number, param = 0) {
      face(
        a(u, z),
        a(v, z1),
        b(v, z1),
        b(u, z),
        paint,
        paint === 0 ? param + 64 * (way.id % 32) : param,
        u,
        s.distance,
        v,
        e.distance,
      )
    }
    function box(
      u: number,
      v: number,
      z: number,
      w: number,
      l: number,
      height: number,
      paint: number,
      param = 0,
    ) {
      const p = w / 2,
        q = l / 2,
        top = z + height
      const a1 = a(u - p, z, v - q),
        b1 = a(u + p, z, v - q),
        c1 = a(u + p, z, v + q),
        d1 = a(u - p, z, v + q)
      const a2 = a(u - p, top, v - q),
        b2 = a(u + p, top, v - q),
        c2 = a(u + p, top, v + q),
        d2 = a(u - p, top, v + q)
      face(a1, b1, b2, a2, paint, param)
      face(b1, c1, c2, b2, paint, param)
      face(c1, d1, d2, c2, paint, param)
      face(d1, a1, a2, d2, paint, param)
      face(a2, b2, c2, d2, paint, param)
      face(a1, d1, c1, b1, paint, param)
    }
    if (way.kind === 'platform' || way.kind === 'pier') {
      ribbon(-hw, hw, 0, 0, 2)
      for (const side of [-1, 1]) ribbon(side * hw, side * hw, -0.68, 0, 2)
      if (way.kind === 'platform') ribbon(-0.07, 0.07, 0.01, 0.01, 4)
      else if (i % 3 === 0) box(0.45, 0, 0, 0.14, 0.14, 0.38, 5)
      continue
    }
    if (rail) {
      ribbon(-hw, hw, -0.14, -0.14, 3)
      for (const side of [-1, 1]) {
        const gauge = way.kind === 'narrow_gauge' ? 0.5 : 0.718
        const center = side * gauge
        ribbon(center - 0.05, center + 0.05, 0, 0, 4)
        ribbon(center - 0.03, center - 0.03, -0.14, 0, 5)
        ribbon(center + 0.03, center + 0.03, 0, -0.14, 5)
        ribbon(side * hw, side * (hw + 0.55), -0.14, -1.88, 3)
      }
    } else {
      const markings = way.one || isJunction || way.width < 5.1 ? 0 : 1
      const half = hw + 0.04
      // A shallow raised gutter lip reduces LiDAR / terrain bleed at the edge
      // of banked streets without moving the shared wheel paths.
      if (!isJunction && !way.bridge && !highway && hw > 2.6 && s.crossing > 3 && e.crossing > 3) {
        const edge = half * 0.54
        ribbon(-half, -edge, 0.125, 0, 0, hw * markings)
        ribbon(-edge, edge, 0, 0, 0, hw * markings)
        ribbon(edge, half, 0, 0.125, 0, hw * markings)
      } else ribbon(-half, half, 0, 0, 0, hw * markings)
      if (!highway) {
        for (const side of [-1, 1]) {
          const edge = hw * side,
            curb = (hw + 0.18) * side
          if (!isJunction || way.bridge) {
            const outer = side * (hw + (way.bridge ? 1.72 : 1.58))
            ribbon(edge, edge, -0.34, 0.15, 2)
            ribbon(edge, curb, 0.15, 0.15, 2)
            ribbon(curb, outer, 0.145, 0.145, 1)
            ribbon(outer, outer, 0.145, -1.55, 2)
            if (!way.bridge) {
              if (i === 0 || ring[i - 1].junction)
                face(a(edge, 0.145), a(outer, 0.145), a(outer, -1.55), a(edge, -1.55), 2)
              if (i + 2 === points.length || ring[i + 2].junction)
                face(b(edge, 0.145), b(outer, 0.145), b(outer, -1.55), b(edge, -1.55), 2)
            }
            if (way.bridge) {
              for (const z of [0.52, 0.84, 1.27]) ribbon(outer, outer, z, z + 0.058, 5)
              box(outer, 0, 0.15, 0.078, 0.078, 1.17, 5)
              ribbon(outer, outer, -0.48, -1.21, 2)
            }
          }
        }
        // Crossings and signals come from real OSM nodes, unlike furniture spacing.
        if (way.crossings.includes(i)) {
          const length = 1.52
          const z = 0.045,
            slope = Math.max(-0.16, Math.min(0.16, (h1 - h) / Math.max(0.2, dist)))
          face(
            a(-hw, z - length * slope, -length),
            a(hw, z - length * slope, -length),
            a(hw, z + length * slope, length),
            a(-hw, z + length * slope, length),
            6,
            0,
            -hw,
            0,
            hw,
            length * 2,
          )
        }
        if (way.signals.includes(i)) {
          const u = hw + 0.36
          const phase = phaseFor(Math.atan2(-s.right, s.left) / radians)
          box(u, 0, -0.1, 0.095, 0.095, 3.56, 5)
          box(u, -0.12, 2.27, 0.4, 0.3, 1.2, 7)
          for (let k = 0; k < 3; k++) {
            const z = 2.45 + k * 0.4
            face(
              a(u - 0.16, z - 0.16, -0.277),
              a(u + 0.16, z - 0.16, -0.277),
              a(u + 0.16, z + 0.16, -0.277),
              a(u - 0.16, z + 0.16, -0.277),
              8 + k,
              phase,
            )
            box(u, -0.38, z + 0.16, 0.36, 0.25, 0.025, 7)
          }
        }
        if (
          !isJunction &&
          s.crossing > 3 &&
          Math.floor((s.distance + (way.id % 32)) / 35) !== Math.floor((e.distance + (way.id % 32)) / 35)
        ) {
          const side = Math.floor((s.distance + (way.id % 32)) / 35) % 2 ? 1 : -1
          const u = side * (hw + 0.51)
          box(u, 0, -0.22, 0.132, 0.132, 6.71, 5)
          box(u, 0, 0.13, 0.2, 0.2, 0.65, 7)
          box(u - side * 0.59, 0, 6.42, 1.28, 0.095, 0.105, 5)
          box(u - side * 1.34, 0, 6.31, 0.7, 0.31, 0.19, 7)
          box(u - side * 1.34, 0, 6.26, 0.59, 0.26, 0.05, 11)
          box(hw - 0.21, 0.33, 0.018, 0.34, 0.58, 0.012, 7)
          if (way.id % 3 === 0 && !way.bridge) {
            const seat = side * (hw + 1.19)
            for (const v of [-0.63, 0.63]) box(seat, v + 1.84, 0.15, 0.43, 0.085, 0.48, 5)
            for (let j = 0; j < 4; j++) box(seat + side * (j - 1.5) * 0.139, 1.84, 0.6, 0.12, 1.78, 0.065, 12)
            for (let j = 0; j < 3; j++) box(seat + side * 0.26, 1.84, 0.69 + j * 0.13, 0.055, 1.78, 0.11, 12)
          }
        }
      }
      if (way.junctions.includes(i)) {
        // Soft shoulders connect cut edges while keeping distinct vertical levels.
        const r = hw + 0.19
        for (let k = 0; k < 12; k++) {
          const pt = (j: number) =>
            a(r * Math.sin((j * Math.PI) / 6), -0.008, r * Math.cos((j * Math.PI) / 6))
          const z = a(0, 0.009)
          face(z, pt(k), pt(k + 1), z, 0)
        }
      }
    }
    if (way.wire) {
      for (const side of [-1, 1]) {
        const u = rail ? side * 0.04 : side * 1.65
        for (const delta of rail ? [0] : [-0.31, 0.31]) {
          const x = u + delta
          ribbon(x - 0.009, x + 0.009, 5.68, 5.68, 7)
          ribbon(x, x, 5.663, 5.682, 7)
        }
      }
      if (rail && Math.floor(s.distance / 48) !== Math.floor(e.distance / 48)) {
        box(2, 0, -0.4, 0.17, 0.19, 7.28, 5)
        box(0.97, 0, 5.72, 2.16, 0.12, 0.092, 5)
      }
    }
  }
  if (!indices.length) return
  const attrs = Object.assign(new Cesium.GeometryAttributes(), {
    position: new Cesium.GeometryAttribute({
      componentDatatype: Cesium.ComponentDatatype.DOUBLE,
      componentsPerAttribute: 3,
      values: new Float64Array(pos),
    }),
    surface: new Cesium.GeometryAttribute({
      componentDatatype: Cesium.ComponentDatatype.FLOAT,
      componentsPerAttribute: 4,
      values: new Float32Array(surface),
    }),
  })
  return new Cesium.Geometry({
    attributes: attrs,
    indices: pos.length / 3 > 65535 ? new Uint32Array(indices) : new Uint16Array(indices),
    primitiveType: Cesium.PrimitiveType.TRIANGLES,
    boundingSphere: Cesium.BoundingSphere.fromVertices(pos),
  })
}
