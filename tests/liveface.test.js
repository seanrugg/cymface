import { describe, it, expect } from 'vitest'
import { readFileSync } from 'node:fs'
import { wordShapes, visemeAt, wordDuration } from '../src/lib/visemes.js'
import { readTone } from '../src/lib/affect.js'
import { NeuralSim, mulberry32 } from '../src/lib/neural.js'
import { buildBrain, regionForTool, REGION_IDS } from '../src/lib/brain.js'
import { buildFace } from '../src/lib/faceMesh.js'
import { createFaceStore } from '../src/store/useFaceStore.js'
import { createConversation } from '../src/lib/conversation.js'
import { Speaker } from '../src/lib/speech.js'

const face = buildFace(readFileSync(new URL('../src/assets/mesh/canonical_face_model.obj', import.meta.url), 'utf8'))

describe('visemes', () => {
  it('opens wide on "a", closes on "m", rounds on "oo"', () => {
    expect(wordShapes('a')[0].open).toBeGreaterThan(0.8)
    expect(wordShapes('m')[0].open).toBe(0)
    expect(wordShapes('too').at(-1).round).toBe(1)
    expect(wordShapes('make').length).toBe(3) // silent final e dropped
  })
  it('moves through the word and relaxes after it', () => {
    const s = wordShapes('mama'), d = wordDuration('mama')
    const opens = [0.01, 0.3, 0.55, 0.8].map((f) => visemeAt(s, d, d * f).open)
    expect(Math.max(...opens) - Math.min(...opens)).toBeGreaterThan(0.5) // mouth actually moves
    expect(visemeAt(s, d, d + 0.5).open).toBe(0)
  })
})

describe('tone', () => {
  it.each([
    ['The build passed and everything works.', 'positive'],
    ['Unfortunately the deploy failed with an error.', 'concerned'],
    ["It's not working yet.", 'concerned'],
    ['No errors were found.', 'positive'],
    ["I'm not sure, it might depend on the config.", 'uncertain'],
    ['Which model are you running?', 'curious'],
    ['This is amazing!', 'excited'],
    ['The file has 42 lines.', 'neutral'],
  ])('%s → %s', (text, tone) => expect(readTone(text).tone).toBe(tone))
})

describe('brain behind the face', () => {
  const net = buildBrain({ facePositions: face.positions, rng: mulberry32(11) })
  const fz = (x, y) => {
    let z = -Infinity
    for (let i = 0; i < face.positions.length; i += 3) {
      if (Math.abs(face.positions[i] - x) < 0.8 && Math.abs(face.positions[i + 1] - y) < 0.8) z = Math.max(z, face.positions[i + 2])
    }
    return z
  }

  it('fills the head with neurons in every region, all behind the face', () => {
    expect(net.neurons.length).toBe(420)
    for (const r of REGION_IDS) expect(net.byRegion[r].length).toBeGreaterThan(8)
    for (const n of net.neurons) expect(n.pos[2]).toBeLessThan(fz(n.pos[0], n.pos[1]) - 0.5)
  })

  it('wires regions to the reasoning hub', () => {
    expect(net.edges.length).toBeGreaterThan(net.neurons.length)
    const pf = new Set(net.byRegion.prefrontal)
    const tracts = net.edges.filter((e) => pf.has(e.a) !== pf.has(e.b))
    expect(tracts.length).toBeGreaterThan(10)
  })

  it('fires and sends spikes when a region is stimulated', () => {
    const sim = new NeuralSim(net, { rng: mulberry32(1) })
    sim.stimulateIndices(net.byRegion.parietal, 6, 1.5)
    let maxSpikes = 0
    for (let i = 0; i < 30; i++) {
      sim.step(1 / 60, { spontaneous: 0 })
      maxSpikes = Math.max(maxSpikes, sim.spikes.length)
    }
    expect(sim.fireCount).toBeGreaterThanOrEqual(5)
    expect(maxSpikes).toBeGreaterThan(0)
  })

  it('cascades die out instead of running away', () => {
    const sim = new NeuralSim(net, { rng: mulberry32(7), transmit: 0.45 })
    for (const r of REGION_IDS) sim.stimulateIndices(net.byRegion[r], 8, 2)
    for (let i = 0; i < 60 * 12; i++) sim.step(1 / 60, { spontaneous: 0 })
    expect(sim.spikes.length).toBe(0)
  })

  it('per-region rates make the reasoning region dominate while thinking', () => {
    const sim = new NeuralSim(net, { rng: mulberry32(3) })
    const rates = new Float32Array(net.neurons.length).map((_, i) => (net.neurons[i].region === 'prefrontal' ? 0.55 : 0.02))
    const fires = Object.fromEntries(REGION_IDS.map((r) => [r, 0]))
    for (let i = 0; i < 60 * 4; i++) {
      sim.step(1 / 60, { spontaneous: rates })
      for (const j of sim.fired) fires[net.neurons[j].region]++
    }
    const per = (r) => fires[r] / net.byRegion[r].length
    for (const r of REGION_IDS) if (r !== 'prefrontal') expect(per('prefrontal')).toBeGreaterThan(per(r))
  })

  it.each([
    ['terminal', 'parietal'], ['execute_code', 'parietal'], ['write_file', 'parietal'], ['patch', 'parietal'],
    ['read_file', 'occipital'], ['web_search', 'occipital'], ['browser_navigate', 'occipital'], ['vision_analyze', 'occipital'],
    ['memory', 'limbic'], ['session_search', 'limbic'], ['skills_list', 'limbic'],
    ['todo', 'prefrontal'], ['delegate_task', 'prefrontal'], ['text_to_speech', 'broca'], ['mystery_tool', 'parietal'],
  ])('tool %s → %s', (tool, region) => expect(regionForTool(tool)).toBe(region))
})

