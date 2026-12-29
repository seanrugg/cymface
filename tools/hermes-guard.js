// Connect-style middleware that runs ahead of Vite's proxy.
//
// Why: the proxy attaches the Hermes key, so anything that can reach it gets
// Hermes' full toolset. Without a guard, any website open in the same browser
// could POST to http://127.0.0.1:5173/hermes/... (a "simple" cross-site
// request needs no CORS preflight) and run agent turns with your key.
//
// Rules, for every URL that starts with /hermes:
//  1. The connection must come from this machine, even if the server was
//     started with `--host` (which would otherwise hand the agent to the LAN).
//  2. Only the endpoints the face needs are reachable. Runs, approvals, jobs,
//     sessions, skills, etc. stay closed.
//  3. Browser requests must be same-origin (Sec-Fetch-Site) or carry an Origin
//     equal to this server's host.
//  4. Every request must carry `X-Cymface: 1`. A custom header forces a CORS
//     preflight that the proxy never approves, so other sites can't send it.
//
// Install it at the root (`server.middlewares.use(hermesGuard)`), not mounted
// on '/hermes': a mount matches whole path segments while Vite's proxy matches
// prefixes, so `/hermesx/../v1/runs` would skip a mounted guard and still be
// proxied. PROXY_PATTERN below keeps the proxy itself to the same short list.
//
// Limits: a local process on the same machine can still send these headers.
// On a shared machine, treat the dev server like the key itself.

export const PREFIX = '/hermes'

export const ALLOWED_PATHS = [
  ['POST', '/v1/chat/completions'],
  ['GET', '/v1/models'],
  ['GET', '/health'],
  ['GET', '/v1/health'],
]

/** Vite proxy key (a string starting with ^ is a RegExp): exact allowed paths only. */
export const PROXY_PATTERN = `^${PREFIX}(${[...new Set(ALLOWED_PATHS.map(([, p]) => p))].join('|')})(\\?|$)`

export function isLoopback(address = '') {
  const a = address.replace(/^::ffff:/i, '')
  return a === '::1' || /^127\.\d{1,3}\.\d{1,3}\.\d{1,3}$/.test(a)
}

export function hermesGuard(req, res, next) {
  const url = req.url || '/'
  if (!url.toLowerCase().startsWith(PREFIX)) return next()

  const deny = (code, msg) => {
    res.statusCode = code
    res.setHeader('Content-Type', 'text/plain')
    res.end(`cymface guard: ${msg}`)
  }

  if (!isLoopback(req.socket?.remoteAddress)) return deny(403, 'only this machine may use the Hermes proxy')

  // Compared as sent, with no decoding or normalizing: anything unusual fails.
  const path = url.split('?')[0]
  if (!ALLOWED_PATHS.some(([m, p]) => m === req.method && PREFIX + p === path)) {
    return deny(403, 'that endpoint is not exposed through cymface')
  }

  const site = req.headers['sec-fetch-site']
  const origin = req.headers.origin
  const host = req.headers.host
  if (site && site !== 'same-origin') return deny(403, 'cross-site request refused')
  if (origin) {
    let originHost = ''
    try {
      originHost = new URL(origin).host
    } catch {
      return deny(403, 'bad Origin header')
    }
    if (originHost !== host) return deny(403, 'cross-origin request refused')
  }
  if (req.headers['x-cymface'] !== '1') return deny(403, 'missing X-Cymface header')
  next()
}
