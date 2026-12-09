
uniform float uTime;
uniform float uThinking;
uniform vec3 uColor;
varying vec2 vUv;
varying vec3 vPosition;

void main() {
  float lines = sin(vUv.x * 20.0 + vUv.y * 10.0 + uTime) * 0.5 + 0.5;
  float lines2 = sin(vUv.y * 20.0 - vUv.x * 10.0 + uTime * 0.8) * 0.5 + 0.5;
  float neuralNet = smoothstep(0.4, 0.5, lines * lines2);
  float pulse = (0.2 + 0.8 * sin(uTime * 3.0)) * uThinking;
  vec3 finalColor = uColor * neuralNet * (1.0 + pulse * 2.0);
  gl_FragColor = vec4(finalColor, neuralNet * 0.8);
}
