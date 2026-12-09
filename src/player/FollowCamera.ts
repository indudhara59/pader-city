import { Euler, MathUtils, Vector3, type PerspectiveCamera } from 'three';
import type { GameSystem } from '../core/GameSystem';
import type { Input } from '../core/Input';
import { GROUPS, type PhysicsWorld } from '../physics/PhysicsWorld';
import { FOLLOW_CAMERA } from './playerConfig';

export interface FollowTarget {
  /** Feet position (rendered, interpolated). */
  readonly feet: Vector3;
  readonly isSprinting: boolean;
}

/**
 * Third-person over-the-shoulder camera. The mouse orbits around the player,
 * the wheel zooms, and a ray cast pulls the camera in front of walls so the
 * view is never blocked by a building.
 */
export class FollowCamera implements GameSystem {
  readonly name = 'follow-camera';
  active = true;

  /** Heading in radians; 0 looks north (-Z). */
  yaw = 0;
  /** Radians; positive looks up. */
  pitch = MathUtils.degToRad(-12);

  private distance: number = FOLLOW_CAMERA.distance;
  private currentDistance: number = FOLLOW_CAMERA.distance;
  private readonly pivot = new Vector3();
  private readonly smoothedPivot = new Vector3();
  private readonly forward = new Vector3();
  private readonly right = new Vector3();
  private readonly desired = new Vector3();
  private readonly euler = new Euler(0, 0, 0, 'YXZ');
  private initialised = false;

  constructor(
    private readonly camera: PerspectiveCamera,
    private readonly input: Input,
    private readonly physics: PhysicsWorld,
    private readonly target: FollowTarget,
    private readonly groundHeightAt: (x: number, z: number) => number | undefined,
  ) {}

  /** Snap behind the target without smoothing (after spawning or teleporting). */
  snap(heading = this.yaw): void {
    this.yaw = heading;
    this.initialised = false;
  }

  update(dt: number): void {
    if (!this.active) return;
    const cfg = FOLLOW_CAMERA;

    const mouse = this.input.consumeMouseDelta();
    this.yaw -= mouse.x * cfg.lookSensitivity;
    this.pitch -= mouse.y * cfg.lookSensitivity;
    this.pitch = MathUtils.clamp(
      this.pitch,
      MathUtils.degToRad(cfg.minPitch),
      MathUtils.degToRad(cfg.maxPitch),
    );

    const wheel = this.input.consumeWheel();
    if (wheel !== 0) {
      this.distance = MathUtils.clamp(
        this.distance * Math.pow(1.1, wheel / 100),
        cfg.minDistance,
        cfg.maxDistance,
      );
    }

    // Pivot above the player's shoulders, followed smoothly to hide physics jitter.
    this.pivot.copy(this.target.feet);
    this.pivot.y += cfg.pivotHeight;
    if (!this.initialised) {
      this.smoothedPivot.copy(this.pivot);
      this.currentDistance = this.distance;
      this.initialised = true;
    } else {
      const follow = 1 - Math.exp(-cfg.followRate * dt);
      this.smoothedPivot.x += (this.pivot.x - this.smoothedPivot.x) * follow;
      this.smoothedPivot.z += (this.pivot.z - this.smoothedPivot.z) * follow;
      // Vertical follows more slowly so steps and jumps feel softer.
      this.smoothedPivot.y +=
        (this.pivot.y - this.smoothedPivot.y) * (1 - Math.exp(-cfg.followRate * 0.6 * dt));
    }

    const cosPitch = Math.cos(this.pitch);
    this.forward.set(-Math.sin(this.yaw) * cosPitch, Math.sin(this.pitch), -Math.cos(this.yaw) * cosPitch);
    this.right.set(Math.cos(this.yaw), 0, -Math.sin(this.yaw));

    // Shoulder offset, then pull back along the view direction.
    const origin = this.smoothedPivot.clone().addScaledVector(this.right, cfg.shoulderOffset);
    const back = this.forward.clone().negate();
    let allowed = this.distance;
    const hit = this.physics.castRay(origin, back, this.distance + cfg.wallMargin, GROUPS.followRay);
    if (hit) allowed = Math.max(0.3, hit.distance - cfg.wallMargin);

    // Pull in immediately when blocked; ease back out when clear.
    if (allowed < this.currentDistance) this.currentDistance = allowed;
    else this.currentDistance += (allowed - this.currentDistance) * (1 - Math.exp(-4 * dt));

    this.desired.copy(origin).addScaledVector(back, this.currentDistance);
    const ground = this.groundHeightAt(this.desired.x, this.desired.z);
    if (ground !== undefined) this.desired.y = Math.max(this.desired.y, ground + 0.3);

    this.camera.position.copy(this.desired);
    this.euler.set(this.pitch, this.yaw, 0, 'YXZ');
    this.camera.quaternion.setFromEuler(this.euler);

    const fov = this.target.isSprinting ? cfg.fovSprint : cfg.fovWalk;
    if (Math.abs(this.camera.fov - fov) > 0.05) {
      this.camera.fov += (fov - this.camera.fov) * (1 - Math.exp(-5 * dt));
      this.camera.updateProjectionMatrix();
    }
  }
}
