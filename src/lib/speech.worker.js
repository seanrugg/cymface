// Runs the speech models off the main thread so the face keeps animating:
//   Kokoro-82M (text -> speech), Whisper base.en (speech -> text) and
//   WeSpeaker ResNet34 (a voice embedding per utterance: who is talking).
// Everything loads from this origin (/models, /ort). Remote loading is off.
//
// Messages in:  { type: 'init' } | { type: 'tts', id, text, voice, speed } | { type: 'stt', id, audio }
//               | { type: 'embed', id, audio }
// Messages out: { type: 'status', model, state, device?, pct?, message? }
//               { type: 'tts', id, audio, sampleRate } | { type: 'stt', id, text }
//               | { type: 'embed', id, vector } | { type: 'fail', id, message }

import { env, pipeline, AutoProcessor, AutoModel } from '@huggingface/transformers'
import { KokoroTTS } from 'kokoro-js'
import { KOKORO_MODEL, WHISPER_MODEL, SPEAKER_MODEL, kokoroVoiceUrl } from './voices.js'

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
let spk = null // { processor, model }
let ttsChain = Promise.resolve()
let sttChain = Promise.resolve()
let spkChain = Promise.resolve()

async function loadSPK() {
  if (!(await exists(`/models/${SPEAKER_MODEL}/onnx/model.onnx`))) return status('spk', 'missing')
  status('spk', 'loading', { pct: 0, device: 'wasm' })
  // Small model (27 MB): CPU is fast enough and keeps the GPU free.
  const processor = await AutoProcessor.from_pretrained(SPEAKER_MODEL)
  const model = await AutoModel.from_pretrained(SPEAKER_MODEL, { device: 'wasm', dtype: 'fp32', progress_callback: progress('spk') })
  spk = { processor, model }
  status('spk', 'ready', { device: 'wasm' })
}

async function loadTTS(gpu, prefer = 'auto') {
  if (!(await exists(`/models/${KOKORO_MODEL}/onnx/model_quantized.onnx`))) return status('tts', 'missing')
  const useGpu = prefer !== 'cpu' && gpu && (await exists(`/models/${KOKORO_MODEL}/onnx/model.onnx`))
  const device = useGpu ? 'webgpu' : 'wasm'
  status('tts', 'loading', { pct: 0, device })
  tts = await KokoroTTS.from_pretrained(KOKORO_MODEL, { dtype: useGpu ? 'fp32' : 'q8', device, progress_callback: progress('tts') })
  status('tts', 'ready', { device })
}

async function loadSTT(gpu, prefer = 'auto') {
  if (!(await exists(`/models/${WHISPER_MODEL}/onnx/encoder_model_quantized.onnx`))) return status('stt', 'missing')
  const useGpu = prefer !== 'cpu' && gpu && (await exists(`/models/${WHISPER_MODEL}/onnx/encoder_model.onnx`))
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
    loadTTS(gpu, data.ttsDevice).catch((e) => status('tts', 'error', { message: e.message }))
    loadSTT(gpu, data.ttsDevice).catch((e) => status('stt', 'error', { message: e.message }))
    loadSPK().catch((e) => status('spk', 'error', { message: e.message }))
    return
  }
  if (data.type === 'embed') {
    spkChain = spkChain.then(async () => {
      try {
        if (!spk) throw new Error('Speaker model not loaded')
        const inputs = await spk.processor(data.audio)
        const out = await spk.model(inputs)
        const vector = new Float32Array(out.last_hidden_state.data)
        self.postMessage({ type: 'embed', id: data.id, vector }, [vector.buffer])
      } catch (e) {
        self.postMessage({ type: 'fail', id: data.id, message: e.message })
      }
    })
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
