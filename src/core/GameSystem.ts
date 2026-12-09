/**
 * A unit of game behaviour that the {@link Game} drives every frame.
 *
 * - `fixedUpdate` runs at a constant rate (see CONFIG.loop.fixedStep) and is
 *   where physics and deterministic gameplay belong.
 * - `update` runs once per rendered frame and is where cameras, animation
 *   blending and UI belong.
 */
export interface GameSystem {
  readonly name: string;
  /** Keep calling `update` while the game is paused (UI, menus). */
  readonly runWhilePaused?: boolean;
  fixedUpdate?(dt: number): void;
  /**
   * @param alpha progress (0..1) from the last fixed step towards the next,
   *              for interpolating physics-driven transforms when rendering
   */
  update?(dt: number, alpha: number): void;
  dispose?(): void;
}
