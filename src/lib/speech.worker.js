// Runs the speech models off the main thread so the face keeps animating:
//   Kokoro-82M (text -> speech) and Whisper base.en (speech -> text).
// Everything loads from this origin (/models, /ort). Remote loading is off.
//
// Messages in:  { type: 'init' } | { type: 'tts', id, text, voice, speed } | { type: 'stt', id, audio }
// Messages out: { type: 'status', model, state, device?, pct?, message? }
//               { type: 'tts', id, audio, sampleRate } | { type: 'stt', id, text } | { type: 'fail', id, message }

import { env, pipeline } from '@huggingface/transformers'
import { KokoroTTS } from 'kokoro-js'
import { KOKORO_MODEL, WHISPER_MODEL, kokoroVoiceUrl } from './voices.js'

env.allowRemoteModels = false
env.allowLocalModels = true
env.localModelPath = '/models/'
env.backends.onnx.wasm.wasmPaths = '/ort/'

const status = (model, state, extra = {}) => self.postMessage({ type: 'status', model, state, ...extra })

async function exists(path) {
  try {
    const r = await fetch(path, { method: 'HEAD' })
    return r.ok && !(r.headers.get('content-type') ?? '').includes('text/html') // dev server's SPA fallback
  } catch {
    return false
  }
}

async function webgpu() {
  try {
    return !!(self.navigator?.gpu && (await self.navigator.gpu.requestAdapter()))
  } catch {
    return false
  }
}

function progress(model) {
  const files = {}
  return (p) => {
    if (p.status !== 'progress' || !p.total) return
    files[p.file] = [p.loaded, p.total]
    const [l, t] = Object.values(files).reduce((a, [x, y]) => [a[0] + x, a[1] + y], [0, 0])
    status(model, 'loading', { pct: Math.round((l / t) * 100) })
  }
}

let tts = null
let asr = null
let ttsChain = Promise.resolve()
let sttChain = Promise.resolve()

async function loadTTS(gpu) {
  if (!(await exists(`/models/${KOKORO_MODEL}/onnx/model_quantized.onnx`))) return status('tts', 'missing')
  const useGpu = gpu && (await exists(`/models/${KOKORO_MODEL}/onnx/model.onnx`))
  const device = useGpu ? 'webgpu' : 'wasm'
  status('tts', 'loading', { pct: 0, device })
  tts = await KokoroTTS.from_pretrained(KOKORO_MODEL, { dtype: useGpu ? 'fp32' : 'q8', device, progress_callback: progress('tts') })
  status('tts', 'ready', { device })
}

async function loadSTT(gpu) {
  if (!(await exists(`/models/${WHISPER_MODEL}/onnx/encoder_model_quantized.onnx`))) return status('stt', 'missing')
  const useGpu = gpu && (await exists(`/models/${WHISPER_MODEL}/onnx/encoder_model.onnx`))
  const device = useGpu ? 'webgpu' : 'wasm'
  status('stt', 'loading', { pct: 0, device })
  asr = await pipeline('automatic-speech-recognition', WHISPER_MODEL, {
    device,
    dtype: useGpu ? { encoder_model: 'fp32', decoder_model_merged: 'q4' } : 'q8',
    progress_callback: progress('stt'),
  })
  // Warm up so the first real utterance isn't slow.
  await asr(new Float32Array(16000))
  status('stt', 'ready', { device })
}

// kokoro-js reads voices from Cache Storage under their Hugging Face URL;
// fill that entry from the local copy.
async function ensureVoice(id) {
  const cache = await caches.open('kokoro-voices')
  const key = kokoroVoiceUrl(id)
  if (await cache.match(key)) return
  const res = await fetch(`/models/kokoro-voices/${id}.bin`)
  if (!res.ok) throw new Error(`Voice ${id} is not installed. Run: npm run models`)
  await cache.put(key, new Response(await res.arrayBuffer(), { headers: { 'Content-Type': 'application/octet-stream' } }))
}

self.onmessage = async ({ data }) => {
  if (data.type === 'init') {
    const gpu = await webgpu()
    loadTTS(gpu).catch((e) => status('tts', 'error', { message: e.message }))
    loadSTT(gpu).catch((e) => status('stt', 'error', { message: e.message }))
    return
  }
  if (data.type === 'tts') {
    ttsChain = ttsChain.then(async () => {
      try {
        if (!tts) throw new Error('Voice model not loaded')
        await ensureVoice(data.voice)
        const out = await tts.generate(data.text, { voice: data.voice, speed: data.speed ?? 1 })
        const audio = out.audio
        self.postMessage({ type: 'tts', id: data.id, audio, sampleRate: out.sampling_rate }, [audio.buffer])
      } catch (e) {
        self.postMessage({ type: 'fail', id: data.id, message: e.message })
      }
    })
    return
  }
  if (data.type === 'stt') {
    sttChain = sttChain.then(async () => {
      try {
        if (!asr) throw new Error('Speech recognition model not loaded')
        const { text } = await asr(data.audio)
        self.postMessage({ type: 'stt', id: data.id, text: text.trim() })
      } catch (e) {
        self.postMessage({ type: 'fail', id: data.id, message: e.message })
      }
    })
  }
}
