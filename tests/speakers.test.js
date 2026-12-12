import { describe, it, expect } from 'vitest'
import { SpeakerBook, cosine, centroid, tagged, MIN_SCORE } from '../src/lib/speakers.js'
import { createFaceStore } from '../src/store/useFaceStore.js'
import { createConversation } from '../src/lib/conversation.js'
import { Speaker } from '../src/lib/speech.js'
import { mulberry32 } from '../src/lib/neural.js'

// Synthetic voices: a fixed direction per person plus per-utterance noise.
const rng = mulberry32(5)
const voice = () => Array.from({ length: 256 }, () => rng() * 2 - 1)
const utter = (v, noise = 0.6) => v.map((x) => x + (rng() * 2 - 1) * noise)

describe('SpeakerBook', () => {
  const sean = voice(), guest = voice(), stranger = voice()
  const book = new SpeakerBook()
  for (let i = 0; i < 3; i++) {
    book.add('Sean', utter(sean))
    book.add('Guest', utter(guest))
  }

  it('recognizes enrolled people from new utterances', () => {
    for (let i = 0; i < 10; i++) {
      expect(book.identify(utter(sean), 2).name).toBe('Sean')
      expect(book.identify(utter(guest), 2).name).toBe('Guest')
    }
  })

  it('says unknown for someone not enrolled, rather than guessing', () => {
    for (let i = 0; i < 10; i++) expect(book.identify(utter(stranger), 2).name).toBeNull()
  })

  it('does not identify clips that are too short', () => {
    expect(book.identify(utter(sean), 0.5).name).toBeNull()
  })

  it('needs a clear lead over the next person', () => {
    const mix = sean.map((x, i) => (x + guest[i]) / 2) // halfway between two people
    expect(book.identify(mix, 2).name).toBeNull()
  })

  it('round-trips through JSON and can forget a person', () => {
    const copy = new SpeakerBook(JSON.parse(JSON.stringify(book)))
    expect(copy.identify(utter(guest), 2).name).toBe('Guest')
    copy.remove('Guest')
    expect(copy.has('Guest')).toBe(false)
    expect(copy.identify(utter(guest), 2).name).toBeNull()
  })

  it('centroid is unit length and cosine is symmetric', () => {
    const c = centroid([sean, utter(sean)])
    expect(Math.hypot(...c)).toBeCloseTo(1, 6)
    expect(cosine(sean, guest)).toBeCloseTo(cosine(guest, sean), 10)
    expect(MIN_SCORE).toBeGreaterThan(0.39) // above the worst different-voice pair measured with real embeddings
  })
})

describe('tagging messages for Hermes', () => {
  it('prefixes the speaker and explains tags in a system message', async () => {
    const store = createFaceStore()
    const drive = { speechPulse: 0, speaking: false, word: null, wordSerial: 0 }
    const timers = { setTimeout: (f) => setTimeout(f, 1), setInterval, clearTimeout, clearInterval }
    const speaker = new Speaker({ drive, synth: null, ttsEnabled: () => false, timers })
    let sent
    const stream = async function* ({ messages }) {
      sent = messages
      yield { type: 'content', text: 'Hi Guest.' }
      yield { type: 'done' }
    }
    const convo = createConversation({ store, speaker, stream, systemPrompt: () => 'TAGS' })
    await convo.send(tagged('Tell me a story', 'Guest'), { display: 'Tell me a story', speaker: 'Guest' })
    expect(sent[0]).toEqual({ role: 'system', content: 'TAGS' })
    expect(sent[1]).toEqual({ role: 'user', content: '[Guest] Tell me a story' })
    expect(store.getState().transcript[0]).toEqual({ role: 'user', text: 'Tell me a story', speaker: 'Guest' })
    expect(tagged('hi', null)).toBe('[Unknown speaker] hi')
  })
})

describe('SpeechModels', () => {
  it('transcribe and embed can share one audio buffer (neither detaches it)', async () => {
    const { SpeechModels } = await import('../src/lib/speechModels.js')
    const worker = {
      postMessage(msg, transfer = []) {
        // Mimic structured-clone transfer: detach what is transferred.
        for (const b of transfer) structuredClone(b, { transfer: [b] })
        const reply = msg.type === 'stt' ? { type: 'stt', id: msg.id, text: 'hi' } : { type: 'embed', id: msg.id, vector: new Float32Array(256) }
        queueMicrotask(() => this.onmessage({ data: reply }))
      },
    }
    const m = new SpeechModels({ createWorker: () => worker })
    m.init = SpeechModels.prototype.init
    m.init()
    const audio = new Float32Array(16000)
    const [text, vec] = await Promise.all([m.transcribe(audio), m.embed(audio)])
    expect(text).toBe('hi')
    expect(vec.length).toBe(256)
    expect(audio.length).toBe(16000) // still usable
  })
})
