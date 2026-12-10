import { describe, it, expect } from 'vitest'
import { Segmenter, resample, isPhantomTranscript } from '../src/lib/vad.js'
import { Speaker, pickLocalVoice, localVoices } from '../src/lib/speech.js'

const SR = 48000
const silence = (s, level = 0.002) => Float32Array.from({ length: Math.round(SR * s) }, () => (Math.random() * 2 - 1) * level)
const tone = (s, amp = 0.2) => Float32Array.from({ length: Math.round(SR * s) }, (_, i) => Math.sin((2 * Math.PI * 220 * i) / SR) * amp)
const cat = (...parts) => {
  const out = new Float32Array(parts.reduce((n, p) => n + p.length, 0))
  let o = 0
  for (const p of parts) {
    out.set(p, o)
    o += p.length
  }
  return out
}
function run(seg, audio, chunk = 128) {
  const evs = []
  for (let i = 0; i < audio.length; i += chunk) evs.push(...seg.push(audio.subarray(i, i + chunk)))
  return evs
}

describe('voice activity detection', () => {
  it('finds one utterance with its start, and keeps a little audio before it', () => {
    const evs = run(new Segmenter({ sampleRate: SR }), cat(silence(1), tone(1.5), silence(1.5)))
    expect(evs.map((e) => e.type)).toEqual(['start', 'end'])
    const secs = evs[1].audio.length / SR
    expect(secs).toBeGreaterThan(1.5) // speech + pre-roll
    expect(secs).toBeLessThan(2.3) // trailing silence mostly trimmed
  })

  it('splits two utterances separated by a pause', () => {
    const evs = run(new Segmenter({ sampleRate: SR }), cat(silence(1), tone(1), silence(1.2), tone(1), silence(1.2)))
    expect(evs.filter((e) => e.type === 'end').length).toBe(2)
  })

  it('ignores short blips and steady background noise', () => {
    const evs = run(new Segmenter({ sampleRate: SR }), cat(silence(1, 0.02), tone(0.15), silence(2, 0.02)))
    expect(evs.filter((e) => e.type === 'end').length).toBe(0)
  })

  it('adapts to a noisy room: speech must stand out from the floor', () => {
    const seg = new Segmenter({ sampleRate: SR })
    run(seg, silence(3, 0.03)) // fan noise
    expect(run(seg, cat(tone(1, 0.03), silence(1.2, 0.03))).some((e) => e.type === 'start')).toBe(false)
    expect(run(seg, cat(tone(1, 0.3), silence(1.2, 0.03))).some((e) => e.type === 'end')).toBe(true)
  })

  it('cuts off very long speech at the maximum', () => {
    const evs = run(new Segmenter({ sampleRate: SR, maxMs: 3000 }), cat(silence(0.5), tone(5)))
    expect(evs.find((e) => e.type === 'end').audio.length / SR).toBeLessThanOrEqual(3.01)
  })
})

describe('resample', () => {
  it('downsamples 48 kHz to 16 kHz keeping duration and low frequencies', () => {
    const out = resample(tone(1), SR, 16000)
    expect(out.length).toBe(16000)
    const peak = Math.max(...out.map(Math.abs))
    expect(peak).toBeGreaterThan(0.18)
  })
})

describe('Whisper phantom filter', () => {
  it.each([
    ['', 0.5, true], ['[BLANK_AUDIO]', 1, true], ['(music)', 3, true], ['Thank you.', 0.8, true],
    ['Thank you.', 3, false], ['What is the status of the build?', 2, false],
  ])('%j (%ss) -> %s', (t, s, phantom) => expect(isPhantomTranscript(t, s)).toBe(phantom))
})

describe('system voice choice', () => {
  const voices = [
    { name: 'Samantha', lang: 'en-US', localService: true, default: true },
    { name: 'Ava (Premium)', lang: 'en-US', localService: true },
    { name: 'Zoe (Enhanced)', lang: 'en-US', localService: true },
    { name: 'Google US English', lang: 'en-US', localService: false },
  ]
  it('prefers Premium, then Enhanced, and never a network voice', () => {
    expect(localVoices(voices).map((v) => v.name)).toEqual(['Ava (Premium)', 'Zoe (Enhanced)', 'Samantha'])
    expect(pickLocalVoice(voices).name).toBe('Ava (Premium)')
    expect(pickLocalVoice(voices, 'en', 'Samantha').name).toBe('Samantha')
    expect(pickLocalVoice(voices, 'en', 'Google US English').name).toBe('Ava (Premium)')
  })
})

