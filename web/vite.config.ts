import react from '@vitejs/plugin-react'
import { defineConfig } from 'vite'

// https://vite.dev/config/
export default defineConfig({
  plugins: [react()],
  // Absolute URLs: the router serves pages at nested paths such as
  // /workshops/<id>/<page>, where relative asset URLs would resolve under that
  // path. To host under a sub-path, build with --base /that-path/.
  base: '/',
  worker: { format: 'es' },
  // Cross-origin isolation for the dev and preview servers, as on the live site: the full
  // emulator build needs shared memory.
  server: {
    headers: {
      'Cross-Origin-Opener-Policy': 'same-origin',
      'Cross-Origin-Embedder-Policy': 'require-corp',
    },
  },
  preview: {
    headers: {
      'Cross-Origin-Opener-Policy': 'same-origin',
      'Cross-Origin-Embedder-Policy': 'require-corp',
    },
  },
  build: {
    // The AWS SDK clients make the playground chunk larger than Vite's default warning.
    chunkSizeWarningLimit: 800,
  },
})
