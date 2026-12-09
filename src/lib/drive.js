// Per-frame animation inputs. Written by speech and mic code, read inside
// useFrame. Kept outside React state on purpose: updating React state 60x/s
// re-renders the tree every frame (the bug in the original audio hook).
export const drive = {
  speechPulse: 0, // 0..1, kicked on each spoken word, decays per frame
  speaking: false,
  micLevel: 0, // 0..1 RMS from the optional microphone
  word: null, // { shapes, duration, t0 } for the word being spoken (see visemes.js)
  wordSerial: 0, // increments per spoken word
  stimuli: [], // [{ region, count, strength }] queued for the neural layer
}

/** Queue neural stimulus for a face region (see REGION_ANCHORS). Bounded. */
export function stimulate(region, count = 2, strength = 1.2) {
  if (drive.stimuli.length < 64) drive.stimuli.push({ region, count, strength })
}
