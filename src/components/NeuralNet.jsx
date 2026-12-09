// Uniforms and attribute buffers are GPU inputs mutated per frame (R3F pattern).
/* oxlint-disable react/immutability */
import { useMemo } from 'react'
import { useFrame, useThree } from '@react-three/fiber'
import * as THREE from 'three'
import { buildNetwork, NeuralSim } from '../lib/neural.js'
import { REGION_ANCHORS, INNER_LIP_UPPER, INNER_LIP_LOWER } from '../lib/faceMesh.js'
import { drive } from '../lib/drive.js'
import { faceStore } from '../store/useFaceStore.js'
import { neuralPointVS, neuralPointFS, neuralLineVS, neuralLineFS } from '../shaders/FaceShader.js'

const RIG_ATTRS = ['jaw', 'blink', 'corner', 'brow', 'browInner']
const ATTR_NAME = { jaw: 'aJaw', blink: 'aBlink', corner: 'aCorner', brow: 'aBrow', browInner: 'aBrowInner' }
const reducedMotion = typeof matchMedia === 'function' && matchMedia('(prefers-reduced-motion: reduce)').matches

// Fires per neuron per second, by state.
const SPONTANEOUS = { idle: 0.025, listening: 0.06, thinking: 0.4, speaking: 0.12 }

