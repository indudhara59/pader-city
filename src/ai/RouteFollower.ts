import type { GraphEdge, Point2, RoadGraph } from './RoadGraph';

/** Radius (m) over which corners between edges are rounded. */
const CORNER_RADIUS = 6;
/** Spacing (m) of the sampled path points. */
const STEP = 1;

/**
 * Follows a route through a RoadGraph as a smooth, densely sampled path.
 * Each edge is offset to its lane (or walking line), and consecutive edges
 * are joined with quadratic curves, so agents corner naturally instead of
 * snapping at junction nodes. Edges are chosen ahead of time so the path is
 * always known some distance in front of the agent.
 */
export class RouteFollower {
  /** Upcoming path points, starting just behind the agent. */
  private readonly points: Point2[] = [];
  /** Edge each path point belongs to (for junction checks). */
  private readonly pointEdges: GraphEdge[] = [];
  /** Distance travelled along the segment points[0] → points[1]. */
  private along = 0;

  /** Planned edges: [0] is the edge whose end corner is emitted next. */
  private readonly planned: GraphEdge[] = [];
  /** Start of the straight piece not yet emitted. */
  private pending: Point2;

  constructor(
    private readonly graph: RoadGraph,
    first: GraphEdge,
    /** Fraction along the first edge to start from. */
    startFraction: number,
    private readonly random: () => number,
    private readonly extraOffset = 0,
  ) {
    this.planned.push(first);
    const [a] = this.offsetLine(first);
    const dir = graph.direction(first);
    const distance = first.length * startFraction;
    this.pending = [a[0] + dir[0] * distance, a[1] + dir[1] * distance];
    this.points.push(this.pending);
    this.pointEdges.push(first);
    this.ensureAhead(40);
  }

  /** Current position (local east/north). */
  get position(): Point2 {
    const a = this.points[0] as Point2;
    const b = this.points[1] ?? a;
    const length = Math.hypot(b[0] - a[0], b[1] - a[1]) || 1;
    const t = Math.min(this.along / length, 1);
    return [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t];
  }

  /** Unit direction of travel (east/north). */
  get direction(): Point2 {
    return this.directionAt(0);
  }

  /** Edge currently being travelled. */
  get edge(): GraphEdge {
    return this.pointEdges[0] as GraphEdge;
  }

  /** Move `distance` metres along the route, planning further ahead as needed. */
  advance(distance: number): void {
    this.along += distance;
    for (;;) {
      const a = this.points[0];
      const b = this.points[1];
      if (!a || !b) break;
      const length = Math.hypot(b[0] - a[0], b[1] - a[1]);
      if (this.along < length) break;
      this.along -= length;
      this.points.shift();
      this.pointEdges.shift();
    }
    this.ensureAhead(40);
  }

  /** Point `ahead` metres further along the route (clamped to the planned path). */
  pointAt(ahead: number): Point2 {
    let remaining = ahead + this.along;
    for (let k = 0; k < this.points.length - 1; k++) {
      const a = this.points[k] as Point2;
      const b = this.points[k + 1] as Point2;
      const length = Math.hypot(b[0] - a[0], b[1] - a[1]);
      if (remaining <= length) {
        const t = length > 1e-6 ? remaining / length : 0;
        return [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t];
      }
      remaining -= length;
    }
    return this.points[this.points.length - 1] ?? [0, 0];
  }

  /** Direction at `ahead` metres in front of the current position. */
  directionAt(ahead: number): Point2 {
    let remaining = ahead + this.along;
    for (let k = 0; k < this.points.length - 1; k++) {
      const a = this.points[k] as Point2;
      const b = this.points[k + 1] as Point2;
      const length = Math.hypot(b[0] - a[0], b[1] - a[1]);
      if (remaining <= length || k === this.points.length - 2) {
        return length > 1e-6 ? [(b[0] - a[0]) / length, (b[1] - a[1]) / length] : [0, 1];
      }
      remaining -= length;
    }
    return [0, 1];
  }

  /**
   * Largest change of heading (radians) within the next `distance` metres;
   * used to slow down before corners.
   */
  turnAhead(distance: number): number {
    const now = this.directionAt(0);
    let max = 0;
    for (let d = 4; d <= distance; d += 4) {
      const later = this.directionAt(d);
      const dot = Math.min(Math.max(now[0] * later[0] + now[1] * later[1], -1), 1);
      max = Math.max(max, Math.acos(dot));
    }
    return max;
  }

  /**
   * Distance to the next junction node (degree > 2 in the graph) within
   * `maxDistance`, and the node index; undefined if none.
   */
  nextJunction(maxDistance: number): { node: number; distance: number } | undefined {
    let travelled = -this.along;
    for (let k = 0; k < this.points.length - 1; k++) {
      const edge = this.pointEdges[k] as GraphEdge;
      const next = this.pointEdges[k + 1] as GraphEdge;
      const a = this.points[k] as Point2;
      const b = this.points[k + 1] as Point2;
      travelled += Math.hypot(b[0] - a[0], b[1] - a[1]);
      if (travelled > maxDistance) return undefined;
      if (next !== edge && this.graph.degree(edge.to) > 2)
        return { node: edge.to, distance: Math.max(travelled, 0) };
    }
    return undefined;
  }

