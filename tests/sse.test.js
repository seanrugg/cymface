import { describe, it, expect } from 'vitest'
import { parseSSE } from '../src/lib/sse.js'

async function collect(chunks) {
  const out = []
  for await (const ev of parseSSE((async function* () { yield* chunks })())) out.push(ev)
  return out
}

describe('parseSSE', () => {
  it('parses data events and skips keepalive comments', async () => {
    const evs = await collect(['data: {"a":1}\n\n', ': keepalive\n\n', 'data: [DONE]\n\n'])
    expect(evs).toEqual([
      { event: 'message', data: '{"a":1}' },
      { event: 'message', data: '[DONE]' },
    ])
  })

  it('reassembles events split across chunks, including a split CRLF', async () => {
    const evs = await collect(['da', 'ta: hel', 'lo\r', '\n\r\n', 'data: x\n', '\n'])
    expect(evs).toEqual([
      { event: 'message', data: 'hello' },
      { event: 'message', data: 'x' },
    ])
  })

  it('handles named events and multi-line data', async () => {
    const evs = await collect(['event: hermes.tool.progress\ndata: {"tool":"terminal"}\n\n', 'data: a\ndata: b\n\n'])
    expect(evs).toEqual([
      { event: 'hermes.tool.progress', data: '{"tool":"terminal"}' },
      { event: 'message', data: 'a\nb' },
    ])
  })

  it('flushes a final event with no trailing blank line', async () => {
    expect(await collect(['data: last'])).toEqual([{ event: 'message', data: 'last' }])
  })

  it('decodes UTF-8 split across byte chunks', async () => {
    const bytes = new TextEncoder().encode('data: café\n\n')
    const evs = await collect([bytes.slice(0, 10), bytes.slice(10)])
    expect(evs[0].data).toBe('café')
  })
})
