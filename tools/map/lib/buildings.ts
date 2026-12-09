import type { CityBuilding } from './citygml';
import { hashString, hexToLinear, type ChunkGeometry } from './meshBuilder';
import { triangulatePolygon3D, type Vec3 } from './triangulate';

/** Texture repeat sizes in metres, matched by the game's procedural facade/roof textures. */
export const FACADE_BAY_WIDTH = 3.0;
export const FACADE_FLOOR_HEIGHT = 3.2;
export const ROOF_TILE_SIZE = 2.0;

// Light plaster, sandstone and brick tones typical for Paderborn's centre.
const FACADE_TINTS = [
  0xf1ece2, 0xe9dfcc, 0xe3d3b4, 0xd6c3a2, 0xcdbfa8, 0xf3e7c8, 0xb9a48a, 0xa65f47, 0xb0a79c,
];
const PITCHED_ROOF_TINTS = [0x5e2f27, 0x763a2b, 0x3d3c3f, 0x4a3a33, 0x87492f, 0x51302a];
const FLAT_ROOF_TINTS = [0x6f6c68, 0x5c5a57, 0x7a766f];
// Landmarks (churches, the town hall): sandstone walls and slate roofs.
const SANDSTONE_TINTS = [0xd9c59c, 0xcfb98f, 0xe2d2ad];
const SLATE_TINTS = [0x50555d, 0x464b52];

/** How a building is dressed: ordinary plaster and tiles, or a landmark in stone and slate. */
export type BuildingStyle = 'normal' | 'landmark';

export interface LocalTransform {
  easting: number;
  northing: number;
  height: number;
}

/** Centroid of a building in local east/north metres. */
export function buildingCentroid(building: CityBuilding, origin: LocalTransform): [number, number] {
  let e = 0;
  let n = 0;
  let count = 0;
  for (const polygon of building.polygons) {
    const ring = polygon.rings[0];
    if (!ring) continue;
    for (let k = 0; k < ring.length; k += 3) {
      e += (ring[k] as number) - origin.easting;
      n += (ring[k + 1] as number) - origin.northing;
      count++;
    }
  }
  return count > 0 ? [e / count, n / count] : [Number.NaN, Number.NaN];
}

/** Append one LoD2 building (walls and roofs) to a chunk. */
export function addBuilding(
  target: ChunkGeometry,
  building: CityBuilding,
  origin: LocalTransform,
  style: BuildingStyle = 'normal',
): void {
  const hash = hashString(building.id);
  const landmark = style === 'landmark';
  const facade = hexToLinear(
    landmark
      ? (SANDSTONE_TINTS[hash % SANDSTONE_TINTS.length] as number)
      : (FACADE_TINTS[hash % FACADE_TINTS.length] as number),
  );
  const pitched = hexToLinear(
    landmark
      ? (SLATE_TINTS[(hash >>> 8) % SLATE_TINTS.length] as number)
      : (PITCHED_ROOF_TINTS[(hash >>> 8) % PITCHED_ROOF_TINTS.length] as number),
  );
  const flat = landmark
    ? pitched
    : hexToLinear(FLAT_ROOF_TINTS[(hash >>> 16) % FLAT_ROOF_TINTS.length] as number);

  let groundUp = Infinity;
  for (const polygon of building.polygons) {
    for (const ring of polygon.rings) {
      for (let k = 2; k < ring.length; k += 3)
        groundUp = Math.min(groundUp, (ring[k] as number) - origin.height);
    }
  }

  for (const polygon of building.polygons) {
    const localRings = polygon.rings.map((ring) => {
      const out = new Array<number>(ring.length);
      for (let k = 0; k < ring.length; k += 3) {
        out[k] = (ring[k] as number) - origin.easting;
        out[k + 1] = (ring[k + 1] as number) - origin.northing;
        out[k + 2] = (ring[k + 2] as number) - origin.height;
      }
      return out;
    });
    const tri = triangulatePolygon3D(localRings);
    if (!tri) continue;

    let normal = tri.normal;
    let indices = tri.indices;
    // Roofs must face the sky; a few source polygons are wound the wrong way.
    if (polygon.kind === 'roof' && normal[2] < 0) {
      normal = [-normal[0], -normal[1], -normal[2]];
      indices = flipWinding(indices);
    }

    const isFlatRoof = polygon.kind === 'roof' && normal[2] > 0.97;
    const part = target.part(
      polygon.kind === 'roof' ? (landmark ? 'slate' : 'roof') : landmark ? 'stone' : 'wall',
    );
    const color = polygon.kind === 'wall' ? facade : isFlatRoof ? flat : pitched;

    // Horizontal tangent along the surface, and the in-plane "up" direction.
    let tangent: Vec3 = [-normal[1], normal[0], 0];
    const tangentLength = Math.hypot(tangent[0], tangent[1]);
    tangent = tangentLength > 1e-3 ? [tangent[0] / tangentLength, tangent[1] / tangentLength, 0] : [1, 0, 0];
    const bitangent: Vec3 = [
      normal[1] * tangent[2] - normal[2] * tangent[1],
      normal[2] * tangent[0] - normal[0] * tangent[2],
      normal[0] * tangent[1] - normal[1] * tangent[0],
    ];

    const base = part.vertexCount;
    const p = tri.positions;
    for (let k = 0; k < p.length; k += 3) {
      const e = p[k] as number;
      const n = p[k + 1] as number;
      const u = p[k + 2] as number;
      const along = e * tangent[0] + n * tangent[1];
      const uv: [number, number] =
        polygon.kind === 'wall'
          ? [along / FACADE_BAY_WIDTH, (u - groundUp) / FACADE_FLOOR_HEIGHT]
          : [
              along / ROOF_TILE_SIZE,
              (e * bitangent[0] + n * bitangent[1] + u * bitangent[2]) / ROOF_TILE_SIZE,
            ];
      part.vertex(e, n, u, normal, uv, color);
    }
    for (let t = 0; t < indices.length; t += 3) {
      part.triangle(
        base + (indices[t] as number),
        base + (indices[t + 1] as number),
        base + (indices[t + 2] as number),
      );
    }
  }
  target.buildings++;
}

function flipWinding(indices: number[]): number[] {
  const out = indices.slice();
  for (let t = 0; t < out.length; t += 3) {
    const swap = out[t + 1] as number;
    out[t + 1] = out[t + 2] as number;
    out[t + 2] = swap;
  }
  return out;
}

/** Outline of each roof polygon in local east/north, for keeping trees out of buildings. */
export function roofOutlines(building: CityBuilding, origin: LocalTransform): [number, number][][] {
  const outlines: [number, number][][] = [];
  for (const polygon of building.polygons) {
    if (polygon.kind !== 'roof') continue;
    const ring = polygon.rings[0];
    if (!ring) continue;
    const outline: [number, number][] = [];
    for (let k = 0; k < ring.length; k += 3) {
      outline.push([(ring[k] as number) - origin.easting, (ring[k + 1] as number) - origin.northing]);
    }
    outlines.push(outline);
  }
  return outlines;
}
