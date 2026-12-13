// Record uninterrupted browser output in real time. Keep frame timestamps from Chrome.
import { chromium } from 'playwright'
import { mkdirSync, writeFileSync } from 'node:fs'
import { spawnSync } from 'node:child_process'
import { strict as assert } from 'node:assert'
const browser = await chromium.launch({
  channel: process.env.BROWSER_CHANNEL || 'chrome',
  args: ['--enable-gpu', '--disable-background-timer-throttling', '--disable-renderer-backgrounding'],
})
const path = 'docs/v3'
mkdirSync(path, { recursive: true })
const page = await browser.newPage({ viewport: { width: 1440, height: 900 }, locale: 'en-GB' })
const errors = []
page.on('pageerror', (e) => {
  errors.push(String(e))
  console.error(e.message)
})
page.on('console', (m) => {
  if (m.type() === 'error' && !m.text().startsWith('Failed to load resource'))
    console.warn(m.text().slice(0, 250))
})
const sleep = (n) => page.waitForTimeout(n)
const click = (selector) => page.locator(selector).first().click({ timeout: 7000 })
const snap = async (name, ms = 0) => {
  await sleep(ms)
  await page.screenshot({ path: path + '/' + name + '.jpg', quality: 94 })
  console.log(
    name,
    await page.evaluate(() => [
      document.querySelector('.call')?.textContent,
      window.ride?.position,
      window.ride?.speed,
      window.city?.read().slice(3),
    ]),
  )
}
const url = process.env.BASE_URL || 'http://127.0.0.1:8090/'
const start = async () => {
  await page.goto(url + '?lang=en&light=day', { waitUntil: 'domcontentloaded' })
  await page.locator('[data-trip=bus]').waitFor({ timeout: 30000 })
  await sleep(9600)
}
async function record(type) {
  await start()
  if (type === 'bus') await snap('opening')
  const dir = '.scratch/' + type + '-frames'
  mkdirSync(dir, { recursive: true })
  const cdp = await page.context().newCDPSession(page)
  const times = []
  cdp.on('Page.screencastFrame', ({ data, metadata, sessionId }) => {
    cdp.send('Page.screencastFrameAck', { sessionId }).catch(() => {})
    if (times.length && metadata.timestamp <= times.at(-1)) return
    writeFileSync(dir + '/' + times.length + '.jpg', Buffer.from(data, 'base64'))
    times.push(metadata.timestamp)
  })
  await cdp.send('Page.startScreencast', {
    format: 'jpeg',
    quality: 89,
    maxWidth: 1440,
    maxHeight: 900,
    everyNthFrame: 2,
  })
  await sleep(1200)
  await click('button.layerToggle')
  await click(type === 'bus' ? '[data-route="2"]' : '[data-route="IC5"]')
  await sleep(1500)
  await click('.board')
  const begin = Date.now()
  const until = async (t) => sleep(Math.max(1, begin + t * 1000 - Date.now()))
  const view = async (key, t) => {
    await until(t)
    await click('[data-view=' + key + ']')
  }
  await until(5)
  await snap(type + '-chase')
  if (type === 'bus') {
    await view('right', 6)
    await snap('right', 1790)
    await view('chase', 10)
    await until(16)
    await snap('stop-approach')
    await view('left', 23)
    await snap('left', 1910)
    await view('chase', 28)
    await until(38)
    await snap('quay')
    await until(46)
    await snap('bend')
    await until(53)
  } else {
    await until(12)
    await snap('station')
    await view('left', 15)
    await snap('rail-window', 2100)
    await view('chase', 19)
    await until(28)
    await snap('train-curve')
    await view('right', 32)
    await snap('rail-right', 1850)
    await view('chase', 36)
    await until(50)
    await snap('train-bend')
    await until(54)
  }
  await click('[data-view=exit]')
  await sleep(2200)
  await cdp.send('Page.stopScreencast')
  await cdp.detach()
  const timeline = times
    .map(
      (t, i) =>
        "file '" +
        i +
        ".jpg'\noption framerate 1000\nduration " +
        ((times[i + 1] ?? t + 0.04) - t).toFixed(6),
    )
    .join('\n')
  writeFileSync(dir + '/frames.txt', timeline + '\n')
  console.log(type, times.length, 'interval', times.at(-1) - times[0])
  const file = (process.env.RECORDINGS || '.scratch') + '/Lausanne-' + type + '.mp4'
  const res = spawnSync(
    'ffmpeg',
    [
      '-hide_banner',
      '-loglevel',
      'error',
      '-y',
      '-f',
      'concat',
      '-safe',
      '0',
      '-i',
      dir + '/frames.txt',
      '-vf',
      'fps=30',
      '-c:v',
      'h264_nvenc',
      '-preset',
      'p5',
      '-cq',
      '18',
      '-pix_fmt',
      'yuv420p',
      '-movflags',
      '+faststart',
      file,
    ],
    { stdio: 'inherit' },
  )
  assert.equal(res.status, 0)
}
try {
  for (const type of process.argv.slice(2)) {
    if (type === 'photos') {
      await start()
      await snap('opening')
      await click('[data-mode=street]')
      await snap('street', 3800)
      await page.mouse.move(550, 422)
      await page.mouse.down()
      await page.mouse.move(880, 460, { steps: 40 })
      await page.mouse.up()
      await snap('street-side', 1600)
      await page.keyboard.press('Escape')
      await click('[data-mode=map]')
      await snap('ouchy', 8200)
      await click('[aria-label^=Lighting]')
      await snap('night', 4400)
      await page.goto(url + '?lang=de')
      await snap('automatic', 10500)
    } else await record(type)
  }
  assert.deepEqual(errors, [])
} finally {
  await browser.close()
}
