import { Canvas } from '@react-three/fiber'
import { OrbitControls } from '@react-three/drei'
import FaceMesh from './FaceMesh'

// No drei <Stage>/<Environment> presets: they download HDRIs from a public CDN
// at runtime, which fails on an air-gapped or filtered network. The face
// shader does its own lighting, so nothing is fetched.
export default function Scene() {
  return (
    <div className="scene" aria-hidden="true">
      <Canvas camera={{ position: [0, 0, 4.1], fov: 40 }} dpr={[1, 2]} gl={{ antialias: true }}>
        <color attach="background" args={['#050507']} />
        <FaceMesh />
        <OrbitControls enableZoom={false} enablePan={false} minPolarAngle={Math.PI / 3} maxPolarAngle={(2 * Math.PI) / 3} minAzimuthAngle={-0.55} maxAzimuthAngle={0.55} />
      </Canvas>
    </div>
  )
}
