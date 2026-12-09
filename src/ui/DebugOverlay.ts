import type { Camera, WebGLRenderer } from 'three';
import type { GameSystem } from '../core/GameSystem';
import type { Input } from '../core/Input';

/** Frame rate and render statistics. Toggle with F3. */
export class DebugOverlay implements GameSystem {
  readonly name = 'debug-overlay';

  private readonly element: HTMLDivElement;
  private frames = 0;
  private windowStart = performance.now();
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

  setVisible(visible: boolean): void {
    this.visible = visible;
    this.element.hidden = !visible;
  }

  update(): void {
    if (this.input.wasPressed('F3')) {
      this.visible = !this.visible;
      this.element.hidden = !this.visible;
    }

    // Measured on the wall clock: the loop clamps dt, which would hide slow frames.
    this.frames++;
    const now = performance.now();
    const elapsed = (now - this.windowStart) / 1000;
    if (elapsed < 0.5 || !this.visible) return;

    const fps = Math.round(this.frames / elapsed);
    const frameMs = ((elapsed / this.frames) * 1000).toFixed(1);
    const { calls, triangles } = this.renderer.info.render;
    const { x, y, z } = this.camera.position;
    const extra = this.getExtra();

    this.element.textContent =
      `${fps} FPS  (${frameMs} ms)\n` +
      `draw calls ${calls}  ·  tris ${(triangles / 1000).toFixed(1)}k\n` +
      `pos ${x.toFixed(0)}, ${y.toFixed(0)}, ${z.toFixed(0)}` +
      (extra ? `\n${extra}` : '');

    this.frames = 0;
    this.windowStart = now;
  }

  dispose(): void {
    this.element.remove();
  }
}
