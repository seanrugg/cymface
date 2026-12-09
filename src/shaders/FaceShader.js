import * as THREE from 'three';


export const FaceShader = {
  uniforms: {
    uTime: { value: 0 },
    uAmplitude: { value: 0 },
    uFrequency: { value: 0 },
    uEmotionColor: { value: new THREE.Color('#00ffff') },
    uBaseColor: { value: new THREE.Color('#1a1a1a') },
    uCymaticStyle: { value: 0 }, // 0: fluid, 1: crystalline, 2: random
  },
  vertexShader: `
    varying vec2 vUv;
    varying float vNoise;
    uniform float uTime;
    uniform float uAmplitude;
    uniform float uCymaticStyle;

    // Simple noise for cymatics
    float hash(vec2 p) {
      return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453123);
    }

    void main() {
      vUv = uv;
      vec3 pos = position;
      
      float displacement = 0.0;
      
      // Cymatic Style 0: Fluid (Sine waves)
      float fluid = sin(pos.x * 10.0 + uTime) * cos(pos.y * 10.0 + uTime) * uAmplitude * 0.05;
      
      // Cymatic Style 1: Crystalline (Stepped/Voronoi-ish)
      float crystalline = step(0.5, hash(pos.xy + floor(uTime * 2.0))) * uAmplitude * 0.03;
      
      if (uCymaticStyle == 0.0) {
        displacement = fluid;
      } else if (uCymaticStyle == 1.0) {
        displacement = crystalline;
      } else {
        displacement = mix(fluid, crystalline, 0.5 + 0.5 * sin(uTime));
      }
      
      pos.z += displacement;
      vNoise = displacement;
      
      gl_Position = projectionMatrix * modelViewMatrix * vec4(pos, 1.0);
    }
  `,
  fragmentShader: `
    varying vec2 vUv;
    varying float vNoise;
    uniform float uTime;
    uniform vec3 uEmotionColor;
    uniform vec3 uBaseColor;

    void main() {
      // Neural Network Pathway Logic
      float paths = step(0.98, fract(vUv.x * 20.0 + sin(vUv.y * 10.0))) + 
                    step(0.98, fract(vUv.y * 20.0 + sin(vUv.x * 10.0)));
      
      // Light packets traveling along paths
      float packets = step(0.9, fract(uTime * 0.5 + vUv.x * 5.0)) * paths;
      
      vec3 color = mix(uBaseColor, uEmotionColor, packets * 0.8);
      color += uEmotionColor * vNoise * 2.0; // highlight cymatic peaks
      
      gl_FragColor = vec4(color, 1.0);
    }
  `
}
