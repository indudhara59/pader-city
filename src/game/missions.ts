import type { GraphEdge, RoadGraph } from '../ai/RoadGraph';
import type { StandingPerson } from './StandingPerson';

export type Point = [number, number];

/** Known places, as local east/north metres (from the map data). */
export const LANDMARKS = {
  dom: { name: 'Paderborner Dom', at: [12, 36] as Point, radius: 60 },
  rathaus: { name: 'Rathaus', at: [-174, 15] as Point, radius: 45 },
  paderquellen: { name: 'Paderquellgebiet', at: [-290, 40] as Point, radius: 70 },
  bahnhof: { name: 'Hauptbahnhof', at: [-1010, -580] as Point, radius: 70 },
  uni: { name: 'Universität Paderborn', at: [1110, -1230] as Point, radius: 80 },
} as const;

export interface MissionContext {
  /** Player (or the car they drive) as local east/north. */
  playerPosition(): Point;
  onFoot(): boolean;
  /** The car the player drives, if any. */
  car(): { speed: number } | undefined;
  /** Horizontal camera direction (unit east/north). */
  cameraForward(): Point;
  groundAt(east: number, north: number): number;
  random(): number;
  drive: RoadGraph;
  walk: RoadGraph;
  spawnCar(east: number, north: number, heading: number, color: number): void;
  spawnPerson(): StandingPerson;
  wasPressed(code: string): boolean;
  notify(text: string): void;
  /** Camera-shutter flash. */
  flash(): void;
}

export interface Objective {
  text: string;
  /** Places to show on the map and with beams (first is the main one). */
  targets: { at: Point; label: string; radius: number }[];
  /** Seconds left, if timed. */
  timeLeft?: number;
}

export type MissionResult =
  { status: 'running' } | { status: 'passed'; reward: number } | { status: 'failed'; reason: string };

export interface Mission {
  begin(ctx: MissionContext): void;
  update(dt: number, ctx: MissionContext): MissionResult;
  objective(): Objective;
  dispose(): void;
}

export interface MissionDef {
  id: string;
  title: string;
  /** One line shown before starting. */
  brief: string;
  /** Approximate start; snapped to the nearest path by the mission system. */
  start: Point;
  startOn: 'walk' | 'drive';
  colour: number;
  create(start: Point): Mission;
}

const distance = (a: Point, b: Point) => Math.hypot(a[0] - b[0], a[1] - b[1]);

/** Nearest graph node to a point. */
export function nearestNode(graph: RoadGraph, at: Point, maxDistance = 400): number | undefined {
  let best: number | undefined;
  let bestDistance = maxDistance;
  for (const edge of graph.edgesNear(at[0], at[1], maxDistance)) {
    for (const node of [edge.from, edge.to]) {
      const d = distance(graph.positions[node] as Point, at);
      if (d < bestDistance) {
        best = node;
        bestDistance = d;
      }
    }
  }
  return best;
}

function heading(graph: RoadGraph, edge: GraphEdge): number {
  const [de, dn] = graph.direction(edge);
  return Math.atan2(-de, dn);
}

// ---------------------------------------------------------------- delivery

/** Pick up food at a restaurant in the old town and deliver it, by any means, before it gets cold. */
class DeliveryMission implements Mission {
  private destination: Point = [0, 0];
  private timeLeft = 0;
  private elapsed = 0;

  constructor(private readonly start: Point) {}

  begin(ctx: MissionContext): void {
    const candidates = ctx.drive.edges.filter((edge) => {
      if (edge.kind !== 'residential') return false;
      const d = distance(ctx.drive.midpoint(edge), this.start);
      return d > 500 && d < 1100;
    });
    const edge = candidates[Math.floor(ctx.random() * candidates.length)];
    this.destination = edge ? ctx.drive.midpoint(edge) : [this.start[0] + 600, this.start[1]];
    // Time for an average city drive, plus a minute to find a car.
    this.timeLeft = Math.round(distance(this.start, this.destination) / 7 + 60);
  }

