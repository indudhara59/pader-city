/**
 * Turns an LoD2 building plus OpenStreetMap context into the facade
 * description the game builds detailed walls from: which walls face a street,
 * which are covered by a neighbour, how many storeys fit, the architectural
 * style, and colours.
 */
import type {
  FacadeBuilding,
  FacadeMaterial,
  FacadeStyle,
  FacadeWall,
} from '../../../src/world/facadeFormat';
import { photoToAlbedo } from '../../../src/world/colour';
import type { CityBuilding, BuildingAttributes } from './citygml';
import { pointInPolygon } from './features';
import { hashString } from './meshBuilder';
import type { OsmArea, OsmPoint, OsmWay } from './osm';

export type Point = [number, number];

export interface Origin {
  easting: number;
  northing: number;
  height: number;
}

export interface LocalWall {
  /** Index of the source polygon in building.polygons. */
  polygon: number;
  /** Flat local [east, north, up, ...], without the closing point. */
  ring: number[];
  /** Outward horizontal unit normal. */
  normal: Point;
  /** Horizontal length of the wall's base. */
  length: number;
  bottom: number;
  top: number;
  /** Horizontal centre of the wall. */
  mid: Point;
}

const toLocal = (ring: number[], origin: Origin): number[] => {
  const out: number[] = [];
  // Drop the closing point when it repeats the first.
  let count = ring.length / 3;
  if (
    count > 1 &&
    ring[0] === ring[ring.length - 3] &&
    ring[1] === ring[ring.length - 2] &&
    ring[2] === ring[ring.length - 1]
  )
    count--;
  for (let k = 0; k < count; k++) {
    out.push(
      round2((ring[k * 3] as number) - origin.easting),
      round2((ring[k * 3 + 1] as number) - origin.northing),
      round2((ring[k * 3 + 2] as number) - origin.height),
    );
  }
  return out;
};

/** Newell normal of a planar 3D ring (flat [x, y, z, ...]). */
export function ringNormal(ring: number[]): [number, number, number] {
  let nx = 0;
  let ny = 0;
  let nz = 0;
  const count = ring.length / 3;
  for (let i = 0; i < count; i++) {
    const j = (i + 1) % count;
    const [x1, y1, z1] = [ring[i * 3] as number, ring[i * 3 + 1] as number, ring[i * 3 + 2] as number];
    const [x2, y2, z2] = [ring[j * 3] as number, ring[j * 3 + 1] as number, ring[j * 3 + 2] as number];
    nx += (y1 - y2) * (z1 + z2);
    ny += (z1 - z2) * (x1 + x2);
    nz += (x1 - x2) * (y1 + y2);
  }
  const length = Math.hypot(nx, ny, nz);
  return length > 0 ? [nx / length, ny / length, nz / length] : [0, 0, 0];
}

/** Walls whose corners stray further than this from their plane are not flat enough for facades. */
export const MAX_WALL_BEND = 0.12;

const meanEOf = (ring: number[]) => {
  let sum = 0;
  for (let k = 0; k < ring.length; k += 3) sum += ring[k] as number;
  return sum / (ring.length / 3);
};
const meanNOf = (ring: number[]) => {
  let sum = 0;
  for (let k = 1; k < ring.length; k += 3) sum += ring[k] as number;
  return sum / (ring.length / 3);
};

