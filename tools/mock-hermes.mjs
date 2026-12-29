#!/usr/bin/env node
// Stand-in for the Hermes Agent API server, for testing cymface without Hermes.
// Mimics what cymface relies on: bearer auth, /health, /v1/models, and
// streamed /v1/chat/completions with reasoning deltas, a named
// `hermes.tool.progress` event, `: keepalive` comments and `[DONE]`.
//
//   npm run mock:hermes      (port 8643, so it can run beside a real Hermes)
//   npm run dev:mock         (in a second terminal; settings in .env.mock)

import http from 'node:http'

const PORT = Number(process.env.MOCK_HERMES_PORT || 8643)
const KEY = process.env.MOCK_HERMES_KEY || 'dev-key'
const sleep = (ms) => new Promise((r) => setTimeout(r, ms))

const REPLY =
  'Great news, the build passed and everything works. ' +
  'Unfortunately the deploy step failed with a permissions error. ' +
  'I might be wrong, but it probably depends on the runner config. ' +
  'Do you want me to check the logs?'

const server = http.createServer(async (req, res) => {
  if (req.url === '/health' || req.url === '/v1/health') return json(res, 200, { status: 'ok' })
  if (req.headers.authorization !== `Bearer ${KEY}`) return json(res, 401, { error: { message: 'Invalid API key' } })
  if (req.method === 'GET' && req.url === '/v1/models') {
    return json(res, 200, { object: 'list', data: [{ id: 'hermes-agent', object: 'model' }] })
  }
  if (req.method === 'POST' && req.url === '/v1/chat/completions') {
    const body = JSON.parse(await readBody(req) || '{}')
    const last = body.messages?.at(-1)?.content ?? ''
    const reply = /error/i.test(last) ? null : REPLY
    if (!body.stream) {
      return json(res, 200, { choices: [{ message: { role: 'assistant', content: reply ?? '' }, finish_reason: 'stop' }] })
    }
    res.writeHead(200, { 'Content-Type': 'text/event-stream', 'Cache-Control': 'no-cache', Connection: 'keep-alive' })
    const chunk = (delta, finish = null) =>
      res.write(`data: ${JSON.stringify({ object: 'chat.completion.chunk', choices: [{ index: 0, delta, finish_reason: finish }] })}\n\n`)
    if (!reply) {
      res.write(`data: ${JSON.stringify({ error: { message: 'mock failure requested' } })}\n\n`)
      return res.end()
    }
    chunk({ role: 'assistant' })
    await sleep(Number(process.env.MOCK_HERMES_THINK_MS || 1500)) // model prefill
    for (const w of ['Checking ', 'the ', 'workspace...']) {
      chunk({ reasoning_content: w })
      await sleep(120)
    }
    res.write(`event: hermes.tool.progress\ndata: ${JSON.stringify({ tool: 'terminal', preview: 'npm run build' })}\n\n`)
    await sleep(600)
    res.write(': keepalive\n\n')
    for (const tok of reply.match(/\S+\s*/g)) {
      chunk({ content: tok })
      await sleep(40)
    }
    chunk({}, 'stop')
    res.write('data: [DONE]\n\n')
    return res.end()
  }
  json(res, 404, { error: { message: 'not found' } })
})

function json(res, code, obj) {
  res.writeHead(code, { 'Content-Type': 'application/json' })
  res.end(JSON.stringify(obj))
}
function readBody(req) {
  return new Promise((r) => {
    let s = ''
    req.on('data', (c) => (s += c))
    req.on('end', () => r(s))
  })
}

server.listen(PORT, '127.0.0.1', () => console.log(`mock Hermes on http://127.0.0.1:${PORT} (key: ${KEY})`))
