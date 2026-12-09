import { describe, it, expect } from 'vitest'
import { SentenceSplitter, clean } from '../src/lib/sentences.js'

function feed(text, size = 3) {
  const sp = new SentenceSplitter()
  const out = []
  for (let i = 0; i < text.length; i += size) out.push(...sp.push(text.slice(i, i + size)))
  out.push(...sp.flush())
  return out
}

describe('SentenceSplitter', () => {
  it('emits sentences as they complete, independent of chunking', () => {
    const t = 'First one. Second one! Third? Done'
    for (const size of [1, 2, 5, 100]) {
      expect(feed(t, size)).toEqual(['First one.', 'Second one!', 'Third?', 'Done'])
    }
  })

  it('emits the first sentence before the stream ends', () => {
    const sp = new SentenceSplitter()
    expect(sp.push('Hello there. Then')).toEqual(['Hello there.'])
  })

  it('does not split on decimals, abbreviations, ranks or initials', () => {
    expect(feed('Version 3.5 is out. Ask Dr. Smith and Lt. Col. Jones, e.g. today. J. Doe agreed.')).toEqual([
      'Version 3.5 is out.',
      'Ask Dr. Smith and Lt. Col. Jones, e.g. today.',
      'J. Doe agreed.',
    ])
  })

  it('keeps fenced code together and does not read it aloud', () => {
    const out = feed('Run this. ```\nls -la. rm x.\n``` Then check.')
    expect(out[0]).toBe('Run this.')
    expect(out.join(' ')).not.toMatch(/rm x/)
    expect(out.join(' ')).toMatch(/code block omitted/)
  })

  it('splits on paragraph breaks without punctuation', () => {
    expect(feed('Heading\n\nBody text.')).toEqual(['Heading', 'Body text.'])
  })
})

describe('clean', () => {
  it('strips markdown but keeps words', () => {
    expect(clean('## Title **bold** and [link](http://x) `code`')).toBe('Title bold and link code')
  })
})
