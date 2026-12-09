/**
 * How the mouse is captured while playing:
 * - `locked`: pointer lock, the cursor is hidden and every movement turns the camera.
 * - `drag`: fallback when the browser refuses pointer lock (embedded browsers,
 *   some Safari setups, or a re-lock right after Esc); the camera turns while a
 *   mouse button is held.
 */
export type CaptureMode = 'none' | 'locked' | 'drag';

/**
 * Keyboard and mouse state, polled by systems each frame.
 *
 * Keys are identified by `KeyboardEvent.code` (physical position), so WASD
 * works the same on QWERTZ, AZERTY and QWERTY layouts.
 */
export class Input {
  /** Multiplier on mouse movement (the "mouse sensitivity" setting). */
  sensitivity = 1;
  private readonly held = new Set<string>();
  private readonly pressed = new Set<string>();
  private mouseDeltaX = 0;
  private mouseDeltaY = 0;
  private wheelDelta = 0;
  private mode: CaptureMode = 'none';
  /** True between a capture request and the browser's answer. */
  private captureRequested = false;
  private readonly captureListeners = new Set<(active: boolean, mode: CaptureMode) => void>();

  constructor(private readonly target: HTMLElement) {
    window.addEventListener('keydown', this.onKeyDown);
    window.addEventListener('keyup', this.onKeyUp);
    window.addEventListener('blur', this.onBlur);
    document.addEventListener('mousemove', this.onMouseMove);
    document.addEventListener('pointerlockchange', this.onPointerLockChange);
    document.addEventListener('pointerlockerror', this.onPointerLockError);
    target.addEventListener('wheel', this.onWheel, { passive: true });
  }

  /** True while the key is held down. */
  isDown(code: string): boolean {
    return this.held.has(code);
  }

  /** True only in the frame the key went down. */
  wasPressed(code: string): boolean {
    return this.pressed.has(code);
  }

  /** Mouse movement since the last call (only while the pointer is locked). */
  consumeMouseDelta(): { x: number; y: number } {
    const delta = { x: this.mouseDeltaX * this.sensitivity, y: this.mouseDeltaY * this.sensitivity };
    this.mouseDeltaX = 0;
    this.mouseDeltaY = 0;
    return delta;
  }

  /** Wheel movement since the last call; positive = scrolled down. */
  consumeWheel(): number {
    const delta = this.wheelDelta;
    this.wheelDelta = 0;
    return delta;
  }

  get pointerLocked(): boolean {
    return document.pointerLockElement === this.target;
  }

  /** How the mouse is currently captured. */
  get captureMode(): CaptureMode {
    return this.mode;
  }

  /** True while the game has the mouse (locked or in drag-to-look mode). */
  get captured(): boolean {
    return this.mode !== 'none';
  }

  /**
   * Start capturing the mouse. Must be called from a user gesture. Pointer lock
   * is tried first; if the browser refuses it, drag-to-look is used instead so
   * the game always starts.
   */
  capture(): void {
    if (this.mode !== 'none' || this.captureRequested) return;
    const request = (this.target as Partial<Pick<HTMLElement, 'requestPointerLock'>>).requestPointerLock;
    if (typeof request !== 'function') {
      this.setMode('drag');
      return;
    }
    this.captureRequested = true;
    try {
      // Some browsers return a promise that rejects instead of (or as well as)
      // firing `pointerlockerror`; both lead to the fallback.
      const result = request.call(this.target) as unknown;
      if (result instanceof Promise) result.catch(this.onPointerLockError);
    } catch {
      this.onPointerLockError();
    }
  }

  /** Give the mouse back (used by the drag-to-look mode; pointer lock is released by the browser on Esc). */
  release(): void {
    if (this.mode === 'locked') document.exitPointerLock();
    else if (this.mode === 'drag') this.setMode('none');
  }

  onCaptureChanged(listener: (active: boolean, mode: CaptureMode) => void): () => void {
    this.captureListeners.add(listener);
    return () => this.captureListeners.delete(listener);
  }

  /** Must be called once at the end of every frame. */
  endFrame(): void {
    this.pressed.clear();
  }

  dispose(): void {
    window.removeEventListener('keydown', this.onKeyDown);
    window.removeEventListener('keyup', this.onKeyUp);
    window.removeEventListener('blur', this.onBlur);
    document.removeEventListener('mousemove', this.onMouseMove);
    document.removeEventListener('pointerlockchange', this.onPointerLockChange);
    document.removeEventListener('pointerlockerror', this.onPointerLockError);
    this.target.removeEventListener('wheel', this.onWheel);
    this.captureListeners.clear();
  }

  private setMode(mode: CaptureMode): void {
    if (mode === this.mode) return;
    this.mode = mode;
    this.target.classList.toggle('drag-look', mode === 'drag');
    if (mode === 'none') this.onBlur();
    for (const listener of this.captureListeners) listener(mode !== 'none', mode);
  }

  private readonly onKeyDown = (event: KeyboardEvent): void => {
    // With pointer lock the browser releases the mouse on Esc by itself;
    // drag-to-look needs the same way back to the menu.
    if (event.code === 'Escape' && this.mode === 'drag') {
      this.release();
      return;
    }
    if (!event.repeat) this.pressed.add(event.code);
    this.held.add(event.code);
    // Stop the page from scrolling or the browser from acting on game keys.
    if (event.code === 'Space' || event.code.startsWith('Arrow')) event.preventDefault();
  };

  private readonly onKeyUp = (event: KeyboardEvent): void => {
    this.held.delete(event.code);
  };

  /** Releasing keys while the window is unfocused would otherwise leave them stuck. */
  private readonly onBlur = (): void => {
    this.held.clear();
    this.pressed.clear();
  };

  private readonly onMouseMove = (event: MouseEvent): void => {
    const turning = this.mode === 'locked' || (this.mode === 'drag' && event.buttons !== 0);
    if (!turning) return;
    this.mouseDeltaX += event.movementX;
    this.mouseDeltaY += event.movementY;
  };

  private readonly onWheel = (event: WheelEvent): void => {
    this.wheelDelta += event.deltaY;
  };

  private readonly onPointerLockChange = (): void => {
    this.captureRequested = false;
    if (this.pointerLocked) this.setMode('locked');
    else if (this.mode === 'locked') this.setMode('none');
  };

  private readonly onPointerLockError = (): void => {
    if (!this.captureRequested) return;
    this.captureRequested = false;
    if (this.mode === 'none' && !this.pointerLocked) this.setMode('drag');
  };
}
