import type { ChunkMaterialName } from '../../../src/world/mapFormat';
import { chunkId } from '../../../src/world/mapFormat';
import { chunkOf, insideArea } from './geo';
import type { Heightfield } from './heightfield';
import type { ChunkGeometry } from './meshBuilder';
import type { OsmArea, OsmWay } from './osm';
import { triangulate2D } from './triangulate';

const UP: [number, number, number] = [0, 0, 1];

/** Height above the terrain per overlay so that roads draw over pavement, pavement over water. */
export const OVERLAY_OFFSET: Record<OverlayMaterial, number> = {
  water: 0.03,
  paving: 0.05,
  road: 0.08,
  marking: 0.1,
};

/** World-space texture scale (metres per texture repeat). */
const UV_SCALE: Record<OverlayMaterial, number> = { road: 6, paving: 2, water: 8, marking: 1 };

export type OverlayMaterial = 'road' | 'paving' | 'water' | 'marking';

export type ChunkLookup = (id: string) => ChunkGeometry;

const VEHICLE_WIDTH: Record<string, number> = {
  motorway: 11,
  trunk: 10,
  primary: 9,
  secondary: 8,
  tertiary: 7,
  motorway_link: 5,
  trunk_link: 5,
  primary_link: 5,
  secondary_link: 5,
  tertiary_link: 5,
  unclassified: 6,
  residential: 6,
  living_street: 5,
  road: 6,
  busway: 6,
  service: 3.5,
  cycleway: 2,
};

const PEDESTRIAN_WIDTH: Record<string, number> = {
  pedestrian: 6,
  footway: 2,
  steps: 2,
};

export interface RoadStyle {
  material: 'road' | 'paving';
  width: number;
}

/** How (and whether) an OSM highway is drawn. */
export function roadStyle(tags: Record<string, string>): RoadStyle | undefined {
  const kind = tags['highway'];
  if (!kind) return undefined;
  if (tags['area'] === 'yes') return undefined; // drawn as a polygon instead
  if (tags['tunnel'] && tags['tunnel'] !== 'no') return undefined;
  if (tags['indoor'] === 'yes' || tags['level'] === '-1') return undefined;

  const vehicle = VEHICLE_WIDTH[kind];
  if (vehicle !== undefined) {
    if (kind === 'service' && tags['service'] === 'parking_aisle') return { material: 'road', width: 3 };
    const lanes = Number(tags['lanes']);
    const width =
      Number.isFinite(lanes) && lanes > 0 && kind !== 'cycleway'
        ? Math.max(vehicle, lanes * 3.1 + 1)
        : vehicle;
    return { material: 'road', width };
  }
  const pedestrian = PEDESTRIAN_WIDTH[kind];
  if (pedestrian !== undefined) return { material: 'paving', width: pedestrian };
  return undefined;
}

const WATERWAY_WIDTH: Record<string, number> = { river: 7, canal: 5, stream: 2.5 };

/** Densify a polyline so no segment is longer than `maxLength` metres. */
export function densify(points: [number, number][], maxLength: number): [number, number][] {
  const out: [number, number][] = [];
  for (let k = 0; k < points.length - 1; k++) {
    const [ax, ay] = points[k] as [number, number];
    const [bx, by] = points[k + 1] as [number, number];
    const steps = Math.max(1, Math.ceil(Math.hypot(bx - ax, by - ay) / maxLength));
    for (let s = 0; s < steps; s++) out.push([ax + ((bx - ax) * s) / steps, ay + ((by - ay) * s) / steps]);
  }
  const last = points[points.length - 1];
  if (last) out.push(last);
  return out;
}

/**
 * Add a ribbon of the given width along a polyline, draped on the terrain.
 * The polyline is split into runs by chunk so every chunk owns its own piece.
 */
