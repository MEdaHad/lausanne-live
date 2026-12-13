import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'
import { cpSync, mkdirSync } from 'node:fs'

// Ship the upstream worker bundle unchanged, locally, without an Ion token.
mkdirSync('public/cesium', { recursive: true })
for (const item of ['Cesium.js', 'Workers', 'Assets', 'ThirdParty', 'Widgets']) {
  cpSync('node_modules/cesium/Build/Cesium/' + item, 'public/cesium/' + item, {
    recursive: true,
    force: true,
  })
}
export default defineConfig({
  plugins: [react()],
  server: { proxy: { '/api': 'http://127.0.0.1:8000' } },
})
