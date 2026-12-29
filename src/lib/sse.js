// Minimal Server-Sent Events parser for fetch() response bodies.
// Handles: CRLF/LF/CR line endings, events split across network chunks,
// multi-line `data:`, named events (`event: hermes.tool.progress`) and
// comment lines (`: keepalive`), which are skipped per the SSE spec.

/**
 * @param {ReadableStream<Uint8Array> | AsyncIterable<Uint8Array|string>} body
 * @returns {AsyncGenerator<{event: string, data: string}>}
 */
export async function* parseSSE(body) {
  const decoder = new TextDecoder()
  let buffer = ''
  let event = ''
  let data = []

  // Returns a finished event when `line` is the blank line that ends one.
  const processLine = (line) => {
    if (line === '') {
      const out = data.length ? { event: event || 'message', data: data.join('\n') } : null
      event = ''
      data = []
      return out
    }
    if (line.startsWith(':')) return null // comment / keepalive
    const colon = line.indexOf(':')
    const field = colon === -1 ? line : line.slice(0, colon)
    let value = colon === -1 ? '' : line.slice(colon + 1)
    if (value.startsWith(' ')) value = value.slice(1)
    if (field === 'event') event = value
    else if (field === 'data') data.push(value)
    return null // `id` and `retry` are irrelevant here
  }

  for await (const chunk of iterate(body)) {
    buffer += typeof chunk === 'string' ? chunk : decoder.decode(chunk, { stream: true })
    let idx
    while ((idx = findLineEnd(buffer)) !== -1) {
      const line = buffer.slice(0, idx)
      const sep = buffer[idx] === '\r' && buffer[idx + 1] === '\n' ? 2 : 1
      buffer = buffer.slice(idx + sep)
      const ev = processLine(line)
      if (ev) yield ev
    }
  }
  buffer += decoder.decode()
  // Stream ended without a final blank line: flush what we have.
  for (const line of buffer.split(/\r\n|\r|\n/)) {
    const ev = processLine(line)
    if (ev) yield ev
  }
  const last = processLine('')
  if (last) yield last
}

// Index of the next line terminator, or -1. A trailing \r is held back because
// its \n may arrive in the next chunk.
function findLineEnd(s) {
  for (let i = 0; i < s.length; i++) {
    const c = s[i]
    if (c === '\n') return i
    if (c === '\r') return i + 1 < s.length ? i : -1
  }
  return -1
}

async function* iterate(body) {
  if (body && typeof body.getReader === 'function') {
    const reader = body.getReader()
    try {
      for (;;) {
        const { done, value } = await reader.read()
        if (done) return
        yield value
      }
    } finally {
      reader.releaseLock()
    }
  } else {
    yield* body
  }
}
