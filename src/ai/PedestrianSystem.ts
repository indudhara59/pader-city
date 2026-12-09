import type { RigidBody } from '@dimforge/rapier3d-compat';
import {
  AnimationMixer,
  Color,
  Mesh,
  MeshStandardMaterial,
  Vector3,
  type AnimationAction,
  type AnimationClip,
  type Object3D,
  type Material,
  type Scene,
} from 'three';
import type { GLTF } from 'three/addons/loaders/GLTFLoader.js';
import { clone as cloneSkinned } from 'three/addons/utils/SkeletonUtils.js';
import type { GameSystem } from '../core/GameSystem';
import { createRandom } from '../core/random';
import { GROUPS, RAPIER, type PhysicsWorld } from '../physics/PhysicsWorld';
import { newObstacleId, type Obstacle, type ObstacleField } from './obstacles';
import type { GraphEdge, RoadGraph } from './RoadGraph';
import { RouteFollower } from './RouteFollower';

export const PEDESTRIANS = {
  count: 26,
  spawnMin: 35,
  spawnMax: 130,
  despawn: 170,
  /** Walking speeds (m/s). */
  minSpeed: 1.05,
  maxSpeed: 1.5,
  /** Ground speed at which the walk clip plays at its natural rate. */
  walkClipSpeed: 1.2,
  /** A car closer than this (m) on the walking line makes a pedestrian wait. */
  carStopDistance: 4.5,
  /** Sidestep when a fast car is heading at them within this distance (m). */
  dodgeDistance: 9,
} as const;

/** Clothing tints multiplied onto the character texture, so the crowd does not look identical. */
const TINTS = [0xffffff, 0xd9c6a5, 0x9fb4cf, 0xc99a8b, 0x8fa38a, 0xb5b5b5, 0xe0d0e8, 0x7d8a9c, 0xcfc28f];

interface Pedestrian {
  obstacle: Obstacle;
  route: RouteFollower;
  root: Object3D;
  mixer: AnimationMixer;
  walk: AnimationAction;
  idle: AnimationAction;
  materials: Material[];
  body: RigidBody;
  pace: number;
  speed: number;
  /** Offset (east, north) from stepping out of a car's way; eases back to zero. */
  dodge: [number, number];
  dodgeVelocity: [number, number];
  previous: Vector3;
  current: Vector3;
  heading: number;
}

/**
 * People walking on footpaths, squares and street pavements. They follow the
 * walking graph, wait for cars, step aside from fast cars and block the
 * player on foot. Only exist within ~150 m of the player.
 */
export class PedestrianSystem implements GameSystem {
  readonly name = 'pedestrians';
  readonly people: Pedestrian[] = [];
  private readonly random = createRandom(51);
  private readonly walkClip: AnimationClip;
  private readonly idleClip: AnimationClip;
  private sinceSpawn = 0;

  constructor(
    private readonly graph: RoadGraph,
    private readonly physics: PhysicsWorld,
    private readonly scene: Scene,
    private readonly obstacles: ObstacleField,
    private readonly character: GLTF,
    private readonly groundAt: (east: number, north: number) => number,
    private readonly focus: () => [number, number],
  ) {
    const clip = (name: string) => {
      const found = character.animations.find((c) => c.name === name);
      if (!found) throw new Error(`Character has no "${name}" animation`);
      return found;
    };
    this.walkClip = clip('Walk');
    this.idleClip = clip('Idle');
    obstacles.addProvider(() => this.people.map((p) => p.obstacle));
  }

  fixedUpdate(dt: number): void {
    const [fe, fn] = this.focus();
    for (let k = this.people.length - 1; k >= 0; k--) {
      const person = this.people[k] as Pedestrian;
      if (Math.hypot(person.obstacle.east - fe, person.obstacle.north - fn) > PEDESTRIANS.despawn) {
        this.remove(k);
        continue;
      }
      this.walk(person, dt);
    }
    this.sinceSpawn += dt;
    if (this.sinceSpawn > 0.25 && this.people.length < PEDESTRIANS.count) {
      this.sinceSpawn = 0;
      this.trySpawn(fe, fn);
    }
  }

  update(dt: number, alpha: number): void {
    for (const person of this.people) {
      person.root.position.lerpVectors(person.previous, person.current, alpha);
      person.root.rotation.y = person.heading;
      const moving = Math.min(person.speed / 0.6, 1);
      person.walk.setEffectiveWeight(moving);
      person.idle.setEffectiveWeight(1 - moving);
      person.walk.setEffectiveTimeScale(Math.max(person.speed / PEDESTRIANS.walkClipSpeed, 0.5));
      person.mixer.update(dt);
    }
  }

  /** Fill up to the target count straight away (used when the game starts). */
  populate(): void {
    const [fe, fn] = this.focus();
    for (let k = 0; k < PEDESTRIANS.count * 3 && this.people.length < PEDESTRIANS.count; k++)
      this.trySpawn(fe, fn);
  }

  dispose(): void {
    for (let k = this.people.length - 1; k >= 0; k--) this.remove(k);
  }

