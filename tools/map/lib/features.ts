import { createRandom } from '../../../src/core/random';
import type { FurnitureKind, MapFeatures } from '../../../src/world/mapFormat';
import { insideArea } from './geo';
import type { Heightfield } from './heightfield';
import type { OsmArea, OsmPoint, OsmWay } from './osm';
import { densify, roadStyle } from './overlays';

type Point = [number, number];

/** Is `p` inside the polygon (even-odd rule)? */
export function pointInPolygon(p: Point, polygon: Point[]): boolean {
  let inside = false;
  for (let i = 0, j = polygon.length - 1; i < polygon.length; j = i++) {
    const a = polygon[i] as Point;
    const b = polygon[j] as Point;
    if (a[1] > p[1] !== b[1] > p[1] && p[0] < ((b[0] - a[0]) * (p[1] - a[1])) / (b[1] - a[1]) + a[0]) {
      inside = !inside;
    }
  }
  return inside;
}

function polygonArea(polygon: Point[]): number {
  let area = 0;
  for (let i = 0, j = polygon.length - 1; i < polygon.length; j = i++) {
    const a = polygon[i] as Point;
    const b = polygon[j] as Point;
    area += (b[0] + a[0]) * (b[1] - a[1]);
  }
  return Math.abs(area / 2);
}

/** Polygons bucketed on a grid for quick "is this point inside any of them" tests. */
export class PolygonIndex {
  private readonly cells = new Map<string, Point[][]>();

  constructor(private readonly cellSize = 40) {}

  add(polygon: Point[]): void {
    if (polygon.length < 3) return;
    let minX = Infinity;
    let minY = Infinity;
    let maxX = -Infinity;
    let maxY = -Infinity;
    for (const [x, y] of polygon) {
      minX = Math.min(minX, x);
      minY = Math.min(minY, y);
      maxX = Math.max(maxX, x);
      maxY = Math.max(maxY, y);
    }
    for (let cx = Math.floor(minX / this.cellSize); cx <= Math.floor(maxX / this.cellSize); cx++) {
      for (let cy = Math.floor(minY / this.cellSize); cy <= Math.floor(maxY / this.cellSize); cy++) {
        const key = `${cx}:${cy}`;
        let list = this.cells.get(key);
        if (!list) this.cells.set(key, (list = []));
        list.push(polygon);
      }
    }
  }

  contains(p: Point): boolean {
    const list = this.cells.get(`${Math.floor(p[0] / this.cellSize)}:${Math.floor(p[1] / this.cellSize)}`);
    return list?.some((polygon) => pointInPolygon(p, polygon)) ?? false;
  }
}

/** Road and path centre lines with their half widths, for keeping things off the carriageway. */
class RoadIndex {
  private readonly cells = new Map<string, { a: Point; b: Point; half: number }[]>();
  private readonly cellSize = 20;

  constructor(ways: OsmWay[]) {
    for (const way of ways) {
      const style = roadStyle(way.tags);
      if (!style) continue;
      const path = densify(way.points, this.cellSize / 2);
      for (let k = 0; k < path.length - 1; k++) {
        const a = path[k] as Point;
        const b = path[k + 1] as Point;
        const key = `${Math.floor(a[0] / this.cellSize)}:${Math.floor(a[1] / this.cellSize)}`;
        let list = this.cells.get(key);
        if (!list) this.cells.set(key, (list = []));
        list.push({ a, b, half: style.width / 2 });
      }
    }
  }

  /** Clearance from the edge of the nearest road surface (negative = on the road). */
  clearance(p: Point): number {
    const cx = Math.floor(p[0] / this.cellSize);
    const cy = Math.floor(p[1] / this.cellSize);
    let best = Infinity;
    for (let dx = -1; dx <= 1; dx++) {
      for (let dy = -1; dy <= 1; dy++) {
        for (const { a, b, half } of this.cells.get(`${cx + dx}:${cy + dy}`) ?? []) {
          best = Math.min(best, distanceToSegment(p, a, b) - half);
        }
      }
    }
    return best;
  }

  /** Heading (radians, 0 = north) of the nearest road segment and the side `p` is on. */
  nearest(p: Point): { heading: number; distance: number } | undefined {
    const cx = Math.floor(p[0] / this.cellSize);
    const cy = Math.floor(p[1] / this.cellSize);
    let best: { heading: number; distance: number } | undefined;
    for (let dx = -1; dx <= 1; dx++) {
      for (let dy = -1; dy <= 1; dy++) {
        for (const { a, b } of this.cells.get(`${cx + dx}:${cy + dy}`) ?? []) {
          const distance = distanceToSegment(p, a, b);
          if (!best || distance < best.distance) {
            best = { heading: Math.atan2(-(b[0] - a[0]), b[1] - a[1]), distance };
          }
        }
      }
    }
    return best;
  }
}

function distanceToSegment(p: Point, a: Point, b: Point): number {
  const dx = b[0] - a[0];
  const dy = b[1] - a[1];
  const lengthSq = dx * dx + dy * dy;
  const t = lengthSq > 0 ? Math.min(Math.max(((p[0] - a[0]) * dx + (p[1] - a[1]) * dy) / lengthSq, 0), 1) : 0;
  return Math.hypot(p[0] - (a[0] + dx * t), p[1] - (a[1] + dy * t));
}

