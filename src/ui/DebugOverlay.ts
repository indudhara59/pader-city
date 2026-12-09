import type { Camera, WebGLRenderer } from 'three';
import type { GameSystem } from '../core/GameSystem';
import type { Input } from '../core/Input';

/** Frame rate and render statistics. Toggle with F3. */
export class DebugOverlay implements GameSystem {
  readonly name = 'debug-overlay';

  private readonly element: HTMLDivElement;
  private frames = 0;
  private elapsed = 0;
  private visible = true;

  constructor(
    parent: HTMLElement,
    private readonly renderer: WebGLRenderer,
    private readonly camera: Camera,
    private readonly input: Input,
    private readonly getExtra: () => string = () => '',
  ) {
    this.element = document.createElement('div');
    this.element.className = 'debug-overlay';
    this.element.setAttribute('aria-live', 'off');
    parent.appendChild(this.element);
  }

  update(dt: number): void {
    if (this.input.wasPressed('F3')) {
      this.visible = !this.visible;
      this.element.hidden = !this.visible;
    }

    this.frames++;
    this.elapsed += dt;
    if (this.elapsed < 0.5 || !this.visible) return;

    const fps = Math.round(this.frames / this.elapsed);
    const frameMs = ((this.elapsed / this.frames) * 1000).toFixed(1);
    const { calls, triangles } = this.renderer.info.render;
    const { x, y, z } = this.camera.position;
    const extra = this.getExtra();

    this.element.textContent =
      `${fps} FPS  (${frameMs} ms)\n` +
      `draw calls ${calls}  ·  tris ${(triangles / 1000).toFixed(1)}k\n` +
      `pos ${x.toFixed(0)}, ${y.toFixed(0)}, ${z.toFixed(0)}` +
      (extra ? `\n${extra}` : '');

    this.frames = 0;
    this.elapsed = 0;
  }

  dispose(): void {
    this.element.remove();
  }
}
