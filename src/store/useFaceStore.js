import { createStore } from 'zustand/vanilla'
import { useStore } from 'zustand'

export const STATES = ['idle', 'listening', 'thinking', 'speaking']

export const SKINS = {
  hermes: { label: 'Hermes (obsidian / gold)', base: '#14110c', accent: '#d4a843', rim: '#f2d27a' },
  claude: { label: 'Claude (frosted glass)', base: '#c9ccd3', accent: '#d97757', rim: '#ffffff' },
  gpt: { label: 'GPT (liquid chrome)', base: '#5d6670', accent: '#19c37d', rim: '#e8f1f8' },
}

// Color per state. A legible signal, not a claim about emotion science.
export const STATE_COLORS = {
  idle: '#4a8cff',
  listening: '#2fd5c4',
  thinking: '#b07cff',
  speaking: null, // uses the skin accent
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
    tts: true,
    mic: false,
    online: null, // null = unknown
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
