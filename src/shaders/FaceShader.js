// Face material (translucent skin with cymatics) and the brain shaders.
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
    uAmp: { value: 0 }, // skin displacement 0..1
    uStyle: { value: 0 }, // 0 fluid, 1 crystalline, 2 mixed
    uChN: { value: 2 }, // Chladni mode numbers
    uChM: { value: 3 },
    uChAmp: { value: 0.2 }, // nodal-line glow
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

// Chladni figure: the standing-wave pattern of a vibrating plate. Nodal lines
// (where f = 0) are what sand collects on in a real cymatics demo. n and m
// change with what the face is doing, so the pattern morphs with speech.
const chladniChunk = /* glsl */ `
  float chladni(vec3 p, float n, float m) {
    vec2 q = vec2(p.x / 7.6, (p.y + 0.6) / 9.0);
    const float PI = 3.14159265;
    return cos(n * PI * q.x) * cos(m * PI * q.y) - cos(m * PI * q.x) * cos(n * PI * q.y);
  }
`

export const vertexShader = /* glsl */ `
  ${rigChunk}
  ${chladniChunk}
  attribute float aEye;
  attribute vec2 aEyeLocal;
  uniform float uTime, uAmp, uStyle, uChN, uChM;
  varying vec2 vUv;
  varying vec2 vEyeLocal;
  varying vec3 vNormalV;
  varying vec3 vViewPos;
  varying vec3 vMesh;
  varying float vEye;

  void main() {
    vUv = uv;
    vEye = aEye;
    vEyeLocal = aEyeLocal;
    vec3 n = normal;
    vec3 p = rig(position, n);
    vMesh = p;

    // The skin vibrates: antinodes of the Chladni pattern push out, nodes stay put.
    float f = chladni(p, uChN, uChM);
    if (uStyle > 1.5) f += 0.6 * sin(length(p.xy - vec2(0.0, -4.3)) * 1.4 - uTime * 5.0); // mixed: + ripple from the mouth
    p += n * f * uAmp * 0.12 * (1.0 - aEye);

    vec4 mv = modelViewMatrix * vec4(p, 1.0);
    vViewPos = mv.xyz;
    vNormalV = normalize(normalMatrix * n);
    gl_Position = projectionMatrix * mv;
  }
`

export const fragmentShader = /* glsl */ `
  ${chladniChunk}
  uniform float uTime, uBlink, uEyeGlow, uChN, uChM, uChAmp, uStyle;
  uniform vec2 uGaze;
  uniform vec3 uBase, uRim, uStateColor;
  varying vec2 vUv;
  varying vec2 vEyeLocal;
  varying vec3 vNormalV;
  varying vec3 vViewPos;
  varying vec3 vMesh;
  varying float vEye;

  void main() {
    if (!gl_FrontFacing) { gl_FragColor = vec4(0.015, 0.012, 0.02, 1.0); return; } // inside the mouth

    vec3 N = normalize(vNormalV);
    vec3 V = normalize(-vViewPos);
    vec3 L = normalize(vec3(0.4, 0.6, 0.8));
    float diff = max(dot(N, L), 0.0) * 0.8 + 0.2;
    float spec = pow(max(dot(reflect(-L, N), V), 0.0), 32.0) * 0.45;
    float fres = pow(1.0 - max(dot(N, V), 0.0), 2.5);
    vec3 base = mix(uBase, uStateColor * 0.25, 0.18);
    vec3 color = base * diff + mix(uRim, uStateColor, 0.35) * (spec + fres * 0.7);

    // Skin grid.
    float a = abs(fract(vUv.x * 18.0 + sin(vUv.y * 9.0) * 0.6) - 0.5);
    float b = abs(fract(vUv.y * 18.0 + sin(vUv.x * 9.0) * 0.6) - 0.5);
    float grid = smoothstep(0.03, 0.0, min(a, b));
    color += uStateColor * grid * 0.1;

    // Cymatics: glowing nodal lines of the Chladni pattern.
    float f = chladni(vMesh, uChN, uChM);
    if (uStyle > 1.5) f += 0.6 * sin(length(vMesh.xy - vec2(0.0, -4.3)) * 1.4 - uTime * 5.0);
    float width = uStyle > 0.5 && uStyle < 1.5 ? 0.07 : 0.14; // crystalline: finer lines
    float nodal = smoothstep(width, 0.0, abs(f)) * uChAmp;
    color += mix(uStateColor, vec3(1.0), 0.25) * nodal * 1.3;

    // Translucent skin: see the brain through the face, solid at the silhouette.
    float alpha = clamp(0.3 + fres * 0.6 + grid * 0.25 + nodal * 0.5 + spec * 0.3, 0.0, 1.0);

    // Eyes: glowing sclera, iris ring and pupil that follow the gaze. Opaque.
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
    alpha = mix(alpha, 1.0, smoothstep(0.75, 1.0, vEye));

    gl_FragColor = vec4(color, alpha);
  }
`

// Brain behind the face: neurons (points), tracts (lines) and spikes, each
// colored by region and drawn additively through the translucent skin.
export const brainPointVS = /* glsl */ `
  attribute float aFlash;
  attribute vec3 aColor;
  uniform float uPixelRatio, uSize;
  varying float vFlash;
  varying vec3 vColor;
  void main() {
    vFlash = aFlash;
    vColor = aColor;
    vec4 mv = modelViewMatrix * vec4(position, 1.0);
    gl_Position = projectionMatrix * mv;
    gl_PointSize = (uSize + aFlash * 16.0) * uPixelRatio * (3.5 / -mv.z);
  }
`
export const brainPointFS = /* glsl */ `
  uniform float uBaseline;
  varying float vFlash;
  varying vec3 vColor;
  void main() {
    float d = length(gl_PointCoord - 0.5);
    float core = smoothstep(0.5, 0.0, d);
    float a = core * core * (uBaseline + vFlash * 1.8);
    gl_FragColor = vec4(mix(vColor, vec3(1.0), vFlash * 0.45) * a, a);
  }
`
export const brainLineVS = /* glsl */ `
  attribute float aGlow;
  attribute vec3 aColor;
  varying float vGlow;
  varying vec3 vColor;
  void main() {
    vGlow = aGlow;
    vColor = aColor;
    gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
  }
`
export const brainLineFS = /* glsl */ `
  uniform float uBaseline;
  varying float vGlow;
  varying vec3 vColor;
  void main() {
    float a = 0.06 + uBaseline * 0.12 + vGlow * 0.9;
    gl_FragColor = vec4(vColor * a, a);
  }
`
