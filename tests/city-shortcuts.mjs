// Production/browser smoke check. Captures are deliberately outside the app bundle.
import { chromium } from 'playwright'
import assert from 'node:assert/strict'
import fs from 'node:fs/promises'

const base = process.env.BASE_URL ?? 'http://127.0.0.1:8090/'
const out = '.scratch/review'
await fs.mkdir(out, { recursive: true })
const browser = await chromium.launch({
  channel: 'chrome',
  args: ['--enable-gpu', '--disable-renderer-backgrounding'],
})
try {
  for (const [lang, width, height] of [
    ['fr', 390, 844],
    ['de', 375, 812],
    ['en', 1440, 900],
  ]) {
    const mobile = width < 800
    const page = await browser.newPage({ viewport: { width, height }, isMobile: mobile, hasTouch: mobile })
    const errors = []
    page.on('pageerror', (e) => errors.push(e.message))
    const click = (sel) => page.locator(sel).first().click({ timeout: 12000 })
    const wait = (ms) => page.waitForTimeout(ms)
    const capture = (name) => page.screenshot({ path: out + '/' + lang + '-' + name + '.jpg', quality: 90 })
    try {
      await page.goto(base + '?lang=' + lang + '&light=day', {
        waitUntil: 'domcontentloaded',
        timeout: 45000,
      })
      await page.waitForSelector('[data-trip=bus]', { timeout: 30000 })
      await wait(mobile ? 3400 : 6000)
      await capture('welcome')
      const overlaps = await page.evaluate(() => {
        const selectors = [
          '.layerToggle',
          '.tourStart',
          '.radarStart',
          '.trafficSwitch',
          '.brand',
          '.utilities',
          '.modes',
          '.journeys',
        ]
        const rects = selectors.map((k) => document.querySelector(k).getBoundingClientRect())
        return selectors.filter((k, i) => {
          const a = rects[i]
          return (
            a.left < 0 ||
            a.right > innerWidth + 1 ||
            rects.some(
              (b, j) =>
                i !== j &&
                Math.min(a.right, b.right) - Math.max(a.left, b.left) > 1 &&
                Math.min(a.bottom, b.bottom) - Math.max(a.top, b.top) > 1,
            )
          )
        })
      })
      console.log(lang, 'overlap or overflow', overlaps)
      assert.deepEqual(overlaps, [])
      await click('.radarStart')
      await page.waitForSelector('[data-layer=radar]', { timeout: 24000 })
      await wait(2000)
      await capture('rain')
      assert.equal(await page.locator('.app.map').count(), 1)
      await click('.panel-head .icon')
      await click('[data-mode=explore]')
      await click('.tourStart')
      await wait(3850)
      assert.equal(await page.locator('.tour-caption').count(), 1)
      assert.equal(await page.locator('.trafficSwitch').count(), 0)
      await capture('tour')
      await click('.dock .tour')
      assert.equal(await page.locator('.tour-caption').count(), 0)
      assert.equal(await page.locator('.error').count(), 0)
      assert.deepEqual(errors, [])
      console.log(lang, 'passed')
    } finally {
      await page.close()
    }
  }
} finally {
  await browser.close()
}
