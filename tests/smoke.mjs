import { chromium } from 'playwright'
import { strict as assert } from 'node:assert'
import { mkdir, writeFile } from 'node:fs/promises'
const base = process.env.BASE_URL || 'http://127.0.0.1:8090'
const dir = 'docs/screens/smoke'
await mkdir(dir, { recursive: true })
const browser = await chromium.launch({
  channel: process.env.BROWSER_CHANNEL || 'chrome',
  headless: true,
  args: ['--enable-gpu', '--disable-background-timer-throttling'],
})
const report = {
  tested: new Date().toISOString(),
  browser: browser.version(),
  url: base,
  checks: [],
  performance: [],
  failures: [],
}
const log = (x) => {
  console.log(x)
  report.checks.push(x)
}
const health = async () => await (await fetch(base + '/api/health')).json()
report.health = await health()
console.log(report.health)
async function run(mobile) {
  const page = await browser.newPage({
    viewport: mobile ? { width: 390, height: 844 } : { width: 1440, height: 900 },
    isMobile: mobile,
    hasTouch: mobile,
    deviceScaleFactor: 1,
    locale: 'fr-CH',
  })
  const label = mobile ? 'mobile' : 'desktop'
  const calls = []
  page.setDefaultTimeout(8500)
  page.on('pageerror', (err) => {
    console.log('pageerror', err.message)
    report.failures.push(err.message)
  })
  page.on('console', (m) => {
    if (m.type() === 'error') console.log('console', m.text().slice(0, 180))
  })
  page.on('request', (r) => {
    if (/lausanne-tourisme|roundshot|webcam\.(?:com|ch)/.test(r.url())) calls.push(r.url())
  })
  const shot = async (name) =>
    page.screenshot({ path: dir + '/' + name + '.jpg', quality: 93, animations: 'disabled' })
  const wait = (ms) => page.waitForTimeout(ms)
  const click = (s) => page.locator(s).first().click()
  const group = async (k) => {
    if (!(await page.locator('.rail').isVisible())) await click('.layerToggle')
    await click('[data-group="' + k + '"]')
  }
  const close = async () => {
    await click('.panel-head .icon')
    if (await page.locator('.layerToggle[aria-expanded=true]').count()) await click('.layerToggle')
  }
  const ready = async (ms = 1500) => {
    await wait(ms)
    await page
      .waitForFunction(
        () => window.sceneTest?.globe.tilesLoaded && window.sceneTest?.primitives.length > 1,
        null,
        { timeout: 16000 },
      )
      .catch(() => log(label + ' tile loading incomplete'))
    await wait(600)
  }
  try {
    await page.routeWebSocket('**/*', () => {})
    await page.goto(base + '/?lang=fr&light=day')
    await page.waitForSelector('[data-mode=explore]')
    await page.evaluate(() => {
      const original = Cesium.Scene.prototype.render
      Cesium.Scene.prototype.render = function (...args) {
        if (!window.sceneTest) {
          window.sceneTest = this
          window.framesTest = 0
          this.postRender.addEventListener(() => window.framesTest++)
        }
        return original.apply(this, args)
      }
    })
    await wait(3000)
    assert.equal(await page.locator('.bookmarks button').count(), 8)
    assert.equal(await page.locator('.rail button').count(), 6)
    assert.equal(await page.locator('.error').count(), 0)
    await shot(mobile ? 'mobile' : 'opening')
    await click('[data-mode=map]')
    await ready(3000)
    const measurement = await page.evaluate(async () => {
      const s = window.sceneTest
      const gl = s.canvas.getContext('webgl2'),
        info = gl.getExtension('WEBGL_debug_renderer_info')
      const renderer = info ? gl.getParameter(info.UNMASKED_RENDERER_WEBGL) : gl.getParameter(gl.RENDERER)
      const places = [
        [6.627, 46.501],
        [6.629091, 46.516793],
        [6.63502, 46.52269],
      ]
      const heights = (
        await Cesium.sampleTerrainMostDetailed(
          s.terrainProvider,
          places.map((p) => Cesium.Cartographic.fromDegrees(...p)),
        )
      ).map((p) => p.height)
      const initial = s.camera.heading,
        t = performance.now(),
        f = window.framesTest
      await new Promise((resolve) => {
        const move = () => {
          const elapsed = performance.now() - t
          s.camera.setView({
            orientation: {
              heading: initial + 0.055 * Math.sin(Math.min(elapsed / 3000, 1) * Math.PI * 2),
              pitch: s.camera.pitch,
              roll: 0,
            },
          })
          if (elapsed < 3000) requestAnimationFrame(move)
          else resolve()
        }
        move()
      })
      return {
        renderer,
        heights,
        fps: Number((((window.framesTest - f) * 1000) / (performance.now() - t)).toFixed(1)),
        viewport: [innerWidth, innerHeight],
      }
    })
    console.log(measurement)
    report.performance.push(measurement)
    assert.ok(measurement.heights[0] > 365 && measurement.heights[0] < 380)
    assert.ok(measurement.heights[1] > 430 && measurement.heights[1] < 470)
    assert.ok(measurement.heights[2] > 505 && measurement.heights[2] < 565)
    if (!mobile) {
      const scheduled = (await page.locator('.fallback').count()) > 0
      if (scheduled) {
        await click('.fallback')
        await wait(750)
        await shot('timetable')
      }
      const vehicle = page.locator(
        scheduled ? 'button.vehicle.scheduled:visible' : 'button.vehicle.estimated:visible',
      )
      if (await vehicle.count()) {
        // Hit a moving target at its current screen position.
        const marked = await vehicle.evaluateAll((nodes) => {
          for (const el of nodes) {
            const r = el.getBoundingClientRect(),
              x = r.left + r.width / 2,
              y = r.top + r.height / 2
            if (document.elementFromPoint(x, y)?.closest('button') === el) {
              el.click()
              return true
            }
          }
          return false
        })
        if (marked) {
          await wait(2200)
          if (await page.locator('.status-tag').count()) {
            await shot('transit')
            log(scheduled ? 'Selected a timetable-only vehicle' : 'Selected a prediction-based vehicle')
            await close()
          }
        }
      } else log('No current vehicle visible at opening')
      if (scheduled) {
        await group('transport')
        await click('[data-layer=scheduled]')
        await close()
      }
      await click('.bookmarks button:nth-child(4)')
      await ready(2800)
      await shot('cathedral')
      await click('.bookmarks button:first-child')
      await ready(2400)
      await group('traffic')
      assert.ok(await page.locator('.flow-key').isVisible())
      await close()
      await group('lake')
      await page.waitForSelector('.water-card')
      await shot('lake')
      await close()
      await group('weather')
      await click('[data-layer=radar]')
      await page.waitForSelector('.radar-controls')
      await wait(1800)
      await shot('radar')
      await click('.radar-controls button:first-child')
      await wait(1100)
      await click('.radar-controls button:last-child')
      await click('[data-layer=radar]')
      assert.equal(await page.locator('[data-layer=clouds]').count(), 0)
      assert.ok(await page.getByText('Nuages bas · prévision').count())
      await close()
      await click('button[aria-label^="Éclairage"]')
      await wait(900)
      await shot('night')
      await click('button[aria-label^="Éclairage"]')
      await click('button[aria-label^="Éclairage"]')
      await click('.live')
      await shot('sources')
      await close()
      await click('.tour')
      await wait(450)
      await click('.tour')
      await click('[aria-label="2D"]')
      await wait(1200)
      await click('[aria-label="3D"]')
      await wait(700)
      await click('button[aria-label="Partager la vue"]')
      assert.ok(page.url().includes('v='))
      log('Lake, weather, time loop, lighting, sources, tour, 2D and share')
    }
    assert.equal(await page.locator('[data-group=webcams],.ll-cam-link,button.webcam').count(), 0)
    assert.deepEqual(calls, [])
    await page.locator('select.lang').selectOption('de')
    assert.equal(await page.locator('html').getAttribute('lang'), 'de')
    assert.equal(await page.locator('.layerToggle').innerText(), 'Ebenen')
    await page.locator('select.lang').selectOption('en')
    assert.equal(await page.locator('html').getAttribute('lang'), 'en')
    await group('bikes')
    await wait(250)
    await close()
    await group('forest')
    await click('[data-layer=forest]')
    await close()
    if (mobile) await click('.mobile-extra button:first-child')
    await click('button[aria-label="Recording mode"]:visible')
    assert.equal(await page.locator('.rail,.webcam').count(), 0)
    assert.equal(await page.locator('.credits,.legend').count(), 2)
    await click('.return')
    log(label + ' no webcam links or media requests, three languages, bikes, forest, recording')
  } catch (e) {
    await mkdir('.scratch', { recursive: true })
    await page.screenshot({ path: '.scratch/error-' + label + '.jpg' })
    console.error(label, e.message)
    report.failures.push(label + ' ' + e.message)
  } finally {
    await page.close()
  }
}
try {
  await run(false)
  await run(true)
  report.final = await health()
  await writeFile('docs/smoke.json', JSON.stringify(report, null, 2) + '\n')
  assert.deepEqual(report.failures, [])
} finally {
  await browser.close()
}
