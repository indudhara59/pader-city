import type { Collider, KinematicCharacterController, RigidBody } from '@dimforge/rapier3d-compat';
import { MathUtils, Vector3, type Scene } from 'three';
import type { GameSystem } from '../core/GameSystem';
import type { Input } from '../core/Input';
import { GROUPS, RAPIER, type PhysicsWorld } from '../physics/PhysicsWorld';
import type { PlayerCharacter } from './PlayerCharacter';
import { PLAYER } from './playerConfig';

const UP = { x: 0, y: 1, z: 0 };

/**
 * Moves the player with Rapier's kinematic character controller: walking,
 * running, sprinting, jumping, slopes, steps and collisions with buildings.
 * Movement is relative to the camera's heading, GTA-style.
 */
export class PlayerController implements GameSystem {
  readonly name = 'player';
  active = true;

  private readonly body: RigidBody;
  private readonly collider: Collider;
  private readonly controller: KinematicCharacterController;
  private readonly centreOffset = PLAYER.capsuleHalfHeight + PLAYER.capsuleRadius;

  private readonly velocity = new Vector3();
  private readonly previous = new Vector3();
  private readonly current = new Vector3();
  private readonly spawnPoint = new Vector3();
  private grounded = false;
  private jumpQueued = false;
  private walkMode = false;
  private sprinting = false;
  private facing = 0;
  private horizontalSpeed = 0;
  private inVehicle = false;

  constructor(
    private readonly physics: PhysicsWorld,
    private readonly input: Input,
    readonly character: PlayerCharacter,
    scene: Scene,
    /** Heading of the follow camera (radians, 0 = looking north / -Z). */
    private readonly cameraYaw: () => number,
    private readonly lowestGround: number,
  ) {
    const world = physics.world;
    this.body = world.createRigidBody(RAPIER.RigidBodyDesc.kinematicPositionBased());
    this.collider = world.createCollider(
      RAPIER.ColliderDesc.capsule(PLAYER.capsuleHalfHeight, PLAYER.capsuleRadius)
        .setCollisionGroups(GROUPS.player)
        .setFriction(0),
      this.body,
    );

    this.controller = world.createCharacterController(0.02);
    this.controller.setUp(UP);
    this.controller.setMaxSlopeClimbAngle(MathUtils.degToRad(PLAYER.maxSlopeDegrees));
    this.controller.setMinSlopeSlideAngle(MathUtils.degToRad(PLAYER.maxSlopeDegrees + 5));
    this.controller.enableAutostep(PLAYER.stepHeight, 0.2, false);
    this.controller.enableSnapToGround(PLAYER.snapToGround);
    this.controller.setApplyImpulsesToDynamicBodies(false);

    scene.add(character.root);
  }

  /** Feet position used for rendering (interpolated). */
  get feet(): Vector3 {
    return this.character.root.position;
  }

  /** Facing direction (radians, 0 = north). */
  get heading(): number {
    return this.facing;
  }

  get speed(): number {
    return this.horizontalSpeed;
  }

  get isSprinting(): boolean {
    return this.sprinting && this.horizontalSpeed > PLAYER.runSpeed;
  }

  get isGrounded(): boolean {
    return this.grounded;
  }

  get isWalking(): boolean {
    return this.walkMode;
  }

  /**
   * Sitting in a car: the player is hidden, has no collision and does not
   * move by itself (the vehicle system carries them along).
   */
  setInVehicle(inside: boolean): void {
    this.inVehicle = inside;
    this.active = !inside;
    this.collider.setEnabled(!inside);
    this.character.root.visible = !inside;
    this.velocity.set(0, 0, 0);
    this.horizontalSpeed = 0;
    this.grounded = true;
  }

  get isInVehicle(): boolean {
    return this.inVehicle;
  }

  /** Place the player with their feet at `feet`, facing `heading` (radians). */
  teleport(feet: Vector3, heading = this.facing): void {
    if (!Number.isFinite(feet.x) || !Number.isFinite(feet.y) || !Number.isFinite(feet.z)) return;
    this.current.set(feet.x, feet.y + this.centreOffset, feet.z);
    this.previous.copy(this.current);
    this.body.setTranslation(this.current, true);
    this.body.setNextKinematicTranslation(this.current);
    this.velocity.set(0, 0, 0);
    this.facing = heading;
    this.syncVisual(1);
  }

  /** Height of the highest solid surface (terrain or roof) at x/z, if any. */
  surfaceHeightAt(x: number, z: number): number | undefined {
    const top = 600;
    // A perfectly vertical ray can slip through a shared triangle edge of the
    // terrain; nudging it a few millimetres avoids that.
    for (const [dx, dz] of [
      [0, 0],
      [0.003, 0.007],
    ] as const) {
      const hit = this.physics.castRay({ x: x + dx, y: top, z: z + dz }, { x: 0, y: -1, z: 0 }, top * 2);
      if (hit) return top - hit.distance;
    }
    return undefined;
  }

