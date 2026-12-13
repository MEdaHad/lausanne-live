import type * as C from 'cesium'
import { envelope } from './geo'

type Point = [number, number]
function xy([lon, lat]: Point): Point {
  return [lon / 360 + 0.5, 0.5 - Math.asinh(Math.tan((lat * Math.PI) / 180)) / (2 * Math.PI)]
}

// Project once into normalised Web Mercator. Paint only requested terrain tiles.
export class RoadLight extends Cesium.UrlTemplateImageryProvider {
  private segments: { line: Point[]; west: number; east: number; north: number; south: number }[]
  constructor(lines: Point[][]) {
    super({
      url: '/roads.json',
      maximumLevel: 18,
      rectangle: Cesium.Rectangle.fromDegrees(...(envelope as [number, number, number, number])),
    })
    this.segments = lines.map((coords) => {
      const line = coords.map(xy),
        xs = line.map((p) => p[0]),
        ys = line.map((p) => p[1])
      return {
        line,
        west: Math.min(...xs),
        east: Math.max(...xs),
        north: Math.min(...ys),
        south: Math.max(...ys),
      }
    })
  }
  requestImage(x: number, y: number, z: number): Promise<C.ImageryTypes> {
    const canvas = document.createElement('canvas')
    canvas.width = canvas.height = 256
    if (z >= 11) {
      const c = canvas.getContext('2d')!,
        n = 2 ** z
      c.beginPath()
      for (const segment of this.segments) {
        if (
          segment.west * n > x + 1.05 ||
          segment.east * n < x - 0.05 ||
          segment.south * n < y - 0.05 ||
          segment.north * n > y + 1.05
        )
          continue
        for (const [i, [u, v]] of segment.line.entries()) {
          if (i === 0) c.moveTo((u * n - x) * 256, (v * n - y) * 256)
          else c.lineTo((u * n - x) * 256, (v * n - y) * 256)
        }
      }
      c.strokeStyle = '#ffc178'
      c.globalAlpha = Math.min(0.67, (z - 10) * 0.11)
      c.lineWidth = Math.max(1, (2.2 * n) / 65536)
      c.shadowColor = '#ff8b32'
      c.shadowBlur = 4
      c.lineJoin = 'round'
      c.stroke()
    }
    return Promise.resolve(canvas)
  }
}