  private ensureAhead(distance: number): void {
    let ahead = -this.along;
    for (let k = 0; k < this.points.length - 1; k++) {
      const a = this.points[k] as Point2;
      const b = this.points[k + 1] as Point2;
      ahead += Math.hypot(b[0] - a[0], b[1] - a[1]);
    }
    let guard = 0;
    while (ahead < distance && guard++ < 50) {
      ahead += this.emitNext();
    }
  }

  /** Emit the straight part of planned[0] and the corner into planned[1]. Returns metres added. */
  private emitNext(): number {
    const current = this.planned[0] as GraphEdge;
    if (this.planned.length < 2) {
      const next = this.graph.nextEdge(current, this.random);
      if (!next) return this.emitDeadEnd(current);
      this.planned.push(next);
    }
    const next = this.planned[1] as GraphEdge;

    const [, b1] = this.offsetLine(current);
    const [a2] = this.offsetLine(next);
    const d1 = this.graph.direction(current);
    const d2 = this.graph.direction(next);
    const r1 = Math.min(CORNER_RADIUS, current.length / 2);
    const r2 = Math.min(CORNER_RADIUS, next.length / 2);
    const p1: Point2 = [b1[0] - d1[0] * r1, b1[1] - d1[1] * r1];
    const p2: Point2 = [a2[0] + d2[0] * r2, a2[1] + d2[1] * r2];

    // Control point: where the two lane lines meet, if they do so nearby.
    let control: Point2 = [(b1[0] + a2[0]) / 2, (b1[1] + a2[1]) / 2];
    const cross = d1[0] * d2[1] - d1[1] * d2[0];
    if (Math.abs(cross) > 0.05) {
      const t = ((a2[0] - b1[0]) * d2[1] - (a2[1] - b1[1]) * d2[0]) / cross;
      if (Math.abs(t) < CORNER_RADIUS * 2) control = [b1[0] + d1[0] * t, b1[1] + d1[1] * t];
    } else if (d1[0] * d2[0] + d1[1] * d2[1] < 0) {
      // Turning back (dead end): swing out in a loop.
      control = [b1[0] + d1[0] * 4, b1[1] + d1[1] * 4];
    }

    let added = this.emitLine(this.pending, p1, current);
    added += this.emitCurve(p1, control, p2, next);
    this.pending = p2;
    this.planned.shift();
    return added;
  }

  private emitDeadEnd(edge: GraphEdge): number {
    // No edges at all from here (isolated way): stop at the end of the edge.
    const [, b] = this.offsetLine(edge);
    const added = this.emitLine(this.pending, b, edge);
    this.pending = b;
    return added + 1000; // stop planning
  }

  private emitLine(from: Point2, to: Point2, edge: GraphEdge): number {
    const length = Math.hypot(to[0] - from[0], to[1] - from[1]);
    const steps = Math.max(1, Math.ceil(length / STEP));
    for (let s = 1; s <= steps; s++) {
      const t = s / steps;
      this.push([from[0] + (to[0] - from[0]) * t, from[1] + (to[1] - from[1]) * t], edge);
    }
    return length;
  }

  private emitCurve(p0: Point2, c: Point2, p1: Point2, edge: GraphEdge): number {
    const estimate = Math.hypot(c[0] - p0[0], c[1] - p0[1]) + Math.hypot(p1[0] - c[0], p1[1] - c[1]);
    const steps = Math.max(2, Math.ceil(estimate / STEP));
    let length = 0;
    let last = p0;
    for (let s = 1; s <= steps; s++) {
      const t = s / steps;
      const u = 1 - t;
      const point: Point2 = [
        u * u * p0[0] + 2 * u * t * c[0] + t * t * p1[0],
        u * u * p0[1] + 2 * u * t * c[1] + t * t * p1[1],
      ];
      length += Math.hypot(point[0] - last[0], point[1] - last[1]);
      last = point;
      this.push(point, edge);
    }
    return length;
  }

  private push(point: Point2, edge: GraphEdge): void {
    const last = this.points[this.points.length - 1];
    if (last && Math.hypot(point[0] - last[0], point[1] - last[1]) < 0.05) return;
    this.points.push(point);
    this.pointEdges.push(edge);
  }

  /** Start and end of an edge shifted to its lane (to the right of travel). */
  private offsetLine(edge: GraphEdge): [Point2, Point2] {
    const a = this.graph.positions[edge.from] as Point2;
    const b = this.graph.positions[edge.to] as Point2;
    const [de, dn] = this.graph.direction(edge);
    const offset = edge.offset + this.extraOffset;
    const re = dn * offset;
    const rn = -de * offset;
    return [
      [a[0] + re, a[1] + rn],
      [b[0] + re, b[1] + rn],
    ];
  }
}
