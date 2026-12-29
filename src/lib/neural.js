// A small spiking network (used for the brain behind the face; see brain.js).
//
// Each neuron integrates input with leak; when it crosses threshold it fires,
// flashes, and sends spikes along its connections. Spikes travel at a finite
// speed, so activity is visible as packets moving through the head.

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

  /** Excite `count` random neurons from a list of indices. */
  stimulateIndices(indices, count = 3, strength = 1.2) {
    if (!indices.length) return
    for (let c = 0; c < count; c++) this.potential[indices[Math.floor(this.rng() * indices.length)]] += strength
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

  /**
   * Advance the simulation. `spontaneous` = fires per neuron per second, either
   * one number or a per-neuron array. Neurons that fired this step are in `fired`.
   */
  step(dt, { spontaneous = 0.02 } = {}) {
    this.time += dt
    this.fired = []
    const perNeuron = typeof spontaneous !== 'number'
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
      const rate = perNeuron ? spontaneous[i] : spontaneous
      if (rate > 0 && this.rng() < rate * dt) potential[i] += 1.1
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
    this.fired?.push(i)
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
