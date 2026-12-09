import { Vector2, type Camera, type Scene, type WebGLRenderer } from 'three';
import { EffectComposer } from 'three/addons/postprocessing/EffectComposer.js';
import { OutputPass } from 'three/addons/postprocessing/OutputPass.js';
import { RenderPass } from 'three/addons/postprocessing/RenderPass.js';
import { UnrealBloomPass } from 'three/addons/postprocessing/UnrealBloomPass.js';

export type Quality = 'high' | 'low';

export const RESOLUTION = {
  /** Lowest share of the screen's pixel ratio dynamic resolution may drop to. */
  minScale: 0.55,
  /** Frame time (ms) above which resolution is lowered, and below which it may rise again. */
  slowFrame: 28,
  fastFrame: 17,
  /** Seconds of frames averaged before each adjustment. */
  window: 1.5,
} as const;

/**
 * How frames are drawn: quality level (shadows, maximum sharpness), dynamic
 * resolution that lowers the render resolution on slow machines to keep the
 * frame rate up, and an optional night-time glow (bloom) around lamps,
 * windows and headlights.
 */
export class RenderPipeline {
  private quality: Quality = 'high';
  private glow = true;
  private night = 0;
  private maxRatio = 1;
  private ratio = 1;
  private composer: EffectComposer | undefined;
  private bloom: UnrealBloomPass | undefined;
  private frameTimes = 0;
  private frames = 0;
  private lastFrame = performance.now();
  /** Disabled in automated tests through `?fixed-resolution`. */
  private readonly dynamic = !new URLSearchParams(window.location.search).has('fixed-resolution');

  constructor(
    private readonly renderer: WebGLRenderer,
    private readonly scene: Scene,
    private readonly camera: Camera,
  ) {
    this.setQuality('high', true);
  }

  /** Current share of the device pixel ratio being rendered (for the stats overlay). */
  get resolutionScale(): number {
    return this.ratio / Math.max(this.maxRatio, 0.01);
  }

  get glowActive(): boolean {
    return this.glow && this.quality === 'high' && this.night > 0.25;
  }

  setQuality(quality: Quality, glow: boolean): void {
    this.quality = quality;
    this.glow = glow;
    this.maxRatio =
      quality === 'high' ? Math.min(window.devicePixelRatio, 2) : Math.min(window.devicePixelRatio, 1);
    this.ratio = this.maxRatio;
    this.renderer.shadowMap.enabled = quality === 'high';
    this.resize();
  }

  /** 0 by day, 1 at night: glow is only drawn when it is dark enough to matter. */
  setNight(night: number): void {
    this.night = night;
  }

  resize(): void {
    this.renderer.setPixelRatio(this.ratio);
    this.renderer.setSize(window.innerWidth, window.innerHeight, false);
    if (this.composer) {
      this.composer.setPixelRatio(this.ratio);
      this.composer.setSize(window.innerWidth, window.innerHeight);
    }
  }

  render(): void {
    // Post-processing renders several passes; count the whole frame in the stats.
    this.renderer.info.autoReset = false;
    this.renderer.info.reset();
    this.adaptResolution();
    if (this.glowActive) {
      const composer = this.getComposer();
      if (this.bloom) this.bloom.strength = 0.55 * Math.min((this.night - 0.25) / 0.4, 1);
      composer.render();
    } else {
      this.renderer.render(this.scene, this.camera);
    }
  }

  dispose(): void {
    this.composer?.dispose();
    this.bloom?.dispose();
  }

  private getComposer(): EffectComposer {
    if (!this.composer) {
      const size = new Vector2(window.innerWidth, window.innerHeight);
      this.composer = new EffectComposer(this.renderer);
      this.composer.addPass(new RenderPass(this.scene, this.camera));
      // Only very bright, emissive things glow: lamps, lit windows, car lights.
      this.bloom = new UnrealBloomPass(size.multiplyScalar(0.5), 0.55, 0.45, 0.9);
      this.composer.addPass(this.bloom);
      this.composer.addPass(new OutputPass());
      this.composer.setPixelRatio(this.ratio);
      this.composer.setSize(window.innerWidth, window.innerHeight);
    }
    return this.composer;
  }

  /** Lower the resolution while frames are slow, raise it again when there is headroom. */
  private adaptResolution(): void {
    const now = performance.now();
    const frameMs = now - this.lastFrame;
    this.lastFrame = now;
    if (!this.dynamic || frameMs > 250) return; // ignore stalls (tab switches, loading)
    this.frameTimes += frameMs;
    this.frames++;
    if (this.frameTimes < RESOLUTION.window * 1000) return;
    const average = this.frameTimes / this.frames;
    this.frameTimes = 0;
    this.frames = 0;

    const min = this.maxRatio * RESOLUTION.minScale;
    let next = this.ratio;
    if (average > RESOLUTION.slowFrame) next = Math.max(min, this.ratio - 0.1 * this.maxRatio);
    else if (average < RESOLUTION.fastFrame)
      next = Math.min(this.maxRatio, this.ratio + 0.05 * this.maxRatio);
    if (Math.abs(next - this.ratio) > 1e-3) {
      this.ratio = next;
      this.resize();
    }
  }
}
