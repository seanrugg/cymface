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
    uLevel: { value: 0 }, // voice loudness 0..1 (lips glow with it)
    // Brain light under the skin: one glow per region, plus radiating rings.
    uRegionPos: { value: Array.from({ length: 7 }, () => new THREE.Vector3()) },
    uRegionCol: { value: Array.from({ length: 7 }, () => new THREE.Color()) },
    uRegionLvl: { value: new Array(7).fill(0) },
    uPulseOrigin: { value: Array.from({ length: 8 }, () => new THREE.Vector3()) },
    uPulseCol: { value: Array.from({ length: 8 }, () => new THREE.Color()) },
    uPulseAge: { value: new Array(8).fill(99) },
    uPulseStr: { value: new Array(8).fill(0) },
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
    // At rest the jaw closes slightly so the lips meet; fully open is ~20 degrees.
    mat3 R = rotX(uJaw * 0.45 - 0.1 * (1.0 - uJaw));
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
  attribute float aLip;
  attribute vec2 aEyeLocal;
  uniform float uTime, uAmp, uStyle, uChN, uChM;
  varying float vLip;
  varying vec2 vUv;
  varying vec2 vEyeLocal;
  varying vec3 vNormalV;
  varying vec3 vViewPos;
  varying vec3 vMesh;
  varying float vEye;

  void main() {
    vUv = uv;
    vEye = aEye;
    vLip = aLip;
    vEyeLocal = aEyeLocal;
    vec3 n = normal;
    vec3 p = rig(position, n);
    vMesh = p;

    // The skin vibrates: antinodes of the Chladni pattern push out, nodes stay put.
    float f = chladni(p, uChN, uChM);
    if (uStyle > 1.5) f += 0.6 * sin(length(p.xy - vec2(0.0, -4.3)) * 1.4 - uTime * 5.0); // mixed: + ripple from the mouth
    p += n * f * uAmp * 0.12 * (1.0 - aEye) * (1.0 - aLip);

    vec4 mv = modelViewMatrix * vec4(p, 1.0);
    vViewPos = mv.xyz;
    vNormalV = normalize(normalMatrix * n);
    gl_Position = projectionMatrix * mv;
  }
`

export const fragmentShader = /* glsl */ `
  ${chladniChunk}
  uniform float uTime, uBlink, uEyeGlow, uChN, uChM, uChAmp, uStyle, uLevel;
  uniform vec2 uGaze;
  uniform vec3 uBase, uRim, uStateColor;
  uniform vec3 uRegionPos[7];
  uniform vec3 uRegionCol[7];
  uniform float uRegionLvl[7];
  uniform vec3 uPulseOrigin[8];
  uniform vec3 uPulseCol[8];
  uniform float uPulseAge[8];
  uniform float uPulseStr[8];
  varying float vLip;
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

    // Brain light under the skin: each active region glows through the skin above it.
    vec3 under = vec3(0.0);
    for (int i = 0; i < 7; i++) {
      vec3 d = vMesh - uRegionPos[i];
      float fall = exp(-dot(d.xy, d.xy) / 9.0) * smoothstep(9.0, 2.0, abs(d.z));
      under += uRegionCol[i] * uRegionLvl[i] * fall;
    }
    // ...and rings radiate from it out to the edges of the face.
    vec3 rings = vec3(0.0);
    for (int i = 0; i < 8; i++) {
      float age = uPulseAge[i];
      if (age > 2.4) continue;
      float r = age * 5.5;
      float dist = distance(vMesh, uPulseOrigin[i]);
      float ring = exp(-pow(dist - r, 2.0) / 0.35) * (1.0 - age / 2.4) * uPulseStr[i];
      rings += uPulseCol[i] * ring;
    }
    color += under * 0.55 + rings * 0.9;

    // Cymatics: glowing nodal lines of the Chladni pattern, plus a faint fill on the antinodes.
    float f = chladni(vMesh, uChN, uChM);
    if (uStyle > 1.5) f += 0.6 * sin(length(vMesh.xy - vec2(0.0, -4.3)) * 1.4 - uTime * 5.0);
    float width = uStyle > 0.5 && uStyle < 1.5 ? 0.09 : 0.16; // crystalline: finer lines
    float nodal = smoothstep(width, 0.0, abs(f)) * uChAmp;
    vec3 cym = mix(uStateColor, vec3(1.0), 0.3);
    color += cym * (nodal * 1.1 + abs(f) * 0.04 * uChAmp);

    // Translucent skin: the brain shows through, solid at the silhouette and the lips.
    float alpha = clamp(0.36 + fres * 0.55 + grid * 0.2 + nodal * 0.3 + spec * 0.3 + length(rings) * 0.4, 0.0, 1.0);

    // Lips: solid, with a rim that brightens with the voice.
    vec3 lipColor = mix(uBase * 1.6, uRim, 0.25) + mix(uRim, uStateColor, 0.5) * (0.25 + uLevel * 0.9) * fres;
    color = mix(color, lipColor + mix(uRim, uStateColor, 0.5) * uLevel * 0.35, vLip * 0.85);
    alpha = mix(alpha, 1.0, smoothstep(0.2, 0.7, vLip));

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
  varying float vDepth;
  void main() {
    vFlash = aFlash;
    vColor = aColor;
    vDepth = smoothstep(-5.5, 3.5, position.z); // 0 at the back of the head, 1 near the face
    vec4 mv = modelViewMatrix * vec4(position, 1.0);
    gl_Position = projectionMatrix * mv;
    gl_PointSize = (uSize + aFlash * 12.0) * (0.55 + vDepth * 0.45) * uPixelRatio * (3.5 / -mv.z);
  }
