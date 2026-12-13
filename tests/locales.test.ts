import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import {
  bookmarkLabel,
  chooseLanguage,
  errorLabel,
  languageNames,
  numberText,
  sourceCount,
  type Lang,
} from '../src/i18n.ts'
import { time } from '../src/data.ts'

test('Language priority and Swiss language variants', () => {
  assert.equal(chooseLanguage('de-CH', 'fr', 'en'), 'de')
  assert.equal(chooseLanguage('zz', 'en-US', 'fr'), 'en')
  assert.equal(chooseLanguage(null, undefined, 'it'), 'fr')
  assert.match(numberText(2.5, 'fr', 1), /2,5/)
  assert.equal(sourceCount(1, 'en'), '1 active source')
  assert.equal(sourceCount(2, 'de'), '2 aktive Quellen')
})
test('All locales have landmark, credits and error text', () => {
  const credits = readFileSync('public/credits.html', 'utf8').split('<body>')[1]
  const languages = Object.keys(languageNames) as Lang[]
  for (const lang of languages) {
    assert.equal(time(Date.parse('2026-07-01T00:30Z') / 1000, lang), '02:30')
    assert.ok(errorLabel('unknown-server-error', lang).includes('3D'))
    assert.equal(credits.split('lang="' + lang + '">').length, credits.split('lang="en">').length)
    assert.equal(bookmarkLabel('Ouchy', lang), 'Ouchy')
  }
  assert.equal(new Set(languages.map((lang) => bookmarkLabel('Gare', lang))).size, 3)
})
test('Link-only webcams are absent from UI and credits', () => {
  for (const path of ['src/main.tsx', 'src/overlay.tsx', 'src/panels.tsx', 'public/credits.html']) {
    assert.doesNotMatch(readFileSync(path, 'utf8'), /lausanne-tourisme|webcam|api\/cameras/i)
  }
})
