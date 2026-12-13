import type { City } from './map'
import type { Run, Journey } from './run'
import { along, chain, metres, vehicleType, type Timing, type Coord } from './timetable'
import { route } from './corridor'
const railKind = (model: string) => ({ m1: 'light_rail', m2: 'subway', leb: 'narrow_gauge' })[model] ?? 'rail'
export function inScene(city: City, run: Run) {
  const model = vehicleType(run)
  if (!model || !run.point) return false
  const rail = run.kind !== 'bus'
  const m = city.streets.nearest(...run.point, rail, rail ? railKind(model) : undefined)
  return !!m && m.distance <= (rail ? 4 : 5)
}
const length = (line: Coord[]) => chain(line).at(-1)!
type Window = { index: number; distances: number[]; track: NonNullable<ReturnType<typeof route>> }
// Collect points at uniform metre intervals, including the previous portion for the
// trailing cars. Never bridge a missing or disconnected stop pair.
function build(
  city: City,
  j: Journey,
  index: number,
  d: number,
  model: string,
  size: number,
): Window | undefined {
  const leg = j.calls[index].leg!
  const segments = [{ leg, start: 0, end: length(leg) }]
  for (let i = index - 1; i >= 0 && segments[0].start > d - size - 70; i--) {
    const prev = j.calls[i].leg,
      first = segments[0]
    if (!prev || metres(prev.at(-1)!, first.leg[0]) > 3) break
    segments.unshift({ leg: prev, start: first.start - length(prev), end: first.start })
  }
  for (let i = index + 1; i < j.calls.length && segments.at(-1)!.end < d + 500; i++) {
    const next = j.calls[i].leg,
      last = segments.at(-1)!
    if (!next || metres(last.leg.at(-1)!, next[0]) > 3) break
    segments.push({ leg: next, start: last.end, end: last.end + length(next) })
  }
  const start = Math.max(segments[0].start, Math.floor((d - size - 70) / 3) * 3),
    end = Math.min(segments.at(-1)!.end, d + 500)
  const distances: number[] = [],
    line: Coord[] = []
  // At an origin use the side of the platform behind the stop if the same
  // street or rail surface continues. The surface checks below still apply.
  if (start > d - size - 35) {
    const first = segments[0],
      a = first.leg[0],
      b = along(first.leg, 9),
      span = metres(a, b)
    if (span > 1)
      for (let i = Math.ceil((size + 35) / 3) * 3; i >= 3; i -= 3) {
        line.push([a[0] + ((a[0] - b[0]) * i) / span, a[1] + ((a[1] - b[1]) * i) / span])
        distances.push(first.start - i)
      }
  }
  function point(s: number) {
    const q = segments.find((g) => g.end >= s) ?? segments.at(-1)!
    line.push(along(q.leg, s - q.start))
    distances.push(s)
  }
  for (let s = start; s < end - 0.1; s += 3) point(s)
  point(end)
  let focus = distances.length - 1
  while (focus > 0 && distances[focus] > d) focus--
  const rail = j.kind !== 'bus'
  const track = route(city.streets, line, rail, rail ? 4 : 5, focus, rail ? railKind(model) : undefined)
  if (!track || !Number.isFinite(track.marks[focus]) || track.path.length < Math.max(10, size)) return
  return { track, distances, index }
}
function at(window: Window, d: number) {
  const { distances, track } = window
  const k = distances.findIndex((x) => x >= d - 0.0001)
  if (k < 0 || !Number.isFinite(track.marks[k])) return NaN
  if (k === 0 || Math.abs(d - distances[k]) < 0.0001) return track.marks[k]
  const f = (d - distances[k - 1]) / (distances[k] - distances[k - 1])
  return track.marks[k - 1] + f * (track.marks[k] - track.marks[k - 1])
}
export class ServiceTrack {
  private window?: Window
  private missed?: { index: number; d: number; at: number }
  reset() {
    this.window = undefined
    this.missed = undefined
  }
  locate(city: City, j: Journey, s: Timing, model: string, size: number) {
    const leg = j.calls[s.index].leg
    if (!leg || leg.length < 2 || s.phase === 'cancelled') return
    const d = length(leg) * s.fraction
    if (!Number.isFinite(d)) return
    const miss = this.missed
    if (miss && miss.index === s.index && Math.abs(d - miss.d) < 6 && performance.now() - miss.at < 1250)
      return
    this.missed = undefined
    let w = this.window
    let pos = w?.index === s.index ? at(w, d) : NaN
    if (!Number.isFinite(pos) || pos < size + 1) {
      w = this.window = build(city, j, s.index, d, model, size)
      pos = w ? at(w, d) : NaN
    }
    if (!w || !(pos >= size + 1)) {
      this.missed = { index: s.index, d, at: performance.now() }
      return
    }
    return { track: w.track, position: pos }
  }
}