  update(dt: number, ctx: MissionContext): MissionResult {
    this.elapsed += dt;
    this.timeLeft -= dt;
    if (this.timeLeft <= 0) return { status: 'failed', reason: 'The food went cold.' };
    const car = ctx.car();
    const stopped = !car || Math.abs(car.speed) < 2;
    if (distance(ctx.playerPosition(), this.destination) < 12 && stopped) {
      return { status: 'passed', reward: Math.round(25 + this.timeLeft * 0.4) };
    }
    return { status: 'running' };
  }

  objective(): Objective {
    return {
      text: 'Deliver the order to the customer before it gets cold.',
      targets: [{ at: this.destination, label: 'Customer', radius: 6 }],
      timeLeft: this.timeLeft,
    };
  }

  dispose(): void {}
}

// ---------------------------------------------------------------- taxi

/** A taxi waits at the station: pick up the passenger and take them to the cathedral. */
class TaxiMission implements Mission {
  private stage: 'car' | 'pickup' | 'drive' = 'car';
  private passenger: StandingPerson | undefined;
  private pickup: Point = [0, 0];
  private timeLeft = 0;

  constructor(private readonly start: Point) {}

  begin(ctx: MissionContext): void {
    // The taxi, parked on the nearest road next to the start.
    const node = nearestNode(ctx.drive, this.start) ?? 0;
    const edge = ctx.drive.outgoing[node]?.[0];
    const at = ctx.drive.positions[node] as Point;
    if (edge) {
      const [de, dn] = ctx.drive.direction(edge);
      ctx.spawnCar(at[0] + de * 6 + dn * 1.5, at[1] + dn * 6 - de * 1.5, heading(ctx.drive, edge), 0xefe6c4);
    }
    // The passenger waits on a pavement a little further away.
    const options = ctx.walk.edges.filter((e) => {
      const d = distance(ctx.walk.midpoint(e), this.start);
      return d > 70 && d < 160;
    });
    const spot = options[Math.floor(ctx.random() * options.length)];
    this.pickup = spot ? ctx.walk.midpoint(spot) : [this.start[0] + 80, this.start[1]];
    this.passenger = ctx.spawnPerson();
    this.passenger.place(this.pickup[0], this.pickup[1], ctx.groundAt(this.pickup[0], this.pickup[1]), 0);
  }

  update(dt: number, ctx: MissionContext): MissionResult {
    this.passenger?.update(dt);
    const car = ctx.car();
    const here = ctx.playerPosition();
    if (this.stage === 'car') {
      if (car) this.stage = 'pickup';
      return { status: 'running' };
    }
    if (!car) return { status: 'failed', reason: 'You left the taxi.' };
    if (this.stage === 'pickup') {
      if (distance(here, this.pickup) < 10 && Math.abs(car.speed) < 1.5) {
        if (this.passenger) this.passenger.root.visible = false;
        this.stage = 'drive';
        this.timeLeft = Math.round(distance(this.pickup, LANDMARKS.dom.at) / 7.5 + 45);
        ctx.notify('“Zum Dom, bitte!”');
      }
      return { status: 'running' };
    }
    this.timeLeft -= dt;
    if (this.timeLeft <= 0) return { status: 'failed', reason: 'The passenger missed the service.' };
    if (distance(here, LANDMARKS.dom.at) < 45 && Math.abs(car.speed) < 1.5) {
      return { status: 'passed', reward: Math.round(40 + this.timeLeft * 0.5) };
    }
    return { status: 'running' };
  }

  objective(): Objective {
    switch (this.stage) {
      case 'car':
        return { text: 'Get into the taxi.', targets: [{ at: this.start, label: 'Taxi', radius: 4 }] };
      case 'pickup':
        return {
          text: 'Pick up the passenger and stop next to them.',
          targets: [{ at: this.pickup, label: 'Passenger', radius: 4 }],
        };
      case 'drive':
        return {
          text: 'Drive the passenger to the Dom.',
          targets: [{ at: LANDMARKS.dom.at, label: LANDMARKS.dom.name, radius: 12 }],
          timeLeft: this.timeLeft,
        };
    }
  }

