import { useEffect, useRef, useState } from 'react'
import Scene from './components/Scene'
import { faceStore, useFaceStore, SKINS, TONE_STYLE } from './store/useFaceStore.js'
import { createConversation } from './lib/conversation.js'
import { Speaker, localVoices } from './lib/speech.js'
import { SpeechModels } from './lib/speechModels.js'
import { AudioPlayer, Listener, unlockAudio } from './lib/audio.js'
import { isPhantomTranscript } from './lib/vad.js'
import { KOKORO_VOICES } from './lib/voices.js'
import { checkHealth } from './lib/hermes.js'
import { drive, stimulate } from './lib/drive.js'
import { regionForTool, REGION_IDS } from './lib/brain.js'
import BrainHud from './components/BrainHud.jsx'

// ---- Settings that persist between sessions (per browser). ----
const SAVED = ['skin', 'cymaticStyle', 'tts', 'engine', 'kokoroVoice', 'speed', 'systemVoice']
try {
  const saved = JSON.parse(localStorage.getItem('cymface.settings') || '{}')
  faceStore.getState().set(Object.fromEntries(Object.entries(saved).filter(([k]) => SAVED.includes(k))))
} catch {
  // storage unavailable; use defaults
}
faceStore.subscribe((s) => {
  try {
    localStorage.setItem('cymface.settings', JSON.stringify(Object.fromEntries(SAVED.map((k) => [k, s[k]]))))
  } catch {
    // ignore
  }
})

// ---- Speech: models in a worker, playback, speaker. ----
const models = new SpeechModels({
  onStatus: (model, info) => {
    const st = faceStore.getState()
    st.set({ models: { ...st.models, [model]: { state: info.state, device: info.device, pct: info.pct, message: info.message } } })
  },
})
const player = new AudioPlayer()
const speaker = new Speaker({
  drive,
  ttsEnabled: () => faceStore.getState().tts,
  kokoro: models,
  player,
  config: () => {
    const s = faceStore.getState()
    return { engine: s.engine, voice: s.kokoroVoice, speed: s.speed, systemVoice: s.systemVoice }
  },
})

// ---- Hermes events light up brain regions (see REGIONS in lib/brain.js). ----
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

// ---- Always-listening mode: hear -> transcribe -> send. ----
const listener = new Listener({
  onStart: () => {
    faceStore.getState().set({ hearing: 'speech' })
    stimulate('occipital', 4, 1.3, 'your voice')
  },
  onUtterance: async (audio) => {
    const st = faceStore.getState()
    st.set({ hearing: 'transcribing' })
    stimulate('temporal', 5, 1.3)
    try {
      if (!models.ready('stt')) throw new Error('Speech recognition is still loading (or not installed: npm run models).')
      const text = await models.transcribe(audio)
      faceStore.getState().set({ hearing: '' })
      if (isPhantomTranscript(text, audio.length / 16000)) return
      conversation.send(text)
    } catch (e) {
      faceStore.getState().set({ hearing: '', error: e.message })
    }
  },
  onLevel: (l, tone = 0) => {
    drive.micLevel = l
    drive.micTone = tone
  },
  // Half-duplex: don't listen while Hermes is working or talking, or to the tail of its voice.
  isMuted: () => {
    const s = faceStore.getState()
    return s.state === 'thinking' || s.state === 'speaking' || s.hearing === 'transcribing' || performance.now() - drive.speakEndedAt < 600
  },
  onError: (msg) => faceStore.getState().set({ error: msg, listen: false }),
})

async function toggleListening() {
  const s = faceStore.getState()
  if (s.listen) {
    listener.stop()
    s.set({ listen: false, hearing: '' })
    return
  }
  unlockAudio() // inside the click
  speaker.unlock()
  const ok = await listener.start()
  faceStore.getState().set({ listen: ok, error: ok ? '' : faceStore.getState().error })
}

// ?debug exposes internals for testing and troubleshooting in the console.
if (typeof location !== 'undefined' && new URLSearchParams(location.search).has('debug')) {
  globalThis.__cymface = { models, speaker, conversation, listener, store: faceStore, drive }
}

const STATE_LABEL = { idle: 'Idle', listening: 'Listening', thinking: 'Thinking', speaking: 'Speaking' }
const HEARING_LABEL = { speech: 'hearing you', transcribing: 'transcribing' }

function useSystemVoices() {
  const [voices, setVoices] = useState([])
  useEffect(() => {
    const synth = globalThis.speechSynthesis
    if (!synth) return
    const update = () => setVoices(localVoices(synth.getVoices()))
    update()
    synth.addEventListener?.('voiceschanged', update)
    return () => synth.removeEventListener?.('voiceschanged', update)
  }, [])
  return voices
}