/** Flat vertical walls of a building in local coordinates, with their outward normals as stored. */
export function localWalls(building: CityBuilding, origin: Origin): LocalWall[] {
  const walls: LocalWall[] = [];
  for (const [index, polygon] of building.polygons.entries()) {
    if (polygon.kind !== 'wall') continue;
    const exterior = polygon.rings[0];
    if (!exterior) continue;
    const ring = toLocal(exterior, origin);
    if (ring.length < 9) continue;
    const [nx, ny, nz] = ringNormal(ring);
    const horizontal = Math.hypot(nx, ny);
    if (horizontal < 0.9 || Math.abs(nz) > 0.3) continue; // not a vertical wall
    const normal: Point = [nx / horizontal, ny / horizontal];
    // Extent along the wall (tangent = normal rotated by 90°) and in height.
    const tangent: Point = [-normal[1], normal[0]];
    let minT = Infinity;
    let maxT = -Infinity;
    let bottom = Infinity;
    let top = -Infinity;
    let sumE = 0;
    let sumN = 0;
    const count = ring.length / 3;
    for (let k = 0; k < count; k++) {
      const e = ring[k * 3] as number;
      const n = ring[k * 3 + 1] as number;
      const u = ring[k * 3 + 2] as number;
      const t = e * tangent[0] + n * tangent[1];
      minT = Math.min(minT, t);
      maxT = Math.max(maxT, t);
      bottom = Math.min(bottom, u);
      top = Math.max(top, u);
      sumE += e;
      sumN += n;
    }
    const length = maxT - minT;
    if (length < 0.02 || top - bottom < 0.02) continue;
    // Facades are generated in the wall's plane; walls that bend round a corner
    // (several facets in one polygon) are left to the plain mesh.
    const offset0 = meanEOf(ring) * normal[0] + meanNOf(ring) * normal[1];
    let bend = 0;
    for (let k = 0; k < count; k++) {
      const d = (ring[k * 3] as number) * normal[0] + (ring[k * 3 + 1] as number) * normal[1] - offset0;
      bend = Math.max(bend, Math.abs(d));
    }
    if (bend > MAX_WALL_BEND) continue;
    // Centre of the wall's base line (the ring centroid is biased by gables).
    const centre = (minT + maxT) / 2;
    const meanE = sumE / count;
    const meanN = sumN / count;
    const offset = meanE * normal[0] + meanN * normal[1];
    const mid: Point = [tangent[0] * centre + normal[0] * offset, tangent[1] * centre + normal[1] * offset];
    walls.push({ polygon: index, ring, normal, length, bottom, top, mid });
  }
  return walls;
}

/** Footprint polygons in local east/north: the ground surfaces, or the roof outlines as a fallback. */
export function footprintOf(building: CityBuilding, origin: Origin): Point[][] {
  const rings =
    building.footprint.length > 0
      ? building.footprint
      : building.polygons.filter((p) => p.kind === 'roof').flatMap((p) => p.rings.slice(0, 1));
  return rings.map((ring) => {
    const local = toLocal(ring, origin);
    const points: Point[] = [];
    for (let k = 0; k < local.length; k += 3) points.push([local[k] as number, local[k + 1] as number]);
    return points;
  });
}

/** Lowest wall point, eave height (lowest roof edge) and highest point, in local metres. */
export function heightsOf(
  building: CityBuilding,
  origin: Origin,
): { groundUp: number; eaveUp: number; topUp: number } {
  let groundUp = Infinity;
  let eaveUp = Infinity;
  let topUp = -Infinity;
  for (const polygon of building.polygons) {
    for (const ring of polygon.rings.slice(0, 1)) {
      for (let k = 2; k < ring.length; k += 3) {
        const up = (ring[k] as number) - origin.height;
        topUp = Math.max(topUp, up);
        if (polygon.kind === 'wall') groundUp = Math.min(groundUp, up);
        else eaveUp = Math.min(eaveUp, up);
      }
    }
  }
  if (!Number.isFinite(groundUp)) groundUp = topUp;
  if (!Number.isFinite(eaveUp)) eaveUp = topUp;
  return { groundUp, eaveUp: Math.max(eaveUp, groundUp + 2), topUp };
}

export function polygonArea(polygon: Point[]): number {
  let area = 0;
  for (let i = 0, j = polygon.length - 1; i < polygon.length; j = i++) {
    const a = polygon[i] as Point;
    const b = polygon[j] as Point;
    area += (b[0] - a[0]) * (b[1] + a[1]);
  }
  return Math.abs(area / 2);
}

export function polygonCentroid(polygons: Point[][]): Point {
  let e = 0;
  let n = 0;
  let count = 0;
  for (const polygon of polygons)
    for (const [x, y] of polygon) {
      e += x;
      n += y;
      count++;
    }
  return count > 0 ? [e / count, n / count] : [0, 0];
}

