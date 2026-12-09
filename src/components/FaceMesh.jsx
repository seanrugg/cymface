// Uniforms are GPU inputs, not React state; mutating them in useFrame is the intended R3F pattern.
/* oxlint-disable react/immutability */
import { useMemo, useRef } from 'react'
import { useFrame } from '@react-three/fiber'
import * as THREE from 'three'
import objText from '../assets/mesh/canonical_face_model.obj?raw'
import { buildFace } from '../lib/faceMesh.js'
import { drive } from '../lib/drive.js'
import { faceStore, SKINS, STATE_COLORS } from '../store/useFaceStore.js'
import { createFaceUniforms, vertexShader, fragmentShader } from '../shaders/FaceShader.js'

const reducedMotion = typeof matchMedia === 'function' && matchMedia('(prefers-reduced-motion: reduce)').matches

function buildGeometry() {
  const f = buildFace(objText)
  const g = new THREE.BufferGeometry()
  g.setAttribute('position', new THREE.BufferAttribute(f.positions, 3))
  g.setAttribute('uv', new THREE.BufferAttribute(f.uvs, 2))
  g.setAttribute('aJaw', new THREE.BufferAttribute(f.jaw, 1))
  g.setAttribute('aBlink', new THREE.BufferAttribute(f.blink, 1))
  g.setAttribute('aEye', new THREE.BufferAttribute(f.eye, 1))
  g.setIndex(f.indices)
  g.computeVertexNormals()
  return g
}

const damp = (cur, target, rate, dt) => cur + (target - cur) * (1 - Math.exp(-rate * dt))

export default function FaceMesh() {
  const group = useRef()
  const geometry = useMemo(() => buildGeometry(), [])
  const uniforms = useMemo(() => createFaceUniforms(), [])
  const anim = useRef({ jaw: 0, amp: 0, thinking: 0, blink: 0, nextBlink: 2, blinkStart: -1 })
  const tmpColor = useMemo(() => new THREE.Color(), [])

  useFrame(({ clock }, rawDt) => {
    const dt = Math.min(rawDt, 0.1)
    const t = clock.getElapsedTime()
    // Read the store directly: no React re-render per frame.
    const { state, skin, cymaticStyle } = faceStore.getState()
    const a = anim.current
    const sk = SKINS[skin] ?? SKINS.hermes

    // Mouth: word pulses decay; a syllable wobble rides on top while speaking.
    drive.speechPulse *= Math.exp(-dt * 7)
    const jawTarget = drive.speaking ? 0.1 + 0.9 * drive.speechPulse * (0.55 + 0.45 * Math.abs(Math.sin(t * 13))) : 0
    a.jaw = damp(a.jaw, jawTarget, 22, dt)

    // Blink every 2.5–6 s, 160 ms each.
    if (t >= a.nextBlink) {
      a.blinkStart = t
      a.nextBlink = t + 2.5 + Math.random() * 3.5
    }
    const bt = (t - a.blinkStart) / 0.16
    a.blink = bt >= 0 && bt <= 1 ? Math.sin(bt * Math.PI) : 0

    const ampTarget = reducedMotion
      ? 0
      : state === 'speaking' ? 0.25 + a.jaw * 0.9
      : state === 'listening' ? Math.min(1, drive.micLevel * 4) * 0.8
      : state === 'thinking' ? 0.2 + 0.1 * Math.sin(t * 2.0)
      : 0.04
    a.amp = damp(a.amp, ampTarget, 6, dt)
    a.thinking = damp(a.thinking, state === 'thinking' ? 1 : state === 'speaking' ? 0.3 : 0, 3, dt)

    const u = uniforms
    u.uTime.value = t
    u.uJaw.value = a.jaw
    u.uBlink.value = a.blink
    u.uAmp.value = a.amp
    u.uStyle.value = cymaticStyle
    u.uThinking.value = a.thinking
    u.uBase.value.lerp(tmpColor.set(sk.base), 1 - Math.exp(-4 * dt))
    u.uRim.value.lerp(tmpColor.set(sk.rim), 1 - Math.exp(-4 * dt))
    u.uStateColor.value.lerp(tmpColor.set(STATE_COLORS[state] ?? sk.accent), 1 - Math.exp(-5 * dt))

    // Head: idle drift, a tilt while thinking, small nods on stressed words.
    const g = group.current
    if (g && !reducedMotion) {
      const tilt = state === 'thinking' ? 0.12 : 0
      g.rotation.y = damp(g.rotation.y, Math.sin(t * 0.31) * 0.12, 2, dt)
      g.rotation.z = damp(g.rotation.z, tilt + Math.sin(t * 0.23) * 0.03, 2, dt)
      g.rotation.x = damp(g.rotation.x, Math.sin(t * 0.27) * 0.05 - drive.speechPulse * 0.04, 6, dt)
      g.scale.setScalar(0.13 * (1 + Math.sin(t * 1.1) * 0.006)) // breathing
    }
  })

  return (
    <group ref={group} scale={0.13}>
      {/* Mesh units are cm; center the face on the origin. */}
      <mesh geometry={geometry} position={[0, 0.57, -2.5]}>
        <shaderMaterial
          uniforms={uniforms}
          vertexShader={vertexShader}
          fragmentShader={fragmentShader}
          side={THREE.DoubleSide}
        />
      </mesh>
    </group>
  )
}
