
import React, { useRef } from 'react'
import { useFrame } from '@react-three/fiber'
import * as THREE from 'three'
import { useFaceStore } from '../store/useFaceStore'

export default function FaceMesh() {
  const meshRef = useRef()
  const { state, modelId } = useFaceStore()

  useFrame((state) => {
    const t = state.clock.getElapsedTime()
    if (!meshRef.current) return

    // Basic "Breathing" animation for Idle state
    if (state === 'idle') {
      meshRef.current.scale.setScalar(1 + Math.sin(t * 0.5) * 0.02)
    } else if (state === 'speaking') {
      // Simulate jaw movement
      meshRef.current.scale.y = 1 + Math.sin(t * 15) * 0.05
    } else {
      meshRef.current.scale.setScalar(1)
    }
  })

  const getColor = () => {
    switch (modelId) {
      case 'hermes': return '#1a1a1a'
      case 'claude': return '#f0f0f0'
      case 'gpt': return '#00aaff'
      default: return 'gray'
    }
  }

  return (
    <mesh ref={meshRef}>
      <sphereGeometry args={[1, 64, 64]} />
      <meshStandardMaterial color={getColor()} roughness={0.1} metalness={0.8} />
    </mesh>
  )
}
