import { describe, it, expect } from 'vitest'
import { readFileSync } from 'node:fs'
import { buildFace, outlineVertices, INNER_LIP_UPPER, INNER_LIP_LOWER } from '../src/lib/faceMesh.js'
import { createFaceStore, SKINS, EDGES } from '../src/store/useFaceStore.js'

const face = buildFace(readFileSync(new URL('../src/assets/mesh/canonical_face_model.obj', import.meta.url), 'utf8'))

describe('face outline (for cymatic edges)', () => {
  const outline = outlineVertices(face.indices)
  it('is the outer oval, not the mouth or eyes', () => {
    expect(outline.size).toBeGreaterThan(25)
    for (const i of [...INNER_LIP_UPPER, ...INNER_LIP_LOWER]) expect(outline.has(i)).toBe(false)
    for (const i of [33, 133, 263, 362, 159, 386]) expect(outline.has(i)).toBe(false) // eye corners and lids
  })
  it('gives 0 on the border and grows inward', () => {
    for (const i of outline) expect(face.edge[i]).toBe(0)
    expect(face.edge[1]).toBeGreaterThan(5) // nose tip is well inside
    expect(face.edge.length).toBe(face.vertexCount)
  })
})

describe('appearance settings', () => {
  it('has male and female human skins with the colors the shader needs', () => {
    for (const id of ['humanM', 'humanF']) {
      const k = SKINS[id]
      expect(k.kind).toBe('human')
      for (const c of ['base', 'rim', 'lips', 'brows', 'iris']) expect(k[c]).toMatch(/^#[0-9a-f]{6}$/i)
      expect(Math.abs(k.morph)).toBe(1)
    }
    expect(SKINS.humanM.morph).toBe(-SKINS.humanF.morph)
    expect(['hermes', 'claude', 'gpt'].every((id) => SKINS[id].kind === 'glass')).toBe(true)
  })
  it('shows the brain and solid edges by default, and both are settable', () => {
    const store = createFaceStore()
    expect(store.getState().showBrain).toBe(true)
    expect(store.getState().edges).toBe('solid')
    store.getState().set({ showBrain: false, edges: 'cymatic' })
    expect(store.getState().showBrain).toBe(false)
    expect(Object.keys(EDGES)).toContain(store.getState().edges)
  })
})
