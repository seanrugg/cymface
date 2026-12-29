// Uniforms are GPU inputs, not React state; mutating them in useFrame is the intended R3F pattern.
/* oxlint-disable react/immutability */
import { useMemo, useRef } from 'react'
import { useFrame } from '@react-three/fiber'
import * as THREE from 'three'
import objText from '../assets/mesh/canonical_face_model.obj?raw'
import { buildFace } from '../lib/faceMesh.js'
import { visemeAt } from '../lib/visemes.js'
import { drive } from '../lib/drive.js'
import { faceStore, SKINS, STATE_COLORS, TONE_STYLE, STATE_EXPRESSION, STYLES, MIXED, randomBlend } from '../store/useFaceStore.js'
import { createFaceUniforms, vertexShader, fragmentShader, cavityVS, cavityFS } from '../shaders/FaceShader.js'
import Brain from './Brain.jsx'

const reducedMotion = typeof matchMedia === 'function' && matchMedia('(prefers-reduced-motion: reduce)').matches
const TONE_HOLD = 8 // seconds the last tone stays on the face after speaking

function buildGeometry(f) {
  const g = new THREE.BufferGeometry()
  g.setAttribute('position', new THREE.BufferAttribute(f.positions, 3))
  g.setAttribute('uv', new THREE.BufferAttribute(f.uvs, 2))
  g.setAttribute('aJaw', new THREE.BufferAttribute(f.jaw, 1))
  g.setAttribute('aBlink', new THREE.BufferAttribute(f.blink, 1))
  g.setAttribute('aEye', new THREE.BufferAttribute(f.eye, 1))
  g.setAttribute('aEyeLocal', new THREE.BufferAttribute(f.eyeLocal, 2))
  g.setAttribute('aCorner', new THREE.BufferAttribute(f.corner, 1))
  g.setAttribute('aBrow', new THREE.BufferAttribute(f.brow, 1))
  g.setAttribute('aBrowInner', new THREE.BufferAttribute(f.browInner, 1))
  g.setAttribute('aLip', new THREE.BufferAttribute(f.lip, 1))
  g.setAttribute('aEdge', new THREE.BufferAttribute(f.edge, 1))
  g.setIndex(f.indices)
  g.computeVertexNormals()
  return g
}

// The mouth cavity shares the face's vertices (so it follows the jaw) with the
// triangles that used to close the mouth.
function buildCavity(face, faceGeo) {
  const g = new THREE.BufferGeometry()
  for (const name of ['position', 'normal', 'aJaw', 'aBlink', 'aCorner', 'aBrow', 'aBrowInner', 'aLip']) g.setAttribute(name, faceGeo.getAttribute(name))
  g.setIndex(face.mouthIndices)
  return g
}

const damp = (cur, target, rate, dt) => cur + (target - cur) * (1 - Math.exp(-rate * dt))
const rand = (a, b) => a + Math.random() * (b - a)

