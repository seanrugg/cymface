// Who is talking: compare an utterance's voice embedding with enrolled people.
//
// Each person is enrolled with a few spoken sentences; their profile is the
// normalized mean of those embeddings. A new utterance is matched by cosine
// similarity. It gets a name only if it is close enough to that person AND
// clearly closer than to anyone else; otherwise it is "unknown". Short or
// noisy utterances score lower, so the threshold errs toward "unknown"
// rather than putting words in the wrong person's mouth.
//
// Profiles are biometric data. They stay in this browser (localStorage) and
// are never sent to Hermes; only the name is.

export const MIN_SCORE = 0.45 // cosine similarity to accept a match
export const MIN_MARGIN = 0.08 // ...and lead over the next-best person
export const MIN_SECONDS = 0.8 // shorter clips are not identified

export function normalize(v) {
  let n = 0
  for (const x of v) n += x * x
  n = Math.sqrt(n) || 1
  return Array.from(v, (x) => x / n)
}

export function cosine(a, b) {
  let dot = 0, na = 0, nb = 0
  for (let i = 0; i < a.length; i++) {
    dot += a[i] * b[i]
    na += a[i] * a[i]
    nb += b[i] * b[i]
  }
  return dot / (Math.sqrt(na * nb) || 1)
}

export function centroid(vectors) {
  const sum = new Array(vectors[0].length).fill(0)
  for (const v of vectors) {
    const u = normalize(v)
    for (let i = 0; i < u.length; i++) sum[i] += u[i]
  }
  return normalize(sum)
}

export class SpeakerBook {
  /** @param {{ name: string, samples: number[][] }[]} people */
  constructor(people = []) {
    this.people = people.map((p) => ({ name: p.name, samples: p.samples.map((s) => Array.from(s)) }))
  }

  has(name) {
    return this.people.some((p) => p.name === name)
  }

  add(name, vector) {
    let p = this.people.find((x) => x.name === name)
    if (!p) this.people.push((p = { name, samples: [] }))
    p.samples.push(Array.from(vector))
    return p.samples.length
  }

  remove(name) {
    this.people = this.people.filter((p) => p.name !== name)
  }

  /**
   * @returns {{ name: string|null, score: number, runnerUp: number, scores: Record<string, number> }}
   */
  identify(vector, seconds = Infinity) {
    const scores = {}
    for (const p of this.people) if (p.samples.length) scores[p.name] = cosine(vector, centroid(p.samples))
    const ranked = Object.entries(scores).sort((a, b) => b[1] - a[1])
    const [best, second] = ranked
    const score = best?.[1] ?? 0
    const runnerUp = second?.[1] ?? -1
    const ok = best && seconds >= MIN_SECONDS && score >= MIN_SCORE && score - runnerUp >= MIN_MARGIN
    return { name: ok ? best[0] : null, score, runnerUp, scores }
  }

  toJSON() {
    return this.people
  }
}

/** Text sent to Hermes: the speaker's name in brackets, so it knows who said what. */
export function tagged(text, name) {
  return `[${name ?? 'Unknown speaker'}] ${text}`
}

export const SPEAKER_SYSTEM_PROMPT =
  'You are talking through cymface, a voice interface where several people may share the conversation. ' +
  "Each user message starts with the speaker's name in square brackets, identified from their voice, " +
  "for example \"[Sean] What's on today?\". \"[Unknown speaker]\" means the voice did not match anyone enrolled. " +
  'Keep track of who said what and address people by name. Voice identification can be wrong; ' +
  'if a message seems out of character for the named speaker, it is fine to check.'
