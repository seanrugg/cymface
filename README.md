# cymface

A face for Hermes Agent. A 3D face (MediaPipe's canonical face mesh) that
thinks, speaks and listens in step with a local Hermes Agent:

- **Brain behind the face:** ~420 neurons inside the head, seen through
  translucent skin, in seven colored regions that light up for what Hermes is
  doing. An Activity panel names the same thing in text.

  | Region | Lights up for |
  |---|---|
  | Reasoning (violet) | thinking, planning, model prefill |
  | Language (cyan) | reply text streaming |
  | Speech (gold) | each spoken word |
  | Action (orange) | terminal, code, file writes (tool name shown) |
  | Perception (green) | your message, file reads, search, web |
  | Memory (pink) | memory, skills, session recall |
  | Autonomic (blue) | idle background |

- **Cymatic skin:** Chladni figures (the patterns sand makes on a vibrating
  plate) glow on the skin and displace it. The pattern changes with each mouth
  shape while speaking, shimmers while thinking, and follows the mic while
  listening. Fluid morphs smoothly; Crystalline snaps to whole modes; Mixed
  adds a ripple from the mouth.
- **Mouth:** shaped per letter of each spoken word (open, spread, rounded).
- **Eyes:** iris and pupil with saccades; look up and away while thinking,
  hold your gaze while speaking or listening. Natural and double blinks.
- **Tone:** each sentence is read for tone (positive, concerned, uncertain,
  curious, excited, neutral), which sets color, smile or frown, brows and head
  tilt. The tone is also shown as text in the status line.
- Captions for every sentence.

Everything runs on the machine: no CDN assets, no cloud TTS, no telemetry.

## How it works

```
browser (127.0.0.1:5173)                  Vite server                    Hermes Agent
 text box ──POST /hermes/v1/chat/completions──▶ guard ─▶ proxy + Bearer key ──▶ :8642 (stream)
 face  ◀── reasoning / hermes.tool.progress / content deltas (SSE) ◀────────────┘
   │  thinking: tilt, violet filaments, "Using <tool>" status
   │  content → sentence splitter → on-device TTS (or timed) → speaking: jaw, captions
   └─ idle: blink, drift, breathing        listening: while typing, or mic level (opt-in)
```

## Install (Mac Studio)

Requires Node 20.19+ (or 22.12+) and Hermes Agent.

1. **Enable the Hermes API server.** In `~/.hermes/.env`:

   ```
   API_SERVER_ENABLED=true
   API_SERVER_KEY=<long random string, e.g. from: openssl rand -hex 32>
   ```

   Restart the Hermes gateway, then check: `curl http://127.0.0.1:8642/health`.
   No CORS setting is needed; the browser never talks to Hermes directly.

2. **Install cymface.**

   ```
   git clone https://github.com/seanrugg/cymface.git && cd cymface
   npm ci
   cp .env.example .env.local     # set HERMES_API_KEY to the same value as API_SERVER_KEY
   npm run dev                    # http://127.0.0.1:5173
   ```

   For a steadier setup: `npm run build && npm run preview` (http://127.0.0.1:4173).

### Try it without Hermes

```
npm run mock:hermes                       # fake Hermes on :8642, key "dev-key"
HERMES_API_KEY=dev-key npm run dev
```

The mock streams reasoning, a `hermes.tool.progress` event, keepalives and a
three-sentence reply. Send a message containing "error" to test the error path.

## Security

Hermes' API gives full agent access, terminal included. cymface keeps that contained:

- The key lives in `.env.local` (git-ignored) and is added by the Vite server.
  It has no `VITE_` prefix, so it is never in the browser bundle.
- `tools/hermes-guard.js` refuses cross-site requests (another website open in
  the same browser can't drive Hermes through the proxy), requires an
  `X-Cymface` header, and exposes only chat, models and health. Runs,
  approvals, jobs and sessions are closed.
- The dev and preview servers bind to 127.0.0.1 only.
- **Limit:** any local process on the Mac can call the proxy. On a shared
  machine, treat a running cymface server like the key itself.

## Speech

Replies are spoken with the browser's speech synthesis, **on-device voices only**
(`localService`). Voices that send text to a vendor's cloud (e.g. Chrome's
"Google" voices) are never used. If no local voice is found, captions still
play on a timer and the face still animates. Safari and Chrome on macOS see the
system voices (Settings → Accessibility → Spoken Content to add more).

Mouth shapes come from the spelling of each word as the voice reaches it, so
they read as speech but are not phoneme-accurate.
`src/lib/speech.js` is the seam for a viseme-capable local TTS such as
HeadTTS/Kokoro.

## Accessibility (508)

Captions for every spoken sentence (`aria-live`), a full text transcript,
status announced via `role="status"`, labeled controls, visible focus,
keyboard-only use (Enter sends, Shift+Enter newline), and
`prefers-reduced-motion` turns off head drift and cymatic motion.

## Develop

```
npm test        # unit tests (vitest)
npm run lint    # oxlint
npm run build
```

| Path | What |
|---|---|
| `src/lib/hermes.js` | Streams chat completions; normalizes reasoning, tool progress, content |
| `src/lib/sse.js` | SSE parser (named events, keepalives, split chunks) |
| `src/lib/sentences.js` | Splits the token stream into speakable sentences |
| `src/lib/conversation.js` | Hermes stream → face state machine |
| `src/lib/speech.js` | Sentence queue, on-device TTS, timed fallback |
| `src/lib/faceMesh.js` | Parses the mesh, opens the mouth, jaw/blink/eye/brow/corner weights |
| `src/lib/brain.js` | Brain volume behind the face, regions, tool → region map |
| `src/lib/neural.js` | Spiking network simulation |
| `src/lib/visemes.js` | Letter-driven mouth shapes per word |
| `src/lib/affect.js` | Per-sentence tone (local word list; a display cue, not a classifier) |
| `src/components/Brain.jsx` | Renders the brain; maps Hermes activity to regions |
| `src/components/BrainHud.jsx` | Text panel of region activity |
| `src/shaders/FaceShader.js` | Jaw, blink, cymatics, lighting, neural filaments |
| `tools/hermes-guard.js` | Proxy guard |
| `tools/mock-hermes.mjs` | Hermes stand-in for testing |

## Credits

Face mesh: MediaPipe canonical face model, Apache 2.0
(`src/assets/mesh/LICENSE-MEDIAPIPE`).
