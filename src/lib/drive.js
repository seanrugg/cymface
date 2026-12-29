// Per-frame animation inputs. Written by speech and mic code, read inside
// useFrame. Kept outside React state on purpose: updating React state 60x/s
// re-renders the tree every frame (the bug in the original audio hook).
export const drive = {
  speechPulse: 0, // 0..1, kicked on each spoken word, decays per frame
  speaking: false,
  micLevel: 0, // 0..1 RMS from the optional microphone
  word: null, // { shapes, duration, t0 } for the word being spoken (see visemes.js)
  levelFn: null, // () => 0..1 loudness of the voice audio, while a clip plays
  toneFn: null, // () => 0..1 brightness (spectral centroid) of the voice audio
  micTone: 0, // 0..1 brightness of the microphone signal
  speakEndedAt: 0, // performance.now() when the face last stopped talking
  wordSerial: 0, // increments per spoken word
  stimuli: [], // [{ region, count, strength, note }] queued for the brain
  // Read by the activity panel: 0..1 firing level per region, and what lit it.
  brain: { level: {}, note: {} },
}

/**
 * Queue stimulus for a brain region (see REGIONS in brain.js). `note` is shown
 * next to the region in the activity panel, e.g. the tool name. Bounded.
 */
export function stimulate(region, count = 2, strength = 1.2, note) {
  if (drive.stimuli.length < 64) drive.stimuli.push({ region, count, strength, note })
}