export function addRibbon(
  chunks: ChunkLookup,
  terrain: Heightfield,
  points: [number, number][],
  width: number,
  material: OverlayMaterial,
): void {
  const path = densify(points, Math.min(terrain.spacing, 2));
  if (path.length < 2) return;

  // Perpendiculars from the averaged direction at each point (smooth joins, no miter spikes).
  const perps: [number, number][] = path.map((_, k) => {
    const prev = path[Math.max(k - 1, 0)] as [number, number];
    const next = path[Math.min(k + 1, path.length - 1)] as [number, number];
    const dx = next[0] - prev[0];
    const dy = next[1] - prev[1];
    const length = Math.hypot(dx, dy) || 1;
    return [-dy / length, dx / length];
  });

  const half = width / 2;
  const offset = OVERLAY_OFFSET[material];
  const scale = UV_SCALE[material];

  let runChunk: string | undefined;
  let lastPair: [number, number] | undefined;
  for (let k = 0; k < path.length - 1; k++) {
    const a = path[k] as [number, number];
    const b = path[k + 1] as [number, number];
    const mid: [number, number] = [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2];
    if (!insideArea(mid[0], mid[1])) {
      runChunk = undefined;
      continue;
    }
    const { i, j } = chunkOf(mid[0], mid[1]);
    const id = chunkId(i, j);
    const part = chunks(id).part(material);

    const emit = (index: number): [number, number] => {
      const p = path[index] as [number, number];
      const n = perps[index] as [number, number];
      const left: [number, number] = [p[0] + n[0] * half, p[1] + n[1] * half];
      const right: [number, number] = [p[0] - n[0] * half, p[1] - n[1] * half];
      const l = part.vertex(left[0], left[1], terrain.sample(left[0], left[1]) + offset, UP, [
        left[0] / scale,
        left[1] / scale,
      ]);
      const r = part.vertex(right[0], right[1], terrain.sample(right[0], right[1]) + offset, UP, [
        right[0] / scale,
        right[1] / scale,
      ]);
      return [l, r];
    };

    const start: [number, number] = runChunk === id && lastPair ? lastPair : emit(k);
    const end = emit(k + 1);
    // left(a), right(a), left(b), right(b) — wound counter-clockwise seen from above.
    part.triangle(start[0], start[1], end[0]);
    part.triangle(end[0], start[1], end[1]);
    runChunk = id;
    lastPair = end;
  }
}

/**
 * Fill a polygon (local east/north rings) draped on the terrain. Large
 * triangles are subdivided so the surface follows the ground.
 */
export function addDrapedPolygon(
  chunks: ChunkLookup,
  terrain: Heightfield,
  rings: [number, number][][],
  material: 'paving' | 'water',
): void {
  const flatRings = rings.map((ring) => ring.flatMap(([e, n]) => [e, n]));
  const { points, indices } = triangulate2D(flatRings);
  const offset = OVERLAY_OFFSET[material];
  const scale = UV_SCALE[material];
  const maxEdge = terrain.spacing * 2;

  const emitTriangle = (
    a: [number, number],
    b: [number, number],
    c: [number, number],
    depth: number,
  ): void => {
    const ab = Math.hypot(b[0] - a[0], b[1] - a[1]);
    const bc = Math.hypot(c[0] - b[0], c[1] - b[1]);
    const ca = Math.hypot(a[0] - c[0], a[1] - c[1]);
    const longest = Math.max(ab, bc, ca);
    if (longest > maxEdge && depth < 14) {
      // Split the longest edge.
      if (longest === ab) {
        const m: [number, number] = [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2];
        emitTriangle(a, m, c, depth + 1);
        emitTriangle(m, b, c, depth + 1);
      } else if (longest === bc) {
        const m: [number, number] = [(b[0] + c[0]) / 2, (b[1] + c[1]) / 2];
        emitTriangle(a, b, m, depth + 1);
        emitTriangle(a, m, c, depth + 1);
      } else {
        const m: [number, number] = [(c[0] + a[0]) / 2, (c[1] + a[1]) / 2];
        emitTriangle(a, b, m, depth + 1);
        emitTriangle(m, b, c, depth + 1);
      }
      return;
    }
    const ce = (a[0] + b[0] + c[0]) / 3;
    const cn = (a[1] + b[1] + c[1]) / 3;
    if (!insideArea(ce, cn)) return;
    const { i, j } = chunkOf(ce, cn);
    const part = chunks(chunkId(i, j)).part(material);
    // Ensure counter-clockwise when seen from above (positive signed area in east/north).
    const cross = (b[0] - a[0]) * (c[1] - a[1]) - (b[1] - a[1]) * (c[0] - a[0]);
    const ordered = cross >= 0 ? [a, b, c] : [a, c, b];
    const ids = ordered.map(([e, n]) =>
      part.vertex(e, n, terrain.sample(e, n) + offset, UP, [e / scale, n / scale]),
    ) as [number, number, number];
    part.triangle(ids[0], ids[1], ids[2]);
  };

  for (let t = 0; t < indices.length; t += 3) {
    const pt = (index: number): [number, number] => [
      points[index * 2] as number,
      points[index * 2 + 1] as number,
    ];
    emitTriangle(pt(indices[t] as number), pt(indices[t + 1] as number), pt(indices[t + 2] as number), 0);
  }
}

