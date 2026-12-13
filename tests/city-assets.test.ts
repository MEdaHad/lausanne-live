import test from 'node:test'
import { strict as assert } from 'node:assert'
import { readFileSync, readdirSync } from 'node:fs'

function glb(path: string) {
  const bytes = readFileSync('public/' + path)
  assert.equal(bytes.readUInt32LE(8), bytes.length)
  const end = 20 + bytes.readUInt32LE(12)
  return JSON.parse(bytes.subarray(20, end).toString())
}

test('lightweight civilian shells retain wheel pivots, normals and material identifiers', () => {
  for (const name of ['compact', 'saloon', 'van', 'estate', 'crossover']) {
    const model = glb('models/' + name + '.glb')
    assert.deepEqual(
      model.nodes.map((n: { name: string }) => n.name),
      ['shell', 'frontL', 'frontR', 'rearL', 'rearR'],
    )
    assert.equal(model.meshes.length, 2)
    for (const mesh of model.meshes) {
      assert.equal(mesh.primitives.length, 1)
      const a = mesh.primitives[0].attributes
      assert.equal(model.accessors[a.NORMAL].count, model.accessors[a.POSITION].count)
      assert.equal(model.accessors[a.TEXCOORD_0].count, model.accessors[a.POSITION].count)
    }
    assert.ok(model.buffers[0].byteLength < 270000)
  }
})

test('all surveyed street trees use the atlas with consistent transform counts', () => {
  let total = 0
  for (const file of readdirSync('public/trees').filter((n) => n.endsWith('.glb'))) {
    const model = glb('trees/' + file)
    assert.equal(model.nodes.length, 3)
    for (const node of model.nodes) {
      const a = node.extensions.EXT_mesh_gpu_instancing.attributes
      const count = model.accessors[a.TRANSLATION].count
      if (node.name === 'canopy0') total += count
      assert.equal(model.accessors[a.ROTATION].count, count)
      assert.equal(model.accessors[a.SCALE].count, count)
      const p = model.meshes[node.mesh].primitives[0].attributes
      assert.equal(model.accessors[p.TEXCOORD_0].count, model.accessors[p.POSITION].count)
    }
  }
  assert.equal(total, 56414)
})
