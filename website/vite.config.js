import { resolve } from 'node:path'
import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'

function privacyRoute() {
  const rewrite = (req, _res, next) => {
    if (req.url === '/privacy' || req.url === '/privacy/') req.url = '/privacy.html'
    next()
  }
  return {
    name: 'privacy-route',
    configureServer(server) {
      server.middlewares.use(rewrite)
    },
    configurePreviewServer(server) {
      server.middlewares.use(rewrite)
    }
  }
}

export default defineConfig({
  plugins: [react(), privacyRoute()],
  build: {
    rollupOptions: {
      input: {
        main: resolve(__dirname, 'index.html'),
        privacy: resolve(__dirname, 'privacy.html')
      }
    }
  }
})
