
uniform float uAmplitude;
uniform float uTime;
varying vec2 vUv;

void main() {
  vUv = uv;
  vec3 pos = position;
  float dist = length(pos.xy);
  float ripple = sin(dist * 10.0 - uTime * 5.0) * uAmplitude * 0.1;
  pos.z += ripple;
  gl_Position = projectionMatrix * modelViewMatrix * vec4(pos, 1.0);
}
