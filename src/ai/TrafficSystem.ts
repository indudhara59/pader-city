import type { RigidBody } from '@dimforge/rapier3d-compat';
import { Quaternion, Vector3, type Scene } from 'three';
import type { GameSystem } from '../core/GameSystem';
import { createRandom } from '../core/random';
import { GROUPS, RAPIER, type PhysicsWorld } from '../physics/PhysicsWorld';
import { CAR_COLOURS, CarModel } from '../vehicles/CarModel';
import { CAR } from '../vehicles/vehicleConfig';
import type { WheelPose } from '../vehicles/VehiclePhysics';
import { idmAcceleration, newObstacleId, type Obstacle, type ObstacleField } from './obstacles';
import type { GraphEdge, RoadGraph } from './RoadGraph';
import { RouteFollower } from './RouteFollower';

export const TRAFFIC = {
  /** Cars kept alive around the player. */
  count: 16,
  spawnMin: 90,
  spawnMax: 240,
  despawn: 300,
  /** Never spawn closer than this to another car or person. */
  spawnClearance: 18,
  driver: { maxAccel: 1.8, comfortDecel: 2.6, minGap: 2.2, headway: 1.3 },
  hardBrake: 8,
  /** Lateral grip (m/s²) used to choose corner speeds. */
  cornerGrip: 2.4,
  /** Metres of route scanned for obstacles. */
  lookAhead: 36,
  /** Give up yielding at a junction after waiting this long (s). */
  maxYieldWait: 3,
  /** Remove a car that has not moved for this long (s). */
  stuckTimeout: 25,
} as const;

const HALF_LENGTH = 2.2;
const HALF_WIDTH = 0.9;

interface TrafficCar {
  obstacle: Obstacle;
  route: RouteFollower;
  model: CarModel;
  body: RigidBody;
  speed: number;
  /** Personal factor on the speed limit (some drive a little faster, some slower). */
  temperament: number;
  yieldWait: number;
  stuck: number;
  /** Seconds left in which this car may creep past cross traffic that is also waiting (breaks gridlock). */
  priority: number;
  /** What the car is currently slowing down for (for debugging). */
  waitingFor: 'nothing' | 'car' | 'person' | 'junction';
  wheelRotation: number;
  steering: number;
  previous: { position: Vector3; rotation: Quaternion };
  current: { position: Vector3; rotation: Quaternion };
}

const wheelPose: WheelPose = { x: 0, y: 0, z: 0, steering: 0, rotation: 0 };
const UP = new Vector3(0, 1, 0);

/**
 * AI traffic on the real road network. Cars keep right, follow one-way
 * streets and speed limits, slow down for corners, keep their distance
 * using the Intelligent Driver Model, yield at junctions and stop for people
 * and the player. They live within a few hundred metres of the player and
 * are recycled as the player moves.
 */
export class TrafficSystem implements GameSystem {
  readonly name = 'traffic';
  readonly cars: TrafficCar[] = [];
  private readonly byObstacle = new Map<number, TrafficCar>();
  private readonly random = createRandom(20261209);
  private sinceSpawn = 0;

  constructor(
    private readonly graph: RoadGraph,
    private readonly physics: PhysicsWorld,
    private readonly scene: Scene,
    private readonly obstacles: ObstacleField,
    /** Ground height at local east/north. */
    private readonly groundAt: (east: number, north: number) => number,
    /** Player position as local east/north. */
    private readonly focus: () => [number, number],
  ) {
    obstacles.addProvider(() => this.cars.map((car) => car.obstacle));
  }

  fixedUpdate(dt: number): void {
    const [fe, fn] = this.focus();

    for (let k = this.cars.length - 1; k >= 0; k--) {
      const car = this.cars[k] as TrafficCar;
      const far = Math.hypot(car.obstacle.east - fe, car.obstacle.north - fn) > TRAFFIC.despawn;
      if (far || car.stuck > TRAFFIC.stuckTimeout) {
        this.remove(k);
        continue;
      }
      this.drive(car, dt);
    }

    this.sinceSpawn += dt;
    if (this.sinceSpawn > 0.4 && this.cars.length < TRAFFIC.count) {
      this.sinceSpawn = 0;
      this.trySpawn(fe, fn);
    }
  }

  update(_dt: number, alpha: number): void {
    for (const car of this.cars) {
      car.model.root.position.lerpVectors(car.previous.position, car.current.position, alpha);
      car.model.root.quaternion.slerpQuaternions(car.previous.rotation, car.current.rotation, alpha);
      for (let i = 0; i < 4; i++) {
        const front = i < 2;
        wheelPose.x = i % 2 === 0 ? -CAR.wheelX : CAR.wheelX;
        wheelPose.y = CAR.wheelY - CAR.suspensionRestLength + 0.07;
        wheelPose.z = front ? CAR.frontZ : CAR.rearZ;
        wheelPose.steering = front ? car.steering : 0;
        wheelPose.rotation = car.wheelRotation;
        car.model.setWheel(i, wheelPose);
      }
    }
  }

