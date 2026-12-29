// Speech model ids and the Kokoro voices cymface ships. Shared by the browser
// code and tools/fetch-models.mjs so the download list and the picker agree.

export const KOKORO_MODEL = 'onnx-community/Kokoro-82M-v1.0-ONNX'
export const WHISPER_MODEL = 'onnx-community/whisper-base.en'
// Speaker embeddings (who is talking). WeSpeaker ResNet34, CC BY 4.0.
export const SPEAKER_MODEL = 'onnx-community/wespeaker-voxceleb-resnet34-LM'

// The best-rated voices on the Kokoro model card, US and UK English.
export const KOKORO_VOICES = [
  { id: 'af_heart', label: 'Heart (US, female)' },
  { id: 'af_bella', label: 'Bella (US, female)' },
  { id: 'af_nicole', label: 'Nicole (US, female, soft)' },
  { id: 'am_michael', label: 'Michael (US, male)' },
  { id: 'am_fenrir', label: 'Fenrir (US, male)' },
  { id: 'am_puck', label: 'Puck (US, male)' },
  { id: 'bf_emma', label: 'Emma (UK, female)' },
  { id: 'bm_george', label: 'George (UK, male)' },
  { id: 'bm_fable', label: 'Fable (UK, male)' },
]

// kokoro-js fetches voice files from this URL (checking a Cache Storage entry
// first). cymface pre-fills that cache from /models/kokoro-voices so nothing
// leaves the machine.
export const kokoroVoiceUrl = (id) => `https://huggingface.co/${KOKORO_MODEL}/resolve/main/voices/${id}.bin`