`
export const brainPointFS = /* glsl */ `
  uniform float uBaseline;
  varying float vFlash;
  varying vec3 vColor;
  varying float vDepth;
  void main() {
    float d = length(gl_PointCoord - 0.5);
    float core = smoothstep(0.5, 0.0, d);
    float a = core * core * (uBaseline + vFlash * 1.6) * (0.35 + vDepth * 0.65);
    gl_FragColor = vec4(mix(vColor, vec3(1.0), vFlash * 0.35) * a, a);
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

// Brain tissue: a translucent folded shape inside the head. Folds come from
// layered sine noise; activity from each region tints the tissue near it.
export const brainShellVS = /* glsl */ `
  uniform float uTime;
  varying vec3 vMesh;
  varying vec3 vNormalV;
  varying vec3 vViewPos;
  varying float vFold;
  float folds(vec3 p) {
    return sin(p.x * 2.1 + sin(p.y * 1.7)) * sin(p.y * 2.3 + sin(p.z * 1.9)) * sin(p.z * 2.0 + sin(p.x * 1.3));
  }
  void main() {
    float f = folds(position * 0.9);
    vFold = f;
    vec3 p = position + normal * f * 0.28 + normal * sin(uTime * 0.8) * 0.03; // folds, slow pulse
    vMesh = p;
    vec4 mv = modelViewMatrix * vec4(p, 1.0);
    vViewPos = mv.xyz;
    vNormalV = normalize(normalMatrix * normal);
    gl_Position = projectionMatrix * mv;
  }
`
export const brainShellFS = /* glsl */ `
  uniform vec3 uTissue;
  uniform vec3 uRegionPos[7];
  uniform vec3 uRegionCol[7];
  uniform float uRegionLvl[7];
  varying vec3 vMesh;
  varying vec3 vNormalV;
  varying vec3 vViewPos;
  varying float vFold;
  void main() {
    vec3 N = normalize(vNormalV);
    vec3 V = normalize(-vViewPos);
    float fres = pow(1.0 - abs(dot(N, V)), 2.0);
    float sulci = smoothstep(-0.2, -0.7, vFold); // dark grooves
    vec3 glow = vec3(0.0);
    for (int i = 0; i < 7; i++) {
      float d = distance(vMesh, uRegionPos[i]);
      glow += uRegionCol[i] * uRegionLvl[i] * exp(-d * d / 10.0);
    }
    vec3 color = uTissue * (0.35 + fres * 0.9) * (1.0 - sulci * 0.6) + glow * 0.6;
    float alpha = clamp(0.06 + fres * 0.3 + length(glow) * 0.18 - sulci * 0.03, 0.0, 0.6);
    gl_FragColor = vec4(color, alpha);
  }
`

// Mouth cavity: the triangles that closed the mouth, set back behind the lips
// and rigged with the jaw, so an open mouth shows a dark opening.
export const cavityVS = /* glsl */ `
  ${rigChunk}
  varying float vDepth;
  void main() {
    vec3 n = normal;
    vec3 p = rig(position, n);
    p.z -= 0.9;
    vDepth = clamp((position.y + 5.0) / 1.5, 0.0, 1.0);
    gl_Position = projectionMatrix * modelViewMatrix * vec4(p, 1.0);
  }
`
export const cavityFS = /* glsl */ `
  uniform vec3 uStateColor;
  uniform float uLevel;
  varying float vDepth;
  void main() {
    vec3 c = mix(vec3(0.02, 0.005, 0.01), vec3(0.12, 0.02, 0.03), vDepth) + uStateColor * uLevel * 0.08;
    gl_FragColor = vec4(c, 1.0);
  }
`
