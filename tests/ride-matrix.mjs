import { chromium } from 'playwright'
import { strict as assert } from 'node:assert'
import { mkdir } from 'node:fs/promises'
const browser = await chromium.launch({
  channel: process.env.BROWSER_CHANNEL || 'chrome',
  args: ['--enable-gpu'],
})
const root = process.env.BASE_URL || 'http://127.0.0.1:8090'
const errors = []
try {
  const page = await browser.newPage({ viewport: { width: 1440, height: 900 }, locale: 'fr-CH' })
  page.on('pageerror', (e) => errors.push(e.message))
  page.on('console', (m) => {
    if (m.type() === 'error' && /Rendering|WebGL|RuntimeError/.test(m.text()))
      errors.push(m.text().slice(0, 240))
  })
  await mkdir('docs/v3/lines', { recursive: true })
  await page.goto(root + '/?light=day&lang=fr')
  await page.waitForSelector('.journeys')
  const click = (s) => page.locator(s).first().click({ timeout: 7500 })
  const snap = async (name) => page.screenshot({ path: 'docs/v3/lines/' + name + '.jpg', quality: 89 })
  const lines = ['2', 'IC5', '24', '9', 'm1', 'R1', '21', 'R20', 'RE33', 'm2']
  for (const ref of lines) {
    await click('.layerToggle')
    assert.equal(await page.locator('[data-route]').count(), 10)
    await click('[data-route="' + ref + '"]')
    const title = await page.innerText('.tripstrip small')
    assert.equal(await page.locator('.riding').count(), 0)
    await click('.board')
    if (ref === 'm2') {
      await page.waitForSelector('.tunnelView')
      await page.waitForTimeout(1350)
      await snap('metro-diagram')
      await page.waitForSelector('.tunnelView', { state: 'detached', timeout: 21000 })
    }
    await page.waitForTimeout(4950)
    assert.equal(await page.locator('[data-view=chase][aria-pressed=true]').count(), 1)
    await snap(ref)
    console.log(ref, title)
    if (ref === 'm2') {
      await page.waitForSelector('.tunnelView', { timeout: 33000 })
      await page.waitForTimeout(1400)
      await snap('metro-end')
    }
    await page.keyboard.press('Escape')
    await page.waitForSelector('.journeys')
  }
  assert.deepEqual(errors, [])
} finally {
  await browser.close()
}
