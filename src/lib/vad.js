// Voice activity detection for always-listening mode.
//
// Energy-based with an adaptive noise floor: speech starts when the frame
// level stays well above the room's background for a short run, and ends
// after a stretch of quiet. A little audio before the start is kept so the
// first syllable isn't clipped. Pure logic, no Web Audio, so it is testable.

export class Segmenter {
  constructor({
    sampleRate,
    frameMs = 20,
    startFrames = 4, // ~80 ms above threshold to start
    endMs = 800, // quiet this long ends the utterance
    preRollMs = 300,
    maxMs = 15000,
    minMs = 350, // shorter blips are dropped (coughs, clicks)
    ratio = 3, // speech must be this many times the noise floor
    minLevel = 0.01, // and at least this loud (RMS)
    calibrateMs = 500, // learn the room before listening
  }) {
    Object.assign(this, { sampleRate, startFrames, ratio, minLevel })
    this.calibrateFrames = Math.round(calibrateMs / frameMs)
    this.frameLen = Math.round((sampleRate * frameMs) / 1000)
    this.endFrames = Math.round(endMs / frameMs)
    this.preFrames = Math.round(preRollMs / frameMs)
    this.maxFrames = Math.round(maxMs / frameMs)
    this.minFrames = Math.round(minMs / frameMs)
    this.reset()
  }

  reset() {
    this.buf = new Float32Array(this.frameLen)
    this.fill = 0
    this.floor = 0
    this.seen = 0 // frames observed (for calibration)
    this.voiced = 0 // loud frames in the current utterance
    this.speaking = false
    this.above = 0
    this.quiet = 0
    this.pre = [] // recent frames before speech
    this.frames = [] // frames of the current utterance
    this.level = 0
  }

  /**
   * Feed samples. Returns events: { type: 'start' } and
   * { type: 'end', audio: Float32Array } (audio at the input sample rate).
   */
  push(samples) {
    const events = []
    let i = 0
    while (i < samples.length) {
      const n = Math.min(this.frameLen - this.fill, samples.length - i)
      this.buf.set(samples.subarray(i, i + n), this.fill)
      this.fill += n
      i += n
      if (this.fill === this.frameLen) {
        const ev = this.frame(this.buf.slice())
        if (ev) events.push(ev)
        this.fill = 0
      }
    }
    return events
  }

  frame(f) {
    let sum = 0
    for (let i = 0; i < f.length; i++) sum += f[i] * f[i]
    const rms = Math.sqrt(sum / f.length)
    this.level = rms
    const threshold = Math.max(this.floor * this.ratio, this.minLevel)

    if (!this.speaking) {
      this.seen++
      if (this.seen <= this.calibrateFrames) {
        // Learn the room's background level first; don't trigger yet.
        this.floor += (rms - this.floor) / this.seen
        this.pre.push(f)
        if (this.pre.length > this.preFrames) this.pre.shift()
        return null
      }
      // Track the background only while nobody is talking: fall fast, rise in about a second.
      this.floor = rms < this.floor ? this.floor * 0.85 + rms * 0.15 : this.floor * 0.98 + rms * 0.02
      this.pre.push(f)
      if (this.pre.length > this.preFrames) this.pre.shift()
      this.above = rms > threshold ? this.above + 1 : 0
      if (this.above >= this.startFrames) {
        this.speaking = true
        this.frames = [...this.pre]
        this.pre = []
        this.quiet = 0
        this.voiced = this.above
        return { type: 'start' }
      }
      return null
    }

    this.frames.push(f)
    if (rms > threshold) this.voiced++
    // Quiet = back near the room's background (relative, so a noisy room still ends).
    const quietLevel = Math.max(threshold * 0.6, this.floor * 1.8)
    this.quiet = rms > quietLevel ? 0 : this.quiet + 1
    if (this.quiet >= this.endFrames || this.frames.length >= this.maxFrames) {
      const audio = concat(this.frames.slice(0, this.frames.length - Math.max(0, this.quiet - 10)))
      const voiced = this.voiced
      this.speaking = false
      this.frames = []
      this.above = 0
      this.voiced = 0
      return voiced >= this.minFrames ? { type: 'end', audio } : { type: 'discard' }
    }
    return null
  }
}

function concat(frames) {
  const out = new Float32Array(frames.reduce((n, f) => n + f.length, 0))
  let o = 0
  for (const f of frames) {
    out.set(f, o)
    o += f.length
  }
  return out
}

/** Resample mono audio. Averages over the source window when downsampling (cheap anti-aliasing). */
export function resample(input, fromRate, toRate = 16000) {
  if (fromRate === toRate) return input
  const ratio = fromRate / toRate
  const out = new Float32Array(Math.floor(input.length / ratio))
  for (let i = 0; i < out.length; i++) {
    const start = i * ratio
    const end = Math.min(input.length, start + Math.max(1, ratio))
    let sum = 0, n = 0
    for (let j = Math.floor(start); j < end; j++) {
      sum += input[j]
      n++
    }
    out[i] = n ? sum / n : 0
  }
  return out
}

// Whisper invents text on silence or noise; drop the usual phantoms.
const PHANTOMS = new Set(['you', 'thank you', 'thanks for watching', 'bye', 'okay', 'so', 'the end'])
export function isPhantomTranscript(text, seconds) {
  const t = text.trim().toLowerCase().replace(/[.!?,]+$/g, '')
  if (!t) return true
  if (/^[[(*].*[\])*]$/.test(t)) return true // [BLANK_AUDIO], (music), *coughs*
  if (PHANTOMS.has(t) && seconds < 2) return true
  return false
}
