import { Euler, MathUtils, Vector3, type PerspectiveCamera } from 'three';
import { CONFIG } from '../config';
import type { GameSystem } from '../core/GameSystem';
import type { Input } from '../core/Input';

/**
 * Developer camera for inspecting the world.
 *
 * Controls: mouse to look (after clicking the canvas), WASD to move,
 * Space / E up, C / Q down, Shift to boost, mouse wheel to change speed.
 */
export class FreeFlyCamera implements GameSystem {
  readonly name = 'free-fly-camera';
  enabled = true;

  private yaw: number;
  private pitch: number;
  private speed: number = CONFIG.freeFly.baseSpeed;
  private readonly velocity = new Vector3();
  private readonly wish = new Vector3();
  private readonly euler = new Euler(0, 0, 0, 'YXZ');

  constructor(
    private readonly camera: PerspectiveCamera,
    private readonly input: Input,
    /** Ground height at a world x/z, or undefined where unknown. */
    private readonly groundHeightAt: (x: number, z: number) => number | undefined = () => 0,
  ) {
    this.euler.setFromQuaternion(camera.quaternion, 'YXZ');
    this.yaw = this.euler.y;
    this.pitch = this.euler.x;
  }

  /** Adopt the camera's current orientation after it was moved from outside. */
  syncFromCamera(): void {
    this.euler.setFromQuaternion(this.camera.quaternion, 'YXZ');
    this.yaw = this.euler.y;
    this.pitch = this.euler.x;
    this.velocity.set(0, 0, 0);
  }

  /** Current movement speed in m/s, shown in the debug overlay. */
  get currentSpeed(): number {
    return this.speed;
  }

  update(dt: number): void {
    if (!this.enabled) return;
    const cfg = CONFIG.freeFly;

    const mouse = this.input.consumeMouseDelta();
    this.yaw -= mouse.x * cfg.lookSensitivity;
    this.pitch -= mouse.y * cfg.lookSensitivity;
    this.pitch = MathUtils.clamp(this.pitch, -Math.PI / 2 + 0.01, Math.PI / 2 - 0.01);
    this.euler.set(this.pitch, this.yaw, 0, 'YXZ');
    this.camera.quaternion.setFromEuler(this.euler);

    const wheel = this.input.consumeWheel();
    if (wheel !== 0) {
      this.speed = MathUtils.clamp(this.speed * Math.pow(1.1, -wheel / 100), cfg.minSpeed, cfg.maxSpeed);
    }

    const forward = axis(this.input, 'KeyW', 'KeyS');
    const right = axis(this.input, 'KeyD', 'KeyA');
    const up = axis(this.input, 'Space', 'KeyC') || axis(this.input, 'KeyE', 'KeyQ');

    // Move relative to where the camera looks, with world-space vertical.
    this.wish.set(right, 0, -forward).applyQuaternion(this.camera.quaternion);
    this.wish.y += up;
    if (this.wish.lengthSq() > 1) this.wish.normalize();

    const boost = this.input.isDown('ShiftLeft') || this.input.isDown('ShiftRight');
    this.wish.multiplyScalar(this.speed * (boost ? cfg.boostMultiplier : 1));

    // Frame-rate independent exponential smoothing towards the target velocity.
    const blend = 1 - Math.exp(-cfg.damping * dt);
    this.velocity.lerp(this.wish, blend);
    this.camera.position.addScaledVector(this.velocity, dt);

    // Never go below the ground.
    const position = this.camera.position;
    const ground = this.groundHeightAt(position.x, position.z);
    if (ground !== undefined && position.y < ground + cfg.minHeightAboveGround) {
      position.y = ground + cfg.minHeightAboveGround;
      this.velocity.y = Math.max(0, this.velocity.y);
    }
  }
}

function axis(input: Input, positive: string, negative: string): number {
  return (input.isDown(positive) ? 1 : 0) - (input.isDown(negative) ? 1 : 0);
}
