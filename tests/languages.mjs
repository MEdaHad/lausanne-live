import { chromium } from 'playwright'
import assert from 'node:assert/strict'
import { mkdir, writeFile } from 'node:fs/promises'
import { dictionaries } from '../src/kit/labels.mjs'

const base = process.env.BASE_URL || 'http://127.0.0.1:8090'
const groups = ['transport', 'lake', 'weather', 'bikes', 'traffic', 'forest']
const labels = {
  fr: ['Transports', 'Lac', 'Météo', 'Vélos', 'Trafic', 'Arbres'],
  en: ['Transport', 'Lake', 'Weather', 'Bikes', 'Traffic', 'Trees'],
  de: ['ÖV', 'See', 'Wetter', 'Velos', 'Verkehr', 'Bäume'],
}
const browser = await chromium.launch({
  channel: process.env.BROWSER_CHANNEL || 'chrome',
  headless: true,
  args: ['--enable-gpu'],
})
await mkdir('docs/locales', { recursive: true })
const results = []
try {
  for (const viewport of [
    { width: 1440, height: 900 },
    { width: 390, height: 844 },
  ]) {
    const mobile = viewport.width < 800
    const page = await browser.newPage({ viewport, locale: 'de-CH', isMobile: mobile, hasTouch: mobile })
    const errors = [],
      requests = []
    page.setDefaultTimeout(6000)
    page.on('pageerror', (error) => errors.push(error.message))
    page.on('request', (request) => {
      if (/lausanne-tourisme|roundshot|webcam\.(?:com|ch)/.test(request.url())) requests.push(request.url())
    })
    await page.routeWebSocket('**/*', () => {})
    await page.goto(base, { waitUntil: 'domcontentloaded' })
    const click = (selector) => page.locator(selector).first().click()
    const shot = (suffix) =>
      page.screenshot({ path: 'docs/locales/' + viewport.width + '-' + suffix + '.jpg', quality: 85 })
    try {
      assert.equal(await page.locator('select.lang').inputValue(), 'de')
      for (const lang of ['fr', 'en', 'de']) {
        const words = dictionaries[lang]
        await page.locator('select.lang').selectOption(lang)
        await page.locator('html[lang=' + lang + ']').waitFor({ state: 'attached' })
        assert.equal(new URL(page.url()).searchParams.get('lang'), lang)
        assert.equal(await page.evaluate(() => localStorage.getItem('lausanne-live-language')), lang)
        assert.equal(await page.locator('.search input').getAttribute('placeholder'), words.search)
        assert.equal(await page.locator('.layerToggle').innerText(), words.layers)
        for (const mode of ['street', 'map', 'explore']) {
          assert.equal(await page.locator('[data-mode=' + mode + ']').innerText(), words[mode])
        }
        if (await page.locator('[data-trip=bus]').count()) {
          assert.equal(await page.locator('[data-trip=bus]').innerText(), words.rideBus)
          assert.equal(await page.locator('[data-trip=train]').innerText(), words.rideTrain)
        }
        await click('.layerToggle')
        assert.deepEqual(await page.locator('[data-group]').allInnerTexts(), labels[lang])
        for (const [idx, group] of groups.entries()) {
          await click('[data-group=' + group + ']')
          assert.equal(await page.locator('.panel-head h2').innerText(), labels[lang][idx])
          assert.equal(await page.locator('.panel-head button').getAttribute('aria-label'), words.close)
          if (group === 'weather') {
            assert.equal(await page.locator('[data-layer=clouds]').count(), 0)
            assert.equal(await page.locator('[data-layer=radar]').count(), 1)
            await shot(lang + '-weather')
          }
          await click('.panel-head button')
        }
        await click('.layerToggle[aria-expanded=true]')
        await click('.live')
        assert.doesNotMatch(await page.locator('aside.panel').innerText(), /webcam/i)
        await click('.panel-head button')
        const link = await page.locator('.credits').getAttribute('href')
        assert.equal(link, '/credits.html?lang=' + lang)
        const credits = await browser.newPage({ viewport, isMobile: mobile, hasTouch: mobile })
        await credits.goto(base + link)
        assert.equal(await credits.locator('html').getAttribute('lang'), lang)
        assert.equal(await credits.locator('nav [aria-current]').getAttribute('hreflang'), lang)
        assert.doesNotMatch(await credits.locator('body').innerText(), /webcam/i)
        assert.equal(await credits.locator('main [lang]:not([lang=' + lang + ']):visible').count(), 0)
        await credits.close()
        await shot(lang + '-map')
        console.log(viewport.width, lang, groups.join(', '), 'sources, credits')
        results.push({ viewport, lang, panels: [...groups, 'sources'], credits: true })
        await click('[data-mode=explore]')
      }
      assert.deepEqual(requests, [])
      assert.deepEqual(errors, [])
    } catch (error) {
      await shot('error')
      throw error
    } finally {
      await page.close()
    }
  }
  await writeFile('docs/locales/checks.json', JSON.stringify(results, null, 2) + '\n')
} finally {
  await browser.close()
}
