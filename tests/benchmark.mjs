// Run against the Vite dev server with the Docker API proxy. This intentionally
// uses the dev-only viewer handles, and never changes data or runtime defaults.
import { chromium } from 'playwright'
import { strict as assert } from 'node:assert'
import { mkdir, writeFile } from 'node:fs/promises'

const url = process.env.BENCH_URL || 'http://127.0.0.1:5173/'
const path = 'docs/benchmark.json'
const report = {
  timestamp: new Date().toISOString(),
  url,
  method:
    'Chrome headless, real elapsed time between Cesium postRender events. Stalls are intervals over 50 ms. Tile overlap reports concurrent pending work, not proof that it caused a stall. A forced GC at baseline and every second exit gives comparable live heap samples. Frame timing excludes these GC checks. Tile memory is Cesium estimated GPU tile bytes, not total VRAM. Mobile is desktop GPU emulation at DPR 1.',
  runs: [],
  cycles: [],
  errors: [],
}
const browser = await chromium.launch({
  channel: process.env.BROWSER_CHANNEL || 'chrome',
  headless: true,
  args: [
    '--enable-gpu',
    '--enable-precise-memory-info',
    '--disable-background-timer-throttling',
    '--disable-renderer-backgrounding',
  ],
})
report.browser = browser.version()
await mkdir('docs', { recursive: true })
const save = () => writeFile(path, JSON.stringify(report, null, 2) + '\n')