  /** Fill up to the target count straight away (used when the game starts). */
  populate(): void {
    const [fe, fn] = this.focus();
    for (let k = 0; k < TRAFFIC.count * 3 && this.cars.length < TRAFFIC.count; k++) this.trySpawn(fe, fn);
  }

  dispose(): void {
    for (let k = this.cars.length - 1; k >= 0; k--) this.remove(k);
  }

  private drive(car: TrafficCar, dt: number): void {
    const route = car.route;
    const [east, north] = route.position;

    // Desired speed: limit, personality, and the sharpest corner coming up.
    const turn = route.turnAhead(24);
    const cornerSpeed = turn > 0.15 ? Math.sqrt((TRAFFIC.cornerGrip * 12) / turn) : Infinity;
    const desired = Math.max(Math.min(route.edge.speedLimit * car.temperament, cornerSpeed), 2.5);

    // Nearest obstacle on the path ahead.
    let gap = Infinity;
    let closing = 0;
    let reason: TrafficCar['waitingFor'] = 'nothing';
    car.priority = Math.max(0, car.priority - dt);
    for (let d = 0; d <= TRAFFIC.lookAhead; d += 2) {
      const [pe, pn] = route.pointAt(d);
      for (const other of this.obstacles.near(pe, pn, 4)) {
        if (other.id === car.obstacle.id || this.yieldsToUs(car, other)) continue;
        // Oncoming cars only block if they are really in our lane.
        const opposite = Math.cos(other.heading - car.obstacle.heading) < -0.5;
        const reach = other.halfWidth + HALF_WIDTH + (other.kind === 'person' ? 0.6 : opposite ? -0.4 : 0.2);
        if (Math.hypot(other.east - pe, other.north - pn) > reach) continue;
        const along = d - HALF_LENGTH - other.halfLength;
        if (along < gap) {
          gap = Math.max(along, 0);
          reason = other.kind;
          const otherForward = Math.cos(other.heading - car.obstacle.heading) * other.speed;
          closing = car.speed - otherForward;
        }
      }
      if (gap < Infinity) break;
    }

    // Junctions: let a car that is closer to (or already in) the junction go first.
    const junction = route.nextJunction(16);
    if (junction && junction.distance > 1.5) {
      const node = this.graph.positions[junction.node] as [number, number];
      let mustYield = false;
      for (const other of this.cars) {
        if (other === car || other.speed < 0.3) continue;
        const theirs = Math.hypot(other.obstacle.east - node[0], other.obstacle.north - node[1]);
        const behindUs = Math.hypot(other.obstacle.east - east, other.obstacle.north - north) < 8;
        if (!behindUs && theirs < 10 && theirs < junction.distance) mustYield = true;
      }
      if (mustYield && car.yieldWait < TRAFFIC.maxYieldWait) {
        car.yieldWait += dt;
        const stopLine = Math.max(junction.distance - 6, 0);
        if (stopLine < gap) {
          gap = stopLine;
          closing = car.speed;
          reason = 'junction';
        }
      } else if (!mustYield) {
        car.yieldWait = 0;
      }
    } else {
      car.yieldWait = 0;
    }

    let accel = idmAcceleration(car.speed, desired, gap, closing, TRAFFIC.driver);
    accel = Math.max(accel, -TRAFFIC.hardBrake);
    car.speed = Math.max(0, car.speed + accel * dt);
    if (gap < 0.3) car.speed = 0;
    route.advance(car.speed * dt);

    car.stuck = car.speed < 0.2 ? car.stuck + dt : 0;
    car.waitingFor = gap < 30 ? reason : 'nothing';
    // Waiting a while for another stopped car: if we have right of way in the
    // tie-break, creep on for a moment (the other keeps waiting for us).
    if (car.stuck > 4 && car.priority === 0 && reason === 'car') car.priority = 3;
    car.wheelRotation -= (car.speed * dt) / CAR.wheelRadius;
    const ahead = route.directionAt(4);
    const now = route.direction;
    const steer = Math.atan2(now[0] * ahead[1] - now[1] * ahead[0], now[0] * ahead[0] + now[1] * ahead[1]);
    car.steering = Math.max(-0.5, Math.min(0.5, steer * 1.8));

    this.place(car);
  }

