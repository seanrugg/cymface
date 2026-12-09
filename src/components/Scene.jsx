
import React from 'react'
import { Canvas } from '@react-three/fiber'
import { OrbitControls, Stage } from '@react-three/drei'
import FaceMesh from './FaceMesh'

export default function Scene() {
  return (
    <div style={{ width: '100vw', height: '100vh', background: '#050505' }}>
      <Canvas camera={{ position: [0, 0, 5], fov: 45 }}>
        <color attach="background" args={['#050505']} />
        <Stage environment="city" intensity={0.5}>
          <FaceMesh />
        </Stage>
        <OrbitControls enableZoom={false} />
      </Canvas>
    </div>
  )
}