export default function NeuralNet({ face, normals, uniforms }) {
  const gl = useThree((s) => s.gl)
  const built = useMemo(() => {
    const exclude = new Set([...INNER_LIP_UPPER, ...INNER_LIP_LOWER])
    for (let i = 0; i < face.vertexCount; i++) if (face.eye[i] > 0) exclude.add(i)
    const net = buildNetwork({ positions: face.positions, normals, exclude })
    const sim = new NeuralSim(net)
    const E = net.edges.length, S = sim.maxSpikes

    const rigOf = (src) => Object.fromEntries(RIG_ATTRS.map((k) => [k, face[k][src]]))
    const nRig = net.neurons.map((n) => rigOf(n.src))

    // Neurons.
    const nGeo = new THREE.BufferGeometry()
    nGeo.setAttribute('position', new THREE.BufferAttribute(new Float32Array(net.neurons.flatMap((n) => n.pos)), 3))
    nGeo.setAttribute('normal', new THREE.BufferAttribute(new Float32Array(net.neurons.flatMap((n) => [0, 1, 2].map((j) => normals[n.src * 3 + j]))), 3))
    for (const k of RIG_ATTRS) nGeo.setAttribute(ATTR_NAME[k], new THREE.BufferAttribute(new Float32Array(nRig.map((r) => r[k])), 1))
    const flashAttr = new THREE.BufferAttribute(sim.flash, 1).setUsage(THREE.DynamicDrawUsage)
    nGeo.setAttribute('aFlash', flashAttr)

    // Connections: two vertices per edge.
    const lGeo = new THREE.BufferGeometry()
    const ends = net.edges.flatMap((e) => [e.a, e.b])
    lGeo.setAttribute('position', new THREE.BufferAttribute(new Float32Array(ends.flatMap((i) => net.neurons[i].pos)), 3))
    lGeo.setAttribute('normal', new THREE.BufferAttribute(new Float32Array(ends.flatMap(() => [0, 0, 1])), 3))
    for (const k of RIG_ATTRS) lGeo.setAttribute(ATTR_NAME[k], new THREE.BufferAttribute(new Float32Array(ends.map((i) => nRig[i][k])), 1))
    const glow = new Float32Array(E * 2)
    const glowAttr = new THREE.BufferAttribute(glow, 1).setUsage(THREE.DynamicDrawUsage)
    lGeo.setAttribute('aGlow', glowAttr)

    // Spikes: a pool of points moved along edges each frame.
    const sGeo = new THREE.BufferGeometry()
    const sPos = new THREE.BufferAttribute(new Float32Array(S * 3), 3).setUsage(THREE.DynamicDrawUsage)
    sGeo.setAttribute('position', sPos)
    sGeo.setAttribute('normal', new THREE.BufferAttribute(new Float32Array(S * 3), 3))
    const sRig = {}
    for (const k of RIG_ATTRS) {
      sRig[k] = new THREE.BufferAttribute(new Float32Array(S), 1).setUsage(THREE.DynamicDrawUsage)
      sGeo.setAttribute(ATTR_NAME[k], sRig[k])
    }
    sGeo.setAttribute('aFlash', new THREE.BufferAttribute(new Float32Array(S).fill(0.45), 1))
    sGeo.setDrawRange(0, 0)

    // Anchor points for region stimulation, in mesh space.
    const P = (i) => [face.positions[i * 3], face.positions[i * 3 + 1], face.positions[i * 3 + 2]]
    const anchors = Object.fromEntries(Object.entries(REGION_ANCHORS).map(([r, idx]) => [r, idx.map(P)]))

    return { net, sim, nGeo, lGeo, sGeo, flashAttr, glowAttr, glow, sPos, sRig, nRig, anchors }
  }, [face, normals])

  const materials = useMemo(() => {
    const shared = {
      uJaw: uniforms.uJaw, uBlink: uniforms.uBlink, uWide: uniforms.uWide, uRound: uniforms.uRound,
      uSmile: uniforms.uSmile, uBrow: uniforms.uBrow, uConcern: uniforms.uConcern,
      uColor: uniforms.uStateColor, uBaseline: { value: 0.45 },
    }
    const common = { transparent: true, depthWrite: false, blending: THREE.AdditiveBlending }
    const pr = { value: gl.getPixelRatio() }
    return {
      baseline: shared.uBaseline,
      points: new THREE.ShaderMaterial({ ...common, uniforms: { ...shared, uPixelRatio: pr }, vertexShader: neuralPointVS, fragmentShader: neuralPointFS }),
      lines: new THREE.ShaderMaterial({ ...common, uniforms: shared, vertexShader: neuralLineVS, fragmentShader: neuralLineFS }),
    }
  }, [uniforms, gl])

  const lastWord = useMemo(() => ({ serial: 0 }), [])

  useFrame((_, rawDt) => {
    const dt = Math.min(rawDt, 0.05)
    const { state } = faceStore.getState()
    const { sim, net, anchors, glow, sPos, sRig, nRig } = built
    const pick = (region) => anchors[region][Math.floor(Math.random() * anchors[region].length)]

    // Hermes events → stimulus.
    while (drive.stimuli.length) {
      const { region, count, strength } = drive.stimuli.shift()
      sim.stimulateNear(pick(region), count, strength)
    }
    // Each spoken word lights the speech region.
    if (drive.wordSerial !== lastWord.serial) {
      lastWord.serial = drive.wordSerial
      sim.stimulateNear(pick('speech'), 2, 1.2)
      if (Math.random() < 0.4) sim.stimulateNear(pick('temporal'), 1, 1.1)
    }
    if (state === 'listening' && drive.micLevel > 0.05) sim.stimulateNear(pick('vision'), 1, drive.micLevel * 4)

    const rate = (SPONTANEOUS[state] ?? 0.03) * (reducedMotion ? 0.25 : 1)
    sim.step(dt, { spontaneous: rate })
    materials.baseline.value += ((state === 'thinking' ? 0.7 : 0.45) - materials.baseline.value) * Math.min(1, dt * 3)

    built.flashAttr.needsUpdate = true
    for (let e = 0; e < net.edges.length; e++) glow[e * 2] = glow[e * 2 + 1] = sim.edgeGlow[e]
    built.glowAttr.needsUpdate = true

    const spikes = reducedMotion ? [] : sim.spikes
    spikes.forEach((s, i) => {
      const a = net.neurons[s.from].pos, b = net.neurons[s.to].pos
      for (let j = 0; j < 3; j++) sPos.array[i * 3 + j] = a[j] + (b[j] - a[j]) * s.t
      for (const k of RIG_ATTRS) sRig[k].array[i] = nRig[s.from][k] + (nRig[s.to][k] - nRig[s.from][k]) * s.t
    })
    sPos.needsUpdate = true
    for (const k of RIG_ATTRS) sRig[k].needsUpdate = true
    built.sGeo.setDrawRange(0, spikes.length)
  })

  return (
    <group renderOrder={1}>
      <lineSegments geometry={built.lGeo} material={materials.lines} frustumCulled={false} />
      <points geometry={built.nGeo} material={materials.points} frustumCulled={false} />
      <points geometry={built.sGeo} material={materials.points} frustumCulled={false} />
    </group>
  )
}
