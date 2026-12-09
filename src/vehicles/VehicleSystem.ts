import { Object3D, SpotLight, Vector3, type Scene } from 'three';
import type { GameSystem } from '../core/GameSystem';
import type { Input } from '../core/Input';
import type { PhysicsWorld } from '../physics/PhysicsWorld';
import type { FollowCamera } from '../player/FollowCamera';
import type { PlayerController } from '../player/PlayerController';
import type { Hud } from '../ui/Hud';
import type { ChaseCamera } from './ChaseCamera';
import { Vehicle } from './Vehicle';
import { NO_INPUT, PARKED, type DriveInput } from './VehiclePhysics';
import { CAR, ENTER_DISTANCE } from './vehicleConfig';

/** Fastest speed (m/s) at which the player can get out. */
const MAX_EXIT_SPEED = 6;

/**
 * All cars in the world, plus getting in and out (F), driving input
 * (W/S/A/D, Space handbrake) and putting a flipped car back on its wheels (R).
 */
export class VehicleSystem implements GameSystem {
  readonly name = 'vehicles';
  readonly vehicles: Vehicle[] = [];
  driving: Vehicle | undefined;
  /** False while another mode (e.g. the free camera) owns the controls. */
  enabled = true;
  private sinceEntered = 0;
  /** Headlight beam of the car being driven (one light, so it stays cheap). */
  private readonly beam = new SpotLight(0xfff4e0, 0, 70, 0.55, 0.45, 1.4);
  private readonly beamTarget = new Object3D();

  constructor(
    private readonly physics: PhysicsWorld,
    private readonly scene: Scene,
    private readonly input: Input,
    private readonly player: PlayerController,
    private readonly follow: FollowCamera,
    private readonly chase: ChaseCamera,
    private readonly hud: Hud,
    private readonly groundHeightAt: (x: number, z: number) => number | undefined,
  ) {}

  /** Switch the driven car's headlight beam on at night (0 = day, 1 = night). */
  setNight(night: number): void {
    this.beam.intensity = night > 0.3 ? 60 * night : 0;
  }

  spawn(position: Vector3, heading: number, color: number): Vehicle {
    const vehicle = new Vehicle(this.physics, this.scene, position, heading, color);
    this.vehicles.push(vehicle);
    return vehicle;
  }

  /** Where streaming and colliders should focus: the car being driven, or the player. */
  get focus(): Vector3 {
    return this.driving?.position ?? this.player.feet;
  }

  fixedUpdate(dt: number): void {
    if (this.driving) this.driving.input = this.enabled ? this.readDriveInput() : NO_INPUT;
    for (const vehicle of this.vehicles) vehicle.fixedUpdate(dt);
  }

  update(dt: number, alpha: number): void {
    for (const vehicle of this.vehicles) vehicle.render(alpha);

    if (this.driving) {
      // The (hidden) player rides along so everything that follows the player keeps working.
      this.player.teleport(
        this.driving.position.clone().setY(this.driving.position.y - 0.4),
        this.driving.heading,
      );
      this.hud.setSpeed(Math.abs(this.driving.speed) * 3.6);
      this.sinceEntered += dt;
      this.hud.setHint(
        this.sinceEntered < 6 ? 'F  get out  ·  Space  handbrake  ·  R  reset car' : undefined,
      );
      if (this.enabled && this.input.wasPressed('KeyF')) this.exit();
      if (this.enabled && this.input.wasPressed('KeyR')) this.recover(this.driving);
      return;
    }

    this.hud.setSpeed(undefined);
    const nearest = this.enabled && this.player.active ? this.nearestEnterable() : undefined;
    this.hud.setHint(nearest ? 'F  get in' : undefined);
    if (nearest && this.input.wasPressed('KeyF')) this.enter(nearest);
  }

  dispose(): void {
    for (const vehicle of this.vehicles) vehicle.dispose();
    this.vehicles.length = 0;
  }

  private readDriveInput(): DriveInput {
    const down = (...codes: string[]) => codes.some((code) => this.input.isDown(code));
    return {
      throttle: (down('KeyW', 'ArrowUp') ? 1 : 0) - (down('KeyS', 'ArrowDown') ? 1 : 0),
      steer: (down('KeyD', 'ArrowRight') ? 1 : 0) - (down('KeyA', 'ArrowLeft') ? 1 : 0),
      handbrake: down('Space'),
    };
  }

  private nearestEnterable(): Vehicle | undefined {
    const feet = this.player.feet;
    let best: Vehicle | undefined;
    let bestDistance = Infinity;
    for (const vehicle of this.vehicles) {
      if (vehicle.isUpsideDown) continue;
      // Distance to the car's outline (a 2 × 4.4 m box) rather than its centre.
      const local = feet.clone().sub(vehicle.position).applyQuaternion(vehicle.quaternion.clone().invert());
      const dx = Math.max(Math.abs(local.x) - 0.9, 0);
      const dz = Math.max(Math.abs(local.z) - 2.2, 0);
      const distance = Math.hypot(dx, dz);
      if (distance < ENTER_DISTANCE && Math.abs(local.y) < 2 && distance < bestDistance) {
        best = vehicle;
        bestDistance = distance;
      }
    }
    return best;
  }

  private enter(vehicle: Vehicle): void {
    this.driving = vehicle;
    this.sinceEntered = 0;
    this.beam.position.set(0, 0, -2.1);
    this.beamTarget.position.set(0, -1.2, -14);
    this.beam.target = this.beamTarget;
    vehicle.model.root.add(this.beam, this.beamTarget);
    this.player.setInVehicle(true);
    this.follow.active = false;
    this.chase.follow(vehicle);
  }

  private exit(): void {
    const vehicle = this.driving;
    if (!vehicle || Math.abs(vehicle.speed) > MAX_EXIT_SPEED) return;

    // Step out on the driver's (left) side, or the right if that is blocked.
    const heading = vehicle.heading;
    const left = new Vector3(-Math.cos(heading), 0, Math.sin(heading));
    let exitPoint: Vector3 | undefined;
    for (const side of [1, -1]) {
      const point = vehicle.position.clone().addScaledVector(left, side * 1.6);
      const blocked = this.physics.castRay(
        vehicle.position.clone().setY(vehicle.position.y + 0.3),
        left.clone().multiplyScalar(side),
        1.6,
      );
      if (!blocked) {
        exitPoint = point;
        break;
      }
    }
    exitPoint ??= vehicle.position.clone().add(new Vector3(0, 1.6, 0));
    const surface =
      this.player.surfaceHeightAt(exitPoint.x, exitPoint.z) ?? this.groundHeightAt(exitPoint.x, exitPoint.z);
    exitPoint.y = (surface ?? exitPoint.y) + 0.05;

    vehicle.input = PARKED;
    vehicle.model.root.remove(this.beam, this.beamTarget);
    this.driving = undefined;
    this.chase.target = undefined;
    this.player.setInVehicle(false);
    this.player.teleport(exitPoint, heading);
    this.follow.active = true;
    this.follow.snap(heading);
  }

  private recover(vehicle: Vehicle): void {
    const ground =
      this.groundHeightAt(vehicle.position.x, vehicle.position.z) ?? vehicle.position.y - CAR.groundOffset;
    vehicle.recover(ground);
  }
}
