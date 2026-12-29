import { describe, it, expect } from 'vitest'
import { readFileSync } from 'node:fs'
import { parseFaceOBJ, buildFace, INNER_LIP_UPPER, INNER_LIP_LOWER } from '../src/lib/faceMesh.js'

const obj = readFileSync(new URL('../src/assets/mesh/canonical_face_model.obj', import.meta.url), 'utf8')

describe('face mesh', () => {
  const raw = parseFaceOBJ(obj)
  const face = buildFace(obj)
  const P = (i) => [face.positions[i * 3], face.positions[i * 3 + 1], face.positions[i * 3 + 2]]

  it('parses the MediaPipe canonical mesh as an indexed mesh', () => {
    expect(raw.vertexCount).toBe(468)
    expect(raw.indices.length / 3).toBe(898)
    expect(Math.max(...raw.indices)).toBeLessThan(468)
    expect(raw.uvs.every((u) => u >= 0 && u <= 1)).toBe(true)
  })

  it('opens the mouth by removing only triangles inside the lip line', () => {
    const removed = (raw.indices.length - face.indices.length) / 3
    expect(removed).toBeGreaterThan(10)
    expect(removed).toBeLessThan(30)
    const lip = new Set([...INNER_LIP_UPPER, ...INNER_LIP_LOWER])
    for (let i = 0; i < face.indices.length; i += 3) {
      const tri = [face.indices[i], face.indices[i + 1], face.indices[i + 2]]
      expect(tri.every((v) => lip.has(v))).toBe(false)
    }
  })

  it('weights the jaw: chin moves, upper lip and forehead do not', () => {
    expect(face.jaw[152]).toBeCloseTo(1, 2) // chin
    expect(face.jaw[14]).toBeGreaterThanOrEqual(0.85) // lower inner lip
    expect(face.jaw[13]).toBe(0) // upper inner lip
    expect(face.jaw[10]).toBe(0) // forehead
    expect(face.jaw[1]).toBe(0) // nose tip
  })

  it('opening the jaw separates the lips (mirrors the vertex shader)', () => {
    const open = (i, amount) => {
      const [x, y, z] = P(i)
      const a = amount * 0.3, w = face.jaw[i], py = -1.0
      const ry = (y - py) * Math.cos(a) - z * Math.sin(a) + py
      return [x, y + (ry - y) * w]
    }
    const gap = (amt) => open(13, amt)[1] - open(14, amt)[1]
    expect(gap(1)).toBeGreaterThan(gap(0) + 1.0) // > 1 cm wider in mesh units
  })

  it('blinks only the eyelids', () => {
    expect(face.blink[159]).toBeCloseTo(0.67, 1) // center of left upper lid closes the full gap
    expect(face.blink[386]).toBeCloseTo(0.67, 1)
    expect(face.blink[145]).toBe(0) // lower lid stays
    expect(face.blink[13]).toBe(0)
    expect(face.blink.filter((b) => b > 0).length).toBe(28)
  })
})
