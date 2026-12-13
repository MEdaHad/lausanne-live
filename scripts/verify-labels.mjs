import { labels } from '../src/kit/labels.mjs'
import { readFileSync } from 'node:fs'
for (const [key, values] of Object.entries(labels)) {
  if (values.length !== 3 || !values.every((s) => s?.trim())) throw new Error('Missing translation ' + key)
}
const app = readFileSync('src/main.tsx', 'utf8')
for (const [, key] of app.matchAll(/\blex\.(\w+)/g))
  if (!(key in labels)) throw new Error('Unknown key ' + key)
for (const key of [
  'left',
  'right',
  'chase',
  'estimated',
  'measured',
  'scheduled',
  'simulation',
  'explore',
  'map',
  'street',
])
  if (!labels[key]) throw new Error('Unknown label ' + key)
