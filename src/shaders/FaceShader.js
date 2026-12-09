// Face material. Vertex stage: jaw rotation, blink, cymatic displacement along
// the surface normal (the original displaced along z only, which flattens a
// curved surface). Fragment stage: simple key + rim lighting, neural-flow
// filaments with traveling packets, glowing eyes, dark mouth interior.
import * as THREE from 'three'

export function createFaceUniforms() {
  return {
    uTime: { value: 0 },
    uJaw: { value: 0 }, // 0..1
    uBlink: { value: 0 }, // 0..1
    uAmp: { value: 0 }, // cymatic amplitude 0..1
    uStyle: { value: 0 }, // 0 fluid, 1 crystalline, 2 mixed
    uThinking: { value: 0 }, // 0..1, neural flow intensity
    uBase: { value: new THREE.Color('#14110c') },
    uRim: { value: new THREE.Color('#f2d27a') },
    uStateColor: { value: new THREE.Color('#4a8cff') },
  }
}

export const vertexShader = /* glsl */ `
  attribute float aJaw;
  attribute float aBlink;
  attribute float aEye;
  uniform float uTime, uJaw, uBlink, uAmp, uStyle;
  varying vec2 vUv;
  varying vec3 vNormalV;
  varying vec3 vViewPos;
  varying float vDisp;
  varying float vEye;

  float hash(vec2 p) { return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453123); }

  mat3 rotX(float a) { float c = cos(a), s = sin(a); return mat3(1.0, 0.0, 0.0, 0.0, c, s, 0.0, -s, c); }

  void main() {
    vUv = uv;
    vEye = aEye;
    vec3 p = position;
    vec3 n = normal;

    // Jaw hinge near the ear, in mesh units (cm).
    vec3 pivot = vec3(0.0, -1.0, 0.0);
    mat3 R = rotX(uJaw * 0.30);
    p = mix(p, R * (p - pivot) + pivot, aJaw);
    n = normalize(mix(n, R * n, aJaw));

    p.y -= aBlink * uBlink;

    // Cymatics: radial standing wave from the mouth (fluid) or quantized cells (crystalline).
    float d = length(p.xy - vec2(0.0, -4.3));
    float fluid = sin(d * 1.6 - uTime * 6.0) * cos(p.x * 0.9 + uTime * 1.3);
    vec2 cell = floor(p.xy * 0.9);
    float crystal = (step(0.5, hash(cell + floor(uTime * 4.0))) - 0.5) * 2.0;
    float w = uStyle < 0.5 ? 0.0 : uStyle < 1.5 ? 1.0 : 0.5 + 0.5 * sin(uTime * 0.7);
    float disp = mix(fluid, crystal, w) * uAmp * 0.22;
    p += n * disp;
    vDisp = disp;

    vec4 mv = modelViewMatrix * vec4(p, 1.0);
    vViewPos = mv.xyz;
    vNormalV = normalize(normalMatrix * n);
    gl_Position = projectionMatrix * mv;
  }
`

export const fragmentShader = /* glsl */ `
  uniform float uTime, uThinking, uBlink, uAmp;
  uniform vec3 uBase, uRim, uStateColor;
  varying vec2 vUv;
  varying vec3 vNormalV;
  varying vec3 vViewPos;
  varying float vDisp;
  varying float vEye;

  void main() {
    if (!gl_FrontFacing) { gl_FragColor = vec4(0.015, 0.012, 0.02, 1.0); return; } // inside the mouth

    vec3 N = normalize(vNormalV);
    vec3 V = normalize(-vViewPos);
    vec3 L = normalize(vec3(0.4, 0.6, 0.8));
    float diff = max(dot(N, L), 0.0) * 0.8 + 0.2;
    float spec = pow(max(dot(reflect(-L, N), V), 0.0), 32.0) * 0.5;
    float fres = pow(1.0 - max(dot(N, V), 0.0), 3.0);
    vec3 color = uBase * diff + uRim * (spec + fres * 0.6);

    // Neural filaments across the UV layout, with light packets moving along them.
    float a = abs(fract(vUv.x * 18.0 + sin(vUv.y * 9.0 + uTime * 0.2) * 0.6) - 0.5);
    float b = abs(fract(vUv.y * 18.0 + sin(vUv.x * 9.0 - uTime * 0.2) * 0.6) - 0.5);
    float lines = smoothstep(0.035, 0.0, min(a, b));
    float packets = smoothstep(0.85, 1.0, fract(uTime * 0.6 + vUv.x * 3.0 + vUv.y * 2.0));
    float flow = lines * (0.12 + uThinking * (0.35 + packets * 1.6));
    color += uStateColor * flow;

    color += uStateColor * max(vDisp, 0.0) * 3.0; // light the cymatic crests
    color += uStateColor * vEye * (1.0 - uBlink) * 1.4;

    gl_FragColor = vec4(color, 1.0);
  }
`
