import { ShaderPass } from 'three/addons/postprocessing/ShaderPass.js';

/**
 * Final colour grading on the display image: a little more contrast and
 * saturation, cool shadows and warm highlights, and a soft vignette.
 */
export function createGradePass(): ShaderPass {
  return new ShaderPass({
    name: 'GradeShader',
    uniforms: {
      tDiffuse: { value: null },
      uContrast: { value: 1.1 },
      uSaturation: { value: 1.14 },
      uSplit: { value: 0.035 },
      uVignette: { value: 0.45 },
    },
    vertexShader: /* glsl */ `
      varying vec2 vUv;
      void main() {
        vUv = uv;
        gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
      }`,
    fragmentShader: /* glsl */ `
      uniform sampler2D tDiffuse;
      uniform float uContrast;
      uniform float uSaturation;
      uniform float uSplit;
      uniform float uVignette;
      varying vec2 vUv;
      void main() {
        vec4 source = texture2D(tDiffuse, vUv);
        vec3 colour = source.rgb;
        float luma = dot(colour, vec3(0.2126, 0.7152, 0.0722));
        colour = mix(vec3(luma), colour, uSaturation);
        colour = (colour - 0.5) * uContrast + 0.5;
        // Teal shadows, warm highlights.
        colour += uSplit * (vec3(-0.35, 0.05, 0.4) * (1.0 - luma) + vec3(0.45, 0.18, -0.3) * luma);
        vec2 offset = vUv - 0.5;
        colour *= 1.0 - dot(offset, offset) * uVignette;
        gl_FragColor = vec4(clamp(colour, 0.0, 1.0), source.a);
      }`,
  });
}
