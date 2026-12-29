// Reads the tone of a sentence Hermes is about to speak, to set the face's
// color and expression. Deliberately simple and local: a small word list,
// negation flips, punctuation cues. It runs per sentence with no model call
// and no network. It is a display cue, not an emotion classifier.

const LEX = {
  positive: 'good great glad happy success successful successfully works working worked done complete completed ready nice excellent perfect thanks thank welcome pleased fixed solved resolved passed passing green improved helpful correct sure absolutely love enjoy easy clean',
  concerned: 'error errors fail failed failing failure sorry unfortunately problem problems issue issues broken bug bugs cannot unable denied refused warning risk risky danger dangerous crash crashed wrong missing lost conflict blocked timeout insecure vulnerable vulnerability critical urgent careful caution',
  uncertain: 'maybe might perhaps possibly unclear unsure uncertain unknown guess probably likely seems appears depends approximately roughly estimate assume',
  excited: 'amazing awesome incredible fantastic wow wonderful brilliant thrilled exciting excited impressive huge',
}
const WORDS = Object.fromEntries(
  Object.entries(LEX).flatMap(([tone, s]) => s.split(/\s+/).map((w) => [w, tone])),
)
const NEGATORS = new Set(['not', 'no', "don't", 'dont', "isn't", 'isnt', "didn't", 'didnt', "wasn't", 'never', "can't", "won't", 'without'])

export const TONES = ['neutral', 'positive', 'concerned', 'uncertain', 'curious', 'excited']

/** @returns {{ tone: string, scores: Record<string, number> }} */
export function readTone(text) {
  const scores = { positive: 0, concerned: 0, uncertain: 0, curious: 0, excited: 0 }
  const tokens = text.toLowerCase().match(/[a-z']+/g) ?? []
  tokens.forEach((t, i) => {
    let tone = WORDS[t]
    if (!tone) return
    const negated = [tokens[i - 1], tokens[i - 2]].some((p) => NEGATORS.has(p))
    if (negated && tone === 'positive') tone = 'concerned' // "not working"
    else if (negated && tone === 'concerned') tone = 'positive' // "no errors"
    scores[tone] += 1
  })
  // Phrases the word list misses.
  if (/\bnot sure\b|\bi think\b|\bif i understand\b/.test(text.toLowerCase())) scores.uncertain += 1
  if (/\?\s*$/.test(text)) scores.curious += 1.2
  const bangs = (text.match(/!/g) ?? []).length
  if (bangs) scores.excited += 0.5 * bangs + (scores.positive > 0 ? 0.6 : 0)

  let tone = 'neutral', best = 0.9 // need a real signal to leave neutral
  for (const [k, v] of Object.entries(scores)) {
    if (v > best) {
      best = v
      tone = k
    }
  }
  return { tone, scores }
}