// ------------------------------------------------------------------ spatial indexes

interface Cell<T> {
  items: T[];
}

/** Uniform grid over bounding boxes. */
class Grid<T> {
  private readonly cells = new Map<string, Cell<T>>();
  constructor(private readonly size: number) {}

  add(item: T, minX: number, minY: number, maxX: number, maxY: number): void {
    for (let cx = Math.floor(minX / this.size); cx <= Math.floor(maxX / this.size); cx++)
      for (let cy = Math.floor(minY / this.size); cy <= Math.floor(maxY / this.size); cy++) {
        const key = `${cx}:${cy}`;
        let cell = this.cells.get(key);
        if (!cell) this.cells.set(key, (cell = { items: [] }));
        cell.items.push(item);
      }
  }

  at(x: number, y: number): readonly T[] {
    return this.cells.get(`${Math.floor(x / this.size)}:${Math.floor(y / this.size)}`)?.items ?? [];
  }
}

const bounds = (points: Point[]) => {
  let minX = Infinity;
  let minY = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;
  for (const [x, y] of points) {
    minX = Math.min(minX, x);
    minY = Math.min(minY, y);
    maxX = Math.max(maxX, x);
    maxY = Math.max(maxY, y);
  }
  return [minX, minY, maxX, maxY] as const;
};

/** Footprints of all buildings, to find walls shared with (or hidden by) a neighbour. */
export class FootprintIndex {
  private readonly grid = new Grid<{ owner: number; polygon: Point[]; eaveUp: number }>(25);

  add(owner: number, polygon: Point[], eaveUp: number): void {
    if (polygon.length < 3) return;
    const [minX, minY, maxX, maxY] = bounds(polygon);
    this.grid.add({ owner, polygon, eaveUp }, minX, minY, maxX, maxY);
  }

  /** The building (other than `exclude`) whose footprint contains p, with its eave height. */
  ownerAt(p: Point, exclude?: number): { owner: number; eaveUp: number } | undefined {
    for (const item of this.grid.at(p[0], p[1])) {
      if (item.owner !== exclude && pointInPolygon(p, item.polygon))
        return { owner: item.owner, eaveUp: item.eaveUp };
    }
    return undefined;
  }

  contains(p: Point, owner: number): boolean {
    return this.grid.at(p[0], p[1]).some((item) => item.owner === owner && pointInPolygon(p, item.polygon));
  }
}

/** Half widths (m) of streets and paths by OSM highway class. */
const STREET_HALF_WIDTH: Record<string, number> = {
  motorway: 6,
  trunk: 5.5,
  primary: 5,
  secondary: 4.5,
  tertiary: 4,
  unclassified: 3,
  residential: 3,
  living_street: 3,
  service: 2,
  pedestrian: 4,
  footway: 1.5,
  path: 1,
  cycleway: 1,
  steps: 1.5,
};

/** Streets, paths and squares: what makes a wall a front facade. */
export class StreetIndex {
  private readonly segments = new Grid<{ a: Point; b: Point; half: number }>(20);
  private readonly squares = new Grid<Point[]>(40);

  constructor(ways: OsmWay[], areas: OsmArea[]) {
    for (const way of ways) {
      const kind = way.tags['highway'];
      const half = kind === undefined ? undefined : STREET_HALF_WIDTH[kind];
      if (half === undefined || way.tags['area'] === 'yes') continue;
      if (way.tags['tunnel'] && way.tags['tunnel'] !== 'no') continue;
      if (way.tags['indoor'] === 'yes') continue;
      for (let k = 1; k < way.points.length; k++) {
        const a = way.points[k - 1] as Point;
        const b = way.points[k] as Point;
        this.segments.add(
          { a, b, half },
          Math.min(a[0], b[0]) - half,
          Math.min(a[1], b[1]) - half,
          Math.max(a[0], b[0]) + half,
          Math.max(a[1], b[1]) + half,
        );
      }
    }
    for (const area of areas) {
      const tags = area.tags;
      const square =
        (tags['area'] === 'yes' && (tags['highway'] === 'pedestrian' || tags['highway'] === 'footway')) ||
        tags['place'] === 'square';
      if (!square) continue;
      for (const ring of area.outers) {
        const [minX, minY, maxX, maxY] = bounds(ring);
        this.squares.add(ring, minX, minY, maxX, maxY);
      }
    }
  }

