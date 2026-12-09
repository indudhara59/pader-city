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
  fixedUpdate?(dt: number): void;
  update?(dt: number): void;
  dispose?(): void;
}
