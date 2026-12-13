// Controlled weather inputs in one private browser context. No server mutation.
import { chromium } from 'playwright'
import assert from 'node:assert/strict'
import { mkdir } from 'node:fs/promises'

const output = 'docs/v3'
const camera = [6.62842, 46.51028, 407.6, 202, -3]
const cases = [
  ['clear', 0, 0, 1, '11:00', 'Clear sky'],
  ['overcast', 93, 0, 1, '11:00', '93% low cloud'],
  ['dusk', 44, 0, 0.41, '16:04', 'Dusk'],
  ['night', 21, 0, 0, '21:00', 'Night'],
  ['stale', 99, 2, 1, '11:00', 'Expired cloud and rain inputs'],
  ['rain', 93, 1.45, 1, '11:00', 'Rain · 1.45 mm in 10 minutes'],
]
await mkdir(output, { recursive: true })
const browser = await chromium.launch({
  channel: process.env.BROWSER_CHANNEL || 'chrome',
  args: ['--enable-gpu', '--disable-background-timer-throttling'],
})
const errors = []
try {
  const page = await browser.newPage({
    viewport: { width: 1440, height: 900 },
    deviceScaleFactor: 1,
    locale: 'en-CH',
    timezoneId: 'Europe/Zurich',
  })
  page.on('pageerror', (e) => errors.push(e.message))
  await page.routeWebSocket('**/*', () => {})
  const base = process.env.WEATHER_TEST_URL || 'http://127.0.0.1:5173/'
  await page.goto(base + '?light=day&v=' + camera.join(','), { waitUntil: 'domcontentloaded' })
  await page.waitForFunction(() => window.city?.sky && window.ride)
  await page.addStyleTag({
    content:
      '.app > :not(#map){visibility:hidden!important} #fixtureCaption{position:fixed;bottom:26px;left:28px;z-index:9999;padding:12px 19px;background:#13223be6;color:#fff;border-radius:12px;font:600 15px system-ui;letter-spacing:.1px}',
  })
  await page.evaluate((pose) => {
    const c = window.city
    c.scene.renderError.addEventListener((_, error) => {
      window.fixtureFailure = error.toString()
    })
    c.camera.cancelFlight()
    c.go(pose, true)
    const label = document.createElement('div')
    document.body.append(label)
    label.id = 'fixtureCaption'
    // Redirect only the incoming observations. Forecast selection, cloud easing,
    // rain, surface wetness, light intensity and render passes all run normally.
    const original = c.sky.set.bind(c.sky)
    c.sky.set = (...args) => original(...(window.fixture || args))
    window.weatherFixture = ([name, cover, rain, day, hhmm, description]) => {
      const iso = '2026-12-13T' + hhmm + ':00Z'
      const now = Date.parse(iso) / 1000
      const expired = name === 'stale'
      const data = {
        station: {
          data: { rain, wind: 18, at: now - (expired ? 3600 : 60) },
          info: { limit: 1800 },
          stale: false,
        },
        clouds: { data: { cover, validAt: now - (expired ? 7200 : 30), at: now - 150 }, stale: false },
      }
      window.fixture = [data, now, day]
      c.widget.clock.currentTime = Cesium.JulianDate.fromIso8601(iso)
      c.light(day < 0.35, 1)
      c.sky.set(data, now, day)
      // Start dry, after the fixture has taken control from the live feed.
      if (name === 'clear') c.sky.wet = 0
      label.textContent =
        'Weather fixture   /   ' +
        description +
        '     ·     Avenue d’Ouchy    ·    © swisstopo, OpenStreetMap contributors'
    }
  }, camera)
  const results = {}
  for (const entry of cases) {
    const [name, cover, rain, day] = entry
    await page.evaluate((e) => window.weatherFixture(e), entry)
    await page.waitForTimeout(name === 'clear' ? 6000 : name === 'rain' ? 4100 : 2600)
    const result = await page.evaluate(() => {
      const c = window.city
      const { day, cloud, rain, wet, drift, streaks } = c.sky
      return {
        camera: c.read(),
        day,
        cloud,
        rain,
        wet,
        drift,
        streaks: streaks.show,
        light: c.scene.light.intensity,
        fog: c.scene.fog.density,
        error: window.fixtureFailure,
      }
    })
    console.log(name, JSON.stringify(result))
    assert(!result.error, result.error)
    assert.equal(result.day, day)
    assert(Math.abs(result.cloud - (name === 'stale' ? 0.28 : cover / 100)) < 0.06, name + ' cloud target')
    assert.equal(result.streaks, name === 'rain')
    assert(
      result.camera.every((c, i) => Math.abs(c - camera[i]) < 0.001),
      'camera changed',
    )
    if (name === 'rain') assert(result.wet > 0.75 && result.rain > 0.8 && rain > 0)
    if (name === 'stale') assert(result.rain < 0.02 && result.wet < 0.05)
    await page.screenshot({ type: 'jpeg', quality: 94, path: output + '/weather-' + name + '.jpg' })
    results[name] = result
  }
  assert(results.overcast.light < results.clear.light && results.overcast.fog > results.clear.fog)
  assert(results.rain.fog > results.overcast.fog && results.dusk.light > results.night.light)
  assert.deepEqual(errors, [])
} finally {
  await browser.close()
}