  /** True if p is on a street or path (within its width plus `margin`) or on a square. */
  at(p: Point, margin = 1): boolean {
    for (const { a, b, half } of this.segments.at(p[0], p[1])) {
      if (distanceToSegment(p, a, b) <= half + margin) return true;
    }
    return this.squares.at(p[0], p[1]).some((ring) => pointInPolygon(p, ring));
  }
}

export function distanceToSegment(p: Point, a: Point, b: Point): number {
  const dx = b[0] - a[0];
  const dy = b[1] - a[1];
  const lengthSq = dx * dx + dy * dy;
  const t = lengthSq > 0 ? Math.max(0, Math.min(1, ((p[0] - a[0]) * dx + (p[1] - a[1]) * dy) / lengthSq)) : 0;
  return Math.hypot(p[0] - (a[0] + t * dx), p[1] - (a[1] + t * dy));
}

// ------------------------------------------------------------------ walls

/** How far (m) in front of a wall to look for a street before something else blocks the view. */
const STREET_SEARCH = [1.5, 4, 8, 13, 20, 28];

/**
 * Orient a wall outwards and find what is in front of it: a street (front
 * facade) and/or a neighbouring building covering it up to some height.
 * Returns undefined for walls inside the building (between its own parts).
 */
export function analyseWall(
  wall: LocalWall,
  owner: number,
  footprints: FootprintIndex,
  streets: StreetIndex,
  terrainAt?: (east: number, north: number) => number,
): FacadeWall | undefined {
  let normal = wall.normal;
  const probe = (distance: number, along = 0, n = normal): Point => {
    const tangent: Point = [-n[1], n[0]];
    return [
      wall.mid[0] + n[0] * distance + tangent[0] * along,
      wall.mid[1] + n[1] * distance + tangent[1] * along,
    ];
  };

  // Some source polygons are wound inwards: the outward side is outside the own footprint.
  const front = footprints.contains(probe(0.6), owner);
  const back = footprints.contains(probe(-0.6), owner);
  if (front && back) return undefined; // wall between two parts of the building
  if (front && !back) normal = [-normal[0], -normal[1]];

  // Covered by a neighbour where probes just in front land inside another building.
  const spread = Math.max(0, wall.length / 2 - 0.8);
  let covered = 0;
  let coveredUp = -Infinity;
  for (const along of [-spread * 0.7, 0, spread * 0.7]) {
    const neighbour = footprints.ownerAt(probe(0.6, along), owner);
    if (neighbour) {
      covered++;
      coveredUp = Math.max(coveredUp, neighbour.eaveUp);
    }
  }

  let street = false;
  if (covered < 2) {
    for (const distance of STREET_SEARCH) {
      const p = probe(distance);
      if (footprints.ownerAt(p, owner)) break;
      if (streets.at(p)) {
        street = true;
        break;
      }
    }
  }

  const result: FacadeWall = { ring: wall.ring, normal: [round3(normal[0]), round3(normal[1])], street };
  if (covered >= 2) result.coveredUp = round2(Math.min(coveredUp, wall.top));
  if (terrainAt) {
    // Highest ground just in front of the wall, sampled along its length.
    let ground = -Infinity;
    for (const along of [-spread, -spread / 2, 0, spread / 2, spread]) {
      const [e, n] = probe(0.8, along);
      const height = terrainAt(e, n);
      if (Number.isFinite(height)) ground = Math.max(ground, height);
    }
    if (Number.isFinite(ground) && ground > wall.bottom + 0.15) result.terrainUp = round2(ground);
  }
  return result;
}

// ------------------------------------------------------------------ classification

