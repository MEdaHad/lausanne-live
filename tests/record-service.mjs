// Capture an uninterrupted current service with server time, with daylight rendering.
import { chromium } from 'playwright'
import { mkdirSync, writeFileSync } from 'node:fs'
import { spawnSync } from 'node:child_process'
import { strict as assert } from 'node:assert'
const browser = await chromium.launch({
  channel: process.env.BROWSER_CHANNEL || 'chrome',
  args: ['--enable-gpu', '--disable-background-timer-throttling', '--disable-renderer-backgrounding'],
})
const path = 'docs/services'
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
  const runs = await (await page.request.get(url + 'api/departures')).json()
  const choices = runs.items.filter((r) => r.point && r.ref === '2' && r.arrival - runs.now > 75)
  const trips = await Promise.all(
    choices.map(async (r) =>
      (await page.request.get(url + 'api/journey?id=' + encodeURIComponent(r.id))).json(),
    ),
  )
  const score = (j) => {
    const i = j.calls.findIndex((c) => c.departure > runs.now)
    if (i <= 0 || !j.calls[i - 1].leg) return -1000
    const next = j.calls[i].arrival - runs.now
    return (
      (j.status === 'estimated' ? 4 : 0) +
      (j.delay > 0 ? 3 : 0) +
      (j.calls[i].leg ? 3 : 0) +
      (next > 10 && next < 33 ? 5 : 0) +
      (j.point[1] < 46.52 ? 2 : 0)
    )
  }
  const j = trips.sort((a, b) => score(b) - score(a))[0]
  assert(j, 'No current line 2 departure')
  console.log('recording', j.id, j.direction, j.status, j.next, j.delay)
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
    everyNthFrame: 1,
  })
  await sleep(1200)

  await click('[data-trip=bus]')
  await page.locator('.dep-search input').fill('2')
  await sleep(1600)
  await click('[data-run="' + j.id + '"]')
  await sleep(2600)
  await click('[data-follow]')
  const trace = []
  let last = ''
  for (let i = 0; i < 41; i++) {
    await sleep(1000)
    const state = await page
      .locator('[data-service]')
      .evaluate((n) => ({ ...n.dataset, text: n.textContent }))
    assert.equal(state.service, j.id)
    if (state.phase !== last) {
      console.log(i, state.text)
      last = state.phase
    }
    trace.push({ at: Date.now(), ...state })
    if (state.surface === 'true') {
      if (i === 8) await click('[data-view=left]')
      if (i === 12) await click('[data-view=right]')
      if (i === 16) await click('[data-view=chase]')
    }
  }
  writeFileSync(
    path + '/recording.json',
    JSON.stringify(
      { type: 'Current departure, daytime lighting override, no clock override', trace, errors },
      null,
      2,
    ),
  )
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
  await record('service')
  assert.deepEqual(errors, [])
} finally {
  await browser.close()
}
