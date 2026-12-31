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
    // Cymatic style as weights: x fluid, y crystalline, z sand, w plasma.
    // One style is (1,0,0,0) etc.; Mixed drifts between them.
    uStyleW: { value: new THREE.Vector4(1, 0, 0, 0) },
    uRipple: { value: 0 }, // ripple from the mouth (part of Mixed)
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
    // Face outline: 0 solid, 1 dissolved into cymatic lines.
    uEdgeMode: { value: 0 },
    // Eyes: 1 defined (crisp lid edge, lid line, socket shade), 0 soft (blend into the face).
    uEyeEdge: { value: 1 },
  }
}

export const rigChunk = /* glsl */ `
  attribute float aJaw;
  attribute float aBlink;
  attribute float aCorner;
  attribute float aBrow;
  attribute float aBrowInner;
  attribute float aLip;
  uniform float uJaw, uBlink, uWide, uRound, uSmile, uBrow, uConcern;

  mat3 rotX(float a) { float c = cos(a), s = sin(a); return mat3(1.0, 0.0, 0.0, 0.0, c, s, 0.0, -s, c); }

  // Deform a mesh-space point (cm). Returns the new point; rotates n with the jaw.
  vec3 rig(vec3 p, inout vec3 n) {
    // Smaller lips: the mesh's lips are ~4.9 x 2 cm, which reads large on this
    // face. Pull them in toward the mouth line (y -4.25): 12% narrower, 22%
    // thinner. Done in the rig, so the mouth's inside stays matched to them.
    p.x *= 1.0 - 0.12 * aLip;
    p.y = mix(p.y, -4.25, 0.22 * aLip);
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
  attribute float aEdge;
  attribute vec2 aEyeLocal;
  uniform float uTime, uAmp, uRipple, uChN, uChM, uEdgeMode;
  varying float vLip;
  varying float vEdge;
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
    vEdge = aEdge;
    vEyeLocal = aEyeLocal;
    vec3 n = normal;
    vec3 p = rig(position, n);
    vMesh = p;

    // The skin vibrates: antinodes of the Chladni pattern push out, nodes stay put.
    float f = chladni(p, uChN, uChM);
    f += uRipple * 0.6 * sin(length(p.xy - vec2(0.0, -4.3)) * 1.4 - uTime * 5.0); // ripple from the mouth
    // With cymatic edges the border vibrates harder and its outline ripples.
    float band = (1.0 - smoothstep(0.0, 2.6, aEdge)) * uEdgeMode;
    p += n * f * uAmp * 0.12 * (1.0 - aEye) * (1.0 - aLip) * (1.0 + band * 2.5);
    vec2 out2 = normalize(p.xy - vec2(0.0, -0.6) + 1e-4);
    float around = atan(out2.y, out2.x);
    p.xy += out2 * band * (0.18 * sin(around * 9.0 + uTime * 1.3) + f * uAmp * 0.35);

    vec4 mv = modelViewMatrix * vec4(p, 1.0);
    vViewPos = mv.xyz;
    vNormalV = normalize(normalMatrix * n);
    gl_Position = projectionMatrix * mv;
  }
`

