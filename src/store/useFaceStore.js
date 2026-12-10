import { createStore } from 'zustand/vanilla'
import { useStore } from 'zustand'

export const STATES = ['idle', 'listening', 'thinking', 'speaking']

export const SKINS = {
  hermes: { label: 'Hermes (obsidian / gold)', base: '#14110c', accent: '#d4a843', rim: '#f2d27a' },
  claude: { label: 'Claude (frosted glass)', base: '#c9ccd3', accent: '#d97757', rim: '#ffffff' },
  gpt: { label: 'GPT (liquid chrome)', base: '#5d6670', accent: '#19c37d', rim: '#e8f1f8' },
}

// Color per state while Hermes is working. While speaking (and for a few
// seconds after), the tone of the current sentence sets color and expression.
// These are display cues, not claims about emotion science; the tone is also
// shown as text so color is never the only signal (508).
export const STATE_COLORS = {
  listening: '#2fd5c4',
  thinking: '#b07cff',
}

export const TONE_STYLE = {
  neutral: { label: 'neutral', color: '#4a8cff', smile: 0.05, brow: 0, concern: 0, tilt: 0 },
  positive: { label: 'positive', color: '#ffb547', smile: 0.75, brow: 0.15, concern: 0, tilt: 0.03 },
  excited: { label: 'excited', color: '#ff5fd2', smile: 0.95, brow: 0.7, concern: 0, tilt: 0 },
  concerned: { label: 'concerned', color: '#ff6b4a', smile: -0.45, brow: 0.1, concern: 0.8, tilt: -0.04 },
  uncertain: { label: 'uncertain', color: '#9aa7ff', smile: -0.1, brow: 0.3, concern: 0.35, tilt: 0.1 },
  curious: { label: 'curious', color: '#3fe08f', smile: 0.2, brow: 0.65, concern: 0, tilt: 0.08 },
}

// Expression while Hermes is working (no sentence being spoken).
export const STATE_EXPRESSION = {
  thinking: { smile: 0, brow: 0, concern: -0.55, tilt: 0.12 }, // focused furrow
  listening: { smile: 0.12, brow: 0.3, concern: 0, tilt: -0.04 }, // attentive
}

export function createFaceStore(initial = {}) {
  return createStore((set) => ({
    state: 'idle',
    activity: '', // e.g. "Reasoning", "Using terminal"
    caption: '', // sentence being spoken now
    streamingText: '', // full reply so far, for the transcript
    transcript: [], // [{ role: 'user' | 'assistant', text }]
    error: '',
    skin: 'hermes',
    cymaticStyle: 0, // 0 fluid, 1 crystalline, 2 mixed
    tts: true, // speak replies
    engine: 'kokoro', // 'kokoro' (natural, on-device) | 'system' (macOS voices)
    kokoroVoice: 'af_heart',
    voiceDevice: 'auto', // 'auto' (GPU if available) | 'cpu'
    speed: 1,
    systemVoice: '', // '' = best on-device voice
    listen: false, // always-listening mode
    hearing: '', // '', 'speech', 'transcribing'
    models: { tts: { state: 'idle' }, stt: { state: 'idle' }, spk: { state: 'idle' } },
    people: [], // [{ name, count }] enrolled voices
    enrolling: null, // name being enrolled
    enrollCount: 0,
    heard: null, // { name, score } last identification
    typingAs: '',
    online: null, // null = unknown
    tone: 'neutral', // tone of the sentence being spoken (see TONE_STYLE)
    toneAt: 0, // performance.now() when tone was set
    ...initial,
    setState: (state) => {
      if (!STATES.includes(state)) throw new Error(`Unknown face state: ${state}`)
      set({ state })
    },
    set: (patch) => set(patch),
  }))
}

export const faceStore = createFaceStore()
export const useFaceStore = (selector) => useStore(faceStore, selector)