export function addRoads(chunks: ChunkLookup, terrain: Heightfield, ways: OsmWay[]): number {
  let count = 0;
  const styled = ways
    .map((way) => ({ way, style: roadStyle(way.tags) }))
    .filter((entry): entry is { way: OsmWay; style: RoadStyle } => entry.style !== undefined);
  for (const { way, style } of styled) {
    addRibbon(chunks, terrain, way.points, style.width, style.material);
    count++;
  }
  return count;
}

export function addPedestrianAreas(chunks: ChunkLookup, terrain: Heightfield, areas: OsmArea[]): number {
  let count = 0;
  for (const area of areas) {
    const kind = area.tags['highway'];
    if (area.tags['area'] !== 'yes' || (kind !== 'pedestrian' && kind !== 'footway')) continue;
    for (const ring of area.outers) addDrapedPolygon(chunks, terrain, [ring], 'paving');
    count++;
  }
  return count;
}

export function addWater(
  chunks: ChunkLookup,
  terrain: Heightfield,
  ways: OsmWay[],
  areas: OsmArea[],
): number {
  let count = 0;
  for (const area of areas) {
    if (area.tags['natural'] !== 'water') continue;
    for (const ring of area.outers) addDrapedPolygon(chunks, terrain, [ring], 'water');
    count++;
  }
  for (const way of ways) {
    const width = WATERWAY_WIDTH[way.tags['waterway'] ?? ''];
    if (width === undefined || (way.tags['tunnel'] && way.tags['tunnel'] !== 'no')) continue;
    addRibbon(chunks, terrain, way.points, Number(way.tags['width']) || width, 'water');
    count++;
  }
  return count;
}

/** Draw order inside a chunk: ground overlays first, buildings last. */
export const MATERIAL_ORDER: ChunkMaterialName[] = [
  'water',
  'paving',
  'road',
  'marking',
  'wall',
  'roof',
  'stone',
  'slate',
];

/** Streets that get a dashed centre line (German "Leitlinie": 3 m dash, 6 m gap in towns). */
const CENTRE_LINE = new Set(['motorway', 'trunk', 'primary', 'secondary', 'tertiary']);

/** Shift a polyline sideways (positive = to the right of travel), keeping joins smooth. */
export function offsetPolyline(points: [number, number][], distance: number): [number, number][] {
  return points.map((p, k) => {
    const prev = points[Math.max(k - 1, 0)] as [number, number];
    const next = points[Math.min(k + 1, points.length - 1)] as [number, number];
    const dx = next[0] - prev[0];
    const dy = next[1] - prev[1];
    const length = Math.hypot(dx, dy) || 1;
    return [p[0] + (dy / length) * distance, p[1] - (dx / length) * distance];
  });
}

