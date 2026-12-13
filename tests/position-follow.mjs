// Local browser fixtures only. Test the handoff between measured, predicted,
// expired and cancelled states for one trip without changing any real feed.
import { chromium } from 'playwright'
import assert from 'node:assert/strict'
const url = process.env.BASE_URL || 'http://127.0.0.1:8090/'
const browser = await chromium.launch({ channel: 'chrome', args: ['--enable-gpu'] })
try {
  const p = await browser.newPage({ viewport: { width: 1280, height: 800 }, locale: 'de-CH' })
  const errors = []
  p.on('pageerror', (e) => errors.push(e.message))
  const id = '2026-12-13/.ojp-92-2-T.1.TA.644.j27'
  const j = await (await p.request.get(url + 'api/journey?id=' + encodeURIComponent(id))).json()
  const fix = j.calls[19].leg[0]
  let n = 0
  const snapshot = (stage) => {
    const now = Math.floor(Date.now() / 1000)
    const dt = now - j.calls[19].departure + 5
    const trip = JSON.parse(JSON.stringify(j, (_, v) => (typeof v === 'number' && v > 1.7e9 ? v + dt : v)))
    trip.source = 'board'
    trip.status = 'estimated'
    trip.now = trip.at = now
    trip.delay = 120
    trip.calls.forEach((c) => {
      c.delay = 120
      c.predictedAt = now
      c.predicted = true
    })
    if (stage === 0) {
      trip.status = 'measured'
      trip.gps = { lon: fix[0], lat: fix[1], stopped: true, at: now - 39 }
      trip.at = trip.gps.at
    } else trip.cancelled = true
    return trip
  }
  await p.route('**/api/departures', (r) => r.fulfill({ json: { items: [snapshot(0)] } }))
  await p.route('**/api/journey?*', (r) => r.fulfill({ json: snapshot(n++) }))
  await p.goto(url + '?lang=de&light=day', { waitUntil: 'domcontentloaded' })
  await p.locator('[data-trip=bus]').click()
  await p.locator('[data-run]').first().click()
  await p.locator('[data-follow]').click()
  const check = async (q) => {
    const s = p.locator(q)
    await s.waitFor({ timeout: 20000 })
    assert.equal(await s.getAttribute('data-service'), id)
    console.log(q)
  }
  await check('[data-status=measured][data-phase=stop][data-surface=true]')
  await check('[data-status=estimated]')
  await check('[data-phase=cancelled][data-surface=false]')
  assert.equal(await p.locator('[data-view=chase]').count(), 0)
  await p.locator('[data-view=exit]').click()
  await p.waitForSelector('[data-trip=bus]')
  assert.deepEqual(errors, [])
} finally {
  await browser.close()
}