function modelLine(name, m) {
  if (!m || m.state === 'idle') return `${name}: starting`
  if (m.state === 'loading') return `${name}: loading${m.pct != null ? ` ${m.pct}%` : ''}`
  if (m.state === 'ready') return `${name}: ready (${m.device === 'webgpu' ? 'GPU' : 'CPU'})`
  if (m.state === 'missing') return `${name}: not installed (run npm run models)`
  return `${name}: error${m.message ? ` (${m.message})` : ''}`
}

export default function App() {
  const s = useFaceStore((x) => x)
  const [draft, setDraft] = useState('')
  const inputRef = useRef(null)
  const systemVoices = useSystemVoices()
  const busy = s.state === 'thinking' || s.state === 'speaking'

  useEffect(() => models.init(), [])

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

  // "Listening" while listening mode is on or the user is typing, and Hermes is not busy.
  useEffect(() => {
    const st = faceStore.getState()
    if (busy) return
    const listening = s.listen || draft.trim().length > 0
    if (listening && st.state === 'idle') st.set({ state: 'listening' })
    if (!listening && st.state === 'listening') st.set({ state: 'idle' })
  }, [draft, s.listen, busy, s.state])

  const submit = (e) => {
    e?.preventDefault()
    if (!draft.trim()) return
    unlockAudio() // must run inside the click/keypress, before any await
    speaker.unlock()
    conversation.send(draft)
    setDraft('')
  }

  const lastAssistant = [...s.transcript].reverse().find((m) => m.role === 'assistant')
  const captionText = s.caption || (s.state === 'idle' || s.state === 'listening' ? lastAssistant?.text ?? '' : '')
  const kokoroReady = s.models.tts.state === 'ready'

  return (
    <div className="app">
      <main className="stage">
        <Scene />
        <div className="badge" title="Rendered persona; answers come from the model named here">
          <span className={`dot ${s.online === null ? '' : s.online ? 'ok' : 'down'}`} aria-hidden="true" />
          Hermes Agent · {s.online === null ? 'checking' : s.online ? 'connected' : 'not reachable'}
          {s.listen && <span className="live">● mic on</span>}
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
          {s.state === 'listening' && s.hearing && <> — {HEARING_LABEL[s.hearing]}</>}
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

        <button
          type="button"
          className={`listen ${s.listen ? 'on' : ''}`}
          aria-pressed={s.listen}
          onClick={toggleListening}
          disabled={s.models.stt.state !== 'ready' && !s.listen}
          title={s.models.stt.state === 'ready' ? '' : 'Speech recognition is not ready yet'}
        >
          {s.listen ? 'Listening mode: on — just talk' : 'Listening mode: off'}
        </button>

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
          <legend>Voice</legend>
          <label className="check">
            <input type="checkbox" checked={s.tts} onChange={(e) => s.set({ tts: e.target.checked })} />
            Speak replies
          </label>
          <label>
            Engine
            <select value={s.engine} onChange={(e) => s.set({ engine: e.target.value })}>
              <option value="kokoro">Kokoro (natural voice, on-device)</option>
              <option value="system">macOS system voice</option>
            </select>
          </label>
          {s.engine === 'kokoro' ? (
            <>
              <label>
                Voice
                <select value={s.kokoroVoice} onChange={(e) => s.set({ kokoroVoice: e.target.value })}>
                  {KOKORO_VOICES.map((v) => (
                    <option key={v.id} value={v.id}>
                      {v.label}
                    </option>
                  ))}
                </select>
              </label>
              <label>
                Speed {s.speed.toFixed(2)}×
                <input type="range" min="0.8" max="1.3" step="0.05" value={s.speed} onChange={(e) => s.set({ speed: Number(e.target.value) })} />
              </label>
              {!kokoroReady && <p className="hint">Until Kokoro is ready, replies use the system voice.</p>}
            </>
          ) : (
            <label>
              Voice
              <select value={s.systemVoice} onChange={(e) => s.set({ systemVoice: e.target.value })}>
                <option value="">Best available</option>
                {systemVoices.map((v) => (
                  <option key={v.name} value={v.name}>
                    {v.name}
                  </option>
                ))}
              </select>
            </label>
          )}
          <p className="hint">
            {modelLine('Voice (Kokoro)', s.models.tts)}
            <br />
            {modelLine('Speech recognition (Whisper)', s.models.stt)}
          </p>
        </fieldset>

        <fieldset className="settings">
          <legend>Appearance</legend>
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
        </fieldset>
      </aside>
    </div>
  )
}
