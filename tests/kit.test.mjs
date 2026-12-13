import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync, readdirSync } from 'node:fs'
import { makePath, rideRig, trainPoses, cesiumView } from '../src/kit/ride.mjs'
import { conditions } from '../src/kit/conditions.mjs'
import { advanceLane } from '../src/kit/traffic.mjs'
import { dictionaries } from '../src/kit/labels.mjs'
const path = makePath([
  [0, 0, 0],
  [0, 0, 0],
  [0, 100, 0],
  [100, 100, 0],
])
test('distance sampling and endpoints', () => {
  assert.equal(path.length, 200)
  assert.deepEqual(path.at(142), [42, 100, 0])
  assert.deepEqual(path.at(-1), [0, 0, 0])
  assert.throws(() =>
    makePath([
      [0, 0, 0],
      [0, 0, 1],
    ]),
  )
})
test('chase trails the rear bumper by 12m with changing grade', () => {
  const slope = makePath([
    [0, 0, 0],
    [0, 100, 10],
  ])
  const f = rideRig().frame({ path: slope, s: 50, dt: 0.016 })
  assert.ok(Math.abs(f.eye[2] - slope.at(32)[2] - 4.9) < 1e-6)
  assert.equal(f.eye[1], slope.at(32)[1])
})
test('passenger views look to opposite sides, without moving the vehicle', () => {
  const rig = rideRig()
  for (const view of ['left', 'right']) {
    const f = rig.frame({ path, s: 33, view, dt: 0.03 })
    assert.equal(Math.sign(f.aim[0] - f.eye[0]), view === 'left' ? -1 : 1)
  }
  assert.deepEqual(path.at(33), [0, 33, 0])
})
test('a blocked shot is rejected', () => {
  assert.equal(rideRig().frame({ path, s: 30, dt: 0.02, resolve: () => null }), null)
  assert.equal(
    cesiumView(
      { Cartesian3: class {} },
      {
        setView() {
          assert.fail()
        },
      },
      null,
    )(null),
    false,
  )
})
test('chase camera follows prior lane around bend', () => {
  const rig = rideRig()
  const f = rig.frame({ path, s: 110, dt: 0.02 })
  assert.deepEqual(f.eye, [0, 92, 4.9])
  assert.deepEqual(rig.frame({ path, s: 163, dt: 1 }).eye, [45, 100, 4.9])
})
test('a train bends at the junction by sampling each coach', () => {
  const p = trainPoses(path, 121, Array(2).fill({ length: 20, bogieSpan: 14 }))
  assert.equal(p[0].forward[0], 1)
  assert.equal(p[1].forward[1], 1)
})
test('traffic stops without crossing a red light or stacking', () => {
  let cars = [0, 16, 32, 48].map((s) => ({ s, v: 9, length: 4 }))
  for (let i = 0; i < 800; i++) {
    cars = advanceLane(cars, 0.05, { stopLines: [85] })
    assert.ok(cars[0].s + 2 <= 85)
    for (let j = 1; j < cars.length; j++) assert.ok(cars[j - 1].s - cars[j].s >= 4.34)
  }
  assert.ok(cars[0].v < 0.01)
  assert.ok(advanceLane(cars, 0.05)[0].v > 0)
  assert.throws(() => advanceLane(cars, 1))
})
test('clouds can suppress direct light without implying rain', () => {
  const sky = conditions({ cloudPct: 93 })
  assert.ok(sky.sunFactor < 0.2 && sky.directShadow < 0.02 && sky.skyOpacity === 1)
  assert.equal(sky.rainParticles, 0)
  assert.equal(conditions().cloudFraction, null)
  assert.equal(conditions({ daylight: 0 }).sunFactor, 0)
})
test('matching nonempty FR EN DE keys', () => {
  for (const d of Object.values(dictionaries)) {
    assert.deepEqual(Object.keys(d), Object.keys(dictionaries.en))
    for (const t of Object.values(d)) assert.ok(t?.trim())
  }
})
test('13 GLB containers, internal buffers only, named geometry', () => {
  const dir = new URL('../public/models/', import.meta.url)
  const files = readdirSync(dir).filter((n) => n.endsWith('.glb'))
  assert.equal(files.length, 13)
  for (const file of files) {
    const b = readFileSync(new URL(file, dir))
    assert.equal(b.toString('ascii', 0, 4), 'glTF')
    assert.equal(b.readUInt32LE(4), 2)
    assert.equal(b.readUInt32LE(8), b.length)
    const gltf = JSON.parse(b.toString('utf8', 20, 20 + b.readUInt32LE(12)))
    assert.ok(gltf.buffers.every((i) => !i.uri))
    assert.ok(gltf.nodes.some((n) => n.name === 'shell'))
    if (file === 'city-bus.glb') assert.ok(gltf.nodes.some((n) => n.name === 'rear_display'))
  }
})
