import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { rail } from '../src/rail.ts'

function model(key: string, part: 'cab' | 'coach') {
  const glb = readFileSync('public/fleet/' + key + '-' + part + '.glb')
  assert.equal(glb.readUInt32LE(0), 0x46546c67)
  assert.equal(glb.readUInt32LE(4), 2)
  assert.equal(glb.readUInt32LE(8), glb.length)
  const stop = 20 + glb.readUInt32LE(12)
  const doc = JSON.parse(glb.subarray(20, stop).toString())
  assert.equal(stop + 8 + doc.buffers[0].byteLength, glb.length)
  assert.ok(!doc.buffers[0].uri)
  assert.equal(doc.nodes[0].name, key + '-' + part)
  const lo = [Infinity, Infinity, Infinity],
    hi = [-Infinity, -Infinity, -Infinity]
  const set = new Set<string>()
  for (const p of doc.meshes[0].primitives) {
    const a = doc.accessors[p.attributes.POSITION]
    assert.equal(a.count, doc.accessors[p.attributes.NORMAL].count)
    assert.equal(doc.accessors[p.indices].count % 3, 0)
    for (let i = 0; i < 3; i++) {
      lo[i] = Math.min(lo[i], a.min[i])
      hi[i] = Math.max(hi[i], a.max[i])
    }
    set.add(doc.materials[p.material].name)
  }
  assert.ok(set.has('glass') && set.has('rubber') && set.has('steel'))
  assert.equal(set.has('matrix'), part === 'cab' && key !== 'icn')
  assert.equal(set.has('marker'), part === 'cab')
  return { lo, hi }
}
test('Rail stock meshes fit the configured pitches and rest on their tyres or wheels', () => {
  for (const [id, { lengths }] of Object.entries(rail)) {
    assert.equal(lengths[0], lengths.at(-1))
    for (const part of ['cab', 'coach'] as const) {
      const { lo, hi } = model(id, part)
      const L = lengths[part === 'cab' ? 0 : 1]
      assert.ok(hi[0] - lo[0] > 2.4 && hi[0] - lo[0] < 3.32, id + ' lateral')
      assert.ok(Math.abs(lo[1]) < 0.001 && hi[1] < 6, id + ' vertical')
      assert.ok(
        lo[2] >= -L / 2 - 0.02 && hi[2] <= L / 2 + 0.02 && hi[2] - lo[2] > L - 0.6,
        id + ' longitudinal',
      )
    }
  }
})
test('Distinct nominal rail lengths and rolling stock patterns', () => {
  const rows = Object.entries(rail).map(([id, v]) => [
    id,
    [v.lengths.length, +v.lengths.reduce((a, b) => a + b).toFixed(2)],
  ])
  assert.deepEqual(Object.fromEntries(rows), {
    flirt: [4, 75],
    icn: [7, 190],
    duplex: [6, 150],
    m1: [2, 31],
    m2: [2, 30.68],
    leb: [2, 42],
  })
})
