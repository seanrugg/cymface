import { describe, it, expect } from 'vitest'
import { readFileSync } from 'node:fs'
import { wordShapes, visemeAt, wordDuration } from '../src/lib/visemes.js'
import { readTone } from '../src/lib/affect.js'
import { buildNetwork, NeuralSim, mulberry32 } from '../src/lib/neural.js'
import { buildFace } from '../src/lib/faceMesh.js'
import { createFaceStore } from '../src/store/useFaceStore.js'
import { createConversation } from '../src/lib/conversation.js'
import { Speaker } from '../src/lib/speech.js'

const face = buildFace(readFileSync(new URL('../src/assets/mesh/canonical_face_model.obj', import.meta.url), 'utf8'))

// Smooth per-vertex normals without three.js.
function normalsOf(f) {
  const n = new Float32Array(f.positions.length)
  const P = (i) => [f.positions[i * 3], f.positions[i * 3 + 1], f.positions[i * 3 + 2]]
  for (let t = 0; t < f.indices.length; t += 3) {
    const [a, b, c] = [f.indices[t], f.indices[t + 1], f.indices[t + 2]].map(P)
    const u = [b[0] - a[0], b[1] - a[1], b[2] - a[2]], v = [c[0] - a[0], c[1] - a[1], c[2] - a[2]]
    const cr = [u[1] * v[2] - u[2] * v[1], u[2] * v[0] - u[0] * v[2], u[0] * v[1] - u[1] * v[0]]
    for (const i of [f.indices[t], f.indices[t + 1], f.indices[t + 2]]) for (let j = 0; j < 3; j++) n[i * 3 + j] += cr[j]
  }
  for (let i = 0; i < n.length; i += 3) {
    const l = Math.hypot(n[i], n[i + 1], n[i + 2]) || 1
    n[i] /= l; n[i + 1] /= l; n[i + 2] /= l
  }
  return n
}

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

describe('neural network', () => {
  const exclude = new Set()
  for (let i = 0; i < face.vertexCount; i++) if (face.eye[i] > 0) exclude.add(i)
  const net = buildNetwork({ positions: face.positions, normals: normalsOf(face), exclude })

  it('covers the face with connected neurons', () => {
    expect(net.neurons.length).toBe(140)
    expect(net.edges.length).toBeGreaterThan(200)
    expect(net.adj.every((a) => a.length > 0)).toBe(true)
    const ys = net.neurons.map((n) => n.pos[1])
    expect(Math.min(...ys)).toBeLessThan(-7) // reaches the chin
    expect(Math.max(...ys)).toBeGreaterThan(6) // and the forehead
  })

  it('fires and sends spikes when stimulated', () => {
    const sim = new NeuralSim(net, { rng: mulberry32(1) })
    sim.stimulateNear([0, 6.5, 5], 4, 1.5)
    let maxSpikes = 0
    for (let i = 0; i < 30; i++) {
      sim.step(1 / 60, { spontaneous: 0 })
      maxSpikes = Math.max(maxSpikes, sim.spikes.length)
    }
    expect(sim.fireCount).toBeGreaterThanOrEqual(4)
    expect(maxSpikes).toBeGreaterThan(0)
  })

  it('cascades die out instead of running away', () => {
    const sim = new NeuralSim(net, { rng: mulberry32(7) })
    for (const y of [6, 0, -4]) sim.stimulateNear([0, y, 5], 8, 2)
    for (let i = 0; i < 60 * 12; i++) sim.step(1 / 60, { spontaneous: 0 })
    expect(sim.spikes.length).toBe(0)
    expect(sim.fireCount).toBeLessThan(net.neurons.length * 6)
  })

  it('is busy while thinking and calm when idle', () => {
    const rate = (r) => {
      const sim = new NeuralSim(net, { rng: mulberry32(3) })
      for (let i = 0; i < 60 * 5; i++) sim.step(1 / 60, { spontaneous: r })
      return sim.fireCount / 5
    }
    expect(rate(0.4)).toBeGreaterThan(rate(0.025) * 6)
  })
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
