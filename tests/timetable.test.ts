import assert from 'node:assert/strict'
import test from 'node:test'
import {
  sampleJourney,
  matchPosition,
  currentStop,
  vehicleType,
  chain,
  along,
  motion,
} from '../src/timetable.ts'
import { movement } from '../src/data.ts'
import type { Journey, Call } from '../src/run.ts'
function journey(delay: number | null = null): Journey {
  const shift = delay ?? 0
  const calls: Call[] = ['A', 'B', 'C'].map((name, i) => {
    const departure = 1000 + i * 60 + shift
    return {
      id: name,
      name,
      departure,
      scheduledDeparture: departure - shift,
      arrival: departure - 6,
      scheduledArrival: departure - shift,
      adjustedArrival: departure,
      adjustedDeparture: departure,
      smoothed: true,
      predictedAt: delay == null ? null : 1040,
      delay,
      predicted: delay != null && i === 0,
      lon: 6.6 + i * 0.005,
      lat: 46.5,
      leg:
        i === 2
          ? null
          : [
              [6.6 + i * 0.005, 46.5],
              [6.6 + (i + 1) * 0.005, 46.5],
            ],
    }
  })
  return {
    now: 1040,
    id: 'day/trip',
    kind: 'bus',
    ref: '2',
    direction: 'C',
    origin: 'A',
    next: 'B',
    departure: calls[0].departure,
    arrival: calls[2].arrival,
    scheduled: 1000,
    delay,
    at: 1040,
    source: delay == null ? 'gtfs' : 'board',
    status: delay == null ? 'scheduled' : 'estimated',
    cancelled: false,
    calls,
    stops: calls.map((c) => [c.name, c.departure]),
  }
}
test('wait, accelerate, dwell, depart and finish against absolute times', () => {
  const j = journey()
  assert.equal(sampleJourney(j, 999).phase, 'waiting')
  assert.equal(sampleJourney(j, 1027).fraction, 0.5)
  for (const t of [1054, 1055.5, 1059.99]) {
    const s = sampleJourney(j, t)
    assert.equal(s.phase, 'stop')
    assert.equal(s.fraction, 1)
    assert.equal(currentStop(j.calls, s).name, 'B')
  }
  assert.equal(sampleJourney(j, 1060).index, 1)
  assert.equal(sampleJourney(j, 1060).fraction, 0)
  assert.equal(sampleJourney(j, 1114).phase, 'arrived')
  assert.equal(sampleJourney(j, 4000).fraction, 1)
})
test('fresh delay changes the same journey, expires, and cancellation wins', () => {
  const j = journey(20)
  assert.equal(sampleJourney(j, 1057).source, 'estimated')
  assert.equal(sampleJourney(j, 1057).phase, 'moving')
  assert.equal(sampleJourney(j, 1077).phase, 'stop')
  assert.equal(sampleJourney(j, 1171).stale, true)
  assert.equal(sampleJourney({ ...j, cancelled: true }, 1057).phase, 'cancelled')
})
test('only a nearby fresh report can override schedule and hold at a stop', () => {
  const j = { ...journey(), gps: { lon: 6.601, lat: 46.50001, at: 1010, stopped: true } }
  const s = sampleJourney(j, 1055)
  assert.equal(s.source, 'measured')
  assert.equal(s.phase, 'stop')
  assert(Math.abs(s.fraction - 0.2) < 0.00001)
  assert.equal(sampleJourney(j, 1056).source, 'scheduled')
  assert.equal(sampleJourney(j, 1009).source, 'scheduled')
  assert.equal(matchPosition({ ...j, gps: { ...j.gps, lat: 46.52 } }), null)
  assert.equal(sampleJourney({ ...j, cancelled: true }, 1040).phase, 'cancelled')
  const v = { id: j.id, kind: j.kind, name: j.ref, status: 'measured' as const, ...j.gps }
  assert.equal(movement(v, 1056), undefined)
})
test('dwell falls forward when a connected surface begins after a gap', () => {
  const j = journey()
  j.calls[0].leg = null
  const s = sampleJourney(j, 1057)
  assert.equal(s.index, 1)
  assert.equal(s.fraction, 0)
  assert.equal(currentStop(j.calls, s).name, 'B')
})
test('motion follows metres along corners with a smooth stop', () => {
  const points: [number, number][] = [
    [6.6, 46.5],
    [6.601, 46.5],
    [6.601, 46.51],
  ]
  const distance = chain(points)
  assert(Math.abs(distance[2] - 1188.3) < 0.1)
  const mid = along(points, distance[2] / 2)
  assert.equal(mid[0], 6.601)
  assert(mid[1] > 46.504)
  assert(motion(1, 60) < 1 / 60)
  assert(motion(59, 60) > 59 / 60)
})
test('fleet routing distinguishes Lausanne modes and no invented m3', () => {
  for (const [ref, model] of [
    ['m1', 'm1'],
    ['M2', 'm2'],
    ['m3', undefined],
  ] as const)
    assert.equal(vehicleType({ kind: 'metro', ref }), model)
  for (const [ref, model] of [
    ['R20', 'leb'],
    ['IC5', 'icn'],
    ['RE33', 'duplex'],
    ['R1', 'flirt'],
  ])
    assert.equal(vehicleType({ kind: 'train', ref }), model)
  assert.equal(vehicleType(journey()), 'h19')
})