/** Cut a polyline into dashes of `dash` metres separated by `gap` metres. */
export function dashes(points: [number, number][], dash: number, gap: number): [number, number][][] {
  const result: [number, number][][] = [];
  let current: [number, number][] = [];
  let position = 0; // within the dash+gap period
  const period = dash + gap;
  for (let k = 0; k < points.length - 1; k++) {
    const a = points[k] as [number, number];
    const b = points[k + 1] as [number, number];
    const length = Math.hypot(b[0] - a[0], b[1] - a[1]);
    let travelled = 0;
    while (travelled < length) {
      const inDash = position < dash;
      const boundary = inDash ? dash - position : period - position;
      const step = Math.min(boundary, length - travelled);
      const t0 = travelled / length;
      const t1 = (travelled + step) / length;
      if (inDash) {
        if (current.length === 0) current.push([a[0] + (b[0] - a[0]) * t0, a[1] + (b[1] - a[1]) * t0]);
        current.push([a[0] + (b[0] - a[0]) * t1, a[1] + (b[1] - a[1]) * t1]);
      }
      travelled += step;
      position += step;
      if (inDash && position >= dash - 1e-9) {
        if (current.length > 1) result.push(current);
        current = [];
      }
      if (position >= period - 1e-9) position = 0;
    }
  }
  if (current.length > 1) result.push(current);
  return result;
}

/**
 * Dashed centre lines on main streets (kept clear of junctions) and zebra
 * crossings where OpenStreetMap marks a pedestrian crossing on a road.
 */
export function addRoadMarkings(
  chunks: ChunkLookup,
  terrain: Heightfield,
  ways: OsmWay[],
  crossings: { id: number; point: [number, number]; tags: Record<string, string> }[],
): { lines: number; zebras: number } {
  const roads = ways.filter((way) => roadStyle(way.tags)?.material === 'road');

  // Junctions: nodes used by three or more road ends/segments.
  const uses = new Map<number, number>();
  for (const way of roads) {
    way.nodeIds.forEach((id, k) => {
      const ends = k === 0 || k === way.nodeIds.length - 1 ? 1 : 2;
      uses.set(id, (uses.get(id) ?? 0) + ends);
    });
  }
  const junctions: [number, number][] = [];
  for (const way of roads) {
    way.nodeIds.forEach((id, k) => {
      if ((uses.get(id) ?? 0) >= 3) junctions.push(way.points[k] as [number, number]);
    });
  }
  const nearJunction = (p: [number, number]) =>
    junctions.some((j) => Math.hypot(j[0] - p[0], j[1] - p[1]) < 9);

  let lines = 0;
  for (const way of roads) {
    const style = roadStyle(way.tags);
    if (
      !style ||
      !CENTRE_LINE.has(way.tags['highway'] ?? '') ||
      way.tags['oneway'] === 'yes' ||
      style.width < 6.5
    ) {
      continue;
    }
    for (const dash of dashes(densify(way.points, 1), 3, 6)) {
      if (dash.some(nearJunction)) continue;
      addRibbon(chunks, terrain, dash, 0.12, 'marking');
      lines++;
    }
  }

  // Zebra crossings: white bars along the road, across its full width.
  const roadByNode = new Map<number, { way: OsmWay; index: number }>();
  for (const way of roads) way.nodeIds.forEach((id, index) => roadByNode.set(id, { way, index }));
  let zebras = 0;
  for (const crossing of crossings) {
    const kind = crossing.tags['crossing'] ?? '';
    const marked =
      kind === 'zebra' ||
      kind === 'marked' ||
      kind === 'uncontrolled' ||
      crossing.tags['crossing_ref'] === 'zebra';
    const road = roadByNode.get(crossing.id);
    if (!marked || !road) continue;
    const style = roadStyle(road.way.tags);
    if (!style) continue;
    const prev = road.way.points[Math.max(road.index - 1, 0)] as [number, number];
    const next = road.way.points[Math.min(road.index + 1, road.way.points.length - 1)] as [number, number];
    const length = Math.hypot(next[0] - prev[0], next[1] - prev[1]) || 1;
    const along: [number, number] = [(next[0] - prev[0]) / length, (next[1] - prev[1]) / length];
    const across: [number, number] = [along[1], -along[0]];
    const [ce, cn] = crossing.point;
    const half = style.width / 2 - 0.3;
    for (let offset = -half + 0.25; offset <= half - 0.25; offset += 1.0) {
      const bar: [number, number][] = [
        [ce + across[0] * offset - along[0] * 1.5, cn + across[1] * offset - along[1] * 1.5],
        [ce + across[0] * offset + along[0] * 1.5, cn + across[1] * offset + along[1] * 1.5],
      ];
      addRibbon(chunks, terrain, bar, 0.5, 'marking');
    }
    zebras++;
  }
  return { lines, zebras };
}