/** Trees per square metre by kind of green space (natural woodland is dense, lawns sparse). */
const DENSITY: { match: (tags: Record<string, string>) => boolean; perM2: number; conifers: number }[] = [
  { match: (t) => t['natural'] === 'wood' || t['landuse'] === 'forest', perM2: 1 / 45, conifers: 0.35 },
  { match: (t) => t['leisure'] === 'park' || t['landuse'] === 'cemetery', perM2: 1 / 230, conifers: 0.12 },
  { match: (t) => t['leisure'] === 'garden', perM2: 1 / 300, conifers: 0.1 },
  { match: (t) => t['natural'] === 'scrub', perM2: 1 / 120, conifers: 0.2 },
  {
    match: (t) => t['landuse'] === 'recreation_ground' || t['landuse'] === 'village_green',
    perM2: 1 / 500,
    conifers: 0.1,
  },
  { match: (t) => t['landuse'] === 'grass' || t['landuse'] === 'meadow', perM2: 1 / 650, conifers: 0.05 },
];

export const FEATURE_LIMITS = { trees: 14000, minTreeSpacing: 3.5 } as const;

/**
 * Trees (mapped single trees, tree rows, and trees scattered through parks
 * and woods) and street furniture (benches, bollards, bus stops). Nothing is
 * placed on roads, inside buildings or in water.
 */
export function buildFeatures(
  osm: { ways: OsmWay[]; areas: OsmArea[]; points: OsmPoint[] },
  buildings: PolygonIndex,
  terrain: Heightfield,
): MapFeatures {
  const random = createRandom(1404);
  const roads = new RoadIndex(osm.ways);
  const water = new PolygonIndex();
  for (const area of osm.areas)
    if (area.tags['natural'] === 'water') for (const ring of area.outers) water.add(ring);

  const trees: MapFeatures['trees'] = [];
  const grid = new Map<string, Point[]>();
  const spacing = FEATURE_LIMITS.minTreeSpacing;
  const free = (p: Point, roadClearance: number): boolean => {
    if (!insideArea(p[0], p[1], -2)) return false;
    if (roads.clearance(p) < roadClearance) return false;
    if (buildings.contains(p) || water.contains(p)) return false;
    const cx = Math.floor(p[0] / spacing);
    const cy = Math.floor(p[1] / spacing);
    for (let dx = -1; dx <= 1; dx++) {
      for (let dy = -1; dy <= 1; dy++) {
        for (const q of grid.get(`${cx + dx}:${cy + dy}`) ?? []) {
          if (Math.hypot(q[0] - p[0], q[1] - p[1]) < spacing) return false;
        }
      }
    }
    return true;
  };
  const plant = (p: Point, conifer: boolean, scale: number): void => {
    if (trees.length >= FEATURE_LIMITS.trees) return;
    const key = `${Math.floor(p[0] / spacing)}:${Math.floor(p[1] / spacing)}`;
    let list = grid.get(key);
    if (!list) grid.set(key, (list = []));
    list.push(p);
    trees.push([round(p[0]), round(p[1]), round(terrain.sample(p[0], p[1])), round(scale), conifer ? 1 : 0]);
  };

  // 1. Individually mapped trees (street trees are usually on the pavement, close to the road).
  for (const point of osm.points) {
    if (point.tags['natural'] !== 'tree') continue;
    if (free(point.point, 0.6)) {
      plant(point.point, point.tags['leaf_type'] === 'needleleaved', 0.85 + random() * 0.35);
    }
  }
  // 2. Tree rows (avenues).
  for (const way of osm.ways) {
    if (way.tags['natural'] !== 'tree_row') continue;
    for (const p of densify(way.points, 9)) if (free(p, 0.6)) plant(p, false, 0.85 + random() * 0.3);
  }
  // 3. Green spaces, scattered by density.
  for (const area of osm.areas) {
    const rule = DENSITY.find((r) => r.match(area.tags));
    if (!rule) continue;
    for (const ring of area.outers) {
      const count = Math.round(polygonArea(ring) * rule.perM2);
      let minX = Infinity;
      let minY = Infinity;
      let maxX = -Infinity;
      let maxY = -Infinity;
      for (const [x, y] of ring) {
        minX = Math.min(minX, x);
        minY = Math.min(minY, y);
        maxX = Math.max(maxX, x);
        maxY = Math.max(maxY, y);
      }
      for (let placed = 0, attempts = 0; placed < count && attempts < count * 6; attempts++) {
        const p: Point = [minX + random() * (maxX - minX), minY + random() * (maxY - minY)];
        if (!pointInPolygon(p, ring) || !free(p, 2)) continue;
        plant(p, random() < rule.conifers, 0.75 + random() * 0.5);
        placed++;
      }
    }
  }

  // Street furniture, aligned with the nearest road.
  const furniture: MapFeatures['furniture'] = [];
  for (const point of osm.points) {
    const kind = furnitureKind(point.tags);
    if (!kind || !insideArea(point.point[0], point.point[1])) continue;
    const [e, n] = point.point;
    const road = roads.nearest(point.point);
    furniture.push([kind, round(e), round(n), round(terrain.sample(e, n)), round(road?.heading ?? 0)]);
  }

  return { trees, furniture };
}

function furnitureKind(tags: Record<string, string>): FurnitureKind | undefined {
  if (tags['highway'] === 'bus_stop') return 'bus_stop';
  if (tags['amenity'] === 'bench') return 'bench';
  if (tags['barrier'] === 'bollard') return 'bollard';
  return undefined;
}

/** Buildings that get the landmark (stone and slate) look: churches and the town hall. */
export function isLandmark(tags: Record<string, string>): boolean {
  return (
    tags['amenity'] === 'place_of_worship' ||
    tags['amenity'] === 'townhall' ||
    ['cathedral', 'church', 'chapel'].includes(tags['building'] ?? '')
  );
}

const round = (value: number) => Math.round(value * 100) / 100;