/** ALKIS Gebäudefunktion groups (Geobasis NRW LoD2 `bldg:function`). */
export function functionGroup(code: string | undefined): string {
  if (!code) return 'unknown';
  const [object, value] = code.split('_');
  const n = Number(value);
  if (object === '51009' || object === '51007' || object === '53001')
    return n === 1611 ? 'garage' : 'structure';
  if (object !== '31001' || !Number.isFinite(n)) return 'unknown';
  if (n >= 1000 && n < 1100) return 'residential';
  if (n >= 1100 && n < 2000) return 'mixed';
  if (n >= 2460 && n <= 2465) return 'garage';
  if (n >= 2000 && n < 3000)
    return n >= 2100 && n < 2200 ? 'industrial' : n >= 2500 ? 'utility' : 'commercial';
  // 3041 church, 3043 chapel, 3045 house of worship, 3046 mosque, 3047 temple;
  // 3044 parish hall and 3048 monastery are ordinary (if often historic) buildings.
  if ([3041, 3043, 3045, 3046, 3047].includes(n)) return 'religious';
  if (n >= 3040 && n < 3050) return 'culture';
  if (n >= 3010 && n < 3020) return 'administration';
  if (n >= 3020 && n < 3030) return 'education';
  if (n >= 3030 && n < 3040) return 'culture';
  if (n >= 3050 && n < 3060) return 'health';
  if (n >= 3000 && n < 4000) return 'public';
  return 'unknown';
}

const FLAT_ROOF = new Set(['1000']);

export interface StyleContext {
  attributes: BuildingAttributes;
  /** Tags of the OSM building outline containing this building, if any. */
  osm: Record<string, string>;
  /** Horizontal distance from the cathedral (local origin), in metres. */
  distanceToCentre: number;
  footprintArea: number;
  /** Height of the walls from ground to eaves. */
  wallHeight: number;
  /** Shops, cafés or offices mapped inside the footprint. */
  pointsOfInterest: number;
  /** Inside a landmark outline (place of worship, town hall). */
  landmark: boolean;
}

/** Radius of Paderborn's historic centre around the cathedral (inside the old town walls). */
export const OLD_TOWN_RADIUS = 650;

export function classifyStyle(ctx: StyleContext): FacadeStyle {
  const group = functionGroup(ctx.attributes.function);
  const osmBuilding = ctx.osm['building'] ?? '';
  const flat =
    FLAT_ROOF.has(ctx.attributes.roofType ?? '') || ['1000'].includes(ctx.attributes.roofType ?? '');

  if (group === 'religious' || ['church', 'cathedral', 'chapel'].includes(osmBuilding)) return 'church';
  if (group === 'garage' || ['garage', 'garages', 'carport', 'shed'].includes(osmBuilding)) return 'garage';
  if (ctx.footprintArea < 25 && ctx.wallHeight < 4) return 'garage';
  if (ctx.landmark || ctx.osm['amenity'] === 'townhall' || (group === 'culture' && !flat)) return 'civic';
  if (group === 'industrial' || group === 'utility' || ['industrial', 'warehouse'].includes(osmBuilding))
    return 'industrial';
  // Large flat commercial buildings are halls outside the centre, department stores inside it.
  if (
    group === 'commercial' &&
    flat &&
    ctx.footprintArea > 800 &&
    ctx.wallHeight < 12 &&
    ctx.distanceToCentre > OLD_TOWN_RADIUS
  )
    return 'industrial';
  if (flat) return 'modern';
  if (['education', 'health', 'administration'].includes(group) && ctx.wallHeight > 10) return 'modern';
  return ctx.distanceToCentre < OLD_TOWN_RADIUS ? 'oldtown' : 'house';
}

/** Whether the ground floor holds shops, cafés or offices. */
export function hasShops(ctx: StyleContext, style: FacadeStyle): boolean {
  if (style === 'garage' || style === 'church') return false;
  if (ctx.pointsOfInterest > 0) return true;
  const group = functionGroup(ctx.attributes.function);
  if (group === 'commercial') return style !== 'industrial';
  if (group === 'mixed') return ctx.distanceToCentre < 1200;
  const osmBuilding = ctx.osm['building'] ?? '';
  return ['retail', 'commercial', 'kiosk', 'supermarket'].includes(osmBuilding);
}

