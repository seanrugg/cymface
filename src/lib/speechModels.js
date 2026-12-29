// Main-thread client for speech.worker.js.

export class SpeechModels {
  /** @param {{ onStatus?: (model, info) => void, createWorker?: () => Worker }} o */
  constructor({ onStatus, createWorker } = {}) {
    this.onStatus = onStatus
    this.createWorker = createWorker ?? (() => new Worker(new URL('./speech.worker.js', import.meta.url), { type: 'module' }))
    this.worker = null
    this.pending = new Map()
    this.nextId = 1
    this.state = { tts: 'idle', stt: 'idle', spk: 'idle' }
  }

  /** @param {{ ttsDevice?: 'auto' | 'cpu' }} [opts] */
  init(opts = {}) {
    if (this.worker) return
    this.opts = opts
    this.worker = this.createWorker()
    this.worker.onmessage = ({ data }) => {
      if (data.type === 'status') {
        this.state[data.model] = data.state
        this.onStatus?.(data.model, data)
        return
      }
      const p = this.pending.get(data.id)
      if (!p) return
      this.pending.delete(data.id)
      if (data.type === 'fail') p.reject(new Error(data.message))
      else p.resolve(data)
    }
    this.worker.onerror = (e) => {
      for (const m of ['tts', 'stt', 'spk']) this.onStatus?.(m, { state: 'error', message: e.message ?? 'Speech worker failed' })
    }
    this.worker.postMessage({ type: 'init', ...opts })
  }

  /** Stop the worker (frees all model memory) and start again with new options. */
  restart(opts = this.opts) {
    this.worker?.terminate?.()
    this.worker = null
    for (const [, p] of this.pending) p.reject(new Error('Speech models restarting'))
    this.pending.clear()
    this.state = { tts: 'idle', stt: 'idle', spk: 'idle' }
    for (const m of ['tts', 'stt', 'spk']) this.onStatus?.(m, { state: 'idle' })
    this.init(opts)
  }

  ready(model) {
    return this.state[model] === 'ready'
  }

  call(msg, transfer = []) {
    const id = this.nextId++
    return new Promise((resolve, reject) => {
      this.pending.set(id, { resolve, reject })
      this.worker.postMessage({ ...msg, id }, transfer)
    })
  }

  /** @returns {Promise<{ audio: Float32Array, sampleRate: number }>} */
  synthesize(text, voice, speed = 1) {
    return this.call({ type: 'tts', text, voice, speed })
  }

  /** Voice embedding (256 numbers) for an utterance. Copies the audio, so it can still be transcribed. */
  async embed(audio) {
    const copy = audio.slice()
    const { vector } = await this.call({ type: 'embed', audio: copy }, [copy.buffer])
    return vector
  }

  /** @param {Float32Array} audio 16 kHz mono */
  async transcribe(audio) {
    // Send a copy: transferring the caller's buffer would detach it, and the
    // same audio is often embedded for speaker recognition in parallel.
    const copy = audio.slice()
    const { text } = await this.call({ type: 'stt', audio: copy }, [copy.buffer])
    return text
  }
}
