// Drives the face from a Hermes conversation:
//   send -> thinking (reasoning / tool progress) -> speaking (per sentence) -> idle
// Speech starts on the first finished sentence while tokens are still streaming.

import { streamChat } from './hermes.js'
import { SentenceSplitter } from './sentences.js'

export function createConversation({ store, speaker, stream = streamChat, maxTurns = 20, systemPrompt }) {
  let controller = null
  let streaming = false
  const history = [] // OpenAI-format messages; chat completions is stateless

  // Speaker callbacks keep state in sync with what is audible.
  speaker.onSentence = (sentence) => store.getState().set({ state: 'speaking', caption: sentence })
  speaker.onIdle = () => {
    const s = store.getState()
    if (streaming) s.set({ state: 'thinking', caption: '' })
    else if (s.state === 'speaking') s.set({ state: 'idle', caption: '' })
  }

  async function send(text) {
    text = text.trim()
    if (!text) return
    stop()
    const s = store.getState()
    const ac = new AbortController()
    controller = ac
    history.push({ role: 'user', content: text })
    s.set({
      state: 'thinking',
      activity: 'Waiting for Hermes',
      error: '',
      caption: '',
      streamingText: '',
      transcript: [...s.transcript, { role: 'user', text }],
    })

    const splitter = new SentenceSplitter()
    let reply = ''
    streaming = true
    try {
      const messages = systemPrompt ? [{ role: 'system', content: systemPrompt }, ...trimmed()] : trimmed()
      for await (const ev of stream({ messages, signal: ac.signal })) {
        if (controller !== ac) return
        if (ev.type === 'reasoning') store.getState().set({ activity: 'Reasoning' })
        else if (ev.type === 'tool') store.getState().set({ activity: `Using ${ev.name}` })
        else if (ev.type === 'content') {
          reply += ev.text
          store.getState().set({ streamingText: reply, activity: '' })
          for (const sentence of splitter.push(ev.text)) speaker.enqueue(sentence)
        }
      }
      for (const sentence of splitter.flush()) speaker.enqueue(sentence)
      streaming = false
      if (!reply) store.getState().set({ state: 'idle', activity: '', error: 'Hermes returned an empty reply.' })
      await speaker.drain()
    } catch (err) {
      streaming = false
      if (err.name === 'AbortError' || controller !== ac) return
      speaker.cancel()
      store.getState().set({ state: 'idle', activity: '', caption: '', error: err.message })
    } finally {
      if (controller === ac) {
        streaming = false
        controller = null
        if (reply) {
          history.push({ role: 'assistant', content: reply })
          const st = store.getState()
          st.set({ transcript: [...st.transcript, { role: 'assistant', text: reply }], streamingText: '' })
        }
        const st = store.getState()
        if (st.state !== 'idle' && st.state !== 'listening') st.set({ state: 'idle', activity: '', caption: '' })
      }
    }
  }

  function stop() {
    const wasActive = controller !== null
    controller?.abort()
    controller = null
    streaming = false
    speaker.cancel()
    if (wasActive) store.getState().set({ state: 'idle', activity: '', caption: '' })
  }

  function trimmed() {
    return history.slice(-maxTurns * 2)
  }

  return { send, stop, history, isBusy: () => controller !== null }
}
