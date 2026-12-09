// Per-frame animation inputs. Written by speech and mic code, read inside
// useFrame. Kept outside React state on purpose: updating React state 60x/s
// re-renders the tree every frame (the bug in the original audio hook).
export const drive = {
  speechPulse: 0, // 0..1, kicked on each spoken word, decays per frame
  speaking: false,
  micLevel: 0, // 0..1 RMS from the optional microphone
}
