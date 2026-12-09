// Client for the Hermes Agent API server (OpenAI-compatible, default :8642).
// The browser talks to the same-origin path `/hermes`; the Vite dev/preview
// server proxies it to Hermes and adds the bearer key server-side, so the key
// never ships in the JS bundle. See vite.config.js.

import { parseSSE } from './sse.js'

export const HERMES_BASE = '/hermes/v1'

/**
 * Stream a chat completion and yield normalized events:
 *   { type: 'reasoning', text } | { type: 'content', text } |
 *   { type: 'tool', name, raw } | { type: 'done', finishReason }
 */
export async function* streamChat({ messages, model = 'hermes-agent', signal, fetchImpl = fetch, base = HERMES_BASE }) {
  const res = await fetchImpl(`${base}/chat/completions`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Accept: 'text/event-stream', 'X-Cymface': '1' },
    body: JSON.stringify({ model, messages, stream: true }),
    signal,
  })
  if (!res.ok) {
    const detail = await res.text().catch(() => '')
    throw new HermesError(res.status, detail)
  }
  let finishReason = null
  for await (const { event, data } of parseSSE(res.body)) {
    if (event === 'hermes.tool.progress') {
      // Payload shape is not documented; read what we can and keep the rest.
      const raw = safeJSON(data)
      const name = raw?.tool ?? raw?.name ?? raw?.tool_name ?? raw?.function?.name ?? 'tool'
      yield { type: 'tool', name: String(name), raw }
      continue
    }
    if (event !== 'message') continue
    if (data === '[DONE]') break
    const chunk = safeJSON(data)
    if (!chunk) continue
    if (chunk.error) throw new HermesError(500, chunk.error.message ?? JSON.stringify(chunk.error))
    const choice = chunk.choices?.[0]
    if (!choice) continue
    const d = choice.delta ?? {}
    if (d.reasoning_content) yield { type: 'reasoning', text: d.reasoning_content }
    if (d.content) yield { type: 'content', text: d.content }
    if (choice.finish_reason) finishReason = choice.finish_reason
  }
  yield { type: 'done', finishReason }
}

export async function checkHealth({ fetchImpl = fetch, signal } = {}) {
  try {
    const res = await fetchImpl('/hermes/health', { signal, headers: { 'X-Cymface': '1' } })
    return res.ok
  } catch {
    return false
  }
}

export class HermesError extends Error {
  constructor(status, detail) {
    const hint =
      status === 401 ? 'Hermes rejected the key. Set HERMES_API_KEY in .env.local to match API_SERVER_KEY.'
      : status === 502 || status === 504 ? 'Could not reach Hermes. Is the API server enabled and running on HERMES_URL?'
      : `Hermes returned HTTP ${status}.`
    super(detail ? `${hint} ${String(detail).slice(0, 200)}` : hint)
    this.status = status
  }
}

function safeJSON(s) {
  try {
    return JSON.parse(s)
  } catch {
    return null
  }
}
