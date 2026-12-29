import { useEffect, useRef, useState } from 'react'
import Scene from './components/Scene'
import { faceStore, useFaceStore, SKINS, EDGES, EYES, STYLES, TONE_STYLE } from './store/useFaceStore.js'
import { createConversation, catchUpPrompt } from './lib/conversation.js'
import { Speaker, localVoices } from './lib/speech.js'
import { SpeechModels } from './lib/speechModels.js'
import { AudioPlayer, Listener, unlockAudio } from './lib/audio.js'
import { isPhantomTranscript } from './lib/vad.js'
import { SpeakerBook, tagged, SPEAKER_SYSTEM_PROMPT } from './lib/speakers.js'
import { KOKORO_VOICES } from './lib/voices.js'
import { checkHealth } from './lib/hermes.js'
import { drive, stimulate } from './lib/drive.js'
import { regionForTool, REGION_IDS } from './lib/brain.js'
import BrainHud from './components/BrainHud.jsx'
import { Section, Info } from './components/Ui.jsx'

// Safari reloads a tab that uses a lot of memory, and its WebGPU keeps extra
// copies of model weights, so "Automatic" runs the speech models on the CPU there.
const SAFARI = typeof navigator !== 'undefined' && /^((?!chrome|chromium|crios|edg|android).)*safari/i.test(navigator.userAgent)
const speechDevice = (setting) => (setting === 'auto' && SAFARI ? 'cpu' : setting)

// ---- Settings that persist between sessions (per browser). ----
const SAVED = ['showCaptions', 'skin', 'cymaticStyle', 'showBrain', 'edges', 'eyes', 'tts', 'engine', 'kokoroVoice', 'speed', 'systemVoice', 'voiceDevice']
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

// ---- People: voice profiles for "who is talking" (stay in this browser). ----
const ENROLL_SAMPLES = 3
let book = new SpeakerBook()
try {
  book = new SpeakerBook(JSON.parse(localStorage.getItem('cymface.speakers') || '[]'))
} catch {
  // no saved profiles
}
const peopleSummary = () => book.people.map((p) => ({ name: p.name, count: p.samples.length }))
function saveBook() {
  try {
    localStorage.setItem('cymface.speakers', JSON.stringify(book))
  } catch {
    // storage full or unavailable; profiles last for this session
  }
  faceStore.getState().set({ people: peopleSummary() })
}
faceStore.getState().set({ people: peopleSummary(), enrolling: null, enrollCount: 0, heard: null, typingAs: '' })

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
const conversation = createConversation({
  store: faceStore,
  speaker,
  onEvent,
  // Only when people are enrolled: explains the [Name] tags to Hermes.
  systemPrompt: () => (book.people.length ? SPEAKER_SYSTEM_PROMPT : ''),
  // Remember a turn in progress, so a reload can say what was cut off.
  onTurn: (phase, turn) => {
    try {
      if (phase === 'start') sessionStorage.setItem('cymface.pending', JSON.stringify({ display: turn.display, at: Date.now() }))
      else sessionStorage.removeItem('cymface.pending')
    } catch {
      // storage unavailable
    }
  },
})

// ---- Keep the conversation across a reload of this tab (e.g. Safari
// reloading a page that uses a lot of memory). sessionStorage: this tab only,
// cleared when the tab closes. ----
try {
  const saved = JSON.parse(sessionStorage.getItem('cymface.session') || 'null')
  if (saved?.transcript?.length) {
    conversation.history.push(...saved.history)
    faceStore.getState().set({ transcript: saved.transcript, recovered: true })
  }
  const pending = JSON.parse(sessionStorage.getItem('cymface.pending') || 'null')
  sessionStorage.removeItem('cymface.pending')
  if (pending?.display) faceStore.getState().set({ recovered: true, interrupted: pending.display })

} catch {
  // nothing to restore
}
faceStore.subscribe((s, prev) => {
  if (s.transcript === prev.transcript) return
  try {
    sessionStorage.setItem('cymface.session', JSON.stringify({ transcript: s.transcript.slice(-60), history: conversation.history.slice(-40) }))
  } catch {
    // storage full; keep going
  }
})
function clearConversation() {
  conversation.stop()
  conversation.history.length = 0
  faceStore.getState().set({ transcript: [], streamingText: '', caption: '', recovered: false, interrupted: '' })
  try {
    sessionStorage.removeItem('cymface.session')
  } catch {
    // ignore
  }
}

