// Approximate mouth shapes from spelling. Browser TTS gives word boundaries
// but no phonemes, so each word is spread over an estimated duration and its
// letters mapped to three mouth controls:
//   open  — jaw opening, 0..1
//   wide  — lips spread (ee, i), 0..1
//   round — lips rounded / pushed forward (oo, o, w), 0..1
// It reads as speech; it is not phoneme-accurate. A viseme-capable TTS can
// replace wordShapes() later without touching the renderer.

const SHAPES = {
  a: { open: 0.95, wide: 0.35, round: 0 },
  e: { open: 0.55, wide: 0.75, round: 0 },
  i: { open: 0.4, wide: 0.9, round: 0 },
  y: { open: 0.35, wide: 0.8, round: 0 },
  o: { open: 0.7, wide: 0, round: 0.85 },
  u: { open: 0.3, wide: 0, round: 1 },
  w: { open: 0.2, wide: 0, round: 1 },
  m: { open: 0, wide: 0.1, round: 0 },
  b: { open: 0, wide: 0.1, round: 0 },
  p: { open: 0, wide: 0.1, round: 0 },
  f: { open: 0.12, wide: 0.35, round: 0 },
  v: { open: 0.12, wide: 0.35, round: 0 },
}
const CONSONANT = { open: 0.28, wide: 0.4, round: 0 }
const REST = { open: 0, wide: 0, round: 0 }

/** Mouth keyframes for a word: one per letter group (digraphs merged). */
export function wordShapes(word) {
  const w = word.toLowerCase().replace(/[^a-z0-9]/g, '')
  if (!w) return [REST]
  const out = []
  for (let i = 0; i < w.length; i++) {
    const two = w.slice(i, i + 2)
    if (two === 'oo' || two === 'ou' || two === 'ew') { out.push(SHAPES.u); i++; continue }
    if (two === 'ee' || two === 'ea') { out.push(SHAPES.i); i++; continue }
    if (two === 'th' || two === 'sh' || two === 'ch') { out.push({ open: 0.22, wide: 0.3, round: two === 'th' ? 0 : 0.4 }); i++; continue }
    if (/[0-9]/.test(w[i])) { out.push(SHAPES.e); continue }
    out.push(SHAPES[w[i]] ?? CONSONANT)
  }
  // Drop silent final 'e' ("make") so the mouth doesn't open on it.
  if (w.length > 2 && w.endsWith('e') && !/[aeiou]e$/.test(w)) out.pop()
  return out.length ? out : [REST]
}

/** Seconds a word takes at a normal speaking rate. */
export function wordDuration(word) {
  const n = word.replace(/[^a-z0-9]/gi, '').length
  return Math.min(0.9, Math.max(0.16, n * 0.062))
}

/**
 * Mouth target `elapsed` seconds into a word. Eases between keyframes and
 * relaxes toward rest after the word ends.
 */
export function visemeAt(shapes, duration, elapsed) {
  if (elapsed < 0) return REST
  if (elapsed >= duration) {
    const fade = Math.max(0, 1 - (elapsed - duration) / 0.12)
    const last = shapes[shapes.length - 1]
    return { open: last.open * fade, wide: last.wide * fade, round: last.round * fade }
  }
  const f = (elapsed / duration) * shapes.length
  const i = Math.min(shapes.length - 1, Math.floor(f))
  const j = Math.min(shapes.length - 1, i + 1)
  const t = f - i
  const s = t * t * (3 - 2 * t)
  const a = shapes[i], b = shapes[j]
  return { open: a.open + (b.open - a.open) * s, wide: a.wide + (b.wide - a.wide) * s, round: a.round + (b.round - a.round) * s }
}
