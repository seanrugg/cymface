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
  it('offers only the translucent skins, each with the colors the shader needs', () => {
    expect(Object.keys(SKINS)).toEqual(['obsidian', 'frosted', 'chrome'])
    for (const k of Object.values(SKINS)) for (const c of ['base', 'rim']) expect(k[c]).toMatch(/^#[0-9a-f]{6}$/i)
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

describe('cymatic styles', () => {
  it('lists Fluid, Crystalline, Sand, Plasma and Mixed, keeping the saved numbers', async () => {
    const { STYLES, MIXED } = await import('../src/store/useFaceStore.js')
    expect(STYLES.map((s) => s.label)).toEqual(['Fluid', 'Crystalline', 'Sand', 'Plasma', 'Mixed'])
    expect(STYLES.find((s) => s.label === 'Fluid').id).toBe(0)
    expect(STYLES.find((s) => s.label === 'Crystalline').id).toBe(1)
    expect(MIXED).toBe(2)
    expect(new Set(STYLES.map((s) => s.id)).size).toBe(5)
  })
  it('Mixed blends sum to 1, vary, and reach every style', async () => {
    const { randomBlend } = await import('../src/store/useFaceStore.js')
    const leaders = new Set()
    let seed = 7
    const rand = () => ((seed = (seed * 16807) % 2147483647) / 2147483647)
    for (let i = 0; i < 200; i++) {
      const { weights, ripple } = randomBlend(rand)
      expect(weights).toHaveLength(4)
      expect(weights.reduce((a, b) => a + b, 0)).toBeCloseTo(1, 6)
      expect(Math.max(...weights)).toBeGreaterThan(0.4) // one style leads
      expect(ripple).toBeGreaterThanOrEqual(0)
      leaders.add(weights.indexOf(Math.max(...weights)))
    }
    expect(leaders.size).toBe(4)
  })
})
