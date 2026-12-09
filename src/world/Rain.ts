import {
  BufferGeometry,
  Float32BufferAttribute,
  LineSegments,
  ShaderMaterial,
  Vector3,
  type Camera,
  type Scene,
} from 'three';
import type { GameSystem } from '../core/GameSystem';
import { createRandom } from '../core/random';

const DROPS = 7000;
/** Size (m) of the box of rain around the camera. */
const BOX = new Vector3(60, 30, 60);
const FALL_SPEED = 11;
const STREAK = 0.55;

/**
 * Rain as GPU-animated streaks. Drops are fixed in world space and wrap
 * around the camera inside a box, so walking or driving through the rain
 * looks right and nothing is updated on the CPU per drop.
 */
export class Rain implements GameSystem {
  readonly name = 'rain';
  private readonly lines: LineSegments<BufferGeometry, ShaderMaterial>;
  private time = 0;

  constructor(
    private readonly scene: Scene,
    private readonly camera: Camera,
    /** Rain intensity 0–1, read every frame. */
    private readonly intensity: () => number,
    /** Light level 0–1 (dimmer drops at night). */
    private readonly light: () => number,
  ) {
    const random = createRandom(99);
    const seeds: number[] = [];
    const ends: number[] = [];
    for (let k = 0; k < DROPS; k++) {
      const x = random();
      const y = random();
      const z = random();
      const show = random(); // drops beyond the current intensity are hidden
      seeds.push(x, y, z, show, x, y, z, show);
      ends.push(0, 1);
    }
    const geometry = new BufferGeometry();
    geometry.setAttribute('seed', new Float32BufferAttribute(seeds, 4));
    geometry.setAttribute('streakEnd', new Float32BufferAttribute(ends, 1));
    // three.js requires a position attribute; the shader computes positions itself.
    geometry.setAttribute('position', new Float32BufferAttribute(new Float32Array(DROPS * 2 * 3), 3));

    const material = new ShaderMaterial({
      transparent: true,
      depthWrite: false,
      uniforms: {
        uTime: { value: 0 },
        uCamera: { value: new Vector3() },
        uBox: { value: BOX.clone() },
        uIntensity: { value: 0 },
        uLight: { value: 1 },
        uWind: { value: new Vector3(0.8, 0, 0.3) },
      },
      vertexShader: /* glsl */ `
        attribute vec4 seed;
        attribute float streakEnd;
        uniform float uTime;
        uniform vec3 uCamera;
        uniform vec3 uBox;
        uniform float uIntensity;
        uniform vec3 uWind;
        varying float vAlpha;
        void main() {
          vec3 base = seed.xyz * uBox;
          base.y -= uTime * ${FALL_SPEED.toFixed(1)};
          base.xz += uWind.xz * uTime;
          // Wrap into a box centred on the camera, so drops stay put in the world.
          vec3 world = uCamera + mod(base - uCamera, uBox) - uBox * 0.5;
          vec3 fall = normalize(vec3(uWind.x, -${FALL_SPEED.toFixed(1)}, uWind.z));
          world -= fall * streakEnd * ${STREAK.toFixed(2)};
          vAlpha = step(seed.w, uIntensity) * (1.0 - streakEnd * 0.7);
          gl_Position = projectionMatrix * viewMatrix * vec4(world, 1.0);
        }`,
      fragmentShader: /* glsl */ `
        uniform float uLight;
        varying float vAlpha;
        void main() {
          if (vAlpha < 0.01) discard;
          gl_FragColor = vec4(vec3(0.72, 0.76, 0.82) * (0.25 + 0.75 * uLight), vAlpha * 0.38);
        }`,
    });

    this.lines = new LineSegments(geometry, material);
    this.lines.frustumCulled = false;
    this.lines.renderOrder = 10;
    this.lines.visible = false;
    scene.add(this.lines);
  }

  update(dt: number): void {
    const intensity = this.intensity();
    this.lines.visible = intensity > 0.02;
    if (!this.lines.visible) return;
    this.time += dt;
    const uniforms = this.lines.material.uniforms;
    (uniforms['uTime'] as { value: number }).value = this.time;
    (uniforms['uCamera'] as { value: Vector3 }).value.copy(this.camera.position);
    (uniforms['uIntensity'] as { value: number }).value = intensity;
    (uniforms['uLight'] as { value: number }).value = this.light();
  }

  dispose(): void {
    this.scene.remove(this.lines);
    this.lines.geometry.dispose();
    this.lines.material.dispose();
  }
}
