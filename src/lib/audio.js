// Web Audio plumbing: one AudioContext for playback (with a level meter for
// the mouth) and the microphone listener for always-listening mode.

import { Segmenter, resample } from './vad.js'

let ctx = null
export function audioContext() {
  if (!ctx) ctx = new (globalThis.AudioContext || globalThis.webkitAudioContext)()
  return ctx
}

/** Call inside a click: browsers only start audio from a user gesture. */
export function unlockAudio() {
  const c = audioContext()
  if (c.state === 'suspended') c.resume()
}

/** Plays synthesized speech and reports its loudness (0..1) for the mouth. */
export class AudioPlayer {
  constructor() {
    this.source = null
    this.analyser = null
    this.buf = null
  }

  /** @returns {Promise<void>} resolves when playback ends or is stopped */
  play(samples, sampleRate) {
    const c = audioContext()
    this.stop()
    const buffer = c.createBuffer(1, samples.length, sampleRate)
    buffer.copyToChannel(samples, 0)
    const src = c.createBufferSource()
    src.buffer = buffer
    if (!this.analyser) {
      this.analyser = c.createAnalyser()
      this.analyser.fftSize = 512
      this.analyser.connect(c.destination)
      this.buf = new Float32Array(this.analyser.fftSize)
    }
    src.connect(this.analyser)
    this.source = src
    return new Promise((resolve) => {
      src.onended = () => {
        if (this.source === src) this.source = null
        resolve()
      }
      src.start()
    })
  }

  stop() {
    if (this.source) {
      const s = this.source
      this.source = null
      try {
        s.stop()
      } catch {
        // already stopped
      }
    }
  }

  level() {
    if (!this.source || !this.analyser) return 0
    this.analyser.getFloatTimeDomainData(this.buf)
    let sum = 0
    for (let i = 0; i < this.buf.length; i++) sum += this.buf[i] * this.buf[i]
    return Math.min(1, Math.sqrt(sum / this.buf.length) * 4)
  }

  /**
   * Brightness of the voice right now: spectral centroid mapped to 0..1
   * (about 300 Hz -> 0, 3 kHz -> 1). Drives which cymatic pattern appears.
   */
  tone() {
    if (!this.source || !this.analyser) return 0
    if (!this.freq) this.freq = new Uint8Array(this.analyser.frequencyBinCount)
    this.analyser.getByteFrequencyData(this.freq)
    const hzPerBin = audioContext().sampleRate / 2 / this.freq.length
    let num = 0, den = 0
    for (let i = 1; i < this.freq.length; i++) {
      num += this.freq[i] * i * hzPerBin
      den += this.freq[i]
    }
    if (den < 1) return 0
    return Math.min(1, Math.max(0, (num / den - 300) / 2700))
  }
}

/**
 * Always-on microphone with voice activity detection. Calls onUtterance with
 * 16 kHz mono audio each time you stop talking. Muted while `isMuted()` (e.g.
 * while the face is speaking, so it doesn't transcribe itself).
 */
export class Listener {
  constructor({ onStart, onUtterance, onLevel, isMuted = () => false, onError }) {
    Object.assign(this, { onStart, onUtterance, onLevel, isMuted, onError })
    this.stream = null
    this.node = null
    this.seg = null
  }

  async start() {
    const c = audioContext()
    if (c.state === 'suspended') await c.resume()
    try {
      this.stream = await navigator.mediaDevices.getUserMedia({
        audio: { echoCancellation: true, noiseSuppression: true, autoGainControl: true, channelCount: 1 },
      })
    } catch (e) {
      this.onError?.(`Microphone unavailable: ${e.message}`)
      return false
    }
    await c.audioWorklet.addModule('/recorder.worklet.js') // served from public/ as a plain file
    const src = c.createMediaStreamSource(this.stream)
    this.node = new AudioWorkletNode(c, 'cymface-recorder')
    this.seg = new Segmenter({ sampleRate: c.sampleRate })
    this.node.port.onmessage = ({ data }) => this.samples(data)
    src.connect(this.node)
    this.src = src
    return true
  }

  samples(data) {
    if (this.isMuted()) {
      if (this.seg.speaking || this.seg.fill) this.seg.reset() // drop anything caught mid-reply
      this.onLevel?.(0)
      return
    }
    for (const ev of this.seg.push(data)) {
      if (ev.type === 'start') this.onStart?.()
      else if (ev.type === 'end') this.onUtterance?.(resample(ev.audio, audioContext().sampleRate, 16000))
    }
    // Zero-crossing rate as a cheap brightness measure of the voice (0..1).
    let zc = 0
    for (let i = 1; i < data.length; i++) if ((data[i - 1] < 0) !== (data[i] < 0)) zc++
    const hz = (zc / data.length) * audioContext().sampleRate / 2
    this.onLevel?.(Math.min(1, this.seg.level * 6), Math.min(1, Math.max(0, (hz - 300) / 2700)))
  }

  stop() {
    if (this.node) this.node.port.onmessage = null
    this.src?.disconnect()
    this.node?.disconnect()
    this.stream?.getTracks().forEach((t) => t.stop()) // turns the mic indicator off
    this.stream = this.node = this.src = null
    this.onLevel?.(0)
  }
}