// ---- Always-listening mode: hear -> transcribe -> send. ----
const listener = new Listener({
  onStart: () => {
    faceStore.getState().set({ hearing: 'speech' })
    stimulate('occipital', 4, 1.3, 'your voice')
  },
  onUtterance: async (audio) => {
    const st = faceStore.getState()
    const seconds = audio.length / 16000
    try {
      // Enrolling: this utterance is a voice sample, not a message.
      if (st.enrolling) {
        if (!models.ready('spk')) throw new Error('Voice recognition is still loading.')
        st.set({ hearing: 'transcribing' })
        if (seconds < 1.5) {
          faceStore.getState().set({ hearing: '', error: 'That sample was too short. Say a full sentence.' })
          return
        }
        book.add(st.enrolling, await models.embed(audio))
        saveBook()
        const n = st.enrollCount + 1
        faceStore.getState().set({ hearing: '', error: '', enrollCount: n, ...(n >= ENROLL_SAMPLES ? { enrolling: null } : {}) })
        stimulate('limbic', 6, 1.4, `learning ${st.enrolling}'s voice`)
        return
      }
      st.set({ hearing: 'transcribing' })
      stimulate('temporal', 5, 1.3)
      if (!models.ready('stt')) throw new Error('Speech recognition is still loading (or not installed: npm run models).')
      const identify = book.people.length && models.ready('spk')
      const [text, vector] = await Promise.all([models.transcribe(audio), identify ? models.embed(audio) : null])
      faceStore.getState().set({ hearing: '' })
      if (isPhantomTranscript(text, seconds)) return
      if (!vector) return conversation.send(text)
      const who = book.identify(vector, seconds)
      faceStore.getState().set({ heard: { name: who.name, score: who.score } })
      if (who.name) stimulate('limbic', 3, 1.2, who.name)
      conversation.send(tagged(text, who.name), { display: text, speaker: who.name ?? 'Unknown speaker' })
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

async function startEnrolling(name) {
  name = name.trim()
  if (!name) return
  const s = faceStore.getState()
  if (!s.listen) await toggleListening()
  faceStore.getState().set({ enrolling: name, enrollCount: 0, error: '' })
}
function forgetPerson(name) {
  book.remove(name)
  saveBook()
  if (faceStore.getState().typingAs === name) faceStore.getState().set({ typingAs: '' })
}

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

/** One line for all speech models when they agree, else the ones that need attention. */
function speechSummary(models) {
  const list = [models.tts, models.stt, models.spk]
  if (list.every((m) => m.state === 'ready')) {
    const devices = new Set(list.map((m) => (m.device === 'webgpu' ? 'GPU' : 'CPU')))
    return `Speech models ready (${[...devices].join(' + ')})`
  }
  return null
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
  const [newPerson, setNewPerson] = useState('')
  // Keep the chat at the newest message, unless the reader has scrolled up.
  const chatRef = useRef(null)
  const stick = useRef(true)
  useEffect(() => {
    const el = chatRef.current
    if (el && stick.current) el.scrollTop = el.scrollHeight
  }, [s.transcript.length, s.streamingText])
  // ...and when the chat area changes size (a section opened or closed).
  useEffect(() => {
    const el = chatRef.current
    if (!el || typeof ResizeObserver === 'undefined') return
    const ro = new ResizeObserver(() => {
      if (stick.current) el.scrollTop = el.scrollHeight
    })
    ro.observe(el)
    return () => ro.disconnect()
  }, [])
  const busy = s.state === 'thinking' || s.state === 'speaking'

  useEffect(() => models.init({ ttsDevice: speechDevice(faceStore.getState().voiceDevice) }), [])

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
    const as = faceStore.getState().typingAs
    if (as) conversation.send(tagged(draft, as), { display: draft, speaker: as })
    else conversation.send(draft)
    setDraft('')
  }

  // Captions show only the sentence being spoken; the full reply is in the chat.
  const captionText = s.showCaptions ? s.caption : ''
  const speechOk = speechSummary(s.models)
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
        {s.enrolling && (
          <p className="enroll" role="status">
            Learning <strong>{s.enrolling}</strong>'s voice: say a full sentence ({Math.min(s.enrollCount + 1, ENROLL_SAMPLES)} of {ENROLL_SAMPLES}).{' '}
            <button type="button" onClick={() => s.set({ enrolling: null })}>
              Done
            </button>
          </p>
        )}
        {s.error && (
          <p className="error" role="alert">
            {s.error}
          </p>
        )}

        {s.recovered && !s.interrupted && (
          <p className="hint">
            The page reloaded; the conversation was restored.{' '}
            <button type="button" className="link" onClick={() => s.set({ recovered: false })}>
              Dismiss
            </button>
          </p>
        )}
        {s.interrupted && (
          <div className="notice" role="status">
            <p>
              The page reloaded while Hermes was answering: “{s.interrupted.length > 120 ? `${s.interrupted.slice(0, 120)}…` : s.interrupted}”
              Hermes keeps working, but that reply can’t reach this page.
            </p>
            <button
              type="button"
              onClick={() => {
                const text = s.interrupted
                s.set({ interrupted: '', recovered: false })
                conversation.send(catchUpPrompt(text), { display: 'What was your reply? (the page reloaded)' })
              }}
            >
              Ask Hermes for that reply
            </button>{' '}
            <button type="button" className="link" onClick={() => s.set({ interrupted: '', recovered: false })}>
              Dismiss
            </button>
          </div>
        )}
        <ol
          className="transcript"
          aria-label="Conversation history"
          ref={chatRef}
          tabIndex={0}
          onScroll={(e) => {
            const el = e.currentTarget
            stick.current = el.scrollHeight - el.scrollTop - el.clientHeight < 80
          }}
        >
          {s.transcript.map((m, i) => (
            <li key={i} className={m.role}>
              <span className="who">{m.role === 'user' ? m.speaker ?? 'You' : 'Hermes'}</span>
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
            <button type="button" onClick={clearConversation} disabled={!s.transcript.length} title="Start a new conversation">
              Clear
            </button>
          </div>
        </form>

        <div className="sections">
        <Section id="people" title="People" summary={s.people.length ? s.people.map((p) => p.name).join(', ') : 'none enrolled'}>
          <p className="section-help">
            <Info label="About People">
              Enroll each person by voice so Hermes knows who is talking. Voice profiles stay in this browser on this device; only the name is
              sent to Hermes.
            </Info>
          </p>
          <ul className="people">
            {s.people.map((p) => (
              <li key={p.name}>
                <span>
                  {p.name} · {p.count} sample{p.count === 1 ? '' : 's'}
                </span>
                <button type="button" onClick={() => startEnrolling(p.name)} disabled={!!s.enrolling}>
                  Add sample
                </button>
                <button type="button" onClick={() => forgetPerson(p.name)} aria-label={`Forget ${p.name}'s voice`}>
                  Forget
                </button>
              </li>
            ))}
          </ul>
          <form
            className="row"
            onSubmit={(e) => {
              e.preventDefault()
              startEnrolling(newPerson)
              setNewPerson('')
            }}
          >
            <label htmlFor="person" className="sr-only">
              Name of the person to enroll
            </label>
            <input id="person" value={newPerson} onChange={(e) => setNewPerson(e.target.value)} placeholder="Name" />
            <button type="submit" disabled={!newPerson.trim() || !!s.enrolling || s.models.spk?.state !== 'ready'}>
              Enroll by voice
            </button>
          </form>
          {s.people.length > 0 && (
            <label>
              Typed messages are from
              <select value={s.typingAs} onChange={(e) => s.set({ typingAs: e.target.value })}>
                <option value="">(not tagged)</option>
                {s.people.map((p) => (
                  <option key={p.name} value={p.name}>
                    {p.name}
                  </option>
                ))}
              </select>
            </label>
          )}
          {s.heard && (
            <p className="hint">
              Last voice: {s.heard.name ?? 'not recognized'} (match {Math.round(s.heard.score * 100)}%)
            </p>
          )}
        </Section>

        <Section
          id="voice"
          title="Voice"
          summary={`${s.tts ? (s.engine === 'kokoro' ? KOKORO_VOICES.find((v) => v.id === s.kokoroVoice)?.label ?? 'Kokoro' : 'System voice') : 'Muted'}${speechOk ? '' : ' · models not ready'}`}
        >
          <label className="check">
            <input type="checkbox" checked={s.tts} onChange={(e) => s.set({ tts: e.target.checked })} />
            Speak replies
          </label>
          <label className="check">
            <input type="checkbox" checked={s.showCaptions} onChange={(e) => s.set({ showCaptions: e.target.checked })} />
            Captions on the face
          </label>
          <label>
            Engine
            <select value={s.engine} onChange={(e) => s.set({ engine: e.target.value })}>
              <option value="kokoro">Kokoro (natural voice, on-device)</option>
              <option value="system">System voice (on-device)</option>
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
              <label>
                <span>
                  Speech models run on{' '}
                  <Info label="About where speech models run">
                    The CPU uses smaller models and steadier memory; Safari reloads tabs that use a lot of memory, so Automatic picks the CPU
                    there. The GPU is faster but uses more memory.
                  </Info>
                </span>
                <select
                  value={s.voiceDevice}
                  onChange={(e) => {
                    s.set({ voiceDevice: e.target.value })
                    speaker.cancel()
                    models.restart({ ttsDevice: speechDevice(e.target.value) })
                  }}
                >
                  <option value="auto">{SAFARI ? 'Automatic (CPU in Safari)' : 'Automatic (GPU when available)'}</option>
                  <option value="gpu">GPU</option>
                  <option value="cpu">CPU</option>
                </select>
              </label>
              {!kokoroReady && <p className="hint">Using the system voice until Kokoro is ready.</p>}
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
          {speechOk ? (
            <p className="hint">
              {speechOk}{' '}
              <Info label="Speech model details">
                {modelLine('Voice (Kokoro)', s.models.tts)}
                <br />
                {modelLine('Speech recognition (Whisper)', s.models.stt)}
                <br />
                {modelLine('Voice recognition (WeSpeaker)', s.models.spk)}
              </Info>
            </p>
          ) : (
            <p className="hint">
              {modelLine('Voice (Kokoro)', s.models.tts)}
              <br />
              {modelLine('Speech recognition (Whisper)', s.models.stt)}
              <br />
              {modelLine('Voice recognition (WeSpeaker)', s.models.spk)}
            </p>
          )}
        </Section>

        <Section
          id="appearance"
          title="Appearance"
          summary={`${(SKINS[s.skin]?.label ?? '').replace(/ \(.*\)$/, '')} · ${STYLES.find((st) => st.id === s.cymaticStyle)?.label ?? ''}`}
        >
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
              {STYLES.map((st) => (
                <option key={st.id} value={st.id}>
                  {st.label}
                </option>
              ))}
            </select>
          </label>
          <label>
            Face edges
            <select value={s.edges} onChange={(e) => s.set({ edges: e.target.value })}>
              {Object.entries(EDGES).map(([id, label]) => (
                <option key={id} value={id}>
                  {label}
                </option>
              ))}
            </select>
          </label>
          <label>
            Eyes
            <select value={s.eyes} onChange={(e) => s.set({ eyes: e.target.value })}>
              {Object.entries(EYES).map(([id, label]) => (
                <option key={id} value={id}>
                  {label}
                </option>
              ))}
            </select>
          </label>
          <span className="check-row">
            <label className="check">
              <input
                type="checkbox"
                checked={s.showBrain && SKINS[s.skin]?.kind !== 'human'}
                disabled={SKINS[s.skin]?.kind === 'human'}
                onChange={(e) => s.set({ showBrain: e.target.checked })}
              />
              Show brain
            </label>
            <Info label="About Show brain">
              {SKINS[s.skin]?.kind === 'human'
                ? 'Hidden behind this skin. Neurons still fire and drive the cymatics.'
                : 'Neurons fire and drive the cymatics whether or not the brain is shown.'}
            </Info>
          </span>
        </Section>
        </div>
      </aside>
    </div>
  )
}