export default function FaceMesh() {
  const group = useRef()
  const face = useMemo(() => buildFace(objText), [])
  const geometry = useMemo(() => buildGeometry(face), [face])
  const uniforms = useMemo(() => createFaceUniforms(), [])
  // Built here, not as a <shaderMaterial uniforms={...}> element: R3F copies the
  // uniforms object, so per-frame numbers written to `uniforms` never reached
  // the GPU (jaw, blink, expressions and cymatics were frozen).
  const skin = useMemo(
    () => new THREE.ShaderMaterial({ uniforms, vertexShader, fragmentShader, side: THREE.DoubleSide, transparent: true, depthWrite: true }),
    [uniforms],
  )
  const cavity = useMemo(() => {
    const geo = buildCavity(face, geometry)
    const mat = new THREE.ShaderMaterial({
      uniforms: {
        uJaw: uniforms.uJaw, uBlink: uniforms.uBlink, uWide: uniforms.uWide, uRound: uniforms.uRound,
        uSmile: uniforms.uSmile, uBrow: uniforms.uBrow, uConcern: uniforms.uConcern, uMorph: uniforms.uMorph,
        uStateColor: uniforms.uStateColor, uLevel: uniforms.uLevel,
      },
      vertexShader: cavityVS,
      fragmentShader: cavityFS,
      side: THREE.DoubleSide,
    })
    return { geo, mat }
  }, [face, geometry, uniforms])
  const anim = useRef({
    jaw: 0, wide: 0, round: 0, smile: 0, brow: 0, concern: 0, tilt: 0, amp: 0, chN: 2, chM: 3, chAmp: 0.2,
    styleW: [1, 0, 0, 0], mixTarget: [1, 0, 0, 0], mixUntil: 0, ripple: 0, rippleTarget: 0,
    blink: 0, nextBlink: 2, blinkStart: -1, doubleBlink: false,
    gaze: new THREE.Vector2(), gazeTarget: new THREE.Vector2(), nextSaccade: 0,
  })
  const tmpColor = useMemo(() => new THREE.Color(), [])

  useFrame(({ clock }, rawDt) => {
    const dt = Math.min(rawDt, 0.1)
    const t = clock.getElapsedTime()
    const now = performance.now() / 1000
    const { state, skin, cymaticStyle, tone, toneAt, edges, eyes } = faceStore.getState()
    const a = anim.current
    const u = uniforms
    const sk = SKINS[skin] ?? SKINS.hermes

    // --- Mood: the spoken sentence's tone, held briefly after speaking; otherwise the working state.
    const toneLive = state === 'speaking' || (state === 'idle' && now - toneAt / 1000 < TONE_HOLD)
    const toneStyle = TONE_STYLE[toneLive ? tone : 'neutral'] ?? TONE_STYLE.neutral
    const expr = STATE_EXPRESSION[state] ?? toneStyle
    const color = STATE_COLORS[state] ?? toneStyle.color

    // --- Mouth: letter-driven shapes for the word being spoken.
    drive.speechPulse *= Math.exp(-dt * 6)
    let open = 0, wide = 0, round = 0
    if (drive.speaking && drive.word) {
      const v = visemeAt(drive.word.shapes, drive.word.duration, now - drive.word.t0)
      open = v.open
      wide = v.wide
      round = v.round
      // With real audio, loudness shapes the mouth: nearly closed in pauses, wider on stress.
      if (drive.levelFn) {
        const lv = drive.levelFn()
        open = Math.min(1, open * 0.6 + lv * 1.3) * (lv > 0.02 ? 1 : 0.35)
      }
    }
    const level = drive.levelFn ? drive.levelFn() : drive.speaking ? drive.speechPulse * 0.6 : 0
    const voiceTone = drive.toneFn ? drive.toneFn() : 0.4
    a.level = damp(a.level ?? 0, level, 18, dt)
    a.tone = damp(a.tone ?? 0.4, voiceTone, 8, dt)
    a.jaw = damp(a.jaw, open, 28, dt)
    if (drive.jawOverride != null) a.jaw = drive.jawOverride // ?debug only
    drive.jaw = a.jaw // read by ?debug tests
    a.wide = damp(a.wide, wide, 22, dt)
    a.round = damp(a.round, round, 22, dt)

    // --- Expression.
    a.smile = damp(a.smile, expr.smile, 4, dt)
    a.brow = damp(a.brow, expr.brow + drive.speechPulse * 0.12, 6, dt) // brows lift on stressed words
    a.concern = damp(a.concern, expr.concern, 4, dt)
    a.tilt = damp(a.tilt, expr.tilt, 2.5, dt)

    // --- Blink: more often while thinking; sometimes a double blink.
    if (t >= a.nextBlink) {
      a.blinkStart = t
      a.doubleBlink = Math.random() < 0.2
      a.nextBlink = t + (state === 'thinking' ? rand(1.2, 3) : rand(2.5, 6))
    }
    const bt = (t - a.blinkStart) / 0.15
    a.blink = bt >= 0 && bt <= 1 ? Math.sin(bt * Math.PI) : a.doubleBlink && bt > 1.4 && bt <= 2.4 ? Math.sin((bt - 1.4) * Math.PI) : 0

    // --- Gaze: saccades. Thinking looks up and away; speaking and listening hold the viewer.
    if (t >= a.nextSaccade) {
      if (state === 'thinking') {
        a.gazeTarget.set(Math.random() < 0.5 ? -0.55 : 0.5, rand(0.35, 0.6))
        a.nextSaccade = t + rand(1.2, 2.8)
      } else if (state === 'speaking' || state === 'listening') {
        a.gazeTarget.set(rand(-0.15, 0.15), rand(-0.08, 0.12))
        a.nextSaccade = t + rand(0.6, 1.8)
      } else {
        a.gazeTarget.set(rand(-0.45, 0.45), rand(-0.2, 0.3))
        a.nextSaccade = t + rand(1, 3.5)
      }
    }
    a.gaze.x = damp(a.gaze.x, a.gazeTarget.x, 30, dt)
    a.gaze.y = damp(a.gaze.y, a.gazeTarget.y, 30, dt)

    // --- Cymatics: Chladni mode numbers follow what the face is doing. While
    // speaking each mouth shape sets a different pattern, the way different
    // frequencies make different figures on a vibrating plate.
    let n, m, amp, glow
    // The voice itself sets the pattern: its brightness picks the mode
    // (higher pitch/brighter sound -> finer figure), its loudness the strength.
    if (state === 'speaking') {
      n = 2.5 + a.tone * 5 + a.round * 1.2
      m = n + 1.4 + a.level * 2.5 + a.wide * 1.2
      amp = 0.35 + a.level * 1.1
      glow = 0.35 + a.level * 1.4
    } else if (state === 'thinking') {
      n = 5 + Math.sin(t * 0.4) * 1.5
      m = 8 + Math.cos(t * 0.33) * 2
      amp = 0.3
      glow = 0.32 + 0.1 * Math.sin(t * 3)
    } else if (state === 'listening') {
      n = 2.5 + drive.micTone * 5
      m = n + 1.5 + drive.micLevel * 3
      amp = 0.15 + drive.micLevel * 2
      glow = 0.4 + drive.micLevel * 2.5
    } else {
      n = 3 + Math.sin(t * 0.2) * 0.5
      m = 5 + Math.cos(t * 0.17) * 0.5
      amp = 0.1
      glow = 0.2
    }
    // Style weights. A fixed style eases in; Mixed picks a new random blend
    // every 7–14 s and drifts toward it.
    if (cymaticStyle === MIXED) {
      if (t >= a.mixUntil) {
        const next = randomBlend()
        a.mixTarget = next.weights
        a.rippleTarget = next.ripple
        a.mixUntil = t + 7 + Math.random() * 7
      }
    } else {
      a.mixTarget = (STYLES.find((st) => st.id === cymaticStyle) ?? STYLES[0]).weights
      a.rippleTarget = 0
      a.mixUntil = 0
    }
    const rate = cymaticStyle === MIXED ? 0.7 : 4
    for (let i = 0; i < 4; i++) a.styleW[i] = damp(a.styleW[i], a.mixTarget[i], rate, dt)
    a.ripple = damp(a.ripple, a.rippleTarget, rate, dt)
    const crystal = a.styleW[1] > 0.5
    if (crystal) {
      n = Math.round(n) // crystalline: snap to whole modes, crisp classic figures
      m = Math.round(m)
    }
    if (Math.abs(m - n) < 1) m = n + 1 // n = m cancels to a blank plate
    if (reducedMotion) {
      n = 2
      m = 3
      amp = 0
      glow = 0.18
    }
    a.chN = damp(a.chN, n, crystal ? 14 : 5, dt)
    a.chM = damp(a.chM, m, crystal ? 14 : 5, dt)
    a.amp = damp(a.amp, Math.min(1, amp), 6, dt)
    a.chAmp = damp(a.chAmp, Math.min(2, glow), 10, dt)

    u.uTime.value = t
    u.uJaw.value = a.jaw
    u.uWide.value = a.wide
    u.uRound.value = a.round
    u.uSmile.value = a.smile
    u.uBrow.value = a.brow
    u.uConcern.value = a.concern
    u.uBlink.value = a.blink
    u.uGaze.value.copy(a.gaze)
    u.uEyeGlow.value = 1 + drive.speechPulse * 0.35 + (state === 'thinking' ? 0.25 * Math.sin(t * 5) : 0)
    u.uAmp.value = a.amp
    u.uChN.value = a.chN
    u.uChM.value = a.chM
    u.uChAmp.value = a.chAmp
    u.uLevel.value = a.level

    // Brain light under the skin and the rings radiating from it.
    const lights = drive.brain.lights
    if (lights) {
      for (let i = 0; i < 7; i++) {
        u.uRegionPos.value[i].set(...lights.pos[i])
        u.uRegionCol.value[i].copy(lights.col[i])
        u.uRegionLvl.value[i] = reducedMotion ? lights.lvl[i] * 0.5 : lights.lvl[i]
      }
      const ages = lights.pulses.ages(now)
      lights.pulses.slots.forEach((p, i) => {
        u.uPulseOrigin.value[i].set(...p.origin)
        u.uPulseCol.value[i].setRGB(p.color.r ?? 0, p.color.g ?? 0, p.color.b ?? 0)
        u.uPulseAge.value[i] = reducedMotion ? 99 : ages[i]
        u.uPulseStr.value[i] = p.strength
      })
    }
    u.uStyleW.value.set(a.styleW[0], a.styleW[1], a.styleW[2], a.styleW[3])
    u.uRipple.value = a.ripple
    const mix = 1 - Math.exp(-4 * dt)
    u.uBase.value.lerp(tmpColor.set(sk.base), mix)
    u.uRim.value.lerp(tmpColor.set(sk.rim), mix)
    // Human skins: blend in over ~half a second so a switch reads as a change, not a cut.
    const human = sk.kind === 'human'
    u.uHuman.value = damp(u.uHuman.value, human ? 1 : 0, 5, dt)
    u.uMorph.value = damp(u.uMorph.value, sk.morph ?? 0, 4, dt)
    if (human) {
      u.uLips.value.lerp(tmpColor.set(sk.lips), mix)
      u.uBrows.value.lerp(tmpColor.set(sk.brows), mix)
      u.uIris.value.lerp(tmpColor.set(sk.iris), mix)
      u.uBlush.value = damp(u.uBlush.value, sk.blush, 4, dt)
      u.uStubble.value = damp(u.uStubble.value, sk.stubble, 4, dt)
      u.uLiner.value = damp(u.uLiner.value, sk.liner, 4, dt)
    }
    u.uEdgeMode.value = damp(u.uEdgeMode.value, edges === 'cymatic' ? 1 : 0, 4, dt)
    u.uEyeEdge.value = damp(u.uEyeEdge.value, eyes === 'soft' ? 0 : 1, 4, dt)
    u.uStateColor.value.lerp(tmpColor.set(color), 1 - Math.exp(-3 * dt))

    // --- Head: drift, mood tilt, nods on stressed words, a lean while thinking.
    const g = group.current
    if (g && !reducedMotion) {
      g.rotation.y = damp(g.rotation.y, Math.sin(t * 0.31) * 0.12 + a.gaze.x * 0.08, 2, dt)
      g.rotation.z = damp(g.rotation.z, a.tilt + Math.sin(t * 0.23) * 0.03, 2, dt)
      g.rotation.x = damp(g.rotation.x, Math.sin(t * 0.27) * 0.05 - drive.speechPulse * 0.05 - (state === 'thinking' ? 0.06 : 0), 6, dt)
      g.scale.setScalar(0.13 * (1 + Math.sin(t * 1.1) * 0.006)) // breathing
    }
  })

  return (
    <group ref={group} scale={0.13}>
      {/* Mesh units are cm; center the face on the origin. */}
      <group position={[0, 0.57, -2.5]}>
        {/* The brain draws first; the translucent skin is blended over it. */}
        <Brain facePositions={face.positions} />
        <mesh geometry={cavity.geo} material={cavity.mat} renderOrder={-1} />
        <mesh geometry={geometry} material={skin} renderOrder={1} />
      </group>
    </group>
  )
}