  /**
   * During a gridlock break, ignore stopped AI cars that cross our path and
   * have a higher id (a fixed tie-break, so exactly one of them moves on).
   * Cars in our own direction, parked cars, the player and people are never ignored.
   */
  private yieldsToUs(car: TrafficCar, other: Obstacle): boolean {
    if (car.priority === 0 || other.kind !== 'car' || other.speed > 0.3) return false;
    const otherCar = this.byObstacle.get(other.id);
    if (!otherCar || other.id < car.obstacle.id) return false;
    return Math.cos(other.heading - car.obstacle.heading) < Math.cos(Math.PI / 6);
  }

  /** Put body and model on the terrain, pitched along the slope. */
  private place(car: TrafficCar): void {
    const [east, north] = car.route.position;
    const [de, dn] = car.route.direction;
    const heading = Math.atan2(-de, dn);
    const front = this.groundAt(east + de * 1.3, north + dn * 1.3);
    const back = this.groundAt(east - de * 1.3, north - dn * 1.3);
    const pitch = Math.atan2(front - back, 2.6);

    car.previous.position.copy(car.current.position);
    car.previous.rotation.copy(car.current.rotation);
    car.current.position.set(east, (front + back) / 2 + CAR.groundOffset, -north);
    car.current.rotation.setFromAxisAngle(UP, heading);
    car.current.rotation.multiply(new Quaternion().setFromAxisAngle(new Vector3(1, 0, 0), pitch));

    car.body.setNextKinematicTranslation(car.current.position);
    car.body.setNextKinematicRotation(car.current.rotation);

    const o = car.obstacle;
    o.east = east;
    o.north = north;
    o.heading = heading;
    o.speed = car.speed;
  }

  private trySpawn(fe: number, fn: number): void {
    const candidates = this.graph.edgesNear(fe, fn, TRAFFIC.spawnMax).filter((edge) => edge.length > 6);
    for (let attempt = 0; attempt < 24; attempt++) {
      const edge = candidates[Math.floor(this.random() * candidates.length)];
      if (!edge) return;
      const fraction = 0.2 + this.random() * 0.6;
      const a = this.graph.positions[edge.from] as [number, number];
      const b = this.graph.positions[edge.to] as [number, number];
      const east = a[0] + (b[0] - a[0]) * fraction;
      const north = a[1] + (b[1] - a[1]) * fraction;
      const distance = Math.hypot(east - fe, north - fn);
      if (distance < TRAFFIC.spawnMin || distance > TRAFFIC.spawnMax) continue;
      if (!this.obstacles.near(east, north, TRAFFIC.spawnClearance).next().done) continue;
      // The snapshot may predate cars spawned this step, so check those directly too.
      if (
        this.cars.some(
          (c) => Math.hypot(c.obstacle.east - east, c.obstacle.north - north) < TRAFFIC.spawnClearance,
        )
      ) {
        continue;
      }
      this.spawn(edge, fraction);
      return;
    }
  }

  private spawn(edge: GraphEdge, fraction: number): void {
    const route = new RouteFollower(this.graph, edge, fraction, this.random);
    const colour = CAR_COLOURS[Math.floor(this.random() * CAR_COLOURS.length)] ?? 0xb9bdc2;
    const model = new CarModel(colour);
    this.scene.add(model.root);

    const body = this.physics.world.createRigidBody(RAPIER.RigidBodyDesc.kinematicPositionBased());
    const [bx, by, bz, bcy] = CAR.body;
    this.physics.world.createCollider(
      RAPIER.ColliderDesc.cuboid(bx, by, bz).setTranslation(0, bcy, 0).setCollisionGroups(GROUPS.vehicle),
      body,
    );

    const car: TrafficCar = {
      obstacle: {
        id: newObstacleId(),
        east: 0,
        north: 0,
        heading: 0,
        speed: 0,
        halfLength: HALF_LENGTH,
        halfWidth: HALF_WIDTH,
        kind: 'car',
      },
      route,
      model,
      body,
      speed: edge.speedLimit * 0.6,
      temperament: 0.85 + this.random() * 0.25,
      yieldWait: 0,
      stuck: 0,
      waitingFor: 'nothing',
      priority: 0,
      wheelRotation: 0,
      steering: 0,
      previous: { position: new Vector3(), rotation: new Quaternion() },
      current: { position: new Vector3(), rotation: new Quaternion() },
    };
    this.byObstacle.set(car.obstacle.id, car);
    this.place(car);
    this.place(car); // fill both interpolation states
    body.setTranslation(car.current.position, false);
    body.setRotation(car.current.rotation, false);
    this.cars.push(car);
  }

  private remove(index: number): void {
    const car = this.cars[index];
    if (!car) return;
    car.model.dispose();
    this.byObstacle.delete(car.obstacle.id);
    this.physics.world.removeRigidBody(car.body);
    this.cars.splice(index, 1);
  }
}
