// Attribute buffers and uniforms are GPU inputs mutated per frame (R3F pattern).
/* oxlint-disable react/immutability */
import { useMemo, useRef } from 'react'
import { useFrame, useThree } from '@react-three/fiber'
import * as THREE from 'three'
import { buildBrain, buildBrainShell, PulseBank, REGIONS, REGION_IDS } from '../lib/brain.js'
import { NeuralSim } from '../lib/neural.js'
import { drive } from '../lib/drive.js'
import { faceStore, SKINS } from '../store/useFaceStore.js'
import { brainPointVS, brainPointFS, brainLineVS, brainLineFS, brainShellVS, brainShellFS } from '../shaders/FaceShader.js'

const reducedMotion = typeof matchMedia === 'function' && matchMedia('(prefers-reduced-motion: reduce)').matches

// Background firing (per neuron per second) for each region, by face state.
// Thinking keeps the reasoning region busy even before any tokens arrive
// (the model is reading the prompt), so the face never looks frozen.
const BASE = {
  idle: { cerebellum: 0.09, default: 0.012 },
  listening: { occipital: 0.14, cerebellum: 0.05, default: 0.015 },
  thinking: { prefrontal: 0.55, limbic: 0.06, default: 0.02 },
  speaking: { broca: 0.35, temporal: 0.25, prefrontal: 0.08, default: 0.015 },
}
const NOTE_TTL = 6 // seconds a tool name stays next to its region

