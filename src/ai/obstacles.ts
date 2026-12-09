/** Anything AI drivers and pedestrians must not run into: cars, people, the player. */
export interface Obstacle {
  /** Unique per object, so an agent can skip itself. */
  id: number;
  east: number;
  north: number;
  /** Radians, 0 = north. */
  heading: number;
  /** m/s along the heading. */
  speed: number;
  halfLength: number;
  halfWidth: number;
  kind: 'car' | 'person';
}

let nextId = 1;
export function newObstacleId(): number {
  return nextId++;
}

/**
 * Snapshot of all obstacles, refreshed once per physics step from the
 * registered providers (traffic, pedestrians, player, player cars).
 */
export class ObstacleField {
  readonly list: Obstacle[] = [];
  private readonly providers: (() => Iterable<Obstacle>)[] = [];

  addProvider(provider: () => Iterable<Obstacle>): void {
    this.providers.push(provider);
  }

  refresh(): void {
    this.list.length = 0;
    for (const provider of this.providers) for (const obstacle of provider()) this.list.push(obstacle);
  }

  /** Obstacles within `radius` of a point. */
  *near(east: number, north: number, radius: number): Generator<Obstacle> {
    for (const obstacle of this.list) {
      if (Math.abs(obstacle.east - east) < radius && Math.abs(obstacle.north - north) < radius)
        yield obstacle;
    }
  }
}

/**
 * Intelligent Driver Model: acceleration for a vehicle at speed `v` wanting
 * `v0`, with a leader `gap` metres ahead closing at `closing` m/s.
 */
export function idmAcceleration(
  v: number,
  v0: number,
  gap: number,
  closing: number,
  params: { maxAccel: number; comfortDecel: number; minGap: number; headway: number },
): number {
  const free = 1 - Math.pow(Math.max(v, 0) / Math.max(v0, 0.1), 4);
  if (!Number.isFinite(gap)) return params.maxAccel * free;
  const desired =
    params.minGap +
    Math.max(0, v * params.headway + (v * closing) / (2 * Math.sqrt(params.maxAccel * params.comfortDecel)));
  const interaction = Math.pow(desired / Math.max(gap, 0.1), 2);
  return params.maxAccel * (free - interaction);
}
