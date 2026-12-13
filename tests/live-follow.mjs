// End-to-end check with a current departure, with no mocked clock or feeds.
import { chromium } from 'playwright'
import assert from 'node:assert/strict'
import { mkdirSync, writeFileSync } from 'node:fs'
const base = process.env.BASE_URL || 'http://127.0.0.1:8090/'
const out = 'docs/services'
mkdirSync(out, { recursive: true })
const browser = await chromium.launch({
  channel: 'chrome',
  args: ['--enable-gpu', '--disable-background-timer-throttling', '--disable-renderer-backgrounding'],
})
const errors = []
try {
  const p = await browser.newPage({ viewport: { width: 1440, height: 900 }, locale: 'en-GB' })
  p.on('pageerror', (err) => {
    errors.push(err.message)
    console.error(err.message.slice(0, 140))
  })
  p.on('console', (m) => {
    if (m.type() === 'error' && !m.text().startsWith('Failed to load resource'))
      console.warn(m.text().slice(0, 140))
  })
  let polls = 0
  p.on('response', (r) => {
    if (r.url().includes('/api/journey?')) polls++
  })
  p.setDefaultTimeout(18000)
  const click = (q) => p.locator(q).first().click()
  const wait = (ms) => p.waitForTimeout(ms)
  const snap = async (name, ms = 0) => {
    await wait(ms)
    await p.screenshot({ path: out + '/' + name + '.jpg', quality: 92 })
    console.log(name, (await p.locator('[data-service]').allTextContents()).join(' ').slice(0, 170))
  }
  await p.goto(base + '?lang=en&light=day', { waitUntil: 'domcontentloaded' })
  await click('[data-trip=bus]')
  await p.waitForSelector('[data-run]')
  await click('.dep-scene')
  await wait(900)
  await snap('departures')
  const live = p.locator('[data-run]:not([disabled])')
  const candidates = await live.evaluateAll((nodes) => nodes.map((n) => [n.dataset.line, n.dataset.run]))
  console.log('3D', candidates.map((a) => a[0]).join(','))
  if (!candidates.length) throw Error('No active local surface service at test time')
  let chosen
  for (const [line, id] of candidates.sort(([a], [b]) => Number(b === '2') - Number(a === '2')).slice(0, 8)) {
    await click('[data-run="' + id + '"]')
    await p.locator('[data-follow]').waitFor()
    assert.equal(await p.locator('[data-service]').getAttribute('data-service'), id)
    await snap('preview', 1900)
    await click('[data-follow]')
    await wait(750)
    if (await p.locator('[data-view=chase]').count()) {
      chosen = id
      break
    }
    console.log(line, 'progress view')
    await click('[data-view=exit]')
    await click('[data-trip=bus]')
    await click('.dep-scene')
  }
  assert(chosen)
  const before = polls
  await snap('chase', 6300)
  const position = () => p.locator('[data-service]').evaluate((n) => ({ ...n.dataset }))
  const first = await position()
  for (const lens of ['left', 'right', 'chase']) {
    await click('[data-view=' + lens + ']')
    assert.equal(await p.locator('[data-view=' + lens + ']').getAttribute('aria-pressed'), 'true')
    await snap('view-' + lens, 3100)
  }
  await wait(900)
  const second = await position()
  assert.equal(second.service, first.service)
  assert(polls > before)
  console.log('polls', polls, first, second)
  await click('[data-view=exit]')
  await p.setViewportSize({ width: 390, height: 844 })
  await click('[data-trip=metro]')
  await p.locator('[data-run]').first().waitFor()
  await snap('mobile-metro', 850)
  const metro = p.locator('[data-line="m2"]:not([disabled])')
  if (await metro.count()) {
    await metro.first().click()
    await click('[data-follow]')
    await snap('metro-progress', 1800)
    await p.keyboard.press('Escape')
  }
  await click('[data-trip=train]')
  await p.locator('[data-run]').first().waitFor()
  await snap('mobile-train')
  assert.deepEqual(errors, [])
  writeFileSync(
    out + '/check.json',
    JSON.stringify({ at: new Date(), browser: browser.version(), first, second, polls, errors }, null, 2) +
      '\n',
  )
} finally {
  await browser.close()
}
