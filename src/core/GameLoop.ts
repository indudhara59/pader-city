export interface LoopCallbacks {
  /** Called zero or more times per frame with a constant step. */
  fixedUpdate(dt: number): void;
  /**
   * Called once per frame.
   * @param dt    real elapsed time of this frame in seconds (clamped)
   * @param alpha how far we are between the last and next fixed step (0..1),
   *              for interpolating physics state when rendering
   */
  update(dt: number, alpha: number): void;
  render(): void;
}

/**
 * Fixed-timestep game loop with an accumulator.
 *
 * Simulation always advances in identical steps, which keeps vehicle and
 * character physics stable regardless of whether the display runs at 30, 60
 * or 144 Hz.
 */
export class GameLoop {
  private rafId = 0;
  private lastTime = 0;
  private accumulator = 0;
  private running = false;

  constructor(
    private readonly fixedStep: number,
    private readonly maxSubSteps: number,
    private readonly callbacks: LoopCallbacks,
  ) {}

  get isRunning(): boolean {
    return this.running;
  }

  start(): void {
    if (this.running) return;
    this.running = true;
    this.lastTime = performance.now();
    this.accumulator = 0;
    this.rafId = requestAnimationFrame(this.tick);
  }

  stop(): void {
    this.running = false;
    cancelAnimationFrame(this.rafId);
  }

  private readonly tick = (now: number): void => {
    if (!this.running) return;

    // Clamp so returning from a background tab does not trigger hundreds of
    // catch-up steps (the "spiral of death").
    const frameTime = Math.min((now - this.lastTime) / 1000, this.fixedStep * this.maxSubSteps);
    this.lastTime = now;
    this.accumulator += frameTime;

    while (this.accumulator >= this.fixedStep) {
      this.callbacks.fixedUpdate(this.fixedStep);
      this.accumulator -= this.fixedStep;
    }

    this.callbacks.update(frameTime, this.accumulator / this.fixedStep);
    this.callbacks.render();

    this.rafId = requestAnimationFrame(this.tick);
  };
}
