import assert from 'node:assert/strict'
import { test } from 'node:test'
import { atmosphere } from '../src/forecast.ts'
import type { Sources } from '../src/data.ts'
test('forecast issue, valid hour and station evidence expire independently', () => {
  const t = 100000
  const s = {
    station: { data: { at: t, rain: 1, wind: 18 }, info: { limit: 1200 } },
    clouds: { data: { at: t - 1000, validAt: t - 400, cover: 93 } },
  } as Sources
  const now = atmosphere(s, t, 1)
  assert.equal(now.cloudFraction, 0.93)
  assert.ok(now.rainParticles > 0)
  assert.equal(atmosphere(s, t + 1210, 1).rainParticles, 0)
  assert.equal(atmosphere(s, t + 1210, 1).cloudFraction, 0.93)
  assert.equal(atmosphere(s, t + 3210, 1).cloudFraction, null)
  s.clouds!.data!.at = t + 3600
  assert.equal(atmosphere(s, t, 1).cloudFraction, null)
  assert.equal(atmosphere(s, t, 1).rainParticles, now.rainParticles)
  s.station!.stale = true
  assert.equal(atmosphere(s, t, 1).rainParticles, 0)
})
