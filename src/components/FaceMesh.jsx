// Uniforms are GPU inputs, not React state; mutating them in useFrame is the intended R3F pattern.
/* oxlint-disable react/immutability */
import { useMemo, useRef } from 'react'
import { useFrame } from '@react-three/fiber'
import * as THREE from 'three'
import objText from '../assets/mesh/canonical_face_model.obj?raw'
import { buildFace } from '../lib/faceMesh.js'
import { visemeAt } from '../lib/visemes.js'
import { drive } from '../lib/drive.js'
import { faceStore, SKINS, STATE_COLORS, TONE_STYLE, STATE_EXPRESSION } from '../store/useFaceStore.js'
import { createFaceUniforms, vertexShader, fragmentShader } from '../shaders/FaceShader.js'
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
  g.setIndex(f.indices)
  g.computeVertexNormals()
  return g
}

const damp = (cur, target, rate, dt) => cur + (target - cur) * (1 - Math.exp(-rate * dt))
const rand = (a, b) => a + Math.random() * (b - a)

export default function FaceMesh() {
  const group = useRef()
  const face = useMemo(() => buildFace(objText), [])
  const geometry = useMemo(() => buildGeometry(face), [face])
  const uniforms = useMemo(() => createFaceUniforms(), [])
  const anim = useRef({
    jaw: 0, wide: 0, round: 0, smile: 0, brow: 0, concern: 0, tilt: 0, amp: 0, chN: 2, chM: 3, chAmp: 0.2,
    blink: 0, nextBlink: 2, blinkStart: -1, doubleBlink: false,
    gaze: new THREE.Vector2(), gazeTarget: new THREE.Vector2(), nextSaccade: 0,
  })
  const tmpColor = useMemo(() => new THREE.Color(), [])

  useFrame(({ clock }, rawDt) => {
    const dt = Math.min(rawDt, 0.1)
    const t = clock.getElapsedTime()
    const now = performance.now() / 1000
    const { state, skin, cymaticStyle, tone, toneAt } = faceStore.getState()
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
      // With real audio, loudness gates the mouth: closed in pauses, wider on stress.
      if (drive.levelFn) open = Math.min(1, open * (0.25 + drive.levelFn() * 1.8))
    }
    a.jaw = damp(a.jaw, open, 28, dt)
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
    if (state === 'speaking') {
      n = 2 + a.jaw * 3 + a.wide * 2.5
      m = 3 + a.round * 3.5 + a.jaw * 1.5
      amp = 0.35 + a.jaw * 0.5
      glow = 0.4 + drive.speechPulse * 0.5
    } else if (state === 'thinking') {
      n = 4 + Math.sin(t * 0.4) * 1.2
      m = 6.5 + Math.cos(t * 0.33) * 1.5
      amp = 0.3
      glow = 0.4 + 0.1 * Math.sin(t * 3)
    } else if (state === 'listening') {
      n = 2 + drive.micLevel * 6
      m = 4 + drive.micLevel * 3
      amp = 0.15 + drive.micLevel * 2
      glow = 0.3 + drive.micLevel * 2
    } else {
      n = 2 + Math.sin(t * 0.2) * 0.4
      m = 3.4 + Math.cos(t * 0.17) * 0.4
      amp = 0.08
      glow = 0.18
    }
    if (cymaticStyle === 1) {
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
    a.chN = damp(a.chN, n, cymaticStyle === 1 ? 14 : 5, dt)
    a.chM = damp(a.chM, m, cymaticStyle === 1 ? 14 : 5, dt)
    a.amp = damp(a.amp, Math.min(1, amp), 6, dt)
    a.chAmp = damp(a.chAmp, Math.min(1.2, glow), 6, dt)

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
    u.uStyle.value = cymaticStyle
    u.uBase.value.lerp(tmpColor.set(sk.base), 1 - Math.exp(-4 * dt))
    u.uRim.value.lerp(tmpColor.set(sk.rim), 1 - Math.exp(-4 * dt))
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
        <mesh geometry={geometry} renderOrder={1}>
          <shaderMaterial uniforms={uniforms} vertexShader={vertexShader} fragmentShader={fragmentShader} side={THREE.DoubleSide} transparent depthWrite />
        </mesh>
      </group>
    </group>
  )
}
