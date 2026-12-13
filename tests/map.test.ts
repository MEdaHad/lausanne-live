import { test } from 'node:test'
import assert from 'node:assert/strict'
import { cameraView, views, anchor, envelope } from '../src/geo.ts'
import { defaults, visible, movement, time, flowColor, type Vehicle, type Segment } from '../src/data.ts'

const bus: Vehicle = {
  id: 'test',
  name: '2',
  status: 'estimated',
  kind: 'bus',
  lon: 6.62,
  lat: 46.5,
  at: 100,
  path: [
    [100, 6.62, 46.5],
    [120, 6.623, 46.5],
    [142, 6.623, 46.502],
  ],
}
test('bounded interpolation follows vertices and changes direction without overshoot', () => {
  const east = movement(bus, 112)!
  assert.ok(Math.abs(east.lon - 6.6215) < 1e-9)
  assert.equal(east.lat, 46.5)
  assert.equal(east.bearing, 90)
  assert.equal(movement(bus, 132)!.bearing, 0)
  assert.equal(movement(bus, 145), undefined)
  assert.equal(
    movement(
      {
        ...bus,
        path: [
          [100, 6, 46],
          [101, 6.5, 46.7],
        ],
      },
      102,
    ),
    undefined,
  )
})
test('no extrapolation after gaps, stale fade then expiry', () => {
  const v: Vehicle = { ...bus, path: undefined, kind: 'air', status: 'measured' }
  assert.equal(movement(v, 130)!.lon, v.lon)
  assert.ok(movement(v, 140)!.dim < 1)
  assert.equal(movement(v, 146), undefined)
  const next = { ...v, lon: v.lon + 0.01, at: 115 }
  assert.ok(movement(next, 123, v)!.lon > v.lon && movement(next, 123, v)!.lon < next.lon)
  assert.equal(movement({ ...next, at: 140 }, 143, v)!.lon, next.lon)
})
test('timetable positions are opt-in and estimate visibility independent', () => {
  assert.equal(visible({ ...bus, status: 'scheduled' }, defaults), 0)
  assert.equal(visible(bus, { ...defaults, estimated: 0 }), 0)
  assert.ok(visible({ ...bus, status: 'measured' }, { ...defaults, estimated: 0 }) > 0)
})
test('Swiss local time jumps across both DST boundaries', () => {
  for (const [date, hour] of [
    ['2026-03-29T00:59Z', '01:59'],
    ['2026-03-29T01:00Z', '03:00'],
    ['2026-10-25T01:00Z', '02:00'],
  ]) {
    assert.equal(time(Date.parse(date) / 1000), hour)
  }
})
test('camera bounds and bookmarks', () => {
  for (const v of Object.values(views)) {
    assert.deepEqual(cameraView(v.join(',')), v)
    assert.ok(v[0] > envelope[0] && v[0] < envelope[2] && v[1] > envelope[1] && v[1] < envelope[3])
  }
  assert.ok(views.Ouchy[1] < anchor[1] && views.Ouchy[3] < 10)
  assert.ok(views.Cathédrale[1] > anchor[1] && Math.abs(views.Cathédrale[3] - 180) < 10)
  for (const bad of [null, '0,0,20,30,NaN', '6.6,46.5,0,1,-46', '6,7,8']) assert.equal(cameraView(bad), null)
})
test('closures and queues have distinct colours', () => {
  const flow = (ratio: number, closed = false) => flowColor({ ratio, closed } as Segment)
  assert.equal(new Set([flow(0.8), flow(0.6), flow(0), flow(0, true)]).size, 4)
})