const MATERIAL_TAGS: Record<string, FacadeMaterial> = {
  brick: 'brick',
  plaster: 'plaster',
  stone: 'sandstone',
  sandstone: 'sandstone',
  concrete: 'concrete',
  glass: 'glass',
  metal: 'metal',
  steel: 'metal',
};

export function chooseMaterial(style: FacadeStyle, ctx: StyleContext, hash: number): FacadeMaterial {
  const tagged = MATERIAL_TAGS[ctx.osm['building:material'] ?? ''];
  if (tagged) return tagged;
  const roll = (hash % 1000) / 1000;
  switch (style) {
    case 'church':
    case 'civic':
      return 'sandstone';
    case 'industrial':
      return roll < 0.5 ? 'metal' : 'concrete';
    case 'garage':
      return roll < 0.6 ? 'plaster' : 'brick';
    case 'modern': {
      const group = functionGroup(ctx.attributes.function);
      const office = group === 'commercial' || group === 'administration';
      if (office && roll < 0.35) return 'glass';
      return roll < 0.75 ? 'concrete' : roll < 0.9 ? 'plaster' : 'brick';
    }
    case 'oldtown':
      return roll < 0.8 ? 'plaster' : roll < 0.92 ? 'sandstone' : 'brick';
    case 'house':
      return roll < 0.72 ? 'plaster' : 'brick';
  }
}

/** Typical storey heights (ground floor, upper floors) in metres. */
const STOREY_HEIGHTS: Record<FacadeStyle, [number, number]> = {
  house: [2.9, 2.8],
  oldtown: [3.4, 3.1],
  modern: [3.6, 3.3],
  industrial: [5, 4.5],
  garage: [2.6, 2.6],
  church: [6, 6],
  civic: [4.2, 3.8],
};

/** Fit whole storeys between ground and eaves, honouring OSM building:levels when it is plausible. */
export function storeyLayout(
  style: FacadeStyle,
  shop: boolean,
  wallHeight: number,
  osmLevels?: number,
): { storeys: number; groundFloorHeight: number; floorHeight: number } {
  const [typicalGround, typicalUpper] = STOREY_HEIGHTS[style];
  let ground = shop ? Math.max(typicalGround, 3.8) : typicalGround;
  if (style === 'church' || style === 'industrial' || style === 'garage' || wallHeight < ground + 1.5) {
    return {
      storeys: 1,
      groundFloorHeight: round2(Math.max(2, wallHeight)),
      floorHeight: round2(typicalUpper),
    };
  }
  let storeys = 1 + Math.max(0, Math.round((wallHeight - ground) / typicalUpper));
  if (osmLevels !== undefined && osmLevels >= 1) {
    const perFloor = wallHeight / osmLevels;
    if (perFloor > 2.4 && perFloor < 5) storeys = Math.round(osmLevels);
  }
  if (storeys === 1)
    return { storeys, groundFloorHeight: round2(wallHeight), floorHeight: round2(typicalUpper) };
  ground = Math.min(ground, wallHeight / storeys + 0.6);
  const floorHeight = (wallHeight - ground) / (storeys - 1);
  return { storeys, groundFloorHeight: round2(ground), floorHeight: round2(floorHeight) };
}

// ------------------------------------------------------------------ colours

/** Wall colours (sRGB) by material: Paderborn's light plaster, sandstone and red brick. */
const WALL_PALETTES: Record<FacadeMaterial, number[]> = {
  plaster: [
    0xf2ede3, 0xeae2d2, 0xe6dbc3, 0xf1e6c9, 0xe9d9b8, 0xdcd3c6, 0xf4f1ea, 0xe8cdb0, 0xd9c8a9, 0xcfd3d1,
  ],
  brick: [0x9a4a37, 0xa8573f, 0x8c4433, 0xb2664a, 0x7d3f31],
  sandstone: [0xd8c49b, 0xcfb98e, 0xe0cfaa, 0xc9b088],
  concrete: [0xc9c6bf, 0xbdbab3, 0xd4d1ca, 0xaeaba5],
  glass: [0x6f7f8c, 0x5f6f7c, 0x7a8894],
  metal: [0xa9adb0, 0x8f969b, 0xc4c6c4, 0x6c7f86],
};

