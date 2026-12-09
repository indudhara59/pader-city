import earcut from 'earcut';

export type Vec3 = [number, number, number];

/** Newell's method: robust normal of a (possibly non-planar) polygon ring. Not normalised. */
export function newellNormal(ring: number[]): Vec3 {
  let nx = 0;
  let ny = 0;
  let nz = 0;
  const count = ring.length / 3;
  for (let i = 0; i < count; i++) {
    const a = i * 3;
    const b = ((i + 1) % count) * 3;
    const ax = ring[a] as number;
    const ay = ring[a + 1] as number;
    const az = ring[a + 2] as number;
    const bx = ring[b] as number;
    const by = ring[b + 1] as number;
    const bz = ring[b + 2] as number;
    nx += (ay - by) * (az + bz);
    ny += (az - bz) * (ax + bx);
    nz += (ax - bx) * (ay + by);
  }
  return [nx, ny, nz];
}

export function normalize(v: Vec3): Vec3 {
  const length = Math.hypot(v[0], v[1], v[2]);
  return length > 0 ? [v[0] / length, v[1] / length, v[2] / length] : [0, 0, 1];
}

/** Drop the repeated closing vertex that GML rings carry. */
export function openRing(ring: number[]): number[] {
  const n = ring.length;
  if (n >= 6 && ring[0] === ring[n - 3] && ring[1] === ring[n - 2] && ring[2] === ring[n - 1]) {
    return ring.slice(0, n - 3);
  }
  return ring;
}

export interface TriangulatedPolygon {
  /** Flat xyz of all ring vertices (exterior then holes). */
  positions: number[];
  /** Triangle indices into positions, wound counter-clockwise around `normal`. */
  indices: number[];
  normal: Vec3;
  area: number;
}

/**
 * Triangulate a planar 3D polygon with holes by projecting it onto the
 * coordinate plane most perpendicular to its normal and running earcut.
 */
export function triangulatePolygon3D(rings: number[][]): TriangulatedPolygon | undefined {
  const opened = rings.map(openRing).filter((ring) => ring.length >= 9);
  const exterior = opened[0];
  if (!exterior) return undefined;

  const rawNormal = newellNormal(exterior);
  const area = Math.hypot(...rawNormal) / 2;
  if (area < 1e-4) return undefined;
  const normal = normalize(rawNormal);

  // Pick the two axes to keep.
  const ax = Math.abs(normal[0]);
  const ay = Math.abs(normal[1]);
  const az = Math.abs(normal[2]);
  const [u, v] = az >= ax && az >= ay ? [0, 1] : ax >= ay ? [1, 2] : [2, 0];

  const positions: number[] = [];
  const flat2d: number[] = [];
  const holes: number[] = [];
  for (const [index, ring] of opened.entries()) {
    if (index > 0) holes.push(positions.length / 3);
    for (let k = 0; k < ring.length; k += 3) {
      positions.push(ring[k] as number, ring[k + 1] as number, ring[k + 2] as number);
      flat2d.push(ring[k + u] as number, ring[k + v] as number);
    }
  }

  const indices = earcut(flat2d, holes.length > 0 ? holes : undefined, 2);
  if (indices.length === 0) return undefined;

  // earcut's winding depends on the projection; make triangles face along the normal.
  let facing = 0;
  for (let t = 0; t < indices.length; t += 3) {
    const tri = triangleNormal(
      positions,
      indices[t] as number,
      indices[t + 1] as number,
      indices[t + 2] as number,
    );
    facing += tri[0] * normal[0] + tri[1] * normal[1] + tri[2] * normal[2];
  }
  if (facing < 0) {
    for (let t = 0; t < indices.length; t += 3) {
      const swap = indices[t + 1] as number;
      indices[t + 1] = indices[t + 2] as number;
      indices[t + 2] = swap;
    }
  }

  return { positions, indices, normal, area };
}

function triangleNormal(p: number[], a: number, b: number, c: number): Vec3 {
  const ax = p[a * 3] as number;
  const ay = p[a * 3 + 1] as number;
  const az = p[a * 3 + 2] as number;
  const e1: Vec3 = [(p[b * 3] as number) - ax, (p[b * 3 + 1] as number) - ay, (p[b * 3 + 2] as number) - az];
  const e2: Vec3 = [(p[c * 3] as number) - ax, (p[c * 3 + 1] as number) - ay, (p[c * 3 + 2] as number) - az];
  return [e1[1] * e2[2] - e1[2] * e2[1], e1[2] * e2[0] - e1[0] * e2[2], e1[0] * e2[1] - e1[1] * e2[0]];
}

/** Triangulate a 2D polygon (rings of [x, y, x, y, ...]); returns indices into the concatenated rings. */
export function triangulate2D(rings: number[][]): { points: number[]; indices: number[] } {
  const points: number[] = [];
  const holes: number[] = [];
  for (const [index, ring] of rings.entries()) {
    if (index > 0) holes.push(points.length / 2);
    points.push(...ring);
  }
  return { points, indices: earcut(points, holes.length > 0 ? holes : undefined, 2) };
}