describe('Speaker with Kokoro', () => {
  function setup({ failOn } = {}) {
    const drive = { speechPulse: 0, speaking: false, word: null, wordSerial: 0, levelFn: null, speakEndedAt: 0 }
    const synthOrder = [], played = []
    const kokoro = {
      ready: () => true,
      synthesize: async (text, voice) => {
        synthOrder.push(text)
        await new Promise((r) => setTimeout(r, 5))
        if (text === failOn) throw new Error('boom')
        return { audio: new Float32Array(2400), sampleRate: 24000, voice } // 0.1 s
      },
    }
    const player = {
      play: async () => {
        played.push(drive.levelFn ? 'level' : 'no-level')
        await new Promise((r) => setTimeout(r, 30))
      },
      stop() {},
      level: () => 0.5,
    }
    const sentences = []
    const sp = new Speaker({
      drive, synth: null, kokoro, player, onSentence: (s) => sentences.push(s),
      config: () => ({ engine: 'kokoro', voice: 'bm_george', speed: 1, systemVoice: '' }),
      timers: { setTimeout: (f, ms) => setTimeout(f, Math.min(ms, 5)), setInterval, clearTimeout, clearInterval },
    })
    return { sp, drive, synthOrder, played, sentences }
  }

  it('synthesizes ahead, plays in order, and drives the mouth from the audio', async () => {
    const { sp, drive, synthOrder, played, sentences } = setup()
    sp.enqueue('First sentence here.')
    sp.enqueue('Second one.')
    expect(synthOrder).toEqual(['First sentence here.', 'Second one.']) // both started immediately
    await sp.drain()
    expect(sentences).toEqual(['First sentence here.', 'Second one.'])
    expect(played).toEqual(['level', 'level'])
    expect(drive.wordSerial).toBeGreaterThanOrEqual(5)
    expect(drive.levelFn).toBeNull()
    expect(drive.speakEndedAt).toBeGreaterThan(0)
  })

  it('falls back to timed speech if Kokoro fails on a sentence', async () => {
    const { sp, sentences, played } = setup({ failOn: 'Bad one.' })
    sp.enqueue('Bad one.')
    sp.enqueue('Good one.')
    await sp.drain()
    expect(sentences).toEqual(['Bad one.', 'Good one.'])
    expect(played.length).toBe(1)
  })

  it('cancel drops sentences still being synthesized', async () => {
    const { sp, sentences } = setup()
    sp.enqueue('One.')
    sp.enqueue('Two.')
    sp.cancel()
    await new Promise((r) => setTimeout(r, 60))
    expect(sentences).toEqual([])
  })
})

describe('long replies', () => {
  it('splits long sentences at natural breaks, never exceeding the cap', async () => {
    const { chunkForSpeech, MAX_CHUNK } = await import('../src/lib/speech.js')
    const long = 'First, we checked the build logs on the compute node; then, after confirming the cache was clean, we reran the full suite, which took about twelve minutes, and finally we compared the results against the previous run to make sure nothing regressed anywhere in the pipeline.'
    const parts = chunkForSpeech(long)
    expect(parts.length).toBeGreaterThan(1)
    for (const p of parts) expect(p.length).toBeLessThanOrEqual(MAX_CHUNK + 1)
    expect(parts.join(' ').replace(/\s+/g, ' ')).toBe(long)
    expect(chunkForSpeech('Short one.')).toEqual(['Short one.'])
  })

  it('synthesizes only a couple of sentences ahead of playback', async () => {
    const { Speaker, LOOKAHEAD } = await import('../src/lib/speech.js')
    const drive = { speechPulse: 0, speaking: false, word: null, wordSerial: 0, levelFn: null, speakEndedAt: 0 }
    let inFlight = 0, maxInFlight = 0, started = 0
    const kokoro = {
      ready: () => true,
      synthesize: async () => {
        started++
        maxInFlight = Math.max(maxInFlight, ++inFlight)
        await new Promise((r) => setTimeout(r, 5))
        return { audio: new Float32Array(240), sampleRate: 24000 }
      },
    }
    let held = 0
    const player = { play: async () => { held = started; await new Promise((r) => setTimeout(r, 15)); inFlight-- }, stop() {}, level: () => 0 }
    const sp = new Speaker({ drive, synth: null, kokoro, player, config: () => ({ engine: 'kokoro', voice: 'af_heart', speed: 1 }), timers: { setTimeout: (f, ms) => setTimeout(f, Math.min(ms, 3)), setInterval, clearTimeout, clearInterval } })
    for (let i = 0; i < 12; i++) sp.enqueue(`Sentence number ${i}.`)
    expect(started).toBeLessThanOrEqual(LOOKAHEAD + 1)
    await sp.drain()
    expect(started).toBe(12)
    expect(maxInFlight).toBeLessThanOrEqual(LOOKAHEAD + 1)
    expect(held).toBeGreaterThan(0)
  })
})
