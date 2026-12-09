import type { DynamicRayCastVehicleController, RigidBody } from '@dimforge/rapier3d-compat';
import { GROUPS, RAPIER, type PhysicsWorld } from '../physics/PhysicsWorld';
import { CAR } from './vehicleConfig';

export interface DriveInput {
  /** -1 (brake / reverse) … 1 (accelerate). */
  throttle: number;
  /** -1 (left) … 1 (right). */
  steer: number;
  handbrake: boolean;
}

export const NO_INPUT: DriveInput = { throttle: 0, steer: 0, handbrake: false };
/** Input for a parked car: handbrake pulled, so it does not roll down slopes. */
export const PARKED: DriveInput = { throttle: 0, steer: 0, handbrake: true };

/** Wheel order: front-left, front-right, rear-left, rear-right. */
const WHEELS = [
  { x: -CAR.wheelX, z: CAR.frontZ, front: true },
  { x: CAR.wheelX, z: CAR.frontZ, front: true },
  { x: -CAR.wheelX, z: CAR.rearZ, front: false },
  { x: CAR.wheelX, z: CAR.rearZ, front: false },
] as const;

export interface WheelPose {
  /** Wheel centre in chassis space. */
  x: number;
  y: number;
  z: number;
  steering: number;
  rotation: number;
}

/**
 * Rear-wheel-drive car on Rapier's ray-cast vehicle controller: a dynamic
 * chassis with four suspended wheels, engine, brakes, speed-sensitive
 * steering and a handbrake that lets the rear step out.
 */
export class VehiclePhysics {
  readonly body: RigidBody;
  private readonly controller: DynamicRayCastVehicleController;
  private steering = 0;

  constructor(
    private readonly physics: PhysicsWorld,
    position: { x: number; y: number; z: number },
    heading: number,
  ) {
    const world = physics.world;
    const half = heading / 2;
    this.body = world.createRigidBody(
      RAPIER.RigidBodyDesc.dynamic()
        .setTranslation(position.x, position.y, position.z)
        .setRotation({ x: 0, y: Math.sin(half), z: 0, w: Math.cos(half) })
        .setLinearDamping(CAR.linearDamping)
        .setAngularDamping(CAR.angularDamping)
        .setCanSleep(true),
    );

    const [bx, by, bz, bcy, bcz] = CAR.body;
    const m = CAR.mass;
    world.createCollider(
      RAPIER.ColliderDesc.cuboid(bx, by, bz)
        .setTranslation(0, bcy, bcz)
        .setMassProperties(
          m,
          { x: 0, y: CAR.centreOfMassY - bcy, z: 0 },
          {
            x: (m / 12) * ((2 * by) ** 2 + (2 * bz) ** 2),
            y: (m / 12) * ((2 * bx) ** 2 + (2 * bz) ** 2),
            z: (m / 12) * ((2 * bx) ** 2 + (2 * by) ** 2),
          },
          { x: 0, y: 0, z: 0, w: 1 },
        )
        .setFriction(0.5)
        .setCollisionGroups(GROUPS.vehicle),
      this.body,
    );
    const [cx, cy, cz, ccy, ccz] = CAR.cabin;
    world.createCollider(
      RAPIER.ColliderDesc.cuboid(cx, cy, cz)
        .setTranslation(0, ccy, ccz)
        .setDensity(0)
        .setFriction(0.5)
        .setCollisionGroups(GROUPS.vehicle),
      this.body,
    );

    this.controller = world.createVehicleController(this.body);
    this.controller.indexUpAxis = 1;
    this.controller.setIndexForwardAxis = 2;
    for (const [index, wheel] of WHEELS.entries()) {
      this.controller.addWheel(
        { x: wheel.x, y: CAR.wheelY, z: wheel.z },
        { x: 0, y: -1, z: 0 },
        { x: -1, y: 0, z: 0 },
        CAR.suspensionRestLength,
        CAR.wheelRadius,
      );
      this.controller.setWheelMaxSuspensionTravel(index, CAR.suspensionTravel);
      this.controller.setWheelSuspensionStiffness(index, CAR.suspensionStiffness);
      this.controller.setWheelSuspensionCompression(index, CAR.suspensionCompression);
      this.controller.setWheelSuspensionRelaxation(index, CAR.suspensionRelaxation);
      this.controller.setWheelMaxSuspensionForce(index, CAR.maxSuspensionForce);
      this.controller.setWheelFrictionSlip(index, CAR.frictionSlip);
      this.controller.setWheelSideFrictionStiffness(index, CAR.sideFrictionStiffness);
    }
  }

