import { test } from 'node:test'
import assert from 'node:assert/strict'
import { leg, advanceTunnel } from '../src/metro.ts'
test('an unsurveyed metro leg uses ordered distance and ends exactly at the next portal', () => {
  const run = leg(
    [
      [6.5, 46.5],
      [6.5, 46.501],
      [6.501, 46.501],
    ],
    { name: 'A', index: 0 },
    { name: 'B', index: 2 },
  )
  assert.ok(Math.abs(run.metres - 187.89) < 0.05)
  const a = advanceTunnel(0, 1, run)
  assert.equal(a.distance, 11)
  assert.equal(a.finished, false)
  assert.equal(advanceTunnel(a.distance, 0, run).progress, a.progress)
  const b = advanceTunnel(a.distance, 50, run)
  assert.deepEqual(b, { distance: run.metres, progress: 1, finished: true })
})
