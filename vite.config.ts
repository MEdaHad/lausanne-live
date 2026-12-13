import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'
import { cpSync, mkdirSync, readFileSync } from 'node:fs'

// Ship the upstream worker bundle unchanged, locally, without an Ion token.
mkdirSync('public/cesium', { recursive: true })
for (const item of ['Cesium.js', 'Workers', 'Assets', 'ThirdParty', 'Widgets']) {
  cpSync('node_modules/cesium/Build/Cesium/' + item, 'public/cesium/' + item, {
    recursive: true,
    force: true,
  })
}
export default defineConfig({
  plugins: [
    react(),
    {
      name: 'regional-route-geometry',
      apply: (_, env) => env.mode === 'hosted',
      generateBundle() {
        this.emitFile({
          type: 'asset',
          fileName: 'routes.json',
          source: readFileSync('server/transport_routes.json'),
        })
      },
    },
  ],
  server: { proxy: { '/api': 'http://127.0.0.1:8000' } },
})
