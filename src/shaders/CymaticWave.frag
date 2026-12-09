
uniform vec3 uColor;
varying vec2 vUv;

void main() {
  float gradient = vUv.y * 0.5 + 0.5;
  vec3 color = mix(uColor, vec3(1.0), gradient * 0.3);
  gl_FragColor = vec4(color, 1.0);
}
