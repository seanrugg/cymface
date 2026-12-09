// Face material plus the GLSL rig shared with the neural overlay.
//
// Rig (vertex): jaw rotation, blink, mouth shape (wide / round), smile or
// frown at the corners, brow raise and inner-brow concern/furrow. Every layer
// that sits on the face uses the same rig so it moves with the skin.
// Fragment: key + rim light, mood tint, cymatic crests, eyes with an iris
// and pupil that follow uGaze, dark mouth interior.
import * as THREE from 'three'

export function createFaceUniforms() {
  return {
    uTime: { value: 0 },
    uJaw: { value: 0 },
    uBlink: { value: 0 },
    uWide: { value: 0 },
    uRound: { value: 0 },
    uSmile: { value: 0 }, // −1 frown .. 1 smile
    uBrow: { value: 0 }, // brow raise 0..1
    uConcern: { value: 0 }, // −1 furrow .. 1 worried (inner brows up)
    uAmp: { value: 0 },
    uStyle: { value: 0 },
    uGaze: { value: new THREE.Vector2() },
    uEyeGlow: { value: 1 },
    uBase: { value: new THREE.Color('#14110c') },
    uRim: { value: new THREE.Color('#f2d27a') },
    uStateColor: { value: new THREE.Color('#4a8cff') },
  }
}

export const rigChunk = /* glsl */ `
  attribute float aJaw;
  attribute float aBlink;
  attribute float aCorner;
  attribute float aBrow;
  attribute float aBrowInner;
  uniform float uJaw, uBlink, uWide, uRound, uSmile, uBrow, uConcern;

  mat3 rotX(float a) { float c = cos(a), s = sin(a); return mat3(1.0, 0.0, 0.0, 0.0, c, s, 0.0, -s, c); }

  // Deform a mesh-space point (cm). Returns the new point; rotates n with the jaw.
  vec3 rig(vec3 p, inout vec3 n) {
    float c = abs(aCorner);
    // Mouth shape and expression at the corners.
    p.x += aCorner * (uWide * 0.45 + max(uSmile, 0.0) * 0.22 - uRound * 0.55);
    p.y += c * uSmile * 0.6;
    p.z += c * uRound * 0.35;
    // Brows.
    p.y += aBrow * uBrow * 0.5 + aBrowInner * uConcern * 0.45;
    p.x -= sign(p.x) * aBrowInner * max(-uConcern, 0.0) * 0.25;
    // Jaw hinge near the ear.
    vec3 pivot = vec3(0.0, -1.0, 0.0);
    mat3 R = rotX(uJaw * 0.34);
    p = mix(p, R * (p - pivot) + pivot, aJaw);
    n = normalize(mix(n, R * n, aJaw));
    p.y -= aBlink * uBlink;
    return p;
  }
`

export const vertexShader = /* glsl */ `
  ${rigChunk}
  attribute float aEye;
  attribute vec2 aEyeLocal;
  uniform float uTime, uAmp, uStyle;
  varying vec2 vUv;
  varying vec2 vEyeLocal;
  varying vec3 vNormalV;
  varying vec3 vViewPos;
  varying float vDisp;
  varying float vEye;

  float hash(vec2 p) { return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453123); }

  void main() {
    vUv = uv;
    vEye = aEye;
    vEyeLocal = aEyeLocal;
    vec3 n = normal;
    vec3 p = rig(position, n);

    // Cymatics: radial standing wave from the mouth (fluid) or quantized cells (crystalline).
    float d = length(p.xy - vec2(0.0, -4.3));
    float fluid = sin(d * 1.6 - uTime * 6.0) * cos(p.x * 0.9 + uTime * 1.3);
    vec2 cell = floor(p.xy * 0.9);
    float crystal = (step(0.5, hash(cell + floor(uTime * 4.0))) - 0.5) * 2.0;
    float w = uStyle < 0.5 ? 0.0 : uStyle < 1.5 ? 1.0 : 0.5 + 0.5 * sin(uTime * 0.7);
    float disp = mix(fluid, crystal, w) * uAmp * 0.2 * (1.0 - aEye);
    p += n * disp;
    vDisp = disp;

    vec4 mv = modelViewMatrix * vec4(p, 1.0);
    vViewPos = mv.xyz;
    vNormalV = normalize(normalMatrix * n);
    gl_Position = projectionMatrix * mv;
  }
`