  /** Signed speed along the car's forward direction (m/s, positive = forwards). */
  get forwardSpeed(): number {
    return -this.controller.currentVehicleSpeed();
  }

  get wheelsOnGround(): number {
    let count = 0;
    for (let i = 0; i < WHEELS.length; i++) if (this.controller.wheelIsInContact(i)) count++;
    return count;
  }

  /** Apply driver input and advance the wheel simulation; call before each physics step. */
  step(dt: number, input: DriveInput): void {
    const speed = this.forwardSpeed;
    const absSpeed = Math.abs(speed);

    // Speed-sensitive steering, eased towards the target angle.
    const maxSteer = CAR.maxSteer / (1 + absSpeed / CAR.steerFalloffSpeed);
    const target = -input.steer * maxSteer;
    const delta = target - this.steering;
    const maxDelta = CAR.steerRate * dt;
    this.steering += Math.max(-maxDelta, Math.min(maxDelta, delta));

    // Throttle forwards; "throttle < 0" brakes while moving forwards, then reverses.
    let engine = 0;
    let brake = 0;
    if (input.throttle > 0) {
      if (speed < -0.5) brake = CAR.brakeForce * input.throttle;
      else if (speed < CAR.topSpeed)
        engine = CAR.engineForce * input.throttle * (1 - (Math.max(speed, 0) / CAR.topSpeed) ** 3);
    } else if (input.throttle < 0) {
      if (speed > 0.5) brake = CAR.brakeForce * -input.throttle;
      else if (speed > -CAR.reverseTopSpeed) engine = -CAR.reverseForce * -input.throttle;
    } else {
      brake = CAR.coastBrake;
    }

    // Standing still with the handbrake on holds all four wheels (parked);
    // pulled while moving it locks the rear and lets the back slide.
    const holding = input.handbrake && input.throttle === 0 && absSpeed < 2;
    const sliding = input.handbrake && absSpeed > 3;

    // The controller's forward axis points backwards in our convention, hence the minus.
    for (let i = 0; i < WHEELS.length; i++) {
      const wheel = WHEELS[i];
      if (!wheel) continue;
      this.controller.setWheelSteering(i, wheel.front ? this.steering : 0);
      this.controller.setWheelEngineForce(i, wheel.front ? 0 : -engine);
      const handbrake = input.handbrake && (holding || !wheel.front) ? CAR.handbrakeForce : 0;
      this.controller.setWheelBrake(i, brake + handbrake);
      this.controller.setWheelFrictionSlip(
        i,
        !wheel.front && sliding ? CAR.frictionSlip * CAR.handbrakeRearGrip : CAR.frictionSlip,
      );
    }

    if (input.throttle !== 0 || input.steer !== 0) this.body.wakeUp();
    this.controller.updateVehicle(dt, RAPIER.QueryFilterFlags.EXCLUDE_SENSORS, GROUPS.wheelRay);
  }

  wheelPose(index: number, out: WheelPose): WheelPose {
    const connection = this.controller.wheelChassisConnectionPointCs(index);
    const length = this.controller.wheelSuspensionLength(index) ?? CAR.suspensionRestLength;
    out.x = connection?.x ?? 0;
    out.y = (connection?.y ?? 0) - length;
    out.z = connection?.z ?? 0;
    out.steering = this.controller.wheelSteering(index) ?? 0;
    out.rotation = this.controller.wheelRotation(index) ?? 0;
    return out;
  }

  /** Put the car upright at a position (e.g. after flipping over). */
  reset(position: { x: number; y: number; z: number }, heading: number): void {
    const half = heading / 2;
    this.body.setTranslation(position, true);
    this.body.setRotation({ x: 0, y: Math.sin(half), z: 0, w: Math.cos(half) }, true);
    this.body.setLinvel({ x: 0, y: 0, z: 0 }, true);
    this.body.setAngvel({ x: 0, y: 0, z: 0 }, true);
    this.steering = 0;
  }

  dispose(): void {
    this.physics.world.removeVehicleController(this.controller);
    this.physics.world.removeRigidBody(this.body);
  }
}
