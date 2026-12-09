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
  private readonly lockListeners = new Set<(locked: boolean) => void>();

  constructor(private readonly target: HTMLElement) {
    window.addEventListener('keydown', this.onKeyDown);
    window.addEventListener('keyup', this.onKeyUp);
    window.addEventListener('blur', this.onBlur);
    document.addEventListener('mousemove', this.onMouseMove);
    document.addEventListener('pointerlockchange', this.onPointerLockChange);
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

  requestPointerLock(): void {
    if (this.pointerLocked) return;
    // Some browsers return a promise that rejects if the request is made too
    // soon after leaving pointer lock; that is harmless, so swallow it.
    const result = this.target.requestPointerLock() as unknown;
    if (result instanceof Promise) result.catch(() => undefined);
  }

  onPointerLockChanged(listener: (locked: boolean) => void): () => void {
    this.lockListeners.add(listener);
    return () => this.lockListeners.delete(listener);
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
    this.target.removeEventListener('wheel', this.onWheel);
    this.lockListeners.clear();
  }

  private readonly onKeyDown = (event: KeyboardEvent): void => {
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
    if (!this.pointerLocked) return;
    this.mouseDeltaX += event.movementX;
    this.mouseDeltaY += event.movementY;
  };

  private readonly onWheel = (event: WheelEvent): void => {
    this.wheelDelta += event.deltaY;
  };

  private readonly onPointerLockChange = (): void => {
    const locked = this.pointerLocked;
    if (!locked) this.onBlur();
    for (const listener of this.lockListeners) listener(locked);
  };
}
