import { Euler, MathUtils, Vector3, type PerspectiveCamera } from 'three';
import type { GameSystem } from '../core/GameSystem';
import type { Input } from '../core/Input';
import type { PhysicsWorld } from '../physics/PhysicsWorld';
import type { Vehicle } from './Vehicle';
import { CHASE_CAMERA } from './vehicleConfig';

/**
 * Camera behind the driven car. It swings round to follow the car's heading
 * (or its direction of travel when reversing slowly), lets the player look
 * around with the mouse and recentres after a moment, and avoids walls.
 */
export class ChaseCamera implements GameSystem {
  readonly name = 'chase-camera';
  target: Vehicle | undefined;

  private yaw = 0;
  private pitch = MathUtils.degToRad(-8);
  private lookOffset = 0;
  private distance: number = CHASE_CAMERA.distance;
  private currentDistance: number = CHASE_CAMERA.distance;
  private sinceMouse = Infinity;
  private readonly pivot = new Vector3();
  private readonly back = new Vector3();
  private readonly euler = new Euler(0, 0, 0, 'YXZ');

  constructor(
    private readonly camera: PerspectiveCamera,
    private readonly input: Input,
    private readonly physics: PhysicsWorld,
    private readonly groundHeightAt: (x: number, z: number) => number | undefined,
  ) {}

  /** Start following a car from directly behind it. */
  follow(vehicle: Vehicle): void {
    this.target = vehicle;
    this.yaw = vehicle.heading;
    this.lookOffset = 0;
    this.currentDistance = this.distance;
  }

  /** Heading the camera is looking along (radians, 0 = north). */
  get heading(): number {
    return this.yaw + this.lookOffset;
  }

  update(dt: number): void {
    const vehicle = this.target;
    if (!vehicle) return;
    const cfg = CHASE_CAMERA;

    const mouse = this.input.consumeMouseDelta();
    if (mouse.x !== 0 || mouse.y !== 0) this.sinceMouse = 0;
    else this.sinceMouse += dt;
    this.lookOffset -= mouse.x * cfg.lookSensitivity;
    this.pitch = MathUtils.clamp(this.pitch - mouse.y * cfg.lookSensitivity, -0.9, 0.35);

    const wheel = this.input.consumeWheel();
    if (wheel !== 0) {
      this.distance = MathUtils.clamp(
        this.distance * Math.pow(1.1, wheel / 100),
        cfg.minDistance,
        cfg.maxDistance,
      );
    }

    // Swing behind the car; when reversing look the way the car is moving.
    const reversing = vehicle.speed < -2;
    const targetYaw = vehicle.heading + (reversing ? Math.PI : 0);
    const delta = MathUtils.euclideanModulo(targetYaw - this.yaw + Math.PI, Math.PI * 2) - Math.PI;
    const rate = cfg.followRate * MathUtils.clamp(Math.abs(vehicle.speed) / 6, 0.25, 1);
    this.yaw += delta * (1 - Math.exp(-rate * dt));
    if (this.sinceMouse > cfg.recentreDelay) {
      this.lookOffset *= Math.exp(-2.5 * dt);
      this.pitch += (MathUtils.degToRad(-8) - this.pitch) * (1 - Math.exp(-1.5 * dt));
    }

    const heading = this.heading;
    this.pivot.copy(vehicle.position);
    this.pivot.y += cfg.lookHeight;

    const cosPitch = Math.cos(this.pitch);
    this.back
      .set(Math.sin(heading) * cosPitch, -Math.sin(this.pitch), Math.cos(heading) * cosPitch)
      .normalize();

    const raise = cfg.height - cfg.lookHeight;
    const origin = this.pivot.clone();
    origin.y += raise * 0.5;
    let allowed = this.distance;
    const hit = this.physics.castRay(origin, this.back, this.distance + cfg.wallMargin);
    if (hit) allowed = Math.max(1.5, hit.distance - cfg.wallMargin);
    if (allowed < this.currentDistance) this.currentDistance = allowed;
    else this.currentDistance += (allowed - this.currentDistance) * (1 - Math.exp(-3 * dt));

    const position = origin.addScaledVector(this.back, this.currentDistance);
    position.y += raise * 0.5;
    const ground = this.groundHeightAt(position.x, position.z);
    if (ground !== undefined) position.y = Math.max(position.y, ground + 0.5);
    this.camera.position.copy(position);
    this.euler.set(this.pitch - 0.08, heading, 0, 'YXZ');
    this.camera.quaternion.setFromEuler(this.euler);

    const fovTarget = MathUtils.lerp(
      cfg.fovBase,
      cfg.fovFast,
      MathUtils.clamp(Math.abs(vehicle.speed) / cfg.fovSpeed, 0, 1),
    );
    if (Math.abs(this.camera.fov - fovTarget) > 0.05) {
      this.camera.fov += (fovTarget - this.camera.fov) * (1 - Math.exp(-3 * dt));
      this.camera.updateProjectionMatrix();
    }
  }
}