const TRIM: Record<FacadeMaterial, number[]> = {
  plaster: [0xfaf8f3, 0xf2efe8, 0x3d3b39],
  brick: [0xefeadf, 0xd8c49b],
  sandstone: [0xc9b48c, 0xbfa77e],
  concrete: [0x3e4246, 0x5a5f63, 0xd9d9d6],
  glass: [0x2e3338, 0x4a5056],
  metal: [0x55595c, 0x3b3f42],
};

const NAMED_COLOURS: Record<string, number> = {
  white: 0xf2f0ea,
  beige: 0xe6d6b5,
  cream: 0xf1e6c9,
  yellow: 0xe9d38f,
  ochre: 0xd7b36a,
  orange: 0xd99a5b,
  pink: 0xe4c2b8,
  red: 0xa8473a,
  brown: 0x7b5a45,
  grey: 0xa9a9a4,
  gray: 0xa9a9a4,
  lightgrey: 0xcfcfca,
  darkgrey: 0x5f5f5c,
  black: 0x2f2f2f,
  blue: 0x7d93a8,
  green: 0x8fa58a,
};

/** Parse an OSM colour value (#rrggbb, #rgb or a common name). */
export function parseOsmColour(value: string | undefined): number | undefined {
  if (!value) return undefined;
  const text = value.trim().toLowerCase();
  const hex6 = /^#?([0-9a-f]{6})$/.exec(text);
  if (hex6?.[1]) return parseInt(hex6[1], 16);
  const hex3 = /^#([0-9a-f]{3})$/.exec(text);
  if (hex3?.[1]) {
    const [r, g, b] = Array.from(hex3[1], (c) => parseInt(c + c, 16));
    return ((r ?? 0) << 16) | ((g ?? 0) << 8) | (b ?? 0);
  }
  return NAMED_COLOURS[text.replace(/[\s_-]/g, '')];
}

export function wallColour(material: FacadeMaterial, hash: number, osm: Record<string, string>): number {
  const tagged = parseOsmColour(osm['building:colour']);
  if (tagged !== undefined) return tagged;
  const palette = WALL_PALETTES[material];
  return palette[(hash >>> 4) % palette.length] as number;
}

export function trimColour(material: FacadeMaterial, hash: number): number {
  const palette = TRIM[material];
  return palette[(hash >>> 12) % palette.length] as number;
}

/** Roof colour when it could not be measured from the aerial photo. */
export function fallbackRoofColour(style: FacadeStyle, flat: boolean, hash: number): number {
  if (style === 'church' || style === 'civic') return 0x4e535a;
  const palette = flat ? [0x6f6c68, 0x5c5a57, 0x7a766f] : [0x6e3328, 0x7d3d2c, 0x45464a, 0x5a3b31];
  return palette[(hash >>> 8) % palette.length] as number;
}

// ------------------------------------------------------------------ OSM context

/** OSM building outlines and points of interest, looked up by position. */
export class OsmBuildings {
  private readonly outlines = new Grid<{ ring: Point[]; tags: Record<string, string> }>(30);
  private readonly pois = new Grid<Point>(30);

  constructor(areas: OsmArea[], points: OsmPoint[]) {
    for (const area of areas) {
      if (!area.tags['building'] && !area.tags['building:part']) continue;
      for (const ring of area.outers) {
        const [minX, minY, maxX, maxY] = bounds(ring);
        this.outlines.add({ ring, tags: area.tags }, minX, minY, maxX, maxY);
      }
    }
    for (const point of points) {
      const tags = point.tags;
      if (!tags['shop'] && !tags['office'] && !tags['amenity']) continue;
      if (tags['amenity'] === 'bench' || tags['amenity'] === 'bicycle_parking') continue;
      this.pois.add(point.point, point.point[0], point.point[1], point.point[0], point.point[1]);
    }
  }

  /** Tags of the OSM building containing p (building outlines win over building parts). */
  tagsAt(p: Point): Record<string, string> {
    let part: Record<string, string> | undefined;
    for (const { ring, tags } of this.outlines.at(p[0], p[1])) {
      if (!pointInPolygon(p, ring)) continue;
      if (tags['building']) return tags;
      part ??= tags;
    }
    return part ?? {};
  }

