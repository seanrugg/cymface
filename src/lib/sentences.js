// Splits a token stream into speakable sentences as they complete, so speech
// can start on the first sentence instead of after the whole reply.

const ABBREV = new Set([
  'mr', 'mrs', 'ms', 'dr', 'prof', 'sr', 'jr', 'st', 'vs', 'etc', 'e.g', 'i.e',
  'gen', 'lt', 'col', 'maj', 'capt', 'sgt', 'cpl', 'pvt', 'adm', 'cmdr', 'no', 'fig',
])

export class SentenceSplitter {
  constructor({ minLength = 2 } = {}) {
    this.buf = ''
    this.pos = 0 // where scanning resumes; text before it has been examined
    this.inCode = false // fence state at `pos`
    this.minLength = minLength
  }

  /** Add streamed text; returns any sentences that are now complete. */
  push(text) {
    this.buf += text
    const out = []
    let start = 0
    let i = this.pos
    for (; i < this.buf.length; i++) {
      if (this.buf[i] === '`') {
        // A fence may be split across chunks; wait until all three backticks could be here.
        if (this.buf.length - i < 3) break
        if (this.buf.startsWith('```', i)) {
          this.inCode = !this.inCode
          i += 2
          continue
        }
      }
      // Don't split inside fenced code; it is not read aloud sentence by sentence.
      if (this.inCode) continue
      const c = this.buf[i]
      const next = this.buf[i + 1]
      const isNewlineBreak = c === '\n' && next === '\n'
      const isTerminal = c === '.' || c === '!' || c === '?'
      if (!isNewlineBreak && !isTerminal) continue
      if (next === undefined) break // can't tell yet ("3." vs "3.5", "e.g.")
      if (isTerminal) {
        if (!/[\s"')\]]/.test(next)) continue
        if (c === '.' && this.isAbbreviation(start, i)) continue
      }
      let end = i + 1
      while (end < this.buf.length && /["')\]]/.test(this.buf[end])) end++
      const s = clean(this.buf.slice(start, end))
      if (s.length >= this.minLength) out.push(s)
      start = end
      i = end - 1
    }
    this.buf = this.buf.slice(start)
    this.pos = Math.max(0, i - start)
    return out
  }

  /** Return whatever is left when the stream ends. */
  flush() {
    const s = clean(this.buf)
    this.buf = ''
    this.pos = 0
    this.inCode = false
    return s.length >= this.minLength ? [s] : []
  }

  isAbbreviation(start, dot) {
    const word = this.buf.slice(start, dot).split(/\s+/).pop().toLowerCase()
    if (ABBREV.has(word)) return true
    if (/^[a-z]$/i.test(word)) return true // initials: "J. Smith"
    return false
  }
}

/** Strip markdown that sounds wrong when spoken; keep the words. */
export function clean(s) {
  return s
    .replace(/```[\s\S]*?(```|$)/g, ' code block omitted. ')
    .replace(/`([^`]*)`/g, '$1')
    .replace(/!\[[^\]]*\]\([^)]*\)/g, '')
    .replace(/\[([^\]]+)\]\([^)]*\)/g, '$1')
    .replace(/^#{1,6}\s+/gm, '')
    .replace(/(\*\*|__|\*|_)(\S[^*_]*?)\1/g, '$2')
    .replace(/^\s*[-*+]\s+/gm, '')
    .replace(/\s+/g, ' ')
    .trim()
}
