// A volumetric "brain" behind the face, inside the head.
//
// Neurons fill an ellipsoid behind the face surface (never in front of it),
// split into regions that stand for what the agent is doing. Each region is a
// display metaphor, not neuroscience: it maps Hermes' activity to a place and
// a color, the visual version of a "Reasoning…" or "Using terminal" line.

export const REGIONS = {
  prefrontal: { label: 'Reasoning', detail: 'planning and reasoning', color: '#b07cff' },
  temporal: { label: 'Language', detail: 'writing the reply', color: '#35d0ff' },
  broca: { label: 'Speech', detail: 'speaking', color: '#ffc23d' },
  parietal: { label: 'Action', detail: 'running tools', color: '#ff8a3d' },
  occipital: { label: 'Perception', detail: 'reading input, files and the web', color: '#4dff9a' },
  limbic: { label: 'Memory', detail: 'memory and skills', color: '#ff5fb8' },
  cerebellum: { label: 'Autonomic', detail: 'idle background', color: '#4a7dff' },
}
export const REGION_IDS = Object.keys(REGIONS)

/** Which region a Hermes tool call lights up, by tool name. */
export function regionForTool(name = '') {
  const n = name.toLowerCase()
  if (/memory|session|skill|recall|history/.test(n)) return 'limbic'
  if (/todo|plan|delegate|subagent|clarify|think/.test(n)) return 'prefrontal'
  if (/speech|tts|voice|send_message|speak/.test(n)) return 'broca'
  if (/terminal|shell|exec|code|process|patch|write|edit|create|delete|move|cron|run/.test(n)) return 'parietal'
  if (/read|search|grep|find|web|brows|fetch|extract|vision|image|look|list/.test(n)) return 'occipital'
  return 'parietal'
}

export const CENTER = [0, 2.4, -0.8]
export const RADII = [6.3, 5.0, 4.7]

/**
 * z of the face surface at (x, y), from the face mesh positions; -Infinity
 * outside the face's silhouette. Used to keep the brain behind the face.
 */
export function faceSurface(facePositions, cell = 0.6) {
  const front = new Map()
  for (let i = 0; i < facePositions.length; i += 3) {
    const key = `${Math.round(facePositions[i] / cell)},${Math.round(facePositions[i + 1] / cell)}`
    front.set(key, Math.max(front.get(key) ?? -Infinity, facePositions[i + 2]))
  }
  return (x, y) => {
    let z = -Infinity
    const cx = Math.round(x / cell), cy = Math.round(y / cell)
    for (let dx = -2; dx <= 2; dx++) for (let dy = -2; dy <= 2; dy++) z = Math.max(z, front.get(`${cx + dx},${cy + dy}`) ?? -Infinity)
    return z
  }
}

/**
 * A loose brain shape inside the head: two hemispheres (a fissure down the
 * middle), flattened at the front so it sits behind the face, never through
 * it. Returns positions/normals/indices of a UV sphere deformed in place.
 */
export function buildBrainShell({ facePositions, gap = 0.7, segments = 72, rings = 48 }) {
  const faceZ = faceSurface(facePositions)
  const pos = []
  const nrm = []
  for (let r = 0; r <= rings; r++) {
    const v = r / rings, theta = v * Math.PI
    for (let s = 0; s <= segments; s++) {
      const u = s / segments, phi = u * Math.PI * 2
      const n = [Math.sin(theta) * Math.cos(phi), Math.cos(theta), Math.sin(theta) * Math.sin(phi)]
      let x = n[0] * RADII[0] * 0.98, y = n[1] * RADII[1] * 0.98, z = n[2] * RADII[2] * 0.98
      // Hemispheres: pull the top midline in to make the longitudinal fissure.
      const top = Math.max(0, n[1] + 0.1)
      x += Math.sign(x || 1) * 0.35 * Math.exp(-(x * x) / 0.8) * top
      y -= 0.9 * Math.exp(-(x * x) / 0.6) * top
      // Flatter underside, like a brain rather than an egg.
      if (n[1] < -0.3) y *= 0.85
      x += CENTER[0]
      y += CENTER[1]
      z += CENTER[2]
      const limit = faceZ(x, y) - gap
      if (Number.isFinite(limit) && z > limit) z = limit
      pos.push(x, y, z)
      nrm.push(n[0], n[1], n[2])
    }
  }
  const idx = []
  for (let r = 0; r < rings; r++) {
    for (let s = 0; s < segments; s++) {
      const a = r * (segments + 1) + s, b = a + segments + 1
      idx.push(a, b, a + 1, b, b + 1, a + 1)
    }
  }
  return { positions: new Float32Array(pos), normals: new Float32Array(nrm), indices: idx }
}

/**
 * Rings of light that radiate from where the brain is active, out across
 * the skin. Fixed-size bank, oldest slot reused; one pulse per region at a
 * time limit so a busy region doesn't flood the face.
 */
