// Dev-server middleware, mounted on `/ort`.
//
// The speech worker loads ONNX Runtime's .mjs/.wasm from /ort at runtime. The
// dev server refuses to let code import files from public/, so serve them as
// plain static files ahead of Vite's transforms (build/preview already do).
//
// Only ONNX Runtime's own file names are served. Everything else, directories
// and malformed URLs included, falls through to Vite.

import { createReadStream } from 'node:fs'
import { join } from 'node:path'

const ORT_FILE = /^\/(ort-wasm[\w.-]*\.(?:wasm|mjs))$/

export function serveOrt(dir) {
  return (req, res, next) => {
    const name = (req.url || '').split('?')[0].match(ORT_FILE)?.[1]
    if (!name) return next()
    const stream = createReadStream(join(dir, name))
    // Without this handler a missing or unreadable file would crash the server.
    stream.on('error', () => (res.headersSent ? res.destroy() : next()))
    stream.on('open', () => {
      res.setHeader('Content-Type', name.endsWith('.wasm') ? 'application/wasm' : 'text/javascript')
      res.setHeader('Cross-Origin-Embedder-Policy', 'require-corp')
      res.setHeader('Cross-Origin-Resource-Policy', 'same-origin')
      stream.pipe(res)
    })
  }
}
