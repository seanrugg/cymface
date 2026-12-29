// Sentence queue that speaks each sentence of Hermes' reply.
//
// Engines, best first:
//   1. Kokoro (on-device neural voice, in a worker). Each sentence is
//      synthesized as soon as it is queued, so the next one is ready while the
//      current one plays. The mouth follows the real audio level, with words
//      spread over the clip's actual length.
//   2. The browser's speech synthesis, restricted to voices that run on the
//      device (`localService`); remote voices send text to a vendor's cloud.
//   3. A timer, so the face and captions still work with no voice at all.

import { wordShapes, wordDuration } from './visemes.js'

const WORDS_PER_SEC = 2.7
// Synthesize at most this many sentences ahead of playback. Synthesizing a
// whole long reply at once held many GPU allocations at the same time.
export const LOOKAHEAD = 2
// Longer sentences are split at commas/semicolons (then spaces) before
// synthesis: bounded input size keeps model memory bounded and lets audio
// start sooner.
export const MAX_CHUNK = 180

/** Split a sentence into speakable chunks of at most `max` characters. */
export function chunkForSpeech(text, max = MAX_CHUNK) {
  const out = []
  let rest = text.trim()
  while (rest.length > max) {
    const window = rest.slice(0, max + 1)
    let cut = Math.max(window.lastIndexOf(', '), window.lastIndexOf('; '), window.lastIndexOf(': '), window.lastIndexOf(' — '))
    if (cut < max * 0.4) cut = window.lastIndexOf(' ')
    if (cut <= 0) cut = max
    out.push(rest.slice(0, cut + 1).trim())
    rest = rest.slice(cut + 1).trim()
  }
  if (rest) out.push(rest)
  return out
}
const clock = () => (typeof performance !== 'undefined' ? performance.now() : Date.now()) / 1000

// Open the page with ?debug to log speech events to the console.
const DEBUG = typeof location !== 'undefined' && new URLSearchParams(location.search).has('debug')
const debug = (...a) => DEBUG && console.log('[cymface speech]', ...a)

// macOS ships "(Premium)" and "(Enhanced)" voices that sound far better than
// the defaults; prefer them when no voice is chosen.
const quality = (v) => (/premium/i.test(v.name) ? 3 : /enhanced/i.test(v.name) ? 2 : v.default ? 1 : 0)

/** On-device voices for a language, best first. */
export function localVoices(voices, lang = 'en') {
  return voices.filter((v) => v.localService && v.lang?.startsWith(lang)).sort((a, b) => quality(b) - quality(a))
}

