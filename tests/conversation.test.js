import { describe, it, expect, vi } from 'vitest'
import { createFaceStore } from '../src/store/useFaceStore.js'
import { createConversation } from '../src/lib/conversation.js'
import { Speaker, pickLocalVoice } from '../src/lib/speech.js'

const tick = () => new Promise((r) => setTimeout(r, 0))

function setup(events, { delayMs = 0, failAfter } = {}) {
  const store = createFaceStore()
  const drive = { speechPulse: 0, speaking: false, micLevel: 0 }
  // Fast timers so timed speech finishes quickly.
  const timers = { setTimeout: (f) => setTimeout(f, 1), setInterval, clearTimeout, clearInterval }
  const speaker = new Speaker({ drive, synth: null, ttsEnabled: () => false, timers })
  const log = { states: [], captions: [], contentSeenWhileSpeaking: false }
  let streamDone = false
  store.subscribe((s, prev) => {
    if (s.state !== prev.state) log.states.push(s.state)
    if (s.caption && s.caption !== prev.caption) {
      log.captions.push(s.caption)
      if (!streamDone) log.contentSeenWhileSpeaking = true
    }
  })
  const stream = async function* ({ signal }) {
    let i = 0
    for (const ev of events) {
      if (signal.aborted) throw Object.assign(new Error('aborted'), { name: 'AbortError' })
      if (failAfter !== undefined && i++ === failAfter) throw new Error('Could not reach Hermes.')
      await new Promise((r) => setTimeout(r, delayMs))
      yield ev
    }
    streamDone = true
    yield { type: 'done' }
  }
  const convo = createConversation({ store, speaker, stream })
  return { store, convo, log, drive }
}

const reply = (text) => text.match(/\S+\s*/g).map((t) => ({ type: 'content', text: t }))

describe('conversation -> face states', () => {
  it('goes thinking -> speaking -> idle, with captions per sentence', async () => {
    const { store, convo, log } = setup([
      { type: 'reasoning', text: 'x' },
      { type: 'tool', name: 'terminal' },
      ...reply('First sentence. Second sentence.'),
    ])
    await convo.send('hello')
    expect(log.states[0]).toBe('thinking')
    expect(log.states).toContain('speaking')
    expect(store.getState().state).toBe('idle')
    expect(log.captions).toEqual(['First sentence.', 'Second sentence.'])
    expect(store.getState().transcript).toEqual([
      { role: 'user', text: 'hello' },
      { role: 'assistant', text: 'First sentence. Second sentence.' },
    ])
    expect(convo.history.map((m) => m.role)).toEqual(['user', 'assistant'])
  })

  it('starts speaking before the stream finishes', async () => {
    const { convo, log } = setup(reply('One. Two. Three. Four. Five. Six.'), { delayMs: 15 })
    await convo.send('go')
    expect(log.contentSeenWhileSpeaking).toBe(true)
  })

  it('shows tool activity while thinking', async () => {
    const { store, convo } = setup([{ type: 'tool', name: 'terminal' }, ...reply('Done.')], { delayMs: 5 })
    const seen = []
    store.subscribe((s) => seen.push([s.state, s.activity]))
    await convo.send('run it')
    expect(seen).toContainEqual(['thinking', 'Using terminal'])
    expect(store.getState().activity).toBe('')
  })

  it('reports errors and returns to idle', async () => {
    const { store, convo, drive } = setup(reply('Never spoken.'), { failAfter: 0 })
    await convo.send('hi')
    expect(store.getState().state).toBe('idle')
    expect(store.getState().error).toMatch(/reach Hermes/)
    expect(drive.speaking).toBe(false)
  })

  it('stop() aborts the stream and silences speech', async () => {
    const { store, convo, drive } = setup(reply('A long reply. With many words in it. And more.'), { delayMs: 10 })
    const p = convo.send('talk')
    await new Promise((r) => setTimeout(r, 60))
    convo.stop()
    await p
    await tick()
    expect(store.getState().state).toBe('idle')
    expect(drive.speaking).toBe(false)
    expect(convo.isBusy()).toBe(false)
  })
})

describe('pickLocalVoice', () => {
  it('never picks a network voice', () => {
    const voices = [
      { name: 'Google US English', lang: 'en-US', localService: false, default: true },
      { name: 'Samantha', lang: 'en-US', localService: true, default: false },
    ]
    expect(pickLocalVoice(voices).name).toBe('Samantha')
    expect(pickLocalVoice([voices[0]])).toBeNull()
  })
})

describe('store', () => {
  it('rejects unknown states', () => {
    expect(() => createFaceStore().getState().setState('dancing')).toThrow()
  })
})

vi.setConfig({ testTimeout: 10000 })

describe('cut-off turns', () => {
  it('reports start and end of every turn, so a reload can tell one was cut off', async () => {
    const { createConversation } = await import('../src/lib/conversation.js')
    const { createFaceStore } = await import('../src/store/useFaceStore.js')
    const store = createFaceStore()
    const speaker = { enqueue() {}, drain: async () => {}, cancel() {} }
    const phases = []
    const stream = async function* () {
      yield { type: 'content', text: 'Done.' }
      yield { type: 'done' }
    }
    const convo = createConversation({ store, speaker, stream, onTurn: (phase, t) => phases.push([phase, t.display]) })
    await convo.send('[Sean] Run mission 3', { display: 'Run mission 3' })
    expect(phases).toEqual([['start', 'Run mission 3'], ['end', 'Run mission 3']])
  })
  it('asks Hermes for the lost reply, naming the message and where to find it', async () => {
    const { catchUpPrompt } = await import('../src/lib/conversation.js')
    const p = catchUpPrompt('Please continue with mission 3 for Vector.')
    expect(p).toContain('Please continue with mission 3 for Vector.')
    expect(p).toMatch(/reloaded/)
    expect(p).toMatch(/LTMS/)
  })
})