async function run(mobile) {
  const viewport = mobile ? { width: 390, height: 844 } : { width: 1440, height: 900 }
  const page = await browser.newPage({
    viewport,
    isMobile: mobile,
    hasTouch: mobile,
    deviceScaleFactor: 1,
    locale: 'en-CH',
  })
  page.setDefaultTimeout(8500)
  const run = {
    viewport,
    mobileEmulation: mobile,
    metrics: [],
    tileRequests: 0,
    tileErrors: 0,
    tileCancellations: 0,
  }
  report.runs.push(run)
  const tile = (r) => r.url().includes('.geo.admin.ch/')
  page.on('request', (r) => {
    if (tile(r)) run.tileRequests++
  })
  page.on('requestfailed', (r) => {
    if (!tile(r)) return
    if (r.failure()?.errorText === 'net::ERR_ABORTED') run.tileCancellations++
    else run.tileErrors++
  })
  page.on('response', (r) => {
    if (tile(r) && r.status() >= 400) run.tileErrors++
  })
  page.on('pageerror', (e) => report.errors.push(e.message.slice(0, 300)))
  const click = (selector) => page.locator(selector).first().click()
  try {
    await page.goto(url, { waitUntil: 'domcontentloaded', timeout: 16000 })
    await page.waitForFunction(
      () =>
        window.city?.city &&
        window.ride?.trips?.some((t) => t.rail) &&
        window.ride.trips.some((t) => !t.rail),
      undefined,
      { timeout: 18000 },
    )
    run.context = await page.evaluate(() => {
      const { scene, city: tiles } = window.city
      const gl = scene.canvas.getContext('webgl2')
      const info = gl.getExtension('WEBGL_debug_renderer_info')
      const renderer = gl.getParameter(info ? info.UNMASKED_RENDERER_WEBGL : gl.RENDERER)
      const monitor = (window.bench = { terrain: 0, building: 0, error: [], frames: [], collect: false })
      scene.globe.tileLoadProgressEvent.addEventListener((n) => {
        monitor.terrain = n
      })
      tiles.loadProgress.addEventListener((n, w) => {
        monitor.building = n + w
      })
      scene.renderError.addEventListener((_, e) => monitor.error.push(String(e).slice(0, 300)))
      monitor.memory = () => ({
        timeMs: Math.round(performance.now()),
        usedHeapMiB: performance.memory
          ? Math.round(performance.memory.usedJSHeapSize / 104857.6) / 10
          : null,
        buildingTilesMiB: Math.round(tiles.totalMemoryUsageInBytes / 104857.6) / 10,
        primitives: scene.primitives.length,
        postRenderListeners: scene.postRender.numberOfListeners,
        preUpdateListeners: scene.preUpdate.numberOfListeners,
      })
      scene.postRender.addEventListener(() => {
        if (!monitor.collect) return
        const t = performance.now()
        const pending = monitor.terrain + monitor.building
        const loading = pending > 0 || !scene.globe.tilesLoaded || !tiles.tilesLoaded
        monitor.frames.push({ t, pending, loading })
        if (t - monitor.samples.at(-1).timeMs >= 1000) monitor.samples.push(monitor.memory())
      })
      return {
        renderer,
        rtx4070: /RTX 4070/i.test(renderer),
        glVersion: gl.getParameter(gl.VERSION),
        canvas: [gl.drawingBufferWidth, gl.drawingBufferHeight],
        pixelRatio: devicePixelRatio,
      }
    })
    console.log(run.context)
    const measure = async (name, duration = 4600) => {
      const m = await page.evaluate(
        async ({ name, duration }) => {
          const b = window.bench
          const start = performance.now()
          b.frames = []
          b.samples = [b.memory()]
          b.collect = true
          await new Promise((r) => setTimeout(r, duration))
          b.collect = false
          const elapsedMs = performance.now() - start
          const frames = b.frames
          b.samples.push(b.memory())
          const deltas = frames
            .slice(1)
            .map((f, i) => ({ dt: f.t - frames[i].t, loading: f.loading || frames[i].loading }))
          const sorted = deltas.map((x) => x.dt).sort((a, b) => a - b)
          const q = (p) => (sorted.length ? +sorted[Math.ceil(sorted.length * p) - 1].toFixed(2) : null)
          const stalls = deltas.filter((i) => i.dt > 50)
          const { city, ride } = window
          return {
            name,
            elapsedMs: Math.round(elapsedMs),
            frames: frames.length,
            fps: +((frames.length * 1000) / elapsedMs).toFixed(2),
            intervalMs: { p50: q(0.5), p95: q(0.95), p99: q(0.99), max: q(1) },
            stallsOver50ms: stalls.length,
            stallsOver100ms: stalls.filter((f) => f.dt > 100).length,
            stallsDuringTileLoading: stalls.filter((f) => f.loading).length,
            framesDuringTileLoading: frames.filter((f) => f.loading).length,
            peakPendingTiles: Math.max(0, ...frames.map((f) => f.pending)),
            memory: b.samples,
            pose: city.read(),
            sky: { day: city.sky.day, rain: city.sky.rain, cloud: city.sky.cloud, wet: city.sky.wet },
            following: ride.active ? { ref: ride.trip.ref, model: ride.trip.model, lens: ride.lens } : null,
          }
        },
        { name, duration },
      )
      run.metrics.push(m)
      console.log(name, m.fps, 'FPS', m.intervalMs, m.stallsDuringTileLoading, 'stalls during loading')
      assert.ok(m.frames >= 2, name + ' did not render')
      await save()
      return m
    }
    await page.waitForTimeout(mobile ? 2500 : 4500)
    await measure('opening', mobile ? 3300 : 4800)
    if (!mobile) {
      await click('[data-mode=street]')
      await page.waitForTimeout(1900)
      await page.keyboard.down('ArrowRight')
      try {
        await measure('street-look', 3800)
      } finally {
        await page.keyboard.up('ArrowRight')
      }
      // Weather is injected into this isolated page only. Keep the same street
      // position and restore the most recent live feed values in finally.
      await page.evaluate(() => {
        const sky = window.city.sky
        const original = sky.set
        const previous = { target: sky.target, day: sky.day }
        let latest
        sky.set = (...args) => {
          latest = args
        }
        const t = Date.now() / 1000
        original.call(
          sky,
          {
            clouds: { data: { at: t, validAt: t, cover: 93 } },
            station: { info: { limit: 1200 }, data: { at: t, rain: 1.35, wind: 20 } },
          },
          t,
          1,
        )
        window.endWeatherFixture = () => {
          sky.set = original
          if (latest) original.apply(sky, latest)
          else Object.assign(sky, previous)
        }
      })
      try {
        await page.waitForTimeout(1850)
        const m = await measure('street-rain-fixture', 4200)
        assert.ok(m.sky.rain > 0.7 && m.sky.cloud > 0.85, 'Weather fixture failed')
      } finally {
        await page.evaluate(() => window.endWeatherFixture())
      }
      await click('[data-mode=explore]')
      await page.waitForTimeout(1750)
    }
    const undo = () => page.evaluate(() => window.bench.memory())
    const cdp = await page.context().newCDPSession(page)
    async function settledMemory() {
      await cdp.send('HeapProfiler.collectGarbage')
      return undo()
    }
    if (!mobile) {
      run.beforeCycles = await undo()
      run.beforeCollected = await settledMemory()
    }
    for (let i = 0; i < (mobile ? 1 : 10); i++) {
      const kind = i % 2 ? 'train' : 'bus'
      await click('button.layerToggle')
      await click(kind === 'bus' ? '[data-route="2"]' : '[data-route="IC5"]')
      assert.equal(await page.evaluate(() => window.ride.active), false, 'Selection engaged follow')
      await click('button.board')
      await page.waitForFunction((isRail) => {
        const r = window.ride
        return (
          r.active &&
          r.trip.rail === isRail &&
          !r.transition &&
          r.units.some((x) => x?.ready) &&
          !window.city.scene.screenSpaceCameraController.enableInputs
        )
      }, kind === 'train')
      if (i < 2) {
        await page.waitForTimeout(650)
        const m = await measure(kind + '-chase', mobile ? 3700 : 5400)
        assert.equal(m.following?.lens, 'chase')
      }
      if (i === 0 && !mobile) {
        for (const lens of ['left', 'right', 'chase']) {
          await click('[data-view=' + lens + ']')
          await page.waitForFunction((v) => window.ride.lens === v && !window.ride.transition, lens)
        }
      }
      await click('[data-view=exit]')
      await page.waitForFunction(
        () =>
          !window.ride.active &&
          window.city.scene.screenSpaceCameraController.enableInputs &&
          document.querySelector('[data-trip=bus]'),
      )
      await page.waitForTimeout(1260)
      if (!mobile) {
        const memory = await undo()
        const afterCollection = i % 2 ? await settledMemory() : undefined
        report.cycles.push({ cycle: i + 1, kind, memory, afterCollection })
        console.log('Completed follow/exit', i + 1, kind, memory.usedHeapMiB, 'MiB heap')
        await save()
      }
    }
    if (!mobile) {
      run.afterCycles = await undo()
      run.afterCollected = await settledMemory()
      const delta = (k) => +(run.afterCycles[k] - run.beforeCycles[k]).toFixed(2)
      run.deltaAcrossCycles = Object.fromEntries(
        ['usedHeapMiB', 'buildingTilesMiB', 'preUpdateListeners', 'postRenderListeners', 'primitives'].map(
          (k) => [k, delta(k)],
        ),
      )
    }
    report.errors.push(...(await page.evaluate(() => window.bench.error)))
  } finally {
    await page.close()
    await save()
  }
}
try {
  await run(false)
  await run(true)
  assert.equal(report.cycles.length, 10)
  assert.deepEqual(report.errors, [])
  console.log('Verified measurements written to', path)
} catch (error) {
  report.failure = String(error).slice(0, 1200)
  throw error
} finally {
  await browser.close()
  await save()
}
