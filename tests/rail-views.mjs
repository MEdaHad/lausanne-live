// Isolated visual fixtures. Only local Cesium assets, no network or live data.
import { chromium } from 'playwright'
import { readFile, writeFile, mkdir } from 'node:fs/promises'
import { stripTypeScriptTypes } from 'node:module'
import { strict as assert } from 'node:assert'
const folder = 'docs/fleet'
await mkdir(folder, { recursive: true })
const browser = await chromium.launch({
  channel: process.env.BROWSER_CHANNEL || 'chrome',
  args: ['--enable-gpu'],
})
try {
  const page = await browser.newPage({ viewport: { width: 1230, height: 650 }, deviceScaleFactor: 1 })
  const errors = []
  page.on('console', (m) => {
    if (m.type() !== 'warning') console.log(m.text().slice(0, 400))
  })
  page.on('pageerror', (e) => {
    console.error(e.message)
    errors.push(e.message)
  })
  await page.route('**/*', async (r) => {
    const { hostname, pathname } = new URL(r.request().url())
    if (hostname !== 'models.invalid') return r.abort()
    if (pathname === '/')
      return r.fulfill({
        contentType: 'text/html',
        body: '<!doctype html><style>body{margin:0}#map,.cesium-widget,canvas{width:1230px;height:650px}</style><div id="map"></div><script src="/cesium/Cesium.js"></script>',
      })
    if (['/rail.ts', '/bus.ts'].includes(pathname))
      return r.fulfill({
        contentType: 'text/javascript',
        body: stripTypeScriptTypes(await readFile('src' + pathname, 'utf8')),
      })
    if (!/^\/(fleet|cesium)\//.test(pathname)) return r.fulfill({ status: 204, body: '' })
    return r.fulfill({ path: 'public' + pathname })
  })
  await page.goto('http://models.invalid/')
  const keys = await page.evaluate(async () => {
    const C = Cesium,
      { rail, trainModel } = await import('/rail.ts'),
      { coach, buses } = await import('/bus.ts')
    const w = new C.CesiumWidget('map', {
      globe: false,
      skyBox: false,
      skyAtmosphere: false,
      baseLayer: false,
      useDefaultRenderLoop: false,
      contextOptions: { webgl: { preserveDrawingBuffer: true, alpha: false } },
      msaaSamples: 4,
    })
    const { scene, camera } = w,
      V = C.Cartesian3,
      M = C.Matrix4
    const frame = C.Transforms.eastNorthUpToFixedFrame(V.fromDegrees(6.63, 46.52, 470))
    const pos = (x, y, z) => M.multiplyByPoint(frame, new V(x, y, z), new V())
    const dir = (x, y, z) => V.normalize(M.multiplyByPointAsVector(frame, new V(x, y, z), new V()), new V())
    const services = {
      man: ['24', 'Bourdonnette'],
      h19: ['2', 'Pêcheurs'],
      h25: ['9', 'Prilly-Centre'],
      m1: ['m1', 'Renens-Gare'],
      m2: ['m2', 'Ouchy-Olympique'],
      flirt: ['R1', 'Grandson'],
      duplex: ['RE33', 'Annemasse'],
      icn: ['IC5', 'Lausanne'],
      leb: ['R20', 'Bercher'],
    }
    w.resize()
    console.log(scene.canvas.width, scene.canvas.height)
    w.clock.currentTime = C.JulianDate.fromIso8601('2026-05-06T12:00:00Z')
    const cars = []
    window.sheet = async (key) => {
      const train = !!rail[key],
        { lengths, name } = (train ? rail : buses)[key]
      const gap = train ? 0 : 0.5,
        l = lengths.reduce((a, b) => a + b) + gap * (lengths.length - 1)
      let y = l / 2
      for (let i = 0; i < lengths.length; i++) {
        const p = [key, i, ...services[key], 'model']
        const obj = train ? await trainModel(...p) : coach(...p)
        const tx = M.fromRotationTranslation(
          C.Matrix3.fromRotationZ(train && i === lengths.length - 1 ? Math.PI : 0),
          new V(0, y - lengths[i] / 2, 0),
        )
        obj.modelMatrix = M.multiplyTransformation(frame, tx, new M())
        y -= lengths[i] + gap
        cars.push(scene.primitives.add(obj))
      }
      const thumb = document.createElement('canvas')
      const sx = 618,
        sy = 328
      thumb.width = 3 * sx + 24
      thumb.height = sy * 3 + 130
      const pen = thumb.getContext('2d')
      pen.fillStyle = '#131d28'
      pen.fillRect(0, 0, thumb.width, thumb.height)
      pen.font = 'bold 28px sans-serif'
      pen.fillStyle = '#fff'
      pen.fillText(name, 23, 40)
      pen.font = '18px sans-serif'
      pen.fillStyle = '#bed1e4'
      pen.fillText('LAUSANNE LIVE    /    MODEL STUDY    /    FIXTURE', 1390, 38)
      for (let row = 0; row < 3; row++) {
        const darkness = [0, 0.31, 1][row]
        scene.backgroundColor = C.Color.fromCssColorString(['#dce4eb', '#a7b3c0', '#182739'][row])
        for (const car of cars) if (!train) car.appearance.material.uniforms.darkness = darkness
        for (let col = 0; col < 3; col++) {
          const sg = col === 0 ? 1 : -1,
            height = key === 'duplex' ? 2.55 : key[0] === 'h' ? 2.63 : 2.1
          const offset = col === 1 ? (train ? (l - lengths[0]) / 2 : 0) : sg * (l / 2 - 1.91)
          const dest =
            col === 1
              ? pos((train ? lengths[0] : l) * 1.08, offset, 5.2)
              : pos(
                  col === 0 ? 3.3 : 5.1,
                  offset +
                    sg * (key === 'duplex' || key === 'icn' ? 13 : key[0] === 'h' && col === 2 ? 15 : 11),
                  3.4,
                )
          const direction = V.normalize(V.subtract(pos(0, offset, height), dest, new V()), new V())
          const right = V.normalize(V.cross(direction, dir(0, 0, 1), new V()), new V())
          camera.setView({
            destination: dest,
            orientation: { direction, up: V.cross(right, direction, new V()) },
          })
          scene.light = new C.DirectionalLight({
            direction: dir(col === 2 ? 0.5 : -0.68, -sg, -0.8),
            intensity: [3.1, 1.68, 0.37][row],
            color: C.Color.fromCssColorString(['#fffaf5', '#f2f7ff', '#c0dcff'][row]),
          })
          for (let it = 0; it < 180; it++) {
            w.render()
            if (it >= 4 && cars.every((c) => c.ready)) break
            await new Promise((resolve) => setTimeout(resolve, 12))
          }
          if (!cars.every((c) => c.ready)) throw Error('Model failed to load: ' + key)
          const x = 10 + sx * col,
            y = 75 + row * (sy + 14)
          pen.drawImage(scene.canvas, x, y, sx - 5, sy - 6)
          pen.fillStyle = '#0d152adc'
          pen.fillRect(x + 12, y + 12, 244, 30)
          pen.fillStyle = '#ffffff'
          pen.font = 'bold 14px sans-serif'
          pen.fillText(
            ['DAYLIGHT', 'OVERCAST', 'NIGHT'][row] +
              '    /    ' +
              ['LEAD END', train ? 'CAB PROFILE' : 'SIDE PROFILE', 'TRAILING END'][col],
            x + 22,
            y + 32,
          )
        }
      }
      for (const obj of cars) {
        if (train) obj.customShader?.destroy()
        scene.primitives.remove(obj)
      }
      cars.length = 0
      return thumb.toDataURL('image/jpeg', 0.95)
    }
    return Object.keys({ ...rail, ...buses })
  })
  for (const name of keys) {
    if (process.argv.length > 2 && !process.argv.slice(2).includes(name)) continue
    const image = await page.evaluate((name) => window.sheet(name), name)
    await writeFile(folder + '/' + name + '.jpg', Buffer.from(image.split(',')[1], 'base64'))
    console.log('Rendered', name)
  }
  assert.deepEqual(errors, [])
} finally {
  await browser.close()
}