  /** Number of shops, offices and amenities inside any of the footprint polygons. */
  pointsInside(footprint: Point[][]): number {
    let count = 0;
    const seen = new Set<Point>();
    for (const polygon of footprint) {
      const [minX, minY, maxX, maxY] = bounds(polygon);
      for (let x = Math.floor(minX / 30) * 30; x <= maxX; x += 30)
        for (let y = Math.floor(minY / 30) * 30; y <= maxY; y += 30)
          for (const p of this.pois.at(x, y)) {
            if (seen.has(p)) continue;
            seen.add(p);
            if (pointInPolygon(p, polygon)) count++;
          }
    }
    return count;
  }
}

// ------------------------------------------------------------------ assembly

export interface AnalysisInput {
  building: CityBuilding;
  owner: number;
  origin: Origin;
  footprint: Point[][];
  heights: { groundUp: number; eaveUp: number; topUp: number };
  footprints: FootprintIndex;
  streets: StreetIndex;
  osm: OsmBuildings;
  landmark: boolean;
  /** Terrain height (local up) at a position, to keep openings above the ground on slopes. */
  terrainAt?: (east: number, north: number) => number;
  /** Roof colour as measured in the aerial photo (sRGB), if there was one; converted to albedo here. */
  roofColour?: number;
}

/**
 * Facade description of a building, plus the indices of the wall polygons it
 * covers; the rest (sloped walls, walls between the building's own parts) is
 * drawn plainly.
 */
export function analyseBuilding(input: AnalysisInput): {
  facade: FacadeBuilding;
  facadePolygons: Set<number>;
} {
  const { building, footprint, heights } = input;
  const hash = hashString(building.id);
  const centre = polygonCentroid(footprint);
  const osmTags = input.osm.tagsAt(centre);
  const ctx: StyleContext = {
    attributes: building.attributes,
    osm: osmTags,
    distanceToCentre: Math.hypot(centre[0], centre[1]),
    footprintArea: footprint.reduce((sum, polygon) => sum + polygonArea(polygon), 0),
    wallHeight: heights.eaveUp - heights.groundUp,
    pointsOfInterest: input.osm.pointsInside(footprint),
    landmark: input.landmark,
  };
  const style = classifyStyle(ctx);
  const shop = hasShops(ctx, style);
  const material = chooseMaterial(style, ctx, hash);
  const levels = Number(osmTags['building:levels']);
  const layout = storeyLayout(style, shop, ctx.wallHeight, Number.isFinite(levels) ? levels : undefined);
  const flat = FLAT_ROOF.has(building.attributes.roofType ?? '');

  const walls: FacadeWall[] = [];
  const facadePolygons = new Set<number>();
  for (const wall of localWalls(building, input.origin)) {
    const analysed = analyseWall(wall, input.owner, input.footprints, input.streets, input.terrainAt);
    if (!analysed) continue;
    walls.push(analysed);
    facadePolygons.add(wall.polygon);
  }

  const { street, houseNumber } = building.attributes;
  const facade: FacadeBuilding = {
    id: building.id,
    style,
    material,
    wallColor: wallColour(material, hash, osmTags),
    // Measured from the aerial photo first: OSM roof:colour is usually a coarse "red" or "grey".
    roofColor:
      (input.roofColour !== undefined ? photoToAlbedo(input.roofColour) : undefined) ??
      parseOsmColour(osmTags['roof:colour']) ??
      fallbackRoofColour(style, flat, hash),
    trimColor: trimColour(material, hash),
    groundUp: round2(heights.groundUp),
    eaveUp: round2(heights.eaveUp),
    ...layout,
    shop,
    ...(street ? { address: houseNumber ? `${street} ${houseNumber}` : street } : {}),
    walls,
  };
  return { facade, facadePolygons };
}

function round2(value: number): number {
  return Math.round(value * 100) / 100;
}

function round3(value: number): number {
  return Math.round(value * 1000) / 1000;
}