  dispose(): void {
    this.passenger?.dispose();
  }
}

// ---------------------------------------------------------------- exam

/** Overslept: run from the Rathaus to the university before the exam starts. No cars! */
class ExamMission implements Mission {
  private timeLeft = 420;

  update(dt: number, ctx: MissionContext): MissionResult {
    this.timeLeft -= dt;
    if (!ctx.onFoot()) return { status: 'failed', reason: 'No cars — you had to run!' };
    if (this.timeLeft <= 0) return { status: 'failed', reason: 'The exam started without you.' };
    if (distance(ctx.playerPosition(), LANDMARKS.uni.at) < LANDMARKS.uni.radius) {
      return { status: 'passed', reward: Math.round(80 + this.timeLeft * 0.5) };
    }
    return { status: 'running' };
  }

  begin(): void {}

  objective(): Objective {
    return {
      text: 'Run to the university — on foot. The exam starts soon!',
      targets: [{ at: LANDMARKS.uni.at, label: 'Universität', radius: 20 }],
      timeLeft: this.timeLeft,
    };
  }

  dispose(): void {}
}

// ---------------------------------------------------------------- photo hunt

/** Take a photo (P) of four landmarks, in any order. */
class PhotoMission implements Mission {
  private readonly remaining: (keyof typeof LANDMARKS)[] = ['dom', 'rathaus', 'paderquellen', 'bahnhof'];
  private taken = 0;

  begin(): void {}

  update(_dt: number, ctx: MissionContext): MissionResult {
    if (ctx.wasPressed('KeyP')) {
      ctx.flash();
      const here = ctx.playerPosition();
      const [fe, fn] = ctx.cameraForward();
      const hit = this.remaining.find((key) => {
        const landmark = LANDMARKS[key];
        const d = distance(here, landmark.at);
        if (d > 180) return false;
        if (d < landmark.radius) return true; // standing right in front of it
        const toward: Point = [(landmark.at[0] - here[0]) / d, (landmark.at[1] - here[1]) / d];
        return toward[0] * fe + toward[1] * fn > Math.cos((20 * Math.PI) / 180);
      });
      if (hit) {
        this.remaining.splice(this.remaining.indexOf(hit), 1);
        this.taken++;
        ctx.notify(`Photo of the ${LANDMARKS[hit].name} saved (${this.taken}/4)`);
      } else {
        ctx.notify('No landmark in view — get closer and aim at it.');
      }
    }
    return this.remaining.length === 0 ? { status: 'passed', reward: 4 * 20 + 40 } : { status: 'running' };
  }

  objective(): Objective {
    return {
      text: `Photograph the landmarks (P): ${this.taken}/4 done.`,
      targets: this.remaining.map((key) => ({
        at: LANDMARKS[key].at,
        label: LANDMARKS[key].name,
        radius: 15,
      })),
    };
  }

  dispose(): void {}
}

export const MISSIONS: MissionDef[] = [
  {
    id: 'delivery',
    title: 'Food delivery',
    brief: 'Deliver a hot order from the old town — any vehicle will do.',
    start: [-320, -95],
    startOn: 'walk',
    colour: 0xff9f43,
    create: (start) => new DeliveryMission(start),
  },
  {
    id: 'taxi',
    title: 'Taxi!',
    brief: 'Take the taxi at the Hauptbahnhof and drive a passenger to the Dom.',
    start: [-1000, -600],
    startOn: 'drive',
    colour: 0xf5d547,
    create: (start) => new TaxiMission(start),
  },
  {
    id: 'exam',
    title: 'Late for the exam',
    brief: 'Run from the Rathaus to the university before the exam starts. No cars.',
    start: [-160, -5],
    startOn: 'walk',
    colour: 0x4cc9f0,
    create: () => new ExamMission(),
  },
  {
    id: 'photos',
    title: 'Landmark photo hunt',
    brief: 'Photograph the Dom, Rathaus, Paderquellgebiet and Hauptbahnhof.',
    start: [-10, -25],
    startOn: 'walk',
    colour: 0xb388ff,
    create: () => new PhotoMission(),
  },
];
