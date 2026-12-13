// Isolated browser fixture. Every URL is intercepted before network I/O.
import assert from 'node:assert/strict'
import path from 'node:path'
import { build } from 'vite'
import { chromium } from 'playwright'

const fixture = path.resolve('tests/virtual-camera-fixture.tsx').replaceAll('\\', '/')
const result = await build({
  configFile: false,
  publicDir: false,
  logLevel: 'error',
  define: { 'process.env.NODE_ENV': JSON.stringify('production') },
  esbuild: { jsx: 'automatic' },
  plugins: [
    {
      name: 'camera-test-only',
      resolveId(id) {
        if (id === fixture) return id
      },
      load(id) {
        if (id !== fixture) return
        return `
        import {createRoot} from 'react-dom/client'
        import {WebcamCard} from '../src/webcam'
        const root=createRoot(document.querySelector('#card'))
        const close=()=>root.render(null)
        window.show=(camera,english=true)=>root.render(
          <WebcamCard camera={camera} english={english} close={close}/>
        )
        window.record=close
        window.addEventListener('camerahide',e=>window.hiddenId=e.detail)
      `
      },
    },
  ],
  build: { write: false, rollupOptions: { input: fixture, output: { inlineDynamicImports: true } } },
})
const js = result.output.find((item) => item.type === 'chunk').code
const css = result.output.find((item) => item.fileName.endsWith('.css')).source
const browser = await chromium.launch({ channel: process.env.BROWSER_CHANNEL || 'chrome', headless: true })
const palud = {
  name: 'Place de la Palud',
  id: 'palud',
  lon: 6.6328,
  lat: 46.52214,
  fr: 'https://www.lausanne-tourisme.ch/fr/webcams/',
  en: 'https://www.lausanne-tourisme.ch/en/webcams/',
  provider: 'Lausanne Tourisme',
  mode: 'link',
  timing: 'unknown',
}
const bridge = { ...palud, id: 'bessieres', name: 'Pont Bessières', lon: 6.63693, lat: 46.52106 }
const fixtureURL = 'https://fixture.invalid/approved'
try {
  for (const viewport of [
    { width: 1320, height: 800 },
    { width: 390, height: 844 },
  ]) {
    const page = await browser.newPage({ viewport })
    page.setDefaultTimeout(5000)
    const requested = []
    const errors = []
    page.on('pageerror', (error) => errors.push(error.message))
    await page.route('**/*', (route) => {
      const url = new URL(route.request().url())
      if (url.host === 'unit.invalid') {
        if (url.pathname === '/app.js') return route.fulfill({ contentType: 'text/javascript', body: js })
        return route.fulfill({
          contentType: 'text/html',
          headers: url.pathname === '/block' ? { 'Content-Security-Policy': "frame-src 'none'" } : {},
          body: `
          <!doctype html><html lang="en"><head><meta charset="utf-8">
          <style>body{margin:0;font:14px sans-serif}#map{position:fixed;inset:0}#card{position:relative;width:322px;background:white}${css}</style>
          </head><body><div id="map"></div><div id="card"></div><script type="module" src="/app.js"></script></body></html>`,
        })
      }
      requested.push(url.href)
      if (url.href === fixtureURL)
        return route.fulfill({ contentType: 'text/html', body: '<p>Inert test player</p>' })
      return route.abort()
    })
    const show = (camera, english = true) =>
      page.evaluate(([item, en]) => window.show(item, en), [camera, english])
    const button = (name) => page.getByRole('button', { name, exact: true })
    const noPlayer = async () => {
      await page.locator('iframe').waitFor({ state: 'detached' })
      assert.equal(await page.locator('body.webcam-compare').count(), 0)
    }
    await page.goto('https://unit.invalid/')
    for (const item of [palud, bridge]) {
      for (const english of [true, false]) {
        await show(item, english)
        await page.locator('.ll-cam').waitFor({ state: 'detached' })
        assert.equal(await page.getByRole('link').count(), 0)
        await noPlayer()
      }
    }
    const approved = {
      ...palud,
      mode: 'embedded',
      timing: 'live',
      expires: Date.now() / 1000 + 120,
      player: fixtureURL,
    }
    await show({ ...approved, timing: 'still', capture: Date.now() / 1000 - 500, maxAge: 60 })
    await page.getByText('Stale image', { exact: false }).waitFor()
    await show({ ...approved, expires: Date.now() / 1000 - 1 })
    await page.getByText('Unavailable', { exact: true }).waitFor()
    await page.getByText('Update timing unknown').waitFor()
    await noPlayer()
    await show(approved)
    await button('Compare').click()
    await page.getByText('fixture.invalid').waitFor()
    assert.deepEqual(requested, [])
    await button('Load player').click()
    await page.frameLocator('iframe').getByText('Inert test player').waitFor()
    assert.deepEqual(requested, [fixtureURL])
    const rect = await page.locator('#map').boundingBox()
    assert.equal(rect.width, viewport.width > 760 ? viewport.width / 2 : viewport.width)
    assert.equal(rect.height, viewport.width > 760 ? viewport.height : viewport.height / 2)
    await button('Close player').click()
    await noPlayer()
    await button('Webcam').click()
    await button('Load player').click()
    await page.locator('iframe').waitFor()
    await show(bridge)
    await page.locator('.ll-cam').waitFor({ state: 'detached' })
    await noPlayer()
    await show(approved)
    await button('Compare').click()
    await button('Load player').click()
    await page.locator('iframe').waitFor()
    await page.evaluate(() => window.record())
    await noPlayer()
    await show({ ...approved, expires: Date.now() / 1000 + 1.5 })
    await button('Webcam').click()
    await button('Load player').click()
    await page.locator('iframe').waitFor()
    await page.getByText('Unavailable', { exact: true }).waitFor()
    await page.getByText('Update timing unknown').waitFor()
    await noPlayer()
    await page.goto('https://unit.invalid/block')
    await show(approved)
    await button('Webcam').click()
    await button('Load player').click()
    await page.getByText('Player unavailable.', { exact: false }).waitFor()
    await noPlayer()
    await button('Report an issue').click()
    await button('Hide this pin').click()
    assert.equal(await page.evaluate(() => window.hiddenId), 'palud')
    assert.deepEqual(errors, [])
    assert.ok(requested.every((url) => url === fixtureURL))
    console.log('Webcam fixture passed', viewport)
    await page.close()
  }
} finally {
  await browser.close()
}
