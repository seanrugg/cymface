import { describe, it, expect } from 'vitest'
import { readFileSync } from 'node:fs'
import { buildFace, OUTER_LIP } from '../src/lib/faceMesh.js'
import { buildBrain, buildBrainShell, faceSurface, PulseBank, REGION_IDS } from '../src/lib/brain.js'
import { mulberry32 } from '../src/lib/neural.js'

const face = buildFace(readFileSync(new URL('../src/assets/mesh/canonical_face_model.obj', import.meta.url), 'utf8'))

describe('mouth', () => {
  it('keeps the lips solid and the rest of the face translucent', () => {
    for (const i of OUTER_LIP) expect(face.lip[i]).toBeGreaterThan(0.9)
    expect(face.lip[10]).toBeLessThan(0.01) // forehead
    expect(face.lip[1]).toBeLessThan(0.05) // nose tip
  })
  it('keeps the triangles that closed the mouth as the cavity', () => {
    expect(face.mouthIndices.length / 3).toBeGreaterThan(10)
    expect(face.indices.length + face.mouthIndices.length).toBe(898 * 3)
  })
})

describe('brain shell', () => {
  const shell = buildBrainShell({ facePositions: face.positions })
  const faceZ = faceSurface(face.positions)
  it('sits entirely behind the face', () => {
    for (let i = 0; i < shell.positions.length; i += 3) {
      const z = faceZ(shell.positions[i], shell.positions[i + 1])
      if (Number.isFinite(z)) expect(shell.positions[i + 2]).toBeLessThanOrEqual(z - 0.69)
    }
  })
  it('has a fissure between the hemispheres', () => {
    // Highest point on the midline is lower than highest point off it.
    let mid = -Infinity, side = -Infinity
    for (let i = 0; i < shell.positions.length; i += 3) {
      const x = Math.abs(shell.positions[i]), y = shell.positions[i + 1]
      if (x < 0.2) mid = Math.max(mid, y)
      else if (x > 1 && x < 2) side = Math.max(side, y)
    }
    expect(side - mid).toBeGreaterThan(0.4)
  })
  it('contains the neurons', () => {
    const net = buildBrain({ facePositions: face.positions, rng: mulberry32(2) })
    let ys = shell.positions.filter((_, i) => i % 3 === 1)
    const top = Math.max(...ys)
    for (const n of net.neurons) expect(n.pos[1]).toBeLessThan(top)
    for (const r of REGION_IDS) expect(net.surface[r][2]).toBeGreaterThan(net.centroid[r][2]) // glow origin is in front
  })
})

describe('pulses radiating across the skin', () => {
  it('reuses the oldest slot and rate-limits each region', () => {
    const bank = new PulseBank(3, { minGap: 0.35 })
    expect(bank.emit('broca', [0, 0, 0], 'c', 1, 0)).toBe(true)
    expect(bank.emit('broca', [0, 0, 0], 'c', 1, 0.1)).toBe(false) // too soon
    expect(bank.emit('prefrontal', [1, 0, 0], 'c', 1, 0.1)).toBe(true)
    expect(bank.emit('broca', [0, 0, 0], 'c', 1, 0.5)).toBe(true)
    expect(bank.emit('limbic', [2, 0, 0], 'c', 1, 0.6)).toBe(true) // wraps to slot 0
    expect(bank.slots[0].origin).toEqual([2, 0, 0])
    expect(bank.ages(1).map((a) => +a.toFixed(1))).toEqual([0.4, 0.9, 0.5])
  })
})
