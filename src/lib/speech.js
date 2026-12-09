// Sentence queue that speaks with the browser's speech synthesis, restricted
// to voices that run on the device (`localService`). Remote voices send the
// text to a vendor's cloud, which won't pass on a government network, so they
// are never used. With no local voice (or TTS off) the queue still "speaks"
// on a timer so the face and captions behave the same.
//
// Mouth motion is procedural: each word boundary kicks drive.speechPulse.
// It is not viseme-accurate. A TTS that returns visemes (e.g. HeadTTS/Kokoro)
// can replace this class later; the controller only needs enqueue/drain/cancel.

const WORDS_PER_SEC = 2.7

export function pickLocalVoice(voices, lang = 'en') {
  const local = voices.filter((v) => v.localService)
  return (
    local.find((v) => v.default && v.lang?.startsWith(lang)) ??
    local.find((v) => v.lang?.startsWith(lang)) ??
    null
  )
}

export class Speaker {
  /**
   * @param {object} o
   * @param {object} o.drive        mutable animation inputs
   * @param {SpeechSynthesis|null} o.synth
   * @param {() => boolean} o.ttsEnabled
   * @param {(sentence: string) => void} [o.onSentence]  called as each sentence starts
   * @param {() => void} [o.onIdle]                       called when the queue empties
   */
  constructor({ drive, synth = globalThis.speechSynthesis ?? null, ttsEnabled = () => true, onSentence, onIdle, timers = globalThis }) {
    this.drive = drive
    this.synth = synth
    this.ttsEnabled = ttsEnabled
    this.onSentence = onSentence
    this.onIdle = onIdle
    this.timers = timers
    this.queue = []
    this.busy = false
    this.generation = 0
    this.waiters = []
    this.current = null // keeps the utterance referenced (Chrome GCs it otherwise and onend never fires)
  }

  voice() {
    if (!this.synth) return null
    return pickLocalVoice(this.synth.getVoices?.() ?? [])
  }

  enqueue(sentence) {
    this.queue.push(sentence)
    if (!this.busy) this.next()
  }

  /** Resolves when everything queued so far has been spoken. */
  drain() {
    if (!this.busy && this.queue.length === 0) return Promise.resolve()
    return new Promise((r) => this.waiters.push(r))
  }

  cancel() {
    this.generation++
    this.queue = []
    this.synth?.cancel?.()
    this.finish()
  }

  finish() {
    this.busy = false
    this.current = null
    this.drive.speaking = false
    const w = this.waiters
    this.waiters = []
    w.forEach((r) => r())
    this.onIdle?.()
  }

  async next() {
    const gen = this.generation
    const sentence = this.queue.shift()
    if (sentence === undefined) return this.finish()
    this.busy = true
    this.drive.speaking = true
    this.onSentence?.(sentence)
    const voice = this.ttsEnabled() ? this.voice() : null
    await (voice ? this.speakTTS(sentence, voice) : this.speakTimed(sentence))
    if (gen !== this.generation) return // cancelled mid-sentence
    this.next()
  }

  speakTTS(sentence, voice) {
    return new Promise((resolve) => {
      const u = new SpeechSynthesisUtterance(sentence)
      u.voice = voice
      u.lang = voice.lang
      this.current = u
      let gotBoundary = false
      const words = sentence.split(/\s+/).length
      // Safety net: some engines drop onend. Resolve after a generous estimate.
      const guard = this.timers.setTimeout(done, (words / WORDS_PER_SEC) * 2000 + 3000)
      // Engines that emit no boundary events still get mouth motion.
      const fallback = this.timers.setInterval(() => {
        if (!gotBoundary) this.drive.speechPulse = 0.8
      }, 1000 / WORDS_PER_SEC)
      u.onboundary = () => {
        gotBoundary = true
        this.drive.speechPulse = 1
      }
      u.onend = done
      u.onerror = done
      function done() {
        clearTimeout(guard)
        clearInterval(fallback)
        resolve()
      }
      this.synth.speak(u)
    })
  }

  speakTimed(sentence) {
    const gen = this.generation
    const words = sentence.split(/\s+/).filter(Boolean)
    return new Promise((resolve) => {
      let i = 0
      const step = () => {
        if (gen !== this.generation) return resolve()
        if (i >= words.length) return this.timers.setTimeout(resolve, 250)
        this.drive.speechPulse = 1
        const ms = (1000 / WORDS_PER_SEC) * Math.min(2, Math.max(0.6, words[i].length / 5))
        i++
        this.timers.setTimeout(step, ms)
      }
      step()
    })
  }
}