  /** If the player ended up inside a building (e.g. spawned there), move them on top of it. */
  settleOnSurface(): void {
    const feetY = this.current.y - this.centreOffset;
    const surface = this.surfaceHeightAt(this.current.x, this.current.z);
    if (surface !== undefined && surface > feetY + 0.5) {
      this.teleport(new Vector3(this.current.x, surface + 0.05, this.current.z));
      this.spawnPoint.copy(this.feet);
    }
  }

  setSpawnPoint(feet: Vector3): void {
    this.spawnPoint.copy(feet);
  }

  fixedUpdate(dt: number): void {
    this.previous.copy(this.current);
    if (this.inVehicle) return;

    // Desired horizontal velocity from input, relative to the camera heading.
    let forward = 0;
    let right = 0;
    if (this.active) {
      forward = axis(this.input, 'KeyW', 'KeyS') || axis(this.input, 'ArrowUp', 'ArrowDown');
      right = axis(this.input, 'KeyD', 'KeyA') || axis(this.input, 'ArrowRight', 'ArrowLeft');
    }
    const yaw = this.cameraYaw();
    const sin = Math.sin(yaw);
    const cos = Math.cos(yaw);
    let wishX = -sin * forward + cos * right;
    let wishZ = -cos * forward - sin * right;
    const wishLength = Math.hypot(wishX, wishZ);
    if (wishLength > 1) {
      wishX /= wishLength;
      wishZ /= wishLength;
    }

    this.sprinting = this.active && (this.input.isDown('ShiftLeft') || this.input.isDown('ShiftRight'));
    const targetSpeed = this.walkMode
      ? PLAYER.walkSpeed
      : this.sprinting
        ? PLAYER.sprintSpeed
        : PLAYER.runSpeed;
    const acceleration = this.grounded ? PLAYER.groundAcceleration : PLAYER.airAcceleration;
    const blend = 1 - Math.exp(-acceleration * dt * 0.35);
    this.velocity.x += (wishX * targetSpeed - this.velocity.x) * blend;
    this.velocity.z += (wishZ * targetSpeed - this.velocity.z) * blend;

    // Vertical: jump or fall.
    if (this.grounded && this.jumpQueued) {
      this.velocity.y = PLAYER.jumpSpeed;
      this.grounded = false;
    } else if (this.grounded) {
      this.velocity.y = -1; // keep contact on downhill slopes
    } else {
      this.velocity.y -= PLAYER.gravity * dt;
    }
    this.jumpQueued = false;

    // Let Rapier resolve collisions with terrain and buildings.
    const desired = { x: this.velocity.x * dt, y: this.velocity.y * dt, z: this.velocity.z * dt };
    this.controller.computeColliderMovement(this.collider, desired, RAPIER.QueryFilterFlags.EXCLUDE_SENSORS);
    const moved = this.controller.computedMovement();
    const wasGrounded = this.grounded;
    this.grounded = this.controller.computedGrounded();

    this.current.set(this.current.x + moved.x, this.current.y + moved.y, this.current.z + moved.z);
    this.body.setNextKinematicTranslation(this.current);

    // Use what actually happened (e.g. stopped by a wall) as the new velocity.
    this.velocity.x = moved.x / dt;
    this.velocity.z = moved.z / dt;
    if (this.grounded && !wasGrounded && this.velocity.y < 0) this.velocity.y = -1;
    if (!this.grounded && moved.y > desired.y + 1e-4 && this.velocity.y > 0) this.velocity.y = 0; // head bump
    this.horizontalSpeed = Math.hypot(this.velocity.x, this.velocity.z);

    // Turn towards the direction of travel.
    if (this.horizontalSpeed > 0.3 && wishLength > 0.1) {
      const target = Math.atan2(-this.velocity.x, -this.velocity.z);
      const delta = MathUtils.euclideanModulo(target - this.facing + Math.PI, Math.PI * 2) - Math.PI;
      this.facing += delta * (1 - Math.exp(-PLAYER.turnRate * dt));
    }

    if (this.current.y < this.lowestGround - PLAYER.fallLimit) this.teleport(this.spawnPoint);
  }

  update(dt: number, alpha: number): void {
    if (this.inVehicle) return;
    if (this.active) {
      if (this.input.wasPressed('Space')) this.jumpQueued = true;
      if (this.input.wasPressed('KeyC')) this.walkMode = !this.walkMode;
    }
    this.syncVisual(alpha);
    this.character.update(dt, { speed: this.horizontalSpeed, grounded: this.grounded });
  }

  dispose(): void {
    this.physics.world.removeCharacterController(this.controller);
    this.physics.world.removeRigidBody(this.body);
    this.character.dispose();
  }

  private syncVisual(alpha: number): void {
    const root = this.character.root;
    root.position.lerpVectors(this.previous, this.current, alpha);
    root.position.y -= this.centreOffset;
    root.rotation.y = this.facing;
  }
}

function axis(input: Input, positive: string, negative: string): number {
  return (input.isDown(positive) ? 1 : 0) - (input.isDown(negative) ? 1 : 0);
}