export const fragmentShader = /* glsl */ `
  uniform float uTime, uBlink, uEyeGlow;
  uniform vec2 uGaze;
  uniform vec3 uBase, uRim, uStateColor;
  varying vec2 vUv;
  varying vec2 vEyeLocal;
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
    float spec = pow(max(dot(reflect(-L, N), V), 0.0), 32.0) * 0.45;
    float fres = pow(1.0 - max(dot(N, V), 0.0), 3.0);
    vec3 base = mix(uBase, uStateColor * 0.25, 0.18); // mood tints the skin slightly
    vec3 color = base * diff + mix(uRim, uStateColor, 0.35) * (spec + fres * 0.7);

    // Faint membrane lines; the neurons themselves are a separate layer.
    float a = abs(fract(vUv.x * 18.0 + sin(vUv.y * 9.0) * 0.6) - 0.5);
    float b = abs(fract(vUv.y * 18.0 + sin(vUv.x * 9.0) * 0.6) - 0.5);
    color += uStateColor * smoothstep(0.03, 0.0, min(a, b)) * 0.05;

    color += uStateColor * max(vDisp, 0.0) * 3.0; // light the cymatic crests

    // Eyes: glowing sclera, iris ring and pupil that follow the gaze.
    float eyeMask = smoothstep(0.75, 1.0, vEye) * (1.0 - uBlink);
    vec2 e = vEyeLocal - uGaze * 0.38;
    float r = length(e * vec2(1.0, 1.15));
    float iris = smoothstep(0.43, 0.38, r);
    float pupil = smoothstep(0.19, 0.15, r);
    float catchLight = smoothstep(0.07, 0.03, length(e - vec2(0.12, 0.12)));
    vec3 eye = uStateColor * 0.35 * uEyeGlow;
    eye = mix(eye, uStateColor * 1.7 * uEyeGlow, iris);
    eye = mix(eye, vec3(0.01), pupil);
    eye += vec3(catchLight) * 0.9;
    color = mix(color, eye, eyeMask);

    gl_FragColor = vec4(color, 1.0);
  }
`

// Neural overlay: neurons (points) and connections (lines), deformed by the
// same rig and drawn additively.
export const neuralPointVS = /* glsl */ `
  ${rigChunk}
  attribute float aFlash;
  uniform float uPixelRatio;
  varying float vFlash;
  void main() {
    vec3 n = normal;
    vec3 p = rig(position, n);
    vFlash = aFlash;
    vec4 mv = modelViewMatrix * vec4(p, 1.0);
    gl_Position = projectionMatrix * mv;
    gl_PointSize = (4.0 + aFlash * 14.0) * uPixelRatio * (3.5 / -mv.z);
  }
`
export const neuralPointFS = /* glsl */ `
  uniform vec3 uColor;
  uniform float uBaseline;
  varying float vFlash;
  void main() {
    float d = length(gl_PointCoord - 0.5);
    float core = smoothstep(0.5, 0.0, d);
    float a = core * core * (0.35 + uBaseline + vFlash * 1.6);
    gl_FragColor = vec4(mix(uColor, vec3(1.0), vFlash * 0.5) * a, a);
  }
`
export const neuralLineVS = /* glsl */ `
  ${rigChunk}
  attribute float aGlow;
  varying float vGlow;
  void main() {
    vec3 n = normal;
    vec3 p = rig(position, n);
    vGlow = aGlow;
    gl_Position = projectionMatrix * modelViewMatrix * vec4(p, 1.0);
  }
`
export const neuralLineFS = /* glsl */ `
  uniform vec3 uColor;
  uniform float uBaseline;
  varying float vGlow;
  void main() {
    float a = 0.12 + uBaseline * 0.4 + vGlow * 0.8;
    gl_FragColor = vec4(uColor * a, a);
  }
`