export const fragmentShader = /* glsl */ `
  ${chladniChunk}
  uniform float uTime, uBlink, uEyeGlow, uChN, uChM, uChAmp, uRipple, uLevel;
  uniform vec4 uStyleW;
  uniform float uEdgeMode, uEyeEdge;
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
  varying float vEdge;
  varying vec2 vUv;
  varying vec2 vEyeLocal;
  varying vec3 vNormalV;
  varying vec3 vViewPos;
  varying vec3 vMesh;
  varying float vEye;

  float hash(vec3 p) { return fract(sin(dot(p, vec3(127.1, 311.7, 74.7))) * 43758.5453); }

  void main() {
    // Cymatics: the Chladni pattern, shared by every skin.
    float f = chladni(vMesh, uChN, uChM);
    f += uRipple * 0.6 * sin(length(vMesh.xy - vec2(0.0, -4.3)) * 1.4 - uTime * 5.0);
    vec3 cym = mix(uStateColor, vec3(1.0), 0.3);

    // Fluid and crystalline: glowing nodal lines (crystalline finer).
    float glowLine = uStyleW.x * smoothstep(0.16, 0.0, abs(f)) + uStyleW.y * smoothstep(0.09, 0.0, abs(f));

    // Sand: grains settle on the nodal lines, as on a real Chladni plate; on the
    // vibrating parts a few loose grains hop from place to place.
    float sandG = 0.0;
    if (uStyleW.z > 0.001) {
      vec3 gp = vMesh * 5.5;
      vec3 cell = floor(gp);
      vec2 jitter = vec2(hash(cell + 3.1), hash(cell + 7.7)) * 0.3 - 0.15; // grains aren't on a grid
      float round_ = smoothstep(0.4, 0.22, length(fract(gp.xy) - 0.5 - jitter));
      float settled = step(1.0 - smoothstep(0.65, 0.0, abs(f)) * 0.95, hash(cell));
      float hopping = step(0.985, hash(cell + floor(uTime * 6.0) * 0.37)) * smoothstep(0.3, 0.9, abs(f));
      sandG = uStyleW.z * round_ * max(settled, hopping) * min(1.0, 0.55 + uChAmp);
    }
    vec3 sandColor = mix(vec3(0.97, 0.88, 0.68), cym, 0.2);

    // Plasma: filaments that flow (the pattern is warped over time), with a soft
    // halo and a slow, gentle flicker that differs from place to place.
    float plasma = 0.0, plasmaCore = 0.0;
    if (uStyleW.w > 0.001) {
      vec3 q = vMesh + 0.6 * vec3(sin(vMesh.y * 1.3 + uTime * 1.7), cos(vMesh.x * 1.1 - uTime * 1.3), 0.0);
      float fp = chladni(q, uChN, uChM);
      float flicker = 0.88 + 0.12 * sin(uTime * 9.0 + hash(floor(vMesh * 1.5)) * 6.283);
      plasmaCore = exp(-abs(fp) * 26.0);
      plasma = uStyleW.w * (plasmaCore * 1.4 + exp(-abs(fp) * 5.0) * 0.35) * flicker;
      plasmaCore *= uStyleW.w;
    }
    vec3 plasmaColor = mix(uStateColor, vec3(0.8, 0.5, 1.0), 0.3) * 1.3;

    // The pattern as a mask (edges and alpha use it): lines, filaments, grains.
    float nodalLine = clamp(glowLine + plasmaCore + sandG, 0.0, 1.0);
    float nodal = nodalLine * uChAmp;

    // Cymatic edges: near the border the face is only the pattern: nodal lines
    // plus ripples running along the outline, like sand at the rim of a plate.
    float band = 1.0 - smoothstep(0.0, 2.6, vEdge);
    float ripple = smoothstep(0.32, 0.0, abs(sin(vEdge * 4.2 - uTime * 2.2 + f * 1.5)));
    float edgeLines = max(nodalLine, ripple * 0.85);
    float keep = mix(1.0, mix(1.0, edgeLines, pow(band, 0.6)), uEdgeMode);

    if (!gl_FrontFacing) { // inside the mouth
      if (keep < 0.05) discard;
      gl_FragColor = vec4(0.015, 0.012, 0.02, keep);
      return;
    }

    vec3 N = normalize(vNormalV);
    vec3 V = normalize(-vViewPos);
    vec3 L = normalize(vec3(0.4, 0.6, 0.8));
    float fres = pow(1.0 - max(dot(N, V), 0.0), 2.5);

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

    // Eye geometry.
    // The eye opening: aEye is 1 on the lid ring, so it is exactly 1 across the
    // opening and falls off over the next ring of triangles. Defined cuts a crisp,
    // anti-aliased edge right at the lids; Soft fades it out across that ring.
    float fw = max(fwidth(vEye), 0.002);
    float crisp = smoothstep(0.965 - fw, 0.965 + fw, vEye);
    float eyeShape = mix(smoothstep(0.5, 1.0, vEye), crisp, uEyeEdge);
    float eyeMask = eyeShape * (1.0 - uBlink);
    float lidLine = uEyeEdge * smoothstep(0.8, 0.94, vEye) * (1.0 - crisp); // thin line just outside the lids
    float socket = uEyeEdge * smoothstep(0.25, 0.85, vEye) * (1.0 - crisp); // soft shade around the eye
    // Lips: the lip weight spreads past the lips, so only its core counts.
    float lipMask = smoothstep(0.5, 0.92, vLip);
    vec2 e = vEyeLocal - uGaze * 0.38;
    float r = length(e * vec2(1.0, 1.15));
    float iris = smoothstep(0.43, 0.38, r);
    float pupil = smoothstep(0.19, 0.15, r);
    float catchLight = smoothstep(0.07, 0.03, length(e - vec2(0.12, 0.12)));

    // Translucent skin: the brain shows through.
    vec3 color;
    float alpha;
    {
      float diff = max(dot(N, L), 0.0) * 0.8 + 0.2;
      float spec = pow(max(dot(reflect(-L, N), V), 0.0), 32.0) * 0.45;
      vec3 base = mix(uBase, uStateColor * 0.25, 0.18);
      color = base * diff + mix(uRim, uStateColor, 0.35) * (spec + fres * 0.7);
      float a = abs(fract(vUv.x * 18.0 + sin(vUv.y * 9.0) * 0.6) - 0.5);
      float b = abs(fract(vUv.y * 18.0 + sin(vUv.x * 9.0) * 0.6) - 0.5);
      float grid = smoothstep(0.03, 0.0, min(a, b));
      color += uStateColor * grid * 0.1;
      color += under * 0.55 + rings * 0.9;
      color += cym * (glowLine * uChAmp * 1.1 + abs(f) * 0.04 * uChAmp) + plasmaColor * plasma * uChAmp * 1.2;
      color = mix(color, sandColor * (0.65 + 0.35 * diff), sandG);
      // Solid at the silhouette (unless the edges are cymatic) and the lips.
      alpha = clamp(0.36 + fres * 0.55 * (1.0 - uEdgeMode * band) + grid * 0.2 + nodal * 0.3 + spec * 0.3 + length(rings) * 0.4, 0.0, 1.0);
      vec3 lipColor = mix(uBase * 1.6, uRim, 0.25) + mix(uRim, uStateColor, 0.5) * (0.25 + uLevel * 0.9) * fres;
      color = mix(color, lipColor + mix(uRim, uStateColor, 0.5) * uLevel * 0.35, lipMask * 0.85);
      alpha = mix(alpha, 1.0, lipMask);
      color *= 1.0 - socket * 0.3;
      color = mix(color, vec3(0.015), lidLine * 0.85);
      alpha = max(alpha, lidLine * 0.9);
      // Soft: the almond fades into the face and only the glowing iris stays.
      vec3 eye = mix(color * 1.15, uStateColor * 0.35 * uEyeGlow, 0.25 + 0.75 * uEyeEdge);
      eye = mix(eye, uStateColor * 1.7 * uEyeGlow, iris);
      eye = mix(eye, vec3(0.01), pupil);
      eye += vec3(catchLight) * 0.9;
      color = mix(color, eye, eyeMask);
      alpha = mix(alpha, 1.0, eyeShape);
    }

    // Cymatic edges: the ripple lines glow and the rest of the border fades away.
    color += cym * ripple * band * uEdgeMode * (0.5 + uChAmp * 0.5);
    alpha *= keep;
    if (alpha < 0.01) discard;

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
  uniform float uBaseline, uVis;
  varying float vFlash;
  varying vec3 vColor;
  varying float vDepth;
  void main() {
    float d = length(gl_PointCoord - 0.5);
    float core = smoothstep(0.5, 0.0, d);
    float a = core * core * (uBaseline + vFlash * 1.6) * (0.35 + vDepth * 0.65) * uVis;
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
  uniform float uBaseline, uVis;
  varying float vGlow;
  varying vec3 vColor;
  void main() {
    float a = (0.06 + uBaseline * 0.12 + vGlow * 0.9) * uVis;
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
  uniform float uVis;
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
    float alpha = clamp(0.06 + fres * 0.3 + length(glow) * 0.18 - sulci * 0.03, 0.0, 0.6) * uVis;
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
