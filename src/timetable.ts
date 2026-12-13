import type { Call, Journey, Run } from './run.ts'
export type Coord = [number, number]
export type Timing = {
  index: number
  fraction: number
  phase: 'waiting' | 'moving' | 'stop' | 'arrived' | 'cancelled' | 'reported'
  source: Run['status']
  stale: boolean
}
const lengths = new WeakMap<Coord[], number[]>()
export function metres(a: Coord, b: Coord) {
  return Math.hypot((b[0] - a[0]) * 76600, (b[1] - a[1]) * 111170)
}
export function chain(line: Coord[]) {
  let d = lengths.get(line)
  if (!d) {
    let s = 0
    d = line.map((p, i) => (s += i ? metres(line[i - 1], p) : 0))
    lengths.set(line, d)
  }
  return d
}
export function along(line: Coord[], d: number): Coord {
  const marks = chain(line)
  let a = 0,
    b = line.length - 1
  if (d <= 0) return line[0]
  if (d >= marks[b]) return line[b]
  while (b - a > 1) {
    const m = (a + b) >> 1
    if (marks[m] <= d) a = m
    else b = m
  }
  const r = (d - marks[a]) / (marks[b] - marks[a])
  return [line[a][0] + (line[b][0] - line[a][0]) * r, line[a][1] + (line[b][1] - line[a][1]) * r]
}
// Use a short acceleration and braking ramp without moving either end time.
export function motion(elapsed: number, duration: number) {
  if (elapsed <= 0) return 0
  if (elapsed >= duration) return 1
  const ramp = Math.min(4, duration * 0.18)
  const d = (t: number) => (t < ramp ? (t * t) / (2 * ramp) : t - ramp / 2)
  return elapsed <= duration / 2
    ? d(elapsed) / (duration - ramp)
    : 1 - d(duration - elapsed) / (duration - ramp)
}
const matches = new WeakMap<Journey, { index: number; fraction: number } | null>()
export function matchPosition(j: Journey) {
  if (matches.has(j)) return matches.get(j)
  const fix = j.gps
  if (!fix) return null
  let best = Infinity,
    choice = null
  // Only project a service-matched fix onto its own directed route. Time
  // resolves ambiguities where two segments share a stop or a loop.
  for (const [index, call] of j.calls.entries()) {
    const line = call.leg,
      end = j.calls[index + 1]
    if (!line || !end) continue
    const d = chain(line),
      total = d.at(-1)!
    if (!(total > 0)) continue
    for (let k = 1; k < line.length; k++) {
      const a = line[k - 1],
        b = line[k],
        x = (b[0] - a[0]) * 76600,
        y = (b[1] - a[1]) * 111170
      const dx = (fix.lon - a[0]) * 76600,
        dy = (fix.lat - a[1]) * 111170
      const u = Math.min(1, Math.max(0, (x * dx + y * dy) / (x * x + y * y || 1)))
      const gap = Math.hypot(dx - x * u, dy - y * u)
      if (gap > 35) continue
      const fraction = (d[k - 1] + u * (d[k] - d[k - 1])) / total
      const expected = call.departure + (end.arrival - call.departure) * fraction
      const score = gap + Math.min(15, Math.abs(expected - fix.at) * 0.045)
      if (score < best) {
        choice = { index, fraction }
        best = score
      }
    }
  }
  matches.set(j, choice)
  return choice
}
export function sampleJourney(j: Journey, now: number): Timing {
  const calls = j.calls,
    last = calls.length - 1
  const stale = j.source !== 'gtfs' && (now - j.at > 130 || j.at > now + 5)
  if (j.cancelled) return { index: 0, fraction: 0, phase: 'cancelled', source: 'scheduled', stale }
  const fix = j.gps
  if (fix && now - fix.at <= 45 && fix.at <= now) {
    const hit = matchPosition(j)
    if (hit)
      return {
        ...hit,
        phase: fix.stopped || fix.speed === 0 ? 'stop' : 'reported',
        source: 'measured',
        stale,
      }
  }
  // On network loss retain the last adjusted times as a clearly labelled
  // projection until a new response arrives. Never call an old feed live.
  function state(i: number, fraction: number, phase: Timing['phase']): Timing {
    const a = calls[i],
      b = calls[i + 1]
    const call = phase === 'moving' || fraction === 1 ? b : a
    const stamp = call.predictedAt
    const expired = stamp != null && (now - stamp > 130 || stamp > now + 5)
    return {
      index: i,
      fraction,
      phase,
      source: stamp != null && !expired ? 'estimated' : 'scheduled',
      stale: expired,
    }
  }
  if (now < calls[0].departure) return state(0, 0, 'waiting')
  for (let i = 0; i < last; i++) {
    const a = calls[i],
      b = calls[i + 1]
    if (now < b.arrival) return state(i, motion(now - a.departure, b.arrival - a.departure), 'moving')
    if (i + 1 < last && now < b.departure) {
      if (!a.leg && b.leg) return state(i + 1, 0, 'stop')
      return state(i, 1, 'stop')
    }
  }
  return state(last - 1, 1, 'arrived')
}
export function currentStop(calls: Call[], s: Timing) {
  return calls[s.index + (s.phase === 'waiting' || (s.phase === 'stop' && s.fraction < 0.5) ? 0 : 1)]
}
export function vehicleType(r: Pick<Run, 'kind' | 'ref'>) {
  const ref = r.ref.toLowerCase().replace(/\s/g, '')
  if (r.kind === 'metro') return ['m1', 'm2'].includes(ref) ? ref : undefined
  if (r.kind === 'bus') {
    if (ref === '9') return 'h25'
    if (['1', '2', '3', '4', '6', '7', '8', '21', '25'].includes(ref)) return 'h19'
    if (['24', '13', '16', '18', '20', '33', '45', '46', '54', '64'].includes(ref)) return 'man'
    return
  }
  if (ref === 'r20' || ref === 'leb') return 'leb'
  if (ref.startsWith('ic5')) return 'icn'
  if (/^(ic1$|re|ir)/.test(ref)) return 'duplex'
  if (/^[rs]\d+$/.test(ref)) return 'flirt'
}
