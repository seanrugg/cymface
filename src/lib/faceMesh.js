// Builds an animatable face from MediaPipe's canonical face mesh (Apache 2.0,
// 468 vertices with UVs; see src/assets/mesh/LICENSE-MEDIAPIPE).
// The mesh is unrigged, so motion comes from per-vertex weights that the
// vertex shader reads: aJaw (how much a vertex follows the jaw) and aBlink
// (how far an upper-lid vertex travels down). The triangles that close the
// mouth are removed so the jaw can open.

// Landmark indices (0-based), from MediaPipe's face mesh topology.
export const INNER_LIP_UPPER = [78, 191, 80, 81, 82, 13, 312, 311, 310, 415, 308]
export const INNER_LIP_LOWER = [95, 88, 178, 87, 14, 317, 402, 318, 324]
const UPPER_LID_L = [246, 161, 160, 159, 158, 157, 173]
const UPPER_LID_R = [466, 388, 387, 386, 385, 384, 398]
const LID_CREASE_L = [247, 30, 29, 27, 28, 56, 190]
const LID_CREASE_R = [467, 260, 259, 257, 258, 286, 414]
const LOWER_LID_L = [33, 7, 163, 144, 145, 153, 154, 155, 133]
const LOWER_LID_R = [263, 249, 390, 373, 374, 380, 381, 382, 362]

/**
 * Parse the canonical OBJ into indexed arrays. Requires each `v` to map to a
 * single `vt` (true for this asset) so vertices stay shared and normals smooth.
 */
export function parseFaceOBJ(text) {
  const pos = []
  const uv = []
  const faces = []
  for (const line of text.split('\n')) {
    const p = line.trim().split(/\s+/)
    if (p[0] === 'v') pos.push(+p[1], +p[2], +p[3])
    else if (p[0] === 'vt') uv.push(+p[1], +p[2])
    else if (p[0] === 'f') faces.push(p.slice(1).map((q) => q.split('/').map((n) => parseInt(n, 10) - 1)))
  }
  const n = pos.length / 3
  const uvs = new Float32Array(n * 2)
  const seen = new Int32Array(n).fill(-1)
  const indices = []
  for (const f of faces) {
    if (f.length !== 3) throw new Error(`Expected triangles, got ${f.length}-gon`)
    for (const [vi, ti] of f) {
      if (seen[vi] !== -1 && seen[vi] !== ti) throw new Error(`Vertex ${vi} maps to more than one UV`)
      seen[vi] = ti
      uvs[vi * 2] = uv[ti * 2]
      uvs[vi * 2 + 1] = uv[ti * 2 + 1]
    }
    indices.push(f[0][0], f[1][0], f[2][0])
  }
  return { positions: new Float32Array(pos), uvs, indices, vertexCount: n }
}

/** Remove triangles whose three corners are all on the inner lip line (the closed mouth). */
export function openMouth(indices) {
  return splitMouth(indices).face
}

/** Split into the face and the triangles that closed the mouth (reused as the mouth cavity). */
export function splitMouth(indices) {
  const lip = new Set([...INNER_LIP_UPPER, ...INNER_LIP_LOWER])
  const face = []
  const mouth = []
  for (let i = 0; i < indices.length; i += 3) {
    const a = indices[i], b = indices[i + 1], c = indices[i + 2]
    ;(lip.has(a) && lip.has(b) && lip.has(c) ? mouth : face).push(a, b, c)
  }
  return { face, mouth }
}

export const OUTER_LIP = [61, 185, 40, 39, 37, 0, 267, 269, 270, 409, 291, 146, 91, 181, 84, 17, 314, 405, 321, 375]

const smoothstep = (e0, e1, x) => {
  const t = Math.min(1, Math.max(0, (x - e0) / (e1 - e0)))
  return t * t * (3 - 2 * t)
}