export default function Brain({ facePositions }) {
  const gl = useThree((s) => s.gl)
  const built = useMemo(() => {
    const net = buildBrain({ facePositions })
    const sim = new NeuralSim(net, { maxSpikes: 900, speed: 8, transmit: 0.45 })
    const N = net.neurons.length, E = net.edges.length, S = sim.maxSpikes
    const col = net.neurons.map((n) => new THREE.Color(REGIONS[n.region].color))

    const nGeo = new THREE.BufferGeometry()
    nGeo.setAttribute('position', new THREE.BufferAttribute(new Float32Array(net.neurons.flatMap((n) => n.pos)), 3))
    nGeo.setAttribute('aColor', new THREE.BufferAttribute(new Float32Array(col.flatMap((c) => [c.r, c.g, c.b])), 3))
    const flashAttr = new THREE.BufferAttribute(sim.flash, 1).setUsage(THREE.DynamicDrawUsage)
    nGeo.setAttribute('aFlash', flashAttr)

    const lGeo = new THREE.BufferGeometry()
    const ends = net.edges.flatMap((e) => [e.a, e.b])
    lGeo.setAttribute('position', new THREE.BufferAttribute(new Float32Array(ends.flatMap((i) => net.neurons[i].pos)), 3))
    lGeo.setAttribute('aColor', new THREE.BufferAttribute(new Float32Array(ends.flatMap((i) => [col[i].r, col[i].g, col[i].b])), 3))
    const glow = new Float32Array(E * 2)
    const glowAttr = new THREE.BufferAttribute(glow, 1).setUsage(THREE.DynamicDrawUsage)
    lGeo.setAttribute('aGlow', glowAttr)

    const sGeo = new THREE.BufferGeometry()
    const sPos = new THREE.BufferAttribute(new Float32Array(S * 3), 3).setUsage(THREE.DynamicDrawUsage)
    const sCol = new THREE.BufferAttribute(new Float32Array(S * 3), 3).setUsage(THREE.DynamicDrawUsage)
    sGeo.setAttribute('position', sPos)
    sGeo.setAttribute('aColor', sCol)
    sGeo.setAttribute('aFlash', new THREE.BufferAttribute(new Float32Array(S).fill(0.5), 1))
    sGeo.setDrawRange(0, 0)

    const regionOf = net.neurons.map((n) => n.region)
    const spont = new Float32Array(N)
    const boost = Object.fromEntries(REGION_IDS.map((r) => [r, 0]))
    const level = Object.fromEntries(REGION_IDS.map((r) => [r, 0]))
    const noteAt = {}

    // Brain tissue shell.
    const shell = buildBrainShell({ facePositions })
    const shellGeo = new THREE.BufferGeometry()
    shellGeo.setAttribute('position', new THREE.BufferAttribute(shell.positions, 3))
    shellGeo.setAttribute('normal', new THREE.BufferAttribute(shell.normals, 3))
    shellGeo.setIndex(shell.indices)

    // Light the skin reads: region glow positions/colors/levels, and pulses.
    const regionColor = Object.fromEntries(REGION_IDS.map((r) => [r, new THREE.Color(REGIONS[r].color)]))
    drive.brain.lights = {
      pos: REGION_IDS.map((r) => net.centroid[r] ?? [0, 0, -50]),
      col: REGION_IDS.map((r) => regionColor[r]),
      lvl: REGION_IDS.map(() => 0),
      pulses: new PulseBank(8),
    }
    return { net, sim, col, nGeo, lGeo, sGeo, flashAttr, glowAttr, glow, sPos, sCol, regionOf, spont, boost, level, noteAt, word: 0, shellGeo, regionColor }
  }, [facePositions])

  const mats = useMemo(() => {
    const common = { transparent: true, depthWrite: false, blending: THREE.AdditiveBlending }
    const baseline = { value: 0.4 }
    const vis = { value: 1 } // 0 hides the brain; the simulation keeps running either way
    return {
      baseline,
      vis,
      points: new THREE.ShaderMaterial({ ...common, uniforms: { uBaseline: baseline, uVis: vis, uPixelRatio: { value: gl.getPixelRatio() }, uSize: { value: 3.5 } }, vertexShader: brainPointVS, fragmentShader: brainPointFS }),
      spikes: new THREE.ShaderMaterial({ ...common, uniforms: { uBaseline: { value: 0.9 }, uVis: vis, uPixelRatio: { value: gl.getPixelRatio() }, uSize: { value: 4 } }, vertexShader: brainPointVS, fragmentShader: brainPointFS }),
      lines: new THREE.ShaderMaterial({ ...common, uniforms: { uBaseline: baseline, uVis: vis }, vertexShader: brainLineVS, fragmentShader: brainLineFS }),
      shell: new THREE.ShaderMaterial({
        transparent: true,
        depthWrite: false,
        side: THREE.FrontSide,
        uniforms: {
          uTime: { value: 0 },
          uVis: vis,
          uTissue: { value: new THREE.Color('#c9a7c0') },
          uRegionPos: { value: REGION_IDS.map((r) => new THREE.Vector3(...(built.net.centroid[r] ?? [0, 0, -50]))) },
          uRegionCol: { value: REGION_IDS.map((r) => built.regionColor[r]) },
          uRegionLvl: { value: REGION_IDS.map(() => 0) },
        },
        vertexShader: brainShellVS,
        fragmentShader: brainShellFS,
      }),
    }
  }, [gl, built])

  const group = useRef()
  useFrame((_, rawDt) => {
    const dt = Math.min(rawDt, 0.05)
    const now = performance.now() / 1000
    const { state, showBrain, skin } = faceStore.getState()
    // Shown only when turned on and the skin is see-through. Fades rather than
    // popping; once invisible it isn't drawn, but neurons keep firing and still
    // light the skin and drive the cymatics.
    const wantBrain = showBrain && (SKINS[skin]?.kind ?? 'glass') !== 'human'
    mats.vis.value += ((wantBrain ? 1 : 0) - mats.vis.value) * (1 - Math.exp(-5 * dt))
    if (group.current) group.current.visible = mats.vis.value > 0.01
    const b = built
    const { sim, net } = b
    const lights = drive.brain.lights
    const pulse = (region, strength) => {
      if (net.surface[region]) lights.pulses.emit(region, net.surface[region], b.regionColor[region], strength, now)
    }

    // Hermes events: stimulate now, and keep the region busy for a while.
    while (drive.stimuli.length) {
      const { region, count, strength, note } = drive.stimuli.shift()
      if (!net.byRegion[region]) continue
      sim.stimulateIndices(net.byRegion[region], count, strength)
      b.boost[region] = Math.min(1.5, b.boost[region] + count * 0.06)
      pulse(region, Math.min(1.2, 0.4 + count * 0.08))
      if (note) {
        drive.brain.note[region] = note
        b.noteAt[region] = now
      }
    }
    if (drive.wordSerial !== b.word) {
      b.word = drive.wordSerial
      sim.stimulateIndices(net.byRegion.broca, 2, 1.3)
      sim.stimulateIndices(net.byRegion.temporal, 1, 1.2)
      pulse('broca', 0.7)
    }
    if (state === 'thinking' && Math.random() < dt * 1.2) pulse('prefrontal', 0.6) // thoughts surfacing
    if (state === 'listening' && drive.micLevel > 0.05) sim.stimulateIndices(net.byRegion.occipital, 1, drive.micLevel * 4)

    // Per-neuron background rate from state and recent events.
    const base = BASE[state] ?? BASE.idle
    const scale = reducedMotion ? 0.3 : 1
    for (const r of REGION_IDS) b.boost[r] *= Math.exp(-0.9 * dt)
    for (let i = 0; i < b.spont.length; i++) {
      const r = b.regionOf[i]
      b.spont[i] = ((base[r] ?? base.default) + b.boost[r] * 0.5) * scale
    }
    sim.step(dt, { spontaneous: b.spont })

    // Activity level per region for the text panel: what is driving the region
    // (state + recent Hermes events), not raw firing, so spillover from a busy
    // neighbor doesn't make the panel claim, say, Speech while Hermes thinks.
    for (const r of REGION_IDS) {
      const drivenRate = (base[r] ?? base.default) + b.boost[r] * 0.5
      const target = Math.min(1, Math.max(0, (drivenRate - 0.03) / 0.45))
      b.level[r] += (target - b.level[r]) * (1 - Math.exp(-4 * dt))
      drive.brain.level[r] = b.level[r]
      lights.lvl[REGION_IDS.indexOf(r)] = b.level[r]
      if (b.noteAt[r] && now - b.noteAt[r] > NOTE_TTL) delete drive.brain.note[r]
    }
    mats.baseline.value += ((state === 'thinking' ? 0.6 : 0.4) - mats.baseline.value) * Math.min(1, dt * 3)
    mats.shell.uniforms.uTime.value = now
    for (let i = 0; i < REGION_IDS.length; i++) mats.shell.uniforms.uRegionLvl.value[i] = lights.lvl[i]

    // Upload.
    b.flashAttr.needsUpdate = true
    for (let e = 0; e < net.edges.length; e++) b.glow[e * 2] = b.glow[e * 2 + 1] = sim.edgeGlow[e]
    b.glowAttr.needsUpdate = true
    const spikes = reducedMotion ? [] : sim.spikes
    spikes.forEach((s, i) => {
      const p = net.neurons[s.from].pos, q = net.neurons[s.to].pos, c = b.col[s.from]
      for (let j = 0; j < 3; j++) b.sPos.array[i * 3 + j] = p[j] + (q[j] - p[j]) * s.t
      b.sCol.array[i * 3] = c.r
      b.sCol.array[i * 3 + 1] = c.g
      b.sCol.array[i * 3 + 2] = c.b
    })
    b.sPos.needsUpdate = true
    b.sCol.needsUpdate = true
    b.sGeo.setDrawRange(0, spikes.length)
  })

  return (
    <group ref={group}>
      <mesh geometry={built.shellGeo} material={mats.shell} renderOrder={0.5} />
      <lineSegments geometry={built.lGeo} material={mats.lines} frustumCulled={false} renderOrder={0} />
      <points geometry={built.nGeo} material={mats.points} frustumCulled={false} renderOrder={0} />
      <points geometry={built.sGeo} material={mats.spikes} frustumCulled={false} renderOrder={0} />
    </group>
  )
}
