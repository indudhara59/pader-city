import { Quaternion, Vector3, type Scene } from 'three';
import type { PhysicsWorld } from '../physics/PhysicsWorld';
import { CarModel } from './CarModel';
import { CAR } from './vehicleConfig';
import { PARKED, VehiclePhysics, type DriveInput, type WheelPose } from './VehiclePhysics';

const pose: WheelPose = { x: 0, y: 0, z: 0, steering: 0, rotation: 0 };
const FORWARD = new Vector3(0, 0, -1);

/** One car: physics body plus its model, rendered with interpolation between physics steps. */
export class Vehicle {
  readonly physics: VehiclePhysics;
  readonly model: CarModel;
  input: DriveInput = PARKED;

  private readonly previousPosition = new Vector3();
  private readonly currentPosition = new Vector3();
  private readonly previousRotation = new Quaternion();
  private readonly currentRotation = new Quaternion();

  constructor(world: PhysicsWorld, scene: Scene, position: Vector3, heading: number, color: number) {
    this.physics = new VehiclePhysics(world, position, heading);
    this.model = new CarModel(color);
    scene.add(this.model.root);
    this.capture();
    this.capture();
    this.render(1);
  }

  /** Rendered position of the chassis origin. */
  get position(): Vector3 {
    return this.model.root.position;
  }

  get quaternion(): Quaternion {
    return this.model.root.quaternion;
  }

  /** Heading in radians (0 = facing north / -Z), from the rendered orientation. */
  get heading(): number {
    const forward = FORWARD.clone().applyQuaternion(this.model.root.quaternion);
    return Math.atan2(-forward.x, -forward.z);
  }

  get speed(): number {
    return this.physics.forwardSpeed;
  }

  /** True when the car is lying on its side or roof. */
  get isUpsideDown(): boolean {
    const up = new Vector3(0, 1, 0).applyQuaternion(this.currentRotation);
    return up.y < 0.3;
  }

  fixedUpdate(dt: number): void {
    this.capture();
    this.physics.step(dt, this.input);
  }

  render(alpha: number): void {
    const root = this.model.root;
    root.position.lerpVectors(this.previousPosition, this.currentPosition, alpha);
    root.quaternion.slerpQuaternions(this.previousRotation, this.currentRotation, alpha);
    for (let i = 0; i < 4; i++) this.model.setWheel(i, this.physics.wheelPose(i, pose));
  }

  /** Set the car back on its wheels, just above the ground at its current spot. */
  recover(groundY: number): void {
    const position = {
      x: this.currentPosition.x,
      y: groundY + CAR.groundOffset + 0.4,
      z: this.currentPosition.z,
    };
    this.physics.reset(position, this.heading);
    this.capture();
    this.capture();
  }

  dispose(): void {
    this.physics.dispose();
    this.model.dispose();
  }

  private capture(): void {
    this.previousPosition.copy(this.currentPosition);
    this.previousRotation.copy(this.currentRotation);
    const t = this.physics.body.translation();
    const r = this.physics.body.rotation();
    this.currentPosition.set(t.x, t.y, t.z);
    this.currentRotation.set(r.x, r.y, r.z, r.w);
  }
}