export function pickLocalVoice(voices, lang = 'en', preferredName) {
  const local = localVoices(voices, lang)
  return local.find((v) => v.name === preferredName) ?? local[0] ?? null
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
  constructor({
    drive,
    synth = globalThis.speechSynthesis ?? null,
    ttsEnabled = () => true,
    onSentence,
    onIdle,
    timers = globalThis,
    kokoro = null, // { synthesize(text, voice, speed), ready('tts') }
    player = null, // { play(samples, rate) -> Promise, stop(), level() }
    config = () => ({ engine: 'kokoro', voice: 'af_heart', speed: 1, systemVoice: '' }),
  }) {
    this.kokoro = kokoro
    this.player = player
    this.config = config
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

  /** Publish the word being spoken so the face can shape the mouth. */
  sayWord(word, duration = wordDuration(word)) {
    this.drive.speechPulse = 1
    this.drive.word = { shapes: wordShapes(word), duration, t0: clock() }
    this.drive.wordSerial++
  }

  voice() {
    if (!this.synth) return null
    return pickLocalVoice(this.synth.getVoices?.() ?? [], 'en', this.config().systemVoice)
  }

  useKokoro() {
    return this.ttsEnabled() && this.config().engine === 'kokoro' && !!this.kokoro?.ready('tts') && !!this.player
  }

  /**
   * Call from a user gesture (the Send click). Safari only allows speech that
   * started from a gesture; one silent utterance there unlocks the rest.
   */
  unlock() {
    if (this.unlocked || !this.synth || !this.ttsEnabled()) return
    const u = new SpeechSynthesisUtterance(' ')
    u.volume = 0
    this.synth.speak(u)
    this.unlocked = true
  }

  enqueue(sentence) {
    for (const chunk of chunkForSpeech(sentence)) this.queue.push({ sentence: chunk, audio: null })
    this.prefetch()
    if (!this.busy) this.next()
  }

  /** Start synthesis for the next LOOKAHEAD queued sentences (no more). */
  prefetch() {
    if (!this.useKokoro()) return
    const { voice, speed } = this.config()
    for (const item of this.queue.slice(0, LOOKAHEAD)) {
      if (item.audio) continue
      item.audio = this.kokoro.synthesize(item.sentence, voice, speed).catch((e) => {
        debug('kokoro failed', e.message)
        return null
      })
    }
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
    this.player?.stop()
    this.finish()
  }

  finish() {
    if (this.busy) this.drive.speakEndedAt = clock() * 1000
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
    const item = this.queue.shift()
    if (item === undefined) return this.finish()
    const { sentence } = item
    this.busy = true
    if (!item.audio && this.useKokoro()) this.queue.unshift(item) // not started yet: start it now
    this.prefetch()
    if (this.queue[0] === item) this.queue.shift()
    const clip = item.audio ? await item.audio : null
    this.prefetch() // keep the next one synthesizing while this one plays
    if (gen !== this.generation) return // cancelled while synthesizing
    this.drive.speaking = true
    this.onSentence?.(sentence)
    if (clip) {
      await this.speakClip(sentence, clip)
    } else {
      const voice = this.ttsEnabled() ? this.voice() : null
      await (voice ? this.speakTTS(sentence, voice) : this.speakTimed(sentence))
    }
    if (gen !== this.generation) return // cancelled mid-sentence
    // Start the next sentence in a fresh task, not inside the previous
    // utterance's onend: Safari/WebKit can silently drop a speak() made there.
    this.timers.setTimeout(() => {
      if (gen === this.generation) this.next()
    }, 60)
  }

  /** Play a synthesized clip; spread the words over its real length. */
  async speakClip(sentence, { audio, sampleRate }) {
    const words = sentence.split(/\s+/).filter(Boolean)
    const total = audio.length / sampleRate
    const weights = words.map((w) => w.replace(/[^\p{L}\p{N}]/gu, '').length + 2)
    const sum = weights.reduce((a, b) => a + b, 0) || 1
    const timers = []
    let at = 0.05 // the model leaves a little lead-in
    const span = Math.max(0.1, total - 0.15)
    words.forEach((w, i) => {
      const dur = (weights[i] / sum) * span
      timers.push(this.timers.setTimeout(() => this.sayWord(w, dur * 0.95), at * 1000))
      at += dur
    })
    this.drive.levelFn = () => this.player.level()
    this.drive.toneFn = () => this.player.tone?.() ?? 0
    debug('play', sentence, `${total.toFixed(2)}s`)
    await this.player.play(audio, sampleRate)
    timers.forEach((t) => clearTimeout(t))
    this.drive.levelFn = null
    this.drive.toneFn = null
  }

  speakTTS(sentence, voice) {
    return new Promise((resolve) => {
      const u = new SpeechSynthesisUtterance(sentence)
      u.voice = voice
      u.lang = voice.lang
      this.current = u
      let gotBoundary = false
      const wordList = sentence.split(/\s+/).filter(Boolean)
      const words = wordList.length
      let fallbackIdx = 0
      // Safety net: some engines drop onend. Resolve after a generous estimate.
      const guard = this.timers.setTimeout(done, (words / WORDS_PER_SEC) * 2000 + 3000)
      // Engines that emit no boundary events still get mouth motion.
      const fallback = this.timers.setInterval(() => {
        if (!gotBoundary && fallbackIdx < wordList.length) this.sayWord(wordList[fallbackIdx++])
      }, 1000 / WORDS_PER_SEC)
      u.onboundary = (e) => {
        if (e?.name && e.name !== 'word') return
        gotBoundary = true
        const at = e?.charIndex ?? 0
        const word = sentence.slice(at).match(/^[\p{L}\p{N}'’-]+/u)?.[0] ?? ''
        if (word) this.sayWord(word)
      }
      u.onend = () => (debug('end', sentence), done())
      u.onerror = (e) => (debug('error', e.error, sentence), done())
      function done() {
        clearTimeout(guard)
        clearInterval(fallback)
        resolve()
      }
      // A previous utterance can leave Safari's engine stuck in "speaking"; clear it.
      if (this.synth.speaking || this.synth.pending) this.synth.cancel()
      debug('speak', sentence)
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
        this.sayWord(words[i])
        const ms = Math.max(wordDuration(words[i]) * 1000 + 90, 1000 / WORDS_PER_SEC)
        i++
        this.timers.setTimeout(step, ms)
      }
      step()
    })
  }
}
