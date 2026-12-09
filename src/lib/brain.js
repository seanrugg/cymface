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

const CENTER = [0, 2.4, -0.8]
const RADII = [6.3, 5.0, 4.7]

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
export function buildBrain({ facePositions, count = 420, k = 4, maxDist = 2.4, rng = Math.random, gap = 0.9 }) {
  // Front limit: for each (x, y), the face surface z. Neurons must sit behind it.
  const cell = 0.6
  const front = new Map()
  for (let i = 0; i < facePositions.length; i += 3) {
    const key = `${Math.round(facePositions[i] / cell)},${Math.round(facePositions[i + 1] / cell)}`
    front.set(key, Math.max(front.get(key) ?? -Infinity, facePositions[i + 2]))
  }
  const faceZ = (x, y) => {
    let z = -Infinity
    const cx = Math.round(x / cell), cy = Math.round(y / cell)
    for (let dx = -2; dx <= 2; dx++) for (let dy = -2; dy <= 2; dy++) z = Math.max(z, front.get(`${cx + dx},${cy + dy}`) ?? -Infinity)
    return z // -Infinity outside the face silhouette
  }

  const neurons = []
  let guard = 0
  while (neurons.length < count && guard++ < count * 200) {
    const u = [rng() * 2 - 1, rng() * 2 - 1, rng() * 2 - 1]
    if (u[0] ** 2 + u[1] ** 2 + u[2] ** 2 > 1) continue
    const p = [0, 1, 2].map((i) => CENTER[i] + u[i] * RADII[i])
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
  return { neurons, edges, adj, byRegion }
}