export class PulseBank {
  constructor(size = 8, { life = 2.4, minGap = 0.35 } = {}) {
    this.size = size
    this.life = life
    this.minGap = minGap
    this.slots = Array.from({ length: size }, () => ({ origin: [0, 0, 0], color: [0, 0, 0], born: -1e9, strength: 0 }))
    this.last = {}
    this.next = 0
  }

  emit(region, origin, color, strength, now) {
    if (now - (this.last[region] ?? -1e9) < this.minGap) return false
    this.last[region] = now
    const s = this.slots[this.next]
    this.next = (this.next + 1) % this.size
    s.origin = origin
    s.color = color
    s.born = now
    s.strength = strength
    return true
  }

  /** Age of each slot in seconds (> life means inactive). */
  ages(now) {
    return this.slots.map((s) => now - s.born)
  }
}

/** Region of a point, from its position in the brain ellipsoid. */
export function regionAt(p) {
  const u = [0, 1, 2].map((i) => (p[i] - CENTER[i]) / RADII[i])
  const r = Math.hypot(u[0], u[1], u[2])
  if (r < 0.42) return 'limbic'
  if (u[2] < -0.15 && u[1] < -0.4) return 'cerebellum'
  if (u[2] > 0.25 && u[1] < -0.15) return 'broca'
  if (u[2] > 0.3) return 'prefrontal'
  if (Math.abs(u[0]) > 0.55 && u[1] < 0.25) return 'temporal'
  if (u[2] < -0.4) return 'occipital'
  return 'parietal'
}

/**
 * @param {object} o
 * @param {Float32Array} o.facePositions  face mesh positions (cm)
 * @param {() => number} o.rng
 */
export function buildBrain({ facePositions, count = 420, k = 4, maxDist = 2.4, rng = Math.random, gap = 1.2 }) {
  // Neurons sit inside the brain shell, which sits behind the face.
  const faceZ = faceSurface(facePositions)

  const neurons = []
  let guard = 0
  while (neurons.length < count && guard++ < count * 200) {
    const u = [rng() * 2 - 1, rng() * 2 - 1, rng() * 2 - 1]
    if (u[0] ** 2 + u[1] ** 2 + u[2] ** 2 > 1) continue
    const p = [0, 1, 2].map((i) => CENTER[i] + u[i] * RADII[i] * 0.88) // inside the shell
    if (Math.abs(p[0]) < 0.3 && u[1] > -0.1) continue // longitudinal fissure between hemispheres
    if (p[2] > faceZ(p[0], p[1]) - gap) continue // behind the face, never through it
    neurons.push({ pos: p, region: regionAt(p) })
  }

  const d2 = (a, b) => (a[0] - b[0]) ** 2 + (a[1] - b[1]) ** 2 + (a[2] - b[2]) ** 2
  const key = new Set()
  const edges = []
  const addEdge = (a, b) => {
    const kk = a < b ? `${a}-${b}` : `${b}-${a}`
    if (a === b || key.has(kk)) return
    key.add(kk)
    edges.push({ a: Math.min(a, b), b: Math.max(a, b), len: Math.sqrt(d2(neurons[a].pos, neurons[b].pos)) })
  }
  // Local wiring.
  neurons.forEach((n, i) => {
    neurons
      .map((m, j) => [j, d2(n.pos, m.pos)])
      .filter(([j, d]) => j !== i && d <= maxDist * maxDist)
      .sort((x, y) => x[1] - y[1])
      .slice(0, k)
      .forEach(([j]) => addEdge(i, j))
  })
  // Long-range tracts: every region talks to the prefrontal hub.
  const byRegion = Object.fromEntries(REGION_IDS.map((r) => [r, []]))
  neurons.forEach((n, i) => byRegion[n.region].push(i))
  const pf = byRegion.prefrontal
  for (const r of REGION_IDS) {
    if (r === 'prefrontal' || !byRegion[r].length || !pf.length) continue
    for (let t = 0; t < 4; t++) addEdge(byRegion[r][Math.floor(rng() * byRegion[r].length)], pf[Math.floor(rng() * pf.length)])
  }
  const adj = neurons.map(() => [])
  edges.forEach((e, ei) => {
    adj[e.a].push({ edge: ei, to: e.b })
    adj[e.b].push({ edge: ei, to: e.a })
  })
  // Per region: centroid (inside) and the point on the skin in front of it,
  // where its glow shows through and its pulses start.
  const centroid = {}
  const surface = {}
  for (const r of REGION_IDS) {
    const ids = byRegion[r]
    if (!ids.length) continue
    const c = [0, 1, 2].map((j) => ids.reduce((s, i) => s + neurons[i].pos[j], 0) / ids.length)
    centroid[r] = c
    const z = faceZ(c[0], c[1])
    surface[r] = [c[0], c[1], Number.isFinite(z) ? z : c[2] + 3]
  }
  return { neurons, edges, adj, byRegion, centroid, surface }
}
