import test from 'node:test'
import { strict as assert } from 'node:assert'
import { readFileSync } from 'node:fs'
import { gareWestClearance, railWay, redSignal, closest, type StreetWay } from '../src/streetData.ts'
const streets: StreetWay[] = JSON.parse(readFileSync('public/streets.json', 'utf8'))
test('graded street and track batches keep positive widths and finite close knots', () => {
  assert.equal(streets.filter((w) => !railWay(w)).length, 3112)
  for (const way of streets) {
    assert.ok(way.width > 0)
    for (let i = 1; i < way.points.length; i++) {
      const [x, y, z] = way.points[i],
        [u, v] = way.points[i - 1]
      assert.ok(Math.hypot((u - x) * 76720, (v - y) * 111170) < 4.1)
      assert.ok(z > 350 && z < 900)
    }
  }
})
test('Bessières deck and Saint-Martin retain distinct elevations', () => {
  const deck = streets.find((w) => w.id === 1576963663)!
  const [lon, lat, z] = deck.points[Math.floor(deck.points.length / 2)]
  const below = streets
    .filter((w) => w.name === 'Rue Saint-Martin')
    .flatMap((w) => w.points.slice(1).map((_, i) => closest(lon, lat, w, i)))
    .sort((a, b) => a.distance - b.distance)[0]
  assert.ok(below.distance < 25 && z - below.height > 20)
})
test('projection interpolates road altitude and heading', () => {
  const way = streets.find((w) => w.name === "Avenue d'Ouchy")!
  const [a, b] = way.points
  const r = closest((a[0] + b[0]) / 2, (a[1] + b[1]) / 2, way, 0)
  assert.ok(r.distance < 0.0001 && Math.abs((a[2] + b[2]) / 2 - r.height) < 0.0001)
  assert.ok(r.heading >= 0 && r.heading < 360)
})
test('signal phases never grant orthogonal approaches at once', () => {
  for (let i = 0; i < 64; i++) assert.ok(redSignal(6.6, 46.5, 0, i) || redSignal(6.6, 46.5, 90, i))
  assert.equal(redSignal(6.6, 46.5, 0, 0), false)
  assert.equal(redSignal(6.6, 46.5, 0, 15), true)
})
test('Prilly and Grancy rail profiles exclude the lower street and tunnel roofs', () => {
  for (const kind of ['narrow_gauge', 'subway']) {
    const section = streets.filter((w) => w.kind === kind)
    assert.ok(section.length > 1)
    for (const way of section) {
      assert.ok(railWay(way))
      for (let j = 1; j < way.points.length; j++)
        assert.ok(Math.abs(way.points[j][2] - way.points[j - 1][2]) < 0.31)
    }
  }
})
test('the IC5 approach clears the surveyed terrain mismatch without raising the station or nearby streets', () => {
  assert.equal(gareWestClearance(6.628805, 46.516694), 0)
  assert.ok(gareWestClearance(6.620125, 46.518648) > 1.15)
  assert.ok(446.246 + gareWestClearance(6.619935916, 46.518691602) > 447.079 + 0.3)
  assert.equal(gareWestClearance(6.620125, 46.5201), 0)
  assert.equal(gareWestClearance(6.615158, 46.52149), 0)
})
