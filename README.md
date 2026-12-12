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
  listening. Styles: Fluid morphs smoothly; Crystalline snaps to whole modes;
  Sand piles grains on the nodal lines while loose grains hop; Plasma draws
  flowing, softly flickering filaments; Mixed drifts at random between all of
  them, with a ripple from the mouth now and then.
- **Skins:** three translucent "glass" skins (Hermes, Claude, GPT) that show
  the brain, and two opaque human skins (male and female) with brows, lips and
  human eyes. The cymatics play on every skin; behind a human skin the brain
  is hidden but keeps firing.
- **Show brain:** hide the brain on a glass skin. Neurons still fire, light the
  skin and drive the cymatics.
- **Eyes:** Defined cuts a crisp edge at the lids with a thin lid line and a
  soft socket shade; Soft fades the eye into the face, so on glass skins only
  the glowing iris stays.
- **Face edges:** Solid keeps the face's outline; Cymatic dissolves the border
  into moving nodal lines and ripples, so the edge of the face is the pattern.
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
   npm run models                 # speech models, once (~200 MB); add -- --gpu for the faster WebGPU set (~+530 MB)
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

## Voice: talking and listening

Everything runs on the Mac, in a background worker in the browser. Models
load from `public/models` (downloaded once by `npm run models`); nothing is
sent anywhere.

- **Voice (text to speech):** Kokoro-82M, a natural neural voice, with nine
  voices to choose from and a speed control. Each sentence is synthesized as
  soon as Hermes finishes writing it, while the previous one plays. The mouth
  follows the real audio. If Kokoro isn't ready, cymface falls back to a macOS
  voice (on-device only, best "Premium"/"Enhanced" voice first; add voices in
  System Settings → Accessibility → Spoken Content → System Voice → Manage
  Voices).
- **Listening (speech to text):** turn on **Listening mode** and just talk.
  cymface detects when you start and stop speaking, transcribes with Whisper
  (base.en), and sends it to Hermes. It stops listening while Hermes thinks
  or speaks, so it never transcribes itself. Turn it off and the microphone is
  released (the macOS mic indicator goes off).
- **Who is talking:** under **People**, enroll each person by voice (three
  sentences each). Every utterance is then matched to a voice, and Hermes
  receives it tagged, e.g. `[Name] Tell me a story`, with a system note
  explaining the tags, so it can keep track of who said what. A voice that
  doesn't clearly match anyone is tagged `[Unknown speaker]` instead of
  guessed. **Voice profiles are biometric data:** they stay in this browser on
  this Mac (localStorage), are never sent to Hermes (only the name is), and
  **Forget** deletes one. Typed messages can be tagged too ("Typed messages are
  from").
- With `npm run models -- --gpu` and a WebGPU browser, both models run on the
  GPU; otherwise on CPU (WASM). The panel shows which.

For faster, more real-time speech using local servers (whisper.cpp, HeadTTS),
see [docs/local-speech-servers.md](docs/local-speech-servers.md).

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
| `src/lib/speech.worker.js` | Kokoro and Whisper, off the main thread |
| `src/lib/speech.js` | Sentence queue: Kokoro, system voice, or timed |
| `src/lib/audio.js` | Playback level meter; microphone listener |
| `src/lib/vad.js` | Voice activity detection, resampling, Whisper phantom filter |
| `src/lib/speakers.js` | Voice profiles, matching, speaker tags for Hermes |
| `tools/fetch-models.mjs` | Downloads models and the WASM runtime for offline use |
| `tools/hermes-guard.js` | Proxy guard |
| `tools/mock-hermes.mjs` | Hermes stand-in for testing |

## Credits

Face mesh: MediaPipe canonical face model, Apache 2.0
(`src/assets/mesh/LICENSE-MEDIAPIPE`). Speech: Kokoro-82M (Apache 2.0) via
kokoro-js, Whisper base.en (MIT) and WeSpeaker ResNet34 (CC BY 4.0,
`onnx-community/wespeaker-voxceleb-resnet34-LM`) via transformers.js; downloaded by
`npm run models`, not stored in the repo.
