// A small spiking network laid over the face surface.
//
// Neurons are spread evenly over the mesh (farthest-point sampling) and wired
// to their nearest neighbors. Each neuron integrates input with leak; when it
// crosses threshold it fires, flashes, and sends spikes along its connections.
// Spikes travel at a finite speed, so activity is visible as packets moving
// across the face. Hermes' activity injects stimulus by region (see
// REGION_ANCHORS), so what you see tracks what the agent is doing.

/**
 * @param {object} o
 * @param {Float32Array} o.positions  mesh positions (xyz per vertex)
 * @param {Float32Array} o.normals    mesh normals
 * @param {Set<number>}  [o.exclude]  vertex indices not to place neurons on
 */
export function buildNetwork({ positions, normals, exclude = new Set(), count = 140, k = 3, maxDist = 3.4, offset = 0.3, seed = 151 }) {
  const n = positions.length / 3
  const P = (i) => [positions[i * 3], positions[i * 3 + 1], positions[i * 3 + 2]]
  const d2 = (a, b) => (a[0] - b[0]) ** 2 + (a[1] - b[1]) ** 2 + (a[2] - b[2]) ** 2

  // Farthest-point sampling for even coverage.
  const candidates = []
  for (let i = 0; i < n; i++) if (!exclude.has(i)) candidates.push(i)
  const minD = new Float64Array(n).fill(Infinity)
  const chosen = [exclude.has(seed) ? candidates[0] : seed]
  while (chosen.length < Math.min(count, candidates.length)) {
    const last = P(chosen[chosen.length - 1])
    let best = -1, bestD = -1
    for (const c of candidates) {
      minD[c] = Math.min(minD[c], d2(P(c), last))
      if (minD[c] > bestD) {
        bestD = minD[c]
        best = c
      }
    }
    chosen.push(best)
  }

  const neurons = chosen.map((src) => {
    const p = P(src)
    return { src, pos: [0, 1, 2].map((j) => p[j] + normals[src * 3 + j] * offset) }
  })

  // k nearest neighbors within maxDist, undirected, deduplicated.
  const key = new Set()
  const edges = []
  neurons.forEach((a, ai) => {
    neurons
      .map((b, bi) => [bi, d2(a.pos, b.pos)])
      .filter(([bi, d]) => bi !== ai && d <= maxDist * maxDist)
      .sort((x, y) => x[1] - y[1])
      .slice(0, k)
      .forEach(([bi, d]) => {
        const kk = ai < bi ? `${ai}-${bi}` : `${bi}-${ai}`
        if (key.has(kk)) return
        key.add(kk)
        edges.push({ a: Math.min(ai, bi), b: Math.max(ai, bi), len: Math.sqrt(d) })
      })
  })
  const adj = neurons.map(() => [])
  edges.forEach((e, ei) => {
    adj[e.a].push({ edge: ei, to: e.b })
    adj[e.b].push({ edge: ei, to: e.a })
  })
  return { neurons, edges, adj }
}

export class NeuralSim {
  constructor(net, { maxSpikes = 700, speed = 7, transmit = 0.5, refractory = 0.3, leak = 1.6, rng = Math.random } = {}) {
    this.net = net
    const N = net.neurons.length
    this.potential = new Float32Array(N)
    this.flash = new Float32Array(N) // 1 at fire, decays
    this.lastFire = new Float32Array(N).fill(-10)
    this.edgeGlow = new Float32Array(net.edges.length)
    this.spikes = [] // { edge, from, to, t }
    Object.assign(this, { maxSpikes, speed, transmit, refractory, leak, rng })
    this.time = 0
    this.fireCount = 0
  }

  /** Excite `count` neurons near a point (mesh units). */
  stimulateNear(point, count = 3, strength = 1.2) {
    const ranked = this.net.neurons
      .map((nr, i) => [i, (nr.pos[0] - point[0]) ** 2 + (nr.pos[1] - point[1]) ** 2 + (nr.pos[2] - point[2]) ** 2])
      .sort((a, b) => a[1] - b[1])
      .slice(0, Math.max(count * 2, 4))
    for (let c = 0; c < count; c++) {
      const [i] = ranked[Math.floor(this.rng() * ranked.length)]
      this.potential[i] += strength
    }
  }

  /** Advance the simulation. `spontaneous` = fires per neuron per second. */
  step(dt, { spontaneous = 0.02 } = {}) {
    this.time += dt
    const { potential, flash, lastFire, edgeGlow, net } = this
    const decayP = Math.exp(-this.leak * dt)
    const decayF = Math.exp(-5 * dt)
    const decayE = Math.exp(-2.5 * dt)

    for (let e = 0; e < edgeGlow.length; e++) edgeGlow[e] *= decayE

    // Move spikes; deliver arrivals.
    const keep = []
    for (const s of this.spikes) {
      s.t += (this.speed * dt) / net.edges[s.edge].len
      edgeGlow[s.edge] = Math.max(edgeGlow[s.edge], 0.9)
      if (s.t >= 1) potential[s.to] += 0.6
      else keep.push(s)
    }
    this.spikes = keep

    for (let i = 0; i < potential.length; i++) {
      flash[i] *= decayF
      if (spontaneous > 0 && this.rng() < spontaneous * dt) potential[i] += 1.1
      if (potential[i] >= 1 && this.time - lastFire[i] > this.refractory) {
        this.fire(i)
      } else {
        potential[i] *= decayP
      }
    }
  }

  fire(i) {
    this.flash[i] = 1
    this.potential[i] = 0
    this.lastFire[i] = this.time
    this.fireCount++
    for (const { edge, to } of this.net.adj[i]) {
      if (this.spikes.length >= this.maxSpikes) break
      if (this.rng() < this.transmit) this.spikes.push({ edge, from: i, to, t: 0 })
    }
  }
}

/** Deterministic RNG for tests. */
export function mulberry32(a) {
  return () => {
    a |= 0
    a = (a + 0x6d2b79f5) | 0
    let t = Math.imul(a ^ (a >>> 15), 1 | a)
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
}
