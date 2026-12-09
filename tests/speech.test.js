import { describe, it, expect, beforeAll } from 'vitest'
import { Speaker } from '../src/lib/speech.js'

// Fake engine modelling the suspected WebKit behavior: the engine still counts
// as busy until the onend event dispatch finishes (the next task), and a
// speak() made before then, including from a microtask, is silently dropped.
class FakeWebKitSynth {
  constructor() {
    this.spoken = []
    this.inOnend = false
    this.speaking = false
    this.pending = false
  }
  getVoices() {
    return [{ name: 'Samantha', lang: 'en-US', localService: true, default: true }]
  }
  cancel() {
    this.speaking = false
  }
  speak(u) {
    if (this.inOnend) return // dropped, no events
    if (u.volume === 0) return // silent unlock utterance
    this.speaking = true
    setTimeout(() => {
      this.spoken.push(u.text)
      u.onboundary?.()
      this.speaking = false
      this.inOnend = true
      u.onend?.()
      setTimeout(() => (this.inOnend = false), 0)
    }, 5)
  }
}

beforeAll(() => {
  globalThis.SpeechSynthesisUtterance = class {
    constructor(text) {
      this.text = text
      this.volume = 1
    }
  }
})

describe('Speaker with a WebKit-like engine', () => {
  it('speaks every queued sentence, not just the first', async () => {
    const synth = new FakeWebKitSynth()
    const drive = { speechPulse: 0, speaking: false }
    const started = []
    const sp = new Speaker({ drive, synth, onSentence: (s) => started.push(s) })
    sp.unlock()
    sp.enqueue('Hello!')
    sp.enqueue('How can I help you today?')
    await sp.drain()
    expect(synth.spoken).toEqual(['Hello!', 'How can I help you today?'])
    expect(started).toEqual(['Hello!', 'How can I help you today?'])
    expect(drive.speaking).toBe(false)
  })
})
