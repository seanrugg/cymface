// Connect-style middleware mounted on `/hermes` ahead of Vite's proxy.
//
// Why: the proxy attaches the Hermes key, so anything that can reach it gets
// Hermes' full toolset. Without a guard, any website open in the same browser
// could POST to http://127.0.0.1:5173/hermes/... (a "simple" cross-site
// request needs no CORS preflight) and run agent turns with your key.
//
// Rules:
//  1. Browser requests must be same-origin (Sec-Fetch-Site) or carry an Origin
//     equal to this server's host.
//  2. Every request must carry `X-Cymface: 1`. A custom header forces a CORS
//     preflight that the proxy never approves, so other sites can't send it.
//  3. Only the endpoints the face needs are reachable. Runs, approvals, jobs,
//     sessions, skills, etc. stay closed.
//
// Limits: a local process on the same machine can still send these headers.
// On a shared Mac, treat the dev server like the key itself.

export const ALLOWED_PATHS = [
  ['POST', '/v1/chat/completions'],
  ['GET', '/v1/models'],
  ['GET', '/health'],
  ['GET', '/v1/health'],
]

export function hermesGuard(req, res, next) {
  // Under app.use('/hermes', ...) req.url is the path after the mount point.
  const path = (req.url || '/').split('?')[0]
  const deny = (code, msg) => {
    res.statusCode = code
    res.setHeader('Content-Type', 'text/plain')
    res.end(`cymface guard: ${msg}`)
  }

  if (!ALLOWED_PATHS.some(([m, p]) => m === req.method && p === path)) {
    return deny(403, `${req.method} ${path} is not exposed through cymface`)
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
