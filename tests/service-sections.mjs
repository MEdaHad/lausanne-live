// QA playback only. Use archived GTFS journeys and move the clock to the selected section.
// No simulated predictions or measurements are sent to the application server.
import { chromium } from 'playwright'
import assert from 'node:assert/strict'
import { mkdirSync, writeFileSync } from 'node:fs'
const base = process.env.BASE_URL || 'http://127.0.0.1:8090/'
const out = '.scratch/sections'
mkdirSync(out, { recursive: true })
const browser = await chromium.launch({
  channel: 'chrome',
  args: ['--enable-gpu', '--disable-background-timer-throttling', '--disable-renderer-backgrounding'],
})
const errors = [],
  results = []
try {
  const p = await browser.newPage({ viewport: { width: 1440, height: 900 }, locale: 'en-GB' })
  p.on('pageerror', (err) => {
    errors.push(err.message)
    console.error(err.message.slice(0, 140))
  })
  p.setDefaultTimeout(18000)
  const click = (q) => p.locator(q).first().click(),
    wait = (ms) => p.waitForTimeout(ms)
  const snap = async (name) => p.screenshot({ path: out + '/' + name + '.jpg', quality: 92 })
  let item
  await p.route('**/api/departures', (route) => route.fulfill({ json: { items: [item] } }))
  await p.route('**/api/journey?*', (route) => route.fulfill({ json: item }))
  await p.goto(base + '?lang=en&light=day', { waitUntil: 'domcontentloaded' })
  await p.waitForSelector('[data-trip=bus]')
  for (const [trip, leg, sec] of [
    ['91-5-A.1.TA.242', 0, 23],
    ['91-M1.1.TA.886', 2, 4],
    ['91-20-I.1.TA.330', 2, 6],
    ['91-M2.1.TA.788', 2, 36],
    ['92-2-T.1.TA.644', 18, 6],
  ]) {
    const id = '2026-12-13/.ojp-' + trip + '.j27'
    const response = await p.request.get(base + 'api/journey?id=' + encodeURIComponent(id))
    assert(response.ok(), 'Test requires timetable version 20261210')
    const journey = await response.json()
    const delta = Math.floor(Date.now() / 1000) - journey.calls[leg].departure - sec
    item = JSON.parse(JSON.stringify(journey, (_, v) => (typeof v === 'number' && v > 1.7e9 ? v + delta : v)))
    item.now = item.at = Math.floor(Date.now() / 1000)
    const ref = item.ref
    await click('[data-trip=' + item.kind + ']')
    await click('[data-run]')
    await p.locator('[data-follow]').waitFor()
    await wait(1700)
    if (ref === 'IC5') {
      await click('summary')
      await snap('train-preview')
    }
    await click('[data-follow]')
    await wait(3900)
    const state = async () => await p.locator('[data-service]').evaluate((n) => ({ ...n.dataset }))
    const first = await state()
    await snap(ref)
    console.log(ref, first)
    if (ref === '2') {
      await p.waitForSelector('[data-phase="stop"]', { timeout: 14000 })
      console.log('at stop', await state())
      const held = await state()
      await snap('dwell')
      await wait(800)
      assert.equal((await state()).progress, held.progress)
      await p.waitForSelector('[data-leg="19"][data-phase="moving"]', { timeout: 12000 })
      console.log('departed', await state())
    }
    results.push(first)
    await click('[data-view=exit]')
  }
  writeFileSync(out + '/qa.json', JSON.stringify({ results, errors }, null, 2))
  assert.deepEqual(errors, [])
  assert(results.every((r) => r.surface === 'true'))
} finally {
  await browser.close()
}
