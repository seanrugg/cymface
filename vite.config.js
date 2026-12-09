import react from '@vitejs/plugin-react'
import { defineConfig, loadEnv } from 'vite'
import { hermesGuard } from './tools/hermes-guard.js'

// The browser calls same-origin `/hermes/...`; this server forwards it to the
// Hermes API server and adds `Authorization: Bearer <HERMES_API_KEY>`.
// HERMES_API_KEY has no VITE_ prefix, so Vite never puts it in the bundle.
// Hermes' API gives full agent access (including terminal), so the guard in
// tools/hermes-guard.js only lets this page's own requests through, and only
// to the chat, models and health endpoints.
const ISOLATION = {
  'Cross-Origin-Opener-Policy': 'same-origin',
  'Cross-Origin-Embedder-Policy': 'require-corp',
}

export default defineConfig(({ mode }) => {
  const env = { ...loadEnv(mode, process.cwd(), ''), ...process.env }
  const target = env.HERMES_URL || 'http://127.0.0.1:8642'
  const key = env.HERMES_API_KEY || ''
  if (!key && mode !== 'test') {
    console.warn('[cymface] HERMES_API_KEY is not set; Hermes will answer 401. Copy .env.example to .env.local.')
  }

  const proxy = {
    '/hermes': {
      target,
      changeOrigin: true,
      rewrite: (p) => p.replace(/^\/hermes/, ''),
      headers: key ? { Authorization: `Bearer ${key}` } : {},
      configure: (p) => {
        p.on('proxyReq', (req) => {
          // Strip browser-identifying headers so Hermes sees a server-to-server call.
          req.removeHeader('origin')
          req.removeHeader('referer')
          req.removeHeader('cookie')
        })
      },
    },
  }

  return {
    plugins: [
      react(),
      {
        name: 'cymface-hermes-guard',
        configureServer: (server) => void server.middlewares.use('/hermes', hermesGuard),
        configurePreviewServer: (server) => void server.middlewares.use('/hermes', hermesGuard),
      },
    ],
    // Cross-origin isolation lets the speech models use multithreaded WASM.
    // Safe here: every asset is served from this origin.
    server: { host: '127.0.0.1', port: 5173, strictPort: true, proxy, headers: ISOLATION },
    preview: { host: '127.0.0.1', port: 4173, strictPort: true, proxy, headers: ISOLATION },
    worker: { format: 'es' },
    optimizeDeps: { exclude: ['onnxruntime-web'] },
    build: { chunkSizeWarningLimit: 1500 }, // three.js; served locally, size is not a concern
    test: { environment: 'node' },
  }
})
