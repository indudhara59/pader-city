import type { RoadNetwork } from '../world/mapFormat';

export interface GraphEdge {
  from: number;
  to: number;
  kind: string;
  length: number;
  /** m/s */
  speedLimit: number;
  /** Lateral offset (m, to the right of travel) of the lane or walking line. */
  offset: number;
}

export type Point2 = [number, number];

/** Default speed limits in Germany by street type (km/h), used when OSM has no maxspeed. */
const DEFAULT_LIMIT_KMH: Record<string, number> = {
  secondary: 50,
  secondary_link: 40,
  tertiary: 50,
  unclassified: 40,
  residential: 30,
  living_street: 7,
};

/** Half carriageway widths (m), matching the road surfaces drawn by the map pipeline. */
export const HALF_WIDTH: Record<string, number> = {
  secondary: 4,
  secondary_link: 2.5,
  tertiary: 3.5,
  unclassified: 3,
  residential: 3,
  living_street: 2.5,
  service: 1.8,
  pedestrian: 3,
  footway: 1,
  steps: 1,
};

export const DRIVABLE = new Set(Object.keys(DEFAULT_LIMIT_KMH));
/** Pedestrians walk on footpaths and squares, and on the pavements of quieter streets. */
const WALK_PATHS = new Set(['footway', 'pedestrian', 'steps']);
const WALK_STREETS = new Set(['residential', 'living_street', 'unclassified', 'tertiary']);

/**
 * Directed graph over the real road network, either for cars (lanes on the
 * right-hand side, one-way streets respected) or for pedestrians (footpaths
 * plus the pavements of quieter streets, walkable in both directions).
 */
export class RoadGraph {
  readonly positions: Point2[];
  readonly heights: number[];
  readonly outgoing: GraphEdge[][];
  readonly edges: GraphEdge[] = [];
  private grid: Map<string, GraphEdge[]> | undefined;
  private static readonly CELL = 50;

  constructor(network: RoadNetwork, mode: 'drive' | 'walk') {
    this.positions = network.nodes.map(([east, north]) => [east, north]);
    this.heights = network.nodes.map(([, , up]) => up);
    this.outgoing = network.nodes.map(() => []);

    for (const way of network.ways) {
      const half = HALF_WIDTH[way.kind] ?? 2;
      let forwardOffset: number;
      let bothWays: boolean;
      let limit: number;

      if (mode === 'drive') {
        if (!DRIVABLE.has(way.kind)) continue;
        bothWays = !way.oneway;
        // Two-way streets: keep right, but stay clear of cars parked half on the pavement.
        forwardOffset = bothWays ? Math.min(half / 2, 1.4) : 0;
        limit = (way.maxSpeed ?? DEFAULT_LIMIT_KMH[way.kind] ?? 30) / 3.6;
      } else {
        if (WALK_PATHS.has(way.kind)) forwardOffset = 0;
        else if (WALK_STREETS.has(way.kind)) forwardOffset = half + 1.5;
        else continue;
        bothWays = true;
        limit = 1.4;
      }

      for (let k = 0; k < way.nodes.length - 1; k++) {
        const a = way.nodes[k] as number;
        const b = way.nodes[k + 1] as number;
        if (a === b) continue;
        this.add(a, b, way.kind, limit, forwardOffset);
        if (bothWays) this.add(b, a, way.kind, limit, forwardOffset);
      }
    }
  }

  /** Nodes where more than two edges meet (junctions), counted over both directions. */
  degree(node: number): number {
    return this.outgoing[node]?.length ?? 0;
  }

  /**
   * Choose the next edge after arriving at `edge.to`: prefer carrying on
   * roughly straight, avoid turning back unless it is a dead end.
   */
  nextEdge(edge: GraphEdge, random: () => number): GraphEdge | undefined {
    const options = this.outgoing[edge.to] ?? [];
    if (options.length === 0) return undefined;
    const forward = options.filter((option) => option.to !== edge.from);
    if (forward.length === 0) return options[0];

    const inDirection = this.direction(edge);
    let total = 0;
    const weights = forward.map((option) => {
      const out = this.direction(option);
      const straightness = inDirection[0] * out[0] + inDirection[1] * out[1]; // -1 … 1
      const weight = 0.35 + Math.max(straightness, 0) * 1.5 + (option.kind === edge.kind ? 0.5 : 0);
      total += weight;
      return weight;
    });
    let pick = random() * total;
    for (const [index, option] of forward.entries()) {
      pick -= weights[index] as number;
      if (pick <= 0) return option;
    }
    return forward[forward.length - 1];
  }

  /** Edges whose midpoint lies within `radius` metres of a point (via a coarse grid). */
  edgesNear(east: number, north: number, radius: number): GraphEdge[] {
    const grid = this.buildGrid();
    const cell = RoadGraph.CELL;
    const result: GraphEdge[] = [];
    const c0 = Math.floor((east - radius) / cell);
    const c1 = Math.floor((east + radius) / cell);
    const r0 = Math.floor((north - radius) / cell);
    const r1 = Math.floor((north + radius) / cell);
    for (let c = c0; c <= c1; c++) {
      for (let r = r0; r <= r1; r++) {
        for (const edge of grid.get(`${c}:${r}`) ?? []) {
          const [me, mn] = this.midpoint(edge);
          if (Math.hypot(me - east, mn - north) <= radius) result.push(edge);
        }
      }
    }
    return result;
  }

  midpoint(edge: GraphEdge): Point2 {
    const a = this.positions[edge.from] as Point2;
    const b = this.positions[edge.to] as Point2;
    return [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2];
  }

  private buildGrid(): Map<string, GraphEdge[]> {
    if (this.grid) return this.grid;
    const grid = new Map<string, GraphEdge[]>();
    for (const edge of this.edges) {
      const [me, mn] = this.midpoint(edge);
      const key = `${Math.floor(me / RoadGraph.CELL)}:${Math.floor(mn / RoadGraph.CELL)}`;
      let list = grid.get(key);
      if (!list) grid.set(key, (list = []));
      list.push(edge);
    }
    this.grid = grid;
    return grid;
  }

  direction(edge: GraphEdge): Point2 {
    const a = this.positions[edge.from] as Point2;
    const b = this.positions[edge.to] as Point2;
    return [(b[0] - a[0]) / edge.length, (b[1] - a[1]) / edge.length];
  }

  private add(from: number, to: number, kind: string, speedLimit: number, offset: number): void {
    const a = this.positions[from];
    const b = this.positions[to];
    if (!a || !b) return;
    const length = Math.hypot(b[0] - a[0], b[1] - a[1]);
    if (length < 0.5) return;
    const edge: GraphEdge = { from, to, kind, length, speedLimit, offset };
    this.outgoing[from]?.push(edge);
    this.edges.push(edge);
  }
}
