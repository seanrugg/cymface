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
    // Human skins (0 = glass, 1 = human; blended while switching).
    uHuman: { value: 0 },
    uMorph: { value: 0 }, // −1 softer jaw, fuller lips .. +1 wider jaw, heavier brow
    uLips: { value: new THREE.Color('#9c5d55') },
    uBrows: { value: new THREE.Color('#3a2a20') },
    uIris: { value: new THREE.Color('#5a4030') },
    uBlush: { value: 0 },
    uStubble: { value: 0 },
    uLiner: { value: 0 },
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
  uniform float uJaw, uBlink, uWide, uRound, uSmile, uBrow, uConcern, uMorph;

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
    // Skin shape: a wider jaw (+) or a narrower one (−) below the cheekbones.
    p.x *= 1.0 + smoothstep(-1.5, -7.0, p.y) * (max(uMorph, 0.0) * 0.07 - max(-uMorph, 0.0) * 0.05);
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
  varying float vBrow;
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
    vBrow = aBrow;
    vEdge = aEdge;
    vEyeLocal = aEyeLocal;
    vec3 n = normal;
    vec3 p = rig(position, n);
    p.z += aBrow * max(uMorph, 0.0) * 0.35; // heavier brow ridge
    p += n * aLip * max(-uMorph, 0.0) * 0.12; // fuller lips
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
  uniform float uHuman, uBlush, uStubble, uLiner, uEdgeMode, uEyeEdge;
  uniform vec2 uGaze;
  uniform vec3 uBase, uRim, uStateColor, uLips, uBrows, uIris;
  uniform vec3 uRegionPos[7];
  uniform vec3 uRegionCol[7];
  uniform float uRegionLvl[7];
  uniform vec3 uPulseOrigin[8];
  uniform vec3 uPulseCol[8];
  uniform float uPulseAge[8];
  uniform float uPulseStr[8];
  varying float vLip;
  varying float vBrow;
  varying float vEdge;
  varying vec2 vUv;
  varying vec2 vEyeLocal;
  varying vec3 vNormalV;
  varying vec3 vViewPos;
  varying vec3 vMesh;
  varying float vEye;

  float hash(vec3 p) { return fract(sin(dot(p, vec3(127.1, 311.7, 74.7))) * 43758.5453); }
  float vnoise(vec3 p) {
    vec3 i = floor(p), f = fract(p);
    f = f * f * (3.0 - 2.0 * f);
    return mix(mix(mix(hash(i), hash(i + vec3(1, 0, 0)), f.x), mix(hash(i + vec3(0, 1, 0)), hash(i + vec3(1, 1, 0)), f.x), f.y),
               mix(mix(hash(i + vec3(0, 0, 1)), hash(i + vec3(1, 0, 1)), f.x), mix(hash(i + vec3(0, 1, 1)), hash(i + vec3(1, 1, 1)), f.x), f.y), f.z);
  }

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

    // Eye geometry, shared by both looks.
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

    // ---------------- Glass skins: translucent, the brain shows through.
    vec3 gColor;
    float gAlpha;
    {
      float diff = max(dot(N, L), 0.0) * 0.8 + 0.2;
      float spec = pow(max(dot(reflect(-L, N), V), 0.0), 32.0) * 0.45;
      vec3 base = mix(uBase, uStateColor * 0.25, 0.18);
      gColor = base * diff + mix(uRim, uStateColor, 0.35) * (spec + fres * 0.7);
      float a = abs(fract(vUv.x * 18.0 + sin(vUv.y * 9.0) * 0.6) - 0.5);
      float b = abs(fract(vUv.y * 18.0 + sin(vUv.x * 9.0) * 0.6) - 0.5);
      float grid = smoothstep(0.03, 0.0, min(a, b));
      gColor += uStateColor * grid * 0.1;
      gColor += under * 0.55 + rings * 0.9;
      gColor += cym * (glowLine * uChAmp * 1.1 + abs(f) * 0.04 * uChAmp) + plasmaColor * plasma * uChAmp * 1.2;
      gColor = mix(gColor, sandColor * (0.65 + 0.35 * diff), sandG);
      // Solid at the silhouette (unless the edges are cymatic) and the lips.
      gAlpha = clamp(0.36 + fres * 0.55 * (1.0 - uEdgeMode * band) + grid * 0.2 + nodal * 0.3 + spec * 0.3 + length(rings) * 0.4, 0.0, 1.0);
      vec3 lipColor = mix(uBase * 1.6, uRim, 0.25) + mix(uRim, uStateColor, 0.5) * (0.25 + uLevel * 0.9) * fres;
      gColor = mix(gColor, lipColor + mix(uRim, uStateColor, 0.5) * uLevel * 0.35, lipMask * 0.85);
      gAlpha = mix(gAlpha, 1.0, lipMask);
      gColor *= 1.0 - socket * 0.3;
      gColor = mix(gColor, vec3(0.015), lidLine * 0.85);
      gAlpha = max(gAlpha, lidLine * 0.9);
      // Soft: the almond fades into the face and only the glowing iris stays.
      vec3 eye = mix(gColor * 1.15, uStateColor * 0.35 * uEyeGlow, 0.25 + 0.75 * uEyeEdge);
      eye = mix(eye, uStateColor * 1.7 * uEyeGlow, iris);
      eye = mix(eye, vec3(0.01), pupil);
      eye += vec3(catchLight) * 0.9;
      gColor = mix(gColor, eye, eyeMask);
      gAlpha = mix(gAlpha, 1.0, eyeShape);
    }

    // ---------------- Human skins: opaque, lit like skin, cymatics on top.
    vec3 hColor = vec3(0.0);
    if (uHuman > 0.001) {
      float pores = vnoise(vMesh * 7.0) * 0.6 + vnoise(vMesh * 23.0) * 0.4;
      vec3 skin = uBase * (0.9 + 0.12 * pores);
      // Cheeks.
      float cheek = exp(-(pow(abs(vMesh.x) - 4.2, 2.0) + pow(vMesh.y + 1.6, 2.0)) / 4.5);
      skin = mix(skin, skin * vec3(1.08, 0.78, 0.76), cheek * uBlush);
      // Beard shadow below the nose, away from the lips.
      float beard = smoothstep(-2.4, -3.6, vMesh.y) * (1.0 - smoothstep(5.2, 6.8, abs(vMesh.x))) * (1.0 - smoothstep(0.3, 0.6, vLip));
      float speck = smoothstep(0.45, 0.75, vnoise(vMesh * 30.0));
      skin *= 1.0 - uStubble * beard * (0.18 + 0.3 * speck);
      // Brows: a band of hair along the brow line, fuller toward the nose.
      // (A beard means a heavier brow too.)
      float hair = 0.5 + 0.5 * vnoise(vec3(vMesh.x * 14.0, vMesh.y * 3.0, 0.0));
      float browLo = 0.8 - uStubble * 0.1 - 0.06 * smoothstep(5.0, 1.5, abs(vMesh.x));
      float browMask = smoothstep(browLo, browLo + 0.12, vBrow) * hair;
      skin = mix(skin, uBrows, browMask * 0.8);
      // Lids and lashes.
      float lid = smoothstep(0.45, 0.8, vEye) * (1.0 - smoothstep(0.93, 1.0, vEye));
      skin *= 1.0 - lid * (0.25 + uLiner * 0.45);
      // Lips.
      skin = mix(skin, uLips * (0.92 + 0.1 * pores), smoothstep(0.42, 0.85, vLip));
      skin *= 1.0 - socket * 0.12;

      // Light: wrapped diffuse (light bleeds into the shadow like real skin),
      // a reddish band at the terminator, a cool fill and a soft rim.
      float nl = dot(N, L);
      float wrap = clamp((nl + 0.35) / 1.35, 0.0, 1.0);
      vec3 sss = vec3(0.9, 0.3, 0.22) * smoothstep(0.0, 0.45, wrap) * (1.0 - smoothstep(0.45, 0.95, wrap)) * 0.22;
      float fill = max(dot(N, normalize(vec3(-0.7, 0.1, 0.6))), 0.0) * 0.22;
      float oil = 0.12 + 0.18 * lipMask;
      float spec = pow(max(dot(reflect(-L, N), V), 0.0), 22.0) * oil;
      hColor = skin * (0.1 + wrap * 0.9 + fill) + sss + uRim * (spec + fres * 0.12);

      // Mood and activity still show: a faint flush, the rings and the cymatics.
      hColor += uStateColor * 0.012 + under * 0.05 + rings * 0.3;
      hColor += cym * glowLine * uChAmp * 0.28 + plasmaColor * plasma * uChAmp * 0.3;
      hColor = mix(hColor, sandColor * sandColor * (0.25 + wrap * 0.75), sandG * 0.85); // linear-light sand
      hColor += mix(uRim, uStateColor, 0.5) * uLevel * 0.12 * lipMask;

      // Human eyes: white, a colored iris with a dark rim and fibres, pupil.
      // The mood colors a thin ring inside the iris.
      vec3 sclera = vec3(0.72, 0.68, 0.64) * (0.75 + wrap * 0.25);
      sclera = mix(skin * (0.4 + wrap * 0.6), sclera, 0.6 + 0.4 * uEyeEdge); // Soft: whites lean toward the skin
      float fibres = 0.75 + 0.25 * vnoise(vec3(atan(e.y, e.x) * 6.0, r * 4.0, 0.0));
      vec3 irisC = uIris * fibres * (0.7 + 0.5 * smoothstep(0.38, 0.2, r));
      irisC = mix(irisC, irisC * 0.35, smoothstep(0.33, 0.42, r)); // limbal ring
      irisC += uStateColor * 0.35 * uEyeGlow * smoothstep(0.16, 0.24, r) * smoothstep(0.32, 0.24, r);
      vec3 eye = mix(sclera, irisC, iris);
      eye = mix(eye, vec3(0.02), pupil);
      eye += vec3(catchLight) * 0.8;
      hColor = mix(hColor, eye, eyeMask);
      // Skin is lit in linear light; convert for display (the glass skins
      // were designed in raw values and stay as they are).
      hColor = pow(max(hColor, 0.0), vec3(1.0 / 2.2));
    }

    vec3 color = mix(gColor, hColor, uHuman);
    float alpha = mix(gAlpha, 1.0, uHuman);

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
