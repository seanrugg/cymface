# Option: local speech servers for cymface

**Status:** option for later, not built. cymface currently runs speech in the
browser (Kokoro and Whisper via transformers.js in a Web Worker, WebGPU when
available, otherwise CPU/WASM). This note describes moving speech into local
servers on the same machine for faster, more real-time conversation, and what
would change in cymface.

## When to switch

Measure on your own hardware first. Switch if, in normal use, any of these hold:

| Metric | Where to read it | Switch if |
|---|---|---|
| First audio after the reply starts streaming | `?debug` console: gap between `Speaking` and first `play` | > 1.5 s |
| Gap between spoken sentences | audible; `play` log timestamps vs clip lengths | audible pauses |
| Transcription time after you stop talking | status shows "transcribing" | > 1 s |
| GPU contention with the LLM | your GPU monitor while Hermes streams | rendering stutters or tokens slow |

Reference point: in the headless test sandbox (no GPU, few cores) Kokoro took
~9 s to synthesize 2.9 s of speech and Whisper ~4 s to transcribe it. A machine
with a GPU will be much faster, but browser speech also shares that GPU with
any local LLM and the 3D face. **Not yet measured on real hardware.**

## Architecture

```
browser (cymface)                 Vite server (127.0.0.1)             local services (127.0.0.1)
 Listener (VAD) ──16 kHz WAV──▶ /speech/stt ─guard─proxy──▶ whisper.cpp  whisper-server :8080 /inference
 Speaker  ◀─audio + timings──── /speech/tts ─guard─proxy──▶ HeadTTS (Node) or Kokoro-FastAPI :8880
 Hermes   ◀──────────────────── /hermes     ─guard─proxy──▶ Hermes gateway :8642
```

The browser never talks to the services directly: same pattern as Hermes
today (one origin, the guard in `tools/hermes-guard.js`, services bound to
127.0.0.1).

## Components

### Speech to text: whisper.cpp `whisper-server`

- C/C++ Whisper with GPU support (Metal, CUDA, Vulkan). Ships an HTTP server; WAV in,
  text out. Defaults to `127.0.0.1:8080`, endpoint `/inference`.
- Build and run (verify flags with `whisper-server -h` for the version you build):

  ```
  git clone https://github.com/ggml-org/whisper.cpp && cd whisper.cpp
  cmake -B build && cmake --build build -j --config Release
  bash ./models/download-ggml-model.sh base.en     # or small.en for accuracy
  ./build/bin/whisper-server -m models/ggml-base.en.bin
  curl 127.0.0.1:8080/inference -F file=@sample.wav -F response_format=json
  ```

- Upgrade path: `small.en` or `large-v3-turbo` for accuracy; use a GPU build to keep them fast.

### Text to speech, option A: HeadTTS (recommended)

- Kokoro-82M (timestamped ONNX variant) with **phoneme timestamps and Oculus
  viseme IDs**, as a Node.js WebSocket/REST server. Visemes would replace
  cymface's spelling-based mouth shapes with accurate ones.
- Same author and data format as the TalkingHead avatar library.
- Caveat from its README: the Node server runs on CPU (WebGPU in
  onnxruntime-node is experimental), so it may be *slower* than WebGPU in the
  browser. Its value is accurate visemes and taking load off the browser, not
  raw speed. Measure.
- Voices must be downloaded into its `./voices` folder before use.

### Text to speech, option B: Kokoro-FastAPI

- Python/Docker server with an OpenAI-compatible `POST /v1/audio/speech`
  (port 8880 by default), streaming audio, voice mixing and timestamped
  captions (word timings, not visemes).
- GPU acceleration is NVIDIA; elsewhere it runs on CPU. Docker may
  also need its own approval on a managed computer.

### Also consider (no server): timestamped Kokoro in the browser

The `onnx-community/Kokoro-82M-v1.0-ONNX-timestamped` model that HeadTTS
uses also runs in the browser (HeadTTS has an in-browser mode). That would give
cymface accurate visemes **without** a server. This is the cheapest next step
if the problem is lip-sync quality rather than speed.

## Changes in cymface

Small, because the speech code already goes through two seams:

1. **`Speaker` takes a `kokoro` object** with `ready()` and
   `synthesize(text, voice, speed) → { audio, sampleRate }`. Add a
   `ServerTTS` with the same shape that calls `/speech/tts`. If the server
   returns visemes/timestamps, pass them through and drive `drive.word` from
   them instead of `speakClip`'s spelling estimate.
2. **`SpeechModels.transcribe(audio16k)`**: add a `ServerSTT` that encodes
   the Float32 audio as a WAV and posts it to `/speech/stt`.
3. **`vite.config.js`**: proxy `/speech/stt` → `STT_URL` (default
   `http://127.0.0.1:8080/inference`) and `/speech/tts` → `TTS_URL`.
4. **`tools/hermes-guard.js`**: add the two paths to the allowlist (POST only),
   same origin checks.
5. **UI**: an "Engine" choice: *In browser* / *Local server*, with health
   checks like the Hermes badge, falling back to in-browser if a server is down.

Estimated effort: about a day including tests (adapters, proxy, guard tests,
a mock server for each, and a latency log in `?debug`).

## Security and licenses

- Bind every service to `127.0.0.1`; nothing listens on the network.
- No API keys involved; the guard still blocks other websites in the browser
  from driving the services.
- Software involved: whisper.cpp (MIT), HeadTTS (MIT) or
  Kokoro-FastAPI (Apache 2.0), and their model weights (Whisper MIT; Kokoro-82M
  Apache 2.0). Confirm licenses on each repo at install time.
- Models are downloaded once; the services run offline afterward.

## Test plan before adopting

1. Run each server alone; time 20 utterances / sentences (median and p95).
2. Same on the in-browser engine on the same machine, with Hermes streaming in
   parallel (GPU contention is the real-world case).
3. Adopt the server path only where it wins on the metrics above.
