import { PerspectiveCamera, Scene, type WebGLRenderer } from 'three';
import { CONFIG } from '../config';
import { AssetLoader } from './AssetLoader';
import { createRenderer } from './createRenderer';
import { GameLoop } from './GameLoop';
import type { GameSystem } from './GameSystem';
import { Input } from './Input';
import { RenderPipeline, type Quality } from './RenderPipeline';

/**
 * Owns the renderer, scene, main camera and the list of systems, and drives
 * them through the fixed-timestep loop.
 */
export class Game {
  readonly renderer: WebGLRenderer;
  readonly scene = new Scene();
  readonly camera: PerspectiveCamera;
  readonly input: Input;
  readonly assets = new AssetLoader();

  /** While paused (menu open) the world stands still but keeps rendering. */
  paused = false;

  readonly pipeline: RenderPipeline;

  private readonly systems: GameSystem[] = [];
  private readonly loop: GameLoop;

  constructor(readonly canvas: HTMLCanvasElement) {
    this.renderer = createRenderer(canvas);

    this.camera = new PerspectiveCamera(
      CONFIG.camera.fov,
      window.innerWidth / window.innerHeight,
      CONFIG.camera.near,
      CONFIG.camera.far,
    );

    this.input = new Input(canvas);
    this.pipeline = new RenderPipeline(this.renderer, this.scene, this.camera);

    this.loop = new GameLoop(CONFIG.loop.fixedStep, CONFIG.loop.maxSubSteps, {
      fixedUpdate: (dt) => {
        if (this.paused) return;
        for (const system of this.systems) system.fixedUpdate?.(dt);
      },
      update: (dt, alpha) => {
        for (const system of this.systems) {
          if (!this.paused || system.runWhilePaused) system.update?.(dt, alpha);
        }
        this.input.endFrame();
      },
      render: () => {
        this.pipeline.render();
      },
    });

    window.addEventListener('resize', this.onResize);
  }

  /**
   * Register a system. Systems run in registration order; pass `before` to
   * insert ahead of an existing system (e.g. so movement runs before physics).
   */
  addSystem<T extends GameSystem>(system: T, options: { before?: string } = {}): T {
    const index = options.before ? this.systems.findIndex((s) => s.name === options.before) : -1;
    if (index >= 0) this.systems.splice(index, 0, system);
    else this.systems.push(system);
    return system;
  }

  setQuality(quality: Quality, glow: boolean): void {
    this.pipeline.setQuality(quality, glow);
  }

  /** 0 by day, 1 at night (for night-only effects such as glow). */
  setNight(night: number): void {
    this.pipeline.setNight(night);
  }

  start(): void {
    this.loop.start();
  }

  stop(): void {
    this.loop.stop();
  }

  dispose(): void {
    this.stop();
    window.removeEventListener('resize', this.onResize);
    for (const system of [...this.systems].reverse()) system.dispose?.();
    this.systems.length = 0;
    this.input.dispose();
    this.assets.dispose();
    this.pipeline.dispose();
    this.renderer.dispose();
  }

  private readonly onResize = (): void => {
    const width = window.innerWidth;
    const height = window.innerHeight;
    this.camera.aspect = width / height;
    this.camera.updateProjectionMatrix();
    this.pipeline.resize();
  };
}
