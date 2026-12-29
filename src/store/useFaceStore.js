import { createStore } from 'zustand/vanilla'
import { useStore } from 'zustand'

export const STATES = ['idle', 'listening', 'thinking', 'speaking']

// kind 'glass': translucent, the brain shows through.
// kind 'human': opaque skin with features (brows, lips, human eyes); the
// cymatics still play on the skin, but the brain is hidden behind it.
// morph: -1 softer jaw and fuller lips .. +1 wider jaw and heavier brow.
export const SKINS = {
  hermes: { label: 'Hermes (obsidian / gold)', kind: 'glass', base: '#14110c', accent: '#d4a843', rim: '#f2d27a' },
  claude: { label: 'Claude (frosted glass)', kind: 'glass', base: '#c9ccd3', accent: '#d97757', rim: '#ffffff' },
  gpt: { label: 'GPT (liquid chrome)', kind: 'glass', base: '#5d6670', accent: '#19c37d', rim: '#e8f1f8' },
  humanM: {
    label: 'Human (male)', kind: 'human', morph: 1,
    base: '#b98a6e', rim: '#ffe2cc', lips: '#9c5d55', brows: '#3a2a20', iris: '#5a4030', blush: 0.12, stubble: 0.4, liner: 0.2,
  },
  humanF: {
    label: 'Human (female)', kind: 'human', morph: -1,
    base: '#d9a98d', rim: '#fff0e4', lips: '#b5555e', brows: '#4a3426', iris: '#3d6a78', blush: 0.4, stubble: 0, liner: 0.7,
  },
}

// Cymatic styles, in menu order. Values are stored, so existing ones keep
// their numbers: 0 fluid, 1 crystalline, 2 mixed, 3 sand, 4 plasma.
export const STYLES = [
  { id: 0, label: 'Fluid', weights: [1, 0, 0, 0] },
  { id: 1, label: 'Crystalline', weights: [0, 1, 0, 0] },
  { id: 3, label: 'Sand', weights: [0, 0, 1, 0] },
  { id: 4, label: 'Plasma', weights: [0, 0, 0, 1] },
  { id: 2, label: 'Mixed', weights: null }, // drifts at random between all of them
]
export const MIXED = 2

/**
 * A new random blend for Mixed: usually one or two styles lead, so each phase
 * reads as a look rather than a mush. `rand` returns [0, 1).
 */
export function randomBlend(rand = Math.random) {
  const w = [0, 0, 0, 0].map(() => rand() ** 3 * 0.45) // the others: mostly faint
  w[Math.floor(rand() * 4)] = 1 // the lead: always above 40%
  const sum = w.reduce((a, b) => a + b, 0)
  return { weights: w.map((x) => x / sum), ripple: rand() < 0.4 ? 0.5 + rand() * 0.5 : 0 }
}

// Face outline: 'solid' keeps the mask's hard border; 'cymatic' dissolves the
// border into the vibrating nodal lines, so the edge of the face is the pattern.
export const EDGES = { solid: 'Solid', cymatic: 'Cymatic' }

// Eyes: 'defined' gives a crisp lid edge with a thin lid line and a soft socket
// shade; 'soft' fades the eye into the face.
export const EYES = { defined: 'Defined', soft: 'Soft' }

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
    showCaptions: true, // show that sentence over the face
    streamingText: '', // full reply so far, for the transcript
    transcript: [], // [{ role: 'user' | 'assistant', text }]
    error: '',
    skin: 'hermes',
    cymaticStyle: 0, // see STYLES
    showBrain: true, // draw the brain (it keeps firing and lighting the skin either way)
    edges: 'solid', // see EDGES
    eyes: 'defined', // see EYES
    tts: true, // speak replies
    engine: 'kokoro', // 'kokoro' (natural, on-device) | 'system' (the OS or browser's on-device voices)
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
    recovered: false, // the page reloaded and the conversation was restored
    interrupted: '', // the message whose reply a reload cut off ('' = none)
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
