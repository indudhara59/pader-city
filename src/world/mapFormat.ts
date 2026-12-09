/**
 * File formats produced by the map pipeline (tools/map) and read by the game.
 *
 * Coordinate conventions
 * ----------------------
 * Source data is in ETRS89 / UTM zone 32N (EPSG:25832), heights in DHHN2016.
 * Everything is stored relative to `manifest.origin` (near the cathedral):
 *
 *   east  = easting  - origin.easting    (metres)
 *   north = northing - origin.northing   (metres)
 *   up    = height   - origin.height     (metres)
 *
 * In three.js world space: x = east, y = up, z = -north (so -Z points north).
 */

export const MAP_FORMAT_VERSION = 1;

export interface MapManifest {
  version: number;
  name: string;
  crs: 'EPSG:25832';
  origin: { easting: number; northing: number; height: number };
  /** Area covered by the map, in local east/north metres. */
  bounds: { minEast: number; maxEast: number; minNorth: number; maxNorth: number };
  chunkSize: number;
  terrain: TerrainInfo;
  chunks: ChunkInfo[];
  /** Path of the road network JSON, relative to the manifest. */
  roads: string;
  /** Path of trees and street furniture (added in format 1.1; absent in older builds). */
  features?: string;
  attribution: string[];
  generatedAt: string;
}

/**
 * Regular height grid. Values are Int16 centimetres relative to origin.height,
 * row-major, rows going north from `minNorth`, columns going east from
 * `minEast`. The file is gzip-compressed.
 */
export interface TerrainInfo {
  file: string;
  spacing: number;
  columns: number;
  rows: number;
  minEast: number;
  minNorth: number;
  minHeight: number;
  maxHeight: number;
}

export interface ChunkInfo {
  /** `${i}_${j}`, where the chunk covers east [i*size, (i+1)*size) and north [j*size, (j+1)*size). */
  id: string;
  i: number;
  j: number;
  /** glTF with buildings, roads and water; null if the chunk has none. */
  mesh: string | null;
  /** Aerial photo covering exactly this chunk. */
  ortho: string;
  buildings: number;
  /** Facade descriptions of the chunk's buildings (ChunkFacades JSON); absent in older builds. */
  facades?: string | null;
}

/** Material names used by chunk meshes; the game swaps in its own materials by name. */
export const CHUNK_MATERIALS = [
  'wall',
  'roof',
  'road',
  'paving',
  'water',
  'marking',
  'stone',
  'slate',
  /** Walls the facade generator does not replace (sloped walls, walls between building parts). */
  'wallplain',
] as const;
export type ChunkMaterialName = (typeof CHUNK_MATERIALS)[number];

export interface RoadNetwork {
  /** [east, north, up] per node. */
  nodes: [number, number, number][];
  ways: RoadWay[];
}

export interface RoadWay {
  /** OpenStreetMap way id. */
  id: number;
  /** OSM highway=* value, e.g. "primary", "residential", "pedestrian". */
  kind: string;
  name?: string;
  oneway: boolean;
  lanes?: number;
  maxSpeed?: number;
  /** Indices into RoadNetwork.nodes. */
  nodes: number[];
}

/** Trees and street furniture placed by the pipeline. Positions are local east/north/up. */
export interface MapFeatures {
  /** [east, north, up, scale, variant] — variant 0 = broadleaf, 1 = conifer. */
  trees: [number, number, number, number, number][];
  /** [kind, east, north, up, heading] — heading in radians, 0 = north. */
  furniture: [FurnitureKind, number, number, number, number][];
}

export type FurnitureKind = 'bench' | 'bollard' | 'bus_stop';

export const MAP_BASE_URL = '/assets/map/';

/**
 * URL of one of the map's files, tagged with the map build. Browsers may cache
 * map files; the tag makes sure a new build is never mixed with cached files
 * of an older one (the manifest itself is always revalidated).
 */
export function mapAssetUrl(
  manifest: Pick<MapManifest, 'generatedAt'>,
  path: string,
  base = MAP_BASE_URL,
): string {
  return `${base}${path}?v=${encodeURIComponent(manifest.generatedAt)}`;
}

export function chunkId(i: number, j: number): string {
  return `${i}_${j}`;
}
