// Runs the real Vite config against a stand-in Hermes that records what
// reaches it. Raw sockets, because fetch() tidies up odd paths before sending.
import { describe, it, expect, beforeAll, afterAll } from 'vitest'
import { mkdtemp, writeFile, mkdir, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import http from 'node:http'
import net from 'node:net'
import { createServer } from 'vite'
import { serveOrt } from '../tools/serve-ort.js'

const listen = (server) => new Promise((r) => server.listen(0, '127.0.0.1', () => r(server.address().port)))
const PAGE = { 'X-Cymface': '1', 'Sec-Fetch-Site': 'same-origin' }

function raw(port, path, headers = {}, method = 'GET') {
  return new Promise((resolve, reject) => {
    const s = net.connect(port, '127.0.0.1')
    let body = ''
    s.on('data', (d) => (body += d))
    s.on('error', reject)
    s.on('close', () => resolve({ status: Number(body.split(' ')[1]), body }))
    const all = { Host: `127.0.0.1:${port}`, Connection: 'close', ...headers }
    s.write(`${method} ${path} HTTP/1.1\r\n${Object.entries(all).map(([k, v]) => `${k}: ${v}\r\n`).join('')}\r\n`)
  })
}

describe('dev server', () => {
  let hermes, vite, port
  const seen = []
  const saved = { ...process.env }

  beforeAll(async () => {
    hermes = http.createServer((req, res) => {
      seen.push({ url: req.url, auth: req.headers.authorization })
      res.end('ok')
    })
    process.env.HERMES_URL = `http://127.0.0.1:${await listen(hermes)}`
    process.env.HERMES_API_KEY = 'test-key'
    vite = await createServer({ mode: 'test', logLevel: 'silent', server: { port: 0, strictPort: false, ws: false, hmr: false }, optimizeDeps: { noDiscovery: true, include: [] } })
    await vite.listen()
    port = vite.httpServer.address().port
  }, 30000)

  afterAll(async () => {
    process.env = saved
    await vite?.close()
    hermes?.close()
  })

  it('forwards the page\'s own requests with the key', async () => {
    seen.length = 0
    expect((await raw(port, '/hermes/v1/models', PAGE)).status).toBe(200)
    expect(seen).toEqual([{ url: '/v1/models', auth: 'Bearer test-key' }])
  })

  it('never forwards anything else, however the path is written', async () => {
    seen.length = 0
    for (const path of ['/hermes/v1/runs', '/hermesx/v1/runs', '/hermesx/../v1/runs', '/hermes\\v1\\runs', '/hermes%2Fv1/runs', '/hermes;/v1/runs', '/hermes/v1/models/../runs', '/hermes/v1/models/x']) {
      expect((await raw(port, path, PAGE)).status, path).toBe(403)
    }
    expect((await raw(port, '/hermes/v1/models')).status).toBe(403) // no header
    expect(seen).toEqual([])
  })

  it('refuses a rebound host name and does not serve the key file', async () => {
    seen.length = 0
    const host = `evil.example:${port}`
    expect((await raw(port, '/hermes/v1/models', { ...PAGE, Host: host, Origin: `http://${host}` })).status).toBe(403)
    expect(seen).toEqual([])
    expect((await raw(port, '/.env.local')).body).not.toContain('HERMES_API_KEY')
  })

  it('refuses to be framed', async () => {
    expect((await raw(port, '/')).body).toMatch(/x-frame-options: deny/i)
  })
})

describe('serveOrt', () => {
  it('serves runtime files and survives directories, bad encoding and missing files', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'ort-'))
    await writeFile(join(dir, 'ort-wasm-x.mjs'), 'export {}')
    await writeFile(join(dir, 'secret.txt'), 'no')
    await mkdir(join(dir, 'ort-wasm-dir.mjs'))
    const handler = serveOrt(dir)
    const server = http.createServer((req, res) => handler(req, res, () => ((res.statusCode = 404), res.end())))
    const port = await listen(server)
    const good = await raw(port, '/ort-wasm-x.mjs?import')
    expect(good.status).toBe(200)
    expect(good.body).toMatch(/text\/javascript/)
    for (const path of ['/', '/%zz', '/ort-wasm-missing.wasm', '/secret.txt', '/../package.json', '/%2e%2e/package.json']) {
      expect((await raw(port, path)).status, path).toBe(404)
    }
    await raw(port, '/ort-wasm-dir.mjs').catch(() => {}) // must not crash
    expect((await raw(port, '/ort-wasm-x.mjs')).status).toBe(200)
    server.close()
    await rm(dir, { recursive: true, force: true })
  })
})