/** Per-vertex jaw and blink weights. Positions are in the OBJ's units (cm). */
export function rigWeights(positions, vertexCount) {
  const jaw = new Float32Array(vertexCount)
  const blink = new Float32Array(vertexCount)
  const lowerLip = new Set(INNER_LIP_LOWER)
  const upperLip = new Set(INNER_LIP_UPPER)
  for (let i = 0; i < vertexCount; i++) {
    const x = positions[i * 3]
    const y = positions[i * 3 + 1]
    // Below the mouth line follows the jaw; fade out toward the ears.
    let w = smoothstep(-4.1, -5.0, y) * (1 - smoothstep(4.8, 7.2, Math.abs(x)))
    if (lowerLip.has(i)) w = Math.max(w, 0.85)
    if (upperLip.has(i)) w = 0
    jaw[i] = w
  }
  // Each upper-lid vertex drops to the lower-lid point nearest in x, so the eye
  // closes fully in the middle and only slightly at the corners.
  const X = (i) => positions[i * 3]
  const Y = (i) => positions[i * 3 + 1]
  const nearestX = (i, set) => set.reduce((best, j) => (Math.abs(X(j) - X(i)) < Math.abs(X(best) - X(i)) ? j : best))
  const rigLid = (upper, lower, crease) => {
    for (const i of upper) blink[i] = Math.max(0, Y(i) - Y(nearestX(i, lower)))
    for (const i of crease) blink[i] = blink[nearestX(i, upper)] * 0.45
  }
  rigLid(UPPER_LID_L, LOWER_LID_L, LID_CREASE_L)
  rigLid(UPPER_LID_R, LOWER_LID_R, LID_CREASE_R)
  // Eye glow: 1 on the lid rings, so the triangles between them light up.
  const eye = new Float32Array(vertexCount)
  for (const i of [...UPPER_LID_L, ...LOWER_LID_L, ...UPPER_LID_R, ...LOWER_LID_R]) eye[i] = 1

  // Eye-local coordinates (unit ≈ half the eye's width) so the fragment
  // shader can draw an iris and pupil that move with gaze.
  const eyeLocal = new Float32Array(vertexCount * 2)
  const eyeFrame = (ring, outer, inner) => {
    const cx = ring.reduce((s, i) => s + X(i), 0) / ring.length
    const cy = ring.reduce((s, i) => s + Y(i), 0) / ring.length
    return { cx, cy, hw: Math.abs(X(outer) - X(inner)) / 2 }
  }
  const eL = eyeFrame([...UPPER_LID_L, ...LOWER_LID_L], 33, 133)
  const eR = eyeFrame([...UPPER_LID_R, ...LOWER_LID_R], 263, 362)
  for (let i = 0; i < vertexCount; i++) {
    const e = X(i) < 0 ? eL : eR
    eyeLocal[i * 2] = (X(i) - e.cx) / e.hw
    eyeLocal[i * 2 + 1] = (Y(i) - e.cy) / e.hw
  }

  // Expression weights: Gaussian falloff around landmarks.
  const gauss = (i, anchors, sigma) => {
    let best = 0
    for (const a of anchors) {
      const dx = X(i) - X(a), dy = Y(i) - Y(a), dz = positions[i * 3 + 2] - positions[a * 3 + 2]
      best = Math.max(best, Math.exp(-(dx * dx + dy * dy + dz * dz) / (2 * sigma * sigma)))
    }
    return best
  }
  const corner = new Float32Array(vertexCount) // signed: + right corner, − left corner
  const brow = new Float32Array(vertexCount)
  const browInner = new Float32Array(vertexCount)
  for (let i = 0; i < vertexCount; i++) {
    corner[i] = Math.sign(X(i)) * gauss(i, [X(i) < 0 ? 61 : 291], 1.1)
    brow[i] = gauss(i, X(i) < 0 ? BROW_L : BROW_R, 0.9)
    browInner[i] = gauss(i, X(i) < 0 ? [107, 66] : [336, 296], 0.8)
    if (upperLip.has(i) || lowerLip.has(i)) corner[i] *= 0.6 // keep the lip line coherent
  }
  // Lips: kept solid on translucent skin so the mouth reads clearly.
  const lip = new Float32Array(vertexCount)
  const lipIdx = [...OUTER_LIP, ...INNER_LIP_UPPER, ...INNER_LIP_LOWER]
  for (let i = 0; i < vertexCount; i++) lip[i] = gauss(i, lipIdx, 0.45)
  return { jaw, blink, eye, eyeLocal, corner, brow, browInner, lip }
}

const BROW_L = [70, 63, 105, 66, 107]
const BROW_R = [300, 293, 334, 296, 336]


/**
 * Vertices on the face's outer border: edges used by only one triangle,
 * leaving out the mouth opening (inner lips), which is not part of the outline.
 */
export function outlineVertices(indices) {
  const count = new Map()
  for (let i = 0; i < indices.length; i += 3) {
    for (const [a, b] of [[indices[i], indices[i + 1]], [indices[i + 1], indices[i + 2]], [indices[i + 2], indices[i]]]) {
      const k = a < b ? `${a},${b}` : `${b},${a}`
      count.set(k, (count.get(k) ?? 0) + 1)
    }
  }
  const lip = new Set([...INNER_LIP_UPPER, ...INNER_LIP_LOWER])
  const out = new Set()
  for (const [k, n] of count) {
    if (n !== 1) continue
    const [a, b] = k.split(',').map(Number)
    if (lip.has(a) && lip.has(b)) continue
    out.add(a)
    out.add(b)
  }
  return out
}

/** Distance (cm) from each vertex to the nearest outline vertex: 0 on the border. */
export function edgeDistance(positions, vertexCount, outline) {
  const ids = [...outline]
  const d = new Float32Array(vertexCount)
  for (let i = 0; i < vertexCount; i++) {
    let best = Infinity
    for (const j of ids) {
      const dx = positions[i * 3] - positions[j * 3], dy = positions[i * 3 + 1] - positions[j * 3 + 1], dz = positions[i * 3 + 2] - positions[j * 3 + 2]
      best = Math.min(best, dx * dx + dy * dy + dz * dz)
    }
    d[i] = Math.sqrt(best)
  }
  return d
}

/** Everything the renderer needs, as plain typed arrays (no three.js dependency). */
export function buildFace(objText) {
  const { positions, uvs, indices, vertexCount } = parseFaceOBJ(objText)
  const rig = rigWeights(positions, vertexCount)
  const { face, mouth } = splitMouth(indices)
  const edge = edgeDistance(positions, vertexCount, outlineVertices(face))
  return { positions, uvs, indices: face, mouthIndices: mouth, ...rig, edge, vertexCount }
}