describe('expression rig', () => {
  it('weights mouth corners with opposite signs and brows above the eyes', () => {
    expect(face.corner[61]).toBeLessThan(-0.9)
    expect(face.corner[291]).toBeGreaterThan(0.9)
    expect(face.corner[10]).toBeCloseTo(0, 3) // forehead unaffected
    expect(face.brow[105]).toBeCloseTo(1, 2)
    expect(face.brow[159]).toBeLessThan(0.15) // upper lid barely affected
    expect(face.browInner[107]).toBeCloseTo(1, 2)
  })
  it('centers eye-local coordinates on each eye', () => {
    const at = (i) => [face.eyeLocal[i * 2], face.eyeLocal[i * 2 + 1]]
    expect(Math.abs(at(33)[0])).toBeGreaterThan(0.8) // corners near ±1
    expect(Math.abs(at(133)[0])).toBeGreaterThan(0.8)
    expect(Math.abs(at(159)[0])).toBeLessThan(0.3) // top of lid near center
  })
})

describe('controller hooks', () => {
  it('reports Hermes events and sets tone per sentence', async () => {
    const store = createFaceStore()
    const drive = { speechPulse: 0, speaking: false, micLevel: 0, word: null, wordSerial: 0 }
    const timers = { setTimeout: (f) => setTimeout(f, 1), setInterval, clearTimeout, clearInterval }
    const speaker = new Speaker({ drive, synth: null, ttsEnabled: () => false, timers })
    const events = [], tones = []
    store.subscribe((s, p) => s.tone !== p.tone && tones.push(s.tone))
    const stream = async function* () {
      yield { type: 'reasoning', text: '…' }
      yield { type: 'tool', name: 'terminal' }
      for (const t of 'The tests passed. Unfortunately the deploy failed. '.match(/\S+\s*/g)) yield { type: 'content', text: t }
      yield { type: 'done' }
    }
    const convo = createConversation({ store, speaker, stream, onEvent: (t) => events.push(t) })
    await convo.send('status?')
    expect(events[0]).toBe('send')
    expect(events).toContain('reasoning')
    expect(events).toContain('tool')
    expect(events).toContain('content')
    expect(tones).toEqual(['positive', 'concerned'])
    expect(drive.wordSerial).toBeGreaterThan(5) // words were published for the mouth
  })
})
