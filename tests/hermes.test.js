import { describe, it, expect } from 'vitest'
import { streamChat } from '../src/lib/hermes.js'

function sseResponse(parts, status = 200) {
  const body = new ReadableStream({
    start(c) {
      for (const p of parts) c.enqueue(new TextEncoder().encode(p))
      c.close()
    },
  })
  return new Response(body, { status, headers: { 'Content-Type': 'text/event-stream' } })
}
const chunk = (delta, finish = null) => `data: ${JSON.stringify({ choices: [{ delta, finish_reason: finish }] })}\n\n`

async function run(fetchImpl) {
  const out = []
  for await (const ev of streamChat({ messages: [{ role: 'user', content: 'hi' }], fetchImpl })) out.push(ev)
  return out
}

describe('streamChat', () => {
  it('normalizes reasoning, tool progress, content and done', async () => {
    let sent
    const fetchImpl = async (url, init) => {
      sent = { url, init }
      return sseResponse([
        chunk({ role: 'assistant' }),
        chunk({ reasoning_content: 'hmm' }),
        'event: hermes.tool.progress\ndata: {"tool":"terminal","preview":"ls"}\n\n',
        ': keepalive\n\n',
        chunk({ content: 'Hi ' }),
        chunk({ content: 'there.' }),
        chunk({}, 'stop'),
        'data: [DONE]\n\n',
      ])
    }
    const evs = await run(fetchImpl)
    expect(sent.url).toBe('/hermes/v1/chat/completions')
    expect(sent.init.headers['X-Cymface']).toBe('1')
    expect(sent.init.headers.Authorization).toBeUndefined() // key is added by the proxy, never by the browser
    expect(JSON.parse(sent.init.body).stream).toBe(true)
    expect(evs.map((e) => e.type)).toEqual(['reasoning', 'tool', 'content', 'content', 'done'])
    expect(evs[1].name).toBe('terminal')
    expect(evs.at(-1).finishReason).toBe('stop')
  })

  it('tolerates an undocumented tool payload', async () => {
    const evs = await run(async () => sseResponse(['event: hermes.tool.progress\ndata: not json\n\n', 'data: [DONE]\n\n']))
    expect(evs[0]).toMatchObject({ type: 'tool', name: 'tool' })
  })

  it('explains a 401', async () => {
    await expect(run(async () => new Response('nope', { status: 401 }))).rejects.toThrow(/HERMES_API_KEY/)
  })

  it('surfaces an error chunk', async () => {
    await expect(run(async () => sseResponse([`data: ${JSON.stringify({ error: { message: 'boom' } })}\n\n`]))).rejects.toThrow(/boom/)
  })
})
