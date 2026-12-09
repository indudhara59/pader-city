import type { CityBuilding } from './citygml';
import { hexToLinear, type ChunkGeometry } from './meshBuilder';
import { triangulatePolygon3D, type Vec3 } from './triangulate';

/** Texture repeat sizes in metres, matched by the game's procedural facade/roof textures. */
export const FACADE_BAY_WIDTH = 3.0;
export const FACADE_FLOOR_HEIGHT = 3.2;
export const ROOF_TILE_SIZE = 2.0;

/** How a building is dressed: ordinary walls and tiles, or a landmark in stone and slate, in its own colours. */
export interface BuildingLook {
  landmark: boolean;
  /** sRGB 0xRRGGBB. */
  wallColor: number;
  roofColor: number;
}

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
  look: BuildingLook,
  /** Wall polygons the game can replace with detailed facades; other walls go to the 'wallplain' part. */
  facadePolygons?: ReadonlySet<number>,
): void {
  const landmark = look.landmark;
  const facade = hexToLinear(look.wallColor);
  const roofColour = hexToLinear(look.roofColor);

  let groundUp = Infinity;
  for (const polygon of building.polygons) {
    for (const ring of polygon.rings) {
      for (let k = 2; k < ring.length; k += 3)
        groundUp = Math.min(groundUp, (ring[k] as number) - origin.height);
    }
  }

  for (const [index, polygon] of building.polygons.entries()) {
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

    const plainWall = polygon.kind === 'wall' && facadePolygons !== undefined && !facadePolygons.has(index);
    const part = target.part(
      polygon.kind === 'roof'
        ? landmark
          ? 'slate'
          : 'roof'
        : plainWall
          ? 'wallplain'
          : landmark
            ? 'stone'
            : 'wall',
    );
    const color = polygon.kind === 'wall' ? facade : roofColour;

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