  private walk(person: Pedestrian, dt: number): void {
    const route = person.route;
    const [east, north] = route.position;
    const [de, dn] = route.direction;

    // Wait for cars on (or about to cross) the walking line; react to fast cars coming at us.
    let blocked = false;
    for (const other of this.obstacles.near(east, north, 14)) {
      if (other.id === person.obstacle.id) continue;
      const re = other.east - east;
      const rn = other.north - north;
      const ahead = re * de + rn * dn;
      const side = re * dn - rn * de;
      if (other.kind === 'car') {
        if (
          ahead > 0 &&
          ahead < PEDESTRIANS.carStopDistance + other.halfLength &&
          Math.abs(side) < other.halfLength + 0.8
        ) {
          blocked = true;
        }
        // Car heading towards us fast: sidestep away from its path.
        if (other.speed > 3) {
          const fe = -Math.sin(other.heading);
          const fn = Math.cos(other.heading);
          const towards = -(re * fe + rn * fn); // distance in front of the car
          const lateral = -re * fn + rn * fe;
          const dodging = person.dodgeVelocity[0] !== 0 || person.dodgeVelocity[1] !== 0;
          if (towards > 0 && towards < PEDESTRIANS.dodgeDistance && Math.abs(lateral) < 1.6 && !dodging) {
            // Step towards the side of the car we are already on.
            const sign = lateral >= 0 ? 1 : -1;
            person.dodgeVelocity = [sign * 4 * fn, -sign * 4 * fe];
          }
        }
      } else if (ahead > 0 && ahead < 1.2 && Math.abs(side) < 0.6) {
        blocked = true; // someone directly in front
      }
    }

    const target = blocked ? 0 : person.pace;
    person.speed += (target - person.speed) * Math.min(1, dt * 4);
    route.advance(person.speed * dt);

    // Dodge: quick sidestep, then drift back onto the path.
    const offset = person.dodge;
    const velocity = person.dodgeVelocity;
    offset[0] += velocity[0] * dt;
    offset[1] += velocity[1] * dt;
    if (Math.hypot(offset[0], offset[1]) > 2.2) person.dodgeVelocity = [0, 0];
    if (person.dodgeVelocity[0] === 0 && person.dodgeVelocity[1] === 0) {
      const decay = Math.exp(-0.8 * dt);
      offset[0] *= decay;
      offset[1] *= decay;
    }

    const [e2, n2] = route.position;
    const [d2e, d2n] = route.direction;
    const pe = e2 + offset[0];
    const pn = n2 + offset[1];
    person.heading = Math.atan2(-d2e, d2n);
    person.previous.copy(person.current);
    person.current.set(pe, this.groundAt(pe, pn), -pn);
    person.body.setNextKinematicTranslation({ x: pe, y: person.current.y + 0.9, z: -pn });

    const o = person.obstacle;
    o.east = pe;
    o.north = pn;
    o.heading = person.heading;
    o.speed = person.speed;
  }

  private trySpawn(fe: number, fn: number): void {
    const candidates = this.graph.edgesNear(fe, fn, PEDESTRIANS.spawnMax).filter((edge) => edge.length > 3);
    for (let attempt = 0; attempt < 20; attempt++) {
      const edge = candidates[Math.floor(this.random() * candidates.length)];
      if (!edge) return;
      const fraction = this.random();
      const a = this.graph.positions[edge.from] as [number, number];
      const b = this.graph.positions[edge.to] as [number, number];
      const east = a[0] + (b[0] - a[0]) * fraction;
      const north = a[1] + (b[1] - a[1]) * fraction;
      const distance = Math.hypot(east - fe, north - fn);
      if (distance < PEDESTRIANS.spawnMin || distance > PEDESTRIANS.spawnMax) continue;
      this.spawn(edge, fraction);
      return;
    }
  }

  private spawn(edge: GraphEdge, fraction: number): void {
    // Walk slightly off-centre on paths so people do not all share one line.
    const lane = edge.offset === 0 ? (this.random() - 0.5) * 1.2 : (this.random() - 0.5) * 0.8;
    const route = new RouteFollower(this.graph, edge, fraction, this.random, lane);

    const root = cloneSkinned(this.character.scene);
    const scale = 0.94 + this.random() * 0.1;
    root.scale.setScalar(scale);
    const tint = new Color(TINTS[Math.floor(this.random() * TINTS.length)] ?? 0xffffff);
    const materials: Material[] = [];
    root.traverse((object) => {
      if (!(object instanceof Mesh)) return;
      object.castShadow = true;
      object.frustumCulled = false;
      const material = (object.material as MeshStandardMaterial).clone();
      material.color.multiply(tint);
      object.material = material;
      materials.push(material);
    });
    this.scene.add(root);

    const mixer = new AnimationMixer(root);
    const walk = mixer.clipAction(this.walkClip);
    const idle = mixer.clipAction(this.idleClip);
    walk.play();
    idle.play();
    walk.time = this.random() * this.walkClip.duration;

    const body = this.physics.world.createRigidBody(RAPIER.RigidBodyDesc.kinematicPositionBased());
    this.physics.world.createCollider(
      RAPIER.ColliderDesc.capsule(0.6, 0.28).setCollisionGroups(GROUPS.pedestrian),
      body,
    );

    const pace = PEDESTRIANS.minSpeed + this.random() * (PEDESTRIANS.maxSpeed - PEDESTRIANS.minSpeed);
    const person: Pedestrian = {
      obstacle: {
        id: newObstacleId(),
        east: 0,
        north: 0,
        heading: 0,
        speed: 0,
        halfLength: 0.3,
        halfWidth: 0.3,
        kind: 'person',
      },
      route,
      root,
      mixer,
      walk,
      idle,
      materials,
      body,
      pace,
      speed: pace,
      dodge: [0, 0],
      dodgeVelocity: [0, 0],
      previous: new Vector3(),
      current: new Vector3(),
      heading: 0,
    };
    this.walk(person, 0);
    person.previous.copy(person.current);
    body.setTranslation({ x: person.current.x, y: person.current.y + 0.9, z: person.current.z }, false);
    this.people.push(person);
  }

  private remove(index: number): void {
    const person = this.people[index];
    if (!person) return;
    person.mixer.stopAllAction();
    person.mixer.uncacheRoot(person.root);
    person.root.removeFromParent();
    for (const material of person.materials) material.dispose();
    this.physics.world.removeRigidBody(person.body);
    this.people.splice(index, 1);
  }
}
