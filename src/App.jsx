import { useCallback, useEffect, useRef, useState } from 'react'
import Scene from './components/Scene'
import { faceStore, useFaceStore, SKINS, TONE_STYLE } from './store/useFaceStore.js'
import { createConversation } from './lib/conversation.js'
import { Speaker, pickLocalVoice } from './lib/speech.js'
import { checkHealth } from './lib/hermes.js'
import { drive, stimulate } from './lib/drive.js'
import { regionForTool, REGION_IDS } from './lib/brain.js'
import BrainHud from './components/BrainHud.jsx'
import { useMicLevel } from './hooks/useMicLevel.js'

// One speaker and conversation for the page's lifetime.
const speaker = new Speaker({ drive, ttsEnabled: () => faceStore.getState().tts })
// Hermes events light up brain regions (see REGIONS in lib/brain.js).
const onEvent = (type, ev) => {
  if (type === 'send') {
    stimulate('occipital', 8, 1.4, 'your message')
    stimulate('prefrontal', 3)
  } else if (type === 'reasoning') {
    stimulate('prefrontal', 2)
  } else if (type === 'tool') {
    stimulate(regionForTool(ev?.name), 10, 1.5, ev?.name)
    stimulate('prefrontal', 3)
  } else if (type === 'content') {
    stimulate('temporal', 2)
  } else if (type === 'error') {
    for (const r of REGION_IDS) stimulate(r, 4, 1.5)
  }
}
const conversation = createConversation({ store: faceStore, speaker, onEvent })

const STATE_LABEL = { idle: 'Idle', listening: 'Listening', thinking: 'Thinking', speaking: 'Speaking' }

function useLocalVoiceName() {
  const [name, setName] = useState(null)
  useEffect(() => {
    const synth = globalThis.speechSynthesis
    if (!synth) return
    const update = () => setName(pickLocalVoice(synth.getVoices())?.name ?? null)
    update()
    synth.addEventListener?.('voiceschanged', update)
    return () => synth.removeEventListener?.('voiceschanged', update)
  }, [])
  return name
}

export default function App() {
  const s = useFaceStore((x) => x)
  const [draft, setDraft] = useState('')
  const inputRef = useRef(null)
  const voice = useLocalVoiceName()
  const busy = s.state === 'thinking' || s.state === 'speaking'

  const onMicError = useCallback((msg) => faceStore.getState().set({ error: msg, mic: false }), [])
  useMicLevel(s.mic, onMicError)

  // Hermes reachability, polled.
  useEffect(() => {
    let alive = true
    const poll = async () => {
      const ok = await checkHealth()
      if (alive) faceStore.getState().set({ online: ok })
    }
    poll()
    const id = setInterval(poll, 15000)
    return () => {
      alive = false
      clearInterval(id)
    }
  }, [])

  // "Listening" while the user is composing or the mic is on, and Hermes is not busy.
  useEffect(() => {
    const st = faceStore.getState()
    if (busy) return
    const listening = s.mic || draft.trim().length > 0
    if (listening && st.state === 'idle') st.set({ state: 'listening' })
    if (!listening && st.state === 'listening') st.set({ state: 'idle' })
  }, [draft, s.mic, busy])

  const submit = (e) => {
    e?.preventDefault()
    if (!draft.trim()) return
    speaker.unlock() // must run inside the click/keypress, before any await
    conversation.send(draft)
    setDraft('')
  }

  const lastAssistant = [...s.transcript].reverse().find((m) => m.role === 'assistant')
  const captionText = s.caption || (s.state === 'idle' ? lastAssistant?.text ?? '' : '')

  return (
    <div className="app">
      <main className="stage">
        <Scene />
        <div className="badge" title="Rendered persona; answers come from the model named here">
          <span className={`dot ${s.online === null ? '' : s.online ? 'ok' : 'down'}`} aria-hidden="true" />
          Hermes Agent · {s.online === null ? 'checking' : s.online ? 'connected' : 'not reachable'}
        </div>
        <BrainHud />
        <div className="caption" role="region" aria-label="Captions">
          <p aria-live="polite">{captionText}</p>
        </div>
      </main>

      <aside className="panel" aria-label="Conversation">
        <p className="status" role="status">
          <strong>{STATE_LABEL[s.state]}</strong>
          {s.activity && <> — {s.activity}</>}
          {s.state === 'speaking' && <> · tone: {TONE_STYLE[s.tone]?.label ?? s.tone}</>}
        </p>
        {s.error && (
          <p className="error" role="alert">
            {s.error}
          </p>
        )}

        <ol className="transcript" aria-label="Transcript">
          {s.transcript.map((m, i) => (
            <li key={i} className={m.role}>
              <span className="who">{m.role === 'user' ? 'You' : 'Hermes'}</span>
              {m.text}
            </li>
          ))}
          {s.streamingText && (
            <li className="assistant pending">
              <span className="who">Hermes</span>
              {s.streamingText}
            </li>
          )}
        </ol>

        <form onSubmit={submit} className="compose">
          <label htmlFor="msg" className="sr-only">
            Message to Hermes
          </label>
          <textarea
            id="msg"
            ref={inputRef}
            rows={3}
            value={draft}
            placeholder="Ask Hermes… (Enter to send, Shift+Enter for a new line)"
            onChange={(e) => setDraft(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter' && !e.shiftKey) submit(e)
            }}
          />
          <div className="row">
            <button type="submit" disabled={!draft.trim()}>
              Send
            </button>
            <button type="button" onClick={() => conversation.stop()} disabled={!busy}>
              Stop
            </button>
          </div>
        </form>

        <fieldset className="settings">
          <legend>Appearance and audio</legend>
          <label>
            Skin
            <select value={s.skin} onChange={(e) => s.set({ skin: e.target.value })}>
              {Object.entries(SKINS).map(([id, k]) => (
                <option key={id} value={id}>
                  {k.label}
                </option>
              ))}
            </select>
          </label>
          <label>
            Cymatic style
            <select value={s.cymaticStyle} onChange={(e) => s.set({ cymaticStyle: Number(e.target.value) })}>
              <option value={0}>Fluid</option>
              <option value={1}>Crystalline</option>
              <option value={2}>Mixed</option>
            </select>
          </label>
          <label className="check">
            <input type="checkbox" checked={s.tts} onChange={(e) => s.set({ tts: e.target.checked })} />
            Speak replies {voice ? `(on-device voice: ${voice})` : '(no on-device voice found; captions only)'}
          </label>
          <label className="check">
            <input type="checkbox" checked={s.mic} onChange={(e) => s.set({ mic: e.target.checked })} />
            Microphone reactive while listening (visual only, not sent anywhere)
          </label>
        </fieldset>
      </aside>
    </div>
  )
}
