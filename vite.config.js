import react from '@vitejs/plugin-react'
import { defineConfig, loadEnv } from 'vite'
import { join } from 'node:path'
import { hermesGuard, isLoopback, PREFIX, PROXY_PATTERN } from './tools/hermes-guard.js'
import { serveOrt } from './tools/serve-ort.js'

// The browser calls same-origin `/hermes/...`; this server forwards it to the
// Hermes API server and adds `Authorization: Bearer <HERMES_API_KEY>`.
// HERMES_API_KEY has no VITE_ prefix, so Vite never puts it in the bundle.
// Hermes' API gives full agent access (including terminal), so the guard in
// tools/hermes-guard.js only lets this page's own requests through, and only
// to the chat, models and health endpoints.
const HEADERS = {
  // Cross-origin isolation lets the speech models use multithreaded WASM.
  // Safe here: every asset is served from this origin.
  'Cross-Origin-Opener-Policy': 'same-origin',
  'Cross-Origin-Embedder-Policy': 'require-corp',
  // No other site may frame the page and trick someone into clicking in it.
  'X-Frame-Options': 'DENY',
  'X-Content-Type-Options': 'nosniff',
  'Referrer-Policy': 'no-referrer',
}
// The built app may only talk to its own origin. WASM needs 'wasm-unsafe-eval',
// and ONNX Runtime starts its threads from blob: URLs.
const CSP = [
  "default-src 'self'",
  "script-src 'self' 'wasm-unsafe-eval' blob:",
  "worker-src 'self' blob:",
  "connect-src 'self' blob: data:",
  "style-src 'self' 'unsafe-inline'",
  "img-src 'self' blob: data:",
  "object-src 'none'",
  "base-uri 'none'",
  "form-action 'self'",
  "frame-ancestors 'none'",
].join('; ')

function hermesTarget(raw) {
  let url
  try {
    url = new URL(raw)
  } catch {
    throw new Error(`[cymface] HERMES_URL is not a valid URL: ${raw}`)
  }
  if (!/^https?:$/.test(url.protocol)) throw new Error('[cymface] HERMES_URL must start with http:// or https://')
  const local = url.hostname === 'localhost' || isLoopback(url.hostname.replace(/^\[|\]$/g, ''))
  if (url.protocol === 'http:' && !local) {
    console.warn('[cymface] HERMES_URL is plain http to another machine: the Hermes key and your chat cross the network unencrypted. Use https or an SSH tunnel.')
  }
  return url.origin
}

function port(value, fallback) {
  const n = Number(value || fallback)
  if (!Number.isInteger(n) || n < 1 || n > 65535) throw new Error(`[cymface] Not a valid port: ${value}`)
  return n
}

export default defineConfig(({ mode }) => {
  const env = { ...loadEnv(mode, process.cwd(), ''), ...process.env }
  const target = hermesTarget(env.HERMES_URL || 'http://127.0.0.1:8642')
  const key = env.HERMES_API_KEY || ''
  if (!key && mode !== 'test') {
    console.warn('[cymface] HERMES_API_KEY is not set; Hermes will answer 401. Copy .env.example to .env.local.')
  }

  const proxy = {
    [PROXY_PATTERN]: {
      target,
      changeOrigin: true,
      rewrite: (p) => p.slice(PREFIX.length),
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
        configureServer: (server) => {
          server.middlewares.use(hermesGuard)
          server.middlewares.use('/ort', serveOrt(join(process.cwd(), 'public', 'ort')))
        },
        configurePreviewServer: (server) => void server.middlewares.use(hermesGuard),
      },
    ],
    server: { host: '127.0.0.1', port: port(env.CYMFACE_PORT, 5173), strictPort: true, proxy, headers: HEADERS },
    preview: {
      host: '127.0.0.1',
      port: port(env.CYMFACE_PREVIEW_PORT, 4173),
      strictPort: true,
      proxy,
      headers: { ...HEADERS, 'Content-Security-Policy': CSP },
    },
    worker: { format: 'es' },
    optimizeDeps: { exclude: ['onnxruntime-web'] },
    build: { chunkSizeWarningLimit: 1500 }, // three.js; served locally, size is not a concern
    test: { environment: 'node' },
  }
})
