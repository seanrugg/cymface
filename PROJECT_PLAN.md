# Project Plan: Cymface - AI Front-end Mesh

## Overview
Cymface is a 3D front end for Hermes Agent. It turns agent states (idle, listening, thinking, speaking) into a living, audio-reactive face.

## Design Philosophy
- **Neural integration:** synaptic filaments that light up while the agent thinks.
- **Cymatic resonance:** sound-driven displacement of the face surface.
- **State color:** a clear color per state (not a claim about emotion science).
- **Skins:** a choice of materials, not tied to any AI model.

## Status (verified 2026-12-09)

The earlier phase checkboxes did not match the code: `main.jsx` still rendered
the Vite starter page, so no face, shader or audio code ran. The items below
reflect what is now implemented and tested.

### Phase 1: Scaffolding — done
- [x] Vite + React + three.js (R3F) app that actually mounts the scene.
- [x] State machine: idle, listening, thinking, speaking (`src/lib/conversation.js`).

### Phase 2: Pipeline — done (first pass)
- [x] Humanoid base mesh: MediaPipe canonical face mesh (Apache 2.0), bundled locally.
- [x] Jaw and blink without rigging (per-vertex weights in the shader).
- [x] Hermes Agent API streaming: reasoning, tool progress, content.
- [x] Speak per sentence while the reply streams; captions and transcript.
- [x] On-device TTS only; timed fallback when no local voice exists.
- [x] Optional microphone level for listening visuals.
- [ ] Phoneme-accurate lip-sync (needs a viseme TTS, e.g. HeadTTS/Kokoro).
- [ ] Speech-to-text input.

### Phase 3: Neural & Cymatic Design — done (first pass)
- [x] Synaptic flow filaments with traveling packets (stronger while thinking).
- [x] Cymatic displacement along the surface normal: fluid, crystalline, mixed.
- [x] State colors and three skins (Obsidian and gold, Frosted glass, Liquid chrome).
- [ ] Painted face texture on the mesh UVs (per the research note's Level 1).

### Phase 4: Integration & Polishing — pending
- [ ] Measure time-to-first-speech and GPU load on real hardware with the real Hermes.
- [ ] Hermes Desktop embed.
- [ ] Transition polish.
