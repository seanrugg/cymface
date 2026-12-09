
import { create } from 'zustand'

export const useFaceStore = create((set) => ({
  modelId: 'hermes',
  state: 'idle', // 'idle' | 'listening' | 'thinking' | 'speaking'
  setState: (state) => set({ state }),
  setModel: (id) => set({ modelId: id }),
}))
