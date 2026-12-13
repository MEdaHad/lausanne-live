import { chromium } from 'playwright'
import assert from 'node:assert/strict'
import { mkdir, writeFile } from 'node:fs/promises'

const browser = await chromium.launch({
  channel: process.env.BROWSER_CHANNEL || 'chrome',
  headless: true,
  args: ['--enable-gpu'],
})
const root = process.env.BASE_URL || 'http://127.0.0.1:8090'
try {
  const page = await browser.newPage({ viewport: { width: 1240, height: 820 }, reducedMotion: 'reduce' })
  // Keep Vite hot reload from interrupting the timed sequence on a development server.
  await page.routeWebSocket('**/*', () => {})
  const issues = []
  page.on('pageerror', (e) => issues.push(e.message))
  await mkdir('docs/screens', { recursive: true })
  await page.goto(root + '/?lang=fr')
  await page.locator('[data-mode=map]').click()
  page.setDefaultTimeout(15000)
  await page.locator('.tour').click()
  const start = Date.now(),
    seen = []
  for (const place of ['Ouchy', 'Gare', 'Flon', 'Cathédrale']) {
    await page.locator('.tour-caption').filter({ hasText: place }).waitFor()
    seen.push({ place, seconds: (Date.now() - start) / 1000 })
  }
  await page.locator('.tour-caption').waitFor({ state: 'detached' })
  const seconds = (Date.now() - start) / 1000
  assert.ok(seconds > 43 && seconds < 50)
  await page.keyboard.press('/')
  await page.keyboard.type('cathedrale')
  await page.keyboard.press('Enter')
  assert.equal(await page.locator('.bookmarks .active').innerText(), 'Cathédrale')
  await page.locator('.layerToggle').click()
  await page.locator('[data-group=lake]').click()
  await page.locator('.row-link').first().click()
  await page.waitForTimeout(3800)
  await page.locator('[data-id=gauge]').waitFor()
  await page.screenshot({ path: 'docs/screens/st-prex.jpg', quality: 93 })
  await page.locator('.panel-head button').click()
  await page.locator('.layerToggle[aria-expanded=true]').click()
  for (const button of await page.locator('.bookmarks button').all()) {
    await button.click()
    await page.waitForTimeout(400)
    assert.equal(await button.getAttribute('aria-pressed'), 'true')
  }
  await page.locator('.home').click()
  await page.locator('button[aria-label="Partager la vue"]').click()
  const view = page.url()
  await page.goto(view)
  await page.locator('[data-mode=map][aria-pressed=true]').waitFor()
  assert.ok(view.includes('lang=fr'))
  assert.ok(view.includes('v='))
  assert.deepEqual(issues, [])
  console.log({ seen, seconds })
  await writeFile(
    'docs/tour.json',
    JSON.stringify({ seen, seconds, issues, reducedMotion: true }, null, 2) + '\n',
  )
} finally {
  await browser.close()
}
